import { Router } from 'express';
import { z } from 'zod';
import { checkPurchase, PRODUCTS, type AccountStatus, type ProductCode } from '@gym/shared';
import { prisma } from '../db';
import { env } from '../env';
import { me, requireAuth, safeEqual } from '../lib/auth';
import { badRequest, forbidden, notFound, parse, unauthorized } from '../lib/http';
import { cancelSubscription, createCheckout, processPaymentEvent } from '../services/billing';
import { getEntitlement } from '../services/entitlement';

export const billingRouter = Router();

/** Plans with a per-user purchase check, so the app can explain changes before purchase. */
billingRouter.get('/products', requireAuth, async (req, res) => {
  const u = me(req);
  const [ent, packages, cohorts, user] = await Promise.all([
    getEntitlement(u.id),
    prisma.package.findMany({ where: { active: true } }),
    prisma.cohort.findMany({
      where: { status: { in: ['OPEN', 'FULL'] }, startsAt: { gte: new Date() } },
      orderBy: { startsAt: 'asc' },
      include: { trainer: { include: { user: { select: { displayName: true } } } } },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: u.id } }),
  ]);
  res.json({
    entitlement: ent,
    products: packages.map((p) => {
      const def = PRODUCTS[p.code as ProductCode];
      return {
        code: p.code,
        name: p.name,
        pricePaise: p.pricePaise,
        durationDays: p.durationDays,
        kind: def.kind,
        description: def.description,
        assumptions: def.assumptions,
        purchase: checkPurchase(p.code as ProductCode, ent, user.status as AccountStatus),
      };
    }),
    cohorts: cohorts.map((c) => ({
      id: c.id,
      name: c.name,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      capacity: c.capacity,
      seatsLeft: Math.max(c.capacity - c.enrolledCount, 0),
      schedule: c.schedule,
      sessionMinutes: c.sessionMinutes,
      trainerName: c.trainer?.user.displayName ?? 'To be announced',
      status: c.status,
    })),
  });
});

billingRouter.post('/checkout', requireAuth, async (req, res) => {
  const key = req.header('idempotency-key');
  if (!key || key.length < 8 || key.length > 100) throw badRequest('Idempotency-Key header is required');
  const body = parse(
    z.object({
      productCode: z.enum(['PREMIUM_MONTHLY', 'PT_PACKAGE', 'GROUP_PACKAGE']),
      cohortId: z.string().optional(),
      preferences: z
        .object({
          language: z.string().max(20).optional(),
          timezone: z.string().max(64).optional(),
          speciality: z.string().max(40).optional(),
          preferredTimes: z.array(z.string().max(20)).max(10).optional(),
          notes: z.string().max(500).optional(),
        })
        .optional(),
    }),
    req.body,
  );
  const result = await createCheckout({ userId: me(req).id, idempotencyKey: key, ...body });
  res.status(result.replayed ? 200 : 201).json({
    ...result,
    // A real integration returns the store product id or provider checkout session here.
    payment: { provider: env.allowMockPayments ? 'MOCK' : 'PROVIDER', orderId: result.order.id, amountPaise: result.order.amountPaise },
  });
});

/** Development-only stand-in for the payment provider's hosted checkout. */
billingRouter.post('/mock/complete', requireAuth, async (req, res) => {
  if (!env.allowMockPayments) throw notFound();
  const body = parse(z.object({ orderId: z.string(), outcome: z.enum(['success', 'failure']) }), req.body);
  const order = await prisma.order.findUnique({ where: { id: body.orderId } });
  if (!order || order.userId !== me(req).id) throw notFound('Order not found');
  const result = await processPaymentEvent({
    eventId: `mock_${order.id}_${body.outcome}`,
    orderId: order.id,
    type: body.outcome === 'success' ? 'payment.captured' : 'payment.failed',
    amountPaise: order.amountPaise,
  });
  res.json({ ...result, entitlement: await getEntitlement(order.userId) });
});

billingRouter.post('/subscription/cancel', requireAuth, async (req, res) => {
  const sub = await cancelSubscription(me(req).id);
  res.json({ subscription: sub, message: `Premium stays active until ${sub.currentPeriodEnd.toDateString()}.` });
});

/** "Restore purchases": the server recomputes access from verified records. */
billingRouter.post('/restore', requireAuth, async (req, res) => {
  res.json({ entitlement: await getEntitlement(me(req).id) });
});

billingRouter.get('/history', requireAuth, async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { userId: me(req).id },
    orderBy: { createdAt: 'desc' },
    include: { package: { select: { name: true, code: true } }, payments: true },
  });
  res.json({
    orders: orders.map((o) => ({
      id: o.id,
      product: o.package.name,
      code: o.package.code,
      amountPaise: o.amountPaise,
      status: o.status,
      createdAt: o.createdAt,
      receipts: o.payments.filter((p) => p.receiptNumber).map((p) => ({ number: p.receiptNumber, amountPaise: p.amountPaise, at: p.createdAt })),
    })),
  });
});

/** Provider webhook. Authenticated by shared secret; idempotent by event id. */
export const webhookRouter = Router();
webhookRouter.post('/payments', async (req, res) => {
  const sig = req.header('x-webhook-secret');
  if (!sig) throw unauthorized();
  if (!safeEqual(sig, env.webhookSecret)) throw forbidden();
  const ev = parse(
    z.object({
      eventId: z.string().min(1),
      orderId: z.string(),
      type: z.enum(['payment.captured', 'payment.failed']),
      amountPaise: z.number().int(),
    }),
    req.body,
  );
  const result = await processPaymentEvent(ev);
  res.json({ received: true, duplicate: result.duplicate });
});
