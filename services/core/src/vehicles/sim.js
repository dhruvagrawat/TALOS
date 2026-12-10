import { encodeMessage } from '@talos/protocol';

/** Drives the 3D simulator. The sim connects to /ws/sim and is attached here. */
export class SimVehicle {
  name = 'sim';
  constructor(log) {
    this.log = log;
    this.ws = null;
  }
  attach(ws) {
    this.ws = ws;
  }
  detach(ws) {
    if (this.ws === ws) this.ws = null;
  }
  get connected() {
    return !!this.ws && this.ws.readyState === 1;
  }
  /** @param {{steer:number, accel:number, state:string}} cmd */
  send(cmd, extra = {}) {
    if (!this.connected) return false;
    this.ws.send(encodeMessage('control', { ...cmd, ...extra }));
    return true;
  }
  sendRaw(type, body) {
    if (this.connected) this.ws.send(encodeMessage(type, body));
  }
}
