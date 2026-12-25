# TALOS upgrade plan

Working file for the upgrade. A new session should read this first and resume at the first unchecked box in the checklist.

- **Status:** Phase 2 in progress (approved 2026-12-24: full plan, new design direction, branch `upgrade/talos`).
- **Branch for the work:** `upgrade/talos`
- **Started from:** `66a8f45` on `claude/autonomous-vehicle-monorepo-42csvz`, clean working tree

---

## 1. Baseline (measured 2026-12-24, before any change)

| Check | Command | Result |
|---|---|---|
| JS tests (brain, autopilot, protocol, datalog, Core, Fleet, sim) | `npm test` | 46 / 46 pass, 14.8 s |
| Core tests on the JS brain | `TALOS_BRAIN_ENGINE=js node --test services/core/test/*.test.js` | 5 / 5 pass |
| Rust brain | `cargo test -p talos-brain` / `cargo clippy -- -D warnings` | 12 pass / clean |
| Python (`ml/`) | `pytest -q` | 19 pass |
| Python lint | `ruff check ml` / `ruff format --check ml` | **29 errors** (20 auto-fixable) / **20 files** not formatted |
| JS lint | none configured | no linter in the repo |
| Website types | `tsc --noEmit` in `apps/site` | clean |
| App types and tests | `tsc --noEmit`, `npm test` in `apps/mobile` | clean, 7 / 7 pass |
| Docs | `npm run check:docs` | 38 files, all links and anchors resolve |
| Build | `npm run build:web` | OK: 40 pages, 32 docs, `_site/` 11,104 files, 78.5 MB |
| Website JS bundle | Vite output | one 448 kB entry (145 kB gzip) for every page, plus a 51 kB CSS file |
| Dependency audit (root) | `npm audit` | 0 vulnerabilities |
| Dependency audit (app) | `npm audit` in `apps/mobile` | 3 moderate (`minimatch` via `expo` → `@expo/fingerprint`; the only fix offered is a breaking downgrade to Expo 52) |
| Secrets | `git grep` for keys and tokens, plus file names in history | none found |
| Website at 1440 px | Playwright, 8 pages | no console errors, one `<h1>` per page |
| Website at 390 px | Playwright, 8 pages | **horizontal scroll** on `/`, `/contribute/`, `/simulator/` |
| Reduced motion | Playwright with `reducedMotion: 'reduce'` | **13 animations keep running** on `/` |

Screenshots were taken in a scratch folder and are not committed.

---

## 2. Findings, ranked by severity

### Critical

**C1. Any website you visit can drive the car.**
Core's control API has no authentication.
- `services/core/src/server.js:136-138` answers every request with `access-control-allow-origin: *` and allows preflights.
- `:142-144` accept `POST /api/engage`, `/api/destination` and `/api/report` from anyone.
- `:162-166` accept WebSocket upgrades to `/ws/viewer`, `/ws/sim` and `/ws/sensor` without checking the `Origin` header.

How it plays out:
- A page on any site can call `fetch('http://localhost:8080/api/engage', …)` or open `ws://localhost:8080/ws/viewer` and send `{"type":"engage"}`. This is cross-site WebSocket hijacking ([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet), [PortSwigger](https://portswigger.net/web-security/WebSockets/cross-site-WebSocket-hijacking)).
- Core listens on `0.0.0.0` by default (`services/core/src/config.js:6`), so anyone on the same Wi-Fi can do the same without a browser.
- `/ws/sim` lets any client attach as the vehicle.

The project is research software, but its whole safety story is "the human always wins", and this undercuts it.

**Fix:**
- Allow WebSocket and CORS requests only from known origins: the same host, `localhost`/`127.0.0.1` on any port, the official site, and `TALOS_ALLOWED_ORIGINS`.
- Add an optional `TALOS_TOKEN`. When it is set, commands need it.
- When Core is reachable beyond the machine and has no token, print a loud warning. When Core binds to `0.0.0.0` with no token, refuse non-local clients.
- Clients without an `Origin` header (the Android app, the camera bridge) keep working locally.
- Add tests.

### High

**H1. Stored and reflected XSS in the driver app.**
- `services/core/src/sensors.js:42` stores a sensor's `kinds` array exactly as the client sent it.
- `apps/web/app/app.js:122` puts `s.kinds.join(' · ')` and `s.id` into `innerHTML` without escaping.

Two ways in:
1. Any unauthenticated camera on the network can inject script into the driver app, which runs on Core's origin and can then drive the car.
2. The hosted driver app accepts `?core=<url>` (`apps/web/app/app.js:12`). A link to `talos.dhruvagrawat.com/apps/web/app/?core=wss://attacker` runs attacker script on your public domain.

**Fix:** validate `kinds` against the known list in Core, build that markup with `textContent`, and escape the remaining `innerHTML` templates.

**H2. Zip bomb in fleet uploads.**
- `packages/datalog/src/zip.js:102-110` inflates each entry completely before `:155` compares its size with the size the archive declares. The declared size is chosen by the attacker.
- Under Node the code takes the `DecompressionStream` path, which has no output limit at all.

Result: one small upload to the public `/v1/contributions` endpoint can make the fleet server allocate gigabytes. The adm-zip advisory [GHSA-rcw4-f5rp-g42v](https://advisories.gitlab.com/npm/adm-zip/GHSA-rcw4-f5rp-g42v/) explains why a declared size cannot be the only bound.

**Fix:**
- Under Node, use `zlib.inflateRawSync` with `maxOutputLength` set to the smaller of the declared size and the remaining budget.
- In browsers, read the stream in chunks and stop once it passes that limit.
- Reject entries that declare size 0 but contain data.
- Add a test with a crafted archive.

**H3. Fleet trusts a known default token.**
- `services/fleet/src/index.js:6` and `services/core/src/config.js:14` default to `dev-token`, so anyone can post rides and hazards to a server that forgot to set it.
- **Fix:** refuse `dev-token` unless the server is only listening locally, or `FLEET_ALLOW_DEV_TOKEN=1` is set. Compare tokens in constant time.

**H4. The upload rate limit is easy to bypass.**
- `services/fleet/src/server.js:55` takes the client IP from `X-Forwarded-For`, a header any client can set. Sending a new value with each request skips the 30 uploads per hour limit.
- The per-IP map (`contributions.js:22`) also never forgets old IPs.
- **Fix:** trust the header only when `FLEET_TRUST_PROXY=1` is set (Vercel and nginx deployments set it), and drop stale entries from the map.

### Medium

**M1. Request input is not validated.**
- `server.js:142-144` builds `{ type: 'destination', ...body }`, so a body containing `"type":"engage"` sent to `/api/report` engages the car.
- `:114` passes `NaN` coordinates through to routing when `lat`/`lon` are missing.
- `/api/hazards` passes `bbox` through without checking it.
- `services/fleet/src/server.js:50,66`: `?limit=abc` returns every row, and a negative limit returns the wrong slice.
- **Fix:** put `type` last, validate ranges, and clamp `limit`.

**M2. The perception service has no limits.**
- `ml/serve/server.py:72` reads a body of any size.
- `:73` decodes an image of any dimensions, so a tiny PNG can claim a huge canvas.
- `:77` runs the model inside an `async` handler, which blocks the server for every client.
- **Fix:** cap the body (8 MB) and the pixel count, run inference in the thread pool, and add a test.

**M3. No security headers on the deployed site.**
- `vercel.json` sets only `nosniff` and `Referrer-Policy`.
- **Fix:** add a Content-Security-Policy (`frame-ancestors 'none'`, scripts from the site's own origin plus the inline data blob, `connect-src` for `ws:`/`wss:` and the tile and route hosts the apps use) and a `Permissions-Policy` that allows the camera and geolocation only on `/apps/web/camera/`. Ship it first as `Content-Security-Policy-Report-Only`, check the apps, then enforce. ([Vercel security headers](https://vercel.com/docs/cdn-security/security-headers))

**M4. Horizontal scroll on phones** (`/`, `/contribute/`, `/simulator/` at 390 px).
- Decorative glow layers are wider than the screen: `apps/site/src/pages/Home.tsx:31` (1100 px) and `Product.tsx:13` (1000 px).
- Code blocks sit inside grid and flex items without `min-w-0`, which stretches the columns to 502–557 px.

**M5. Reduced motion is ignored.**
- `apps/site/src` has no `prefers-reduced-motion` handling and no `MotionConfig reducedMotion="user"`.
- The marquee (`primitives.tsx:88-92`), the reveal animations, the number tickers and the pipeline pulses all keep running. ([Motion accessibility](https://motion.dev/docs/react-accessibility))

**M6. Wrong or outdated statements on the home page.**
- `Home.tsx:478` says "`npm test` # 50+ tests"; it runs 46.
- The quick start there still says `npm install` / `npm run dev` instead of `npm run setup`.

This breaks the rule against invented numbers. Say exactly what is true, or remove it.

**M7. The site ships all its JavaScript to every page.**
- One 448 kB bundle contains every page and `motion`, so a doc page downloads the home page's animation code.
- **Fix:** load each page's code only when needed (`React.lazy` behind the prerendered HTML), and load motion features on demand. Target under 90 kB gzip for doc pages.

**M8. Unused media ships with the site.**
- `apps/site/public/media/{app,bigmap,camera,drive,jaywalk,landing,night}.{mp4,jpg}` are not referenced by any page. That is about 7 of the 11 MB, copied into every deploy.
- `delhi.mp4` and `delhi.jpg` show the old capture; replace them with the new Delhi drive.

### Low

- **L1.** Python lint debt: 29 ruff errors and 20 unformatted files in `ml/`. The repo also has no JS linter, so CI cannot catch dead code.
- **L2.** Core returns raw `err.message` to clients (`server.js:152`). It doesn't expose secrets, but invalid JSON sends parser internals back to the caller.
- **L3.** On phones, the docs index shows 14 full-width tutorial cards before any reference guide, so the guides are far down the page.
- **L4.** In the driving-loop diagram, node labels are cut off ("lane · sign…", "steer · acc…").
- **L5.** At 390 px, the five stats on the home page leave an empty grey cell in the last row.
- **L6.** The app's `minimatch` advisory (moderate, a ReDoS in build tooling only, not shipped in the APK). Wait for the Expo 58 patch; do not downgrade.
- **L7.** The website has no tests: nothing checks that pages render, that there is no horizontal scroll, or that headings and links are correct.

---

## 3. Research: what comparable projects do better

| Project | What it does well | What TALOS can take from it |
|---|---|---|
| [openpilot](https://github.com/commaai/openpilot) ([safety](https://docs.comma.ai/concepts/safety/), [SAFETY.md](https://raw.githubusercontent.com/commaai/openpilot/master/docs/SAFETY.md)) | The safety model is enforced in small, separate C code (panda), with a test suite that forks must keep passing. The docs put the safety concept first and link it to code. | Keep the supervisor as the thing everything else answers to. Show each safety guarantee next to the test that enforces it, on the website, not only in `docs/SAFETY.md`. Close the actuation path to outsiders (C1). |
| [Autoware](https://docs.autoware.org/main/) ([design](https://docs.autoware.org/main/design/)) | The docs are organised by the stack: sensing → localisation → perception → planning → control → vehicle interface. There is a clear stable/experimental split. | Organise reference docs by layer and mark each component as *stable* or *experimental*. |
| [CARLA](https://carla.org/) ([docs](https://carla-ue5.readthedocs.io/en/latest/start_introduction/)) | The client–server split is explained first. Docs are versioned, and the quickstart gets you running in minutes. | Show the Core ↔ simulator ↔ app split as one diagram at the top of the architecture docs, and pin docs to releases once there are tags. |
| [Donkeycar](https://docs.donkeycar.com/) | A seven-step path from parts to autopilot, with the simulator as an option before hardware. | The tutorials already do this. Put that path on the home page instead of a feature grid. |

Library docs read:
- [ws Origin checks (OWASP cheat sheet)](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet): check the Origin during the upgrade, before `handleUpgrade`.
- [Motion: reduced motion](https://motion.dev/docs/react-accessibility) and [MotionConfig](https://motion.dev/docs/react-motion-config).
- [Node zlib](https://nodejs.org/api/zlib.html) (`maxOutputLength`).
- [Vercel security headers](https://vercel.com/docs/cdn-security/security-headers).

---

## 4. Design direction (website only; the simulator and app UIs stay as they are)

**Subject and users.** Engineers and tinkerers in India who will mount a phone on a dashboard, read telemetry and send a pull request. The product is a car's instruments and a road map, not a SaaS dashboard.

**Direction: "instrument cluster on a road map".**
- Base it on what the project already has: the simulator's telemetry panels, Indian road signage, and OpenStreetMap.
- Dark, quiet, information-dense, with data in monospace.
- Colour carries meaning, the way it does in a car:
  - cyan = autonomy engaged (the same cyan as the simulator's planned path)
  - amber = caution or degraded
  - red = fault
  - white = road markings and text

**Tokens** (in `apps/site/src/styles.css` `@theme`)

| Token | Value |
|---|---|
| Colour | `ink #0b0e11`, `ink-2 #11161b`, `line #1e252c`, `fg #e8edf1`, `fg-2 #a9b4bd`, `mute #6b7a86`, `engaged #2ee6d6` (state only, not decoration), `caution #ffb020`, `fault #ff4d4f`, `go #3ddc84` |
| Type | Inter Tight for headings (tighter, no gradient fills); Inter for body; JetBrains Mono for every number, unit and command |
| Scale | 12 / 14 / 16 / 20 / 28 / 40 / 56 |
| Spacing | 4 px base: 4, 8, 12, 16, 24, 32, 48, 72, 112 |
| Radius | 6 px controls, 10 px panels, 16 px media only (down from 14–24 px everywhere) |
| Motion | 150 ms (hover, press), 220 ms (reveal, panel), 300 ms (route draw); `ease-out` cubic-bezier(.2,.7,.2,1); transform and opacity only; all off under `prefers-reduced-motion` |

**What goes**
- Gradient text in the hero.
- The glowing logo and buttons.
- The two decorative glow blobs.
- The "NEW" pill.
- The feature marquee.
- The pointer-following spotlight cards.
- Equal three-card rows.
- The centred FAQ and centred CTA box.
- Large rounding everywhere.

**What comes instead**
- A left-aligned hero next to the live Delhi capture, with one plain line: what it is, and that it runs in your browser.
- A "path" section with the real steps: drive the simulator, run Core, mount a phone, contribute a drive, train on a laptop. Each step links to its tutorial and shows its real time from the tutorial header.
- A layout that changes with the content:
  - telemetry-style spec rows for the brain and safety
  - a map strip for Delhi
  - a terminal block for setup
- States designed for every element:
  - hover, and visible focus rings
  - loading (skeleton bars in the telemetry style)
  - empty ("No drives contributed yet": the fleet server is real, and it is empty today)
  - errors (the fleet server can't be reached)

**Charts** (only with real data; labelled, with units, tooltips, empty states and colour-blind-safe colours)
1. **Brain cycle time:** JS vs Rust→WASM vs Rust native, in µs, against the 50,000 µs budget at 20 Hz (log scale). Data from `npm run bench:brain`, written to a JSON file at build time and labelled with the machine and date it ran on. This helps someone decide which engine to run.
2. **Delhi road network by class (km):** computed from the compiled tiles at build time (motorway, trunk, primary, secondary, tertiary, residential, service). It shows what the simulator actually covers.

Built as plain SVG components, so no new dependency. There will be no invented contribution numbers: the contribute page shows live fleet stats when a fleet URL is configured, and a clear empty state otherwise.

---

## 5. Checklist

Impact, effort and risk: H / M / L. Each item gets a commit and a CHANGELOG entry.

### Phase 2.1: Critical bugs and security
- [x] **S1.** Core: Origin allowlist for WebSocket upgrades and CORS, optional `TALOS_TOKEN`, and tests (C1). *Changed during the build: refusing LAN clients without a token would break the phone camera and the Android app on Wi-Fi, so Core warns at startup instead.* *Impact H, effort M, risk M: must keep the app, camera node and hosted site working.*
- [x] **S2.** Driver app and Core: validate sensor `kinds`, remove unescaped `innerHTML`, and escape the remaining templates (H1). *Impact H, effort L, risk L*
- [x] **S3.** Datalog zip: bounded inflation in Node and browsers, plus a zip-bomb test (H2). *Impact H, effort M, risk L*
- [x] **S4.** Fleet: refuse the default token on public servers, constant-time token compare, `FLEET_TRUST_PROXY`, rate-map cleanup, `limit` clamp (H3, H4, M1). *Impact H, effort L, risk L*
- [x] **S5.** Core: `type` can't be overridden, coordinates and bbox validated, generic error messages (M1, L2). *Impact M, effort L, risk L*
- [x] **S6.** Perception service: body and pixel caps, inference in the thread pool, test (M2). *Impact M, effort L, risk L*
- [x] **S7.** `vercel.json`: CSP and Permissions-Policy (M3). *Checked locally with a server that applies `vercel.json`'s headers: 15 pages, no violations; the site hydrates and the simulator boots. Enforced directly rather than report-only. Not yet seen on a real Vercel deploy, and the camera node's on-phone detector download needs a real phone to check.* *Impact M, effort M, risk M: can break the simulator or app if a host is missed; verify every app page.*

### Phase 2.2: Tests for the main flows
- [x] **T1.** Core security tests: rejected origin, token required, XSS payload in `kinds`, `type` override. *(Written alongside S1–S5.)*
- [x] **T2.** Website check (`npm run check:site`). Static checks always run: one `<h1>`, title, description, canonical, alt text, no inline scripts, internal links. Browser checks run when Playwright is present: console errors, sideways scroll at 390 px, hydration. *It found 6 problems: 2 short descriptions (fixed here) and 4 pages with sideways scroll (fixed in D3). It goes into CI after D3.* *Impact M, effort M, risk L*

### Phase 2.3: Performance and code cleanup
- [x] **P1.** Website: per-page chunks with `modulepreload` (M7). *Measured JS per page (gzip): 145 kB → home 137, docs 127, contribute 133, simulator 135. Most of the rest is `motion`, shared by every page; it is removed in D1/A1.* *Impact M, effort M, risk M*
- [x] **P2.** Remove the unused media from `apps/site/public/media` (M8). *They were 4.4 MB, not 7. `delhi.mp4` is already the Delhi capture from Dec 20, so it wasn't re-encoded.* *Impact M, effort L, risk L*
- [x] **P3.** `ruff --fix` and `ruff format` in `ml/`, fix the rest by hand, add ruff to CI (L1). *Impact L, effort L, risk L*
- [x] **P4.** Remove comments that restate the code, unused helpers and vague names in the files touched above. *Impact L, effort L, risk L* *Done with the redesign: SpotlightCard, Marquee, NumberTicker, Reveal, FloatChip, Bar and FeatureTitle removed with their only callers, plus an unused `path` prop.*

### Phase 2.4: Design
- [x] **D1.** Tokens (colour, type, spacing, radius, motion) in `styles.css`; primitives rebuilt on them; glows and gradients removed. *Impact H, effort M, risk L*
- [x] **D2.** Home page restructure: left-aligned hero, "path" section linked to tutorials, varied section layouts, honest copy (M6). *Impact H, effort M, risk L*
- [x] **D3.** Phone layout fixes: no horizontal scroll, stats grid, docs index order, diagram labels (M4, L3, L4, L5). *Impact M, effort L, risk L* *Cause: grids fell back to an implicit `auto` column on phones, which a wide code block stretched. Every responsive grid now sets `grid-cols-1`; long inline code wraps. `check:site` (static and browser) runs in CI.*
- [x] **D4.** States: focus rings, loading skeletons, empty and error states for live fleet data. *Impact M, effort M, risk L* *Done: focus rings on the token, `aria-current` in the nav, copy-button success and failure states, chart empty states, keyboard tabs. Changed from the plan: no live fleet numbers, because the static site has no public fleet server to read, and showing them would mean inventing one.*
- [x] **D5.** Product, contribute and docs pages brought onto the same tokens. *Impact M, effort M, risk L*

### Phase 2.5: Charts and animation
- [x] **A1.** `MotionConfig reducedMotion="user"` plus a CSS `prefers-reduced-motion` block; durations brought to the motion tokens (M5). *Impact M, effort L, risk L* *`motion` is gone, so there is no MotionConfig; the CSS block and the video component handle reduced motion. Measured on the home page: 0 running animations and no autoplay with `reduce`, 5 animations and 1 video without it (baseline: 13 running regardless).*
- [x] **A2.** Brain cycle-time chart from a real benchmark run (build-time JSON, labelled with machine and date). *Impact M, effort M, risk L* *Two small bar tables (typical and dense scene), p99 on hover, machine and date in the caption.*
- [x] **A3.** Delhi road-network-by-class chart computed from the compiled world. *Impact M, effort M, risk L* *32,219 km in the connected graph by class, with a note on why it differs from the 36,502 km headline.*

### Phase 2.6: README and docs
- [x] **R1.** Document the new security settings (`TALOS_TOKEN`, `TALOS_ALLOWED_ORIGINS`, `FLEET_TRUST_PROXY`, `FLEET_ALLOW_DEV_TOKEN`) in `.env.example`, `docs/SAFETY.md`, `docs/DEPLOYMENT.md` and tutorials 2–4. *Impact H, effort L, risk L* *Done. The troubleshooting rows quote the real messages; the app and camera node don't say "token required" themselves, so the docs point to `/api/health`.*
- [x] **R2.** `CHANGELOG.md` kept for every task; README screenshots refreshed after the redesign. *Impact M, effort L, risk L* *`docs/media/website.gif` re-recorded from the new build (5.5 → 5.0 MB). The README benchmark table is left as it is: it is a real earlier run on another VM and still supports "1–3 µs".*

### Phase 3: Final checks
- [x] Full run: `npm test`, Core on both engines, `cargo test` and clippy, `pytest`, ruff, both type checks, app tests, `check:docs`, `build:web`, `npm audit` (root and app), screenshots at 1440 and 390 px. Compare with section 1.

#### Results (2026-12-25, branch `upgrade/talos`)

| Check | Before | After |
|---|---|---|
| `npm test` | 46 / 46 | **57 / 57** (15 s) |
| Core tests on the JS brain | 5 / 5 | **10 / 10** |
| `cargo fmt --check`, clippy `-D warnings`, `cargo test --release` | clean, 12 pass | clean, 12 pass |
| `pytest` | 19 | **23** |
| ruff check / format | 29 errors / 20 files | **clean / clean** (and enforced in CI) |
| Website and app `tsc` | clean | clean |
| App tests, Android bundle (`expo export`) | 7 / 7, OK | 7 / 7, OK (787 modules) |
| `check:docs` | 38 files | 40 files, all resolve |
| `check:site` (new) | did not exist; 4 pages scrolled sideways | **40 pages pass**, static and in a browser at 1440 and 390 px |
| Content-Security-Policy | none | strict on the website, scoped under `/apps/`; no violations on any page or app |
| `build:web` | 78.5 MB | 73.4 MB |
| JS per website page (gzip) | 145 kB | **88–95 kB** |
| Reduced motion on `/` | 13 animations running | **0**, and no video autoplay |
| `npm audit` root / app | 0 / 3 moderate | 0 / 3 moderate (unchanged: the fix is a breaking Expo downgrade) |

---

## Log
- 2026-12-24: Phase 1 complete. Waiting for approval of the top 10 and the design direction.
- 2026-12-24: Approved: the full plan, the instrument-cluster design, work on `upgrade/talos`.
- 2026-12-25: Phases 2 and 3 complete. Nothing pushed yet.
