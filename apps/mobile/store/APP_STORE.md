# App Store listing kit: Pulse NYC (iOS)

Draft copy and answers for App Store Connect. Items marked **[you]** need a decision or an account only you have.

## App information

| Field | Value |
|---|---|
| Name (30) | Pulse NYC |
| Subtitle (30) | High-protein meals near you |
| Bundle ID | app.pulsenyc.mobile |
| Primary category | Health & Fitness |
| Secondary category | Food & Drink |
| Age rating | 4+ (answer "None" to every content question) |
| Price | Free |
| Privacy policy URL | https://pulsenyc.app/privacy |
| Support URL | https://pulsenyc.app/methodology **[you]**: Apple wants a page with a way to contact you. The app's Send Feedback uses contact@pulsenyc.app; make sure that inbox works, and consider a short /support page. |
| Copyright | 2026 Pulse NYC **[you]**: use your legal name or LLC |

## Promotional text (170)

Hungry and on a budget? Pulse NYC finds cheap, high-protein, lower-calorie meals within a few minutes' walk, and tells you exactly what to order.

## Description

Eating well in New York shouldn't mean a $19 salad or a guessing game.

Pulse NYC looks at the restaurants, delis and bodegas within a short walk of you and picks the best order at each one: high in protein, sensible on calories, and usually under $15.

FIND IT
• Picks near you for breakfast, lunch, dinner, coffee or a snack
• Sort by protein, calories, price or distance
• Filter for high protein, under $15, quick or open now
• Health inspection grades and live open/closed status on every spot

KNOW WHAT TO ORDER
• Top picks at each place, with calories, protein and estimated price
• Ordering tips that save calories without losing the meal ("sauce on the side", "1/4 white meat + beans")
• See how each pick fits what's left in your day

TRACK IT
• Log a pick in one tap, or scan a barcode
• Calorie and protein rings for the day
• Works without an account; sign in to sync across devices

HELP YOUR NEIGHBORHOOD
• Snap a menu to verify a spot and keep the data honest
• Report closed places in a tap

Built for New York City, starting in Long Island City and expanding borough by borough. Nutrition values for many venues are estimates and are clearly marked "est."

Pulse NYC is a general wellness tool and is not medical advice.

## Keywords (100)

protein,macros,calorie,healthy,cheap eats,lunch,nyc,restaurant,diet,meal,nutrition,fiber,deli,queens

## What's new (first version)

First release. Find high-protein meals near you in NYC, see exactly what to order, and log it in one tap.

## Screenshots

`store/screenshots/` has four 1320×2868 images (the 6.9" iPhone size, which App Store Connect scales down for smaller phones):

1. `01-eat-smart.png`: High-protein meals, a short walk away
2. `02-what-to-order.png`: Know exactly what to order
3. `03-picks-near-you.png`: Picks for right now, anywhere in NYC
4. `04-log.png`: Log a meal in one tap

They were captured from the app's web build with real data from the Dec 5 2026 near-me API (Long Island City). The map on the Eat Smart screen is hidden because it doesn't render on web. **[you]**: once you have a TestFlight build, consider retaking them on a real phone.

## App privacy ("nutrition labels")

Tracking: **No**. The app doesn't track users across other companies' apps or websites.

Data types to declare (all **not** used for tracking):

| Data type | Linked to user? | Purpose | Why |
|---|---|---|---|
| Contact Info → Email Address | Yes | App Functionality | Optional account sign-up |
| Identifiers → User ID | Yes | App Functionality | Supabase account ID |
| Health & Fitness → Health | Yes | App Functionality | Synced food log, calorie and macro goals, height and weight. This is our reading of Apple's categories; "Other User Content" would also be defensible. |
| User Content → Photos or Videos | Yes | App Functionality | Menu photos for "Verify this spot" (linked only when signed in) |
| User Content → Other User Content | Yes | App Functionality | Closed-venue and data-error reports |
| Location → Precise Location | No | App Functionality | Ranking nearby venues. Not stored with the user, but sent off-device and partly cached by area, so declaring it is the safe choice. |

Not collected: financial info, contacts, browsing/search history, purchases, diagnostics (no crash SDK is configured), advertising data, device ID.

If a Sentry DSN or any analytics is added to the app later, add **Diagnostics → Crash Data** and update this table.

## App Review information

- Sign-in required: **No**. Every main feature works without an account.
- Demo account **[you]**: create one (for example `review@pulsenyc.app`) so the reviewer can test sync and **Profile → Delete Account**. Recreate it if a reviewer deletes it.
- Notes for the reviewer:
  > Pulse NYC finds affordable, high-protein meals near the user in New York City. If location is denied, or the reviewer is outside NYC, the app uses Long Island City, Queens so all features are still visible. The camera is used for barcode scanning (Log → Scan) and menu photos (any venue → Verify this spot). Account deletion: Profile → Delete Account.
- **[you]** Confirm the "outside NYC" fallback behaves as described on a device outside the city before submitting.

## Export compliance

Handled in `app.json` (`ios.config.usesNonExemptEncryption: false`): the app uses only standard HTTPS, so App Store Connect won't ask.

## Before you press Submit

- [ ] App record created in App Store Connect; `ascAppId` and `appleTeamId` filled in `eas.json`
- [ ] `SUPABASE_SERVICE_ROLE_KEY` set in Vercel production, and the web change from PR 2 deployed (Delete Account and the new privacy page depend on it)
- [ ] `privacy@pulsenyc.app` and `contact@pulsenyc.app` actually receive mail
- [ ] `eas build -p ios --profile production`, then `eas submit -p ios`
- [ ] TestFlight pass on a real iPhone: onboarding, Eat Smart, log, scan, verify, sign up, delete account
- [x] Workout UI hidden for v1 (`lib/features.ts`)
