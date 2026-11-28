/**
 * Release acceptance tests from PRD §12, run against the real HTTP API and a SQLite test database.
 */
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runLifecycle } from '../src/services/billing';
import { api, buy, login, newMember, prisma, uniqueEmail } from './helpers';

const addDays = (n: number) => new Date(Date.now() + n * 86400000);

describe('Free access cannot be bypassed by the client', () => {
  it('free member browses and opens samples, but premium payloads are withheld server-side', async () => {
    const m = await newMember();
    const list = await api().get('/catalog/workouts').set(m.auth);
    expect(list.status).toBe(200);
    const free = list.body.items.find((w: { access: string }) => w.access === 'FREE');
    const premium = list.body.items.find((w: { access: string }) => w.access === 'PREMIUM');
    expect(free.locked).toBe(false);
    expect(premium.locked).toBe(true);

    const freeDetail = await api().get(`/catalog/workouts/${free.slug}`).set(m.auth);
    expect(freeDetail.body.workout.exercises[0].instructions).toBeTruthy();

    // Even a crafted request gets no premium payload.
    const premDetail = await api().get(`/catalog/workouts/${premium.slug}`).set(m.auth).query({ locked: 'false' });
    expect(premDetail.body.workout.locked).toBe(true);
    expect(premDetail.body.workout.exercises[0].instructions).toBeUndefined();
    expect(premDetail.body.workout.exercises[0].videoUrl).toBeUndefined();
  });

  it('anonymous visitors can browse the catalogue', async () => {
    const r = await api().get('/catalog/meals');
    expect(r.status).toBe(200);
    expect(r.body.items.some((m: { locked: boolean }) => m.locked)).toBe(true);
    expect(r.body.items.find((m: { locked: boolean }) => m.locked).steps).toBeUndefined();
  });
});

describe('Billing and entitlements', () => {
  it('₹199 purchase unlocks all digital features', async () => {
    const m = await newMember();
    const { checkout, complete } = await buy(m.auth, 'PREMIUM_MONTHLY');
    expect(checkout.status).toBe(201);
    expect(checkout.body.order.amountPaise).toBe(19900);
    expect(complete!.body.entitlement.tier).toBe('PREMIUM');
    const list = await api().get('/catalog/workouts').set(m.auth);
    expect(list.body.items.every((w: { locked: boolean }) => !w.locked)).toBe(true);
  });

  it('active PT unlocks premium and blocks a separate ₹199 charge', async () => {
    const m = await newMember();
    const { complete } = await buy(m.auth, 'PT_PACKAGE', { preferences: { language: 'Hindi' } });
    expect(complete!.body.entitlement.tier).toBe('COACHED');
    expect(complete!.body.entitlement.premium).toBe(true);
    const again = await buy(m.auth, 'PREMIUM_MONTHLY');
    expect(again.checkout.status).toBe(409);
    expect(again.checkout.body.error.code).toBe('COVERED_BY_COACHING');
    const assignment = await prisma.assignment.findFirst({ where: { memberId: m.userId } });
    expect(assignment?.status).toBe('AWAITING_TRAINER');
    expect(JSON.parse(assignment!.preferences)).toMatchObject({ language: 'Hindi' });
  });

  it('existing subscriber who buys coaching stops renewing (no double billing)', async () => {
    const m = await newMember();
    await buy(m.auth, 'PREMIUM_MONTHLY');
    await buy(m.auth, 'PT_PACKAGE');
    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: m.userId } });
    expect(sub.cancelAtPeriodEnd).toBe(true);
  });

  it('refund removes access immediately', async () => {
    const m = await newMember();
    const { checkout } = await buy(m.auth, 'PREMIUM_MONTHLY');
    const fin = await login('finance@gym.test', 'admin');
    const r = await api().post(`/admin/orders/${checkout.body.order.id}/refund`).set(fin.auth).send({ reason: 'Customer request' });
    expect(r.status).toBe(200);
    const me = await api().get('/me').set(m.auth);
    expect(me.body.entitlement.tier).toBe('FREE');
  });

  it('only finance can refund (separation of duties)', async () => {
    const m = await newMember();
    const { checkout } = await buy(m.auth, 'PREMIUM_MONTHLY');
    const admin = await login('admin@gym.test', 'admin');
    const r = await api().post(`/admin/orders/${checkout.body.order.id}/refund`).set(admin.auth).send({ reason: 'test' });
    expect(r.status).toBe(403);
  });

  it('coaching expiry returns the member to free', async () => {
    const m = await newMember();
    await buy(m.auth, 'PT_PACKAGE');
    await runLifecycle(addDays(61));
    const me = await api().get('/me').set(m.auth);
    expect(me.body.entitlement.tier).toBe('FREE');
    const a = await prisma.assignment.findFirstOrThrow({ where: { memberId: m.userId } });
    expect(a.status).toBe('ENDED');
  });

  it('retried checkout and duplicate webhooks never duplicate orders or payments', async () => {
    const m = await newMember();
    const key = crypto.randomUUID();
    const send = () => api().post('/billing/checkout').set(m.auth).set('Idempotency-Key', key).send({ productCode: 'PREMIUM_MONTHLY' });
    const [a, b] = [await send(), await send()];
    expect(a.body.order.id).toBe(b.body.order.id);
    expect(b.body.replayed).toBe(true);

    const hook = (eventId: string) =>
      api()
        .post('/webhooks/payments')
        .set('x-webhook-secret', 'test-webhook')
        .send({ eventId, orderId: a.body.order.id, type: 'payment.captured', amountPaise: 19900 });
    expect((await hook('evt_1')).body.duplicate).toBe(false);
    expect((await hook('evt_1')).body.duplicate).toBe(true);
    expect((await hook('evt_2')).body.duplicate).toBe(true);
    expect(await prisma.payment.count({ where: { orderId: a.body.order.id } })).toBe(1);
    expect(await prisma.subscription.count({ where: { userId: m.userId } })).toBe(1);
  });

  it('webhooks require the shared secret', async () => {
    const r = await api().post('/webhooks/payments').set('x-webhook-secret', 'wrong').send({});
    expect(r.status).toBe(403);
  });
});

describe('Group cohorts', () => {
  it('a ten-member cohort rejects the eleventh enrollment, even under concurrent requests', async () => {
    const admin = await login('admin@gym.test', 'admin');
    const trainer = await prisma.user.findUniqueOrThrow({ where: { email: 'trainer@gym.test' } });
    const created = await api()
      .post('/admin/cohorts')
      .set(admin.auth)
      .send({ name: 'Concurrency cohort', startsAt: addDays(10).toISOString(), trainerId: trainer.id });
    expect(created.status).toBe(201);
    const cohortId = created.body.cohort.id;

    const members = await Promise.all(Array.from({ length: 12 }, () => newMember()));
    const results = await Promise.all(
      members.map((m) =>
        api().post('/billing/checkout').set(m.auth).set('Idempotency-Key', crypto.randomUUID()).send({ productCode: 'GROUP_PACKAGE', cohortId }),
      ),
    );
    const ok = results.filter((r) => r.status === 201);
    const full = results.filter((r) => r.status === 409 && r.body.error.code === 'COHORT_FULL');
    expect(ok).toHaveLength(10);
    expect(full).toHaveLength(2);
    const cohort = await prisma.cohort.findUniqueOrThrow({ where: { id: cohortId } });
    expect(cohort.enrolledCount).toBe(10);
    expect(cohort.status).toBe('FULL');
    expect(await prisma.enrollment.count({ where: { cohortId, status: 'WAITLISTED' } })).toBe(2);
  });

  it('a failed payment releases the seat', async () => {
    const admin = await login('admin@gym.test', 'admin');
    const c = await api().post('/admin/cohorts').set(admin.auth).send({ name: 'Release cohort', startsAt: addDays(10).toISOString(), capacity: 1 });
    const m = await newMember();
    const co = await api().post('/billing/checkout').set(m.auth).set('Idempotency-Key', crypto.randomUUID()).send({ productCode: 'GROUP_PACKAGE', cohortId: c.body.cohort.id });
    expect(co.status).toBe(201);
    await api().post('/billing/mock/complete').set(m.auth).send({ orderId: co.body.order.id, outcome: 'failure' });
    const cohort = await prisma.cohort.findUniqueOrThrow({ where: { id: c.body.cohort.id } });
    expect(cohort.enrolledCount).toBe(0);
    expect(cohort.status).toBe('OPEN');
  });
});

describe('Trainer approval gates', () => {
  it('unapproved trainers cannot receive assignments; approval requires a completed interview', async () => {
    const email = uniqueEmail('coach');
    const t = await login(email, 'trainer');
    const admin = await login('admin@gym.test', 'admin');

    // Registration is not approval.
    const appRes = await api().get('/trainer/application').set(t.auth);
    expect(appRes.body.application.status).toBe('REGISTERED');
    expect((await api().get('/trainer/assignments').set(t.auth)).status).toBe(403);

    // A paying member waiting for a trainer.
    const m = await newMember();
    await buy(m.auth, 'PT_PACKAGE');
    const assignment = await prisma.assignment.findFirstOrThrow({ where: { memberId: m.userId } });
    const tryAssign = () => api().post(`/admin/assignments/${assignment.id}/assign`).set(admin.auth).send({ trainerId: t.userId });
    expect((await tryAssign()).body.error.code).toBe('TRAINER_NOT_READY');

    // Apply.
    await api().put('/trainer/profile').set(t.auth).send({
      displayName: 'Ravi Coach', location: 'Pune', languages: ['English'], specialities: ['strength'], yearsExperience: 4,
    });
    await api().post('/trainer/documents').set(t.auth).send({ kind: 'CERTIFICATE', fileName: 'cert.pdf' });
    await api().post('/trainer/documents').set(t.auth).send({ kind: 'IDENTITY', fileName: 'id.pdf' });
    const submit = await api().post('/trainer/application/submit').set(t.auth);
    expect(submit.status).toBe(200);
    const appId = submit.body.application.id;

    const move = (to: string, extra: Record<string, unknown> = {}) =>
      api().post(`/admin/applications/${appId}/transition`).set(admin.auth).send({ to, ...extra });

    expect((await move('UNDER_REVIEW')).status).toBe(200);
    // Cannot approve before interview.
    expect((await move('APPROVED')).body.error.code).toBe('INVALID_TRANSITION');
    expect((await move('INTERVIEW_SCHEDULED', { scheduledAt: addDays(2).toISOString() })).status).toBe(200);
    expect((await move('APPROVED')).body.error.code).toBe('INVALID_TRANSITION');
    expect((await move('INTERVIEW_COMPLETED', { assessment: 'Strong technique knowledge', score: 4 })).status).toBe(200);

    // Interviewers can review but not approve.
    const interviewer = await login('interviewer@gym.test', 'admin');
    const byInterviewer = await api().post(`/admin/applications/${appId}/transition`).set(interviewer.auth).send({ to: 'APPROVED' });
    expect(byInterviewer.status).toBe(403);

    // Documents must be verified.
    expect((await move('APPROVED')).body.error.code).toBe('DOCUMENTS_UNVERIFIED');
    const docs = await prisma.verificationDocument.findMany({ where: { applicationId: appId } });
    for (const d of docs) await api().post(`/admin/documents/${d.id}/review`).set(admin.auth).send({ status: 'VERIFIED' });
    expect((await move('APPROVED')).status).toBe(200);

    // Approved but onboarding incomplete → still blocked.
    expect((await tryAssign()).body.error.code).toBe('TRAINER_NOT_READY');
    await api().post('/trainer/onboarding/agreement').set(t.auth).send({ accept: true });
    await api().post('/trainer/onboarding/payout').set(t.auth).send({ providerToken: 'tok_test_123' });
    await api().put('/trainer/availability').set(t.auth).send({ slots: [{ weekday: 2, startMin: 540, endMin: 720 }] });
    const assigned = await tryAssign();
    expect(assigned.status).toBe(200);
    expect(assigned.body.assignment.status).toBe('OFFERED');

    const accept = await api().post(`/trainer/assignments/${assignment.id}/accept`).set(t.auth);
    expect(accept.body.assignment.status).toBe('ACCEPTED');

    // Audit trail exists.
    expect(await prisma.applicationStatusChange.count({ where: { applicationId: appId } })).toBeGreaterThanOrEqual(5);
  });

  it('members cannot use trainer or admin APIs', async () => {
    const m = await newMember();
    expect((await api().get('/trainer/application').set(m.auth)).status).toBe(403);
    expect((await api().get('/admin/users').set(m.auth)).status).toBe(403);
  });

  it('non-staff cannot sign in to the console', async () => {
    const email = uniqueEmail('x');
    await login(email, 'member');
    const r1 = await api().post('/auth/otp/request').send({ identifier: email });
    const r2 = await api().post('/auth/otp/verify').send({ identifier: email, code: r1.body.devCode, app: 'admin' });
    expect(r2.status).toBe(403);
  });
});

describe('Content review at scale', () => {
  it('bulk publishing requires a reviewer, and a workout waits until its exercises are published', async () => {
    const editor = await login('content@gym.test', 'admin');
    const interviewer = await login('interviewer@gym.test', 'admin');
    const ex = await prisma.exercise.create({
      data: { slug: `bulk-ex-${crypto.randomUUID().slice(0, 8)}`, name: 'Bulk test squat', instructions: 'Stand tall, sit back, stand up again.', status: 'IN_REVIEW', access: 'FREE' },
    });
    const w = await prisma.workout.create({
      data: {
        slug: `bulk-wo-${crypto.randomUUID().slice(0, 8)}`, title: 'Bulk test workout', description: 'x', category: 'strength', durationMin: 10, status: 'IN_REVIEW', access: 'FREE',
        exercises: { create: [{ exerciseId: ex.id, position: 1 }] },
      },
    });

    // Staff without content permissions cannot touch content at all.
    expect((await api().post('/admin/content/workouts/bulk-status').set(interviewer.auth).send({ status: 'PUBLISHED', ids: [w.id] })).status).toBe(403);

    // The workout is skipped while its exercise is still in review.
    const first = await api().post('/admin/content/workouts/bulk-status').set(editor.auth).send({ status: 'PUBLISHED', ids: [w.id] });
    expect(first.body).toMatchObject({ updated: 0, skipped: 1 });
    expect((await api().get(`/catalog/workouts/${w.slug}`)).status).toBe(404);

    await api().post('/admin/content/exercises/bulk-status').set(editor.auth).send({ status: 'PUBLISHED', ids: [ex.id] });
    const second = await api().post('/admin/content/workouts/bulk-status').set(editor.auth).send({ status: 'PUBLISHED', ids: [w.id] });
    expect(second.body).toMatchObject({ updated: 1, skipped: 0 });
    expect((await api().get(`/catalog/workouts/${w.slug}`)).status).toBe(200);
  });

  it('catalogue lists are paginated and filtered in the database', async () => {
    const r = await api().get('/catalog/workouts').query({ limit: 2, page: 1 });
    expect(r.body.items.length).toBeLessThanOrEqual(2);
    expect(r.body).toMatchObject({ page: 1, limit: 2 });
    expect(r.body.total).toBeGreaterThanOrEqual(r.body.items.length);
    const veg = await api().get('/catalog/meals').query({ dietary: 'vegan' });
    expect(veg.body.items.every((m: { dietary: string[] }) => m.dietary.includes('vegan'))).toBe(true);
    const noDairy = await api().get('/catalog/meals').query({ excludeAllergen: 'dairy' });
    expect(noDairy.body.items.some((m: { allergens: string[] }) => m.allergens.includes('dairy'))).toBe(false);
  });
});

describe('Daily tracking', () => {
  const today = new Date().toISOString().slice(0, 10);
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

  it('computes diary nutrition on the server, never duplicates retries, and totals the day', async () => {
    const m = await newMember();
    const food = await prisma.food.create({
      data: { id: `t_food_${crypto.randomUUID().slice(0, 8)}`, name: 'Test lentils', calories: 116, proteinG: 9, carbsG: 20.1, fatG: 0.4, fiberG: 7.9 },
    });
    const body = { clientId: crypto.randomUUID(), day: today, mealType: 'lunch', foodId: food.id, grams: 200, calories: 1 };
    const first = await api().post('/me/diary').set(m.auth).send(body);
    expect(first.status).toBe(201);
    const again = await api().post('/me/diary').set(m.auth).send(body);
    expect(again.status).toBe(200);
    expect(again.body.meals.lunch.entries).toHaveLength(1);
    expect(again.body.totals).toMatchObject({ calories: 232, proteinG: 18 });

    const custom = await api().post('/me/diary').set(m.auth).send({ clientId: crypto.randomUUID(), day: today, mealType: 'snack', custom: { name: 'Chai', calories: 90 } });
    expect(custom.body.totals.calories).toBe(322);
    const entryId = custom.body.meals.lunch.entries[0].id;
    const edited = await api().patch(`/me/diary/${entryId}`).set(m.auth).send({ grams: 100 });
    expect(edited.body.totals.calories).toBe(206);
  });

  it('logs by household measure (2 × roti) and re-measures on edit', async () => {
    const m = await newMember();
    const id = `t_roti_${crypto.randomUUID().slice(0, 8)}`;
    await prisma.food.create({
      data: { id, name: 'Test roti', calories: 250, proteinG: 10, carbsG: 50, fatG: 2, searchText: 'test roti | chapati', portions: { create: [{ id: `${id}_p0`, label: 'roti', grams: 40 }] } },
    });
    await prisma.food.create({ data: { id: `${id}_x`, name: 'Other', calories: 100, proteinG: 1, carbsG: 1, fatG: 1, portions: { create: [{ id: `${id}_x_p0`, label: 'cup', grams: 200 }] } } });

    const r = await api().post('/me/diary').set(m.auth).send({ clientId: crypto.randomUUID(), day: today, mealType: 'dinner', foodId: id, portionId: `${id}_p0`, portionCount: 2 });
    const e = r.body.meals.dinner.entries[0];
    expect(e).toMatchObject({ portionLabel: 'roti', portionCount: 2, quantity: 80, calories: 200 });

    const edited = await api().patch(`/me/diary/${e.id}`).set(m.auth).send({ portionCount: 3 });
    expect(edited.body.meals.dinner.entries[0]).toMatchObject({ portionCount: 3, quantity: 120, calories: 300 });

    // A measure from a different food is rejected.
    const bad = await api().post('/me/diary').set(m.auth).send({ clientId: crypto.randomUUID(), day: today, mealType: 'dinner', foodId: id, portionId: `${id}_x_p0`, portionCount: 1 });
    expect(bad.status).toBe(400);

    // Aliases are searchable.
    const s = await api().get('/catalog/foods').query({ q: 'chapati' });
    expect(s.body.items.some((f: { id: string }) => f.id === id)).toBe(true);
  });

  it('refuses unsafe calorie targets', async () => {
    const m = await newMember();
    const r = await api().put('/me/targets').set(m.auth).send({ calories: 900 });
    expect(r.status).toBe(400);
    const ok = await api().put('/me/targets').set(m.auth).send({ calories: 1800, waterMl: 3000 });
    expect(ok.body.targets).toMatchObject({ calories: 1800, waterMl: 3000, isCustom: true });
  });

  it('tracks water and keeps device step totals', async () => {
    const m = await newMember();
    await api().post('/me/water').set(m.auth).send({ day: today, amountMl: 250, clientId: crypto.randomUUID() });
    const w = await api().post('/me/water').set(m.auth).send({ day: today, amountMl: 500, clientId: crypto.randomUUID() });
    expect(w.body.totalMl).toBe(750);
    await api().put('/me/steps').set(m.auth).send({ day: today, steps: 6400, source: 'health-connect' });
    const low = await api().put('/me/steps').set(m.auth).send({ day: today, steps: 200, source: 'pedometer' });
    expect(low.body.steps).toBe(6400);
    const t = await api().get('/me/tracking/today').query({ day: today }).set(m.auth);
    expect(t.body).toMatchObject({ water: { totalMl: 750 }, steps: { steps: 6400 } });
  });

  it('free members see 7 days of history; older days need Premium', async () => {
    const m = await newMember();
    expect((await api().get('/me/diary').query({ day: daysAgo(3) }).set(m.auth)).status).toBe(200);
    expect((await api().get('/me/diary').query({ day: daysAgo(20) }).set(m.auth)).status).toBe(402);
    await buy(m.auth, 'PREMIUM_MONTHLY');
    expect((await api().get('/me/diary').query({ day: daysAgo(20) }).set(m.auth)).status).toBe(200);
  });

  it('members cannot touch other members\' entries', async () => {
    const a = await newMember();
    const b = await newMember();
    const r = await api().post('/me/water').set(a.auth).send({ day: today, amountMl: 250, clientId: crypto.randomUUID() });
    const id = r.body.entries[0].id;
    expect((await api().delete(`/me/water/${id}`).set(b.auth)).status).toBe(404);
  });
});

describe('Privacy', () => {
  it('health fields are not stored without consent', async () => {
    const m = await newMember();
    const r = await api().put('/me/profile').set(m.auth).send({ goals: ['get-fit'], weightKg: 70 });
    expect(r.body.skippedHealthFields).toContain('weightKg');
    await api().post('/me/consents').set(m.auth).send({ purpose: 'HEALTH_DATA', granted: true });
    const r2 = await api().put('/me/profile').set(m.auth).send({ weightKg: 70 });
    expect(r2.body.profile.weightKg).toBe(70);
  });

  it('account deletion anonymises the user and revokes access', async () => {
    const m = await newMember();
    await api().post('/me/mood').set(m.auth).send({ mood: 'tired' });
    expect((await api().delete('/me').set(m.auth)).status).toBe(200);
    expect((await api().get('/me').set(m.auth)).status).toBe(401);
    expect(await prisma.moodLog.count({ where: { userId: m.userId } })).toBe(0);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: m.userId } });
    expect(u.email).toBeNull();
  });

  it('offline workout sync is idempotent', async () => {
    const m = await newMember();
    const w = await prisma.workout.findFirstOrThrow({ where: { access: 'FREE' } });
    const log = { clientId: crypto.randomUUID(), workoutId: w.id, completedAt: new Date().toISOString(), perceivedEffort: 6 };
    await api().post('/me/workout-logs').set(m.auth).send(log);
    await api().post('/me/workout-logs').set(m.auth).send(log);
    expect(await prisma.workoutLog.count({ where: { userId: m.userId } })).toBe(1);
  });

  it('tired mood lowers intensity', async () => {
    const m = await newMember();
    const r = await api().post('/me/mood').set(m.auth).send({ mood: 'tired' });
    expect(r.body.recommendation.intensity).toBe('low');
    expect(r.body.recommendation.alternatives).toContain('Take a rest day');
  });
});
