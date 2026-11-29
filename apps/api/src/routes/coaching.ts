import { Router } from 'express';
import { z } from 'zod';
import { CASE_KINDS, PT_RULES } from '@gym/shared';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { localDay, mondayOf, shiftDay } from '../lib/day';
import { conflict, json, notFound, parse } from '../lib/http';
import { activePtAssignment, allowanceFor, availableSlots, bookPtSession, cancelSession, reschedulePtSession } from '../services/coaching';
import { holdEntries } from '../services/earnings';
import { notify } from '../services/notify';
import { dayString } from './tracking';

/** Member side of human coaching (PRD §06): trainer, plan, sessions, check-ins and support. */
export const coachingRouter = Router();
coachingRouter.use(requireAuth);

function serializeSession(s: { id: string; kind: string; startsAt: Date; durationMin: number; status: string; usesCredit: boolean; lateCancel: boolean; notes: string | null; cohortId: string | null }) {
  return { id: s.id, kind: s.kind, startsAt: s.startsAt, durationMin: s.durationMin, status: s.status, usesCredit: s.usesCredit, lateCancel: s.lateCancel, summary: s.notes, cohortId: s.cohortId };
}

async function currentPlan(where: { assignmentId?: string; cohortId?: string }) {
  const plan = await prisma.coachingPlan.findFirst({ where, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } });
  const v = plan?.versions[0];
  return v ? { version: v.version, content: v.content, changeNote: v.changeNote, updatedAt: v.createdAt } : null;
}

coachingRouter.get('/', async (req, res) => {
  const u = me(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true } });
  const today = localDay(new Date(), user.timezone);
  const now = new Date();
  const [pending, pt, enrollments] = await Promise.all([
    prisma.assignment.findFirst({ where: { memberId: u.id, status: { in: ['AWAITING_TRAINER', 'OFFERED'] }, coaching: { status: 'ACTIVE' } }, include: { coaching: true } }),
    activePtAssignment(u.id),
    prisma.enrollment.findMany({ where: { userId: u.id, status: 'ACTIVE' }, include: { cohort: { include: { trainer: { include: { user: { select: { displayName: true } } } } } } } }),
  ]);

  let personal = null;
  if (pt) {
    const t = pt.trainer!;
    const [allowance, nextWeek, upcoming, past, plan, notes, checkIn] = await Promise.all([
      allowanceFor(pt, today, user.timezone),
      allowanceFor(pt, shiftDay(mondayOf(today), 7), user.timezone),
      prisma.session.findMany({ where: { assignmentId: pt.id, status: { in: ['SCHEDULED', 'LIVE'] } }, orderBy: { startsAt: 'asc' }, take: 20 }),
      prisma.session.findMany({ where: { assignmentId: pt.id, status: { notIn: ['SCHEDULED', 'LIVE'] } }, orderBy: { startsAt: 'desc' }, take: 10 }),
      currentPlan({ assignmentId: pt.id }),
      prisma.coachingNote.findMany({ where: { assignmentId: pt.id, visibility: 'SHARED' }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, body: true, createdAt: true } }),
      prisma.checkIn.findUnique({ where: { memberId_scope_week: { memberId: u.id, scope: `assignment:${pt.id}`, week: mondayOf(today) } } }),
    ]);
    personal = {
      assignmentId: pt.id,
      startsAt: pt.coaching.startsAt,
      endsAt: pt.coaching.endsAt,
      trainer: {
        name: t.user.displayName ?? 'Your trainer',
        bio: t.bio,
        photoUrl: t.photoUrl,
        languages: json<string[]>(t.languages, []),
        specialities: json<string[]>(t.specialities, []),
        yearsExperience: t.yearsExperience,
      },
      allowance,
      nextWeek: { used: nextWeek.used, remaining: nextWeek.remaining },
      upcoming: upcoming.map(serializeSession),
      past: past.map(serializeSession),
      plan,
      notes,
      checkIn: checkIn ? { energy: checkIn.energy, adherence: checkIn.adherence, note: checkIn.note, trainerReply: checkIn.trainerReply } : null,
    };
  }

  const groups = await Promise.all(
    enrollments.map(async (e) => {
      const c = e.cohort;
      const [upcoming, done, total, community, plan, checkIn] = await Promise.all([
        prisma.session.findMany({ where: { cohortId: c.id, status: { in: ['SCHEDULED', 'LIVE'] } }, orderBy: { startsAt: 'asc' }, take: 10 }),
        prisma.session.count({ where: { cohortId: c.id, status: 'COMPLETED' } }),
        prisma.session.count({ where: { cohortId: c.id, status: { not: 'CANCELED' } } }),
        prisma.community.findFirst({ where: { cohortId: c.id }, include: { posts: { where: { status: 'VISIBLE' }, orderBy: { createdAt: 'desc' }, take: 5, include: { author: { select: { displayName: true } } } } } }),
        currentPlan({ cohortId: c.id }),
        prisma.checkIn.findUnique({ where: { memberId_scope_week: { memberId: u.id, scope: `cohort:${c.id}`, week: mondayOf(today) } } }),
      ]);
      const attended = await prisma.attendance.count({ where: { userId: u.id, status: { in: ['PRESENT', 'JOINED', 'LATE'] }, session: { cohortId: c.id } } });
      return {
        cohortId: c.id,
        name: c.name,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        // Members see the trainer, never other participants' profiles (PRD §06).
        trainerName: c.trainer?.user.displayName ?? 'Trainer to be confirmed',
        members: c.enrolledCount,
        capacity: c.capacity,
        progress: { completedSessions: done, totalSessions: total, attended, completion: total ? done / total : 0, daysLeft: Math.max(Math.ceil((c.endsAt.getTime() - now.getTime()) / 86400000), 0) },
        upcoming: upcoming.map(serializeSession),
        announcements: (community?.posts ?? []).map((p) => ({ id: p.id, body: p.body, author: p.author.displayName?.split(' ')[0] ?? 'Trainer', createdAt: p.createdAt })),
        plan,
        checkIn: checkIn ? { energy: checkIn.energy, adherence: checkIn.adherence, note: checkIn.note, trainerReply: checkIn.trainerReply } : null,
      };
    }),
  );

  res.json({
    rules: PT_RULES,
    awaitingTrainer: pending ? { status: pending.status, startsAt: pending.coaching.startsAt, endsAt: pending.coaching.endsAt } : null,
    personal,
    groups,
  });
});

coachingRouter.get('/slots', async (req, res) => {
  const q = parse(z.object({ from: dayString.optional(), days: z.coerce.number().int().min(1).max(21).default(7) }), req.query);
  const u = me(req);
  const pt = await activePtAssignment(u.id);
  if (!pt) throw conflict('NO_ACTIVE_COACHING', 'Booking opens once your trainer has accepted your personal training.');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true } });
  const from = q.from ?? localDay(new Date(), user.timezone);
  const slots = await availableSlots(pt, from, q.days);
  res.json({ from, days: q.days, slots, rules: { bookingNoticeHours: PT_RULES.bookingNoticeHours, sessionMinutes: PT_RULES.sessionMinutes } });
});

coachingRouter.post('/sessions', async (req, res) => {
  const body = parse(z.object({ startsAt: z.iso.datetime(), useCredit: z.boolean().optional() }), req.body);
  const session = await bookPtSession(me(req).id, body.startsAt, { useCredit: body.useCredit });
  res.status(201).json({ session: serializeSession(session) });
});

coachingRouter.post('/sessions/:id/cancel', async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().max(300).default('') }), req.body ?? {});
  const r = await cancelSession(String(req.params.id), { id: me(req).id, role: 'MEMBER' }, body.reason || 'Cancelled by member');
  res.json({ session: serializeSession(r.session), lateCancel: r.lateCancel });
});

coachingRouter.post('/sessions/:id/reschedule', async (req, res) => {
  const body = parse(z.object({ startsAt: z.iso.datetime() }), req.body);
  const session = await reschedulePtSession(String(req.params.id), me(req).id, body.startsAt);
  res.json({ session: serializeSession(session) });
});

/** Weekly check-in for the active personal plan or a cohort; one per week (editable that week). */
coachingRouter.post('/check-ins', async (req, res) => {
  const body = parse(
    z.object({ cohortId: z.string().optional(), energy: z.number().int().min(1).max(5), adherence: z.number().int().min(1).max(5), note: z.string().trim().max(500).optional() }),
    req.body,
  );
  const u = me(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true, displayName: true } });
  const week = mondayOf(localDay(new Date(), user.timezone));
  let scope: string;
  let trainerId: string | null = null;
  let assignmentId: string | null = null;
  if (body.cohortId) {
    const e = await prisma.enrollment.findUnique({ where: { cohortId_userId: { cohortId: body.cohortId, userId: u.id } }, include: { cohort: true } });
    if (!e || e.status !== 'ACTIVE') throw notFound('Cohort not found');
    scope = `cohort:${body.cohortId}`;
    trainerId = e.cohort.trainerId;
  } else {
    const pt = await activePtAssignment(u.id);
    if (!pt) throw conflict('NO_ACTIVE_COACHING', 'Check-ins open once your trainer has accepted your personal training.');
    scope = `assignment:${pt.id}`;
    trainerId = pt.trainerId;
    assignmentId = pt.id;
  }
  const data = { energy: body.energy, adherence: body.adherence, note: body.note ?? null };
  const checkIn = await prisma.checkIn.upsert({
    where: { memberId_scope_week: { memberId: u.id, scope, week } },
    create: { memberId: u.id, scope, week, assignmentId, cohortId: body.cohortId ?? null, ...data },
    update: data,
  });
  if (trainerId) await notify(trainerId, { kind: 'CHECK_IN', title: 'New weekly check-in', body: `${user.displayName?.split(' ')[0] ?? 'A member'} sent their check-in.`, link: '/members' });
  res.status(201).json({ checkIn });
});

// ───────── Support cases (complaints, session issues, trainer change) ─────────

coachingRouter.get('/support', async (req, res) => {
  const cases = await prisma.supportCase.findMany({ where: { openedById: me(req).id }, orderBy: { createdAt: 'desc' }, take: 30 });
  res.json({ cases: cases.map((c) => ({ id: c.id, kind: c.kind, subject: c.subject, status: c.status, resolution: c.resolution, createdAt: c.createdAt })) });
});

coachingRouter.post('/support', async (req, res) => {
  const body = parse(
    z.object({ kind: z.enum(CASE_KINDS).exclude(['PAYOUT_DISPUTE']), subject: z.string().trim().min(3).max(120), body: z.string().trim().min(5).max(2000), sessionId: z.string().optional() }),
    req.body,
  );
  const u = me(req);
  if (body.sessionId) {
    const s = await prisma.session.findUnique({ where: { id: body.sessionId }, include: { cohort: { include: { enrollments: { where: { userId: u.id } } } } } });
    if (!s || (s.memberId !== u.id && !(s.cohort?.enrollments.length ?? 0))) throw notFound('Session not found');
  }
  const pt = await activePtAssignment(u.id);
  const c = await prisma.supportCase.create({
    data: { openedById: u.id, openedByRole: 'MEMBER', kind: body.kind, subject: body.subject, body: body.body, sessionId: body.sessionId ?? null, assignmentId: pt?.id ?? null },
  });
  // A complaint about a session holds the trainer's earnings for it until resolved.
  if (body.sessionId && body.kind !== 'OTHER') await holdEntries({ sessionId: body.sessionId }, 'Member raised a case about this session');
  res.status(201).json({ case: { id: c.id, status: c.status }, message: 'Thanks. Our support team will reply in the app, usually within one working day.' });
});

// ───────── In-app inbox (members and trainers) ─────────

export const inboxRouter = Router();
inboxRouter.use(requireAuth);

inboxRouter.get('/', async (req, res) => {
  const u = me(req);
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.notification.count({ where: { userId: u.id, readAt: null } }),
  ]);
  res.json({ unread, notifications: items.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read: !!n.readAt, createdAt: n.createdAt })) });
});

inboxRouter.post('/read', async (req, res) => {
  const body = parse(z.object({ ids: z.array(z.string()).max(100).optional() }), req.body ?? {});
  const u = me(req);
  await prisma.notification.updateMany({ where: { userId: u.id, readAt: null, ...(body.ids ? { id: { in: body.ids } } : {}) }, data: { readAt: new Date() } });
  res.json({ ok: true });
});
