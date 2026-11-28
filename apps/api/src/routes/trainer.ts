import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { allowedTransitions, assignmentBlockers, type ApplicationStatus } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth, requireRole } from '../lib/auth';
import { badRequest, conflict, forbidden, json, notFound, parse } from '../lib/http';
import { transitionApplication } from '../services/applications';

export const trainerRouter = Router();
trainerRouter.use(requireAuth, requireRole('TRAINER'));

async function loadApplication(userId: string) {
  const app = await prisma.trainerApplication.findUnique({
    where: { userId },
    include: {
      documents: { orderBy: { createdAt: 'desc' } },
      interviews: { orderBy: { scheduledAt: 'desc' } },
      history: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!app) throw notFound('No trainer application found');
  return app;
}

async function readiness(userId: string) {
  const [app, profile, slots] = await Promise.all([
    prisma.trainerApplication.findUnique({ where: { userId } }),
    prisma.trainerProfile.findUnique({ where: { userId } }),
    prisma.availability.count({ where: { trainerId: userId } }),
  ]);
  return {
    applicationStatus: (app?.status ?? 'REGISTERED') as ApplicationStatus,
    agreementAcceptedAt: profile?.agreementAcceptedAt ?? null,
    payoutVerifiedAt: profile?.payoutVerifiedAt ?? null,
    hasAvailability: slots > 0,
  };
}

async function requireApproved(userId: string) {
  const app = await prisma.trainerApplication.findUnique({ where: { userId } });
  if (app?.status !== 'APPROVED') throw forbidden('Available after your application is approved');
}

trainerRouter.get('/application', async (req, res) => {
  const u = me(req);
  const [app, profile, r] = await Promise.all([
    loadApplication(u.id),
    prisma.trainerProfile.findUnique({ where: { userId: u.id } }),
    readiness(u.id),
  ]);
  res.json({
    application: {
      id: app.id,
      status: app.status,
      statusReason: app.statusReason,
      submittedAt: app.submittedAt,
      documents: app.documents.map((d) => ({ id: d.id, kind: d.kind, fileName: d.fileName, status: d.status, createdAt: d.createdAt })),
      interviews: app.interviews.map((i) => ({ id: i.id, scheduledAt: i.scheduledAt, durationMin: i.durationMin, status: i.status })),
      history: app.history.map((h) => ({ from: h.fromStatus, to: h.toStatus, at: h.createdAt, note: h.note })),
      nextActions: allowedTransitions(app.status as ApplicationStatus, 'TRAINER'),
    },
    profile: profile && {
      ...profile,
      languages: json<string[]>(profile.languages, []),
      specialities: json<string[]>(profile.specialities, []),
      qualifications: json<string[]>(profile.qualifications, []),
    },
    onboardingBlockers: r.applicationStatus === 'APPROVED' ? assignmentBlockers(r) : [],
  });
});

const EDITABLE: ApplicationStatus[] = ['REGISTERED', 'DRAFT', 'CHANGES_REQUESTED', 'REJECTED', 'APPROVED'];

trainerRouter.put('/profile', async (req, res) => {
  const u = me(req);
  const body = parse(
    z.object({
      displayName: z.string().trim().min(2).max(60).optional(),
      bio: z.string().max(1000).optional(),
      photoUrl: z.url().optional(),
      location: z.string().max(120).optional(),
      languages: z.array(z.string().max(30)).max(10).optional(),
      specialities: z.array(z.string().max(40)).max(15).optional(),
      qualifications: z.array(z.string().max(120)).max(15).optional(),
      yearsExperience: z.number().int().min(0).max(60).optional(),
    }),
    req.body,
  );
  const app = await loadApplication(u.id);
  if (!EDITABLE.includes(app.status as ApplicationStatus))
    throw conflict('LOCKED', 'Your application is being reviewed. You can edit it if changes are requested.');

  const { displayName, languages, specialities, qualifications, ...rest } = body;
  if (displayName) await prisma.user.update({ where: { id: u.id }, data: { displayName } });
  const profile = await prisma.trainerProfile.update({
    where: { userId: u.id },
    data: {
      ...rest,
      ...(languages ? { languages: JSON.stringify(languages) } : {}),
      ...(specialities ? { specialities: JSON.stringify(specialities) } : {}),
      ...(qualifications ? { qualifications: JSON.stringify(qualifications) } : {}),
    },
  });
  if (app.status === 'REGISTERED' || app.status === 'REJECTED')
    await transitionApplication({ applicationId: app.id, to: 'DRAFT', actor: 'TRAINER', actorId: u.id });
  res.json({ profile });
});

/**
 * Registers a verification document. Production: return a short-lived signed upload URL for private
 * object storage; files are never public.
 */
trainerRouter.post('/documents', async (req, res) => {
  const u = me(req);
  const body = parse(
    z.object({ kind: z.enum(['CERTIFICATE', 'IDENTITY', 'OTHER']), fileName: z.string().min(1).max(200) }),
    req.body,
  );
  const app = await loadApplication(u.id);
  if (!['REGISTERED', 'DRAFT', 'CHANGES_REQUESTED'].includes(app.status))
    throw conflict('LOCKED', 'Documents can be added while your application is a draft or changes are requested');
  const storageKey = `private/trainer-docs/${app.id}/${crypto.randomUUID()}`;
  const doc = await prisma.verificationDocument.create({ data: { applicationId: app.id, ...body, storageKey } });
  res.status(201).json({
    document: { id: doc.id, kind: doc.kind, fileName: doc.fileName, status: doc.status },
    upload: { method: 'PUT', url: `/uploads/${encodeURIComponent(storageKey)}`, expiresInSec: 600 },
  });
});

trainerRouter.post('/application/submit', async (req, res) => {
  const u = me(req);
  const [app, profile, user] = await Promise.all([
    loadApplication(u.id),
    prisma.trainerProfile.findUniqueOrThrow({ where: { userId: u.id } }),
    prisma.user.findUniqueOrThrow({ where: { id: u.id } }),
  ]);
  const missing: string[] = [];
  if (!user.displayName) missing.push('name');
  if (!profile.location) missing.push('location');
  if (json<string[]>(profile.languages, []).length === 0) missing.push('languages');
  if (json<string[]>(profile.specialities, []).length === 0) missing.push('specialities');
  if (profile.yearsExperience === null) missing.push('experience');
  if (!app.documents.some((d) => d.kind === 'CERTIFICATE')) missing.push('a certificate');
  if (!app.documents.some((d) => d.kind === 'IDENTITY')) missing.push('identity evidence');
  if (missing.length) throw badRequest(`Please add: ${missing.join(', ')}`, { missing });

  const updated = await transitionApplication({ applicationId: app.id, to: 'SUBMITTED', actor: 'TRAINER', actorId: u.id });
  res.json({
    application: updated,
    message: 'Application submitted. Our team will review it and invite you to an in-app interview.',
  });
});

/** Post-approval onboarding gates (PRD §07). */
trainerRouter.post('/onboarding/agreement', async (req, res) => {
  const u = me(req);
  await requireApproved(u.id);
  parse(z.object({ accept: z.literal(true) }), req.body);
  await prisma.trainerProfile.update({ where: { userId: u.id }, data: { agreementAcceptedAt: new Date() } });
  await audit('trainer.agreement_accepted', { kind: 'TrainerProfile', id: u.id }, u.id);
  res.json({ blockers: assignmentBlockers(await readiness(u.id)) });
});

/**
 * Payout verification. Raw bank/UPI details go straight to the payout provider's tokenisation flow;
 * this API stores only the verified flag, never account numbers.
 */
trainerRouter.post('/onboarding/payout', async (req, res) => {
  const u = me(req);
  await requireApproved(u.id);
  parse(z.object({ providerToken: z.string().min(6).max(200) }), req.body);
  await prisma.trainerProfile.update({ where: { userId: u.id }, data: { payoutVerifiedAt: new Date() } });
  await audit('trainer.payout_verified', { kind: 'TrainerProfile', id: u.id }, u.id);
  res.json({ blockers: assignmentBlockers(await readiness(u.id)) });
});

trainerRouter.put('/availability', async (req, res) => {
  const u = me(req);
  await requireApproved(u.id);
  const { slots } = parse(
    z.object({
      slots: z
        .array(
          z
            .object({
              weekday: z.number().int().min(0).max(6),
              startMin: z.number().int().min(0).max(1439),
              endMin: z.number().int().min(1).max(1440),
              capacity: z.number().int().min(1).max(10).default(1),
            })
            .refine((s) => s.endMin > s.startMin, 'End must be after start'),
        )
        .max(50),
    }),
    req.body,
  );
  // Prevent overlapping windows on the same day.
  for (const a of slots)
    for (const b of slots)
      if (a !== b && a.weekday === b.weekday && a.startMin < b.endMin && b.startMin < a.endMin)
        throw badRequest('Availability windows overlap');
  await prisma.$transaction([
    prisma.availability.deleteMany({ where: { trainerId: u.id } }),
    prisma.availability.createMany({ data: slots.map((s) => ({ ...s, trainerId: u.id })) }),
  ]);
  res.json({ slots, blockers: assignmentBlockers(await readiness(u.id)) });
});

trainerRouter.get('/dashboard', async (req, res) => {
  const u = me(req);
  const r = await readiness(u.id);
  if (r.applicationStatus !== 'APPROVED') {
    res.json({ approved: false, applicationStatus: r.applicationStatus });
    return;
  }
  const [pending, active, cohorts, ledger] = await Promise.all([
    prisma.assignment.count({ where: { trainerId: u.id, status: 'OFFERED' } }),
    prisma.assignment.count({ where: { trainerId: u.id, status: 'ACCEPTED' } }),
    prisma.cohort.findMany({ where: { trainerId: u.id, status: { in: ['OPEN', 'FULL', 'RUNNING'] } } }),
    prisma.ledgerEntry.groupBy({ by: ['status'], where: { trainerId: u.id }, _sum: { netPaise: true } }),
  ]);
  res.json({
    approved: true,
    blockers: assignmentBlockers(r),
    pendingAssignments: pending,
    activeMembers: active,
    cohorts: cohorts.map((c) => ({ id: c.id, name: c.name, enrolled: c.enrolledCount, capacity: c.capacity, startsAt: c.startsAt })),
    earnings: Object.fromEntries(ledger.map((l) => [l.status, l._sum.netPaise ?? 0])),
  });
});

trainerRouter.get('/assignments', async (req, res) => {
  const u = me(req);
  await requireApproved(u.id);
  const rows = await prisma.assignment.findMany({
    where: { trainerId: u.id, status: { in: ['OFFERED', 'ACCEPTED'] } },
    include: { member: { select: { displayName: true } }, coaching: { select: { startsAt: true, endsAt: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({
    assignments: rows.map((a) => ({
      id: a.id,
      status: a.status,
      respondBy: a.respondBy,
      startsAt: a.coaching.startsAt,
      endsAt: a.coaching.endsAt,
      // Only necessary information before acceptance; consented details after.
      member: a.status === 'ACCEPTED' ? { displayName: a.member.displayName } : { displayName: a.member.displayName?.split(' ')[0] ?? 'Member' },
      preferences: json<Record<string, unknown>>(a.preferences, {}),
    })),
  });
});

trainerRouter.post('/assignments/:id/:decision', async (req, res) => {
  const u = me(req);
  await requireApproved(u.id);
  const decision = parse(z.enum(['accept', 'decline']), req.params.decision);
  const a = await prisma.assignment.findUnique({ where: { id: String(req.params.id) } });
  if (!a || a.trainerId !== u.id) throw notFound('Assignment not found');
  if (a.status !== 'OFFERED') throw conflict('NOT_OFFERED', 'This assignment is no longer awaiting your response');
  if (a.respondBy && a.respondBy < new Date()) throw conflict('EXPIRED', 'The response window has passed');

  const updated = await prisma.assignment.update({
    where: { id: a.id },
    data:
      decision === 'accept'
        ? { status: 'ACCEPTED', acceptedAt: new Date() }
        : { status: 'AWAITING_TRAINER', trainerId: null, offeredAt: null, respondBy: null },
  });
  await audit(`assignment.${decision}ed`, { kind: 'Assignment', id: a.id }, u.id);
  res.json({ assignment: updated });
});
