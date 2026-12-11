"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, useMap, useMapEvents } from "react-leaflet";
import { BaseTiles } from "@/components/map/BaseTiles";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { ResultSpot } from "./LiveResultsStrip";
import { openDirections } from "@/lib/openDirections";
import { trackEvent } from "@/lib/analytics";

/* The ONE map (Dec 2026 unfreeze). Tap a pin → quick card with what to order
 * → "Full menu & picks" opens the SpotModal, "Open in Maps" hands off to the
 * person's own map app. Rules that fix the old snap-back bug:
 *   - the map re-fits ONLY when the set of results (or the origin) changes —
 *     never on selection or re-render;
 *   - marker icons are memoized, so re-renders don't rebuild markers;
 *   - selection lives here and never triggers a refetch upstream. */

export type MapPinKind = "ranked" | "splurge" | "guidance" | "closed";

export interface MapPin {
  spot: ResultSpot;
  kind: MapPinKind;
  /** 1-based rank for `ranked` pins */
  rank?: number;
}

const GREEN = "#2F8F4D";

function pinHtml(kind: MapPinKind, rank: number | undefined, selected: boolean): string {
  const ring = selected ? "box-shadow:0 0 0 3px rgba(47,143,77,0.35),0 3px 10px rgba(0,0,0,0.3);transform:scale(1.18);" : "box-shadow:0 2px 6px rgba(0,0,0,0.25);";
  const base = "display:flex;align-items:center;justify-content:center;border:2px solid white;font-weight:700;color:white;transition:transform .12s ease;";
  switch (kind) {
    case "ranked":
      return `<div style="${base}${ring}width:28px;height:28px;border-radius:14px;background:${selected ? GREEN : "#1A1A1A"};font-size:13px;">${rank ?? ""}</div>`;
    case "splurge":
      return `<div style="${base}${ring}width:24px;height:24px;border-radius:12px;background:${selected ? GREEN : "#8A6A1C"};font-size:12px;">$</div>`;
    case "guidance":
      return `<div style="${base}${ring}width:20px;height:20px;border-radius:10px;background:${selected ? GREEN : "#6B8F78"};font-size:11px;">i</div>`;
    case "closed":
    default:
      return `<div style="${base}${ring}width:16px;height:16px;border-radius:8px;background:#B8B4AC;opacity:${selected ? 1 : 0.65};"></div>`;
  }
}

const iconCache = new Map<string, L.DivIcon>();
/** `count` > 1 = several venues at one address (food halls: Grand Central,
 *  Chelsea Market…) — one pin with a "+n" badge instead of a stack where only
 *  the top pin is tappable. */
function pinIcon(kind: MapPinKind, rank: number | undefined, selected: boolean, count = 1): L.DivIcon {
  const key = `${kind}:${rank ?? ""}:${selected ? 1 : 0}:${count}`;
  let icon = iconCache.get(key);
  if (!icon) {
    const size = kind === "ranked" ? 28 : kind === "splurge" ? 24 : kind === "guidance" ? 20 : 16;
    const badge = count > 1
      ? `<span style="position:absolute;top:-7px;right:-11px;min-width:18px;height:16px;padding:0 4px;border-radius:8px;background:${GREEN};color:white;font:700 10px/16px system-ui,sans-serif;text-align:center;border:1.5px solid white;">+${count - 1}</span>`
      : "";
    icon = L.divIcon({ html: `<div style="position:relative;">${pinHtml(kind, rank, selected)}${badge}</div>`, className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
    iconCache.set(key, icon);
  }
  return icon;
}

const youAreHereIcon = L.divIcon({
  html: `<div style="width:16px;height:16px;border-radius:50%;background:#2A6BC9;border:3px solid white;box-shadow:0 0 0 5px rgba(42,107,201,0.22);" class="map-pulse"></div>`,
  className: "",
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

/** Fit to origin + pins ONLY when the result set itself changes. */
function FitOnResults({ center, pins }: { center: { lat: number; lng: number }; pins: MapPin[] }) {
  const map = useMap();
  const lastKey = useRef("");
  const key = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}|${pins.map(p => p.spot.id).sort().join(",")}`;
  useEffect(() => {
    if (key === lastKey.current) return;
    lastKey.current = key;
    const pts: [number, number][] = [[center.lat, center.lng]];
    for (const p of pins) if (p.spot.lat && p.spot.lng && p.kind !== "closed") pts.push([p.spot.lat, p.spot.lng]);
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 17 });
    else map.setView([center.lat, center.lng], 16);
  }, [key, center, pins, map]);
  return null;
}

/** Keep the selected pin visible above the quick card — pans, never zooms. */
function KeepSelectedVisible({ pin, cardRef }: { pin: MapPin | null; cardRef: React.RefObject<HTMLDivElement | null> }) {
  const map = useMap();
  useEffect(() => {
    if (!pin?.spot.lat || !pin.spot.lng) return;
    const cardHeight = cardRef.current?.offsetHeight ?? 0;
    map.panInside([pin.spot.lat, pin.spot.lng], { paddingTopLeft: [30, 30], paddingBottomRight: [30, cardHeight + 24] });
  }, [pin, cardRef, map]);
  return null;
}

function ClearOnMapClick({ onClear }: { onClear: () => void }) {
  useMapEvents({ click: onClear });
  return null;
}

interface LocalMapProps {
  center: { lat: number; lng: number };
  pins: MapPin[];
  isDefault: boolean;
  /** Opens the full menu / picks modal for this venue id */
  onOpenDetails: (id: string) => void;
}

export function LocalMap({ center, pins, isDefault, onOpenDetails }: LocalMapProps) {
  // Selection is tagged with the result set it was made in, so a new result
  // set clears a stale selection without an effect.
  const idsKey = pins.map(p => p.spot.id).join(",");
  // id = a venue id, or a group key ("g:lat,lng") for a multi-venue address
  const [selection, setSelection] = useState<{ id: string; idsKey: string } | null>(null);
  const selectedId = selection && selection.idsKey === idsKey ? selection.id : null;
  const setSelectedId = (id: string | null) => setSelection(id ? { id, idsKey } : null);
  const cardRef = useRef<HTMLDivElement>(null);

  // Venues at the same address (~10m) share one pin. Pins arrive in priority
  // order (ranked first), so each group's lead is its best venue.
  const groups = useMemo(() => {
    const byKey = new Map<string, MapPin[]>();
    for (const p of pins) {
      if (!p.spot.lat || !p.spot.lng) continue;
      const key = `g:${p.spot.lat.toFixed(4)},${p.spot.lng.toFixed(4)}`;
      const g = byKey.get(key);
      if (g) g.push(p); else byKey.set(key, [p]);
    }
    return [...byKey.entries()].map(([key, members]) => ({ key, members, lead: members[0] }));
  }, [pins]);

  const selectedGroup = useMemo(() => groups.find(g => g.key === selectedId) ?? null, [groups, selectedId]);
  const selected = useMemo(() => pins.find(p => p.spot.id === selectedId) ?? null, [pins, selectedId]);
  const groupOfSelected = useMemo(
    () => (selected ? groups.find(g => g.members.includes(selected)) ?? null : null),
    [groups, selected],
  );
  const focusPin = selected ?? selectedGroup?.lead ?? null;

  const selectGroup = (g: { key: string; members: MapPin[]; lead: MapPin }) => {
    setSelectedId(g.members.length > 1 ? g.key : g.lead.spot.id);
    trackEvent("map_pin_click", { meta: { venue: g.lead.spot.name, kind: g.lead.kind, count: g.members.length } });
  };

  const rankedCount = pins.filter(p => p.kind === "ranked").length;

  return (
    <div id="map" className="bg-white border border-[#E6E5DE] rounded-[18px] overflow-hidden scroll-mt-20">
      <div className="px-4 py-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] tracking-[1px] uppercase text-[#6B716B] font-semibold">
          📍 Within a 10-min walk
        </span>
        <span className="text-[11px] text-[#6B716B]">
          {rankedCount > 0 ? `${rankedCount} top picks · tap a pin` : "Tap a pin"}
        </span>
      </div>
      {isDefault && (
        <p className="px-4 pb-1.5 text-[11px] text-[#6B716B] italic">
          Showing near Long Island City — set your location above for spots near you.
        </p>
      )}

      <div className="relative h-[360px] min-[1100px]:h-[460px]">
        <MapContainer
          center={[center.lat, center.lng]}
          zoom={16}
          style={{ width: "100%", height: "100%" }}
          // Wheel over the map scrolls the PAGE (July 5 audit); pinch,
          // double-click and the +/- control still zoom.
          scrollWheelZoom={false}
        >
          {/* Dec 2026: CARTO's keyless basemap now serves "API KEY REQUIRED"
              watermark tiles — the live map had no streets. Mapbox raster
              tiles on the existing public token; OSM only as a fallback. */}
          <BaseTiles variant="light" />
          <FitOnResults center={center} pins={pins} />
          <KeepSelectedVisible pin={focusPin} cardRef={cardRef} />
          <ClearOnMapClick onClear={() => setSelectedId(null)} />

          <Marker position={[center.lat, center.lng]} icon={youAreHereIcon} interactive={false} />

          {groups.map(g => {
            const { lead } = g;
            const isSel = selectedGroup?.key === g.key || (!!selected && g.members.includes(selected));
            return (
              <Marker
                key={g.key}
                position={[lead.spot.lat!, lead.spot.lng!]}
                icon={pinIcon(lead.kind, lead.rank, isSel, g.members.length)}
                zIndexOffset={isSel ? 1000 : lead.kind === "ranked" ? 500 : 0}
                keyboard
                title={g.members.length > 1 ? `${g.members.length} spots here: ${g.members.map(m => m.spot.name).join(", ")}` : lead.spot.name}
                eventHandlers={{ click: () => selectGroup(g) }}
              />
            );
          })}
        </MapContainer>

        {(selected || selectedGroup) && (
          <div
            ref={cardRef}
            className="absolute left-2 right-2 bottom-2 z-[1000] bg-white rounded-2xl shadow-[0_8px_28px_rgba(0,0,0,0.18)] border border-[#E6E5DE] p-3.5 max-h-[calc(100%-16px)] overflow-y-auto"
            role="dialog"
            aria-label={selected ? `${selected.spot.name} — what to order` : `${selectedGroup!.members.length} spots at this address`}
          >
            {selected ? (
              <QuickCard
                pin={selected}
                onBack={groupOfSelected && groupOfSelected.members.length > 1 ? () => setSelectedId(groupOfSelected.key) : undefined}
                onClose={() => setSelectedId(null)}
                onOpenDetails={() => {
                  trackEvent("map_card_details", { meta: { venue: selected.spot.name } });
                  onOpenDetails(selected.spot.id);
                }}
              />
            ) : (
              <GroupCard members={selectedGroup!.members} onPick={id => setSelectedId(id)} onClose={() => setSelectedId(null)} />
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-2 flex items-center gap-3 text-[11px] text-[#6B716B]">
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-full bg-[#1A1A1A]" /> Top picks</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-full bg-[#8A6A1C]" /> Above your price</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-full bg-[#6B8F78]" /> Ordering tips</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-full bg-[#B8B4AC]" /> Closed</span>
      </div>

      <ul className="sr-only" aria-label="Spots on the map">
        {pins.map(p => (
          <li key={p.spot.id}>{p.rank ? `${p.rank}. ` : ""}{p.spot.name} — {p.spot.walkMinutes} min walk{p.spot.topPickName ? `, try ${p.spot.topPickName}` : ""}. {p.spot.address}</li>
        ))}
      </ul>
    </div>
  );
}

function GroupCard({ members, onPick, onClose }: { members: MapPin[]; onPick: (id: string) => void; onClose: () => void }) {
  const address = members[0].spot.address;
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight">{members.length} spots at this address</p>
          {address && <p className="text-[12px] text-[#6B716B] mt-0.5 truncate">{address}</p>}
        </div>
        <button onClick={onClose} aria-label="Close" className="shrink-0 -mt-1 -mr-1 w-8 h-8 rounded-full text-[#6B716B] hover:bg-[#F2F1EC] text-[18px] leading-none">×</button>
      </div>
      <ul className="mt-2 divide-y divide-[#EFEEE8]">
        {members.map(m => (
          <li key={m.spot.id}>
            <button
              onClick={() => onPick(m.spot.id)}
              className="w-full text-left py-2 flex items-center justify-between gap-3 hover:bg-[#F7F6F1] rounded-lg px-1"
            >
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-[#1A1A1A] truncate">
                  {m.rank ? <span className="text-[#2F8F4D]">#{m.rank} </span> : null}{m.spot.name}
                </span>
                <span className="block text-[12px] text-[#6B716B] truncate">
                  {m.spot.topPickName ? `⭐ ${m.spot.topPickName} · ${m.spot.topPickProtein}g protein` : m.kind === "closed" ? (m.spot.livenessLabel || "Closed now") : "Ordering tips"}
                </span>
              </span>
              <span className="shrink-0 text-[#8A8F8A] text-[16px]">›</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function QuickCard({ pin, onBack, onClose, onOpenDetails }: { pin: MapPin; onBack?: () => void; onClose: () => void; onOpenDetails: () => void }) {
  const s = pin.spot;
  const picks = (s.topPicks ?? []).slice(0, 3);
  const isPlaces = s.source === "places";
  const warning = s.livenessLabel || (pin.kind === "closed" ? s.hoursChip?.label ?? "Closed now" : null);

  return (
    <div>
      {onBack && (
        <button onClick={onBack} className="text-[12px] text-[#2A6BC9] font-medium mb-1 hover:underline">‹ All spots at this address</button>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight truncate">
            {pin.rank ? <span className="text-[#2F8F4D]">#{pin.rank} </span> : null}{s.name}
          </p>
          <p className="text-[12px] text-[#6B716B] mt-0.5 truncate">
            {s.categoryChip ? `${s.categoryChip.icon} ${s.categoryChip.label}` : s.category}
            {" · "}{s.walkMinutes} min walk
            {isPlaces ? " · NYS retail food store" : s.grade && /^[ABC]$/.test(s.grade) ? ` · Grade ${s.grade}` : ""}
            {s.hoursChip && !warning ? ` · ${s.hoursChip.label}` : ""}
          </p>
        </div>
        <button onClick={onClose} aria-label="Close" className="shrink-0 -mt-1 -mr-1 w-8 h-8 rounded-full text-[#6B716B] hover:bg-[#F2F1EC] text-[18px] leading-none">×</button>
      </div>

      {warning && <p className="mt-1.5 text-[12px] font-semibold text-[#B0503F]">{warning}</p>}

      {picks.length > 0 ? (
        <ul className="mt-2.5 space-y-1.5">
          {picks.map((p, i) => (
            <li key={p.name} className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="text-[#1A1A1A] min-w-0 truncate">{i === 0 ? "⭐ " : ""}{p.name}</span>
              <span className="shrink-0 text-[12px] text-[#6B716B]">
                <span className="text-[#2F8F4D] font-semibold">{p.protein}g</span> protein · {s.isGeneric ? "~" : ""}{p.calories} cal
              </span>
            </li>
          ))}
        </ul>
      ) : s.orderingTip ? (
        <p className="mt-2.5 text-[13px] text-[#1A1A1A]">💡 {s.orderingTip}</p>
      ) : null}

      {picks.length > 0 && s.isGeneric && (
        <p className="mt-1.5 text-[10.5px] text-[#8A8F8A]">Estimated for this type of spot (±15%) — not this venue&apos;s posted menu.</p>
      )}

      <div className="mt-3 flex gap-2">
        <button
          onClick={onOpenDetails}
          className="flex-1 h-10 rounded-xl bg-[#1A1A1A] text-white text-[13px] font-semibold hover:bg-[#333]"
        >
          Full menu &amp; picks
        </button>
        <button
          onClick={() => {
            trackEvent("directions_click", { meta: { venue: s.name, from: "map_card" } });
            openDirections({ lat: s.lat, lng: s.lng, address: s.address, name: s.name, placeId: s.placeId });
          }}
          className="flex-1 h-10 rounded-xl border border-[#D9D8D0] text-[#1A1A1A] text-[13px] font-semibold hover:bg-[#F7F6F1]"
        >
          Open in Maps ↗
        </button>
      </div>
    </div>
  );
}
