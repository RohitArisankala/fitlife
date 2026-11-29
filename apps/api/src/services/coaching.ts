import crypto from 'node:crypto';
import { PT_RULES } from '@gym/shared';
import { prisma, type Tx } from '../db';
import { audit } from '../lib/audit';
import { localDay, mondayOf, shiftDay, zonedTime } from '../lib/day';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../lib/http';
import { accrueForSession } from './earnings';
import { notify, notifyMany, when } from './notify';

/**
 * Personal and group sessions (PRD §06/§08): weekly allowance, available slots from the trainer's
 * recurring availability, booking without overlaps, cancellation rules, and wrap-up after a session.
 */

const ACTIVE_SESSION = ['SCHEDULED', 'LIVE'];
export const newRoomName = (prefix: string) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
const sessionEnd = (s: { startsAt: Date; durationMin: number }) => new Date(s.startsAt.getTime() + s.durationMin * 60000);

/** The member's current personal-training assignment, if it is accepted and within its dates. */
export async function activePtAssignment(memberId: string, now = new Date()) {
  return prisma.assignment.findFirst({
    where: { memberId, status: 'ACCEPTED', trainerId: { not: null }, coaching: { status: 'ACTIVE', startsAt: { lte: now }, endsAt: { gt: now } } },
    include: { coaching: true, trainer: { include: { user: { select: { displayName: true, timezone: true } } } } },
    orderBy: { acceptedAt: 'desc' },
  });
}

type AssignmentLike = { id: string; memberId: string; trainerId: string | null; coaching: { startsAt: Date; endsAt: Date } };

/** Sessions that use up the weekly allowance: anything booked except on-time cancellations and credit bookings. */
function countsAgainstAllowance(s: { status: string; lateCancel: boolean; usesCredit: boolean }) {
  if (s.usesCredit) return false;
  if (s.status === 'CANCELED') return s.lateCancel;
  return s.status !== 'TRAINER_NO_SHOW';
}

/**
 * Allowance for the member-local week containing `day`: 4 sessions (PT_RULES), plus credits earned
 * from trainer no-shows or late trainer cancellations anywhere in the package.
 */
export async function allowanceFor(a: AssignmentLike, day: string, timeZone: string, tx: Tx = prisma) {
  const monday = mondayOf(day);
  const from = zonedTime(monday, 0, timeZone);
  const to = zonedTime(shiftDay(monday, 7), 0, timeZone);
  const [week, all] = await Promise.all([
    tx.session.findMany({ where: { assignmentId: a.id, startsAt: { gte: from, lt: to } }, select: { status: true, lateCancel: true, usesCredit: true } }),
    tx.session.findMany({
      where: { assignmentId: a.id },
      select: { status: true, usesCredit: true, lateCancel: true, canceledById: true, canceledAt: true, startsAt: true, trainerId: true },
    }),
  ]);
  const used = week.filter(countsAgainstAllowance).length;
  const earned = all.filter(
    (s) =>
      s.status === 'TRAINER_NO_SHOW' ||
      (s.status === 'CANCELED' && s.canceledById === s.trainerId && s.canceledAt && s.startsAt.getTime() - s.canceledAt.getTime() < PT_RULES.cancelWindowHours * 3600000),
  ).length;
  const spent = all.filter((s) => s.usesCredit && !(s.status === 'CANCELED' && !s.lateCancel)).length;
  return { weekOf: monday, perWeek: PT_RULES.sessionsPerWeek, used, remaining: Math.max(PT_RULES.sessionsPerWeek - used, 0), credits: Math.max(earned - spent, 0) };
}

/** Open slots in the trainer's recurring availability, in the trainer's own timezone. */
export async function availableSlots(a: AssignmentLike, fromDay: string, days: number, now = new Date()) {
  if (!a.trainerId) return [];
  const trainer = await prisma.user.findUniqueOrThrow({ where: { id: a.trainerId }, select: { timezone: true } });
  const tz = trainer.timezone;
  const windows = await prisma.availability.findMany({ where: { trainerId: a.trainerId } });
  const earliest = new Date(now.getTime() + PT_RULES.bookingNoticeHours * 3600000);
  const horizon = new Date(Math.min(now.getTime() + PT_RULES.bookingHorizonDays * 86400000, a.coaching.endsAt.getTime()));
  const busy = await prisma.session.findMany({
    where: { trainerId: a.trainerId, status: { in: ACTIVE_SESSION }, startsAt: { gte: shiftDate(earliest, -1), lte: horizon } },
    select: { startsAt: true, durationMin: true },
  });
  const len = PT_RULES.sessionMinutes;
  const slots: Array<{ startsAt: string; endsAt: string }> = [];
  for (let i = 0; i < days; i++) {
    const day = shiftDay(fromDay, i);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    for (const w of windows.filter((x) => x.weekday === weekday)) {
      for (let m = w.startMin; m + len <= w.endMin; m += len) {
        const start = zonedTime(day, m, tz);
        const end = new Date(start.getTime() + len * 60000);
        if (start < earliest || end > horizon || start < a.coaching.startsAt) continue;
        if (busy.some((b) => start < sessionEnd(b) && b.startsAt < end)) continue;
        slots.push({ startsAt: start.toISOString(), endsAt: end.toISOString() });
      }
    }
  }
  return slots.sort((x, y) => x.startsAt.localeCompare(y.startsAt));
}
const shiftDate = (d: Date, days: number) => new Date(d.getTime() + days * 86400000);

/** Book a personal session. Serialised per trainer so two members can never take the same slot. */
export async function bookPtSession(memberId: string, startsAtIso: string, opts: { useCredit?: boolean } = {}) {
  const a = await activePtAssignment(memberId);
  if (!a || !a.trainerId) throw new HttpError(403, 'NO_ACTIVE_COACHING', 'Booking opens once your trainer has accepted your personal training.');
  const startsAt = new Date(startsAtIso);
  if (Number.isNaN(startsAt.getTime())) throw badRequest('Choose a valid time');
  const slots = await availableSlots(a, localDay(new Date(startsAt.getTime() - 86400000), a.trainer!.user.timezone), 3);
  if (!slots.some((s) => s.startsAt === startsAt.toISOString())) {
    throw conflict('SLOT_UNAVAILABLE', `That time is no longer available. Sessions need ${PT_RULES.bookingNoticeHours} hours' notice and must fit your trainer's hours.`);
  }
  const member = await prisma.user.findUniqueOrThrow({ where: { id: memberId }, select: { timezone: true, displayName: true } });
  const trainerId = a.trainerId;

  const session = await prisma.$transaction(async (tx) => {
    // Per-trainer lock for the rest of this transaction: overlap and allowance checks cannot race.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`trainer:${trainerId}`}))`;
    const end = new Date(startsAt.getTime() + PT_RULES.sessionMinutes * 60000);
    const overlap = await tx.session.findFirst({
      where: { trainerId, status: { in: ACTIVE_SESSION }, startsAt: { lt: end, gt: new Date(startsAt.getTime() - 240 * 60000) } },
      select: { startsAt: true, durationMin: true },
    });
    if (overlap && sessionEnd(overlap) > startsAt) throw conflict('SLOT_UNAVAILABLE', 'That time was just taken. Please choose another.');
    const allowance = await allowanceFor(a, localDay(startsAt, member.timezone), member.timezone, tx);
    let usesCredit = false;
    if (allowance.remaining <= 0) {
      if (!(opts.useCredit && allowance.credits > 0)) {
        throw conflict(
          'WEEKLY_LIMIT',
          `You've booked all ${PT_RULES.sessionsPerWeek} sessions for that week.${allowance.credits > 0 ? ' You have a session credit you can use.' : ''}`,
          { allowance },
        );
      }
      usesCredit = true;
    }
    return tx.session.create({
      data: {
        kind: 'PT', assignmentId: a.id, memberId, trainerId, startsAt, durationMin: PT_RULES.sessionMinutes,
        roomName: newRoomName('pt'), bookedById: memberId, usesCredit,
      },
    });
  });
  await notify(trainerId, { kind: 'SESSION_BOOKED', title: 'New session booked', body: `${firstOf(member.displayName)} booked ${when(startsAt, a.trainer!.user.timezone)}.`, link: '/calendar' });
  return session;
}
const firstOf = (n: string | null) => n?.split(' ')[0] ?? 'Your member';

/** Cancel a session. Members cancelling inside the window use the session; trainers' late cancels earn the member a credit. */
export async function cancelSession(sessionId: string, actor: { id: string; role: 'MEMBER' | 'TRAINER' | 'STAFF' }, reason: string) {
  const s = await prisma.session.findUnique({ where: { id: sessionId }, include: { cohort: { include: { enrollments: { where: { status: 'ACTIVE' }, select: { userId: true } } } } } });
  if (!s) throw notFound('Session not found');
  if (actor.role === 'MEMBER' && s.memberId !== actor.id) throw notFound('Session not found');
  if (actor.role === 'MEMBER' && s.kind !== 'PT') throw forbidden('Group sessions are run by your trainer and cannot be cancelled by members');
  if (actor.role === 'TRAINER' && s.trainerId !== actor.id) throw notFound('Session not found');
  if (s.status !== 'SCHEDULED') throw conflict('NOT_CANCELLABLE', 'Only upcoming sessions can be cancelled');
  if (s.startsAt <= new Date()) throw conflict('ALREADY_STARTED', 'This session has already started');
  const late = s.startsAt.getTime() - Date.now() < PT_RULES.cancelWindowHours * 3600000;
  const updated = await prisma.session.update({
    where: { id: s.id },
    data: { status: 'CANCELED', canceledById: actor.id, canceledAt: new Date(), cancelReason: reason.slice(0, 300), lateCancel: actor.role === 'MEMBER' && late },
  });
  await audit('session.canceled', { kind: 'Session', id: s.id }, actor.id, { by: actor.role, late });
  const label = when(s.startsAt);
  if (actor.role === 'MEMBER') {
    await notify(s.trainerId, { kind: 'SESSION_CANCELED', title: 'Session cancelled', body: `Your session on ${label} was cancelled by the member.`, link: '/calendar' });
  } else {
    const members = s.memberId ? [s.memberId] : (s.cohort?.enrollments.map((e) => e.userId) ?? []);
    await notifyMany(members, {
      kind: 'SESSION_CANCELED',
      title: 'Session cancelled',
      body: `Your session on ${label} was cancelled${actor.role === 'TRAINER' ? ' by your trainer' : ''}.${s.kind === 'PT' && late ? ' A session credit has been added.' : ''}`,
      link: '/coaching',
    });
  }
  return { session: updated, lateCancel: updated.lateCancel };
}

/** Move a personal session to another open slot (only outside the cancellation window). */
export async function reschedulePtSession(sessionId: string, memberId: string, startsAtIso: string) {
  const s = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!s || s.memberId !== memberId) throw notFound('Session not found');
  if (s.status !== 'SCHEDULED') throw conflict('NOT_RESCHEDULABLE', 'Only upcoming sessions can be moved');
  if (s.startsAt.getTime() - Date.now() < PT_RULES.cancelWindowHours * 3600000) {
    throw conflict('TOO_LATE', `Sessions can be moved up to ${PT_RULES.cancelWindowHours} hours before they start.`);
  }
  // Free the old slot first (on time, so it does not count), then book the new one; restore on failure.
  await prisma.session.update({ where: { id: s.id }, data: { status: 'CANCELED', canceledById: memberId, canceledAt: new Date(), cancelReason: 'Rescheduled' } });
  try {
    const next = await bookPtSession(memberId, startsAtIso, { useCredit: s.usesCredit });
    return next;
  } catch (e) {
    await prisma.session.update({ where: { id: s.id }, data: { status: 'SCHEDULED', canceledById: null, canceledAt: null, cancelReason: null } });
    throw e;
  }
}

/**
 * Wrap up sessions whose room has closed (idempotent; runs from the scheduler and when a trainer
 * ends a session). Trainer never joined → trainer no-show (member credit). Member never joined →
 * member no-show. Otherwise completed.
 */
export async function finalizeSession(sessionId: string, opts: { force?: boolean } = {}) {
  const s = await prisma.session.findUnique({ where: { id: sessionId }, include: { attendance: true, cohort: { include: { enrollments: { where: { status: { in: ['ACTIVE', 'COMPLETED'] } }, select: { userId: true } } } } } });
  if (!s || !ACTIVE_SESSION.includes(s.status)) return s;
  const closes = new Date(sessionEnd(s).getTime() + PT_RULES.roomClosesAfterMin * 60000);
  if (!opts.force && closes > new Date()) return s;

  let status: string;
  if (!s.trainerJoinedAt) status = 'TRAINER_NO_SHOW';
  else if (s.kind === 'PT') status = s.attendance.some((x) => x.userId === s.memberId && ['JOINED', 'PRESENT', 'LATE'].includes(x.status)) ? 'COMPLETED' : 'MEMBER_NO_SHOW';
  else status = 'COMPLETED';

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.session.updateMany({ where: { id: s.id, status: { in: ACTIVE_SESSION } }, data: { status, endedAt: s.endedAt ?? new Date() } });
    if (u.count === 0) return null;
    const expected = s.kind === 'PT' ? (s.memberId ? [s.memberId] : []) : (s.cohort?.enrollments.map((e) => e.userId) ?? []);
    for (const userId of expected) {
      const a = s.attendance.find((x) => x.userId === userId);
      if (!a) await tx.attendance.create({ data: { sessionId: s.id, userId, status: 'ABSENT' } });
      else if (a.status === 'JOINED') await tx.attendance.update({ where: { id: a.id }, data: { status: 'PRESENT' } });
    }
    return tx.session.findUniqueOrThrow({ where: { id: s.id } });
  });
  if (!updated) return prisma.session.findUnique({ where: { id: s.id } });

  if (status === 'TRAINER_NO_SHOW') {
    const members = s.kind === 'PT' ? (s.memberId ? [s.memberId] : []) : (s.cohort?.enrollments.map((e) => e.userId) ?? []);
    await notifyMany(members, {
      kind: 'TRAINER_NO_SHOW',
      title: 'Your trainer missed a session',
      body: s.kind === 'PT' ? "Sorry about that. We've added a session credit so you can book another one." : 'Sorry about that. Our team has been told and will follow up.',
      link: '/coaching',
    });
    await audit('session.trainer_no_show', { kind: 'Session', id: s.id }, null);
  }
  if (status === 'COMPLETED' || status === 'MEMBER_NO_SHOW') await accrueForSession(s.id);
  return updated;
}

export async function finalizeDueSessions(now = new Date()) {
  const due = await prisma.session.findMany({
    where: { status: { in: ACTIVE_SESSION }, startsAt: { lt: new Date(now.getTime() - (PT_RULES.roomClosesAfterMin + 30) * 60000) } },
    select: { id: true, startsAt: true, durationMin: true },
    take: 500,
  });
  let n = 0;
  for (const s of due) {
    if (new Date(sessionEnd(s).getTime() + PT_RULES.roomClosesAfterMin * 60000) <= now) {
      await finalizeSession(s.id);
      n++;
    }
  }
  return n;
}

/** One reminder per participant about an hour before each session. */
export async function sendSessionReminders(now = new Date()) {
  const soon = await prisma.session.findMany({
    where: { status: 'SCHEDULED', startsAt: { gt: now, lte: new Date(now.getTime() + 70 * 60000) } },
    include: { cohort: { include: { enrollments: { where: { status: 'ACTIVE' }, select: { userId: true } } } } },
  });
  let sent = 0;
  for (const s of soon) {
    const link = `/session/${s.id}`;
    if (await prisma.notification.findFirst({ where: { kind: 'SESSION_REMINDER', link }, select: { id: true } })) continue;
    const members = s.kind === 'PT' ? (s.memberId ? [s.memberId] : []) : (s.cohort?.enrollments.map((e) => e.userId) ?? []);
    await notifyMany([...members, s.trainerId], { kind: 'SESSION_REMINDER', title: 'Session starting soon', body: `Your session starts at ${when(s.startsAt)}. Join from the app; the room opens 15 minutes before.`, link });
    sent++;
  }
  return sent;
}

/**
 * Group schedule: create sessions on the given weekdays at a local time for the cohort's dates.
 * Skips days that already have a session and refuses times that clash with the trainer's calendar.
 */
export async function generateCohortSessions(cohortId: string, input: { weekdays: number[]; startMin: number; durationMin: number; timeZone: string }, actorId: string) {
  const c = await prisma.cohort.findUnique({ where: { id: cohortId }, include: { sessions: { where: { status: { not: 'CANCELED' } }, select: { startsAt: true } } } });
  if (!c) throw notFound('Cohort not found');
  if (!c.trainerId) throw conflict('NO_TRAINER', 'Assign a trainer to the cohort first');
  const trainerId = c.trainerId;
  const created: Date[] = [];
  const clashes: string[] = [];
  let day = localDay(c.startsAt, input.timeZone);
  const last = localDay(c.endsAt, input.timeZone);
  const existing = new Set(c.sessions.map((s) => localDay(s.startsAt, input.timeZone)));
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`trainer:${trainerId}`}))`;
    while (day <= last) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (input.weekdays.includes(weekday) && !existing.has(day)) {
        const startsAt = zonedTime(day, input.startMin, input.timeZone);
        const end = new Date(startsAt.getTime() + input.durationMin * 60000);
        if (startsAt > new Date() && startsAt >= c.startsAt && end <= c.endsAt) {
          const clash = await tx.session.findFirst({ where: { trainerId, status: { in: ACTIVE_SESSION }, startsAt: { lt: end, gt: new Date(startsAt.getTime() - 240 * 60000) } }, select: { startsAt: true, durationMin: true } });
          if (clash && sessionEnd(clash) > startsAt) clashes.push(day);
          else {
            await tx.session.create({ data: { kind: 'GROUP', cohortId: c.id, trainerId, startsAt, durationMin: input.durationMin, roomName: newRoomName('grp'), bookedById: actorId } });
            created.push(startsAt);
          }
        }
      }
      day = shiftDay(day, 1);
    }
  }, { timeout: 60_000 });
  await prisma.cohort.update({ where: { id: c.id }, data: { sessionMinutes: input.durationMin } });
  await audit('cohort.sessions_generated', { kind: 'Cohort', id: c.id }, actorId, { created: created.length, clashes: clashes.length });
  return { created: created.length, clashes };
}

/** Who may join a session room, and as what. Access ends after reassignment or when coaching ends. */
export async function sessionAccess(sessionId: string, userId: string, now = new Date()) {
  const s = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { assignment: { include: { coaching: true } }, cohort: { include: { enrollments: { where: { userId, status: 'ACTIVE' }, select: { id: true } } } } },
  });
  if (!s) throw notFound('Session not found');
  let role: 'trainer' | 'member' | null = null;
  if (s.trainerId === userId) {
    const app = await prisma.trainerApplication.findUnique({ where: { userId }, select: { status: true } });
    if (app?.status !== 'APPROVED') throw forbidden('Only approved, active trainers can start sessions');
    if (s.kind === 'PT' && (s.assignment?.trainerId !== userId || s.assignment?.status !== 'ACCEPTED')) throw forbidden('You are no longer assigned to this member');
    if (s.kind === 'GROUP' && s.cohort?.trainerId !== userId) throw forbidden('You are no longer the trainer for this cohort');
    role = 'trainer';
  } else if (s.kind === 'PT' && s.memberId === userId && s.assignment?.status === 'ACCEPTED' && s.assignment.coaching.status === 'ACTIVE') {
    role = 'member';
  } else if (s.kind === 'GROUP' && (s.cohort?.enrollments.length ?? 0) > 0) {
    role = 'member';
  }
  if (!role) throw notFound('Session not found');
  if (!ACTIVE_SESSION.includes(s.status)) throw conflict('SESSION_CLOSED', 'This session is not open');
  const opens = new Date(s.startsAt.getTime() - PT_RULES.roomOpensBeforeMin * 60000);
  const closes = new Date(sessionEnd(s).getTime() + PT_RULES.roomClosesAfterMin * 60000);
  if (now < opens) throw conflict('TOO_EARLY', `The room opens ${PT_RULES.roomOpensBeforeMin} minutes before the start.`, { opensAt: opens });
  if (now > closes) throw conflict('SESSION_CLOSED', 'This session has ended');
  return { session: s, role };
}
