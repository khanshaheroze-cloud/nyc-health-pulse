import { redirect } from "next/navigation";

// Dec 2026 unfreeze: ONE map. /eat-smart used to run its own Mapbox map on the
// legacy /api/nearby-food pipeline (up to 100 pins, snap-back-on-click bug).
// Everything now lives on the homepage map, which uses the ranked near-me API.
export default function EatSmartRedirect() {
  redirect("/#map");
}
