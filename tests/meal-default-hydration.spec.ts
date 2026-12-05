import { test, expect } from "@playwright/test";

// The homepage HTML is prerendered (revalidate 3600). The meal-based chip
// default used to be computed during render, so HTML built in the lunch band
// but hydrated after 3 PM kept aria-pressed="true" on "Under $15" while React
// state said off: the chip looked on, wasn't, and the first tap did nothing.
// The visitor's own clock must always win after hydration, whatever time the
// HTML was built.

const at = (isoNyc: string) => new Date(`${isoNyc}-05:00`); // EST (December)

test.describe("meal-band chip default follows the visitor's clock", () => {
  test("coffee band (3:30 PM): Under $15 starts off and toggles cleanly", async ({ page }) => {
    await page.clock.setFixedTime(at("2026-12-07T15:30:00"));
    await page.goto("/");
    const chip = page.getByRole("button", { name: /Under \$15/ });
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  test("lunch band (12:30 PM): Under $15 starts on", async ({ page }) => {
    await page.clock.setFixedTime(at("2026-12-07T12:30:00"));
    await page.goto("/");
    const chip = page.getByRole("button", { name: /Under \$15/ });
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  });
});
