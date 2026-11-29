/**
 * Phase 4 acceptance tests: chat, media, push, communities, moderation and appeals, challenges
 * and analytics (PRD §09, §10, §12). Storage and push use in-memory fakes.
 */
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setMediaStore, type MediaStore } from '../src/services/media';
import { setPushSender } from '../src/services/push';
import { api, buy, login, newMember, prisma } from './helpers';

type Auth = Record<string, string>;
let admin: { auth: Auth; userId: string };
let meera: { auth: Auth; userId: string };
let rahul: { auth: Auth; userId: string };
const files = new Map<string, { size: number; contentType: string }>();
const pushed: Array<{ tokens: string[]; title: string; body: string }> = [];

const fakeStore: MediaStore = {
  async createUpload(key) {
    return { url: `https://storage.test/upload/${key}`, token: 't' };
  },
  async stat(key) {
    return files.get(key) ?? null;
  },
  async signedUrl(key) {
    return `https://storage.test/signed/${key}?exp=3600`;
  },
  async remove(key) {
    files.delete(key);
  },
};

beforeAll(async () => {
  setMediaStore(fakeStore);
  setPushSender(async (tokens, n) => {
    pushed.push({ tokens, title: n.title, body: n.body });
    return { invalid: [] };
  });
  admin = await login('admin@gym.test', 'admin');
  meera = await login('trainer@gym.test', 'trainer');
  rahul = await login('trainer2@gym.test', 'trainer');
});
afterAll(() => {
  setMediaStore(null);
  setPushSender(null);
});

async function coachedMember(trainer: { auth: Auth; userId: string }) {
  const m = await newMember();
  await buy(m.auth, 'PT_PACKAGE');
  const a = await prisma.assignment.findFirstOrThrow({ where: { memberId: m.userId } });
  await api().post(`/admin/assignments/${a.id}/assign`).set(admin.auth).send({ trainerId: trainer.userId });
  await api().post(`/trainer/assignments/${a.id}/accept`).set(trainer.auth);
  return { ...m, assignmentId: a.id };
}

/** Upload a photo through the API and the fake store; returns the media id. */
async function uploadPhoto(auth: Auth, purpose: 'CHAT' | 'POST', size = 120_000) {
  const r = await api().post('/media/uploads').set(auth).send({ purpose, mimeType: 'image/jpeg' });
  expect(r.status).toBe(201);
  const key = new URL(r.body.upload.url).pathname.replace('/upload/', '');
  files.set(key, { size, contentType: 'image/jpeg' });
  const c = await api().post(`/media/${r.body.mediaId}/confirm`).set(auth);
  return { id: r.body.mediaId as string, confirm: c };
}

const send = (auth: Auth, conversationId: string, body: Record<string, unknown>) =>
  api().post(`/chat/conversations/${conversationId}/messages`).set(auth).send({ clientId: crypto.randomUUID(), ...body });

describe('Chat', () => {
  it('connects member and trainer, tracks delivered/read, and blocks contact details', async () => {
    const m = await coachedMember(meera);
    const list = await api().get('/chat/conversations').set(m.auth);
    expect(list.status).toBe(200);
    const conv = list.body.conversations.find((c: { kind: string }) => c.kind === 'DIRECT');
    expect(conv).toMatchObject({ canPost: true, title: 'Meera' });

    const clientId = crypto.randomUUID();
    expect((await api().post(`/chat/conversations/${conv.id}/messages`).set(m.auth).send({ clientId, body: 'Hi coach! Ready for Monday.' })).status).toBe(201);
    expect((await api().post(`/chat/conversations/${conv.id}/messages`).set(m.auth).send({ clientId, body: 'Hi coach! Ready for Monday.' })).status).toBe(200);
    expect(await prisma.message.count({ where: { conversationId: conv.id } })).toBe(1);

    const trainerList = await api().get('/chat/conversations').set(meera.auth);
    expect(trainerList.body.conversations.find((c: { id: string }) => c.id === conv.id).unread).toBe(1);

    let mine = (await api().get(`/chat/conversations/${conv.id}/messages`).set(m.auth)).body.messages[0];
    expect(mine.status).toBe('sent');
    await api().get(`/chat/conversations/${conv.id}/messages`).set(meera.auth);
    mine = (await api().get(`/chat/conversations/${conv.id}/messages`).set(m.auth)).body.messages[0];
    expect(mine.status).toBe('delivered');
    await api().post(`/chat/conversations/${conv.id}/read`).set(meera.auth);
    mine = (await api().get(`/chat/conversations/${conv.id}/messages`).set(m.auth)).body.messages[0];
    expect(mine.status).toBe('read');

    for (const text of ['My number is 98765 43210', '+91 98765-43210 is my cell', 'Call me on 98765 43210', 'Pay me directly on GPay, it is cheaper', 'Join my group wa.me/123', 'email me at coach@gmail.com']) {
      const r = await send(meera.auth, conv.id, { body: text });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('CONTENT_NOT_ALLOWED');
    }
    expect(await prisma.appEvent.count({ where: { name: 'safety.contact_blocked' } })).toBeGreaterThanOrEqual(4);

    const stranger = await newMember();
    expect((await api().get(`/chat/conversations/${conv.id}/messages`).set(stranger.auth)).status).toBe(404);
    expect((await api().get(`/chat/conversations/${conv.id}/messages`).set(rahul.auth)).status).toBe(404);
  });

  it('sends photos and pushes new messages to the other person\'s phone', async () => {
    const m = await coachedMember(meera);
    const conv = (await api().get('/chat/conversations').set(m.auth)).body.conversations[0];
    await api().post('/me/push-tokens').set(meera.auth).send({ token: `fcm-token-${crypto.randomUUID()}-meera`, platform: 'android', app: 'trainer' });
    const photo = await uploadPhoto(m.auth, 'CHAT');
    expect(photo.confirm.body.status).toBe('READY');
    pushed.length = 0;
    expect((await send(m.auth, conv.id, { mediaId: photo.id })).status).toBe(201);
    await new Promise((r) => setTimeout(r, 1500));
    expect(pushed.some((p) => p.body === 'Sent a photo')).toBe(true);
    const msgs = (await api().get(`/chat/conversations/${conv.id}/messages`).set(meera.auth)).body.messages;
    expect(msgs.at(-1)).toMatchObject({ kind: 'IMAGE' });
    expect(msgs.at(-1).imageUrl).toMatch(/^https:\/\/storage\.test\/signed\//);

    const big = await uploadPhoto(m.auth, 'CHAT', 9 * 1024 * 1024);
    expect(big.confirm.status).toBe(422);
    expect((await send(m.auth, conv.id, { mediaId: big.id })).status).toBe(400);
  });

  it('ends the old trainer\'s access after substitution and respects blocks', async () => {
    const m = await coachedMember(meera);
    const old = (await api().get('/chat/conversations').set(m.auth)).body.conversations[0];
    await send(m.auth, old.id, { body: 'Private note to Meera' });
    await api().post(`/admin/assignments/${m.assignmentId}/substitute`).set(admin.auth).send({ trainerId: rahul.userId, reason: 'Trainer leave' });

    expect((await api().get(`/chat/conversations/${old.id}/messages`).set(meera.auth)).status).toBe(404);
    const after = (await api().get('/chat/conversations').set(m.auth)).body.conversations;
    expect(after.find((c: { id: string }) => c.id === old.id).canPost).toBe(false);
    const fresh = after.find((c: { id: string; canPost: boolean }) => c.canPost);
    expect(fresh.title).toBe('Rahul');
    const rahulView = (await api().get(`/chat/conversations/${fresh.id}/messages`).set(rahul.auth)).body.messages;
    expect(rahulView.some((x: { body: string }) => x.body === 'Private note to Meera')).toBe(false);

    expect((await api().post('/chat/blocks').set(m.auth).send({ userId: rahul.userId })).status).toBe(201);
    expect((await send(rahul.auth, fresh.id, { body: 'Hello!' })).status).toBe(403);
  });
});

describe('Communities', () => {
  it('lets free members read and cheer, and paid members post with photos', async () => {
    const free = await newMember();
    const paid = await newMember();
    await buy(paid.auth, 'PREMIUM_MONTHLY');
    const main = (await api().get('/community').set(free.auth)).body.communities.find((c: { kind: string }) => c.kind === 'MAIN');
    expect(main.perms).toMatchObject({ read: true, post: false });
    expect((await api().post(`/community/${main.id}/posts`).set(free.auth).send({ body: 'Hello' })).body.error.code).toBe('CANNOT_POST');

    const photo = await uploadPhoto(paid.auth, 'POST');
    const post = await api().post(`/community/${main.id}/posts`).set(paid.auth).send({ body: 'Week 3 done, feeling stronger!', mediaIds: [photo.id] });
    expect(post.status).toBe(201);
    expect(post.body.post.images).toHaveLength(1);
    expect((await api().put(`/community/posts/${post.body.post.id}/reaction`).set(free.auth).send({ kind: 'CHEER' })).body.cheers).toBe(1);
    expect((await api().post(`/community/posts/${post.body.post.id}/comments`).set(free.auth).send({ body: 'Great!' })).status).toBe(403);
    expect((await api().post(`/community/posts/${post.body.post.id}/comments`).set(paid.auth).send({ body: 'Thanks all' })).status).toBe(201);
    expect((await api().post(`/community/${main.id}/posts`).set(paid.auth).send({ body: 'DM me on instagram for diet plans' })).status).toBe(422);

    // Free members can share an earned achievement card, but not one they haven't earned.
    expect((await api().post('/community/share').set(free.auth).send({ kind: 'MILESTONE', code: 'first_workout' })).status).toBe(400);
    const w = await prisma.workout.findFirstOrThrow({ where: { access: 'FREE' } });
    await api().post('/me/workout-logs').set(free.auth).send({ clientId: crypto.randomUUID(), workoutId: w.id, completedAt: new Date().toISOString() });
    expect((await api().post('/community/share').set(free.auth).send({ kind: 'MILESTONE', code: 'first_workout' })).status).toBe(201);
  });

  it('keeps programme communities private to the cohort and its trainer', async () => {
    const created = await api().post('/admin/cohorts').set(admin.auth).send({ name: `Community Cohort ${crypto.randomUUID().slice(0, 4)}`, startsAt: new Date(Date.now() + 2 * 86400000).toISOString(), trainerId: meera.userId });
    const cohortId = created.body.cohort.id;
    const m = await newMember();
    await buy(m.auth, 'GROUP_PACKAGE', { cohortId });
    const outsider = await newMember();
    const space = (await api().get('/community').set(m.auth)).body.communities.find((c: { kind: string; name: string }) => c.kind === 'PROGRAMME' && c.name.includes('Community Cohort'));
    expect(space.perms.post).toBe(true);
    expect((await api().get(`/community/${space.id}/posts`).set(outsider.auth)).status).toBe(404);
    const ann = await api().post(`/community/${space.id}/posts`).set(meera.auth).send({ body: 'Welcome to the group!', kind: 'ANNOUNCEMENT' });
    expect(ann.status).toBe(201);
    expect((await api().post(`/community/${space.id}/posts`).set(m.auth).send({ body: 'Members cannot announce', kind: 'ANNOUNCEMENT' })).status).toBe(403);
    expect(await prisma.notification.count({ where: { userId: m.userId, kind: 'ANNOUNCEMENT' } })).toBe(1);
  });
});

describe('Moderation and appeals', () => {
  it('hides reported posts, applies decisions, and lets authors appeal', async () => {
    const author = await newMember();
    await buy(author.auth, 'PREMIUM_MONTHLY');
    const main = (await api().get('/community').set(author.auth)).body.communities.find((c: { kind: string }) => c.kind === 'MAIN');
    const post = (await api().post(`/community/${main.id}/posts`).set(author.auth).send({ body: `A borderline post ${crypto.randomUUID().slice(0, 6)}` })).body.post;

    for (let i = 0; i < 3; i++) {
      const reporter = await newMember();
      expect((await api().post('/reports').set(reporter.auth).send({ targetKind: 'POST', targetId: post.id, reason: 'inappropriate' })).status).toBe(201);
    }
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe('HIDDEN');
    expect((await api().post('/reports').set(author.auth).send({ targetKind: 'POST', targetId: post.id, reason: 'spam' })).status).toBe(409);

    const queue = await api().get('/admin/moderation/reports').set(admin.auth);
    const item = queue.body.items.find((x: { targetId: string }) => x.targetId === post.id);
    expect(item.reports).toBe(3);
    const decided = await api().post(`/admin/moderation/reports/${item.id}/decide`).set(admin.auth).send({ action: 'RESTRICT', note: 'Breaks guideline 1 (kindness).', restriction: { kind: 'NO_POSTING', days: 7 } });
    expect(decided.status).toBe(200);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe('REMOVED');
    const blocked = await api().post(`/community/${main.id}/posts`).set(author.auth).send({ body: 'Trying again' });
    expect(blocked.body.error.code).toBe('RESTRICTED');

    const safety = await api().get('/safety').set(author.auth);
    expect(safety.body.restrictions).toHaveLength(1);
    const appeal = await api().post('/appeals').set(author.auth).send({ reportId: safety.body.decisions[0].reportId, body: 'This was a joke between friends and nobody was named.' });
    expect(appeal.status).toBe(201);
    const appeals = await api().get('/admin/moderation/appeals').set(admin.auth);
    const a = appeals.body.appeals.find((x: { id: string }) => x.id === appeal.body.appeal.id);
    expect(a.originalDecision.action).toBe('RESTRICTED');
    await api().post(`/admin/moderation/appeals/${a.id}/decide`).set(admin.auth).send({ outcome: 'OVERTURNED', note: 'On review, the post was within the guidelines.' });
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe('VISIBLE');
    expect((await api().post(`/community/${main.id}/posts`).set(author.auth).send({ body: 'Back again, thanks moderators' })).status).toBe(201);
    expect(await prisma.auditEvent.count({ where: { targetId: { in: [item.id, a.id] } } })).toBeGreaterThanOrEqual(2);

    // Members cannot open the moderation queue.
    expect((await api().get('/admin/moderation/reports').set(author.auth)).status).toBe(403);
  });

  it('shows moderators only the reported chat message', async () => {
    const m = await coachedMember(meera);
    const conv = (await api().get('/chat/conversations').set(m.auth)).body.conversations[0];
    await send(meera.auth, conv.id, { body: 'You are lazy and useless' });
    const msgs = (await api().get(`/chat/conversations/${conv.id}/messages`).set(m.auth)).body.messages;
    const target = msgs.find((x: { body: string }) => x.body === 'You are lazy and useless');
    expect((await api().post('/reports').set(m.auth).send({ targetKind: 'MESSAGE', targetId: target.id, reason: 'harassment' })).status).toBe(201);
    const outsider = await newMember();
    expect((await api().post('/reports').set(outsider.auth).send({ targetKind: 'MESSAGE', targetId: target.id, reason: 'harassment' })).status).toBe(404);
    const item = (await api().get('/admin/moderation/reports').set(admin.auth)).body.items.find((x: { targetId: string }) => x.targetId === target.id);
    expect(item.content.body).toBe('You are lazy and useless');
    expect(item.content.context).toMatch(/only the reported message/);
  });
});

describe('Challenges', () => {
  it('counts active days, rewards finishers with a badge and Premium days, and keeps the leaderboard opt-in', async () => {
    const created = await api().post('/admin/challenges').set(admin.auth).send({
      title: `Consistency ${crypto.randomUUID().slice(0, 4)}`,
      description: 'Move a little every day for a week.',
      rules: 'An active day is a completed workout, your daily step goal, or a check-in. Finish with 2 active days to earn 30 days of Premium.',
      startsAt: new Date(Date.now() - 86400000).toISOString(),
      durationDays: 7,
      activeDaysRequired: 2,
      rewardPremiumDays: 30,
      badgeCode: `consistency-${crypto.randomUUID().slice(0, 6)}`,
    });
    expect(created.status).toBe(201);
    const id = created.body.challenge.id;
    const m = await newMember();
    expect((await api().post(`/challenges/${id}/join`).set(m.auth).send({})).status).toBe(404);
    await api().post(`/admin/challenges/${id}/publish`).set(admin.auth);
    expect((await api().post(`/challenges/${id}/join`).set(m.auth).send({ showOnLeaderboard: false })).status).toBe(201);
    const quiet = await newMember();
    await api().post(`/challenges/${id}/join`).set(quiet.auth).send({ showOnLeaderboard: true });

    const w = await prisma.workout.findFirstOrThrow({ where: { access: 'FREE' } });
    await api().post('/me/workout-logs').set(m.auth).send({ clientId: crypto.randomUUID(), workoutId: w.id, completedAt: new Date().toISOString() });
    expect((await api().post(`/challenges/${id}/check-in`).set(m.auth).send({})).body.error.code).toBe('ALREADY_COUNTED');
    const entry = await prisma.challengeEntry.findFirstOrThrow({ where: { challengeId: id, userId: m.userId } });
    await prisma.challengeCheckIn.create({ data: { entryId: entry.id, day: new Date(Date.now() - 86400000).toISOString().slice(0, 10), source: 'CHECK_IN' } });
    await prisma.challengeEntry.update({ where: { id: entry.id }, data: { activeDays: 2 } });

    const detail = await api().get(`/challenges/${id}`).set(m.auth);
    expect(detail.body.entry).toMatchObject({ activeDays: 2, needed: 0 });
    expect(detail.body.leaderboard.some((x: { you: boolean }) => x.you)).toBe(false);
    expect(detail.body.leaderboard).toHaveLength(1);

    await prisma.challenge.update({ where: { id }, data: { endsAt: new Date(Date.now() - 1000) } });
    const fin = await api().post(`/admin/challenges/${id}/finalize`).set(admin.auth);
    expect(fin.body).toMatchObject({ completed: 1 });
    expect((await prisma.challengeEntry.findFirstOrThrow({ where: { challengeId: id, userId: m.userId } })).status).toBe('COMPLETED');
    expect((await prisma.challengeEntry.findFirstOrThrow({ where: { challengeId: id, userId: quiet.userId } })).status).toBe('NOT_COMPLETED');
    const me = await api().get('/me').set(m.auth);
    expect(me.body.entitlement.premium).toBe(true);
    const badges = (await api().get('/me/badges').set(m.auth)).body.badges.map((b: { title: string }) => b.title);
    expect(badges.some((t: string) => t.endsWith('finisher'))).toBe(true);
    // Running it again issues nothing twice.
    await api().post(`/admin/challenges/${id}/finalize`).set(admin.auth);
    expect(await prisma.entitlementOverride.count({ where: { userId: m.userId } })).toBe(1);
  });
});

describe('Analytics', () => {
  it('reports PRD §10 metrics to admins only', async () => {
    const r = await api().get('/admin/analytics').set(admin.auth).query({ days: 30 });
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty('growth.freeToPaidRate');
    expect(r.body).toHaveProperty('coaching.utilisation');
    expect(r.body).toHaveProperty('trainerFunnel.applicationToInterview');
    expect(r.body).toHaveProperty('safety.contactDetailsBlocked');
    expect(r.body.engagement.workouts).toBeGreaterThan(0);
    const content = await login('content@gym.test', 'admin');
    expect((await api().get('/admin/analytics').set(content.auth)).status).toBe(403);
  });
});
