import { test, expect } from "@playwright/test";

// The homepage HTML is prerendered (revalidate 3600). The meal-based chip
// default must follow the visitor's own clock after hydration, whatever time
// the HTML was built. Since the Dec 2026 filter rebuild the meal-based chip is
// High protein: on for breakfast, lunch and dinner, off for coffee and snacks,
// until the visitor picks for themselves.

const at = (isoNyc: string) => new Date(`${isoNyc}-05:00`); // EST (December)

test.describe("meal-band chip default follows the visitor's clock", () => {
  test.beforeEach(async ({ page }) => {
    // The shared storage state pins the meal to lunch; let the clock decide.
    await page.addInitScript(() => {
      localStorage.removeItem("pulsenyc:mealType");
      localStorage.removeItem("pulsenyc:highProtein");
    });
  });

  test("coffee band (3:30 PM): High protein starts off and toggles cleanly", async ({ page }) => {
    await page.clock.setFixedTime(at("2026-12-07T15:30:00"));
    await page.goto("/");
    const chip = page.getByRole("button", { name: /High protein/ });
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  test("lunch band (12:30 PM): High protein starts on, and the choice sticks", async ({ page }) => {
    await page.clock.setFixedTime(at("2026-12-07T12:30:00"));
    await page.goto("/");
    const chip = page.getByRole("button", { name: /High protein/ });
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => localStorage.getItem("pulsenyc:highProtein"))).toBe("off");
  });
});
