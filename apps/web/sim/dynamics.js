/**
 * Vehicle dynamics for the ego car: a dynamic single-track ("bicycle") model
 * with saturating tyres, load transfer, an engine torque curve, an automatic
 * gearbox with a torque converter, brakes, aerodynamic drag, rolling
 * resistance and road grade (flyover ramps). Below walking pace it blends into
 * the kinematic model, which is exact there and has no singularity at v = 0.
 *
 * Inputs are what a driver (or the drive-by-wire layer) controls: throttle
 * 0..1, brake 0..1, road-wheel steering angle (rad). The autopilot outputs an
 * acceleration request; `LongitudinalController` turns it into pedals, exactly
 * like the actuator layer in a real car (see docs/VEHICLE_INTEGRATION.md).
 *
 * Default parameters: a typical 1.2–1.5 l petrol compact (front-wheel drive).
 */
export const DEFAULT_CAR = {
  mass: 1250, // kg, with driver
  inertia: 1850, // yaw inertia, kg m²
  lf: 1.02, // CG → front axle, m
  lr: 1.53, // CG → rear axle, m
  cgHeight: 0.55,
  track: 1.5,
  corneringFront: 62000, // N/rad per axle
  corneringRear: 72000,
  wheelRadius: 0.3,
  gears: [3.545, 1.904, 1.233, 0.885, 0.694],
  finalDrive: 4.1,
  driveline: 0.9,
  idleRpm: 800,
  redline: 6300,
  torque: [[800, 82], [1500, 104], [2500, 118], [4000, 125], [4800, 122], [5600, 113], [6300, 98]], // N m
  dragArea: 0.66, // Cd × A, m²
  rolling: 0.013,
  maxSteer: 0.6, // rad, road wheel
  steerRate: 0.9, // rad/s, road wheel
  steeringRatio: 15.2,
  brakeForce: 11500, // N, total at full pedal (ABS keeps it under the grip limit)
  fuelIdleLph: 0.8,
  bsfc: 265, // g/kWh
  tank: 37, // l
};

const G = 9.80665;
const AIR = 1.2;
const PETROL = 745; // g/l

export class VehicleDynamics {
  constructor(params = {}, init = {}) {
    this.p = { ...DEFAULT_CAR, ...params };
    this.p.wheelbase = this.p.lf + this.p.lr;
    this.s = {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      vx: 0,
      vy: 0,
      r: 0,
      steer: 0,
      throttle: 0,
      brake: 0,
      gear: 1,
      rpm: this.p.idleRpm,
      shiftTimer: 0,
      ax: 0,
      ay: 0,
      grade: 0,
      odometer: 0,
      fuelUsed: 0,
      fuelRate: 0,
      powerKw: 0,
      gripFront: 0,
      gripRear: 0,
      slipAngle: 0,
      abs: false,
      tcs: false,
      ...init,
    };
    this.mu = 0.95; // dry asphalt; rain ≈ 0.6
  }

  get speed() {
    return Math.hypot(this.s.vx, this.s.vy) * Math.sign(this.s.vx || 1);
  }

  engineTorque(rpm, throttle) {
    const c = this.p.torque;
    let t = c[c.length - 1][1];
    if (rpm <= c[0][0]) t = c[0][1];
    for (let i = 1; i < c.length; i++) {
      if (rpm <= c[i][0]) {
        const [r0, t0] = c[i - 1];
        const [r1, t1] = c[i];
        t = t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
        break;
      }
    }
    const drag = -(14 + 0.004 * rpm); // pumping + friction losses, felt as engine braking
    return rpm > this.p.redline ? drag : throttle * (t - drag) + drag;
  }

  /** maximum drive force available right now (used by the controller's feed-forward) */
  maxDriveForce() {
    const p = this.p;
    const ratio = p.gears[this.s.gear - 1] * p.finalDrive;
    return (this.engineTorque(Math.max(this.s.rpm, 2500), 1) * ratio * p.driveline) / p.wheelRadius;
  }

  resistance(vx = this.s.vx) {
    const p = this.p;
    return 0.5 * AIR * p.dragArea * vx * Math.abs(vx) + p.rolling * p.mass * G * Math.sign(vx) * Math.min(1, Math.abs(vx) / 0.5) + p.mass * G * Math.sin(this.s.grade);
  }

  /**
   * Advance by dt seconds.
   * @param {{throttle:number, brake:number, steer:number}} u  steer = road-wheel angle request (rad)
   * @param {number} grade road pitch along the heading (rad, + uphill)
   */
  step(u, dt, grade = 0) {
    const p = this.p;
    const s = this.s;
    s.grade = grade;
    s.reverse = !!u.reverse;
    s.throttle = clamp(u.throttle ?? 0, 0, 1);
    s.brake = clamp(u.brake ?? 0, 0, 1);
    const target = clamp(u.steer ?? 0, -p.maxSteer, p.maxSteer);
    s.steer += clamp(target - s.steer, -p.steerRate * dt, p.steerRate * dt);

    // ---------------- powertrain: automatic gearbox + torque converter
    const wheelRpm = (Math.abs(s.vx) / p.wheelRadius) * (60 / (2 * Math.PI));
    const ratio = () => p.gears[s.gear - 1] * p.finalDrive;
    if (s.shiftTimer > 0) s.shiftTimer -= dt;
    else {
      // shift schedule: early, quiet upshifts when cruising; revs held when the pedal is down
      const up = 1900 + 3700 * s.throttle ** 1.5;
      const down = 1150 + 1900 * s.throttle ** 1.5;
      const rpmHere = wheelRpm * ratio();
      if (rpmHere > up && s.gear < p.gears.length) {
        s.gear++;
        s.shiftTimer = 0.35;
      } else if (rpmHere < down && s.gear > 1) {
        s.gear--;
        s.shiftTimer = 0.3;
      }
    }
    const locked = wheelRpm * ratio();
    // torque converter: lets the engine run above the wheels at launch and multiplies torque (stall ratio ~1.9)
    const stall = 1500 + 1800 * s.throttle;
    const slip = locked < stall;
    s.rpm += ((slip ? Math.max(locked, p.idleRpm + (stall - p.idleRpm) * s.throttle) : Math.max(locked, p.idleRpm)) - s.rpm) * Math.min(1, dt * 8);
    const multiplier = slip ? 1 + 0.9 * (1 - locked / stall) : 1;
    let engineT = this.engineTorque(s.rpm, s.throttle);
    if (s.shiftTimer > 0.15) engineT *= 0.25; // torque cut while shifting
    let drive = (engineT * multiplier * ratio() * p.driveline) / p.wheelRadius;
    if (Math.abs(s.vx) < 0.3 && s.throttle < 0.02) drive = Math.max(0, drive); // no engine braking pushing backwards at rest
    if (s.vx < 0.5 && s.throttle < 0.02 && s.brake < 0.02 && grade < 0.02) drive = Math.max(drive, 180); // automatic "creep"
    if (u.reverse) drive = s.vx < -5 ? 0 : -Math.abs(drive) * 0.8; // reverse gear (≈ 1st ratio), limited to ~18 km/h
    s.powerKw = Math.max(0, (engineT * s.rpm * 2 * Math.PI) / 60 / 1000);

    // ---------------- vertical loads with longitudinal transfer
    const W = p.mass * G * Math.cos(grade);
    const transfer = (p.mass * s.ax * p.cgHeight) / p.wheelbase;
    const fzF = Math.max(0.15 * W, (W * p.lr) / p.wheelbase - transfer);
    const fzR = Math.max(0.15 * W, (W * p.lf) / p.wheelbase + transfer);

    // ---------------- longitudinal forces (FWD), with traction control and ABS
    const maxFront = this.mu * fzF;
    s.tcs = drive > maxFront;
    drive = clamp(drive, -maxFront, maxFront);
    const brakeDemand = s.brake * p.brakeForce;
    const brakeLimit = this.mu * (fzF + fzR) * 0.98;
    s.abs = brakeDemand > brakeLimit && Math.abs(s.vx) > 1;
    const brake = Math.min(brakeDemand, brakeLimit);
    let fx = drive - this.resistance() - (s.vx > 0.05 ? brake : s.vx < -0.05 ? -brake : 0);
    // brakes hold the car at rest
    if (Math.abs(s.vx) <= 0.05 && Math.abs(drive - this.resistance()) <= brake) {
      fx = 0;
      s.vx = 0;
    }

    // ---------------- lateral: dynamic bicycle with saturating tyres, blended to kinematic at low speed
    const v = Math.abs(s.vx);
    const blend = clamp((v - 2) / 3, 0, 1);
    let dvy = 0;
    let dr = 0;
    let fyF = 0;
    let fyR = 0;
    if (blend > 0) {
      const vxs = Math.max(v, 0.5) * Math.sign(s.vx || 1);
      const aF = s.steer - Math.atan2(s.vy + p.lf * s.r, Math.abs(vxs)) * Math.sign(vxs);
      const aR = -Math.atan2(s.vy - p.lr * s.r, Math.abs(vxs)) * Math.sign(vxs);
      const capF = Math.sqrt(Math.max(0, (this.mu * fzF) ** 2 - drive ** 2)); // friction circle: drive force eats lateral grip
      const capR = this.mu * fzR;
      fyF = sat(p.corneringFront * aF, capF);
      fyR = sat(p.corneringRear * aR, capR);
      s.gripFront = capF > 0 ? Math.abs(fyF) / capF : 1;
      s.gripRear = Math.abs(fyR) / capR;
      s.slipAngle = Math.atan2(s.vy, Math.max(0.5, v));
      dvy = (fyF * Math.cos(s.steer) + fyR) / p.mass - s.vx * s.r;
      dr = (p.lf * fyF * Math.cos(s.steer) - p.lr * fyR) / p.inertia;
    }
    const ax = fx / p.mass - (fyF * Math.sin(s.steer)) / p.mass;
    s.vx += (ax + s.vy * s.r * blend) * dt;
    if (s.vx < 0 && s.throttle > 0 && s.brake === 0 && !u.reverse) s.vx = Math.max(s.vx, 0);
    if (blend > 0) {
      s.vy += dvy * dt * blend;
      s.r += dr * dt * blend;
    }
    // kinematic part
    const rKin = (s.vx * Math.tan(s.steer)) / p.wheelbase;
    const vyKin = rKin * p.lr;
    s.r = blend * s.r + (1 - blend) * rKin;
    s.vy = blend * s.vy + (1 - blend) * vyKin;

    // ---------------- integrate pose
    const c = Math.cos(s.yaw);
    const sn = Math.sin(s.yaw);
    s.x += (s.vx * c - s.vy * sn) * dt;
    s.y += (s.vx * sn + s.vy * c) * dt;
    s.yaw = wrap(s.yaw + s.r * dt);
    // measured accelerations in the body frame (what an IMU on the car reads, minus gravity)
    s.ax += (ax - s.ax) * Math.min(1, dt * 20);
    s.ay += (s.vx * s.r + dvy * blend - s.ay) * Math.min(1, dt * 20);
    s.odometer += Math.abs(s.vx) * dt;
    s.fuelRate = Math.max(p.fuelIdleLph * (s.rpm / p.idleRpm) ** 0.5, (s.powerKw * p.bsfc) / PETROL); // l/h
    if (s.throttle < 0.02 && s.vx > 3) s.fuelRate = 0; // fuel cut on overrun
    s.fuelUsed += (s.fuelRate * dt) / 3600;
  }

  /** telemetry in human units */
  telemetry() {
    const s = this.s;
    const p = this.p;
    const v = Math.abs(s.vx);
    return {
      speedKmh: v * 3.6,
      rpm: s.rpm,
      gear: s.reverse || s.vx < -0.2 ? 'R' : v < 0.1 && s.throttle < 0.02 ? 'D' : String(s.gear),
      throttle: s.throttle,
      brake: s.brake,
      steerDeg: (s.steer * 180) / Math.PI,
      wheelDeg: (s.steer * p.steeringRatio * 180) / Math.PI,
      axG: s.ax / G,
      ayG: s.ay / G,
      yawRateDps: (s.r * 180) / Math.PI,
      slipDeg: (s.slipAngle * 180) / Math.PI,
      gripFront: s.gripFront,
      gripRear: s.gripRear,
      powerKw: s.powerKw,
      fuelRate: s.fuelRate,
      fuelUsed: s.fuelUsed,
      instantLper100: v > 1 ? (s.fuelRate / (v * 3.6)) * 100 : null,
      odometerKm: s.odometer / 1000,
      gradePct: Math.tan(s.grade) * 100,
      abs: s.abs,
      tcs: s.tcs,
    };
  }
}

/**
 * Turns an acceleration request (m/s²) into throttle/brake, like the
 * longitudinal controller of a drive-by-wire car: model feed-forward
 * (mass × a + resistances) plus a PI correction on measured acceleration.
 */
export class LongitudinalController {
  constructor(car) {
    this.car = car;
    this.i = 0;
  }
  reset() {
    this.i = 0;
  }
  update(aCmd, dt) {
    const car = this.car;
    const s = car.s;
    const err = aCmd - s.ax;
    this.i = clamp(this.i + err * dt * 0.6, -1.5, 1.5);
    const a = aCmd + 0.35 * err + this.i;
    const force = car.p.mass * a + car.resistance(Math.max(0, s.vx)) - (s.vx < 0.3 ? 0 : 0);
    // engine braking alone gives roughly 0.3–0.6 m/s² of deceleration at speed
    const engineBrake = s.vx > 2 ? -car.engineTorque(s.rpm, 0) * car.p.gears[s.gear - 1] * car.p.finalDrive / car.p.wheelRadius : 0;
    if (force >= 0) return { throttle: clamp(force / Math.max(1, car.maxDriveForce()), 0, 1), brake: 0 };
    const need = -force - engineBrake;
    return { throttle: 0, brake: need > 0 ? clamp(need / car.p.brakeForce, 0, 1) : 0 };
  }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sat = (v, cap) => (v > cap ? cap : v < -cap ? -cap : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
