import { ArrowRight, ArrowUpRight, Camera, Cpu, ShieldCheck, Map as MapIcon, Smartphone, Database, BrainCircuit, TrafficCone, Satellite, Gauge, Upload, Compass, Laptop, Layers, Zap } from 'lucide-react';
import { Page } from '../components/layout';
import { Pipeline } from '../components/pipeline';
import { GithubIcon } from '../components/icons';
import { Accordion, Badge, Button, Clip, CodeBlock, Frame, Marquee, NumberTicker, Reveal, SectionHeading, SpotlightCard } from '../components/ui/primitives';
import { LINKS, SITE } from '../lib/site';
import type { WorldStats } from '../types';

export function Home({ stats }: { stats: WorldStats }) {
  return (
    <Page path="/">
      <Hero stats={stats} />
      <Strip stats={stats} />
      <HowItDrives />
      <Features />
      <Delhi stats={stats} />
      <DataSection />
      <AiSection />
      <MobileSection />
      <QuickStart />
      <Faq />
      <Cta />
    </Page>
  );
}

function Hero({ stats }: { stats: WorldStats }) {
  return (
    <section className="relative overflow-hidden pt-32 sm:pt-40">
      <div aria-hidden className="bg-grid mask-radial pointer-events-none absolute inset-0 opacity-70" />
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-[-260px] h-[620px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(46,230,214,0.16),transparent)]" />
      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal className="flex justify-center">
          <a href={LINKS.drive} className="group inline-flex items-center gap-2 rounded-full border border-line-2 bg-white/[0.03] py-1 pl-1 pr-3 text-[12.5px] text-fg-2 transition hover:border-white/25">
            <Badge tone="accent" dot>
              NEW
            </Badge>
            New Delhi, to scale, from OpenStreetMap
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </a>
        </Reveal>
        <Reveal delay={0.05}>
          <h1 className="mx-auto mt-7 max-w-4xl text-balance text-center font-display text-[2.7rem] font-bold leading-[1.02] tracking-[-0.035em] text-white sm:text-6xl lg:text-[4.6rem]">
            Self-driving from the cameras <span className="bg-gradient-to-r from-accent via-[#7fe9ff] to-accent-2 bg-clip-text text-transparent">you already have.</span>
          </h1>
        </Reveal>
        <Reveal delay={0.12}>
          <p className="mx-auto mt-6 max-w-2xl text-pretty text-center text-[17px] leading-relaxed text-fg-2 sm:text-lg">
            TALOS is an open autonomy stack built around ordinary cameras: phones, dashcams, GoPros. A Rust driving brain, a safety supervisor that always lets the human win, a driver app, a fleet server, and a simulator of real Delhi streets that runs in your browser.
          </p>
        </Reveal>
        <Reveal delay={0.18} className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <Button href={LINKS.drive} size="lg">
            Drive New Delhi <ArrowRight className="size-4" />
          </Button>
          <Button href="/docs/" variant="secondary" size="lg">
            Read the docs
          </Button>
          <Button href={SITE.repo} variant="ghost" size="lg" external>
            <GithubIcon className="size-4" /> GitHub
          </Button>
        </Reveal>
        <Reveal delay={0.25} y={40} className="relative mx-auto mt-16 max-w-6xl">
          <Frame url="talos.dhruvagrawat.com/apps/web/sim/delhi.html">
            <div className="relative">
              <Clip name="delhi" alt="TALOS driving itself through New Delhi in the simulator, with vehicle telemetry on the left and autonomy data on the right" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-ink/70 to-transparent" />
            </div>
          </Frame>
          <FloatChip className="-left-4 top-24 hidden lg:flex" label="Planner" value="Stop · signal" tone="signal" />
          <FloatChip className="-right-6 top-44 hidden lg:flex" label="Brain tick" value="0.2 ms · WASM" tone="accent" />
          <FloatChip className="-left-8 bottom-16 hidden lg:flex" label="Roads loaded" value={`${stats.roadsKm.toLocaleString()} km`} tone="go" />
        </Reveal>
      </div>
    </section>
  );
}

function FloatChip({ label, value, tone, className }: { label: string; value: string; tone: 'accent' | 'signal' | 'go'; className?: string }) {
  const color = { accent: 'bg-accent', signal: 'bg-signal', go: 'bg-go' }[tone];
  return (
    <div className={`absolute z-10 items-center gap-3 rounded-xl border border-line-2 bg-ink-2/90 px-3.5 py-2.5 shadow-2xl backdrop-blur ${className}`}>
      <span className={`size-2 animate-pulse-dot rounded-full ${color}`} />
      <div>
        <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-mute">{label}</div>
        <div className="font-mono text-[13px] text-white">{value}</div>
      </div>
    </div>
  );
}

function Strip({ stats }: { stats: WorldStats }) {
  const items = [
    { v: stats.roadsKm, label: 'km of real Delhi roads', suffix: '' },
    { v: stats.signals, label: 'traffic signals', suffix: '' },
    { v: stats.lamps, label: 'street lamps', suffix: '' },
    { v: stats.buildings, label: 'buildings', suffix: '' },
    { v: 3, label: 'µs per native brain cycle', suffix: '', prefix: '1–' },
  ];
  return (
    <section className="relative mx-auto mt-24 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
        {items.map((it) => (
          <div key={it.label} className="bg-ink px-6 py-7">
            <div className="font-display text-3xl font-semibold text-white sm:text-[2.1rem]">
              <NumberTicker value={it.v} prefix={it.prefix} suffix={it.suffix} />
            </div>
            <div className="mt-1.5 text-[13px] text-mute">{it.label}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItDrives() {
  const cols = [
    { t: 'Sees with cameras', d: 'Each camera declares where it is mounted and its field of view. Detections become ranged 3D objects through the real camera geometry: no lidar, no HD map.' },
    { t: 'Thinks in Rust', d: 'Tracking, planning and the safety state machine compile to native code for TALOS Core and to WebAssembly for the browser. Same code, same decisions.' },
    { t: 'Yields to people', d: 'Any pedal or steering input disengages instantly. A missing camera, a late frame or a fault triggers a controlled stop, not a guess.' },
  ];
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8" id="how">
      <SectionHeading eyebrow="The driving loop" title="From pixels to a steering angle, twenty times a second.">
        Every cycle runs the same pipeline in the simulator, on a laptop server and on the road. Only the cameras change.
      </SectionHeading>
      <Reveal className="mt-14 rounded-3xl border border-line bg-ink-2/50 p-4 sm:p-8">
        <Pipeline />
      </Reveal>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {cols.map((c, i) => (
          <Reveal key={c.t} delay={i * 0.06}>
            <div className="h-full rounded-2xl border border-line p-6">
              <div className="font-mono text-[11px] text-accent">0{i + 1}</div>
              <h3 className="mt-3 text-lg font-semibold text-white">{c.t}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-fg-2">{c.d}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function Features() {
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <SectionHeading eyebrow="What's inside" title="One repository. Every piece of a self-driving car you can actually run.">
        Hardware-agnostic by design: bring a phone, a dashcam or a capture card, and a drive-by-wire interface when you're ready for a closed course.
      </SectionHeading>
      <div className="mt-14 grid auto-rows-[minmax(220px,auto)] gap-4 md:grid-cols-6">
        <SpotlightCard className="md:col-span-4 md:row-span-2">
          <div className="flex h-full flex-col">
            <div className="p-7">
              <FeatureTitle icon={<MapIcon className="size-4" />} title="A to-scale New Delhi" />
              <p className="mt-3 max-w-lg text-[14.5px] leading-relaxed text-fg-2">Flyovers on piers, underpasses, Metro viaducts and stations, every mapped signal and street lamp. Left-hand traffic with autos, bikes and DTC buses. The car is a real vehicle model with tyres, a gearbox, ABS and traction control.</p>
            </div>
            <div className="mt-auto overflow-hidden border-t border-line">
              <Clip name="delhi-heli" alt="Aerial chase view of TALOS driving through South Delhi, rebuilt from OpenStreetMap" />
            </div>
          </div>
        </SpotlightCard>
        <SpotlightCard className="md:col-span-2">
          <div className="p-7">
            <FeatureTitle icon={<Cpu className="size-4" />} title="Rust brain" />
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">1–3 µs per decision natively; about 0.2 ms in the browser through WebAssembly, including the simulated detector.</p>
            <div className="mt-5 space-y-2 font-mono text-[11.5px]">
              <Bar label="native" pct={4} value="2 µs" />
              <Bar label="wasm" pct={22} value="0.2 ms" />
              <Bar label="budget" pct={100} value="50 ms" dim />
            </div>
          </div>
        </SpotlightCard>
        <SpotlightCard className="md:col-span-2" glow="rgba(255,176,32,0.12)">
          <div className="p-7">
            <FeatureTitle icon={<ShieldCheck className="size-4" />} title="Safety supervisor" tone="signal" />
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">Deterministic state machine: ENGAGED → DEGRADED → minimum-risk stop. Rate limits on every command; the human always overrides.</p>
            <div className="mt-5 flex flex-wrap gap-1.5">
              {['ENGAGED', 'DEGRADED', 'MRM', 'FAULT'].map((s, i) => (
                <Badge key={s} tone={(['go', 'signal', 'stop', 'stop'] as const)[i]}>
                  {s}
                </Badge>
              ))}
            </div>
          </div>
        </SpotlightCard>
        <SpotlightCard className="md:col-span-2">
          <div className="p-7">
            <FeatureTitle icon={<Camera className="size-4" />} title="Any camera" />
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">Phones and laptops become camera nodes from a browser tab. IP cams, USB and HDMI capture join over the same WebSocket protocol.</p>
          </div>
        </SpotlightCard>
        <SpotlightCard className="md:col-span-2">
          <div className="p-7">
            <FeatureTitle icon={<Database className="size-4" />} title="Open driving data" />
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">The TALOS Drive Log format: GPS, IMU, vehicle state and frames in one zip, scored for quality, calibrated, privacy-trimmed.</p>
          </div>
        </SpotlightCard>
        <SpotlightCard className="md:col-span-2">
          <div className="p-7">
            <FeatureTitle icon={<BrainCircuit className="size-4" />} title="Train on a laptop" />
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">Imitation learning, DAgger and PPO against the simulator, detector fine-tuning, ONNX export and a local RAG assistant, all on CPU.</p>
          </div>
        </SpotlightCard>
      </div>
      <Marquee className="mt-10" duration={45}>
        {['WebSocket camera protocol', 'Monocular ranging', 'Multi-camera tracking', 'Signal-aware planning', 'Pedestrian yield', 'AEB', 'OSM routing', 'Lane-level paths', 'Fleet hazard map', 'Drive-log metrics', 'Mount calibration', 'ONNX export', 'Ollama RAG', 'Expo driver app'].map((t) => (
          <span key={t} className="whitespace-nowrap rounded-full border border-line px-4 py-2 font-mono text-[12px] text-fg-2">
            {t}
          </span>
        ))}
      </Marquee>
    </section>
  );
}

function FeatureTitle({ icon, title, tone = 'accent' }: { icon: React.ReactNode; title: string; tone?: 'accent' | 'signal' }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={`grid size-8 place-items-center rounded-lg border ${tone === 'accent' ? 'border-accent/25 bg-accent/10 text-accent' : 'border-signal/25 bg-signal/10 text-signal'}`}>{icon}</span>
      <h3 className="text-[17px] font-semibold text-white">{title}</h3>
    </div>
  );
}

function Bar({ label, pct, value, dim }: { label: string; pct: number; value: string; dim?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 text-mute">{label}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
        <span className={`block h-full rounded-full ${dim ? 'bg-white/15' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="w-14 text-right text-fg-2">{value}</span>
    </div>
  );
}

function Delhi({ stats }: { stats: WorldStats }) {
  const facts = [
    { icon: <TrafficCone className="size-4" />, k: `${stats.signals.toLocaleString()} signals`, d: 'Clustered into junction controllers with two-phase plans, near- and far-side heads.' },
    { icon: <Layers className="size-4" />, k: `${stats.flyoverWays.toLocaleString()} flyover segments`, d: 'Decks at real heights with ramps, parapets and piers; the car knows which level it is on.' },
    { icon: <Satellite className="size-4" />, k: `${stats.metroLines} Metro lines`, d: 'Elevated viaducts, underground sections and stations from OpenStreetMap relations.' },
    { icon: <Zap className="size-4" />, k: `${stats.lamps.toLocaleString()} street lamps`, d: 'Mapped lamps plus poles every 30–35 m on lit roads; light pools at night.' },
  ];
  return (
    <section className="relative mt-36 overflow-hidden border-y border-line bg-ink-2/40 py-24">
      <div aria-hidden className="bg-dots pointer-events-none absolute inset-0 opacity-50 mask-fade-y" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 sm:px-8 lg:grid-cols-[1fr_1.15fr]">
        <div>
          <SectionHeading eyebrow="Simulator" title="Drive the real New Delhi. Or let TALOS drive it.">
            Built from OpenStreetMap data, to scale, streamed in 512 m tiles around the car. Pick India Gate, AIIMS or the airport and watch the autopilot route there, stop for signals and yield to people crossing.
          </SectionHeading>
          <div className="mt-9 grid gap-3 sm:grid-cols-2">
            {facts.map((f) => (
              <div key={f.k} className="rounded-2xl border border-line bg-ink/60 p-4">
                <div className="flex items-center gap-2 text-accent">
                  {f.icon}
                  <span className="text-[14px] font-semibold text-white">{f.k}</span>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-mute">{f.d}</p>
              </div>
            ))}
          </div>
          <div className="mt-9 flex flex-wrap gap-3">
            <Button href={LINKS.drive}>
              Start driving <ArrowUpRight className="size-4" />
            </Button>
            <Button href="/simulator/" variant="secondary">
              How the simulator works
            </Button>
          </div>
        </div>
        <Reveal y={30}>
          <Frame url="delhi.html · Outer Circle, Connaught Place">
            <Clip name="delhi-panels" alt="The Delhi simulator with vehicle telemetry: speed, speed limit, rpm, gear, pedals, steering and the friction circle on the left; planner, next signal, camera feeds and tracked objects on the right" />
          </Frame>
          <div className="mt-3 grid grid-cols-3 gap-3 font-mono text-[11.5px] text-mute">
            <span className="flex items-center gap-1.5">
              <Gauge className="size-3.5" /> vehicle dynamics
            </span>
            <span className="flex items-center gap-1.5">
              <Compass className="size-3.5" /> left-hand traffic
            </span>
            <span className="flex items-center gap-1.5">
              <Upload className="size-3.5" /> records drive logs
            </span>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function DataSection() {
  const steps = [
    { n: '01', t: 'Mount', d: 'Phone or dashcam behind the mirror, level, lens clear of the wiper sweep.' },
    { n: '02', t: 'Calibrate', d: 'Thirty seconds parked: gravity gives pitch and roll; the first straight gives yaw.' },
    { n: '03', t: 'Drive', d: 'GPS, IMU and frames are logged together. Events like hard braking are found for you.' },
    { n: '04', t: 'Contribute', d: 'Ends are privacy-trimmed, the log is scored, and good drives join the open dataset.' },
  ];
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <div className="grid gap-14 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <SectionHeading eyebrow="Contribute data" title="Your commute can teach a car to drive in India.">
            Record with the TALOS app or import your dashcam footage. Every drive gets a quality report: GPS accuracy, IMU noise, camera frame timing and mount calibration.
          </SectionHeading>
          <ol className="mt-10 space-y-3">
            {steps.map((s) => (
              <li key={s.n} className="flex gap-4 rounded-2xl border border-line p-4 transition hover:border-line-2">
                <span className="font-mono text-[12px] text-accent">{s.n}</span>
                <div>
                  <div className="font-semibold text-white">{s.t}</div>
                  <p className="mt-0.5 text-[14px] text-fg-2">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button href="/contribute/#record">How to record</Button>
            <Button href="/data/" variant="secondary">
              Drive-log format
            </Button>
          </div>
        </div>
        <Reveal y={30}>
          <ReportCard />
        </Reveal>
      </div>
    </section>
  );
}

function ReportCard() {
  const rows: [string, string, 'go' | 'signal' | 'default'][] = [
    ['GPS', '10 Hz · 2.4 m p50', 'go'],
    ['IMU', '50 Hz · gravity 9.81', 'go'],
    ['Mount', 'pitch −4.8° · roll 0.3°', 'go'],
    ['Yaw alignment', '−9.6° · high confidence', 'go'],
    ['Clock offset', '+120 ms (corrected)', 'signal'],
    ['Camera', '29.7 fps · 0.4% dropped', 'go'],
    ['Events', '3 hard brakes · 1 harsh turn', 'default'],
    ['Privacy', 'first & last 200 m trimmed', 'go'],
  ];
  return (
    <div className="rounded-3xl border border-line-2 bg-gradient-to-b from-ink-3 to-ink-2 p-6 shadow-[0_30px_100px_-40px_rgba(46,230,214,0.25)]">
      <div className="flex items-center justify-between">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-mute">Drive report</div>
          <div className="mt-1 font-mono text-[13px] text-fg-2">ring-road-morning.talos.zip</div>
        </div>
        <div className="grid size-16 place-items-center rounded-2xl border border-accent/30 bg-accent/10 font-display text-3xl font-bold text-accent">A</div>
      </div>
      <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full w-[88%] rounded-full bg-gradient-to-r from-accent to-accent-2" />
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[11px] text-mute">
        <span>score 88 / 100</span>
        <span>accepted for the dataset</span>
      </div>
      <dl className="mt-6 divide-y divide-line">
        {rows.map(([k, v, tone]) => (
          <div key={k} className="flex items-center justify-between py-2.5 text-[13.5px]">
            <dt className="text-mute">{k}</dt>
            <dd className="flex items-center gap-2 font-mono text-[12.5px] text-fg">
              {v}
              <span className={`size-1.5 rounded-full ${tone === 'go' ? 'bg-go' : tone === 'signal' ? 'bg-signal' : 'bg-white/30'}`} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AiSection() {
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <div className="grid items-start gap-14 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <SectionHeading eyebrow="AI / ML" title="A training lab that fits on a laptop.">
            Generate labelled data from the simulator, clone the Rust expert into a neural policy, improve it with DAgger or PPO, fine-tune a detector on your own drives, and gate every model on closed-loop driving scores before it ships.
          </SectionHeading>
          <ul className="mt-8 space-y-3 text-[14.5px] text-fg-2">
            {[
              ['Gym environment', 'the simulator as a Python environment, with the Rust brain as the expert'],
              ['Policies', 'behaviour cloning, DAgger and PPO; small MLPs that train on CPU in minutes'],
              ['Perception', 'YOLO-format datasets from sim and drive logs, ONNX export'],
              ['RAG assistant', 'ask questions about the docs and your drive logs with an open model through Ollama'],
            ].map(([k, v]) => (
              <li key={k} className="flex gap-3">
                <Laptop className="mt-0.5 size-4 shrink-0 text-accent" />
                <span>
                  <b className="font-semibold text-white">{k}:</b> {v}
                </span>
              </li>
            ))}
          </ul>
          <Button href="/ai/" className="mt-8">
            Explore the AI stack <ArrowRight className="size-4" />
          </Button>
        </div>
        <Reveal y={30}>
          <CodeBlock
            title="ml/ · runs on CPU"
            code={`# one-time setup
$ cd ml && python -m venv .venv && . .venv/bin/activate
$ pip install -e ".[train]"

# 1. drive the simulator with the expert, record 50k samples
$ talos-ml collect --episodes 200 --out data/expert

# 2. behaviour cloning (a few minutes on a laptop)
$ talos-ml train bc --data data/expert --out runs/bc

# 3. DAgger: let the student drive, the expert corrects
$ talos-ml train dagger --init runs/bc --iters 5

# 4. closed-loop evaluation gate, then export
$ talos-ml eval runs/dagger --episodes 50
$ talos-ml export runs/dagger --onnx models/policy.onnx

# ask the docs and your drives (local model)
$ talos-ml rag index && talos-ml rag ask "why did it brake at ITO?"`}
          />
        </Reveal>
      </div>
    </section>
  );
}

function MobileSection() {
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <div className="relative overflow-hidden rounded-3xl border border-line bg-gradient-to-br from-ink-3 via-ink-2 to-ink p-8 sm:p-12">
        <div aria-hidden className="bg-grid pointer-events-none absolute inset-0 opacity-40 mask-fade-y" />
        <div className="relative grid items-center gap-12 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="Driver app · Expo" title="Your car's cockpit, in your pocket.">
              An Android app (Expo Go) that connects to TALOS Core: live speed, autopilot state, camera feeds, the planned route on an OpenStreetMap map, hold-to-engage controls, hazard reports, and the drive recorder with calibration.
            </SectionHeading>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href="/mobile/">
                <Smartphone className="size-4" /> Get the app
              </Button>
              <Button href={LINKS.driverApp} variant="secondary">
                Open the web version
              </Button>
            </div>
          </div>
          <div className="relative mx-auto flex w-full max-w-[460px] justify-center">
            <div className="w-[56%] translate-x-6 translate-y-8 -rotate-3 overflow-hidden rounded-[2rem] border-[6px] border-[#1a2026] bg-ink opacity-90 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)]">
              <img src="/media/mobile-map.jpg" alt="TALOS app map screen: the planned route, the car and tracked objects" width={600} height={1222} loading="lazy" decoding="async" className="aspect-[600/1222] w-full object-cover" />
            </div>
            <div className="relative z-10 w-[56%] -translate-x-6 rotate-2 overflow-hidden rounded-[2rem] border-[6px] border-[#1a2026] bg-ink shadow-[0_40px_120px_-30px_rgba(46,230,214,0.35)]">
              <img src="/media/mobile-drive.jpg" alt="TALOS app drive screen: engaged, cruising, speed, signal and route remaining" width={600} height={1222} loading="lazy" decoding="async" className="aspect-[600/1222] w-full object-cover" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function QuickStart() {
  return (
    <section className="relative mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <div className="grid gap-12 lg:grid-cols-2">
        <SectionHeading eyebrow="Open source · MIT" title="Clone it, run it, change it.">
          Node 20 and a browser are all you need for the simulator. Rust is optional (the brain ships prebuilt as WebAssembly); Python only for training.
        </SectionHeading>
        <CodeBlock
          title="terminal"
          code={`$ git clone ${SITE.repo}.git && cd TALOS
$ npm install
$ npm run dev            # Core + web apps :8080 · fleet :8090
# open http://localhost:8080/apps/web/sim/delhi.html
$ npm test               # 50+ tests across brain, sim and services`}
        />
      </div>
    </section>
  );
}

function Faq() {
  const items = [
    { q: 'Can I put this in my car today?', a: 'Not on public roads. TALOS is research software and has no safety certification. The simulator, the driver app and the drive recorder are safe to use anywhere; actuating a real vehicle is for closed courses with a safety driver, following docs/SAFETY.md.' },
    { q: 'Why cameras only?', a: 'Because cameras are what people already own. A phone in a mount gives you a calibrated sensor with GPS and an IMU. TALOS is built so that adding a camera means declaring where it is and what it sees; nothing else changes.' },
    { q: 'How real is the Delhi simulator?', a: 'The roads, lanes, one-ways, flyovers, underpasses, Metro lines, signals and lamps come from OpenStreetMap at true scale. Building heights come from OSM where tagged and are estimated otherwise. The car follows a dynamic vehicle model, and the autopilot only sees what its four virtual cameras see.' },
    { q: 'What do I need to train models?', a: 'A laptop. The ML package uses PyTorch on CPU by default; behaviour cloning on simulator data trains in minutes. A GPU makes detector training faster but is not required.' },
    { q: 'What happens to the data I contribute?', a: 'Drive logs are scored and privacy-trimmed on your device before upload. Accepted drives are published under CC-BY-4.0 for anyone to train on; you can contribute under CC0 too. You can always record without uploading.' },
    { q: 'Is it free?', a: 'Yes. Everything in the repository is MIT licensed; map data is © OpenStreetMap contributors under the ODbL.' },
  ];
  return (
    <section className="relative mx-auto mt-36 max-w-4xl px-5 sm:px-8">
      <SectionHeading eyebrow="FAQ" title="Questions people ask first." align="center" />
      <Accordion className="mt-12" items={items} />
    </section>
  );
}

function Cta() {
  return (
    <section className="relative mx-auto my-36 max-w-7xl px-5 sm:px-8">
      <div className="relative overflow-hidden rounded-3xl border border-accent/20 px-8 py-16 text-center sm:py-20">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_50%_120%,rgba(46,230,214,0.22),transparent)]" />
        <div aria-hidden className="bg-grid pointer-events-none absolute inset-0 opacity-50 mask-radial" />
        <h2 className="relative mx-auto max-w-2xl text-balance font-display text-4xl font-bold leading-tight text-white sm:text-5xl">Take the wheel. Then let go.</h2>
        <p className="relative mx-auto mt-4 max-w-xl text-fg-2">Start at Connaught Place. Pick a destination. Press E.</p>
        <div className="relative mt-9 flex flex-wrap justify-center gap-3">
          <Button href={LINKS.drive} size="lg">
            Drive New Delhi <ArrowRight className="size-4" />
          </Button>
          <Button href="/contribute/" variant="secondary" size="lg">
            Contribute
          </Button>
        </div>
      </div>
    </section>
  );
}
