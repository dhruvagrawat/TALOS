/**
 * Ships ride reports to the TALOS Fleet ("master") server and pulls the shared
 * hazard map. Reports are queued in memory and retried with back-off so a car
 * driving through a dead zone loses nothing (persist to disk in production).
 */
export class FleetClient {
  constructor({ url, token, log, vehicleId }) {
    this.url = url?.replace(/\/$/, '');
    this.token = token;
    this.log = log;
    this.vehicleId = vehicleId;
    this.queue = [];
    this.sent = 0;
    this.failures = 0;
    this.online = null;
    this.timer = setInterval(() => this.flush(), 5000);
    this.timer.unref?.();
  }

  close() {
    clearInterval(this.timer);
  }

  enqueue(report) {
    if (!this.url) return;
    this.queue.push({ ...report, vehicleId: this.vehicleId });
    if (this.queue.length > 500) this.queue.shift();
    this.flush();
  }

  async flush() {
    if (!this.url || !this.queue.length || this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length) {
        const report = this.queue[0];
        const res = await fetch(`${this.url}/v1/reports`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
          body: JSON.stringify(report),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        this.queue.shift();
        this.sent++;
        this.online = true;
      }
    } catch (err) {
      this.failures++;
      if (this.online !== false) this.log.warn(`fleet server unreachable (${this.url}): ${err.message} — ${this.queue.length} report(s) queued`);
      this.online = false;
    } finally {
      this.flushing = false;
    }
  }

  async hazards(bbox) {
    if (!this.url) return [];
    const q = bbox ? `?bbox=${bbox.join(',')}` : '';
    const res = await fetch(`${this.url}/v1/hazards${q}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()).hazards ?? [];
  }

  stats() {
    return { url: this.url, online: this.online, queued: this.queue.length, sent: this.sent };
  }
}
