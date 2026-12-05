import { test, expect } from "@playwright/test";

// /api/menu/parse calls a paid Claude vision model. It must refuse anyone
// without a valid Supabase session before doing any work.

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

test.describe("menu parse auth", () => {
  test("rejects requests with no session", async ({ request }) => {
    const res = await request.post("/api/menu/parse", { data: { image: TINY_PNG } });
    expect(res.status()).toBe(401);
    expect((await res.json()).items).toEqual([]);
  });

  test("rejects a forged bearer token", async ({ request }) => {
    const res = await request.post("/api/menu/parse", {
      data: { image: TINY_PNG },
      headers: { Authorization: "Bearer not-a-real-token" },
    });
    expect(res.status()).toBe(401);
  });
});
