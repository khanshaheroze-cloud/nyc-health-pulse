// ─── Menu filters: High protein, Lighter, and the "Up to $…$$$$" price cap ──
// SHARED FILE: an identical copy lives at apps/mobile/lib/menuFilters.ts and
// tests/menu-filters.spec.ts fails if the two drift. Keep it free of imports
// so both apps can use it as is.
//
// Every filter judges ONE ORDER (a pick), not the venue: a venue stays in the
// results when any of its picks passes, and its card headlines the best pick
// that passes. A venue whose picks fail ONLY on price lands in "Worth a
// splurge" instead of disappearing.

export type FilterMeal = "breakfast" | "lunch" | "dinner" | "coffee" | "snack";
export type TierCap = 1 | 2 | 3 | 4;

export interface FilterablePick {
  calories: number;
  protein: number;
  /** g; 0 or missing = unknown (template picks carry no fat) */
  fat?: number | null;
  /** mg; null = unknown */
  sodium?: number | null;
  /** g; null = unknown */
  sugar?: number | null;
  /** 1 ($) … 4 ($$$$), relative to the kind of food; missing = use the venue band */
  priceTier?: number | null;
}

export interface MenuFilterState {
  highProtein: boolean;
  lighter: boolean;
  /** Highest tier that ranks. 4 = no price limit. */
  maxTier: TierCap;
}

/** Grams of protein an order needs to count as high protein, by meal. */
export const PROTEIN_MIN: Record<FilterMeal, number> = {
  breakfast: 20,
  lunch: 25,
  dinner: 25,
  snack: 12,
  coffee: 15,
};

/** Calorie ceiling for "Lighter", by meal. */
export const LIGHTER_MAX_CAL: Record<FilterMeal, number> = {
  breakfast: 500,
  lunch: 700,
  dinner: 700,
  snack: 300,
  coffee: 300,
};
/** Lighter also caps total fat at 40% of calories (a stand-in for saturated
 *  fat, which most chain data doesn't carry), sodium and sugar. */
export const LIGHTER_MAX_FAT_SHARE = 0.4;
export const LIGHTER_MAX_SODIUM_MG = 1500;
export const LIGHTER_MAX_SUGAR_G = 15;

export const DEFAULT_MAX_TIER: TierCap = 2;

export const TIER_SYMBOLS: Record<TierCap, string> = { 1: "$", 2: "$$", 3: "$$$", 4: "$$$$" };
export const TIER_NAMES: Record<TierCap, string> = {
  1: "Very cheap",
  2: "Affordable",
  3: "Typical",
  4: "Pricier",
};

/** High protein is on by default for real meals, off for coffee and snacks. */
export function defaultHighProtein(meal: FilterMeal): boolean {
  return meal === "breakfast" || meal === "lunch" || meal === "dinner";
}

export function defaultFilters(meal: FilterMeal): MenuFilterState {
  return { highProtein: defaultHighProtein(meal), lighter: false, maxTier: DEFAULT_MAX_TIER };
}

export function meetsProtein(p: FilterablePick, meal: FilterMeal): boolean {
  return (p.protein ?? 0) >= PROTEIN_MIN[meal];
}

/** Unknown nutrients pass — we never drop an order for data we don't have. */
export function isLighter(p: FilterablePick, meal: FilterMeal): boolean {
  if (p.calories > 0 && p.calories > LIGHTER_MAX_CAL[meal]) return false;
  if (p.fat != null && p.fat > 0 && p.calories > 0 && (p.fat * 9) / p.calories > LIGHTER_MAX_FAT_SHARE) return false;
  if (p.sodium != null && p.sodium > LIGHTER_MAX_SODIUM_MG) return false;
  if (p.sugar != null && p.sugar > LIGHTER_MAX_SUGAR_G) return false;
  return true;
}

/** A pick's tier; when the API sent none, the venue's old 1–3 band stands in
 *  ($ venue → $$, $$ venue → $$$, $$$ venue → $$$$). */
export function pickTier(p: FilterablePick, venuePriceRange: number): TierCap {
  const t = p.priceTier;
  if (t === 1 || t === 2 || t === 3 || t === 4) return t;
  if (venuePriceRange <= 1) return 2;
  if (venuePriceRange <= 2) return 3;
  return 4;
}

export type PickVerdict = "eligible" | "price-only" | "no";

export function judgePick(
  p: FilterablePick,
  meal: FilterMeal,
  f: MenuFilterState,
  venuePriceRange: number,
): PickVerdict {
  if (f.highProtein && !meetsProtein(p, meal)) return "no";
  if (f.lighter && !isLighter(p, meal)) return "no";
  if (pickTier(p, venuePriceRange) > f.maxTier) return "price-only";
  return "eligible";
}

/** Split a venue's picks (already in ranked order) into the ones that pass
 *  every filter and the ones that fail only on price. Order is preserved. */
export function splitPicks<P extends FilterablePick>(
  picks: P[],
  meal: FilterMeal,
  f: MenuFilterState,
  venuePriceRange: number,
): { eligible: P[]; splurge: P[] } {
  const eligible: P[] = [];
  const splurge: P[] = [];
  for (const p of picks) {
    const v = judgePick(p, meal, f, venuePriceRange);
    if (v === "eligible") eligible.push(p);
    else if (v === "price-only") splurge.push(p);
  }
  return { eligible, splurge };
}

/** Default-ranking nudge by tier: cheaper-than-usual orders rise, pricier sink. */
export function tierBonus(tier: TierCap): number {
  if (tier <= 2) return 8;
  if (tier === 3) return 0;
  return -8;
}
