import { test, expect } from "@playwright/test";

// Dec 2026 rebuild: the flat "under $15" promise became $ to $$$$ tiers judged
// against the kind of food. The price control defaults to "Up to $$", so the
// ranked five must never show a $$$ or $$$$ card; pricier venues render under
// the "Worth a splurge" divider, never inside the five.

test.describe("price tiers", () => {
  test("default view (Up to $$): no ranked-five card is above $$", async ({ page }) => {
    await page.goto("/");
    const ranked = page.locator('[data-testid="ranked-grid"]');
    await expect(ranked).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Up to $$", exact: true })).toHaveAttribute("aria-pressed", "true");
    const cards = ranked.locator('[data-testid="card-price-tier"]');
    const count = await cards.count();
    expect(count).toBeLessThanOrEqual(5);
    for (let i = 0; i < count; i++) {
      const tier = Number(await cards.nth(i).getAttribute("data-tier"));
      expect(tier, `ranked card above $$: ${await cards.nth(i).innerText()}`).toBeLessThanOrEqual(2);
    }
  });

  test("splurge section, when present, sits OUTSIDE the ranked five and is labeled", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('[data-testid="ranked-grid"]')).toBeVisible({ timeout: 30_000 });
    const splurge = page.locator('[data-testid="splurge-section"]');
    if ((await splurge.count()) > 0 && (await splurge.isVisible())) {
      await expect(splurge).toContainText(/Worth a splurge/i);
      const rankedBox = await page.locator('[data-testid="ranked-grid"]').boundingBox();
      const splurgeBox = await splurge.boundingBox();
      expect(splurgeBox!.y).toBeGreaterThan(rankedBox!.y);
    }
  });

  test("Up to $$$$ removes the splurge section entirely", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('[data-testid="ranked-grid"]')).toBeVisible({ timeout: 30_000 });
    const any = page.getByRole("button", { name: "Up to $$$$", exact: true });
    await any.click();
    await expect(any).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-testid="splurge-section"]')).toHaveCount(0);
  });

  test("near-me API: every pick carries a tier and a food type", async ({ request }) => {
    for (const meal of ["breakfast", "lunch", "dinner"]) {
      const res = await request.get(`/api/smart-menu/near-me?lat=40.74523&lng=-73.953506&meal=${meal}`, { timeout: 60_000 });
      const data = (await res.json()) as {
        restaurants: { restaurantName: string; topPicks: { name: string; priceTier: number; foodType: string; priceBasis: string }[] }[];
      };
      for (const r of data.restaurants) {
        for (const p of r.topPicks) {
          expect([1, 2, 3, 4], `${r.restaurantName} "${p.name}" tier ${p.priceTier}`).toContain(p.priceTier);
          expect(typeof p.foodType).toBe("string");
          expect(["item", "brand", "verified", "estimate", "band"]).toContain(p.priceBasis);
        }
      }
    }
  });
});

