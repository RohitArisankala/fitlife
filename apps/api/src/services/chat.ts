import { prisma } from '../db';
import { forbidden, notFound } from '../lib/http';

/**
 * In-app chat (PRD §09): one-to-one for assigned coach/member pairs and a chat per cohort.
 * Access is always derived from the current coaching relationship, never from stored membership:
 * reassignment or the end of coaching removes access immediately.
 */

type Access = { role: 'MEMBER' | 'TRAINER'; canRead: boolean; canPost: boolean };

async function approvedTrainer(userId: string) {
  const app = await prisma.trainerApplication.findUnique({ where: { userId }, select: { status: true } });
  return app?.status === 'APPROVED';
}

export async function accessFor(conversationId: string, userId: string): Promise<{ conv: NonNullable<Awaited<ReturnType<typeof prisma.conversation.findUnique>>>; access: Access }> {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!conv) throw notFound('Conversation not found');
  let access: Access | null = null;
  if (conv.kind === 'DIRECT' && conv.assignmentId) {
    const a = await prisma.assignment.findUnique({ where: { id: conv.assignmentId }, include: { coaching: { select: { status: true } } } });
    const live = !!a && a.status === 'ACCEPTED' && a.trainerId === conv.trainerId && a.coaching.status === 'ACTIVE';
    if (a && userId === a.memberId) {
      // Members keep read access to their own history; posting only while coaching with this trainer is live.
      access = { role: 'MEMBER', canRead: true, canPost: live };
    } else if (userId === conv.trainerId && live && (await approvedTrainer(userId))) {
      access = { role: 'TRAINER', canRead: true, canPost: true };
    }
  } else if (conv.kind === 'COHORT' && conv.cohortId) {
    const c = await prisma.cohort.findUnique({ where: { id: conv.cohortId } });
    if (c?.trainerId === userId && (await approvedTrainer(userId))) {
      access = { role: 'TRAINER', canRead: true, canPost: true };
    } else {
      const e = await prisma.enrollment.findUnique({ where: { cohortId_userId: { cohortId: conv.cohortId, userId } } });
      if (e?.status === 'ACTIVE') access = { role: 'MEMBER', canRead: true, canPost: conv.membersCanPost };
      else if (e?.status === 'COMPLETED') access = { role: 'MEMBER', canRead: true, canPost: false };
    }
  }
  if (!access) throw notFound('Conversation not found');
  return { conv, access };
}

/** Make sure the person's current coaching relationships each have a conversation, and sync membership. */
export async function syncConversations(userId: string) {
  const [asMember, enrollments, trainerApproved] = await Promise.all([
    prisma.assignment.findMany({ where: { memberId: userId, status: 'ACCEPTED', trainerId: { not: null }, coaching: { status: 'ACTIVE' } }, select: { id: true, memberId: true, trainerId: true } }),
    prisma.enrollment.findMany({ where: { userId, status: 'ACTIVE' }, select: { cohortId: true } }),
    approvedTrainer(userId),
  ]);
  const [asTrainer, cohorts] = trainerApproved
    ? await Promise.all([
        prisma.assignment.findMany({ where: { trainerId: userId, status: 'ACCEPTED', coaching: { status: 'ACTIVE' } }, select: { id: true, memberId: true, trainerId: true } }),
        prisma.cohort.findMany({ where: { trainerId: userId, status: { notIn: ['CANCELED', 'COMPLETED'] } }, select: { id: true } }),
      ])
    : [[], []];

  // One round of parallel writes: ensure each conversation exists and both people are members.
  const eligible = new Set<string>();
  await Promise.all([
    ...[...asMember, ...asTrainer].map(async (a) => {
      const conv = await prisma.conversation.upsert({
        where: { assignmentId_trainerId: { assignmentId: a.id, trainerId: a.trainerId! } },
        create: { kind: 'DIRECT', assignmentId: a.id, trainerId: a.trainerId! },
        update: {},
      });
      eligible.add(conv.id);
      await prisma.conversationMember.createMany({
        data: [
          { conversationId: conv.id, userId: a.memberId, role: 'MEMBER' },
          { conversationId: conv.id, userId: a.trainerId!, role: 'TRAINER' },
        ],
        skipDuplicates: true,
      });
      await prisma.conversationMember.updateMany({ where: { conversationId: conv.id, userId: { in: [a.memberId, a.trainerId!] }, active: false }, data: { active: true, leftAt: null } });
    }),
    ...[...enrollments.map((e) => e.cohortId), ...cohorts.map((c) => c.id)].map(async (cohortId) => {
      const conv = await syncCohortConversation(cohortId);
      if (conv) eligible.add(conv.id);
    }),
  ]);

  // Deactivate memberships the person no longer qualifies for (e.g. after a reassignment).
  const memberships = await prisma.conversationMember.findMany({ where: { userId, active: true, conversationId: { notIn: [...eligible] } }, select: { conversationId: true } });
  await Promise.all(
    memberships.map(async (m) => {
      try {
        const { access } = await accessFor(m.conversationId, userId);
        if (!access.canPost && !access.canRead) throw new Error('no access');
      } catch {
        await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: m.conversationId, userId } }, data: { active: false, leftAt: new Date() } });
      }
    }),
  );
}

export async function syncCohortConversation(cohortId: string) {
  const c = await prisma.cohort.findUnique({ where: { id: cohortId }, include: { enrollments: { where: { status: 'ACTIVE' }, select: { userId: true } } } });
  if (!c) return null;
  const conv = await prisma.conversation.upsert({ where: { cohortId }, create: { kind: 'COHORT', cohortId, title: c.name }, update: { title: c.name } });
  const want = new Map<string, 'MEMBER' | 'TRAINER'>(c.enrollments.map((e) => [e.userId, 'MEMBER']));
  if (c.trainerId) want.set(c.trainerId, 'TRAINER');
  await prisma.conversationMember.createMany({ data: [...want].map(([uid, role]) => ({ conversationId: conv.id, userId: uid, role })), skipDuplicates: true });
  await Promise.all([
    prisma.conversationMember.updateMany({ where: { conversationId: conv.id, active: false, userId: { in: [...want.keys()] } }, data: { active: true, leftAt: null } }),
    prisma.conversationMember.updateMany({ where: { conversationId: conv.id, active: true, userId: { notIn: [...want.keys()] } }, data: { active: false, leftAt: new Date() } }),
  ]);
  return conv;
}

/** True if either person has blocked the other. */
export async function blockedBetween(a: string, b: string) {
  return !!(await prisma.block.findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }, select: { id: true } }));
}

export async function assertNotBlocked(conv: { kind: string; trainerId: string | null; assignmentId: string | null }, senderId: string) {
  if (conv.kind !== 'DIRECT' || !conv.assignmentId) return;
  const a = await prisma.assignment.findUnique({ where: { id: conv.assignmentId }, select: { memberId: true } });
  const other = senderId === a?.memberId ? conv.trainerId : a?.memberId;
  if (other && (await blockedBetween(senderId, other))) throw forbidden('Messages are blocked between you. You can unblock in Safety, or ask support for a different trainer.');
}
