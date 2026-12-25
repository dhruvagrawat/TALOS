# Changelog

Notable changes to TALOS. Newest first. Dates are UTC.

## Unreleased (upgrade/talos)

### Tests
- **`npm run check:site`** checks the built website.
  - Always: one `<h1>` per page, a title, a meta description and a canonical link; alt text on images; no inline scripts; internal links that resolve.
  - With Playwright installed: also loads every page at 1440 and 390 px and checks for console errors, sideways scrolling and hydration.
- Core, Fleet, datalog and perception gained security regression tests (see Security).

### Changed
- **Website pages load only their own code.** Each group of pages (home, docs, contribute, product pages) is its own chunk, preloaded with `modulepreload` so it downloads alongside the entry. JavaScript per page dropped from 145 kB gzipped to 127–137 kB. Vite's build manifest is no longer copied into the deployed site.
- Removed 4.4 MB of videos and posters from `apps/site/public/media` that no page used (old grid-simulator clips). Every deploy shipped them.
- `ml/` is lint-clean and formatted with ruff, and CI now enforces both. This removed an unused tensor in PPO and two unused variables in tests, and the RAG index loader now closes its file. Ruff is pinned to 0.16.x so new rules don't break CI unannounced.

### Fixed
- The roadmap and 404 pages had one-word meta descriptions.

### Security
- **Security headers on the deployed site.**
  - Website pages get a strict Content-Security-Policy: only the site's own scripts run. The page data moved from an inline script to a JSON block to allow this.
  - The browser apps under `/apps/` get a policy that still allows their import maps, the three.js, Leaflet and TensorFlow.js CDNs, WebAssembly and connections to Core.
  - All pages refuse to be framed.
  - A Permissions-Policy grants the camera and motion sensors only to the camera node.
- **Perception service limits.**
  - Bodies are capped at 8 MB (`TALOS_MAX_BODY_MB`).
  - Images are capped at 24 megapixels (`TALOS_MAX_MEGAPIXELS`), read from the PNG or JPEG header before decoding, so a tiny file declaring a huge canvas is refused with 413.
  - Inference runs in a worker thread, so one slow frame no longer blocks other cameras.
- **Core validates what it is sent.**
  - A request body can no longer change which command runs: `{"type":"engage"}` sent to `/api/report` used to engage the car.
  - Destinations must be finite coordinates in range.
  - `bbox` is checked, and bodies must be JSON objects.
  - JSON parse errors no longer leak parser internals.
- **Fleet server hardening.**
  - The default `dev-token` is now accepted only from the same machine; `FLEET_ALLOW_DEV_TOKEN=1` lifts that on a private network.
  - Tokens are compared in constant time.
  - The upload rate limit can no longer be bypassed with a fake `X-Forwarded-For`; it is only trusted with `FLEET_TRUST_PROXY=1`.
  - Stale rate-limit entries are pruned.
  - `?limit=` is clamped to 1–500.
- **Drive-log uploads can't be used as zip bombs.** Each zip entry is now inflated only up to the size the archive declares for it, so a small upload can't expand to gigabytes on the fleet server. This applies to Node (`zlib` `maxOutputLength`) and browsers (a streaming reader that stops early).
- **Driver app no longer renders sensor data as HTML.** A sensor could put markup in its `kinds` list, and the driver app rendered it as HTML, so a camera on the network, or a crafted `?core=` link, could run script there. Core now keeps only known sensor kinds and numeric mount values, and the driver app escapes sensor IDs, kinds, search results and OpenStreetMap place names. The camera node builds its device list with DOM nodes.
- **Core only accepts browsers from trusted sites.** WebSocket upgrades and API calls from a web page on another site are refused (403), so a page open in your browser can no longer engage the car through `localhost:8080`. Core's own pages, `localhost`, the official site and `TALOS_ALLOWED_ORIGINS` are allowed. Native clients are unaffected.
- **Optional `TALOS_TOKEN`.** When set, every WebSocket and `/api/*` call except `/api/health` needs `Authorization: Bearer <token>` or `?token=`. The driver app, the Android app and the launcher pass it on from Core's address and say "token required" when it's missing. Core warns at startup when it is reachable from the network without a token.
