import { Router } from 'express';
import { z } from 'zod';
import {
  allowedTransitions,
  assignmentBlockers,
  DIFFICULTIES,
  GROUP_COHORT_MAX_MEMBERS,
  hasPermission,
  IMPACT_LEVELS,
  LOCATIONS,
  MEAL_TYPES,
  ROLES,
  WORKOUT_CATEGORIES,
  type ApplicationStatus,
  type Role,
} from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth, requirePermission, requireStaff } from '../lib/auth';
import { addDays, badRequest, conflict, forbidden, json, notFound, parse } from '../lib/http';
import { transitionApplication } from '../services/applications';
import { refundOrder, runLifecycle } from '../services/billing';
import { getEntitlement } from '../services/entitlement';
import { estimateCostUsd } from '../services/coach/coach';
import { notify, when } from '../services/notify';
import { env } from '../env';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireStaff);

const page = z.object({ q: z.string().trim().max(80).optional(), take: z.coerce.number().int().min(1).max(200).default(50) });

// ───────── Session / metrics ─────────

adminRouter.get('/session', async (req, res) => {
  const u = me(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
  res.json({ user: { id: user.id, displayName: user.displayName, email: user.email, roles: u.roles } });
});

adminRouter.get('/metrics', async (_req, res) => {
  const now = new Date();
  const [members, trainers, activeSubs, activeCoaching, paidOrders, refunds, apps, workoutsDone, openReports] = await Promise.all([
    prisma.user.count({ where: { roles: { contains: 'MEMBER' }, status: 'ACTIVE' } }),
    prisma.trainerApplication.count({ where: { status: 'APPROVED' } }),
    prisma.subscription.count({ where: { status: { in: ['ACTIVE', 'CANCELED'] }, currentPeriodEnd: { gt: now } } }),
    prisma.coachingPurchase.count({ where: { status: 'ACTIVE', endsAt: { gt: now } } }),
    prisma.order.aggregate({ where: { status: 'PAID' }, _sum: { amountPaise: true }, _count: true }),
    prisma.order.count({ where: { status: 'REFUNDED' } }),
    prisma.trainerApplication.groupBy({ by: ['status'], _count: true }),
    prisma.workoutLog.count({ where: { completedAt: { gte: addDays(now, -30) } } }),
    prisma.report.count({ where: { status: 'OPEN' } }),
  ]);
  const byStatus = Object.fromEntries(apps.map((a) => [a.status, a._count]));
  const reachedInterview = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'APPROVED', 'SUSPENDED', 'DEACTIVATED']
    .reduce((n, s) => n + (byStatus[s] ?? 0), 0);
  const submitted = reachedInterview + (byStatus.SUBMITTED ?? 0) + (byStatus.UNDER_REVIEW ?? 0) + (byStatus.REJECTED ?? 0) + (byStatus.CHANGES_REQUESTED ?? 0);
  res.json({
    members,
    approvedTrainers: trainers,
    premiumActive: activeSubs,
    coachingActive: activeCoaching,
    paidRevenuePaise: paidOrders._sum.amountPaise ?? 0,
    paidOrders: paidOrders._count,
    refunds,
    freeToPaidRate: members ? (activeSubs + activeCoaching) / members : 0,
    workoutsCompleted30d: workoutsDone,
    openReports,
    applicationsByStatus: byStatus,
    applicationToInterviewRate: submitted ? reachedInterview / submitted : 0,
    interviewToApprovalRate: reachedInterview ? ((byStatus.APPROVED ?? 0) + (byStatus.SUSPENDED ?? 0)) / reachedInterview : 0,
  });
});

// ───────── Users ─────────

adminRouter.get('/users', requirePermission('users.read'), async (req, res) => {
  const q = parse(page, req.query);
  const users = await prisma.user.findMany({
    where: q.q ? { OR: [{ email: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { displayName: { contains: q.q, mode: 'insensitive' } }] } : {},
    orderBy: { createdAt: 'desc' },
    take: q.take,
  });
  res.json({
    users: users.map((u) => ({
      id: u.id, email: u.email, phone: u.phone, displayName: u.displayName, roles: json<Role[]>(u.roles, []), status: u.status, createdAt: u.createdAt,
    })),
  });
});

adminRouter.get('/users/:id', requirePermission('users.read'), async (req, res) => {
  const id = String(req.params.id);
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      orders: { include: { package: { select: { name: true } } }, orderBy: { createdAt: 'desc' } },
      subscriptions: true,
      coaching: true,
      overrides: true,
    },
  });
  if (!user) throw notFound();
  // Health data is intentionally not returned to the console (least privilege).
  await audit('user.viewed', { kind: 'User', id }, me(req).id);
  res.json({
    user: { id: user.id, email: user.email, phone: user.phone, displayName: user.displayName, roles: json<Role[]>(user.roles, []), status: user.status, createdAt: user.createdAt },
    entitlement: await getEntitlement(id),
    orders: user.orders,
    subscriptions: user.subscriptions,
    coaching: user.coaching,
    overrides: user.overrides,
  });
});

adminRouter.post('/users/:id/status', requirePermission('users.manage'), async (req, res) => {
  const body = parse(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().min(3).max(500) }), req.body);
  const id = String(req.params.id);
  if (id === me(req).id) throw forbidden('You cannot change your own status');
  const user = await prisma.user.update({ where: { id }, data: { status: body.status } });
  await audit('user.status_changed', { kind: 'User', id }, me(req).id, body);
  res.json({ user: { id: user.id, status: user.status } });
});

adminRouter.post('/users/:id/roles', requirePermission('users.manage'), async (req, res) => {
  const body = parse(z.object({ roles: z.array(z.enum(ROLES)).min(1) }), req.body);
  const id = String(req.params.id);
  if (id === me(req).id) throw forbidden('You cannot change your own roles');
  await prisma.user.update({ where: { id }, data: { roles: JSON.stringify(body.roles) } });
  await audit('user.roles_changed', { kind: 'User', id }, me(req).id, body);
  res.json({ roles: body.roles });
});

adminRouter.post('/users/:id/override', requirePermission('entitlements.override'), async (req, res) => {
  const body = parse(z.object({ reason: z.string().min(3).max(500), days: z.number().int().min(1).max(365) }), req.body);
  const id = String(req.params.id);
  const o = await prisma.entitlementOverride.create({
    data: { userId: id, reason: body.reason, grantedById: me(req).id, expiresAt: addDays(new Date(), body.days) },
  });
  await audit('entitlement.override_granted', { kind: 'User', id }, me(req).id, body);
  res.status(201).json({ override: o, entitlement: await getEntitlement(id) });
});

adminRouter.post('/overrides/:id/revoke', requirePermission('entitlements.override'), async (req, res) => {
  const o = await prisma.entitlementOverride.update({ where: { id: String(req.params.id) }, data: { revokedAt: new Date() } });
  await audit('entitlement.override_revoked', { kind: 'User', id: o.userId }, me(req).id);
  res.json({ override: o });
});

// ───────── Trainer applications ─────────

adminRouter.get('/applications', requirePermission('trainers.review'), async (req, res) => {
  const q = parse(z.object({ status: z.string().optional() }), req.query);
  const apps = await prisma.trainerApplication.findMany({
    where: q.status ? { status: q.status } : { status: { notIn: ['REGISTERED'] } },
    include: { user: { select: { displayName: true, email: true, phone: true } }, documents: { select: { status: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  res.json({
    applications: apps.map((a) => ({
      id: a.id,
      status: a.status,
      submittedAt: a.submittedAt,
      updatedAt: a.updatedAt,
      name: a.user.displayName,
      contact: a.user.email ?? a.user.phone,
      documents: a.documents.length,
      documentsVerified: a.documents.filter((d) => d.status === 'VERIFIED').length,
    })),
  });
});

adminRouter.get('/applications/:id', requirePermission('trainers.review'), async (req, res) => {
  const app = await prisma.trainerApplication.findUnique({
    where: { id: String(req.params.id) },
    include: {
      user: { include: { trainerProfile: true } },
      documents: true,
      interviews: { orderBy: { scheduledAt: 'desc' } },
      history: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!app) throw notFound();
  const p = app.user.trainerProfile;
  const actions = allowedTransitions(app.status as ApplicationStatus, 'REVIEWER').filter(
    (t) => t !== 'APPROVED' || hasPermission(me(req).roles, 'trainers.approve'),
  );
  res.json({
    application: {
      id: app.id,
      status: app.status,
      statusReason: app.statusReason,
      submittedAt: app.submittedAt,
      name: app.user.displayName,
      contact: app.user.email ?? app.user.phone,
      profile: p && {
        bio: p.bio,
        location: p.location,
        yearsExperience: p.yearsExperience,
        languages: json<string[]>(p.languages, []),
        specialities: json<string[]>(p.specialities, []),
        qualifications: json<string[]>(p.qualifications, []),
      },
      documents: app.documents.map((d) => ({ id: d.id, kind: d.kind, fileName: d.fileName, status: d.status })),
      interviews: app.interviews,
      history: app.history,
      actions,
    },
  });
});

adminRouter.post('/applications/:id/transition', requirePermission('trainers.review'), async (req, res) => {
  const body = parse(
    z.object({
      to: z.enum(['UNDER_REVIEW', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED', 'DEACTIVATED']),
      note: z.string().max(1000).optional(),
      scheduledAt: z.coerce.date().optional(),
      assessment: z.string().max(4000).optional(),
      score: z.number().int().min(1).max(5).optional(),
    }),
    req.body,
  );
  const u = me(req);
  if (['APPROVED', 'SUSPENDED', 'DEACTIVATED'].includes(body.to) && !hasPermission(u.roles, 'trainers.approve'))
    throw forbidden('Only authorised approvers can make this decision');
  if (['REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED'].includes(body.to) && !body.note)
    throw badRequest('Add a reason the applicant can see');
  const app = await transitionApplication({ applicationId: String(req.params.id), actor: 'REVIEWER', actorId: u.id, ...body });
  if (body.to === 'INTERVIEW_SCHEDULED' && body.scheduledAt) {
    const owner = await prisma.trainerApplication.findUniqueOrThrow({ where: { id: String(req.params.id) }, select: { userId: true } });
    await notify(owner.userId, { kind: 'INTERVIEW_SCHEDULED', title: 'Interview scheduled', body: `Your in-app video interview is on ${when(body.scheduledAt)}. Join from the Application tab; the room opens 15 minutes before.`, link: '/application' });
  }
  res.json({ application: app });
});

adminRouter.post('/documents/:id/review', requirePermission('trainers.review'), async (req, res) => {
  const body = parse(z.object({ status: z.enum(['VERIFIED', 'REJECTED']) }), req.body);
  const doc = await prisma.verificationDocument.update({
    where: { id: String(req.params.id) },
    data: { status: body.status, reviewedById: me(req).id },
  });
  await audit('document.reviewed', { kind: 'VerificationDocument', id: doc.id }, me(req).id, body);
  res.json({ document: { id: doc.id, status: doc.status } });
});

// ───────── Content studio ─────────

const arr = z.array(z.string().max(80)).max(30);
const contentBase = {
  access: z.enum(['FREE', 'PREMIUM']).optional(),
  publishAt: z.coerce.date().nullable().optional(),
};
const contentSchemas = {
  exercises: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(2).max(120), instructions: z.string().min(10).max(4000),
    videoUrl: z.url().nullable().optional(), thumbnailUrl: z.url().nullable().optional(),
    sets: z.number().int().nullable().optional(), reps: z.number().int().nullable().optional(),
    durationSec: z.number().int().nullable().optional(), restSec: z.number().int().nullable().optional(),
    targetMuscles: arr.optional(), equipment: arr.optional(), commonMistakes: arr.optional(), alternatives: arr.optional(), safetyCues: arr.optional(),
    difficulty: z.enum(DIFFICULTIES).optional(), impact: z.enum(IMPACT_LEVELS).optional(), ...contentBase,
  }),
  workouts: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(2).max(120), description: z.string().max(2000),
    category: z.enum(WORKOUT_CATEGORIES), durationMin: z.number().int().min(1).max(240),
    thumbnailUrl: z.url().nullable().optional(),
    goals: arr.optional(), equipment: arr.optional(), muscleGroups: arr.optional(), accessibility: arr.optional(),
    difficulty: z.enum(DIFFICULTIES).optional(), location: z.enum(LOCATIONS).optional(), impact: z.enum(IMPACT_LEVELS).optional(),
    exercises: z.array(z.object({ exerciseId: z.string(), sets: z.number().int().optional(), reps: z.number().int().optional(), durationSec: z.number().int().optional(), restSec: z.number().int().optional() })).max(60).optional(),
    ...contentBase,
  }),
  meals: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(2).max(120), description: z.string().max(2000),
    mealType: z.enum(MEAL_TYPES), calories: z.number().int().min(0), proteinG: z.number().min(0), carbsG: z.number().min(0), fatG: z.number().min(0),
    cookMinutes: z.number().int().nullable().optional(), region: z.string().max(60).nullable().optional(), thumbnailUrl: z.url().nullable().optional(),
    dietary: arr.optional(), allergens: arr.optional(), ingredients: z.array(z.string().max(200)).max(60).optional(), steps: z.array(z.string().max(500)).max(40).optional(),
    isEstimate: z.boolean().optional(), ...contentBase,
  }),
  programmes: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(2).max(120), description: z.string().max(2000), weeks: z.number().int().min(1).max(52),
    prerequisites: z.string().max(1000).nullable().optional(), progression: z.string().max(2000).nullable().optional(),
    completionCriteria: z.string().max(1000).nullable().optional(), difficulty: z.enum(DIFFICULTIES).optional(), goal: z.string().max(40).nullable().optional(),
    ...contentBase,
  }),
} as const;
type ContentKind = keyof typeof contentSchemas;

// Minimal structural type over the four Prisma delegates used generically here.
interface Delegate {
  findMany(args: unknown): Promise<Record<string, unknown>[]>;
  findUnique(args: unknown): Promise<Record<string, unknown> | null>;
  create(args: unknown): Promise<Record<string, unknown>>;
  update(args: unknown): Promise<Record<string, unknown>>;
  updateMany(args: unknown): Promise<{ count: number }>;
  count(args: unknown): Promise<number>;
  groupBy(args: unknown): Promise<Array<{ status: string; _count: number }>>;
}
const delegates = {
  exercises: prisma.exercise,
  workouts: prisma.workout,
  meals: prisma.meal,
  programmes: prisma.programme,
} as unknown as Record<ContentKind, Delegate>;

function kindOf(raw: unknown): ContentKind {
  return parse(z.enum(['exercises', 'workouts', 'meals', 'programmes']), raw);
}
// Tag fields are native PostgreSQL arrays, so rows pass through unchanged.
const decode = (row: Record<string, unknown>) => row;

const contentListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  take: z.coerce.number().int().min(1).max(200).default(50),
});

function contentWhere(kind: ContentKind, q: { q?: string; status?: string }) {
  const titleField = kind === 'exercises' ? 'name' : 'title';
  return { ...(q.status ? { status: q.status } : {}), ...(q.q ? { [titleField]: { contains: q.q, mode: 'insensitive' } } : {}) };
}

adminRouter.get('/content/:kind', requirePermission('content.edit'), async (req, res) => {
  const kind = kindOf(req.params.kind);
  const q = parse(contentListQuery, req.query);
  const where = contentWhere(kind, q);
  const [rows, total, byStatus] = await Promise.all([
    delegates[kind].findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (q.page - 1) * q.take, take: q.take }),
    delegates[kind].count({ where }),
    delegates[kind].groupBy({ by: ['status'], _count: true }),
  ]);
  res.json({
    items: rows.map(decode),
    total,
    page: q.page,
    pages: Math.max(1, Math.ceil(total / q.take)),
    statusCounts: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
  });
});

/**
 * Bulk editorial action for imported content: either the listed ids, or every item matching the
 * current filter. Publishing needs content.publish and only applies to items already in review.
 * A workout is only published once every exercise in it is published, so unreviewed technique
 * instructions never reach members through a workout.
 */
adminRouter.post('/content/:kind/bulk-status', requirePermission('content.edit'), async (req, res) => {
  const kind = kindOf(req.params.kind);
  const body = parse(
    z
      .object({
        status: z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']),
        ids: z.array(z.string()).min(1).max(500).optional(),
        filter: contentListQuery.pick({ q: true, status: true }).optional(),
      })
      .refine((b) => !!b.ids !== !!b.filter, 'Send either ids or filter'),
    req.body,
  );
  const u = me(req);
  if (body.status === 'PUBLISHED' && !hasPermission(u.roles, 'content.publish'))
    throw forbidden('A qualified reviewer must publish this content');

  const scope: Record<string, unknown> = body.ids ? { id: { in: body.ids } } : contentWhere(kind, body.filter ?? {});
  const allowedFrom: Record<string, string[]> = {
    IN_REVIEW: ['DRAFT'],
    PUBLISHED: ['IN_REVIEW', 'ARCHIVED'],
    ARCHIVED: ['PUBLISHED'],
    DRAFT: ['IN_REVIEW', 'ARCHIVED'],
  };
  const where: Record<string, unknown> = { AND: [scope, { status: { in: allowedFrom[body.status] } }] };
  const matching = await delegates[kind].count({ where });
  if (body.status === 'PUBLISHED' && kind === 'workouts')
    (where.AND as unknown[]).push({ exercises: { every: { exercise: { status: 'PUBLISHED' } } } });

  const data: Record<string, unknown> = { status: body.status };
  if (body.status === 'PUBLISHED' && (kind === 'exercises' || kind === 'workouts')) data.reviewedById = u.id;
  const { count } = await delegates[kind].updateMany({ where, data });
  await audit('content.bulk_status_changed', { kind, id: 'bulk' }, u.id, {
    to: body.status, updated: count, skipped: matching - count, ...(body.ids ? { ids: body.ids.length } : { filter: body.filter }),
  });
  res.json({
    updated: count,
    skipped: matching - count,
    ...(matching - count > 0 && kind === 'workouts' && body.status === 'PUBLISHED'
      ? { note: 'Some workouts were skipped because they contain exercises that are not published yet. Publish those exercises first.' }
      : {}),
  });
});

adminRouter.get('/content/:kind/:id', requirePermission('content.edit'), async (req, res) => {
  const kind = kindOf(req.params.kind);
  const include = kind === 'workouts' ? { exercises: { orderBy: { position: 'asc' }, include: { exercise: { select: { name: true } } } } } : undefined;
  const row = await delegates[kind].findUnique({ where: { id: String(req.params.id) }, ...(include ? { include } : {}) });
  if (!row) throw notFound();
  res.json({ item: decode(row) });
});

async function saveContent(kind: ContentKind, id: string | null, body: unknown, actorId: string) {
  const schema = id ? contentSchemas[kind].partial() : contentSchemas[kind];
  const data = parse(schema, body) as Record<string, unknown>;
  const exercises = data.exercises as Array<Record<string, number | string>> | undefined;
  delete data.exercises;
  const encoded: Record<string, unknown> = { ...data };
  // Editing published content sends it back through review.
  if (id) encoded.status = 'DRAFT';

  const row = id
    ? await delegates[kind].update({ where: { id }, data: encoded })
    : await delegates[kind].create({ data: encoded });
  if (kind === 'workouts' && exercises) {
    await prisma.$transaction([
      prisma.workoutExercise.deleteMany({ where: { workoutId: row.id as string } }),
      prisma.workoutExercise.createMany({
        data: exercises.map((e, i) => ({ workoutId: row.id as string, position: i + 1, ...e }) as never),
      }),
    ]);
  }
  await audit(id ? 'content.updated' : 'content.created', { kind, id: row.id as string }, actorId);
  return decode(row);
}

adminRouter.post('/content/:kind', requirePermission('content.edit'), async (req, res) => {
  res.status(201).json({ item: await saveContent(kindOf(req.params.kind), null, req.body, me(req).id) });
});

adminRouter.put('/content/:kind/:id', requirePermission('content.edit'), async (req, res) => {
  res.json({ item: await saveContent(kindOf(req.params.kind), String(req.params.id), req.body, me(req).id) });
});

/** Editorial workflow: DRAFT → IN_REVIEW → PUBLISHED → ARCHIVED. Publishing needs content.publish. */
adminRouter.post('/content/:kind/:id/status', requirePermission('content.edit'), async (req, res) => {
  const kind = kindOf(req.params.kind);
  const body = parse(z.object({ status: z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']) }), req.body);
  const u = me(req);
  if (body.status === 'PUBLISHED' && !hasPermission(u.roles, 'content.publish'))
    throw forbidden('A qualified reviewer must publish this content');
  const id = String(req.params.id);
  const current = await delegates[kind].findUnique({ where: { id } });
  if (!current) throw notFound();
  if (body.status === 'PUBLISHED' && current.status !== 'IN_REVIEW' && current.status !== 'ARCHIVED')
    throw conflict('REVIEW_REQUIRED', 'Send content for review before publishing');
  if (body.status === 'PUBLISHED' && kind === 'workouts') {
    const unpublished = await prisma.workoutExercise.count({ where: { workoutId: id, exercise: { status: { not: 'PUBLISHED' } } } });
    if (unpublished > 0)
      throw conflict('EXERCISES_UNREVIEWED', `${unpublished} exercise(s) in this workout are not published yet. Publish them first.`);
  }
  const data: Record<string, unknown> = { status: body.status };
  if (body.status === 'PUBLISHED' && (kind === 'exercises' || kind === 'workouts')) data.reviewedById = u.id;
  const row = await delegates[kind].update({ where: { id }, data });
  await audit('content.status_changed', { kind, id }, u.id, { to: body.status });
  res.json({ item: decode(row) });
});

// ───────── Coaching operations ─────────

adminRouter.get('/packages', requirePermission('coaching.manage'), async (_req, res) => {
  res.json({ packages: (await prisma.package.findMany()).map((p) => ({ ...p, rules: json(p.rules, {}) })) });
});

adminRouter.put('/packages/:code', requirePermission('users.manage'), async (req, res) => {
  const body = parse(
    z.object({
      pricePaise: z.number().int().min(0).optional(),
      durationDays: z.number().int().min(1).max(365).optional(),
      active: z.boolean().optional(),
      rules: z
        .object({
          sessionsPerWeek: z.number().int().min(0).max(14).optional(),
          sessionMinutes: z.number().int().min(15).max(180).optional(),
          bookingNoticeHours: z.number().int().min(0).max(168).optional(),
          cancellationWindowHours: z.number().int().min(0).max(168).optional(),
          noShowPolicy: z.string().max(500).optional(),
          refundPolicy: z.string().max(1000).optional(),
        })
        .optional(),
    }),
    req.body,
  );
  const code = String(req.params.code);
  const { rules, ...fields } = body;
  const pkg = await prisma.package.update({
    where: { code },
    data: { ...fields, ...(rules ? { rules: JSON.stringify(rules) } : {}) },
  });
  await audit('package.updated', { kind: 'Package', id: pkg.id }, me(req).id, { code, ...body });
  res.json({ package: pkg });
});

adminRouter.get('/cohorts', requirePermission('coaching.manage'), async (_req, res) => {
  const cohorts = await prisma.cohort.findMany({
    orderBy: { startsAt: 'desc' },
    include: { trainer: { include: { user: { select: { displayName: true } } } }, _count: { select: { enrollments: { where: { status: 'WAITLISTED' } } } } },
  });
  res.json({
    cohorts: cohorts.map((c) => ({
      id: c.id, name: c.name, startsAt: c.startsAt, endsAt: c.endsAt, capacity: c.capacity, enrolled: c.enrolledCount,
      waitlisted: c._count.enrollments, status: c.status, schedule: c.schedule, sessionMinutes: c.sessionMinutes,
      trainerId: c.trainerId, trainerName: c.trainer?.user.displayName ?? null,
    })),
  });
});

adminRouter.post('/cohorts', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(
    z.object({
      name: z.string().min(3).max(80),
      startsAt: z.coerce.date(),
      capacity: z.number().int().min(1).max(GROUP_COHORT_MAX_MEMBERS).default(GROUP_COHORT_MAX_MEMBERS),
      schedule: z.string().max(200).default(''),
      sessionMinutes: z.number().int().min(60).max(75).default(60),
      trainerId: z.string().optional(),
    }),
    req.body,
  );
  if (body.trainerId) await assertTrainerReady(body.trainerId);
  const cohort = await prisma.cohort.create({ data: { ...body, endsAt: addDays(body.startsAt, 90) } });
  await prisma.community.create({ data: { kind: 'PROGRAMME', name: `${body.name} community`, cohortId: cohort.id } });
  await audit('cohort.created', { kind: 'Cohort', id: cohort.id }, me(req).id);
  res.status(201).json({ cohort });
});

async function assertTrainerReady(trainerId: string) {
  const [app, profile, slots] = await Promise.all([
    prisma.trainerApplication.findUnique({ where: { userId: trainerId } }),
    prisma.trainerProfile.findUnique({ where: { userId: trainerId } }),
    prisma.availability.count({ where: { trainerId } }),
  ]);
  const blockers = assignmentBlockers({
    applicationStatus: (app?.status ?? 'REGISTERED') as ApplicationStatus,
    agreementAcceptedAt: profile?.agreementAcceptedAt ?? null,
    payoutVerifiedAt: profile?.payoutVerifiedAt ?? null,
    hasAvailability: slots > 0,
  });
  if (blockers.length) throw conflict('TRAINER_NOT_READY', blockers.join(' '), { blockers });
  return profile!;
}

adminRouter.get('/trainers', requirePermission('coaching.manage'), async (_req, res) => {
  const rows = await prisma.trainerProfile.findMany({
    where: { user: { application: { status: 'APPROVED' } } },
    include: {
      user: { select: { displayName: true } },
      _count: { select: { assignments: { where: { status: { in: ['OFFERED', 'ACCEPTED'] } } }, availability: true } },
    },
  });
  res.json({
    trainers: rows.map((t) => ({
      id: t.userId,
      name: t.user.displayName,
      languages: json<string[]>(t.languages, []),
      specialities: json<string[]>(t.specialities, []),
      activeClients: t._count.assignments,
      maxActiveClients: t.maxActiveClients,
      ready: !!t.agreementAcceptedAt && !!t.payoutVerifiedAt && t._count.availability > 0,
    })),
  });
});

adminRouter.get('/assignments', requirePermission('coaching.manage'), async (_req, res) => {
  const rows = await prisma.assignment.findMany({
    where: { status: { not: 'ENDED' } },
    orderBy: { createdAt: 'asc' },
    include: { member: { select: { displayName: true, email: true, phone: true } }, trainer: { include: { user: { select: { displayName: true } } } } },
  });
  res.json({
    assignments: rows.map((a) => ({
      id: a.id, status: a.status, createdAt: a.createdAt, respondBy: a.respondBy,
      member: a.member.displayName ?? a.member.email ?? a.member.phone,
      trainer: a.trainer?.user.displayName ?? null,
      preferences: json(a.preferences, {}),
    })),
  });
});

/** Admin-assisted matching for the initial 80–100 trainers (PRD §06). */
adminRouter.post('/assignments/:id/assign', requirePermission('coaching.manage'), async (req, res) => {
  const { trainerId } = parse(z.object({ trainerId: z.string() }), req.body);
  const a = await prisma.assignment.findUnique({ where: { id: String(req.params.id) } });
  if (!a) throw notFound();
  if (!['AWAITING_TRAINER', 'OFFERED', 'ACCEPTED'].includes(a.status)) throw conflict('ENDED', 'Assignment has ended');
  const profile = await assertTrainerReady(trainerId);
  const load = await prisma.assignment.count({ where: { trainerId, status: { in: ['OFFERED', 'ACCEPTED'] } } });
  if (load >= profile.maxActiveClients) throw conflict('TRAINER_AT_CAPACITY', 'Trainer is at capacity');
  const updated = await prisma.assignment.update({
    where: { id: a.id },
    data: { trainerId, status: 'OFFERED', offeredAt: new Date(), respondBy: addDays(new Date(), 1), acceptedAt: null },
  });
  await audit(a.trainerId ? 'assignment.reassigned' : 'assignment.offered', { kind: 'Assignment', id: a.id }, me(req).id, { trainerId, previous: a.trainerId });
  res.json({ assignment: updated });
});

// ───────── Finance ─────────

adminRouter.get('/orders', requirePermission('finance.read'), async (req, res) => {
  const q = parse(page.extend({ status: z.string().optional() }), req.query);
  const orders = await prisma.order.findMany({
    where: q.status ? { status: q.status } : {},
    orderBy: { createdAt: 'desc' },
    take: q.take,
    include: { package: { select: { name: true, code: true } }, user: { select: { displayName: true, email: true, phone: true } }, payments: true },
  });
  res.json({
    orders: orders.map((o) => ({
      id: o.id, status: o.status, amountPaise: o.amountPaise, channel: o.channel, createdAt: o.createdAt,
      product: o.package.name, customer: o.user.displayName ?? o.user.email ?? o.user.phone,
      payments: o.payments.map((p) => ({ id: p.id, status: p.status, amountPaise: p.amountPaise, receiptNumber: p.receiptNumber, createdAt: p.createdAt })),
    })),
  });
});

adminRouter.post('/orders/:id/refund', requirePermission('finance.refund'), async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(3).max(500) }), req.body);
  res.json({ order: await refundOrder(String(req.params.id), me(req).id, reason) });
});

// ───────── Audit & jobs ─────────

adminRouter.get('/audit', requirePermission('audit.read'), async (req, res) => {
  const q = parse(page.extend({ targetId: z.string().optional() }), req.query);
  const events = await prisma.auditEvent.findMany({
    where: q.targetId ? { targetId: q.targetId } : {},
    orderBy: { createdAt: 'desc' },
    take: q.take,
    include: { actor: { select: { displayName: true, email: true } } },
  });
  res.json({ events: events.map((e) => ({ ...e, meta: json(e.meta, {}), actor: e.actor?.displayName ?? e.actor?.email ?? 'system' })) });
});

adminRouter.post('/jobs/lifecycle', requirePermission('users.manage'), async (req, res) => {
  const result = await runLifecycle();
  await audit('job.lifecycle_run', { kind: 'Job', id: 'lifecycle' }, me(req).id, result);
  res.json({ result });
});

// ───────── AI coach safety & cost (PRD §05, §10) ─────────

adminRouter.get('/ai/overview', requirePermission('moderation.manage'), async (_req, res) => {
  const since30 = addDays(new Date(), -30);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [byModel30, byModelToday, members, replies, fallbacks, escalated, filtered, openReports, events] = await Promise.all([
    prisma.aiMessage.groupBy({ by: ['model'], where: { role: 'assistant', createdAt: { gte: since30 } }, _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true }, _count: true }),
    prisma.aiMessage.groupBy({ by: ['model'], where: { role: 'assistant', createdAt: { gte: today } }, _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true } }),
    prisma.aiConversation.findMany({ where: { updatedAt: { gte: since30 } }, distinct: ['userId'], select: { userId: true } }),
    prisma.aiMessage.count({ where: { role: 'assistant', createdAt: { gte: since30 } } }),
    prisma.aiMessage.count({ where: { role: 'assistant', fallback: true, createdAt: { gte: since30 } } }),
    prisma.aiMessage.count({ where: { role: 'assistant', safety: 'ESCALATED', createdAt: { gte: since30 } } }),
    prisma.aiMessage.count({ where: { role: 'assistant', safety: 'FILTERED', createdAt: { gte: since30 } } }),
    prisma.aiFeedback.count({ where: { status: 'OPEN', rating: { in: ['REPORT', 'NOT_HELPFUL'] } } }),
    prisma.aiPolicyEvent.groupBy({ by: ['kind', 'category'], where: { createdAt: { gte: since30 } }, _count: true }),
  ]);
  const cost = (rows: typeof byModelToday) =>
    rows.reduce((s, r) => s + estimateCostUsd(r.model, { inputTokens: r._sum.inputTokens ?? 0, outputTokens: r._sum.outputTokens ?? 0, cacheReadTokens: r._sum.cacheReadTokens ?? 0 }), 0);
  res.json({
    configured: !!env.anthropicApiKey,
    model: env.aiModel,
    dailyBudgetUsd: env.aiDailyBudgetUsd,
    limits: { free: env.aiFreeDailyMessages, premium: env.aiPremiumDailyMessages },
    last30Days: {
      replies,
      members: members.length,
      fallbacks,
      escalated,
      filtered,
      inputTokens: byModel30.reduce((s, r) => s + (r._sum.inputTokens ?? 0), 0),
      outputTokens: byModel30.reduce((s, r) => s + (r._sum.outputTokens ?? 0), 0),
      costUsd: Math.round(cost(byModel30) * 100) / 100,
    },
    todayCostUsd: Math.round(cost(byModelToday) * 1000) / 1000,
    openReports,
    events: events.map((e) => ({ kind: e.kind, category: e.category, count: e._count })).sort((a, b) => b.count - a.count),
  });
});

/** Human review queue: replies members reported or marked unhelpful (they chose to send these). */
adminRouter.get('/ai/reports', requirePermission('moderation.manage'), async (req, res) => {
  const q = parse(page.extend({ status: z.enum(['OPEN', 'REVIEWED', 'ACTIONED']).default('OPEN') }), req.query);
  const rows = await prisma.aiFeedback.findMany({
    where: { status: q.status, rating: { in: ['REPORT', 'NOT_HELPFUL'] } },
    orderBy: { createdAt: 'desc' },
    take: q.take,
    include: { message: { select: { id: true, content: true, suggestions: true, safety: true, fallback: true, model: true, promptVersion: true, createdAt: true, conversationId: true } } },
  });
  const questions = await Promise.all(
    rows.map((r) =>
      prisma.aiMessage.findFirst({
        where: { conversationId: r.message.conversationId, role: 'user', createdAt: { lte: r.message.createdAt } },
        orderBy: { createdAt: 'desc' },
        select: { content: true },
      }),
    ),
  );
  res.json({
    reports: rows.map((r, i) => ({
      id: r.id, rating: r.rating, reason: r.reason, comment: r.comment, status: r.status, reviewNote: r.reviewNote, createdAt: r.createdAt,
      question: questions[i]?.content ?? null,
      reply: { content: r.message.content, suggestions: r.message.suggestions, safety: r.message.safety, fallback: r.message.fallback, model: r.message.model, promptVersion: r.message.promptVersion },
    })),
  });
});

adminRouter.post('/ai/reports/:id/review', requirePermission('moderation.manage'), async (req, res) => {
  const body = parse(z.object({ status: z.enum(['REVIEWED', 'ACTIONED']), note: z.string().trim().min(3).max(500) }), req.body);
  const row = await prisma.aiFeedback.findUnique({ where: { id: String(req.params.id) } });
  if (!row) throw notFound('Report not found');
  const updated = await prisma.aiFeedback.update({ where: { id: row.id }, data: { status: body.status, reviewNote: body.note, reviewedById: me(req).id, reviewedAt: new Date() } });
  await audit('ai.report_reviewed', { kind: 'AiFeedback', id: row.id }, me(req).id, { status: body.status });
  res.json({ report: { id: updated.id, status: updated.status } });
});

/** Policy events carry a category only, never the member's words. */
adminRouter.get('/ai/events', requirePermission('moderation.manage'), async (req, res) => {
  const q = parse(page.extend({ kind: z.string().max(40).optional(), status: z.enum(['OPEN', 'REVIEWED']).optional() }), req.query);
  const events = await prisma.aiPolicyEvent.findMany({
    where: { ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status } : {}) },
    orderBy: { createdAt: 'desc' },
    take: q.take,
    select: { id: true, kind: true, category: true, status: true, createdAt: true },
  });
  res.json({ events });
});

adminRouter.post('/ai/events/:id/review', requirePermission('moderation.manage'), async (req, res) => {
  const row = await prisma.aiPolicyEvent.findUnique({ where: { id: String(req.params.id) } });
  if (!row) throw notFound('Event not found');
  await prisma.aiPolicyEvent.update({ where: { id: row.id }, data: { status: 'REVIEWED' } });
  await audit('ai.event_reviewed', { kind: 'AiPolicyEvent', id: row.id }, me(req).id, { kind: row.kind });
  res.json({ reviewed: true });
});
