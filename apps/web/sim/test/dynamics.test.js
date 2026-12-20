import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehicleDynamics, LongitudinalController } from '../dynamics.js';

const DT = 1 / 120;

test('acceleration, top speed and gear changes look like a real 1.2 l petrol car', () => {
  const car = new VehicleDynamics();
  let t = 0;
  let t100 = null;
  const gears = new Set();
  while (t < 60) {
    car.step({ throttle: 1, brake: 0, steer: 0 }, DT);
    gears.add(car.s.gear);
    t += DT;
    if (t100 == null && car.s.vx >= 100 / 3.6) t100 = t;
  }
  assert.ok(t100 > 9 && t100 < 15, `0–100 km/h in ${t100?.toFixed(1)} s`);
  const vmax = car.s.vx * 3.6;
  assert.ok(vmax > 150 && vmax < 200, `top speed after 60 s ${vmax.toFixed(0)} km/h`);
  assert.deepEqual([...gears].sort(), [1, 2, 3, 4], 'flat out it is power-limited in 4th, like most small petrol cars');
  // at a steady 80 km/h it cruises in top gear at low rpm
  const ctl = new LongitudinalController(car);
  for (let k = 0; k < 120 * 40; k++) car.step({ ...ctl.update(Math.max(-3, Math.min(1, (80 / 3.6 - car.s.vx) * 0.5)), DT), steer: 0 }, DT);
  assert.ok(Math.abs(car.s.vx * 3.6 - 80) < 2, `cruise ${car.s.vx * 3.6}`);
  assert.equal(car.s.gear, 5);
  assert.ok(car.s.rpm < 2800, `cruise rpm ${car.s.rpm}`);
  assert.ok(car.s.rpm <= car.p.redline + 50);
  assert.ok(car.s.fuelUsed > 0.05 && car.s.fuelUsed < 0.6, `fuel ${car.s.fuelUsed}`);
});

test('braking from 100 km/h stops in 35–48 m with ABS, and holds on a slope', () => {
  const car = new VehicleDynamics({}, { vx: 100 / 3.6, gear: 4, rpm: 2800 });
  let dist = 0;
  let sawAbs = false;
  for (let k = 0; k < 2000 && car.s.vx > 0; k++) {
    const x0 = car.s.x;
    car.step({ throttle: 0, brake: 1, steer: 0 }, DT);
    sawAbs ||= car.s.abs;
    dist += car.s.x - x0;
  }
  assert.ok(dist > 35 && dist < 48, `stopping distance ${dist.toFixed(1)} m`);
  assert.ok(sawAbs);
  // hold on a 6 % flyover ramp with the brake
  for (let k = 0; k < 600; k++) car.step({ throttle: 0, brake: 0.5, steer: 0 }, DT, Math.atan(0.06));
  assert.ok(Math.abs(car.s.vx) < 0.05, `rolled at ${car.s.vx}`);
});

test('steady cornering saturates near the tyre grip limit (≈0.9 g) without exploding', () => {
  const car = new VehicleDynamics({}, { vx: 15, gear: 3, rpm: 3000 });
  let maxAy = 0;
  for (let k = 0; k < 120 * 8; k++) {
    car.step({ throttle: 0.35, brake: 0, steer: 0.25 }, DT);
    maxAy = Math.max(maxAy, Math.abs(car.s.ay));
    assert.ok(Number.isFinite(car.s.x) && Number.isFinite(car.s.r));
  }
  assert.ok(maxAy / 9.81 > 0.6 && maxAy / 9.81 < 1.05, `peak lateral ${(maxAy / 9.81).toFixed(2)} g`);
});

test('low-speed turning matches the kinematic model (no singularity at rest)', () => {
  const car = new VehicleDynamics();
  car.s.vx = 0;
  for (let k = 0; k < 240; k++) car.step({ throttle: 0, brake: 1, steer: 0.5 }, DT);
  assert.equal(car.s.vx, 0);
  assert.ok(Number.isFinite(car.s.yaw));
  car.s.vx = 1;
  car.step({ throttle: 0.1, brake: 0, steer: 0.4 }, DT);
  const rKin = (car.s.vx * Math.tan(car.s.steer)) / car.p.wheelbase;
  assert.ok(Math.abs(car.s.r - rKin) < 1e-6);
});

test('the longitudinal controller tracks acceleration requests', () => {
  const car = new VehicleDynamics({}, { vx: 10, gear: 2, rpm: 2500 });
  const ctl = new LongitudinalController(car);
  const track = (aCmd, seconds) => {
    let sum = 0;
    let n = 0;
    for (let k = 0; k < seconds * 120; k++) {
      car.step({ ...ctl.update(aCmd, DT), steer: 0 }, DT);
      if (k > 120) {
        sum += car.s.ax;
        n++;
      }
    }
    return sum / n;
  };
  const up = track(1.2, 4);
  assert.ok(Math.abs(up - 1.2) < 0.25, `+1.2 → ${up.toFixed(2)}`);
  const down = track(-2.5, 3);
  assert.ok(Math.abs(down - -2.5) < 0.3, `−2.5 → ${down.toFixed(2)}`);
});
