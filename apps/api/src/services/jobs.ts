import { finalizeDueSessions, sendSessionReminders } from './coaching';
import { promoteEligible } from './earnings';
import { finalizeDueChallenges } from './challenges';

/** Coaching housekeeping: wrap up finished sessions, send reminders, release earnings after the hold window. */
export async function runCoachingJobs(now = new Date()) {
  const finalized = await finalizeDueSessions(now);
  const reminders = await sendSessionReminders(now);
  const eligible = await promoteEligible(now);
  const challenges = await finalizeDueChallenges(now);
  return { finalized, reminders, eligible, challenges };
}
