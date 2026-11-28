/**
 * Shared design tokens for both mobile apps (PRD §12).
 * Visual language: dark teal "brick" cards on a warm off-white canvas with a lavender accent.
 */
export const colors = {
  // Surfaces
  canvas: '#F5F4EF',
  surface: '#FFFFFF',
  brick: '#06211F',
  brickRaised: '#0F302D',
  // Text
  ink: '#06211F',
  inkSoft: '#3C4F4C',
  muted: '#6B7B78',
  onBrick: '#E6EFEC',
  onBrickMuted: '#8DA6A1',
  // Accent
  accent: '#C9C6F8',
  accentSoft: '#E3E2FB',
  accentInk: '#06211F',
  // Lines
  line: '#D8D7CF',
  lineOnBrick: '#24423F',
  // Status
  danger: '#B93A32',
  dangerSoft: '#F5DAD6',
  success: '#2F7D5B',
  successSoft: '#DCEFE5',
  // Legacy aliases (kept so older call sites keep compiling)
  brand: '#06211F',
  brandDark: '#06211F',
  brandSoft: '#E3E2FB',
  premium: '#4F4AB8',
  premiumSoft: '#E3E2FB',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 22, pill: 999 } as const;
export const fontSize = { xs: 11, sm: 13, md: 15, lg: 17, xl: 24, xxl: 32 } as const;
/** Minimum touch target (accessibility). */
export const minTouch = 44;

/** Motion: one easing curve and a small set of durations keeps every screen feeling related. */
export const motion = { fast: 160, base: 320, slow: 520, stagger: 55 } as const;
