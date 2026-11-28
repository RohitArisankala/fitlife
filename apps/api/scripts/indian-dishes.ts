/**
 * Common Indian dishes as standard home recipes. Nutrition is NOT typed in: the importer sums the
 * USDA FoodData Central values of each listed ingredient and divides by the cooked yield, so every
 * number is traceable. Values are estimates (recipes and oil vary by household) and are flagged so.
 *
 * ing: [ingredient key, grams]; yield: cooked weight of the batch in grams; portions: household measures.
 * Not included (no reliable public-domain values): paneer, poha, jaggery, ragi.
 */

/** Ingredient keys → USDA SR Legacy description (exact, or a unique prefix). */
export const ING: Record<string, string> = {
  atta: 'Wheat flour, whole-grain',
  maida: 'Wheat flour, white, all-purpose, enriched, bleached',
  suji: 'Semolina, enriched',
  besan: 'Chickpea flour (besan)',
  rice: 'Rice, white, long-grain, regular, enriched, cooked',
  riceRaw: 'Rice, white, long-grain, regular, raw, enriched',
  toor: 'Pigeon peas (red gram), mature seeds, cooked, boiled, without salt',
  moong: 'Mung beans, mature seeds, cooked, boiled, without salt',
  moongRaw: 'Mung beans, mature seeds, raw',
  masoor: 'Lentils, mature seeds, cooked, boiled, without salt',
  urad: 'Mungo beans, mature seeds, cooked, boiled, without salt',
  uradRaw: 'Mungo beans, mature seeds, raw',
  chana: 'Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt',
  rajma: 'Beans, kidney, red, mature seeds, cooked, boiled, without salt',
  lobia: 'Cowpeas, common (blackeyes, crowder, southern), mature seeds, cooked, boiled, without salt',
  ghee: 'Butter, Clarified butter (ghee)',
  oil: 'Oil, sunflower, linoleic (less than 60%)',
  mustardOil: 'Oil, mustard',
  coconutOil: 'Oil, coconut',
  butter: 'Butter, salted',
  onion: 'Onions, raw',
  tomato: 'Tomatoes, red, ripe, raw, year round average',
  garlic: 'Garlic, raw',
  ginger: 'Ginger root, raw',
  chili: 'Peppers, hot chili, green, raw',
  coriander: 'Coriander (cilantro) leaves, raw',
  mint: 'Spearmint, fresh',
  lemon: 'Lemon juice, raw',
  tamarind: 'Tamarinds, raw',
  coconut: 'Nuts, coconut meat, raw',
  coconutMilk: 'Nuts, coconut milk, raw',
  potato: 'Potatoes, boiled, cooked without skin, flesh, without salt',
  cauliflower: 'Cauliflower, cooked, boiled, drained, without salt',
  okra: 'Okra, cooked, boiled, drained, without salt',
  spinach: 'Spinach, cooked, boiled, drained, without salt',
  peas: 'Peas, green, frozen, cooked, boiled, drained, without salt',
  eggplant: 'Eggplant, cooked, boiled, drained, without salt',
  cabbage: 'Cabbage, cooked, boiled, drained, without salt',
  carrot: 'Carrots, cooked, boiled, drained, without salt',
  beans: 'Beans, snap, green, cooked, boiled, drained, without salt',
  lauki: 'Gourd, white-flowered (calabash), cooked, boiled, drained, without salt',
  karela: 'Balsam-pear (bitter gourd), pods, cooked, boiled, drained, without salt',
  drumstick: 'Drumstick pods, cooked, boiled, drained, without salt',
  pumpkin: 'Pumpkin, cooked, boiled, drained, without salt',
  mushroom: 'Mushrooms, white, cooked, boiled, drained, without salt',
  corn: 'Corn, sweet, yellow, cooked, boiled, drained, without salt',
  capsicum: 'Peppers, sweet, green, raw',
  cucumber: 'Cucumber, with peel, raw',
  chicken: 'Chicken, broilers or fryers, thigh, meat only, cooked, roasted',
  chickenBreast: 'Chicken, broilers or fryers, breast, meat only, cooked, roasted',
  mutton: 'Game meat, goat, cooked, roasted',
  keema: 'Lamb, ground, cooked, broiled',
  egg: 'Egg, whole, cooked, hard-boiled',
  eggRaw: 'Egg, whole, raw, fresh',
  fish: 'Fish, carp, cooked, dry heat',
  prawn: 'Crustaceans, shrimp, cooked',
  milk: 'Milk, whole, 3.25% milkfat, with added vitamin D',
  milkPowder: 'Milk, dry, whole',
  curd: 'Yogurt, plain, whole milk',
  greekCurd: 'Yogurt, Greek, plain, whole milk',
  cream: 'Cream, fluid, heavy whipping',
  sugar: 'Sugars, granulated',
  tea: 'Beverages, tea, black, brewed, prepared with tap water',
  coffee: 'Beverages, coffee, brewed, prepared with tap water',
  cashew: 'Nuts, cashew nuts, raw',
  almond: 'Nuts, almonds',
  peanut: 'Peanuts, all types, dry-roasted, without salt',
  banana: 'Bananas, raw',
  mango: 'Mangos, raw',
  turmeric: 'Spices, turmeric, ground',
  cumin: 'Spices, cumin seed',
  oats: 'Cereals, oats, regular and quick, not fortified, dry',
  bread: 'Bread, white, commercially prepared',
  cornmeal: 'Cornmeal, whole-grain, yellow',
  milletFlour: 'Millet flour',
  jowar: 'Sorghum flour, whole-grain',
  sabudana: 'Tapioca, pearl, dry',
};

export interface Dish {
  key: string;
  name: string;
  aliases: string[];
  category: string;
  ing: Array<[string, number]>;
  water?: number;
  yield: number;
  portions: Array<[string, number]>;
}

/** Katori (bowl) sizes: 100 g small, 150 g standard, 200+ g large. */
const K = (g = 150): [string, number] => [g <= 100 ? 'small katori' : g === 150 ? 'katori' : 'large katori / bowl', g];
const PLATE: [string, number] = ['plate', 250];

export const DISHES: Dish[] = [
  // ── Breads ──
  { key: 'roti', name: 'Roti / chapati (plain)', aliases: ['chapati', 'phulka', 'rotli', 'fulka', 'wheat roti'], category: 'Indian breads', ing: [['atta', 30]], yield: 40, portions: [['roti', 40]] },
  { key: 'roti-ghee', name: 'Roti with ghee', aliases: ['chapati with ghee', 'ghee roti'], category: 'Indian breads', ing: [['atta', 30], ['ghee', 3]], yield: 43, portions: [['roti', 43]] },
  { key: 'phulka-small', name: 'Phulka (small roti)', aliases: ['small chapati'], category: 'Indian breads', ing: [['atta', 22]], yield: 30, portions: [['phulka', 30]] },
  { key: 'paratha', name: 'Plain paratha', aliases: ['parantha', 'tawa paratha'], category: 'Indian breads', ing: [['atta', 50], ['ghee', 8]], yield: 75, portions: [['paratha', 75]] },
  { key: 'aloo-paratha', name: 'Aloo paratha', aliases: ['potato paratha', 'alu paratha'], category: 'Indian breads', ing: [['atta', 50], ['potato', 60], ['ghee', 8], ['onion', 5], ['chili', 2], ['coriander', 2]], yield: 125, portions: [['paratha', 125]] },
  { key: 'gobi-paratha', name: 'Gobi paratha', aliases: ['cauliflower paratha'], category: 'Indian breads', ing: [['atta', 50], ['cauliflower', 50], ['ghee', 8], ['chili', 2]], yield: 110, portions: [['paratha', 110]] },
  { key: 'palak-paratha', name: 'Palak paratha', aliases: ['spinach paratha'], category: 'Indian breads', ing: [['atta', 50], ['spinach', 25], ['ghee', 8]], yield: 85, portions: [['paratha', 85]] },
  { key: 'thepla', name: 'Thepla', aliases: ['methi thepla'], category: 'Indian breads', ing: [['atta', 40], ['besan', 5], ['curd', 10], ['oil', 5], ['spinach', 10]], yield: 72, portions: [['thepla', 36]] },
  { key: 'puri', name: 'Puri', aliases: ['poori'], category: 'Indian breads', ing: [['atta', 20], ['oil', 5]], yield: 28, portions: [['puri', 28]] },
  { key: 'bhatura', name: 'Bhatura', aliases: ['bhature'], category: 'Indian breads', ing: [['maida', 50], ['curd', 10], ['oil', 12]], yield: 75, portions: [['bhatura', 75]] },
  { key: 'naan', name: 'Naan (plain)', aliases: ['nan', 'tandoori naan'], category: 'Indian breads', ing: [['maida', 70], ['curd', 10], ['butter', 5]], yield: 100, portions: [['naan', 100]] },
  { key: 'butter-naan', name: 'Butter naan', aliases: ['butter nan'], category: 'Indian breads', ing: [['maida', 70], ['curd', 10], ['butter', 15]], yield: 110, portions: [['naan', 110]] },
  { key: 'tandoori-roti', name: 'Tandoori roti', aliases: ['tandoori chapati'], category: 'Indian breads', ing: [['atta', 45]], yield: 60, portions: [['roti', 60]] },
  { key: 'missi-roti', name: 'Missi roti', aliases: ['besan roti'], category: 'Indian breads', ing: [['atta', 20], ['besan', 15], ['ghee', 3]], yield: 45, portions: [['roti', 45]] },
  { key: 'bajra-roti', name: 'Bajra roti (millet)', aliases: ['bajre ki roti', 'millet roti', 'bajra bhakri'], category: 'Indian breads', ing: [['milletFlour', 40]], yield: 50, portions: [['roti', 50]] },
  { key: 'jowar-roti', name: 'Jowar roti / bhakri', aliases: ['jowar bhakri', 'sorghum roti', 'jolada rotti'], category: 'Indian breads', ing: [['jowar', 40]], yield: 50, portions: [['roti', 50]] },
  { key: 'makki-roti', name: 'Makki di roti', aliases: ['makki roti', 'corn roti'], category: 'Indian breads', ing: [['cornmeal', 45], ['ghee', 4]], yield: 62, portions: [['roti', 62]] },
  { key: 'pav', name: 'Pav (bread bun)', aliases: ['pao', 'ladi pav', 'bun'], category: 'Indian breads', ing: [['bread', 40]], yield: 40, portions: [['pav', 40]] },

  // ── Rice ──
  { key: 'steamed-rice', name: 'Rice, steamed (white)', aliases: ['chawal', 'plain rice', 'boiled rice', 'sadam'], category: 'Rice', ing: [['rice', 100]], yield: 100, portions: [K(), PLATE] },
  { key: 'jeera-rice', name: 'Jeera rice', aliases: ['cumin rice'], category: 'Rice', ing: [['rice', 150], ['ghee', 5], ['cumin', 1]], yield: 156, portions: [K(), PLATE] },
  { key: 'veg-pulao', name: 'Veg pulao', aliases: ['pulav', 'vegetable pulao', 'pilaf'], category: 'Rice', ing: [['rice', 150], ['peas', 20], ['carrot', 20], ['beans', 15], ['ghee', 8], ['onion', 15]], yield: 228, portions: [K(), PLATE] },
  { key: 'chicken-biryani', name: 'Chicken biryani', aliases: ['biriyani', 'chicken biriyani', 'dum biryani'], category: 'Rice', ing: [['rice', 150], ['chicken', 90], ['curd', 20], ['onion', 40], ['oil', 12], ['ghee', 5], ['tomato', 20]], yield: 337, portions: [PLATE, K()] },
  { key: 'mutton-biryani', name: 'Mutton biryani', aliases: ['goat biryani', 'mutton biriyani'], category: 'Rice', ing: [['rice', 150], ['mutton', 90], ['curd', 20], ['onion', 40], ['oil', 12], ['ghee', 5], ['tomato', 20]], yield: 337, portions: [PLATE, K()] },
  { key: 'egg-biryani', name: 'Egg biryani', aliases: ['anda biryani'], category: 'Rice', ing: [['rice', 150], ['egg', 100], ['curd', 20], ['onion', 40], ['oil', 12], ['ghee', 5], ['tomato', 20]], yield: 347, portions: [PLATE, K()] },
  { key: 'veg-biryani', name: 'Veg biryani', aliases: ['vegetable biryani'], category: 'Rice', ing: [['rice', 150], ['potato', 30], ['peas', 20], ['carrot', 20], ['beans', 15], ['curd', 20], ['onion', 30], ['oil', 12], ['ghee', 5]], yield: 302, portions: [PLATE, K()] },
  { key: 'curd-rice', name: 'Curd rice', aliases: ['dahi chawal', 'thayir sadam', 'mosaru anna'], category: 'Rice', ing: [['rice', 120], ['curd', 100], ['milk', 20], ['oil', 3]], yield: 243, portions: [K(), K(250)] },
  { key: 'lemon-rice', name: 'Lemon rice', aliases: ['chitranna', 'nimbu chawal'], category: 'Rice', ing: [['rice', 150], ['peanut', 10], ['oil', 8], ['lemon', 10], ['turmeric', 0.5]], yield: 178, portions: [K(), PLATE] },
  { key: 'khichdi', name: 'Moong dal khichdi', aliases: ['khichri', 'khichadi'], category: 'Rice', ing: [['rice', 80], ['moong', 80], ['ghee', 5]], water: 60, yield: 225, portions: [K(), K(250)] },
  { key: 'tamarind-rice', name: 'Tamarind rice', aliases: ['puliyogare', 'puliyodharai', 'imli rice'], category: 'Rice', ing: [['rice', 150], ['tamarind', 10], ['peanut', 10], ['oil', 10]], yield: 180, portions: [K(), PLATE] },
  { key: 'veg-fried-rice', name: 'Veg fried rice', aliases: ['fried rice'], category: 'Rice', ing: [['rice', 150], ['carrot', 20], ['beans', 15], ['capsicum', 15], ['cabbage', 15], ['oil', 10]], yield: 225, portions: [PLATE, K()] },
  { key: 'egg-fried-rice', name: 'Egg fried rice', aliases: [], category: 'Rice', ing: [['rice', 150], ['eggRaw', 50], ['carrot', 20], ['beans', 15], ['cabbage', 15], ['oil', 10]], yield: 255, portions: [PLATE, K()] },
  { key: 'pongal', name: 'Ven pongal', aliases: ['khara pongal', 'pongal'], category: 'Rice', ing: [['riceRaw', 40], ['moongRaw', 15], ['ghee', 10], ['cashew', 3]], water: 200, yield: 250, portions: [K(), K(250)] },

  // ── Dals & legumes ──
  { key: 'dal-tadka', name: 'Dal tadka (toor)', aliases: ['dal', 'daal', 'arhar dal', 'toor dal', 'tuvar dal', 'yellow dal'], category: 'Dal & legumes', ing: [['toor', 150], ['ghee', 5], ['onion', 15], ['tomato', 25], ['garlic', 3], ['cumin', 1]], water: 60, yield: 259, portions: [K()] },
  { key: 'dal-fry', name: 'Dal fry', aliases: ['dal fry toor'], category: 'Dal & legumes', ing: [['toor', 150], ['oil', 7], ['onion', 20], ['tomato', 25], ['garlic', 3]], water: 60, yield: 265, portions: [K()] },
  { key: 'moong-dal', name: 'Moong dal (yellow)', aliases: ['mung dal', 'moong ki dal'], category: 'Dal & legumes', ing: [['moong', 150], ['ghee', 4], ['tomato', 20]], water: 60, yield: 234, portions: [K()] },
  { key: 'masoor-dal', name: 'Masoor dal', aliases: ['red lentil dal', 'masur dal'], category: 'Dal & legumes', ing: [['masoor', 150], ['oil', 5], ['onion', 15], ['tomato', 20]], water: 60, yield: 250, portions: [K()] },
  { key: 'dal-makhani', name: 'Dal makhani', aliases: ['dal makhni', 'maa ki dal'], category: 'Dal & legumes', ing: [['urad', 120], ['rajma', 30], ['butter', 10], ['cream', 15], ['tomato', 30], ['onion', 15]], yield: 220, portions: [K()] },
  { key: 'sambar', name: 'Sambar', aliases: ['sambhar', 'sambaar'], category: 'Dal & legumes', ing: [['toor', 80], ['drumstick', 25], ['pumpkin', 25], ['eggplant', 20], ['tamarind', 5], ['oil', 5], ['onion', 15]], water: 120, yield: 295, portions: [K()] },
  { key: 'rasam', name: 'Rasam', aliases: ['saaru', 'chaaru'], category: 'Dal & legumes', ing: [['toor', 20], ['tomato', 60], ['tamarind', 8], ['oil', 3]], water: 180, yield: 271, portions: [K(), ['glass', 200]] },
  { key: 'rajma', name: 'Rajma masala', aliases: ['rajma', 'kidney bean curry'], category: 'Dal & legumes', ing: [['rajma', 150], ['onion', 30], ['tomato', 40], ['oil', 8], ['ginger', 3], ['garlic', 3]], yield: 234, portions: [K()] },
  { key: 'chole', name: 'Chole / chana masala', aliases: ['chana masala', 'chhole', 'chickpea curry', 'kabuli chana'], category: 'Dal & legumes', ing: [['chana', 150], ['onion', 30], ['tomato', 40], ['oil', 8], ['ginger', 3]], yield: 231, portions: [K()] },
  { key: 'lobia', name: 'Lobia curry', aliases: ['black eyed peas curry', 'chawli'], category: 'Dal & legumes', ing: [['lobia', 150], ['onion', 25], ['tomato', 35], ['oil', 7]], yield: 217, portions: [K()] },
  { key: 'kadhi', name: 'Kadhi (plain)', aliases: ['kadi', 'dahi kadhi'], category: 'Dal & legumes', ing: [['besan', 20], ['curd', 120], ['oil', 6], ['onion', 10]], water: 100, yield: 256, portions: [K()] },
  { key: 'kadhi-pakora', name: 'Kadhi pakora', aliases: ['kadhi pakoda'], category: 'Dal & legumes', ing: [['besan', 35], ['curd', 120], ['oil', 14], ['onion', 10]], water: 100, yield: 279, portions: [K()] },
  { key: 'chana-chaat', name: 'Chana chaat', aliases: ['chole chaat', 'chickpea salad'], category: 'Snacks', ing: [['chana', 100], ['onion', 20], ['tomato', 20], ['lemon', 5]], yield: 145, portions: [K(), ['small katori', 100]] },

  // ── Vegetables (sabzi) ──
  { key: 'aloo-sabzi', name: 'Aloo sabzi', aliases: ['potato sabzi', 'aloo bhaji', 'batata bhaji', 'aloo curry'], category: 'Sabzi', ing: [['potato', 150], ['oil', 8], ['onion', 15], ['tomato', 20]], yield: 193, portions: [K()] },
  { key: 'aloo-gobi', name: 'Aloo gobi', aliases: ['alu gobi', 'potato cauliflower'], category: 'Sabzi', ing: [['potato', 80], ['cauliflower', 100], ['oil', 8], ['onion', 15], ['tomato', 20]], yield: 223, portions: [K()] },
  { key: 'bhindi', name: 'Bhindi masala', aliases: ['bhindi', 'okra fry', 'bhendi', 'vendakkai'], category: 'Sabzi', ing: [['okra', 150], ['oil', 10], ['onion', 25], ['tomato', 15]], yield: 200, portions: [K()] },
  { key: 'baingan-bharta', name: 'Baingan bharta', aliases: ['bharta', 'brinjal bharta', 'eggplant mash'], category: 'Sabzi', ing: [['eggplant', 180], ['oil', 8], ['onion', 30], ['tomato', 40]], yield: 258, portions: [K()] },
  { key: 'aloo-palak', name: 'Aloo palak', aliases: ['palak aloo', 'spinach potato'], category: 'Sabzi', ing: [['spinach', 120], ['potato', 60], ['oil', 7], ['onion', 15], ['garlic', 3]], yield: 205, portions: [K()] },
  { key: 'mixed-veg', name: 'Mixed vegetable curry', aliases: ['mix veg', 'mixed veg sabzi'], category: 'Sabzi', ing: [['carrot', 40], ['beans', 40], ['peas', 30], ['cauliflower', 40], ['potato', 30], ['oil', 8], ['onion', 15], ['tomato', 20]], yield: 223, portions: [K()] },
  { key: 'cabbage-sabzi', name: 'Cabbage sabzi', aliases: ['patta gobhi', 'cabbage poriyal', 'kobi bhaji'], category: 'Sabzi', ing: [['cabbage', 160], ['peas', 20], ['oil', 7]], yield: 187, portions: [K()] },
  { key: 'lauki', name: 'Lauki sabzi', aliases: ['bottle gourd curry', 'doodhi', 'ghiya'], category: 'Sabzi', ing: [['lauki', 180], ['oil', 6], ['tomato', 20]], yield: 206, portions: [K()] },
  { key: 'karela', name: 'Karela sabzi', aliases: ['bitter gourd fry', 'pavakkai'], category: 'Sabzi', ing: [['karela', 140], ['onion', 30], ['oil', 10]], yield: 180, portions: [K()] },
  { key: 'matar-mushroom', name: 'Matar mushroom', aliases: ['mushroom peas curry'], category: 'Sabzi', ing: [['peas', 70], ['mushroom', 90], ['onion', 20], ['tomato', 30], ['oil', 8], ['cream', 5]], yield: 223, portions: [K()] },
  { key: 'beans-poriyal', name: 'Beans poriyal', aliases: ['beans thoran', 'french beans sabzi'], category: 'Sabzi', ing: [['beans', 150], ['coconut', 15], ['oil', 5]], yield: 170, portions: [K()] },
  { key: 'avial', name: 'Avial', aliases: ['aviyal'], category: 'Sabzi', ing: [['carrot', 30], ['beans', 30], ['drumstick', 30], ['pumpkin', 30], ['potato', 20], ['coconut', 30], ['curd', 30], ['coconutOil', 6]], yield: 206, portions: [K()] },
  { key: 'kaddu', name: 'Kaddu sabzi', aliases: ['pumpkin sabzi', 'khatta meetha kaddu'], category: 'Sabzi', ing: [['pumpkin', 180], ['oil', 6], ['sugar', 3]], yield: 189, portions: [K()] },
  { key: 'corn-capsicum', name: 'Corn capsicum sabzi', aliases: ['corn masala'], category: 'Sabzi', ing: [['corn', 100], ['capsicum', 50], ['butter', 5]], yield: 155, portions: [K()] },
  { key: 'matar-aloo', name: 'Aloo matar', aliases: ['matar aloo', 'potato peas curry'], category: 'Sabzi', ing: [['potato', 90], ['peas', 60], ['oil', 8], ['onion', 20], ['tomato', 30]], yield: 208, portions: [K()] },
  { key: 'palak-dal', name: 'Dal palak', aliases: ['palak dal', 'spinach dal'], category: 'Dal & legumes', ing: [['toor', 120], ['spinach', 60], ['ghee', 5], ['garlic', 3]], water: 50, yield: 238, portions: [K()] },

  // ── Non-veg ──
  { key: 'chicken-curry', name: 'Chicken curry', aliases: ['murgh curry', 'chicken masala', 'kozhi curry'], category: 'Non-veg curries', ing: [['chicken', 150], ['onion', 40], ['tomato', 40], ['oil', 12], ['ginger', 4], ['garlic', 4], ['curd', 20]], yield: 270, portions: [K()] },
  { key: 'butter-chicken', name: 'Butter chicken', aliases: ['murgh makhani', 'chicken makhani'], category: 'Non-veg curries', ing: [['chicken', 150], ['tomato', 60], ['butter', 15], ['cream', 25], ['cashew', 8]], yield: 258, portions: [K()] },
  { key: 'chicken-tikka', name: 'Chicken tikka', aliases: ['tikka'], category: 'Non-veg curries', ing: [['chickenBreast', 150], ['curd', 25], ['oil', 5]], yield: 180, portions: [['piece', 30], ['plate (6 pieces)', 180]] },
  { key: 'tandoori-chicken', name: 'Tandoori chicken', aliases: ['tandoori murgh'], category: 'Non-veg curries', ing: [['chicken', 200], ['curd', 25], ['oil', 5]], yield: 230, portions: [['leg piece', 120], ['half', 230]] },
  { key: 'chicken-korma', name: 'Chicken korma', aliases: ['murgh korma'], category: 'Non-veg curries', ing: [['chicken', 150], ['curd', 40], ['cashew', 10], ['onion', 40], ['ghee', 10], ['cream', 10]], yield: 255, portions: [K()] },
  { key: 'mutton-curry', name: 'Mutton curry', aliases: ['goat curry', 'mutton masala', 'gosht'], category: 'Non-veg curries', ing: [['mutton', 150], ['onion', 40], ['tomato', 40], ['oil', 14], ['curd', 20]], yield: 264, portions: [K()] },
  { key: 'keema', name: 'Keema matar', aliases: ['keema', 'mince curry', 'kheema'], category: 'Non-veg curries', ing: [['keema', 150], ['peas', 30], ['onion', 30], ['tomato', 30], ['oil', 8]], yield: 248, portions: [K()] },
  { key: 'egg-curry', name: 'Egg curry', aliases: ['anda curry', 'egg masala', 'mutta curry'], category: 'Non-veg curries', ing: [['egg', 100], ['onion', 40], ['tomato', 40], ['oil', 10]], yield: 190, portions: [['katori (2 eggs)', 190]] },
  { key: 'egg-bhurji', name: 'Egg bhurji', aliases: ['anda bhurji', 'masala scrambled eggs'], category: 'Breakfast', ing: [['eggRaw', 100], ['onion', 25], ['tomato', 20], ['oil', 7], ['chili', 3]], yield: 140, portions: [['serving (2 eggs)', 140]] },
  { key: 'masala-omelette', name: 'Masala omelette', aliases: ['omelet', 'anda omelette'], category: 'Breakfast', ing: [['eggRaw', 100], ['onion', 15], ['tomato', 10], ['oil', 5]], yield: 120, portions: [['2-egg omelette', 120]] },
  { key: 'fish-curry', name: 'Fish curry', aliases: ['machli curry', 'meen curry', 'macher jhol'], category: 'Non-veg curries', ing: [['fish', 150], ['coconutMilk', 50], ['onion', 30], ['tomato', 30], ['oil', 10]], yield: 260, portions: [K()] },
  { key: 'fish-fry', name: 'Fish fry', aliases: ['fried fish', 'meen fry', 'tawa fish'], category: 'Non-veg curries', ing: [['fish', 120], ['oil', 10], ['besan', 5]], yield: 130, portions: [['piece', 65]] },
  { key: 'prawn-curry', name: 'Prawn curry', aliases: ['jhinga curry', 'shrimp curry', 'chemmeen curry'], category: 'Non-veg curries', ing: [['prawn', 150], ['coconutMilk', 60], ['onion', 30], ['tomato', 30], ['oil', 10]], yield: 270, portions: [K()] },

  // ── Breakfast & tiffin ──
  { key: 'idli', name: 'Idli', aliases: ['idly', 'iddli'], category: 'Breakfast', ing: [['riceRaw', 13], ['uradRaw', 6.5]], yield: 40, portions: [['idli', 40]] },
  { key: 'plain-dosa', name: 'Plain dosa', aliases: ['dosai', 'dosa', 'sada dosa'], category: 'Breakfast', ing: [['riceRaw', 30], ['uradRaw', 10], ['oil', 5]], yield: 75, portions: [['dosa', 75]] },
  { key: 'masala-dosa', name: 'Masala dosa', aliases: ['masale dose'], category: 'Breakfast', ing: [['riceRaw', 30], ['uradRaw', 10], ['oil', 9], ['potato', 80], ['onion', 15]], yield: 175, portions: [['dosa', 175]] },
  { key: 'rava-dosa', name: 'Rava dosa', aliases: ['rawa dosa', 'sooji dosa'], category: 'Breakfast', ing: [['suji', 25], ['riceRaw', 10], ['oil', 7]], yield: 75, portions: [['dosa', 75]] },
  { key: 'uttapam', name: 'Uttapam', aliases: ['uthappam', 'onion uttapam'], category: 'Breakfast', ing: [['riceRaw', 40], ['uradRaw', 13], ['onion', 20], ['tomato', 15], ['oil', 6]], yield: 150, portions: [['uttapam', 150]] },
  { key: 'medu-vada', name: 'Medu vada', aliases: ['vada', 'uddina vada', 'ulundu vadai'], category: 'Breakfast', ing: [['uradRaw', 25], ['oil', 8]], yield: 50, portions: [['vada', 50]] },
  { key: 'upma', name: 'Upma', aliases: ['rava upma', 'uppittu', 'sooji upma'], category: 'Breakfast', ing: [['suji', 50], ['oil', 7], ['onion', 15], ['peas', 15], ['carrot', 10]], water: 140, yield: 230, portions: [K(), K(250)] },
  { key: 'besan-chilla', name: 'Besan chilla', aliases: ['besan cheela', 'besan pudla', 'gram flour pancake'], category: 'Breakfast', ing: [['besan', 40], ['onion', 15], ['tomato', 15], ['oil', 5]], yield: 90, portions: [['chilla', 90]] },
  { key: 'moong-chilla', name: 'Moong dal chilla', aliases: ['moong cheela', 'pesarattu'], category: 'Breakfast', ing: [['moongRaw', 40], ['onion', 10], ['oil', 5]], yield: 90, portions: [['chilla', 90]] },
  { key: 'dhokla', name: 'Dhokla (khaman)', aliases: ['khaman dhokla', 'khaman'], category: 'Snacks', ing: [['besan', 40], ['curd', 15], ['oil', 4], ['sugar', 3]], yield: 100, portions: [['piece', 25], ['plate (4 pieces)', 100]] },
  { key: 'masala-oats', name: 'Masala oats', aliases: ['vegetable oats', 'oats upma'], category: 'Breakfast', ing: [['oats', 40], ['onion', 15], ['tomato', 15], ['peas', 15], ['carrot', 10], ['oil', 4]], water: 110, yield: 200, portions: [K(200)] },
  { key: 'sabudana-khichdi', name: 'Sabudana khichdi', aliases: ['sago khichdi', 'sabudana'], category: 'Breakfast', ing: [['sabudana', 60], ['peanut', 15], ['potato', 30], ['ghee', 7]], water: 70, yield: 180, portions: [K()] },

  // ── Snacks ──
  { key: 'samosa', name: 'Samosa', aliases: ['aloo samosa', 'singara'], category: 'Snacks', ing: [['maida', 25], ['potato', 40], ['peas', 5], ['oil', 15]], yield: 80, portions: [['samosa', 80]] },
  { key: 'onion-pakora', name: 'Onion pakora', aliases: ['pyaz pakoda', 'kanda bhaji', 'onion bhaji', 'pakoda'], category: 'Snacks', ing: [['besan', 30], ['onion', 40], ['oil', 15]], yield: 80, portions: [['piece', 20], ['plate (4 pieces)', 80]] },
  { key: 'batata-vada', name: 'Batata vada / aloo bonda', aliases: ['aloo bonda', 'bonda'], category: 'Snacks', ing: [['potato', 50], ['besan', 15], ['oil', 10]], yield: 75, portions: [['piece', 75]] },
  { key: 'vada-pav', name: 'Vada pav', aliases: ['wada pav'], category: 'Snacks', ing: [['potato', 50], ['besan', 15], ['oil', 10], ['bread', 40]], yield: 115, portions: [['vada pav', 115]] },
  { key: 'pav-bhaji', name: 'Pav bhaji (bhaji only)', aliases: ['bhaji', 'pav bhaji'], category: 'Snacks', ing: [['potato', 60], ['peas', 20], ['cauliflower', 30], ['capsicum', 20], ['tomato', 40], ['onion', 20], ['butter', 15]], yield: 205, portions: [K()] },
  { key: 'kachori', name: 'Kachori', aliases: ['moong dal kachori', 'khasta kachori'], category: 'Snacks', ing: [['maida', 25], ['moongRaw', 10], ['oil', 12]], yield: 50, portions: [['kachori', 50]] },

  // ── Beverages ──
  { key: 'masala-chai', name: 'Masala chai (milk, sugar)', aliases: ['chai', 'tea with milk', 'cutting chai', 'adrak chai'], category: 'Beverages', ing: [['tea', 100], ['milk', 50], ['sugar', 8]], yield: 158, portions: [['cup', 150], ['cutting (small)', 75]] },
  { key: 'chai-no-sugar', name: 'Chai without sugar', aliases: ['tea no sugar', 'sugar free chai'], category: 'Beverages', ing: [['tea', 100], ['milk', 50]], yield: 150, portions: [['cup', 150]] },
  { key: 'filter-coffee', name: 'Filter coffee', aliases: ['kaapi', 'south indian coffee'], category: 'Beverages', ing: [['coffee', 60], ['milk', 90], ['sugar', 8]], yield: 158, portions: [['tumbler', 150]] },
  { key: 'sweet-lassi', name: 'Sweet lassi', aliases: ['lassi'], category: 'Beverages', ing: [['curd', 150], ['sugar', 15]], water: 50, yield: 215, portions: [['glass', 250]] },
  { key: 'chaas', name: 'Chaas / buttermilk', aliases: ['buttermilk', 'mattha', 'majjige', 'mor'], category: 'Beverages', ing: [['curd', 80], ['cumin', 1]], water: 170, yield: 251, portions: [['glass', 250]] },
  { key: 'mango-lassi', name: 'Mango lassi', aliases: [], category: 'Beverages', ing: [['curd', 120], ['mango', 70], ['sugar', 10]], yield: 200, portions: [['glass', 250]] },
  { key: 'badam-milk', name: 'Badam milk', aliases: ['almond milk (dairy)'], category: 'Beverages', ing: [['milk', 200], ['almond', 10], ['sugar', 10]], yield: 220, portions: [['glass', 220]] },
  { key: 'haldi-doodh', name: 'Haldi doodh (turmeric milk)', aliases: ['turmeric latte', 'golden milk'], category: 'Beverages', ing: [['milk', 200], ['turmeric', 1]], yield: 201, portions: [['glass', 200]] },
  { key: 'nimbu-pani', name: 'Nimbu pani (sweet)', aliases: ['lemonade', 'shikanji', 'lemon water'], category: 'Beverages', ing: [['lemon', 15], ['sugar', 12]], water: 200, yield: 227, portions: [['glass', 250]] },
  { key: 'banana-shake', name: 'Banana milkshake', aliases: ['banana shake'], category: 'Beverages', ing: [['milk', 150], ['banana', 100], ['sugar', 8]], yield: 258, portions: [['glass', 250]] },

  // ── Sweets ──
  { key: 'gulab-jamun', name: 'Gulab jamun', aliases: ['gulabjamun'], category: 'Sweets', ing: [['milkPowder', 12], ['maida', 3], ['oil', 5], ['sugar', 18]], yield: 40, portions: [['piece', 40]] },
  { key: 'kheer', name: 'Rice kheer', aliases: ['payasam', 'payesh', 'chawal ki kheer'], category: 'Sweets', ing: [['milk', 200], ['riceRaw', 15], ['sugar', 15], ['cashew', 3]], yield: 180, portions: [K(100), K()] },
  { key: 'sooji-halwa', name: 'Sooji halwa', aliases: ['sheera', 'rava kesari', 'suji halwa'], category: 'Sweets', ing: [['suji', 30], ['ghee', 15], ['sugar', 25]], water: 70, yield: 130, portions: [K(100)] },
  { key: 'gajar-halwa', name: 'Gajar halwa', aliases: ['carrot halwa', 'gajrela'], category: 'Sweets', ing: [['carrot', 120], ['milk', 100], ['sugar', 20], ['ghee', 10]], yield: 160, portions: [K(100)] },
  { key: 'besan-ladoo', name: 'Besan ladoo', aliases: ['besan laddu', 'laddoo'], category: 'Sweets', ing: [['besan', 20], ['ghee', 10], ['sugar', 12]], yield: 42, portions: [['ladoo', 42]] },
  { key: 'jalebi', name: 'Jalebi', aliases: ['jilebi'], category: 'Sweets', ing: [['maida', 15], ['oil', 8], ['sugar', 20]], yield: 40, portions: [['piece', 20], ['plate (5 pieces)', 100]] },
  { key: 'shrikhand', name: 'Shrikhand', aliases: [], category: 'Sweets', ing: [['greekCurd', 100], ['sugar', 25]], yield: 125, portions: [K(100)] },

  // ── Accompaniments ──
  { key: 'cucumber-raita', name: 'Cucumber raita', aliases: ['raita', 'kheera raita'], category: 'Accompaniments', ing: [['curd', 120], ['cucumber', 40], ['cumin', 1]], yield: 161, portions: [K(100)] },
  { key: 'boondi-raita', name: 'Boondi raita', aliases: [], category: 'Accompaniments', ing: [['curd', 120], ['besan', 8], ['oil', 5]], yield: 133, portions: [K(100)] },
  { key: 'curd', name: 'Curd / dahi (whole milk)', aliases: ['dahi', 'yogurt', 'thayir', 'mosaru'], category: 'Accompaniments', ing: [['curd', 100]], yield: 100, portions: [K(100), K()] },
  { key: 'green-chutney', name: 'Green chutney (mint-coriander)', aliases: ['hari chutney', 'pudina chutney', 'dhaniya chutney'], category: 'Accompaniments', ing: [['coriander', 30], ['mint', 10], ['lemon', 5], ['chili', 3]], water: 10, yield: 58, portions: [['tbsp', 15]] },
  { key: 'coconut-chutney', name: 'Coconut chutney', aliases: ['thengai chutney', 'kayi chutney'], category: 'Accompaniments', ing: [['coconut', 50], ['chana', 10], ['oil', 2]], water: 30, yield: 92, portions: [['tbsp', 15], ['small katori', 50]] },
  { key: 'imli-chutney', name: 'Tamarind chutney', aliases: ['imli chutney', 'saunth'], category: 'Accompaniments', ing: [['tamarind', 30], ['sugar', 25]], water: 30, yield: 85, portions: [['tbsp', 20]] },
  { key: 'mango-pickle', name: 'Mango pickle (oil)', aliases: ['aam ka achar', 'avakaya', 'pickle', 'achar'], category: 'Accompaniments', ing: [['mango', 30], ['oil', 15]], yield: 45, portions: [['tsp', 10], ['tbsp', 20]] },
  { key: 'papad', name: 'Papad (roasted)', aliases: ['papadum', 'appalam', 'poppadom'], category: 'Accompaniments', ing: [['uradRaw', 12]], yield: 12, portions: [['papad', 12]] },
  { key: 'kachumber', name: 'Kachumber salad', aliases: ['salad', 'cucumber tomato onion salad'], category: 'Accompaniments', ing: [['cucumber', 50], ['tomato', 50], ['onion', 30], ['lemon', 5]], yield: 135, portions: [K(100)] },
];
