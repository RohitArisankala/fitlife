import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth, requirePermission, requireStaff } from '../lib/auth';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http';
import { analytics } from '../services/analytics';
import { finalizeChallenge } from '../services/challenges';
import { signedUrls } from '../services/media';
import { decideAppeal, decideReport } from '../services/moderation';
import { notifyMany } from '../services/notify';

/** Moderation, challenges, trainer community and analytics for the operations console (PRD §09/§10). */
export const adminEngagementRouter = Router();
adminEngagementRouter.use(requireAuth, requireStaff);

const label = (u: { displayName: string | null; email: string | null } | null | undefined) => u?.displayName ?? u?.email ?? '—';

// ───────── Moderation queue ─────────

adminEngagementRouter.get('/moderation/reports', requirePermission('moderation.manage'), async (req, res) => {
  const q = parse(z.object({ status: z.enum(['OPEN', 'ACTIONED', 'DISMISSED', 'APPEALED']).default('OPEN') }), req.query);
  const rows = await prisma.report.findMany({ where: { status: q.status, targetKind: { in: ['POST', 'COMMENT', 'MESSAGE', 'USER'] } }, orderBy: { createdAt: 'asc' }, take: 100 });
  // Group reports about the same item.
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(`${r.targetKind}:${r.targetId}`, [...(groups.get(`${r.targetKind}:${r.targetId}`) ?? []), r]);
  const userIds = [...new Set(rows.flatMap((r) => [r.subjectUserId, r.reporterId]).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, email: true } })).map((u) => [u.id, u]));
  const items = await Promise.all(
    [...groups.values()].map(async (list) => {
      const r = list[0];
      let content: { body: string; images: string[]; status: string; context: string } | null = null;
      if (r.targetKind === 'POST') {
        const p = await prisma.post.findUnique({ where: { id: r.targetId }, include: { community: { select: { name: true } } } });
        if (p) content = { body: p.body, images: Object.values(await signedUrls(p.mediaIds)), status: p.status, context: `Post in ${p.community.name}` };
      } else if (r.targetKind === 'COMMENT') {
        const c = await prisma.comment.findUnique({ where: { id: r.targetId } });
        if (c) content = { body: c.body, images: [], status: c.status, context: 'Comment' };
      } else if (r.targetKind === 'MESSAGE') {
        // Moderators see only the reported message, not the whole private conversation.
        const m = await prisma.message.findUnique({ where: { id: r.targetId } });
        if (m) content = { body: m.body, images: Object.values(await signedUrls(m.mediaId ? [m.mediaId] : [])), status: m.status, context: 'Chat message (only the reported message is shown)' };
      }
      const priorActions = r.subjectUserId ? await prisma.report.count({ where: { subjectUserId: r.subjectUserId, status: 'ACTIONED' } }) : 0;
      return {
        id: r.id, targetKind: r.targetKind, targetId: r.targetId, status: r.status, createdAt: r.createdAt,
        reasons: [...new Set(list.map((x) => x.reason))], details: list.map((x) => x.details).filter(Boolean), reports: list.length,
        subject: r.subjectUserId ? { id: r.subjectUserId, name: label(users.get(r.subjectUserId)), priorActions } : null,
        content, action: r.action, resolution: r.resolution,
      };
    }),
  );
  res.json({ items });
});

adminEngagementRouter.post('/moderation/reports/:id/decide', requirePermission('moderation.manage'), async (req, res) => {
  const body = parse(
    z.object({
      action: z.enum(['DISMISS', 'REMOVE', 'WARN', 'RESTRICT']),
      note: z.string().trim().min(5).max(500),
      restriction: z.object({ kind: z.enum(['NO_POSTING', 'NO_CHAT', 'SUSPENDED_COMMUNITY']), days: z.number().int().min(1).max(365).optional() }).optional(),
    }),
    req.body,
  );
  if (body.action === 'RESTRICT' && !body.restriction) throw badRequest('Choose the restriction');
  await decideReport(String(req.params.id), me(req).id, body);
  res.json({ ok: true });
});

adminEngagementRouter.get('/moderation/appeals', requirePermission('moderation.manage'), async (req, res) => {
  const q = parse(z.object({ status: z.enum(['OPEN', 'UPHELD', 'OVERTURNED']).default('OPEN') }), req.query);
  const rows = await prisma.appeal.findMany({ where: { status: q.status }, orderBy: { createdAt: 'asc' }, take: 100 });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, displayName: true, email: true } })).map((u) => [u.id, u]));
  const out = await Promise.all(
    rows.map(async (a) => {
      const report = a.reportId ? await prisma.report.findUnique({ where: { id: a.reportId } }) : null;
      const restriction = a.restrictionId ? await prisma.userRestriction.findUnique({ where: { id: a.restrictionId } }) : null;
      return {
        id: a.id, status: a.status, body: a.body, createdAt: a.createdAt, user: label(users.get(a.userId)), decisionNote: a.decisionNote,
        originalDecision: report ? { action: report.action, note: report.resolution, decidedById: report.resolvedById, targetKind: report.targetKind } : restriction ? { action: restriction.kind, note: restriction.reason, decidedById: restriction.createdById, targetKind: 'USER' } : null,
      };
    }),
  );
  res.json({ appeals: out });
});

adminEngagementRouter.post('/moderation/appeals/:id/decide', requirePermission('moderation.manage'), async (req, res) => {
  const body = parse(z.object({ outcome: z.enum(['UPHELD', 'OVERTURNED']), note: z.string().trim().min(5).max(500) }), req.body);
  const u = me(req);
  const a = await prisma.appeal.findUnique({ where: { id: String(req.params.id) } });
  if (!a) throw notFound('Appeal not found');
  // A different moderator reviews the appeal where possible.
  const original = a.reportId ? (await prisma.report.findUnique({ where: { id: a.reportId } }))?.resolvedById : a.restrictionId ? (await prisma.userRestriction.findUnique({ where: { id: a.restrictionId } }))?.createdById : null;
  if (original === u.id && !u.roles.includes('ADMIN')) throw forbidden('Another moderator should review an appeal against your own decision');
  await decideAppeal(a.id, u.id, body);
  res.json({ ok: true });
});

adminEngagementRouter.get('/moderation/restrictions', requirePermission('moderation.manage'), async (_req, res) => {
  const rows = await prisma.userRestriction.findMany({ where: { revokedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }, orderBy: { createdAt: 'desc' }, take: 200 });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, displayName: true, email: true } })).map((u) => [u.id, u]));
  res.json({ restrictions: rows.map((r) => ({ id: r.id, user: label(users.get(r.userId)), kind: r.kind, reason: r.reason, endsAt: r.endsAt, createdAt: r.createdAt })) });
});

adminEngagementRouter.post('/moderation/restrictions/:id/revoke', requirePermission('moderation.manage'), async (req, res) => {
  const r = await prisma.userRestriction.findUnique({ where: { id: String(req.params.id) } });
  if (!r || r.revokedAt) throw notFound('Restriction not found');
  await prisma.userRestriction.update({ where: { id: r.id }, data: { revokedAt: new Date() } });
  await audit('restriction.revoked', { kind: 'UserRestriction', id: r.id }, me(req).id);
  res.json({ ok: true });
});

// ───────── Challenges ─────────

const challengeBody = z.object({
  title: z.string().trim().min(3).max(80),
  description: z.string().trim().min(10).max(1000),
  rules: z.string().trim().min(20).max(4000),
  startsAt: z.coerce.date(),
  durationDays: z.number().int().min(7).max(120).default(60),
  joinWindowDays: z.number().int().min(0).max(30).default(7),
  activeDaysRequired: z.number().int().min(1).max(120).default(40),
  rewardPremiumDays: z.number().int().min(0).max(90).default(30),
  badgeCode: z.string().regex(/^[a-z0-9-]{3,40}$/, 'Lowercase letters, numbers and dashes'),
});

adminEngagementRouter.get('/challenges', requirePermission('moderation.manage'), async (_req, res) => {
  const rows = await prisma.challenge.findMany({ orderBy: { startsAt: 'desc' }, include: { entries: { select: { status: true, activeDays: true } } } });
  res.json({
    challenges: rows.map((c) => ({
      id: c.id, title: c.title, status: c.status, startsAt: c.startsAt, endsAt: c.endsAt, joinBy: c.joinBy, activeDaysRequired: c.activeDaysRequired, rewardPremiumDays: c.rewardPremiumDays,
      badgeCode: c.badgeCode, rules: c.rules, description: c.description, rewardsIssuedAt: c.rewardsIssuedAt,
      participants: c.entries.length, onTrack: c.entries.filter((e) => e.status === 'ACTIVE').length, completed: c.entries.filter((e) => e.status === 'COMPLETED').length,
    })),
  });
});

adminEngagementRouter.post('/challenges', requirePermission('moderation.manage'), async (req, res) => {
  const b = parse(challengeBody, req.body);
  if (b.activeDaysRequired > b.durationDays) throw badRequest('Active days required cannot exceed the challenge length');
  const c = await prisma.challenge.create({
    data: {
      title: b.title, description: b.description, rules: b.rules, startsAt: b.startsAt, endsAt: new Date(b.startsAt.getTime() + b.durationDays * 86400000),
      joinBy: new Date(b.startsAt.getTime() + b.joinWindowDays * 86400000), activeDaysRequired: b.activeDaysRequired, rewardPremiumDays: b.rewardPremiumDays, badgeCode: b.badgeCode, createdById: me(req).id,
    },
  });
  await audit('challenge.created', { kind: 'Challenge', id: c.id }, me(req).id);
  res.status(201).json({ challenge: c });
});

/** Publishing makes the rules visible and locks them (PRD: published eligibility rules). */
adminEngagementRouter.post('/challenges/:id/publish', requirePermission('moderation.manage'), async (req, res) => {
  const c = await prisma.challenge.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw notFound('Challenge not found');
  if (c.status !== 'DRAFT') throw conflict('NOT_DRAFT', 'Only drafts can be published');
  await prisma.challenge.update({ where: { id: c.id }, data: { status: 'PUBLISHED' } });
  const members = await prisma.user.findMany({ where: { roles: { contains: 'MEMBER' }, status: 'ACTIVE' }, select: { id: true }, take: 5000 });
  await notifyMany(members.map((m) => m.id), { kind: 'CHALLENGE', title: `New challenge: ${c.title}`, body: `${c.activeDaysRequired} active days in ${Math.round((c.endsAt.getTime() - c.startsAt.getTime()) / 86400000)} to finish. Join by ${c.joinBy.toLocaleDateString('en-IN')}.`, link: '/challenges' });
  await audit('challenge.published', { kind: 'Challenge', id: c.id }, me(req).id);
  res.json({ ok: true });
});

adminEngagementRouter.post('/challenges/:id/cancel', requirePermission('moderation.manage'), async (req, res) => {
  const c = await prisma.challenge.findUnique({ where: { id: String(req.params.id) } });
  if (!c || c.status === 'COMPLETED') throw conflict('CANNOT_CANCEL', 'This challenge cannot be cancelled');
  await prisma.challenge.update({ where: { id: c.id }, data: { status: 'CANCELED' } });
  const entries = await prisma.challengeEntry.findMany({ where: { challengeId: c.id }, select: { userId: true } });
  await notifyMany(entries.map((e) => e.userId), { kind: 'CHALLENGE', title: `${c.title} was cancelled`, body: 'Sorry — this challenge has been cancelled. Your activity still counts in your progress.', link: '/challenges' });
  await audit('challenge.canceled', { kind: 'Challenge', id: c.id }, me(req).id);
  res.json({ ok: true });
});

adminEngagementRouter.post('/challenges/:id/finalize', requirePermission('moderation.manage'), async (req, res) => {
  res.json(await finalizeChallenge(String(req.params.id), me(req).id));
});

// ───────── Trainer community: make sure it exists ─────────

adminEngagementRouter.post('/communities/trainer', requirePermission('moderation.manage'), async (_req, res) => {
  const c = (await prisma.community.findFirst({ where: { kind: 'TRAINER' } })) ?? (await prisma.community.create({ data: { kind: 'TRAINER', name: 'Trainer community', description: 'Coaching updates and support for FitLife trainers.' } }));
  res.json({ community: { id: c.id, name: c.name } });
});

// ───────── Analytics ─────────

adminEngagementRouter.get('/analytics', async (req, res) => {
  const u = me(req);
  if (!u.roles.some((r) => ['ADMIN', 'FINANCE', 'SUPPORT'].includes(r))) throw forbidden();
  const q = parse(z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }), req.query);
  res.json(await analytics(q.days));
});
