/**
 * Phase 3 acceptance tests: sessions and booking, room access, wrap-up, earnings and payouts,
 * trainer workspace, group schedules, substitution and support cases (PRD §06–§08, §12).
 */
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/env';
import { finalizeDueSessions } from '../src/services/coaching';
import { promoteEligible } from '../src/services/earnings';
import { api, buy, login, newMember, prisma } from './helpers';

type Auth = Record<string, string>;
let admin: { auth: Auth };
let meera: { auth: Auth; userId: string };
let rahul: { auth: Auth; userId: string };

beforeAll(async () => {
  admin = await login('admin@gym.test', 'admin');
  meera = await login('trainer@gym.test', 'trainer');
  rahul = await login('trainer2@gym.test', 'trainer');
  // Room tokens are signed locally; no LiveKit server is contacted in tests.
  Object.assign(env, { livekitUrl: 'wss://test.livekit.invalid', livekitApiKey: 'APItest', livekitApiSecret: 'secret-secret-secret-secret-secret-1234' });
});
afterAll(() => {
  Object.assign(env, { livekitUrl: '', livekitApiKey: '', livekitApiSecret: '' });
});

/** A member with personal training accepted by the given trainer. */
async function coachedMember(trainer: { auth: Auth; userId: string }) {
  const m = await newMember();
  await buy(m.auth, 'PT_PACKAGE');
  const a = await prisma.assignment.findFirstOrThrow({ where: { memberId: m.userId } });
  const assigned = await api().post(`/admin/assignments/${a.id}/assign`).set(admin.auth).send({ trainerId: trainer.userId });
  expect(assigned.status).toBe(200);
  const accepted = await api().post(`/trainer/assignments/${a.id}/accept`).set(trainer.auth);
  expect(accepted.status).toBe(200);
  return { ...m, assignmentId: a.id };
}

/** Monday (IST) at least `weeksAhead` weeks from now, as YYYY-MM-DD. */
function mondayAhead(weeksAhead: number) {
  const d = new Date(Date.now() + 5.5 * 3600000 + weeksAhead * 7 * 86400000);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 7);
  return d.toISOString().slice(0, 10);
}

/** A session that starts now, for room and wrap-up tests (bypasses the booking notice rule). */
async function sessionNow(m: { userId: string; assignmentId: string }, trainerId: string, minutesFromNow = 0) {
  return prisma.session.create({
    data: { kind: 'PT', assignmentId: m.assignmentId, memberId: m.userId, trainerId, startsAt: new Date(Date.now() + minutesFromNow * 60000), durationMin: 60, roomName: `pt_test_${crypto.randomUUID()}` },
  });
}

describe('Personal training sessions', () => {
  it('shows the trainer and allowance, books open slots, and enforces 4 sessions a week', async () => {
    const m = await coachedMember(meera);
    const overview = await api().get('/me/coaching').set(m.auth);
    expect(overview.body.personal.trainer.name).toBe('Meera Trainer');
    expect(overview.body.personal.allowance).toMatchObject({ perWeek: 4, remaining: 4 });

    const monday = mondayAhead(1);
    const slots = await api().get('/me/coaching/slots').set(m.auth).query({ from: monday, days: 7 });
    expect(slots.status).toBe(200);
    expect(slots.body.slots.length).toBeGreaterThanOrEqual(5);
    const picks = slots.body.slots.slice(0, 5).map((s: { startsAt: string }) => s.startsAt);

    for (const startsAt of picks.slice(0, 4)) {
      const r = await api().post('/me/coaching/sessions').set(m.auth).send({ startsAt });
      expect(r.status).toBe(201);
    }
    const fifth = await api().post('/me/coaching/sessions').set(m.auth).send({ startsAt: picks[4] });
    expect(fifth.status).toBe(409);
    expect(fifth.body.error.code).toBe('WEEKLY_LIMIT');

    // On-time cancellation gives the session back.
    const upcoming = (await api().get('/me/coaching').set(m.auth)).body.personal.upcoming;
    const cancel = await api().post(`/me/coaching/sessions/${upcoming[0].id}/cancel`).set(m.auth).send({ reason: 'Travelling' });
    expect(cancel.body.lateCancel).toBe(false);
    expect((await api().post('/me/coaching/sessions').set(m.auth).send({ startsAt: picks[4] })).status).toBe(201);
  });

  it('never double-books a trainer, even with simultaneous requests', async () => {
    const a = await coachedMember(meera);
    const b = await coachedMember(meera);
    const slots = await api().get('/me/coaching/slots').set(a.auth).query({ from: mondayAhead(2), days: 7 });
    const target = slots.body.slots[0].startsAt;
    const [r1, r2] = await Promise.all([
      api().post('/me/coaching/sessions').set(a.auth).send({ startsAt: target }),
      api().post('/me/coaching/sessions').set(b.auth).send({ startsAt: target }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(await prisma.session.count({ where: { trainerId: meera.userId, startsAt: new Date(target), status: 'SCHEDULED' } })).toBe(1);
  });

  it('refuses bookings without enough notice or outside the trainer\'s hours', async () => {
    const m = await coachedMember(meera);
    const soon = new Date(Date.now() + 2 * 3600000);
    soon.setUTCMinutes(0, 0, 0);
    expect((await api().post('/me/coaching/sessions').set(m.auth).send({ startsAt: soon.toISOString() })).body.error.code).toBe('SLOT_UNAVAILABLE');
    const free = await newMember();
    expect((await api().get('/me/coaching/slots').set(free.auth)).status).toBe(409);
  });
});

describe('Video rooms', () => {
  it('lets only the assigned member and trainer in, inside the time window', async () => {
    const m = await coachedMember(meera);
    const other = await newMember();
    const s = await sessionNow(m, meera.userId);

    const memberToken = await api().post('/video/token').set(m.auth).send({ kind: 'session', id: s.id });
    expect(memberToken.status).toBe(200);
    expect(memberToken.body).toMatchObject({ role: 'member', url: 'wss://test.livekit.invalid' });
    expect(memberToken.body.token.split('.')).toHaveLength(3);
    expect((await prisma.attendance.findFirstOrThrow({ where: { sessionId: s.id, userId: m.userId } })).status).toBe('JOINED');

    expect((await api().post('/video/token').set(other.auth).send({ kind: 'session', id: s.id })).status).toBe(404);
    expect((await api().post('/video/token').set(rahul.auth).send({ kind: 'session', id: s.id })).status).toBe(404);

    const trainerToken = await api().post('/video/token').set(meera.auth).send({ kind: 'session', id: s.id });
    expect(trainerToken.body.role).toBe('trainer');
    expect((await prisma.session.findUniqueOrThrow({ where: { id: s.id } })).trainerJoinedAt).not.toBeNull();

    // Too early: a session tomorrow.
    const later = await sessionNow(m, meera.userId, 24 * 60);
    expect((await api().post('/video/token').set(m.auth).send({ kind: 'session', id: later.id })).body.error.code).toBe('TOO_EARLY');

    // After substitution the old trainer loses access at once.
    const sub = await api().post(`/admin/assignments/${m.assignmentId}/substitute`).set(admin.auth).send({ trainerId: rahul.userId, reason: 'Trainer on leave' });
    expect(sub.status).toBe(200);
    expect((await api().post('/video/token').set(meera.auth).send({ kind: 'session', id: later.id })).status).toBe(404);
    expect((await api().get(`/trainer/members/${m.assignmentId}`).set(meera.auth)).status).toBe(404);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: later.id } })).trainerId).toBe(rahul.userId);
    expect(await prisma.notification.count({ where: { userId: m.userId, kind: 'TRAINER_CHANGED' } })).toBe(1);
  });

  it('reports clearly when video is not configured', async () => {
    const m = await coachedMember(meera);
    const s = await sessionNow(m, meera.userId);
    const saved = { ...env };
    Object.assign(env, { livekitUrl: '' });
    const r = await api().post('/video/token').set(m.auth).send({ kind: 'session', id: s.id });
    Object.assign(env, { livekitUrl: saved.livekitUrl });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('VIDEO_NOT_CONFIGURED');
  });
});

describe('Session wrap-up and earnings', () => {
  it('credits the member when the trainer does not show, and records earnings when a session completes', async () => {
    const m = await coachedMember(meera);
    const missed = await prisma.session.create({
      data: { kind: 'PT', assignmentId: m.assignmentId, memberId: m.userId, trainerId: meera.userId, startsAt: new Date(Date.now() - 4 * 3600000), durationMin: 60, roomName: `pt_test_${crypto.randomUUID()}` },
    });
    const held = await prisma.session.create({
      data: {
        kind: 'PT', assignmentId: m.assignmentId, memberId: m.userId, trainerId: meera.userId, startsAt: new Date(Date.now() - 3 * 3600000), durationMin: 60,
        roomName: `pt_test_${crypto.randomUUID()}`, trainerJoinedAt: new Date(Date.now() - 3 * 3600000), attendance: { create: { userId: m.userId, status: 'JOINED', joinedAt: new Date() } },
      },
    });
    await finalizeDueSessions();
    expect((await prisma.session.findUniqueOrThrow({ where: { id: missed.id } })).status).toBe('TRAINER_NO_SHOW');
    expect((await prisma.session.findUniqueOrThrow({ where: { id: held.id } })).status).toBe('COMPLETED');
    const overview = await api().get('/me/coaching').set(m.auth);
    expect(overview.body.personal.allowance.credits).toBe(1);

    const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { sessionId: held.id } });
    // ₹12,999 over 4 sessions a week for 9 weeks = 36 sessions; 20% commission.
    expect(entry).toMatchObject({ grossPaise: Math.round(1299900 / 36), status: 'PENDING' });
    expect(entry.commissionPaise).toBe(Math.round(entry.grossPaise * 0.2));
    expect(await prisma.ledgerEntry.count({ where: { sessionId: missed.id } })).toBe(0);
    // Running the wrap-up again never accrues twice.
    await finalizeDueSessions();
    expect(await prisma.ledgerEntry.count({ where: { sessionId: held.id } })).toBe(1);
  });

  it('pays out once: separate approver, failure then retry, and no double payout', async () => {
    const m = await coachedMember(rahul);
    const s = await prisma.session.create({
      data: {
        kind: 'PT', assignmentId: m.assignmentId, memberId: m.userId, trainerId: rahul.userId, startsAt: new Date(Date.now() - 3 * 3600000), durationMin: 60,
        roomName: `pt_test_${crypto.randomUUID()}`, trainerJoinedAt: new Date(), attendance: { create: { userId: m.userId, status: 'JOINED' } },
      },
    });
    await finalizeDueSessions();
    await prisma.ledgerEntry.updateMany({ where: { sessionId: s.id }, data: { eligibleAt: new Date(Date.now() - 1000) } });
    await promoteEligible();

    const finance = await login('finance@gym.test', 'admin');
    const finance2 = await login('finance2@gym.test', 'admin');
    const run = await api().post('/admin/payouts/run').set(finance.auth);
    expect(run.status).toBe(200);
    const payout = await prisma.payout.findFirstOrThrow({ where: { trainerId: rahul.userId, status: 'DRAFT' } });
    expect((await api().post('/admin/payouts/run').set(finance.auth)).body.payouts).toBe(0);

    expect((await api().post(`/admin/payouts/${payout.id}/approve`).set(finance.auth)).status).toBe(403);
    expect((await api().post(`/admin/payouts/${payout.id}/approve`).set(admin.auth)).status).toBe(403);
    expect((await api().post(`/admin/payouts/${payout.id}/approve`).set(finance2.auth)).status).toBe(200);

    const failed = await api().post(`/admin/payouts/${payout.id}/send`).set(finance2.auth).send({ simulateFailure: true });
    expect(failed.body.payout.status).toBe('FAILED');
    const paid = await api().post(`/admin/payouts/${payout.id}/send`).set(finance2.auth).send({});
    expect(paid.body.payout.status).toBe('PAID');
    const again = await api().post(`/admin/payouts/${payout.id}/send`).set(finance2.auth).send({});
    expect(again.body.payout).toMatchObject({ status: 'PAID', attempts: 2 });
    expect(await prisma.ledgerEntry.count({ where: { payoutId: payout.id, status: 'PAID' } })).toBeGreaterThan(0);

    const statement = await api().get('/trainer/earnings').set(rahul.auth);
    expect(statement.body.totals.paid).toBe(payout.amountPaise);
    expect(statement.body.policyNote).toMatch(/still being finalised/);
  });

  it('holds earnings while a member complaint is open, and releases them on resolution', async () => {
    const m = await coachedMember(meera);
    const s = await prisma.session.create({
      data: {
        kind: 'PT', assignmentId: m.assignmentId, memberId: m.userId, trainerId: meera.userId, startsAt: new Date(Date.now() - 3 * 3600000), durationMin: 60,
        roomName: `pt_test_${crypto.randomUUID()}`, trainerJoinedAt: new Date(), attendance: { create: { userId: m.userId, status: 'JOINED' } },
      },
    });
    await finalizeDueSessions();
    const c = await api().post('/me/coaching/support').set(m.auth).send({ kind: 'SESSION_ISSUE', subject: 'Session ended early', body: 'The trainer left after 20 minutes.', sessionId: s.id });
    expect(c.status).toBe(201);
    expect((await prisma.ledgerEntry.findFirstOrThrow({ where: { sessionId: s.id } })).status).toBe('HELD');
    const resolved = await api().post(`/admin/cases/${c.body.case.id}`).set(admin.auth).send({ status: 'RESOLVED', resolution: 'Checked the session; it ran the full hour.', releaseEarnings: true });
    expect(resolved.status).toBe(200);
    expect((await prisma.ledgerEntry.findFirstOrThrow({ where: { sessionId: s.id } })).status).toBe('PENDING');
  });
});

describe('Trainer workspace', () => {
  it('shows consented details only, keeps plan versions, and uses library items only', async () => {
    const m = await coachedMember(meera);
    await api().put('/me/profile').set(m.auth).send({ goals: ['build-muscle'], experience: 'beginner', displayName: 'Priya Sharma' });
    const before = await api().get(`/trainer/members/${m.assignmentId}`).set(meera.auth);
    expect(before.status).toBe(200);
    expect(before.body.profile).toBeNull();
    expect(before.body.member.name).toBe('Priya');

    await api().post('/me/consents').set(m.auth).send({ purpose: 'TRAINER_ACCESS', granted: true });
    const after = await api().get(`/trainer/members/${m.assignmentId}`).set(meera.auth);
    expect(after.body.profile.goals).toEqual(['build-muscle']);
    expect(after.body.profile.injuries).toBeUndefined();

    const w = await prisma.workout.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    const content = { focus: 'Build a base', days: [{ weekday: 1, items: [{ type: 'WORKOUT', id: w.id, slug: w.slug, title: w.title }] }] };
    expect((await api().put(`/trainer/members/${m.assignmentId}/plan`).set(meera.auth).send({ content })).body.version).toBe(1);
    expect((await api().put(`/trainer/members/${m.assignmentId}/plan`).set(meera.auth).send({ content, changeNote: 'Added rest day' })).body.version).toBe(2);
    const bad = await api().put(`/trainer/members/${m.assignmentId}/plan`).set(meera.auth).send({ content: { focus: '', days: [{ weekday: 1, items: [{ type: 'WORKOUT', id: 'nope', title: 'Made up' }] }] } });
    expect(bad.status).toBe(400);
    expect((await api().get('/me/coaching').set(m.auth)).body.personal.plan.version).toBe(2);
    expect((await api().get(`/trainer/members/${m.assignmentId}`).set(rahul.auth)).status).toBe(404);

    await api().post('/me/coaching/check-ins').set(m.auth).send({ energy: 4, adherence: 3, note: 'Busy week' });
    const detail = await api().get(`/trainer/members/${m.assignmentId}`).set(meera.auth);
    const ci = detail.body.checkIns[0];
    expect(ci).toMatchObject({ energy: 4, adherence: 3 });
    await api().post(`/trainer/check-ins/${ci.id}/reply`).set(meera.auth).send({ reply: 'Great effort, keep going' });
    expect((await api().get('/me/coaching').set(m.auth)).body.personal.checkIn.trainerReply).toBe('Great effort, keep going');
  });
});

describe('Group cohorts', () => {
  it('publishes a schedule, shows it to members, and supports announcements and substitution', async () => {
    const created = await api().post('/admin/cohorts').set(admin.auth).send({ name: `Evening Flow ${crypto.randomUUID().slice(0, 4)}`, startsAt: new Date(Date.now() + 3 * 86400000).toISOString(), trainerId: rahul.userId });
    expect(created.status).toBe(201);
    const cohortId = created.body.cohort.id;
    const sched = await api().post(`/admin/cohorts/${cohortId}/sessions`).set(admin.auth).send({ weekdays: [2, 4], startTime: '18:00', durationMin: 60 });
    expect(sched.status).toBe(200);
    expect(sched.body.created).toBeGreaterThan(20);

    const m = await newMember();
    const { complete } = await buy(m.auth, 'GROUP_PACKAGE', { cohortId });
    expect(complete!.status).toBe(200);
    const view = await api().get('/me/coaching').set(m.auth);
    const g = view.body.groups.find((x: { cohortId: string }) => x.cohortId === cohortId);
    expect(g.upcoming.length).toBeGreaterThan(0);
    expect(g.trainerName).toBe('Rahul Coach');

    const post = await api().post(`/trainer/cohorts/${cohortId}/announcements`).set(rahul.auth).send({ body: 'Bring a mat on Tuesday!' });
    expect(post.status).toBe(201);
    expect((await api().post(`/trainer/cohorts/${cohortId}/announcements`).set(meera.auth).send({ body: 'hi' })).status).toBe(404);
    const again = await api().get('/me/coaching').set(m.auth);
    expect(again.body.groups.find((x: { cohortId: string }) => x.cohortId === cohortId).announcements[0].body).toBe('Bring a mat on Tuesday!');

    const sub = await api().post(`/admin/cohorts/${cohortId}/substitute`).set(admin.auth).send({ trainerId: meera.userId, reason: 'Schedule change' });
    expect(sub.status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: m.userId, kind: 'TRAINER_CHANGED' } })).toBe(1);
  });
});

describe('Interviews', () => {
  it('admits the applicant and authorised reviewers only', async () => {
    const applicant = await login(`applicant.${crypto.randomUUID().slice(0, 6)}@test.local`, 'trainer');
    const app = await prisma.trainerApplication.findUniqueOrThrow({ where: { userId: applicant.userId } });
    const iv = await prisma.interview.create({ data: { applicationId: app.id, scheduledAt: new Date(Date.now() + 5 * 60000), roomName: `interview_test_${crypto.randomUUID()}` } });
    const interviewer = await login('interviewer@gym.test', 'admin');
    expect((await api().post('/video/token').set(applicant.auth).send({ kind: 'interview', id: iv.id })).body.role).toBe('applicant');
    expect((await api().post('/video/token').set(interviewer.auth).send({ kind: 'interview', id: iv.id })).body.role).toBe('reviewer');
    const member = await newMember();
    expect((await api().post('/video/token').set(member.auth).send({ kind: 'interview', id: iv.id })).status).toBe(404);
  });
});
