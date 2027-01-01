// Touch sticks, keyboard, gamepad -> one normalised command.
import { clamp } from './physics.js';
const $ = s => document.querySelector(s), ease = v => Math.sign(v) * Math.pow(Math.abs(v), 1.55), dz = v => Math.abs(v) < .07 ? 0 : Math.sign(v) * (Math.abs(v) - .07) / .93;
export class Input {
  constructor(act) {
    this.k = {}; this.s = { L: [0, 0], R: [0, 0] }; this.kb = [0, 0, 0, 0]; this.mode = 2; this.out = { thr: 0, yaw: 0, pitch: 0, roll: 0 }; this.gp = null; this.orbit = [0, 0]; this.act = act; this.pb = []; this.man = false; this.lever = 0; this.grab = {}; this.knob = {};
    for (const id of ['L', 'R']) { const e = $('#st' + id), k = e.querySelector('i'); let pid = null, cx, cy, r; const mv = ev => { let x = (ev.clientX - cx) / r, y = (ev.clientY - cy) / r; this.raw(id, y); if (this.man && id === this.tid) { const g = this.grab[id]; this.lever = clamp(g.l + (g.y - y) / 2, 0, 1); this.s[id][0] = clamp(x, -1, 1); this.s[id][1] = 0; return; } const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } this.s[id][0] = x; this.s[id][1] = -y; k.style.transform = `translate(${x * r}px,${y * r}px)`; }; const end = ev => { if (ev.pointerId !== pid) return; pid = null; this.grab[id] = null; this.s[id][0] = this.s[id][1] = 0; k.style.transform = ''; this.ky = null; };
      this.knob[id] = { k, r: () => e.clientWidth * .36 };
      e.addEventListener('pointerdown', ev => { if (pid !== null) return; pid = ev.pointerId; try { e.setPointerCapture(pid); } catch (_) { } const b = e.getBoundingClientRect(); cx = b.left + b.width / 2; cy = b.top + b.height / 2; r = b.width * .36; mv(ev); ev.preventDefault(); act('touch'); }); e.addEventListener('pointermove', ev => ev.pointerId === pid && mv(ev)); e.addEventListener('pointerup', end); e.addEventListener('pointercancel', end); e.addEventListener('lostpointercapture', end); }
    addEventListener('keydown', e => { if (e.target.matches?.('input')) return; if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); if (!e.repeat) { this.k[e.code] = 1; act('key', e.code); } }); addEventListener('keyup', e => { delete this.k[e.code]; }); addEventListener('blur', () => { this.k = {}; });
    // drag on the picture: orbit in chase view, tilt in camera view; pinch or wheel: zoom
    const c = $('#gl'), pt = new Map(); let pd = 0; c.addEventListener('pointerdown', e => { pt.set(e.pointerId, [e.clientX, e.clientY]); try { c.setPointerCapture(e.pointerId); } catch (_) { } if (e.pointerType === 'touch') act('touch'); pd = 0; }); c.addEventListener('pointermove', e => { const p = pt.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY; if (pt.size === 1) act('drag', dx, dy); else if (pt.size === 2) { const [a, b] = [...pt.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pd) act('pinch', d / pd); pd = d; } }); const up = e => { pt.delete(e.pointerId); pd = 0; }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('wheel', e => { e.preventDefault(); act('pinch', Math.exp(-e.deltaY * .0012)); }, { passive: false }); c.addEventListener('contextmenu', e => e.preventDefault());
  }
  get tid() { return this.mode === 1 ? 'R' : 'L'; } // the stick that carries the throttle
  raw(id, y) { const g = this.grab[id] ||= { y, l: this.lever }; g.now = y; }
  // Direct throttle: the lever stays where it is left, like a stick without a centring spring.
  setManual(on, lever) {
    if (on === this.man) return; this.man = on; this.ky = null; const id = this.tid, g = this.grab[id];
    if (on) { this.lever = lever; this.s[id][1] = 0; if (g) { g.y = g.now; g.l = lever; } } else if (!g) { this.knob[id].k.style.transform = ''; }
    else this.s[id][1] = clamp(-g.now, -1, 1);
  }
  read(dt) {
    const k = this.k, t = [(k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0), (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0), (k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 1 : 0), (k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0)]; for (let i = 0; i < 4; i++) { const d = t[i] - this.kb[i], r = (t[i] === 0 ? 7 : 3.2) * dt; this.kb[i] += clamp(d, -r, r); }
    let [lx, ly] = this.s.L, [rx, ry] = this.s.R; const g = navigator.getGamepads ? [...navigator.getGamepads()].find(x => x && x.axes.length >= 4) : null; if (g) { const a = g.axes.map(v => Math.abs(v) < .06 ? 0 : v); if (Math.abs(a[0]) + Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[3]) > 0) { lx += a[0]; ly -= a[1]; rx += a[2]; ry -= a[3]; } g.buttons.forEach((b, i) => { if (b.pressed && !this.pb[i]) this.act('pad', i); this.pb[i] = b.pressed; }); this.act('padtilt', ((g.buttons[7]?.value || 0) - (g.buttons[6]?.value || 0)) * dt); }
    if (this.mode === 1) [ly, ry] = [ry, ly]; const o = this.out, f = v => clamp(ease(dz(clamp(v, -1, 1))), -1, 1);
    o.thr = clamp(f(ly) + this.kb[0], -1, 1); o.yaw = clamp(f(lx) + this.kb[1], -1, 1); o.pitch = clamp(f(ry) + this.kb[2], -1, 1); o.roll = clamp(f(rx) + this.kb[3], -1, 1);
    if (this.man) {
      this.lever = clamp(this.lever + o.thr * .42 * dt, 0, 1); if (o.thr && this.grab[this.tid]) { const q = this.grab[this.tid]; q.y = q.now; q.l = this.lever; } o.thr = 0;
      const K = this.knob[this.tid], y = this.lever * 2 - 1, x = this.s[this.tid][0] * Math.sqrt(1 - y * y), key = x.toFixed(2) + y.toFixed(3); if (key !== this.ky) { this.ky = key; const r = K.r(); K.k.style.transform = `translate(${x * r}px,${-y * r}px)`; }
    }
    return o;
  }
  sticks() { const k = this.kb, [a, b] = this.mode === 1 ? [k[2], k[0]] : [k[0], k[2]]; return [k[1], a, k[3], b]; }
}
