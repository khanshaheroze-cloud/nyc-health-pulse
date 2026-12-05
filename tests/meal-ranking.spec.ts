import { test, expect } from "@playwright/test";
import { scoreMeal, estimateFiber, proteinPerDollar, bandMidpointPrice, HIGH_FIBER_G } from "../src/lib/mealRanking";
import { GENERIC_TEMPLATES } from "../src/lib/genericRestaurants";

// Dec 2026 owner priority: protein + low calories first, then fiber, then fat.
test.describe("meal ranking priority", () => {
  test("protein + calories outweigh fiber", () => {
    const lean = scoreMeal({ cal: 450, protein: 40, fiber: 2, fat: 12 });
    const fibrousLowProtein = scoreMeal({ cal: 450, protein: 12, fiber: 14, fat: 12 });
    expect(lean).toBeGreaterThan(fibrousLowProtein);
  });

  test("at equal protein and calories, more fiber ranks higher", () => {
    const low = scoreMeal({ cal: 500, protein: 35, fiber: 2 });
    const high = scoreMeal({ cal: 500, protein: 35, fiber: 12 });
    expect(high).toBeGreaterThan(low);
  });

  test("fiber outweighs fat; fat breaks the remaining tie", () => {
    const fiberHeavyFat = scoreMeal({ cal: 500, protein: 35, fiber: 12, fat: 26 });
    const lowFatNoFiber = scoreMeal({ cal: 500, protein: 35, fiber: 1, fat: 12 });
    expect(fiberHeavyFat).toBeGreaterThan(lowFatNoFiber);
    expect(scoreMeal({ cal: 500, protein: 35, fiber: 6, fat: 14 })).toBeGreaterThan(
      scoreMeal({ cal: 500, protein: 35, fiber: 6, fat: 30 }),
    );
  });

  test("unknown fiber/fat is neutral, never a penalty", () => {
    expect(scoreMeal({ cal: 500, protein: 35 })).toBe(scoreMeal({ cal: 500, protein: 35, fiber: null, fat: null }));
  });

  test("score stays within 0–100", () => {
    expect(scoreMeal({ cal: 200, protein: 45, fiber: 10, fat: 3 })).toBeLessThanOrEqual(100);
    expect(scoreMeal({ cal: 1500, protein: 2, fat: 100, sodium: 3000, sugar: 60 })).toBe(0);
  });
});

test.describe("fiber estimates", () => {
  test("beans + brown rice + veg bowl estimates as high fiber", () => {
    expect(estimateFiber("Chicken Bowl", "brown rice, black beans, fajita veggies")).toBeGreaterThanOrEqual(HIGH_FIBER_G);
  });

  test("drinks estimate 0g even with oat milk", () => {
    expect(estimateFiber("Oat Milk Latte (no sugar)")).toBe(0);
    expect(estimateFiber("Americano")).toBe(0);
  });

  test("every template pick gets a bounded estimate", () => {
    for (const t of GENERIC_TEMPLATES) {
      for (const p of t.picks) {
        const f = estimateFiber(p.name, p.description);
        expect(f, `${t.cuisineKey}: ${p.name}`).toBeGreaterThanOrEqual(0);
        expect(f, `${t.cuisineKey}: ${p.name}`).toBeLessThanOrEqual(16);
      }
    }
  });
});

test.describe("protein per dollar", () => {
  test("uses the real order price", () => {
    expect(proteinPerDollar(40, 10)).toBe(4);
    expect(proteinPerDollar(30, 12)).toBe(2.5);
  });
  test("null when price unknown", () => {
    expect(proteinPerDollar(30, null)).toBeNull();
    expect(proteinPerDollar(30, 0)).toBeNull();
  });
  test("band midpoints rise with the band", () => {
    expect(bandMidpointPrice(1)).toBeLessThan(bandMidpointPrice(2));
    expect(bandMidpointPrice(2)).toBeLessThan(bandMidpointPrice(3));
  });
});
