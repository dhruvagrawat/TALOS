import type { ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, Keyboard, Gamepad2, Gauge, TrafficCone, Layers, Satellite, Car, Users, Moon, FileArchive, Braces, Image, Activity, Bot, BrainCircuit, Database, LineChart, Search, Boxes, ShieldCheck, Smartphone, Map as MapIcon, Video, Bell, Hand, Wifi } from 'lucide-react';
import { Page } from '../components/layout';
import { Badge, Button, Clip, CodeBlock, Frame, Reveal, SectionHeading, SpotlightCard } from '../components/ui/primitives';
import { LINKS, SITE } from '../lib/site';
import type { WorldStats } from '../types';

function Hero({ eyebrow, title, children, actions, path }: { eyebrow: string; title: ReactNode; children: ReactNode; actions: ReactNode; path: string }) {
  void path;
  return (
    <section className="relative overflow-hidden pt-32 sm:pt-40">
      <div aria-hidden className="bg-grid mask-radial pointer-events-none absolute inset-0 opacity-60" />
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-[-300px] h-[600px] w-[1000px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(46,230,214,0.12),transparent)]" />
      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <Badge tone="accent">{eyebrow}</Badge>
        <h1 className="mt-6 max-w-4xl text-balance font-display text-5xl font-bold leading-[1.03] tracking-tight text-white sm:text-6xl">{title}</h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-fg-2">{children}</p>
        <div className="mt-9 flex flex-wrap gap-3">{actions}</div>
      </div>
    </section>
  );
}

function Grid({ items }: { items: { icon: ReactNode; t: string; d: string }[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((it, i) => (
        <Reveal key={it.t} delay={i * 0.03}>
          <SpotlightCard className="h-full p-6">
            <span className="grid size-9 place-items-center rounded-lg border border-accent/25 bg-accent/10 text-accent">{it.icon}</span>
            <h3 className="mt-4 text-[16.5px] font-semibold text-white">{it.t}</h3>
            <p className="mt-2 text-[14px] leading-relaxed text-fg-2">{it.d}</p>
          </SpotlightCard>
        </Reveal>
      ))}
    </div>
  );
}

/* ================================================================== Simulator */
export function Simulator({ stats }: { stats: WorldStats }) {
  return (
    <Page path="/simulator/">
      <Hero
        path="/simulator/"
        eyebrow="Simulator"
        title="New Delhi, to scale, in a browser tab."
        actions={
          <>
            <Button href={LINKS.drive} size="lg">
              Drive New Delhi <ArrowUpRight className="size-4" />
            </Button>
            <Button href={LINKS.gridSim} variant="secondary" size="lg">
              Classic test city
            </Button>
          </>
        }
      >
        {stats.roadsKm.toLocaleString()} km of OpenStreetMap roads with their real lanes, one-ways and speed limits; {stats.signals.toLocaleString()} signals, {stats.flyoverWays.toLocaleString()} flyover segments, {stats.metroLines} Metro lines and {stats.lamps.toLocaleString()} street lamps. The autopilot drives it with nothing but four virtual cameras.
      </Hero>
      <section className="mx-auto mt-16 max-w-7xl px-5 sm:px-8">
        <Frame url="delhi.html">
          <Clip name="delhi" alt="Driving through New Delhi in the TALOS simulator" />
        </Frame>
      </section>
      <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
        <SectionHeading eyebrow="Realism" title="Built to behave like the street outside." />
        <div className="mt-12">
          <Grid
            items={[
              { icon: <Gauge className="size-4" />, t: 'A real car model', d: 'Dynamic bicycle model with saturating tyres and a friction circle, load transfer, a torque curve, 5-speed automatic with torque converter, ABS and traction control, drag, rolling resistance and road grade.' },
              { icon: <Layers className="size-4" />, t: 'Flyovers and underpasses', d: 'Every road has an elevation. Decks sit on piers at real heights with ramps and parapets; the car, the traffic and the cameras all know which level they are on.' },
              { icon: <TrafficCone className="size-4" />, t: 'Signals that cycle', d: 'OSM signal nodes are clustered into junction controllers running two-phase plans with amber and all-red. The HUD counts down to the next change.' },
              { icon: <Car className="size-4" />, t: 'Delhi traffic', d: 'Cars, CNG autos, motorbikes that drift in their lane, DTC buses and trucks, keeping left, following with the Intelligent Driver Model and yielding at junctions.' },
              { icon: <Users className="size-4" />, t: 'People', d: 'Pedestrians on the footpaths of nearby roads and, on demand, one who steps into the road ahead to test the yield and AEB logic.' },
              { icon: <Moon className="size-4" />, t: 'Time and haze', d: 'Sun position, dusk, night with street-lamp pools and lit windows, and Delhi haze that shortens what the cameras can see.' },
              { icon: <Satellite className="size-4" />, t: 'Metro', d: 'Elevated viaducts with stations and name boards, at-grade sections and tunnels, from OpenStreetMap route relations.' },
              { icon: <Keyboard className="size-4" />, t: 'Drive it yourself', d: 'W A S D or arrows with progressive pedals; hold S at a stop for reverse. Any input while engaged is a takeover.' },
              { icon: <Gamepad2 className="size-4" />, t: 'Gamepad', d: 'Triggers for throttle and brake, left stick to steer, on any standard controller.' },
            ]}
          />
        </div>
      </section>
      <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-2">
          <SectionHeading eyebrow="Telemetry" title="Everything the car knows, on two rails.">
            The left rail is the vehicle: speed against the posted limit, rpm, gear, pedal positions, steering wheel angle, the g-g diagram, grade, which deck you are on, fuel use, heading and position. The right rail is the autopilot: planner mode, target speed, the lead vehicle, the next signal with its countdown, the next turn, all four camera feeds with detection boxes, and every tracked object with range and time-to-collision.
          </SectionHeading>
          <div className="space-y-4">
            <CodeBlock
              title="URL parameters"
              lang="text"
              code={`delhi.html?autoplay=1            # pick destinations and drive
delhi.html?lat=28.6129&lon=77.2295  # start near India Gate
delhi.html?dest=28.5562,77.0889     # route to Airport T3
delhi.html?hour=19.5&traffic=80     # evening rush
delhi.html?engine=js                # JS brain instead of Rust/WASM
delhi.html?lowres&noshadows         # for slower laptops`}
            />
            <p className="text-[14px] text-mute">
              Build another city: <code className="font-mono text-fg-2">npm run osm:fetch</code> and <code className="font-mono text-fg-2">npm run osm:compile</code> with a new entry in <code className="font-mono text-fg-2">tools/osm/regions.json</code>. See the{' '}
              <a className="text-accent" href="/docs/delhi-simulator/">
                simulator docs
              </a>
              .
            </p>
          </div>
        </div>
      </section>
      <div className="h-32" />
    </Page>
  );
}

/* ================================================================== Data */
export function Data() {
  return (
    <Page path="/data/">
      <Hero
        path="/data/"
        eyebrow="TALOS Drive Log · v1"
        title="One open format for every drive."
        actions={
          <>
            <Button href="/docs/data-format/" size="lg">
              Read the spec <ArrowRight className="size-4" />
            </Button>
            <Button href="/contribute/#record" variant="secondary" size="lg">
              Record a drive
            </Button>
          </>
        }
      >
        A <code className="font-mono text-[0.9em] text-white">.talos.zip</code> holds a manifest, newline-delimited JSON telemetry and the camera frames or videos. Phones, dashcams, real cars and the simulator all write the same thing, so every tool and model works on every source.
      </Hero>
      <section className="mx-auto mt-20 max-w-7xl px-5 sm:px-8">
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
          <div className="rounded-2xl border border-line bg-ink-2 p-6 font-mono text-[13px] leading-7 text-fg-2">
            <div className="text-white">ring-road.talos.zip</div>
            <div>├─ manifest.json <span className="text-mute"># who, what, cameras, calibration, licence</span></div>
            <div>├─ telemetry.ndjson <span className="text-mute"># one record per line, t in ms</span></div>
            <div>├─ frames/front/000000.jpg <span className="text-mute"># or…</span></div>
            <div>└─ video/front.mp4</div>
          </div>
          <CodeBlock
            title="telemetry.ndjson"
            lang="json"
            code={`{"t":0,"type":"gps","lat":28.63151,"lon":77.21672,"acc":2.4,"speed":11.2,"heading":42}
{"t":20,"type":"imu","ax":0.41,"ay":-0.08,"az":9.79,"gz":0.012}
{"t":100,"type":"state","speed":11.3,"steer":0.02,"throttle":0.18,"brake":0,"gear":"3"}
{"t":100,"type":"control","steer":0.021,"accel":0.3,"mode":"CRUISE"}
{"t":500,"type":"frame","camera":"front","index":1,"file":"frames/front/000001.jpg"}
{"t":8420,"type":"event","kind":"hard_brake","value":-3.6}`}
          />
        </div>
      </section>
      <section className="mx-auto mt-24 max-w-7xl px-5 sm:px-8">
        <Grid
          items={[
            { icon: <FileArchive className="size-4" />, t: 'Plain zip', d: 'Stored or deflated entries, UTF-8 names, CRC-checked. Open it with any unzip tool; read it in the browser or in Node with @talos/datalog.' },
            { icon: <Braces className="size-4" />, t: 'Seven record types', d: 'gps, imu, state, control, frame, objects and event, each with required and optional fields and validation.' },
            { icon: <Image className="size-4" />, t: 'Frames or video', d: 'Individual JPEG/WebP frames with their own timestamps, or an MP4 per camera with presentation timestamps.' },
            { icon: <Activity className="size-4" />, t: 'Metrics built in', d: 'Quality score, mount pitch/roll/yaw, clock offset, camera timing and driving events computed by the same code everywhere.' },
            { icon: <ShieldCheck className="size-4" />, t: 'Privacy filters', d: 'Trim ends, remove zones, coarsen time. Applied before upload, recorded in the manifest.' },
            { icon: <Database className="size-4" />, t: 'Fleet intake', d: 'POST /v1/contributions on the fleet server: deduplicated, rate-limited, scored, filed into accepted or review.' },
          ]}
        />
      </section>
      <div className="h-32" />
    </Page>
  );
}

/* ================================================================== AI */
export function Ai() {
  return (
    <Page path="/ai/">
      <Hero
        path="/ai/"
        eyebrow="AI / ML · runs on a laptop"
        title="Train, evaluate and ship driving models without a datacentre."
        actions={
          <>
            <Button href="/docs/ai-ml/" size="lg">
              AI docs <ArrowRight className="size-4" />
            </Button>
            <Button href={`${SITE.repo}/tree/main/ml`} variant="secondary" size="lg" external>
              ml/ on GitHub
            </Button>
          </>
        }
      >
        A Python package next to the simulator: a gym environment with the Rust brain as the expert, imitation and reinforcement learning, perception datasets, a model registry with closed-loop gates, and a local retrieval assistant over the docs and your drive logs. CPU by default; a GPU just makes it faster.
      </Hero>
      <section className="mx-auto mt-20 max-w-7xl px-5 sm:px-8">
        <Grid
          items={[
            { icon: <Bot className="size-4" />, t: 'Gym environment', d: 'A headless driving environment with the same planner geometry, signals and traffic rules. Observations are what the cameras would give; actions are steering and acceleration.' },
            { icon: <BrainCircuit className="size-4" />, t: 'Imitation learning', d: 'Behaviour cloning from the expert, then DAgger: the student drives, the expert labels the states the student actually visits.' },
            { icon: <LineChart className="size-4" />, t: 'Reinforcement learning', d: 'PPO fine-tuning with a reward for progress, comfort and rule-keeping, and hard penalties for collisions and red lights.' },
            { icon: <Boxes className="size-4" />, t: 'Perception data', d: 'Export YOLO-format datasets from simulator frames (perfect labels) and drive logs, then fine-tune a detector and export to ONNX.' },
            { icon: <ShieldCheck className="size-4" />, t: 'Gates, not vibes', d: 'Every candidate is scored over fixed seeds: completion, collisions, red-light violations, comfort. It only replaces the current model if it wins on all of them.' },
            { icon: <Search className="size-4" />, t: 'Local RAG', d: 'Index the docs and drive-log summaries with local embeddings; answer questions with an open model through Ollama or llama.cpp. Nothing leaves your machine.' },
          ]}
        />
      </section>
      <section className="mx-auto mt-24 max-w-7xl px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-2">
          <SectionHeading eyebrow="Quick start" title="From zero to a trained policy.">
            The defaults are sized for a laptop: tens of thousands of samples, small networks, minutes per run. Scale up with flags when you have the hardware.
          </SectionHeading>
          <CodeBlock
            title="ml/"
            code={`$ cd ml && python -m venv .venv && . .venv/bin/activate
$ pip install -e ".[train]"      # CPU PyTorch is fine
$ talos-ml collect --episodes 200 --out data/expert
$ talos-ml train bc --data data/expert --out runs/bc
$ talos-ml train dagger --init runs/bc --iters 5 --out runs/dagger
$ talos-ml eval runs/dagger --episodes 50
$ talos-ml export runs/dagger --onnx models/policy.onnx
# retrieval assistant (needs Ollama for answers)
$ pip install -e ".[rag]" && talos-ml rag index
$ talos-ml rag ask "how is the camera mount calibrated?"`}
          />
        </div>
      </section>
      <div className="h-32" />
    </Page>
  );
}

/* ================================================================== Mobile */
export function Mobile() {
  return (
    <Page path="/mobile/">
      <Hero
        path="/mobile/"
        eyebrow="Android · Expo Go"
        title="The cockpit for your TALOS car."
        actions={
          <>
            <Button href="/docs/mobile-app/" size="lg">
              Install with Expo Go <ArrowRight className="size-4" />
            </Button>
            <Button href={LINKS.driverApp} variant="secondary" size="lg">
              Web version
            </Button>
          </>
        }
      >
        Connect to TALOS Core over Wi-Fi or a hotspot and see everything the car sees and decides. Or use it on its own as a drive recorder that calibrates itself and contributes to the open dataset.
      </Hero>
      <section className="mx-auto mt-16 max-w-7xl px-5 sm:px-8" aria-label="App screens">
        <div className="-mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-4 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 lg:grid-cols-5">
          {[
            { src: 'drive', t: 'Drive', d: 'Engaged, cruising, live from Core' },
            { src: 'map', t: 'Map', d: 'Route, car and tracked objects' },
            { src: 'sensors', t: 'Sensors', d: 'Camera thumbnails and health' },
            { src: 'events', t: 'Events', d: 'Safety log and hazard reports' },
            { src: 'record', t: 'Record', d: 'Calibrate, record, score, upload' },
          ].map((x) => (
            <figure key={x.src} className="w-[62vw] max-w-[260px] shrink-0 snap-center sm:w-auto sm:max-w-none">
              <div className="rounded-[2rem] border border-line-2 bg-ink-2 p-2 shadow-[0_30px_80px_-30px_rgba(46,230,214,0.25)]">
                <img
                  src={`/media/mobile-${x.src}.jpg`}
                  alt={`TALOS app, ${x.t} screen: ${x.d.toLowerCase()}`}
                  width={600}
                  height={1222}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[600/1222] w-full rounded-[1.55rem] bg-ink object-cover"
                />
              </div>
              <figcaption className="mt-3 px-1">
                <div className="text-sm font-semibold text-white">{x.t}</div>
                <div className="text-[13px] text-mute">{x.d}</div>
              </figcaption>
            </figure>
          ))}
        </div>
        <p className="mt-4 text-[13px] text-mute">Screens captured from the app connected to TALOS Core with the simulator attached.</p>
      </section>
      <section className="mx-auto mt-20 max-w-7xl px-5 sm:px-8">
        <Grid
          items={[
            { icon: <Gauge className="size-4" />, t: 'Live dashboard', d: 'Speed, autopilot state and reason, planner mode, target speed, lead vehicle, signal state, steering and acceleration commands, latency.' },
            { icon: <MapIcon className="size-4" />, t: 'Map and route', d: 'OpenStreetMap with the car, the planned route and hazards. Search a place and send it to the car as the destination.' },
            { icon: <Video className="size-4" />, t: 'Camera feeds', d: 'Thumbnails from every camera node connected to Core, with frame rates and health.' },
            { icon: <Hand className="size-4" />, t: 'Hold-to-engage', d: 'Engaging needs a deliberate long press; disengaging is one tap, always available, never hidden.' },
            { icon: <Bell className="size-4" />, t: 'Hazard reports', d: 'Pothole, roadworks, waterlogging, stalled vehicle: one tap, geotagged, shared through the fleet.' },
            { icon: <Smartphone className="size-4" />, t: 'Drive recorder', d: 'GPS and 50 Hz IMU logging with a parked calibration step, live quality score, privacy trim and private zones, crash recovery and upload.' },
            { icon: <Wifi className="size-4" />, t: 'Works offline', d: 'Recording needs no connection. Dashboard data streams over the local network straight from Core.' },
            { icon: <ShieldCheck className="size-4" />, t: 'Fails safe', d: 'Lost connection shows immediately; the car side never depends on the phone to stop.' },
            { icon: <Activity className="size-4" />, t: 'Demo car', d: 'No car? A simulated car drives round India Gate inside the app, with signals, pedestrians and a fault you can trigger, so every screen can be explored.' },
          ]}
        />
      </section>
      <div className="h-32" />
    </Page>
  );
}

export function NotFound() {
  return (
    <Page path="/404">
      <section className="mx-auto grid min-h-[70vh] max-w-3xl place-items-center px-5 pt-24 text-center">
        <div>
          <div className="font-mono text-sm text-accent">404 · route not found</div>
          <h1 className="mt-4 font-display text-5xl font-bold text-white">Wrong turn.</h1>
          <p className="mt-4 text-fg-2">The planner could not find a path to this page.</p>
          <div className="mt-8 flex justify-center gap-3">
            <Button href="/">Back home</Button>
            <Button href="/docs/" variant="secondary">
              Docs
            </Button>
          </div>
        </div>
      </section>
    </Page>
  );
}
