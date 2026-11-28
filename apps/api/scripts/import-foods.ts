/**
 * Food database for the diary:
 *   1. Household measures for USDA foods ("1 cup", "1 medium", "1 slice"), from USDA's own portion data.
 *   2. Common Indian dishes (scripts/indian-dishes.ts), with nutrition calculated from USDA ingredient values.
 *   3. Search text (name + aliases) for every food.
 *
 * Usage (from apps/api): npx tsx scripts/import-foods.ts --data <dir> [--dry-run]
 * <dir> must contain usda/FoodData_Central_sr_legacy_food_json_2018-04.json. Safe to re-run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { DISHES, ING } from './indian-dishes';

const args = process.argv.slice(2);
const DATA_DIR = args[args.indexOf('--data') + 1] ?? process.env.GYM_DATA_DIR;
const DRY_RUN = args.includes('--dry-run');
if (!DATA_DIR || args.indexOf('--data') < 0) throw new Error('Pass --data <dir>');

const SOURCE_USDA = 'USDA FoodData Central SR Legacy (2018-04)';
const SOURCE_DISH = 'Calculated from USDA SR Legacy ingredient values (standard home recipe)';
const round1 = (n: number) => Math.round(n * 10) / 10;

interface UsdaFood {
  fdcId: number;
  description: string;
  foodCategory?: { description: string };
  foodNutrients: Array<{ amount?: number; nutrient: { number: string } }>;
  foodPortions?: Array<{ amount?: number; value?: number; modifier?: string; gramWeight?: number; measureUnit?: { name?: string } }>;
}
interface Per100 { kcal: number; protein: number; fat: number; carbs: number; fiber: number }

function per100(f: UsdaFood): Per100 | null {
  const v = (n: string) => f.foodNutrients.find((x) => x.nutrient.number === n)?.amount;
  let kcal = v('208');
  if (kcal === undefined && v('268') !== undefined) kcal = v('268')! / 4.184;
  const protein = v('203'), fat = v('204'), carbs = v('205');
  if (kcal === undefined || protein === undefined || fat === undefined || carbs === undefined) return null;
  return { kcal, protein, fat, carbs, fiber: v('291') ?? 0 };
}

/** USDA portions normalised to "1 unit": e.g. 0.5 "cup, chopped" 80 g → "cup, chopped" = 160 g. */
function portionsFor(f: UsdaFood) {
  const out: Array<{ label: string; grams: number }> = [];
  const seen = new Set<string>();
  for (const p of f.foodPortions ?? []) {
    const amount = p.amount ?? p.value ?? 1;
    if (!p.gramWeight || p.gramWeight <= 0 || !amount) continue;
    const unit = p.measureUnit?.name && p.measureUnit.name !== 'undetermined' ? p.measureUnit.name : '';
    let label = [unit, p.modifier].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!label || /^(g|gram|grams|oz|ounce|lb)\b/i.test(label)) continue;
    label = label.length > 60 ? label.slice(0, 57) + '…' : label;
    const grams = round1(p.gramWeight / amount);
    const key = label.toLowerCase();
    if (seen.has(key) || grams <= 0 || grams > 2000) continue;
    seen.add(key);
    out.push({ label, grams });
    if (out.length >= 6) break;
  }
  return out;
}

async function main() {
  const dir = path.resolve(DATA_DIR!);
  const file = fs.readdirSync(path.join(dir, 'usda')).find((f) => f.endsWith('.json'));
  if (!file) throw new Error('USDA JSON not found');
  const usda: UsdaFood[] = JSON.parse(fs.readFileSync(path.join(dir, 'usda', file), 'utf8')).SRLegacyFoods;

  // Resolve every recipe ingredient (exact description, else unique prefix). Stop if any is missing.
  const byDesc = new Map(usda.map((f) => [f.description, f]));
  const ing = new Map<string, Per100>();
  const missing: string[] = [];
  for (const [key, desc] of Object.entries(ING)) {
    const f = byDesc.get(desc) ?? usda.find((x) => x.description.startsWith(desc));
    const p = f && per100(f);
    if (!p) missing.push(`${key}: ${desc}`);
    else ing.set(key, p);
  }
  if (missing.length) throw new Error('USDA ingredients not found:\n  ' + missing.join('\n  '));

  // Indian dishes: sum ingredients, divide by cooked yield.
  const dishes = DISHES.map((d) => {
    const t = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
    for (const [k, g] of d.ing) {
      const p = ing.get(k);
      if (!p) throw new Error(`${d.key}: unknown ingredient ${k}`);
      for (const n of Object.keys(t) as Array<keyof Per100>) t[n] += (p[n] * g) / 100;
    }
    const f = 100 / d.yield;
    return {
      food: {
        id: `in_${d.key}`,
        name: d.name,
        category: d.category,
        region: 'India',
        portionUnit: 'g',
        portionSize: 100,
        calories: round1(t.kcal * f),
        proteinG: round1(t.protein * f),
        carbsG: round1(t.carbs * f),
        fatG: round1(t.fat * f),
        fiberG: round1(t.fiber * f),
        source: SOURCE_DISH,
        isEstimate: true,
        aliases: d.aliases,
        searchText: [d.name, ...d.aliases].join(' | ').toLowerCase(),
      },
      portions: d.portions.map(([label, grams], i) => ({ id: `in_${d.key}_p${i}`, foodId: `in_${d.key}`, label, grams, sortOrder: i })),
    };
  });

  // USDA household portions (only for foods that exist in our table: baby foods are excluded there).
  const usdaPortions = usda
    .filter((f) => f.foodCategory?.description !== 'Baby Foods' && per100(f))
    .flatMap((f) => portionsFor(f).map((p, i) => ({ id: `usda_${f.fdcId}_p${i}`, foodId: `usda_${f.fdcId}`, label: p.label, grams: p.grams, sortOrder: i })));

  console.log(JSON.stringify({ indianDishes: dishes.length, usdaFoodsWithPortions: new Set(usdaPortions.map((p) => p.foodId)).size, usdaPortions: usdaPortions.length }, null, 2));
  if (DRY_RUN) {
    for (const d of dishes.filter((x) => ['roti', 'dal-tadka', 'idli', 'chicken-biryani', 'masala-chai', 'samosa', 'aloo-paratha', 'curd-rice'].includes(x.food.id.slice(3)))) {
      const p = d.portions[0];
      const k = p.grams / 100;
      console.log(`${d.food.name}: per 100 g ${d.food.calories} kcal P${d.food.proteinG} C${d.food.carbsG} F${d.food.fatG} | 1 ${p.label} (${p.grams} g) = ${Math.round(d.food.calories * k)} kcal, P${round1(d.food.proteinG * k)}`);
    }
    const banana = usdaPortions.filter((p) => p.foodId === `usda_${usda.find((f) => f.description === 'Bananas, raw')?.fdcId}`);
    console.log('Bananas, raw portions:', banana.map((p) => `${p.label}=${p.grams}g`).join(' | '));
    console.log('\nDry run only: nothing was written.');
    return;
  }

  const prisma = new PrismaClient();
  const t0 = Date.now();
  try {
    // Indian dishes: upsert so recipe corrections update existing rows.
    for (const d of dishes) {
      const { id, ...data } = d.food;
      await prisma.food.upsert({ where: { id }, create: d.food, update: data });
    }
    await prisma.foodPortion.deleteMany({ where: { foodId: { startsWith: 'in_' } } });
    await prisma.foodPortion.createMany({ data: dishes.flatMap((d) => d.portions) });
    console.log(`indian dishes: ${dishes.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

    let n = 0;
    for (let i = 0; i < usdaPortions.length; i += 2000) n += (await prisma.foodPortion.createMany({ data: usdaPortions.slice(i, i + 2000), skipDuplicates: true })).count;
    console.log(`usda portions: ${n} new of ${usdaPortions.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

    const updated = await prisma.$executeRawUnsafe(
      `UPDATE "Food" SET "searchText" = lower("name" || ' | ' || array_to_string("aliases", ' | ')) WHERE "id" NOT LIKE 'in\\_%'`,
    );
    console.log(`search text: ${updated} foods (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
