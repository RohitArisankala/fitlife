import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { CASE_KINDS, PT_RULES } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth, requireRole } from '../lib/auth';
import { hasConsent } from '../lib/consent';
import { badRequest, conflict, forbidden, json, notFound, parse } from '../lib/http';
import { cancelSession, finalizeSession } from '../services/coaching';
import { holdEntries, statementFor } from '../services/earnings';
import { notify, notifyMany } from '../services/notify';

/**
 * Trainer workspace (PRD §08). Trainers see only members currently assigned to them, and only
 * what each member has consented to share. Access ends as soon as a member is reassigned.
 */
export const trainerWorkspaceRouter = Router();
trainerWorkspaceRouter.use(requireAuth, requireRole('TRAINER'));

async function requireActiveTrainer(userId: string) {
  const app = await prisma.trainerApplication.findUnique({ where: { userId }, select: { status: true } });
  if (app?.status !== 'APPROVED') throw forbidden(app?.status === 'SUSPENDED' ? 'Your trainer account is suspended' : 'Available after your application is approved');
}

/** The trainer's current, accepted assignment — or 404 (never reveal other members). */
async function ownAssignment(trainerId: string, assignmentId: string) {
  const a = await prisma.assignment.findUnique({ where: { id: assignmentId }, include: { coaching: true, member: { select: { id: true, displayName: true, timezone: true } } } });
  if (!a || a.trainerId !== trainerId || a.status !== 'ACCEPTED') throw notFound('Member not found');
  return a;
}

async function ownCohort(trainerId: string, cohortId: string) {
  const c = await prisma.cohort.findUnique({ where: { id: cohortId } });
  if (!c || c.trainerId !== trainerId) throw notFound('Cohort not found');
  return c;
}

const first = (n: string | null | undefined) => n?.split(' ')[0] ?? 'Member';

// ───────── Calendar & sessions ─────────

trainerWorkspaceRouter.get('/calendar', async (req, res) => {
  const q = parse(z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }), req.query);
  const u = me(req);
  await requireActiveTrainer(u.id);
  const from = q.from ?? new Date(Date.now() - 86400000);
  const to = q.to ?? new Date(Date.now() + 21 * 86400000);
  const sessions = await prisma.session.findMany({
    where: { trainerId: u.id, startsAt: { gte: from, lte: to } },
    orderBy: { startsAt: 'asc' },
    include: { cohort: { select: { name: true } } },
  });
  const memberIds = [...new Set(sessions.map((s) => s.memberId).filter(Boolean) as string[])];
  const members = await prisma.user.findMany({ where: { id: { in: memberIds } }, select: { id: true, displayName: true } });
  const name = new Map(members.map((m) => [m.id, first(m.displayName)]));
  res.json({
    sessions: sessions.map((s) => ({
      id: s.id, kind: s.kind, startsAt: s.startsAt, durationMin: s.durationMin, status: s.status,
      title: s.kind === 'PT' ? `1:1 with ${name.get(s.memberId!) ?? 'member'}` : (s.cohort?.name ?? 'Group session'),
      assignmentId: s.assignmentId, cohortId: s.cohortId,
    })),
  });
});

trainerWorkspaceRouter.get('/availability', async (req, res) => {
  const u = me(req);
  const [slots, user] = await Promise.all([
    prisma.availability.findMany({ where: { trainerId: u.id }, orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }),
    prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { timezone: true } }),
  ]);
  res.json({ slots: slots.map((s) => ({ weekday: s.weekday, startMin: s.startMin, endMin: s.endMin, capacity: s.capacity })), timezone: user.timezone, sessionMinutes: PT_RULES.sessionMinutes });
});

trainerWorkspaceRouter.get('/sessions/:id', async (req, res) => {
  const u = me(req);
  const s = await prisma.session.findUnique({
    where: { id: String(req.params.id) },
    include: { attendance: true, cohort: { include: { enrollments: { where: { status: { in: ['ACTIVE', 'COMPLETED'] } }, include: { user: { select: { id: true, displayName: true } } } } } }, coachingNotes: { orderBy: { createdAt: 'desc' } } },
  });
  if (!s || s.trainerId !== u.id) throw notFound('Session not found');
  let participants: Array<{ userId: string; name: string }> = [];
  if (s.kind === 'PT' && s.memberId) {
    const m = await prisma.user.findUnique({ where: { id: s.memberId }, select: { displayName: true } });
    participants = [{ userId: s.memberId, name: first(m?.displayName) }];
  } else if (s.cohort) {
    participants = s.cohort.enrollments.map((e) => ({ userId: e.user.id, name: first(e.user.displayName) }));
  }
  res.json({
    session: { id: s.id, kind: s.kind, startsAt: s.startsAt, durationMin: s.durationMin, status: s.status, summary: s.notes, cohortName: s.cohort?.name ?? null, assignmentId: s.assignmentId, cohortId: s.cohortId, trainerJoinedAt: s.trainerJoinedAt },
    participants: participants.map((p) => ({ ...p, attendance: s.attendance.find((a) => a.userId === p.userId)?.status ?? null })),
    notes: s.coachingNotes.map((n) => ({ id: n.id, body: n.body, visibility: n.visibility, createdAt: n.createdAt })),
  });
});

trainerWorkspaceRouter.post('/sessions/:id/attendance', async (req, res) => {
  const body = parse(z.object({ userId: z.string(), status: z.enum(['PRESENT', 'ABSENT', 'LATE']) }), req.body);
  const u = me(req);
  const s = await prisma.session.findUnique({ where: { id: String(req.params.id) }, include: { cohort: { include: { enrollments: { where: { userId: body.userId } } } } } });
  if (!s || s.trainerId !== u.id) throw notFound('Session not found');
  if (s.startsAt > new Date()) throw conflict('NOT_STARTED', 'Attendance can be marked once the session starts');
  const belongs = s.kind === 'PT' ? s.memberId === body.userId : (s.cohort?.enrollments.length ?? 0) > 0;
  if (!belongs) throw badRequest('That person is not in this session');
  await prisma.attendance.upsert({
    where: { sessionId_userId: { sessionId: s.id, userId: body.userId } },
    create: { sessionId: s.id, userId: body.userId, status: body.status, markedById: u.id },
    update: { status: body.status, markedById: u.id },
  });
  res.json({ ok: true });
});

/** End a session now: records the outcome (completed / member no-show) and earnings. */
trainerWorkspaceRouter.post('/sessions/:id/complete', async (req, res) => {
  const body = parse(z.object({ summary: z.string().trim().max(2000).optional() }), req.body ?? {});
  const u = me(req);
  await requireActiveTrainer(u.id);
  const s = await prisma.session.findUnique({ where: { id: String(req.params.id) } });
  if (!s || s.trainerId !== u.id) throw notFound('Session not found');
  if (s.startsAt > new Date()) throw conflict('NOT_STARTED', 'You can complete a session after it starts');
  if (!s.trainerJoinedAt) throw conflict('NOT_JOINED', 'Join the session room first. Sessions run inside the app.');
  if (body.summary) await prisma.session.update({ where: { id: s.id }, data: { notes: body.summary } });
  const done = await finalizeSession(s.id, { force: true });
  if (body.summary && done) {
    const members = done.memberId ? [done.memberId] : (await prisma.enrollment.findMany({ where: { cohortId: done.cohortId!, status: 'ACTIVE' }, select: { userId: true } })).map((e) => e.userId);
    await notifyMany(members, { kind: 'SESSION_SUMMARY', title: 'Session summary from your trainer', body: body.summary.slice(0, 140), link: '/coaching' });
  }
  res.json({ session: done && { id: done.id, status: done.status } });
});

trainerWorkspaceRouter.post('/sessions/:id/cancel', async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  const r = await cancelSession(String(req.params.id), { id: me(req).id, role: 'TRAINER' }, body.reason);
  res.json({ session: { id: r.session.id, status: r.session.status } });
});

trainerWorkspaceRouter.post('/sessions/:id/notes', async (req, res) => {
  const body = parse(z.object({ body: z.string().trim().min(1).max(2000), visibility: z.enum(['PRIVATE', 'SHARED']).default('PRIVATE') }), req.body);
  const u = me(req);
  const s = await prisma.session.findUnique({ where: { id: String(req.params.id) } });
  if (!s || s.trainerId !== u.id) throw notFound('Session not found');
  const note = await prisma.coachingNote.create({ data: { trainerId: u.id, sessionId: s.id, assignmentId: s.assignmentId, cohortId: s.cohortId, memberId: s.memberId, body: body.body, visibility: body.visibility } });
  res.status(201).json({ note: { id: note.id, body: note.body, visibility: note.visibility, createdAt: note.createdAt } });
});

// ───────── Members: consented details, plan, notes, check-ins ─────────

trainerWorkspaceRouter.get('/members/:assignmentId', async (req, res) => {
  const u = me(req);
  await requireActiveTrainer(u.id);
  const a = await ownAssignment(u.id, String(req.params.assignmentId));
  const memberId = a.member.id;
  const [shares, shareHealth] = await Promise.all([hasConsent(memberId, 'TRAINER_ACCESS'), hasConsent(memberId, 'HEALTH_DATA')]);
  const [profile, logs, sessions, plan, notes, checkIns, measurements] = await Promise.all([
    shares ? prisma.memberProfile.findUnique({ where: { userId: memberId } }) : null,
    shares ? prisma.workoutLog.findMany({ where: { userId: memberId }, orderBy: { completedAt: 'desc' }, take: 20, include: { workout: { select: { title: true } } } }) : [],
    prisma.session.findMany({ where: { assignmentId: a.id }, orderBy: { startsAt: 'desc' }, take: 30 }),
    prisma.coachingPlan.findUnique({ where: { assignmentId: a.id }, include: { versions: { orderBy: { version: 'desc' }, take: 10 } } }),
    prisma.coachingNote.findMany({ where: { assignmentId: a.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.checkIn.findMany({ where: { assignmentId: a.id }, orderBy: { week: 'desc' }, take: 12 }),
    shares && shareHealth ? prisma.measurement.findMany({ where: { userId: memberId, kind: { in: ['weight', 'waist'] } }, orderBy: { measuredAt: 'desc' }, take: 20 }) : [],
  ]);
  res.json({
    member: { name: first(a.member.displayName), timezone: a.member.timezone, startsAt: a.coaching.startsAt, endsAt: a.coaching.endsAt, preferences: json<Record<string, unknown>>(a.preferences, {}) },
    sharing: { progress: shares, health: shares && shareHealth },
    profile: profile && {
      ageRange: profile.ageRange,
      goals: json<string[]>(profile.goals, []),
      experience: profile.experience,
      workoutSetting: profile.workoutSetting,
      equipment: json<string[]>(profile.equipment, []),
      minutesPerDay: profile.minutesPerDay,
      daysPerWeek: profile.daysPerWeek,
      ...(shareHealth ? { injuries: profile.injuries, limitations: profile.limitations, dietaryPreference: profile.dietaryPreference, allergies: json<string[]>(profile.allergies, []) } : {}),
    },
    workouts: logs.map((l) => ({ title: l.workout.title, completedAt: l.completedAt, durationMin: Math.round((l.durationSec ?? 0) / 60), effort: l.perceivedEffort })),
    measurements: measurements.map((m) => ({ kind: m.kind, value: m.value, unit: m.unit, measuredAt: m.measuredAt })),
    sessions: sessions.map((s) => ({ id: s.id, startsAt: s.startsAt, status: s.status })),
    plan: plan && { currentVersion: plan.currentVersion, versions: plan.versions.map((v) => ({ version: v.version, content: v.content, changeNote: v.changeNote, createdAt: v.createdAt })) },
    notes: notes.map((n) => ({ id: n.id, body: n.body, visibility: n.visibility, createdAt: n.createdAt })),
    checkIns: checkIns.map((c) => ({ id: c.id, week: c.week, energy: c.energy, adherence: c.adherence, note: c.note, trainerReply: c.trainerReply })),
  });
});

const planItem = z.object({
  type: z.enum(['WORKOUT', 'MEAL', 'NOTE']),
  id: z.string().optional(),
  slug: z.string().max(120).optional(),
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(300).optional(),
});
const planContent = z.object({
  focus: z.string().trim().max(300).default(''),
  days: z.array(z.object({ weekday: z.number().int().min(0).max(6), items: z.array(planItem).max(12) })).max(7),
});

/** Plans are built only from approved (published) workouts and meals; every save is a new version. */
async function validatePlan(content: z.infer<typeof planContent>) {
  const workoutIds = content.days.flatMap((d) => d.items.filter((i) => i.type === 'WORKOUT').map((i) => i.id)).filter(Boolean) as string[];
  const mealIds = content.days.flatMap((d) => d.items.filter((i) => i.type === 'MEAL').map((i) => i.id)).filter(Boolean) as string[];
  if (content.days.some((d) => d.items.some((i) => i.type !== 'NOTE' && !i.id))) throw badRequest('Workouts and meals must come from the library');
  const [w, m] = await Promise.all([
    prisma.workout.count({ where: { id: { in: workoutIds }, status: 'PUBLISHED' } }),
    prisma.meal.count({ where: { id: { in: mealIds }, status: 'PUBLISHED' } }),
  ]);
  if (w !== new Set(workoutIds).size || m !== new Set(mealIds).size) throw badRequest('Plans can only use published library workouts and meals');
}

async function savePlanVersion(where: { assignmentId?: string; cohortId?: string }, trainerId: string, memberId: string | null, content: z.infer<typeof planContent>, changeNote?: string) {
  await validatePlan(content);
  return prisma.$transaction(async (tx) => {
    const plan =
      (await tx.coachingPlan.findFirst({ where })) ??
      (await tx.coachingPlan.create({ data: { ...where, trainerId, memberId } }));
    const version = plan.currentVersion + 1;
    await tx.planVersion.create({ data: { planId: plan.id, version, content, changeNote: changeNote ?? null, createdById: trainerId } });
    await tx.coachingPlan.update({ where: { id: plan.id }, data: { currentVersion: version, trainerId } });
    return { planId: plan.id, version };
  });
}

trainerWorkspaceRouter.put('/members/:assignmentId/plan', async (req, res) => {
  const body = parse(z.object({ content: planContent, changeNote: z.string().trim().max(300).optional() }), req.body);
  const u = me(req);
  await requireActiveTrainer(u.id);
  const a = await ownAssignment(u.id, String(req.params.assignmentId));
  const saved = await savePlanVersion({ assignmentId: a.id }, u.id, a.memberId, body.content, body.changeNote);
  await notify(a.memberId, { kind: 'PLAN_UPDATED', title: 'Your plan was updated', body: body.changeNote ?? 'Your trainer updated your plan.', link: '/coaching' });
  await audit('plan.version_saved', { kind: 'CoachingPlan', id: saved.planId }, u.id, { version: saved.version });
  res.json(saved);
});

trainerWorkspaceRouter.post('/members/:assignmentId/notes', async (req, res) => {
  const body = parse(z.object({ body: z.string().trim().min(1).max(2000), visibility: z.enum(['PRIVATE', 'SHARED']).default('PRIVATE') }), req.body);
  const u = me(req);
  const a = await ownAssignment(u.id, String(req.params.assignmentId));
  const note = await prisma.coachingNote.create({ data: { trainerId: u.id, assignmentId: a.id, memberId: a.memberId, body: body.body, visibility: body.visibility } });
  if (body.visibility === 'SHARED') await notify(a.memberId, { kind: 'TRAINER_NOTE', title: 'A note from your trainer', body: body.body.slice(0, 140), link: '/coaching' });
  res.status(201).json({ note: { id: note.id, body: note.body, visibility: note.visibility, createdAt: note.createdAt } });
});

trainerWorkspaceRouter.post('/check-ins/:id/reply', async (req, res) => {
  const body = parse(z.object({ reply: z.string().trim().min(1).max(1000) }), req.body);
  const u = me(req);
  const c = await prisma.checkIn.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw notFound('Check-in not found');
  if (c.assignmentId) await ownAssignment(u.id, c.assignmentId);
  else if (c.cohortId) await ownCohort(u.id, c.cohortId);
  else throw notFound('Check-in not found');
  await prisma.checkIn.update({ where: { id: c.id }, data: { trainerReply: body.reply, repliedAt: new Date() } });
  await notify(c.memberId, { kind: 'CHECK_IN_REPLY', title: 'Your trainer replied to your check-in', body: body.reply.slice(0, 140), link: '/coaching' });
  res.json({ ok: true });
});

// ───────── Cohorts: participants (first names only), check-ins, plan, announcements ─────────

trainerWorkspaceRouter.get('/cohorts/:id', async (req, res) => {
  const u = me(req);
  await requireActiveTrainer(u.id);
  const c = await ownCohort(u.id, String(req.params.id));
  const [enrollments, sessions, checkIns, community, plan] = await Promise.all([
    prisma.enrollment.findMany({ where: { cohortId: c.id, status: { in: ['ACTIVE', 'WAITLISTED'] } }, include: { user: { select: { id: true, displayName: true } } } }),
    prisma.session.findMany({ where: { cohortId: c.id }, orderBy: { startsAt: 'asc' }, include: { attendance: true } }),
    prisma.checkIn.findMany({ where: { cohortId: c.id }, orderBy: { week: 'desc' }, take: 50 }),
    prisma.community.findFirst({ where: { cohortId: c.id }, include: { posts: { orderBy: { createdAt: 'desc' }, take: 20 } } }),
    prisma.coachingPlan.findUnique({ where: { cohortId: c.id }, include: { versions: { orderBy: { version: 'desc' }, take: 5 } } }),
  ]);
  const name = new Map(enrollments.map((e) => [e.user.id, first(e.user.displayName)]));
  const completed = sessions.filter((s) => s.status === 'COMPLETED');
  res.json({
    cohort: { id: c.id, name: c.name, startsAt: c.startsAt, endsAt: c.endsAt, capacity: c.capacity, enrolled: c.enrolledCount, status: c.status },
    members: enrollments.map((e) => ({
      userId: e.user.id, name: first(e.user.displayName), status: e.status,
      attended: completed.filter((s) => s.attendance.some((a) => a.userId === e.user.id && ['PRESENT', 'LATE', 'JOINED'].includes(a.status))).length,
    })),
    progress: { completedSessions: completed.length, totalSessions: sessions.filter((s) => s.status !== 'CANCELED').length },
    upcoming: sessions.filter((s) => ['SCHEDULED', 'LIVE'].includes(s.status)).slice(0, 10).map((s) => ({ id: s.id, startsAt: s.startsAt, durationMin: s.durationMin, status: s.status })),
    checkIns: checkIns.map((x) => ({ id: x.id, name: name.get(x.memberId) ?? 'Member', week: x.week, energy: x.energy, adherence: x.adherence, note: x.note, trainerReply: x.trainerReply })),
    announcements: (community?.posts ?? []).map((p) => ({ id: p.id, body: p.body, status: p.status, createdAt: p.createdAt })),
    plan: plan && { currentVersion: plan.currentVersion, versions: plan.versions.map((v) => ({ version: v.version, content: v.content, changeNote: v.changeNote, createdAt: v.createdAt })) },
  });
});

trainerWorkspaceRouter.post('/cohorts/:id/announcements', async (req, res) => {
  const body = parse(z.object({ body: z.string().trim().min(2).max(2000) }), req.body);
  const u = me(req);
  await requireActiveTrainer(u.id);
  const c = await ownCohort(u.id, String(req.params.id));
  const community = (await prisma.community.findFirst({ where: { cohortId: c.id } })) ?? (await prisma.community.create({ data: { kind: 'PROGRAMME', name: c.name, cohortId: c.id } }));
  const post = await prisma.post.create({ data: { communityId: community.id, authorId: u.id, body: body.body } });
  const members = await prisma.enrollment.findMany({ where: { cohortId: c.id, status: 'ACTIVE' }, select: { userId: true } });
  await notifyMany(members.map((m) => m.userId), { kind: 'ANNOUNCEMENT', title: `${c.name}: new announcement`, body: body.body.slice(0, 140), link: '/coaching' });
  res.status(201).json({ announcement: { id: post.id, body: post.body, createdAt: post.createdAt } });
});

trainerWorkspaceRouter.put('/cohorts/:id/plan', async (req, res) => {
  const body = parse(z.object({ content: planContent, changeNote: z.string().trim().max(300).optional() }), req.body);
  const u = me(req);
  await requireActiveTrainer(u.id);
  const c = await ownCohort(u.id, String(req.params.id));
  const saved = await savePlanVersion({ cohortId: c.id }, u.id, null, body.content, body.changeNote);
  const members = await prisma.enrollment.findMany({ where: { cohortId: c.id, status: 'ACTIVE' }, select: { userId: true } });
  await notifyMany(members.map((m) => m.userId), { kind: 'PLAN_UPDATED', title: `${c.name}: plan updated`, body: body.changeNote ?? 'Your trainer updated the group plan.', link: '/coaching' });
  res.json(saved);
});

/** Library search for plan building: published workouts and meals only. */
trainerWorkspaceRouter.get('/library', async (req, res) => {
  const q = parse(z.object({ type: z.enum(['WORKOUT', 'MEAL']), q: z.string().trim().max(60).default('') }), req.query);
  const where = { status: 'PUBLISHED', ...(q.q ? { title: { contains: q.q, mode: 'insensitive' as const } } : {}) };
  const items =
    q.type === 'WORKOUT'
      ? (await prisma.workout.findMany({ where, take: 25, orderBy: { title: 'asc' }, select: { id: true, slug: true, title: true, durationMin: true, category: true } })).map((w) => ({ ...w, subtitle: `${w.durationMin} min · ${w.category}` }))
      : (await prisma.meal.findMany({ where, take: 25, orderBy: { title: 'asc' }, select: { id: true, slug: true, title: true, calories: true, mealType: true } })).map((m) => ({ ...m, subtitle: `${m.mealType} · ${m.calories} kcal` }));
  res.json({ items });
});

// ───────── Earnings & payout account ─────────

trainerWorkspaceRouter.get('/earnings', async (req, res) => {
  res.json(await statementFor(me(req).id));
});

/**
 * Payout details. In production the app sends bank/UPI details straight to the payout provider,
 * which returns a token; here a simulated provider tokenises them. Only a masked label is stored.
 */
trainerWorkspaceRouter.put('/payout-account', async (req, res) => {
  const body = parse(
    z.discriminatedUnion('method', [
      z.object({ method: z.literal('UPI'), upiId: z.string().trim().regex(/^[\w.\-]{2,64}@[a-zA-Z]{2,64}$/, 'Enter a UPI ID like name@bank') }),
      z.object({ method: z.literal('BANK'), accountNumber: z.string().regex(/^\d{9,18}$/, 'Enter 9–18 digits'), ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC') }),
    ]),
    req.body,
  );
  const u = me(req);
  await requireActiveTrainer(u.id);
  const maskedLabel = body.method === 'UPI' ? `UPI ••••@${body.upiId.split('@')[1]}` : `A/c ••••${body.accountNumber.slice(-4)} · ${body.ifsc.slice(0, 4)}`;
  const providerToken = `sim_tok_${crypto.randomBytes(12).toString('hex')}`;
  await prisma.$transaction([
    prisma.payoutAccount.upsert({ where: { trainerId: u.id }, create: { trainerId: u.id, method: body.method, maskedLabel, providerToken }, update: { method: body.method, maskedLabel, providerToken, verifiedAt: new Date() } }),
    prisma.trainerProfile.update({ where: { userId: u.id }, data: { payoutVerifiedAt: new Date() } }),
  ]);
  await audit('trainer.payout_account_set', { kind: 'TrainerProfile', id: u.id }, u.id, { method: body.method });
  res.json({ account: { method: body.method, maskedLabel } });
});

// ───────── Support (payout disputes and other issues) ─────────

trainerWorkspaceRouter.get('/support', async (req, res) => {
  const cases = await prisma.supportCase.findMany({ where: { openedById: me(req).id }, orderBy: { createdAt: 'desc' }, take: 30 });
  res.json({ cases: cases.map((c) => ({ id: c.id, kind: c.kind, subject: c.subject, status: c.status, resolution: c.resolution, createdAt: c.createdAt })) });
});

trainerWorkspaceRouter.post('/support', async (req, res) => {
  const body = parse(
    z.object({ kind: z.enum(CASE_KINDS), subject: z.string().trim().min(3).max(120), body: z.string().trim().min(5).max(2000), ledgerEntryId: z.string().optional(), sessionId: z.string().optional() }),
    req.body,
  );
  const u = me(req);
  if (body.ledgerEntryId) {
    const e = await prisma.ledgerEntry.findUnique({ where: { id: body.ledgerEntryId } });
    if (!e || e.trainerId !== u.id) throw notFound('Ledger entry not found');
  }
  const c = await prisma.supportCase.create({
    data: { openedById: u.id, openedByRole: 'TRAINER', kind: body.kind, subject: body.subject, body: body.body, ledgerEntryId: body.ledgerEntryId ?? null, sessionId: body.sessionId ?? null },
  });
  if (body.kind === 'PAYOUT_DISPUTE' && body.ledgerEntryId) await holdEntries({ id: body.ledgerEntryId }, 'Payout dispute open');
  res.status(201).json({ case: { id: c.id, status: c.status }, message: 'Thanks. The finance team will review this and reply in the app.' });
});
