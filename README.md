# Aisle Be Quick (Firefox MV3 Extension)

A fast, Shadow DOM-isolated grocery shopping overlay for `www.tesco.com` that runs inside your authenticated Tesco browser session.

> **Disclaimer:** Aisle Be Quick is an independent, unofficial extension and is not affiliated with, endorsed by, or sponsored by Tesco PLC.

## Features
- **Fast Search & Dense View**: Instant local filtering with automatic Stale-While-Revalidate (SWR) live Tesco search, unit-price sorting (`£/kg`, `p/100ml`, etc.), Clubcard deal filtering, **Hide Sponsored** and sticky **Hide Marketplace** toggles, and compact Table / Grid views.
- **Switch & Save & Find Cheaper**: Flags non-cheapest items (`💸 Cheaper alt`) across Search, Lists, and Quick Trolley using per-unit and Clubcard pricing; includes 1-click **🔍 Cheaper** search (with automatic brand-stripping and query broadening), **🔍 Check Live Deals** scans, and pre-checkout swap prompts.
- **Instant Cached Favourites / Usuals**: Local IndexedDB cache with multi-token filtering and automatic background sync (`GetFavourites` + purchase dates).
- **Managed Shopping Lists, Flexible Items & Auto-Usuals**: Recurring checklists with completion progress, aisle grouping, **Flexible (Brand-Agnostic)** list items that auto-pick the cheapest match each week, inline quick-add search, plain-text list import, Tesco custom list import, and 1-click **Auto-Build Usuals**.
- **Quick Trolley Sidebar & "Did You Forget?" Prompts**: Compact item thumbnails, exact Clubcard savings, overdue/missing suggestions in the sidebar and before Checkout, and native handoff for **Book Slot** and **Checkout**.
- **Price History, Notes & Hide Unwanted**: Price change tracking with SVG sparklines, personal per-item notes, and persistent item hiding.
- **Live Network Tap & Calibration Inspector**: Learns `xapi.tesco.com` GraphQL endpoints as you browse, with 1-click Trolley Calibration, hot re-injection on extension reload, JSON backup export/import, and redacted diagnostics export.

## Privacy
- All product caches, price history, notes, lists, and calibration metadata are stored locally in your browser's IndexedDB (`www.tesco.com` origin).
- Requests only talk directly to `www.tesco.com` and `xapi.tesco.com` using your active logged-in browser session. There are no external servers, telemetry, or analytics.

## Build & Load in Firefox

1. Install dependencies and build into `dist/`:
   ```powershell
   npm install
   npm run build
   ```
2. Open Firefox and navigate to:
   `about:debugging#/runtime/this-firefox`
3. Click **Load Temporary Add-on...**
4. Select `dist/manifest.json`.
5. Open `https://www.tesco.com/groceries/en-GB` (logged in as usual), then click the **⚡ Aisle Be Quick** pill in the bottom-right corner, click the toolbar icon, or press **`Alt+T`**.

## First-Time Trolley Calibration

Search and Favourites work immediately via SSR HTML fallback even before any API call is captured. To enable adding/updating trolley quantities directly from Aisle Be Quick:
1. If you see **Needs Calibration** in the Quick Trolley sidebar, click **⚡ Calibrate Live Trolley (1 Click)** (or go to the **Inspector** tab and click **Calibrate on Native Tesco**).
2. On the underlying Tesco page, click **Add** or **`+` / `−`** on any single item once.
3. The network tap captures the live basket mutation endpoint automatically and re-opens Aisle Be Quick. Your calibration is saved in IndexedDB across reloads.

## Keyboard Shortcuts

- `Alt+T` — Open / close Aisle Be Quick
- `/` — Focus the search bar
- `1`–`5` — Switch tabs (`Search`, `Favourites`, `Lists`, `Prices & Notes`, `Inspector`)
- `j` / `↓` and `k` / `↑` — Move row selection
- `+` / `=` and `-` — Increment / decrement selected item quantity
- `Enter` — Expand / collapse price history sparkline & notes for selected item
- `Escape` — Clear search / close modal / close overlay

## Development & Verification

```powershell
npm run typecheck
npm test
npm run build
```

## License

MIT — see [LICENSE](LICENSE).
