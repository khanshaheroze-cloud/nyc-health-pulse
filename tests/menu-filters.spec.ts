import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { RESTAURANT_CHAINS } from "../src/lib/restaurantData";
import { classifyFoodType, priceTierFor, tierForRatio, bandFallbackPrice, FOOD_TYPES } from "../src/lib/priceTiers";
import { chainPriceFields, priceFields } from "../src/lib/itemPrices";
import {
  defaultHighProtein, meetsProtein, isLighter, judgePick, splitPicks, tierBonus, pickTier,
  type FilterablePick, type MenuFilterState,
} from "../src/lib/menuFilters";

// Dec 2026 filter rebuild: price tiers by kind of food, High protein as a real
// filter, the Lighter filter, and per-order judging. Pure unit tests.

type NamedPick = FilterablePick & { name: string };
const pick = (o: Partial<NamedPick> = {}): NamedPick => ({
  name: "Chicken Bowl", calories: 550, protein: 40, fat: 15, sodium: 900, sugar: 4, priceTier: 2, ...o,
});
const F = (o: Partial<MenuFilterState> = {}): MenuFilterState => ({ highProtein: true, lighter: false, maxTier: 2, ...o });

test.describe("price tiers", () => {
  test("ratio cut points", () => {
    expect(tierForRatio(0.6)).toBe(1);
    expect(tierForRatio(0.75)).toBe(2);
    expect(tierForRatio(0.95)).toBe(3);
    expect(tierForRatio(1.25)).toBe(3);
    expect(tierForRatio(1.3)).toBe(4);
  });

  test("the same price means different tiers for different food", () => {
    expect(priceTierFor(9, "bowl")).toBe(1);        // $9 bowl is cheap
    expect(priceTierFor(9, "espresso")).toBe(4);    // $9 latte is pricey
    expect(priceTierFor(null, "bowl")).toBeNull();
  });

  test("classifier samples", () => {
    const cases: [string, string, string][] = [
      ["Iced Latte", "Coffee", "espresso"],
      ["Hot Coffee", "Coffee", "brewed"],
      ["Strawberry Smoothie", "Juice", "blended"],
      ["Bacon, Egg & Cheese on a Roll", "Deli", "breakfast-sandwich"],
      ["Cheese Slice", "Pizza", "pizza-slice"],
      ["Chicken Over Rice (no white sauce)", "Halal", "halal"],
      ["Turkey Club Sandwich", "Deli", "deli-sandwich"],
      ["Chicken Burrito Bowl", "Mexican", "bowl"],
      ["Salmon Avocado Roll", "Japanese", "specialty"],
      ["Waffle Fries", "Chicken", "pastry-snack"],
      ["Lentil Soup", "Deli", "deli-sandwich"],
      ["Minestrone + Side Salad", "Pizza", "deli-sandwich"],
      ["Chili Cheese Fries", "Fast Food", "pastry-snack"],
    ];
    for (const [name, cat, type] of cases) expect(classifyFoodType(name, cat), name).toBe(type);
  });

  test("band fallback scales from the food type's typical price", () => {
    expect(bandFallbackPrice(1, "bowl")).toBeCloseTo(FOOD_TYPES.bowl.typical * 0.85);
    expect(bandFallbackPrice(3, "bowl")).toBeCloseTo(FOOD_TYPES.bowl.typical * 1.4);
  });

  test("price fields: no price falls back to the band, never to a made-up number", () => {
    const f = priceFields({ name: "Side Salad", category: "Burgers", price: null, basis: "estimate", priceRange: 1 });
    expect(f.estPrice).toBeNull();
    expect(f.priceBasis).toBe("band");
    expect([1, 2, 3, 4]).toContain(f.priceTier);
  });
});

test.describe("chain item prices", () => {
  const table = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/data/chain-item-prices.json"), "utf8")) as {
    chains: Record<string, { items: Record<string, { price: number; basis: string }> }>;
  };

  test("every priced chain and item exists in the chain data", () => {
    const bySlug = new Map(RESTAURANT_CHAINS.map((c) => [c.slug, new Set(c.items.map((i) => i.name))]));
    for (const [slug, chain] of Object.entries(table.chains)) {
      const items = bySlug.get(slug);
      expect(items, `unknown chain ${slug}`).toBeTruthy();
      for (const [name, v] of Object.entries(chain.items)) {
        expect(items!.has(name), `${slug}: "${name}" not on the menu`).toBe(true);
        expect(v.price, `${slug}: "${name}"`).toBeGreaterThan(0);
        expect(v.price, `${slug}: "${name}"`).toBeLessThan(40);
      }
    }
  });

  test("a priced item uses its own price", () => {
    const [slug, chain] = Object.entries(table.chains)[0];
    const [name, v] = Object.entries(chain.items)[0];
    const f = chainPriceFields(slug, name, "", 2);
    expect(f.estPrice).toBe(v.price);
    expect(f.priceBasis).toBe("item");
  });
});

test.describe("menu filters", () => {
  test("High protein defaults on for real meals only", () => {
    expect(defaultHighProtein("lunch")).toBe(true);
    expect(defaultHighProtein("breakfast")).toBe(true);
    expect(defaultHighProtein("dinner")).toBe(true);
    expect(defaultHighProtein("coffee")).toBe(false);
    expect(defaultHighProtein("snack")).toBe(false);
  });

  test("protein bar depends on the meal", () => {
    expect(meetsProtein(pick({ protein: 22 }), "lunch")).toBe(false);
    expect(meetsProtein(pick({ protein: 22 }), "breakfast")).toBe(true);
    expect(meetsProtein(pick({ protein: 13 }), "snack")).toBe(true);
  });

  test("Lighter checks calories, fat share, sodium and sugar; unknowns pass", () => {
    expect(isLighter(pick(), "lunch")).toBe(true);
    expect(isLighter(pick({ calories: 800 }), "lunch")).toBe(false);
    expect(isLighter(pick({ calories: 600 }), "breakfast")).toBe(false);
    expect(isLighter(pick({ fat: 40 }), "lunch")).toBe(false);          // 360 of 550 cal
    expect(isLighter(pick({ sodium: 1800 }), "lunch")).toBe(false);
    expect(isLighter(pick({ sugar: 30 }), "lunch")).toBe(false);
    expect(isLighter(pick({ sodium: null, sugar: null }), "lunch")).toBe(true);
  });

  test("a pick that fails only on price is a splurge; anything else is out", () => {
    expect(judgePick(pick(), "lunch", F(), 2)).toBe("eligible");
    expect(judgePick(pick({ priceTier: 4 }), "lunch", F(), 2)).toBe("price-only");
    expect(judgePick(pick({ priceTier: 4, protein: 10 }), "lunch", F(), 2)).toBe("no");
    expect(judgePick(pick({ protein: 10 }), "lunch", F({ highProtein: false }), 2)).toBe("eligible");
  });

  test("filters judge each order: the headline falls through to one that passes", () => {
    const picks = [pick({ name: "Fries", protein: 4 }), pick({ name: "Grilled Chicken", protein: 35 })];
    const { eligible, splurge } = splitPicks(picks, "lunch", F(), 2);
    expect(eligible.map((p) => p.name)).toEqual(["Grilled Chicken"]);
    expect(splurge).toEqual([]);
  });

  test("missing tier falls back to the venue band", () => {
    expect(pickTier(pick({ priceTier: undefined }), 1)).toBe(2);
    expect(pickTier(pick({ priceTier: undefined }), 2)).toBe(3);
    expect(pickTier(pick({ priceTier: undefined }), 3)).toBe(4);
  });

  test("ranking nudge favours cheaper-than-usual orders", () => {
    expect(tierBonus(1)).toBeGreaterThan(tierBonus(3));
    expect(tierBonus(3)).toBeGreaterThan(tierBonus(4));
  });

  test("the mobile app's copy of the filter rules is identical", () => {
    const web = fs.readFileSync(path.join(process.cwd(), "src/lib/menuFilters.ts"), "utf8");
    const mobile = fs.readFileSync(path.join(process.cwd(), "apps/mobile/lib/menuFilters.ts"), "utf8");
    expect(mobile).toBe(web);
  });
});
