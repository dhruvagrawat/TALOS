import { Camera, ScanEye, Radar, Route, ShieldCheck, Gauge } from 'lucide-react';

/**
 * The driving loop, left to right on wide screens and top to bottom on phones.
 * The safety stage is amber: it is the one that can overrule the others.
 */
const STAGES = [
  { name: 'Cameras', sub: 'front, left, right, rear: any camera that declares its mount and field of view', icon: Camera },
  { name: 'Perception', sub: 'boxes become ranged 3D objects through the camera geometry', icon: ScanEye },
  { name: 'Tracking', sub: 'one track per object across every camera that sees it', icon: Radar },
  { name: 'Planning', sub: 'lane path, speed limits, signals, yielding to people', icon: Route },
  { name: 'Safety', sub: 'checks every command; faults lead to a controlled stop', icon: ShieldCheck, safety: true },
  { name: 'Actuators', sub: 'steering, throttle and brake, rate-limited', icon: Gauge },
];

export function Pipeline() {
  return (
    <ol aria-label="The TALOS driving loop, in order" className="grid grid-cols-1 gap-2 md:grid-cols-6 md:gap-0">
      {STAGES.map(({ name, sub, icon: Icon, safety }, i) => (
        <li key={name} className="relative flex gap-3 md:flex-col md:gap-0 md:pr-4">
          <div className="flex items-center md:mb-4">
            <span className={`grid size-9 shrink-0 place-items-center rounded-[var(--radius-control)] border bg-ink ${safety ? 'border-signal/50 text-signal' : 'border-line-2 text-fg-2'}`}>
              <Icon className="size-4" aria-hidden />
            </span>
            {i < STAGES.length - 1 && (
              <span aria-hidden className="ml-3 hidden h-[2px] flex-1 overflow-hidden md:block">
                <svg width="100%" height="2" preserveAspectRatio="none" className="block">
                  <line x1="0" y1="1" x2="100%" y2="1" stroke="var(--color-line-2)" strokeWidth="2" strokeDasharray="8 8" />
                  <line x1="0" y1="1" x2="100%" y2="1" stroke="var(--color-engaged)" strokeWidth="2" className="route-pulse" style={{ animationDelay: `${i * 0.3}s` }} />
                </svg>
              </span>
            )}
          </div>
          <div className="min-w-0 pb-3 md:pb-0">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[11px] text-mute">{String(i + 1).padStart(2, '0')}</span>
              <span className={`text-[14.5px] font-semibold ${safety ? 'text-signal' : 'text-white'}`}>{name}</span>
            </div>
            <p className="mt-1 text-[13px] leading-snug text-fg-2">{sub}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
