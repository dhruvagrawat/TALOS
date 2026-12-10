# Deployment

## Website on Vercel (landing page + simulator)

The repository ships a [`vercel.json`](../vercel.json), so deploying is just **Vercel → Add New → Project → import the repository → Deploy**. No settings needed:

| Setting | Value (from `vercel.json`) |
| --- | --- |
| Framework preset | none (plain static site) |
| Install command | none — the web apps have no dependencies |
| Build command | `node scripts/build-web.mjs` |
| Output directory | `_site` |
| Redirect | `/` → `/apps/web/` (landing page); simulator at `/apps/web/sim/` |
| Headers | `.wasm` served as `application/wasm` |

The site is fully static: three.js and Leaflet load from CDNs, everything else — including the Rust brain as a prebuilt `packages/brain/wasm/talos_brain.wasm` — is in the repository, so Vercel needs no Rust toolchain. Rebuild the `.wasm` with `npm run build:brain` whenever `crates/talos-brain` changes and commit it (CI checks that the tests pass against both the committed and a fresh build).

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
