import { NextRequest, NextResponse } from "next/server";
import { CHAINS, type MenuItem as ChainMenuItem } from "@/lib/restaurantData";
import { inferMealType, mealMatches, type MealCategory } from "@/lib/inferMealType";
import { matchGenericCategory, templateByCuisineKey, displayCuisine, type GenericTemplate, type GenericPick } from "@/lib/genericRestaurants";
import { classificationOverride, refinedCategoryOverride } from "@/lib/venueClassification";
import { categoryFromPlacesTypes, categoryFromDohmhCuisine, chainRefinedCategory, reconcileGenericCategory, confirmsCafeFoodService, CATEGORY_META, type RefinedCategory } from "@/lib/refinedCategory";
import { canonicalBrand, normalizeVenueName, normalizePlacesName, healthyPickEligibility, classifyOrgVenue } from "@/lib/venue-normalize";
import { snapCoords, GRID_FINE } from "@/lib/geoSnap";
import { venuesNear } from "@/lib/dohmhVenues";
import { getVenueByCamis, badgeState, type BadgeState } from "@/lib/verifiedVenues";
import { chainHours, parseVerifiedHours, evaluateOpen, hoursChip, type OpenState, type VenueHours } from "@/lib/hours";
import { orderPicks, applyCalDisplayRule } from "@/lib/pickRanking";
import { isDessertBrand, classifyBar, barChipLabel, isAllowlistedFoodBar } from "@/lib/venuePolicy";
import { chainPriceFields, priceFields, type PriceBasis } from "@/lib/itemPrices";
import type { FoodType, PriceTier } from "@/lib/priceTiers";
import { templateFitsPlaceTypes, priceTooHighForTemplate, venuePriceBandFromGoogle } from "@/lib/placesPriceFit";
import { scoreMeal, estimateFiber, proteinPerDollar } from "@/lib/mealRanking";
import { getPlacesProvider, placesCallsToday } from "@/lib/places";
import { computeLiveness, livenessLabel, RANKED_EXCLUDED_LIVENESS, type Liveness } from "@/lib/liveness";
import { fetchCommunityClosed, isCommunityClosed } from "@/lib/communityClosed";
import { BODEGA_CUISINE_KEY, bodegaLiveness, isDuplicateOfDohmh, classifyBodegaCandidate, CHAIN_CONVENIENCE_LABEL } from "@/lib/bodegas";

export const dynamic = "force-dynamic";

const NON_FOOD_VENUE_RE = /\b(golf|bowling|cinema|theatre|theater|gym|fitness|coworking|workspace|co-work|members?\s*club|club\s*lounge|axe\s*throw|escape\s*room|trampoline|laser\s*tag|arcade|batting\s*cage|billiard|pool\s*hall|hookah|karaoke|night\s*club|strip\s*club|gentlemen|tattoo|spa\b(?!ghetti)|nail\s*salon|barber|beauty|laundromat|dry\s*clean|self.?storage|parking|gas\s*station)\b/i;

const COFFEE_ALLOWED_CATS = new Set(["cafe", "café", "deli", "sandwiches", "bagels"]);
const COFFEE_ALLOWED_CHAIN_CATS = new Set(["Coffee & Bakery"]);

// Keys that satisfy the "at least one bodega/deli in results" floor. "bodega"
// is the Places-ingested deli_bodega template (Round 7 phase 5) — a real,
// live bodega now counts toward the minimum, not just a DOHMH deli fallback.
const BODEGA_CLASS_KEYS = new Set(["deli", "halal", "bodega"]);

function isPrimaryFoodVenue(dba: string, cuisine: string): boolean {
  if (process.env.PULSENYC_VENUE_GATE === "off") return true;
  if (NON_FOOD_VENUE_RE.test(dba)) return false;
  return true;
}

// Dev-only audit trail: every venue kept out of ranked picks, with the reason —
// so future audits can see exactly what the eligibility gate is doing.
function logExclusion(dba: string | undefined, reason: string | undefined) {
  if (process.env.NODE_ENV !== "production") {
    console.log(`[smart-menu] excluded "${dba ?? "?"}" — ${reason ?? "unspecified"}`);
  }
}

function priceTierLabel(priceRange: number): string {
  if (priceRange <= 1) return "$";
  if (priceRange <= 2) return "$$";
  if (priceRange <= 3) return "$$$";
  return "$$$$";
}

const SNACK_FULL_MEAL_RE = /\b(entrees?|plates?|platters?|dinners?|combos?|family\s*size)\b/i;
const UNHEALTHY_SNACK_RE = /\b(glazed\s*donut|frosted\s*donut|cheese\s*danish|cinnamon\s*roll|chocolate\s*croissant)\b/i;

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Scoring lives in src/lib/mealRanking.ts (owner priority: protein + low cal,
// then fiber, then fat). Chains carry published fiber/fat/sodium/sugar.
function pulseScore(item: ChainMenuItem): number {
  return scoreMeal({
    cal: item.cal,
    protein: item.protein,
    fiber: item.fiber ?? null,
    fat: item.fat ?? null,
    sodium: item.sodium ?? null,
    sugar: item.sugar ?? null,
  });
}

/** Template / bodega / cafe pick → TopPick. Fiber is a name-based estimate and
 *  flagged as such; fat is unknown (neutral in scoring, 0 on the wire as before). */
function genericTopPick(p: GenericPick, id: string, category: string, priceRange: number): TopPick {
  const fiber = estimateFiber(p.name, p.description);
  const price = priceFields({ name: p.name, category, price: p.estimatedPrice, basis: "estimate", priceRange });
  const estPrice = price.estPrice;
  return {
    id,
    name: p.name,
    calories: p.cal,
    protein: p.protein,
    carbs: 0,
    fat: 0,
    fiber,
    fiberEstimated: true,
    pulseScore: scoreMeal({ cal: p.cal, protein: p.protein, fiber }),
    estPrice,
    proteinPerDollar: proteinPerDollar(p.protein, estPrice),
    sodium: null,
    sugar: null,
    foodType: price.foodType,
    priceTier: price.priceTier,
    priceBasis: price.priceBasis,
  };
}

// Brand matching lives in src/lib/venue-normalize.ts (canonicalBrand) — one
// alias map shared by every surface, covering DOHMH misspellings like
// "CHIPOTLE MEXCIAN GRILL # 2760".
function matchChain(dba: string): string | null {
  return canonicalBrand(dba)?.slug ?? null;
}

const BEVERAGE_RE = /\b(latte|cappuccino|espresso|americano|matcha|cold.?brew|drip coffee|chai|macchiato|mocha|frappuccino|refresher|hot.?chocolate|hot.?cocoa)\b/i;
const STRICT_BREAKFAST_RE = /\b(egg.?(and|&).?cheese|breakfast (wrap|burrito|sandwich|taco)|pancakes?|waffles?|french.?toast|hash.?browns?|biscuits?|omelets?|omelettes?|hotcakes|egg.?whites?.*(wrap|sandwich)|bagels?.*(cream|cheese)|mcmuffin|scrambled?)\b/i;
const ALL_DAY_BREAKFAST_CATS = new Set(["deli", "diner", "cafe", "café", "bodega"]);

function applyMealGuards(name: string, protein: number, cal: number, activeMeal: MealCategory, categoryKey: string, sugar?: number): boolean {
  if (BEVERAGE_RE.test(name)) {
    if (activeMeal === "lunch" || activeMeal === "dinner") return false;
    if (activeMeal !== "coffee" && protein < 5) return false;
  }
  if (activeMeal === "lunch" || activeMeal === "dinner" || activeMeal === "snack") {
    if (STRICT_BREAKFAST_RE.test(name) && !ALL_DAY_BREAKFAST_CATS.has(categoryKey.toLowerCase())) return false;
  }
  if (activeMeal === "snack") {
    if (cal > 450) return false;
    if (protein > 25) return false;
    if (SNACK_FULL_MEAL_RE.test(name)) return false;
    if (UNHEALTHY_SNACK_RE.test(name)) return false;
    if (sugar != null && sugar > 20 && protein < 5) return false;
  }
  if (activeMeal === "coffee") {
    if (protein >= 15 && cal >= 400) return false;
  }
  if ((activeMeal === "lunch" || activeMeal === "dinner") && cal < 250 && protein < 10) return false;
  return true;
}

function mealFilterFn(meal: string): (item: ChainMenuItem) => boolean {
  const activeMeal = meal as MealCategory;
  return (item) => {
    const inferred = inferMealType(item.name, item.tags);
    if (!mealMatches(inferred, activeMeal)) {
      if (!(activeMeal === "snack" && item.cal <= 300 && inferred !== "lunch" && inferred !== "dinner")) return false;
    }
    return applyMealGuards(item.name, item.protein, item.cal, activeMeal, "", item.sugar);
  };
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Dec 2026: the flat $15 cap on template picks is gone. Every pick now
// carries a $ to $$$$ tier relative to its kind of food, and the client's
// "Up to" price control decides what ranks (a pricier pick moves to "Worth a
// splurge" instead of vanishing).

function filterGenericPicks(picks: GenericPick[], meal: string, category: string, seed: number = 0): GenericPick[] {
  const activeMeal = meal as MealCategory;
  const catKey = category.toLowerCase();
  const scored = picks
    .filter(p => applyMealGuards(p.name, p.protein, p.cal, activeMeal, catKey))
    .map(p => {
      const inferred = inferMealType(p.name, undefined, category);
      let priority = 0;
      if (inferred === activeMeal) priority = 2;
      else if (mealMatches(inferred, activeMeal)) priority = 1;
      return { pick: p, priority };
    });

  // No cuisine-coherent pick for this meal: return none — the venue card
  // renders "Smart ordering tips" guidance instead of an incoherent dish.
  if (scored.length === 0) return [];

  scored.sort((a, b) => b.priority - a.priority);
  const result: GenericPick[] = [];
  const maxPri = scored[0].priority;

  // Meal-coherence guard: if the best pick still doesn't belong to the active
  // meal (priority 0 = neither an exact nor a compatible match), surface NONE —
  // a dinner lasagna must never headline the Breakfast tab. The card falls back
  // to ordering guidance.
  if (maxPri === 0) return [];
  const topTier = scored.filter(s => s.priority === maxPri);
  const rest = scored.filter(s => s.priority < maxPri);

  const offset = seed % topTier.length;
  for (let i = 0; i < Math.min(3, topTier.length); i++) {
    result.push(topTier[(offset + i) % topTier.length].pick);
  }
  if (result.length < 3 && rest.length > 0) {
    const nextPri = rest[0].priority;
    const nextBatch = rest.filter(s => s.priority === nextPri);
    const rOff = seed % nextBatch.length;
    for (let i = 0; result.length < 3 && i < nextBatch.length; i++) {
      result.push(nextBatch[(rOff + i) % nextBatch.length].pick);
    }
  }
  return result;
}

interface DOHMHRow {
  camis?: string;
  dba?: string;
  cuisine_description?: string;
  grade?: string;
  building?: string;
  street?: string;
  boro?: string;
  latitude?: string;
  longitude?: string;
  inspection_date?: string;
}

interface TopPick {
  id: string;
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  /** True when fiber is a name-based estimate (templates, unverified items) */
  fiberEstimated?: boolean;
  pulseScore: number;
  /** Estimated price of this order in dollars; null = unknown (UI shows the ~$ band) */
  estPrice: number | null;
  /** Grams of protein per dollar of estPrice; null when price is unknown */
  proteinPerDollar?: number | null;
  /** True when this brand has nothing under the 600-cal display target — the
   *  UI labels it instead of silently showing a 780-cal "top pick" */
  overCalTarget?: boolean;
  /** mg; null = unknown (the Lighter filter lets unknowns pass) */
  sodium?: number | null;
  /** g; null = unknown */
  sugar?: number | null;
  /** What kind of food this order is — the tier compares against its NYC norm */
  foodType: FoodType;
  /** 1 = $ very cheap … 4 = $$$$ pricier, relative to foodType (src/lib/priceTiers.ts) */
  priceTier: PriceTier;
  /** How the price was found: listed item, brand typical, verified, template estimate, or band only */
  priceBasis: PriceBasis;
}

interface ApiResult {
  restaurantId: string;
  slug: string;
  restaurantName: string;
  cuisine: string;
  priceRange: number;
  priceTier: string;
  distance: number;
  walkMinutes: number;
  lat: number;
  lng: number;
  address: string;
  grade: string;
  inspectedAt: string | null;
  isGeneric: boolean;
  category: string;
  topPicks: TopPick[];
  /** Best beverage, surfaced separately so a 5-cal cold brew can't headline */
  bestDrink: { name: string; calories: number; protein: number } | null;
  /** Same-brand locations within the radius collapsed into this card */
  locationCount: number;
  otherLocations: { address: string; walkMinutes: number; grade: string }[];
  /** Generic-template ordering guidance shown when no coherent pick exists */
  orderingTip?: string;
  /** Set when this venue has an in-person-verified menu (the data moat) */
  verifiedBadge?: BadgeState | null;
  verifiedAt?: string | null;
  /** Slug of the real /restaurants/{slug} detail page (verified venues only) */
  verifiedSlug?: string | null;
  /** DOHMH CAMIS id — the shareable /spot/[venueId] key for real venues. */
  camis?: string | null;
  /** Round 7 liveness — Google Places is the liveness source of truth.
   *  Gated states (closed/stale/mismatch) never occupy a ranked slot. */
  liveness?: Liveness;
  /** When Places last confirmed this venue (confident matches only) */
  livenessCheckedAt?: string | null;
  /** Dimmed-map label for liveness-gated venues; absent for rankable ones */
  livenessLabel?: string | null;
  /** Google place_id (confident matches) — anchors directions to the door */
  placeId?: string | null;
  matchConfidence?: number | null;
  /** Refined category (owner override → Places types → DOHMH heuristic) */
  refinedCategory?: RefinedCategory | null;
  /** Card chip for the refined category (consistent icon set) */
  categoryChip?: { label: string; icon: string } | null;
  /** Where the venue record came from: DOHMH inspections (default) or the
   *  Places bodega ingestion path (no DOHMH grade — NYS retail food store) */
  source?: "dohmh" | "places";
  /** Open/closed at query time. "unknown" when we have no hours source. */
  openState: OpenState;
  /** Where the hours came from: brand-default | verified | api | unknown */
  hoursSource: VenueHours["source"];
  /** Chip label + tone for the UI ("Open now" / "Closed · opens 7am" / "Hours unknown") */
  hoursChip: { label: string; tone: "open" | "closed" | "unknown" };
}

// The only params this endpoint reads. Anything else (e.g. a probing
// `&sort=calories` — sorting is client-side) is ignored: the request is
// answered normally, never altered or slowed by unknown params (July 6 audit).
const KNOWN_PARAMS = new Set(["lat", "lng", "meal", "at"]);
const KNOWN_MEALS = new Set(["breakfast", "lunch", "coffee", "snack", "dinner"]);

export async function GET(req: NextRequest) {
  // Latency observability (Round 8 phase 3): warm-cell requests must stay
  // <500ms with ~0 Places calls (everything cache-served). Logged on every
  // request so a cold-cache or budget regression shows up in Vercel logs,
  // not in a user complaint.
  const t0 = Date.now();
  const placesCallsBefore = placesCallsToday();
  try {
    const { searchParams } = req.nextUrl;
    for (const key of searchParams.keys()) {
      if (!KNOWN_PARAMS.has(key) && process.env.NODE_ENV !== "production") {
        console.log(`[smart-menu] ignoring unknown param "${key}"`);
      }
    }
    const lat = searchParams.get("lat");
    const lng = searchParams.get("lng");
    const mealParam = searchParams.get("meal") || "lunch";
    const meal = KNOWN_MEALS.has(mealParam) ? mealParam : "lunch";
    // The "When" selector evaluates hours at the SELECTED time, not always now.
    // `at` is epoch millis; falls back to server now.
    const atParam = searchParams.get("at");
    const when = atParam && /^\d+$/.test(atParam) ? new Date(parseInt(atParam, 10)) : new Date();

    if (!lat || !lng) {
      return NextResponse.json({ error: "lat and lng required", restaurants: [] }, { status: 400 });
    }

    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);

    // Snapped query center → shared Next data-cache entry for everyone in the
    // same ~500m cell; padded radius + true-distance filter keep results exact
    // Venues come from the Supabase DOHMH mirror, nearest-first from the TRUE
    // query point (Dec 2026). The old live Socrata query (800 inspection rows
    // ordered by grade, around a snapped cell) silently returned [] on 503s
    // and an arbitrary non-nearest subset in dense Manhattan. The snapped
    // cell is still used for the shared Places bodega cache below.
    const RADIUS_M = 800;
    const snapped = snapCoords(latNum, lngNum, GRID_FINE);
    const { rows: rawRows, source: venueSource } = await venuesNear(latNum, lngNum, RADIUS_M);

    // DOHMH returns one row per inspection(×violation). Collapse to the most
    // recent graded inspection per venue BEFORE ranking — first-row-wins was
    // showing R40's Apr 2023 inspection instead of its Apr 2026 grade (July 5
    // audit). The query already filters grade IN('A','B'), so the max-date row
    // per venue is the latest graded one.
    const byVenue = new Map<string, DOHMHRow>();
    for (const r of rawRows) {
      const key = r.camis || `${r.dba}-${r.building}-${r.street}`;
      const prev = byVenue.get(key);
      if (!prev || (r.inspection_date ?? "") > (prev.inspection_date ?? "")) byVenue.set(key, r);
    }
    const rows = [...byVenue.values()];

    const filterFn = mealFilterFn(meal);
    const chainResults: ApiResult[] = [];
    const genericResults: ApiResult[] = [];
    const seenKeys = new Set<string>();

    let venueGateExcluded = 0;

    for (const r of rows) {
      const rLat = parseFloat(r.latitude || "0");
      const rLng = parseFloat(r.longitude || "0");
      if (rLat === 0) continue;

      if (!isPrimaryFoodVenue(r.dba || "", r.cuisine_description || "")) {
        venueGateExcluded++;
        logExclusion(r.dba, "non-food venue (name pattern)");
        continue;
      }

      // Dessert/bubble-tea brands never occupy ranked pick slots — checked
      // BEFORE brand matching because Tiger Sugar/Kung Fu Tea are curated
      // chains, and before cuisine because DOHMH licenses Mango Mango as
      // "Fruits/Vegetables" (July 5 audit, P0).
      if (isDessertBrand(r.dba || "")) {
        venueGateExcluded++;
        logExclusion(r.dba, "dessert/bubble-tea brand");
        continue;
      }

      const address = [r.building, r.street, r.boro].filter(Boolean).join(" ");
      const distMeters = haversine(latNum, lngNum, rLat, rLng);
      if (distMeters > RADIUS_M) continue; // outside the user's true radius (snap padding)
      const walkMinutes = Math.round(distMeters / 80);

      const chainSlug = matchChain(r.dba || "");

      if (chainSlug) {
        const key = `${chainSlug}-${r.building}-${r.street}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const chain = CHAINS.find((c) => c.slug === chainSlug);
        if (!chain) continue;

        if (meal === "coffee" && !COFFEE_ALLOWED_CHAIN_CATS.has(chain.category)) continue;

        const activeMeal = meal as MealCategory;
        // Pure PulseScore ordering (strict meal-match only breaks ties) — the
        // card says "ranked by PulseScore", so a strictness bonus must never
        // put a 65 above an 80 (July 5 audit, P0).
        const scoredAll = chain.items
          .filter(filterFn)
          .map((item) => {
            const ps = pulseScore(item);
            const strict = inferMealType(item.name, item.tags) === activeMeal;
            return {
              pick: {
                id: `${chainSlug}-${item.name.replace(/\s+/g, "-").toLowerCase()}`,
                name: item.name,
                calories: item.cal,
                protein: item.protein,
                carbs: item.carbs,
                fat: item.fat,
                fiber: item.fiber ?? 0,
                fiberEstimated: false,
                pulseScore: ps,
                sodium: item.sodium ?? null,
                sugar: item.sugar ?? null,
                // Item-level NYC price when listed (src/data/chain-item-prices.json),
                // the brand's typical price for mains otherwise; tiered against
                // the kind of food (Dec 2026 filter rebuild).
                ...(() => {
                  const pf = chainPriceFields(chainSlug, item.name, chain.category, chain.priceRange);
                  return { ...pf, proteinPerDollar: proteinPerDollar(item.protein, pf.estPrice) };
                })(),
              },
              strict,
            };
          })
          .sort((a, b) => b.pick.pulseScore - a.pick.pulseScore || Number(b.strict) - Number(a.strict))
          .map((s) => s.pick);

        if (scoredAll.length === 0) continue;

        // Headline rule: for breakfast/lunch/dinner the "best order" must be a
        // real MEAL (>=200 cal, not a beverage OR side — round 5 extends the
        // round-2 drink rule). Drinks surface separately as bestDrink. The
        // 600-cal display rule drops over-target items from ranked cards when
        // the brand has anything under target (BWW's 780-cal Caesar stays on
        // the chain's full menu page, never in the ranked card).
        const drinks = scoredAll.filter((s) => BEVERAGE_RE.test(s.name));
        const candidates = meal === "coffee" || meal === "snack"
          ? scoredAll
          : scoredAll.filter((s) => !BEVERAGE_RE.test(s.name));
        // Up to 6 so the client's protein / price / Lighter filters can fall
        // through to the next-best order; the card still headlines the first.
        const scored: TopPick[] = orderPicks(applyCalDisplayRule(candidates), activeMeal).slice(0, 6);
        if (scored.length === 0) {
          logExclusion(r.dba, "no coherent meal pick for this tab (chain)");
          continue;
        }
        const bestDrink = meal !== "coffee" && drinks.length > 0
          ? { name: drinks[0].name, calories: drinks[0].calories, protein: drinks[0].protein }
          : null;

        const chHours = chainHours(chainSlug, chain.category);
        const chState = evaluateOpen(chHours, when);
        chainResults.push({
          restaurantId: `${chainSlug}-${rLat.toFixed(4)}`,
          slug: chainSlug,
          restaurantName: chain.name,
          cuisine: chain.category,
          priceRange: chain.priceRange,
          priceTier: priceTierLabel(chain.priceRange),
          distance: Math.round(distMeters),
          walkMinutes,
          lat: rLat,
          lng: rLng,
          address,
          grade: r.grade || "",
          inspectedAt: r.inspection_date ?? null,
          isGeneric: false,
          category: chain.category,
          topPicks: scored,
          bestDrink,
          locationCount: 1,
          otherLocations: [],
          camis: r.camis ?? null,
          // Brand category is ground truth for chains (Round 8 phase 1): the
          // chip renders the curated category verbatim, and the enrichment
          // pass never re-types a brand match from Places types (the Queens
          // Blvd Starbucks is typed convenience_store — still a coffee shop).
          refinedCategory: chainRefinedCategory(chain.category),
          categoryChip: { label: chain.category, icon: chain.emoji },
          openState: chState,
          hoursSource: chHours.source,
          hoursChip: hoursChip(chState, chHours, when),
        });
      } else {
        // Bars, lounges, dessert-only, hotel kitchens never make ranked
        // healthy picks (brand-matched venues were handled above and are
        // exempt). They remain findable in the full map view (/api/nearby-food).
        const elig = healthyPickEligibility(r.dba || "", r.cuisine_description || "", false, meal);
        if (!elig.eligible) {
          venueGateExcluded++;
          logExclusion(r.dba, elig.reason);
          continue;
        }

        // ── Verified-venue match (the data moat) ────────────────────────
        // In-person-verified menus replace template estimates entirely: real
        // dish names, real prices, real macros, and a working detail page.
        const vv = r.camis ? getVenueByCamis(r.camis) : undefined;
        if (vv && vv.verification.status === "verified" && vv.menuItems.length > 0) {
          const vKey = `verified-${vv.slug}`;
          if (seenKeys.has(vKey)) continue;
          seenKeys.add(vKey);

          // PulseScore first (the card's stated ranking), the in-person
          // isRecommended flag breaks ties. Headline must still be a meal.
          const rankedPicks = [...vv.menuItems]
            .map((m, i) => {
              // Walk-in fiber when recorded; otherwise a flagged name estimate
              const fiberKnown = m.fiber != null;
              const fiber = fiberKnown ? (m.fiber as number) : estimateFiber(m.name);
              return {
                id: `${vv.slug}-verified-${i}`,
                name: m.name,
                calories: m.calories ?? 0,
                protein: m.protein ?? 0,
                carbs: m.carbs ?? 0,
                fat: m.fat ?? 0,
                fiber,
                fiberEstimated: !fiberKnown,
                pulseScore: scoreMeal({
                  cal: m.calories ?? 0,
                  protein: m.protein ?? 0,
                  fiber,
                  fat: m.fat,
                  sodium: m.sodium,
                }),
                sodium: m.sodium ?? null,
                sugar: null,
                ...priceFields({ name: m.name, category: vv.venueType, price: m.price, basis: "verified", priceRange: vv.priceBand ?? 2 }),
                proteinPerDollar: proteinPerDollar(m.protein ?? 0, m.price),
                _rec: m.isRecommended,
              };
            })
            .sort((a, b) => b.pulseScore - a.pulseScore || Number(b._rec) - Number(a._rec))
            .map(({ _rec, ...rest }) => rest);
          const vvPicks: TopPick[] = orderPicks(applyCalDisplayRule(rankedPicks), meal as MealCategory).slice(0, 6);

          const vvHours = parseVerifiedHours(vv.hours);
          const vvState = evaluateOpen(vvHours, when);
          chainResults.push({
            restaurantId: vv.id,
            slug: vv.slug,
            restaurantName: vv.name,
            cuisine: vv.venueType,
            priceRange: vv.priceBand ?? 2,
            priceTier: priceTierLabel(vv.priceBand ?? 2),
            distance: Math.round(distMeters),
            walkMinutes,
            lat: rLat,
            lng: rLng,
            address,
            grade: r.grade || vv.dohmhGrade || "",
            inspectedAt: r.inspection_date ?? vv.dohmhInspectedAt,
            isGeneric: false,
            category: vv.venueType,
            topPicks: vvPicks,
            bestDrink: null,
            locationCount: 1,
            otherLocations: [],
            verifiedBadge: badgeState(vv.verification),
            verifiedAt: vv.verification.verifiedAt,
            verifiedSlug: vv.slug,
            camis: r.camis ?? null,
            openState: vvState,
            hoursSource: vvHours.source,
            hoursChip: hoursChip(vvState, vvHours, when),
          });
          continue;
        }
        // Matched but not yet menu-verified: use the curated clean name, keep
        // template picks, no badge, no detail link.
        const cleanName = vv?.name;

        // Per-venue classification override wins over DOHMH cuisine (fixes
        // Maman/"French" → pizza+lasagna). "none" forces guidance-only.
        const override = classificationOverride(cleanName ?? r.dba ?? "");
        const template = override
          ? templateByCuisineKey(override)
          : matchGenericCategory(r.cuisine_description || "");
        if (!template) continue;

        if (meal === "coffee" && !COFFEE_ALLOWED_CATS.has(template.cuisineKey)) continue;

        const addrKey = `generic-${template.cuisineKey}-${r.building}-${r.street}`;
        if (seenKeys.has(addrKey)) continue;
        seenKeys.add(addrKey);

        const dba = cleanName ?? normalizeVenueName(r.dba || template.category);
        const seed = hashStr(dba + (r.building || "") + (r.street || ""));

        const filteredPicks = filterGenericPicks(template.picks, meal, template.category, seed);
        // Seed rotation decides WHICH picks a venue shows (variety across
        // venues sharing a template); orderPicks decides their ORDER — score
        // descending, meal headline (Woodbines must lead with Roast Chicken 80,
        // not Pasta 45; Tamashii must never headline Edamame).
        const topPicks: TopPick[] = orderPicks(
          applyCalDisplayRule(
            filteredPicks.map((p, i) => genericTopPick(p, `${template.cuisineKey}-generic-${seed}-${i}`, template.category, template.priceRange)),
          ),
          meal as MealCategory,
        );

        // Generic template = no real venue identity, so hours are unknown.
        // Allowed in picks, but the card shows "Hours unknown", never "open".
        const genState: OpenState = "unknown";
        // Chip tells the truth about the VENUE (DOHMH cuisine), not the pick
        // template (Havana Central is Cuban, not "Mexican" — July 5 audit).
        // Ranked food-forward bars say so: Woodbines is a "Gastropub", not a
        // "Diner" (its Irish cuisine borrows the diner template).
        const barChip = classifyBar(r.dba || "", r.cuisine_description || "") === "food-forward-bar"
          ? barChipLabel(r.dba || "")
          : null;
        const venueCuisine = barChip ?? (displayCuisine(r.cuisine_description || "") || template.category);
        genericResults.push({
          restaurantId: `generic-${template.cuisineKey}-${rLat.toFixed(4)}`,
          slug: `generic-${template.cuisineKey}`,
          restaurantName: dba,
          cuisine: venueCuisine,
          priceRange: template.priceRange,
          priceTier: priceTierLabel(template.priceRange),
          distance: Math.round(distMeters),
          walkMinutes,
          lat: rLat,
          lng: rLng,
          address,
          grade: r.grade || "",
          inspectedAt: r.inspection_date ?? null,
          isGeneric: true,
          category: barChip ?? template.category,
          topPicks,
          bestDrink: null,
          locationCount: 1,
          otherLocations: [],
          orderingTip: template.orderingTip,
          camis: r.camis ?? null,
          // Refined category baseline: owner override → DOHMH heuristic.
          // A Places-type match upgrades this in the enrichment pass.
          refinedCategory: refinedCategoryOverride(dba) ?? categoryFromDohmhCuisine(r.cuisine_description),
          openState: genState,
          hoursSource: "unknown",
          hoursChip: hoursChip(genState, null, when),
        });
        const gLast = genericResults[genericResults.length - 1];
        if (gLast.refinedCategory) gLast.categoryChip = CATEGORY_META[gLast.refinedCategory];
      }
    }

    // ── Bodega ingestion (Round 7 phase 5) ────────────────────────────────
    // Bodegas/delis without a full prepared-food permit are licensed by NY
    // State Ag & Markets, not DOHMH, so they never appear in the inspection
    // feed — yet the hero promises picks "even at the bodega". Pull them from
    // Places (cached per cell) and merge as first-class deli_bodega candidates
    // with real geometry, hours and a live businessStatus. They carry no
    // letter grade (the card shows "NYS retail food store"). Skipped in coffee
    // mode and whenever the layer is dark (no key) — behavior stays identical.
    const provider = getPlacesProvider();
    const bodegaTemplate = templateByCuisineKey(BODEGA_CUISINE_KEY);
    // Chain convenience/drugstore candidates (7-Eleven, Duane Reade): never
    // ranked — a 7-Eleven card undercuts "even at the bodega" — but kept on
    // the map, dimmed, like liveness-gated venues (Round 8 phase 2).
    const mapOnlyChainStores: ApiResult[] = [];
    if (provider.enabled && meal !== "coffee" && bodegaTemplate) {
      const dohmhForDedup = rows
        .map((r) => ({ name: r.dba || "", lat: parseFloat(r.latitude || "0"), lng: parseFloat(r.longitude || "0") }))
        .filter((v) => v.lat !== 0 && v.name);
      // Snapped numeric center → the per-cell bodega cache is shared by
      // everyone in the same ~500m cell (snapCoords returns query strings).
      const bodegaPlaces = await provider.searchBodegas({ lat: parseFloat(snapped.lat), lng: parseFloat(snapped.lng), radiusM: RADIUS_M });
      for (const place of bodegaPlaces ?? []) {
        const bDist = haversine(latNum, lngNum, place.lat, place.lng);
        if (bDist > RADIUS_M) continue; // outside the user's true radius
        // Same storefront under both regulators → keep the DOHMH record (it has
        // a grade), drop the Places duplicate.
        if (isDuplicateOfDohmh(place, dohmhForDedup)) continue;
        const bId = `places-bodega-${place.placeId}`;
        if (seenKeys.has(bId)) continue;
        seenKeys.add(bId);

        // Ingestion gate (Round 8): gas stations are not bodegas — a "bp"
        // pump must never carry turkey-sandwich picks. Chain convenience/
        // drugstores go map-only (owner-editable tables in venue-policy.json).
        const gate = classifyBodegaCandidate(place);
        if (gate.verdict === "exclude-fuel") {
          logExclusion(place.displayName, gate.reason);
          continue;
        }

        // Places casing is sloppy ("Los griegos") — the stronger title-caser
        // applies only to Places-sourced names (July 14 closeout).
        const bName = normalizePlacesName(place.displayName || bodegaTemplate.category);
        const bSeed = hashStr(place.placeId);
        const bPicks = filterGenericPicks(bodegaTemplate.picks, meal, bodegaTemplate.category, bSeed);
        const bTop: TopPick[] = orderPicks(
          applyCalDisplayRule(
            bPicks.map((p, i) => genericTopPick(p, `bodega-${place.placeId}-${i}`, bodegaTemplate.category, bodegaTemplate.priceRange)),
          ),
          meal as MealCategory,
        );

        // Real hours from Places (phase 3 semantics), evaluated NYC-local — so a
        // bodega that's closed at 11 PM can't rank as open.
        const bHours: VenueHours = place.weeklyHours
          ? { weekly: place.weeklyHours, source: "google" }
          : { weekly: null, source: "unknown" };
        const bState = evaluateOpen(bHours, when);

        const bodegaEntry: ApiResult = {
          restaurantId: bId,
          slug: `generic-${BODEGA_CUISINE_KEY}`,
          restaurantName: bName,
          cuisine: "Deli / Bodega",
          priceRange: bodegaTemplate.priceRange,
          priceTier: priceTierLabel(bodegaTemplate.priceRange),
          distance: Math.round(bDist),
          walkMinutes: Math.round(bDist / 80),
          lat: place.lat,
          lng: place.lng,
          address: (place.formattedAddress || "").replace(/,\s*USA$/, ""),
          grade: "", // NYS-licensed retail food store — never a DOHMH letter grade
          inspectedAt: null,
          isGeneric: true,
          category: bodegaTemplate.category,
          topPicks: bTop,
          bestDrink: null,
          locationCount: 1,
          otherLocations: [],
          orderingTip: bodegaTemplate.orderingTip,
          camis: null,
          source: "places",
          placeId: place.placeId,
          matchConfidence: null,
          // A live Places record: liveness comes straight from businessStatus
          // (a community 'closed' report can still override it below).
          liveness: bodegaLiveness(place.businessStatus),
          livenessCheckedAt: new Date().toISOString(),
          refinedCategory: "deli_bodega",
          categoryChip: CATEGORY_META["deli_bodega"],
          openState: bState,
          hoursSource: bHours.source,
          hoursChip: hoursChip(bState, place.weeklyHours ? bHours : null, when),
        };
        if (gate.verdict === "map-only-chain") {
          // Never ranked; map pin only, dimmed, honestly labeled. Picks are
          // stripped — the card never renders, so the payload stays lean.
          bodegaEntry.topPicks = [];
          bodegaEntry.orderingTip = undefined;
          bodegaEntry.livenessLabel = CHAIN_CONVENIENCE_LABEL;
          logExclusion(place.displayName, gate.reason);
          mapOnlyChainStores.push(bodegaEntry);
        } else {
          genericResults.push(bodegaEntry);
        }
      }
    }

    // ── Brand dedupe: collapse same-brand venues into one card ─────────────
    // "Dunkin' · 4 locations nearby · nearest 2 blocks" instead of four
    // identical Dunkin' cards. Nearest location is the primary.
    const byBrand = new Map<string, ApiResult[]>();
    for (const r of chainResults) {
      const group = byBrand.get(r.slug);
      if (group) group.push(r);
      else byBrand.set(r.slug, [r]);
    }
    chainResults.length = 0;
    for (const group of byBrand.values()) {
      group.sort((a, b) => a.distance - b.distance);
      const primary = group[0];
      primary.locationCount = group.length;
      primary.otherLocations = group.slice(1, 6).map((g) => ({
        address: g.address,
        walkMinutes: g.walkMinutes,
        grade: g.grade,
      }));
      chainResults.push(primary);
    }

    chainResults.sort((a, b) => a.distance - b.distance);
    genericResults.sort((a, b) => a.distance - b.distance);

    // A venue with NO coherent picks can never occupy a ranked slot (July 5
    // audit: Mango Mango ranked with topPicks: [] and a boilerplate café tip).
    // Guidance-only venues are still returned — appended after the ranked
    // candidates so the client renders them below the ranked set, unranked.
    const guidanceOnly = genericResults.filter((r) => r.topPicks.length === 0);
    const rankableGenerics = genericResults.filter((r) => r.topPicks.length > 0);
    genericResults.length = 0;
    genericResults.push(...rankableGenerics);

    // Interleave: aim for 2+ generics in the top 5 when available
    const mixed: ApiResult[] = [];
    let ci = 0, gi = 0;
    const seenSlugs = new Set<string>();

    // Take closest generic first, then alternate
    while (mixed.length < 10 && (ci < chainResults.length || gi < genericResults.length)) {
      const genericCount = mixed.filter(r => r.isGeneric).length;
      const chainCount = mixed.filter(r => !r.isGeneric).length;

      // Prefer generic if we need more to reach the 2-minimum target within first 5
      const needMoreGeneric = genericCount < 2 && mixed.length < 5 && gi < genericResults.length;
      const needMoreChain = chainCount < 2 && mixed.length < 5 && ci < chainResults.length;

      let pickGeneric: boolean;
      if (needMoreGeneric && !needMoreChain) {
        pickGeneric = true;
      } else if (needMoreChain && !needMoreGeneric) {
        pickGeneric = false;
      } else if (gi < genericResults.length && ci < chainResults.length) {
        pickGeneric = genericResults[gi].distance <= chainResults[ci].distance;
      } else {
        pickGeneric = gi < genericResults.length;
      }

      if (pickGeneric && gi < genericResults.length) {
        const spot = genericResults[gi++];
        const dedup = `${spot.category}-${spot.address}`;
        if (!seenSlugs.has(dedup)) {
          seenSlugs.add(dedup);
          mixed.push(spot);
        }
      } else if (ci < chainResults.length) {
        const spot = chainResults[ci++];
        if (!seenSlugs.has(spot.slug + "-" + spot.address)) {
          seenSlugs.add(spot.slug + "-" + spot.address);
          mixed.push(spot);
        }
      } else {
        break;
      }
    }

    const deduped: ApiResult[] = [];
    const seenPicks = new Set<string>();
    for (const spot of mixed) {
      if (spot.topPicks.length > 0) {
        const pickKey = `${spot.topPicks[0].name}-${spot.topPicks[0].calories}`;
        if (seenPicks.has(pickKey) && spot.isGeneric) continue;
        seenPicks.add(pickKey);
      }
      deduped.push(spot);
    }

    // Forced bodega minimum: guarantee ≥1 deli/halal in results (except coffee mode)
    if (meal !== "coffee") {
      const hasBodega = deduped.some(r => r.isGeneric && BODEGA_CLASS_KEYS.has(r.slug.replace("generic-", "")));
      if (!hasBodega) {
        const bodegaCandidate = genericResults.find(r => {
          const key = r.slug.replace("generic-", "");
          return BODEGA_CLASS_KEYS.has(key) && !deduped.some(d => d.restaurantId === r.restaurantId);
        });
        if (bodegaCandidate) {
          if (deduped.length >= 5) {
            deduped.splice(4, 0, bodegaCandidate);
          } else {
            deduped.push(bodegaCandidate);
          }
        }
      }
    }

    // Ranked candidates first, then up to 3 guidance-only venues (clearly
    // pickless — the client shows them under an "ordering guidance" divider).
    const candidates = [...deduped.slice(0, 10), ...guidanceOnly.slice(0, 3)];

    // ── Liveness gate (Round 7) ─────────────────────────────────────────────
    // Lazy enrichment: ONLY venues that reached the candidate set hit Places
    // (≤13 per query, 7-day cached). A null enrichment = the lookup was not
    // attempted (no key / budget / network) — behavior stays DOHMH-only.
    // (`provider` is created above for bodega ingestion and reused here.)
    const communityClosedIndex = await fetchCommunityClosed();
    await Promise.all(
      candidates.map(async (v) => {
        const community = isCommunityClosed(communityClosedIndex, {
          camis: v.camis,
          restaurantId: v.restaurantId,
          name: v.restaurantName,
          address: v.address,
        });

        // Places-sourced bodegas are already live records with geometry, hours
        // and a businessStatus-derived liveness set at ingestion — don't
        // re-enrich them (their key is a place_id, not a CAMIS). A community
        // 'closed' report still soft-excludes them.
        if (v.source === "places") {
          if (community) v.liveness = "community-closed";
          return;
        }

        const enrichment = provider.enabled
          ? await provider.enrichVenue({
              key: v.camis ?? v.restaurantId,
              name: v.restaurantName,
              address: v.address,
              lat: v.lat,
              lng: v.lng,
            })
          : null;
        v.liveness = computeLiveness(enrichment, v.inspectedAt, community);

        // Brand-matched chains and in-person-verified venues are known real,
        // live venues. The stale/commissary gates exist for dead INDEPENDENT
        // permits — so a Starbucks whose nearest Places branch is >150m from
        // its DOHMH block-face point (geocoding noise or a busier sibling
        // branch) must NOT be dropped from ranked as a "commercial kitchen".
        // A genuine closed-status still gates them; only the geometry-noise
        // states are exempted.
        if (!v.isGeneric && (v.liveness === "address-mismatch" || v.liveness === "unverified-stale")) {
          v.liveness = "dohmh-only";
        }

        if (enrichment?.status === "matched" && enrichment.place) {
          const place = enrichment.place;
          v.placeId = place.placeId;
          v.matchConfidence = enrichment.matchConfidence;
          v.livenessCheckedAt = enrichment.fetchedAt;
          // Storefront geometry beats DOHMH block-face geocoding: pins,
          // distance and walk time recompute from the door, and the display
          // address is the real storefront (the Maman/Austell class of "pin
          // points at a dot" errors). DOHMH lat/lng stays only as fallback.
          v.lat = place.lat;
          v.lng = place.lng;
          const correctedDist = haversine(latNum, lngNum, place.lat, place.lng);
          v.distance = Math.round(correctedDist);
          v.walkMinutes = Math.round(correctedDist / 80);
          if (place.formattedAddress) {
            v.address = place.formattedAddress.replace(/,\s*USA$/, "");
          }
          // Real hours (phase 3): Places regularOpeningHours beat brand
          // defaults and "unknown", but never owner-verified hours. This is
          // what lifts hours coverage past the ~25% chain-only ceiling —
          // and evaluateOpen stays NYC-local, so a closed breakfast café
          // can't rank at 11 PM while the 24h diner can.
          if (place.weeklyHours && v.hoursSource !== "verified") {
            const gHours: VenueHours = { weekly: place.weeklyHours, source: "google" };
            v.openState = evaluateOpen(gHours, when);
            v.hoursSource = "google";
            v.hoursChip = hoursChip(v.openState, gHours, when);
          }
          // Café lunch upgrade (Round 8 + Jul 14 closeout): a café-templated
          // venue that Places confirms as a real food café (`cafe` or
          // `restaurant` type — the Madame Sousou camis 50012082 class) gets
          // the light-lunch café picks. Dessert/juice/coffee-only shops
          // (Blended Smoothies, Didi's) keep guidance-only.
          if (v.isGeneric && v.slug === "generic-cafe" && v.topPicks.length === 0) {
            const foodTemplate = confirmsCafeFoodService(place.types) ? templateByCuisineKey("cafe-food") : null;
            if (foodTemplate) {
              const cfSeed = hashStr(v.restaurantName + v.address);
              const cfPicks = filterGenericPicks(foodTemplate.picks, meal, foodTemplate.category, cfSeed);
              v.topPicks = orderPicks(
                applyCalDisplayRule(
                  cfPicks.map((p, i) => genericTopPick(p, `cafe-food-${cfSeed}-${i}`, foodTemplate.category, foodTemplate.priceRange)),
                ),
                meal as MealCategory,
              );
              if (v.topPicks.length > 0) v.orderingTip = foodTemplate.orderingTip;
            }
          }

          // Template fit (Dec 18 2026 price spot test): a generic venue whose
          // Google cuisine types or price level contradict its pick template
          // drops to ordering guidance instead of showing invented dishes at
          // invented prices (Joe Coffee as a diner, Sagaponack's $20–32 mains
          // as a "$14 grilled fish plate"). The venue's price chip follows
          // Google when Google has one.
          let typeMismatch = false;
          if (v.isGeneric && !v.verifiedSlug) {
            const templateKey = v.slug.replace("generic-", "");
            typeMismatch = !templateFitsPlaceTypes(templateKey, place.types);
            const tooPricey = priceTooHighForTemplate(place);
            if (v.topPicks.length > 0 && (typeMismatch || tooPricey)) {
              logExclusion(
                v.restaurantName,
                typeMismatch
                  ? `picks dropped: Places types [${place.types.join(", ")}] don't fit the ${templateKey} template`
                  : `picks dropped: Places price ${place.priceLevel ?? `from $${place.priceRangeStart}`} is above the ${templateKey} template`,
              );
              v.topPicks = [];
              // The cuisine tip still holds at a pricier place of the same
              // cuisine; it's wrong when the cuisine itself was wrong.
              if (typeMismatch) v.orderingTip = undefined;
            }
            const band = venuePriceBandFromGoogle(place);
            if (band != null) {
              v.priceRange = band;
              v.priceTier = priceTierLabel(band);
            }
          }

          // Refined category (Round 8 precedence): owner override → brand
          // chain category → Places type → DOHMH heuristic. Places types only
          // re-type GENERIC venues (chains/verified keep their brand chip set
          // at push time — the Starbucks-as-deli_bodega fix), and only when
          // the result doesn't contradict the assigned pick template (the
          // Fresco sandwiches-chipped-"Bakery" fix). dessert/bar pass through
          // as ranked-eligibility signals.
          if (v.isGeneric && !refinedCategoryOverride(v.restaurantName)) {
            const placesCat = categoryFromPlacesTypes(place.types);
            if (placesCat) {
              // When the template itself was wrong (its picks were dropped
              // above), Google's category is the truth: Joe Coffee is a café,
              // not a "Diner".
              v.refinedCategory = typeMismatch
                ? placesCat
                : reconcileGenericCategory(placesCat, v.slug.replace("generic-", ""), v.refinedCategory ?? null);
            }
            v.categoryChip = v.refinedCategory ? CATEGORY_META[v.refinedCategory] : null;
          }
        }
        if (v.liveness === "address-mismatch") {
          // Review trail: a name match beyond the 150m gate is the commissary
          // pattern — never a walkable recommendation (Maman/Austell class).
          console.warn(
            `[places] ADDRESS-MISMATCH: "${v.restaurantName}" (${v.address}) — best Places name match is ${enrichment?.distanceM}m away at "${enrichment?.place?.formattedAddress}". Excluded from ranked; review.`,
          );
        }
      }),
    );

    // Category eligibility (phase 4): a Places-typed dessert shop or a
    // drink-first bar never occupies a ranked slot — the refined category is
    // more reliable than DOHMH cuisine strings (the Mango Mango
    // "Fruits/Vegetables" class). Same treatment as the name-based dessert
    // gate: dropped from ranked, still findable in the full map view.
    const categoryEligible = (v: ApiResult): boolean => {
      if (!v.isGeneric || v.verifiedSlug) return true;
      if (v.refinedCategory === "dessert") return false;
      if (v.refinedCategory === "bar" && !isAllowlistedFoodBar(v.restaurantName)) return false;
      return true;
    };
    for (const v of candidates) {
      if (!categoryEligible(v)) logExclusion(v.restaurantName, `refined category "${v.refinedCategory}" (Places types)`);
    }

    // Gated venues never rank — they go to the map only, dimmed and labeled.
    const gatedOut = candidates.filter((v) => RANKED_EXCLUDED_LIVENESS.has(v.liveness ?? "dohmh-only"));
    for (const v of gatedOut) v.livenessLabel = livenessLabel(v.liveness!);
    const final = candidates.filter(
      (v) => !RANKED_EXCLUDED_LIVENESS.has(v.liveness ?? "dohmh-only") && categoryEligible(v),
    );

    // No ranked card renders chipless (July 14 closeout: "Didi's Healthy
    // Delights" shipped categoryChip: null after the template-coherence
    // reconcile dropped both the Places type and the DOHMH baseline). Fall
    // back to the refined category if one survived, else to the venue's
    // DOHMH/template-derived category label with the template's emoji.
    for (const v of final) {
      if (v.categoryChip) continue;
      if (v.refinedCategory) {
        v.categoryChip = CATEGORY_META[v.refinedCategory];
      } else {
        const t = v.isGeneric ? templateByCuisineKey(v.slug.replace("generic-", "")) : null;
        v.categoryChip = { label: v.category || v.cuisine, icon: t?.emoji ?? "🍽️" };
      }
    }

    if (process.env.NODE_ENV !== "production") {
      // Standing tripwire (round 6 — third institutional leak: Fooda →
      // UNFCU/Boyce). Any RANKED venue whose DBA carries a non-food
      // organizational token screams in dev/CI logs so the next leak is
      // caught by the test suite, not an owner audit.
      for (const v of final) {
        const org = classifyOrgVenue(v.restaurantName, v.cuisine);
        if (org.verdict !== "clear") {
          console.warn(
            `[smart-menu] ⚠️ ORG-TOKEN ${org.verdict.toUpperCase()}: ranked venue "${v.restaurantName}" carries token ${org.token} — review before an owner audit finds it`,
          );
        }
      }
      console.log(`[smart-menu] meal=${meal} venueGateExcluded=${venueGateExcluded} chains=${chainResults.length} generic=${genericResults.length} final=${final.length} livenessGated=${gatedOut.length}`);
      const bodegaInFinal = final.filter(r => r.isGeneric && BODEGA_CLASS_KEYS.has(r.slug.replace("generic-", "")));
      if (bodegaInFinal.length > 0) console.log(`[smart-menu] bodega in results: ${bodegaInFinal.map(r => r.restaurantName).join(", ")}`);
    }

    // `excluded` = liveness-gated venues + chain convenience stores: still
    // shown on the map (dimmed, labeled "Permanently closed — report if
    // wrong" / "Chain convenience store — not ranked"), never ranked.
    // Payload hygiene (Round 8 phase 3): the client renders at most 6 dimmed
    // map pins (name + label + coords) — cap the array and strip topPicks so
    // the transparency array never bloats the response.
    const excludedPayload = [...gatedOut, ...mapOnlyChainStores]
      .slice(0, 6)
      .map((v) => ({ ...v, topPicks: [], orderingTip: undefined }));

    // One line per request: duration + Places calls it triggered. Warm cells
    // must log ms<500 places_calls=0; anything else is a cache regression.
    console.log(
      `[smart-menu] timing ms=${Date.now() - t0} venues=${venueSource}:${rawRows.length} places_calls=${placesCallsToday() - placesCallsBefore} meal=${meal} results=${final.length} excluded=${excludedPayload.length}`,
    );
    return NextResponse.json({ restaurants: final, excluded: excludedPayload });
  } catch (err) {
    // A failure is an ERROR (503), never "zero restaurants nearby" — the
    // client shows retry instead of an empty-looking neighborhood.
    console.error("smart-menu/near-me error:", err);
    return NextResponse.json({ error: "restaurant lookup failed", restaurants: [] }, { status: 503 });
  }
}
