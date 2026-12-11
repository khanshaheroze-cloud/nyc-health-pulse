/* Result sectioning — the web's round-4/5/6 semantics must hold in the app.
 * Fixtures mirror the recorded live contract shapes (lib/types.ts). */
import * as fs from "fs";
import * as path from "path";
import { sectionResults, headlineTier, tierLabel, wedgeScore, orderPriceLabel } from "../lib/results";
import { dedupeByRestaurantId } from "../lib/api";
import type { ApiRestaurant } from "../lib/types";

function venue(over: Partial<ApiRestaurant>): ApiRestaurant {
  return {
    restaurantId: `id-${Math.random().toString(36).slice(2)}`,
    slug: "generic-deli",
    restaurantName: "Test Venue",
    cuisine: "Deli",
    priceRange: 1,
    priceTier: "$",
    distance: 100,
    walkMinutes: 2,
    lat: 40.744,
    lng: -73.949,
    address: "1 Test St",
    grade: "A",
    inspectedAt: "2026-06-01T00:00:00.000",
    isGeneric: true,
    category: "Deli",
    topPicks: [
      {
        id: "p1",
        name: "Turkey Sandwich",
        calories: 400,
        protein: 28,
        carbs: 0,
        fat: 0,
        fiber: 0,
        pulseScore: 70,
        estPrice: 9,
      },
    ],
    bestDrink: null,
    locationCount: 1,
    otherLocations: [],
    camis: "123",
    openState: "open",
    hoursSource: "google",
    hoursChip: { label: "Open now", tone: "open" },
    ...over,
  };
}

describe("sectionResults", () => {
  test("dedupes by restaurantId — duplicate rows render once (round-6 class)", () => {
    const dup = venue({ restaurantId: "starbucks-40.74", restaurantName: "Starbucks" });
    const { ranked } = sectionResults([dup, { ...dup }, { ...dup }]);
    expect(ranked).toHaveLength(1);
  });

  test("known-closed and liveness-labeled venues never rank", () => {
    const open = venue({ restaurantId: "a" });
    const closed = venue({ restaurantId: "b", openState: "closed" });
    const gated = venue({ restaurantId: "c", livenessLabel: "Permanently closed — report if wrong" });
    const { ranked } = sectionResults([open, closed, gated]);
    expect(ranked.map((r) => r.restaurantId)).toEqual(["a"]);
  });

  test("within the price cap ranks, above it goes to splurge, pickless to guidance", () => {
    const cheap = venue({ restaurantId: "cheap" });
    const splurgey = venue({
      restaurantId: "splurge",
      priceRange: 3,
      priceTier: "$$$",
      topPicks: [{ ...cheap.topPicks[0], estPrice: 24, pulseScore: 90 }],
    });
    const guidance = venue({ restaurantId: "guide", topPicks: [], orderingTip: "Ask for it on wheat." });
    const s = sectionResults([cheap, splurgey, guidance], { maxTier: 2 });
    expect(s.ranked.map((r) => r.restaurantId)).toEqual(["cheap"]);
    expect(s.splurge.map((r) => r.restaurantId)).toEqual(["splurge"]);
    expect(s.guidance.map((r) => r.restaurantId)).toEqual(["guide"]);
  });

  test("ranked caps at five", () => {
    const many = Array.from({ length: 9 }, (_, i) => venue({ restaurantId: `v${i}` }));
    expect(sectionResults(many).ranked).toHaveLength(5);
  });

  test("sort/filter is idempotent — re-sorting never accumulates or reorders equal inputs", () => {
    const list = [
      venue({ restaurantId: "a", walkMinutes: 1, topPicks: [{ ...venue({}).topPicks[0], pulseScore: 60, protein: 40 }] }),
      venue({ restaurantId: "b", walkMinutes: 9, topPicks: [{ ...venue({}).topPicks[0], pulseScore: 90, protein: 10 }] }),
      venue({ restaurantId: "c", walkMinutes: 4 }),
    ];
    const once = sectionResults(list, { sort: "protein" });
    const twice = sectionResults(list, { sort: "protein" });
    expect(twice.ranked.map((r) => r.restaurantId)).toEqual(once.ranked.map((r) => r.restaurantId));

    // Owner repro: churn through sorts and back — same result, same length.
    sectionResults(list, { sort: "distance" });
    sectionResults(list, { sort: "calories" });
    const back = sectionResults(list, { sort: "protein" });
    expect(back.ranked.map((r) => r.restaurantId)).toEqual(once.ranked.map((r) => r.restaurantId));
    expect(back.ranked.length + back.splurge.length + back.guidance.length).toBeLessThanOrEqual(list.length);
  });

  test("filters subset: open-now keeps only KNOWN-open (never unknown)", () => {
    const open = venue({ restaurantId: "open" });
    const unknown = venue({ restaurantId: "unknown", openState: "unknown", hoursChip: { label: "Hours unknown", tone: "unknown" } });
    const s = sectionResults([open, unknown], { chips: new Set(["open-now"]) });
    expect(s.ranked.map((r) => r.restaurantId)).toEqual(["open"]);
  });

  test("quick filter: walk ≤ 5", () => {
    const near = venue({ restaurantId: "near", walkMinutes: 3 });
    const far = venue({ restaurantId: "far", walkMinutes: 8 });
    const s = sectionResults([near, far], { chips: new Set(["quick"]) });
    expect(s.ranked.map((r) => r.restaurantId)).toEqual(["near"]);
  });
});

describe("pricing semantics", () => {
  test("headlineTier: the API's per-order tier wins; unknown falls back to the venue band", () => {
    const pick = venue({}).topPicks[0];
    expect(headlineTier(venue({ topPicks: [{ ...pick, priceTier: 1 }] }))).toBe(1);
    expect(headlineTier(venue({ topPicks: [{ ...pick, priceTier: 4 }] }))).toBe(4);
    expect(headlineTier(venue({ priceRange: 1 }))).toBe(2);
    expect(headlineTier(venue({ priceRange: 2 }))).toBe(3);
    expect(headlineTier(venue({ priceRange: 3 }))).toBe(4);
    expect(tierLabel(venue({ topPicks: [{ ...pick, priceTier: 2 }] }))).toBe("$$ · Affordable");
  });

  test("orderPriceLabel: exact when known, honest band when not", () => {
    expect(orderPriceLabel(venue({}))).toBe("~$9");
    expect(orderPriceLabel(venue({ priceRange: 2, topPicks: [{ ...venue({}).topPicks[0], estPrice: null }] }))).toBe("~$10–15");
  });

  test("wedgeScore: +8 for $/$$ orders, −8 for $$$$, +2 verified", () => {
    const base = venue({});
    expect(wedgeScore(base)).toBe(70 + 8);
    expect(wedgeScore(venue({ verifiedBadge: "verified" }))).toBe(70 + 8 + 2);
    expect(
      wedgeScore(venue({ priceRange: 3, topPicks: [{ ...base.topPicks[0], estPrice: 20 }] })),
    ).toBe(70 - 8);
  });
});

describe("dedupeByRestaurantId (API guard)", () => {
  test("drops duplicates and id-less rows", () => {
    const a = venue({ restaurantId: "a" });
    const rows = [a, { ...a }, { ...a, restaurantId: "" } as ApiRestaurant];
    expect(dedupeByRestaurantId(rows)).toHaveLength(1);
  });
});

describe("menu filters (Dec 2026 rebuild)", () => {
  const pick = venue({}).topPicks[0];

  test("High protein judges each order and headlines the best one that passes", () => {
    const v = venue({
      restaurantId: "v",
      topPicks: [
        { ...pick, id: "a", name: "Oatmeal", protein: 8, pulseScore: 85 },
        { ...pick, id: "b", name: "Chicken Bowl", protein: 32, pulseScore: 80 },
      ],
    });
    const off = sectionResults([v]);
    expect(off.ranked[0].topPicks[0].name).toBe("Oatmeal");
    const on = sectionResults([v], { chips: new Set(["high-protein"]), meal: "lunch" });
    expect(on.ranked[0].topPicks[0].name).toBe("Chicken Bowl");
  });

  test("High protein drops a venue with no order over the meal's threshold", () => {
    const low = venue({ restaurantId: "low", topPicks: [{ ...pick, protein: 22 }] });
    expect(sectionResults([low], { chips: new Set(["high-protein"]), meal: "lunch" }).ranked).toHaveLength(0);
    // 22g clears the 20g breakfast bar
    expect(sectionResults([low], { chips: new Set(["high-protein"]), meal: "breakfast" }).ranked).toHaveLength(1);
  });

  test("Lighter: calorie, fat-share, sodium and sugar caps; unknowns pass", () => {
    const heavy = venue({ restaurantId: "heavy", topPicks: [{ ...pick, calories: 900 }] });
    const salty = venue({ restaurantId: "salty", topPicks: [{ ...pick, sodium: 2100 }] });
    const fatty = venue({ restaurantId: "fatty", topPicks: [{ ...pick, calories: 500, fat: 30 }] });
    const ok = venue({ restaurantId: "ok", topPicks: [{ ...pick, calories: 550, fat: 15, sodium: 900, sugar: null }] });
    const s = sectionResults([heavy, salty, fatty, ok], { chips: new Set(["lighter"]) });
    expect(s.ranked.map((r) => r.restaurantId)).toEqual(["ok"]);
  });

  test("a venue failing only on price goes to splurge, never vanishes", () => {
    const pricey = venue({ restaurantId: "pricey", topPicks: [{ ...pick, priceTier: 3 }] });
    const s = sectionResults([pricey], { chips: new Set(["high-protein"]), maxTier: 2, meal: "lunch" });
    expect(s.ranked).toHaveLength(0);
    expect(s.splurge.map((r) => r.restaurantId)).toEqual(["pricey"]);
    expect(sectionResults([pricey], { maxTier: 4 }).splurge).toHaveLength(0);
  });

  test("the filter module is byte-identical to the web copy", () => {
    const mobile = fs.readFileSync(path.join(__dirname, "../lib/menuFilters.ts"), "utf8");
    const web = fs.readFileSync(path.join(__dirname, "../../../src/lib/menuFilters.ts"), "utf8");
    expect(mobile).toBe(web);
  });
});
