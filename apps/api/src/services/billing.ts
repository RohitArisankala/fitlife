import { checkPurchase, PRODUCTS, shouldChargeRenewal, type AccountStatus, type ProductCode } from '@gym/shared';
import { prisma, type Tx } from '../db';
import { audit } from '../lib/audit';
import { addDays, badRequest, conflict, forbidden, json, notFound } from '../lib/http';
import { getEntitlement } from './entitlement';

export interface CheckoutInput {
  userId: string;
  productCode: ProductCode;
  idempotencyKey: string;
  cohortId?: string;
  preferences?: Record<string, unknown>;
  channel?: string;
}

/**
 * Atomic seat reservation: a single conditional UPDATE, so concurrent requests can never overbook.
 * Returns false when the cohort is full.
 */
export async function reserveCohortSeat(cohortId: string, tx: Tx = prisma): Promise<boolean> {
  const updated = await tx.$executeRaw`
    UPDATE "Cohort" SET "enrolledCount" = "enrolledCount" + 1
    WHERE "id" = ${cohortId} AND "enrolledCount" < "capacity" AND "status" = 'OPEN'`;
  if (updated === 1) {
    await tx.$executeRaw`UPDATE "Cohort" SET "status" = 'FULL' WHERE "id" = ${cohortId} AND "enrolledCount" >= "capacity"`;
    return true;
  }
  return false;
}

export async function releaseCohortSeat(cohortId: string, tx: Tx = prisma) {
  await tx.$executeRaw`
    UPDATE "Cohort" SET "enrolledCount" = GREATEST("enrolledCount" - 1, 0),
      "status" = CASE WHEN "status" = 'FULL' THEN 'OPEN' ELSE "status" END
    WHERE "id" = ${cohortId}`;
}

export async function createCheckout(input: CheckoutInput) {
  // Retries with the same key return the original order instead of creating a duplicate.
  const existing = await prisma.order.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (existing.userId !== input.userId) throw forbidden('Idempotency key already used');
    return { order: existing, replayed: true };
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: input.userId } });
  const pkg = await prisma.package.findUnique({ where: { code: input.productCode } });
  if (!pkg || !pkg.active) throw notFound('This plan is not available');

  const ent = await getEntitlement(input.userId);
  const check = checkPurchase(input.productCode, ent, user.status as AccountStatus);
  if (!check.allowed) throw conflict(check.reason ?? 'NOT_ALLOWED', check.notices[0] ?? 'Purchase not allowed');

  if (input.productCode === 'GROUP_PACKAGE') {
    if (!input.cohortId) throw badRequest('Choose a cohort');
    const cohortId = input.cohortId;
    const cohort = await prisma.cohort.findUnique({ where: { id: cohortId } });
    if (!cohort) throw notFound('Cohort not found');

    const prior = await prisma.enrollment.findUnique({ where: { cohortId_userId: { cohortId, userId: input.userId } } });
    if (prior && ['RESERVED', 'ACTIVE'].includes(prior.status)) throw conflict('ALREADY_ENROLLED', 'You already hold a place in this cohort');

    const reserved = await prisma.$transaction(async (tx) => {
      const seat = await reserveCohortSeat(cohortId, tx);
      if (!seat) return null;
      const order = await tx.order.create({
        data: {
          userId: input.userId,
          packageId: pkg.id,
          cohortId,
          amountPaise: pkg.pricePaise,
          idempotencyKey: input.idempotencyKey,
          channel: input.channel ?? 'MOCK',
        },
      });
      await tx.enrollment.upsert({
        where: { cohortId_userId: { cohortId, userId: input.userId } },
        create: { cohortId, userId: input.userId, status: 'RESERVED', orderId: order.id },
        update: { status: 'RESERVED', orderId: order.id },
      });
      return { order, replayed: false, notices: check.notices };
    });
    if (reserved) return reserved;
    // Full: record the waitlist entry outside the (empty) reservation transaction so it persists.
    await prisma.enrollment.upsert({
      where: { cohortId_userId: { cohortId, userId: input.userId } },
      create: { cohortId, userId: input.userId, status: 'WAITLISTED' },
      update: { status: 'WAITLISTED' },
    });
    throw conflict('COHORT_FULL', 'This cohort is full. You have been added to the waitlist.');
  }

  const order = await prisma.order.create({
    data: {
      userId: input.userId,
      packageId: pkg.id,
      amountPaise: pkg.pricePaise,
      idempotencyKey: input.idempotencyKey,
      channel: input.channel ?? 'MOCK',
      metadata: JSON.stringify({ preferences: input.preferences ?? {} }),
    },
  });
  return { order, replayed: false, notices: check.notices };
}

export interface PaymentEvent {
  eventId: string;
  orderId: string;
  type: 'payment.captured' | 'payment.failed';
  amountPaise: number;
}

/** Idempotent webhook processing: each provider event id is applied at most once. */
export async function processPaymentEvent(ev: PaymentEvent, now = new Date()) {
  const seen = await prisma.payment.findUnique({ where: { providerEventId: ev.eventId } });
  if (seen) return { duplicate: true, payment: seen };

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: ev.orderId }, include: { package: true } });
    if (!order) throw notFound('Order not found');
    if (order.status !== 'PENDING') {
      // Late or out-of-order event for a settled order: record nothing further.
      return { duplicate: true, payment: null };
    }

    if (ev.type === 'payment.failed') {
      const payment = await tx.payment.create({
        data: { orderId: order.id, providerEventId: ev.eventId, status: 'FAILED', amountPaise: ev.amountPaise },
      });
      await tx.order.update({ where: { id: order.id }, data: { status: 'FAILED' } });
      if (order.cohortId) {
        await tx.enrollment.updateMany({ where: { orderId: order.id }, data: { status: 'CANCELED' } });
        await releaseCohortSeat(order.cohortId, tx);
      }
      return { duplicate: false, payment };
    }

    if (ev.amountPaise !== order.amountPaise) throw badRequest('Amount mismatch');
    const receiptNumber = `RCPT-${now.getUTCFullYear()}-${order.id.slice(-8).toUpperCase()}`;
    const payment = await tx.payment.create({
      data: { orderId: order.id, providerEventId: ev.eventId, status: 'CAPTURED', amountPaise: ev.amountPaise, receiptNumber },
    });
    await tx.order.update({ where: { id: order.id }, data: { status: 'PAID' } });

    const product = PRODUCTS[order.package.code as ProductCode];
    if (product.kind === 'SUBSCRIPTION') {
      await tx.subscription.create({
        data: {
          userId: order.userId,
          orderId: order.id,
          status: 'ACTIVE',
          currentPeriodStart: now,
          currentPeriodEnd: addDays(now, order.package.durationDays),
        },
      });
    } else {
      let endsAt = addDays(now, order.package.durationDays);
      if (product.kind === 'GROUP' && order.cohortId) {
        const cohort = await tx.cohort.findUniqueOrThrow({ where: { id: order.cohortId } });
        endsAt = cohort.endsAt;
        await tx.enrollment.updateMany({ where: { orderId: order.id }, data: { status: 'ACTIVE' } });
      }
      const coaching = await tx.coachingPurchase.create({
        data: { userId: order.userId, orderId: order.id, kind: product.kind, status: 'ACTIVE', startsAt: now, endsAt },
      });
      if (product.kind === 'PERSONAL') {
        await tx.assignment.create({
          data: {
            memberId: order.userId,
            coachingId: coaching.id,
            preferences: JSON.stringify(json<{ preferences?: unknown }>(order.metadata, {}).preferences ?? {}),
          },
        });
      }
      // No duplicate billing: an existing ₹199 subscription stops renewing while coaching is active.
      const subs = await tx.subscription.updateMany({
        where: { userId: order.userId, status: 'ACTIVE', cancelAtPeriodEnd: false },
        data: { cancelAtPeriodEnd: true },
      });
      if (subs.count > 0)
        await audit('subscription.renewal_paused_by_coaching', { kind: 'User', id: order.userId }, null, {}, tx);
    }
    await audit('order.paid', { kind: 'Order', id: order.id }, order.userId, { code: order.package.code }, tx);
    return { duplicate: false, payment };
  });
}

export async function cancelSubscription(userId: string) {
  const sub = await prisma.subscription.findFirst({
    where: { userId, status: 'ACTIVE' },
    orderBy: { currentPeriodEnd: 'desc' },
  });
  if (!sub) throw notFound('No active subscription');
  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: { status: 'CANCELED', cancelAtPeriodEnd: true },
  });
  await audit('subscription.canceled', { kind: 'Subscription', id: sub.id }, userId);
  return updated;
}

/** Refund an order and update access immediately (finance only). */
export async function refundOrder(orderId: string, actorId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { subscription: true, coaching: true } });
    if (!order) throw notFound('Order not found');
    if (order.status !== 'PAID') throw conflict('NOT_REFUNDABLE', `Order is ${order.status.toLowerCase()}`);

    await tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED' } });
    await tx.payment.create({
      data: { orderId, providerEventId: `refund_${orderId}`, status: 'REFUNDED', amountPaise: -order.amountPaise },
    });
    if (order.subscription) await tx.subscription.update({ where: { id: order.subscription.id }, data: { status: 'REFUNDED' } });
    if (order.coaching) {
      await tx.coachingPurchase.update({ where: { id: order.coaching.id }, data: { status: 'REFUNDED' } });
      await tx.assignment.updateMany({ where: { coachingId: order.coaching.id }, data: { status: 'ENDED', endedAt: new Date() } });
      await tx.ledgerEntry.updateMany({
        where: { sourceRef: { startsWith: `order:${orderId}` }, status: { in: ['PENDING', 'ELIGIBLE', 'HELD'] } },
        data: { status: 'REVERSED' },
      });
    }
    if (order.cohortId) {
      const n = await tx.enrollment.updateMany({ where: { orderId, status: 'ACTIVE' }, data: { status: 'CANCELED' } });
      if (n.count > 0) await releaseCohortSeat(order.cohortId, tx);
    }
    await audit('order.refunded', { kind: 'Order', id: orderId }, actorId, { reason }, tx);
    return tx.order.findUniqueOrThrow({ where: { id: orderId } });
  });
}

/**
 * Lifecycle job: renews, expires and ends packages. Safe to run repeatedly (idempotent keys).
 * Runs on an interval in the server and can be triggered from the admin console.
 */
export async function runLifecycle(now = new Date()) {
  const result = { renewed: 0, expired: 0, pausedByCoaching: 0, coachingEnded: 0 };

  const due = await prisma.subscription.findMany({
    where: { status: { in: ['ACTIVE', 'CANCELED'] }, currentPeriodEnd: { lte: now } },
    include: { order: true },
  });
  for (const sub of due) {
    if (sub.status === 'CANCELED' || sub.cancelAtPeriodEnd) {
      const ent = await getEntitlement(sub.userId, now);
      const coached = ent.personalCoaching || ent.groupCoaching;
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'EXPIRED' } });
      if (coached && sub.status === 'ACTIVE') result.pausedByCoaching++;
      else result.expired++;
      continue;
    }
    const ent = await getEntitlement(sub.userId, now);
    if (!shouldChargeRenewal(ent)) {
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'EXPIRED' } });
      result.pausedByCoaching++;
      continue;
    }
    // Mock renewal charge. A real store/provider renewal arrives as a webhook with its own event id.
    const key = `renew_${sub.id}_${sub.currentPeriodEnd.toISOString()}`;
    const exists = await prisma.order.findUnique({ where: { idempotencyKey: key } });
    if (exists) continue;
    await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          userId: sub.userId,
          packageId: sub.order.packageId,
          amountPaise: sub.order.amountPaise,
          idempotencyKey: key,
          status: 'PAID',
          channel: sub.order.channel,
        },
      });
      await tx.payment.create({
        data: {
          orderId: order.id,
          providerEventId: key,
          status: 'CAPTURED',
          amountPaise: order.amountPaise,
          receiptNumber: `RCPT-${now.getUTCFullYear()}-${order.id.slice(-8).toUpperCase()}`,
        },
      });
      await tx.subscription.update({
        where: { id: sub.id },
        data: { currentPeriodStart: sub.currentPeriodEnd, currentPeriodEnd: addDays(sub.currentPeriodEnd, 30) },
      });
    });
    result.renewed++;
  }

  const ended = await prisma.coachingPurchase.findMany({ where: { status: 'ACTIVE', endsAt: { lte: now } } });
  for (const c of ended) {
    await prisma.$transaction([
      prisma.coachingPurchase.update({ where: { id: c.id }, data: { status: 'EXPIRED' } }),
      prisma.assignment.updateMany({
        where: { coachingId: c.id, status: { not: 'ENDED' } },
        data: { status: 'ENDED', endedAt: now },
      }),
      prisma.enrollment.updateMany({ where: { orderId: c.orderId, status: 'ACTIVE' }, data: { status: 'COMPLETED' } }),
    ]);
    result.coachingEnded++;
  }
  return result;
}
