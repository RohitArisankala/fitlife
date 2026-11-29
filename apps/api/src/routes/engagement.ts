import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { localDay } from '../lib/day';
import { conflict, notFound, parse } from '../lib/http';
import { joinChallenge, recordActivity } from '../services/challenges';
import { confirmUpload, createUpload, mediaConfigured } from '../services/media';
import { createReport, GUIDELINES } from '../services/moderation';

/** Member-side engagement: challenges, badges, media uploads, reports, appeals and push tokens. */
export const engagementRouter = Router();
// Mounted at the root, so sign-in is required on these paths only (public routes stay public).
engagementRouter.use(['/challenges', '/me/badges', '/media', '/reports', '/safety', '/appeals', '/me/push-tokens'], requireAuth);

// ───────── Challenges & badges ─────────

const first = (n: string | null | undefined) => n?.split(' ')[0] ?? 'Member';

engagementRouter.get('/challenges', async (req, res) => {
  const u = me(req);
  const [list, mine] = await Promise.all([
    prisma.challenge.findMany({ where: { status: { in: ['PUBLISHED', 'COMPLETED'] } }, orderBy: { startsAt: 'desc' }, take: 20, include: { _count: { select: { entries: true } } } }),
    prisma.challengeEntry.findMany({ where: { userId: u.id } }),
  ]);
  res.json({
    challenges: list.map((c) => {
      const e = mine.find((x) => x.challengeId === c.id);
      return {
        id: c.id, title: c.title, description: c.description, startsAt: c.startsAt, endsAt: c.endsAt, joinBy: c.joinBy, status: c.status,
        activeDaysRequired: c.activeDaysRequired, rewardPremiumDays: c.rewardPremiumDays, participants: c._count.entries,
        entry: e ? { status: e.status, activeDays: e.activeDays, showOnLeaderboard: e.showOnLeaderboard } : null,
      };
    }),
  });
});

engagementRouter.get('/challenges/:id', async (req, res) => {
  const u = me(req);
  const c = await prisma.challenge.findUnique({ where: { id: String(req.params.id) } });
  if (!c || c.status === 'DRAFT' || c.status === 'CANCELED') throw notFound('Challenge not found');
  const [entry, board] = await Promise.all([
    prisma.challengeEntry.findUnique({ where: { challengeId_userId: { challengeId: c.id, userId: u.id } }, include: { checkIns: { orderBy: { day: 'asc' } } } }),
    prisma.challengeEntry.findMany({ where: { challengeId: c.id, showOnLeaderboard: true, status: { in: ['ACTIVE', 'COMPLETED'] } }, orderBy: { activeDays: 'desc' }, take: 20, include: { user: { select: { displayName: true } } } }),
  ]);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true } });
  const today = localDay(new Date(), user.timezone);
  const totalDays = Math.round((c.endsAt.getTime() - c.startsAt.getTime()) / 86400000);
  const elapsed = Math.max(0, Math.min(totalDays, Math.ceil((Date.now() - c.startsAt.getTime()) / 86400000)));
  res.json({
    challenge: { id: c.id, title: c.title, description: c.description, rules: c.rules, startsAt: c.startsAt, endsAt: c.endsAt, joinBy: c.joinBy, status: c.status, activeDaysRequired: c.activeDaysRequired, rewardPremiumDays: c.rewardPremiumDays, totalDays, elapsedDays: elapsed },
    entry: entry && {
      status: entry.status, activeDays: entry.activeDays, showOnLeaderboard: entry.showOnLeaderboard, rewardGrantedAt: entry.rewardGrantedAt,
      checkedInToday: entry.checkIns.some((x) => x.day === today),
      days: entry.checkIns.map((x) => ({ day: x.day, source: x.source })),
      needed: Math.max(c.activeDaysRequired - entry.activeDays, 0),
      daysLeft: Math.max(totalDays - elapsed, 0),
    },
    // Leaderboard by consistency only (active days), first names, opt-in.
    leaderboard: board.map((b, i) => ({ rank: i + 1, name: first(b.user.displayName), activeDays: b.activeDays, you: b.userId === u.id })),
  });
});

engagementRouter.post('/challenges/:id/join', async (req, res) => {
  const body = parse(z.object({ showOnLeaderboard: z.boolean().default(false) }), req.body ?? {});
  const e = await joinChallenge(me(req).id, String(req.params.id), body.showOnLeaderboard);
  res.status(201).json({ entry: { status: e.status, activeDays: e.activeDays } });
});

engagementRouter.post('/challenges/:id/withdraw', async (req, res) => {
  const u = me(req);
  const r = await prisma.challengeEntry.updateMany({ where: { challengeId: String(req.params.id), userId: u.id, status: 'ACTIVE' }, data: { status: 'WITHDRAWN' } });
  if (r.count === 0) throw notFound('You are not in this challenge');
  res.json({ withdrawn: true });
});

engagementRouter.put('/challenges/:id/leaderboard', async (req, res) => {
  const body = parse(z.object({ show: z.boolean() }), req.body);
  const u = me(req);
  await prisma.challengeEntry.updateMany({ where: { challengeId: String(req.params.id), userId: u.id }, data: { showOnLeaderboard: body.show } });
  res.json({ showOnLeaderboard: body.show });
});

/** Manual daily check-in ("I was active today": a walk, yoga, sport…). One per day. */
engagementRouter.post('/challenges/:id/check-in', async (req, res) => {
  const body = parse(z.object({ note: z.string().trim().max(200).optional() }), req.body ?? {});
  const u = me(req);
  const e = await prisma.challengeEntry.findUnique({ where: { challengeId_userId: { challengeId: String(req.params.id), userId: u.id } } });
  if (!e || e.status !== 'ACTIVE') throw notFound('Join the challenge first');
  const added = await recordActivity(u.id, new Date(), 'CHECK_IN', body.note);
  if (!added) throw conflict('ALREADY_COUNTED', 'Today already counts as an active day. See you tomorrow!');
  res.status(201).json({ ok: true });
});

engagementRouter.get('/me/badges', async (req, res) => {
  const badges = await prisma.userBadge.findMany({ where: { userId: me(req).id }, orderBy: { earnedAt: 'desc' } });
  res.json({ badges: badges.map((b) => ({ code: b.code, title: b.title, earnedAt: b.earnedAt })) });
});

// ───────── Media uploads ─────────

engagementRouter.get('/media/status', (_req, res) => {
  res.json({ configured: mediaConfigured() });
});

engagementRouter.post('/media/uploads', async (req, res) => {
  const body = parse(z.object({ purpose: z.enum(['CHAT', 'POST', 'PROGRESS_PHOTO']), mimeType: z.string().max(40) }), req.body);
  res.status(201).json(await createUpload(me(req).id, body.purpose, body.mimeType));
});

engagementRouter.post('/media/:id/confirm', async (req, res) => {
  const a = await confirmUpload(me(req).id, String(req.params.id));
  res.json({ mediaId: a.id, status: a.status });
});

// ───────── Safety: reports, restrictions, appeals ─────────

engagementRouter.post('/reports', async (req, res) => {
  const body = parse(
    z.object({
      targetKind: z.enum(['POST', 'COMMENT', 'MESSAGE', 'USER']),
      targetId: z.string(),
      reason: z.enum(['harassment', 'spam', 'off_platform', 'inappropriate', 'unsafe', 'other']),
      details: z.string().trim().max(500).optional(),
    }),
    req.body,
  );
  const r = await createReport(me(req).id, body);
  res.status(201).json({ report: { id: r.id, status: r.status }, message: 'Thanks. Our moderators will review this. The person is not told who reported them.' });
});

engagementRouter.get('/safety', async (req, res) => {
  const u = me(req);
  const [restrictions, decisions, appeals] = await Promise.all([
    prisma.userRestriction.findMany({ where: { userId: u.id, revokedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }, orderBy: { createdAt: 'desc' } }),
    prisma.report.findMany({ where: { subjectUserId: u.id, status: 'ACTIONED' }, orderBy: { resolvedAt: 'desc' }, take: 20 }),
    prisma.appeal.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  res.json({
    guidelines: GUIDELINES,
    restrictions: restrictions.map((r) => ({ id: r.id, kind: r.kind, reason: r.reason, endsAt: r.endsAt, createdAt: r.createdAt })),
    // Decisions about the member's own content, without revealing who reported it.
    decisions: decisions.map((d) => ({ reportId: d.id, targetKind: d.targetKind, action: d.action, reason: d.resolution, decidedAt: d.resolvedAt })),
    appeals: appeals.map((a) => ({ id: a.id, status: a.status, body: a.body, decisionNote: a.decisionNote, createdAt: a.createdAt })),
  });
});

engagementRouter.post('/appeals', async (req, res) => {
  const body = parse(z.object({ reportId: z.string().optional(), restrictionId: z.string().optional(), body: z.string().trim().min(10).max(1500) }).refine((b) => b.reportId || b.restrictionId, 'Choose the decision you are appealing'), req.body);
  const u = me(req);
  if (body.reportId) {
    const r = await prisma.report.findUnique({ where: { id: body.reportId } });
    if (!r || r.subjectUserId !== u.id || r.status !== 'ACTIONED') throw notFound('Decision not found');
  }
  if (body.restrictionId) {
    const r = await prisma.userRestriction.findUnique({ where: { id: body.restrictionId } });
    if (!r || r.userId !== u.id) throw notFound('Restriction not found');
  }
  const open = await prisma.appeal.findFirst({ where: { userId: u.id, status: 'OPEN', OR: [{ reportId: body.reportId ?? '__' }, { restrictionId: body.restrictionId ?? '__' }] } });
  if (open) throw conflict('ALREADY_APPEALED', 'You already have an open appeal for this decision.');
  const a = await prisma.appeal.create({ data: { userId: u.id, reportId: body.reportId ?? null, restrictionId: body.restrictionId ?? null, body: body.body } });
  if (body.reportId) await prisma.report.update({ where: { id: body.reportId }, data: { status: 'APPEALED' } });
  res.status(201).json({ appeal: { id: a.id, status: a.status }, message: 'Appeal received. A moderator will review it and reply in your inbox.' });
});

// ───────── Push tokens ─────────

engagementRouter.post('/me/push-tokens', async (req, res) => {
  const body = parse(z.object({ token: z.string().min(20).max(4096), platform: z.enum(['android', 'ios']), app: z.enum(['member', 'trainer']) }), req.body);
  const u = me(req);
  await prisma.pushToken.upsert({
    where: { token: body.token },
    create: { userId: u.id, token: body.token, platform: body.platform, app: body.app },
    update: { userId: u.id, platform: body.platform, app: body.app, disabledAt: null, lastSeenAt: new Date() },
  });
  res.status(201).json({ ok: true });
});

engagementRouter.delete('/me/push-tokens', async (req, res) => {
  const body = parse(z.object({ token: z.string().min(20).max(4096) }), req.body);
  await prisma.pushToken.deleteMany({ where: { token: body.token, userId: me(req).id } });
  res.json({ ok: true });
});
