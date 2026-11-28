export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MEAL_LABEL: Record<MealType, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };

export interface Totals {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}
export interface Targets {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  waterMl: number;
  steps: number;
  isCustom: boolean;
  basis: string;
}
export interface DiaryEntry extends Totals {
  id: string;
  name: string;
  mealType: MealType;
  quantity: number;
  unit: string;
  portionLabel: string | null;
  portionCount: number | null;
  kind: 'food' | 'meal' | 'custom';
}
export interface Diary {
  day: string;
  meals: Record<MealType, { entries: DiaryEntry[]; totals: Totals }>;
  totals: Totals;
  targets: Targets;
  remaining: { calories: number };
}
export interface TodayTracking {
  day: string;
  nutrition: { totals: Totals; targets: Targets };
  water: { totalMl: number; goalMl: number };
  steps: { steps: number; goal: number; source: string | null };
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');
