import { ArrowRight, ArrowUpRight, Smartphone } from 'lucide-react';
import { Page } from '../components/layout';
import { Pipeline } from '../components/pipeline';
import { BarTable } from '../components/charts';
import { GithubIcon } from '../components/icons';
import { Accordion, Badge, Button, Clip, CodeBlock, Frame, Panel, Readout, SectionHeading } from '../components/ui/primitives';
import { LINKS, SITE } from '../lib/site';
import bench from '../data/brain-bench.json';
import type { WorldStats } from '../types';

const n = (v: number) => v.toLocaleString('en');

export function Home({ stats }: { stats: WorldStats }) {
  return (
    <Page path="/">
      <Hero />
      <Readouts stats={stats} />
      <Loop />
      <Delhi stats={stats} />
      <Path />
      <DataSection />
      <AiSection />
      <MobileSection />
      <QuickStart />
      <Faq />
      <Closing />
    </Page>
  );
}

/* ------------------------------------------------------------------ hero: text left, the real capture right */
function Hero() {
  return (
    <section className="mx-auto max-w-7xl px-5 pt-28 sm:px-8 sm:pt-36">
      <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div>
          <Badge tone="engaged" dot>
            Open source · MIT
          </Badge>
          <h1 className="mt-6 text-balance font-display text-[2.4rem] font-bold leading-[1.04] tracking-[-0.03em] text-white sm:text-[3.4rem]">Self-driving from the cameras you already have.</h1>
          <p className="mt-5 max-w-xl text-pretty text-[16.5px] leading-relaxed text-fg-2">
            TALOS is an autonomy stack built around ordinary cameras: phones, dashcams, webcams. It has a Rust driving brain, a safety supervisor that always lets the driver take over, an Android app, and a simulator of real New Delhi streets that runs in your browser.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button href={LINKS.drive} size="lg">
              Drive New Delhi <ArrowRight className="size-4" />
            </Button>
            <Button href="/docs/tutorial-01-drive-delhi/" variant="secondary" size="lg">
              Start the tutorials
            </Button>
            <Button href={SITE.repo} variant="ghost" size="lg" external>
              <GithubIcon className="size-4" /> Source
            </Button>
          </div>
          <p className="mt-6 text-[13px] text-mute">Research software, not certified for public roads.</p>
        </div>
        <Frame url="talos.dhruvagrawat.com/apps/web/sim/delhi.html">
          <Clip name="delhi" alt="TALOS driving itself through New Delhi in the simulator, with vehicle telemetry on the left and autonomy data on the right" />
        </Frame>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ real numbers from the compiled world */
function Readouts({ stats }: { stats: WorldStats }) {
  const items = [
    { value: n(stats.roadsKm), unit: 'km', label: 'Delhi roads' },
    { value: n(stats.signals), label: 'Traffic signals' },
    { value: n(stats.buildings), label: 'Buildings' },
    { value: n(stats.metroStations), label: 'Metro stations' },
  ];
  return (
    <section aria-label="The simulated city in numbers" className="mx-auto mt-20 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-2 gap-x-6 gap-y-8 border-y border-line py-8 lg:grid-cols-4">
        {items.map((it) => (
          <Readout key={it.label} value={it.value} unit={it.unit} label={it.label} />
        ))}
      </div>
      <p className="mt-3 text-[12px] text-mute">Counted from OpenStreetMap when the world is compiled; the simulator streams it in 512 m tiles.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ the driving loop + measured cycle time */
function Loop() {
  const typical = bench.scenes[0];
  const dense = bench.scenes[1];
  const rows = (s: typeof typical) => [
    { label: 'Rust, native', value: s.native.mean ?? 0, display: `${s.native.mean} µs`, detail: `p99 ${s.native.p99} µs` },
    { label: 'Rust → WebAssembly', value: s.wasm.mean ?? 0, display: `${s.wasm.mean} µs`, detail: `p99 ${s.wasm.p99} µs` },
    { label: 'JavaScript', value: s.js.mean ?? 0, display: `${s.js.mean} µs`, detail: `p99 ${s.js.p99} µs` },
  ];
  return (
    <section id="how" className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <SectionHeading eyebrow="The driving loop" title="Cameras in, steering out, twenty times a second.">
        The same loop runs in the simulator, on a laptop server and in a car. Only the cameras change.
      </SectionHeading>
      <Panel className="mt-10 p-5 sm:p-8">
        <Pipeline />
      </Panel>
      <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <div>
          <h3 className="text-[19px] font-semibold text-white">How long one cycle takes</h3>
          <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">
            Tracking, planning and the safety checks for one cycle, on a recorded drive. The budget at 20 Hz is 50,000 µs, so even the dense scene in JavaScript leaves more than 99.9% of it for the detector.
          </p>
          <p className="mt-3 text-[14.5px] leading-relaxed text-fg-2">
            Run it yourself with <code className="rounded-[4px] bg-ink-3 px-1.5 py-0.5 font-mono text-[12.5px] text-fg">npm run bench:brain</code>.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
          <BarTable caption={`Typical scene · ${typical.detections} detections per cycle`} unit="mean µs per cycle" rows={rows(typical)} source={`Hover a bar for the 99th percentile.`} />
          <BarTable caption={`Dense scene · ${dense.detections} detections per cycle`} unit="mean µs per cycle" rows={rows(dense)} source={`Measured ${bench.date} on ${bench.machine}, Node ${bench.node}, median of ${bench.passes} passes.`} />
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the simulator */
const CLASS_LABEL: Record<string, string> = {
  motorway: 'Motorway',
  trunk: 'Trunk (NH)',
  primary: 'Primary',
  secondary: 'Secondary',
  tertiary: 'Tertiary',
  unclassified: 'Unclassified',
  residential: 'Residential',
  service: 'Service',
};

function Delhi({ stats }: { stats: WorldStats }) {
  const net = stats.network;
  return (
    <section className="mt-28 border-y border-line bg-ink-2 py-20">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="min-w-0">
            <Frame url="delhi.html · Outer Circle, Connaught Place">
              <Clip name="delhi-panels" alt="The Delhi simulator with vehicle telemetry: speed, speed limit, rpm, gear, pedals, steering and the friction circle on the left; planner, next signal, camera feeds and tracked objects on the right" />
            </Frame>
            <dl className="mt-8 grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
              {[
                [`${n(stats.flyoverWays)} flyover segments`, 'Decks at their real heights, with ramps and piers. The car knows which level it is on.'],
                [`${stats.metroLines} Metro lines`, 'Elevated viaducts, underground sections and stations, from OpenStreetMap relations.'],
                ['Left-hand traffic', 'Autos, bikes and DTC buses drive on the left and stop for signals.'],
                ['A real vehicle model', 'Tyres, a gearbox, ABS and traction control. The autopilot only sees what its four virtual cameras see.'],
              ].map(([k, v]) => (
                <div key={k} className="border-l-2 border-line-2 pl-4">
                  <dt className="text-[14.5px] font-semibold text-white">{k}</dt>
                  <dd className="mt-1 text-[13.5px] leading-relaxed text-fg-2">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="min-w-0">
            <SectionHeading eyebrow="Simulator" title="Drive the real New Delhi, or let TALOS drive it.">
              Pick India Gate, AIIMS or the airport. The autopilot routes there, stops at signals and yields to people crossing.
            </SectionHeading>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href={LINKS.drive}>
                Start driving <ArrowUpRight className="size-4" />
              </Button>
              <Button href="/simulator/" variant="secondary">
                How the simulator works
              </Button>
            </div>
            <BarTable
              className="mt-12"
              caption="What the car can route on, by road class"
              unit="km"
              rows={(net?.byClass ?? []).map((r) => ({ label: CLASS_LABEL[r.cls] ?? r.cls, value: r.km, display: n(r.km), detail: `${((r.km / (net?.totalKm || 1)) * 100).toFixed(1)}% of the routable network` }))}
              empty="Compile the Delhi world (npm run osm:fetch, then npm run osm:compile) to see the road network."
              source={net ? `${n(net.totalKm)} km in the connected road graph, summed from its edges at build time. Link roads count with their class. The ${n(stats.roadsKm)} km total above also counts isolated pieces, such as car parks, that the router drops.` : 'From the compiled road graph.'}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ a path through the tutorials, with their real times */
const PATH = [
  { slug: '01-drive-delhi', title: 'Drive New Delhi in your browser', time: '10 min', need: 'a browser' },
  { slug: '02-run-the-stack', title: 'Run the whole stack', time: '15 min', need: 'Node 20' },
  { slug: '03-phone-as-camera', title: 'Turn a phone into a camera', time: '20 min', need: 'a phone or webcam' },
  { slug: '04-mobile-app', title: 'Control the car from the app', time: '20 min', need: 'an Android phone' },
  { slug: '07-train-a-policy', title: 'Train a driving policy', time: '30 min', need: 'Python, no GPU' },
  { slug: '12-change-the-brain', title: 'Change the Rust brain', time: '30 min', need: 'Rust' },
];

function Path() {
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <div>
          <SectionHeading eyebrow="Where to start" title="Ten minutes to your first drive." />
          <p className="mt-4 text-[15px] leading-relaxed text-fg-2">Each tutorial ends with something working. Start at the top; stop wherever you have what you came for.</p>
          <a href="/docs/#tutorials" className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-medium text-engaged hover:underline">
            All 13 tutorials <ArrowRight className="size-3.5" />
          </a>
        </div>
        <ol className="relative border-l-2 border-dashed border-line-2">
          {PATH.map((t, i) => (
            <li key={t.slug} className="relative">
              <span aria-hidden className={`absolute -left-[7px] top-[22px] size-3 rounded-full border-2 border-ink ${i === 0 ? 'bg-engaged' : 'bg-line-2'}`} />
              <a href={`/docs/tutorial-${t.slug}/`} className="group flex flex-wrap items-baseline gap-x-4 gap-y-1 py-4 pl-7 pr-2 transition-colors hover:bg-ink-2">
                <span className="font-mono text-[12px] text-mute">{t.slug.slice(0, 2)}</span>
                <span className="min-w-0 flex-1 text-[15.5px] font-medium text-white group-hover:text-engaged">{t.title}</span>
                <span className="basis-full pl-9 font-mono text-[12px] text-fg-2 sm:basis-auto sm:pl-0">
                  {t.time} · {t.need}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ contribute data */
function DataSection() {
  const steps = [
    ['Mount', 'Phone or dashcam behind the mirror, level, lens clear of the wiper sweep.'],
    ['Calibrate', 'Thirty seconds parked: gravity gives pitch and roll; the first straight road gives yaw.'],
    ['Drive', 'GPS, IMU and frames are logged together. Hard braking and sharp turns are marked for you.'],
    ['Contribute', 'The start and end are trimmed for privacy, the log is scored, and good drives join the open dataset.'],
  ];
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div>
          <SectionHeading eyebrow="Contribute data" title="Your commute can teach a car to drive in India.">
            Record with the app or import dashcam footage. Every drive gets a quality report before you decide to share it.
          </SectionHeading>
          <ol className="mt-10 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
            {steps.map(([t, d], i) => (
              <li key={t}>
                <div className="font-mono text-[12px] text-mute">Step {i + 1}</div>
                <div className="mt-1 text-[15.5px] font-semibold text-white">{t}</div>
                <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{d}</p>
              </li>
            ))}
          </ol>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button href="/contribute/#record">How to record</Button>
            <Button href="/data/" variant="secondary">
              Drive-log format
            </Button>
          </div>
        </div>
        <ReportCard />
      </div>
    </section>
  );
}

function ReportCard() {
  const rows: [string, string, 'go' | 'signal' | 'default'][] = [
    ['GPS', '10 Hz · 2.4 m p50', 'go'],
    ['IMU', '50 Hz · gravity 9.81 m/s²', 'go'],
    ['Mount', 'pitch −4.8° · roll 0.3°', 'go'],
    ['Clock offset', '+120 ms, corrected', 'signal'],
    ['Camera', '29.7 fps · 0.4% dropped', 'go'],
    ['Privacy', 'first and last 200 m trimmed', 'go'],
  ];
  const lamp = { go: 'bg-go', signal: 'bg-signal', default: 'bg-mute' };
  return (
    <Panel as="article" className="self-start p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Badge>Sample report</Badge>
          <div className="mt-3 font-mono text-[13px] text-fg-2">ring-road-morning.talos.zip</div>
        </div>
        <Readout value="88" unit="/ 100" label="Score" className="text-right" />
      </div>
      <dl className="mt-6 divide-y divide-line border-t border-line">
        {rows.map(([k, v, tone]) => (
          <div key={k} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[13.5px] text-fg-2">{k}</dt>
            <dd className="flex items-center gap-2 text-right font-mono text-[12.5px] text-fg">
              {v}
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${lamp[tone]}`} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[12px] leading-relaxed text-mute">An illustration of the report layout, not a real drive. Your own report comes from `talos-ml data report`.</p>
    </Panel>
  );
}

/* ------------------------------------------------------------------ AI */
function AiSection() {
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <SectionHeading eyebrow="AI / ML" title="A training lab that fits on a laptop.">
            Record the Rust expert in the simulator, clone it into a neural policy, improve it with DAgger or PPO, and only promote a model that drives better in closed-loop tests.
          </SectionHeading>
          <dl className="mt-8 space-y-4 text-[14.5px]">
            {[
              ['Gym environment', 'The simulator as a Python environment, with the Rust brain as the expert.'],
              ['Policies', 'Behaviour cloning, DAgger and PPO. Small networks that train on a CPU.'],
              ['Perception', 'YOLO-format datasets from the simulator and drive logs; ONNX export.'],
              ['Docs assistant', 'Ask questions about the docs and your drive logs with an open model through Ollama.'],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="font-semibold text-white">{k}</dt>
                <dd className="mt-0.5 text-fg-2">{v}</dd>
              </div>
            ))}
          </dl>
          <Button href="/ai/" variant="secondary" className="mt-8">
            The AI stack <ArrowRight className="size-4" />
          </Button>
        </div>
        <CodeBlock
          title="ml/ · runs on a CPU"
          code={`# one-time setup
$ npm run setup -- --ml-train

# 1. drive the simulator with the expert and record it
$ talos-ml collect --episodes 200 --out data/expert

# 2. behaviour cloning
$ talos-ml train bc --data data/expert --out runs/bc

# 3. DAgger: the student drives, the expert corrects
$ talos-ml train dagger --init runs/bc --iters 5

# 4. closed-loop evaluation, then export
$ talos-ml eval runs/dagger --episodes 50
$ talos-ml export runs/dagger --onnx models/policy.onnx`}
        />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ app */
function MobileSection() {
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 items-center gap-12 border-t border-line pt-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="order-2 flex justify-center gap-4 lg:order-1">
          {[
            ['mobile-drive', 'TALOS app drive screen: engaged, cruising, speed, signal and route remaining'],
            ['mobile-map', 'TALOS app map screen: the planned route, the car and tracked objects'],
          ].map(([name, alt], i) => (
            <img
              key={name}
              src={`/media/${name}.jpg`}
              alt={alt}
              width={600}
              height={1222}
              loading="lazy"
              decoding="async"
              className={`aspect-[600/1222] w-[46%] max-w-[220px] rounded-[var(--radius-media)] border border-line-2 object-cover ${i === 1 ? 'mt-10' : ''}`}
            />
          ))}
        </div>
        <div className="order-1 lg:order-2">
          <SectionHeading eyebrow="Driver app" title="The car's dashboard on your phone.">
            An Android app (Expo Go) that connects to TALOS Core: live speed, autopilot state, camera feeds, the planned route on an OpenStreetMap map, hold-to-engage controls, hazard reports and the drive recorder.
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
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ quick start */
function QuickStart() {
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SectionHeading eyebrow="Run it locally" title="Clone it, run it, change it.">
          Node 20 is enough for the simulator and the stack. The Rust brain ships prebuilt as WebAssembly; Rust and Python are only needed to change the brain or train models.
        </SectionHeading>
        <CodeBlock
          title="terminal"
          code={`$ git clone ${SITE.repo}.git && cd TALOS
$ npm run setup      # checks your tools, installs, creates .env
$ npm run dev        # Core and the web apps on :8080, fleet on :8090
# open http://localhost:8080/apps/web/sim/delhi.html
$ npm test           # the JavaScript test suite`}
        />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FAQ */
function Faq() {
  const items = [
    { q: 'Can I put this in my car today?', a: 'Not on public roads. TALOS is research software without safety certification. The simulator, the app and the drive recorder are safe to use anywhere; moving a real vehicle is for closed courses with a safety driver, following docs/SAFETY.md.' },
    { q: 'Why cameras only?', a: 'Because cameras are what people already own. A phone in a mount is a camera with GPS and an IMU. Adding a camera to TALOS means declaring where it is mounted and what it sees; nothing else changes.' },
    { q: 'How real is the Delhi simulator?', a: 'Roads, lanes, one-ways, flyovers, underpasses, Metro lines, signals and lamps come from OpenStreetMap at true scale. Building heights come from OSM where tagged and are estimated otherwise. The car follows a dynamic vehicle model, and the autopilot only sees what its four virtual cameras see.' },
    { q: 'What do I need to train models?', a: 'A laptop. The ML package uses PyTorch on the CPU; behaviour cloning on simulator data trains in minutes. A GPU makes detector training faster but is not required.' },
    { q: 'What happens to the data I contribute?', a: 'Drive logs are scored and privacy-trimmed on your device before upload. Accepted drives are published under CC-BY-4.0, or CC0 if you choose. You can always record without uploading.' },
    { q: 'Is it free?', a: 'Yes. Everything in the repository is MIT licensed; map data is © OpenStreetMap contributors under the ODbL.' },
  ];
  return (
    <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <SectionHeading eyebrow="FAQ" title="Questions people ask first." />
        <Accordion items={items} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ closing */
function Closing() {
  return (
    <section className="mx-auto my-28 max-w-7xl px-5 sm:px-8">
      <div className="lane-rule" />
      <div className="flex flex-wrap items-end justify-between gap-8 pt-12">
        <div>
          <h2 className="font-display text-[2rem] font-bold leading-tight text-white sm:text-[2.6rem]">Start at Connaught Place.</h2>
          <p className="mt-2 text-[16px] text-fg-2">Pick a destination, press E, and watch it drive.</p>
        </div>
        <div className="flex flex-wrap gap-3">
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
