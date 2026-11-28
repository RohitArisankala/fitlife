import { prisma } from '../db';
import { HttpError } from './http';

export const CONSENT_PURPOSES = ['HEALTH_DATA', 'TRAINER_ACCESS', 'COMMUNITY_SHARING', 'PROGRESS_PHOTOS', 'MARKETING', 'AI_PERSONALIZATION'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

/** The member's latest choice for a purpose. No record means no consent. */
export async function hasConsent(userId: string, purpose: ConsentPurpose) {
  const c = await prisma.consent.findFirst({ where: { userId, purpose }, orderBy: { createdAt: 'desc' } });
  return c?.granted ?? false;
}

export async function requireConsent(userId: string, purpose: ConsentPurpose, message: string) {
  if (!(await hasConsent(userId, purpose))) throw new HttpError(403, 'CONSENT_REQUIRED', message, { purpose });
}
