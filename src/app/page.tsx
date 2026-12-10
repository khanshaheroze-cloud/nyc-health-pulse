import type { Metadata } from "next";
import { Suspense } from "react";
import { WedgeSection } from "@/components/wedge/WedgeSection";
import { EnvironmentBackdrop } from "@/components/wedge/EnvironmentBackdrop";
import { BentoGrid } from "@/components/wedge/BentoGrid";
import { AlertBanner } from "@/components/AlertBanner";
import {
  fetchCitywideAirQuality,
  fetchAirNowAQI,
  fetchPollenForecast,
  fetchWeatherUV,
  fetchGradedRestaurantCount,
} from "@/lib/liveData";
import { CHAINS } from "@/lib/restaurantData";
import { getVerifiedVenues, getMenuVerifiedVenues } from "@/lib/verifiedVenues";

// Explicit ISR window (must be a literal — Next 16 validation). Round 5: the
// live homepage served a pre-round-4 prerender long after the deploy — with no
// page-level revalidate the prerender could persist across deploys. An hourly
// window guarantees a stale prerender heals itself; the post-deploy smoke
// check (scripts/postdeploy-smoke.mjs, run by `pnpm deploy:prod`) fails the
// deploy loudly if the live HTML still shows a hand-typed proof line.
export const revalidate = 3600;

const WEDGE_TITLE = "PulseNYC — Healthy, high-protein food near you, right now";
const WEDGE_DESCRIPTION =
  "The 5 best macro-friendly meals within a 10-minute walk, at the price you pick — with exactly what to order. Live DOHMH grades, real macros, and subway-stop-aware search across NYC.";

export const metadata: Metadata = {
  title: WEDGE_TITLE,
  description: WEDGE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { title: WEDGE_TITLE, description: WEDGE_DESCRIPTION, url: "/" },
  twitter: { card: "summary_large_image", title: WEDGE_TITLE, description: WEDGE_DESCRIPTION },
};

export default async function OverviewPage() {
  // Dec 2026 refocus: the homepage is the meal finder. The COVID / rodent /
  // water / violations fetches fed the "What's Happening" + health-status
  // strips, which moved to /health-data ("Neighborhood health"). Only the
  // inputs the alert banner and bento tiles need are fetched here.
  const [citywideAir, airNow, pollen, weather, gradedCount] = await Promise.all([
    fetchCitywideAirQuality(),
    fetchAirNowAQI(),
    fetchPollenForecast(),
    fetchWeatherUV(),
    fetchGradedRestaurantCount(),
  ]);

  // Proof-line numbers derive from data, never hand-typed (July 5 audit, P7)
  const proofStats = {
    chains: CHAINS.length,
    licVerified: getMenuVerifiedVenues().length,
    licCurated: getVerifiedVenues().length,
    rated: gradedCount, // null → WedgeSection falls back to the last known floor
  };

  // ── Canonical weather/AQI source — single truth for all homepage components ──
  // Fallback chain MUST mirror /air-quality's AirQualityHero (AirNow, else
  // NYCCAS pm2.5 * 4.2, else the static seed) — the homepage previously fell
  // back to a hardcoded 42 while /air-quality estimated ~26 from NYCCAS,
  // which was the recurring May–June AQI drift between the two surfaces.
  const canonicalAqi = airNow?.aqi ?? Math.round((citywideAir?.pm25 ?? 6.66) * 4.2);
  const canonicalAqiCategory = airNow?.category ?? (citywideAir ? (citywideAir.pm25 < 9 ? "Good" : citywideAir.pm25 < 12 ? "Moderate" : "Unhealthy") : "Good");
  const canonicalTempF = weather?.tempF ?? null;
  const canonicalUV = weather?.uvIndex ?? null;
  const canonicalPollenLevel = pollen?.level ?? null;

  return (
    <div className="relative space-y-0">
      <EnvironmentBackdrop weatherLabel={weather?.weatherLabel ?? null} />
      <div className="relative z-[1]">
      {/* Emergency alert banner */}
      <AlertBanner aqi={canonicalAqi} />

      {/* ── WEDGE: Hero + Search + Chips + Results + Waitlist ── */}
      <Suspense>
        <WedgeSection proofStats={proofStats} />
      </Suspense>

      {/* ── BENTO GRID: The rest of PulseNYC ── */}
      <BentoGrid
        aqi={canonicalAqi}
        aqiCategory={canonicalAqiCategory}
        tempF={canonicalTempF}
        uvIndex={canonicalUV}
        pollenLevel={canonicalPollenLevel}
      />

      </div>
    </div>
  );
}
