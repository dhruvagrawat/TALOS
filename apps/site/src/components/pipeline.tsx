import { motion } from 'motion/react';
import { Camera, ScanEye, Radar, Route, ShieldCheck, Gauge } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The driving loop as an animated beam diagram: four cameras feed perception,
 * which feeds tracking, planning, the safety supervisor and the actuators.
 */
const W = 960;
const H = 360;
const cams = ['Front', 'Left', 'Right', 'Rear'].map((name, i) => ({ name, x: 70, y: 60 + i * 80 }));
const stages = [
  { id: 'perc', name: 'Perception', sub: 'boxes → 3D', x: 300, y: 180, icon: <ScanEye className="size-4" /> },
  { id: 'track', name: 'Tracking', sub: 'multi-camera', x: 470, y: 180, icon: <Radar className="size-4" /> },
  { id: 'plan', name: 'Planning', sub: 'lane · signals · yield', x: 640, y: 180, icon: <Route className="size-4" /> },
  { id: 'safe', name: 'Safety', sub: 'supervisor', x: 810, y: 110, icon: <ShieldCheck className="size-4" /> },
  { id: 'act', name: 'Actuators', sub: 'steer · accel', x: 810, y: 250, icon: <Gauge className="size-4" /> },
];

function Beam({ d, delay = 0, color = '#2ee6d6' }: { d: string; delay?: number; color?: string }) {
  return (
    <>
      <path d={d} stroke="rgba(255,255,255,0.08)" strokeWidth="1.5" fill="none" />
      <motion.path
        d={d}
        stroke={color}
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        strokeDasharray="40 600"
        initial={{ strokeDashoffset: 640 }}
        animate={{ strokeDashoffset: 0 }}
        transition={{ duration: 2.4, delay, repeat: Infinity, ease: 'linear', repeatDelay: 0.4 }}
        style={{ filter: `drop-shadow(0 0 6px ${color})` }}
      />
    </>
  );
}

function Node({ x, y, children, wide }: { x: number; y: number; children: ReactNode; wide?: boolean }) {
  const w = wide ? 132 : 104;
  return (
    <foreignObject x={x - w / 2} y={y - 27} width={w} height={54}>
      <div className="flex h-full items-center gap-2 rounded-xl border border-white/12 bg-[#0e1318] px-2.5 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]">{children}</div>
    </foreignObject>
  );
}

export function Pipeline() {
  const curve = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;
  return (
    <div className="relative w-full overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[720px]" role="img" aria-label="TALOS driving loop: four cameras feed perception, tracking and planning; the safety supervisor checks every command before it reaches the actuators.">
        {cams.map((c, i) => (
          <Beam key={c.name} d={curve(c.x + 52, c.y, stages[0].x - 66, stages[0].y)} delay={i * 0.35} />
        ))}
        <Beam d={`M${stages[0].x + 66},180 L${stages[1].x - 66},180`} delay={0.8} />
        <Beam d={`M${stages[1].x + 66},180 L${stages[2].x - 66},180`} delay={1.1} />
        <Beam d={curve(stages[2].x + 66, 180, stages[3].x - 66, 110)} delay={1.4} color="#ffb020" />
        <Beam d={`M${stages[3].x},137 L${stages[4].x},223`} delay={1.8} color="#ffb020" />
        {cams.map((c) => (
          <Node key={c.name} x={c.x} y={c.y}>
            <Camera className="size-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-white">{c.name}</div>
              <div className="font-mono text-[10px] text-mute">any camera</div>
            </div>
          </Node>
        ))}
        {stages.map((s) => (
          <Node key={s.id} x={s.x} y={s.y} wide>
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-accent">{s.icon}</span>
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-white">{s.name}</div>
              <div className="truncate font-mono text-[10px] text-mute">{s.sub}</div>
            </div>
          </Node>
        ))}
      </svg>
    </div>
  );
}
