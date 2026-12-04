# Tesco Fast Shim (Firefox MV3 Extension)

A lightweight, Shadow DOM-isolated shopping overlay for `www.tesco.com` that runs inside your existing authenticated Tesco browser session.

## Features
- **Fast Search & Dense View**: Instant local filtering over cached products + live Tesco search (GraphQL replay with HTML SSR fallback), unit-price sorting (`£/kg`, `p/100ml`, etc.), hide sponsored listings, Clubcard deal filtering, and compact Table / Grid views.
- **Instant Cached Favourites / Usuals**: Local IndexedDB cache with zero-latency multi-token filtering and 1-click **Sync Favourites**.
- **Custom Shopping Lists & Reusable Weekly Templates**: Save your current trolley as a template, adjust quantities, and **Top-up Trolley** or **Add All to Trolley** with rate-paced coalescing.
- **Quick Trolley Sidebar & Keyboard Shortcuts**: Persistent trolley drawer with Clubcard savings calculation and 1-click native handoff for **Book Slot** and **Checkout**.
- **Price History, Notes & Hide Unwanted**: Automatic price change tracking with SVG sparklines, personal per-item notes, and persistent item hiding.
- **Live Network Tap & Calibration Inspector**: Learns Tesco's internal API calls automatically as you browse, with 1-click Trolley Calibration and redacted diagnostics export.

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
5. Open `https://www.tesco.com/groceries/en-GB` (logged in as usual), then click the **⚡ Fast Shim** pill in the bottom-right corner, click the toolbar icon, or press **`Alt+T`**.

## First-Time Trolley Calibration

Search and Favourites work immediately via SSR HTML fallback even before any API call is captured. To enable adding/updating trolley quantities directly from the shim:
1. If you see **Needs Calibration** in the Quick Trolley sidebar, click **⚡ Calibrate Live Trolley (1 Click)** (or go to the **Inspector** tab and click **Calibrate on Native Tesco**).
2. On the underlying Tesco page, click **Add** or **`+` / `−`** on any single item once.
3. The network tap captures the live basket mutation endpoint automatically and re-opens the Fast Shim. Your calibration is saved in IndexedDB across reloads.

## Keyboard Shortcuts

- `Alt+T` — Open / close the Fast Shim overlay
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
