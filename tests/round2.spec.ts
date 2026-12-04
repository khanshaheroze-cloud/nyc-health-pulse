import { test, expect } from "@playwright/test";

// Round-2 (June 2026 post-deploy audit) regression coverage:
// redirects, venue-page JSON-LD, single email capture, eat-smart
// NEARBY renders within the 12s client timeout, pin popups.

const LIC = { lat: 40.7447, lng: -73.9485, label: "Long Island City", source: "manual" as const };

const NEARBY_FIXTURE = {
  results: [
    {
      name: "Sweetgreen", rawName: "SWEETGREEN", cuisine: "Salads", grade: "A", score: 10,
      address: "4720 Center Blvd Queens 11109", lat: 40.7451, lng: -73.958,
      distance: 320, chainSlug: "sweetgreen", isHealthy: true,
    },
    {
      name: "Mercato LIC", rawName: "MERCATO LIC", cuisine: "Italian", grade: "A", score: 9,
      address: "4747 Vernon Blvd Queens 11101", lat: 40.7442, lng: -73.9535,
      distance: 410, chainSlug: null, isHealthy: false,
    },
  ],
  meta: { totalRaw: 2, totalDeduped: 2, totalResults: 2, radiusMeters: 805 },
};

test.describe("redirects", () => {
  test("/pulsescore 308s to /methodology", async ({ request }) => {
    const res = await request.get("/pulsescore", { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers()["location"]).toContain("/methodology");
  });

  test("/active 308s to /run-routes", async ({ request }) => {
    const res = await request.get("/active", { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers()["location"]).toContain("/run-routes");
  });
});

test.describe("venue pages", () => {
  test("/restaurants/chipotle has own canonical + Restaurant JSON-LD", async ({ page }) => {
    const resp = await page.goto("/restaurants/chipotle");
    expect(resp?.status()).toBe(200);

    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical).toBe("https://pulsenyc.app/restaurants/chipotle");

    // The layout emits a site-wide WebSite JSON-LD first — find the Restaurant one
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const restaurant = blocks.map((b) => JSON.parse(b)).find((p) => p["@type"] === "Restaurant");
    expect(restaurant).toBeTruthy();
    expect(restaurant.name).toBeTruthy();
  });
});

test.describe("homepage capture", () => {
  test("exactly one email-capture module renders", async ({ page }) => {
    await page.goto("/");
    // Waitlist capture appears only after results load
    await expect(page.locator('input[type="email"]').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('input[type="email"]').count()).toBe(1);
  });
});

test.describe("the one map (Dec 2026)", () => {
  // Two venues share one address (food hall) + two singles. The map must group
  // the shared address into one tappable pin, keep the card open across
  // re-renders (the old /eat-smart map closed it and snapped back to the user),
  // and hand off to the full menu.
  const venue = (id: string, name: string, lat: number, lng: number, pick: string, protein: number) => ({
    restaurantId: id, slug: "generic-" + id, restaurantName: name, cuisine: "American", priceRange: 1, priceTier: "$",
    distance: 120, walkMinutes: 2, lat, lng, address: "89 E 42nd St, Manhattan", grade: "A", inspectedAt: "2026-05-01",
    isGeneric: true, category: "American", locationCount: 1, otherLocations: [], orderingTip: "Ask for it grilled.",
    topPicks: [{ id: id + "-0", name: pick, calories: 450, protein, carbs: 0, fat: 0, fiber: 0, pulseScore: 80, estPrice: 12 }],
    bestDrink: null, openState: "open", hoursChip: { label: "Open now", tone: "open" }, source: "dohmh",
  });
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/smart-menu/near-me**", (route) => route.fulfill({ json: { restaurants: [
      venue("a", "Hall Grill", 40.75270, -73.97720, "Grilled Chicken Plate", 42),
      venue("b", "Hall Salads", 40.75271, -73.97721, "Chicken Cobb Salad", 38),
      venue("c", "Corner Deli", 40.75400, -73.97500, "Turkey on Whole Wheat", 28),
      venue("d", "Taco Spot", 40.75150, -73.97900, "Chicken Bowl", 32),
    ], excluded: [] } }));
    await page.addInitScript(() => {
      localStorage.setItem("pulsenyc:lastLocation", JSON.stringify({ lat: 40.7527, lng: -73.9772, label: "Grand Central", source: "manual", ts: Date.now() }));
    });
  });

  test("/eat-smart redirects to the homepage map", async ({ page }) => {
    await page.goto("/eat-smart");
    await expect(page).toHaveURL(/localhost:3000\/(#map)?$/);
    await expect(page.locator("#map")).toBeVisible({ timeout: 15_000 });
  });

  test("shared address = one pin; tap → list → venue card → full menu", async ({ page }) => {
    await page.goto("/");
    const pins = page.locator("#map .leaflet-marker-icon.leaflet-interactive");
    await expect(pins).toHaveCount(3, { timeout: 15_000 }); // 4 venues, 3 addresses
    const group = page.locator("#map .leaflet-marker-icon[title^=\"2 spots here\"]");
    await group.dispatchEvent("click");
    const card = page.locator("#map [role=dialog]");
    await expect(card).toContainText("2 spots at this address");
    await card.getByRole("button", { name: /Hall Salads/ }).click();
    await expect(card).toContainText("Chicken Cobb Salad");
    await expect(card.getByRole("button", { name: "Open in Maps ↗" })).toBeVisible();
    await page.waitForTimeout(2000); // a snap-back / re-render close would happen here
    await expect(card).toContainText("Hall Salads");
    await card.getByRole("button", { name: "Full menu & picks" }).click();
    // Full menu modal opens for the chosen venue — for ANY venue, not only
    // chain/template matches (the old gate made this button a silent no-op)
    await expect(page.locator("[aria-modal=true]")).toContainText("Hall Salads", { timeout: 10_000 });
  });

  test("selecting pins never re-zooms the map", async ({ page }) => {
    await page.goto("/");
    const pins = page.locator("#map .leaflet-marker-icon.leaflet-interactive");
    await expect(pins).toHaveCount(3, { timeout: 15_000 });
    await page.waitForTimeout(800);
    const zoom = () => page.evaluate(() => document.querySelector("#map .leaflet-proxy")?.getAttribute("style")?.match(/scale\([^)]*\)/)?.[0]);
    const before = await zoom();
    for (let i = 0; i < 3; i++) { await pins.nth(i).dispatchEvent("click"); await page.waitForTimeout(400); }
    expect(await zoom()).toBe(before);
    await expect(page.locator("#map [role=dialog]")).toBeVisible();
  });
});
