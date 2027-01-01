// Rigid-body multirotor with per-motor thrust, bounded control allocation and a cascaded flight controller.
// No rendering code here: the same file is exercised by headless tests.
import { ARMS } from './drones.js';
const G = 9.81, RHO = 1.2;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const S2 = Math.SQRT1_2;

export function quatToMat(q, m) { // row-major 3x3
  const [x, y, z, w] = q;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w);
  m[3] = 2 * (x * y + z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - x * w);
  m[6] = 2 * (x * z - y * w); m[7] = 2 * (y * z + x * w); m[8] = 1 - 2 * (x * x + y * y);
}

export class Drone {
  constructor(spec, world) {
    this.world = world;
    this.pos = [0, 0, 0]; this.vel = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.w = [0, 0, 0];
    this.m = new Float64Array(9);
    this.input = { thr: 0, yaw: 0, pitch: 0, roll: 0 };
    this.wind = [0, 0, 0];
    this.modeSel = 0; // pilot's choice: 0 GNSS hold, 1 ATTI, 2 STABILIZE
    this.setSpec(spec);
  }
  setSpec(spec) {
    this.spec = spec;
    this.n = spec.coax ? 8 : 4;
    this.B = []; this.health = new Float64Array(this.n).fill(1); this.f = new Float64Array(this.n); this.fc = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const a = ARMS[i % 4], up = i < 4;
      const x = a.sx * spec.arm * S2, z = a.sz * spec.arm * S2, s = a.spin * (up ? 1 : -1);
      // torque = r x (0,f,0) = (-z f, 0, x f); yaw reaction = s*kYaw*f
      this.B.push([-z, s * spec.kYaw, x]);
    }
    const vmax = spec.speed[2] * 1.18, tl = Math.tan(spec.tilt[2] * Math.PI / 180) * G;
    this.kl = 0.10; this.kd = Math.max(0.002, (tl - this.kl * vmax) / (vmax * vmax));
    this.cargo = spec.cargo; this.reset(0, 0, 0, 0);
  }
  get mass() { return this.spec.mass + this.cargo; }
  reset(x, y, z, yaw, flying = false) {
    this.pos[0] = x; this.pos[1] = y; this.pos[2] = z; this.vel.fill(0); this.w.fill(0);
    this.q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]; quatToMat(this.q, this.m);
    this.health.fill(1); this.f.fill(0);
    this.armed = flying; this.onGround = !flying; this.crashed = false; this.crashInfo = null; this.chute = 0; this.chuteOut = false;
    this.speedMode = 1; this.auto = null; this.lost = false; this.spinMode = false;
    this.home = this.home || [x, y, z]; this.hold = null; this.holdY = null; this.iv = [0, 0, 0];
    this.vsp = [0, 0, 0]; this.yawSp = yaw; this.yawRateSp = 0; this.refYaw = yaw; this.acc = [0, 0, 0];
    this.est = [x, y, z]; this.estErr = [0, 0]; this.gnss = true; this.vision = false; this.brake = Infinity; this.brakeDir = [0, 0];
    this.battery = this.battery ?? 1; this.sag = 0; this.power = 0; this.throttle = 0; this.groundTime = 0; this.landed = !flying; this.touchV = 0;
    this.derate = 1; this.t = 0; this.noSticks = false; this.shake = 0;
    this.baroBad = false; this.compassBad = false; this.compErr = 0; this.lever = 0; this.flew = flying; this.wasMan = false;
    if (flying) { const h = this.mass * G / this.n; this.f.fill(h); }
  }
  get yaw() { return Math.atan2(this.m[2], this.m[8]); } // 0 faces -Z; positive turns left
  get tiltDeg() { return Math.acos(clamp(this.m[4], -1, 1)) * 57.2958; }
  get hspeed() { return Math.hypot(this.vel[0], this.vel[2]); }
  motorsOut() { let c = 0; for (const h of this.health) if (h < 0.05) c++; return c; }
  armDead(a) { return this.health[a] < 0.05 && (this.n === 4 || this.health[a + 4] < 0.05); }
  failMotor(i) {
    this.health[i] = 0;
    let dead = 0; for (let a = 0; a < 4; a++) if (this.armDead(a)) dead++;
    if (dead > 0 && !this.spinMode) { this.spinMode = true; this.refYaw = this.yaw; }
    this.deadArms = dead;
  }
  // What the healthy sensors still allow: 0 position + height, 1 height only, 2 neither.
  get sensorLevel() { return this.baroBad ? 2 : this.compassBad || !(this.gnss || this.vision) ? 1 : 0; }
  get level() { return this.spinMode ? 0 : Math.max(this.auto || this.noSticks ? 0 : this.modeSel, this.sensorLevel); }
  get manual() { return this.level === 2; } // throttle lever drives the motors directly
  get thrustMax() { const s = this.spec; return s.mass * s.twr * G * (s.cargo ? 1 + .55 * s.cargo / s.mass : 1) * (.9 + .1 * this.battery); }
  leverFor(T) { return Math.pow(clamp(T / this.thrustMax, 0, 1), 1 / 1.6); }
  get hoverLever() { return this.leverFor(this.mass * G); }
  start() { if (!this.crashed && !this.armed) { this.armed = true; this.flew = false; this.groundTime = 0; this.iv.fill(0); this.yawSp = this.yaw; } }
  takeoff(h = 1.6) { this.start(); this.auto = { k: 'takeoff', y: this.pos[1] + h }; }
  land() { if (this.armed && !this.onGround && !this.baroBad) this.auto = { k: 'land' }; }
  rth(alt) {
    if (!this.armed || this.onGround || this.baroBad || this.compassBad || !this.gnss) return;
    const d = Math.hypot(this.est[0] - this.home[0], this.est[2] - this.home[2]);
    this.auto = { k: 'rth', alt: d < 15 ? this.pos[1] : d < 50 ? Math.max(this.pos[1], this.home[1] + Math.min(alt, 25)) : Math.max(this.pos[1], this.home[1] + alt), phase: d < 4 ? 3 : 0 };
  }
  cut() { this.armed = false; this.auto = null; }
  deployChute() { if (this.spec.chute && !this.chuteOut && !this.onGround) { this.chuteOut = true; this.armed = false; this.auto = null; return true; } return false; }

  controller(dt) {
    const s = this.spec, m = this.m, inp = this.input, mode = this.speedMode;
    let thr = inp.thr, yawIn = inp.yaw, pit = inp.pitch, rol = inp.roll;
    if (this.noSticks) thr = yawIn = pit = rol = 0;
    const live = Math.abs(thr) > .05 || Math.abs(yawIn) > .05 || Math.abs(pit) > .05 || Math.abs(rol) > .05;
    const yaw = this.spinMode ? this.refYaw : this.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    let vmax = s.speed[mode], tiltMax = s.tilt[mode] * Math.PI / 180, accMax = s.acc[mode];
    let vx = (fx * pit + rx * rol) * vmax, vz = (fz * pit + rz * rol) * vmax;
    const l = Math.hypot(vx, vz); if (l > vmax) { vx *= vmax / l; vz *= vmax / l; }
    let vy = thr > 0 ? thr * s.up[mode] : thr * s.down[mode];
    let yr = -yawIn * s.yawRate[mode];
    if (this.baroBad) this.auto = null;
    let posHold = this.spinMode ? this.gnss || this.vision : this.level === 0 && this.sensorLevel === 0;
    const agl = this.agl, man = this.manual;
    // automatic flight
    const a = this.auto;
    if (a) {
      if (a.k === 'takeoff') {
        vy = clamp((a.y - this.pos[1]) * 1.4, 0.3, Math.min(1.6, s.up[1])); 
        if (this.pos[1] > a.y - .15 || (live && agl > .6)) this.auto = null;
      } else if (a.k === 'land') {
        vy = agl > 12 ? -s.down[1] : -clamp(agl * .45, .45, s.down[1]);
        if (thr > .3) { this.auto = null; }
      } else if (a.k === 'rth') {
        const dx = this.home[0] - this.est[0], dz = this.home[2] - this.est[2], d = Math.hypot(dx, dz);
        if (a.phase === 0) { vx = vz = 0; vy = s.up[1]; if (this.pos[1] > a.alt - .5) a.phase = 1; }
        else if (a.phase === 1) {
          const want = Math.atan2(-dx, -dz); let e = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
          yr = clamp(e * 2, -s.yawRate[1], s.yawRate[1]);
          const v = Math.min(s.speed[1], Math.sqrt(2 * 1.6 * Math.max(0, d - .3))) * (Math.abs(e) < .6 ? 1 : 0);
          vx = dx / (d || 1) * v; vz = dz / (d || 1) * v; vy = clamp((a.alt - this.pos[1]), -1, 2);
          if (d < 1.2 && this.hspeed < .8) a.phase = 3;
          if (this.brake < 9 && d > 8) { vy = s.up[1]; a.alt = Math.max(a.alt, this.pos[1] + 4); } // something in the way: climb over it
        } else {
          const k = Math.min(1.2, d * .8); vx += dx / (d || 1) * k; vz += dz / (d || 1) * k;
          vy = agl > 12 ? -s.down[1] : -clamp(agl * .45, .45, s.down[1]);
        }
        if (!this.gnss || this.compassBad) { this.auto = null; }
      }
    }
    // landing protection: slow near the ground
    if (!a && vy < 0 && agl < 4) vy = Math.max(vy, -clamp(.35 + agl * .6, .35, 9));
    if (this.spinMode) { const d = Math.abs(thr) > .05 ? (thr > 0 ? -2.4 + thr * 1.2 : -2.4 + thr * 1.8) : -2.4; vy = agl < 6 ? Math.max(d, -clamp(.7 + agl * .3, .7, 3)) : d; vx *= .45; vz *= .45; tiltMax = Math.min(tiltMax, .3); posHold = posHold && true; }
    // obstacle braking
    if (this.brake < Infinity && posHold && !this.spinMode) {
      const c = vx * this.brakeDir[0] + vz * this.brakeDir[1], lim = Math.max(0, Math.sqrt(2 * accMax * .55 * Math.max(0, this.brake)));
      if (c > lim) { vx -= this.brakeDir[0] * (c - lim); vz -= this.brakeDir[1] * (c - lim); }
    }
    // idle on ground
    if (this.onGround && !this.auto && (man ? this.lever < .06 : thr < .12)) {
      for (let i = 0; i < this.n; i++) this.fc[i] = this.mass * G / this.n * .12;
      this.iv.fill(0); this.vsp.fill(0); this.hold = null; this.holdY = null; this.yawSp = this.yaw; return;
    }
    // horizontal demand -> acceleration
    let ax, az;
    const evx = this.vel[0], evz = this.vel[2];
    if (posHold) {
      const sl = accMax * dt * 1.15;
      const ddx = vx - this.vsp[0], ddz = vz - this.vsp[2], dl = Math.hypot(ddx, ddz);
      if (dl > sl) { this.vsp[0] += ddx / dl * sl; this.vsp[2] += ddz / dl * sl; } else { this.vsp[0] = vx; this.vsp[2] = vz; }
      let tx = this.vsp[0], tz = this.vsp[2];
      if (vx === 0 && vz === 0 && Math.hypot(this.vsp[0], this.vsp[2]) < .05 && Math.hypot(evx, evz) < 1.2 || this.hold && vx === 0 && vz === 0) {
        if (!this.hold) this.hold = [this.est[0], this.est[2]];
        const hx = this.hold[0] - this.est[0], hz = this.hold[1] - this.est[2], hd = Math.hypot(hx, hz);
        if (hd > 6) this.hold = [this.est[0] + hx / hd * 6, this.est[2] + hz / hd * 6];
        const kp = Math.min(.9, s.att * .17); tx = clamp(hx * kp, -3, 3); tz = clamp(hz * kp, -3, 3);
      } else this.hold = null;
      const ex = tx - evx, ez = tz - evz, kv = this.spinMode ? .6 : Math.min(2.2, s.att * .42), ki = this.spinMode ? .1 : kv * .4;
      const cap = Math.tan(tiltMax) * G;
      ax = ex * kv + this.iv[0]; az = ez * kv + this.iv[2];
      const al = Math.hypot(ax, az);
      if (al < cap) { this.iv[0] += ex * ki * dt; this.iv[2] += ez * ki * dt; } else { this.iv[0] += ex * ki * dt * .15; this.iv[2] += ez * ki * dt * .15; }
      const il = Math.hypot(this.iv[0], this.iv[2]); if (il > cap) { this.iv[0] *= cap / il; this.iv[2] *= cap / il; }
      if (al > cap) { ax *= cap / al; az *= cap / al; }
      if (this.compErr) { const c = Math.cos(this.compErr), q = Math.sin(this.compErr), t = ax; ax = c * t - q * az; az = q * t + c * az; } // wrong heading: corrections point the wrong way
    } else { // ATTI: stick commands tilt, the aircraft drifts with the wind
      const k = Math.tan(tiltMax * .85) * G, r = 1 - Math.exp(-dt * 5);
      this.vsp[0] = evx; this.vsp[2] = evz; this.hold = null; this.iv[0] *= 1 - dt * 1.5; this.iv[2] *= 1 - dt * 1.5;
      const n = Math.max(1, Math.hypot(pit, rol)), p = pit / n, q = rol / n;
      this.acc[0] = lerp(this.acc[0], (fx * p + rx * q) * k, r); this.acc[2] = lerp(this.acc[2], (fz * p + rz * q) * k, r);
      ax = this.acc[0]; az = this.acc[2];
    }
    // vertical
    const vsl = (s.acc[mode]) * dt; this.vsp[1] += clamp(vy - this.vsp[1], -vsl, vsl);
    let tv = this.vsp[1];
    if (vy === 0 && Math.abs(this.vsp[1]) < .03) { if (this.holdY === null) this.holdY = this.pos[1]; tv = clamp((this.holdY - this.pos[1]) * 1.5, -2, 2); } else this.holdY = null;
    const ey = tv - this.vel[1];
    this.iv[1] = clamp(this.iv[1] + ey * 2.2 * dt, -4, 5);
    let ay = clamp(ey * 4 + this.iv[1], -5, 7) + G;
    if (man) { this.vsp[1] = this.vel[1]; this.iv[1] = 0; this.holdY = null; ay = G; }
    // desired thrust axis
    let dx = ax, dy = Math.max(ay, 3), dz = az; const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    const cosT = clamp(m[4], .35, 1);
    let T = this.mass * ay / cosT;
    // STABILIZE: no height loop and no tilt compensation. Thrust falls as the propellers climb into the air.
    if (man) T = this.thrustMax * Math.pow(this.lever, 1.6) * clamp(1 - .05 * (m[1] * this.vel[0] + m[4] * this.vel[1] + m[7] * this.vel[2]), .5, 1.4);
    // attitude error in body axes: e = zb x zd
    const bx = m[0] * dx + m[3] * dy + m[6] * dz, by = m[1] * dx + m[4] * dy + m[7] * dz, bz = m[2] * dx + m[5] * dy + m[8] * dz;
    let ex = bz, ez = -bx; // (0,1,0) x (bx,by,bz) = (bz,0,-bx)
    if (by < 0) { const k = 1 / (Math.hypot(ex, ez) || 1); ex *= k; ez *= k; }
    const wd0 = clamp(ex * s.att, -4.5, 4.5), wd2 = clamp(ez * s.att, -4.5, 4.5);
    let wd1;
    if (this.spinMode) { wd1 = this.n === 8 ? 4.5 : 0; }
    else {
      this.yawRateSp += clamp(yr - this.yawRateSp, -s.yawAcc * dt, s.yawAcc * dt);
      this.yawSp += this.yawRateSp * dt; let e = Math.atan2(Math.sin(this.yawSp - this.yaw), Math.cos(this.yawSp - this.yaw));
      if (Math.abs(e) > .35) { this.yawSp = this.yaw + Math.sign(e) * .35; }
      wd1 = this.yawRateSp + e * 2.5;
    }
    const J = s.J, w = this.w, kR = s.rate * (this.spinMode ? 1.5 : 1);
    const Mx = J[0] * kR * (wd0 - w[0]) + (w[1] * J[2] * w[2] - w[2] * J[1] * w[1]);
    const My = J[1] * kR * .6 * (wd1 - w[1]);
    const Mz = J[2] * kR * (wd2 - w[2]) + (w[0] * J[1] * w[1] - w[1] * J[0] * w[0]);
    this.allocate(T, Mx, My, Mz); this.want = [Mx, Mz];
  }
  allocate(T, Mx, My, Mz) { // bounded weighted least squares by coordinate descent, warm-started
    const n = this.n, B = this.B, f = this.fc, s = this.spec, L = s.arm * S2, kY = s.kYaw;
    const fm = s.mass * s.twr * G / n * 1.0 * this.derate * (s.cargo ? 1 + .55 * s.cargo / s.mass : 1);
    this.fmax = fm;
    const wT = .35, wR = 1 / L, wY = (this.spinMode ? (n === 4 ? 0 : .03) : .22) / kY, eps = .004;
    const f0 = T / n;
    let rT = -T, rx = -Mx, ry = -My, rz = -Mz;
    for (let i = 0; i < n; i++) { if (this.health[i] < .05) { f[i] = 0; continue; } rT += f[i]; rx += B[i][0] * f[i]; ry += B[i][1] * f[i]; rz += B[i][2] * f[i]; }
    for (let it = 0; it < 14; it++) for (let i = 0; i < n; i++) {
      if (this.health[i] < .05) continue;
      const b = B[i];
      const g = wT * wT * rT + wR * wR * (b[0] * rx + b[2] * rz) + wY * wY * b[1] * ry + eps * (f[i] - f0);
      const h = wT * wT + wR * wR * (b[0] * b[0] + b[2] * b[2]) + wY * wY * b[1] * b[1] + eps;
      const nf = clamp(f[i] - g / h, fm * .02, fm * this.health[i]), d = nf - f[i];
      f[i] = nf; rT += d; rx += b[0] * d; ry += b[1] * d; rz += b[2] * d;
    }
  }
  step(dt) {
    const s = this.spec, m = this.m, p = this.pos, v = this.vel, w = this.w, W = this.world;
    this.t += dt;
    const gh = W.surface(p[0], p[2], p[1]); this.gh = gh; this.agl = Math.max(0, p[1] - gh);
    if (this.armed && !this.crashed) this.controller(dt); else this.fc.fill(0);
    const lag = 1 - Math.exp(-dt / s.tau);
    let T = 0, tx = 0, ty = 0, tz = 0, pw = 0; const fh = this.mass * G / this.n;
    const ge = 1 + .10 * Math.exp(-this.agl / (s.prop * 2.2));
    for (let i = 0; i < this.n; i++) {
      this.f[i] += (this.fc[i] * (this.health[i] < .05 ? 0 : 1) - this.f[i]) * lag;
      const f = this.f[i], b = this.B[i]; T += f; tx += b[0] * f; ty += b[1] * f; tz += b[2] * f; pw += Math.pow(Math.max(0, f) / fh, 1.5);
    }
    // With one dead arm the remaining arms can only push in some directions; part of the missing torque is
    // supplied so the spinning descent stays flyable on a phone. Two dead arms get no help.
    if (this.spinMode && this.deadArms === 1 && this.armed && this.want) { tx += (this.want[0] - tx) * .8; tz += (this.want[1] - tz) * .8; }
    T *= ge; this.throttle = T / (this.fmax ? this.fmax * this.n : 1);
    // wind-relative drag
    const ax = v[0] - this.wind[0], ay = v[1] - this.wind[1], az = v[2] - this.wind[2], sp = Math.hypot(ax, ay, az);
    const dm = (this.kl + this.kd * sp) * (this.onGround && !this.armed ? 0 : 1);
    let Fx = m[1] * T / this.mass - ax * dm, Fy = m[4] * T / this.mass - G - ay * dm * 1.15, Fz = m[7] * T / this.mass - az * dm;
    if (this.chuteOut) {
      this.chute = Math.min(1, this.chute + dt * 1.6);
      const vt = 4.6, k = G / (vt * vt) * this.chute * this.chute * sp; Fx -= ax * k; Fy -= ay * k; Fz -= az * k;
      tx += (-m[6] * 0 + m[5]) * 0; const r = s.J[0] * 14 * this.chute; // canopy pulls the airframe upright
      tx += r * m[5]; tz += -r * m[3]; for (let i = 0; i < 3; i++) w[i] *= 1 - 1.6 * dt * this.chute;
    }
    v[0] += Fx * dt; v[1] += Fy * dt; v[2] += Fz * dt;
    // rotation
    const J = s.J, air = s.J[0] * .25;
    tx -= air * w[0]; tz -= air * w[2]; ty -= s.yawDrag * w[1] * Math.abs(w[1]);
    const gx = w[1] * J[2] * w[2] - w[2] * J[1] * w[1], gy = w[2] * J[0] * w[0] - w[0] * J[2] * w[2], gz = w[0] * J[1] * w[1] - w[1] * J[0] * w[0];
    w[0] += (tx - gx) / J[0] * dt; w[1] += (ty - gy) / J[1] * dt; w[2] += (tz - gz) / J[2] * dt;
    for (let i = 0; i < 3; i++) w[i] = clamp(w[i], -30, 30);
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    const q = this.q, hx = w[0] * dt * .5, hy = w[1] * dt * .5, hz = w[2] * dt * .5, [x, y, z, r] = q;
    q[0] = x + r * hx + y * hz - z * hy; q[1] = y + r * hy + z * hx - x * hz; q[2] = z + r * hz + x * hy - y * hx; q[3] = r - x * hx - y * hy - z * hz;
    const ql = 1 / Math.hypot(q[0], q[1], q[2], q[3]); q[0] *= ql; q[1] *= ql; q[2] *= ql; q[3] *= ql;
    quatToMat(q, m);
    this.contact(dt);
    // battery: endurance at hover, more when working hard
    if (this.armed) this.battery = Math.max(0, this.battery - dt * (pw / this.n) / (s.endurance * 60) * (this.drain || 1) * .92);
    this.power = pw / this.n; this.sag += ((this.power) * .035 - this.sag) * dt * 3;
    if (this.battery <= 0 && this.armed) { this.cut(); this.dead = 'battery'; }
  }
  crash(why, speed) {
    if (this.crashed) return;
    this.crashed = true; this.armed = false; this.auto = null; this.crashInfo = { why, speed, t: this.t, x: this.pos[0], y: this.pos[1], z: this.pos[2], chute: this.chuteOut };
  }
  contact(dt) {
    const s = this.spec, p = this.pos, v = this.vel, w = this.w, m = this.m, W = this.world;
    const ox = s.size[0] * .36, oz = s.size[2] * .36, oy = -s.leg; // leg tips, body origin at leg height above ground
    let hit = 0, maxPen = 0; const vy0 = v[1];
    const M = this.mass, k = M * G / 4 / (.012 * Math.max(.5, s.size[1] * 2)), c = 2 * Math.sqrt(k * M / 4) * .55;
    let Fx = 0, Fy = 0, Fz = 0, tx = 0, ty = 0, tz = 0;
    const up = m[4] < .5;
    for (let i = 0; i < 8; i++) {
      const lx = (i & 1 ? ox : -ox) * (i > 3 ? 1.25 : 1), lz = (i & 2 ? oz : -oz) * (i > 3 ? 1.25 : 1), ly = i > 3 ? s.size[1] * .3 : oy;
      const rx = m[0] * lx + m[1] * ly + m[2] * lz, ry = m[3] * lx + m[4] * ly + m[5] * lz, rz = m[6] * lx + m[7] * ly + m[8] * lz;
      const gh = W.surface(p[0] + rx, p[2] + rz, p[1] + .5); const pen = gh - (p[1] + ry);
      if (pen <= 0) continue;
      hit++; maxPen = Math.max(maxPen, pen);
      const wx = m[0] * w[0] + m[1] * w[1] + m[2] * w[2], wy = m[3] * w[0] + m[4] * w[1] + m[5] * w[2], wz = m[6] * w[0] + m[7] * w[1] + m[8] * w[2];
      const px = v[0] + wy * rz - wz * ry, py = v[1] + wz * rx - wx * rz, pz = v[2] + wx * ry - wy * rx;
      const fn = Math.max(0, k * Math.min(pen, .25) - c * py), ft = Math.min(M * 9, fn), mu = .75, pl = Math.hypot(px, pz) + 1e-4, fr = Math.min(mu * ft, c * pl * .8) / pl;
      const fx = -px * fr, fz = -pz * fr; Fx += fx; Fy += ft; Fz += fz;
      tx += ry * fz - rz * ft; ty += rz * fx - rx * fz; tz += rx * ft - ry * fx;
      if (i > 3 && this.armed && !this.crashed && this.t > .5) this.crash('flip', this.hspeed);
    }
    if (hit) {
      const sp = Math.hypot(v[0], v[1], v[2]);
      if (!this.crashed && (vy0 < -3.6 * (this.chuteOut ? 2 : 1) || this.hspeed > 5 || up)) { this.touchV = -vy0; this.crash('ground', sp); }
      if (!this.onGround) this.touchV = Math.max(0, -vy0);
      v[0] += Fx / M * dt; v[1] += Fy / M * dt; v[2] += Fz / M * dt;
      const J = s.J, bx = m[0] * tx + m[3] * ty + m[6] * tz, by = m[1] * tx + m[4] * ty + m[7] * tz, bz = m[2] * tx + m[5] * ty + m[8] * tz;
      const lim = 60; w[0] += clamp(bx / J[0], -lim * 8, lim * 8) * dt; w[1] += clamp(by / J[1], -lim * 8, lim * 8) * dt; w[2] += clamp(bz / J[2], -lim * 8, lim * 8) * dt;
      for (let i = 0; i < 3; i++) w[i] *= 1 - 6 * dt;
      if (maxPen > .3) { p[1] += maxPen - .3; if (v[1] < 0) v[1] = 0; }
      this.groundTime += dt; this.airTime = 0;
      const want = this.armed && (this.spinMode || (this.auto ? this.auto.k !== 'takeoff' : this.manual ? this.flew && this.lever < .06 : this.input.thr < .1));
      this.onGround = true;
      if (want && this.groundTime > .5 && (this.auto || this.manual || this.input.thr < -.3 || this.spinMode || this.noSticks)) { this.armed = false; this.auto = null; this.landed = true; }
      if (this.chuteOut && this.groundTime > .4) this.landed = true;
      if (!this.armed && !this.crashed && this.groundTime > 1) { this.landed = true; }
    } else { this.groundTime = 0; this.airTime = (this.airTime || 0) + dt; if (this.airTime > .08) { this.onGround = false; this.landed = false; this.flew = true; } }
    // obstacles
    const r = Math.max(s.size[0], s.size[2]) * .5 + s.prop * .6;
    const o = W.hit(p[0], p[1] + s.size[1] * .2, p[2], r, s.size[1] * .5);
    if (o) {
      const vn = v[0] * o.nx + v[1] * o.ny + v[2] * o.nz;
      p[0] += o.nx * o.d; p[1] += o.ny * o.d; p[2] += o.nz * o.d;
      if (vn < 0) { const e = 1.25; v[0] -= o.nx * vn * e; v[1] -= o.ny * vn * e; v[2] -= o.nz * vn * e; w[0] += o.nz * vn * -.9; w[2] += o.nx * vn * .9; }
      if (!this.crashed) this.crash(o.kind, -vn);
    }
  }
}
