import { Router } from 'express';
import { z } from 'zod';
import { DIFFICULTIES, GOALS, LOCATIONS, MOODS, type Role } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth } from '../lib/auth';
import { CONSENT_PURPOSES, hasConsent } from '../lib/consent';
import { json, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';
import { recommendForMood } from '../services/recommend';
import { recordActivity } from '../services/challenges';
import { removeMedia } from '../services/media';

export const meRouter = Router();
meRouter.use(requireAuth);

function serializeProfile(p: Awaited<ReturnType<typeof prisma.memberProfile.findUnique>>) {
  if (!p) return null;
  return {
    ...p,
    goals: json<string[]>(p.goals, []),
    equipment: json<string[]>(p.equipment, []),
    allergies: json<string[]>(p.allergies, []),
  };
}

meRouter.get('/', async (req, res) => {
  const u = me(req);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: u.id },
    include: { memberProfile: true, application: { select: { status: true } } },
  });
  res.json({
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      displayName: user.displayName,
      roles: json<Role[]>(user.roles, []),
      timezone: user.timezone,
      language: user.language,
    },
    profile: serializeProfile(user.memberProfile),
    entitlement: await getEntitlement(u.id),
    trainerApplicationStatus: user.application?.status ?? null,
  });
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  language: z.string().max(10).optional(),
  timezone: z.string().max(64).optional(),
  ageRange: z.enum(['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+']).optional(),
  location: z.string().max(120).optional(),
  goals: z.array(z.enum(GOALS)).max(6).optional(),
  experience: z.enum(DIFFICULTIES).optional(),
  workoutSetting: z.enum(LOCATIONS).optional(),
  equipment: z.array(z.string().max(40)).max(20).optional(),
  minutesPerDay: z.number().int().min(5).max(240).optional(),
  daysPerWeek: z.number().int().min(1).max(7).optional(),
  // Optional health data — saved only when HEALTH_DATA consent is granted.
  heightCm: z.number().min(80).max(250).optional(),
  weightKg: z.number().min(25).max(350).optional(),
  dietaryPreference: z.string().max(40).optional(),
  allergies: z.array(z.string().max(40)).max(20).optional(),
  injuries: z.string().max(500).optional(),
  limitations: z.string().max(500).optional(),
  completeOnboarding: z.boolean().optional(),
});

const HEALTH_FIELDS = ['heightCm', 'weightKg', 'dietaryPreference', 'allergies', 'injuries', 'limitations'] as const;

meRouter.put('/profile', async (req, res) => {
  const u = me(req);
  const body = parse(profileSchema, req.body);
  const { displayName, language, timezone, completeOnboarding, goals, equipment, allergies, ...rest } = body;

  const healthConsent = await hasConsent(u.id, 'HEALTH_DATA');
  const data: Record<string, unknown> = { ...rest };
  if (goals) data.goals = JSON.stringify(goals);
  if (equipment) data.equipment = JSON.stringify(equipment);
  if (allergies) data.allergies = JSON.stringify(allergies);
  const skippedHealth: string[] = [];
  if (!healthConsent) {
    for (const f of HEALTH_FIELDS) {
      if (f in data) {
        delete data[f];
        skippedHealth.push(f);
      }
    }
  }
  if (completeOnboarding) data.onboardingCompletedAt = new Date();

  await prisma.user.update({ where: { id: u.id }, data: { displayName, language, timezone } });
  const profile = await prisma.memberProfile.upsert({
    where: { userId: u.id },
    create: { userId: u.id, ...data },
    update: data,
  });
  res.json({ profile: serializeProfile(profile), skippedHealthFields: skippedHealth });
});

meRouter.post('/consents', async (req, res) => {
  const u = me(req);
  const body = parse(
    z.object({
      purpose: z.enum(CONSENT_PURPOSES),
      granted: z.boolean(),
    }),
    req.body,
  );
  const consent = await prisma.consent.create({ data: { userId: u.id, ...body } });
  await audit('consent.changed', { kind: 'User', id: u.id }, u.id, body);
  res.status(201).json({ consent });
});

meRouter.get('/consents', async (req, res) => {
  const u = me(req);
  const rows = await prisma.consent.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' } });
  const latest: Record<string, boolean> = {};
  for (const r of rows) if (!(r.purpose in latest)) latest[r.purpose] = r.granted;
  res.json({ consents: latest });
});

/** Mood check-in: optional, private, never shared without permission (PRD §05). */
meRouter.post('/mood', async (req, res) => {
  const u = me(req);
  const body = parse(z.object({ mood: z.enum(MOODS), note: z.string().max(280).optional() }), req.body);
  const log = await prisma.moodLog.create({ data: { userId: u.id, ...body } });
  res.status(201).json({ mood: log, recommendation: await recommendForMood(u.id, body.mood) });
});

/** Workout completion. `clientId` makes offline sync on reconnect idempotent. */
meRouter.post('/workout-logs', async (req, res) => {
  const u = me(req);
  const body = parse(
    z.object({
      clientId: z.string().min(8).max(64),
      workoutId: z.string(),
      completedAt: z.coerce.date(),
      durationSec: z.number().int().min(0).max(6 * 3600).optional(),
      perceivedEffort: z.number().int().min(1).max(10).optional(),
      details: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
    }),
    req.body,
  );
  const log = await prisma.workoutLog.upsert({
    where: { userId_clientId: { userId: u.id, clientId: body.clientId } },
    create: { ...body, userId: u.id, details: JSON.stringify(body.details ?? []) },
    update: {},
  });
  // A completed workout counts as an active day in any challenge the member has joined.
  await recordActivity(u.id, body.completedAt, 'WORKOUT');
  res.status(201).json({ log });
});

meRouter.get('/workout-logs', async (req, res) => {
  const u = me(req);
  const logs = await prisma.workoutLog.findMany({
    where: { userId: u.id },
    orderBy: { completedAt: 'desc' },
    take: 50,
    include: { workout: { select: { title: true, slug: true, durationMin: true, category: true } } },
  });
  res.json({ logs });
});

/** Today screen: plan, next workout, mood and upcoming coaching (PRD §02). */
meRouter.get('/today', async (req, res) => {
  const u = me(req);
  const [entitlement, lastMood, recent, assignment, user] = await Promise.all([
    getEntitlement(u.id),
    prisma.moodLog.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' } }),
    prisma.workoutLog.count({ where: { userId: u.id, completedAt: { gte: new Date(Date.now() - 7 * 86400000) } } }),
    prisma.assignment.findFirst({
      where: { memberId: u.id, status: { in: ['AWAITING_TRAINER', 'OFFERED', 'ACCEPTED'] } },
      include: { trainer: { include: { user: { select: { displayName: true } } } } },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { displayName: true, memberProfile: { select: { daysPerWeek: true } } } }),
  ]);
  const moodToday = lastMood && lastMood.createdAt.toDateString() === new Date().toDateString() ? lastMood : null;
  res.json({
    displayName: user.displayName,
    weeklyGoal: user.memberProfile?.daysPerWeek ?? 3,
    entitlement,
    moodToday,
    workoutsThisWeek: recent,
    recommendation: await recommendForMood(u.id, moodToday?.mood ?? null),
    coaching: assignment
      ? { status: assignment.status, trainerName: assignment.trainer?.user.displayName ?? null }
      : null,
  });
});

/** Export personal records (PRD §04). */
meRouter.get('/export', async (req, res) => {
  const u = me(req);
  const data = await prisma.user.findUniqueOrThrow({
    where: { id: u.id },
    include: {
      memberProfile: true,
      consents: true,
      workoutLogs: true,
      moodLogs: true,
      foodLogs: true,
      waterLogs: true,
      stepDays: true,
      measurements: true,
      savedMeals: true,
      favourites: true,
      aiConversations: { include: { messages: { select: { role: true, content: true, suggestions: true, safety: true, fallback: true, createdAt: true } } } },
      aiFeedback: { select: { messageId: true, rating: true, reason: true, comment: true, createdAt: true } },
      posts: { select: { kind: true, body: true, status: true, createdAt: true } },
      comments: { select: { body: true, status: true, createdAt: true } },
      messages: { select: { body: true, kind: true, createdAt: true } },
      challengeEntries: { select: { challengeId: true, status: true, activeDays: true, joinedAt: true } },
      orders: { include: { payments: true } },
      subscriptions: true,
      coaching: true,
    },
  });
  res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
  res.json({ exportedAt: new Date().toISOString(), data });
});

/** Account deletion: anonymise identity, remove personal records, stop renewals. */
meRouter.delete('/', async (req, res) => {
  const u = me(req);
  await prisma.$transaction([
    prisma.moodLog.deleteMany({ where: { userId: u.id } }),
    prisma.foodLog.deleteMany({ where: { userId: u.id } }),
    prisma.waterLog.deleteMany({ where: { userId: u.id } }),
    prisma.stepDay.deleteMany({ where: { userId: u.id } }),
    prisma.measurement.deleteMany({ where: { userId: u.id } }),
    prisma.workoutLog.deleteMany({ where: { userId: u.id } }),
    prisma.favourite.deleteMany({ where: { userId: u.id } }),
    prisma.savedMeal.deleteMany({ where: { userId: u.id } }),
    prisma.aiFeedback.deleteMany({ where: { userId: u.id } }),
    prisma.aiConversation.deleteMany({ where: { userId: u.id } }),
    prisma.aiPolicyEvent.updateMany({ where: { userId: u.id }, data: { userId: null } }),
    // Community and chat: content is withdrawn, memberships closed, device tokens forgotten.
    prisma.post.updateMany({ where: { authorId: u.id }, data: { status: 'REMOVED', removedReason: 'Account deleted' } }),
    prisma.comment.updateMany({ where: { authorId: u.id }, data: { status: 'REMOVED' } }),
    prisma.message.updateMany({ where: { senderId: u.id }, data: { status: 'REMOVED' } }),
    prisma.reaction.deleteMany({ where: { userId: u.id } }),
    prisma.conversationMember.updateMany({ where: { userId: u.id }, data: { active: false, leftAt: new Date() } }),
    prisma.challengeEntry.deleteMany({ where: { userId: u.id } }),
    prisma.userBadge.deleteMany({ where: { userId: u.id } }),
    prisma.pushToken.deleteMany({ where: { userId: u.id } }),
    prisma.block.deleteMany({ where: { OR: [{ blockerId: u.id }, { blockedId: u.id }] } }),
    prisma.mediaAsset.updateMany({ where: { ownerId: u.id }, data: { status: 'REMOVED' } }),
    prisma.memberProfile.deleteMany({ where: { userId: u.id } }),
    prisma.subscription.updateMany({ where: { userId: u.id, status: 'ACTIVE' }, data: { status: 'CANCELED', cancelAtPeriodEnd: true } }),
    // Orders and payments are retained for financial record-keeping, detached from identity.
    prisma.user.update({
      where: { id: u.id },
      data: { email: null, phone: null, displayName: 'Deleted user', status: 'DELETED', deletedAt: new Date() },
    }),
  ]);
  // Delete stored photos from object storage as well (not just hide them).
  const media = await prisma.mediaAsset.findMany({ where: { ownerId: u.id }, select: { id: true } });
  if (media.length) await removeMedia(media.map((m) => m.id)).catch(() => undefined);
  await audit('user.deleted', { kind: 'User', id: u.id }, u.id);
  res.json({ deleted: true });
});
