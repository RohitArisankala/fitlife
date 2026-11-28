/**
 * Bulk content importer: builds a large catalogue from public-domain data and loads it into the database.
 *
 *   Exercises  ← free-exercise-db (github.com/yuhonas/free-exercise-db, Unlicense / public domain), text only, no images.
 *   Foods      ← USDA FoodData Central SR Legacy 2018-04 (US government data), values per 100 g.
 *   Workouts, programmes and meals are assembled by rules from those, so every exercise instruction and
 *   every nutrition number traces back to the source data. Everything is imported as IN_REVIEW: qualified
 *   reviewers approve it in the admin Content studio before members can see it (PRD §03).
 *
 * Usage (from apps/api):
 *   npx tsx scripts/import-content.ts --data <dir> [--dry-run]
 * <dir> must contain exercises.json and usda/FoodData_Central_sr_legacy_food_json_2018-04.json.
 * Safe to re-run: ids are deterministic and existing rows are skipped, never overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

// ───────────────────────── CLI ─────────────────────────

const args = process.argv.slice(2);
const argVal = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DATA_DIR = argVal('--data') ?? process.env.GYM_DATA_DIR;
const DRY_RUN = args.includes('--dry-run');
/** Remove previously imported items that this run no longer generates. Only touches unpublished imports. */
const PRUNE = args.includes('--prune');
if (!DATA_DIR) throw new Error('Pass --data <dir> (folder with exercises.json and usda/…json)');

const SOURCE_EX = 'free-exercise-db (Unlicense, public domain)';
const SOURCE_WORKOUT = 'Generated from free-exercise-db exercises';
const SOURCE_USDA = 'USDA FoodData Central SR Legacy (2018-04)';
const SOURCE_MEAL = 'Computed from USDA FoodData Central SR Legacy ingredient values';

// ───────────────────────── helpers ─────────────────────────

const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** Deterministic RNG so re-runs produce identical content. */
function rng(seed: string) {
  let a = hash(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
function shuffle<T>(r: () => number, xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// ───────────────────────── exercises ─────────────────────────

interface RawExercise {
  id: string;
  name: string;
  force: string | null;
  level: 'beginner' | 'intermediate' | 'expert';
  mechanic: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  category: string;
}

const EQUIP: Record<string, string> = {
  'body only': '',
  dumbbell: 'dumbbells',
  kettlebells: 'kettlebell',
  bands: 'bands',
  barbell: 'barbell',
  'e-z curl bar': 'ez-bar',
  cable: 'cable',
  machine: 'machine',
  'medicine ball': 'medicine ball',
  'exercise ball': 'stability ball',
  'foam roll': 'foam roller',
  other: 'other',
};

const SAFETY: Record<string, string[]> = {
  strength: ['Warm up before adding load', 'Use a weight you can control for every rep', 'Stop if you feel sharp or joint pain'],
  heavy: ['Learn this lift with a qualified coach before loading heavily', 'Use safety bars or a spotter for heavy sets', 'Stop if you feel sharp pain'],
  plyometrics: ['Land softly with knees tracking over your toes', 'Rest fully between sets', 'Skip jumping if you have joint pain or are pregnant'],
  stretching: ['Ease into the stretch: mild tension, never pain', 'Breathe slowly and do not bounce'],
  cardio: ['Start easy and build up gradually', 'Stop if you feel dizzy, faint or short of breath'],
};

interface Ex {
  id: string;
  slug: string;
  raw: RawExercise;
  level: 'beginner' | 'intermediate' | 'advanced';
  equipment: string[];
  muscles: string[];
  primary: string[];
  sets: number;
  reps: number | null;
  durationSec: number | null;
  restSec: number;
  impact: 'low' | 'medium' | 'high';
}

function buildExercises(raw: RawExercise[]): Ex[] {
  const used = new Set<string>();
  return raw.map((e) => {
    let slug = 'x-' + slugify(e.id || e.name);
    while (used.has(slug)) slug += '-2';
    used.add(slug);
    const level = e.level === 'expert' ? 'advanced' : e.level;
    const eq = e.equipment ? EQUIP[e.equipment] ?? 'other' : '';
    const heavy = ['powerlifting', 'olympic weightlifting', 'strongman'].includes(e.category);
    let sets = 3, reps: number | null = 10, durationSec: number | null = null, restSec = 60;
    if (e.category === 'stretching') [sets, reps, durationSec, restSec] = [2, null, 30, 15];
    else if (e.category === 'cardio') [sets, reps, durationSec, restSec] = [1, null, 300, 60];
    else if (e.category === 'plyometrics') [sets, reps, restSec] = [3, 8, 60];
    else if (heavy) [sets, reps, restSec] = [4, 5, 150];
    else if (level === 'beginner') [sets, reps, restSec] = [3, 12, 60];
    else if (level === 'intermediate') [sets, reps, restSec] = [3, 10, 75];
    else [sets, reps, restSec] = [4, 8, 90];
    const impact: Ex['impact'] =
      e.category === 'plyometrics' || e.category === 'olympic weightlifting' || e.category === 'strongman'
        ? 'high'
        : e.category === 'cardio' || (e.mechanic === 'compound' && ['barbell', 'kettlebell'].includes(eq))
          ? 'medium'
          : 'low';
    return {
      id: 'ex_' + slug,
      slug,
      raw: e,
      level,
      equipment: eq ? [eq] : [],
      muscles: [...new Set([...e.primaryMuscles, ...e.secondaryMuscles])],
      primary: e.primaryMuscles,
      sets,
      reps,
      durationSec,
      restSec,
      impact,
    };
  });
}

const LEVEL_RANK = { beginner: 0, intermediate: 1, advanced: 2 } as const;

/** Up to three easier-or-equal alternatives for the same main muscle, preferring less equipment. */
function alternativesFor(x: Ex, all: Ex[], byMuscle: Map<string, Ex[]>) {
  const pool = (byMuscle.get(x.primary[0]) ?? []).filter(
    (o) => o.id !== x.id && LEVEL_RANK[o.level] <= LEVEL_RANK[x.level] && o.raw.category === x.raw.category,
  );
  pool.sort((a, b) => a.equipment.length - b.equipment.length || LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.raw.name.localeCompare(b.raw.name));
  const r = rng('alt:' + x.id);
  return shuffle(r, pool.slice(0, 12)).slice(0, 3).map((o) => o.raw.name);
}

// ───────────────────────── workouts ─────────────────────────

interface Focus {
  key: string;
  label: string;
  category: string; // one of WORKOUT_CATEGORIES
  goals: string[];
  exCategories: string[];
  groups: string[][]; // round-robin muscle groups for balanced selection
  describe: string;
  timed?: boolean; // interval format (work/rest seconds)
  equipment: string[]; // which equipment profiles apply
}

const LEGS = ['quadriceps', 'glutes', 'hamstrings'];
const PUSH = ['chest', 'shoulders', 'triceps'];
const PULL = ['lats', 'middle back', 'biceps'];
const CORE = ['abdominals'];
const STRENGTH = ['strength', 'powerlifting', 'olympic weightlifting', 'strongman'];
const ALL_EQ = ['bodyweight', 'dumbbells', 'kettlebell', 'bands', 'home', 'barbell', 'cable', 'gym'];

const FOCUSES: Focus[] = [
  { key: 'full-body', label: 'Full Body', category: 'strength', goals: ['build-muscle', 'get-fit'], exCategories: STRENGTH, groups: [LEGS, PUSH, PULL, CORE], describe: 'Balanced full-body strength covering legs, push, pull and core', equipment: ALL_EQ },
  { key: 'upper-body', label: 'Upper Body', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [PUSH, PULL], describe: 'Upper-body strength for chest, back, shoulders and arms', equipment: ALL_EQ },
  { key: 'lower-body', label: 'Lower Body', category: 'strength', goals: ['build-muscle', 'get-fit'], exCategories: STRENGTH, groups: [['quadriceps'], ['glutes', 'hamstrings'], ['calves', 'adductors', 'abductors']], describe: 'Lower-body strength for quads, glutes, hamstrings and calves', equipment: ALL_EQ },
  { key: 'push', label: 'Push', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [['chest'], ['shoulders'], ['triceps']], describe: 'Pushing strength for chest, shoulders and triceps', equipment: ALL_EQ },
  { key: 'pull', label: 'Pull', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [['lats'], ['middle back', 'traps'], ['biceps', 'forearms']], describe: 'Pulling strength for back and biceps', equipment: ALL_EQ },
  { key: 'glutes-legs', label: 'Glutes & Legs', category: 'strength', goals: ['build-muscle', 'get-fit'], exCategories: STRENGTH, groups: [['glutes'], ['hamstrings'], ['quadriceps']], describe: 'Glute-focused leg session', equipment: ALL_EQ },
  { key: 'back', label: 'Back', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [['lats'], ['middle back'], ['lower back', 'traps']], describe: 'Back strength and posture', equipment: ALL_EQ },
  { key: 'arms', label: 'Arms', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [['biceps'], ['triceps'], ['forearms']], describe: 'Arm strength for biceps, triceps and forearms', equipment: ['bodyweight', 'dumbbells', 'kettlebell', 'bands', 'home', 'barbell', 'cable', 'gym'] },
  { key: 'chest-shoulders', label: 'Chest & Shoulders', category: 'strength', goals: ['build-muscle'], exCategories: STRENGTH, groups: [['chest'], ['shoulders']], describe: 'Chest and shoulder strength', equipment: ALL_EQ },
  { key: 'core', label: 'Core', category: 'core', goals: ['get-fit'], exCategories: ['strength'], groups: [['abdominals'], ['abdominals', 'lower back']], describe: 'Core strength and stability', equipment: ['bodyweight', 'dumbbells', 'kettlebell', 'bands', 'home', 'cable', 'gym'] },
  { key: 'hiit', label: 'HIIT', category: 'hiit', goals: ['lose-weight', 'endurance'], exCategories: ['plyometrics', 'strength', 'cardio'], groups: [LEGS, PUSH, CORE, ['quadriceps', 'hamstrings', 'calves']], describe: 'High-intensity intervals: 40 seconds on, 20 seconds off', timed: true, equipment: ['bodyweight', 'dumbbells', 'kettlebell', 'home'] },
  { key: 'conditioning', label: 'Conditioning', category: 'cardio', goals: ['endurance', 'lose-weight'], exCategories: ['cardio', 'plyometrics'], groups: [['quadriceps', 'hamstrings', 'glutes', 'calves']], describe: 'Cardio conditioning to build stamina', timed: true, equipment: ['bodyweight', 'gym'] },
  { key: 'low-impact', label: 'Low-Impact Strength', category: 'low-impact', goals: ['get-fit', 'lose-weight'], exCategories: ['strength'], groups: [LEGS, PUSH, PULL, CORE], describe: 'Joint-friendly strength with no jumping', equipment: ['bodyweight', 'dumbbells', 'bands', 'home', 'cable', 'gym'] },
  { key: 'mobility', label: 'Mobility', category: 'mobility', goals: ['mobility'], exCategories: ['stretching'], groups: [['hamstrings', 'quadriceps', 'calves'], ['glutes', 'adductors', 'abductors', 'lower back'], ['shoulders', 'chest', 'lats', 'traps', 'neck']], describe: 'Mobility to move better and feel looser', equipment: ['bodyweight', 'bands', 'home'] },
  { key: 'stretch', label: 'Recovery Stretch', category: 'recovery', goals: ['mobility', 'stress-relief'], exCategories: ['stretching'], groups: [['hamstrings', 'quadriceps', 'calves', 'glutes'], ['lower back', 'shoulders', 'chest', 'neck', 'lats']], describe: 'Gentle recovery stretching', equipment: ['bodyweight', 'home'] },
];

interface EquipProfile { key: string; label: string; allowed: string[]; primary?: string[]; location: string }
const EQUIP_PROFILES: Record<string, EquipProfile> = {
  bodyweight: { key: 'bodyweight', label: 'Bodyweight', allowed: [], location: 'home' },
  dumbbells: { key: 'dumbbells', label: 'Dumbbell', allowed: ['dumbbells'], primary: ['dumbbells'], location: 'home' },
  kettlebell: { key: 'kettlebell', label: 'Kettlebell', allowed: ['kettlebell'], primary: ['kettlebell'], location: 'home' },
  bands: { key: 'bands', label: 'Resistance Band', allowed: ['bands'], primary: ['bands'], location: 'home' },
  home: { key: 'home', label: 'Home Kit', allowed: ['dumbbells', 'bands', 'stability ball', 'medicine ball', 'foam roller'], primary: ['dumbbells', 'bands', 'stability ball', 'medicine ball', 'foam roller'], location: 'home' },
  barbell: { key: 'barbell', label: 'Barbell', allowed: ['barbell', 'ez-bar'], primary: ['barbell', 'ez-bar'], location: 'gym' },
  cable: { key: 'cable', label: 'Cable & Machine', allowed: ['cable', 'machine'], primary: ['cable', 'machine'], location: 'gym' },
  gym: { key: 'gym', label: 'Gym', allowed: ['dumbbells', 'kettlebell', 'barbell', 'ez-bar', 'cable', 'machine', 'bands', 'medicine ball', 'stability ball', 'foam roller'], primary: ['barbell', 'ez-bar', 'cable', 'machine', 'dumbbells', 'kettlebell'], location: 'gym' },
};

const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
const LEVEL_NAME = { beginner: 'Foundations', intermediate: 'Builder', advanced: 'Advanced' } as const;
const DURATIONS = [10, 15, 20, 30, 45, 60];
const COUNT_FOR = { 10: 4, 15: 5, 20: 5, 30: 6, 45: 8, 60: 10 } as Record<number, number>;

interface GenWorkout {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  goals: string[];
  difficulty: string;
  durationMin: number;
  location: string;
  impact: string;
  equipment: string[];
  muscleGroups: string[];
  accessibility: string[];
  access: string;
  items: Array<{ ex: Ex; sets: number; reps: number | null; durationSec: number | null; restSec: number }>;
  focus: string;
  equip: string;
}

function levelOk(x: Ex, level: (typeof LEVELS)[number]) {
  if (level === 'beginner') return x.level === 'beginner' && !['powerlifting', 'olympic weightlifting', 'strongman'].includes(x.raw.category);
  if (level === 'intermediate') return x.level !== 'advanced';
  return true;
}

function buildWorkouts(exercises: Ex[]): GenWorkout[] {
  const out: GenWorkout[] = [];
  const signatures = new Set<string>();
  for (const focus of FOCUSES)
    for (const eqKey of focus.equipment)
      for (const level of LEVELS)
        for (const dur of DURATIONS) {
          if ((focus.key === 'mobility' || focus.key === 'stretch') && dur > 30) continue;
          if (focus.timed && dur > 45) continue;
          const profile = EQUIP_PROFILES[eqKey];
          const pool = exercises.filter(
            (x) =>
              focus.exCategories.includes(x.raw.category) &&
              levelOk(x, level) &&
              x.equipment.every((e) => profile.allowed.includes(e)) &&
              (focus.key !== 'low-impact' || x.impact === 'low') &&
              (focus.key !== 'hiit' || x.raw.category !== 'cardio' || x.equipment.length === 0),
          );
          const n = COUNT_FOR[dur];
          const primaryPool = profile.primary ? pool.filter((x) => x.equipment.some((e) => profile.primary!.includes(e))) : pool;
          const needPrimary = profile.primary ? Math.ceil(n / 2) : 0;
          if (pool.length < n || primaryPool.length < needPrimary) continue;

          for (const variant of [0, 1]) {
            const r = rng(`${focus.key}|${eqKey}|${level}|${dur}|${variant}`);
            const chosen: Ex[] = [];
            const take = (cands: Ex[]) => {
              const c = shuffle(r, cands.filter((x) => !chosen.includes(x)));
              // Compound movements first, then isolation.
              c.sort((a, b) => (a.raw.mechanic === 'compound' ? 0 : 1) - (b.raw.mechanic === 'compound' ? 0 : 1));
              return c[0];
            };
            for (let i = 0; i < n; i++) {
              const group = focus.groups[i % focus.groups.length];
              const preferPrimary = profile.primary && chosen.filter((x) => primaryPool.includes(x)).length < needPrimary;
              const base = preferPrimary ? primaryPool : pool;
              const next =
                take(base.filter((x) => x.primary.some((m) => group.includes(m)))) ??
                take(pool.filter((x) => x.primary.some((m) => group.includes(m)))) ??
                take(base) ??
                take(pool);
              if (!next) break;
              chosen.push(next);
            }
            if (chosen.length < n) continue;
            if (profile.primary && chosen.filter((x) => primaryPool.includes(x)).length < needPrimary) continue;
            const sig = chosen.map((x) => x.id).sort().join(',');
            if (signatures.has(sig)) continue;
            signatures.add(sig);

            // Sets/intervals sized so the session roughly fits the stated duration.
            const budget = dur * 60 - Math.min(180, dur * 10);
            const items = chosen.map((x) => {
              if (focus.timed) return { ex: x, sets: 1, reps: null, durationSec: 40, restSec: 20 };
              if (x.durationSec) return { ex: x, sets: x.sets, reps: null, durationSec: x.durationSec, restSec: x.restSec };
              return { ex: x, sets: x.sets, reps: x.reps, durationSec: null, restSec: x.restSec };
            });
            if (focus.timed) {
              const rounds = Math.max(1, Math.round(budget / (n * 60)));
              for (const it of items) it.sets = Math.min(rounds, 8);
            } else {
              const per = (it: (typeof items)[number]) => (it.durationSec ?? (it.reps ?? 10) * 3) + it.restSec;
              const total = items.reduce((s, it) => s + it.sets * per(it), 0);
              const scale = budget / Math.max(total, 1);
              for (const it of items) it.sets = Math.max(it.durationSec ? 1 : 2, Math.min(5, Math.round(it.sets * scale)));
            }

            const equipment = [...new Set(chosen.flatMap((x) => x.equipment))];
            const anyHigh = chosen.some((x) => x.impact === 'high');
            const impact = anyHigh ? 'high' : chosen.some((x) => x.impact === 'medium') ? 'medium' : 'low';
            const suffix = variant ? ' B' : '';
            const title = `${dur}-min ${profile.label} ${focus.label} ${LEVEL_NAME[level]}${suffix}`;
            const slug = slugify(`${dur}-min-${eqKey}-${focus.key}-${level}${variant ? '-b' : ''}`);
            const minSets = Math.min(...items.map((i) => i.sets));
            const maxSets = Math.max(...items.map((i) => i.sets));
            const setsLabel = focus.timed
              ? `${items[0].sets} round${items[0].sets > 1 ? 's' : ''} of 40s work / 20s rest`
              : minSets === maxSets
                ? `${minSets} set${minSets > 1 ? 's' : ''} each`
                : `${minSets}–${maxSets} sets each`;
            out.push({
              id: 'wo_' + slug,
              slug,
              title,
              description: `${focus.describe}. ${n} exercises, ${setsLabel}, about ${dur} minutes. ${equipment.length ? 'Equipment: ' + equipment.join(', ') + '.' : 'No equipment needed.'}`,
              category: level === 'beginner' && focus.category === 'strength' && eqKey === 'bodyweight' ? 'beginner' : focus.category === 'strength' && eqKey === 'bodyweight' ? 'bodyweight' : focus.category,
              goals: focus.goals,
              difficulty: level,
              durationMin: dur,
              location: focus.category === 'mobility' || focus.category === 'recovery' ? 'anywhere' : profile.location,
              impact,
              equipment,
              muscleGroups: [...new Set(chosen.flatMap((x) => x.primary))],
              accessibility: anyHigh ? [] : ['no-jumping'],
              access: level === 'beginner' && dur <= 20 && eqKey === 'bodyweight' ? 'FREE' : 'PREMIUM',
              items,
              focus: focus.key,
              equip: eqKey,
            });
          }
        }
  return out;
}

// ───────────────────────── programmes ─────────────────────────

interface GenProgramme {
  id: string;
  slug: string;
  title: string;
  description: string;
  weeks: number;
  difficulty: string;
  goal: string;
  prerequisites: string;
  progression: string;
  completionCriteria: string;
  schedule: Array<{ week: number; day: number; workoutId: string | null }>;
}

const PROGRAMME_PLANS = [
  { key: 'strength', label: 'Strength', goal: 'build-muscle', focuses: ['full-body', 'upper-body', 'lower-body', 'push', 'pull', 'glutes-legs'] },
  { key: 'fat-loss', label: 'Fat Loss', goal: 'lose-weight', focuses: ['hiit', 'full-body', 'low-impact', 'conditioning'] },
  { key: 'fitness', label: 'All-Round Fitness', goal: 'get-fit', focuses: ['full-body', 'core', 'low-impact', 'mobility'] },
  { key: 'mobility', label: 'Mobility & Recovery', goal: 'mobility', focuses: ['mobility', 'stretch', 'core'] },
  { key: 'endurance', label: 'Endurance', goal: 'endurance', focuses: ['conditioning', 'hiit', 'full-body'] },
];

function buildProgrammes(workouts: GenWorkout[]): GenProgramme[] {
  const out: GenProgramme[] = [];
  for (const plan of PROGRAMME_PLANS)
    for (const eq of ['bodyweight', 'dumbbells', 'home', 'gym'])
      for (const level of LEVELS)
        for (const weeks of [4, 6, 8]) {
          const pool = workouts.filter(
            (w) => plan.focuses.includes(w.focus) && (w.equip === eq || w.equip === 'bodyweight') && w.difficulty === level && w.durationMin >= 20 && w.durationMin <= 45,
          );
          const distinctFocus = new Set(pool.map((w) => w.focus));
          if (pool.length < 6 || distinctFocus.size < 2) continue;
          const r = rng(`prog|${plan.key}|${eq}|${level}|${weeks}`);
          const rotation = shuffle(r, pool).slice(0, 6);
          const schedule: GenProgramme['schedule'] = [];
          let k = 0;
          for (let week = 1; week <= weeks; week++)
            for (let day = 1; day <= 7; day++) {
              const training = [1, 3, 5].includes(day);
              schedule.push({ week, day, workoutId: training ? rotation[k++ % rotation.length].id : null });
            }
          const eqLabel = EQUIP_PROFILES[eq].label;
          const slug = slugify(`${weeks}-week-${plan.key}-${eq}-${level}`);
          out.push({
            id: 'pg_' + slug,
            slug,
            title: `${weeks}-Week ${plan.label}: ${eqLabel} ${LEVEL_NAME[level]}`,
            description: `${weeks} weeks, three sessions a week (Mon/Wed/Fri) with planned rest days, rotating ${rotation.length} ${level} workouts.`,
            weeks,
            difficulty: level,
            goal: plan.goal,
            prerequisites: level === 'beginner' ? 'None. Suitable if you are new to training.' : level === 'intermediate' ? 'Comfortable with basic movements for 2–3 months.' : 'Consistent training for 6+ months with good technique.',
            progression: 'When a session feels manageable, add one set or two reps per exercise the following week. Keep rest days as rest.',
            completionCriteria: 'Complete at least 80% of scheduled sessions.',
            schedule,
          });
        }
  return out;
}

// ───────────────────────── foods (USDA) ─────────────────────────

interface UsdaFood {
  fdcId: number;
  description: string;
  foodCategory?: { description: string };
  foodNutrients: Array<{ amount?: number; nutrient: { number: string } }>;
}
interface Per100 { kcal: number; protein: number; fat: number; carbs: number; fiber: number | null }

function per100(f: UsdaFood): Per100 | null {
  const v = (num: string) => f.foodNutrients.find((n) => n.nutrient.number === num)?.amount;
  let kcal = v('208');
  if (kcal === undefined) {
    const kj = v('268');
    if (kj !== undefined) kcal = kj / 4.184;
  }
  const protein = v('203'), fat = v('204'), carbs = v('205');
  if (kcal === undefined || protein === undefined || fat === undefined || carbs === undefined) return null;
  return { kcal, protein, fat, carbs, fiber: v('291') ?? null };
}

// ───────────────────────── meals ─────────────────────────

type Diet = 'vegan' | 'vegetarian' | 'egg' | 'meat';
interface Ing {
  key: string;
  usda: string; // exact USDA description prefix
  label: string; // how it reads in an ingredient list
  grams: number; // default portion
  diet: Diet;
  allergens: string[];
  minutes?: number;
}

const I = (key: string, usda: string, label: string, grams: number, diet: Diet, allergens: string[] = [], minutes = 0): Ing => ({ key, usda, label, grams, diet, allergens, minutes });

const BASES = {
  'white-rice': I('white-rice', 'Rice, white, long-grain, regular, enriched, cooked', 'cooked white rice', 150, 'vegan', [], 20),
  'brown-rice': I('brown-rice', 'Rice, brown, medium-grain, cooked', 'cooked brown rice', 150, 'vegan', [], 35),
  roti: I('roti', 'Wheat flour, whole-grain', 'whole-wheat flour, made into 2 rotis', 60, 'vegan', ['gluten'], 20),
  millet: I('millet', 'Millet, cooked', 'cooked millet', 150, 'vegan', [], 25),
  quinoa: I('quinoa', 'Quinoa, cooked', 'cooked quinoa', 150, 'vegan', [], 20),
  pasta: I('pasta', 'Pasta, whole-wheat, cooked', 'cooked whole-wheat pasta', 150, 'vegan', ['gluten'], 15),
  couscous: I('couscous', 'Couscous, cooked', 'cooked couscous', 150, 'vegan', ['gluten'], 10),
  potato: I('potato', 'Potatoes, boiled, cooked without skin, flesh, without salt', 'boiled potato', 180, 'vegan', [], 25),
  'sweet-potato': I('sweet-potato', 'Sweet potato, cooked, baked in skin, flesh, without salt', 'baked sweet potato', 180, 'vegan', [], 40),
};
const PROTEINS = {
  dal: I('dal', 'Lentils, mature seeds, cooked, boiled, without salt', 'cooked lentils', 180, 'vegan', [], 30),
  chana: I('chana', 'Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt', 'cooked chickpeas', 150, 'vegan', [], 40),
  rajma: I('rajma', 'Beans, kidney, red, mature seeds, cooked, boiled, without salt', 'cooked red kidney beans', 150, 'vegan', [], 40),
  moong: I('moong', 'Mung beans, mature seeds, cooked, boiled, without salt', 'cooked mung beans', 150, 'vegan', [], 30),
  'black-beans': I('black-beans', 'Beans, black, mature seeds, cooked, boiled, without salt', 'cooked black beans', 150, 'vegan', [], 40),
  tofu: I('tofu', 'Tofu, raw, firm, prepared with calcium sulfate', 'firm tofu', 120, 'vegan', ['soy'], 15),
  egg: I('egg', 'Egg, whole, cooked, hard-boiled', 'hard-boiled eggs (2)', 100, 'egg', ['egg'], 12),
  chicken: I('chicken', 'Chicken, broilers or fryers, breast, meat only, cooked, roasted', 'cooked chicken breast', 120, 'meat', [], 30),
  salmon: I('salmon', 'Fish, salmon, Atlantic, farmed, cooked, dry heat', 'cooked salmon', 120, 'meat', ['fish'], 20),
  tilapia: I('tilapia', 'Fish, tilapia, cooked, dry heat', 'cooked tilapia', 130, 'meat', ['fish'], 20),
  prawn: I('prawn', 'Crustaceans, shrimp, cooked', 'cooked prawns', 120, 'meat', ['shellfish'], 10),
  cottage: I('cottage', 'Cheese, cottage, lowfat, 2% milkfat', 'low-fat cottage cheese', 150, 'vegetarian', ['dairy'], 0),
};
const VEG = {
  spinach: I('spinach', 'Spinach, cooked, boiled, drained, without salt', 'cooked spinach', 90, 'vegan'),
  okra: I('okra', 'Okra, cooked, boiled, drained, without salt', 'okra (bhindi)', 90, 'vegan'),
  cauliflower: I('cauliflower', 'Cauliflower, cooked, boiled, drained, without salt', 'cauliflower', 90, 'vegan'),
  cabbage: I('cabbage', 'Cabbage, cooked, boiled, drained, without salt', 'cabbage', 90, 'vegan'),
  peas: I('peas', 'Peas, green, frozen, cooked, boiled, drained, without salt', 'green peas', 70, 'vegan'),
  carrot: I('carrot', 'Carrots, cooked, boiled, drained, without salt', 'carrots', 80, 'vegan'),
  eggplant: I('eggplant', 'Eggplant, cooked, boiled, drained, without salt', 'eggplant (baingan)', 90, 'vegan'),
  gourd: I('gourd', 'Gourd, white-flowered (calabash), cooked, boiled, drained, without salt', 'bottle gourd (lauki)', 100, 'vegan'),
  pumpkin: I('pumpkin', 'Pumpkin, cooked, boiled, drained, without salt', 'pumpkin', 90, 'vegan'),
  'green-beans': I('green-beans', 'Beans, snap, green, cooked, boiled, drained, without salt', 'green beans', 80, 'vegan'),
  broccoli: I('broccoli', 'Broccoli, cooked, boiled, drained, without salt', 'broccoli', 90, 'vegan'),
  pepper: I('pepper', 'Peppers, sweet, red, raw', 'red bell pepper', 80, 'vegan'),
  mushroom: I('mushroom', 'Mushrooms, white, cooked, boiled, drained, without salt', 'mushrooms', 80, 'vegan'),
  tomato: I('tomato', 'Tomatoes, red, ripe, raw, year round average', 'tomato', 80, 'vegan'),
  cucumber: I('cucumber', 'Cucumber, with peel, raw', 'cucumber', 80, 'vegan'),
};
const ONION = I('onion', 'Onions, raw', 'onion', 40, 'vegan');
const FATS = {
  ghee: I('ghee', 'Butter, Clarified butter (ghee)', 'ghee', 7, 'vegetarian', ['dairy']),
  'mustard-oil': I('mustard-oil', 'Oil, mustard', 'mustard oil', 7, 'vegan'),
  'coconut-oil': I('coconut-oil', 'Oil, coconut', 'coconut oil', 7, 'vegan'),
  'olive-oil': I('olive-oil', 'Oil, olive, salad or cooking', 'olive oil', 7, 'vegan'),
};
const TOPPINGS = {
  peanuts: I('peanuts', 'Peanuts, all types, dry-roasted, without salt', 'roasted peanuts', 15, 'vegan', ['peanut']),
  almonds: I('almonds', 'Nuts, almonds', 'almonds', 15, 'vegan', ['tree-nut']),
  cashews: I('cashews', 'Nuts, cashew nuts, raw', 'cashews', 15, 'vegan', ['tree-nut']),
  walnuts: I('walnuts', 'Nuts, walnuts, english', 'walnuts', 15, 'vegan', ['tree-nut']),
  flax: I('flax', 'Seeds, flaxseed', 'flaxseed', 10, 'vegan'),
  chia: I('chia', 'Seeds, chia seeds, dried', 'chia seeds', 10, 'vegan'),
  'pumpkin-seeds': I('pumpkin-seeds', 'Seeds, pumpkin and squash seed kernels, dried', 'pumpkin seeds', 15, 'vegan'),
  sesame: I('sesame', 'Seeds, sesame seed kernels, toasted, without salt added (decorticated)', 'toasted sesame seeds', 10, 'vegan', ['sesame']),
  tahini: I('tahini', 'Seeds, sesame butter, tahini, type of kernels unspecified', 'tahini', 15, 'vegan', ['sesame']),
  'peanut-butter': I('peanut-butter', 'Peanut butter, smooth style, without salt', 'peanut butter', 16, 'vegan', ['peanut']),
};
const FRUIT = {
  banana: I('banana', 'Bananas, raw', 'banana', 120, 'vegan'),
  apple: I('apple', 'Apples, raw, with skin', 'apple', 150, 'vegan'),
  mango: I('mango', 'Mangos, raw', 'mango', 150, 'vegan'),
  papaya: I('papaya', 'Papayas, raw', 'papaya', 150, 'vegan'),
  orange: I('orange', 'Oranges, raw, all commercial varieties', 'orange', 150, 'vegan'),
  strawberries: I('strawberries', 'Strawberries, raw', 'strawberries', 150, 'vegan'),
  blueberries: I('blueberries', 'Blueberries, raw', 'blueberries', 100, 'vegan'),
  guava: I('guava', 'Guavas, common, raw', 'guava', 120, 'vegan'),
  pomegranate: I('pomegranate', 'Pomegranates, raw', 'pomegranate seeds', 100, 'vegan'),
  dates: I('dates', 'Dates, medjool', 'medjool date (1)', 24, 'vegan'),
};
const BREAKFAST = {
  oats: I('oats', 'Cereals, oats, regular and quick, not fortified, dry', 'rolled oats', 50, 'vegan', ['gluten'], 10),
  milk: I('milk', 'Milk, reduced fat, fluid, 2% milkfat, with added vitamin A and vitamin D', '2% milk', 200, 'vegetarian', ['dairy']),
  soymilk: I('soymilk', 'Soymilk, original and vanilla, unfortified', 'unsweetened soy milk', 200, 'vegan', ['soy']),
  yogurt: I('yogurt', 'Yogurt, plain, low fat', 'low-fat plain yogurt (curd)', 150, 'vegetarian', ['dairy']),
  'greek-yogurt': I('greek-yogurt', 'Yogurt, Greek, plain, nonfat', 'non-fat Greek yogurt', 170, 'vegetarian', ['dairy']),
  'scrambled-egg': I('scrambled-egg', 'Egg, whole, cooked, scrambled', 'scrambled eggs (2)', 120, 'egg', ['egg'], 10),
  bread: I('bread', 'Bread, whole-wheat, commercially prepared', 'whole-wheat bread (2 slices)', 60, 'vegan', ['gluten']),
  honey: I('honey', 'Honey', 'honey', 10, 'vegetarian'),
};

interface GenMeal {
  id: string;
  slug: string;
  title: string;
  description: string;
  mealType: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  cookMinutes: number;
  dietary: string[];
  allergens: string[];
  ingredients: string[];
  steps: string[];
  access: string;
}

const INDIAN_DISH: Record<string, string> = {
  dal: 'Dal', chana: 'Chana masala', rajma: 'Rajma', moong: 'Moong dal', tofu: 'Tofu curry', egg: 'Egg curry',
  chicken: 'Chicken curry', tilapia: 'Fish curry', prawn: 'Prawn curry', 'black-beans': 'Black bean curry', salmon: 'Salmon curry', cottage: 'Cottage cheese curry',
};
const BASE_NAME: Record<string, string> = {
  'white-rice': 'rice', 'brown-rice': 'brown rice', roti: 'roti', millet: 'millet', quinoa: 'quinoa', pasta: 'whole-wheat pasta', couscous: 'couscous', potato: 'potatoes', 'sweet-potato': 'sweet potato',
};

class MealBuilder {
  constructor(private foods: Map<string, Per100>) {}
  n(i: Ing, grams: number) {
    const p = this.foods.get(i.usda);
    if (!p) throw new Error(`USDA food not found: ${i.usda}`);
    const f = grams / 100;
    return { kcal: p.kcal * f, protein: p.protein * f, fat: p.fat * f, carbs: p.carbs * f, fiber: (p.fiber ?? 0) * f };
  }
  make(opts: {
    slug: string;
    title: string;
    description: string;
    mealType: string;
    parts: Array<[Ing, number]>;
    steps: string[];
    extraMinutes?: number;
  }): GenMeal {
    const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
    for (const [ing, g] of opts.parts) {
      const v = this.n(ing, g);
      for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += v[k];
    }
    const diets = opts.parts.map(([i]) => i.diet);
    const dietary = diets.includes('meat') ? [] : diets.includes('egg') ? ['eggetarian'] : diets.every((d) => d === 'vegan') ? ['vegan', 'vegetarian'] : ['vegetarian'];
    const allergens = [...new Set(opts.parts.flatMap(([i]) => i.allergens))].sort();
    const cookMinutes = Math.max(5, ...opts.parts.map(([i]) => i.minutes ?? 0)) + (opts.extraMinutes ?? 0);
    return {
      id: 'ml_' + opts.slug,
      slug: opts.slug,
      title: opts.title,
      description: opts.description,
      mealType: opts.mealType,
      calories: Math.round(totals.kcal),
      proteinG: round1(totals.protein),
      carbsG: round1(totals.carbs),
      fatG: round1(totals.fat),
      fiberG: round1(totals.fiber),
      cookMinutes,
      dietary,
      allergens,
      ingredients: opts.parts.map(([i, g]) => `${Math.round(g)} g ${i.label}`),
      steps: opts.steps,
      access: hash(opts.slug) % 12 === 0 ? 'FREE' : 'PREMIUM',
    };
  }
}

const SIZES = [
  { key: 'light', label: 'Light', factor: 0.75 },
  { key: 'regular', label: '', factor: 1 },
  { key: 'hearty', label: 'Hearty', factor: 1.3 },
];

function buildMeals(foods: Map<string, Per100>, targets: { main: number; breakfast: number; snack: number }): GenMeal[] {
  const b = new MealBuilder(foods);
  const out = new Map<string, GenMeal>();
  // Titles must be unique: two meals that differ only in an unnamed detail (cooking fat, topping)
  // would look like duplicates to members.
  const titles = new Set<string>();
  const add = (m: GenMeal) => {
    const t = m.title.toLowerCase();
    if (out.has(m.slug) || titles.has(t)) return;
    titles.add(t);
    out.set(m.slug, m);
  };

  // Main meals (lunch / dinner): Indian-style curries and global bowls.
  const indian = { bases: ['white-rice', 'brown-rice', 'roti', 'millet'], proteins: ['dal', 'chana', 'rajma', 'moong', 'tofu', 'egg', 'chicken', 'tilapia', 'prawn'], veg: ['spinach', 'okra', 'cauliflower', 'cabbage', 'peas', 'carrot', 'eggplant', 'gourd', 'pumpkin', 'green-beans', 'tomato'], fats: ['ghee', 'mustard-oil', 'coconut-oil'] };
  const bowls = { bases: ['quinoa', 'brown-rice', 'couscous', 'pasta', 'sweet-potato', 'potato', 'millet'], proteins: ['chana', 'black-beans', 'tofu', 'chicken', 'salmon', 'egg', 'prawn', 'cottage', 'dal'], veg: ['broccoli', 'pepper', 'mushroom', 'spinach', 'carrot', 'green-beans', 'cucumber', 'tomato', 'peas'], fats: ['olive-oil'], toppings: ['sesame', 'pumpkin-seeds', 'almonds', 'tahini', 'flax', 'walnuts', 'peanuts'] };
  const r = rng('meals:main');
  let guard = 0;
  while ([...out.values()].filter((m) => m.mealType === 'lunch' || m.mealType === 'dinner').length < targets.main && guard++ < targets.main * 30) {
    const style = r() < 0.55 ? 'indian' : 'bowl';
    const set = style === 'indian' ? indian : bowls;
    const baseKey = pick(r, set.bases), protKey = pick(r, set.proteins);
    const [v1, v2] = shuffle(r, set.veg).slice(0, 2);
    const fatKey = pick(r, set.fats);
    const size = pick(r, SIZES);
    const mealType = r() < 0.5 ? 'lunch' : 'dinner';
    const base = BASES[baseKey as keyof typeof BASES], prot = PROTEINS[protKey as keyof typeof PROTEINS];
    const veg1 = VEG[v1 as keyof typeof VEG], veg2 = VEG[v2 as keyof typeof VEG], fat = FATS[fatKey as keyof typeof FATS];
    const parts: Array<[Ing, number]> = [
      [base, base.grams * size.factor],
      [prot, prot.grams * size.factor],
      [veg1, veg1.grams],
      [veg2, veg2.grams],
      [fat, fat.grams],
    ];
    let title: string, steps: string[], topping: Ing | undefined;
    if (style === 'indian') {
      parts.push([ONION, ONION.grams]);
      title = `${INDIAN_DISH[protKey]} with ${veg1.label.replace(/ \(.*\)/, '')} & ${veg2.label.replace(/ \(.*\)/, '')}, ${BASE_NAME[baseKey]}`;
      steps = [
        `Heat the ${fat.label} and soften the chopped onion with your usual spices (cumin, turmeric, chilli, garam masala) and a little salt.`,
        `Add the ${veg1.label} and ${veg2.label}; cook until tender.`,
        `Stir in the ${prot.label} with a splash of water and simmer for 5–10 minutes.`,
        baseKey === 'roti' ? 'Knead the flour with water, roll out and cook the rotis on a hot tawa.' : `Serve with the ${base.label}.`,
      ];
    } else {
      topping = TOPPINGS[pick(r, bowls.toppings) as keyof typeof TOPPINGS];
      parts.push([topping, topping.grams]);
      title = `${capFirst(BASE_NAME[baseKey])} bowl with ${prot.label.replace(/^(cooked|firm|low-fat) /, '').replace(/ \(2\)$/, '')}, ${veg1.label} & ${veg2.label}`;
      steps = [
        `Prepare the ${base.label}.`,
        `Cook the ${veg1.label} and ${veg2.label} in the ${fat.label} until just tender, or serve raw where suitable.`,
        `Add the ${prot.label}, season to taste and top with ${topping.label}.`,
      ];
    }
    if (size.label) title = `${size.label} ${lowerFirst(title)}`;
    const slug = slugify(`${style}-${protKey}-${baseKey}-${v1}-${v2}-${fatKey}-${topping?.key ?? 'x'}-${size.key}-${mealType}`);
    add(b.make({ slug, title, description: `${style === 'indian' ? 'Home-style Indian' : 'Balanced'} ${mealType}${size.label ? ` (${size.label.toLowerCase()} portion)` : ''}. Nutrition is calculated from USDA reference values and varies with preparation.`, mealType, parts, steps, extraMinutes: 10 }));
  }

  // Breakfasts.
  const rb = rng('meals:breakfast');
  guard = 0;
  while ([...out.values()].filter((m) => m.mealType === 'breakfast').length < targets.breakfast && guard++ < targets.breakfast * 30) {
    const kind = pick(rb, ['oats', 'yogurt', 'eggs', 'tofu'] as const);
    const fruit = FRUIT[pick(rb, Object.keys(FRUIT)) as keyof typeof FRUIT];
    const top = TOPPINGS[pick(rb, ['almonds', 'walnuts', 'chia', 'flax', 'pumpkin-seeds', 'peanut-butter', 'cashews']) as keyof typeof TOPPINGS];
    let parts: Array<[Ing, number]>, title: string, steps: string[], slug: string;
    if (kind === 'oats') {
      const liquid = rb() < 0.6 ? BREAKFAST.milk : BREAKFAST.soymilk;
      parts = [[BREAKFAST.oats, 50], [liquid, 200], [fruit, fruit.grams], [top, top.grams]];
      title = `Oats with ${fruit.label} & ${top.label}${liquid.key === 'soymilk' ? ' (soy milk)' : ''}`;
      steps = [`Simmer the oats in the ${liquid.label} for 5 minutes, stirring.`, `Top with ${fruit.label} and ${top.label}.`];
      slug = slugify(`oats-${liquid.key}-${fruit.key}-${top.key}`);
    } else if (kind === 'yogurt') {
      const y = rb() < 0.5 ? BREAKFAST.yogurt : BREAKFAST['greek-yogurt'];
      const honey = rb() < 0.4;
      parts = [[y, y.grams], [fruit, fruit.grams], [top, top.grams], ...(honey ? [[BREAKFAST.honey, 10] as [Ing, number]] : [])];
      title = `${y.key === 'greek-yogurt' ? 'Greek yogurt' : 'Curd'} bowl with ${fruit.label} & ${top.label}${honey ? ', honey' : ''}`;
      steps = [`Spoon the ${y.label} into a bowl.`, `Top with ${fruit.label}, ${top.label}${honey ? ' and a drizzle of honey' : ''}.`];
      slug = slugify(`yogurt-${y.key}-${fruit.key}-${top.key}-${honey ? 'honey' : 'plain'}`);
    } else {
      const [v1, v2] = shuffle(rb, ['spinach', 'tomato', 'mushroom', 'pepper', 'onion'] as const).slice(0, 2);
      const vegs = [v1, v2].map((k) => (k === 'onion' ? ONION : VEG[k as keyof typeof VEG]));
      const prot = kind === 'eggs' ? BREAKFAST['scrambled-egg'] : PROTEINS.tofu;
      const fat = rb() < 0.5 ? FATS['olive-oil'] : FATS.ghee;
      const carb = rb() < 0.5 ? BREAKFAST.bread : BASES.roti;
      parts = [[prot, prot.grams], [vegs[0], 60], [vegs[1], 60], [fat, 5], [carb, carb.grams]];
      title = `${kind === 'eggs' ? 'Masala egg scramble' : 'Tofu bhurji'} with ${vegs[0].label} & ${vegs[1].label}, ${carb.key === 'bread' ? 'toast' : 'roti'}`;
      steps = [`Warm the ${fat.label} and cook the ${vegs[0].label} and ${vegs[1].label} for 3–4 minutes.`, `Add the ${kind === 'eggs' ? 'beaten eggs and scramble gently' : 'crumbled tofu with turmeric and salt'} until cooked through.`, `Serve with ${carb.key === 'bread' ? 'toasted whole-wheat bread' : 'freshly made rotis'}.`];
      slug = slugify(`${kind}-scramble-${v1}-${v2}-${fat.key}-${carb.key}`);
    }
    add(b.make({ slug, title, description: 'Breakfast. Nutrition is calculated from USDA reference values and varies with preparation.', mealType: 'breakfast', parts, steps }));
  }

  // Snacks.
  const rs = rng('meals:snack');
  guard = 0;
  while ([...out.values()].filter((m) => m.mealType === 'snack').length < targets.snack && guard++ < targets.snack * 30) {
    const kind = pick(rs, ['fruit-nut', 'yogurt-fruit', 'chickpea', 'cottage-fruit', 'egg-veg', 'pb-fruit'] as const);
    const fruit = FRUIT[pick(rs, Object.keys(FRUIT)) as keyof typeof FRUIT];
    const nut = TOPPINGS[pick(rs, ['almonds', 'walnuts', 'cashews', 'peanuts', 'pumpkin-seeds']) as keyof typeof TOPPINGS];
    let parts: Array<[Ing, number]>, title: string, steps: string[], slug: string;
    switch (kind) {
      case 'fruit-nut':
        parts = [[fruit, fruit.grams], [nut, 20]];
        title = `${titleCase(fruit.label)} with ${nut.label}`;
        steps = [`Wash and cut the ${fruit.label}.`, `Serve with a small handful of ${nut.label}.`];
        slug = slugify(`snack-${fruit.key}-${nut.key}`);
        break;
      case 'yogurt-fruit':
        parts = [[BREAKFAST.yogurt, 120], [fruit, fruit.grams * 0.7]];
        title = `Curd with ${fruit.label}`;
        steps = ['Spoon the curd into a bowl.', `Top with chopped ${fruit.label}.`];
        slug = slugify(`snack-curd-${fruit.key}`);
        break;
      case 'chickpea': {
        const [v1, v2] = shuffle(rs, ['cucumber', 'tomato', 'carrot', 'pepper'] as const).slice(0, 2);
        parts = [[PROTEINS.chana, 90], [VEG[v1], 50], [VEG[v2], 50], [ONION, 20]];
        title = `Chana chaat with ${VEG[v1].label} & ${VEG[v2].label}`;
        steps = ['Toss the chickpeas with the chopped vegetables and onion.', 'Season with lemon juice, chaat masala and salt.'];
        slug = slugify(`snack-chana-chaat-${v1}-${v2}`);
        break;
      }
      case 'cottage-fruit':
        parts = [[PROTEINS.cottage, 120], [fruit, fruit.grams * 0.7]];
        title = `Cottage cheese with ${fruit.label}`;
        steps = ['Spoon the cottage cheese into a bowl.', `Add chopped ${fruit.label}.`];
        slug = slugify(`snack-cottage-${fruit.key}`);
        break;
      case 'egg-veg': {
        const v = pick(rs, ['cucumber', 'tomato', 'carrot', 'pepper'] as const);
        parts = [[PROTEINS.egg, 100], [VEG[v], 80]];
        title = `Boiled eggs with ${VEG[v].label}`;
        steps = ['Boil the eggs for 10 minutes, cool and peel.', `Serve with sliced ${VEG[v].label}, salt and pepper.`];
        slug = slugify(`snack-eggs-${v}`);
        break;
      }
      default:
        parts = [[TOPPINGS['peanut-butter'], 16], [fruit, fruit.grams]];
        title = `${titleCase(fruit.label)} with peanut butter`;
        steps = [`Slice the ${fruit.label}.`, 'Serve with a tablespoon of peanut butter.'];
        slug = slugify(`snack-pb-${fruit.key}`);
    }
    add(b.make({ slug, title, description: 'Snack. Nutrition is calculated from USDA reference values.', mealType: 'snack', parts, steps }));
  }
  return [...out.values()];
}

// ───────────────────────── main ─────────────────────────

async function main() {
  const dataDir = path.resolve(DATA_DIR!);
  const rawEx: RawExercise[] = JSON.parse(fs.readFileSync(path.join(dataDir, 'exercises.json'), 'utf8'));
  const usdaFile = fs.readdirSync(path.join(dataDir, 'usda')).find((f) => f.endsWith('.json'));
  if (!usdaFile) throw new Error('USDA JSON not found in <data>/usda');
  const usda: UsdaFood[] = JSON.parse(fs.readFileSync(path.join(dataDir, 'usda', usdaFile), 'utf8')).SRLegacyFoods;

  // Exercises
  const exercises = buildExercises(rawEx);
  const byMuscle = new Map<string, Ex[]>();
  for (const x of exercises) for (const m of x.primary) byMuscle.set(m, [...(byMuscle.get(m) ?? []), x]);

  // Foods (skip baby foods; they are not relevant to adult meal tracking)
  const foodRows: Array<Record<string, unknown>> = [];
  const byDescription = new Map<string, Per100>();
  for (const f of usda) {
    const p = per100(f);
    if (!p) continue;
    byDescription.set(f.description, p);
    if (f.foodCategory?.description === 'Baby Foods') continue;
    foodRows.push({
      id: `usda_${f.fdcId}`,
      name: f.description,
      category: f.foodCategory?.description ?? null,
      portionUnit: 'g',
      portionSize: 100,
      calories: round1(p.kcal),
      proteinG: round1(p.protein),
      carbsG: round1(p.carbs),
      fatG: round1(p.fat),
      fiberG: p.fiber === null ? null : round1(p.fiber),
      source: SOURCE_USDA,
      isEstimate: false,
    });
  }
  // Ingredient lookups use exact descriptions, falling back to a unique prefix match.
  const foods = new Map<string, Per100>();
  const allIngs = [...Object.values(BASES), ...Object.values(PROTEINS), ...Object.values(VEG), ONION, ...Object.values(FATS), ...Object.values(TOPPINGS), ...Object.values(FRUIT), ...Object.values(BREAKFAST)];
  const missing: string[] = [];
  for (const ing of allIngs) {
    const exact = byDescription.get(ing.usda);
    const prefix = exact ? null : usda.filter((f) => f.description.startsWith(ing.usda));
    const p = exact ?? (prefix && prefix.length >= 1 ? per100(prefix[0]) : null);
    if (!p) missing.push(ing.usda);
    else foods.set(ing.usda, p);
  }
  if (missing.length) throw new Error('USDA ingredients not found:\n  ' + missing.join('\n  '));

  const workouts = buildWorkouts(exercises);
  const programmes = buildProgrammes(workouts);
  const meals = buildMeals(foods, { main: 2400, breakfast: 400, snack: 200 });
  const usedExerciseIds = new Set(workouts.flatMap((w) => w.items.map((i) => i.ex.id)));

  const summary = {
    exercises: exercises.length,
    exercisesUsedInWorkouts: usedExerciseIds.size,
    workouts: workouts.length,
    workoutExercises: workouts.reduce((s, w) => s + w.items.length, 0),
    programmes: programmes.length,
    meals: meals.length,
    mealsByType: meals.reduce<Record<string, number>>((a, m) => ((a[m.mealType] = (a[m.mealType] ?? 0) + 1), a), {}),
    foods: foodRows.length,
    freeWorkouts: workouts.filter((w) => w.access === 'FREE').length,
    freeMeals: meals.filter((m) => m.access === 'FREE').length,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (DRY_RUN) {
    const r = rng('samples');
    console.log('\nSample workouts:');
    for (const w of shuffle(r, workouts).slice(0, 4))
      console.log(`- ${w.title} [${w.access}] ${w.impact} impact\n  ${w.description}\n  ${w.items.map((i) => `${i.ex.raw.name} ${i.sets}×${i.reps ?? i.durationSec + 's'}`).join(' | ')}`);
    console.log('\nSample meals:');
    for (const m of shuffle(r, meals).slice(0, 6))
      console.log(`- ${m.title} (${m.mealType}) ${m.calories} kcal P${m.proteinG} C${m.carbsG} F${m.fatG} fibre ${m.fiberG} | ${m.dietary.join('/') || 'non-veg'} | allergens: ${m.allergens.join(', ') || 'none'}\n  ${m.ingredients.join('; ')}`);
    console.log('\nSample programme:', programmes[0]?.title, '-', programmes[0]?.description);
    console.log('\nDry run only: nothing was written.');
    return;
  }

  const prisma = new PrismaClient();
  const t0 = Date.now();
  const batch = async <T,>(label: string, rows: T[], size: number, fn: (chunk: T[]) => Promise<{ count: number }>) => {
    let inserted = 0;
    for (let i = 0; i < rows.length; i += size) inserted += (await fn(rows.slice(i, i + size))).count;
    console.log(`${label}: ${inserted} new of ${rows.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  };
  try {
    if (PRUNE) {
      // Never touches published or archived items, items edited by hand (source changes on manual edit
      // only if reviewers change it), or anything not created by this importer.
      const unpublished = { in: ['IN_REVIEW', 'DRAFT'] };
      const meals_ = await prisma.meal.deleteMany({ where: { source: SOURCE_MEAL, status: unpublished, slug: { notIn: meals.map((m) => m.slug) } } });
      const progs = await prisma.programme.deleteMany({ where: { source: SOURCE_WORKOUT, status: unpublished, slug: { notIn: programmes.map((p) => p.slug) } } });
      const wos = await prisma.workout.deleteMany({
        where: { source: SOURCE_WORKOUT, status: unpublished, slug: { notIn: workouts.map((w) => w.slug) }, logs: { none: {} }, programmes: { none: {} } },
      });
      console.log(`pruned: ${meals_.count} meals, ${progs.count} programmes, ${wos.count} workouts`);
    }
    await batch('foods', foodRows, 1000, (c) => prisma.food.createMany({ data: c as never, skipDuplicates: true }));
    await batch(
      'exercises',
      exercises,
      400,
      (c) =>
        prisma.exercise.createMany({
          skipDuplicates: true,
          data: c.map((x) => ({
            id: x.id,
            slug: x.slug,
            name: x.raw.name,
            instructions: x.raw.instructions.join('\n'),
            sets: x.sets,
            reps: x.reps,
            durationSec: x.durationSec,
            restSec: x.restSec,
            targetMuscles: x.muscles,
            equipment: x.equipment,
            commonMistakes: [],
            alternatives: alternativesFor(x, exercises, byMuscle),
            safetyCues: SAFETY[['powerlifting', 'olympic weightlifting', 'strongman'].includes(x.raw.category) ? 'heavy' : x.raw.category] ?? SAFETY.strength,
            difficulty: x.level,
            impact: x.impact,
            category: x.raw.category,
            access: x.level === 'beginner' && x.equipment.length === 0 ? 'FREE' : 'PREMIUM',
            status: 'IN_REVIEW',
            source: SOURCE_EX,
          })),
        }),
    );
    await batch('workouts', workouts, 500, (c) =>
      prisma.workout.createMany({
        skipDuplicates: true,
        data: c.map(({ items: _items, focus: _f, equip: _e, ...w }) => ({ ...w, status: 'IN_REVIEW', source: SOURCE_WORKOUT })),
      }),
    );
    const weRows = workouts.flatMap((w) =>
      w.items.map((it, i) => ({ id: `${w.id}_${i + 1}`, workoutId: w.id, exerciseId: it.ex.id, position: i + 1, sets: it.sets, reps: it.reps, durationSec: it.durationSec, restSec: it.restSec })),
    );
    await batch('workout exercises', weRows, 2000, (c) => prisma.workoutExercise.createMany({ data: c, skipDuplicates: true }));
    await batch('programmes', programmes, 200, (c) =>
      prisma.programme.createMany({
        skipDuplicates: true,
        data: c.map(({ schedule: _s, ...p }) => ({ ...p, access: 'PREMIUM', status: 'IN_REVIEW', source: SOURCE_WORKOUT })),
      }),
    );
    const pwRows = programmes.flatMap((p) =>
      p.schedule.map((s) => ({ id: `${p.id}_w${s.week}d${s.day}`, programmeId: p.id, workoutId: s.workoutId, week: s.week, day: s.day, isRestDay: s.workoutId === null })),
    );
    await batch('programme days', pwRows, 2000, (c) => prisma.programmeWorkout.createMany({ data: c, skipDuplicates: true }));
    await batch('meals', meals, 500, (c) =>
      prisma.meal.createMany({ skipDuplicates: true, data: c.map((m) => ({ ...m, region: m.title.match(/Dal|Chana|Rajma|Moong|curry|bhurji|roti|Curd|chaat/i) ? 'India' : null, isEstimate: true, status: 'IN_REVIEW', source: SOURCE_MEAL })) }),
    );
  } finally {
    await prisma.$disconnect();
  }
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(0)}s. Everything new is IN_REVIEW; publish it from the admin Content studio after review.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
