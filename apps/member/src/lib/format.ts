import { formatInr } from '@gym/shared';

/** Placeholder brand name shown in the top bar. */
export const WORDMARK = 'FITLIFE';

export const inr = formatInr;

export function tierLabel(e: { tier: string; sources: string[] }) {
  if (e.tier === 'COACHED') return e.sources.includes('PERSONAL') ? 'Personal training' : 'Group training';
  if (e.tier === 'PREMIUM') return 'Premium';
  return 'Free';
}

export const titleCase = (s: string) => s.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const shortDate = (d: string | Date) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
