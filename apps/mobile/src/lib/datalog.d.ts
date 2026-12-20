declare module '@talos/datalog' {
  export type Record = { t: number; type: string; [k: string]: unknown };
  export interface Metrics {
    score: number;
    grade: string;
    accepted: boolean;
    breakdown: { [part: string]: number };
    issues: { level: string; code: string; message: string; hint?: string }[];
    gps: { [k: string]: any };
    imu: { [k: string]: any };
    content: { durationS: number; distanceM: number; [k: string]: any };
    driving: { events: { kind: string; t: number; value?: number }[]; [k: string]: any };
    [k: string]: any;
  }
  export function createManifest(init?: object): any;
  export function computeMetrics(manifest: any, records: Record[]): Metrics;
  export function validateRecord(r: Record): string | null;
  export const THRESHOLDS: { [k: string]: number };
  export class DriveLog {
    constructor(manifest?: any, records?: Record[], files?: Map<string, Uint8Array>);
    manifest: any;
    records: Record[];
    files: Map<string, Uint8Array>;
    metrics?: Metrics;
    removed?: any;
    finalize(): this;
    validate(): { ok: boolean; errors: { path: string; message: string }[]; warnings: any[] };
    privacy(opts: { trimEndsM?: number; zones?: { lat: number; lon: number; radiusM: number }[]; coarsenTime?: boolean }): DriveLog;
    toZip(): Uint8Array;
  }
}
