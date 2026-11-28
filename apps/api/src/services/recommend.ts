import { prisma } from '../db';
import { json } from '../lib/http';

/**
 * Mood-aware suggestion (PRD §05). Mood alone never sets intensity: it is combined with
 * recent load and experience, and always offers a gentle alternative or rest.
 * This is the reviewed-catalogue fallback that also serves when the AI coach is unavailable.
 */
export async function recommendForMood(userId: string, mood: string | null) {
  const [profile, recentCount] = await Promise.all([
    prisma.memberProfile.findUnique({ where: { userId } }),
    prisma.workoutLog.count({ where: { userId, completedAt: { gte: new Date(Date.now() - 2 * 86400000) } } }),
  ]);
  const experience = profile?.experience ?? 'beginner';
  const preferredMinutes = profile?.minutesPerDay ?? 20;
  const highRecentLoad = recentCount >= 2;

  let intensity: 'low' | 'medium' | 'high' = experience === 'advanced' ? 'high' : experience === 'intermediate' ? 'medium' : 'low';
  if (mood === 'tired' || mood === 'low-energy' || mood === 'stressed' || highRecentLoad) intensity = 'low';
  else if (mood === 'energetic' && !highRecentLoad && experience !== 'beginner') intensity = experience === 'advanced' ? 'high' : 'medium';

  const maxMinutes = intensity === 'low' ? Math.min(preferredMinutes, 20) : preferredMinutes;
  const now = new Date();
  const candidates = await prisma.workout.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ publishAt: null }, { publishAt: { lte: now } }],
      durationMin: { lte: Math.max(maxMinutes, 10) },
      ...(intensity === 'low' ? { impact: 'low' } : {}),
    },
    orderBy: { durationMin: 'desc' },
    take: 3,
    select: { id: true, slug: true, title: true, durationMin: true, category: true, access: true, impact: true, difficulty: true, location: true },
  });

  const reasons: string[] = [];
  if (mood) reasons.push(`You said you feel ${mood.replace('-', ' ')}.`);
  if (highRecentLoad) reasons.push('You trained hard in the last two days, so recovery is included.');
  reasons.push(`Matched to your ${experience} level and about ${maxMinutes} minutes.`);

  return {
    intensity,
    maxMinutes,
    workouts: candidates,
    alternatives: ['A 10-minute walk', 'Gentle stretching', 'Mobility flow', 'Take a rest day'],
    reasons,
    equipment: json<string[]>(profile?.equipment, []),
  };
}
