// ─── Does a generic pick template fit what Google says the venue is? ────────
// Dec 18 2026 price spot test (Flatiron, Jackson Heights, Williamsburg):
// generic DOHMH venues get a cuisine template with $8–14 picks, and two
// kinds of error reached users:
//   1. Wrong food. Joe Coffee got diner plates, 7th Street Burger (burgers
//      only) got a grilled chicken sandwich, Mama Pho (Vietnamese) and a
//      Tibetan spot got the Chinese template.
//   2. Wrong price. Sagaponack (mains $20–32) showed a "$14 grilled fish
//      plate, $", Serra by Birreria ($31–50 a head) showed $13 picks.
// Google already tells us both: its cuisine types and its price level. When
// either contradicts the template, the honest answer is ordering guidance,
// not an invented dish at an invented price.

/** Google types that name a specific kind of place. Plain "restaurant",
 *  "food", "meal_takeaway", "fast_food_restaurant" etc. say nothing about
 *  the menu and never count against a template. */
const NON_SPECIFIC = new Set([
  "restaurant",
  "food",
  "point_of_interest",
  "establishment",
  "meal_takeaway",
  "meal_delivery",
  "fast_food_restaurant",
  "family_restaurant",
  "fine_dining_restaurant",
  "buffet_restaurant",
  "food_court",
  "store",
  "bar",
  "bar_and_grill",
  "pub",
  "wine_bar",
  "cocktail_bar",
  "event_venue",
]);

const SPECIFIC_EXTRA = new Set([
  "cafe",
  "coffee_shop",
  "tea_house",
  "bakery",
  "bagel_shop",
  "sandwich_shop",
  "deli",
  "diner",
  "steak_house",
  "pizzeria",
  "juice_shop",
  "ice_cream_shop",
  "dessert_shop",
  "donut_shop",
  "confectionery",
]);

function isSpecific(t: string): boolean {
  if (NON_SPECIFIC.has(t)) return false;
  return t.endsWith("_restaurant") || SPECIFIC_EXTRA.has(t);
}

const DELI_LIKE = [
  "deli", "sandwich_shop", "bagel_shop", "cafe", "coffee_shop", "bakery", "breakfast_restaurant",
  "brunch_restaurant", "american_restaurant", "diner", "convenience_store", "grocery_store",
];
const LATIN = [
  "latin_american_restaurant", "mexican_restaurant", "caribbean_restaurant", "cuban_restaurant",
  "dominican_restaurant", "puerto_rican_restaurant", "brazilian_restaurant", "colombian_restaurant",
  "peruvian_restaurant", "salvadoran_restaurant", "venezuelan_restaurant", "ecuadorian_restaurant",
  "spanish_restaurant", "south_american_restaurant", "central_american_restaurant",
];

/** Google types each template's picks are believable at. */
const TEMPLATE_FITS: Record<string, string[]> = {
  diner: [
    "american_restaurant", "diner", "breakfast_restaurant", "brunch_restaurant", "barbecue_restaurant",
    "steak_house", "sandwich_shop", "soul_food_restaurant", "southern_restaurant", "irish_restaurant",
    "greek_restaurant", "chicken_restaurant", "gastropub",
  ],
  pizza: ["pizza_restaurant", "pizzeria", "italian_restaurant"],
  chinese: [
    "chinese_restaurant", "asian_restaurant", "asian_fusion_restaurant", "thai_restaurant",
    "dim_sum_restaurant", "cantonese_restaurant", "chinese_noodle_restaurant", "hot_pot_restaurant",
    "sichuan_restaurant", "taiwanese_restaurant", "filipino_restaurant", "indonesian_restaurant",
    "malaysian_restaurant", "hawaiian_restaurant", "fusion_restaurant",
  ],
  mexican: ["mexican_restaurant", "tex_mex_restaurant", "taco_restaurant", "burrito_restaurant", "latin_american_restaurant"],
  cafe: ["cafe", "coffee_shop", "tea_house", "bakery", "breakfast_restaurant", "brunch_restaurant", "juice_shop", "dessert_shop", "donut_shop"],
  "cafe-food": ["cafe", "coffee_shop", "tea_house", "bakery", "breakfast_restaurant", "brunch_restaurant"],
  indian: ["indian_restaurant", "pakistani_restaurant", "bangladeshi_restaurant", "south_indian_restaurant", "north_indian_restaurant", "nepalese_restaurant"],
  japanese: ["japanese_restaurant", "sushi_restaurant", "ramen_restaurant", "korean_restaurant", "korean_barbecue_restaurant", "poke_restaurant"],
  halal: [
    "middle_eastern_restaurant", "mediterranean_restaurant", "greek_restaurant", "turkish_restaurant",
    "lebanese_restaurant", "afghani_restaurant", "african_restaurant", "ethiopian_restaurant",
    "moroccan_restaurant", "persian_restaurant", "falafel_restaurant", "gyro_restaurant",
    "kebab_shop", "halal_restaurant", "egyptian_restaurant", "israeli_restaurant", "spanish_restaurant",
    "tapas_restaurant",
  ],
  seafood: ["seafood_restaurant", "fish_and_chips_restaurant", "oyster_bar_restaurant"],
  latin: LATIN,
  peruvian: ["peruvian_restaurant", "latin_american_restaurant", "south_american_restaurant"],
  deli: DELI_LIKE,
  bodega: DELI_LIKE,
  sandwiches: DELI_LIKE,
  bagels: DELI_LIKE,
};

/** True unless Google's specific types contradict the template. No types,
 *  or only general ones, means no evidence either way: keep the template. */
export function templateFitsPlaceTypes(templateKey: string, types: string[] | null | undefined): boolean {
  if (!types || types.length === 0) return true;
  const specific = types.filter(isSpecific);
  if (specific.length === 0) return true;
  const fits = TEMPLATE_FITS[templateKey];
  if (!fits) return true;
  // A burger-only shop isn't a diner: the diner template's omelettes and
  // chicken plates aren't on its menu (7th Street Burger).
  if (templateKey === "diner" && specific.includes("hamburger_restaurant")) {
    return specific.some((t) => t === "diner" || t === "breakfast_restaurant" || t === "brunch_restaurant");
  }
  // A coffee bar with no food type isn't a diner/pizza/Chinese kitchen (Joe Coffee).
  return specific.some((t) => fits.includes(t));
}

const LEVEL_TIER: Record<string, 1 | 2 | 3 | 4> = {
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

/** Google's price level as a 1–4 band, or null when it has none. */
export function googlePriceBand(priceLevel: string | null | undefined): 1 | 2 | 3 | 4 | null {
  if (!priceLevel) return null;
  return LEVEL_TIER[priceLevel] ?? null;
}

/** True when Google says a meal there costs more than any template pick
 *  (templates top out around $14). Expensive/very expensive, or a per-person
 *  range that starts at $20 or more. */
export function priceTooHighForTemplate(place: {
  priceLevel?: string | null;
  priceRangeStart?: number | null;
}): boolean {
  const band = googlePriceBand(place.priceLevel);
  if (band != null && band >= 3) return true;
  if (place.priceRangeStart != null && place.priceRangeStart >= 20) return true;
  return false;
}

/** Venue price band (1–4) to show from Google, or null to keep the template's. */
export function venuePriceBandFromGoogle(place: {
  priceLevel?: string | null;
  priceRangeStart?: number | null;
}): 1 | 2 | 3 | 4 | null {
  const band = googlePriceBand(place.priceLevel);
  if (band != null) return band;
  if (place.priceRangeStart == null) return null;
  if (place.priceRangeStart >= 50) return 4;
  if (place.priceRangeStart >= 20) return 3;
  if (place.priceRangeStart >= 10) return 2;
  return 1;
}
