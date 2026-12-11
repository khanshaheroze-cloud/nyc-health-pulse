"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { WedgeHero } from "./WedgeHero";
import { WedgeSearch } from "./WedgeSearch";
import { QuickFilterChips, type ChipId } from "./QuickFilterChips";
import { MealTypeToggle } from "./MealTypeToggle";
import { LiveResultsStrip, type ResultSpot, type SortKey } from "./LiveResultsStrip";
import { SpotModal } from "./SpotModal";
import type { MapPin } from "./LocalMap";
import { AppWaitlistCapture } from "../AppWaitlistCapture";
import { detectMealType, type MealCategory } from "@/lib/inferMealType";
import { trackEvent } from "@/lib/analytics";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import { reverseGeocode, forwardGeocode } from "@/lib/geocode";
import { findNearestNeighborhoodDetail } from "@/lib/nearestNeighborhood";
import {
  readLocation,
  writeLocation,
  subscribeLocation,
  requestBrowserLocation,
  type LocationStatus,
} from "@/lib/locationStore";
import { PLACES_CONFIG } from "@/lib/placesConfig";
import { bandMidpointPrice } from "@/lib/mealRanking";
import {
  DEFAULT_MAX_TIER,
  defaultHighProtein,
  pickTier,
  splitPicks,
  tierBonus,
  type MenuFilterState,
  type TierCap,
} from "@/lib/menuFilters";
import { bandFallbackPrice, classifyFoodType, priceTierFor } from "@/lib/priceTiers";

const LocalMap = dynamic(() => import("./LocalMap").then(m => m.LocalMap), {
  ssr: false,
  loading: () => <div className="h-[408px] min-[1100px]:h-[508px] rounded-[18px] border border-[#E6E5DE] bg-[#F5F0EB] flex items-center justify-center text-[12px] text-[#6B716B]">Loading map…</div>,
});

// Default origin for visitors who haven't set a location. Long Island City
// (Court Square) since Dec 2026: LIC is the launch neighborhood and where the
// curated/verified venues are. Was Times Square.
const DEFAULT_ORIGIN = { lat: 40.7444, lng: -73.9489 }; // = the pre-warmed "LIC Davis St" cell (placesConfig WARM_CELLS)
const MEAL_LS_KEY = "pulsenyc:mealType";
// The visitor's own filter choices are remembered across visits (Dec 2026
// filter rebuild): High protein on/off and the "Up to $…$$$$" price cap.
const HIGH_PROTEIN_LS_KEY = "pulsenyc:highProtein";
const MAX_TIER_LS_KEY = "pulsenyc:maxTier";

type ApiPick = ApiRestaurant["topPicks"][number];

interface ApiRestaurant {
  /** Unique per venue (chains: slug+coords, generics: template+coords) — the
   *  React key + dedupe identity. slug alone COLLIDES for generics: every
   *  diner-template venue shares "generic-diner" (July 6 audit: duplicate
   *  keys made sort clicks duplicate cards). */
  restaurantId: string;
  slug: string;
  restaurantName: string;
  priceRange: number;
  priceTier?: string;
  walkMinutes: number;
  lat: number;
  lng: number;
  address: string;
  grade: string;
  inspectedAt?: string | null;
  isGeneric: boolean;
  category: string;
  topPicks: { name: string; calories: number; protein: number; fiber?: number; fiberEstimated?: boolean; fat?: number; sodium?: number | null; sugar?: number | null; pulseScore: number; estPrice?: number | null; proteinPerDollar?: number | null; overCalTarget?: boolean; priceTier?: number | null; priceBasis?: string | null; foodType?: string | null }[];
  bestDrink?: { name: string; calories: number; protein: number } | null;
  locationCount?: number;
  otherLocations?: { address: string; walkMinutes: number; grade: string }[];
  orderingTip?: string;
  verifiedBadge?: "verified" | "needs-recheck" | null;
  verifiedAt?: string | null;
  verifiedSlug?: string | null;
  openState?: "open" | "closed" | "unknown";
  hoursChip?: { label: string; tone: "open" | "closed" | "unknown" } | null;
  camis?: string | null;
  liveness?: string;
  livenessCheckedAt?: string | null;
  livenessLabel?: string | null;
  placeId?: string | null;
  refinedCategory?: string | null;
  categoryChip?: { label: string; icon: string } | null;
  source?: "dohmh" | "places";
}

// One mapping for ranked results AND liveness-gated map-only venues — the two
// arrays must never drift in shape.
// The headline order's fields, flattened onto the card. Used on fetch (first
// pick) and again after filtering (first pick that passes the filters).
function headlineFields(topPick: ApiPick | undefined, priceRange: number) {
  return {
    topPickName: topPick?.name ?? "",
    topPickProtein: topPick?.protein ?? 0,
    topPickCalories: topPick?.calories ?? 0,
    topPickScore: topPick?.pulseScore ?? 0,
    topPickPrice: topPick?.estPrice ?? null,
    topPickFiber: topPick?.fiber ?? null,
    topPickFiberEstimated: topPick?.fiberEstimated ?? false,
    topPickProteinPerDollar: topPick?.proteinPerDollar ?? null,
    topPickTier: topPick ? pickTier(topPick, priceRange) : null,
    topPickPriceBasis: topPick?.priceBasis ?? null,
  };
}

function withHeadline(spot: ResultSpot, picks: ApiPick[]): ResultSpot {
  return { ...spot, ...headlineFields(picks[0], spot.priceRange), topPicks: picks.slice(0, 3) };
}

// Responses cached before the Dec 2026 rebuild (service worker, CDN) carry no
// per-order tier: derive it here the same way the API does.
function withTiers(r: ApiRestaurant): ApiPick[] {
  return (r.topPicks ?? []).map((p) => {
    if (p.priceTier === 1 || p.priceTier === 2 || p.priceTier === 3 || p.priceTier === 4) return p;
    const type = classifyFoodType(p.name, r.category || "");
    const price = p.estPrice ?? bandFallbackPrice(r.priceRange, type);
    return { ...p, priceTier: priceTierFor(price, type) };
  });
}

function mapApiRestaurant(raw: ApiRestaurant): ResultSpot {
  const r = { ...raw, topPicks: withTiers(raw) };
  return {
    id: r.restaurantId || `${r.slug}-${r.address}`,
    slug: r.slug,
    name: r.restaurantName,
    walkMinutes: r.walkMinutes,
    ...headlineFields(r.topPicks[0], r.priceRange),
    allPicks: r.topPicks,
    topPicks: r.topPicks.slice(0, 3),
    bestDrink: r.bestDrink ?? null,
    priceRange: r.priceRange,
    priceTier: r.priceTier,
    lat: r.lat,
    lng: r.lng,
    address: r.address,
    grade: r.grade,
    inspectedAt: r.inspectedAt ?? null,
    isGeneric: r.isGeneric,
    category: r.category,
    locationCount: r.locationCount ?? 1,
    otherLocations: r.otherLocations ?? [],
    orderingTip: r.orderingTip,
    verifiedBadge: r.verifiedBadge ?? null,
    verifiedAt: r.verifiedAt ?? null,
    verifiedSlug: r.verifiedSlug ?? null,
    openState: r.openState ?? "unknown",
    hoursChip: r.hoursChip ?? null,
    camis: r.camis ?? null,
    liveness: r.liveness,
    livenessCheckedAt: r.livenessCheckedAt ?? null,
    livenessLabel: r.livenessLabel ?? null,
    placeId: r.placeId ?? null,
    refinedCategory: r.refinedCategory ?? null,
    categoryChip: r.categoryChip ?? null,
    source: r.source ?? "dohmh",
  };
}

function readCachedMeal(): MealCategory | null {
  try {
    const v = localStorage.getItem(MEAL_LS_KEY);
    if (v && ["breakfast", "lunch", "coffee", "snack", "dinner"].includes(v)) return v as MealCategory;
  } catch {}
  return null;
}

// Nearest-neighborhood lookup lives in src/lib/nearestNeighborhood.ts
// (multi-anchor + cos-scaled — fixes Hunters Point resolving to Greenpoint)

// Default ranking: PulseScore with a price nudge by tier (orders cheaper than
// usual for their kind of food rise, pricier ones sink). Documented on
// /methodology.
function proteinPerDollarForSort(r: ResultSpot): number {
  const price = r.topPickPrice ?? bandMidpointPrice(r.priceRange);
  return (r.topPickProtein ?? 0) / price;
}

function wedgeScore(r: ResultSpot): number {
  const base = r.topPickScore ?? 0;
  const tier = (r.topPickTier ?? (r.priceRange <= 1 ? 2 : r.priceRange <= 2 ? 3 : 4)) as TierCap;
  // +2 verified bump: at equal PulseScore, "we walked in and checked" beats
  // a chain's corporate nutrition PDF
  return base + tierBonus(tier) + (r.verifiedBadge === "verified" ? 2 : 0);
}

function readHighProteinPref(): boolean | null {
  try {
    const v = localStorage.getItem(HIGH_PROTEIN_LS_KEY);
    if (v === "on") return true;
    if (v === "off") return false;
  } catch {}
  return null;
}

function readMaxTierPref(): TierCap | null {
  try {
    const v = Number(localStorage.getItem(MAX_TIER_LS_KEY));
    if (v === 1 || v === 2 || v === 3 || v === 4) return v;
  } catch {}
  return null;
}

function syncNeighborhood(lat: number, lng: number, source: "gps" | "manual") {
  const hood = findNearestNeighborhoodDetail(lat, lng);
  if (!hood) return;
  // Badge shows the NTA-level label (Hunters Point ≠ Astoria); slug stays the
  // UHF unit so /neighborhood links and health data keep working
  const detail = { slug: hood.slug, name: hood.displayLabel, borough: hood.borough };
  try {
    localStorage.setItem("pulse-my-neighborhood", JSON.stringify(detail));
  } catch {}
  window.dispatchEvent(new CustomEvent("pulse-my-neighborhood-change", { detail }));
}

export interface ProofStats {
  chains: number;
  /** venues with in-person-verified menus (0 until the first walk-in pass lands) */
  licVerified: number;
  /** venues in the curated LIC launch guide set */
  licCurated: number;
  /** distinct graded DOHMH restaurants; null = live count unavailable */
  rated: number | null;
}

// Last known floor for the graded-restaurant count (July 2026) — used only
// when the live count fetch fails; still data-derived, never aspirational.
const RATED_COUNT_FLOOR = 27_000;

export function WedgeSection({ proofStats }: { proofStats?: ProofStats }) {
  const router = useRouter();

  // coords stays null until the persisted location has been read (hydration
  // gate). The first fetch must NEVER fire with the Times Square fallback when
  // a saved location exists — that race rendered Midtown venues under a LIC
  // banner (July 5 audit, P0).
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState("Set location");
  const [isDefault, setIsDefault] = useState(true);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("idle");
  // accuracy > 2km (desktop IP geolocation): show the resolved neighborhood
  // and ask for confirmation instead of silently using it
  const [lowConfidenceHood, setLowConfidenceHood] = useState<string | null>(null);

  // High protein defaults ON for breakfast, lunch and dinner, OFF for coffee
  // and snacks, and the visitor's own choice wins once they make one.
  // The first render must be clock-independent: the homepage HTML is
  // prerendered (revalidate 3600), so a server render at 2:58 PM ("lunch")
  // hydrating at 3:01 PM ("coffee") left aria-pressed="true" in the DOM while
  // state said off — the chip looked on, wasn't, and the first tap did
  // nothing. Start from the lunch default everywhere; the mount effect below
  // applies the visitor's real meal band and saved choices.
  const [activeChips, setActiveChips] = useState<Set<ChipId>>(() => new Set<ChipId>(["high-protein"]));
  const [maxTier, setMaxTier] = useState<TierCap>(DEFAULT_MAX_TIER);
  const highProteinPrefRef = useRef<boolean | null>(null);
  const [mealType, setMealType] = useState<MealCategory>("lunch");

  const [allSpots, setAllSpots] = useState<ResultSpot[]>([]);
  // Liveness-gated venues (permanently/temporarily closed, unverified-stale,
  // address-mismatch, community-closed): map-only, dimmed, never ranked.
  const [excludedSpots, setExcludedSpots] = useState<ResultSpot[]>([]);
  // The origin that PRODUCED the current result set. Travels with the response
  // envelope (set in the same state batch as allSpots) so the map center and
  // any origin-derived UI can never mix a new location with stale venues.
  const [resultsOrigin, setResultsOrigin] = useState<{ lat: number; lng: number } | null>(null);
  // Where the current origin came from — attached to results_rendered so any
  // client-side origin bug is visible in the event stream (round 5, P2)
  const locationSourceRef = useRef<"default" | "gps" | "manual" | "ip">("default");
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [fetchError, setFetchError] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("score");

  // ?spot= is read from window.location instead of useSearchParams: the hook
  // opts this whole section out of the static prerender, which stripped the
  // hero/H1/waitlist from crawler HTML. Deep links resolve on mount; the
  // modal is client-only anyway.
  const [spotSlug, setSpotSlug] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setSpotSlug(new URLSearchParams(window.location.search).get("spot"));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  // Filter spots by active chips, then sort by the selected key.
  // Filters judge each ORDER, not the venue: a venue ranks when any of its
  // picks passes High protein / Lighter / the price cap, and its card
  // headlines the best pick that passes. Venues whose picks fail only on
  // price are never hidden — they sit below a "Worth a splurge" divider.
  const { spots, splurgeSpots, guidanceSpots } = useMemo(() => {
    const filters: MenuFilterState = {
      highProtein: activeChips.has("high-protein"),
      lighter: activeChips.has("lighter"),
      maxTier,
    };
    // ONE canonical array, deduped by venue identity FIRST (July 6 audit:
    // sort clicks rendered "Court Square Diner" twelve times — colliding
    // React keys let stale nodes survive reorders). Sorting and filtering
    // below only re-order or subset this deduped array; nothing ever appends.
    const seenIds = new Set<string>();
    const canonical = allSpots.filter(r => {
      const key = r.id || `${r.name}-${r.address}`;
      if (seenIds.has(key)) return false;
      seenIds.add(key);
      return true;
    });
    // Known-closed venues are excluded from the ranked top-5 — "right now" must
    // be true. Open + unknown-hours venues remain rankable. (Closed venues still
    // reach the map below, dimmed.) Liveness-gated venues arrive in a separate
    // `excluded` array, but a belt-and-suspenders filter here means a gated
    // venue can never rank even if one leaks into the main list.
    let filtered = canonical.filter(r => r.openState !== "closed" && !r.livenessLabel);
    if (activeChips.has("quick")) {
      filtered = filtered.filter(r => r.walkMinutes <= 5);
    }
    // "Open now" filters to KNOWN-open only — unknown hours are excluded
    // while the chip is active; we never claim open without data.
    if (activeChips.has("open-now")) {
      filtered = filtered.filter(r => r.openState === "open");
    }
    // Judge every venue's picks against the order-level filters
    const rankable: ResultSpot[] = [];
    const splurgeable: ResultSpot[] = [];
    const pickless: ResultSpot[] = [];
    for (const r of filtered) {
      const picks = (r.allPicks ?? []) as ApiPick[];
      if (picks.length === 0 || !r.topPickName) {
        pickless.push(r);
        continue;
      }
      const { eligible, splurge } = splitPicks(picks, mealType, filters, r.priceRange);
      if (eligible.length > 0) rankable.push(withHeadline(r, eligible));
      else if (splurge.length > 0) splurgeable.push(withHeadline(r, splurge));
      // else: no order here meets the filters — the venue drops out
    }
    const sortList = (list: ResultSpot[]) => [...list].sort((a, b) => {
      switch (sortBy) {
        case "protein": return (b.topPickProtein ?? 0) - (a.topPickProtein ?? 0);
        case "calories": return (a.topPickCalories || 9999) - (b.topPickCalories || 9999);
        case "distance": return a.walkMinutes - b.walkMinutes;
        case "protein-per-dollar":
          // Real order price when known; the ~$ band midpoint otherwise (was
          // protein ÷ band index, which ranked a $5 and a $10 order the same)
          return proteinPerDollarForSort(b) - proteinPerDollarForSort(a);
        case "score":
        default:
          return wedgeScore(b) - wedgeScore(a);
      }
    });
    // A venue with no coherent picks can never occupy a ranked slot (July 5
    // audit: Mango Mango at #4 with an empty pick list). Guidance-only venues
    // render below the ranked set under their own divider.
    return {
      spots: sortList(rankable).slice(0, 5),
      splurgeSpots: sortList(splurgeable).slice(0, 3),
      guidanceSpots: sortList(pickless).slice(0, 3),
    };
  }, [allSpots, activeChips, sortBy, maxTier, mealType]);

  // Map shows the ranked picks PLUS any known-closed venues nearby, dimmed —
  // the prompt's "still on the map, dimmed, 'Closed · opens 7am'" — plus the
  // liveness-gated venues ("Permanently closed — report if wrong").
  // Map pins (Dec 2026): ranked five numbered, then splurge / guidance, then a
  // few dimmed closed or liveness-gated venues for context. Kept deliberately
  // small (≤ ~14) — the map is for choosing, not browsing every license.
  const mapPins = useMemo<MapPin[]>(() => {
    const pins: MapPin[] = [];
    const seen = new Set<string>();
    const add = (spot: ResultSpot, kind: MapPin["kind"], rank?: number) => {
      if (seen.has(spot.id)) return;
      seen.add(spot.id);
      pins.push({ spot, kind, rank });
    };
    spots.forEach((s, i) => add(s, "ranked", i + 1));
    splurgeSpots.forEach(s => add(s, "splurge"));
    guidanceSpots.forEach(s => add(s, "guidance"));
    [...allSpots.filter(r => r.openState === "closed"), ...excludedSpots].slice(0, 3).forEach(s => add(s, "closed"));
    return pins;
  }, [spots, splurgeSpots, guidanceSpots, allSpots, excludedSpots]);

  // Hours coverage of the CURRENT result set — the "Open now" chip may only
  // show when coverage clears the bar (still never claims open for unknowns).
  const hoursCoveragePct = useMemo(() => {
    if (allSpots.length === 0) return 0;
    const known = allSpots.filter(r => r.openState !== "unknown").length;
    return Math.round((known / allSpots.length) * 100);
  }, [allSpots]);

  const activeSpot = useMemo(() => {
    if (!spotSlug) return null;
    // id first — slug collides across generic venues of the same template
    // (clicking the second diner used to open the first diner's modal)
    return allSpots.find(s => s.id === spotSlug || s.slug === spotSlug || s.name === spotSlug) ?? null;
  }, [spotSlug, allSpots]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && spots.length > 0) {
      console.group("PulseNYC homepage state");
      console.log("Meal context:", mealType);
      console.log("Spots returned (count):", spots.length);
      console.log("Spot summary:", spots.map(s => ({ name: s.name, category: s.category, topPick: s.topPickName })));
      console.groupEnd();
    }
  }, [mealType, spots]);

  useEffect(() => {
    // IP-derived locations are km-scale guesses: they used to drive results
    // while the label still read "Times Square (default)" (Dec 2026). Only a
    // location the user actually set (GPS or typed) may drive results.
    const stored = readLocation();
    const cached = stored && stored.source !== "ip" ? stored : null;
    if (cached) {
      // An IP-derived location is a guess, not a fact: use its coords to bias
      // results, but NEVER name the neighborhood in the badge (that read as
      // "LIVE · 10:38 PM · GREENPOINT" for fresh visitors). Only gps/manual
      // locations — explicitly set by the user — name a neighborhood.
      const isConfident = cached.source === "gps" || cached.source === "manual";
      locationSourceRef.current = cached.source;
      setCoords({ lat: cached.lat, lng: cached.lng });
      setLocationStatus("success");
      if (isConfident) {
        setLocationLabel(cached.label ?? "Saved location");
        setIsDefault(false);
        syncNeighborhood(cached.lat, cached.lng, cached.source === "manual" ? "manual" : "gps");
      }
    } else {
      // No persisted location: only NOW may the default-origin fallback fetch.
      setCoords(DEFAULT_ORIGIN);
    }
    const clockMeal = detectMealType();
    const startMeal = readCachedMeal() ?? clockMeal;
    setMealType(startMeal);
    // Saved choice first, then the meal's default (on for real meals)
    highProteinPrefRef.current = readHighProteinPref();
    const hpOn = highProteinPrefRef.current ?? defaultHighProtein(startMeal);
    setActiveChips(prev => {
      const next = new Set(prev);
      if (hpOn) next.add("high-protein");
      else next.delete("high-protein");
      return next;
    });
    const savedTier = readMaxTierPref();
    if (savedTier) setMaxTier(savedTier);

    // Live sync: setting a location on /eat-smart (or anywhere) updates here too
    return subscribeLocation((loc) => {
      locationSourceRef.current = loc.source;
      setCoords({ lat: loc.lat, lng: loc.lng });
      if (loc.label) setLocationLabel(loc.label);
      setIsDefault(false);
      setLocationStatus("success");
    });
  }, []);

  // Stale-response guard: every fetch gets an incrementing id and aborts the
  // in-flight request. A response may only touch state if its id is still the
  // latest — the LAST location/meal/filter change owns the UI, not whichever
  // response happens to resolve last.
  const fetchSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const fetchResults = useCallback(async (lat: number, lng: number, meal: MealCategory) => {
    const reqId = ++fetchSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFetchError(false);
    trackEvent("find_food_search", { meta: { meal } });
    try {
      const res = await fetchWithTimeout(`/api/smart-menu/near-me?lat=${lat}&lng=${lng}&meal=${meal}`, { signal: controller.signal });
      if (!res.ok) throw new Error("fetch failed");
      const data = await res.json();
      const restaurants: ApiRestaurant[] = data.restaurants || [];
      const excluded: ApiRestaurant[] = data.excluded || [];

      const mapped: ResultSpot[] = restaurants.map(mapApiRestaurant);
      const mappedExcluded: ResultSpot[] = excluded.map(mapApiRestaurant);

      if (reqId !== fetchSeq.current) return; // superseded — a newer request owns the UI

      // Hours-coverage metric: when known-hours % is consistently high enough,
      // "Open now" can graduate from chip to default filter (Round 4, P7)
      if (mapped.length > 0) {
        const known = mapped.filter(r => r.openState !== "unknown").length;
        const pct = Math.round((known / mapped.length) * 100);
        trackEvent("results_hours_coverage", { meta: { pct, known, total: mapped.length, meal } });
        if (process.env.NODE_ENV !== "production") {
          console.log(`[wedge] hours coverage: ${known}/${mapped.length} (${pct}%)`);
        }
      }

      setAllSpots(mapped);
      setExcludedSpots(mappedExcluded);
      setResultsOrigin({ lat, lng }); // origin travels with the response, never read at render time
      setFetchedAt(Date.now());
      setTotalCount(restaurants.length);
      // Origin transparency (round 5): every rendered result set reports the
      // origin that produced it, so a wrong-location bug is diagnosable from
      // the event stream instead of an owner hunch.
      trackEvent("results_rendered", {
        meta: {
          count: mapped.length,
          meal,
          originLat: Number(lat.toFixed(5)),
          originLng: Number(lng.toFixed(5)),
          originSource: locationSourceRef.current,
        },
      });
    } catch {
      if (reqId !== fetchSeq.current) return; // abort of a superseded request is not an error
      setAllSpots([]);
      setExcludedSpots([]);
      setTotalCount(0);
      setFetchError(true);
    } finally {
      if (reqId === fetchSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!coords) return; // location store not hydrated yet — never fetch the fallback blindly
    fetchResults(coords.lat, coords.lng, mealType);
  }, [coords, mealType, fetchResults]);

  const handleRequestLocation = useCallback(async () => {
    setLocationStatus("locating");
    setLowConfidenceHood(null);

    const result = await requestBrowserLocation(10_000);

    if (result.status !== "success") {
      setLocationStatus(result.status);
      return;
    }

    const { lat, lng } = result.coords!;
    locationSourceRef.current = "gps";
    const hood = findNearestNeighborhoodDetail(lat, lng);

    if (result.lowConfidence) {
      // Desktop IP-level accuracy: show the resolved neighborhood and ask the
      // user to confirm instead of silently committing a city-block guess.
      setCoords({ lat, lng });
      setLowConfidenceHood(hood?.displayLabel ?? "your area");
      setLocationStatus("success");
      setIsDefault(false);
      setLocationLabel(hood ? `Near ${hood.displayLabel}?` : "Near you (approximate)");
      return;
    }

    setCoords({ lat, lng });
    setIsDefault(false);
    setLocationStatus("success");

    const geo = await reverseGeocode(lat, lng);
    const label = geo?.label ?? `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°W`;
    setLocationLabel(label);
    writeLocation({ lat, lng, label, source: "gps", accuracy: result.accuracy });
    syncNeighborhood(lat, lng, "gps");
  }, []);

  const confirmLowConfidence = useCallback(() => {
    if (!coords) return;
    setLowConfidenceHood(null);
    const label = locationLabel.replace(/^Near | \?$|\?$/g, "");
    writeLocation({ lat: coords.lat, lng: coords.lng, label, source: "gps" });
    setLocationLabel(label);
    syncNeighborhood(coords.lat, coords.lng, "gps");
  }, [coords, locationLabel]);

  const handleManualLocation = useCallback(async (query: string, resolvedCoords?: { lat: number; lng: number }) => {
    setLowConfidenceHood(null);
    locationSourceRef.current = "manual";
    if (resolvedCoords) {
      const { lat, lng } = resolvedCoords;
      writeLocation({ lat, lng, label: query, source: "manual" });
      setCoords({ lat, lng });
      setLocationLabel(query);
      setIsDefault(false);
      setLocationStatus("success");
      syncNeighborhood(lat, lng, "manual");
      return;
    }

    // Typed text without a picked suggestion: geocode it inside the five
    // boroughs. (Dec 2026: this used to write TIMES SQUARE's coordinates under
    // the typed label — "Astoria" showed Midtown results labeled Astoria.)
    const commit = (lat: number, lng: number, label: string) => {
      writeLocation({ lat, lng, label, source: "manual" });
      setCoords({ lat, lng });
      setLocationLabel(label);
      setIsDefault(false);
      setLocationStatus("success");
      syncNeighborhood(lat, lng, "manual");
    };
    try {
      const [hit] = await forwardGeocode(/^\d{5}$/.test(query) ? `${query} New York` : query);
      if (hit) { commit(hit.lat, hit.lng, hit.shortLabel || query); return; }
    } catch {}
    if (/^\d{5}$/.test(query)) {
      try {
        const res = await fetch(
          `https://data.cityofnewyork.us/resource/43nn-pn8j.json?$select=avg(latitude) as lat,avg(longitude) as lng&$where=zipcode='${query}'&$limit=1`
        );
        const rows = await res.json();
        if (rows.length > 0 && rows[0].lat && rows[0].lng) {
          commit(parseFloat(rows[0].lat), parseFloat(rows[0].lng), query);
          return;
        }
      } catch {}
    }
    // Not found in NYC: say so — never silently substitute another place.
    setLocationStatus("out_of_area");
  }, []);

  const handleChipToggle = useCallback((id: ChipId) => {
    const on = !activeChips.has(id);
    setActiveChips(prev => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    if (id === "high-protein") {
      // Remember the visitor's own choice across meals and visits
      highProteinPrefRef.current = on;
      try { localStorage.setItem(HIGH_PROTEIN_LS_KEY, on ? "on" : "off"); } catch {}
    }
    trackEvent("filter_toggle", { meta: { filter: id, on: on ? 1 : 0 } });
  }, [activeChips]);

  const handleMaxTierChange = useCallback((tier: TierCap) => {
    setMaxTier(tier);
    try { localStorage.setItem(MAX_TIER_LS_KEY, String(tier)); } catch {}
    trackEvent("filter_toggle", { meta: { filter: "max-tier", tier } });
  }, []);

  const handleMealChange = useCallback((meal: MealCategory) => {
    setMealType(meal);
    try { localStorage.setItem(MEAL_LS_KEY, meal); } catch {}
    // Until the visitor picks for themselves, High protein follows the meal
    if (highProteinPrefRef.current == null) {
      setActiveChips(prev => {
        const next = new Set(prev);
        if (defaultHighProtein(meal)) next.add("high-protein");
        else next.delete("high-protein");
        return next;
      });
    }
  }, []);

  const handleSpotClick = useCallback((slug: string) => {
    trackEvent("result_card_click", { meta: { slug } });
    const params = new URLSearchParams(window.location.search);
    params.set("spot", slug);
    setSpotSlug(slug);
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [router]);

  const handleModalClose = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    params.delete("spot");
    setSpotSlug(null);
    const qs = params.toString();
    router.replace(qs ? `?${qs}` : "/", { scroll: false });
  }, [router]);

  return (
    <>
      <div>
          <WedgeHero rankedCount={loading || fetchError ? null : spots.length} />
          <WedgeSearch
            locationLabel={locationLabel}
            onRequestLocation={handleRequestLocation}
            onManualLocation={handleManualLocation}
            locationStatus={locationStatus}
          />
          {/* Social proof — every number derives from data (July 5 audit, P7):
              chain count from restaurantData, LIC count from verified-venues,
              rated count from a live DOHMH distinct-CAMIS query (floor-rounded).
              "Verified in person" is claimed ONLY when venues actually carry
              verified menus — until then the honest claim is the curated guide. */}
          <p className="text-center text-[11px] text-[#8A8F8A] mt-2 px-4">
            {proofStats ? (
              <>
                {proofStats.chains} chains with full nutrition ·{" "}
                {proofStats.licVerified > 0
                  ? `${proofStats.licVerified} menus verified in person · `
                  : "healthy picks for every kind of spot · "}
                {Math.floor((proofStats.rated ?? RATED_COUNT_FLOOR) / 1000).toLocaleString("en-US")},000+ NYC restaurants rated
              </>
            ) : (
              <>Chains with full nutrition · healthy picks for every kind of spot · NYC restaurants rated from live DOHMH data</>
            )}
          </p>
          {lowConfidenceHood && (
            <div className="max-w-[1100px] mx-auto px-4 sm:px-8 mt-2">
              <div className="flex flex-wrap items-center gap-2 bg-[#FBF6E8] border border-[#F0E3B5] rounded-xl px-3 py-2 text-[12px] text-[#8A6A1C]">
                <span>Your location looks approximate — are you near <strong>{lowConfidenceHood}</strong>?</span>
                <button type="button" onClick={confirmLowConfidence} className="font-semibold text-[#2F8F4D] hover:underline">
                  Yes, use it
                </button>
                <span className="text-[#C9BD96]">·</span>
                <span>or enter an address above for exact results</span>
              </div>
            </div>
          )}
          <MealTypeToggle active={mealType} onChange={handleMealChange} />
          <QuickFilterChips
            active={activeChips}
            onToggle={handleChipToggle}
            maxTier={maxTier}
            onMaxTierChange={handleMaxTierChange}
            showOpenNow={hoursCoveragePct >= PLACES_CONFIG.OPEN_NOW_CHIP_COVERAGE_PCT}
          />
          {/* THE map (Dec 2026): directly above the list. Centers on the origin
              that PRODUCED these results — never the live store value. */}
          {resultsOrigin && !fetchError && (
            <div className="max-w-[1100px] mx-auto px-4 sm:px-8 mt-4 mb-2">
              <LocalMap
                center={resultsOrigin}
                pins={mapPins}
                isDefault={isDefault}
                onOpenDetails={handleSpotClick}
              />
            </div>
          )}

          <LiveResultsStrip
            spots={spots}
            splurgeSpots={splurgeSpots}
            filtersActive={activeChips.has("high-protein") || activeChips.has("lighter") || activeChips.has("quick") || activeChips.has("open-now") || maxTier < 4}
            guidanceSpots={guidanceSpots}
            totalCount={totalCount}
            isDefault={isDefault}
            locationLabel={locationLabel}
            loading={loading}
            mealLabel={mealType === "coffee" ? "Coffee" : mealType === "breakfast" ? "Breakfast" : mealType === "lunch" ? "Lunch" : mealType === "dinner" ? "Dinner" : "Snack"}
            onSpotClick={handleSpotClick}
            fetchedAt={fetchedAt}
            sortBy={sortBy}
            onSortChange={setSortBy}
            fetchError={fetchError}
            onRetry={() => coords && fetchResults(coords.lat, coords.lng, mealType)}
            onEditLocation={() => {
              window.scrollTo({ top: 0, behavior: "smooth" });
              window.dispatchEvent(new CustomEvent("pulse-open-location-picker"));
            }}
          />

          {/* Waitlist — THE primary email capture, shown contextually after a
              successful result set (weekly digest merged into its confirmation) */}
          {!loading && spots.length > 0 && (
            <div className="mt-10">
              <p className="text-center text-[15px] font-semibold text-[#1A1A1A] mb-3">
                Take this with you — get the app when it launches
              </p>
              <AppWaitlistCapture />
            </div>
          )}

      </div>

      {spotSlug && (
        <SpotModal
          spot={activeSpot}
          onClose={handleModalClose}
          meal={mealType}
        />
      )}
    </>
  );
}
