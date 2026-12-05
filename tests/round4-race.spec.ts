import { test, expect, type Page } from "@playwright/test";

// Round 4 P0: the results race condition. July 5 audit — with a saved LIC
// location the homepage fired BOTH a Times Square fetch and a LIC fetch, and
// rendered whichever resolved last (Times Square venues under the LIC banner).
// After the fix: (1) no fetch ever fires with the fallback location when a
// persisted location exists, (2) a superseded response can never render.

const LIC = { lat: 40.74523, lng: -73.953506 };
// Default origin for visitors with no saved location (Court Square, LIC since
// Dec 2026; was Times Square). Distinct from the seeded LIC address below.
const DEFAULT_LAT = "40.7444";
const DEFAULT_LNG = "-73.9489";
const MIDTOWN = { lat: 40.758, lng: -73.9855 };
const CARDS = 'a[href^="/restaurants/"], button:has-text("min walk")';

function seedLicLocation(page: Page) {
  return page.addInitScript(
    ([lat, lng]) => {
      window.localStorage.setItem(
        "pulsenyc:lastLocation",
        JSON.stringify({ lat, lng, label: "47-10 Vernon Blvd", source: "manual", ts: Date.now() }),
      );
    },
    [LIC.lat, LIC.lng] as [number, number],
  );
}

async function renderedCardNames(page: Page): Promise<string[]> {
  const cards = page.locator(CARDS).filter({ hasText: /min walk/ });
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  const count = await cards.count();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    names.push((await cards.nth(i).locator("p.font-semibold").first().innerText()).trim());
  }
  return names;
}

test.describe("results race condition (P0)", () => {
  test("seeded LIC location: no fallback fetch, rendered venues are the LIC API's venues", async ({ page, request }) => {
    await seedLicLocation(page);

    const nearMeUrls: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/smart-menu/near-me")) nearMeUrls.push(req.url());
    });

    await page.goto("/");
    const rendered = await renderedCardNames(page);
    expect(rendered.length).toBeGreaterThan(0);

    // Layer 1: the default-origin fallback must never have been queried
    for (const url of nearMeUrls) {
      expect(url, `fallback-location fetch fired: ${url}`).not.toContain(`lat=${DEFAULT_LAT}&`);
    }
    // Every fetch used the seeded LIC coords
    expect(nearMeUrls.length).toBeGreaterThan(0);
    for (const url of nearMeUrls) {
      expect(url).toContain(`lat=${LIC.lat}`);
      expect(url).toContain(`lng=${LIC.lng}`);
    }

    // Cross-check: call the exact same API the page called; rendered names
    // must be a subset of what the LIC origin returns.
    const apiRes = await request.get(nearMeUrls[nearMeUrls.length - 1]);
    expect(apiRes.ok()).toBeTruthy();
    const apiData = (await apiRes.json()) as { restaurants: { restaurantName: string; walkMinutes: number }[] };
    const apiNames = new Set(apiData.restaurants.map((r) => r.restaurantName));
    for (const name of rendered) {
      expect(apiNames.has(name), `rendered venue "${name}" not in LIC API response`).toBeTruthy();
    }
    // Radius sanity: the API's own walk times are within the 10-minute promise
    for (const r of apiData.restaurants) {
      expect(r.walkMinutes, `${r.restaurantName} outside radius`).toBeLessThanOrEqual(11);
    }
  });

  test("seeded LIC location under slow network: still LIC venues", async ({ page, request }) => {
    await seedLicLocation(page);

    // Throttle every near-me response by 1.5s — a slow network must delay,
    // never corrupt, the result set.
    const nearMeUrls: string[] = [];
    await page.route("**/api/smart-menu/near-me**", async (route) => {
      nearMeUrls.push(route.request().url());
      const res = await route.fetch();
      await new Promise((r) => setTimeout(r, 1_500));
      await route.fulfill({ response: res });
    });

    await page.goto("/");
    const rendered = await renderedCardNames(page);

    for (const url of nearMeUrls) {
      expect(url, `fallback-location fetch fired: ${url}`).not.toContain(`lat=${DEFAULT_LAT}&`);
    }
    const apiRes = await request.get(nearMeUrls[nearMeUrls.length - 1]);
    const apiData = (await apiRes.json()) as { restaurants: { restaurantName: string }[] };
    const apiNames = new Set(apiData.restaurants.map((r) => r.restaurantName));
    for (const name of rendered) {
      expect(apiNames.has(name), `rendered venue "${name}" not in LIC API response`).toBeTruthy();
    }
  });

  test("location change mid-flight: the delayed stale response never renders", async ({ page, request }) => {
    // No seed — the page legitimately starts on the default (LIC) origin.
    // Delay THAT response by 4s, then switch to Midtown while it's in flight
    // (the audit's exact stale-response-wins shape, inverted to be deterministic).
    await page.route("**/api/smart-menu/near-me**", async (route) => {
      const url = route.request().url();
      const res = await route.fetch();
      if (url.includes(`lat=${DEFAULT_LAT}&`)) {
        await new Promise((r) => setTimeout(r, 4_000));
      }
      await route.fulfill({ response: res });
    });

    // Register the wait BEFORE goto — the fetch fires from a mount effect and
    // can beat the load event.
    const defaultRequest = page.waitForRequest((req) => req.url().includes(`lat=${DEFAULT_LAT}&`), { timeout: 20_000 });
    await page.goto("/");
    // Wait until the page has fired its default-origin request, then change
    // location through the shared store (same event the WHERE control uses).
    const meal = new URL((await defaultRequest).url()).searchParams.get("meal") ?? "lunch";
    await page.evaluate(([lat, lng]) => {
      const stored = { lat, lng, label: "Times Square", source: "manual", ts: Date.now() };
      window.localStorage.setItem("pulsenyc:lastLocation", JSON.stringify(stored));
      window.dispatchEvent(new CustomEvent("pulsenyc-location-change", { detail: stored }));
    }, [MIDTOWN.lat, MIDTOWN.lng] as [number, number]);

    // Give the delayed default response time to land (and be discarded)
    await page.waitForTimeout(6_000);
    const rendered = await renderedCardNames(page);

    const newRes = await request.get(`/api/smart-menu/near-me?lat=${MIDTOWN.lat}&lng=${MIDTOWN.lng}&meal=${meal}`);
    const newData = (await newRes.json()) as { restaurants: { restaurantName: string }[] };
    const staleRes = await request.get(`/api/smart-menu/near-me?lat=${DEFAULT_LAT}&lng=${DEFAULT_LNG}&meal=${meal}`);
    const staleData = (await staleRes.json()) as { restaurants: { restaurantName: string }[] };
    const newNames = new Set(newData.restaurants.map((r) => r.restaurantName));
    const staleOnly = new Set(staleData.restaurants.map((r) => r.restaurantName).filter((n) => !newNames.has(n)));

    for (const name of rendered) {
      expect(staleOnly.has(name), `stale default-origin venue rendered after location change: "${name}"`).toBeFalsy();
    }
  });
});
