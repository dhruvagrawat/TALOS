import AsyncStorage from '@react-native-async-storage/async-storage';

export interface Settings {
  /** 'demo' runs the built-in simulated car; 'core' connects to TALOS Core */
  source: 'demo' | 'core';
  coreUrl: string;
  fleetUrl: string;
  /** optional bearer token if the fleet server sets FLEET_CONTRIB_TOKEN */
  fleetToken: string;
  handle: string;
  license: 'CC-BY-4.0' | 'CC0-1.0' | 'CC-BY-SA-4.0' | 'ODbL-1.0';
  vehicleMake: string;
  vehicleModel: string;
  /** metres above the road of the phone (dashcam) mount */
  mountHeight: number;
  /** metres dropped from both ends of every recorded drive */
  trimEndsM: number;
  city: string;
  keepAwake: boolean;
  /** circles (home, work…) that are cut out of every drive before it leaves the phone */
  privateZones: { name: string; lat: number; lon: number; radiusM: number }[];
  units: 'kmh' | 'mph';
  /** XYZ tile URL for the map; empty = openstreetmap.org (darkened) */
  mapTiles: string;
}

export const DEFAULTS: Settings = {
  source: 'demo',
  coreUrl: '',
  fleetUrl: '',
  fleetToken: '',
  handle: '',
  license: 'CC-BY-4.0',
  vehicleMake: '',
  vehicleModel: '',
  mountHeight: 1.25,
  trimEndsM: 200,
  city: 'New Delhi',
  keepAwake: true,
  privateZones: [],
  units: 'kmh',
  mapTiles: '',
};

const KEY = 'talos.settings.v1';

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw);
    return sanitize({ ...DEFAULTS, ...parsed });
  } catch {
    return DEFAULTS;
  }
}

export async function saveSettings(s: Settings) {
  await AsyncStorage.setItem(KEY, JSON.stringify(sanitize(s)));
}

export function sanitize(s: Settings): Settings {
  const num = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  return {
    ...s,
    source: s.source === 'core' ? 'core' : 'demo',
    coreUrl: String(s.coreUrl ?? '').trim(),
    fleetUrl: String(s.fleetUrl ?? '').trim().replace(/\/+$/, ''),
    fleetToken: String(s.fleetToken ?? '').trim(),
    handle: String(s.handle ?? '').trim().slice(0, 40),
    mountHeight: num(s.mountHeight, 0.3, 4, DEFAULTS.mountHeight),
    trimEndsM: num(s.trimEndsM, 0, 2000, DEFAULTS.trimEndsM),
    units: s.units === 'mph' ? 'mph' : 'kmh',
    mapTiles: /^https:\/\/\S+\{z\}\S*$/.test(String(s.mapTiles ?? '').trim()) ? String(s.mapTiles).trim() : '',
    privateZones: Array.isArray(s.privateZones)
      ? s.privateZones.filter((z) => Number.isFinite(z?.lat) && Number.isFinite(z?.lon)).map((z) => ({ name: String(z.name ?? 'Zone').slice(0, 30), lat: z.lat, lon: z.lon, radiusM: num(z.radiusM, 50, 5000, 300) }))
      : [],
  };
}
