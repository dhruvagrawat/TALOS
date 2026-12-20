// Same palette as the website (apps/site), tuned for an OLED phone in a car:
// near-black background, one accent, and traffic-light colours that only ever
// mean what they mean on the road.
export const C = {
  ink: '#07090b',
  ink2: '#0c1014',
  ink3: '#12171c',
  ink4: '#192028',
  line: 'rgba(255,255,255,0.08)',
  line2: 'rgba(255,255,255,0.14)',
  fg: '#eef2f5',
  fg2: '#b6c1ca',
  mute: '#7f8c97',
  accent: '#2ee6d6',
  accent2: '#4aa3ff',
  signal: '#ffb020',
  stop: '#ff4d3d',
  go: '#2bd97c',
};

export const mono = 'monospace';

export const SAFETY_COLOR: Record<string, string> = {
  DISENGAGED: C.mute,
  ENGAGED: C.go,
  DEGRADED: C.signal,
  MRM: C.stop,
  FAULT: C.stop,
};

export const MODE_LABEL: Record<string, string> = {
  IDLE: 'Waiting for route',
  CRUISE: 'Cruising',
  FOLLOW: 'Following',
  YIELD: 'Yielding',
  STOP_SIGNAL: 'Stopping for signal',
  CAUTION: 'Caution',
  AEB: 'Emergency braking',
  ARRIVING: 'Arriving',
  ARRIVED: 'Arrived',
};

export const MODE_COLOR: Record<string, string> = {
  IDLE: C.mute,
  CRUISE: C.accent,
  FOLLOW: C.accent2,
  YIELD: C.signal,
  STOP_SIGNAL: C.signal,
  CAUTION: C.signal,
  AEB: C.stop,
  ARRIVING: C.go,
  ARRIVED: C.go,
};
