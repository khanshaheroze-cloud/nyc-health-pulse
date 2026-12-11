/* ── Result sectioning + sort/filter — ports the web's WedgeSection semantics
 * (round 4–6, frozen July 14 2026) so app and site rank identically:
 *  - canonical dedupe by restaurantId FIRST; sorting/filtering only ever
 *    re-orders or subsets this array (idempotent — no accumulation)
 *  - known-closed and liveness-labeled venues never rank
 *  - filters judge each ORDER (lib/menuFilters.ts, shared byte-for-byte with
 *    the web): a venue ranks when any pick passes High protein / Lighter /
 *    the "Up to $…$$$$" cap, headlining the best pick that passes; venues
 *    whose picks fail only on price go to "Worth a splurge"; pickless venues
 *    go to "ordering guidance", never ranked
 * Pure module — unit-tested in __tests__/results.test.ts.
 */
import type { ApiRestaurant } from "./types";
import {
  DEFAULT_MAX_TIER,
  TIER_NAMES,
  TIER_SYMBOLS,
  defaultHighProtein,
  pickTier,
  splitPicks,
  tierBonus,
  type FilterMeal,
  type TierCap,
} from "./menuFilters";

export type SortKey = "score" | "protein" | "calories" | "distance" | "protein-per-dollar";

export const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "score", label: "PulseScore" },
  { key: "protein", label: "Protein" },
  { key: "calories", label: "Calories" },
  { key: "distance", label: "Distance" },
  { key: "protein-per-dollar", label: "Protein per $" },
];

export type FilterChip = "high-protein" | "lighter" | "quick" | "open-now";

export { DEFAULT_MAX_TIER, defaultHighProtein };
export type { TierCap };

export interface ResultSections {
  /** The ranked five — orders that pass every active filter. */
  ranked: ApiRestaurant[];
  /** Venues whose orders pass every filter except price (max 3). */
  splurge: ApiRestaurant[];
  /** No coherent picks for this meal — guidance only, never ranked (max 3). */
  guidance: ApiRestaurant[];
}

const topPick = (r: ApiRestaurant) => r.topPicks[0];

/** Tier of the venue's headline order ($ = 1 … $$$$ = 4). */
export function headlineTier(r: ApiRestaurant): TierCap {
  const p = topPick(r);
  return p ? pickTier(p, r.priceRange) : pickTier({ calories: 0, protein: 0 }, r.priceRange);
}

/** "$$ · Affordable" — the headline order's tier, relative to its kind of food. */
export function tierLabel(r: ApiRestaurant): string {
  const t = headlineTier(r);
  return `${TIER_SYMBOLS[t]} · ${TIER_NAMES[t]}`;
}

/** Web wedgeScore: PulseScore with a price nudge by tier (+8 for $/$$, 0 for
 *  $$$, −8 for $$$$), +2 for in-person-verified menus. */
export function wedgeScore(r: ApiRestaurant): number {
  const base = topPick(r)?.pulseScore ?? 0;
  return base + tierBonus(headlineTier(r)) + (r.verifiedBadge === "verified" ? 2 : 0);
}

function sortBy(list: ApiRestaurant[], key: SortKey): ApiRestaurant[] {
  const sorted = [...list];
  switch (key) {
    case "protein":
      sorted.sort((a, b) => (topPick(b)?.protein ?? 0) - (topPick(a)?.protein ?? 0));
      break;
    case "calories":
      sorted.sort((a, b) => (topPick(a)?.calories || 9999) - (topPick(b)?.calories || 9999));
      break;
    case "distance":
      sorted.sort((a, b) => a.walkMinutes - b.walkMinutes);
      break;
    case "protein-per-dollar":
      sorted.sort(
        (a, b) =>
          (topPick(b)?.protein ?? 0) / Math.max(1, b.priceRange) -
          (topPick(a)?.protein ?? 0) / Math.max(1, a.priceRange),
      );
      break;
    default:
      sorted.sort((a, b) => wedgeScore(b) - wedgeScore(a));
  }
  return sorted;
}

export function sectionResults(
  restaurants: ApiRestaurant[],
  opts: { sort?: SortKey; chips?: Set<FilterChip>; meal?: FilterMeal; maxTier?: TierCap } = {},
): ResultSections {
  const chips = opts.chips ?? new Set<FilterChip>();
  const meal: FilterMeal = opts.meal ?? "lunch";
  const filters = {
    highProtein: chips.has("high-protein"),
    lighter: chips.has("lighter"),
    // No cap given = any price (callers that show the price control pass it)
    maxTier: opts.maxTier ?? 4,
  };

  // Canonical array: dedupe by venue identity FIRST (web July 6 audit — sort
  // clicks rendered one diner twelve times when keys collided).
  const seen = new Set<string>();
  const canonical = restaurants.filter((r) => {
    const key = r.restaurantId || `${r.restaurantName}-${r.address}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Known-closed and liveness-labeled venues never rank ("right now" must be
  // true). Unknown hours stay rankable — never claimed open, never punished.
  let filtered = canonical.filter((r) => r.openState !== "closed" && !r.livenessLabel);

  if (chips.has("quick")) filtered = filtered.filter((r) => r.walkMinutes <= 5);
  // "Open now" = KNOWN-open only — we never claim open without data.
  if (chips.has("open-now")) filtered = filtered.filter((r) => r.openState === "open");

  const rankable: ApiRestaurant[] = [];
  const splurgeable: ApiRestaurant[] = [];
  const pickless: ApiRestaurant[] = [];
  for (const r of filtered) {
    if (r.topPicks.length === 0) {
      pickless.push(r);
      continue;
    }
    const { eligible, splurge } = splitPicks(r.topPicks, meal, filters, r.priceRange);
    if (eligible.length > 0) rankable.push({ ...r, topPicks: eligible.slice(0, 3) });
    else if (splurge.length > 0) splurgeable.push({ ...r, topPicks: splurge.slice(0, 3) });
  }

  const sort = opts.sort ?? "score";
  return {
    ranked: sortBy(rankable, sort).slice(0, 5),
    splurge: sortBy(splurgeable, sort).slice(0, 3),
    guidance: sortBy(pickless, sort).slice(0, 3),
  };
}

/** Price label parity: exact estimate when known, honest ~$ band when not. */
export function orderPriceLabel(r: ApiRestaurant): string {
  const price = topPick(r)?.estPrice;
  if (price != null) return `~$${Number.isInteger(price) ? price : price.toFixed(2)}`;
  if (r.priceRange <= 1) return "~$5–10";
  if (r.priceRange <= 2) return "~$10–15";
  return "~$15+";
}

export function formatWalk(r: ApiRestaurant): string {
  return r.walkMinutes <= 0 ? "<1 min walk" : `${r.walkMinutes} min walk`;
}

/** "Inspected Mar 2026" — null-safe. */
export function inspectedLabel(inspectedAt: string | null | undefined): string | null {
  if (!inspectedAt) return null;
  const d = new Date(inspectedAt);
  if (Number.isNaN(d.getTime())) return null;
  return `Inspected ${d.toLocaleDateString("en-US", { month: "short", year: "numeric" })}`;
}

/** Google attribution is required wherever Places-sourced content renders. */
export function hasPlacesData(sections: { ranked: ApiRestaurant[]; splurge: ApiRestaurant[]; guidance: ApiRestaurant[] }, excluded: ApiRestaurant[] = []): boolean {
  return [...sections.ranked, ...sections.splurge, ...sections.guidance, ...excluded].some(
    (r) => r.placeId || r.source === "places" || r.hoursSource === "google",
  );
}
