import { prisma } from '../db';
import { audit } from '../lib/audit';
import { localDay } from '../lib/day';
import { conflict, notFound } from '../lib/http';
import { notify } from './notify';

/**
 * 60-day challenges (PRD §09). An active day is a day with a completed workout, the step goal met,
 * or a manual check-in. Finishing with enough active days earns a badge and free Premium days.
 * Rewards are for consistency only — weight is never used.
 */

export async function awardBadge(userId: string, code: string, title: string, sourceRef?: string) {
  const existing = await prisma.userBadge.findUnique({ where: { userId_code: { userId, code } } });
  if (existing) return existing;
  const b = await prisma.userBadge.create({ data: { userId, code, title, sourceRef: sourceRef ?? null } });
  await notify(userId, { kind: 'BADGE', title: 'New badge earned', body: `You earned “${title}”. Share it with the community if you like.`, link: '/badges' });
  return b;
}

/** Record an active day for every challenge the member is in that covers the day. Idempotent per day. */
export async function recordActivity(userId: string, at: Date, source: 'WORKOUT' | 'STEPS' | 'CHECK_IN', note?: string, dayOverride?: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) return 0;
  const day = dayOverride ?? localDay(at, user.timezone);
  const entries = await prisma.challengeEntry.findMany({
    where: { userId, status: 'ACTIVE', challenge: { status: 'PUBLISHED', startsAt: { lte: at }, endsAt: { gt: at } } },
  });
  let added = 0;
  for (const e of entries) {
    const r = await prisma.challengeCheckIn.createMany({ data: [{ entryId: e.id, day, source, note: note ?? null }], skipDuplicates: true });
    if (r.count) {
      added++;
      await prisma.challengeEntry.update({ where: { id: e.id }, data: { activeDays: await prisma.challengeCheckIn.count({ where: { entryId: e.id } }) } });
    }
  }
  return added;
}

export async function joinChallenge(userId: string, challengeId: string, showOnLeaderboard: boolean) {
  const c = await prisma.challenge.findUnique({ where: { id: challengeId } });
  if (!c || c.status !== 'PUBLISHED') throw notFound('Challenge not found');
  if (new Date() > c.joinBy) throw conflict('JOIN_CLOSED', 'Joining has closed for this challenge.');
  const entry = await prisma.challengeEntry.upsert({
    where: { challengeId_userId: { challengeId, userId } },
    create: { challengeId, userId, showOnLeaderboard },
    update: { status: 'ACTIVE', showOnLeaderboard },
  });
  await awardBadge(userId, `joined:${c.badgeCode}`, `Joined: ${c.title}`, c.id);
  return entry;
}

/** Close a finished challenge: grant rewards to finishers (once), mark the rest. Safe to run repeatedly. */
export async function finalizeChallenge(challengeId: string, actorId: string | null, now = new Date()) {
  const c = await prisma.challenge.findUnique({ where: { id: challengeId } });
  if (!c) throw notFound('Challenge not found');
  if (c.endsAt > now) throw conflict('NOT_ENDED', 'The challenge has not ended yet');
  const entries = await prisma.challengeEntry.findMany({ where: { challengeId, status: 'ACTIVE' } });
  let completed = 0;
  for (const e of entries) {
    if (e.activeDays >= c.activeDaysRequired) {
      // The override grants Premium through the normal entitlement engine, so it shows in billing and admin too.
      const override = await prisma.entitlementOverride.create({
        data: { userId: e.userId, reason: `Challenge reward: ${c.title}`, grantedById: actorId ?? c.createdById, expiresAt: new Date(now.getTime() + c.rewardPremiumDays * 86400000) },
      });
      await prisma.challengeEntry.update({ where: { id: e.id }, data: { status: 'COMPLETED', completedAt: now, rewardGrantedAt: now, rewardOverrideId: override.id } });
      await awardBadge(e.userId, c.badgeCode, `${c.title} finisher`, c.id);
      await notify(e.userId, { kind: 'CHALLENGE_COMPLETE', title: 'Challenge complete! 🎉', body: `You were active on ${e.activeDays} days. ${c.rewardPremiumDays} days of Premium have been added to your account.`, link: '/challenges' });
      completed++;
    } else {
      await prisma.challengeEntry.update({ where: { id: e.id }, data: { status: 'NOT_COMPLETED' } });
      await notify(e.userId, { kind: 'CHALLENGE_ENDED', title: `${c.title} has ended`, body: `You were active on ${e.activeDays} of the ${c.activeDaysRequired} days needed. Every active day counts — join the next one!`, link: '/challenges' });
    }
  }
  await prisma.challenge.update({ where: { id: c.id }, data: { status: 'COMPLETED', rewardsIssuedAt: now } });
  await audit('challenge.finalized', { kind: 'Challenge', id: c.id }, actorId, { completed, entries: entries.length });
  return { completed, entries: entries.length };
}

export async function finalizeDueChallenges(now = new Date()) {
  const due = await prisma.challenge.findMany({ where: { status: 'PUBLISHED', endsAt: { lte: now } }, select: { id: true } });
  for (const c of due) await finalizeChallenge(c.id, null, now);
  return due.length;
}
