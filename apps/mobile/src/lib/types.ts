// Shapes of what TALOS Core sends on ws://<core>/ws/viewer (see docs/PROTOCOL.md).
// Every field is optional on purpose: an older or newer Core, a Core with no
// vehicle attached, or the demo feed may leave any of them out, and the UI must
// render a dash rather than crash.

export type LatLon = { lat: number; lon: number };

export type SafetyState = 'DISENGAGED' | 'ENGAGED' | 'DEGRADED' | 'MRM' | 'FAULT';

export interface SensorInfo {
  id: string;
  name?: string;
  source?: string;
  position?: string;
  kinds?: string[];
  width?: number;
  height?: number;
  fov?: number;
  stats?: { fps?: number; kbps?: number; latencyMs?: number; frames?: number; dropped?: number; ageMs?: number | null };
  detections?: number;
}

export interface Track {
  id?: number;
  cls?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  lat?: number;
  lon?: number;
}

export interface CoreEvent {
  t: number;
  type: string;
  message?: string;
}

export interface Plan {
  mode?: string;
  targetSpeed?: number;
  remaining?: number;
  lead?: { kind?: string; gap?: number; v?: number } | null;
  signal?: { distance?: number; state?: string } | null;
  aeb?: boolean;
  lateralError?: number;
}

export interface Status {
  type: 'status';
  t?: number;
  vehicle?: { adapter?: string; connected?: boolean };
  localization?: { source?: string | null; speed?: number; latLon?: LatLon | null; heading?: number | null; ageMs?: number | null };
  sensors?: SensorInfo[];
  perception?: { backend?: string; latencyMs?: number; errors?: number };
  fleet?: { url?: string; online?: boolean; queued?: number; sent?: number };
  bandwidthKbps?: number;
  safety?: { state?: SafetyState; reason?: string; health?: { ok?: boolean; missingCritical?: string[]; stale?: string[] } };
  plan?: Plan | null;
  command?: { steer?: number; accel?: number; active?: boolean } | null;
  tracks?: Track[];
  route?: { lengthM?: number; geometry?: LatLon[]; destination?: LatLon } | null;
  ride?: { id?: string; distanceM?: number; durationS?: number } | null;
  loop?: { hz?: number; tickMs?: number; engine?: string };
  events?: CoreEvent[];
}

export interface Hazard {
  id?: string;
  type?: string;
  lat: number;
  lon: number;
  count?: number;
  vehicles?: number;
  confidence?: number;
  lastSeen?: number;
}

export type LinkState = 'idle' | 'connecting' | 'open' | 'closed';

export const ACTIVE_STATES: SafetyState[] = ['ENGAGED', 'DEGRADED', 'MRM'];

export const HAZARDS = [
  { id: 'pothole', label: 'Pothole' },
  { id: 'speed_breaker', label: 'Speed breaker' },
  { id: 'waterlogging', label: 'Waterlogging' },
  { id: 'construction', label: 'Construction' },
  { id: 'accident', label: 'Accident' },
  { id: 'stalled_vehicle', label: 'Stalled vehicle' },
  { id: 'signal_out', label: 'Signal out' },
  { id: 'animal', label: 'Animal on road' },
] as const;
