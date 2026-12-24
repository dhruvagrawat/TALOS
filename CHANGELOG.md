# Changelog

Notable changes to TALOS. Newest first. Dates are UTC.

## Unreleased (upgrade/talos)

### Security
- **Core only accepts browsers from trusted sites.** WebSocket upgrades and API calls from a web page on another site are refused (403), so a page open in your browser can no longer engage the car through `localhost:8080`. Core's own pages, `localhost`, the official site and `TALOS_ALLOWED_ORIGINS` are allowed. Native clients are unaffected.
- **Optional `TALOS_TOKEN`.** When set, every WebSocket and `/api/*` call except `/api/health` needs `Authorization: Bearer <token>` or `?token=`. The driver app, the Android app and the launcher pass it on from Core's address and say "token required" when it's missing. Core warns at startup when it is reachable from the network without a token.
