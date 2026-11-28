import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { me, requireAuth } from '../lib/auth';
import { HttpError, notFound, parse } from '../lib/http';
import { coachTurn, PROMPT_VERSION, usageFor } from '../services/coach/coach';

/** AI coach conversations, fair-use limits and member feedback (PRD §05). */
export const coachRouter = Router();
coachRouter.use(requireAuth);

const DISCLAIMER = 'AI guidance from the FitLife coach. It can be wrong and does not replace a doctor, physiotherapist or dietitian.';

function serializeMessage(m: Awaited<ReturnType<typeof prisma.aiMessage.findFirstOrThrow>> & { feedback?: Array<{ rating: string }> }) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    suggestions: m.suggestions,
    assumptions: m.assumptions,
    safety: m.safety,
    fallback: m.fallback,
    aiGenerated: m.role === 'assistant' && !m.fallback && m.safety !== 'FILTERED' && !!m.model,
    feedback: m.feedback?.[0]?.rating ?? null,
    createdAt: m.createdAt,
  };
}

coachRouter.get('/status', async (req, res) => {
  res.json({ usage: await usageFor(me(req).id), disclaimer: DISCLAIMER });
});

coachRouter.get('/conversations', async (req, res) => {
  const rows = await prisma.aiConversation.findMany({ where: { userId: me(req).id }, orderBy: { updatedAt: 'desc' }, take: 30, select: { id: true, title: true, updatedAt: true } });
  res.json({ conversations: rows });
});

coachRouter.get('/conversations/:id', async (req, res) => {
  const u = me(req);
  const c = await prisma.aiConversation.findUnique({
    where: { id: String(req.params.id) },
    include: { messages: { orderBy: { createdAt: 'asc' }, take: 200, include: { feedback: { where: { userId: u.id }, select: { rating: true } } } } },
  });
  if (!c || c.userId !== u.id) throw notFound('Conversation not found');
  res.json({ conversation: { id: c.id, title: c.title, messages: c.messages.map(serializeMessage) }, disclaimer: DISCLAIMER });
});

coachRouter.delete('/conversations/:id', async (req, res) => {
  const u = me(req);
  const c = await prisma.aiConversation.findUnique({ where: { id: String(req.params.id) } });
  if (!c || c.userId !== u.id) throw notFound('Conversation not found');
  await prisma.aiConversation.delete({ where: { id: c.id } });
  res.json({ removed: true });
});

/** Send a message. Starts a conversation when no conversationId is given. */
coachRouter.post('/messages', async (req, res) => {
  const body = parse(z.object({ conversationId: z.string().optional(), text: z.string().trim().min(1).max(1000) }), req.body);
  const u = me(req);

  const usage = await usageFor(u.id);
  if (usage.remaining <= 0) {
    await prisma.aiPolicyEvent.create({ data: { userId: u.id, kind: 'RATE_LIMITED', category: usage.premium ? 'premium_daily' : 'free_daily' } });
    throw new HttpError(
      429,
      usage.premium ? 'AI_LIMIT_REACHED' : 'AI_FREE_LIMIT_REACHED',
      usage.premium
        ? `You've used today's ${usage.limit} coach messages. They refresh over the next 24 hours.`
        : `Free includes ${usage.limit} coach messages a day. Premium raises this to ${env.aiPremiumDailyMessages}.`,
      { usage },
    );
  }

  let conversation = body.conversationId ? await prisma.aiConversation.findUnique({ where: { id: body.conversationId } }) : null;
  if (body.conversationId && (!conversation || conversation.userId !== u.id)) throw notFound('Conversation not found');
  conversation ??= await prisma.aiConversation.create({ data: { userId: u.id, title: body.text.slice(0, 60) } });

  const history = await prisma.aiMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, take: 10, select: { role: true, content: true } });
  const [userMessage, turn] = await Promise.all([
    prisma.aiMessage.create({ data: { conversationId: conversation.id, role: 'user', content: body.text } }),
    coachTurn(u.id, history.reverse(), body.text),
  ]);
  const reply = await prisma.aiMessage.create({
    data: {
      conversationId: conversation.id,
      role: 'assistant',
      content: turn.content,
      suggestions: turn.suggestions,
      assumptions: turn.assumptions,
      safety: turn.safety,
      fallback: turn.fallback,
      model: turn.model,
      promptVersion: PROMPT_VERSION,
      inputTokens: turn.usage.input,
      outputTokens: turn.usage.output,
      cacheReadTokens: turn.usage.cacheRead,
    },
  });
  await Promise.all([
    turn.policy.length
      ? prisma.aiPolicyEvent.createMany({ data: turn.policy.map((p) => ({ userId: u.id, messageId: reply.id, kind: p.kind, category: p.category })) })
      : null,
    prisma.aiConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } }),
  ]);

  res.status(201).json({
    conversationId: conversation.id,
    messages: [serializeMessage(userMessage), serializeMessage(reply)],
    fallbackReason: turn.fallbackReason ?? null,
    usage: { ...usage, used: usage.used + 1, remaining: Math.max(usage.remaining - 1, 0) },
    disclaimer: DISCLAIMER,
  });
});

/** Thumbs up/down, or report a reply for human review. */
coachRouter.post('/messages/:id/feedback', async (req, res) => {
  const body = parse(
    z.object({
      rating: z.enum(['HELPFUL', 'NOT_HELPFUL', 'REPORT']),
      reason: z.enum(['unsafe', 'incorrect', 'inappropriate', 'other']).optional(),
      comment: z.string().trim().max(500).optional(),
    }),
    req.body,
  );
  const u = me(req);
  const msg = await prisma.aiMessage.findUnique({ where: { id: String(req.params.id) }, include: { conversation: { select: { userId: true } } } });
  if (!msg || msg.conversation.userId !== u.id || msg.role !== 'assistant') throw notFound('Message not found');
  const data = { rating: body.rating, reason: body.reason ?? null, comment: body.comment ?? null, status: body.rating === 'HELPFUL' ? 'REVIEWED' : 'OPEN' };
  const fb = await prisma.aiFeedback.upsert({
    where: { messageId_userId: { messageId: msg.id, userId: u.id } },
    create: { messageId: msg.id, userId: u.id, ...data },
    update: { ...data, reviewedAt: null, reviewedById: null, reviewNote: null },
  });
  res.status(201).json({ feedback: { rating: fb.rating, status: fb.status } });
});
