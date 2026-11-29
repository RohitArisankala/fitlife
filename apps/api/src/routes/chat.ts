import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth } from '../lib/auth';
import { badRequest, conflict, forbidden, HttpError, notFound, parse } from '../lib/http';
import { accessFor, assertNotBlocked, syncConversations } from '../services/chat';
import { assertAttachable, signedUrls } from '../services/media';
import { assertCanContribute, assertNotSpam, screenText } from '../services/moderation';
import { pushTo } from '../services/push';

/** In-app messaging (PRD §09): text and approved photos, delivered/read status, block and report. */
export const chatRouter = Router();
chatRouter.use(requireAuth);

const first = (n: string | null | undefined) => n?.split(' ')[0] ?? 'Member';

chatRouter.get('/conversations', async (req, res) => {
  const u = me(req);
  await syncConversations(u.id);
  const memberships = await prisma.conversationMember.findMany({
    where: { userId: u.id },
    include: { conversation: { include: { members: { where: { active: true }, include: { user: { select: { id: true, displayName: true } } } } } } },
  });
  const list = await Promise.all(
    memberships.map(async (m) => {
      const c = m.conversation;
      let canRead = m.active;
      let canPost = false;
      try {
        const a = await accessFor(c.id, u.id);
        canRead = a.access.canRead;
        canPost = a.access.canPost;
      } catch {
        canRead = false;
      }
      if (!canRead) return null;
      const [last, unread] = await Promise.all([
        prisma.message.findFirst({ where: { conversationId: c.id }, orderBy: { createdAt: 'desc' } }),
        prisma.message.count({ where: { conversationId: c.id, senderId: { not: u.id }, createdAt: { gt: m.lastReadAt ?? new Date(0) } } }),
      ]);
      const others = c.members.filter((x) => x.userId !== u.id);
      const title = c.kind === 'COHORT' ? (c.title ?? 'Group') : others.map((o) => first(o.user.displayName)).join(', ') || 'Your coach';
      return {
        id: c.id, kind: c.kind, title, canPost, unread, membersCanPost: c.membersCanPost, role: m.role,
        last: last ? { body: last.status === 'REMOVED' ? 'Message removed' : last.kind === 'IMAGE' ? 'Photo' : last.body.slice(0, 80), at: last.createdAt, mine: last.senderId === u.id } : null,
      };
    }),
  );
  const conversations = list.filter(Boolean).sort((a, b) => (b!.last?.at?.getTime() ?? 0) - (a!.last?.at?.getTime() ?? 0));
  res.json({ conversations, unread: conversations.reduce((s, c) => s + c!.unread, 0) });
});

chatRouter.get('/unread', async (req, res) => {
  const u = me(req);
  const memberships = await prisma.conversationMember.findMany({ where: { userId: u.id, active: true } });
  let unread = 0;
  for (const m of memberships) unread += await prisma.message.count({ where: { conversationId: m.conversationId, senderId: { not: u.id }, createdAt: { gt: m.lastReadAt ?? new Date(0) } } });
  res.json({ unread });
});

/** Messages, newest last. `after` returns only newer messages (polling while the chat is open). */
chatRouter.get('/conversations/:id/messages', async (req, res) => {
  const q = parse(z.object({ after: z.coerce.date().optional(), before: z.coerce.date().optional(), take: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
  const u = me(req);
  const { conv, access } = await accessFor(String(req.params.id), u.id);
  const rows = await prisma.message.findMany({
    where: { conversationId: conv.id, ...(q.after ? { createdAt: { gt: q.after } } : q.before ? { createdAt: { lt: q.before } } : {}) },
    orderBy: { createdAt: q.after ? 'asc' : 'desc' },
    take: q.take,
    include: { sender: { select: { id: true, displayName: true } } },
  });
  const messages = q.after ? rows : rows.reverse();
  const now = new Date();
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId: conv.id, userId: u.id } },
    create: { conversationId: conv.id, userId: u.id, role: access.role, lastDeliveredAt: now },
    update: { lastDeliveredAt: now },
  });
  const others = await prisma.conversationMember.findMany({ where: { conversationId: conv.id, userId: { not: u.id }, active: true } });
  const urls = await signedUrls(messages.filter((m) => m.status === 'VISIBLE' && m.mediaId).map((m) => m.mediaId!));
  res.json({
    conversation: { id: conv.id, kind: conv.kind, title: conv.title, membersCanPost: conv.membersCanPost },
    access,
    messages: messages.map((m) => {
      const mine = m.senderId === u.id;
      const readBy = others.filter((o) => o.lastReadAt && o.lastReadAt >= m.createdAt).length;
      const deliveredTo = others.filter((o) => o.lastDeliveredAt && o.lastDeliveredAt >= m.createdAt).length;
      return {
        id: m.id,
        kind: m.kind,
        body: m.status === 'REMOVED' ? '' : m.body,
        removed: m.status === 'REMOVED',
        imageUrl: m.status === 'VISIBLE' && m.mediaId ? (urls[m.mediaId] ?? null) : null,
        senderId: m.senderId,
        senderName: mine ? 'You' : first(m.sender.displayName),
        mine,
        createdAt: m.createdAt,
        ...(mine ? { status: others.length && readBy === others.length ? 'read' : deliveredTo > 0 ? 'delivered' : 'sent' } : {}),
      };
    }),
  });
});

chatRouter.post('/conversations/:id/messages', async (req, res) => {
  const body = parse(
    z.object({ clientId: z.string().min(8).max(64), body: z.string().trim().max(2000).default(''), mediaId: z.string().optional() }).refine((b) => b.body || b.mediaId, 'Write a message or attach a photo'),
    req.body,
  );
  const u = me(req);
  const { conv, access } = await accessFor(String(req.params.id), u.id);
  if (!access.canPost) throw forbidden(conv.kind === 'COHORT' && !conv.membersCanPost ? 'Only your trainer can post in this group right now.' : 'This conversation is closed.');
  const existing = await prisma.message.findUnique({ where: { senderId_clientId: { senderId: u.id, clientId: body.clientId } } });
  if (existing) {
    res.status(200).json({ message: { id: existing.id, createdAt: existing.createdAt } });
    return;
  }
  await assertCanContribute(u.id, 'NO_CHAT');
  await assertNotBlocked(conv, u.id);
  if (body.body) {
    const screen = screenText(body.body);
    if (!screen.ok) {
      await prisma.appEvent.create({ data: { userId: u.id, name: 'safety.contact_blocked', ref: screen.category } });
      await audit('chat.content_blocked', { kind: 'Conversation', id: conv.id }, u.id, { category: screen.category });
      throw new HttpError(422, 'CONTENT_NOT_ALLOWED', screen.message, { category: screen.category });
    }
    await assertNotSpam(u.id, body.body, 'message');
  }
  if (body.mediaId) await assertAttachable(u.id, [body.mediaId], 'CHAT');
  const msg = await prisma.message.create({
    data: { conversationId: conv.id, senderId: u.id, clientId: body.clientId, kind: body.mediaId ? 'IMAGE' : 'TEXT', body: body.body, mediaId: body.mediaId ?? null },
  });
  const now = msg.createdAt;
  await Promise.all([
    prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } }),
    prisma.conversationMember.updateMany({ where: { conversationId: conv.id, userId: u.id }, data: { lastReadAt: now, lastDeliveredAt: now } }),
  ]);
  const sender = await prisma.user.findUnique({ where: { id: u.id }, select: { displayName: true } });
  const recipients = await prisma.conversationMember.findMany({ where: { conversationId: conv.id, active: true, userId: { not: u.id } }, select: { userId: true } });
  void pushTo(recipients.map((r) => r.userId), {
    title: conv.kind === 'COHORT' ? `${conv.title ?? 'Group'}: ${first(sender?.displayName)}` : first(sender?.displayName),
    body: body.mediaId ? 'Sent a photo' : body.body.slice(0, 100),
    link: `/chat/${conv.id}`,
  });
  res.status(201).json({ message: { id: msg.id, createdAt: msg.createdAt } });
});

chatRouter.post('/conversations/:id/read', async (req, res) => {
  const u = me(req);
  const { conv, access } = await accessFor(String(req.params.id), u.id);
  const now = new Date();
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId: conv.id, userId: u.id } },
    create: { conversationId: conv.id, userId: u.id, role: access.role, lastReadAt: now, lastDeliveredAt: now },
    update: { lastReadAt: now, lastDeliveredAt: now },
  });
  res.json({ ok: true });
});

/** Trainers can switch a cohort chat to announcement mode (only the trainer posts). */
chatRouter.put('/conversations/:id/settings', async (req, res) => {
  const body = parse(z.object({ membersCanPost: z.boolean() }), req.body);
  const u = me(req);
  const { conv, access } = await accessFor(String(req.params.id), u.id);
  if (conv.kind !== 'COHORT' || access.role !== 'TRAINER') throw forbidden('Only the cohort trainer can change this');
  await prisma.conversation.update({ where: { id: conv.id }, data: { membersCanPost: body.membersCanPost } });
  await prisma.message.create({ data: { conversationId: conv.id, senderId: u.id, kind: 'SYSTEM', body: body.membersCanPost ? 'Everyone can post in this group again.' : 'Only the trainer can post in this group for now.' } });
  res.json({ membersCanPost: body.membersCanPost });
});

// ───────── Blocking ─────────

chatRouter.get('/blocks', async (req, res) => {
  const rows = await prisma.block.findMany({ where: { blockerId: me(req).id } });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.blockedId) } }, select: { id: true, displayName: true } });
  res.json({ blocks: users.map((x) => ({ userId: x.id, name: first(x.displayName) })) });
});

chatRouter.post('/blocks', async (req, res) => {
  const { userId } = parse(z.object({ userId: z.string() }), req.body);
  const u = me(req);
  if (userId === u.id) throw badRequest("You can't block yourself");
  // Only people you share a conversation with can be blocked (no probing for user ids).
  const shared = await prisma.conversationMember.findFirst({ where: { userId, conversation: { members: { some: { userId: u.id } } } } });
  if (!shared) throw notFound('Person not found');
  await prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: u.id, blockedId: userId } }, create: { blockerId: u.id, blockedId: userId }, update: {} });
  await audit('user.blocked', { kind: 'User', id: userId }, u.id);
  res.status(201).json({ blocked: true, message: 'Blocked. They can no longer message you. If this is your trainer, ask support for a different one.' });
});

chatRouter.delete('/blocks/:userId', async (req, res) => {
  const u = me(req);
  const n = await prisma.block.deleteMany({ where: { blockerId: u.id, blockedId: String(req.params.userId) } });
  if (n.count === 0) throw conflict('NOT_BLOCKED', 'Not blocked');
  res.json({ blocked: false });
});
