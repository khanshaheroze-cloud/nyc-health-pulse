"use client";

import { useEffect } from "react";
import { TileLayer, useMap } from "react-leaflet";

// Shared basemap for every Leaflet map (Dec 2026). CARTO's keyless basemaps
// started serving "API KEY REQUIRED" watermark tiles, which left every map on
// the site without streets. Mapbox raster tiles on the existing public token;
// OpenStreetMap only as a no-token fallback.
const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

const MAPBOX_ATTR =
  '© <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noopener">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

export function BaseTiles({ variant = "light" }: { variant?: "light" | "streets" }) {
  const style = variant === "streets" ? "streets-v12" : "light-v11";
  return (
    <>
      {MAPBOX_TOKEN ? (
        <TileLayer
          url={`https://api.mapbox.com/styles/v1/mapbox/${style}/tiles/512/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`}
          tileSize={512}
          zoomOffset={-1}
          maxZoom={19}
          attribution={MAPBOX_ATTR}
        />
      ) : (
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} attribution={OSM_ATTR} />
      )}
      <AttributionPrefixOff />
    </>
  );
}

/** Drop Leaflet's own "Leaflet" prefix; keep the required tile attribution. */
function AttributionPrefixOff() {
  const map = useMap();
  useEffect(() => { map.attributionControl?.setPrefix(false); }, [map]);
  return null;
}
