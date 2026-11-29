import { prisma } from '../db';
import { audit } from '../lib/audit';
import { conflict, HttpError, notFound } from '../lib/http';
import { removeMedia } from './media';
import { notify } from './notify';

/**
 * Community and chat safety (PRD §09/§10): contact/off-platform screening, spam limits, reports,
 * moderator actions (remove, warn, restrict) and appeals — all audited.
 */

export const GUIDELINES = [
  'Be kind and encouraging. No harassment, hate, threats or body shaming.',
  'Keep coaching and payments inside FitLife. Do not share phone numbers, emails, social handles, payment IDs or outside links.',
  'Share your own journey only. Never post other people\'s photos or details without their permission.',
  'No dangerous advice: no crash diets, extreme fasting, or pushing through pain. Medical questions go to a doctor.',
  'No spam, selling or self-promotion.',
  'Report anything that breaks these rules. Moderators review reports, and you can appeal decisions.',
];

const CONTACT_PATTERNS: Array<[RegExp, string]> = [
  // 10-digit Indian mobile numbers, with or without +91/0, and with spaces or dashes inside ("98765 43210").
  [/(?<!\d)(?:\+?91[\s-]?|0)?[6-9](?:[\s-]?\d){9}(?!\d)/, 'phone_number'],
  [/[\w.+-]+@[\w-]+\.[a-z]{2,}/i, 'email'],
  [/\b[\w.-]{2,}@(ok\w+|ybl|ibl|axl|paytm|upi|apl|icici|sbi|hdfcbank|axisbank|kotak)\b/i, 'payment_id'],
  [/\b(https?:\/\/|www\.)\S+|\b[\w-]+\.(com|in|net|org|io|me|ly|co)\b(\/\S*)?/i, 'external_link'],
  [/\b(whats\s?app|wa\.me|telegram|t\.me|instagram|insta\s?id|snapchat|signal app|dm me on|call me on|text me on)\b/i, 'off_platform_contact'],
  [/\b(g\s?pay|google pay|phone\s?pe|paytm|upi id|bank transfer|pay (me|you) (directly|outside|in cash)|cash payment|outside the app)\b/i, 'off_platform_payment'],
];

/** Blocks contact details, outside links and off-platform payments in chat and posts. */
export function screenText(text: string): { ok: true } | { ok: false; category: string; message: string } {
  for (const [re, category] of CONTACT_PATTERNS) {
    if (re.test(text)) {
      return {
        ok: false,
        category,
        message:
          category === 'off_platform_payment'
            ? 'For your safety, all payments stay inside FitLife. Please remove the payment details.'
            : 'For your safety, keep conversations inside FitLife: phone numbers, emails, social handles and outside links are not allowed.',
      };
    }
  }
  return { ok: true };
}

/** Current restriction of a kind (or a broader one). SUSPENDED_COMMUNITY covers both chat and posting. */
export async function activeRestriction(userId: string, kind: 'NO_POSTING' | 'NO_CHAT') {
  const now = new Date();
  return prisma.userRestriction.findFirst({
    where: { userId, revokedAt: null, kind: { in: [kind, 'SUSPENDED_COMMUNITY'] }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    orderBy: { createdAt: 'desc' },
  });
}

export async function assertCanContribute(userId: string, kind: 'NO_POSTING' | 'NO_CHAT') {
  const r = await activeRestriction(userId, kind);
  if (r) {
    throw new HttpError(403, 'RESTRICTED', `You can't ${kind === 'NO_CHAT' ? 'send messages' : 'post or comment'} right now${r.endsAt ? ` (until ${r.endsAt.toLocaleDateString('en-IN')})` : ''}. Reason: ${r.reason}. You can appeal from Safety in your profile.`, { restrictionId: r.id });
  }
}

/** Simple spam guard: too many items per minute, or the same text repeated. */
export async function assertNotSpam(userId: string, body: string, kind: 'message' | 'post' | 'comment') {
  const since = new Date(Date.now() - 60000);
  const [count, repeats] =
    kind === 'message'
      ? await Promise.all([
          prisma.message.count({ where: { senderId: userId, createdAt: { gte: since } } }),
          body ? prisma.message.count({ where: { senderId: userId, body, createdAt: { gte: new Date(Date.now() - 600000) } } }) : Promise.resolve(0),
        ])
      : kind === 'post'
        ? await Promise.all([
            prisma.post.count({ where: { authorId: userId, createdAt: { gte: new Date(Date.now() - 600000) } } }),
            prisma.post.count({ where: { authorId: userId, body, createdAt: { gte: new Date(Date.now() - 86400000) } } }),
          ])
        : await Promise.all([
            prisma.comment.count({ where: { authorId: userId, createdAt: { gte: since } } }),
            prisma.comment.count({ where: { authorId: userId, body, createdAt: { gte: new Date(Date.now() - 600000) } } }),
          ]);
  const limit = kind === 'message' ? 30 : kind === 'post' ? 5 : 10;
  if (count >= limit) throw new HttpError(429, 'SLOW_DOWN', 'You are sending a lot very quickly. Please wait a minute.');
  if (repeats >= (kind === 'post' ? 1 : 3)) throw new HttpError(429, 'DUPLICATE', 'That looks like a repeat of something you just sent.');
}

const TARGETS = ['POST', 'COMMENT', 'MESSAGE', 'USER'] as const;
export type ReportTarget = (typeof TARGETS)[number];

/** Who wrote the reported item (and whether the reporter could see it). */
async function subjectOf(kind: ReportTarget, id: string, reporterId: string): Promise<string> {
  if (kind === 'USER') {
    const u = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!u) throw notFound('Not found');
    return u.id;
  }
  if (kind === 'POST') {
    const p = await prisma.post.findUnique({ where: { id }, select: { authorId: true } });
    if (!p) throw notFound('Not found');
    return p.authorId;
  }
  if (kind === 'COMMENT') {
    const c = await prisma.comment.findUnique({ where: { id }, select: { authorId: true } });
    if (!c) throw notFound('Not found');
    return c.authorId;
  }
  const m = await prisma.message.findUnique({ where: { id }, select: { senderId: true, conversationId: true } });
  if (!m) throw notFound('Not found');
  const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: m.conversationId, userId: reporterId } } });
  if (!member) throw notFound('Not found');
  return m.senderId;
}

export async function createReport(reporterId: string, input: { targetKind: ReportTarget; targetId: string; reason: string; details?: string }) {
  const subjectUserId = await subjectOf(input.targetKind, input.targetId, reporterId);
  if (subjectUserId === reporterId) throw conflict('OWN_CONTENT', "You can't report your own content");
  const existing = await prisma.report.findFirst({ where: { reporterId, targetKind: input.targetKind, targetId: input.targetId, status: 'OPEN' } });
  if (existing) return existing;
  const r = await prisma.report.create({ data: { reporterId, ...input, subjectUserId } });
  // Three separate open reports hide a post until a moderator decides.
  if (input.targetKind === 'POST') {
    const n = await prisma.report.count({ where: { targetKind: 'POST', targetId: input.targetId, status: 'OPEN' } });
    if (n >= 3) await prisma.post.updateMany({ where: { id: input.targetId, status: 'VISIBLE' }, data: { status: 'HIDDEN' } });
  }
  return r;
}

/** Remove the reported content (posts keep a record; media is deleted from storage). */
async function removeTarget(kind: string, id: string, reason: string) {
  if (kind === 'POST') {
    const p = await prisma.post.update({ where: { id }, data: { status: 'REMOVED', removedReason: reason } });
    if (p.mediaIds.length) await removeMedia(p.mediaIds);
  } else if (kind === 'COMMENT') await prisma.comment.update({ where: { id }, data: { status: 'REMOVED' } });
  else if (kind === 'MESSAGE') {
    const m = await prisma.message.update({ where: { id }, data: { status: 'REMOVED' } });
    if (m.mediaId) await removeMedia([m.mediaId]);
  }
}

/**
 * Moderator decision on a report. DISMISS restores hidden content. Other actions can remove the
 * content and warn or restrict the author. Every decision is audited and the author is told why.
 */
export async function decideReport(
  reportId: string,
  moderatorId: string,
  d: { action: 'DISMISS' | 'REMOVE' | 'WARN' | 'RESTRICT'; note: string; restriction?: { kind: 'NO_POSTING' | 'NO_CHAT' | 'SUSPENDED_COMMUNITY'; days?: number } },
) {
  const r = await prisma.report.findUnique({ where: { id: reportId } });
  if (!r) throw notFound('Report not found');
  if (r.status !== 'OPEN') throw conflict('ALREADY_DECIDED', `This report is ${r.status.toLowerCase()}`);
  const others = { targetKind: r.targetKind, targetId: r.targetId, status: 'OPEN' };

  if (d.action === 'DISMISS') {
    if (r.targetKind === 'POST') await prisma.post.updateMany({ where: { id: r.targetId, status: 'HIDDEN' }, data: { status: 'VISIBLE' } });
    await prisma.report.updateMany({ where: others, data: { status: 'DISMISSED', action: 'NONE', resolution: d.note, resolvedById: moderatorId, resolvedAt: new Date() } });
  } else {
    if (r.targetKind !== 'USER') await removeTarget(r.targetKind, r.targetId, d.note);
    let restrictionId: string | null = null;
    if (d.action === 'RESTRICT' && r.subjectUserId) {
      const kind = d.restriction?.kind ?? 'NO_POSTING';
      const res = await prisma.userRestriction.create({
        data: { userId: r.subjectUserId, kind, reason: d.note, reportId: r.id, createdById: moderatorId, endsAt: d.restriction?.days ? new Date(Date.now() + d.restriction.days * 86400000) : null },
      });
      restrictionId = res.id;
    }
    const action = d.action === 'REMOVE' ? 'REMOVED' : d.action === 'WARN' ? 'WARNED' : 'RESTRICTED';
    await prisma.report.updateMany({ where: others, data: { status: 'ACTIONED', action, resolution: d.note, resolvedById: moderatorId, resolvedAt: new Date() } });
    if (r.subjectUserId) {
      await notify(r.subjectUserId, {
        kind: 'MODERATION',
        title: d.action === 'RESTRICT' ? 'Your account has a community restriction' : d.action === 'WARN' ? 'A warning from our moderators' : 'Some of your content was removed',
        body: `${d.note.slice(0, 160)} You can appeal this decision from Safety in your profile.`,
        link: '/safety',
      });
    }
    await audit('moderation.decided', { kind: 'Report', id: r.id }, moderatorId, { action, restrictionId });
  }
  if (d.action === 'DISMISS') await audit('moderation.dismissed', { kind: 'Report', id: r.id }, moderatorId);
  await notify(r.reporterId, { kind: 'REPORT_DECIDED', title: 'Thanks for your report', body: d.action === 'DISMISS' ? 'Our moderators reviewed it and found no breach of the guidelines.' : 'Our moderators reviewed it and took action.', link: '/safety' });
}

/** Appeals: decided by a moderator; overturning restores content and lifts the restriction. */
export async function decideAppeal(appealId: string, moderatorId: string, d: { outcome: 'UPHELD' | 'OVERTURNED'; note: string }) {
  const a = await prisma.appeal.findUnique({ where: { id: appealId } });
  if (!a) throw notFound('Appeal not found');
  if (a.status !== 'OPEN') throw conflict('ALREADY_DECIDED', 'This appeal was already decided');
  if (d.outcome === 'OVERTURNED') {
    if (a.restrictionId) await prisma.userRestriction.update({ where: { id: a.restrictionId }, data: { revokedAt: new Date() } });
    if (a.reportId) {
      const r = await prisma.report.findUnique({ where: { id: a.reportId } });
      if (r?.targetKind === 'POST') await prisma.post.updateMany({ where: { id: r.targetId, status: 'REMOVED' }, data: { status: 'VISIBLE', removedReason: null } });
      if (r?.targetKind === 'COMMENT') await prisma.comment.updateMany({ where: { id: r.targetId }, data: { status: 'VISIBLE' } });
      const linked = await prisma.userRestriction.findMany({ where: { reportId: a.reportId, revokedAt: null } });
      for (const x of linked) await prisma.userRestriction.update({ where: { id: x.id }, data: { revokedAt: new Date() } });
    }
  }
  await prisma.appeal.update({ where: { id: a.id }, data: { status: d.outcome, decidedById: moderatorId, decisionNote: d.note, decidedAt: new Date() } });
  await audit('appeal.decided', { kind: 'Appeal', id: a.id }, moderatorId, { outcome: d.outcome });
  await notify(a.userId, {
    kind: 'APPEAL_DECIDED',
    title: d.outcome === 'OVERTURNED' ? 'Your appeal was successful' : 'Your appeal was reviewed',
    body: d.note.slice(0, 160),
    link: '/safety',
  });
}
