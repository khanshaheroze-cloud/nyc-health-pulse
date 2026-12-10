"use client";

import { TIER_NAMES, TIER_SYMBOLS, type TierCap } from "@/lib/menuFilters";

export type ChipId = "high-protein" | "lighter" | "quick" | "open-now";

// Dec 2026 filter rebuild: "Under $15" is replaced by the "Up to $…$$$$"
// price control below, where each tier is relative to the kind of food (a
// $6 latte and a $14 bowl are both "typical" for what they are). High
// protein is now a real filter you can turn off, and Lighter is new.
const CHIPS: { id: ChipId; emoji: string; label: string; title: string }[] = [
  { id: "high-protein", emoji: "🥩", label: "High protein", title: "25g+ protein at lunch and dinner, 20g+ at breakfast" },
  { id: "lighter", emoji: "🥗", label: "Lighter", title: "Up to 700 cal (500 at breakfast), moderate fat, sodium and sugar" },
  { id: "quick", emoji: "⚡", label: "Quick (under 5 min)", title: "Within a 5-minute walk" },
];

// "Open now" graduates from metric to chip only when the current result set's
// hours coverage clears the bar (Round 7 — Google hours lifted coverage past
// the chain-only ceiling). It filters to KNOWN-open venues: unknown hours are
// excluded while the chip is active — we never claim open without data.
const OPEN_NOW_CHIP = { id: "open-now" as ChipId, emoji: "🕐", label: "Open now", title: "Only places we know are open" };

const TIERS: TierCap[] = [1, 2, 3, 4];

interface QuickFilterChipsProps {
  active: Set<ChipId>;
  onToggle: (id: ChipId) => void;
  /** Highest price tier that ranks (4 = any price) */
  maxTier: TierCap;
  onMaxTierChange: (tier: TierCap) => void;
  /** Show the "Open now" chip — gated on ≥80% hours coverage upstream */
  showOpenNow?: boolean;
}

export function QuickFilterChips({ active, onToggle, maxTier, onMaxTierChange, showOpenNow = false }: QuickFilterChipsProps) {
  const chips = showOpenNow ? [...CHIPS, OPEN_NOW_CHIP] : CHIPS;
  return (
    <div className="flex flex-col items-center gap-2.5 mt-5 px-4">
      <div className="flex flex-wrap justify-center gap-2">
        {chips.map((chip) => {
          const isActive = active.has(chip.id);
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => onToggle(chip.id)}
              title={chip.title}
              className={`px-3.5 py-2 rounded-full text-[13px] border transition-colors cursor-pointer ${
                isActive
                  ? "bg-[#1A1A1A] text-white border-[#1A1A1A]"
                  : "bg-white text-[#1A1A1A] border-[#E6E5DE] hover:border-[#C8C8C0]"
              }`}
              aria-pressed={isActive}
            >
              {chip.emoji} {chip.label}
            </button>
          );
        })}
      </div>
      {/* Price cap: one choice, so the buttons act as a segmented control.
          Each button's accessible name is "Up to $$" etc. */}
      <div
        role="group"
        aria-label="Price, compared with what that kind of food usually costs in NYC"
        data-testid="price-cap"
        className="inline-flex items-center gap-1.5 text-[12px] text-[#6B716B]"
      >
        <span className="mr-1">Up to</span>
        <div className="inline-flex rounded-full border border-[#E6E5DE] bg-white p-0.5">
          {TIERS.map((t) => {
            const isActive = maxTier === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => onMaxTierChange(t)}
                aria-pressed={isActive}
                aria-label={`Up to ${TIER_SYMBOLS[t]}`}
                title={t === 4 ? "Any price" : `Up to ${TIER_NAMES[t].toLowerCase()} for that kind of food`}
                className={`px-3 py-1 rounded-full text-[13px] tabular-nums transition-colors cursor-pointer ${
                  isActive ? "bg-[#1A1A1A] text-white" : "text-[#1A1A1A] hover:bg-[#F0EFE8]"
                }`}
              >
                {TIER_SYMBOLS[t]}
              </button>
            );
          })}
        </div>
        <span className="ml-1 hidden sm:inline">{maxTier === 4 ? "any price" : TIER_NAMES[maxTier].toLowerCase()}</span>
      </div>
    </div>
  );
}
