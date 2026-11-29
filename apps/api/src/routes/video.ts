import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '@gym/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { me, requireAuth } from '../lib/auth';
import { conflict, notFound, parse } from '../lib/http';
import { sessionAccess } from '../services/coaching';
import { firstName, roomToken, videoConfigured } from '../services/video';

/**
 * Room tokens (PRD §09: "authorized room tokens"). Every join is checked here: the right person,
 * the right time window, and still assigned. Nobody receives LiveKit credentials or room names
 * they are not entitled to.
 */
export const videoRouter = Router();
videoRouter.use(requireAuth);

videoRouter.get('/status', (_req, res) => {
  res.json({ configured: videoConfigured() });
});

videoRouter.post('/token', async (req, res) => {
  const body = parse(z.object({ kind: z.enum(['session', 'interview']), id: z.string().min(1) }), req.body);
  const u = me(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { displayName: true } });

  if (body.kind === 'session') {
    const { session, role } = await sessionAccess(body.id, u.id);
    const token = await roomToken({ room: session.roomName, identity: u.id, name: firstName(user.displayName, role === 'trainer' ? 'Coach' : 'Member'), host: role === 'trainer', metadata: { kind: session.kind } });
    const now = new Date();
    if (role === 'trainer') {
      await prisma.session.updateMany({ where: { id: session.id, trainerJoinedAt: null }, data: { trainerJoinedAt: now } });
      if (session.status === 'SCHEDULED' && session.startsAt.getTime() - now.getTime() <= 5 * 60000) {
        await prisma.session.update({ where: { id: session.id }, data: { status: 'LIVE', startedAt: session.startedAt ?? now } });
      }
    } else {
      // Joining records attendance; the trainer can still correct it.
      const late = now.getTime() - session.startsAt.getTime() > 10 * 60000;
      await prisma.attendance.upsert({
        where: { sessionId_userId: { sessionId: session.id, userId: u.id } },
        create: { sessionId: session.id, userId: u.id, status: late ? 'LATE' : 'JOINED', joinedAt: now },
        update: {},
      });
    }
    res.json({ ...token, role, session: { id: session.id, kind: session.kind, startsAt: session.startsAt, durationMin: session.durationMin } });
    return;
  }

  // Interviews: the applicant and authorised platform reviewers only (PRD §07).
  const interview = await prisma.interview.findUnique({ where: { id: body.id }, include: { application: { select: { userId: true, status: true } } } });
  if (!interview) throw notFound('Interview not found');
  const isApplicant = interview.application.userId === u.id;
  const isReviewer = hasPermission(u.roles, 'trainers.review');
  if (!isApplicant && !isReviewer) throw notFound('Interview not found');
  if (interview.status !== 'SCHEDULED') throw conflict('INTERVIEW_CLOSED', 'This interview is not open');
  const opens = new Date(interview.scheduledAt.getTime() - 15 * 60000);
  const closes = new Date(interview.scheduledAt.getTime() + (interview.durationMin + 60) * 60000);
  const now = new Date();
  if (now < opens && !isReviewer) throw conflict('TOO_EARLY', 'The interview room opens 15 minutes before your interview.', { opensAt: opens });
  if (now > closes) throw conflict('INTERVIEW_CLOSED', 'This interview time has passed. Our team will reschedule it.');
  const token = await roomToken({ room: interview.roomName, identity: u.id, name: firstName(user.displayName, isReviewer ? 'Reviewer' : 'Applicant'), host: isReviewer && !isApplicant, metadata: { kind: 'INTERVIEW' } });
  await prisma.interview.update({ where: { id: interview.id }, data: isReviewer && !isApplicant ? { reviewerJoinedAt: interview.reviewerJoinedAt ?? now, reviewerId: interview.reviewerId ?? u.id } : { applicantJoinedAt: interview.applicantJoinedAt ?? now } });
  if (isReviewer && !isApplicant) await audit('interview.reviewer_joined', { kind: 'Interview', id: interview.id }, u.id);
  res.json({ ...token, role: isReviewer && !isApplicant ? 'reviewer' : 'applicant', interview: { id: interview.id, scheduledAt: interview.scheduledAt, durationMin: interview.durationMin } });
});
