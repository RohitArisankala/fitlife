import { prisma } from '../db';

/**
 * Operations analytics (PRD §10): activation, conversion, renewal, churn, workouts, content
 * engagement, coach utilisation, attendance, refunds, trainer funnel, payout failures, support
 * resolution and safety reports. Aggregates only — no personal data leaves this function.
 */
export async function analytics(days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000);
  const prev = new Date(since.getTime() - days * 86400000);
  const members = { roles: { contains: 'MEMBER' }, status: { not: 'DELETED' } };

  const [
    signups, onboarded, activatedIds, payingUsers, allMembers, paidOrders, subsDue, subsRenewed, subsEnded, workouts, workoutsPrev,
    topWorkouts, views, trainerLoad, sessions, refunds, apps, payouts, cases, reports, aiEvents, contactBlocks, posts, messages, challengeEntries,
  ] = await Promise.all([
    prisma.user.count({ where: { ...members, createdAt: { gte: since } } }),
    prisma.memberProfile.count({ where: { onboardingCompletedAt: { gte: since } } }),
    // Activation: new members who completed a workout within 7 days of signing up.
    prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(DISTINCT u.id) AS n FROM app."User" u JOIN app."WorkoutLog" w ON w."userId" = u.id
      WHERE u."createdAt" >= ${since} AND w."completedAt" <= u."createdAt" + interval '7 days'`,
    prisma.order.findMany({ where: { status: 'PAID' }, distinct: ['userId'], select: { userId: true } }),
    prisma.user.count({ where: members }),
    prisma.order.groupBy({ by: ['packageId'], where: { status: 'PAID', createdAt: { gte: since } }, _count: true, _sum: { amountPaise: true } }),
    prisma.subscription.count({ where: { currentPeriodStart: { gte: since } } }),
    prisma.order.count({ where: { idempotencyKey: { startsWith: 'renew_' }, createdAt: { gte: since } } }),
    prisma.subscription.count({ where: { status: { in: ['EXPIRED', 'CANCELED'] }, updatedAt: { gte: since } } }),
    prisma.workoutLog.count({ where: { completedAt: { gte: since } } }),
    prisma.workoutLog.count({ where: { completedAt: { gte: prev, lt: since } } }),
    prisma.workoutLog.groupBy({ by: ['workoutId'], where: { completedAt: { gte: since } }, _count: true, orderBy: { _count: { workoutId: 'desc' } }, take: 8 }),
    prisma.appEvent.groupBy({ by: ['name'], where: { createdAt: { gte: since }, name: { in: ['workout.view', 'post.view'] } }, _count: true }),
    prisma.trainerProfile.findMany({ where: { user: { application: { status: 'APPROVED' } } }, select: { maxActiveClients: true, _count: { select: { assignments: { where: { status: 'ACCEPTED' } } } } } }),
    prisma.session.groupBy({ by: ['status'], where: { startsAt: { gte: since, lte: now } }, _count: true }),
    prisma.order.aggregate({ where: { status: 'REFUNDED', updatedAt: { gte: since } }, _count: true, _sum: { amountPaise: true } }),
    prisma.trainerApplication.groupBy({ by: ['status'], _count: true }),
    prisma.payout.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true }),
    prisma.supportCase.findMany({ where: { createdAt: { gte: since } }, select: { status: true, createdAt: true, resolvedAt: true } }),
    prisma.report.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true }),
    prisma.aiPolicyEvent.count({ where: { createdAt: { gte: since }, kind: { in: ['INPUT_ESCALATED', 'OUTPUT_FILTERED'] } } }),
    prisma.appEvent.count({ where: { createdAt: { gte: since }, name: 'safety.contact_blocked' } }),
    prisma.post.count({ where: { createdAt: { gte: since }, status: { not: 'REMOVED' } } }),
    prisma.message.count({ where: { createdAt: { gte: since } } }),
    prisma.challengeEntry.groupBy({ by: ['status'], _count: true }),
  ]);

  const titles = new Map((await prisma.workout.findMany({ where: { id: { in: topWorkouts.map((t) => t.workoutId) } }, select: { id: true, title: true } })).map((w) => [w.id, w.title]));
  const packages = new Map((await prisma.package.findMany({ select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const byStatus = <T extends { _count: number }>(rows: Array<T & { status: string }>) => Object.fromEntries(rows.map((r) => [r.status, r._count]));
  const sessionStats = byStatus(sessions);
  const heldSessions = (sessionStats.COMPLETED ?? 0) + (sessionStats.MEMBER_NO_SHOW ?? 0) + (sessionStats.TRAINER_NO_SHOW ?? 0);
  const capacity = trainerLoad.reduce((s, t) => s + t.maxActiveClients, 0);
  const active = trainerLoad.reduce((s, t) => s + t._count.assignments, 0);
  const appStats = byStatus(apps);
  const reached = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'APPROVED', 'SUSPENDED', 'DEACTIVATED'].reduce((s, k) => s + (appStats[k] ?? 0), 0);
  const submitted = reached + (appStats.SUBMITTED ?? 0) + (appStats.UNDER_REVIEW ?? 0) + (appStats.REJECTED ?? 0) + (appStats.CHANGES_REQUESTED ?? 0);
  const resolved = cases.filter((c) => c.resolvedAt);
  const resolutionHours = resolved.length ? resolved.reduce((s, c) => s + (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 3600000, 0) / resolved.length : null;
  const payoutStats = byStatus(payouts);
  const ratio = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

  return {
    days,
    growth: {
      signups,
      onboarded,
      activated: Number(activatedIds[0]?.n ?? 0),
      activationRate: ratio(Number(activatedIds[0]?.n ?? 0), signups),
      payingMembers: payingUsers.length,
      freeToPaidRate: ratio(payingUsers.length, allMembers),
      totalMembers: allMembers,
    },
    revenue: paidOrders.map((o) => ({ product: packages.get(o.packageId) ?? 'Other', orders: o._count, amountPaise: o._sum.amountPaise ?? 0 })),
    retention: { renewals: subsRenewed, renewalRate: ratio(subsRenewed, subsRenewed + subsEnded), ended: subsEnded, newSubscriptions: subsDue },
    engagement: {
      workouts, workoutsChange: ratio(workouts - workoutsPrev, workoutsPrev),
      topWorkouts: topWorkouts.map((t) => ({ title: titles.get(t.workoutId) ?? 'Workout', completions: t._count })),
      workoutViews: views.find((v) => v.name === 'workout.view')?._count ?? 0,
      postViews: views.find((v) => v.name === 'post.view')?._count ?? 0,
      posts, messages,
      challenges: byStatus(challengeEntries),
    },
    coaching: {
      trainers: trainerLoad.length, activeClients: active, capacity, utilisation: ratio(active, capacity),
      sessions: sessionStats, attendanceRate: ratio(sessionStats.COMPLETED ?? 0, heldSessions), trainerNoShows: sessionStats.TRAINER_NO_SHOW ?? 0,
    },
    finance: { refunds: refunds._count, refundedPaise: refunds._sum.amountPaise ?? 0, payouts: payoutStats, payoutFailures: payoutStats.FAILED ?? 0 },
    trainerFunnel: { submitted, reachedInterview: reached, approved: appStats.APPROVED ?? 0, applicationToInterview: ratio(reached, submitted), interviewToApproval: ratio(appStats.APPROVED ?? 0, reached) },
    support: { opened: cases.length, resolved: resolved.length, avgResolutionHours: resolutionHours && Math.round(resolutionHours * 10) / 10 },
    safety: { reports: byStatus(reports), aiEscalations: aiEvents, contactDetailsBlocked: contactBlocks },
  };
}
