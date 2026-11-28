import {
  computeEntitlement,
  type AccountStatus,
  type CoachingStatus,
  type Entitlement,
  type SubscriptionStatus,
} from '@gym/shared';
import { prisma, type Tx } from '../db';

/** Computes entitlement on the server from verified purchases, package dates, refunds and account status. */
export async function getEntitlement(userId: string, now = new Date(), tx: Tx = prisma): Promise<Entitlement> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      status: true,
      subscriptions: { select: { status: true, currentPeriodEnd: true } },
      coaching: { select: { kind: true, status: true, startsAt: true, endsAt: true } },
      overrides: { where: { revokedAt: null }, select: { expiresAt: true } },
    },
  });
  if (!user) return computeEntitlement({ now, accountStatus: 'DELETED', subscriptions: [], coaching: [] });
  return computeEntitlement({
    now,
    accountStatus: user.status as AccountStatus,
    subscriptions: user.subscriptions.map((s) => ({ ...s, status: s.status as SubscriptionStatus })),
    coaching: user.coaching.map((c) => ({
      ...c,
      kind: c.kind as 'PERSONAL' | 'GROUP',
      status: c.status as CoachingStatus,
    })),
    overrides: user.overrides,
  });
}
