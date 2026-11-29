import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '@gym/shared';
import { prisma } from '../db';
import { me, requireAuth } from '../lib/auth';
import { badRequest, HttpError, notFound, parse } from '../lib/http';
import { getEntitlement } from '../services/entitlement';
import { assertAttachable, removeMedia, signedUrls } from '../services/media';
import { assertCanContribute, assertNotSpam, GUIDELINES, screenText } from '../services/moderation';
import { notifyMany } from '../services/notify';

/**
 * Communities (PRD §09): MAIN (free reads and cheers, paid members post), PROGRAMME (private cohort
 * space; posting ends with membership) and TRAINER (approved trainers and staff). Members always
 * choose what to share; nothing is posted automatically.
 */
export const communityRouter = Router();
communityRouter.use(requireAuth);

type Perms = { read: boolean; post: boolean; comment: boolean; announce: boolean; reason?: string };
const first = (n: string | null | undefined) => n?.split(' ')[0] ?? 'Member';

async function permsFor(community: { id: string; kind: string; cohortId: string | null }, user: { id: string; roles: string[] }): Promise<Perms> {
  const staff = hasPermission(user.roles, 'moderation.manage');
  if (community.kind === 'MAIN') {
    if (staff) return { read: true, post: true, comment: true, announce: true };
    const ent = await getEntitlement(user.id);
    return ent.premium
      ? { read: true, post: true, comment: true, announce: false }
      : { read: true, post: false, comment: false, announce: false, reason: 'Posting and comments are part of Premium. Free members can read, cheer and share achievements.' };
  }
  if (community.kind === 'TRAINER') {
    const app = await prisma.trainerApplication.findUnique({ where: { userId: user.id }, select: { status: true } });
    if (staff) return { read: true, post: true, comment: true, announce: true };
    if (app?.status === 'APPROVED') return { read: true, post: true, comment: true, announce: false };
    return { read: false, post: false, comment: false, announce: false };
  }
  if (community.kind === 'PROGRAMME' && community.cohortId) {
    const c = await prisma.cohort.findUnique({ where: { id: community.cohortId }, select: { trainerId: true } });
    if (c?.trainerId === user.id) return { read: true, post: true, comment: true, announce: true };
    if (staff) return { read: true, post: false, comment: false, announce: true };
    const e = await prisma.enrollment.findUnique({ where: { cohortId_userId: { cohortId: community.cohortId, userId: user.id } } });
    if (e?.status === 'ACTIVE') return { read: true, post: true, comment: true, announce: false };
    if (e?.status === 'COMPLETED') return { read: true, post: false, comment: false, announce: false, reason: 'Your programme has ended, so posting is closed.' };
  }
  return { read: false, post: false, comment: false, announce: false };
}

async function loadCommunity(id: string, user: { id: string; roles: string[] }) {
  const c = await prisma.community.findUnique({ where: { id } });
  if (!c) throw notFound('Community not found');
  const perms = await permsFor(c, user);
  if (!perms.read) throw notFound('Community not found');
  return { c, perms };
}

async function mainCommunity() {
  return (await prisma.community.findFirst({ where: { kind: 'MAIN' } })) ?? prisma.community.create({ data: { kind: 'MAIN', name: 'Community', description: 'Journeys, achievements and challenges.' } });
}

/** Post cards: first names only, a trainer tag, reactions and comment counts. */
async function serializePosts(posts: Array<Awaited<ReturnType<typeof prisma.post.findFirstOrThrow>> & { author: { id: string; displayName: string | null; roles: string } }>, viewerId: string) {
  const ids = posts.map((p) => p.id);
  const [reactions, mine, comments] = await Promise.all([
    prisma.reaction.groupBy({ by: ['postId'], where: { postId: { in: ids } }, _count: true }),
    prisma.reaction.findMany({ where: { postId: { in: ids }, userId: viewerId }, select: { postId: true, kind: true } }),
    prisma.comment.groupBy({ by: ['postId'], where: { postId: { in: ids }, status: 'VISIBLE' }, _count: true }),
  ]);
  const urls = await signedUrls(posts.flatMap((p) => (p.status === 'VISIBLE' || p.authorId === viewerId ? p.mediaIds : [])));
  return posts.map((p) => ({
    id: p.id,
    kind: p.kind,
    body: p.body,
    images: p.mediaIds.map((m) => urls[m]).filter(Boolean),
    author: { id: p.author.id, name: first(p.author.displayName), trainer: p.author.roles.includes('TRAINER'), staff: /ADMIN|MODERATOR/.test(p.author.roles) },
    mine: p.authorId === viewerId,
    underReview: p.status === 'HIDDEN',
    cheers: reactions.find((r) => r.postId === p.id)?._count ?? 0,
    myReaction: mine.find((r) => r.postId === p.id)?.kind ?? null,
    comments: comments.find((c) => c.postId === p.id)?._count ?? 0,
    createdAt: p.createdAt,
  }));
}

communityRouter.get('/', async (req, res) => {
  const u = me(req);
  const main = await mainCommunity();
  const [cohorts, trainerCommunity] = await Promise.all([
    prisma.community.findMany({ where: { kind: 'PROGRAMME' } }),
    prisma.community.findFirst({ where: { kind: 'TRAINER' } }),
  ]);
  const list = [];
  for (const c of [main, ...(trainerCommunity ? [trainerCommunity] : []), ...cohorts]) {
    const perms = await permsFor(c, u);
    if (perms.read) list.push({ id: c.id, kind: c.kind, name: c.name, description: c.description, perms });
  }
  res.json({ communities: list, guidelines: GUIDELINES });
});

communityRouter.get('/guidelines', (_req, res) => {
  res.json({ guidelines: GUIDELINES });
});

communityRouter.get('/:id/posts', async (req, res) => {
  const q = parse(z.object({ before: z.coerce.date().optional(), take: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
  const u = me(req);
  const { c, perms } = await loadCommunity(String(req.params.id), u);
  const posts = await prisma.post.findMany({
    where: { communityId: c.id, OR: [{ status: 'VISIBLE' }, { status: 'HIDDEN', authorId: u.id }], ...(q.before ? { createdAt: { lt: q.before } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: q.take,
    include: { author: { select: { id: true, displayName: true, roles: true } } },
  });
  const blocked = new Set((await prisma.block.findMany({ where: { blockerId: u.id }, select: { blockedId: true } })).map((b) => b.blockedId));
  res.json({ community: { id: c.id, kind: c.kind, name: c.name }, perms, posts: await serializePosts(posts.filter((p) => !blocked.has(p.authorId)), u.id), hasMore: posts.length === q.take });
});

communityRouter.post('/:id/posts', async (req, res) => {
  const body = parse(
    z.object({ body: z.string().trim().min(1).max(2000), mediaIds: z.array(z.string()).max(4).default([]), kind: z.enum(['POST', 'ANNOUNCEMENT']).default('POST') }),
    req.body,
  );
  const u = me(req);
  const { c, perms } = await loadCommunity(String(req.params.id), u);
  if (body.kind === 'ANNOUNCEMENT' ? !perms.announce : !perms.post) throw new HttpError(403, 'CANNOT_POST', perms.reason ?? "You can't post here");
  await assertCanContribute(u.id, 'NO_POSTING');
  const screen = screenText(body.body);
  if (!screen.ok) throw new HttpError(422, 'CONTENT_NOT_ALLOWED', screen.message, { category: screen.category });
  await assertNotSpam(u.id, body.body, 'post');
  await assertAttachable(u.id, body.mediaIds, 'POST');
  const post = await prisma.post.create({ data: { communityId: c.id, authorId: u.id, kind: body.kind, body: body.body, mediaIds: body.mediaIds } });
  if (body.kind === 'ANNOUNCEMENT' && c.kind === 'PROGRAMME' && c.cohortId) {
    const members = await prisma.enrollment.findMany({ where: { cohortId: c.cohortId, status: 'ACTIVE' }, select: { userId: true } });
    await notifyMany(members.map((m) => m.userId), { kind: 'ANNOUNCEMENT', title: `${c.name}: announcement`, body: body.body.slice(0, 140), link: '/community' });
  }
  const full = await prisma.post.findUniqueOrThrow({ where: { id: post.id }, include: { author: { select: { id: true, displayName: true, roles: true } } } });
  res.status(201).json({ post: (await serializePosts([full], u.id))[0] });
});

/** Share an achievement the member earned: a fixed card, which free members can also post. */
communityRouter.post('/share', async (req, res) => {
  const body = parse(z.object({ kind: z.enum(['BADGE', 'MILESTONE']), code: z.string().max(60), message: z.string().trim().max(200).optional() }), req.body);
  const u = me(req);
  await assertCanContribute(u.id, 'NO_POSTING');
  let title: string | null = null;
  if (body.kind === 'BADGE') title = (await prisma.userBadge.findUnique({ where: { userId_code: { userId: u.id, code: body.code } } }))?.title ?? null;
  else {
    const n = await prisma.workoutLog.count({ where: { userId: u.id } });
    const map: Record<string, [number, string]> = { first_workout: [1, 'completed their first workout'], workouts_10: [10, 'completed 10 workouts'], workouts_25: [25, 'completed 25 workouts'], workouts_50: [50, 'completed 50 workouts'], workouts_100: [100, 'completed 100 workouts'] };
    const m = map[body.code];
    if (m && n >= m[0]) title = m[1];
  }
  if (!title) throw badRequest("You haven't earned that yet");
  if (body.message) {
    const s = screenText(body.message);
    if (!s.ok) throw new HttpError(422, 'CONTENT_NOT_ALLOWED', s.message);
  }
  const main = await mainCommunity();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { displayName: true } });
  const text = `🏅 ${first(user.displayName)} ${body.kind === 'BADGE' ? `earned the “${title}” badge` : title}!${body.message ? `\n\n${body.message}` : ''}`;
  const dup = await prisma.post.findFirst({ where: { authorId: u.id, kind: 'ACHIEVEMENT', body: text } });
  if (dup) throw new HttpError(409, 'ALREADY_SHARED', 'You already shared this one.');
  const post = await prisma.post.create({ data: { communityId: main.id, authorId: u.id, kind: 'ACHIEVEMENT', body: text } });
  res.status(201).json({ post: { id: post.id } });
});

communityRouter.get('/posts/:id', async (req, res) => {
  const u = me(req);
  const post = await prisma.post.findUnique({ where: { id: String(req.params.id) }, include: { author: { select: { id: true, displayName: true, roles: true } } } });
  if (!post || (post.status !== 'VISIBLE' && post.authorId !== u.id)) throw notFound('Post not found');
  const { perms } = await loadCommunity(post.communityId, u);
  const comments = await prisma.comment.findMany({ where: { postId: post.id, status: 'VISIBLE' }, orderBy: { createdAt: 'asc' }, take: 200, include: { author: { select: { id: true, displayName: true, roles: true } } } });
  await prisma.appEvent.create({ data: { userId: u.id, name: 'post.view', ref: post.id } });
  res.json({
    post: (await serializePosts([post], u.id))[0],
    perms,
    comments: comments.map((c) => ({ id: c.id, body: c.body, author: { id: c.author.id, name: first(c.author.displayName), trainer: c.author.roles.includes('TRAINER') }, mine: c.authorId === u.id, createdAt: c.createdAt })),
  });
});

communityRouter.post('/posts/:id/comments', async (req, res) => {
  const body = parse(z.object({ body: z.string().trim().min(1).max(1000) }), req.body);
  const u = me(req);
  const post = await prisma.post.findUnique({ where: { id: String(req.params.id) } });
  if (!post || post.status !== 'VISIBLE') throw notFound('Post not found');
  const { perms } = await loadCommunity(post.communityId, u);
  if (!perms.comment) throw new HttpError(403, 'CANNOT_COMMENT', perms.reason ?? "You can't comment here");
  await assertCanContribute(u.id, 'NO_POSTING');
  const screen = screenText(body.body);
  if (!screen.ok) throw new HttpError(422, 'CONTENT_NOT_ALLOWED', screen.message, { category: screen.category });
  await assertNotSpam(u.id, body.body, 'comment');
  const c = await prisma.comment.create({ data: { postId: post.id, authorId: u.id, body: body.body } });
  res.status(201).json({ comment: { id: c.id, body: c.body, createdAt: c.createdAt } });
});

communityRouter.put('/posts/:id/reaction', async (req, res) => {
  const body = parse(z.object({ kind: z.enum(['CHEER', 'STRONG', 'FIRE']).nullable() }), req.body);
  const u = me(req);
  const post = await prisma.post.findUnique({ where: { id: String(req.params.id) } });
  if (!post || post.status !== 'VISIBLE') throw notFound('Post not found');
  await loadCommunity(post.communityId, u);
  if (body.kind) await prisma.reaction.upsert({ where: { postId_userId: { postId: post.id, userId: u.id } }, create: { postId: post.id, userId: u.id, kind: body.kind }, update: { kind: body.kind } });
  else await prisma.reaction.deleteMany({ where: { postId: post.id, userId: u.id } });
  res.json({ cheers: await prisma.reaction.count({ where: { postId: post.id } }), myReaction: body.kind });
});

communityRouter.delete('/posts/:id', async (req, res) => {
  const u = me(req);
  const post = await prisma.post.findUnique({ where: { id: String(req.params.id) } });
  if (!post || post.authorId !== u.id) throw notFound('Post not found');
  await prisma.post.update({ where: { id: post.id }, data: { status: 'REMOVED', removedReason: 'Deleted by author' } });
  if (post.mediaIds.length) await removeMedia(post.mediaIds);
  res.json({ removed: true });
});

communityRouter.delete('/comments/:id', async (req, res) => {
  const u = me(req);
  const c = await prisma.comment.findUnique({ where: { id: String(req.params.id) } });
  if (!c || c.authorId !== u.id) throw notFound('Comment not found');
  await prisma.comment.update({ where: { id: c.id }, data: { status: 'REMOVED' } });
  res.json({ removed: true });
});

