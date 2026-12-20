export const dash = '—';

export function speed(ms: number | undefined | null, units: 'kmh' | 'mph' = 'kmh'): string {
  if (!Number.isFinite(ms as number)) return dash;
  const v = (ms as number) * (units === 'mph' ? 2.23694 : 3.6);
  return String(Math.round(v));
}

export const speedUnit = (u: 'kmh' | 'mph') => (u === 'mph' ? 'mph' : 'km/h');

export function dist(m: number | undefined | null): string {
  if (!Number.isFinite(m as number)) return dash;
  const v = m as number;
  if (Math.abs(v) < 1000) return `${Math.round(v)} m`;
  return `${(v / 1000).toFixed(v < 10000 ? 2 : 1)} km`;
}

export function num(v: number | undefined | null, d = 0, suffix = ''): string {
  if (!Number.isFinite(v as number)) return dash;
  return `${(v as number).toFixed(d)}${suffix}`;
}

export function ago(ms: number | undefined | null): string {
  if (!Number.isFinite(ms as number)) return dash;
  const v = ms as number;
  if (v < 1000) return `${Math.round(v)} ms`;
  if (v < 60000) return `${(v / 1000).toFixed(1)} s`;
  return `${Math.round(v / 60000)} min`;
}

export function clock(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function duration(s: number | undefined | null): string {
  if (!Number.isFinite(s as number)) return dash;
  const v = Math.max(0, Math.round(s as number));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = v % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} kB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function compass(deg: number | null | undefined): string {
  if (!Number.isFinite(deg as number)) return dash;
  const d = (((deg as number) % 360) + 360) % 360;
  return `${Math.round(d)}° ${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8]}`;
}
