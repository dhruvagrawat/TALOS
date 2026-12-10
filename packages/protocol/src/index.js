/**
 * TALOS wire protocol.
 *
 * Two kinds of WebSocket messages travel between sensors, the core and apps:
 *
 *  1. TEXT messages are JSON objects with a `type` field (hello, config, control,
 *     status, ...). They are small and infrequent.
 *  2. BINARY messages are sensor frames: a fixed 24-byte header followed by an
 *     opaque payload (JPEG image, IMU sample, detections...). Binary keeps the hot
 *     path cheap — no base64 inflation (+33%) and no JSON parsing of image data.
 *
 * Binary header layout (little-endian):
 *
 *   offset size  field
 *   0      2     magic 0x5441 ("TA")
 *   2      1     protocol version (1)
 *   3      1     frame kind (FrameKind)
 *   4      4     sequence number (uint32, wraps)
 *   8      8     capture timestamp, ms since epoch (float64)
 *   16     2     width  (pixels, 0 when not an image)
 *   18     2     height (pixels, 0 when not an image)
 *   20     4     payload length in bytes
 *   24     ...   payload
 *
 * Works with any Uint8Array (Node Buffers are Uint8Arrays) — no Node-only APIs.
 */

export const PROTOCOL_VERSION = 1;
export const MAGIC = 0x5441;
export const HEADER_BYTES = 24;

/** Kinds of binary frame payloads. */
export const FrameKind = Object.freeze({
  JPEG: 1,        // compressed camera image
  IMU: 2,         // Float32Array [ax, ay, az, gx, gy, gz] (m/s², rad/s)
  GNSS: 3,        // Float64Array [lat, lon, alt, accuracy_m, speed_mps, heading_deg]
  DETECTIONS: 4,  // UTF-8 JSON array of detections computed on the sensor itself
  WEBP: 5,        // compressed camera image (WebP)
});

/** JSON message types exchanged over text frames. */
export const MessageType = Object.freeze({
  HELLO: 'hello',             // sensor/vehicle -> core: who am I, what can I do
  CONFIG: 'config',           // core -> sensor: fps / quality / scale to use
  CONTROL: 'control',         // core -> vehicle: steer / accel command
  SIM_STATE: 'sim_state',     // simulator -> core: pose, speed, detections
  STATUS: 'status',           // core -> viewer apps: system snapshot
  DESTINATION: 'destination', // app -> core -> vehicle: where to go
  ENGAGE: 'engage',           // app -> core: arm / disarm autopilot
  OVERRIDE: 'override',       // vehicle -> core: driver took over
  EVENT: 'event',             // anyone -> core: noteworthy event (hazard, disengagement)
  ROUTE: 'route',             // core -> vehicle/viewers: the active route geometry
  VIDEO: 'video',             // simulator -> core: the next binary frame is from this camera ({camera})
  PING: 'ping',
  PONG: 'pong',
});

/** Where a sensor is mounted on the vehicle. Angles in degrees, positive yaw = to the right. */
export const MountPresets = Object.freeze({
  front: { yaw: 0, pitch: 4, x: 1.8, y: 0, z: 1.3, priority: 5 },
  rear: { yaw: 180, pitch: 6, x: -2.0, y: 0, z: 1.1, priority: 3 },
  left: { yaw: -90, pitch: 6, x: 0.5, y: -0.9, z: 1.2, priority: 3 },
  right: { yaw: 90, pitch: 6, x: 0.5, y: 0.9, z: 1.2, priority: 3 },
  'front-left': { yaw: -45, pitch: 5, x: 1.6, y: -0.8, z: 1.2, priority: 4 },
  'front-right': { yaw: 45, pitch: 5, x: 1.6, y: 0.8, z: 1.2, priority: 4 },
  cabin: { yaw: 180, pitch: 10, x: 0.3, y: 0, z: 1.3, priority: 1 },
});

/**
 * Encode a binary frame.
 * @param {{kind:number, seq?:number, timestamp?:number, width?:number, height?:number}} header
 * @param {Uint8Array|ArrayBuffer|ArrayBufferView} payload
 * @returns {Uint8Array}
 */
export function encodeFrame(header, payload) {
  const body = toBytes(payload);
  const out = new Uint8Array(HEADER_BYTES + body.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, MAGIC, true);
  dv.setUint8(2, PROTOCOL_VERSION);
  dv.setUint8(3, header.kind);
  dv.setUint32(4, (header.seq ?? 0) >>> 0, true);
  dv.setFloat64(8, header.timestamp ?? Date.now(), true);
  dv.setUint16(16, header.width ?? 0, true);
  dv.setUint16(18, header.height ?? 0, true);
  dv.setUint32(20, body.byteLength, true);
  out.set(body, HEADER_BYTES);
  return out;
}

/**
 * Decode a binary frame. The returned payload is a zero-copy view into `data`.
 * @param {Uint8Array|ArrayBuffer} data
 */
export function decodeFrame(data) {
  const bytes = toBytes(data);
  if (bytes.byteLength < HEADER_BYTES) throw new ProtocolError('frame shorter than header');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(0, true) !== MAGIC) throw new ProtocolError('bad magic');
  const version = dv.getUint8(2);
  if (version !== PROTOCOL_VERSION) throw new ProtocolError(`unsupported version ${version}`);
  const length = dv.getUint32(20, true);
  if (HEADER_BYTES + length > bytes.byteLength) throw new ProtocolError('truncated payload');
  return {
    version,
    kind: dv.getUint8(3),
    seq: dv.getUint32(4, true),
    timestamp: dv.getFloat64(8, true),
    width: dv.getUint16(16, true),
    height: dv.getUint16(18, true),
    payload: bytes.subarray(HEADER_BYTES, HEADER_BYTES + length),
  };
}

/** Encode an IMU sample frame. */
export function encodeImu({ ax, ay, az, gx = 0, gy = 0, gz = 0 }, seq = 0, timestamp = Date.now()) {
  return encodeFrame({ kind: FrameKind.IMU, seq, timestamp }, new Float32Array([ax, ay, az, gx, gy, gz]));
}

/** Encode a GNSS fix frame. */
export function encodeGnss({ lat, lon, alt = 0, accuracy = 0, speed = 0, heading = 0 }, seq = 0, timestamp = Date.now()) {
  return encodeFrame({ kind: FrameKind.GNSS, seq, timestamp }, new Float64Array([lat, lon, alt, accuracy, speed, heading]));
}

/** Decode the payload of an IMU or GNSS frame into a plain object. */
export function decodeSample(frame) {
  // Copy so the typed array is aligned regardless of the source buffer offset.
  const copy = new Uint8Array(frame.payload).buffer; // (Buffer#slice would not copy in Node)
  if (frame.kind === FrameKind.IMU) {
    const [ax, ay, az, gx, gy, gz] = new Float32Array(copy);
    return { ax, ay, az, gx, gy, gz };
  }
  if (frame.kind === FrameKind.GNSS) {
    const [lat, lon, alt, accuracy, speed, heading] = new Float64Array(copy);
    return { lat, lon, alt, accuracy, speed, heading };
  }
  if (frame.kind === FrameKind.DETECTIONS) {
    return JSON.parse(new TextDecoder().decode(frame.payload));
  }
  throw new ProtocolError(`frame kind ${frame.kind} has no sample decoder`);
}

/** Serialize a JSON control/text message, validating the `type` field. */
export function encodeMessage(type, body = {}) {
  if (!Object.values(MessageType).includes(type)) throw new ProtocolError(`unknown message type ${type}`);
  return JSON.stringify({ type, t: Date.now(), ...body });
}

/** Parse a JSON text message. Returns null for malformed input instead of throwing. */
export function parseMessage(text) {
  try {
    const msg = JSON.parse(typeof text === 'string' ? text : new TextDecoder().decode(toBytes(text)));
    return msg && typeof msg.type === 'string' ? msg : null;
  } catch {
    return null;
  }
}

export class ProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProtocolError';
  }
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new ProtocolError('payload must be bytes');
}
