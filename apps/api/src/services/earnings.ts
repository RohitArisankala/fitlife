import crypto from 'node:crypto';
import { EARNINGS, PRODUCTS, PT_RULES } from '@gym/shared';
import { prisma } from '../db';
import { env } from '../env';
import { audit } from '../lib/audit';
import { addDays, conflict, forbidden, notFound } from '../lib/http';
import { notify } from './notify';

/**
 * Trainer earnings ledger and payouts (PRD §08, §10).
 *
 * The earning RULE is an open business decision. It lives only in `earningsFor` below. Everything
 * else — ledger states, holds, refunds, payout runs, approvals, retries — works with any rule.
 * EARNINGS_POLICY=PER_SESSION (provisional default) or NONE.
 */

const DEFAULT_COMMISSION_BPS = 2000;

export async function commissionBps(packageCode: string, at = new Date()) {
  const c = await prisma.commission.findFirst({ where: { packageCode, effectiveFrom: { lte: at } }, orderBy: { effectiveFrom: 'desc' } });
  return c?.rateBps ?? DEFAULT_COMMISSION_BPS;
}

type Accrual = { trainerId: string; orderId: string; sourceRef: string; grossPaise: number; packageCode: string; description: string };

/** THE EARNING RULE (provisional). Returns one accrual per paying member for a finished session. */
async function earningsFor(sessionId: string): Promise<Accrual[]> {
  if (env.earningsPolicy === 'NONE') return [];
  const s = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      assignment: { include: { coaching: { include: { order: { include: { package: true } } } } } },
      cohort: { include: { enrollments: { where: { status: { in: ['ACTIVE', 'COMPLETED'] }, orderId: { not: null } } }, sessions: { where: { status: { not: 'CANCELED' } }, select: { id: true } } } },
    },
  });
  if (!s) return [];
  const label = s.startsAt.toISOString().slice(0, 10);
  if (s.kind === 'PT') {
    const order = s.assignment?.coaching.order;
    if (!order || order.status !== 'PAID') return [];
    // Package price spread over the sessions the package allows (4 a week for its length).
    const expected = PT_RULES.sessionsPerWeek * Math.ceil(order.package.durationDays / 7);
    return [{ trainerId: s.trainerId, orderId: order.id, sourceRef: `order:${order.id}:session:${s.id}`, grossPaise: Math.round(order.amountPaise / expected), packageCode: order.package.code, description: `Personal session ${label}` }];
  }
  if (s.kind === 'GROUP' && s.cohort) {
    const expected = Math.max(s.cohort.sessions.length, 1);
    const orders = await prisma.order.findMany({ where: { id: { in: s.cohort.enrollments.map((e) => e.orderId!) }, status: 'PAID' } });
    return orders.map((o) => ({
      trainerId: s.trainerId,
      orderId: o.id,
      sourceRef: `order:${o.id}:session:${s.id}`,
      grossPaise: Math.round(o.amountPaise / expected),
      packageCode: PRODUCTS.GROUP_PACKAGE.code,
      description: `Group session ${label} (${s.cohort!.name})`,
    }));
  }
  return [];
}

/** Record earnings for a finished session. The unique sourceRef makes this safe to call repeatedly. */
export async function accrueForSession(sessionId: string) {
  const accruals = await earningsFor(sessionId);
  const openCase = await prisma.supportCase.findFirst({ where: { sessionId, status: { not: 'RESOLVED' } }, select: { id: true } });
  for (const a of accruals) {
    const bps = await commissionBps(a.packageCode);
    const commission = Math.round((a.grossPaise * bps) / 10000);
    await prisma.ledgerEntry.upsert({
      where: { sourceRef: a.sourceRef },
      create: {
        trainerId: a.trainerId, sourceRef: a.sourceRef, kind: 'SESSION', description: a.description, sessionId, orderId: a.orderId,
        grossPaise: a.grossPaise, commissionPaise: commission, netPaise: a.grossPaise - commission,
        status: openCase ? 'HELD' : 'PENDING', heldReason: openCase ? 'Open support case on this session' : null,
        eligibleAt: addDays(new Date(), EARNINGS.eligibleAfterDays),
      },
      update: {},
    });
  }
  return accruals.length;
}

/** PENDING → ELIGIBLE once the refund/dispute window has passed. */
export async function promoteEligible(now = new Date()) {
  const r = await prisma.ledgerEntry.updateMany({ where: { status: 'PENDING', eligibleAt: { lte: now } }, data: { status: 'ELIGIBLE' } });
  return r.count;
}

/** Hold or release entries while a dispute or complaint is open. */
export async function holdEntries(where: { sessionId?: string; id?: string }, reason: string) {
  return prisma.ledgerEntry.updateMany({ where: { ...where, status: { in: ['PENDING', 'ELIGIBLE'] }, payoutId: null }, data: { status: 'HELD', heldReason: reason } });
}
export async function releaseEntries(where: { sessionId?: string; id?: string }, now = new Date()) {
  const rows = await prisma.ledgerEntry.findMany({ where: { ...where, status: 'HELD' } });
  for (const r of rows) {
    await prisma.ledgerEntry.update({ where: { id: r.id }, data: { status: r.eligibleAt && r.eligibleAt <= now ? 'ELIGIBLE' : 'PENDING', heldReason: null } });
  }
  return rows.length;
}

/** Manual adjustment from a resolved case (positive or negative), clearly labelled on the statement. */
export async function addAdjustment(input: { trainerId: string; amountPaise: number; reason: string; caseId: string; actorId: string }) {
  const entry = await prisma.ledgerEntry.upsert({
    where: { sourceRef: `adjustment:${input.caseId}` },
    create: {
      trainerId: input.trainerId, sourceRef: `adjustment:${input.caseId}`, kind: 'ADJUSTMENT', description: input.reason.slice(0, 200),
      grossPaise: 0, commissionPaise: 0, adjustmentPaise: input.amountPaise, netPaise: input.amountPaise, status: 'ELIGIBLE', eligibleAt: new Date(),
    },
    update: {},
  });
  await audit('ledger.adjustment', { kind: 'LedgerEntry', id: entry.id }, input.actorId, { amountPaise: input.amountPaise, caseId: input.caseId });
  return entry;
}

// ───────── Payouts ─────────

/**
 * Prepare a payout run: one DRAFT payout per eligible trainer with a verified payout account.
 * The idempotency key is derived from the exact entries, so re-running never creates a second payout.
 */
export async function preparePayoutRun(actorId: string) {
  const runId = `run_${new Date().toISOString().slice(0, 10)}_${crypto.randomBytes(3).toString('hex')}`;
  const groups = await prisma.ledgerEntry.groupBy({ by: ['trainerId'], where: { status: 'ELIGIBLE', payoutId: null }, _sum: { netPaise: true } });
  const created: string[] = [];
  const skipped: Array<{ trainerId: string; reason: string }> = [];
  for (const g of groups) {
    const [account, app, entries] = await Promise.all([
      prisma.payoutAccount.findUnique({ where: { trainerId: g.trainerId } }),
      prisma.trainerApplication.findUnique({ where: { userId: g.trainerId }, select: { status: true } }),
      prisma.ledgerEntry.findMany({ where: { trainerId: g.trainerId, status: 'ELIGIBLE', payoutId: null }, select: { id: true, netPaise: true }, orderBy: { id: 'asc' } }),
    ]);
    const amount = entries.reduce((s, e) => s + e.netPaise, 0);
    if (!account) { skipped.push({ trainerId: g.trainerId, reason: 'No verified payout account' }); continue; }
    if (app?.status !== 'APPROVED') { skipped.push({ trainerId: g.trainerId, reason: `Trainer is ${app?.status.toLowerCase() ?? 'not approved'}` }); continue; }
    if (amount <= 0) { skipped.push({ trainerId: g.trainerId, reason: 'Nothing to pay after adjustments' }); continue; }
    const key = `payout:${g.trainerId}:${crypto.createHash('sha256').update(entries.map((e) => e.id).join(',')).digest('hex').slice(0, 24)}`;
    const payout = await prisma.$transaction(async (tx) => {
      const existing = await tx.payout.findUnique({ where: { idempotencyKey: key } });
      if (existing) return existing;
      const p = await tx.payout.create({ data: { trainerId: g.trainerId, amountPaise: amount, idempotencyKey: key, status: 'DRAFT', runId, preparedById: actorId } });
      await tx.ledgerEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) }, payoutId: null, status: 'ELIGIBLE' }, data: { payoutId: p.id } });
      return p;
    });
    created.push(payout.id);
  }
  await audit('payout.run_prepared', { kind: 'PayoutRun', id: runId }, actorId, { payouts: created.length, skipped: skipped.length });
  return { runId, payouts: created.length, skipped };
}

/** Finance approval. With separation of duties, the approver cannot be the person who prepared it. */
export async function approvePayout(payoutId: string, actorId: string) {
  const p = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!p) throw notFound('Payout not found');
  if (p.status !== 'DRAFT') throw conflict('NOT_DRAFT', `Payout is ${p.status.toLowerCase()}`);
  if (EARNINGS.separateApprover && p.preparedById === actorId) throw forbidden('A different finance user must approve a payout run they did not prepare');
  const updated = await prisma.payout.update({ where: { id: p.id }, data: { status: 'APPROVED', approvedById: actorId, approvedAt: new Date() } });
  await audit('payout.approved', { kind: 'Payout', id: p.id }, actorId, { amountPaise: p.amountPaise });
  return updated;
}

/** Cancel a draft: its entries return to the eligible pool. */
export async function cancelDraftPayout(payoutId: string, actorId: string) {
  const p = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!p) throw notFound('Payout not found');
  if (p.status !== 'DRAFT') throw conflict('NOT_DRAFT', 'Only draft payouts can be cancelled');
  await prisma.$transaction([prisma.ledgerEntry.updateMany({ where: { payoutId: p.id }, data: { payoutId: null } }), prisma.payout.delete({ where: { id: p.id } })]);
  await audit('payout.draft_canceled', { kind: 'Payout', id: p.id }, actorId);
}

/**
 * Send an approved (or failed) payout through the provider. Simulated: a real provider (RazorpayX)
 * receives the same idempotency key, so a retry can never pay twice. `simulateFailure` lets
 * operations test the failure and retry path.
 */
export async function sendPayout(payoutId: string, actorId: string, opts: { simulateFailure?: boolean } = {}) {
  const claimed = await prisma.payout.updateMany({ where: { id: payoutId, status: { in: ['APPROVED', 'FAILED'] } }, data: { status: 'PROCESSING', attempts: { increment: 1 } } });
  const p = await prisma.payout.findUnique({ where: { id: payoutId }, include: { trainer: { include: { payoutAccount: true } } } });
  if (!p) throw notFound('Payout not found');
  if (claimed.count === 0) {
    if (p.status === 'PAID') return p; // retry after success: no second transfer
    throw conflict('NOT_SENDABLE', `Payout is ${p.status.toLowerCase()}`);
  }
  const fail = opts.simulateFailure || !p.trainer.payoutAccount;
  if (fail) {
    const reason = p.trainer.payoutAccount ? 'Simulated bank rejection' : 'Payout account missing';
    const r = await prisma.$transaction(async (tx) => {
      await tx.ledgerEntry.updateMany({ where: { payoutId: p.id }, data: { status: 'FAILED' } });
      return tx.payout.update({ where: { id: p.id }, data: { status: 'FAILED', failureReason: reason } });
    });
    await audit('payout.failed', { kind: 'Payout', id: p.id }, actorId, { attempt: r.attempts });
    await notify(p.trainerId, { kind: 'PAYOUT_FAILED', title: 'Payout could not be sent', body: 'Your payout failed. Our finance team will retry; check your payout details in Earnings.', link: '/earnings' });
    return r;
  }
  const r = await prisma.$transaction(async (tx) => {
    await tx.ledgerEntry.updateMany({ where: { payoutId: p.id }, data: { status: 'PAID' } });
    return tx.payout.update({ where: { id: p.id }, data: { status: 'PAID', paidAt: new Date(), failureReason: null, providerRef: `sim_${p.idempotencyKey.slice(-16)}` } });
  });
  await audit('payout.paid', { kind: 'Payout', id: p.id }, actorId, { amountPaise: p.amountPaise });
  await notify(p.trainerId, { kind: 'PAYOUT_PAID', title: 'Payout sent', body: `₹${(p.amountPaise / 100).toLocaleString('en-IN')} is on its way to ${p.trainer.payoutAccount!.maskedLabel}.`, link: '/earnings' });
  return r;
}

/** Trainer statement: totals by status and recent entries. */
export async function statementFor(trainerId: string) {
  const [byStatus, entries, payouts, account] = await Promise.all([
    prisma.ledgerEntry.groupBy({ by: ['status'], where: { trainerId }, _sum: { grossPaise: true, commissionPaise: true, adjustmentPaise: true, taxPaise: true, netPaise: true } }),
    prisma.ledgerEntry.findMany({ where: { trainerId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.payout.findMany({ where: { trainerId, status: { not: 'DRAFT' } }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.payoutAccount.findUnique({ where: { trainerId }, select: { method: true, maskedLabel: true, verifiedAt: true } }),
  ]);
  const sum = (k: 'grossPaise' | 'commissionPaise' | 'adjustmentPaise' | 'taxPaise' | 'netPaise', statuses?: string[]) =>
    byStatus.filter((b) => !statuses || statuses.includes(b.status)).reduce((s, b) => s + (b._sum[k] ?? 0), 0);
  const live = ['PENDING', 'ELIGIBLE', 'HELD', 'PAID', 'FAILED'];
  return {
    policy: env.earningsPolicy,
    policyNote: 'How trainers earn is still being finalised. Amounts shown use the provisional per-session rule and may be recalculated.',
    totals: {
      gross: sum('grossPaise', live), commission: sum('commissionPaise', live), adjustments: sum('adjustmentPaise', live), tax: sum('taxPaise', live), net: sum('netPaise', live),
      pending: sum('netPaise', ['PENDING']), eligible: sum('netPaise', ['ELIGIBLE']), held: sum('netPaise', ['HELD']), paid: sum('netPaise', ['PAID']), failed: sum('netPaise', ['FAILED']),
    },
    entries: entries.map((e) => ({ id: e.id, kind: e.kind, description: e.description, grossPaise: e.grossPaise, commissionPaise: e.commissionPaise, adjustmentPaise: e.adjustmentPaise, taxPaise: e.taxPaise, netPaise: e.netPaise, status: e.status, eligibleAt: e.eligibleAt, heldReason: e.heldReason, createdAt: e.createdAt })),
    payouts: payouts.map((p) => ({ id: p.id, amountPaise: p.amountPaise, status: p.status === 'APPROVED' || p.status === 'PROCESSING' ? 'PROCESSING' : p.status, paidAt: p.paidAt, failureReason: p.failureReason, createdAt: p.createdAt })),
    account,
  };
}
