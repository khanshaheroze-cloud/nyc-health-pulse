import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/api/requestUser";
import { rateLimit, type RateLimitRule } from "@/lib/api/rateLimit";

export const dynamic = "force-dynamic";

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

// Each call is a paid Claude vision request, so it requires a signed-in user
// and is capped per user. Real use is a handful of menu scans per meal.
const RATE_LIMITS: RateLimitRule[] = [
  { name: "menu-parse:10m", windowSeconds: 10 * 60, max: 5 },
  { name: "menu-parse:day", windowSeconds: 24 * 60 * 60, max: 30 },
];

// Base64 is ~4/3 the raw size; this keeps images under Claude's 5 MB limit.
const MAX_IMAGE_BASE64_CHARS = 6_500_000;

const SYSTEM_PROMPT = `You are a nutrition expert analyzing a restaurant menu photo. Extract individual menu items and estimate their macronutrients.

Return ONLY valid JSON — no markdown, no explanation. Format:
{"items":[{"name":"Item Name","calories":500,"protein":30,"carbs":45,"fat":20,"fiber":5}]}

Rules:
- Extract up to 15 items visible in the photo
- Estimate calories, protein (g), carbs (g), fat (g), fiber (g) based on typical restaurant portions
- If a dish name is partially visible or unclear, skip it
- Use realistic NYC restaurant portion sizes
- If the image is not a menu, return {"items":[],"error":"Not a menu"}`;

export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { error: "Sign in to scan menus", items: [] },
      { status: 401 },
    );
  }

  if (!ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY not configured", items: [] },
      { status: 503 },
    );
  }

  const limit = await rateLimit(user.id, RATE_LIMITS);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many menu scans. Try again later.", items: [] },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  try {
    const body = await req.json();
    const { image } = body;

    if (!image || typeof image !== "string") {
      return NextResponse.json({ error: "base64 image required", items: [] }, { status: 400 });
    }
    if (image.length > MAX_IMAGE_BASE64_CHARS) {
      return NextResponse.json({ error: "Image too large", items: [] }, { status: 413 });
    }

    const mediaType = image.startsWith("/9j/") ? "image/jpeg" : "image/png";

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: mediaType, data: image },
              },
              {
                type: "text",
                text: "Extract the menu items visible in this photo and estimate macronutrients for each. Return JSON only.",
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.error("Anthropic API error:", res.status, errBody);
      return NextResponse.json(
        { error: "Menu parsing failed", items: [] },
        { status: 502 },
      );
    }

    const data = await res.json();
    const text = data.content?.[0]?.text || "{}";

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ items: [], error: "Could not parse response" });
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const items = (parsed.items || []).map((item: Record<string, unknown>) => ({
      name: String(item.name || "Unknown"),
      calories: Number(item.calories) || 0,
      protein: Number(item.protein) || 0,
      carbs: Number(item.carbs) || 0,
      fat: Number(item.fat) || 0,
      fiber: Number(item.fiber) || 0,
    }));

    return NextResponse.json({ items });
  } catch (err) {
    console.error("menu/parse error:", err);
    return NextResponse.json({ error: "Internal error", items: [] }, { status: 500 });
  }
}
