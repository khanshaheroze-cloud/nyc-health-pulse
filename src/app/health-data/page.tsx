import type { Metadata } from "next";
import Link from "next/link";
import { SectionShell } from "@/components/SectionShell";
import { WeeklyChanges } from "@/components/WeeklyChanges";
import { NeighborhoodBar } from "@/components/overview/NeighborhoodBar";
import { HealthStatusChips } from "@/components/overview/HealthStatusChips";
import {
  fetchCovidByBorough,
  fetchRodentByBorough,
  fetchCriticalViolationsCount,
  fetchWaterQuality,
  fetchCitywideAirQuality,
  fetchAirNowAQI,
  fetchPollenForecast,
} from "@/lib/liveData";

// Live status strips moved here from the homepage (Dec 2026 refocus: the
// homepage is the meal finder; city health data is the secondary
// "Neighborhood health" area).
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Neighborhood Health — NYC Disease, Air & Inspection Data",
  description: "Explore NYC health data: COVID-19, flu surveillance, chronic disease, maternal health, overdose tracking, demographics, environment, and nutrition data.",
  alternates: { canonical: "/health-data" },
  openGraph: {
    title: "Neighborhood Health — NYC Disease, Air & Inspection Data",
    description: "Explore NYC health data: COVID-19, flu surveillance, chronic disease, maternal health, overdose tracking, demographics, environment, and nutrition data.",
    url: "/health-data",
  },
  twitter: {
    card: "summary_large_image",
    title: "Neighborhood Health — NYC Disease, Air & Inspection Data",
    description: "Explore NYC health data: COVID-19, flu surveillance, chronic disease, maternal health, overdose tracking, demographics, environment, and nutrition data.",
  },
};

const sections = [
  { href: "/covid", icon: "🦠", title: "COVID-19", desc: "Hospitalizations, cases by borough, wastewater surveillance" },
  { href: "/flu", icon: "🤒", title: "Flu / ILI", desc: "Influenza-like illness rates, seasonal trends, wastewater tracking" },
  { href: "/chronic-disease", icon: "💊", title: "Chronic Disease", desc: "Obesity, diabetes, asthma, hypertension, mental health by borough" },
  { href: "/maternal-health", icon: "🤰", title: "Maternal Health", desc: "Maternal mortality, C-section rates, infant mortality by race" },
  { href: "/overdose", icon: "⚠️", title: "Overdose & Lead", desc: "Overdose deaths, naloxone access, childhood lead poisoning" },
  { href: "/demographics", icon: "📊", title: "Demographics", desc: "Race, poverty, income, uninsured rates from Census ACS" },
  { href: "/environment", icon: "🐀", title: "Environment", desc: "Rodent activity, water quality, noise, beach water, Citi Bike" },
  { href: "/nutrition", icon: "🥗", title: "Nutrition", desc: "NHANES dietary data, sodium, sugar, fruit & vegetable intake" },
  { href: "/find-care", icon: "🩺", title: "Find Care", desc: "Clinics, hospitals, and crisis resources near you" },
  { href: "/safety", icon: "🚦", title: "Street Safety", desc: "Vision Zero crash data, trends, and contributing factors" },
];

export default async function HealthDataPage() {
  const [covidBorough, rodentData, critViolations, waterQuality, citywideAir, airNow, pollen] = await Promise.all([
    fetchCovidByBorough(),
    fetchRodentByBorough(),
    fetchCriticalViolationsCount(),
    fetchWaterQuality(),
    fetchCitywideAirQuality(),
    fetchAirNowAQI(),
    fetchPollenForecast(),
  ]);
  // Same AQI fallback chain as the homepage / AirQualityHero
  const canonicalAqi = airNow?.aqi ?? Math.round((citywideAir?.pm25 ?? 6.66) * 4.2);
  const canonicalAqiCategory = airNow?.category ?? (citywideAir ? (citywideAir.pm25 < 9 ? "Good" : citywideAir.pm25 < 12 ? "Moderate" : "Unhealthy") : "Good");
  const canonicalPollenLevel = pollen?.level ?? null;
  const totalHosp = covidBorough?.reduce((s, d) => s + d.hosp, 0) || 1763;

  let activeRate = 170;
  if (rodentData && rodentData.length > 0) {
    const rodentActive = rodentData.reduce((s, d) => s + d.active, 0);
    const rodentTotal  = rodentData.reduce((s, d) => s + d.total, 0);
    if (rodentTotal > 0) activeRate = Math.round((rodentActive / rodentTotal) * 1000);
  }

  const airLabel = canonicalAqiCategory;
  const covidLabel = totalHosp < 2000 ? "Low" : totalHosp < 3000 ? "Moderate" : "Elevated";
  const waterSafePct = waterQuality
    ? ((1 - waterQuality.coliformDetected / waterQuality.totalSamples) * 100).toFixed(1)
    : "99.9";


  return (
    <SectionShell
      icon="📋"
      title="Neighborhood health"
      description="NYC health data in one place — air quality, inspections, disease surveillance, chronic conditions, and demographics"
      accentColor="rgba(91,156,245,.12)"
    >
      <div className="mb-6 space-y-4">
        <NeighborhoodBar />
        <HealthStatusChips
          airLabel={airLabel}
          airAqi={canonicalAqi}
          covidLabel={covidLabel}
          totalHosp={totalHosp}
          iliRate={3.84}
          waterSafePct={waterSafePct}
          pollenLevel={canonicalPollenLevel}
          rodentActive={activeRate}
        />
        <WeeklyChanges
          totalHosp={totalHosp}
          iliRate={3.84}
          rodentActive={activeRate}
          airAqi={canonicalAqi}
          airLabel={airLabel}
          critViolations={critViolations}
          pollenLevel={canonicalPollenLevel}
          lastUpdated={new Date().toISOString()}
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {sections.map(({ href, icon, title, desc }) => (
          <Link
            key={href}
            href={href}
            className="bg-surface border border-border rounded-xl p-4 hover:border-hp-blue/30 hover:shadow-sm transition-all group"
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="text-lg">{icon}</span>
              <h3 className="text-[13px] font-bold text-text group-hover:text-hp-blue transition-colors">{title}</h3>
            </div>
            <p className="text-[11px] text-dim leading-relaxed">{desc}</p>
          </Link>
        ))}
      </div>
    </SectionShell>
  );
}
