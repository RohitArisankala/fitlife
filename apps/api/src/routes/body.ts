import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { requireConsent } from '../lib/consent';
import { dayDiff, localDay, shiftDay } from '../lib/day';
import { badRequest, notFound, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';
import { dayString, targetsFor } from './tracking';

/**
 * Body measurements and progress (PRD §04): weight, height, BMI with context, girths, body-fat
 * estimates, graphs, milestones, streaks and workout consistency.
 */
export const bodyRouter = Router();
bodyRouter.use(requireAuth);

export const MEASUREMENT_KINDS = ['weight', 'height', 'waist', 'chest', 'hips', 'arms', 'body_fat'] as const;
type Kind = (typeof MEASUREMENT_KINDS)[number];
const METHODS = ['scale', 'smart_scale', 'tape', 'caliper', 'estimate', 'other'] as const;

/** Accepted units and the metric range a value must fall in after conversion. */
const RULES: Record<Kind, { units: string[]; metric: string; min: number; max: number }> = {
  weight: { units: ['kg', 'lb'], metric: 'kg', min: 25, max: 350 },
  height: { units: ['cm', 'in'], metric: 'cm', min: 80, max: 250 },
  waist: { units: ['cm', 'in'], metric: 'cm', min: 30, max: 250 },
  chest: { units: ['cm', 'in'], metric: 'cm', min: 40, max: 250 },
  hips: { units: ['cm', 'in'], metric: 'cm', min: 40, max: 250 },
  arms: { units: ['cm', 'in'], metric: 'cm', min: 10, max: 80 },
  body_fat: { units: ['%'], metric: '%', min: 2, max: 70 },
};

const toMetric = (value: number, unit: string) => (unit === 'lb' ? value * 0.45359237 : unit === 'in' ? value * 2.54 : value);
const round1 = (n: number) => Math.round(n * 10) / 10;

function validate(kind: Kind, value: number, unit: string) {
  const rule = RULES[kind];
  if (!rule.units.includes(unit)) throw badRequest(`Use ${rule.units.join(' or ')} for ${kind.replace('_', ' ')}`);
  const metric = toMetric(value, unit);
  if (metric < rule.min || metric > rule.max) throw badRequest(`That ${kind.replace('_', ' ')} looks out of range. Check the number and the unit.`);
  return Math.round(metric * 100) / 100;
}

const CONSENT_MESSAGE = 'Body measurements are health data. Turn on "Health data" in Privacy to record them.';

/**
 * BMI with context (PRD §04). Uses the Asia-Pacific / Indian cut-offs (23 and 25), avoids
 * judgemental wording, and does not categorise under-18s, where BMI-for-age is needed instead.
 */
export function bmiFor(weightKg: number | null, heightCm: number | null, ageRange: string | null) {
  if (!weightKg || !heightCm) return null;
  const value = round1(weightKg / (heightCm / 100) ** 2);
  const minor = ageRange === '13-17';
  const band = minor ? null : value < 18.5 ? 'below' : value < 23 ? 'healthy' : value < 25 ? 'above' : 'well_above';
  const label = { below: 'Below the usual range', healthy: 'Within the usual range', above: 'Above the usual range', well_above: 'Well above the usual range' } as const;
  return {
    value,
    band,
    label: band ? label[band] : 'Not categorised for under-18s',
    context: [
      'BMI is a quick screening number from height and weight. It cannot tell muscle from fat or show where weight is carried.',
      'For South Asian adults, health risks start at a lower BMI, so Indian guidelines use 23 and 25 as cut-offs instead of 25 and 30.',
      minor ? 'For under-18s, BMI needs age- and sex-specific charts. Ask a doctor if you have questions.' : 'Waist size and how you feel day to day often say more. It is not a diagnosis.',
      'BMI is not meant for pregnancy.',
    ],
  };
}

function serialize(m: Awaited<ReturnType<typeof prisma.measurement.findFirstOrThrow>>) {
  return { id: m.id, kind: m.kind, value: m.value, unit: m.unit, valueMetric: m.valueMetric ?? toMetric(m.value, m.unit), method: m.method, note: m.note, measuredAt: m.measuredAt };
}

/** Keep the profile's height/weight in step with the newest measurement (used for targets and BMI). */
async function syncProfile(userId: string, kind: string) {
  if (kind !== 'weight' && kind !== 'height') return;
  const latest = await prisma.measurement.findFirst({ where: { userId, kind }, orderBy: { measuredAt: 'desc' } });
  const field = kind === 'weight' ? 'weightKg' : 'heightCm';
  const value = latest ? round1(latest.valueMetric ?? toMetric(latest.value, latest.unit)) : null;
  await prisma.memberProfile.upsert({ where: { userId }, create: { userId, [field]: value }, update: { [field]: value } });
}

bodyRouter.get('/measurements', async (req, res) => {
  const q = parse(z.object({ kind: z.enum(MEASUREMENT_KINDS).optional(), days: z.coerce.number().int().min(7).max(730).default(90) }), req.query);
  const u = me(req);
  const premium = (await getEntitlement(u.id)).premium;
  const days = premium ? q.days : Math.min(q.days, 30);
  const since = new Date(Date.now() - days * 86400000);
  const [entries, latestRows, profile] = await Promise.all([
    prisma.measurement.findMany({ where: { userId: u.id, measuredAt: { gte: since }, ...(q.kind ? { kind: q.kind } : {}) }, orderBy: { measuredAt: 'asc' } }),
    Promise.all(MEASUREMENT_KINDS.map((kind) => prisma.measurement.findFirst({ where: { userId: u.id, kind }, orderBy: { measuredAt: 'desc' } }))),
    prisma.memberProfile.findUnique({ where: { userId: u.id }, select: { heightCm: true, weightKg: true, ageRange: true } }),
  ]);
  const latest = Object.fromEntries(MEASUREMENT_KINDS.map((k, i) => [k, latestRows[i] ? serialize(latestRows[i]!) : null]));
  const weight = latest.weight?.valueMetric ?? profile?.weightKg ?? null;
  const height = latest.height?.valueMetric ?? profile?.heightCm ?? null;
  res.json({
    entries: entries.map(serialize),
    latest,
    bmi: bmiFor(weight, height, profile?.ageRange ?? null),
    days,
    historyLimited: !premium && q.days > 30,
    kinds: MEASUREMENT_KINDS.map((k) => ({ kind: k, units: RULES[k].units })),
    methods: METHODS,
  });
});

const entrySchema = z.object({
  clientId: z.string().min(8).max(64),
  kind: z.enum(MEASUREMENT_KINDS),
  value: z.number().positive(),
  unit: z.string(),
  method: z.enum(METHODS).optional(),
  note: z.string().trim().max(200).optional(),
  measuredAt: z.coerce.date().optional(),
});

bodyRouter.post('/measurements', async (req, res) => {
  const body = parse(entrySchema, req.body);
  const u = me(req);
  await requireConsent(u.id, 'HEALTH_DATA', CONSENT_MESSAGE);
  const measuredAt = body.measuredAt ?? new Date();
  if (measuredAt.getTime() > Date.now() + 36 * 3600000) throw badRequest('Measurements cannot be in the future');
  const valueMetric = validate(body.kind, body.value, body.unit);
  const existing = await prisma.measurement.findUnique({ where: { userId_clientId: { userId: u.id, clientId: body.clientId } } });
  const row =
    existing ??
    (await prisma.measurement.create({
      data: { userId: u.id, clientId: body.clientId, kind: body.kind, value: body.value, unit: body.unit, valueMetric, method: body.method, note: body.note, measuredAt },
    }));
  await syncProfile(u.id, row.kind);
  res.status(existing ? 200 : 201).json({ measurement: serialize(row) });
});

bodyRouter.patch('/measurements/:id', async (req, res) => {
  const body = parse(entrySchema.omit({ clientId: true, kind: true }).partial(), req.body);
  const u = me(req);
  const row = await prisma.measurement.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Measurement not found');
  const value = body.value ?? row.value;
  const unit = body.unit ?? row.unit;
  const valueMetric = validate(row.kind as Kind, value, unit);
  const updated = await prisma.measurement.update({
    where: { id: row.id },
    data: { value, unit, valueMetric, method: body.method ?? row.method, note: body.note ?? row.note, measuredAt: body.measuredAt ?? row.measuredAt },
  });
  await syncProfile(u.id, row.kind);
  res.json({ measurement: serialize(updated) });
});

bodyRouter.delete('/measurements/:id', async (req, res) => {
  const u = me(req);
  const row = await prisma.measurement.findUnique({ where: { id: String(req.params.id) } });
  if (!row || row.userId !== u.id) throw notFound('Measurement not found');
  await prisma.measurement.delete({ where: { id: row.id } });
  await syncProfile(u.id, row.kind);
  res.json({ removed: true });
});

// ───────── Progress: streaks, consistency, milestones, nutrition trends ─────────

/** Longest and current run of consecutive days in a sorted, de-duplicated list of days. */
export function streaks(days: string[], today: string) {
  const set = new Set(days);
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...set].sort()) {
    run = prev && dayDiff(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  // The current streak survives until the end of today, so start from yesterday if today is empty.
  let cur = set.has(today) ? today : shiftDay(today, -1);
  let current = 0;
  while (set.has(cur)) {
    current++;
    cur = shiftDay(cur, -1);
  }
  return { current, best };
}

/** Monday of the week containing `day`. */
const weekStart = (day: string) => {
  const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return shiftDay(day, -dow);
};

type Milestone = { code: string; title: string; detail: string; achieved: boolean; progress: number; target: number };

bodyRouter.get('/progress', async (req, res) => {
  const { day } = parse(z.object({ day: dayString }), req.query);
  const u = me(req);
  const [user, logs, foodDays, waterDays, bestSteps, measurementCount, ent, targets] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true, memberProfile: { select: { daysPerWeek: true } } } }),
    prisma.workoutLog.findMany({ where: { userId: u.id }, select: { completedAt: true, durationSec: true } }),
    prisma.foodLog.groupBy({ by: ['day'], where: { userId: u.id }, _sum: { calories: true, proteinG: true } }),
    prisma.waterLog.groupBy({ by: ['day'], where: { userId: u.id }, _sum: { amountMl: true } }),
    prisma.stepDay.findFirst({ where: { userId: u.id }, orderBy: { steps: 'desc' }, select: { steps: true } }),
    prisma.measurement.count({ where: { userId: u.id } }),
    getEntitlement(u.id),
    targetsFor(u.id),
  ]);
  if (Math.abs(dayDiff(day, new Date().toISOString().slice(0, 10))) > 1) throw badRequest('Send your local date for today');

  const workoutDays = logs.map((l) => localDay(l.completedAt, user.timezone));
  const totalMinutes = Math.round(logs.reduce((s, l) => s + (l.durationSec ?? 0), 0) / 60);
  const streak = streaks(workoutDays, day);
  const weeklyGoal = user.memberProfile?.daysPerWeek ?? 3;

  // Consistency: distinct workout days in each of the last 8 weeks (Mon–Sun) against the weekly goal.
  const thisWeek = weekStart(day);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = shiftDay(thisWeek, -7 * (7 - i));
    const end = shiftDay(start, 6);
    const active = new Set(workoutDays.filter((d) => d >= start && d <= end)).size;
    return { weekStart: start, activeDays: active, goal: weeklyGoal, met: active >= weeklyGoal, current: start === thisWeek };
  });
  const completedWeeks = weeks.filter((w) => !w.current);
  let goalRun = 0;
  let bestGoalRun = 0;
  for (const w of completedWeeks) {
    goalRun = w.met ? goalRun + 1 : 0;
    bestGoalRun = Math.max(bestGoalRun, goalRun);
  }

  const m = (code: string, title: string, detail: string, progress: number, target: number): Milestone => ({
    code, title, detail, progress: Math.min(progress, target), target, achieved: progress >= target,
  });
  // Milestones reward showing up and healthy habits, never weight loss (PRD §09).
  const milestones: Milestone[] = [
    m('first_workout', 'First workout', 'Complete your first session', logs.length, 1),
    m('workouts_10', '10 workouts', 'Complete 10 sessions', logs.length, 10),
    m('workouts_25', '25 workouts', 'Complete 25 sessions', logs.length, 25),
    m('workouts_50', '50 workouts', 'Complete 50 sessions', logs.length, 50),
    m('workouts_100', '100 workouts', 'Complete 100 sessions', logs.length, 100),
    m('streak_3', '3-day streak', 'Train three days in a row', streak.best, 3),
    m('streak_7', '7-day streak', 'Train seven days in a row (rest days count too when you plan them)', streak.best, 7),
    m('minutes_300', '300 minutes', 'Train for 5 hours in total', totalMinutes, 300),
    m('minutes_1000', '1,000 minutes', 'Train for 1,000 minutes in total', totalMinutes, 1000),
    m('weekly_goal_4', 'Four steady weeks', `Meet your ${weeklyGoal}-day weekly goal four weeks in a row`, bestGoalRun, 4),
    m('food_7', 'Food diary habit', 'Log meals on 7 different days', foodDays.length, 7),
    m('water_7', 'Hydration habit', 'Reach your water goal on 7 days', waterDays.filter((w) => (w._sum.amountMl ?? 0) >= targets.waterMl).length, 7),
    m('steps_10k', '10,000 steps', 'Walk 10,000 steps in a day', bestSteps?.steps ?? 0, 10000),
    m('first_measurement', 'First check-in', 'Record a body measurement', measurementCount, 1),
  ];

  // Nutrition trends: averages over logged days only, so skipped days don't look like fasting.
  const trend = (n: number) => {
    const start = shiftDay(day, -(n - 1));
    const rows = foodDays.filter((f) => f.day >= start && f.day <= day);
    const avg = (k: 'calories' | 'proteinG') => (rows.length ? Math.round(rows.reduce((s, r) => s + (r._sum[k] ?? 0), 0) / rows.length) : 0);
    const nearTarget = rows.filter((r) => Math.abs((r._sum.calories ?? 0) - targets.calories) <= targets.calories * 0.1).length;
    return { days: n, loggedDays: rows.length, avgCalories: avg('calories'), avgProteinG: avg('proteinG'), daysNearTarget: nearTarget, targetCalories: targets.calories, targetProteinG: targets.proteinG };
  };

  res.json({
    workouts: { total: logs.length, minutes: totalMinutes, streak, weeklyGoal, weeks },
    milestones,
    nutrition: { week: trend(7), month: ent.premium ? trend(30) : null, monthLocked: !ent.premium },
  });
});

