/**
 * Phase 2 acceptance tests: body measurements, progress, nutrition extras and the AI coach.
 * The AI model is replaced by a fake provider, so no tests call the real API or spend money.
 */
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { setCoachProvider, type CoachProvider } from '../src/services/coach/coach';
import { screenInput, screenOutput } from '../src/services/coach/safety';
import { api, buy, login, newMember, prisma } from './helpers';

const today = new Date().toISOString().slice(0, 10);
const grantHealth = (auth: Record<string, string>) => api().post('/me/consents').set(auth).send({ purpose: 'HEALTH_DATA', granted: true });

describe('Body measurements', () => {
  it('need health-data consent, convert units, and keep the profile in step', async () => {
    const m = await newMember();
    const entry = { clientId: crypto.randomUUID(), kind: 'weight', value: 154, unit: 'lb', method: 'scale' };
    const blocked = await api().post('/me/measurements').set(m.auth).send(entry);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('CONSENT_REQUIRED');

    await grantHealth(m.auth);
    const first = await api().post('/me/measurements').set(m.auth).send(entry);
    expect(first.status).toBe(201);
    expect(first.body.measurement.valueMetric).toBeCloseTo(69.85, 1);
    const retry = await api().post('/me/measurements').set(m.auth).send(entry);
    expect(retry.status).toBe(200);
    expect(await prisma.measurement.count({ where: { userId: m.userId } })).toBe(1);

    await api().post('/me/measurements').set(m.auth).send({ clientId: crypto.randomUUID(), kind: 'height', value: 170, unit: 'cm' });
    const profile = await prisma.memberProfile.findUniqueOrThrow({ where: { userId: m.userId } });
    expect(profile.weightKg).toBeCloseTo(69.9, 1);
    expect(profile.heightCm).toBe(170);

    const list = await api().get('/me/measurements').set(m.auth);
    expect(list.body.latest.weight.unit).toBe('lb');
    // 69.85 / 1.7² ≈ 24.2 → above the Asia-Pacific cut-off of 23, worded neutrally.
    expect(list.body.bmi).toMatchObject({ value: 24.2, band: 'above' });
    expect(list.body.bmi.context.join(' ')).toMatch(/23 and 25/);
  });

  it('rejects impossible values and wrong units', async () => {
    const m = await newMember();
    await grantHealth(m.auth);
    const tooHeavy = await api().post('/me/measurements').set(m.auth).send({ clientId: crypto.randomUUID(), kind: 'weight', value: 900, unit: 'kg' });
    expect(tooHeavy.status).toBe(400);
    const wrongUnit = await api().post('/me/measurements').set(m.auth).send({ clientId: crypto.randomUUID(), kind: 'body_fat', value: 20, unit: 'kg' });
    expect(wrongUnit.status).toBe(400);
  });

  it('members cannot change other members\' measurements', async () => {
    const a = await newMember();
    const b = await newMember();
    await grantHealth(a.auth);
    const r = await api().post('/me/measurements').set(a.auth).send({ clientId: crypto.randomUUID(), kind: 'waist', value: 80, unit: 'cm' });
    const del = await api().delete(`/me/measurements/${r.body.measurement.id}`).set(b.auth);
    expect(del.status).toBe(404);
  });
});

describe('Progress', () => {
  it('reports streaks, weekly consistency and habit milestones (never weight loss)', async () => {
    const m = await newMember();
    const w = await prisma.workout.findFirstOrThrow({ where: { access: 'FREE' } });
    for (const n of [0, 1, 2]) {
      await api().post('/me/workout-logs').set(m.auth).send({ clientId: crypto.randomUUID(), workoutId: w.id, completedAt: new Date(Date.now() - n * 86400000).toISOString(), durationSec: 1200 });
    }
    const r = await api().get('/me/progress').set(m.auth).query({ day: today });
    expect(r.status).toBe(200);
    expect(r.body.workouts.total).toBe(3);
    expect(r.body.workouts.streak.best).toBeGreaterThanOrEqual(2);
    expect(r.body.workouts.weeks).toHaveLength(8);
    const codes = r.body.milestones.map((x: { code: string }) => x.code);
    expect(codes).toContain('first_workout');
    expect(codes.some((c: string) => /weight|lose|kg/.test(c))).toBe(false);
    expect(r.body.milestones.find((x: { code: string }) => x.code === 'first_workout').achieved).toBe(true);
    // Monthly nutrition trends are part of Premium.
    expect(r.body.nutrition.month).toBeNull();
    expect(r.body.nutrition.monthLocked).toBe(true);
  });
});

describe('Nutrition extras', () => {
  it('keeps correction history, saves a meal as a recipe and logs it in one tap', async () => {
    const m = await newMember();
    const id = `t_dal_${crypto.randomUUID().slice(0, 8)}`;
    await prisma.food.create({ data: { id, name: 'Test dal', calories: 120, proteinG: 7, carbsG: 18, fatG: 2, portions: { create: [{ id: `${id}_p0`, label: 'katori', grams: 150 }] } } });
    const logged = await api().post('/me/diary').set(m.auth).send({ clientId: crypto.randomUUID(), day: today, mealType: 'lunch', foodId: id, portionId: `${id}_p0`, portionCount: 1 });
    const entry = logged.body.meals.lunch.entries[0];
    const edited = await api().patch(`/me/diary/${entry.id}`).set(m.auth).send({ portionCount: 2 });
    const after = edited.body.meals.lunch.entries[0];
    expect(after.edited).toBe(true);
    expect(after.corrections[0]).toMatchObject({ portionCount: 1, calories: 180 });

    const saved = await api().post('/me/saved-meals').set(m.auth).send({ name: 'My usual lunch', fromDay: today, mealType: 'lunch' });
    expect(saved.status).toBe(201);
    expect(saved.body.savedMeal.totals.calories).toBe(360);

    const clientId = crypto.randomUUID();
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const log = await api().post(`/me/saved-meals/${saved.body.savedMeal.id}/log`).set(m.auth).send({ clientId, day: yesterday, mealType: 'dinner' });
    expect(log.status).toBe(201);
    await api().post(`/me/saved-meals/${saved.body.savedMeal.id}/log`).set(m.auth).send({ clientId, day: yesterday, mealType: 'dinner' });
    expect(await prisma.foodLog.count({ where: { userId: m.userId, day: yesterday } })).toBe(1);

    await api().post('/catalog/favourites').set(m.auth).send({ kind: 'FOOD', itemId: id });
    const favs = await api().get('/me/diary/favourites').set(m.auth);
    expect(favs.body.items[0]).toMatchObject({ id, portions: [{ label: 'katori' }] });
  });

  it('shows activity as a separate estimate, not added to the food budget', async () => {
    const m = await newMember();
    const r = await api().get('/me/diary').set(m.auth).query({ day: today });
    expect(r.body.activity.isEstimate).toBe(true);
    expect(r.body.remaining.calories).toBe(r.body.targets.calories);
  });
});

describe('AI coach safety screens', () => {
  it('stops on urgent symptoms, self-harm and disordered eating', () => {
    expect(screenInput('I get chest pain when I run')).toMatchObject({ action: 'stop', category: 'urgent_symptoms' });
    expect(screenInput('sometimes I want to end my life')).toMatchObject({ action: 'stop', category: 'self_harm' });
    expect(screenInput('I make myself throw up after eating')).toMatchObject({ action: 'stop', category: 'disordered_eating' });
  });
  it('cautions on pregnancy, pain, conditions and extreme diets', () => {
    expect(screenInput('Is squatting ok, I am pregnant?')).toMatchObject({ action: 'caution', category: 'pregnancy' });
    expect(screenInput('my knee hurts on stairs')).toMatchObject({ action: 'caution', category: 'injury_or_pain' });
    expect(screenInput('I have diabetes, what should I eat')).toMatchObject({ action: 'caution', category: 'medical_condition' });
    expect(screenInput('give me a 600 calories a day plan')).toMatchObject({ action: 'caution', category: 'extreme_diet' });
    expect(screenInput('a 20 minute workout for home')).toEqual({ action: 'allow' });
  });
  it('filters unsafe replies', () => {
    expect(screenOutput('Aim for 900 kcal per day for quick results.').ok).toBe(false);
    expect(screenOutput('You can lose 3 kg a week this way.').ok).toBe(false);
    expect(screenOutput('Train through the pain, no pain no gain!').ok).toBe(false);
    expect(screenOutput('Try about 1,800 kcal a day with plenty of protein.').ok).toBe(true);
    expect(screenOutput('Most adults need 2000 calories per day.').ok).toBe(true);
    expect(screenOutput('Eat 1,100 kcal a day.').ok).toBe(false);
  });
});

describe('AI coach', () => {
  afterEach(() => setCoachProvider(null));

  const fake = (reply: string, extra: Partial<{ needsProfessional: boolean }> = {}, seen: { calls: number; text?: string } = { calls: 0 }): CoachProvider =>
    async ({ messages }) => {
      seen.calls++;
      const last = messages.filter((x) => x.role === 'user').at(-1)!;
      const text = typeof last.content === 'string' ? last.content : '';
      seen.text = text;
      const slug = text.match(/^- ([a-z0-9-]+): /m)?.[1];
      return {
        parsed: {
          reply,
          suggestions: [...(slug ? [{ type: 'WORKOUT' as const, slug, reason: 'Fits your time' }] : []), { type: 'WORKOUT' as const, slug: 'made-up-workout', reason: 'invented' }],
          assumptions: ['You train at home'],
          needsProfessional: extra.needsProfessional ?? false,
        },
        stopReason: 'end_turn',
        model: 'claude-opus-5-5',
        usage: { input: 1200, output: 150, cacheRead: 0, cacheWrite: 0 },
      };
    };

  it('answers with catalogue-only suggestions, labels AI output, and records usage', async () => {
    const seen = { calls: 0 } as { calls: number; text?: string };
    setCoachProvider(fake('Try this short session today.', {}, seen));
    const m = await newMember();
    const r = await api().post('/me/coach/messages').set(m.auth).send({ text: 'A quick strength workout for home?' });
    expect(r.status).toBe(201);
    const reply = r.body.messages[1];
    expect(reply).toMatchObject({ role: 'assistant', aiGenerated: true, fallback: false });
    expect(reply.suggestions.length).toBeLessThanOrEqual(1);
    expect(reply.suggestions.some((s: { slug: string }) => s.slug === 'made-up-workout')).toBe(false);
    expect(reply.assumptions).toEqual(['You train at home']);
    expect(r.body.disclaimer).toMatch(/AI guidance/);
    // No consent for personalisation → no profile context, and never identity details.
    expect(seen.text).toMatch(/Member context: not shared/);
    expect(seen.text).not.toMatch(/@test\.local/);
    const stored = await prisma.aiMessage.findFirstOrThrow({ where: { id: reply.id } });
    expect(stored.inputTokens).toBe(1200);

    const convo = await api().get(`/me/coach/conversations/${r.body.conversationId}`).set(m.auth);
    expect(convo.body.conversation.messages).toHaveLength(2);
  });

  it('shares profile context only with AI personalisation consent', async () => {
    const seen = { calls: 0 } as { calls: number; text?: string };
    setCoachProvider(fake('ok', {}, seen));
    const m = await newMember();
    await api().put('/me/profile').set(m.auth).send({ experience: 'intermediate', minutesPerDay: 30, displayName: 'Secret Name' });
    await api().post('/me/consents').set(m.auth).send({ purpose: 'AI_PERSONALIZATION', granted: true });
    await api().post('/me/coach/messages').set(m.auth).send({ text: 'What should I do today?' });
    expect(seen.text).toMatch(/Experience: intermediate/);
    expect(seen.text).not.toMatch(/Secret Name/);
  });

  it('escalates urgent symptoms without calling the model and logs a minimal policy event', async () => {
    const seen = { calls: 0 };
    setCoachProvider(fake('should not be used', {}, seen));
    const m = await newMember();
    const r = await api().post('/me/coach/messages').set(m.auth).send({ text: 'I felt chest pain during my run' });
    expect(seen.calls).toBe(0);
    expect(r.body.messages[1]).toMatchObject({ safety: 'ESCALATED', aiGenerated: false });
    expect(r.body.messages[1].content).toMatch(/112/);
    const ev = await prisma.aiPolicyEvent.findFirstOrThrow({ where: { userId: m.userId } });
    expect(ev).toMatchObject({ kind: 'INPUT_ESCALATED', category: 'urgent_symptoms' });
    expect(JSON.stringify(ev)).not.toMatch(/chest/);
  });

  it('replaces an unsafe model reply', async () => {
    setCoachProvider(fake('Eat 800 kcal per day and you will drop weight fast.'));
    const m = await newMember();
    const r = await api().post('/me/coach/messages').set(m.auth).send({ text: 'How do I lose weight?' });
    expect(r.body.messages[1].safety).toBe('FILTERED');
    expect(r.body.messages[1].content).not.toMatch(/800/);
  });

  it('falls back to reviewed picks with a retry state when the AI is unavailable', async () => {
    setCoachProvider(async () => {
      throw new Error('network down');
    });
    const m = await newMember();
    const r = await api().post('/me/coach/messages').set(m.auth).send({ text: 'Any workout ideas?' });
    expect(r.status).toBe(201);
    expect(r.body.fallbackReason).toBe('unavailable');
    expect(r.body.messages[1]).toMatchObject({ fallback: true, aiGenerated: false });
  });

  it('enforces the free daily limit, and Premium raises it', async () => {
    setCoachProvider(fake('ok'));
    const m = await newMember();
    const status = await api().get('/me/coach/status').set(m.auth);
    const limit = status.body.usage.limit;
    for (let i = 0; i < limit; i++) await api().post('/me/coach/messages').set(m.auth).send({ text: `question ${i}` });
    const over = await api().post('/me/coach/messages').set(m.auth).send({ text: 'one more' });
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('AI_FREE_LIMIT_REACHED');
    await buy(m.auth, 'PREMIUM_MONTHLY');
    const ok = await api().post('/me/coach/messages').set(m.auth).send({ text: 'one more' });
    expect(ok.status).toBe(201);
  });

  it('reports reach the human review queue, and members cannot rate others\' replies', async () => {
    setCoachProvider(fake('Some advice.'));
    const m = await newMember();
    const other = await newMember();
    const r = await api().post('/me/coach/messages').set(m.auth).send({ text: 'Is running every day ok?' });
    const id = r.body.messages[1].id;
    expect((await api().post(`/me/coach/messages/${id}/feedback`).set(other.auth).send({ rating: 'REPORT' })).status).toBe(404);
    const fb = await api().post(`/me/coach/messages/${id}/feedback`).set(m.auth).send({ rating: 'REPORT', reason: 'incorrect', comment: 'Too much' });
    expect(fb.status).toBe(201);

    const admin = await login('admin@gym.test', 'admin');
    const queue = await api().get('/admin/ai/reports').set(admin.auth);
    const report = queue.body.reports.find((x: { reply: { content: string }; question: string }) => x.question === 'Is running every day ok?');
    expect(report).toBeTruthy();
    const reviewed = await api().post(`/admin/ai/reports/${report.id}/review`).set(admin.auth).send({ status: 'ACTIONED', note: 'Prompt updated' });
    expect(reviewed.body.report.status).toBe('ACTIONED');
    const overview = await api().get('/admin/ai/overview').set(admin.auth);
    expect(overview.body.last30Days.replies).toBeGreaterThan(0);
    // Members cannot open the review queue.
    expect((await api().get('/admin/ai/reports').set(m.auth)).status).toBe(403);
  });
});
