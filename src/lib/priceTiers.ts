// ─── $ to $$$$ price tiers, relative to the kind of food (Dec 2026) ─────────
// "Under $15" treated a $6 latte and a $14 bowl the same, and a $4 slice as
// cheap as a $14 salad. A tier now compares an order with what THAT kind of
// food usually costs in NYC: coffee against coffee, a bowl against bowls.
//
//   tier = price ÷ typical NYC price for the food type
//   $    very cheap   < 0.75
//   $$   affordable   0.75 – 0.95
//   $$$  typical      0.95 – 1.25
//   $$$$ pricier      > 1.25
//
// Typical prices are starter medians from Dec 2026 research (Toast Menu Price
// Monitor Nov 2026, MenuGauge NYC coffee Mar 2026, Gothamist slice median
// Dec 2025, chain NYC menus) — see the "PulseNYC menu filter rebuild plan" doc.
// Recalibrate them from the app's own price data as it grows.

export type FoodType =
  | "brewed"
  | "espresso"
  | "blended"
  | "pastry-snack"
  | "breakfast-sandwich"
  | "pizza-slice"
  | "halal"
  | "fast-food"
  | "deli-sandwich"
  | "bowl"
  | "specialty"
  | "sit-down";

export type PriceTier = 1 | 2 | 3 | 4;

export const FOOD_TYPES: Record<FoodType, { label: string; typical: number }> = {
  brewed: { label: "brewed coffee or tea", typical: 4 },
  espresso: { label: "espresso or matcha drink", typical: 6 },
  blended: { label: "smoothie, juice or bubble tea", typical: 8 },
  "pastry-snack": { label: "pastry, snack or side", typical: 5 },
  "breakfast-sandwich": { label: "breakfast sandwich or bagel", typical: 7 },
  "pizza-slice": { label: "pizza slice", typical: 4 },
  halal: { label: "halal plate", typical: 10 },
  "fast-food": { label: "fast food main", typical: 10 },
  "deli-sandwich": { label: "deli sandwich, wrap or soup", typical: 11 },
  bowl: { label: "bowl, burrito or salad", typical: 15 },
  specialty: { label: "sushi, ramen or specialty dish", typical: 18 },
  "sit-down": { label: "sit-down plate", typical: 20 },
};

export const TIER_LABELS: Record<PriceTier, { symbol: string; name: string }> = {
  1: { symbol: "$", name: "Very cheap" },
  2: { symbol: "$$", name: "Affordable" },
  3: { symbol: "$$$", name: "Typical" },
  4: { symbol: "$$$$", name: "Pricier" },
};

export function tierForRatio(ratio: number): PriceTier {
  if (ratio < 0.75) return 1;
  if (ratio < 0.95) return 2;
  if (ratio <= 1.25) return 3;
  return 4;
}

export function priceTierFor(price: number | null | undefined, type: FoodType): PriceTier | null {
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  return tierForRatio(price / FOOD_TYPES[type].typical);
}

// ─── Food type of one order ─────────────────────────────────────────────────
// Name first (a breakfast sandwich at a diner is still a breakfast sandwich),
// then the venue's category as the fallback.

const RE = {
  blended: /\b(smoothie|juice|slush|bubble tea|boba|milk tea|frappuccino|frosty|shake|acai|açaí|lemonade|refresher)\b/i,
  espresso: /\b(latte|cappuccino|espresso|americano|macchiato|mocha|flat white|cortado|matcha|chai|cold brew|nitro|protein cream)\b/i,
  brewed: /\b(coffee|drip|tea|iced tea|green tea)\b/i,
  pizzaSlice: /\b(pizza|(?<!cheesecake \()slice)\b/i,
  breakfastSandwich: /\b(egg (and|&) cheese|bacon,? egg|b\.?e\.?c\b|mcmuffin|wake-up wrap|egg white|breakfast (sandwich|wrap|burrito)|bagel|biscuit|croissant sandwich|english muffin|protein box)\b/i,
  sitDownBreakfast: /\b(omelette|omelet|pancakes?|waffles?|grand slam|eggs \+|scrambled eggs|skillet)\b/i,
  soup: /\b(soup|chili|bisque|chowder|sancocho|minestrone|pozole|gumbo)\b/i,
  pasta: /\b(pasta|alfredo|carbonara|marinara|mac & cheese|mac and cheese|lasagna)\b/i,
  pastrySnack: /\b(donut|doughnut|croissant|muffin|cake pop|cookie|scone|danish|hash browns?|fries|onion rings|chips|guac|side|coleslaw|cole slaw|mashed|green beans|corn|dip|sauce|queso|yogurt|fruit cup|oatmeal|toast|protein box|soup|cup\)|baked potato|banana|nuggets? \(?[46]|2pc|cajun fried corn)\b/i,
  sushiRamen: /\b(sushi|sashimi|roll|ramen|pho|poke|omakase|udon|soba|lobster|salmon (bowl|plate|fillet)|steak frites)\b/i,
  bowlSalad: /\b(bowl|burrito|salad|greens|caesar|harvest|plate|grain|quinoa|poblano|crunch)\b/i,
  deliSandwich: /\b(sandwich|sub|hero|hoagie|wrap|club|panini|footlong|bmt|chopped cheese|papadia|cheesesteak|pita|blt)\b|\d+"/i,
  fastFood: /\b(boneless|burger|whopper|big mac|quarter pounder|mcdouble|mcchicken|mccrispy|nuggets|tenders|wings|chicken (sandwich|breast|leg|biscuit)|fried chicken|taco|crunchwrap|gordita|nachos|famous bowl|pot pie|filet-o-fish|bacon king|dave's|chicken fries|jr\.)/i,
  halal: /\b(over rice|over salad|gyro|halal|falafel|shawarma)\b/i,
};

const CATEGORY_FALLBACK: Record<string, FoodType> = {
  "coffee & bakery": "espresso",
  cafe: "pastry-snack",
  "café": "pastry-snack",
  "bubble tea": "blended",
  juice: "blended",
  pizza: "pizza-slice",
  "halal cart": "halal",
  halal: "halal",
  "fast food": "fast-food",
  burger: "fast-food",
  chicken: "fast-food",
  mexican: "bowl",
  healthy: "bowl",
  "fast casual": "bowl",
  sandwich: "deli-sandwich",
  "sandwich shop": "deli-sandwich",
  deli: "deli-sandwich",
  bodega: "deli-sandwich",
  "bagel shop": "breakfast-sandwich",
  breakfast: "sit-down",
  diner: "sit-down",
  japanese: "specialty",
  seafood: "specialty",
  asian: "bowl",
  chinese: "bowl",
  indian: "bowl",
  peruvian: "sit-down",
  latin: "bowl",
};

export function classifyFoodType(name: string, category = ""): FoodType {
  // Parenthetical notes ("no white sauce", "corn tortilla") describe the order,
  // they don't change what kind of food it is
  const n = name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const cat = category.toLowerCase();
  // Drinks first: "Cold Brew Coffee" is a drink, not a "brew" bowl
  if (RE.blended.test(n)) return "blended";
  if (RE.espresso.test(n)) return "espresso";
  if (RE.brewed.test(n) && !/\b(sandwich|wrap|bowl|salad|chicken)\b/i.test(n)) return "brewed";
  if (RE.sitDownBreakfast.test(n) && !/\bfries\b/.test(n)) return "sit-down";
  if (RE.breakfastSandwich.test(n)) return "breakfast-sandwich";
  if (/cheesecake/.test(n)) return "pastry-snack";
  // A slice combo ("Cheese Slice + Side Salad", "2 Slices + Drink") is a
  // lunch, not one slice: judging $7 against a $4 slice made it "$$$$"
  if (/\b(pizza|slices?)\b/.test(n) && /\+|\b(2|two|3|three) slices\b/.test(n)) return "deli-sandwich";
  if (RE.pizzaSlice.test(n)) return "pizza-slice";
  // A soup, or a soup combo ("Minestrone + Side Salad", "Soup + Half
  // Sandwich"), prices like a deli lunch, not like a side
  if (RE.soup.test(n) && !/\bfries\b/.test(n) && (!/\+/.test(n) || /\b(salad|sandwich)\b/.test(n))) return "deli-sandwich";
  if (RE.pasta.test(n) && !RE.deliSandwich.test(n)) return cat === "pizza" ? "fast-food" : "sit-down";
  if (RE.halal.test(n) || (cat.includes("halal") && !RE.pastrySnack.test(n))) {
    if (!/\bbowl\b/.test(n) || cat.includes("halal")) return "halal";
  }
  if (RE.pastrySnack.test(n)) return "pastry-snack";
  if (RE.sushiRamen.test(n)) return "specialty";
  if (RE.fastFood.test(n)) return "fast-food";
  if (RE.deliSandwich.test(n) && !/\b(bowl|plate)\b/.test(n)) return "deli-sandwich";
  if (RE.bowlSalad.test(n)) {
    // A diner/peruvian "plate" is a sit-down plate, not a fast-casual bowl
    if (/\bplate\b/i.test(n) && (cat === "diner" || cat === "peruvian" || cat === "seafood")) return "sit-down";
    return "bowl";
  }
  if (RE.deliSandwich.test(n)) return "deli-sandwich";
  return CATEGORY_FALLBACK[cat] ?? "bowl";
}

/** Midpoint price for a venue's old 1–3 price band, used only when an order
 *  has no price at all. Tiered against the order's food type like any price. */
export function bandFallbackPrice(priceRange: number, type: FoodType): number {
  const t = FOOD_TYPES[type].typical;
  if (priceRange <= 1) return t * 0.85;
  if (priceRange <= 2) return t * 1.05;
  return t * 1.4;
}
