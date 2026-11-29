import { Router, type Request } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { canAccessContent, computeEntitlement, type ContentAccess, type Entitlement } from '@gym/shared';
import { prisma } from '../db';
import { env } from '../env';
import { me, requireAuth } from '../lib/auth';
import { notFound, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';

/**
 * Catalogue (PRD §03/§04). Browsing works without an account. Locked items are listed transparently
 * with metadata, but premium payloads (video, instructions, recipes) are only ever sent to entitled users.
 * Lists are filtered and paginated in the database so they stay fast with thousands of items.
 */
export const catalogRouter = Router();

const FREE_ENT: Entitlement = computeEntitlement({ now: new Date(), accountStatus: 'DELETED', subscriptions: [], coaching: [] });

/** Optional auth: anonymous visitors browse as Free. */
async function viewerEntitlement(req: Request): Promise<Entitlement> {
  const h = req.header('authorization');
  if (!h?.startsWith('Bearer ')) return FREE_ENT;
  try {
    const { sub } = jwt.verify(h.slice(7), env.jwtSecret) as { sub: string };
    return await getEntitlement(sub);
  } catch {
    return FREE_ENT;
  }
}

const published = () => {
  const now = new Date();
  return { status: 'PUBLISHED', OR: [{ publishAt: null }, { publishAt: { lte: now } }] };
};

const paging = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
};
const pageInfo = (total: number, page: number, limit: number) => ({ total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

const workoutQuery = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().max(40).optional(),
  goal: z.string().max(40).optional(),
  difficulty: z.string().max(20).optional(),
  location: z.string().max(20).optional(),
  impact: z.string().max(20).optional(),
  equipment: z.string().max(40).optional(),
  muscle: z.string().max(40).optional(),
  accessibility: z.string().max(40).optional(),
  maxDuration: z.coerce.number().int().positive().optional(),
  access: z.enum(['FREE', 'PREMIUM']).optional(),
  ...paging,
});

catalogRouter.get('/workouts', async (req, res) => {
  const q = parse(workoutQuery, req.query);
  const ent = await viewerEntitlement(req);
  const where: Prisma.WorkoutWhereInput = {
    ...published(),
    ...(q.category ? { category: q.category } : {}),
    ...(q.difficulty ? { difficulty: q.difficulty } : {}),
    ...(q.location ? { location: q.location } : {}),
    ...(q.impact ? { impact: q.impact } : {}),
    ...(q.access ? { access: q.access } : {}),
    ...(q.maxDuration ? { durationMin: { lte: q.maxDuration } } : {}),
    ...(q.q ? { title: contains(q.q) } : {}),
    ...(q.goal ? { goals: { has: q.goal } } : {}),
    ...(q.equipment ? { equipment: { has: q.equipment } } : {}),
    ...(q.muscle ? { muscleGroups: { has: q.muscle } } : {}),
    ...(q.accessibility ? { accessibility: { has: q.accessibility } } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.workout.count({ where }),
    prisma.workout.findMany({
      where,
      // Free items first so new members see something they can start right away.
      orderBy: [{ access: 'asc' }, { title: 'asc' }, { id: 'asc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: {
        id: true, slug: true, title: true, description: true, thumbnailUrl: true, category: true, difficulty: true,
        durationMin: true, location: true, impact: true, goals: true, equipment: true, muscleGroups: true, access: true,
      },
    }),
  ]);
  res.json({
    items: rows.map((w) => ({ ...w, locked: !canAccessContent(w.access as ContentAccess, ent) })),
    tier: ent.tier,
    ...pageInfo(total, q.page, q.limit),
  });
});

catalogRouter.get('/workouts/:slug', async (req, res) => {
  const ent = await viewerEntitlement(req);
  const w = await prisma.workout.findFirst({
    where: { slug: String(req.params.slug), ...published() },
    include: { exercises: { orderBy: { position: 'asc' }, include: { exercise: true } } },
  });
  if (w) void prisma.appEvent.create({ data: { userId: req.user?.id ?? null, name: 'workout.view', ref: w.id } }).catch(() => undefined);
  if (!w) throw notFound('Workout not found');
  const locked = !canAccessContent(w.access as ContentAccess, ent);
  res.json({
    workout: {
      id: w.id,
      slug: w.slug,
      title: w.title,
      description: w.description,
      category: w.category,
      difficulty: w.difficulty,
      durationMin: w.durationMin,
      impact: w.impact,
      equipment: w.equipment,
      access: w.access,
      locked,
      exercises: w.exercises.map((we) =>
        locked
          ? { position: we.position, name: we.exercise.name }
          : {
              position: we.position,
              id: we.exercise.id,
              name: we.exercise.name,
              videoUrl: we.exercise.videoUrl,
              thumbnailUrl: we.exercise.thumbnailUrl,
              instructions: we.exercise.instructions,
              sets: we.sets ?? we.exercise.sets,
              reps: we.reps ?? we.exercise.reps,
              durationSec: we.durationSec ?? we.exercise.durationSec,
              restSec: we.restSec ?? we.exercise.restSec,
              targetMuscles: we.exercise.targetMuscles,
              commonMistakes: we.exercise.commonMistakes,
              alternatives: we.exercise.alternatives,
              safetyCues: we.exercise.safetyCues,
            },
      ),
    },
  });
});

catalogRouter.get('/programmes', async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(80).optional(), goal: z.string().max(40).optional(), ...paging }), req.query);
  const ent = await viewerEntitlement(req);
  const where: Prisma.ProgrammeWhereInput = {
    ...published(),
    ...(q.goal ? { goal: q.goal } : {}),
    ...(q.q ? { title: contains(q.q) } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.programme.count({ where }),
    prisma.programme.findMany({ where, orderBy: [{ access: 'asc' }, { title: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  res.json({
    items: rows.map((p) => ({
      id: p.id,
      slug: p.slug,
      title: p.title,
      description: p.description,
      weeks: p.weeks,
      difficulty: p.difficulty,
      goal: p.goal,
      access: p.access,
      locked: !canAccessContent(p.access as ContentAccess, ent),
    })),
    ...pageInfo(total, q.page, q.limit),
  });
});

catalogRouter.get('/meals', async (req, res) => {
  const q = parse(
    z.object({
      q: z.string().trim().max(80).optional(),
      mealType: z.string().max(20).optional(),
      dietary: z.string().max(30).optional(),
      excludeAllergen: z.string().max(30).optional(),
      maxCookMinutes: z.coerce.number().int().positive().optional(),
      maxCalories: z.coerce.number().int().positive().optional(),
      minProtein: z.coerce.number().min(0).optional(),
      ...paging,
    }),
    req.query,
  );
  const ent = await viewerEntitlement(req);
  const where: Prisma.MealWhereInput = {
    ...published(),
    ...(q.mealType ? { mealType: q.mealType } : {}),
    ...(q.maxCookMinutes ? { cookMinutes: { lte: q.maxCookMinutes } } : {}),
    ...(q.maxCalories ? { calories: { lte: q.maxCalories } } : {}),
    ...(q.minProtein ? { proteinG: { gte: q.minProtein } } : {}),
    ...(q.q ? { title: contains(q.q) } : {}),
    ...(q.dietary ? { dietary: { has: q.dietary } } : {}),
    ...(q.excludeAllergen ? { NOT: { allergens: { has: q.excludeAllergen } } } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.meal.count({ where }),
    prisma.meal.findMany({ where, orderBy: [{ access: 'asc' }, { title: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  res.json({
    items: rows.map((m) => {
      const locked = !canAccessContent(m.access as ContentAccess, ent);
      return {
        id: m.id,
        slug: m.slug,
        title: m.title,
        description: m.description,
        mealType: m.mealType,
        thumbnailUrl: m.thumbnailUrl,
        calories: m.calories,
        proteinG: m.proteinG,
        carbsG: m.carbsG,
        fatG: m.fatG,
        fiberG: m.fiberG,
        cookMinutes: m.cookMinutes,
        dietary: m.dietary,
        allergens: m.allergens,
        isEstimate: m.isEstimate,
        source: m.source,
        access: m.access,
        locked,
        ...(locked ? {} : { ingredients: m.ingredients, steps: m.steps }),
      };
    }),
    ...pageInfo(total, q.page, q.limit),
  });
});

/** Food search for the meal diary (PRD §04). Values are per 100 g. */
catalogRouter.get('/foods', async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().min(2).max(80), ...paging }), req.query);
  // Every word must match the name or an alias ("aloo paratha", "dal toor"). Ranking: Indian dishes,
  // then names starting with the first word, then whole-word matches, then shorter (simpler) names,
  // so "roti" finds plain roti before bajra roti and "banana" finds "Bananas, raw" before banana powder.
  const words = q.q.toLowerCase().replace(/[%_\\]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length === 0) {
    res.json({ items: [], ...pageInfo(0, q.page, q.limit) });
    return;
  }
  const like = Prisma.join(words.map((w) => Prisma.sql`"searchText" LIKE ${'%' + w + '%'}`), ' AND ');
  const first = words[0];
  const [{ n: total }] = await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "Food" WHERE ${like}`;
  const ranked = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Food" WHERE ${like}
    ORDER BY ("region" = 'India') DESC NULLS LAST,
      (lower("name") LIKE ${first + '%'}) DESC,
      ("searchText" ~ ${'(^|[^a-z])' + first.replace(/[^a-z0-9]/g, '') + 's?([^a-z]|$)'}) DESC,
      length("name") ASC, "name" ASC
    OFFSET ${(q.page - 1) * q.limit} LIMIT ${q.limit}`;
  const ids = ranked.map((r) => r.id);
  const order = new Map(ids.map((id, i) => [id, i]));
  const items = (
    await prisma.food.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, name: true, category: true, region: true, portionUnit: true, portionSize: true, calories: true, proteinG: true, carbsG: true, fatG: true, fiberG: true,
        source: true, isEstimate: true, aliases: true,
        portions: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, grams: true } },
      },
    })
  ).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  res.json({ items, ...pageInfo(total, q.page, q.limit) });
});

const favSchema = z.object({ kind: z.enum(['WORKOUT', 'EXERCISE', 'MEAL', 'PROGRAMME', 'FOOD']), itemId: z.string() });

catalogRouter.get('/favourites', requireAuth, async (req, res) => {
  const favourites = await prisma.favourite.findMany({ where: { userId: me(req).id }, orderBy: { createdAt: 'desc' } });
  res.json({ favourites });
});

catalogRouter.post('/favourites', requireAuth, async (req, res) => {
  const body = parse(favSchema, req.body);
  const userId = me(req).id;
  const fav = await prisma.favourite.upsert({
    where: { userId_kind_itemId: { userId, ...body } },
    create: { userId, ...body },
    update: {},
  });
  res.status(201).json({ favourite: fav });
});

catalogRouter.delete('/favourites', requireAuth, async (req, res) => {
  const body = parse(favSchema, req.body);
  await prisma.favourite.deleteMany({ where: { userId: me(req).id, ...body } });
  res.json({ removed: true });
});
