# Deployment

## GitHub Pages (landing page + simulator)

The workflow `.github/workflows/pages.yml` builds `_site/` with `npm run build:pages` and deploys it on every push to `main`.

One-time setup: **Repository → Settings → Pages → Build and deployment → Source: GitHub Actions**. The site is then served at `https://<user>.github.io/<repo>/` (it redirects to `apps/web/`; the simulator is at `apps/web/sim/`).

The site is fully static: three.js and Leaflet load from CDNs, everything else is in the repository. The camera node and driver app are included but need a TALOS Core to talk to.

## The edge computer (TALOS Core)

Anything that runs Node 20+: a laptop, a mini-PC, a Raspberry Pi 5, a Jetson Orin. Core itself uses a few percent of one CPU core; the expensive part is perception:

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
