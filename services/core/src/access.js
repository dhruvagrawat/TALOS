import crypto from 'node:crypto';

/** The public deployment of the website, which can drive a Core running on the visitor's own machine. */
export const OFFICIAL_ORIGINS = ['https://talos.dhruvagrawat.com'];

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Who may talk to Core.
 *
 * Browsers always send an Origin header on WebSocket upgrades and cross-site
 * fetches, so checking it stops any web page the driver happens to have open
 * from driving the car through localhost. Native clients (the Android app,
 * the camera bridge) send no Origin and are allowed through to the token check.
 *
 * With `token` set, every control path also needs `Authorization: Bearer <token>`
 * or `?token=<token>`: that is what keeps other devices on the network out.
 */
export function createAccess({ allowedOrigins = [], token = '' } = {}) {
  const extra = new Set(allowedOrigins.map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean));
  const any = extra.has('*');
  const expected = token ? Buffer.from(token) : null;

  function originAllowed(origin, hostHeader) {
    if (origin === undefined) return true; // not a browser
    if (any) return true;
    let u;
    try {
      u = new URL(origin);
    } catch {
      return false; // includes the opaque origin "null" (sandboxed frames, file://)
    }
    if (u.host === hostHeader) return true; // pages Core serves itself
    if (LOOPBACK.has(u.hostname)) return true;
    return OFFICIAL_ORIGINS.includes(u.origin) || extra.has(u.origin);
  }

  function tokenOk(req, url) {
    if (!expected) return true;
    const auth = req.headers.authorization ?? '';
    const given = auth.startsWith('Bearer ') ? auth.slice(7) : (url.searchParams.get('token') ?? '');
    const b = Buffer.from(given);
    return b.length === expected.length && crypto.timingSafeEqual(b, expected);
  }

  /** null when the request may proceed, otherwise [status, message] */
  function check(req, url) {
    if (!originAllowed(req.headers.origin, req.headers.host)) return [403, 'origin not allowed: set TALOS_ALLOWED_ORIGINS to add it'];
    if (!tokenOk(req, url)) return [401, 'token required: pass Authorization: Bearer <TALOS_TOKEN> or ?token='];
    return null;
  }

  return { originAllowed, tokenOk, check, tokenRequired: Boolean(expected) };
}

export function isLoopbackHost(host) {
  return LOOPBACK.has(host) || host.startsWith('127.');
}
