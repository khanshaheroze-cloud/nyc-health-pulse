// ─── Meal ranking for the near-me finder ─────────────────────────────────────
// Dec 2026 product decision (owner): PulseNYC is a cheap healthy meal finder.
// Ranking priority, in order:
//   1. high protein + low calories (protein efficiency, absolute protein, cal)
//   2. high fiber — the differentiator; competitors don't rank on it
//   3. normal-to-slightly-low fat (people already get enough fat)
//   …with under-$15 as a gate (applied in the UI ranking, not here).
//
// The point weights encode that order: protein ≈ 70, calories 15, fiber 18,
// fat ±4. Fiber per 100 kcal (not grams) so a giant plate can't buy points.
//
// Template / generic picks have no published fiber, so estimateFiber() derives
// a conservative estimate from the dish name. Those values are ALWAYS flagged
// `fiberEstimated: true` and the UI prints "~" + "est." next to them.

export interface ScorableMeal {
  cal: number;
  protein: number;
  /** grams; null/undefined = unknown → no fiber points (never a penalty) */
  fiber?: number | null;
  /** grams; null/undefined = unknown → neutral */
  fat?: number | null;
  sodium?: number | null;
  sugar?: number | null;
}

/** PulseScore (0–100) for a meal on the near-me surface. */
export function scoreMeal(item: ScorableMeal): number {
  let score = 0;

  // ── 1a. Protein efficiency (0–55): calories per gram of protein ──
  const ratio = item.protein > 0 ? item.cal / item.protein : Infinity;
  if (ratio <= 7) score += 55;
  else if (ratio <= 10) score += 50;
  else if (ratio <= 14) score += 43;
  else if (ratio <= 18) score += 32;
  else if (ratio <= 25) score += 20;
  else if (ratio <= 35) score += 12;

  // ── 1b. Absolute protein (0–15) ──
  if (item.protein >= 40) score += 15;
  else if (item.protein >= 30) score += 12;
  else if (item.protein >= 20) score += 6;
  else if (item.protein >= 10) score += 3;

  // ── 2. Fiber density (0–18), grams per 100 kcal ──
  if (item.fiber != null && item.fiber > 0 && item.cal > 0) {
    const fiberPer100 = (item.fiber / item.cal) * 100;
    if (fiberPer100 >= 2.5) score += 18;
    else if (fiberPer100 >= 1.5) score += 14;
    else if (fiberPer100 >= 0.8) score += 10;
    else if (fiberPer100 >= 0.4) score += 4;
  }

  // ── 1c. Calories (0–15) ──
  if (item.cal <= 300) score += 15;
  else if (item.cal <= 450) score += 12;
  else if (item.cal <= 600) score += 8;
  else if (item.cal <= 800) score += 4;

  // ── 3. Fat share of calories (−4…+4) — only when fat is known ──
  // ≤30% is "slightly low", 30–40% normal, >45% heavy.
  if (item.fat != null && item.fat > 0 && item.cal > 0) {
    const fatPct = (item.fat * 9 * 100) / item.cal;
    if (fatPct <= 30) score += 4;
    else if (fatPct <= 40) score += 2;
    else if (fatPct > 45) score -= 4;
  }

  // ── Penalties ──
  const sodium = item.sodium ?? 0;
  if (sodium > 1800) score -= 6;
  else if (sodium > 1500) score -= 3;
  else if (sodium > 1200) score -= 1;

  const sugar = item.sugar ?? 0;
  if (sugar > 20) score -= 6;
  else if (sugar > 12) score -= 3;
  else if (sugar > 6) score -= 1;

  return Math.max(0, Math.min(100, score));
}

// ── Fiber estimation for template dishes ────────────────────────────────────
// Conservative per-dish gram contributions from named ingredients. Tuned so a
// bean + brown-rice + veg bowl lands ~12–14g (published chain bowls: 10–17g)
// and a plain protein plate stays ~2g. Capped at 16g.
const FIBER_RULES: { re: RegExp; grams: number }[] = [
  { re: /\b(black beans?|pinto|beans?|lentils?|dal|daal|chana|chickpeas?|garbanzo|rajma|frijoles|refried)\b/i, grams: 7 },
  { re: /\b(hummus|falafel|edamame|split pea)\b/i, grams: 5 },
  { re: /\b(brown rice|quinoa|farro|whole[- ]?wheat|whole[- ]?grain|oatmeal|overnight oats|steel[- ]cut|rolled oats|bulgur|tabbouleh|barley|multigrain)\b/i, grams: 4 },
  { re: /\b(avocado|guac(amole)?)\b/i, grams: 4 },
  { re: /\b(salad|greens|kale|spinach|broccoli|veg(gie|etable)s?|cabbage|slaw|mixed vegetables|stir[- ]?fry|bok choy|green beans?|peppers?|eggplant|cauliflower|okra|sabzi|saag)\b/i, grams: 3 },
  { re: /\b(fruit|berr(y|ies)|banana|apple|chia|flax)\b/i, grams: 3 },
  { re: /\b(burrito|bowl|wrap|pita|sandwich|tortilla|roti|naan)\b/i, grams: 2 },
];
const FIBER_BASE = 1;
const FIBER_CAP = 16;

// Coffee/tea/latte drinks carry ~0g fiber whatever their milk ("oat milk").
const DRINK_RE = /\b(latte|cappuccino|espresso|americano|cold.?brew|coffee|macchiato|mocha|chai|matcha|tea|lemonade|soda)\b/i;

/** Estimated fiber (g) for a dish with no published value. */
export function estimateFiber(name: string, description?: string | null): number {
  if (DRINK_RE.test(name)) return 0;
  const text = `${name} ${description ?? ""}`;
  let grams = FIBER_BASE;
  for (const rule of FIBER_RULES) if (rule.re.test(text)) grams += rule.grams;
  return Math.min(FIBER_CAP, grams);
}

/** Owner's draft targets (positioning doc, Dec 2026) — "high fiber" label. */
export const HIGH_FIBER_G = 8;

// ── Protein per dollar ──────────────────────────────────────────────────────
/** Grams of protein per dollar, 1 decimal; null when price is unknown. */
export function proteinPerDollar(protein: number, price: number | null | undefined): number | null {
  if (price == null || price <= 0 || protein <= 0) return null;
  return Math.round((protein / price) * 10) / 10;
}

/** Midpoint of the ~$ band, used only to SORT when an order price is unknown. */
export function bandMidpointPrice(priceRange: number): number {
  if (priceRange <= 1) return 7.5;
  if (priceRange <= 2) return 12.5;
  return 18;
}
