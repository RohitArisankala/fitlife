/**
 * Single entitlement system (PRD §01). Pure functions so the API, tests and clients agree.
 * The server is the only authority: clients use the result for display, never for access.
 */
import type { ContentAccess, ProductCode } from './catalog';

export type Tier = 'FREE' | 'PREMIUM' | 'COACHED';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'DELETED';
export type SubscriptionStatus = 'PENDING' | 'ACTIVE' | 'CANCELED' | 'EXPIRED' | 'REFUNDED';
export type CoachingStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'REFUNDED' | 'CANCELED';

export interface SubscriptionFact {
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
}
export interface CoachingFact {
  kind: 'PERSONAL' | 'GROUP';
  status: CoachingStatus;
  startsAt: Date;
  endsAt: Date;
}
export interface OverrideFact {
  expiresAt: Date | null;
}

export interface EntitlementInput {
  now: Date;
  accountStatus: AccountStatus;
  subscriptions: SubscriptionFact[];
  coaching: CoachingFact[];
  overrides?: OverrideFact[];
}

export type EntitlementSource = 'SUBSCRIPTION' | 'PERSONAL' | 'GROUP' | 'OVERRIDE';

export interface Entitlement {
  tier: Tier;
  premium: boolean;
  personalCoaching: boolean;
  groupCoaching: boolean;
  /** Where premium access comes from, for display ("Included with Personal training"). */
  sources: EntitlementSource[];
  premiumUntil: Date | null;
}

export function computeEntitlement(input: EntitlementInput): Entitlement {
  const empty: Entitlement = {
    tier: 'FREE', premium: false, personalCoaching: false, groupCoaching: false, sources: [], premiumUntil: null,
  };
  if (input.accountStatus !== 'ACTIVE') return empty;
  const now = input.now.getTime();
  const sources: EntitlementSource[] = [];
  const add = (s: EntitlementSource) => {
    if (!sources.includes(s)) sources.push(s);
  };
  let until = 0;

  // A cancelled subscription stays valid until the end of the paid period.
  for (const s of input.subscriptions) {
    if ((s.status === 'ACTIVE' || s.status === 'CANCELED') && s.currentPeriodEnd.getTime() > now) {
      add('SUBSCRIPTION');
      until = Math.max(until, s.currentPeriodEnd.getTime());
    }
  }
  let personal = false;
  let group = false;
  for (const c of input.coaching) {
    if (c.status === 'ACTIVE' && c.startsAt.getTime() <= now && c.endsAt.getTime() > now) {
      if (c.kind === 'PERSONAL') personal = true;
      else group = true;
      add(c.kind);
      until = Math.max(until, c.endsAt.getTime());
    }
  }
  for (const o of input.overrides ?? []) {
    if (o.expiresAt === null || o.expiresAt.getTime() > now) {
      add('OVERRIDE');
      if (o.expiresAt) until = Math.max(until, o.expiresAt.getTime());
    }
  }

  const premium = sources.length > 0;
  return {
    tier: personal || group ? 'COACHED' : premium ? 'PREMIUM' : 'FREE',
    premium,
    personalCoaching: personal,
    groupCoaching: group,
    sources,
    premiumUntil: premium && until > 0 ? new Date(until) : null,
  };
}

export function canAccessContent(access: ContentAccess, e: Entitlement): boolean {
  return access === 'FREE' || e.premium;
}

export type PurchaseBlockReason =
  | 'COVERED_BY_COACHING'
  | 'ALREADY_SUBSCRIBED'
  | 'COACHING_ALREADY_ACTIVE'
  | 'ACCOUNT_INACTIVE';

export interface PurchaseCheck {
  allowed: boolean;
  reason?: PurchaseBlockReason;
  /** Shown to the member before checkout ("explain changes before purchase"). */
  notices: string[];
}

/** Prevents duplicate billing and explains what changes before purchase (PRD §01). */
export function checkPurchase(
  product: ProductCode,
  e: Entitlement,
  accountStatus: AccountStatus = 'ACTIVE',
): PurchaseCheck {
  if (accountStatus !== 'ACTIVE') return { allowed: false, reason: 'ACCOUNT_INACTIVE', notices: [] };
  const coached = e.personalCoaching || e.groupCoaching;
  if (product === 'PREMIUM_MONTHLY') {
    if (coached)
      return {
        allowed: false,
        reason: 'COVERED_BY_COACHING',
        notices: ['Premium is already included with your active coaching package. You will not be charged ₹199.'],
      };
    if (e.sources.includes('SUBSCRIPTION'))
      return { allowed: false, reason: 'ALREADY_SUBSCRIBED', notices: ['You already have an active Premium subscription.'] };
    return { allowed: true, notices: ['Renews monthly at ₹199 until cancelled. Human coaching is not included.'] };
  }
  if (product === 'PT_PACKAGE' && e.personalCoaching)
    return { allowed: false, reason: 'COACHING_ALREADY_ACTIVE', notices: ['You already have active personal training.'] };
  if (product === 'GROUP_PACKAGE' && e.groupCoaching)
    return { allowed: false, reason: 'COACHING_ALREADY_ACTIVE', notices: ['You are already enrolled in an active cohort.'] };

  const notices = ['Full Premium access is included while your package is active.'];
  if (e.sources.includes('SUBSCRIPTION'))
    notices.push('Your ₹199 subscription will not renew while this package is active, so you are never billed twice.');
  notices.push('When the package ends you return to Free unless another paid plan is active. Your history is kept.');
  return { allowed: true, notices };
}

/** Renewal job rule: never charge ₹199 while a coaching package is active. */
export function shouldChargeRenewal(e: Entitlement): boolean {
  return !(e.personalCoaching || e.groupCoaching);
}
