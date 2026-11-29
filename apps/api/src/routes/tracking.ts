import { Router } from 'express';
import { z } from 'zod';
import { MEAL_TYPES } from '@gym/shared';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { dayRe, isoDay, localDay, shiftDay } from '../lib/day';
import { badRequest, conflict, HttpError, notFound, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';
import { recordActivity } from '../services/challenges';

/**
 * Daily tracking (PRD §04): food diary with calories and macros, water and steps.
 * Days are the member's local calendar day (YYYY-MM-DD) sent by the app, so totals never drift
 * across midnight in another timezone. All nutrition is computed on the server from reference data.
 */
export const trackingRouter = Router();
trackingRouter.use(requireAuth);

export const dayString = z.string().regex(dayRe, 'Use YYYY-MM-DD');
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Writes are allowed for the last 30 days and up to one day ahead (timezones). */
function assertWritableDay(day: string) {
  const today = isoDay(new Date());
  if (day > shiftDay(today, 1) || day < shiftDay(today, -30)) throw badRequest('You can log for the last 30 days only');
}

/** Free members see the last 7 days of history; Premium and coached members see all of it (PRD §01). */
async function assertReadableDay(userId: string, day: string) {
  if (day >= shiftDay(isoDay(new Date()), -7)) return;
  const ent = await getEntitlement(userId);
  if (!ent.premium) throw new HttpError(402, 'PREMIUM_REQUIRED', 'Full history is part of Premium. Free shows the last 7 days.');
}

// ───────── Targets ─────────

const LIMITS = { calories: [1200, 5000], proteinG: [20, 400], carbsG: [20, 800], fatG: [20, 300], waterMl: [500, 6000], steps: [1000, 50000] } as const;

export async function targetsFor(userId: string) {
  const p = await prisma.memberProfile.findUnique({ where: { userId } });
  const weight = p?.weightKg ?? null;
  // Simple, conservative estimates; the member confirms or edits them. Never below 1,200 kcal.
  const suggestedCalories = weight ? Math.min(3200, Math.max(1600, Math.round((weight * 30) / 50) * 50)) : 2000;
  const calories = p?.calorieTarget ?? suggestedCalories;
  const protein = p?.proteinTargetG ?? (weight ? Math.round(weight * 1.4) : Math.round((calories * 0.2) / 4));
  const fat = p?.fatTargetG ?? Math.round((calories * 0.3) / 9);
  const carbs = p?.carbsTargetG ?? Math.max(50, Math.round((calories - protein * 4 - fat * 9) / 4));
  const water = p?.waterGoalMl ?? (weight ? Math.min(3500, Math.max(2000, Math.round((weight * 35) / 250) * 250)) : 2500);
  return {
    calories,
    proteinG: protein,
    carbsG: carbs,
    fatG: fat,
    waterMl: water,
    steps: p?.stepGoal ?? 8000,
    isCustom: !!p?.calorieTarget,
    basis: p?.calorieTarget
      ? 'Your own targets.'
      : weight
        ? 'Estimated from your weight for a moderately active day. Adjust if you are more or less active.'
        : 'A general starting point. Add your weight in onboarding (with consent) or set your own targets.',
  };
}

trackingRouter.get('/targets', async (req, res) => {
  res.json({ targets: await targetsFor(me(req).id), limits: LIMITS });
});

trackingRouter.put('/targets', async (req, res) => {
  const body = parse(
    z.object({
      calories: z.number().int().min(LIMITS.calories[0], 'For safety the app does not set targets below 1,200 kcal. Talk to a professional for lower targets.').max(LIMITS.calories[1]).nullable().optional(),
      proteinG: z.number().int().min(LIMITS.proteinG[0]).max(LIMITS.proteinG[1]).nullable().optional(),
      carbsG: z.number().int().min(LIMITS.carbsG[0]).max(LIMITS.carbsG[1]).nullable().optional(),
      fatG: z.number().int().min(LIMITS.fatG[0]).max(LIMITS.fatG[1]).nullable().optional(),
      waterMl: z.number().int().min(LIMITS.waterMl[0]).max(LIMITS.waterMl[1]).nullable().optional(),
      steps: z.number().int().min(LIMITS.steps[0]).max(LIMITS.steps[1]).nullable().optional(),
    }),
    req.body,
  );
  const u = me(req);
  const data = {
    ...(body.calories !== undefined ? { calorieTarget: body.calories } : {}),
    ...(body.proteinG !== undefined ? { proteinTargetG: body.proteinG } : {}),
    ...(body.carbsG !== undefined ? { carbsTargetG: body.carbsG } : {}),
    ...(body.fatG !== undefined ? { fatTargetG: body.fatG } : {}),
    ...(body.waterMl !== undefined ? { waterGoalMl: body.waterMl } : {}),
    ...(body.steps !== undefined ? { stepGoal: body.steps } : {}),
  };
  await prisma.memberProfile.upsert({ where: { userId: u.id }, create: { userId: u.id, ...data }, update: data });
  res.json({ targets: await targetsFor(u.id) });
});

// ───────── Food diary ─────────

type Entry = { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
const sum = (rows: Entry[]) =>
  rows.reduce(
    (t, r) => ({ calories: t.calories + r.calories, proteinG: t.proteinG + r.proteinG, carbsG: t.carbsG + r.carbsG, fatG: t.fatG + r.fatG, fiberG: t.fiberG + r.fiberG }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );
const roundTotals = (t: Entry) => ({ calories: Math.round(t.calories), proteinG: round1(t.proteinG), carbsG: round1(t.carbsG), fatG: round1(t.fatG), fiberG: round1(t.fiberG) });

async function diaryFor(userId: string, day: string) {
  const [rows, targets] = await Promise.all([
    prisma.foodLog.findMany({ where: { userId, day }, orderBy: { createdAt: 'asc' } }),
    targetsFor(userId),
  ]);
  const totals = roundTotals(sum(rows));
  return {
    day,
    meals: Object.fromEntries(
      MEAL_TYPES.map((t) => {
        const list = rows.filter((r) => r.mealType === t);
        return [t, { entries: list.map(serializeEntry), totals: roundTotals(sum(list)) }];
      }),
    ),
    totals,
    targets,
    remaining: { calories: targets.calories - totals.calories },
  };
}

function serializeEntry(r: Awaited<ReturnType<typeof prisma.foodLog.findFirstOrThrow>>) {
  return {
    id: r.id,
    name: r.name,
    mealType: r.mealType,
    quantity: r.quantity,
    unit: r.unit,
    portionLabel: r.portionLabel,
    portionCount: r.portionCount,
    kind: r.foodId ? 'food' : r.mealId ? 'meal' : 'custom',
    calories: Math.round(r.calories),
    proteinG: round1(r.proteinG),
    carbsG: round1(r.carbsG),
    fatG: round1(r.fatG),
    fiberG: round1(r.fiberG),
    edited: Array.isArray(r.corrections) && r.corrections.length > 0,
    corrections: Array.isArray(r.corrections) ? r.corrections : [],
  };
}

/**
 * Estimated energy used by activity (PRD §04). Shown next to food intake, never added to the
 * calorie budget, and always labelled as an estimate.
 */
async function activityFor(userId: string, day: string) {
  const [user, logs, step] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true, memberProfile: { select: { weightKg: true } } } }),
    prisma.workoutLog.findMany({
      where: { userId, completedAt: { gte: new Date(`${shiftDay(day, -1)}T00:00:00Z`), lt: new Date(`${shiftDay(day, 2)}T00:00:00Z`) } },
      select: { completedAt: true, durationSec: true, perceivedEffort: true },
    }),
    prisma.stepDay.findUnique({ where: { userId_day: { userId, day } } }),
  ]);
  const weight = user.memberProfile?.weightKg ?? 70;
  const todays = logs.filter((l) => localDay(l.completedAt, user.timezone) === day);
  // MET estimate scaled by how hard the member said it felt (easy ≈ 3.5 MET, very hard ≈ 8).
  const workoutKcal = todays.reduce((s, l) => {
    const met = 3.5 + ((l.perceivedEffort ?? 5) - 1) * 0.5;
    return s + met * weight * ((l.durationSec ?? 0) / 3600);
  }, 0);
  const stepsKcal = (step?.steps ?? 0) * 0.04 * (weight / 70);
  return {
    workoutKcal: Math.round(workoutKcal),
    stepsKcal: Math.round(stepsKcal),
    workouts: todays.length,
    isEstimate: true,
    note: 'Activity is a rough estimate from your workouts and steps. It is shown separately and is not added to your food budget.',
  };
}

/** Nutrition for an entry, always computed server-side from reference data. */
async function computeEntry(input: { foodId?: string; grams?: number; portionId?: string; portionCount?: number; mealId?: string; servings?: number; custom?: { name: string } & Entry }) {
  if (input.foodId) {
    const f = await prisma.food.findUnique({ where: { id: input.foodId } });
    if (!f) throw notFound('Food not found');
    let g = input.grams ?? 100;
    let portionLabel: string | null = null;
    let portionCount: number | null = null;
    if (input.portionId) {
      // Household measure, e.g. 2 × roti (40 g each) → 80 g.
      const p = await prisma.foodPortion.findUnique({ where: { id: input.portionId } });
      if (!p || p.foodId !== f.id) throw badRequest('That measure does not belong to this food');
      portionCount = input.portionCount ?? 1;
      portionLabel = p.label;
      g = p.grams * portionCount;
    }
    const k = g / (f.portionSize || 100);
    return {
      foodId: f.id, mealId: null, name: f.name, quantity: g, unit: 'g', portionLabel, portionCount,
      calories: f.calories * k, proteinG: f.proteinG * k, carbsG: f.carbsG * k, fatG: f.fatG * k, fiberG: (f.fiberG ?? 0) * k,
    };
  }
  if (input.mealId) {
    const m = await prisma.meal.findFirst({ where: { id: input.mealId, status: 'PUBLISHED' } });
    if (!m) throw notFound('Meal not found');
    const s = input.servings ?? 1;
    return {
      foodId: null, mealId: m.id, name: m.title, quantity: s, unit: 'serving', portionLabel: null, portionCount: null,
      calories: m.calories * s, proteinG: m.proteinG * s, carbsG: m.carbsG * s, fatG: m.fatG * s, fiberG: (m.fiberG ?? 0) * s,
    };
  }
  if (input.custom) {
    const c = input.custom;
    return { foodId: null, mealId: null, name: c.name, quantity: 1, unit: 'entry', portionLabel: null, portionCount: null, calories: c.calories, proteinG: c.proteinG, carbsG: c.carbsG, fatG: c.fatG, fiberG: c.fiberG };
  }
  throw badRequest('Choose a food, a meal or a custom entry');
}

trackingRouter.get('/diary', async (req, res) => {
  const { day } = parse(z.object({ day: dayString }), req.query);
  const u = me(req);
  await assertReadableDay(u.id, day);
  const [diary, activity] = await Promise.all([diaryFor(u.id, day), activityFor(u.id, day)]);
  res.json({ ...diary, activity });
});

const customSchema = z.object({
  name: z.string().trim().min(1).max(80),
  calories: z.number().min(0).max(5000),
  proteinG: z.number().min(0).max(500).default(0),
  carbsG: z.number().min(0).max(1000).default(0),
  fatG: z.number().min(0).max(500).default(0),
  fiberG: z.number().min(0).max(200).default(0),
});

trackingRouter.post('/diary', async (req, res) => {
  const body = parse(
    z
      .object({
        clientId: z.string().min(8).max(64),
        day: dayString,
        mealType: z.enum(MEAL_TYPES),
        foodId: z.string().optional(),
        grams: z.number().positive().max(3000).optional(),
        portionId: z.string().optional(),
        portionCount: z.number().positive().max(20).optional(),
        mealId: z.string().optional(),
        servings: z.number().positive().max(10).optional(),
        custom: customSchema.optional(),
      })
      .refine((b) => [b.foodId, b.mealId, b.custom].filter(Boolean).length === 1, 'Send exactly one of foodId, mealId or custom'),
    req.body,
  );
  const u = me(req);
  assertWritableDay(body.day);
  const existing = await prisma.foodLog.findUnique({ where: { userId_clientId: { userId: u.id, clientId: body.clientId } } });
  if (!existing) {
    const n = await computeEntry(body);
    await prisma.foodLog.create({ data: { userId: u.id, clientId: body.clientId, day: body.day, mealType: body.mealType, ...n } });
  }
  res.status(existing ? 200 : 201).json(await diaryFor(u.id, body.day));
});

trackingRouter.patch('/diary/:id', async (req, res) => {
  const body = parse(
    z.object({ grams: z.number().positive().max(3000).optional(), portionCount: z.number().positive().max(20).optional(), servings: z.number().positive().max(10).optional(), mealType: z.enum(MEAL_TYPES).optional() }),
    req.body,
  );
  const u = me(req);
  const row = await prisma.foodLog.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Entry not found');
  assertWritableDay(row.day);
  let data: Record<string, unknown> = { ...(body.mealType ? { mealType: body.mealType } : {}) };
  if ((body.grams && row.foodId) || (body.portionCount && row.foodId) || (body.servings && row.mealId)) {
    // Re-measure in the same unit the entry was logged in.
    let grams = body.grams;
    if (body.portionCount && row.portionLabel && row.portionCount) grams = (row.quantity / row.portionCount) * body.portionCount;
    const n = await computeEntry({ foodId: row.foodId ?? undefined, grams, mealId: row.mealId ?? undefined, servings: body.servings });
    // Keep what the entry said before, so corrections stay visible (PRD §04).
    const previous = Array.isArray(row.corrections) ? row.corrections : [];
    const snapshot = { at: new Date().toISOString(), quantity: row.quantity, unit: row.unit, portionLabel: row.portionLabel, portionCount: row.portionCount, calories: Math.round(row.calories) };
    data = {
      ...data, quantity: n.quantity, calories: n.calories, proteinG: n.proteinG, carbsG: n.carbsG, fatG: n.fatG, fiberG: n.fiberG,
      portionCount: body.portionCount && row.portionLabel ? body.portionCount : body.grams ? null : row.portionCount,
      portionLabel: body.grams ? null : row.portionLabel,
      corrections: [...previous, snapshot].slice(-20),
    };
  }
  await prisma.foodLog.update({ where: { id: row.id }, data });
  res.json(await diaryFor(u.id, row.day));
});

trackingRouter.delete('/diary/:id', async (req, res) => {
  const u = me(req);
  const row = await prisma.foodLog.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Entry not found');
  await prisma.foodLog.delete({ where: { id: row.id } });
  res.json(await diaryFor(u.id, row.day));
});

/** Copy a previous day's meal (or whole day) into another day. */
trackingRouter.post('/diary/copy', async (req, res) => {
  const body = parse(z.object({ fromDay: dayString, toDay: dayString, mealType: z.enum(MEAL_TYPES).optional() }), req.body);
  const u = me(req);
  assertWritableDay(body.toDay);
  await assertReadableDay(u.id, body.fromDay);
  if (body.fromDay === body.toDay) throw conflict('SAME_DAY', 'Choose a different day to copy from');
  const rows = await prisma.foodLog.findMany({ where: { userId: u.id, day: body.fromDay, ...(body.mealType ? { mealType: body.mealType } : {}) } });
  if (rows.length === 0) throw notFound('Nothing logged to copy');
  await prisma.foodLog.createMany({
    data: rows.map(({ id: _id, createdAt: _c, updatedAt: _u, corrections: _h, clientId, ...r }) => ({ ...r, day: body.toDay, clientId: `copy:${clientId}:${body.toDay}` })),
    skipDuplicates: true,
  });
  res.json(await diaryFor(u.id, body.toDay));
});

/** Recently logged items for one-tap quick add. */
trackingRouter.get('/diary/recent', async (req, res) => {
  const rows = await prisma.foodLog.findMany({
    where: { userId: me(req).id, OR: [{ foodId: { not: null } }, { mealId: { not: null } }] },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  const seen = new Set<string>();
  const items = [];
  for (const r of rows) {
    const key = r.foodId ?? r.mealId!;
    if (seen.has(key)) continue;
    seen.add(key);
    const portionId = r.foodId && r.portionLabel ? (await prisma.foodPortion.findFirst({ where: { foodId: r.foodId, label: r.portionLabel }, select: { id: true } }))?.id ?? null : null;
    items.push({ foodId: r.foodId, mealId: r.mealId, name: r.name, quantity: r.quantity, unit: r.unit, portionId, portionLabel: portionId ? r.portionLabel : null, portionCount: portionId ? r.portionCount : null, calories: Math.round(r.calories) });
    if (items.length >= 15) break;
  }
  res.json({ items });
});

/** Favourite foods (starred in the food search) with their household measures, for quick add. */
trackingRouter.get('/diary/favourites', async (req, res) => {
  const favs = await prisma.favourite.findMany({ where: { userId: me(req).id, kind: 'FOOD' }, orderBy: { createdAt: 'desc' }, take: 100 });
  const foods = await prisma.food.findMany({
    where: { id: { in: favs.map((f) => f.itemId) } },
    select: {
      id: true, name: true, category: true, region: true, portionUnit: true, portionSize: true, calories: true, proteinG: true, carbsG: true, fatG: true, fiberG: true,
      source: true, isEstimate: true, aliases: true,
      portions: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, grams: true } },
    },
  });
  const order = new Map(favs.map((f, i) => [f.itemId, i]));
  res.json({ items: foods.sort((a, b) => order.get(a.id)! - order.get(b.id)!) });
});

// ───────── Saved meals (member recipes) ─────────

const savedItem = z
  .object({ foodId: z.string(), grams: z.number().positive().max(3000).optional(), portionId: z.string().optional(), portionCount: z.number().positive().max(20).optional() })
  .refine((i) => i.grams || i.portionId, 'Give grams or a measure for each item');
type SavedItem = z.infer<typeof savedItem>;

async function describeSavedMeal(m: { id: string; name: string; items: unknown; createdAt: Date }) {
  const items = (Array.isArray(m.items) ? m.items : []) as SavedItem[];
  const computed = [];
  const nutrition: Entry[] = [];
  for (const it of items) {
    // A food removed from the catalogue is skipped rather than breaking the whole recipe.
    const n = await computeEntry(it).catch(() => null);
    if (!n) continue;
    nutrition.push(n);
    computed.push({ ...it, name: n.name, quantity: Math.round(n.quantity), portionLabel: n.portionLabel, calories: Math.round(n.calories) });
  }
  return { id: m.id, name: m.name, items: computed, totals: roundTotals(sum(nutrition)), createdAt: m.createdAt };
}

trackingRouter.get('/saved-meals', async (req, res) => {
  const rows = await prisma.savedMeal.findMany({ where: { userId: me(req).id }, orderBy: { updatedAt: 'desc' }, take: 50 });
  res.json({ savedMeals: await Promise.all(rows.map(describeSavedMeal)) });
});

/** Save a recipe from a list of foods, or from what was logged for one meal on one day. */
trackingRouter.post('/saved-meals', async (req, res) => {
  const body = parse(
    z
      .object({
        name: z.string().trim().min(1).max(60),
        items: z.array(savedItem).min(1).max(30).optional(),
        fromDay: dayString.optional(),
        mealType: z.enum(MEAL_TYPES).optional(),
      })
      .refine((b) => b.items || (b.fromDay && b.mealType), 'Send items, or fromDay with mealType'),
    req.body,
  );
  const u = me(req);
  if ((await prisma.savedMeal.count({ where: { userId: u.id } })) >= 50) throw conflict('LIMIT_REACHED', 'You can keep up to 50 saved meals. Delete one to add another.');
  let items: SavedItem[] = body.items ?? [];
  if (!body.items) {
    const rows = await prisma.foodLog.findMany({ where: { userId: u.id, day: body.fromDay!, mealType: body.mealType!, foodId: { not: null } }, orderBy: { createdAt: 'asc' } });
    if (rows.length === 0) throw badRequest('Only foods from the database can be saved. Log some foods in that meal first.');
    items = [];
    for (const r of rows) {
      const portion = r.portionLabel ? await prisma.foodPortion.findFirst({ where: { foodId: r.foodId!, label: r.portionLabel }, select: { id: true } }) : null;
      items.push(portion && r.portionCount ? { foodId: r.foodId!, portionId: portion.id, portionCount: r.portionCount } : { foodId: r.foodId!, grams: Math.round(r.quantity) });
    }
  }
  for (const it of items) await computeEntry(it); // validates every food and measure
  const saved = await prisma.savedMeal.create({ data: { userId: u.id, name: body.name, items } });
  res.status(201).json({ savedMeal: await describeSavedMeal(saved) });
});

trackingRouter.delete('/saved-meals/:id', async (req, res) => {
  const u = me(req);
  const row = await prisma.savedMeal.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Saved meal not found');
  await prisma.savedMeal.delete({ where: { id: row.id } });
  res.json({ removed: true });
});

/** Log every item of a saved meal in one go. Retrying with the same clientId never duplicates. */
trackingRouter.post('/saved-meals/:id/log', async (req, res) => {
  const body = parse(z.object({ clientId: z.string().min(8).max(64), day: dayString, mealType: z.enum(MEAL_TYPES) }), req.body);
  const u = me(req);
  assertWritableDay(body.day);
  const row = await prisma.savedMeal.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Saved meal not found');
  const items = (Array.isArray(row.items) ? row.items : []) as SavedItem[];
  const data = [];
  for (const [i, it] of items.entries()) {
    const n = await computeEntry(it).catch(() => null);
    if (n) data.push({ userId: u.id, clientId: `${body.clientId}:${i}`, day: body.day, mealType: body.mealType, ...n });
  }
  if (data.length === 0) throw badRequest('None of the foods in this saved meal are available any more');
  await prisma.foodLog.createMany({ data, skipDuplicates: true });
  await prisma.savedMeal.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
  res.status(201).json(await diaryFor(u.id, body.day));
});

/** Daily totals for charts. Free: up to 7 days; Premium: up to 90. */
trackingRouter.get('/diary/summary', async (req, res) => {
  const q = parse(z.object({ endDay: dayString, days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
  const u = me(req);
  if (q.days > 7 && !(await getEntitlement(u.id)).premium) throw new HttpError(402, 'PREMIUM_REQUIRED', 'Longer trends are part of Premium.');
  const start = shiftDay(q.endDay, -(q.days - 1));
  const grouped = await prisma.foodLog.groupBy({
    by: ['day'],
    where: { userId: u.id, day: { gte: start, lte: q.endDay } },
    _sum: { calories: true, proteinG: true, carbsG: true, fatG: true, fiberG: true },
  });
  const map = new Map(grouped.map((g) => [g.day, g._sum]));
  const days = Array.from({ length: q.days }, (_, i) => {
    const day = shiftDay(start, i);
    const s = map.get(day);
    return { day, calories: Math.round(s?.calories ?? 0), proteinG: round1(s?.proteinG ?? 0), carbsG: round1(s?.carbsG ?? 0), fatG: round1(s?.fatG ?? 0), fiberG: round1(s?.fiberG ?? 0) };
  });
  res.json({ days, targets: await targetsFor(u.id) });
});

// ───────── Water ─────────

async function waterFor(userId: string, day: string) {
  const [rows, targets] = await Promise.all([
    prisma.waterLog.findMany({ where: { userId, day }, orderBy: { createdAt: 'asc' } }),
    targetsFor(userId),
  ]);
  return {
    day,
    totalMl: rows.reduce((s, r) => s + r.amountMl, 0),
    goalMl: targets.waterMl,
    entries: rows.map((r) => ({ id: r.id, amountMl: r.amountMl, at: r.createdAt })),
  };
}

trackingRouter.get('/water', async (req, res) => {
  const { day } = parse(z.object({ day: dayString }), req.query);
  const u = me(req);
  await assertReadableDay(u.id, day);
  res.json(await waterFor(u.id, day));
});

trackingRouter.post('/water', async (req, res) => {
  const body = parse(z.object({ day: dayString, amountMl: z.number().int().min(50).max(2000), clientId: z.string().min(8).max(64) }), req.body);
  const u = me(req);
  assertWritableDay(body.day);
  await prisma.waterLog.upsert({
    where: { userId_clientId: { userId: u.id, clientId: body.clientId } },
    create: { userId: u.id, day: body.day, amountMl: body.amountMl, clientId: body.clientId },
    update: {},
  });
  res.status(201).json(await waterFor(u.id, body.day));
});

trackingRouter.delete('/water/:id', async (req, res) => {
  const u = me(req);
  const row = await prisma.waterLog.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Entry not found');
  await prisma.waterLog.delete({ where: { id: row.id } });
  res.json(await waterFor(u.id, row.day));
});

// ───────── Steps ─────────

trackingRouter.put('/steps', async (req, res) => {
  const body = parse(
    z.object({ day: dayString, steps: z.number().int().min(0).max(100_000), source: z.enum(['health-connect', 'healthkit', 'pedometer', 'manual']) }),
    req.body,
  );
  const u = me(req);
  assertWritableDay(body.day);
  const existing = await prisma.stepDay.findUnique({ where: { userId_day: { userId: u.id, day: body.day } } });
  // A partial in-app pedometer reading never lowers a fuller device total.
  if (existing && body.source === 'pedometer' && existing.source !== 'pedometer' && body.steps < existing.steps) {
    res.json({ day: body.day, steps: existing.steps, source: existing.source });
    return;
  }
  const row = await prisma.stepDay.upsert({
    where: { userId_day: { userId: u.id, day: body.day } },
    create: { userId: u.id, day: body.day, steps: body.steps, source: body.source },
    update: { steps: body.steps, source: body.source },
  });
  // Reaching the step goal counts as an active day in challenges.
  const goal = (await targetsFor(u.id)).steps;
  if (row.steps >= goal) await recordActivity(u.id, new Date(`${row.day}T12:00:00Z`), 'STEPS', undefined, row.day);
  res.json({ day: row.day, steps: row.steps, source: row.source });
});

trackingRouter.get('/steps', async (req, res) => {
  const q = parse(z.object({ endDay: dayString, days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
  const u = me(req);
  if (q.days > 7 && !(await getEntitlement(u.id)).premium) throw new HttpError(402, 'PREMIUM_REQUIRED', 'Longer trends are part of Premium.');
  const start = shiftDay(q.endDay, -(q.days - 1));
  const [rows, targets] = await Promise.all([
    prisma.stepDay.findMany({ where: { userId: u.id, day: { gte: start, lte: q.endDay } } }),
    targetsFor(u.id),
  ]);
  const map = new Map(rows.map((r) => [r.day, r]));
  res.json({
    goal: targets.steps,
    days: Array.from({ length: q.days }, (_, i) => {
      const day = shiftDay(start, i);
      const r = map.get(day);
      return { day, steps: r?.steps ?? 0, source: r?.source ?? null };
    }),
  });
});

// ───────── Combined (one round trip for the Today screen) ─────────

trackingRouter.get('/tracking/today', async (req, res) => {
  const { day } = parse(z.object({ day: dayString }), req.query);
  const u = me(req);
  const [diary, water, step, activity] = await Promise.all([
    diaryFor(u.id, day),
    waterFor(u.id, day),
    prisma.stepDay.findUnique({ where: { userId_day: { userId: u.id, day } } }),
    activityFor(u.id, day),
  ]);
  res.json({
    day,
    nutrition: { totals: diary.totals, targets: diary.targets },
    activity,
    water: { totalMl: water.totalMl, goalMl: water.goalMl },
    steps: { steps: step?.steps ?? 0, goal: diary.targets.steps, source: step?.source ?? null },
  });
});

