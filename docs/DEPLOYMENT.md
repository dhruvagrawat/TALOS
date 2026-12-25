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
| Headers | `.wasm` as `application/wasm`; hashed assets cached for a year, media and world tiles for a day; a Content-Security-Policy and Permissions-Policy (strict on the website, looser under `/apps/` for the CDNs, WebAssembly and connections to Core) |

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

### Access control

Core listens on every interface so phones and cameras can reach it. Before it joins a network you don't fully trust, and always in a car, set a token in `.env`:

```bash
TALOS_TOKEN=$(openssl rand -hex 24)
```

Then give every client the token as part of Core's address:

| Client | Where the token goes |
| --- | --- |
| Android app, browser driver app | Core address `192.168.1.20:8080?token=<token>` |
| Camera node (`/apps/web/camera/`) | Core URL `ws://192.168.1.20:8080/ws/sensor?token=<token>` |
| Camera bridge | `npm run camera:bridge -- --core "ws://localhost:8080/ws/sensor?token=<token>" …` |
| Simulator with `?brain=core` | the Core field: `ws://localhost:8080/ws/sim?token=<token>` |
| Scripts | `Authorization: Bearer <token>` |

`/api/health` stays open and reports `tokenRequired`, so clients can say "token required" instead of a bare failure.

Browsers are also checked by origin. Requests from the same host, `localhost` and the official site are allowed. If you deploy the website to your own domain and want its driver app to reach your Core, add the domain: `TALOS_ALLOWED_ORIGINS=https://talos.example.org`.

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

| Setting | Default | What it does |
| --- | --- | --- |
| `FLEET_TOKEN` | `dev-token` | The token vehicles send. The default is accepted **only from the same machine**, so Core and Fleet on two machines need a real token on both sides. |
| `FLEET_ALLOW_DEV_TOKEN` | off | `1` accepts `dev-token` from other machines. For a private test network only. |
| `FLEET_TRUST_PROXY` | off | `1` takes the client address from `X-Forwarded-For`, for the upload rate limit. Set it only behind your own reverse proxy, which overwrites that header; otherwise anyone can fake it. |
