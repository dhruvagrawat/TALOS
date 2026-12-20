# Deployment

## Website on Vercel (website + simulators + browser apps)

The repository ships a [`vercel.json`](../vercel.json), so deploying is just **Vercel → Add New → Project → import the repository → Deploy**. No settings needed:

| Setting | Value (from `vercel.json`) |
| --- | --- |
| Framework preset | none (plain static site) |
| Install command | `npm ci` (the website's React/Vite toolchain) |
| Build command | `node scripts/build-web.mjs` |
| Output directory | `_site` |
| Layout | the website (`apps/site`, prerendered) at `/`; the browser apps and simulators under `/apps/web/` |
| Redirects | `/drive` and `/sim` → the Delhi simulator; `/app` → driver app; `/camera` → camera node |
| Headers | `.wasm` as `application/wasm`; hashed assets cached for a year, media and world tiles for a day |

The build takes a few seconds and produces about 11,000 files, 71 MB, nearly all of it the Delhi world's tiles. Set `SKIP_SITE=1` to reuse an existing `apps/site/dist`. If you deploy to a different domain, set the `SITE_URL` environment variable for the build and change `url` in `apps/site/src/lib/site.ts` (canonical links, sitemap, Open Graph).

The output is fully static: three.js and Leaflet load from CDNs, everything else — including the Rust brain as a prebuilt `packages/brain/wasm/talos_brain.wasm` — is in the repository, so Vercel needs no Rust toolchain. Rebuild the `.wasm` with `npm run build:brain` whenever `crates/talos-brain` changes and commit it (CI checks that the tests pass against both the committed and a fresh build).

The camera node and driver app are included but need a TALOS Core to talk to. Any other static host works the same way: run `npm run build:web` and upload `_site/`.

## The edge computer (TALOS Core)

Anything that runs Node 20+: a laptop, a mini-PC, a Raspberry Pi 5, a Jetson Orin. Core runs the Rust brain (WebAssembly) by default and uses a few percent of one CPU core; the expensive part is perception (see [Performance](PERFORMANCE.md)):

| Perception setup | Where detection runs | Suggested hardware |
| --- | --- | --- |
| On-device (phones run COCO-SSD) | Each phone | Any Core host, even a Pi |
| `ml/serve` on the same machine | Core host GPU | Laptop with a GPU, Jetson Orin |
| `ml/serve` on the LAN | A GPU box | Pi/mini-PC for Core + desktop GPU |

### As a systemd service

```ini
# /etc/systemd/system/talos-core.service
[Unit]
Description=TALOS Core
After=network-online.target

[Service]
WorkingDirectory=/opt/talos
EnvironmentFile=/opt/talos/.env
ExecStart=/usr/bin/node services/core/src/index.js
Restart=always
RestartSec=1

[Install]
WantedBy=multi-user.target
```

The same pattern works for `services/fleet/src/index.js` on a server.

### Network in the car

* Make the edge computer a Wi-Fi hotspot (5 GHz) and join the phones to it.
* Prefer USB tethering or Ethernet for the front camera if available.
* Internet is optional: needed only for map tiles, OSRM routing and fleet uploads (which queue while offline).

## Fleet server

Run behind a TLS reverse proxy (Caddy/nginx), set a strong `FLEET_TOKEN`, and point vehicles at it with `TALOS_FLEET_URL` / `TALOS_FLEET_TOKEN`. Persist `FLEET_DATA_DIR`.
