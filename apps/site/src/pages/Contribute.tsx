import { ArrowRight, Code2, Car, MapPinned, Bug, GraduationCap, Camera, Smartphone, Video, ShieldCheck, Upload, Ruler, Gauge, Clock, Satellite, Activity, Lock } from 'lucide-react';
import { Page } from '../components/layout';
import { Badge, Button, CodeBlock, Panel, SectionHeading, Tabs } from '../components/ui/primitives';
import { SITE, LINKS } from '../lib/site';

export function Contribute() {
  return (
    <Page path="/contribute/">
      <Header />
      <Ways />
      <Record />
      <Dashcam />
      <Quality />
      <Privacy />
      <Code />
    </Page>
  );
}

function Header() {
  return (
    <section className="pt-28 sm:pt-36">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <Badge tone="engaged" dot>
          Open project · everyone welcome
        </Badge>
        <h1 className="mt-6 max-w-4xl text-balance font-display text-[2.4rem] font-bold leading-[1.05] tracking-tight text-white sm:text-[3.4rem]">Help a car learn to drive on Indian roads.</h1>
        <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-fg-2">Drive with a phone on the dashboard, share dashcam footage, fix a map, write code, or just break the simulator and tell us how. Every contribution is credited.</p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Button href="#record" size="lg">
            Record a drive <ArrowRight className="size-4" />
          </Button>
          <Button href="#code" variant="secondary" size="lg">
            Contribute code
          </Button>
        </div>
      </div>
    </section>
  );
}

function Ways() {
  const ways = [
    { icon: <Car className="size-4" />, t: 'Drive & record', d: 'Phone on the dash, TALOS app recording. GPS, IMU and camera are logged together and calibrated automatically.', href: '#record' },
    { icon: <Video className="size-4" />, t: 'Share dashcam footage', d: 'Import an existing video with its GPS track. The importer aligns clocks and scores the drive.', href: '#dashcam' },
    { icon: <MapPinned className="size-4" />, t: 'Improve the map', d: 'Missing signal? Wrong one-way? Fix it on OpenStreetMap: the simulator picks it up on the next build.', href: '/docs/delhi-simulator/' },
    { icon: <Code2 className="size-4" />, t: 'Write code', d: 'Rust brain, JS simulator, services, the Expo app, the ML pipeline. Tests run in seconds.', href: '#code' },
    { icon: <Bug className="size-4" />, t: 'Find failure cases', d: 'Make the autopilot do something wrong in the simulator, record it, and open an issue with the log.', href: `${SITE.repo}/issues` },
    { icon: <GraduationCap className="size-4" />, t: 'Train better models', d: 'Beat the baseline policy on the closed-loop benchmark and send the run card.', href: '/ai/' },
  ];
  return (
    <section className="mx-auto mt-24 max-w-7xl px-5 sm:px-8">
      <h2 className="sr-only">Ways to contribute</h2>
      <ul className="grid grid-cols-1 gap-x-10 border-b border-line sm:grid-cols-2 lg:grid-cols-3">
        {ways.map((w) => (
          <li key={w.t} className="border-t border-line">
            <a href={w.href} className="group block py-5 pr-4">
              <h3 className="flex items-center gap-2.5 text-[16.5px] font-semibold text-white transition-colors group-hover:text-engaged">
                <span aria-hidden className="text-fg-2">
                  {w.icon}
                </span>
                {w.t}
                <ArrowRight aria-hidden className="ml-auto size-4 text-mute transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-engaged" />
              </h3>
              <p className="mt-2 text-[14px] leading-relaxed text-fg-2">{w.d}</p>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <li className="relative pl-12">
      <span className="absolute left-0 top-0 grid size-8 place-items-center rounded-full border border-line-2 bg-ink-2 font-mono text-[12px] text-fg">{n}</span>
      <h3 className="pt-1 text-[17px] font-semibold text-white">{title}</h3>
      <div className="mt-2 space-y-2 text-[14.5px] leading-relaxed text-fg-2">{children}</div>
    </li>
  );
}

function Record() {
  return (
    <section id="record" className="mx-auto mt-36 max-w-7xl scroll-mt-24 px-5 sm:px-8">
      <SectionHeading eyebrow="Record a drive" title="Phone on the dash, ten minutes of setup.">
        The <a className="text-engaged underline-offset-4 hover:underline" href="/mobile/">TALOS app</a> records a <a className="text-engaged underline-offset-4 hover:underline" href="/data/">TALOS Drive Log</a> with GPS and the accelerometer and gyroscope at 50 Hz. For camera data, run a dashcam (or a second phone filming) at the same time and merge the video with <code className="font-mono text-[0.9em] text-white">talos-log import</code>, or use the browser camera node, which logs all three on one clock.
      </SectionHeading>
      <div className="mt-14 grid grid-cols-1 gap-14 lg:grid-cols-[1.2fr_1fr]">
        <ol className="space-y-10 border-l border-dashed border-line-2 pl-0 [&>li]:-ml-4">
          <Step n="1" title="Mount it like a dashcam">
            <p>Behind the rear-view mirror or low on the windscreen, inside the wiper sweep. Use a rigid mount: suction cups that wobble ruin the IMU data. If the phone or dashcam also films, mount it in landscape with the lens centred on the car.</p>
            <p>Keep the bonnet in the bottom 10–15% of the frame and the horizon roughly in the middle. Clean the glass. No phone cases that cover the lens.</p>
          </Step>
          <Step n="2" title="Measure two numbers">
            <p>
              <b className="text-white">Mount height</b> (lens to road, usually 1.2–1.4 m in a hatchback) and the <b className="text-white">offset</b> from the car's centre line (left is positive). A tape measure is enough: 5 cm accuracy is fine.
            </p>
          </Step>
          <Step n="3" title="Calibrate while parked (a few seconds)">
            <p>Tap Calibrate with the engine running and the car still. Gravity tells TALOS the mount's pitch and roll, and the app checks the phone is steady and its accelerometer reads true. Then drive straight for a few hundred metres: the direction of acceleration gives the yaw, so a slightly turned mount is corrected automatically.</p>
          </Step>
          <Step n="4" title="Drive normally">
            <p>Ten minutes or more. Mix of roads is ideal: arterials, flyovers, a signalised junction, a market street. Do not touch the phone while driving; the app keeps the screen on, journals to storage every few seconds, and needs no attention.</p>
          </Step>
          <Step n="5" title="Review, trim, contribute">
            <p>The app scores the drive (A–F) and trims the first and last 200 m so your home and destination are not in the data. Add privacy zones if you want more removed. Then upload, or keep the file: it is yours.</p>
          </Step>
        </ol>
        <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Panel className="p-6">
            <h3 className="flex items-center gap-2 font-semibold text-white">
              <Smartphone className="size-4 text-fg-2" /> Phone settings
            </h3>
            <ul className="mt-3 space-y-2 text-[14px] text-fg-2">
              <li>· Location: precise, high accuracy</li>
              <li>· If you film too: 1080p or 720p, 30 fps, focus locked at infinity if possible</li>
              <li>· Battery saver off; keep the phone charging</li>
              <li>· Let the phone cool: direct sun makes it throttle and drop frames</li>
            </ul>
          </Panel>
          <Panel className="p-6">
            <h3 className="flex items-center gap-2 font-semibold text-white">
              <ShieldCheck className="size-4 text-signal" /> Safety first
            </h3>
            <p className="mt-3 text-[14px] leading-relaxed text-fg-2">Set everything up before you move. Never interact with the phone while driving. Recording is passive: TALOS does not control your car in recording mode.</p>
          </Panel>
          <Panel className="p-6">
            <h3 className="flex items-center gap-2 font-semibold text-white">
              <Camera className="size-4 text-fg-2" /> No phone? Use the browser
            </h3>
            <p className="mt-3 text-[14px] leading-relaxed text-fg-2">
              Any phone can become a camera node from a web page: open <a className="text-engaged underline-offset-4 hover:underline" href={LINKS.cameraNode}>/apps/web/camera/</a>. Or record a simulated drive in the <a className="text-engaged underline-offset-4 hover:underline" href={LINKS.drive}>Delhi simulator</a> with the REC button.
            </p>
          </Panel>
        </div>
      </div>
    </section>
  );
}

function Dashcam() {
  return (
    <section id="dashcam" className="mx-auto mt-36 max-w-7xl scroll-mt-24 px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
        <SectionHeading eyebrow="Dashcam footage" title="Already have hours of dashcam video?">
          Most dashcams write a GPS track next to the video (GPX, NMEA or CSV). The <code className="rounded bg-white/5 px-1.5 font-mono text-[0.9em]">talos-log</code> CLI turns the pair into a drive log, finds the clock offset between them, and scores it.
        </SectionHeading>
        <Tabs
          tabs={[
            {
              id: 'import',
              label: 'Import',
              content: (
                <CodeBlock
                  title="talos-log import"
                  code={`# video + GPS track → a scored TALOS Drive Log
$ npx talos-log import --track trip.nmea --video front.mp4 \\
    --camera front --fov 140 --height 1.25 \\
    --source dashcam --out trip.talos.zip

# read the report: GPS, timing, calibration, events
$ npx talos-log report trip.talos.zip`}
                />
              ),
            },
            {
              id: 'privacy',
              label: 'Privacy',
              content: (
                <CodeBlock
                  title="talos-log privacy"
                  code={`# drop the first/last 300 m and anything near home
$ npx talos-log privacy trip.talos.zip --trim 300 \\
    --zone 28.5921,77.0460,250 --out trip.clean.talos.zip`}
                />
              ),
            },
            {
              id: 'upload',
              label: 'Upload',
              content: (
                <CodeBlock
                  title="talos-log upload"
                  code={`# send it to a TALOS fleet server (yours or the project's)
$ npx talos-log upload trip.clean.talos.zip \\
    --fleet https://fleet.example.org --token $TALOS_TOKEN`}
                />
              ),
            },
          ]}
        />
      </div>
    </section>
  );
}

function Quality() {
  const metrics = [
    { icon: <Satellite className="size-4" />, k: 'GPS', w: '30 pts', d: 'Fix rate, horizontal accuracy (p50/p90), gaps and impossible jumps. 1 Hz is the floor; 5–10 Hz is great.' },
    { icon: <Activity className="size-4" />, k: 'IMU', w: '20 pts', d: 'Gravity magnitude (should be 9.81), noise and vibration while parked, and whether the mount could be calibrated.' },
    { icon: <Video className="size-4" />, k: 'Camera', w: '30 pts', d: 'Achieved fps, dropped frames, timestamp jitter, coverage of the drive, and how much calibration was supplied.' },
    { icon: <Clock className="size-4" />, k: 'Content', w: '20 pts', d: 'Duration, distance, time spent moving, and interesting events (hard braking, harsh turns).' },
    { icon: <Ruler className="size-4" />, k: 'Mount calibration', w: 'auto', d: 'Pitch and roll from the gravity vector at rest; yaw from the direction of forward acceleration; clock offset by correlating IMU and GPS speed over ±2 s.' },
    { icon: <Gauge className="size-4" />, k: 'Driving events', w: 'auto', d: 'Hard brake ≤ −3.0 m/s², hard acceleration ≥ 2.5 m/s², harsh turn ≥ 3.0 m/s² lateral, each sustained for 0.3 s.' },
  ];
  return (
    <section className="mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <SectionHeading eyebrow="Quality score" title="Every drive gets a grade, and a reason for it.">
        A drive is accepted into the dataset at 40 points or more, with at least 10 GPS fixes and 30 seconds of data. Grades: A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40.
      </SectionHeading>
      <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {metrics.map((m) => (
          <div key={m.k} className="rounded-[var(--radius-panel)] border border-line p-6">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-white">
                <span className="text-fg-2">{m.icon}</span>
                {m.k}
              </span>
              <span className="font-mono text-[11.5px] text-mute">{m.w}</span>
            </div>
            <p className="mt-3 text-[14px] leading-relaxed text-fg-2">{m.d}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Privacy() {
  return (
    <section className="mx-auto mt-36 max-w-7xl px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-10 rounded-[var(--radius-panel)] border border-line bg-ink-2 p-6 sm:p-10 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <Lock className="size-6 text-fg-2" />
          <h2 className="mt-4 font-display text-3xl font-semibold text-white">Your data, your rules.</h2>
          <p className="mt-4 text-fg-2">Recording never requires an account. Nothing leaves your device until you press upload.</p>
        </div>
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {[
            ['Trimmed ends', 'The first and last 200 m are cut by default, so trips do not reveal where you live or work.'],
            ['Privacy zones', 'Add circles around any place; GPS, frames and events inside them are removed.'],
            ['Coarse time', 'Optionally round the start time to the hour and store relative timestamps only.'],
            ['Open licence', 'Accepted drives are published under CC-BY-4.0 (or CC0 if you choose). Faces and plates are blurred before any public release.'],
          ].map(([k, v]) => (
            <li key={k} className="rounded-[var(--radius-panel)] border border-line p-5">
              <div className="font-semibold text-white">{k}</div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">{v}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Code() {
  return (
    <section id="code" className="mx-auto my-36 max-w-7xl scroll-mt-24 px-5 sm:px-8">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
        <div>
          <SectionHeading eyebrow="Code" title="Pick a layer you like.">
            The stack is split so you can work on one piece without understanding all of it.
          </SectionHeading>
          <ul className="mt-8 space-y-3 text-[14.5px]">
            {[
              ['crates/talos-brain', 'Rust: tracking, planning, safety. Compiles to native and WebAssembly.'],
              ['packages/autopilot', 'JavaScript reference implementation and camera geometry.'],
              ['apps/web/sim', 'three.js simulator, the Delhi world, traffic, vehicle dynamics.'],
              ['tools/osm', 'OpenStreetMap fetcher and compiler for new cities.'],
              ['services/core · fleet', 'The edge server and the fleet / data server.'],
              ['packages/datalog', 'Drive-log format, metrics, importers, CLI.'],
              ['apps/mobile', 'Expo driver app.'],
              ['ml/', 'Python: gym environment, training, evaluation, RAG.'],
            ].map(([k, v]) => (
              <li key={k} className="flex gap-3 rounded-xl border border-line px-4 py-3">
                <code className="shrink-0 font-mono text-[12.5px] text-fg">{k}</code>
                <span className="text-fg-2">{v}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-4">
          <CodeBlock
            title="development"
            code={`$ git clone ${SITE.repo}.git && cd TALOS
$ npm install
$ npm test                 # JS + services + sim
$ npm run test:rust        # the Rust brain (needs cargo)
$ npm run dev              # everything, live
# simulator: http://localhost:8080/apps/web/sim/delhi.html`}
          />
          <div className="rounded-[var(--radius-panel)] border border-line p-6 text-[14px] leading-relaxed text-fg-2">
            <h3 className="font-semibold text-white">Pull requests</h3>
            <ul className="mt-3 space-y-2">
              <li>· One change per PR, with a test that fails without it.</li>
              <li>· Safety-relevant changes (planner, supervisor, actuation) need a simulator run showing before/after.</li>
              <li>· Keep the brain deterministic: no wall-clock time or randomness inside a decision.</li>
              <li>· By contributing you agree to license your work under the MIT License.</li>
            </ul>
            <Button href={`${SITE.repo}/blob/main/CONTRIBUTING.md`} variant="secondary" size="sm" className="mt-5">
              <Upload className="size-3.5" /> CONTRIBUTING.md
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
