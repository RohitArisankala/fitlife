import { Router } from 'express';
import { z } from 'zod';
import { MEAL_TYPES } from '@gym/shared';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { badRequest, conflict, HttpError, notFound, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';

/**
 * Daily tracking (PRD §04): food diary with calories and macros, water and steps.
 * Days are the member's local calendar day (YYYY-MM-DD) sent by the app, so totals never drift
 * across midnight in another timezone. All nutrition is computed on the server from reference data.
 */
export const trackingRouter = Router();
trackingRouter.use(requireAuth);

const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const dayString = z.string().regex(dayRe, 'Use YYYY-MM-DD');
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
};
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

async function targetsFor(userId: string) {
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
  res.json(await diaryFor(u.id, day));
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
    data = {
      ...data, quantity: n.quantity, calories: n.calories, proteinG: n.proteinG, carbsG: n.carbsG, fatG: n.fatG, fiberG: n.fiberG,
      portionCount: body.portionCount && row.portionLabel ? body.portionCount : body.grams ? null : row.portionCount,
      portionLabel: body.grams ? null : row.portionLabel,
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
    data: rows.map(({ id: _id, createdAt: _c, updatedAt: _u, clientId, ...r }) => ({ ...r, day: body.toDay, clientId: `copy:${clientId}:${body.toDay}` })),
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
  const [diary, water, step] = await Promise.all([
    diaryFor(u.id, day),
    waterFor(u.id, day),
    prisma.stepDay.findUnique({ where: { userId_day: { userId: u.id, day } } }),
  ]);
  res.json({
    day,
    nutrition: { totals: diary.totals, targets: diary.targets },
    water: { totalMl: water.totalMl, goalMl: water.goalMl },
    steps: { steps: step?.steps ?? 0, goal: diary.targets.steps, source: step?.source ?? null },
  });
});

