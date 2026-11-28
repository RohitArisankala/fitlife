/**
 * Commercial model (PRD §01). All money is stored in paise (integer) to avoid float errors.
 * Values listed in `assumptions` are open decisions in PRD §13 and must be confirmed before launch.
 */
export const CURRENCY = 'INR' as const;

export type ProductCode = 'PREMIUM_MONTHLY' | 'PT_PACKAGE' | 'GROUP_PACKAGE';

export interface ProductDefinition {
  code: ProductCode;
  name: string;
  pricePaise: number;
  durationDays: number;
  kind: 'SUBSCRIPTION' | 'PERSONAL' | 'GROUP';
  description: string;
  assumptions: string[];
}

export const PRODUCTS: Record<ProductCode, ProductDefinition> = {
  PREMIUM_MONTHLY: {
    code: 'PREMIUM_MONTHLY',
    name: 'Premium',
    pricePaise: 19900,
    durationDays: 30,
    kind: 'SUBSCRIPTION',
    description:
      'Full digital access: workout library and plans, nutrition, tracking and AI coach. Does not include human coaching.',
    assumptions: [],
  },
  PT_PACKAGE: {
    code: 'PT_PACKAGE',
    name: 'Personal training',
    pricePaise: 1299900,
    durationDays: 60,
    kind: 'PERSONAL',
    description:
      'One assigned trainer, personal plan, in-app chat and video sessions. Includes full Premium access while active.',
    assumptions: ['Package duration of 60 days is a working assumption (PRD §13).'],
  },
  GROUP_PACKAGE: {
    code: 'GROUP_PACKAGE',
    name: 'Group training',
    pricePaise: 1500000,
    durationDays: 90,
    kind: 'GROUP',
    description:
      '90-day cohort of up to 10 members with one trainer and 60–75 minute live in-app sessions. Includes full Premium access while active.',
    assumptions: ['Price is treated as per person until confirmed (PRD §13).'],
  },
};

export const GROUP_COHORT_MAX_MEMBERS = 10;
export const GROUP_SESSION_MINUTES = { min: 60, max: 75 } as const;

export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return '₹' + rupees.toLocaleString('en-IN', { maximumFractionDigits: rupees % 1 === 0 ? 0 : 2 });
}

/** Content taxonomy (PRD §03). */
export const WORKOUT_CATEGORIES = [
  'strength', 'cardio', 'hiit', 'mobility', 'stretching', 'yoga', 'low-impact',
  'bodyweight', 'gym', 'home', 'core', 'recovery', 'beginner',
] as const;
export const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;
export const IMPACT_LEVELS = ['low', 'medium', 'high'] as const;
export const LOCATIONS = ['home', 'gym', 'outdoor', 'anywhere'] as const;
export const GOALS = [
  'lose-weight', 'build-muscle', 'get-fit', 'mobility', 'endurance', 'stress-relief',
] as const;
export const MOODS = ['energetic', 'tired', 'stressed', 'low-energy', 'other'] as const;
export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

export type ContentAccess = 'FREE' | 'PREMIUM';
export type ContentStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED';
