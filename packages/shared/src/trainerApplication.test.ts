import { describe, expect, it } from 'vitest';
import { assignmentBlockers, canTransition } from './trainerApplication';

describe('trainer application state machine', () => {
  it('cannot approve without a completed interview', () => {
    expect(canTransition('SUBMITTED', 'APPROVED', 'REVIEWER')).toBe(false);
    expect(canTransition('UNDER_REVIEW', 'APPROVED', 'REVIEWER')).toBe(false);
    expect(canTransition('INTERVIEW_SCHEDULED', 'APPROVED', 'REVIEWER')).toBe(false);
    expect(canTransition('INTERVIEW_COMPLETED', 'APPROVED', 'REVIEWER')).toBe(true);
  });

  it('trainers cannot approve themselves', () => {
    expect(canTransition('INTERVIEW_COMPLETED', 'APPROVED', 'TRAINER')).toBe(false);
  });

  it('allows rescheduling and resubmission', () => {
    expect(canTransition('INTERVIEW_SCHEDULED', 'INTERVIEW_SCHEDULED', 'REVIEWER')).toBe(true);
    expect(canTransition('CHANGES_REQUESTED', 'SUBMITTED', 'TRAINER')).toBe(true);
  });

  it('approved trainers still need agreement, payout and availability', () => {
    expect(
      assignmentBlockers({ applicationStatus: 'APPROVED', agreementAcceptedAt: null, payoutVerifiedAt: null, hasAvailability: false }),
    ).toHaveLength(3);
    expect(
      assignmentBlockers({ applicationStatus: 'APPROVED', agreementAcceptedAt: new Date(), payoutVerifiedAt: new Date(), hasAvailability: true }),
    ).toHaveLength(0);
  });
});
