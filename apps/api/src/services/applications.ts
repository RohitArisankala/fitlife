import crypto from 'node:crypto';
import { canTransition, type ApplicationActor, type ApplicationStatus } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest, conflict, notFound } from '../lib/http';

export interface TransitionInput {
  applicationId: string;
  to: ApplicationStatus;
  actor: ApplicationActor;
  actorId: string;
  note?: string;
  scheduledAt?: Date;
  assessment?: string;
  score?: number;
}

/** Applies a state-machine transition with the side effects and audit trail each step needs. */
export async function transitionApplication(input: TransitionInput) {
  const app = await prisma.trainerApplication.findUnique({
    where: { id: input.applicationId },
    include: { documents: true, interviews: { orderBy: { scheduledAt: 'desc' } } },
  });
  if (!app) throw notFound('Application not found');
  const from = app.status as ApplicationStatus;
  if (!canTransition(from, input.to, input.actor))
    throw conflict('INVALID_TRANSITION', `Cannot move application from ${from} to ${input.to}`);

  return prisma.$transaction(async (tx) => {
    const data: Record<string, unknown> = { status: input.to, statusReason: input.note ?? null };

    if (input.to === 'SUBMITTED') data.submittedAt = new Date();

    if (input.to === 'INTERVIEW_SCHEDULED') {
      if (!input.scheduledAt || input.scheduledAt.getTime() < Date.now())
        throw badRequest('Choose a future interview time');
      // Rescheduling cancels the previous slot.
      await tx.interview.updateMany({ where: { applicationId: app.id, status: 'SCHEDULED' }, data: { status: 'CANCELED' } });
      await tx.interview.create({
        data: {
          applicationId: app.id,
          reviewerId: input.actorId,
          scheduledAt: input.scheduledAt,
          // Room for the embedded in-app video SDK; no external meeting links.
          roomName: `interview_${app.id}_${crypto.randomBytes(6).toString('hex')}`,
        },
      });
    }

    if (input.to === 'INTERVIEW_COMPLETED') {
      const current = app.interviews.find((i) => i.status === 'SCHEDULED');
      if (!current) throw conflict('NO_INTERVIEW', 'No scheduled interview to complete');
      if (!input.assessment) throw badRequest('Record the interview assessment');
      await tx.interview.update({
        where: { id: current.id },
        data: { status: 'COMPLETED', assessment: input.assessment, score: input.score, reviewerId: input.actorId },
      });
    }

    if (input.to === 'APPROVED' && from === 'INTERVIEW_COMPLETED') {
      // Required checks: completed interview (enforced by state machine) and verified documents.
      if (!app.interviews.some((i) => i.status === 'COMPLETED')) throw conflict('INTERVIEW_REQUIRED', 'Interview not completed');
      if (app.documents.length === 0 || app.documents.some((d) => d.status !== 'VERIFIED'))
        throw conflict('DOCUMENTS_UNVERIFIED', 'All documents must be verified before approval');
    }

    if (['APPROVED', 'REJECTED'].includes(input.to)) {
      data.decidedAt = new Date();
      data.decidedById = input.actorId;
    }

    if (input.to === 'SUSPENDED' || input.to === 'DEACTIVATED') {
      // Suspended trainers cannot take new bookings; pending offers are withdrawn for reassignment.
      await tx.assignment.updateMany({
        where: { trainerId: app.userId, status: 'OFFERED' },
        data: { status: 'AWAITING_TRAINER', trainerId: null, offeredAt: null, respondBy: null },
      });
    }

    const updated = await tx.trainerApplication.update({ where: { id: app.id }, data });
    await tx.applicationStatusChange.create({
      data: { applicationId: app.id, fromStatus: from, toStatus: input.to, actorId: input.actorId, note: input.note },
    });
    await audit('trainer_application.transition', { kind: 'TrainerApplication', id: app.id }, input.actorId, { from, to: input.to }, tx);
    return updated;
  });
}
