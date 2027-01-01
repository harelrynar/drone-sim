// Simulator loop: build area -> sensors -> physics at 240 Hz -> cameras -> HUD.
import { THREE, U, makeShared, Sky, TIMES, solidTextures, solidMaterial, rng, smooth, mix, noise } from './gfx.js';
import { World, Terrain, Forest, Solids, makeGrass, makeWater } from './world.js';
import { AREAS, Life } from './areas.js';
import { DRONES, ORDER, ARMS } from './drones.js';
import { Drone, clamp } from './physics.js';
import { DroneModel } from './dronemodel.js';
import { SCENARIOS } from './scenarios.js';
import { Particles, makePad, Course, Birds } from './fx.js';
import { Sound } from './audio.js';
import { Input } from './input.js';
import { UI, $ } from './ui.js';

const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('dsim.' + k)) ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('dsim.' + k, JSON.stringify(v)); } catch (e) { } } };
const mobile = matchMedia('(pointer:coarse)').matches;
const Q = {
  low: { name: 'נמוכה', dpr: 1, macro: 1024, tex: 512, shadow: 2048, near: 512, grass: 0, treeNear: 38, treeMax: 110, trees: .55, cars: .4, aniso: 2 },
  med: { name: 'בינונית', dpr: 1.5, macro: 2048, tex: 512, shadow: 4096, near: 1024, grass: 5200, treeNear: 62, treeMax: 240, trees: .85, cars: .6, aniso: 4 },
  high: { name: 'גבוהה', dpr: 2, macro: 2048, tex: 1024, shadow: 4096, near: 1024, grass: 15000, treeNear: 105, treeMax: 620, trees: 1, cars: 1, aniso: 8 }
};
const cfg = Object.assign({ drone: 's4', area: 'open', time: 'day', q: mobile ? 'med' : 'high', mode: 2, avoid: true, hints: true, sound: true, wind: 1, rth: null, stars: {}, best: {} }, store.get('cfg', {}));
if (!DRONES[cfg.drone]) cfg.drone = 's4'; if (!AREAS[cfg.area]) cfg.area = 'open'; if (!Q[cfg.q]) cfg.q = 'med'; if (!TIMES[cfg.time]) cfg.time = 'day';
const save = () => store.set('cfg', cfg);

const R = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, powerPreference: 'high-performance' });
R.toneMapping = THREE.ACESFilmicToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; R.info.autoReset = true;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(55, 1, .15, 11000); scene.matrixWorldAutoUpdate = true;
// Anonymous usage counts. Does nothing unless the page loads Umami.
const track = (name, data) => { try { window.umami?.track('sim-' + name, { drone: cfg.drone, area: cfg.area, ...data }); } catch (e) { } };
const sleep = () => new Promise(r => setTimeout(r, 0)), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const sim = {
  cfg, Q, d: null, world: null, mode: 'home', view: 'chase', link: 'ok', jam: 0, gale: 0, windBoost: 0, battFail: false, sc: null, rthAlt: 50, photos: [], fps: 60,
  gim: { pitch: -.12, tp: -.12, yaw: 0, bodyPitch: 0, roll: 0 }, zoom: 1, tz: 1, therm: false, spot: false, video: false, rec: 0, orbit: [0, .2], sats: 24, sig: 1, near4: [99, 99, 99, 99], windV: [0, 0, 0], cutUsed: false, chuteAlt: 0,
  warn(k, t) { ui.warn(k, t); snd.beep(k === 'crit' ? 1900 : k === 'ok' ? 1200 : 1500, .08, .16, k === 'crit' ? 4 : 2); if (navigator.vibrate && k === 'crit') try { navigator.vibrate([80, 60, 80]); } catch (e) { } },
  motorName(i) { return ARMS[i % 4].n + (this.d.n === 8 ? (i < 4 ? ' עליון' : ' תחתון') : ''); },
  distHome() { const d = this.d; return Math.hypot(d.pos[0] - d.home[0], d.pos[2] - d.home[2]); },
  failMotor(i) { const d = this.d; d.failMotor(i); this.smoke = { i, t: 0 }; snd.hit(.8, 1400); shake = .5; if (d.spinMode && this.view === 'gimbal') { this.view = 'chase'; ui.toast('עברנו למבט מבחוץ. הרחפן מסתובב'); } }
};
const ui = new UI(sim), snd = new Sound(); snd.on = cfg.sound; let shake = 0;
const input = new Input(onAct); input.mode = cfg.mode; if (mobile) document.body.classList.add('touch');

// ---------- building ----------
const models = {}; // kept after a switch, so their shaders stay ready
let shared, sky, solid, texQ, area = null, model, pad, parts, course, birds, busy = false;
async function init() {
  ui.load(.05, 'יוצר חומרים'); await sleep(); shared = makeShared(R, 8); sky = new Sky(R, scene); pad = makePad(); parts = new Particles(); course = sim.course = new Course(); birds = new Birds(); scene.add(pad, parts.o, course.g, birds.m); await build(); requestAnimationFrame(loop);
}
async function build() {
  busy = true; const q = Q[cfg.q], def = AREAS[cfg.area], al = Math.min(q.aniso, R.capabilities.getMaxAnisotropy()); sim.sc = null; course.hide();
  if (area) { scene.remove(area.g); area.g.traverse(o => { o.geometry?.dispose(); if (o.isInstancedMesh) o.dispose(); if (o.material && o.material !== solid) o.material.dispose(); }); area.forest.dispose(); for (const k of ['macro', 'mask', 'macroF', 'maskF', 'tH']) area.terrain[k].dispose(); area = null; }
  ui.load(.12, 'מצייר חזיתות, כבישים וגגות'); await sleep(); if (texQ !== q.tex) { solid?.dispose(); solid = solidMaterial(solidTextures(q.tex, al)); texQ = q.tex; }
  ui.load(.3, 'מפסל את פני השטח'); await sleep(); const g = new THREE.Group(), w = new World(), t = new Terrain(R, def, shared, al, q); w.terrain = t; w.water = def.water ?? -999; w.city = cfg.area === 'urban'; g.add(t.group);
  ui.load(.5, 'שותל עצים ובונה מבנים'); await sleep(); const S = new Solids(), F = new Forest(R, def.trees, q, al), L = new Life({ S, col: w, forest: F, terrain: t, r: rng(1234), q, city: w.city }); def.build(L); await sleep(); g.add(S.build(solid)); L.finish(solid, shared); g.add(L.group); F.finish(); g.add(F.group);
  let grass = null; if (q.grass) { grass = makeGrass(t, q.grass, cfg.q === 'high' ? 46 : 30, al); g.add(grass); } if (def.water !== undefined) g.add(cfg.area === 'open' ? makeWater(shared, def.water, 190, -170, 205, [.035, .07, .055], [.16, .17, .10], t.tH) : makeWater(shared, def.water, 1590, 0, 0, [.012, .05, .065], [.10, .20, .17], t.tH));
  scene.add(g); area = { g, world: w, terrain: t, forest: F, life: L, grass, def }; sim.world = w; sim.rthAlt = cfg.rth ?? def.rth;
  ui.load(.72, 'מאיר את הסצנה ומחשב צללים'); await sleep(); light(); setDrone(cfg.drone); toPad(); frameCam(0, true); ui.load(.86, 'מכין את הטיסה'); await sleep();
  R.compile(scene, cam); await sleep(); warm(); await sleep(); topMap(); for (const v of ['chase', 'gimbal']) { sim.view = v; frameCam(0, true); R.render(scene, cam); await sleep(); } sim.view = 'chase'; await sleep(); tune(); sim.mode = 'home'; busy = false; last = 0; for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 30)); ui.load(1, ''); ui.home();
}
function light() { // sun shadows for the whole world are rendered once, then only the aircraft casts into the sharp map
  const q = Q[cfg.q], f = area.forest, c = f.casters(), dyn = new Set(); scene.add(c); area.g.traverse(o => { if (o.isMesh) { if (o.userData.dynamic) { dyn.add(o); } else if (o.userData.cs === undefined) o.userData.cs = o.castShadow; if (!o.userData.dynamic) o.castShadow = o.userData.cs; } }); const ds = [...dyn].map(o => [o, o.castShadow]); ds.forEach(([o]) => o.castShadow = false); if (model) model.root.visible = false;
  sky.set(cfg.time, area.def.fog, area.def.R, Math.min(q.shadow, R.capabilities.maxTextureSize), q.near); area.life.night(U.uNight.value); scene.updateMatrixWorld(true); cam.position.set(0, 60, 80); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); R.setSize(64, 64, false); R.render(scene, cam); size = [0, 0]; scene.remove(c); c.children.forEach(m => { m.material.dispose(); m.dispose(); });
  area.g.traverse(o => { if (o.isMesh) o.castShadow = false; }); if (model) model.root.visible = true;
}
function warm() { // draw everything that can appear later once, so nothing is compiled or uploaded in flight
  const keep = [], show = o => o.traverse(c => { keep.push([c, c.visible, c.frustumCulled]); c.visible = true; c.frustumCulled = false; }); show(model.root); show(course.g); show(birds.m); show(parts.o); const r = course.r, m = r.map(q => q.m.material); r.forEach((q, i) => q.m.material = i ? course.mO : course.mN);
  resize(); R.render(scene, cam); keep.reverse().forEach(([c, v, f]) => { c.visible = v; c.frustumCulled = f; }); r.forEach((q, i) => q.m.material = m[i]);
}
// Picks the picture resolution this device can hold before the flight starts, so it does not have to change in the air.
function tune() {
  const gl = R.getContext(), px = new Uint8Array(4), flush = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), P = cam.position.clone(), q = cam.quaternion.clone(), base = P3.y, views = [[1.6, -.02], [35, -.12], [60, -.5]];
  const cost = k => { perf.k = k; size = [0, 0]; resize(); let worst = 0; for (const [h, tilt] of views) for (const yaw of [0, 2.1]) { cam.position.set(P3.x, base + h, P3.z + 4); cam.quaternion.setFromEuler(E.set(tilt, yaw, 0)); cam.fov = 58; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); area.forest.update(cam.position); R.render(scene, cam); flush(); let best = 1e9; for (let n = 0; n < 3; n++) { const t = performance.now(); R.render(scene, cam); R.render(scene, cam); flush(); best = Math.min(best, (performance.now() - t) / 2); if (best > 90) return best; } worst = Math.max(worst, best); } return worst; };
  const B = 12, lo = .6; if (cost(lo) < 90) cost(lo); const a = cost(lo); // first passes only wake the GPU up
  let k = .5; if (a < B) { const b = cost(1); k = b <= B ? 1 : Math.sqrt(lo * lo + (1 - lo * lo) * clamp((B - a) / Math.max(.01, b - a), 0, 1)); } else if (a < 90) k = clamp(lo * Math.sqrt(B / a), .5, lo);
  perf.k = k; perf.n = perf.miss = perf.bad = 0; perf.wait = 30; sim.tuned = [k, a]; size = [0, 0]; resize(); cam.position.copy(P); cam.quaternion.copy(q); frameCam(0, true); area.forest.update(cam.position); R.render(scene, cam);
}
function topMap() { // real top-down render used by the mini map
  const N = 1024, rt = new THREE.WebGLRenderTarget(N, N), c = new THREE.OrthographicCamera(-800, 800, 800, -800, 1, 3000); c.position.set(0, 1500, 0); c.up.set(0, 0, -1); c.lookAt(0, 0, 0); c.updateMatrixWorld(); const fd = U.uFogD.value, sv = area.forest.far.visible; U.uFogD.value = 0; R.setRenderTarget(rt); R.render(scene, c); const b = new Uint8Array(N * N * 4); R.readRenderTargetPixels(rt, 0, 0, N, N, b); R.setRenderTarget(null); U.uFogD.value = fd; area.forest.far.visible = sv; rt.dispose();
  const e = document.createElement('canvas'); e.width = e.height = N; const x = e.getContext('2d'), im = x.createImageData(N, N), lut = new Uint8ClampedArray(256), k = cfg.time === 'night' ? 5 : 1.15; for (let i = 0; i < 256; i++) lut[i] = 255 * Math.pow(Math.min(1, i / 255 * k), 1 / 2.2); for (let y = 0; y < N; y++) { const s = (N - 1 - y) * N * 4, d = y * N * 4; for (let i = 0; i < N * 4; i += 4) { im.data[d + i] = lut[b[s + i]]; im.data[d + i + 1] = lut[b[s + i + 1]]; im.data[d + i + 2] = lut[b[s + i + 2]]; im.data[d + i + 3] = 255; } } x.putImageData(im, 0, 0); ui.mapImg = e;
}
function setDrone(id) { const s = DRONES[id]; if (model) scene.remove(model.root); model = models[id] ||= new DroneModel(s); scene.add(model.root); const d = sim.d = new Drone(s, sim.world); d.modeSel = sim.fm || 0; d.battery = 1; snd.spec = s; pad.scale.setScalar({ s250: .42, s4: .8, s30: 2.1, s200: 3.5 }[id]); if (area.grass) area.grass.userData.uPad.set(area.def.home[0], area.def.home[1], pad.scale.x + .35); course.set(area.def.rings, (x, z) => sim.world.ground(x, z), s.size[0], sim.world); sim.therm = sim.therm && s.thermal; sim.spot = false; ui.drone(); }
function clearFaults() { sim.link = 'ok'; sim.jam = 0; sim.gale = 0; sim.windBoost = 0; sim.battFail = false; sim.smoke = null; sim.cutUsed = false; sim.d.drain = 1; sim.d.baroBad = sim.d.compassBad = false; sim.d.compErr = 0; lvl = null; sim.d.battery = 1; sim.d.dead = null; sim.d.cargo = sim.d.spec.cargo; sim.boxDrop = null; if (box) box.visible = false; ui.body('weak', 0); ui.body('lost', 0); lowW = 0; }
function toPad() { const d = sim.d, [x, z] = area.def.home, y = sim.world.ground(x, z); d.home = [x, y, z]; d.reset(x, y + d.spec.leg, z, 0); clearFaults(); pad.position.set(x, y + .015, z); sync(); camYaw = d.yaw; sim.orbit = [0, .2]; sim.gim.tp = -.12; sim.flightT = 0; sim.path = []; }
function spawnAir(alt, far) { const d = sim.d, [hx, hz] = area.def.home; let x, y, z; for (let k = 0; k < 60; k++) { const a = Math.random() * 6.283, r = far || 70 + Math.random() * 60; x = hx + Math.cos(a) * r; z = hz + Math.sin(a) * r; y = sim.world.ground(x, z) + alt; if (!sim.world.hit(x, y, z, 14, 6) && sim.world.surface(x, z, 999) < y - 12) break; } d.home = [hx, sim.world.ground(hx, hz), hz]; d.reset(x, y, z, Math.atan2(x - hx, z - hz), true); clearFaults(); sync(); camYaw = d.yaw; sim.orbit = [0, .2]; sim.path = []; sim.flightT = 0; }

// ---------- actions ----------
const A = sim.act = {
  async rebuild() { ui.menu(false); ui.loadOpen(); await sleep(); await build(); },
  time() { light(); topMap(); tune(); save(); }, drone(id) { cfg.drone = id; save(); setDrone(id); toPad(); sim.mode === 'fly' && A.preflight(); },
  start() { track('enter-flight', { touch: mobile }); snd.init(sim.d.spec); sim.mode = 'fly'; A.preflight(); full(); },
  preflight() { sim.sc = null; course.hide(); toPad(); sim.view = 'chase'; ui.fly(); ui.preflight(); },
  takeoff() { const d = sim.d; snd.init(d.spec); if (d.crashed) return A.preflight(); ui.hidePre(); if (d.manual && !d.auto) { if (!d.onGround && d.armed) { if (d.baroBad) ui.toast('אין חיישן גובה. הורד את המצערת לאט'); else { d.land(); ui.toast('נחיתה אוטומטית'); } } else if (d.armed) { d.cut(); ui.toast('המנועים כבו'); } else if (d.onGround) { input.lever = d.lever = 0; d.start(); ui.toast('המנועים פועלים. העלה מצערת לאט'); } return; } if (d.onGround && !d.auto) { d.takeoff(d.spec.id === 's200' ? 4 : d.spec.id === 's30' ? 2.6 : 1.6); } else if (d.auto && d.auto.k !== 'rth') { d.auto = null; ui.toast('בוטל'); } else if (d.armed) { d.land(); ui.toast('נחיתה אוטומטית'); } },
  rth() { const d = sim.d; if (d.auto?.k === 'rth') { if (sim.link !== 'lost') { d.auto = null; ui.toast('RTH בוטל'); } return; } if (!d.armed || d.onGround) return; if (!d.gnss || d.compassBad || d.baroBad) return sim.warn('warn', d.baroBad ? 'RTH לא זמין בלי חיישן גובה' : d.compassBad ? 'RTH לא זמין בלי מצפן' : 'RTH לא זמין בלי GNSS'); d.rth(sim.rthAlt); ui.toast(`חוזר הביתה בגובה ${Math.round(Math.max(sim.rthAlt, d.pos[1] - d.home[1]))} מ׳`); snd.beep(1400, .12, .12, 2); },
  chute() { const d = sim.d; if (sim.link !== 'lost' && d.deployChute()) { sim.chuteAlt = d.agl; snd.hit(1, 900); ui.toast('המצנח נפתח'); } },
  cut() { const d = sim.d; if (d.armed && !d.onGround) { sim.cutUsed = true; d.cut(); ui.toast('המנועים דוממו'); } else if (d.armed) d.cut(); },
  view(v) { const o = ['chase', 'gimbal', 'pilot']; sim.view = v || o[(o.indexOf(sim.view) + 1) % 3]; sim.zoom = sim.tz = 1; if (sim.view !== 'gimbal') sim.therm = false; camYaw = sim.d.spinMode ? sim.d.refYaw : sim.d.yaw; ui.toast({ chase: 'מבט עוקב', gimbal: 'מצלמת גימבל', pilot: 'מבט מהטייס' }[sim.view]); },
  therm() { if (!sim.d.spec.thermal) return; sim.therm = !sim.therm; if (sim.therm && sim.view !== 'gimbal') { sim.view = 'gimbal'; } }, spot() { if (sim.d.spec.spot) { sim.spot = !sim.spot; if (sim.spot && U.uNight.value < .5) ui.toast('הזרקור מורגש בעיקר בלילה'); } },
  box() { const d = sim.d; if (!d.cargo) return; if (d.onGround) { d.cargo = 0; return; } dropBox(); },
  shutter() { if (sim.video) { sim.rec = sim.rec ? 0 : 1e-3; snd.beep(1700, .06, .1); } else { sim.shot = true; snd.hit(.35, 5000); } },
  zoom() { const m = sim.d.spec.zoom, l = [1, 2, 4, 10, 28].filter(z => z <= m), i = l.findIndex(z => z > sim.tz + .05); sim.tz = i < 0 ? 1 : l[i]; if (sim.view !== 'gimbal') sim.view = 'gimbal'; },
  speed(m) { sim.d.speedMode = m; ui.toast(['Cine: איטי וחלק', 'Normal', cfg.avoid ? 'Sport: מהיר, בלי עצירה ממכשולים' : 'Sport'][m]); },
  flightMode(m, quiet) { const d = sim.d; if (m < d.sensorLevel && !(m === 0 && !d.gnss && !d.baroBad && !d.compassBad)) return ui.toast(`${MODES[m]} לא זמין: ${d.baroBad ? 'חיישן הגובה תקול' : d.compassBad ? 'המצפן תקול' : 'אין GNSS'}`); sim.fm = d.modeSel = m; lvl = null; if (!quiet) ui.toast(['GNSS: הרחפן מחזיק מיקום וגובה', 'ATTI: הגובה מוחזק, המיקום עליך', 'STABILIZE: גם הגובה עליך. המצערת נשארת איפה שעזבת'][m]); },
  course() { ui.menu(false); ui.hidePre(); ui.hideFb(); snd.init(sim.d.spec); sim.mode = 'fly'; sim.sc = null; ui.fly(); if (sim.d.crashed || sim.d.motorsOut() || sim.d.onGround || sim.d.chuteOut || sim.distHome() > 140) { toPad(); course.start(); A.takeoff(); } else { clearFaults(); sim.d.auto = null; course.start(); } ui.toast('עבור דרך הטבעת הכתומה'); },
  scenario(id, surprise) { const S = SCENARIOS.find(s => s.id === id) || SCENARIOS[Math.random() * SCENARIOS.length | 0]; ui.menu(false); ui.hidePre(); ui.hideFb(); course.hide(); snd.init(sim.d.spec); sim.mode = 'fly'; ui.fly(); const d = sim.d; const ok = !d.crashed && d.armed && !d.onGround && d.agl > 18 && !d.motorsOut() && !sim.jam && !sim.gale && sim.link === 'ok' && !sim.battFail && !sim.sc && d.battery > .3 && (!S.far || sim.distHome() > S.far * .6); if (!ok) { spawnAir(S.alt, S.far); sim.view = 'chase'; } else d.auto = null; sim.fm = sim.d.modeSel = 0; lvl = null; track('scenario', { id: S.id, surprise: !!surprise }); sim.sc = { S, t: 0, live: 0, at: surprise ? 10 + Math.random() * 26 : 2.2, on: false, end: 0, secret: surprise }; ui.toast(surprise ? 'טוס כרגיל. משהו יקרה בקרוב' : S.name); },
  free() { ui.hideFb(); sim.sc = null; A.preflight(); }, save
};
function full() { if (!mobile || document.fullscreenElement) return; try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => { })).catch(() => { }); } catch (e) { } }
sim.full = () => { try { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => ui.toast('מסך מלא לא זמין כאן')); } catch (e) { } };
function onAct(k, a, b) {
  if (k === 'touch') { document.body.classList.add('touch'); return; }
  if (sim.mode !== 'fly') return;
  if (k === 'drag') { const s = .0042; if (sim.view === 'gimbal') { sim.gim.tp = clamp(sim.gim.tp + b * s / Math.sqrt(sim.zoom), -1.571, .45); } else if (sim.view === 'chase') { sim.orbit[0] -= a * s; sim.orbit[1] = clamp(sim.orbit[1] + b * s, -.25, 1.5); } }
  if (k === 'pinch') { if (sim.view === 'gimbal') sim.tz = clamp(sim.tz * a, 1, sim.d.spec.zoom); else sim.dist = clamp((sim.dist || 1) / a, .55, 5); }
  if (k === 'padtilt') sim.gim.tp = clamp(sim.gim.tp + a * 1.2, -1.571, .45);
  if (k === 'pad') ({ 0: A.takeoff, 1: A.rth, 2: A.shutter, 3: () => A.view(), 4: () => A.speed(Math.max(0, sim.d.speedMode - 1)), 5: () => A.speed(Math.min(2, sim.d.speedMode + 1)) })[a]?.();
  if (k === 'key') ({ KeyT: A.takeoff, KeyR: A.rth, KeyP: A.chute, KeyX: A.cut, KeyC: () => A.view(), KeyV: A.therm, KeyL: A.spot, KeyB: A.box, Space: A.shutter, KeyZ: A.zoom, Digit1: () => A.speed(0), Digit2: () => A.speed(1), Digit3: () => A.speed(2), Digit4: () => A.flightMode(0), Digit5: () => A.flightMode(1), Digit6: () => A.flightMode(2), KeyM: () => ui.menu(), Escape: () => ui.menu(false) })[a]?.();
}
let box = null;
function dropBox() { const d = sim.d; if (!box) { box = new THREE.Mesh(); box.castShadow = box.receiveShadow = true; scene.add(box); } box.geometry = model.cargo.geometry; box.material = model.cargo.material; model.root.updateMatrixWorld(); model.cargo.getWorldPosition(box.position); box.quaternion.copy(model.root.quaternion); box.visible = true; sim.boxDrop = { v: [...d.vel], w: V(Math.random() - .5, 0, Math.random() - .5), a: d.agl }; d.cargo = 0; snd.hit(.5, 1200); ui.toast('המטען שוחרר'); }
function stepBox(dt) { const b = sim.boxDrop; if (!b || b.done) return; const h = sim.d.spec.cargo > 20 ? .28 * 1.05 : .15, p = box.position; b.v[1] -= 9.81 * dt; for (let i = 0; i < 3; i++) b.v[i] -= (b.v[i] - sim.windV[i]) * .05 * Math.abs(b.v[i]) * dt * .3; p.x += b.v[0] * dt; p.y += b.v[1] * dt; p.z += b.v[2] * dt; box.rotateOnAxis(b.w.clone().normalize(), b.w.length() * dt); const g = sim.world.surface(p.x, p.z, p.y + 1) + h; if (p.y < g) { p.y = g; const sp = -b.v[1]; if (sp > 2) { b.v[1] = sp * .22; b.v[0] *= .5; b.v[2] *= .5; b.w.multiplyScalar(.6); snd.hit(.5, 300); dust(p, 10, 1.2); } else { b.done = true; box.rotation.set(0, box.rotation.y, 0); ui.toast(b.a < 3 ? 'המטען הונח בעדינות' : `המטען נחת ב-${Math.round(Math.hypot(p.x - sim.d.home[0], p.z - sim.d.home[2]))} מ׳ מהבית`); } } }

// ---------- sensors & environment ----------
let sensT = 0, satT = 0, gust = 0, windA = 1.1, lowW = 0, estN = [0, 0], tWorld = 0;
function env(dt) {
  const d = sim.d; tWorld += dt; windA = 1.1 + .5 * noise(tWorld * .013, 3.3); gust = noise(tWorld * .21, 1.7) + .6 * noise(tWorld * .7, 8.1); const agl = d.agl ?? 0, prof = mix(.42, 1, smooth(4, 48, agl)); const base = Math.max(AREAS[cfg.area].wind * cfg.wind, sim.windBoost ? 4.2 * sim.windBoost * .7 : 0); sim.galeN = (sim.galeN || 0) + ((sim.gale || 0) - (sim.galeN || 0)) * Math.min(1, dt * .45); const g = Math.max(base, sim.galeN), sp = g * prof * (1 + .38 * gust); const tb = g * .05; const w = sim.windV; w[0] = Math.cos(windA) * sp; w[2] = Math.sin(windA) * sp; w[1] = noise(tWorld * 1.1, 5) * tb * 2; d.wind[0] = w[0] + noise(tWorld * 2.3, 11) * tb * 2; d.wind[1] = w[1]; d.wind[2] = w[2] + noise(tWorld * 2.1, 23) * tb * 2; U.uWind.value.set(w[0], w[2]);
}
function sensors(dt) {
  const d = sim.d, w = sim.world, p = d.pos, night = U.uNight.value > .5; sensT += dt; satT += dt;
  if (satT > .35) { satT = 0; let open = 0; for (let i = 0; i < 10; i++) { const a = i * .628, e = i % 2 ? .45 : .95; if (w.ray(p[0], p[1] + .3, p[2], Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e), 110, 4) === Infinity) open++; } sim.openSky = open / 10; const h = [d.home[0], d.home[1] + 1.8, d.home[2]], dx = h[0] - p[0], dy = h[1] - p[1], dz = h[2] - p[2], l = Math.hypot(dx, dy, dz) || 1; sim.occ = l > 12 && w.ray(p[0], p[1], p[2], dx / l, dy / l, dz / l, l - 3, 3) < l - 4; }
  const ts = sim.jam ? 0 : 9 + Math.round(17 * (sim.openSky ?? 1)); sim.satF = (sim.satF ?? 24) + (ts - (sim.satF ?? 24)) * Math.min(1, dt * (sim.jam ? 1.6 : .8)); sim.sats = Math.round(sim.satF); const g0 = d.gnss; d.gnss = sim.sats >= 7; if (g0 && !d.gnss && d.auto?.k === 'rth') { d.auto = null; }
  d.vision = !night && d.agl < 8 && d.hspeed < 9 && p[1] - d.agl > w.water + .05; const e = d.gnss ? .25 : .05; estN[0] += ((noise(tWorld * .12, 40) * e * 2) - estN[0]) * dt; estN[1] += ((noise(tWorld * .12, 60) * e * 2) - estN[1]) * dt; d.est[0] = p[0] + estN[0]; d.est[1] = p[1]; d.est[2] = p[2] + estN[1];
  const q = sim.link === 'lost' ? 0 : sim.link === 'weak' ? .22 : clamp(1.08 - sim.distHome() / 1900 - (sim.occ ? .33 : 0), .12, 1); sim.sig += (q - sim.sig) * Math.min(1, dt * 2.5); d.noSticks = sim.link === 'lost'; if (sim.link === 'lost') { sim.lostT = (sim.lostT || 0) + dt; if (sim.lostT > 3 && !d.auto && d.armed && !d.onGround && d.gnss && !d.compassBad && !d.baroBad && !sim.rthDone) { d.rth(sim.rthAlt); sim.rthDone = true; } } else { sim.lostT = 0; sim.rthDone = false; }
  if (sensT > .07) { sensT = 0; const c = Math.cos(d.yaw), s = Math.sin(d.yaw), r = d.spec.size[0] * .6, R = 30; const dir = [[-s, -c], [c, -s], [s, c], [-c, s]]; for (let i = 0; i < 4; i++) { const a = Math.min(w.ray(p[0], p[1], p[2], dir[i][0], 0, dir[i][1], R, .8), 99); sim.near4[i] = night ? 99 : a - r; }
    let vx = d.vel[0], vz = d.vel[2]; if (d.hspeed < .6) { const o = d.input; vx = -s * o.pitch + c * o.roll; vz = -c * o.pitch - s * o.roll; } const l = Math.hypot(vx, vz); const rth = d.auto?.k === 'rth'; if (l > .05 && !night && !d.onGround && d.agl > 1 && ((cfg.avoid && d.speedMode < 2) || rth)) { vx /= l; vz /= l; let m = Infinity; for (const o of [0, -1, 1]) { const ox = -vz * o * r, oz = vx * o * r; m = Math.min(m, w.ray(p[0] + ox, p[1], p[2] + oz, vx, 0, vz, 45, .9)); } const wasFar = d.brake > 6; d.brake = m === Infinity ? Infinity : Math.max(0, m - r - 2.2); d.brakeDir[0] = vx; d.brakeDir[1] = vz; if (d.brake < 4 && wasFar && d.hspeed > 1.5 && sim.link === 'ok') { ui.warn('warn', 'מכשול. הרחפן בולם'); snd.beep(1700, .05, .12, 3, .09); } } else d.brake = Infinity; }
  // flight-area limit
  const m = Math.max(Math.abs(p[0]), Math.abs(p[2])), top = p[1] - d.home[1]; if (m > 770) { const ax = Math.abs(p[0]) > Math.abs(p[2]) ? 0 : 2; if (d.vel[ax] * p[ax] > 0) d.vel[ax] *= 1 - dt * 3; if (!sim.edge) { sim.edge = 1; ui.warn('warn', 'הגעת לגבול אזור הטיסה'); } if (m > 795) { p[ax] = Math.sign(p[ax]) * 795; } } else if (m < 740) sim.edge = 0; if (top > 400 && d.vel[1] > 0) d.vel[1] *= 1 - dt * 3;
  // battery warnings and forced landing
  const b = d.battery; if (d.armed && !d.onGround) { if (b < .25 && lowW < 1) { lowW = 1; if (!sim.battFail) sim.warn('warn', 'סוללה חלשה. חזור הביתה'); } if (b < .1 && lowW < 2) { lowW = 2; sim.warn('crit', d.manual ? 'סוללה קריטית. נחת מיד' : 'סוללה קריטית. נוחת'); if (!d.spinMode && !d.manual) d.land(); } if (b < .1 && !d.auto && !d.manual && d.input.thr < .1 && !d.spinMode) d.land(); }
}
const dust = (p, n, s, col) => { const k = cfg.area === 'urban' ? [.55, .53, .5] : cfg.area === 'mountain' ? [.45, .4, .32] : [.62, .52, .38]; for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, v = (1.5 + Math.random() * 3) * s; parts.emit(p.x + Math.cos(a) * .3 * s, p.y + .05, p.z + Math.sin(a) * .3 * s, Math.cos(a) * v, .3 + Math.random() * 1.2 * s, Math.sin(a) * v, .35 * s, 1.1 * s, .8 + Math.random(), .28, col || k); } };
// Say it once, clearly, when a sensor takes a flight mode away from the pilot (or gives it back).
const MODES = ['GNSS', 'ATTI', 'STABILIZE']; let lvl = null, lvlT = 0;
function modeWatch(dt) {
  const d = sim.d, now = d.armed && !d.onGround && !d.spinMode && !d.crashed ? Math.max(d.modeSel, d.sensorLevel) : null; if (now === null || lvl === null) { lvl = now; lvlT = 0; return; } if (now === lvl) { lvlT = 0; return; } if ((lvlT += dt) < (now === 2 ? 0 : .5)) return;
  const worse = now > lvl; lvl = now; lvlT = 0; if (worse) sim.warn('crit', now === 2 ? 'STABILIZE: בלי גובה ומיקום' : 'ATTI: אין החזקת מיקום'); else sim.warn('ok', now === 1 ? 'ATTI: החזקת הגובה חזרה' : d.gnss ? 'GNSS: החזקת המיקום חזרה' : 'מיקום חזותי: הרחפן מחזיק מיקום');
}
let dT = 0, wasC = false;
function effects(dt) {
  const d = sim.d, s = d.spec, p = P3, thr = d.armed ? d.power : 0, reach = s.prop * 22 + 1.2, dw = Math.max(0, 1 - d.agl / reach) * Math.min(1, thr); U.uDrone.value.set(p.x, p.y, p.z, dw * Math.min(1.6, .5 + s.prop * 2.2)); dT += dt;
  if (dw > .15 && dT > .05) { dT = 0; const over = d.pos[1] - d.agl <= sim.world.water + .05, n = s.prop > .3 ? 3 : 1, k = s.prop * 5; for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = s.arm * 1.3, v = (2 + Math.random() * 3) * (.5 + k * .6); parts.emit(p.x + Math.cos(a) * r, d.gh + .06, p.z + Math.sin(a) * r, Math.cos(a) * v, .2 + Math.random() * .5, Math.sin(a) * v, .1 + .22 * k, .35 + .5 * k, .6 + Math.random() * .9, (over ? .3 : cfg.area === 'urban' ? .07 : .16) * dw, over ? [.85, .9, .92] : cfg.area === 'mountain' ? [.45, .42, .33] : [.66, .57, .43]); } }
  const k = sim.smoke; if (k) { k.t += dt; if (k.t < 7 && Math.random() < dt * 26) { const m = model.pos[k.i], q = V(m[0], m[1], m[2]).applyQuaternion(model.root.quaternion).add(p), z = .25 + s.arm * .35; const g = .12 + Math.random() * .2; parts.emit(q.x, q.y, q.z, d.vel[0] * .5, .5, d.vel[2] * .5, .12 * z * 2, .7 * z, 1.5, .5 * (1 - k.t / 7), [g, g, g]); } }
  if (d.crashed && !wasC) { dust(p, 26, .6 + s.arm); snd.hit(1, 700); shake = 1; sim.smoke = { i: 0, t: 1 }; } wasC = d.crashed; parts.update(dt, sim.windV);
}

// ---------- scenario runner ----------
let rings = 0;
function play(dt) {
  const d = sim.d, s = sim.sc; if (d.armed && !d.onGround) sim.flightT += dt;
  const r = course.update(dt, P3, prevR); if (r === 'ring') { snd.beep(2200, .07, .2, 1); ui.sc(`טבעת ${course.i} מתוך ${course.r.length}`, course.t.toFixed(1) + ' שנ׳'); } if (r === 'done') { track('course-done', { time: +course.t.toFixed(1) }); snd.beep(2400, .09, .2, 4); const k = cfg.area + '.' + cfg.drone, b = cfg.best[k], t = +course.t.toFixed(1), rec = !b || t < b; if (rec) cfg.best[k] = t; save(); ui.sc(); ui.fb(rec ? 3 : t < b * 1.15 ? 2 : 1, rec ? 'שיא חדש!' : 'סיימת את המסלול', rec ? `${t} שניות. ${b ? `שיפרת ב-${(b - t).toFixed(1)}.` : 'זה הזמן לנצח.'}` : `${t} שניות. השיא שלך: ${b}.`, 'course'); } else if (course.on) { ui.sc(course.i ? `טבעת ${course.i} מתוך ${course.r.length}` : 'מסלול טבעות', course.t.toFixed(1) + ' שנ׳'); if (d.crashed) { course.hide(); ui.sc(); } }
  if (!s) { if (d.crashed && !course.on && !sim.cr) { sim.cr = 1; setTimeout(() => { if (sim.d === d && d.crashed && !sim.sc && sim.mode === 'fly') ui.fb(-1, 'הרחפן התרסק', { tree: 'נכנסת לעץ. שמור מרווח של רוחב רחפן לפחות.', wire: 'כבל חשמל. חצה קווים מעל עמוד, לא באמצע.', ground: 'ירידה מהירה מדי ליד הקרקע.', flip: 'הרחפן התהפך במגע עם הקרקע.' }[d.crashInfo.why] || 'פגעת במכשול. השתמש במצב Normal כדי שהרחפן יבלום לבד.', 'crash'); }, 1700); } if (!d.crashed) sim.cr = 0; return; }
  s.t += dt; if (!s.on) { if (!s.secret) ui.sc(s.S.name, 'מתחיל בעוד רגע'); else ui.sc('טיסה שגרתית', ''); if (s.t > s.at && d.agl > 8) { s.on = true; s.live = 0; s.S.hint = ''; s.S.fire(sim); } else if (d.landed || d.crashed) { s.on = true; s.S.hint = ''; s.skip = true; } if (!s.skip) return; }
  s.live += dt; if (s.skip) { ui.sc(); sim.sc = null; return; } s.S.tick?.(sim); ui.sc(s.S.name, cfg.hints ? s.S.hint : ''); ui.body('weak', sim.link === 'weak'); ui.body('lost', sim.link === 'lost');
  if (d.crashed || (d.landed && !d.armed)) { s.end += dt; if (s.end > (d.crashed ? 2 : 1)) { const [st, tx] = s.S.judge(sim); track('scenario-end', { id: s.S.id, stars: st }); sim.sc = null; ui.sc(); ui.body('weak', 0); ui.body('lost', 0); cfg.stars[s.S.id] = Math.max(cfg.stars[s.S.id] || 0, st); save(); snd.beep(st > 1 ? 2200 : 900, .1, .16, Math.max(1, st)); ui.fb(st, ['ננסה שוב', 'ניצלת בקושי', 'יפה', 'מצוין'][st], tx, s.S.id); } } else s.end = 0;
}

// ---------- cameras ----------
const P3 = V(), P0 = V(), QR = new THREE.Quaternion(), Q0 = new THREE.Quaternion(), prevR = [0, 0, 0], E = new THREE.Euler(0, 0, 0, 'YXZ'), lag = V(), T3 = V(), C3 = V(); let vo = 0, voS = -1, camYaw = 0, orbT = 0, size = [0, 0], camDist = 1;
function sync() { const d = sim.d; P3.set(...d.pos); P0.copy(P3); QR.set(...d.q); Q0.copy(QR); prevR[0] = P3.x; prevR[1] = P3.y; prevR[2] = P3.z; if (model) { model.root.position.copy(P3); model.root.quaternion.copy(QR); } lag.set(0, 0, 0); }
const fovFor = h => { const a = cam.aspect; return a >= 1 ? h : 2 * Math.atan(Math.tan(h * Math.PI / 360) * Math.min(1.45, .75 + .25 / a * 1.2)) * 180 / Math.PI; };
function frameCam(dt, snap) {
  const d = sim.d, s = d.spec, w = sim.world, yaw = d.spinMode || d.chuteOut || d.crashed ? (d.spinMode ? d.refYaw : camYaw) : d.yaw; const k = snap ? 1 : 1 - Math.exp(-dt * 4.2); camYaw += Math.atan2(Math.sin(yaw - camYaw), Math.cos(yaw - camYaw)) * k; const g = sim.gim; g.pitch += (g.tp - g.pitch) * (snap ? 1 : 1 - Math.exp(-dt * 9)); E.setFromQuaternion(QR); g.bodyPitch = E.x; g.roll = -E.z; sim.zoom += (sim.tz - sim.zoom) * (snap ? 1 : 1 - Math.exp(-dt * 7)); let fov = 52, near = Math.max(.1, s.arm * .28); shake = Math.max(0, shake - dt * 2);
  if (sim.mode === 'home') { orbT += dt; const a = .75 + Math.sin(orbT * .12) * .55, D = s.chase * 1.55, ty = P3.y + s.size[1] * .25; cam.position.set(P3.x + Math.sin(a) * D, ty + D * .2, P3.z - Math.cos(a) * D); T3.set(P3.x, ty + D * (cam.aspect < 1 ? -.02 : .03), P3.z); cam.up.set(0, 1, 0); cam.lookAt(T3); fov = 40; }
  else if (sim.view === 'gimbal') { const gy = d.spinMode ? d.refYaw : camYaw; C3.set(...model.q.gp); C3.y -= s.size[1] * .12; C3.applyQuaternion(QR).add(P3); const cp = Math.cos(g.pitch), f = s.arm * .16; T3.set(-Math.sin(gy) * cp, Math.sin(g.pitch), -Math.cos(gy) * cp); cam.position.copy(C3).addScaledVector(T3, f); cam.quaternion.setFromEuler(E.set(g.pitch, gy, 0)); fov = 58; near = Math.max(.1, s.arm * .22); }
  else if (sim.view === 'pilot') { const h = d.home; C3.set(h[0], h[1] + 1.75, h[2] + 3.2 + s.chase); cam.position.copy(C3); cam.up.set(0, 1, 0); cam.lookAt(P3); const D = C3.distanceTo(P3); fov = clamp(Math.atan(s.chase * 5 / D) * 115, 3.2, 52); near = .3; }
  else { const D = s.chase * (sim.dist || 1) * (d.chuteOut ? 2.6 : 1), a = camYaw + sim.orbit[0], e = sim.orbit[1] + .06; lag.lerp(T3.set(d.vel[0], d.vel[1], d.vel[2]).multiplyScalar(-.03 * Math.min(1.6, s.chase * .5)), snap ? 1 : 1 - Math.exp(-dt * 2.2)); const ty = P3.y + s.size[1] * .35; T3.set(P3.x, ty, P3.z); C3.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); let hit = w.ray(T3.x, T3.y + .2, T3.z, C3.x, Math.max(0, C3.y), C3.z, D + .4, Math.max(.3, D * .12)); const want = hit < D ? Math.max(D * .35, hit - .4) : D; camDist = snap ? want : camDist + (want - camDist) * (1 - Math.exp(-dt * (want < camDist ? 14 : 3))); cam.position.copy(T3).addScaledVector(C3, camDist).add(lag); const gy = w.surface(cam.position.x, cam.position.z, P3.y + 1) + Math.max(.16, s.leg); if (cam.position.y < gy) cam.position.y = gy; T3.y += D * (d.chuteOut ? .18 : .1); cam.up.set(0, 1, 0); cam.lookAt(T3); fov = 54 + Math.min(8, d.hspeed * .35); }
  if (shake > 0) { const q = shake * shake * .03; cam.rotateX((Math.random() - .5) * q); cam.rotateY((Math.random() - .5) * q); }
  const up = sim.mode === 'fly' && sim.view === 'chase' ? (innerWidth < innerHeight && innerWidth < 820 ? .17 : innerHeight < 500 ? .11 : .03) : 0; vo += (up - vo) * (snap ? 1 : 1 - Math.exp(-dt * 6)); const vk = Math.round(vo * 2000) / 2000; if (vk !== voS || cam.view?.fullWidth !== size[0]) { voS = vk; cam.setViewOffset(size[0] || 1, size[1] || 1, 0, vk * size[1], size[0] || 1, size[1] || 1); }
  let f = fovFor(fov); if (sim.view === 'gimbal' && sim.mode !== 'home') f = 2 * Math.atan(Math.tan(f * Math.PI / 360) / sim.zoom) * 180 / Math.PI; if (Math.abs(cam.fov - f) > .002 || cam.near !== near) { cam.fov = f; cam.near = near; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
  U.uTherm.value = sim.therm && sim.view === 'gimbal' ? 1 : 0; U.uSpotI.value = sim.spot ? (U.uNight.value > .5 ? 26 : 2) : 0; if (sim.spot) { const gy = d.spinMode ? d.refYaw : camYaw; U.uSpotP.value.copy(P3); U.uSpotD.value.set(-Math.sin(gy) * Math.cos(g.pitch), Math.sin(g.pitch), -Math.cos(gy) * Math.cos(g.pitch)); }
}
// ---------- main loop ----------
const H = 1 / 240; let last = 0, acc = 0, perf = { n: 0, t: 0, k: 1, miss: 0, bad: 0, wait: 0 };
function resize() { const w = innerWidth, h = innerHeight, r = Math.min(devicePixelRatio || 1, Q[cfg.q].dpr) * perf.k, k = w * r | 0, l = h * r | 0; if (size[0] === k && size[1] === l) return; size = [k, l]; R.setPixelRatio(1); R.setSize(k, l, false); cam.aspect = w / h; cam.setViewOffset(k, l, 0, vo * l, k, l); }
sim.tick = dt => { // one rendered frame worth of simulation
  const d = sim.d; if (sim.mode === 'fly' && !ui.paused) {
    input.mode = cfg.mode; const man = d.manual && !ui.pre; if (man !== input.man) input.setManual(man, d.onGround ? 0 : d.leverFor(d.f.reduce((a, b) => a + b, 0))); const o = input.read(dt); d.lever = input.lever; if (ui.pre || ui.fbOn) o.thr = o.yaw = o.pitch = o.roll = 0; Object.assign(d.input, sim.link === 'lost' ? { thr: 0, yaw: 0, pitch: 0, roll: 0 } : o); if (d.onGround && !d.armed && !d.crashed && !d.chuteOut && o.thr > .4 && !sim.sc) { ui.hidePre(); d.start(); }
    if (d.auto && d.auto.k !== 'takeoff' && sim.link !== 'lost' && (Math.abs(o.pitch) > .6 || Math.abs(o.roll) > .6) && d.auto.k === 'rth') { d.auto = null; ui.toast('לקחת שליטה. RTH בוטל'); }
    env(dt); sensors(dt); acc += dt; let n = 0; while (acc >= H && n++ < 20) { P0.set(...d.pos); Q0.set(...d.q); d.step(H); acc -= H; } if (acc > H) acc = 0; prevR[0] = P3.x; prevR[1] = P3.y; prevR[2] = P3.z; const a = acc / H; P3.set(...d.pos).sub(P0).multiplyScalar(a).add(P0); QR.copy(Q0).slerp(TQ.set(...d.q), a); if (sim.rec) sim.rec += dt; modeWatch(dt); play(dt); stepBox(dt); effects(dt); const pt = sim.path; if (pt && (!pt.length || Math.hypot(pt[pt.length - 1][0] - P3.x, pt[pt.length - 1][1] - P3.z) > 4)) { pt.push([P3.x, P3.z]); if (pt.length > 300) pt.shift(); }
  } else if (sim.mode === 'home') { tWorld += dt; env(0); sync(); U.uDrone.value.w = 0; parts.update(dt, sim.windV); }
  U.uTime.value += dt; frameCam(dt); model.root.position.copy(P3); model.root.quaternion.copy(QR); model.solo = sim.mode === 'home'; model.update(dt, d, sim.gim, 0);
  area.life.update(ui.paused ? 0 : dt, Math.hypot(sim.windV[0], sim.windV[2])); area.forest.update(cam.position); birds.update(U.uTime.value, d.home[0], (cfg.area === 'urban' ? 125 : 52) + d.home[1], d.home[2]); const gr = area.grass; if (gr) { const agl = cam.position.y - sim.world.ground(cam.position.x, cam.position.z); gr.visible = agl < 42 && sim.zoom < 2.5; if (gr.visible) { const fx = T3.set(0, 0, -1).applyQuaternion(cam.quaternion), R0 = gr.userData.R * .62; cenU().set(cam.position.x + fx.x * R0, 0, cam.position.z + fx.z * R0); } }
  sky.follow(P3, d.spec.size[0] * (d.chuteOut ? 2.4 : 1), d.agl || 0);
};
const TQ = new THREE.Quaternion(), cenU = () => area.grass.userData.uCen;
function loop(t) {
  requestAnimationFrame(loop); if (busy) return; const raw = last ? (t - last) / 1000 : 1 / 60; last = t; if (document.hidden) return; const dt = Math.min(raw, .05); resize(); sim.tick(dt); R.render(scene, cam);
  if (sim.shot) { sim.shot = false; const c = document.createElement('canvas'), g = $('#gl'); c.width = 640; c.height = Math.round(640 * g.height / g.width); c.getContext('2d').drawImage(g, 0, 0, c.width, c.height); sim.photos.unshift(c.toDataURL('image/jpeg', .82)); if (sim.photos.length > 12) sim.photos.pop(); ui.flash(); }
  ui.update(dt, input); snd.update(model, sim.d, sim.d.hspeed, cam.position.distanceTo(P3));
  // Safety net: the resolution is set before flight (tune). In the air it only ever goes down, once, when frames are really being missed.
  if (raw > .25) { perf.wait = 30; return; } if (perf.wait > 0) { perf.wait--; return; }
  perf.n++; perf.t += raw; if (raw > .025) perf.miss++;
  if (perf.n >= 90) { const f = sim.fps = perf.n / perf.t, m = perf.miss; perf.n = perf.t = perf.miss = 0; if (m > 9) { if (perf.k > .52) { perf.k = Math.max(.5, perf.k * (f < 42 ? .72 : .85)); perf.wait = 20; } else if (++perf.bad === 3 && cfg.q !== 'low') ui.slow(); } }
}
sim.render = () => { resize(); R.render(scene, cam); }; sim.R = R; sim.cam = cam; sim.scene = scene; sim.area = () => area; sim.input = input; sim.model = () => model; sim.snd = snd; window.__sim = sim;
$('#gl').addEventListener('webglcontextlost', e => { e.preventDefault(); busy = true; ui.loadOpen(); ui.load(1, 'הגרפיקה נעצרה. רענן את הדף, ואם זה חוזר בחר איכות נמוכה.'); });
init().catch(e => { console.error(e); ui.load(1, 'הדפדפן לא הצליח להפעיל גרפיקה תלת-ממדית. נסה Chrome מעודכן.'); });
