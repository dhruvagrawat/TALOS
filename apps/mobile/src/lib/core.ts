import { toBase64 } from './base64';
import type { CoreEvent, Hazard, LatLon, LinkState, Status } from './types';

/**
 * Link to TALOS Core's viewer socket, the same one the web driver app uses.
 *
 *   core → app   JSON {type:'status'} at 4 Hz, {type:'event'}, {type:'route'},
 *                {type:'reply', for, ok, reason}, {type:'pong'};
 *                binary camera thumbnails: u16 header length, JSON header
 *                {sensor}, 24-byte TALOS frame header, JPEG.
 *   app → core   {type:'destination', lat, lon}, {type:'engage', on},
 *                {type:'event', hazard, at}, {type:'ping', t}
 *
 * Edge cases handled here, not in the UI:
 *  - URLs typed as "192.168.1.20:8080", "http://…", "ws://…/ws/viewer" all work.
 *  - Reconnects with backoff (1 s → 5 s) forever; never two sockets at once.
 *  - "open but silent" (Wi-Fi with no route, Core frozen) is detected: no
 *    status for 2 s marks the link stale, 6 s closes and reconnects.
 *  - Commands sent while offline fail immediately with a reason instead of
 *    being queued: replaying an "engage" minutes later would be dangerous.
 *  - Every command gets a reply or a 4 s timeout.
 */

export type Listener = {
  status?: (s: Status) => void;
  event?: (e: CoreEvent) => void;
  route?: (geometry: LatLon[]) => void;
  thumb?: (sensor: string, uri: string) => void;
  link?: (state: LinkState, info: { rttMs: number | null; stale: boolean; error?: string }) => void;
};

export type Reply = { ok: boolean; reason?: string; [k: string]: unknown };

export interface CoreLink {
  readonly kind: 'core' | 'demo';
  start(): void;
  stop(): void;
  setDestination(p: LatLon): Promise<Reply>;
  engage(on: boolean): Promise<Reply>;
  reportHazard(hazard: string, at?: LatLon | null): Promise<Reply>;
  hazards(): Promise<Hazard[]>;
}

export function normalizeCoreUrl(input: string): { ws: string; http: string; token: string } | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = `ws://${s}`;
  s = s.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!u.hostname) return null;
  // Core listens on 8080 by default; behind TLS (wss) the proxy's 443 is implied
  const hostname = u.hostname.includes(':') && !u.hostname.startsWith('[') ? `[${u.hostname}]` : u.hostname;
  const host = u.port ? `${hostname}:${u.port}` : u.protocol === 'ws:' ? `${hostname}:8080` : hostname;
  // a Core started with TALOS_TOKEN: type the address as 192.168.1.20:8080?token=…
  const token = u.searchParams.get('token') ?? '';
  const ws = `${u.protocol}//${host}/ws/viewer${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  const http = `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${host}`;
  return { ws, http, token };
}

/** Core sends route geometry as [lat, lon] pairs; accept {lat, lon} too, drop junk. */
export function toLatLonList(g: unknown): LatLon[] {
  if (!Array.isArray(g)) return [];
  const out: LatLon[] = [];
  for (const p of g) {
    const lat = Array.isArray(p) ? Number(p[0]) : Number((p as any)?.lat);
    const lon = Array.isArray(p) ? Number(p[1]) : Number((p as any)?.lon ?? (p as any)?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push({ lat, lon });
  }
  return out;
}

function normalizeStatus(m: any): Status {
  if (m.route) {
    m.route.geometry = toLatLonList(m.route.geometry);
    const d = m.route.destination;
    m.route.destination = d ? toLatLonList([d])[0] : undefined;
  }
  if (Array.isArray(m.tracks)) m.tracks = m.tracks.filter((t: any) => t && typeof t === 'object');
  const ll = m.localization?.latLon;
  if (ll && !(Number.isFinite(ll.lat) && Number.isFinite(ll.lon))) m.localization.latLon = null;
  return m as Status;
}

export class CoreClient implements CoreLink {
  readonly kind = 'core' as const;
  private ws: WebSocket | null = null;
  private stopped = true;
  private retry = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private lastMsgAt = 0;
  private pingSentAt = 0;
  private rttMs: number | null = null;
  private state: LinkState = 'idle';
  private stale = false;
  private lastError: string | undefined;
  private pending = new Map<string, { resolve: (r: Reply) => void; timer: ReturnType<typeof setTimeout> }[]>();
  readonly urls: ReturnType<typeof normalizeCoreUrl>;

  private on: Listener;

  constructor(url: string, on: Listener) {
    this.on = on;
    this.urls = normalizeCoreUrl(url);
  }

  start() {
    this.stopped = false;
    if (!this.urls) {
      this.setState('closed', 'Enter the address of TALOS Core in Settings');
      return;
    }
    this.connect();
    this.watchdog = setInterval(() => this.tick(), 1000);
  }

  stop() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.retryTimer = this.watchdog = null;
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
      /* already closed */
    }
    this.failPending('disconnected');
    this.setState('idle');
  }

  private connect() {
    if (this.stopped || !this.urls) return;
    this.setState('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.urls.ws);
    } catch (e) {
      this.lastError = String((e as Error).message ?? e);
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retry = 1000;
      this.lastMsgAt = Date.now();
      this.lastError = undefined;
      this.setState('open');
      this.ping();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastMsgAt = Date.now();
      if (this.stale) {
        this.stale = false;
        this.emitLink();
      }
      if (typeof ev.data === 'string') this.onJson(ev.data);
      else if (ev.data instanceof ArrayBuffer) this.onBinary(new Uint8Array(ev.data));
    };
    ws.onerror = (ev: any) => {
      if (this.ws !== ws) return;
      this.lastError = ev?.message || 'connection error';
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failPending('connection lost');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    this.setState('closed', this.lastError);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(5000, this.retry * 1.6);
  }

  private tick() {
    if (this.state !== 'open') return;
    const silent = Date.now() - this.lastMsgAt;
    if (silent > 6000) {
      this.lastError = 'no data from Core for 6 s';
      const ws = this.ws;
      this.ws = null;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      this.failPending('connection lost');
      this.scheduleReconnect();
      return;
    }
    const nowStale = silent > 2000;
    if (nowStale !== this.stale) {
      this.stale = nowStale;
      this.emitLink();
    }
    if (Date.now() - this.pingSentAt > 3000) this.ping();
  }

  private ping() {
    this.pingSentAt = Date.now();
    this.raw({ type: 'ping', t: this.pingSentAt });
  }

  private onJson(text: string) {
    let m: any;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    switch (m?.type) {
      case 'status':
        this.on.status?.(normalizeStatus(m));
        break;
      case 'event':
        if (m.event) this.on.event?.(m.event);
        break;
      case 'route':
        if (Array.isArray(m.geometry)) this.on.route?.(toLatLonList(m.geometry));
        break;
      case 'pong':
        if (this.pingSentAt) {
          this.rttMs = Date.now() - this.pingSentAt;
          this.emitLink();
        }
        break;
      case 'reply': {
        const q = this.pending.get(m.for);
        const p = q?.shift();
        if (p) {
          clearTimeout(p.timer);
          p.resolve({ ...m, ok: m.ok !== false });
        }
        break;
      }
    }
  }

  private onBinary(b: Uint8Array) {
    if (b.length < 2) return;
    const hlen = (b[0] << 8) | b[1];
    if (2 + hlen + 24 >= b.length) return;
    let header: any;
    try {
      header = JSON.parse(new TextDecoder().decode(b.subarray(2, 2 + hlen)));
    } catch {
      return;
    }
    const jpeg = b.subarray(2 + hlen + 24);
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return; // not a JPEG
    if (header?.sensor) this.on.thumb?.(String(header.sensor), `data:image/jpeg;base64,${toBase64(jpeg)}`);
  }

  private raw(msg: object): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private command(msg: { type: string; [k: string]: unknown }): Promise<Reply> {
    if (this.state !== 'open' || this.stale) return Promise.resolve({ ok: false, reason: 'Not connected to TALOS Core' });
    return new Promise((resolve) => {
      if (!this.raw(msg)) return resolve({ ok: false, reason: 'Not connected to TALOS Core' });
      const q = this.pending.get(msg.type) ?? [];
      const entry = {
        resolve,
        timer: setTimeout(() => {
          const i = q.indexOf(entry);
          if (i >= 0) q.splice(i, 1);
          resolve({ ok: false, reason: 'No reply from Core in 4 s' });
        }, 4000),
      };
      q.push(entry);
      this.pending.set(msg.type, q);
    });
  }

  private failPending(reason: string) {
    for (const q of this.pending.values())
      for (const p of q.splice(0)) {
        clearTimeout(p.timer);
        p.resolve({ ok: false, reason });
      }
  }

  private setState(s: LinkState, error?: string) {
    this.state = s;
    if (s !== 'open') this.stale = false;
    if (error !== undefined) this.lastError = error;
    this.emitLink();
  }

  private emitLink() {
    this.on.link?.(this.state, { rttMs: this.state === 'open' ? this.rttMs : null, stale: this.stale, error: this.state === 'open' ? undefined : this.lastError });
  }

  setDestination(p: LatLon) {
    return this.command({ type: 'destination', lat: p.lat, lon: p.lon });
  }

  engage(on: boolean) {
    return this.command({ type: 'engage', on });
  }

  reportHazard(hazard: string, at?: LatLon | null) {
    return this.command({ type: 'event', hazard, ...(at ? { at } : {}) });
  }

  async hazards(): Promise<Hazard[]> {
    if (!this.urls) return [];
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const r = await fetch(`${this.urls.http}/api/hazards`, { signal: ctl.signal, headers: this.urls.token ? { authorization: `Bearer ${this.urls.token}` } : {} });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j?.hazards) ? j.hazards.filter((h: Hazard) => Number.isFinite(h?.lat) && Number.isFinite(h?.lon)) : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}
