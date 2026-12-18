import { test, expect } from "@playwright/test";
import {
  templateFitsPlaceTypes,
  priceTooHighForTemplate,
  venuePriceBandFromGoogle,
  googlePriceBand,
} from "../src/lib/placesPriceFit";
import { classifyFoodType, priceTierFor } from "../src/lib/priceTiers";

// Dec 18 2026 price spot test: generic templates only stand when Google's
// cuisine types and price level don't contradict them. Pure unit tests.

test.describe("template fit by Google types", () => {
  test("no types, or only general ones, keeps the template", () => {
    expect(templateFitsPlaceTypes("diner", [])).toBe(true);
    expect(templateFitsPlaceTypes("diner", null)).toBe(true);
    expect(templateFitsPlaceTypes("chinese", ["restaurant", "food", "point_of_interest"])).toBe(true);
    expect(templateFitsPlaceTypes("pizza", ["meal_takeaway", "fast_food_restaurant", "restaurant"])).toBe(true);
  });

  test("matching cuisines keep the template", () => {
    expect(templateFitsPlaceTypes("pizza", ["pizza_restaurant", "italian_restaurant", "restaurant"])).toBe(true);
    expect(templateFitsPlaceTypes("chinese", ["thai_restaurant", "restaurant"])).toBe(true);
    expect(templateFitsPlaceTypes("diner", ["diner", "american_restaurant", "breakfast_restaurant"])).toBe(true);
    expect(templateFitsPlaceTypes("halal", ["mediterranean_restaurant", "restaurant"])).toBe(true);
    expect(templateFitsPlaceTypes("cafe-food", ["cafe", "bakery", "restaurant"])).toBe(true);
    expect(templateFitsPlaceTypes("bodega", ["deli", "convenience_store", "food"])).toBe(true);
  });

  test("a coffee bar isn't a diner (Joe Coffee)", () => {
    expect(templateFitsPlaceTypes("diner", ["coffee_shop", "cafe", "food", "store"])).toBe(false);
  });

  test("a burger-only shop isn't a diner (7th Street Burger)", () => {
    expect(templateFitsPlaceTypes("diner", ["hamburger_restaurant", "american_restaurant", "fast_food_restaurant", "restaurant"])).toBe(false);
    expect(templateFitsPlaceTypes("diner", ["hamburger_restaurant", "diner", "american_restaurant"])).toBe(true);
  });

  test("Vietnamese and Tibetan aren't the Chinese template", () => {
    expect(templateFitsPlaceTypes("chinese", ["vietnamese_restaurant", "restaurant"])).toBe(false);
    expect(templateFitsPlaceTypes("chinese", ["tibetan_restaurant", "restaurant"])).toBe(false);
  });

  test("a French bistro isn't a café template unless Google calls it a café", () => {
    expect(templateFitsPlaceTypes("cafe", ["french_restaurant", "restaurant", "bar"])).toBe(false);
    expect(templateFitsPlaceTypes("cafe", ["french_restaurant", "cafe", "restaurant"])).toBe(true);
  });

  test("unknown template keys are left alone", () => {
    expect(templateFitsPlaceTypes("something-new", ["vietnamese_restaurant"])).toBe(true);
  });
});

test.describe("Google price level", () => {
  test("levels map to bands", () => {
    expect(googlePriceBand("PRICE_LEVEL_INEXPENSIVE")).toBe(1);
    expect(googlePriceBand("PRICE_LEVEL_MODERATE")).toBe(2);
    expect(googlePriceBand("PRICE_LEVEL_EXPENSIVE")).toBe(3);
    expect(googlePriceBand("PRICE_LEVEL_VERY_EXPENSIVE")).toBe(4);
    expect(googlePriceBand("PRICE_LEVEL_UNSPECIFIED")).toBeNull();
    expect(googlePriceBand(null)).toBeNull();
  });

  test("expensive places or $20+ per person are too pricey for template picks (Sagaponack, Serra)", () => {
    expect(priceTooHighForTemplate({ priceLevel: "PRICE_LEVEL_EXPENSIVE" })).toBe(true);
    expect(priceTooHighForTemplate({ priceLevel: "PRICE_LEVEL_MODERATE", priceRangeStart: 20 })).toBe(true);
    expect(priceTooHighForTemplate({ priceLevel: "PRICE_LEVEL_MODERATE", priceRangeStart: 10 })).toBe(false);
    expect(priceTooHighForTemplate({ priceLevel: "PRICE_LEVEL_INEXPENSIVE" })).toBe(false);
    expect(priceTooHighForTemplate({})).toBe(false);
  });

  test("venue band follows Google, falling back to its per-person range", () => {
    expect(venuePriceBandFromGoogle({ priceLevel: "PRICE_LEVEL_VERY_EXPENSIVE" })).toBe(4);
    expect(venuePriceBandFromGoogle({ priceRangeStart: 30 })).toBe(3);
    expect(venuePriceBandFromGoogle({ priceRangeStart: 10 })).toBe(2);
    expect(venuePriceBandFromGoogle({ priceRangeStart: 1 })).toBe(1);
    expect(venuePriceBandFromGoogle({})).toBeNull();
  });
});

test.describe("slice combos", () => {
  test("a slice plus a side is priced as a lunch, not as one slice", () => {
    expect(classifyFoodType("Cheese Slice + Side Salad", "Pizza")).toBe("deli-sandwich");
    expect(classifyFoodType("2 Slices + Drink", "Pizza")).toBe("deli-sandwich");
    expect(classifyFoodType("Cheese Slice", "Pizza")).toBe("pizza-slice");
    // $7 for a slice and a salad is cheap, not "$$$$"
    expect(priceTierFor(7, classifyFoodType("Cheese Slice + Side Salad", "Pizza"))).toBe(1);
  });
});
