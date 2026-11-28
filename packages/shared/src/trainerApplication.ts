/** Trainer application state machine (PRD §07). Registration is never approval. */
export type ApplicationStatus =
  | 'REGISTERED'
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'INTERVIEW_SCHEDULED'
  | 'INTERVIEW_COMPLETED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CHANGES_REQUESTED'
  | 'SUSPENDED'
  | 'DEACTIVATED';

export type ApplicationActor = 'TRAINER' | 'REVIEWER';

type TransitionMap = Partial<Record<ApplicationStatus, Partial<Record<ApplicationStatus, ApplicationActor>>>>;

const TRANSITIONS: TransitionMap = {
  REGISTERED: { DRAFT: 'TRAINER' },
  DRAFT: { SUBMITTED: 'TRAINER' },
  CHANGES_REQUESTED: { SUBMITTED: 'TRAINER' },
  SUBMITTED: { UNDER_REVIEW: 'REVIEWER' },
  UNDER_REVIEW: { INTERVIEW_SCHEDULED: 'REVIEWER', CHANGES_REQUESTED: 'REVIEWER', REJECTED: 'REVIEWER' },
  // Rescheduling returns to INTERVIEW_SCHEDULED.
  INTERVIEW_SCHEDULED: { INTERVIEW_SCHEDULED: 'REVIEWER', INTERVIEW_COMPLETED: 'REVIEWER' },
  // Approval is only reachable after a completed interview.
  INTERVIEW_COMPLETED: {
    APPROVED: 'REVIEWER',
    REJECTED: 'REVIEWER',
    CHANGES_REQUESTED: 'REVIEWER',
    INTERVIEW_SCHEDULED: 'REVIEWER',
  },
  APPROVED: { SUSPENDED: 'REVIEWER', DEACTIVATED: 'REVIEWER' },
  SUSPENDED: { APPROVED: 'REVIEWER', DEACTIVATED: 'REVIEWER' },
  REJECTED: { DRAFT: 'TRAINER' },
};

export function canTransition(from: ApplicationStatus, to: ApplicationStatus, actor: ApplicationActor): boolean {
  return TRANSITIONS[from]?.[to] === actor;
}

export function allowedTransitions(from: ApplicationStatus, actor: ApplicationActor): ApplicationStatus[] {
  const m = TRANSITIONS[from] ?? {};
  return (Object.keys(m) as ApplicationStatus[]).filter((k) => m[k] === actor);
}

export interface TrainerReadiness {
  applicationStatus: ApplicationStatus;
  agreementAcceptedAt: Date | null;
  payoutVerifiedAt: Date | null;
  hasAvailability: boolean;
}

/** Approved trainers must finish agreement, payout verification and availability before assignments. */
export function assignmentBlockers(t: TrainerReadiness): string[] {
  const out: string[] = [];
  if (t.applicationStatus !== 'APPROVED') out.push('Trainer is not approved.');
  if (!t.agreementAcceptedAt) out.push('Trainer agreement not accepted.');
  if (!t.payoutVerifiedAt) out.push('Payout details not verified.');
  if (!t.hasAvailability) out.push('Availability not set.');
  return out;
}

export const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
  REGISTERED: 'Registered',
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  INTERVIEW_SCHEDULED: 'Interview scheduled',
  INTERVIEW_COMPLETED: 'Interview completed',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CHANGES_REQUESTED: 'Changes requested',
  SUSPENDED: 'Suspended',
  DEACTIVATED: 'Deactivated',
};
