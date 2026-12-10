import { encodeFrame, FrameKind } from '../../../packages/protocol/src/index.js';

/**
 * Connects the simulator to a running TALOS Core (services/core) over /ws/sim.
 * In bridge mode the browser is only the "world + vehicle + sensors"; tracking,
 * planning and the safety supervisor run on the Core exactly as they would on
 * the car's edge computer.
 */
export class CoreBridge {
  constructor({ onControl, onRoute, onEvent, onStatus }) {
    Object.assign(this, { onControl, onRoute, onEvent, onStatus });
    this.ws = null;
    this.connected = false;
    this.latencyMs = null;
    this.seq = 0;
    this.lastVideo = 0;
    this.streamVideo = true;
  }

  connect(url, hello) {
    this.disconnect();
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        reject(err);
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('timeout'));
      }, 4000);
      ws.onopen = () => {
        clearTimeout(timer);
        this.connected = true;
        ws.send(JSON.stringify({ type: 'hello', role: 'vehicle', t: Date.now(), ...hello }));
        this.pingTimer = setInterval(() => this.send({ type: 'ping', t: performance.now() }), 1000);
        this.onStatus?.('connected');
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('connection failed'));
      };
      ws.onclose = () => {
        clearInterval(this.pingTimer);
        const was = this.connected;
        this.connected = false;
        if (was) this.onStatus?.('disconnected');
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== 'string') return;
        const m = JSON.parse(e.data);
        if (m.type === 'control') this.onControl?.(m);
        else if (m.type === 'route') this.onRoute?.(m);
        else if (m.type === 'pong') this.latencyMs = Math.round(performance.now() - m.echo);
        else if (m.type === 'event') this.onEvent?.(m);
      };
    });
  }

  disconnect() {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
    }
    clearInterval(this.pingTimer);
    this.ws = null;
    this.connected = false;
  }

  send(obj) {
    if (this.connected && this.ws.readyState === 1 && this.ws.bufferedAmount < 256 * 1024) this.ws.send(JSON.stringify(obj));
  }

  sendState(state) {
    this.send({ type: 'sim_state', t: Date.now(), ...state });
  }

  /** Stream the front camera as JPEG so dashboards (driver app) can show live video. */
  async maybeSendVideo(rig, renderer) {
    if (!this.streamVideo || !this.connected || this.busy) return;
    const now = performance.now();
    if (now - this.lastVideo < 200) return; // 5 fps is plenty for a dashboard
    if (this.ws.bufferedAmount > 128 * 1024) return; // back-pressure: skip, never queue
    this.lastVideo = now;
    this.busy = true;
    try {
      const { blob, width, height } = await rig.capture(renderer, 'front', 0.55);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (this.connected) this.ws.send(encodeFrame({ kind: FrameKind.JPEG, seq: this.seq++, width, height }, bytes));
    } finally {
      this.busy = false;
    }
  }
}
