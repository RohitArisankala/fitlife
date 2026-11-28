import { describe, expect, it } from 'vitest';
import { canAccessContent, checkPurchase, computeEntitlement, shouldChargeRenewal } from './entitlements';

const now = new Date('2026-06-01T00:00:00Z');
const days = (n: number) => new Date(now.getTime() + n * 86400000);
const base = { now, accountStatus: 'ACTIVE' as const, subscriptions: [], coaching: [] };

describe('computeEntitlement', () => {
  it('defaults to free', () => {
    const e = computeEntitlement(base);
    expect(e.tier).toBe('FREE');
    expect(canAccessContent('PREMIUM', e)).toBe(false);
    expect(canAccessContent('FREE', e)).toBe(true);
  });

  it('active ₹199 subscription unlocks premium', () => {
    const e = computeEntitlement({ ...base, subscriptions: [{ status: 'ACTIVE', currentPeriodEnd: days(10) }] });
    expect(e.tier).toBe('PREMIUM');
    expect(canAccessContent('PREMIUM', e)).toBe(true);
  });

  it('cancelled subscription stays valid until period end, then lapses', () => {
    const sub = { status: 'CANCELED' as const, currentPeriodEnd: days(3) };
    expect(computeEntitlement({ ...base, subscriptions: [sub] }).premium).toBe(true);
    expect(computeEntitlement({ ...base, now: days(4), subscriptions: [sub] }).premium).toBe(false);
  });

  it('refunded subscription removes access', () => {
    const e = computeEntitlement({ ...base, subscriptions: [{ status: 'REFUNDED', currentPeriodEnd: days(10) }] });
    expect(e.premium).toBe(false);
  });

  it('active PT package unlocks premium and coaching; expiry returns to free', () => {
    const pt = { kind: 'PERSONAL' as const, status: 'ACTIVE' as const, startsAt: days(-1), endsAt: days(59) };
    const e = computeEntitlement({ ...base, coaching: [pt] });
    expect(e.tier).toBe('COACHED');
    expect(e.premium).toBe(true);
    expect(e.personalCoaching).toBe(true);
    expect(computeEntitlement({ ...base, now: days(60), coaching: [pt] }).tier).toBe('FREE');
  });

  it('suspended accounts get nothing', () => {
    const e = computeEntitlement({
      ...base, accountStatus: 'SUSPENDED', subscriptions: [{ status: 'ACTIVE', currentPeriodEnd: days(10) }],
    });
    expect(e.premium).toBe(false);
  });
});

describe('checkPurchase', () => {
  it('blocks ₹199 while coaching is active (no duplicate billing)', () => {
    const e = computeEntitlement({
      ...base, coaching: [{ kind: 'GROUP', status: 'ACTIVE', startsAt: days(-1), endsAt: days(80) }],
    });
    expect(checkPurchase('PREMIUM_MONTHLY', e)).toMatchObject({ allowed: false, reason: 'COVERED_BY_COACHING' });
    expect(shouldChargeRenewal(e)).toBe(false);
  });

  it('blocks a second subscription', () => {
    const e = computeEntitlement({ ...base, subscriptions: [{ status: 'ACTIVE', currentPeriodEnd: days(10) }] });
    expect(checkPurchase('PREMIUM_MONTHLY', e).reason).toBe('ALREADY_SUBSCRIBED');
  });

  it('explains subscription pause when buying coaching as a subscriber', () => {
    const e = computeEntitlement({ ...base, subscriptions: [{ status: 'ACTIVE', currentPeriodEnd: days(10) }] });
    const r = checkPurchase('PT_PACKAGE', e);
    expect(r.allowed).toBe(true);
    expect(r.notices.join(' ')).toMatch(/not renew/);
  });
});
