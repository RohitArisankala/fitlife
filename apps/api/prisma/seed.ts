/**
 * Development seed. Staff sign in through the admin console with OTP; outside production the code is
 * shown on screen. Accounts: admin@gym.test, content@gym.test, interviewer@gym.test, finance@gym.test, finance2@gym.test,
 * trainer@gym.test, trainer2@gym.test.
 */
import { PrismaClient } from '@prisma/client';
import { PRODUCTS } from '@gym/shared';

const prisma = new PrismaClient();
const j = (v: unknown) => JSON.stringify(v);
const days = (n: number) => new Date(Date.now() + n * 86400000);

async function main() {
  // Plans
  for (const p of Object.values(PRODUCTS)) {
    await prisma.package.upsert({
      where: { code: p.code },
      create: {
        code: p.code,
        name: p.name,
        pricePaise: p.pricePaise,
        durationDays: p.durationDays,
        rules: j(
          p.kind === 'SUBSCRIPTION'
            ? {}
            : {
                sessionsPerWeek: p.kind === 'GROUP' ? 3 : 2,
                sessionMinutes: p.kind === 'GROUP' ? 60 : 45,
                bookingNoticeHours: 12,
                cancellationWindowHours: 12,
                noShowPolicy: 'Session counts as used after 15 minutes without joining.',
                refundPolicy: 'TO BE CONFIRMED before sale (PRD §13).',
              },
        ),
      },
      update: {},
    });
  }
  if ((await prisma.commission.count()) === 0) await prisma.commission.createMany({
    data: [
      { packageCode: 'PT_PACKAGE', rateBps: 2000 },
      { packageCode: 'GROUP_PACKAGE', rateBps: 2000 },
    ],
  });

  // Staff
  const staff: Array<[string, string, string[]]> = [
    ['admin@gym.test', 'Asha Admin', ['ADMIN']],
    ['content@gym.test', 'Kiran Content', ['CONTENT_EDITOR']],
    ['interviewer@gym.test', 'Ira Interviewer', ['INTERVIEWER']],
    ['finance@gym.test', 'Farhan Finance', ['FINANCE']],
    // A second finance user: payout runs need a different approver from the person who prepared them.
    ['finance2@gym.test', 'Fiona Finance', ['FINANCE']],
  ];
  for (const [email, displayName, roles] of staff) {
    await prisma.user.upsert({ where: { email }, create: { email, displayName, roles: j(roles) }, update: { roles: j(roles) } });
  }

  // Exercises
  const ex = [
    { slug: 'bodyweight-squat', name: 'Bodyweight squat', muscles: ['quads', 'glutes'], eq: [], access: 'FREE', reps: 12, sets: 3 },
    { slug: 'push-up', name: 'Push-up', muscles: ['chest', 'triceps', 'core'], eq: [], access: 'FREE', reps: 10, sets: 3 },
    { slug: 'glute-bridge', name: 'Glute bridge', muscles: ['glutes', 'hamstrings'], eq: [], access: 'FREE', reps: 12, sets: 3 },
    { slug: 'plank', name: 'Plank', muscles: ['core'], eq: [], access: 'FREE', durationSec: 30, sets: 3 },
    { slug: 'march-in-place', name: 'March in place', muscles: ['full-body'], eq: [], access: 'FREE', durationSec: 60, sets: 1 },
    { slug: 'cat-cow', name: 'Cat–cow', muscles: ['spine'], eq: ['mat'], access: 'FREE', reps: 10, sets: 1 },
    { slug: 'reverse-lunge', name: 'Reverse lunge', muscles: ['quads', 'glutes'], eq: [], access: 'PREMIUM', reps: 10, sets: 3 },
    { slug: 'dumbbell-row', name: 'Dumbbell row', muscles: ['back', 'biceps'], eq: ['dumbbells'], access: 'PREMIUM', reps: 10, sets: 3 },
    { slug: 'goblet-squat', name: 'Goblet squat', muscles: ['quads', 'glutes', 'core'], eq: ['dumbbells'], access: 'PREMIUM', reps: 10, sets: 4 },
    { slug: 'burpee', name: 'Burpee', muscles: ['full-body'], eq: [], access: 'PREMIUM', durationSec: 40, sets: 4 },
    { slug: 'mountain-climber', name: 'Mountain climber', muscles: ['core', 'shoulders'], eq: [], access: 'PREMIUM', durationSec: 40, sets: 4 },
    { slug: 'world-greatest-stretch', name: "World's greatest stretch", muscles: ['hips', 'thoracic'], eq: [], access: 'PREMIUM', reps: 5, sets: 2 },
    { slug: 'kettlebell-swing', name: 'Kettlebell swing', muscles: ['glutes', 'hamstrings', 'back'], eq: ['kettlebell'], access: 'PREMIUM', reps: 15, sets: 4 },
    { slug: 'dead-bug', name: 'Dead bug', muscles: ['core'], eq: ['mat'], access: 'PREMIUM', reps: 10, sets: 3 },
  ];
  const exIds: Record<string, string> = {};
  for (const e of ex) {
    const row = await prisma.exercise.upsert({
      where: { slug: e.slug },
      create: {
        slug: e.slug,
        name: e.name,
        instructions: `Set up with control, keep a neutral spine and breathe steadily. Move through a pain-free range for ${e.name.toLowerCase()}.`,
        sets: e.sets,
        reps: e.reps ?? null,
        durationSec: e.durationSec ?? null,
        restSec: 45,
        targetMuscles: e.muscles,
        equipment: e.eq,
        commonMistakes: ['Rushing the movement', 'Holding your breath'],
        alternatives: ['Reduce range of motion', 'Slow the tempo'],
        safetyCues: ['Stop if you feel sharp pain', 'Keep joints aligned'],
        access: e.access,
        status: 'PUBLISHED',
      },
      update: {},
    });
    exIds[e.slug] = row.id;
  }

  // Workouts
  const workouts = [
    { slug: 'beginner-full-body-15', title: 'Beginner full body', cat: 'beginner', dur: 15, diff: 'beginner', impact: 'low', loc: 'home', access: 'FREE', goals: ['get-fit'], exs: ['march-in-place', 'bodyweight-squat', 'push-up', 'glute-bridge', 'plank'] },
    { slug: 'gentle-mobility-10', title: 'Gentle morning mobility', cat: 'mobility', dur: 10, diff: 'beginner', impact: 'low', loc: 'anywhere', access: 'FREE', goals: ['mobility', 'stress-relief'], exs: ['cat-cow', 'glute-bridge', 'march-in-place'] },
    { slug: 'core-basics-12', title: 'Core basics', cat: 'core', dur: 12, diff: 'beginner', impact: 'low', loc: 'home', access: 'FREE', goals: ['get-fit'], exs: ['plank', 'glute-bridge', 'cat-cow'] },
    { slug: 'hiit-burn-20', title: 'HIIT burn', cat: 'hiit', dur: 20, diff: 'intermediate', impact: 'high', loc: 'home', access: 'PREMIUM', goals: ['lose-weight', 'endurance'], exs: ['burpee', 'mountain-climber', 'bodyweight-squat', 'reverse-lunge'] },
    { slug: 'dumbbell-strength-35', title: 'Dumbbell strength', cat: 'strength', dur: 35, diff: 'intermediate', impact: 'medium', loc: 'gym', access: 'PREMIUM', goals: ['build-muscle'], exs: ['goblet-squat', 'dumbbell-row', 'reverse-lunge', 'dead-bug'] },
    { slug: 'kettlebell-power-30', title: 'Kettlebell power', cat: 'strength', dur: 30, diff: 'advanced', impact: 'medium', loc: 'gym', access: 'PREMIUM', goals: ['build-muscle', 'endurance'], exs: ['kettlebell-swing', 'goblet-squat', 'push-up', 'dead-bug'] },
    { slug: 'low-impact-cardio-25', title: 'Low-impact cardio', cat: 'low-impact', dur: 25, diff: 'beginner', impact: 'low', loc: 'home', access: 'PREMIUM', goals: ['lose-weight', 'get-fit'], exs: ['march-in-place', 'bodyweight-squat', 'glute-bridge'] },
    { slug: 'recovery-stretch-15', title: 'Recovery stretch', cat: 'recovery', dur: 15, diff: 'beginner', impact: 'low', loc: 'anywhere', access: 'PREMIUM', goals: ['mobility', 'stress-relief'], exs: ['world-greatest-stretch', 'cat-cow'] },
    { slug: 'yoga-flow-30', title: 'Yoga flow for focus', cat: 'yoga', dur: 30, diff: 'beginner', impact: 'low', loc: 'home', access: 'PREMIUM', goals: ['stress-relief', 'mobility'], exs: ['cat-cow', 'world-greatest-stretch', 'plank'] },
  ];
  const wIds: Record<string, string> = {};
  for (const w of workouts) {
    const row = await prisma.workout.upsert({
      where: { slug: w.slug },
      create: {
        slug: w.slug,
        title: w.title,
        description: `${w.dur}-minute ${w.cat} session designed for ${w.diff} level.`,
        category: w.cat,
        durationMin: w.dur,
        difficulty: w.diff,
        impact: w.impact,
        location: w.loc,
        goals: w.goals,
        muscleGroups: [...new Set(w.exs.flatMap((s) => ex.find((e) => e.slug === s)!.muscles))],
        equipment: [...new Set(w.exs.flatMap((s) => ex.find((e) => e.slug === s)!.eq))],
        accessibility: w.impact === 'low' ? ['no-jumping'] : [],
        access: w.access,
        status: 'PUBLISHED',
        exercises: { create: w.exs.map((s, i) => ({ position: i + 1, exerciseId: exIds[s] })) },
      },
      update: {},
    });
    wIds[w.slug] = row.id;
  }

  // Programmes
  const programmes = [
    { slug: 'first-4-weeks', title: 'Your first 4 weeks', weeks: 4, diff: 'beginner', goal: 'get-fit', access: 'FREE', w: ['beginner-full-body-15', 'gentle-mobility-10', 'core-basics-12'] },
    { slug: 'fat-loss-8-weeks', title: '8-week fat loss', weeks: 8, diff: 'intermediate', goal: 'lose-weight', access: 'PREMIUM', w: ['hiit-burn-20', 'low-impact-cardio-25', 'recovery-stretch-15'] },
    { slug: 'strength-foundations-6', title: 'Strength foundations', weeks: 6, diff: 'intermediate', goal: 'build-muscle', access: 'PREMIUM', w: ['dumbbell-strength-35', 'kettlebell-power-30', 'recovery-stretch-15'] },
  ];
  for (const p of programmes) {
    const exists = await prisma.programme.findUnique({ where: { slug: p.slug } });
    if (exists) continue;
    const sched: Array<{ week: number; day: number; workoutId: string | null; isRestDay: boolean }> = [];
    for (let week = 1; week <= p.weeks; week++)
      for (let day = 1; day <= 7; day++) {
        const idx = [1, 3, 5].indexOf(day);
        sched.push({ week, day, workoutId: idx >= 0 ? wIds[p.w[idx]] : null, isRestDay: idx < 0 });
      }
    await prisma.programme.create({
      data: {
        slug: p.slug,
        title: p.title,
        description: `${p.weeks}-week programme with three sessions a week and planned rest days.`,
        weeks: p.weeks,
        difficulty: p.diff,
        goal: p.goal,
        prerequisites: p.diff === 'beginner' ? 'None' : 'Comfortable with basic bodyweight movements',
        progression: 'Add one set or 2 reps each week when the last session felt manageable.',
        completionCriteria: 'Complete at least 80% of scheduled sessions.',
        access: p.access,
        status: 'PUBLISHED',
        workouts: { create: sched },
      },
    });
  }

  // Meals (regional Indian focus; values are estimates)
  const meals = [
    { slug: 'vegetable-poha', title: 'Vegetable poha', type: 'breakfast', kcal: 320, p: 8, c: 55, f: 8, mins: 15, diet: ['vegetarian', 'vegan'], allergens: ['peanut'], access: 'FREE' },
    { slug: 'moong-dal-chilla', title: 'Moong dal chilla', type: 'breakfast', kcal: 280, p: 16, c: 35, f: 7, mins: 20, diet: ['vegetarian', 'vegan'], allergens: [], access: 'FREE' },
    { slug: 'dal-rice-salad', title: 'Dal, rice and salad', type: 'lunch', kcal: 520, p: 18, c: 85, f: 10, mins: 35, diet: ['vegetarian', 'vegan'], allergens: [], access: 'FREE' },
    { slug: 'paneer-tikka-bowl', title: 'Paneer tikka bowl', type: 'lunch', kcal: 560, p: 30, c: 40, f: 28, mins: 30, diet: ['vegetarian'], allergens: ['dairy'], access: 'PREMIUM' },
    { slug: 'chicken-curry-roti', title: 'Home-style chicken curry with roti', type: 'dinner', kcal: 610, p: 42, c: 50, f: 24, mins: 45, diet: [], allergens: ['gluten'], access: 'PREMIUM' },
    { slug: 'rajma-brown-rice', title: 'Rajma with brown rice', type: 'dinner', kcal: 540, p: 20, c: 88, f: 9, mins: 40, diet: ['vegetarian', 'vegan'], allergens: [], access: 'PREMIUM' },
    { slug: 'egg-bhurji-toast', title: 'Egg bhurji on toast', type: 'breakfast', kcal: 390, p: 22, c: 30, f: 19, mins: 15, diet: ['eggetarian'], allergens: ['egg', 'gluten'], access: 'PREMIUM' },
    { slug: 'sprouts-chaat', title: 'Sprouts chaat', type: 'snack', kcal: 180, p: 11, c: 28, f: 2, mins: 10, diet: ['vegetarian', 'vegan'], allergens: [], access: 'FREE' },
    { slug: 'greek-yogurt-fruit', title: 'Hung curd with fruit and seeds', type: 'snack', kcal: 220, p: 14, c: 24, f: 7, mins: 5, diet: ['vegetarian'], allergens: ['dairy'], access: 'PREMIUM' },
    { slug: 'fish-curry-millet', title: 'Fish curry with millet', type: 'dinner', kcal: 560, p: 38, c: 55, f: 18, mins: 40, diet: [], allergens: ['fish'], access: 'PREMIUM' },
  ];
  for (const m of meals) {
    await prisma.meal.upsert({
      where: { slug: m.slug },
      create: {
        slug: m.slug,
        title: m.title,
        description: `Balanced ${m.type} option. Nutrition values are estimates.`,
        mealType: m.type,
        calories: m.kcal,
        proteinG: m.p,
        carbsG: m.c,
        fatG: m.f,
        cookMinutes: m.mins,
        dietary: m.diet,
        allergens: m.allergens,
        ingredients: ['See full recipe in app'],
        steps: ['Prep ingredients', 'Cook', 'Serve'],
        region: 'India',
        access: m.access,
        status: 'PUBLISHED',
      },
      update: {},
    });
  }

  // A demo trainer who has completed approval and onboarding, plus an open cohort.
  const trainer = await prisma.user.upsert({
    where: { email: 'trainer@gym.test' },
    create: { email: 'trainer@gym.test', displayName: 'Meera Trainer', roles: j(['TRAINER']) },
    update: {},
  });
  await prisma.trainerProfile.upsert({
    where: { userId: trainer.id },
    create: {
      userId: trainer.id,
      bio: 'Certified strength and mobility coach.',
      location: 'Bengaluru',
      languages: j(['English', 'Hindi', 'Kannada']),
      specialities: j(['strength', 'mobility', 'fat-loss']),
      qualifications: j(['ACE Certified Personal Trainer']),
      yearsExperience: 6,
      agreementAcceptedAt: new Date(),
      payoutVerifiedAt: new Date(),
      availability: { create: [1, 3, 5].map((weekday) => ({ weekday, startMin: 7 * 60, endMin: 11 * 60 })) },
    },
    update: {},
  });
  await prisma.trainerApplication.upsert({
    where: { userId: trainer.id },
    create: { userId: trainer.id, status: 'APPROVED', submittedAt: days(-30), decidedAt: days(-20) },
    update: {},
  });
  await prisma.payoutAccount.upsert({
    where: { trainerId: trainer.id },
    create: { trainerId: trainer.id, method: 'UPI', maskedLabel: 'UPI ••••@okaxis', providerToken: 'sim_tok_seed_meera' },
    update: {},
  });

  // A second ready trainer, so substitutions can be tried.
  const trainer2 = await prisma.user.upsert({
    where: { email: 'trainer2@gym.test' },
    create: { email: 'trainer2@gym.test', displayName: 'Rahul Coach', roles: j(['TRAINER']) },
    update: {},
  });
  await prisma.trainerProfile.upsert({
    where: { userId: trainer2.id },
    create: {
      userId: trainer2.id,
      bio: 'Yoga and functional fitness coach.',
      location: 'Pune',
      languages: j(['English', 'Hindi', 'Marathi']),
      specialities: j(['yoga', 'mobility', 'beginners']),
      qualifications: j(['RYT 200']),
      yearsExperience: 4,
      agreementAcceptedAt: new Date(),
      payoutVerifiedAt: new Date(),
      availability: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 17 * 60, endMin: 21 * 60 })) },
      payoutAccount: { create: { method: 'BANK', maskedLabel: 'A/c ••••4821 · HDFC', providerToken: 'sim_tok_seed_rahul' } },
    },
    update: {},
  });
  await prisma.trainerApplication.upsert({
    where: { userId: trainer2.id },
    create: { userId: trainer2.id, status: 'APPROVED', submittedAt: days(-40), decidedAt: days(-25) },
    update: {},
  });

  if ((await prisma.cohort.count()) === 0) {
    const cohort = await prisma.cohort.create({
      data: {
        name: 'January Strong Start',
        trainerId: trainer.id,
        startsAt: days(14),
        endsAt: days(104),
        capacity: 10,
        schedule: 'Mon / Wed / Fri, 7:00 am IST',
        sessionMinutes: 60,
      },
    });
    await prisma.community.create({ data: { kind: 'PROGRAMME', name: 'January Strong Start community', cohortId: cohort.id } });
  }
  if ((await prisma.community.count({ where: { kind: 'MAIN' } })) === 0)
    await prisma.community.create({ data: { kind: 'MAIN', name: 'Community', description: 'Journeys, achievements and challenges. Be kind; keep everything in the app.' } });
  if ((await prisma.community.count({ where: { kind: 'TRAINER' } })) === 0)
    await prisma.community.create({ data: { kind: 'TRAINER', name: 'Trainer community', description: 'Coaching updates and support for FitLife trainers.' } });

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
