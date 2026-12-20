import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DemoLink } from '../src/lib/demo.ts';

function harness() {
  const seen = { status: null, events: [], route: null };
  const d = new DemoLink({ status: (s) => (seen.status = s), event: (e) => seen.events.push(e), route: (g) => (seen.route = g) });
  const run = (seconds) => {
    for (let i = 0; i < seconds / 0.05; i++) d.step(0.05);
  };
  return { d, seen, run };
}

test('demo: engage, drive, disengage', async () => {
  const { d, seen, run } = harness();
  run(2);
  assert.equal(seen.status.safety.state, 'DISENGAGED');
  assert.equal((await d.engage(true)).ok, true);
  run(10);
  assert.equal(seen.status.safety.state, 'ENGAGED');
  assert.ok(seen.status.localization.speed > 3, 'moving');
  assert.ok(seen.status.route.geometry.length > 10);
  await d.engage(false);
  run(0.5);
  assert.equal(seen.status.safety.state, 'DISENGAGED');
});

test('demo: camera fault → DEGRADED → MRM → safe stop, and engage is refused meanwhile', async () => {
  const { d, seen, run } = harness();
  await d.engage(true);
  run(15);
  d.injectFault();
  run(1);
  assert.equal(seen.status.safety.state, 'DEGRADED');
  assert.equal(seen.status.safety.health.ok, false);
  assert.equal((await d.engage(true)).ok, false);
  run(2.5);
  assert.ok(['MRM', 'DISENGAGED'].includes(seen.status.safety.state));
  run(12);
  assert.equal(seen.status.safety.state, 'DISENGAGED');
  const kinds = seen.events.map((e) => e.message).join('\n');
  assert.match(kinds, /DEGRADED/);
  assert.match(kinds, /MRM/);
});

test('demo: destination → arrives and stops; silly destinations refused', async () => {
  const { d, seen, run } = harness();
  run(1);
  const here = seen.status.localization.latLon;
  assert.equal((await d.setDestination(here)).ok, false, 'too close');
  assert.equal((await d.setDestination({ lat: 19.07, lon: 72.87 })).ok, false, 'Mumbai is out of range');
  const r = await d.setDestination({ lat: here.lat + 0.004, lon: here.lon + 0.002 });
  assert.equal(r.ok, true);
  await d.engage(true);
  let t = 0;
  while (seen.status.plan.mode !== 'ARRIVED' && t < 200) {
    run(0.25);
    t += 0.25;
  }
  assert.equal(seen.status.plan.mode, 'ARRIVED', `arrived within ${t} s`);
  run(3);
  assert.equal(seen.status.plan.mode, 'ARRIVED', 'stays put');
  assert.ok(seen.status.localization.speed < 0.3);
  assert.ok(seen.events.some((e) => e.message === 'arrived at destination'));
});

test('demo: hazard reports show up', async () => {
  const { d } = harness();
  d.step(0.05);
  await d.reportHazard('pothole');
  const list = await d.hazards();
  assert.equal(list.length, 1);
  assert.equal(list[0].type, 'pothole');
});
