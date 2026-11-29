/**
 * Coaching operating rules (PRD §06 "must be configured before sale"). Shown to members before
 * checkout and enforced by the API. Values marked as assumptions need business sign-off.
 */
export const PT_RULES = {
  /** Decided: four personal sessions a week. */
  sessionsPerWeek: 4,
  sessionMinutes: 60,
  /** Earliest a session can be booked: this many hours ahead. */
  bookingNoticeHours: 12,
  /** Free cancellation or rescheduling up to this many hours before the start. */
  cancelWindowHours: 12,
  /** How far ahead members can book. */
  bookingHorizonDays: 21,
  /** Minutes before the start that the video room opens, and minutes after the end that it closes. */
  roomOpensBeforeMin: 15,
  roomClosesAfterMin: 30,
  /** A member who misses a session (or cancels late) uses it; a trainer no-show gives the member a credit. */
  memberNoShow: 'COUNTS_AS_USED',
  trainerNoShow: 'CREDIT',
  assumptions: [
    '60-minute sessions, 12-hour booking notice and 12-hour free cancellation are working assumptions (PRD §13).',
  ],
} as const;

export const GROUP_RULES = {
  sessionMinutes: 60,
  roomOpensBeforeMin: 15,
  roomClosesAfterMin: 30,
} as const;

/** Earnings: the rule is still an open business decision; the ledger and payouts work with any rule. */
export const EARNINGS = {
  /** Days after a completed session before earnings become eligible for payout (refund/dispute window). */
  eligibleAfterDays: 7,
  /** Payouts need a finance user other than the one who prepared the run (separation of duties). */
  separateApprover: true,
} as const;

export const SESSION_STATUSES = ['SCHEDULED', 'LIVE', 'COMPLETED', 'MEMBER_NO_SHOW', 'TRAINER_NO_SHOW', 'CANCELED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_STATUS_LABEL: Record<SessionStatus, string> = {
  SCHEDULED: 'Scheduled',
  LIVE: 'Live now',
  COMPLETED: 'Completed',
  MEMBER_NO_SHOW: 'Missed',
  TRAINER_NO_SHOW: 'Trainer missed (credit added)',
  CANCELED: 'Cancelled',
};

export const LEDGER_STATUSES = ['PENDING', 'ELIGIBLE', 'HELD', 'PAID', 'FAILED', 'REVERSED'] as const;
export const PAYOUT_STATUSES = ['DRAFT', 'APPROVED', 'PROCESSING', 'PAID', 'FAILED'] as const;
export const CASE_KINDS = ['COMPLAINT', 'PAYOUT_DISPUTE', 'SESSION_ISSUE', 'TRAINER_CHANGE', 'OTHER'] as const;
