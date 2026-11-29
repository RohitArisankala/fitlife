import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth, requirePermission, requireStaff } from '../lib/auth';
import { badRequest, conflict, forbidden, json, notFound, parse } from '../lib/http';
import { cancelSession, finalizeSession, generateCohortSessions } from '../services/coaching';
import { addAdjustment, approvePayout, cancelDraftPayout, preparePayoutRun, releaseEntries, sendPayout } from '../services/earnings';
import { runCoachingJobs } from '../services/jobs';
import { notify, notifyMany } from '../services/notify';
import { videoConfigured } from '../services/video';

/** Coaching operations and finance (PRD §10): calendar, substitutions, interviews, payouts, cases. */
export const adminCoachingRouter = Router();
adminCoachingRouter.use(requireAuth, requireStaff);

const ACTIVE = ['SCHEDULED', 'LIVE'];
const name = (u: { displayName: string | null; email?: string | null; phone?: string | null } | null | undefined) => u?.displayName ?? u?.email ?? u?.phone ?? '—';

// ───────── Calendar & sessions ─────────

adminCoachingRouter.get('/sessions', requirePermission('coaching.manage'), async (req, res) => {
  const q = parse(z.object({ status: z.string().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), take: z.coerce.number().int().min(1).max(300).default(150) }), req.query);
  const from = q.from ?? new Date(Date.now() - 7 * 86400000);
  const to = q.to ?? new Date(Date.now() + 21 * 86400000);
  const rows = await prisma.session.findMany({
    where: { startsAt: { gte: from, lte: to }, ...(q.status ? { status: q.status } : {}) },
    orderBy: { startsAt: 'asc' },
    take: q.take,
    include: { cohort: { select: { name: true } }, attendance: true },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.trainerId, r.memberId]).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } })).map((u) => [u.id, name(u)]));
  res.json({
    videoConfigured: videoConfigured(),
    sessions: rows.map((s) => ({
      id: s.id, kind: s.kind, startsAt: s.startsAt, durationMin: s.durationMin, status: s.status, usesCredit: s.usesCredit, lateCancel: s.lateCancel,
      trainer: users.get(s.trainerId) ?? '—', member: s.memberId ? users.get(s.memberId) ?? '—' : null, cohort: s.cohort?.name ?? null,
      trainerJoined: !!s.trainerJoinedAt, joined: s.attendance.filter((a) => ['JOINED', 'PRESENT', 'LATE'].includes(a.status)).length,
    })),
  });
});

adminCoachingRouter.post('/sessions/:id/cancel', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  const r = await cancelSession(String(req.params.id), { id: me(req).id, role: 'STAFF' }, body.reason);
  res.json({ session: { id: r.session.id, status: r.session.status } });
});

/** Operations can close a past session manually (e.g. after a complaint is investigated). */
adminCoachingRouter.post('/sessions/:id/outcome', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(z.object({ outcome: z.enum(['TRAINER_NO_SHOW', 'COMPLETED']), note: z.string().trim().min(3).max(300) }), req.body);
  const s = await prisma.session.findUnique({ where: { id: String(req.params.id) } });
  if (!s) throw notFound('Session not found');
  if (s.startsAt > new Date()) throw conflict('NOT_STARTED', 'This session has not started yet');
  if (body.outcome === 'TRAINER_NO_SHOW') {
    if (!ACTIVE.includes(s.status) && s.status !== 'COMPLETED') throw conflict('CLOSED', `Session is ${s.status.toLowerCase()}`);
    await prisma.session.update({ where: { id: s.id }, data: { status: 'TRAINER_NO_SHOW', trainerJoinedAt: null, endedAt: new Date() } });
    await prisma.ledgerEntry.updateMany({ where: { sessionId: s.id, status: { in: ['PENDING', 'ELIGIBLE', 'HELD'] } }, data: { status: 'REVERSED', heldReason: body.note } });
    if (s.memberId) await notify(s.memberId, { kind: 'TRAINER_NO_SHOW', title: 'Session credit added', body: 'Your trainer missed a session, so we added a credit. Book another session any time.', link: '/coaching' });
  } else {
    await finalizeSession(s.id, { force: true });
  }
  await audit('session.outcome_set', { kind: 'Session', id: s.id }, me(req).id, { outcome: body.outcome, note: body.note });
  res.json({ ok: true });
});

// ───────── Substitution (PRD §06: authorised trainer substitution; notify everyone affected) ─────────

async function readyTrainer(trainerId: string) {
  const [app, profile, slots] = await Promise.all([
    prisma.trainerApplication.findUnique({ where: { userId: trainerId }, select: { status: true } }),
    prisma.trainerProfile.findUnique({ where: { userId: trainerId }, include: { user: { select: { displayName: true } } } }),
    prisma.availability.count({ where: { trainerId } }),
  ]);
  if (app?.status !== 'APPROVED' || !profile?.agreementAcceptedAt || !profile.payoutVerifiedAt || slots === 0) {
    throw conflict('TRAINER_NOT_READY', 'Choose an approved trainer who has completed onboarding');
  }
  return profile;
}

/** Move future sessions to the new trainer where they are free; cancel the rest without penalty. */
async function moveFutureSessions(where: { assignmentId?: string; cohortId?: string }, newTrainerId: string) {
  const future = await prisma.session.findMany({ where: { ...where, status: 'SCHEDULED', startsAt: { gt: new Date() } } });
  let moved = 0;
  const canceled: Date[] = [];
  for (const s of future) {
    const end = new Date(s.startsAt.getTime() + s.durationMin * 60000);
    const clash = await prisma.session.findFirst({ where: { trainerId: newTrainerId, status: { in: ACTIVE }, startsAt: { lt: end }, id: { not: s.id } }, orderBy: { startsAt: 'desc' } });
    if (clash && new Date(clash.startsAt.getTime() + clash.durationMin * 60000) > s.startsAt) {
      await prisma.session.update({ where: { id: s.id }, data: { status: 'CANCELED', cancelReason: 'Trainer changed; time not available with the new trainer', canceledAt: new Date() } });
      canceled.push(s.startsAt);
    } else {
      await prisma.session.update({ where: { id: s.id }, data: { trainerId: newTrainerId, trainerJoinedAt: null } });
      moved++;
    }
  }
  return { moved, canceled };
}

adminCoachingRouter.post('/assignments/:id/substitute', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(z.object({ trainerId: z.string(), reason: z.string().trim().min(3).max(300) }), req.body);
  const a = await prisma.assignment.findUnique({ where: { id: String(req.params.id) } });
  if (!a) throw notFound('Assignment not found');
  if (a.status !== 'ACCEPTED' || !a.trainerId) throw conflict('NOT_ACTIVE', 'Only active personal training can be moved to another trainer');
  if (a.trainerId === body.trainerId) throw badRequest('That trainer is already assigned');
  const profile = await readyTrainer(body.trainerId);
  const load = await prisma.assignment.count({ where: { trainerId: body.trainerId, status: { in: ['OFFERED', 'ACCEPTED'] } } });
  if (load >= profile.maxActiveClients) throw conflict('TRAINER_AT_CAPACITY', 'That trainer is at capacity');
  const previous = a.trainerId;
  const history = [...json<Array<Record<string, unknown>>>(a.history, []), { trainerId: previous, endedAt: new Date().toISOString(), reason: body.reason }];
  // Access for the previous trainer ends now: the assignment no longer points at them.
  await prisma.assignment.update({ where: { id: a.id }, data: { trainerId: body.trainerId, acceptedAt: new Date(), history: JSON.stringify(history) } });
  await prisma.coachingPlan.updateMany({ where: { assignmentId: a.id }, data: { trainerId: body.trainerId } });
  const moved = await moveFutureSessions({ assignmentId: a.id }, body.trainerId);
  const newName = profile.user.displayName ?? 'your new trainer';
  await notify(a.memberId, { kind: 'TRAINER_CHANGED', title: 'You have a new trainer', body: `${newName} is now your trainer. ${moved.moved} upcoming session(s) moved${moved.canceled.length ? `; ${moved.canceled.length} need rebooking` : ''}. Your plan and history stay with you.`, link: '/coaching' });
  await notify(previous, { kind: 'MEMBER_REASSIGNED', title: 'A member was reassigned', body: 'One of your members has moved to another trainer. You no longer have access to their details.', link: '/members' });
  await notify(body.trainerId, { kind: 'MEMBER_ASSIGNED', title: 'New member assigned', body: `You've been assigned a member by operations. ${moved.moved} upcoming session(s) are on your calendar.`, link: '/members' });
  await audit('assignment.substituted', { kind: 'Assignment', id: a.id }, me(req).id, { from: previous, to: body.trainerId, moved: moved.moved, canceled: moved.canceled.length });
  res.json({ moved: moved.moved, canceled: moved.canceled.length });
});

adminCoachingRouter.post('/cohorts/:id/substitute', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(z.object({ trainerId: z.string(), reason: z.string().trim().min(3).max(300) }), req.body);
  const c = await prisma.cohort.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw notFound('Cohort not found');
  if (c.trainerId === body.trainerId) throw badRequest('That trainer is already assigned');
  const profile = await readyTrainer(body.trainerId);
  const previous = c.trainerId;
  await prisma.cohort.update({ where: { id: c.id }, data: { trainerId: body.trainerId } });
  await prisma.coachingPlan.updateMany({ where: { cohortId: c.id }, data: { trainerId: body.trainerId } });
  const moved = await moveFutureSessions({ cohortId: c.id }, body.trainerId);
  const members = await prisma.enrollment.findMany({ where: { cohortId: c.id, status: 'ACTIVE' }, select: { userId: true } });
  await notifyMany(members.map((m) => m.userId), { kind: 'TRAINER_CHANGED', title: `${c.name}: new trainer`, body: `${profile.user.displayName ?? 'A new trainer'} now leads your group.${moved.canceled.length ? ` ${moved.canceled.length} session(s) were cancelled and will be rescheduled.` : ''}`, link: '/coaching' });
  if (previous) await notify(previous, { kind: 'COHORT_REASSIGNED', title: 'Cohort reassigned', body: `${c.name} has moved to another trainer.`, link: '/members' });
  await notify(body.trainerId, { kind: 'COHORT_ASSIGNED', title: 'Cohort assigned', body: `You now lead ${c.name}.`, link: '/members' });
  await audit('cohort.substituted', { kind: 'Cohort', id: c.id }, me(req).id, { from: previous, to: body.trainerId, reason: body.reason });
  res.json({ moved: moved.moved, canceled: moved.canceled.length });
});

adminCoachingRouter.post('/cohorts/:id/sessions', requirePermission('coaching.manage'), async (req, res) => {
  const body = parse(
    z.object({
      weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
      durationMin: z.number().int().min(60).max(75).default(60),
      timeZone: z.string().max(64).default('Asia/Kolkata'),
    }),
    req.body,
  );
  const [h, m] = body.startTime.split(':').map(Number);
  const r = await generateCohortSessions(String(req.params.id), { weekdays: body.weekdays, startMin: h * 60 + m, durationMin: body.durationMin, timeZone: body.timeZone }, me(req).id);
  const c = await prisma.cohort.findUniqueOrThrow({ where: { id: String(req.params.id) } });
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  await prisma.cohort.update({ where: { id: c.id }, data: { schedule: `${body.weekdays.map((d) => days[d]).join(', ')} at ${body.startTime} (${body.timeZone}), ${body.durationMin} min` } });
  if (r.created) {
    const members = await prisma.enrollment.findMany({ where: { cohortId: c.id, status: 'ACTIVE' }, select: { userId: true } });
    await notifyMany(members.map((x) => x.userId), { kind: 'SCHEDULE_PUBLISHED', title: `${c.name}: schedule published`, body: `${r.created} live sessions are on your calendar.`, link: '/coaching' });
  }
  res.json(r);
});

// ───────── Interviews (PRD §07: in-app video with an authorised reviewer) ─────────

adminCoachingRouter.get('/interviews', requirePermission('trainers.review'), async (_req, res) => {
  const rows = await prisma.interview.findMany({
    where: { status: 'SCHEDULED' },
    orderBy: { scheduledAt: 'asc' },
    include: { application: { include: { user: { select: { displayName: true, email: true, phone: true } } } } },
  });
  res.json({
    videoConfigured: videoConfigured(),
    interviews: rows.map((i) => ({
      id: i.id, scheduledAt: i.scheduledAt, durationMin: i.durationMin, applicationId: i.applicationId,
      applicant: name(i.application.user), applicantJoined: !!i.applicantJoinedAt, reviewerJoined: !!i.reviewerJoinedAt,
    })),
  });
});

// ───────── Payouts & ledger (finance) ─────────

adminCoachingRouter.get('/payouts', requirePermission('finance.read'), async (req, res) => {
  const [payouts, eligible, held, pending, cases] = await Promise.all([
    prisma.payout.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { trainer: { include: { user: { select: { displayName: true } }, payoutAccount: { select: { maskedLabel: true } } } }, _count: { select: { entries: true } } } }),
    prisma.ledgerEntry.aggregate({ where: { status: 'ELIGIBLE', payoutId: null }, _sum: { netPaise: true }, _count: true }),
    prisma.ledgerEntry.aggregate({ where: { status: 'HELD' }, _sum: { netPaise: true }, _count: true }),
    prisma.ledgerEntry.aggregate({ where: { status: 'PENDING' }, _sum: { netPaise: true }, _count: true }),
    prisma.supportCase.count({ where: { kind: 'PAYOUT_DISPUTE', status: { not: 'RESOLVED' } } }),
  ]);
  const u = me(req);
  res.json({
    summary: {
      eligible: { amountPaise: eligible._sum.netPaise ?? 0, entries: eligible._count },
      held: { amountPaise: held._sum.netPaise ?? 0, entries: held._count },
      pending: { amountPaise: pending._sum.netPaise ?? 0, entries: pending._count },
      openDisputes: cases,
    },
    canRefund: hasPermission(u.roles, 'finance.refund'),
    payouts: payouts.map((p) => ({
      id: p.id, trainer: p.trainer.user.displayName ?? '—', account: p.trainer.payoutAccount?.maskedLabel ?? null, amountPaise: p.amountPaise, status: p.status,
      entries: p._count.entries, attempts: p.attempts, failureReason: p.failureReason, preparedByMe: p.preparedById === u.id, runId: p.runId, paidAt: p.paidAt, createdAt: p.createdAt,
    })),
  });
});

/** Preparing, approving and sending money are finance-only actions (finance.refund = money-moving role). */
adminCoachingRouter.post('/payouts/run', requirePermission('finance.refund'), async (req, res) => {
  res.json(await preparePayoutRun(me(req).id));
});
adminCoachingRouter.post('/payouts/:id/approve', requirePermission('finance.refund'), async (req, res) => {
  res.json({ payout: await approvePayout(String(req.params.id), me(req).id) });
});
adminCoachingRouter.post('/payouts/:id/send', requirePermission('finance.refund'), async (req, res) => {
  const body = parse(z.object({ simulateFailure: z.boolean().default(false) }), req.body ?? {});
  const p = await sendPayout(String(req.params.id), me(req).id, body);
  res.json({ payout: { id: p.id, status: p.status, attempts: p.attempts, failureReason: p.failureReason } });
});
adminCoachingRouter.post('/payouts/:id/cancel', requirePermission('finance.refund'), async (req, res) => {
  await cancelDraftPayout(String(req.params.id), me(req).id);
  res.json({ ok: true });
});

adminCoachingRouter.get('/ledger', requirePermission('finance.read'), async (req, res) => {
  const q = parse(z.object({ status: z.string().optional(), trainerId: z.string().optional(), take: z.coerce.number().int().min(1).max(300).default(100) }), req.query);
  const rows = await prisma.ledgerEntry.findMany({
    where: { ...(q.status ? { status: q.status } : {}), ...(q.trainerId ? { trainerId: q.trainerId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: q.take,
    include: { trainer: { include: { user: { select: { displayName: true } } } } },
  });
  res.json({ entries: rows.map((e) => ({ id: e.id, trainer: e.trainer.user.displayName ?? '—', kind: e.kind, description: e.description, grossPaise: e.grossPaise, commissionPaise: e.commissionPaise, adjustmentPaise: e.adjustmentPaise, netPaise: e.netPaise, status: e.status, heldReason: e.heldReason, eligibleAt: e.eligibleAt, createdAt: e.createdAt })) });
});

// ───────── Support cases ─────────

adminCoachingRouter.get('/cases', async (req, res) => {
  const u = me(req);
  const canCoaching = hasPermission(u.roles, 'coaching.manage');
  const canFinance = hasPermission(u.roles, 'finance.read');
  if (!canCoaching && !canFinance) throw forbidden();
  const q = parse(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']).optional() }), req.query);
  const rows = await prisma.supportCase.findMany({
    where: { ...(q.status ? { status: q.status } : { status: { not: 'RESOLVED' } }), ...(canCoaching ? {} : { kind: 'PAYOUT_DISPUTE' }), ...(canFinance ? {} : { kind: { not: 'PAYOUT_DISPUTE' } }) },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });
  const people = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.openedById) } }, select: { id: true, displayName: true, email: true, phone: true } })).map((p) => [p.id, name(p)]));
  res.json({ cases: rows.map((c) => ({ ...c, openedBy: people.get(c.openedById) ?? '—' })) });
});

adminCoachingRouter.post('/cases/:id', async (req, res) => {
  const body = parse(
    z.object({
      status: z.enum(['IN_PROGRESS', 'RESOLVED']),
      resolution: z.string().trim().max(1000).optional(),
      /** Release held earnings back to the trainer when resolving. */
      releaseEarnings: z.boolean().default(false),
      /** Optional ledger adjustment (paise, can be negative) for payout disputes. */
      adjustmentPaise: z.number().int().min(-10_000_000).max(10_000_000).optional(),
    }),
    req.body,
  );
  const u = me(req);
  const c = await prisma.supportCase.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw notFound('Case not found');
  const finance = c.kind === 'PAYOUT_DISPUTE';
  if (!hasPermission(u.roles, finance ? 'finance.refund' : 'coaching.manage')) throw forbidden();
  if (body.status === 'RESOLVED' && !body.resolution) throw badRequest('Add a resolution the person can see');
  if (body.adjustmentPaise && !finance) throw badRequest('Adjustments are only for payout disputes');

  await prisma.supportCase.update({ where: { id: c.id }, data: { status: body.status, resolution: body.resolution ?? c.resolution, handledById: u.id, resolvedAt: body.status === 'RESOLVED' ? new Date() : null } });
  if (body.status === 'RESOLVED') {
    if (body.releaseEarnings) await releaseEntries(c.ledgerEntryId ? { id: c.ledgerEntryId } : { sessionId: c.sessionId ?? '__none__' });
    if (body.adjustmentPaise) {
      const entry = c.ledgerEntryId ? await prisma.ledgerEntry.findUnique({ where: { id: c.ledgerEntryId } }) : null;
      const trainerId = entry?.trainerId ?? (c.openedByRole === 'TRAINER' ? c.openedById : null);
      if (!trainerId) throw badRequest('No trainer to adjust');
      await addAdjustment({ trainerId, amountPaise: body.adjustmentPaise, reason: `Adjustment: ${c.subject}`, caseId: c.id, actorId: u.id });
    }
    await notify(c.openedById, { kind: 'CASE_RESOLVED', title: 'Your request was resolved', body: body.resolution!.slice(0, 160), link: c.openedByRole === 'TRAINER' ? '/earnings' : '/coaching' });
  }
  await audit('case.updated', { kind: 'SupportCase', id: c.id }, u.id, { status: body.status, adjustmentPaise: body.adjustmentPaise ?? 0 });
  res.json({ ok: true });
});

adminCoachingRouter.post('/jobs/coaching', requirePermission('coaching.manage'), async (req, res) => {
  const result = await runCoachingJobs();
  await audit('job.coaching_run', { kind: 'Job', id: 'coaching' }, me(req).id, result);
  res.json({ result });
});

