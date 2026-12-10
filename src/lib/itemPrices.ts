// Item-level NYC prices for the biggest chains (src/data/chain-item-prices.json,
// Dec 2026), with the brand-level typical price as the fallback. Each price
// carries its basis so the UI can say how sure we are.

import itemPrices from "@/data/chain-item-prices.json";
import { chainTypicalPrice } from "@/lib/chainPrices";
import {
  bandFallbackPrice,
  classifyFoodType,
  priceTierFor,
  type FoodType,
  type PriceTier,
} from "@/lib/priceTiers";

type Basis = "nyc" | "nyc_listing" | "us_top" | "us_single" | "us_single0" | "est";

const TABLE = (itemPrices as unknown as {
  chains: Record<string, { items: Record<string, { price: number; basis: Basis }> }>;
}).chains;

/** "item" = a listed price for this exact order; "brand" = the chain's typical
 *  order price; "verified" = checked in person; "estimate" = a template guess;
 *  "band" = no price at all (tier comes from the venue's price band). */
export type PriceBasis = "item" | "brand" | "verified" | "estimate" | "band";

export function chainItemPrice(slug: string, itemName: string): number | null {
  const hit = TABLE[slug]?.items[itemName];
  return hit ? hit.price : null;
}

export interface PriceFields {
  estPrice: number | null;
  foodType: FoodType;
  priceTier: PriceTier;
  priceBasis: PriceBasis;
}

// Brand-level prices describe a typical MAIN. Applying one to a side or a
// drink ("$12 fries") would mislabel it, so those fall back to the band.
const MAIN_TYPES = new Set<FoodType>([
  "halal", "fast-food", "deli-sandwich", "bowl", "specialty", "sit-down", "breakfast-sandwich", "pizza-slice",
]);

export function priceFields(opts: {
  name: string;
  category: string;
  price: number | null | undefined;
  basis: Exclude<PriceBasis, "band" | "brand">;
  priceRange: number;
  brandPrice?: number | null;
}): PriceFields {
  const foodType = classifyFoodType(opts.name, opts.category);
  if (opts.price != null && opts.price > 0) {
    return { estPrice: opts.price, foodType, priceTier: priceTierFor(opts.price, foodType)!, priceBasis: opts.basis };
  }
  if (opts.brandPrice != null && MAIN_TYPES.has(foodType)) {
    return { estPrice: opts.brandPrice, foodType, priceTier: priceTierFor(opts.brandPrice, foodType)!, priceBasis: "brand" };
  }
  return {
    estPrice: null,
    foodType,
    priceTier: priceTierFor(bandFallbackPrice(opts.priceRange, foodType), foodType)!,
    priceBasis: "band",
  };
}

/** Price fields for one chain menu item: listed item price first, then the
 *  brand's typical price for mains, then the venue band. */
export function chainPriceFields(slug: string, itemName: string, category: string, priceRange: number): PriceFields {
  return priceFields({
    name: itemName,
    category,
    price: chainItemPrice(slug, itemName),
    basis: "item",
    priceRange,
    brandPrice: chainTypicalPrice(slug),
  });
}
