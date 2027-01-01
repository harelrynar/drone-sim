// World building blocks: merged solid geometry, collision, terrain, vegetation, water.
import { THREE, U, patch, bake, rng, noise, canvas, L, smooth, mix } from './gfx.js';

// ---------- merged solid geometry (one draw call per 200 m tile) ----------
export class Solids {
  constructor(tile = 200) { this.tile = tile; this.b = new Map(); this.cur = null; this.seed = 0; }
  at(x, z) { const k = Math.floor(x / this.tile) + ',' + Math.floor(z / this.tile); let b = this.b.get(k); if (!b) this.b.set(k, b = { p: [], n: [], c: [], t: [], l: [], i: [], v: 0 }); this.cur = b; return this; }
  quad(a, b, c, d, n, uv, layer, col, colTop) { // a,b bottom; c,d top (ccw)
    const q = this.cur, v = q.v, e = colTop || col; q.p.push(...a, ...b, ...c, ...d); for (let i = 0; i < 4; i++) { q.n.push(...n); q.l.push(layer, this.seed); }
    q.c.push(...col, ...col, ...e, ...e); q.t.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]); q.i.push(v, v + 1, v + 2, v, v + 2, v + 3); q.v += 4;
  }
  // box centred on x,z from y0 to y1, rotated by r; sx: metres per texture repeat; o.top: layer of the roof
  box(x, y0, z, w, h, d, layer, col = [1, 1, 1], o = {}) {
    const r = o.r || 0, c = Math.cos(r), s = Math.sin(r), hw = w / 2, hd = d / 2, y1 = y0 + h, m = o.m || 4, mv = o.mv || m;
    const P = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c], N = (lx, lz) => [lx * c + lz * s, 0, -lx * s + lz * c];
    const ao = o.ao ?? .72, low = col.map(k => k * ao), u0 = o.u0 || 0, v0 = o.v0 || 0, U1 = (o.fit ? Math.max(1, Math.round(w / m * 4)) / 4 : w / m) + u0, U2 = (o.fit ? Math.max(1, Math.round(d / m * 4)) / 4 : d / m) + u0, V = h / mv + v0;
    this.quad(P(-hw, y0, hd), P(hw, y0, hd), P(hw, y1, hd), P(-hw, y1, hd), N(0, 1), [u0, v0, U1, V], layer, low, col);
    this.quad(P(hw, y0, -hd), P(-hw, y0, -hd), P(-hw, y1, -hd), P(hw, y1, -hd), N(0, -1), [u0, v0, U1, V], layer, low, col);
    this.quad(P(hw, y0, hd), P(hw, y0, -hd), P(hw, y1, -hd), P(hw, y1, hd), N(1, 0), [u0, v0, U2, V], layer, low, col);
    this.quad(P(-hw, y0, -hd), P(-hw, y0, hd), P(-hw, y1, hd), P(-hw, y1, -hd), N(-1, 0), [u0, v0, U2, V], layer, low, col);
    if (!o.noTop) { const tc = o.topCol || col, tm = o.tm || 8; this.quad(P(-hw, y1, hd), P(hw, y1, hd), P(hw, y1, -hd), P(-hw, y1, -hd), [0, 1, 0], [0, 0, w / tm, d / tm], o.top ?? layer, tc); }
    if (o.bot) this.quad(P(-hw, y0, -hd), P(hw, y0, -hd), P(hw, y0, hd), P(-hw, y0, hd), [0, -1, 0], [0, 0, w / 8, d / 8], layer, low);
  }
  flat(x0, z0, x1, z1, y, layer, uv, col = [1, 1, 1]) { this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], uv, layer, col); }
  cyl(x, y0, z, r0, r1, h, seg, layer, col = [1, 1, 1], o = {}) {
    const q = this.cur, m = o.m || 4, n0 = q.v, ao = o.ao ?? .75; const sl = (r0 - r1) / h;
    for (let i = 0; i <= seg; i++) { const a = i / seg * 6.28318, c = Math.cos(a), s = Math.sin(a); for (const t of [0, 1]) { const r = t ? r1 : r0; q.p.push(x + c * r, y0 + h * t, z + s * r); q.n.push(c, sl, s); const k = t ? 1 : ao; q.c.push(col[0] * k, col[1] * k, col[2] * k); q.t.push(a * (r0 + r1) / 2 / m, h * t / m); q.l.push(layer, 0); } }
    for (let i = 0; i < seg; i++) { const v = n0 + i * 2; q.i.push(v, v + 1, v + 3, v, v + 3, v + 2); } q.v += (seg + 1) * 2;
    if (r1 > .02 && !o.noTop) { const v = q.v; q.p.push(x, y0 + h + (o.dome || 0), z); q.n.push(0, 1, 0); q.c.push(...col); q.t.push(.5, .5); q.l.push(o.top ?? layer, 0); for (let i = 0; i <= seg; i++) { const a = i / seg * 6.28318; q.p.push(x + Math.cos(a) * r1, y0 + h, z + Math.sin(a) * r1); q.n.push(0, 1, 0); q.c.push(...col); q.t.push(.5 + Math.cos(a) * r1 / m, .5 + Math.sin(a) * r1 / m); q.l.push(o.top ?? layer, 0); } for (let i = 1; i <= seg; i++) q.i.push(v, v + i + 1, v + i); q.v += seg + 2; }
  }
  beam(a, b, t, layer, col) { // thin square bar between two points
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1; d[0] /= l; d[1] /= l; d[2] /= l;
    const u = Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0]; let s = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]; const sl = Math.hypot(...s); s = s.map(k => k / sl); const v = [s[1] * d[2] - s[2] * d[1], s[2] * d[0] - s[0] * d[2], s[0] * d[1] - s[1] * d[0]]; const h = t / 2;
    const P = (q, i, j) => [q[0] + s[0] * i * h + v[0] * j * h, q[1] + s[1] * i * h + v[1] * j * h, q[2] + s[2] * i * h + v[2] * j * h];
    for (const [i, j, k, m, n] of [[1, -1, 1, 1, s], [-1, 1, -1, -1, s.map(k => -k)], [1, 1, -1, 1, v], [-1, -1, 1, -1, v.map(k => -k)]]) this.quad(P(a, i, j), P(a, k, m), P(b, k, m), P(b, i, j), n, [0, 0, t / 4, l / 4], layer, col);
  }
  gable(x, y0, z, w, d, h, layer, col, o = {}) { // pitched roof, ridge along local z
    const r = o.r || 0, c = Math.cos(r), s = Math.sin(r), hw = w / 2, hd = d / 2, P = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c], l = Math.hypot(hw, h), nx = h / l, ny = hw / l, m = o.m || 4;
    this.quad(P(hw, y0, hd), P(hw, y0, -hd), P(0, y0 + h, -hd), P(0, y0 + h, hd), [nx * c, ny, -nx * s], [0, 0, d / m, l / m], layer, col);
    this.quad(P(-hw, y0, -hd), P(-hw, y0, hd), P(0, y0 + h, hd), P(0, y0 + h, -hd), [-nx * c, ny, nx * s], [0, 0, d / m, l / m], layer, col);
    const e = o.end ?? L.plaster, ec = o.endCol || [1, 1, 1], g = .25; 
    this.quad(P(-hw + g, y0, hd - g), P(hw - g, y0, hd - g), P(0, y0 + h - .1, hd - g), P(0, y0 + h - .1, hd - g), [s, 0, c], [0, 0, w / 4, h / 4], e, ec);
    this.quad(P(hw - g, y0, -hd + g), P(-hw + g, y0, -hd + g), P(0, y0 + h - .1, -hd + g), P(0, y0 + h - .1, -hd + g), [-s, 0, -c], [0, 0, w / 4, h / 4], e, ec);
  }
  build(mat) {
    const g = new THREE.Group();
    for (const q of this.b.values()) { const m = new THREE.BufferGeometry(), f = (n, a, s) => m.setAttribute(n, new THREE.BufferAttribute(new Float32Array(a), s)); f('position', q.p, 3); f('normal', q.n, 3); f('color', q.c, 3); f('tuv', q.t, 2); f('ls', q.l, 2); m.setIndex(q.v > 65535 ? new THREE.BufferAttribute(new Uint32Array(q.i), 1) : new THREE.BufferAttribute(new Uint16Array(q.i), 1)); const o = new THREE.Mesh(m, mat); o.castShadow = o.receiveShadow = true; o.matrixAutoUpdate = false; g.add(o); }
    this.b.clear(); return g;
  }
}

// ---------- collision ----------
export class World {
  constructor() { this.g = new Map(); this.cell = 32; this.terrain = null; this.boxes = []; this.trees = []; this.water = -999; }
  _put(o, x0, z0, x1, z1) { for (let i = Math.floor(x0 / this.cell); i <= Math.floor(x1 / this.cell); i++) for (let j = Math.floor(z0 / this.cell); j <= Math.floor(z1 / this.cell); j++) { const k = i * 4096 + j; let c = this.g.get(k); if (!c) this.g.set(k, c = []); c.push(o); } }
  addBox(x, y0, z, w, h, d, r = 0, kind = 'building') { const o = { x, z, y0, y1: y0 + h, hw: w / 2, hd: d / 2, c: Math.cos(r), s: Math.sin(r), kind }, e = Math.hypot(w, d) / 2; this.boxes.push(o); this._put(o, x - e, z - e, x + e, z + e); return o; }
  addTree(x, y, z, h, r, trunk) { const o = { tree: 1, x, z, y0: y, y1: y + h, r, trunk, kind: 'tree' }; this._put(o, x - r, z - r, x + r, z + r); return o; }
  near(x, z) { return this.g.get(Math.floor(x / this.cell) * 4096 + Math.floor(z / this.cell)) || EMPTY; }
  ground(x, z) { return this.city ? cityGround(this.terrain, x, z) : Math.max(this.terrain.h(x, z), this.water); }
  surface(x, z, y) { // highest landable surface at or below y
    let g = this.ground(x, z); for (const o of this.near(x, z)) { if (o.tree || o.y1 > y + .6 || o.y1 < g) continue; const dx = x - o.x, dz = z - o.z, lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c; if (Math.abs(lx) < o.hw && Math.abs(lz) < o.hd) g = o.y1; } return g;
  }
  hit(x, y, z, r, hh) { // disc of radius r, half height hh
    for (const o of this.near(x, z)) {
      if (y - hh > o.y1 - .25 || y + hh < o.y0) continue; const dx = x - o.x, dz = z - o.z;
      if (o.tree) { const d = Math.hypot(dx, dz) || .01, t = (y - o.y0) / (o.y1 - o.y0), cr = t < o.trunk ? .25 : o.r * .72 * Math.sqrt(Math.max(.02, 1 - Math.pow((t - (1 + o.trunk) / 2) / ((1 - o.trunk) / 2), 2))); if (d < cr + r * .8) { RES.nx = dx / d; RES.ny = 0; RES.nz = dz / d; RES.d = Math.min(.25, cr + r * .8 - d); RES.kind = 'tree'; return RES; } continue; }
      const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c, ax = Math.abs(lx) - o.hw, az = Math.abs(lz) - o.hd; if (ax > r || az > r) continue;
      let nx, nz, d; if (ax > 0 && az > 0) { const q = Math.hypot(ax, az); if (q > r) continue; nx = ax / q * Math.sign(lx); nz = az / q * Math.sign(lz); d = r - q; } else if (ax > az) { nx = Math.sign(lx) || 1; nz = 0; d = r - ax; } else { nx = 0; nz = Math.sign(lz) || 1; d = r - az; }
      RES.nx = nx * o.c + nz * o.s; RES.ny = 0; RES.nz = -nx * o.s + nz * o.c; RES.d = Math.min(d, .6); RES.kind = o.kind; return RES;
    } return null;
  }
  inside(x, y, z) { for (const o of this.near(x, z)) { if (y > o.y1 || y < o.y0) continue; const dx = x - o.x, dz = z - o.z; if (o.tree) { if (y > o.y0 + (o.y1 - o.y0) * o.trunk && dx * dx + dz * dz < o.r * o.r * .6) return o; continue; } const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c; if (Math.abs(lx) < o.hw && Math.abs(lz) < o.hd) return o; } return null; }
  ray(x, y, z, dx, dy, dz, max, step = 1) { for (let t = step * .5; t < max; t += step) { const px = x + dx * t, py = y + dy * t, pz = z + dz * t; if (py < this.ground(px, pz)) return t; if (this.inside(px, py, pz)) return t; if (t > 60) step = 3; } return Infinity; }
}
const cityGround = (t, x, z) => { if (Math.abs(x) > 608 || Math.abs(z) > 608) return t.h(x, z); const a = Math.abs(((x % 100) + 150) % 100 - 50), b = Math.abs(((z % 100) + 150) % 100 - 50), d = Math.min(a, b); return d < 8 ? 0 : d < 12.4 ? .17 : Math.max(.1, t.h(x, z)); };
const EMPTY = [], RES = { nx: 0, ny: 0, nz: 0, d: 0, kind: '' };

// ---------- terrain ----------
const COMPOSE = `
uniform sampler2D tH, tP; uniform float uExt, uN, uSeaY, uSnow, uMode, uRockS; uniform vec3 uG1, uG2, uDry, uDirt, uRock, uRock2; 
float ht( vec2 uv ) { vec2 g = clamp( uv, 0., 1. ) * uN, i = floor( g ), f = g - i; i = min( i, vec2( uN - 1. ) ); ivec2 a = ivec2( i ); float h0 = texelFetch( tH, a, 0 ).r, h1 = texelFetch( tH, a + ivec2( 1, 0 ), 0 ).r, h2 = texelFetch( tH, a + ivec2( 0, 1 ), 0 ).r, h3 = texelFetch( tH, a + ivec2( 1, 1 ), 0 ).r; f = f*f*(3.-2.*f); return mix( mix( h0, h1, f.x ), mix( h2, h3, f.x ), f.y ); }
float fb( vec2 p, int o ) { float s = 0., a = .5; for ( int i = 0; i < 9; i++ ) { if ( i >= o ) break; s += a * vn( p + 2048., 4096. ); p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7; a *= .5; } return s; }
float rid( vec2 p ) { float s = 0., a = .5; for ( int i = 0; i < 6; i++ ) { s += a * ( 1. - abs( 2. * vn( p + 2048., 4096. ) - 1. ) ); p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7; a *= .5; } return s; }
void base( vec2 uv, out vec3 alb, out float tuft, out vec3 nrm, out float rock, out float dirt ) {
  vec2 w = ( uv - .5 ) * 2. * uExt; float e = uExt * 2. / uN; float h = ht( uv ), d = .5 / uN;
  float hx = ( ht( uv + vec2( d, 0. ) ) - ht( uv - vec2( d, 0. ) ) ) / e, hz = ( ht( uv + vec2( 0., d ) ) - ht( uv - vec2( 0., d ) ) ) / e; float slope = length( vec2( hx, hz ) );
  float n1 = fb( w * .006, 6 ), n2 = fb( w * .05 + 40., 5 ), n3 = fb( w * .35, 4 );
  rock = smoothstep( uRockS, uRockS + .28, slope + ( n2 - .5 ) * .55 );
  float q = 1.5; float r0 = rid( w * .055 ), rx = rid( ( w + vec2( q, 0. ) ) * .055 ), rz = rid( ( w + vec2( 0., q ) ) * .055 );
  vec2 rg = vec2( rx - r0, rz - r0 ) * ( 2.2 + 9. * rock ) / q * .9;
  float gs = .10; vec2 gg = vec2( fb( ( w + vec2( q, 0. ) ) * .12, 3 ) - fb( w * .12, 3 ), fb( ( w + vec2( 0., q ) ) * .12, 3 ) - fb( w * .12, 3 ) ) * 1.6;
  nrm = normalize( vec3( -hx - rg.x * mix( .15, 1., rock ) - gg.x, 1., -hz - rg.y * mix( .15, 1., rock ) - gg.y ) );
  float moist = smoothstep( .36, .62, n1 + ( n2 - .5 ) * .35 );
  alb = mix( uDry, mix( uG1, uG2, smoothstep( .35, .65, n2 ) ), moist ); alb *= .72 + .56 * n3; alb *= .86 + .28 * n2;
  dirt = smoothstep( .60, .70, n2 * .6 + fb( w * .02 + 9., 5 ) * .55 ) * .75; alb = mix( alb, uDirt * ( .75 + .5 * n3 ), dirt );
  vec3 rc = mix( uRock, uRock2, smoothstep( .35, .65, fb( vec2( w.x + w.y, h * 3. ) * .03, 5 ) ) ) * ( .5 + .8 * r0 ) * ( .8 + .4 * n3 );
  alb = mix( alb, rc, rock );
  float sh = smoothstep( uSeaY + 2.2, uSeaY + .5, h + ( n2 - .5 ) * 1.4 ); alb = mix( alb, vec3( .30, .25, .175 ) * ( .7 + .5 * n3 ), sh * ( 1. - rock * .6 ) ); dirt = max( dirt * ( 1. - rock ), sh ); alb *= mix( 1., .5, smoothstep( uSeaY + .45, uSeaY - .2, h ) );
  float sn = smoothstep( uSnow - 18., uSnow + 26., h + ( n1 - .5 ) * 120. + ( n2 - .5 ) * 34. ) * smoothstep( 1.15, .62, slope + ( r0 - .5 ) * .5 ); alb = mix( alb, vec3( .80, .84, .90 ) * ( .93 + .1 * n3 ), sn ); rock *= 1. - sn; nrm = normalize( mix( nrm, vec3( nrm.x * .6, nrm.y, nrm.z * .6 ), sn ) );
  tuft = ( 1. - rock ) * ( 1. - dirt ) * ( 1. - sn ) * ( 1. - sh ) * ( .35 + .3 * moist + .2 * n2 );
  if ( uMode > .5 ) { vec4 p = texture2D( tP, vec2( uv.x, 1. - uv.y ) ); float pa = p.a; 
    float code = pa; // alpha: <.3 nothing, .5 dirt/gravel, .75 crop, 1 paved or tilled
    vec3 pc = p.rgb / max( p.a, .01 ); pc = pow( pc, vec3( 2.2 ) ); 
    if ( code > .3 ) { float crop = step( .68, code ) * step( code, .85 ); alb = mix( alb, pc * ( .78 + .42 * n3 ) * ( .9 + .2 * n2 ), .96 ); rock = 0.; dirt = crop > .5 ? .15 : .9; tuft = crop > .5 ? .9 : .0; } }
}`;
export class Terrain {
  constructor(renderer, area, shared, aniso, q) {
    const N = this.N = 400, S = this.S = 800, c = this.c = 2 * S / N, H = this.H = new Float32Array((N + 1) * (N + 1)); this.fn = area.h;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) H[j * (N + 1) + i] = area.h(-S + i * c, -S + j * c);
    const tH = this.tH = new THREE.DataTexture(H, N + 1, N + 1, THREE.RedFormat, THREE.FloatType); tH.needsUpdate = true;
    const FN = 256, FS = 6400, FH = new Float32Array((FN + 1) * (FN + 1)); for (let j = 0; j <= FN; j++) for (let i = 0; i <= FN; i++) FH[j * (FN + 1) + i] = area.h(-FS + i * 50, -FS + j * 50);
    const tF = new THREE.DataTexture(FH, FN + 1, FN + 1, THREE.RedFormat, THREE.FloatType); tF.needsUpdate = true;
    const P = q.macro, [pc, pg] = canvas(P); pg.scale(P / (2 * S), P / (2 * S)); pg.translate(S, S); area.paint?.(pg);
    const tP = new THREE.CanvasTexture(pc); tP.premultiplyAlpha = true; tP.generateMipmaps = false; tP.minFilter = THREE.NearestFilter; tP.magFilter = THREE.NearestFilter;
    const pal = area.palette, V = a => ({ value: new THREE.Vector3(...a) });
    const u = (t, ext, n, mode) => ({ tH: { value: t }, tP: { value: tP }, uExt: { value: ext }, uN: { value: n }, uMode: { value: mode }, uSeaY: { value: area.water ?? -900 }, uSnow: { value: area.snow ?? 9000 }, uRockS: { value: pal.rockS ?? .55 }, uG1: V(pal.g1), uG2: V(pal.g2), uDry: V(pal.dry), uDirt: V(pal.dirt), uRock: V(pal.rock), uRock2: V(pal.rock2) });
    const fA = COMPOSE + 'void main(){ vec3 a, n; float t, r, d; base( vUv, a, t, n, r, d ); gl_FragColor = vec4( a, t ); }', fB = COMPOSE + 'void main(){ vec3 a, n; float t, r, d; base( vUv, a, t, n, r, d ); gl_FragColor = vec4( n.xz * .5 + .5, r, d ); }';
    const o = { clamp: true, aniso };
    this.macro = bake(renderer, P, P, fA, u(tH, S, N, 1), { ...o, srgb: true }); this.mask = bake(renderer, P / 2, P / 2, fB, u(tH, S, N, 1), o);
    this.macroF = bake(renderer, 1024, 1024, fA, u(tF, FS, FN, 0), { ...o, srgb: true }); this.maskF = bake(renderer, 1024, 1024, fB, u(tF, FS, FN, 0), o);
    tP.dispose(); tF.dispose();
    const mk = (near) => patch(new THREE.MeshLambertMaterial(), {
      key: near ? 'terrN' : 'terrF', uniforms: { uMac: { value: near ? this.macro : this.macroF }, uMsk: { value: near ? this.mask : this.maskF }, uDet: { value: shared.detail } },
      fPars: 'uniform sampler2D uMac, uMsk, uDet; float bumpH; vec3 tN; float dfade, dbump;',
      fMap: `vec2 tuv = vWP.xz / ${near ? '1600.' : '12800.'} + .5; vec4 mac = texture2D( uMac, tuv ), msk = texture2D( uMsk, tuv ); float ds = length( vWP - cameraPosition ); dfade = smoothstep( 260., 20., ds );
        tN.xz = msk.rg * 2. - 1.; tN.y = sqrt( max( .02, 1. - dot( tN.xz, tN.xz ) ) );
        vec3 an = abs( tN ); vec2 ruv = an.y > .62 ? vWP.xz : ( an.x > an.z ? vWP.zy : vWP.xy );
        vec4 d1 = texture2D( uDet, vWP.xz * .21 ), d2 = texture2D( uDet, vWP.xz * .031 + .37 ); float rk = texture2D( uDet, ruv * .055 ).b * .6 + texture2D( uDet, ruv * .012 ).b * .4;
        float nr = smoothstep( 11., 2., ds ); if ( nr > 0. ) d1 = mix( d1, texture2D( uDet, vWP.xz * 1.37 + .2 ), nr * .8 ); float gr = d1.r * .62 + d2.r * .38, di = d1.g * .65 + d2.g * .35; gr = .5 + ( gr - .5 ) * 2.1; di = .5 + ( di - .48 ) * 1.5; float dv = mix( mix( gr, di, msk.a ), rk, msk.b ); float rf = texture2D( uDet, ruv * .012 ).b, rn = texture2D( uDet, ruv * .055 ).b; bumpH = mix( mix( d1.r * .05, d1.g * .045, msk.a ) * ( 1. - nr * .75 ), rn * .3 + rf * 1.5, msk.b ); dbump = mix( dfade, smoothstep( 620., 80., ds ), msk.b );
        diffuseColor.rgb = mac.rgb * mix( 1., clamp( .30 + dv * 1.42, .3, 1.7 ), .45 + .5 * max( dfade, msk.b ) );`,
      fNormal: `vec3 wn = tN; { vec3 dx = dFdx( vWP ), dy = dFdy( vWP ); vec3 r1 = cross( dy, wn ), r2 = cross( wn, dx ); float det = dot( dx, r1 ); vec3 g = sign( det ) * ( dFdx( bumpH ) * r1 + dFdy( bumpH ) * r2 ); wn = normalize( abs( det ) * wn - g * dbump ); } normal = normalize( ( viewMatrix * vec4( wn, 0. ) ).xyz );`,
      heat: '( .16 + .07 * msk.b + .05 * msk.a )'
    });
    this.group = new THREE.Group(); const mat = this.mat = mk(true), K = 40, idx = [];
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) { const a = j * (K + 1) + i; idx.push(a, a + K + 1, a + 1, a + 1, a + K + 1, a + K + 2); }
    const ib = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    for (let cj = 0; cj < N / K; cj++) for (let ci = 0; ci < N / K; ci++) {
      const p = new Float32Array((K + 1) * (K + 1) * 3), n = new Float32Array(p.length); let k = 0;
      for (let j = 0; j <= K; j++) for (let i = 0; i <= K; i++, k += 3) { const gi = ci * K + i, gj = cj * K + j, x = -S + gi * c, z = -S + gj * c; p[k] = x; p[k + 1] = H[gj * (N + 1) + gi]; p[k + 2] = z; const g = (a, b) => H[Math.min(N, Math.max(0, b)) * (N + 1) + Math.min(N, Math.max(0, a))]; const nx = (g(gi - 1, gj) - g(gi + 1, gj)) / (2 * c), nz = (g(gi, gj - 1) - g(gi, gj + 1)) / (2 * c), l = Math.hypot(nx, 1, nz); n[k] = nx / l; n[k + 1] = 1 / l; n[k + 2] = nz / l; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(n, 3)); geo.setIndex(ib); const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; this.group.add(m);
    }
    { // square rings out to the horizon
      const A = 400, R = [790, 800]; for (let k = 1; k <= 60; k++) R.push(800 * Math.pow(8, k / 60)); const p = [], ix = [];
      R.forEach((r, k) => { for (let i = 0; i < A; i++) { const s = i / A * 4, e = s | 0, t = (s - e) * 2 - 1, x = e === 0 ? t : e === 1 ? 1 : e === 2 ? -t : -1, z = e === 0 ? -1 : e === 1 ? t : e === 2 ? 1 : -t; const X = x * r, Z = z * r; p.push(X, (k === 0 ? this.h(X, Z) - 8 : k === 1 ? this.h(X, Z) : area.h(X, Z)) - (k === R.length - 1 ? 40 : 0), Z); } });
      for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < A; i++) { const a = k * A + i, b = k * A + (i + 1) % A; ix.push(a, b, a + A, b, b + A, a + A); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); const m = new THREE.Mesh(g, mk(false)); m.material.side = THREE.DoubleSide; m.receiveShadow = false; this.group.add(m);
    }
  }
  h(x, z) { const S = this.S, N = this.N, H = this.H; let u = (x + S) / this.c, v = (z + S) / this.c; if (u < 0 || v < 0 || u >= N || v >= N) { if (u < -1e-6 || v < -1e-6 || u > N || v > N) return this.fn(x, z); u = Math.min(u, N - 1e-4); v = Math.min(v, N - 1e-4); u = Math.max(0, u); v = Math.max(0, v); }
    const i = u | 0, j = v | 0, fx = u - i, fy = v - j, a = j * (N + 1) + i, h1 = H[a + 1], h2 = H[a + N + 1]; return fx + fy <= 1 ? H[a] + (h1 - H[a]) * fx + (h2 - H[a]) * fy : H[a + N + 2] + (h2 - H[a + N + 2]) * (1 - fx) + (h1 - H[a + N + 2]) * (1 - fy); }
  slope(x, z) { const e = 4; return Math.hypot(this.h(x + e, z) - this.h(x - e, z), this.h(x, z + e) - this.h(x, z - e)) / (2 * e); }
}

// ---------- vegetation ----------
let leafTex = null;
function leafAtlas(aniso) { // 2x2: broadleaf | pine / olive | palm+bark
  if (leafTex) return leafTex; const S = 1024, [c, g] = canvas(S), R = rng(5), rr = (a, b) => a + R() * (b - a);
  const leaf = (x, y, a, l, w, col) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * .45, -w, l, 0); g.quadraticCurveTo(l * .45, w, 0, 0); g.fill(); g.strokeStyle = 'rgba(255,255,210,.16)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, 0); g.lineTo(l, 0); g.stroke(); g.restore(); };
  const clip = (i, j, f) => { g.save(); g.beginPath(); g.rect(i * 512 + 3, j * 512 + 3, 506, 506); g.clip(); g.translate(i * 512 + 256, j * 512 + 256); f(); g.restore(); };
  clip(0, 0, () => { for (let k = 0; k < 9; k++) { const a = k / 9 * 6.28 + rr(-.3, .3); g.strokeStyle = '#4a3c28'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 190, Math.sin(a) * 190); g.stroke(); } for (let i = 0; i < 620; i++) { const a = rr(0, 6.28), r = Math.sqrt(R()) * 205, t = i / 620, v = .5 + t * .62; leaf(Math.cos(a) * r, Math.sin(a) * r, a + rr(-1, 1), rr(28, 48), rr(8, 14), `rgb(${rr(84, 118) * v | 0},${rr(112, 142) * v | 0},${rr(44, 62) * v | 0})`); } });
  clip(1, 0, () => { const br = (x, y, a, l, d) => { const x2 = x + Math.cos(a) * l, y2 = y + Math.sin(a) * l; g.strokeStyle = '#4b3a29'; g.lineWidth = d ? 6 : 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke(); const n = l / 2.1; for (let i = 0; i < n; i++) { const t = i / n, px = x + (x2 - x) * t, py = y + (y2 - y) * t; for (const s of [-1, 1]) { const v = rr(.55, 1.15), q = a + s * rr(.5, 1.15); g.strokeStyle = `rgb(${58 * v | 0},${88 * v | 0},${52 * v | 0})`; g.lineWidth = rr(2, 3.4); g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(q) * rr(20, 40), py + Math.sin(q) * rr(20, 40)); g.stroke(); } } if (d) for (let i = 1; i < 10; i++) { const t = i / 10; for (const s of [-1, 1]) br(x + (x2 - x) * t, y + (y2 - y) * t, a + s * rr(.55, .85), l * (1.02 - t) * .44 + 30, 0); } }; br(0, 246, -1.5708, 455, 1); });
  clip(0, 1, () => { for (let k = 0; k < 11; k++) { const a = k / 11 * 6.28; g.strokeStyle = '#6b6152'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 200, Math.sin(a) * 200); g.stroke(); } for (let i = 0; i < 700; i++) { const a = rr(0, 6.28), r = Math.sqrt(R()) * 212, v = .55 + i / 700 * .6, gr = R() < .35 ? 1.25 : 1; leaf(Math.cos(a) * r, Math.sin(a) * r, a + rr(-1.1, 1.1), rr(26, 42), rr(4, 7), `rgb(${rr(104, 128) * v * gr | 0},${rr(120, 138) * v * gr | 0},${rr(84, 104) * v * gr | 0})`); } });
  clip(1, 1, () => { g.fillStyle = '#6e6250'; g.fillRect(-253, -253, 120, 506); for (let i = 0; i < 900; i++) { const v = rr(50, 150); g.fillStyle = `rgba(${v | 0},${v * .86 | 0},${v * .7 | 0},.5)`; g.fillRect(rr(-253, -140), rr(-253, 253), rr(2, 7), rr(14, 60)); } g.strokeStyle = '#8f9254'; g.lineWidth = 7; g.beginPath(); g.moveTo(70, 250); g.lineTo(70, -240); g.stroke(); for (let i = 0; i < 74; i++) { const t = i / 74, y = 235 - t * 470, l = 170 * Math.sin(Math.min(1, t * 2.4 + .25) * 1.57) * (1 - Math.pow(t, 5) * .7); for (const s of [-1, 1]) leaf(70, y, s > 0 ? -.55 : Math.PI + .55, Math.min(l, s < 0 ? 180 : 178), 5, `rgb(${rr(86, 112) | 0},${rr(112, 136) | 0},${rr(52, 66) | 0})`); } });
  // bleed colour outward so mipmaps do not darken edges
  const im = g.getImageData(0, 0, S, S), d = im.data, avg = [[92, 116, 50], [50, 74, 44], [104, 118, 86], [90, 100, 62]];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4, a = d[i + 3] / 255, q = avg[(y > 511 ? 2 : 0) + (x > 511 ? 1 : 0)]; for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * a + q[k] * (1 - a); }
  const t = new THREE.DataTexture(d, S, S); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = aniso; t.needsUpdate = true; return leafTex = t; // row 0 = canvas top -> v flipped below
}
const AT = { broad: [0, 0], pine: [.5, 0], olive: [0, .5], palm: [.5 + .125, .5] };
function treeGeo(kind, seed) {
  const R = rng(seed), rr = (a, b) => a + R() * (b - a), P = [], N = [], T = [], C = [], I = []; let v = 0; 
  const card = (c, r, u, w, h, cell, nrm, col, cw = .5) => { const o = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; for (const [a, b] of o) { const p = [0, 1, 2].map(i => c[i] + r[i] * a * w / 2 + u[i] * b * h / 2); P.push(...p); const n = nrm(p); N.push(...n); T.push(cell[0] + (a + 1) / 2 * cw, cell[1] + (1 - b) / 2 * .5); const k = col(p); C.push(k, k, k); } I.push(v, v + 1, v + 2, v, v + 2, v + 3); v += 4; };
  const nz = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); }, cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const limb = (a, b, r0, r1, seg = 7) => { const d = nz([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), s = nz(cr(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), t = cr(d, s), L0 = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); for (let i = 0; i <= seg; i++) { const q = i / seg * 6.283, n = [0, 1, 2].map(k => s[k] * Math.cos(q) + t[k] * Math.sin(q)); for (const e of [0, 1]) { const r = e ? r1 : r0, c = e ? b : a; P.push(c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r); N.push(...n); T.push(.51 + .1 * i / seg, .52 + .46 * Math.min(1, e * L0 * .25)); C.push(.8, .8, .8); } } for (let i = 0; i < seg; i++) { const q = v + i * 2; I.push(q, q + 1, q + 3, q, q + 3, q + 2); } v += (seg + 1) * 2; };
  let H, W, trunk;
  const blob = (cx, cy, cz, rx, ry, n, s, cell, H0) => { for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + .5) / n, a = i * 2.39996 + rr(-.4, .4), q = Math.sqrt(1 - y * y), d = [Math.cos(a) * q, y, Math.sin(a) * q], k = rr(.62, 1), c = [cx + d[0] * rx * k, cy + d[1] * ry * k, cz + d[2] * rx * k]; const f = nz([d[0] + rr(-.7, .7), d[1] + rr(-.5, .8), d[2] + rr(-.7, .7)]), r = nz(cr([rr(-.2, .2), 1, rr(-.2, .2)], f)), u = cr(f, r); card(c, r, u, s * rr(.8, 1.2), s * rr(.8, 1.2), cell, p => nz([(p[0] - cx * .5) / rx, (p[1] - cy) / ry + .25, (p[2] - cz * .5) / rx]), p => mix(.42, 1.06, smooth(0, 1, .55 * (p[1] - H0) / (H - H0) + .55 * Math.min(1, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) / rx)))); } };
  if (kind === 'oak') { H = 9; W = 4.3; trunk = .25; limb([0, -.3, 0], [.1, 3, 0], .34, .24); for (let k = 0; k < 5; k++) { const a = k / 5 * 6.28 + rr(-.3, .3), r = rr(1.2, 2), y = rr(4.6, 6.6); limb([.1, 2.7, 0], [Math.cos(a) * r, y, Math.sin(a) * r], .15, .05, 5); blob(Math.cos(a) * r, y, Math.sin(a) * r, 2, 1.75, 17, 2, AT.broad, 2.4); } blob(0, 7, 0, 1.9, 1.8, 18, 2, AT.broad, 2.4); }
  if (kind === 'street') { H = 7.5; W = 2.7; trunk = .33; limb([0, -.3, 0], [0, 3.2, 0], .16, .12); blob(0, 5, 0, 2, 2.1, 46, 1.6, AT.broad, 2.6); }
  if (kind === 'olive') { H = 4.8; W = 2.6; trunk = .25; limb([0, -.3, 0], [.25, 1.5, .1], .3, .2); for (let k = 0; k < 4; k++) { const a = k * 1.57 + rr(-.3, .3), r = 1; limb([.25, 1.4, .1], [Math.cos(a) * r, 2.7, Math.sin(a) * r], .13, .05, 5); blob(Math.cos(a) * r, rr(2.8, 3.5), Math.sin(a) * r, 1.3, 1.1, 14, 1.35, AT.olive, 1.2); } }
  if (kind === 'cypress') { H = 11; W = 1.25; trunk = .05; limb([0, -.3, 0], [0, 2, 0], .16, .14, 5); for (let k = 0; k < 7; k++) { const t = k / 6, r = 1.02 * Math.pow(Math.sin(mix(.35, 1, 1 - t) * 1.57), 1.2); blob(0, 1.3 + t * 8.6, 0, Math.max(.3, r) * .82, 1.25, 17, 1.75 * mix(1, .6, t), AT.pine, .2); } }
  if (kind === 'pine') { H = 14; W = 3.3; trunk = .12; limb([0, -.5, 0], [0, 13.2, 0], .24, .04, 6); const Ls = 16; for (let l = 0; l < Ls; l++) { const t = l / (Ls - 1), y = mix(1.9, 13, Math.pow(t, .92)), r = mix(3.1, .45, Math.pow(t, .85)) * rr(.88, 1.1), n = t > .8 ? 6 : 8; for (let k = 0; k < n; k++) { const a = k / n * 6.283 + l * 1.1 + rr(-.2, .2), dr = mix(-.38, .35, t) + rr(-.1, .1), d = nz([Math.cos(a), dr, Math.sin(a)]), s = nz(cr([0, 1, 0], d)), up = nz(cr(d, s)), c = [d[0] * r * .52, y + d[1] * r * .52, d[2] * r * .52]; const rl = rr(-.85, .85), s2 = [0, 1, 2].map(i => s[i] * Math.cos(rl) + up[i] * Math.sin(rl)); card(c, s2, d, r * 1.2, r * 1.14, AT.pine, p => nz([p[0] * .55, .75, p[2] * .55]), p => mix(.62, 1.75, Math.min(1, Math.hypot(p[0], p[2]) / (r * .9))) * mix(.8, 1.05, t)); } } card([0, 13.1, 0], [1, 0, 0], [0, 1, 0], 1, 1.9, AT.pine, () => [0, 1, 0], () => 1); card([0, 13.1, 0], [0, 0, 1], [0, 1, 0], 1, 1.9, AT.pine, () => [0, 1, 0], () => 1); }
  if (kind === 'palm') { H = 10; W = 3.1; trunk = .72; let p = [0, -.4, 0]; for (let i = 1; i <= 5; i++) { const q = [i * i * .018, i * 1.62, 0]; limb(p, q, .21 - i * .012, .2 - i * .012, 7); p = q; } for (let k = 0; k < 20; k++) { const a = k * 2.4, e = mix(1.1, -.55, k / 20), d = [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)]; const d2 = nz([d[0], d[1] - .75, d[2]]), s = nz(cr([0, 1, 0], [Math.cos(a), 0, Math.sin(a)])); let c = p; [[d, 1.7], [d2, 1.7]].forEach(([q, l], j) => { const b = c, e2 = [0, 1, 2].map(i => b[i] + q[i] * l); for (const [pt, h] of [[b, j ? .5 : 0], [e2, j ? 1 : .5]]) for (const m of [-1, 1]) { P.push(pt[0] + s[0] * m * .62, pt[1] + s[1] * m * .62, pt[2] + s[2] * m * .62); N.push(...nz([d[0] * .4, .9, d[2] * .4])); T.push(.5 + .125 + (m + 1) / 2 * .37, .5 + (1 - h) * .5 * .98 + .005); const k2 = .75 + h * .35; C.push(k2, k2, k2); } I.push(v, v + 1, v + 3, v, v + 3, v + 2); v += 4; c = e2; }); } }
  if (kind === 'bush') { H = 1.7; W = 1.2; trunk = .0; blob(0, .8, 0, .85, .7, 13, 1.15, seed % 2 ? AT.broad : AT.olive, 0); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); g.userData = { H, W, trunk, R: Math.max(H / 2 * 1.06, W * 1.2) }; return g;
}
const LEAFC = new THREE.Color(.70, .62, .66), NE = 5; // elevation angles in the impostor atlas
export class Forest {
  constructor(renderer, kinds, q, aniso) { this.r = renderer; this.q = q; this.kinds = kinds; this.tex = leafAtlas(aniso); this.geo = kinds.map((k, i) => treeGeo(k, 31 + i)); this.list = []; this.cells = new Map(); this.group = new THREE.Group(); }
  add(world, ki, x, y, z, s = 1, tint = 1, solid = true) { const u = this.geo[ki].userData, t = { ki, x, y, z, s, r: (x * 7.13 + z * 3.7) % 6.283, tint }; this.list.push(t); const k = Math.floor(x / 40) * 4096 + Math.floor(z / 40); let c = this.cells.get(k); if (!c) this.cells.set(k, c = []); c.push(t); if (solid && u.H > 3) world.addTree(x, y, z, u.H * s, u.W * s, u.trunk); }
  finish() {
    const n = this.kinds.length, S = 256, r = this.r; const q = this.q; this.near = q.treeNear;
    // bake: n rows (kinds) x NE columns (elevation)
    const mk = () => new THREE.WebGLRenderTarget(S * NE, S * n, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace, anisotropy: 4 }); const A = mk(), B = mk();
    const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 400), prevC = new THREE.Color(); r.getClearColor(prevC); const pa = r.getClearAlpha();
    const mB = k => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { map: { value: this.tex } }, vertexColors: true, toneMapped: false, vertexShader: 'varying vec2 vUv; varying vec3 vN, vC; void main(){ vUv = uv; vC = color; vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }', fragmentShader: 'varying vec2 vUv; varying vec3 vN, vC; uniform sampler2D map; void main(){ vec4 c = texture2D( map, vUv ); if ( c.a < .42 ) discard; gl_FragColor = ' + (k ? 'vec4( normalize( vN ) * .5 + .5, 1. );' : 'vec4( pow( c.rgb * vC, vec3( 1. / 2.2 ) ), 1. );') + ' }' });
    const ms = [mB(0), mB(1)]; [A, B].forEach((rt, k) => { r.setRenderTarget(rt); r.setClearColor(k ? 0x80ff80 : 0x3c4a28, 0); rt.scissorTest = false; rt.viewport.set(0, 0, S * NE, S * n); r.clear(); const ac = r.autoClear; r.autoClear = false; this.geo.forEach((g, gi) => { const m = new THREE.Mesh(g, ms[k]); sc.add(m); const u = g.userData; Object.assign(cam, { left: -u.R, right: u.R, top: u.R, bottom: -u.R }); cam.updateProjectionMatrix(); for (let e = 0; e < NE; e++) { const el = e / (NE - 1) * Math.PI / 2; cam.up.set(0, el > 1.5 ? 0 : 1, el > 1.5 ? -1 : 0); cam.position.set(0, u.H / 2 + Math.sin(el) * 100, Math.cos(el) * 100); cam.lookAt(0, u.H / 2, 0); cam.updateMatrixWorld(); rt.viewport.set(e * S, gi * S, S, S); r.setRenderTarget(rt); r.render(sc, cam); } sc.remove(m); }); r.autoClear = ac; }); r.setRenderTarget(null); r.setClearColor(prevC, pa);
    this.atl = [A, B];
    // far: one instanced billboard draw
    const N = this.list.length, ip = new Float32Array(N * 4), ii = new Float32Array(N * 4); this.list.forEach((t, i) => { const u = this.geo[t.ki].userData; ip.set([t.x, t.y + u.H / 2 * t.s, t.z, u.R * t.s], i * 4); ii.set([t.ki, t.tint, this.near * (u.H > 3 ? 1 : .55), u.W * t.s], i * 4); });
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('ip', new THREE.InstancedBufferAttribute(ip, 4)); g.setAttribute('ii', new THREE.InstancedBufferAttribute(ii, 4)); g.instanceCount = N;
    const offs = 'worldPosition.xyz += uSun * ';
    const mat = patch(new THREE.MeshLambertMaterial({ color: LEAFC, alphaTest: .45, alphaToCoverage: true }), {
      key: 'imp', leaf: true, uniforms: { uA: { value: A.texture }, uB: { value: B.texture }, uRows: { value: n } },
      vPars: 'attribute vec4 ip, ii; uniform float uRows; varying vec2 vA, vB2; varying float vE, vTi, vFd; varying vec3 vBr, vBu, vBf;',
      vBegin: `vec3 toC = cameraPosition - ip.xyz; float dC = length( toC ); toC /= dC; vec3 bR = abs( toC.y ) > .9995 ? vec3( 1., 0., 0. ) : normalize( vec3( toC.z, 0., - toC.x ) ); vec3 bU = cross( toC, bR );
        transformed = ip.xyz + ( bR * position.x + bU * position.y ) * ip.w; float el = clamp( asin( clamp( toC.y, 0., 1. ) ) / 1.5707963, 0., 1. ) * ${(NE - 1).toFixed(1)}; float e0 = min( floor( el ), ${(NE - 2).toFixed(1)} ); vE = smoothstep( .15, .85, el - e0 );
        vec2 q = position.xy * .495 + .5; vA = vec2( ( e0 + q.x ) / ${NE}., ( ii.x + q.y ) / uRows ); vB2 = vA + vec2( 1. / ${NE}., 0. ); vTi = ii.y; vBr = bR; vBu = bU; vBf = toC; vFd = smoothstep( ii.z - 3., ii.z, dC ); if ( dC < ii.z - 3. ) transformed = vec3( 0., -900., 0. );`,
      vWorld: offs + 'ii.w * 1.05;',
      fPars: 'uniform sampler2D uA, uB; varying vec2 vA, vB2; varying float vE, vTi, vFd; varying vec3 vBr, vBu, vBf; float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( .06711056, .00583715 ) ) ) ); }',
      fMap: `vec4 ca = mix( texture2D( uA, vA ), texture2D( uA, vB2 ), vE ); if ( vFd < .999 && ign( gl_FragCoord.xy ) > vFd ) discard; float al = ca.a; vec2 tx = fwidth( vA ) * vec2( ${S * NE}., ${S}. * ${n}. ); al *= 1. + .28 * max( 0., log2( max( tx.x, tx.y ) ) ); diffuseColor = vec4( pow( ca.rgb / max( ca.a, .3 ), vec3( 2.2 ) ) * vTi * diffuse, min( al, 1. ) );`,
      fNormal: 'vec3 nn = mix( texture2D( uB, vA ).xyz, texture2D( uB, vB2 ).xyz, vE ) * 2. - 1.; normal = normalize( ( viewMatrix * vec4( vBr * nn.x + vBu * nn.y + vBf * nn.z, 0. ) ).xyz );', heat: '.24'
    });
    const far = this.far = new THREE.Mesh(g, mat); far.frustumCulled = false; far.receiveShadow = true; far.castShadow = false; this.group.add(far);
    // near: real geometry, instance lists refreshed as the camera moves
    const sway = `{ float ph = instanceMatrix[ 3 ].x * .37 + instanceMatrix[ 3 ].z * .21; float a = position.y * position.y * .0016 + .012; float wl = length( uWind ); transformed.xz += uWind * .05 * a * ( 1.2 + sin( uTime * 1.3 + ph ) ) ; transformed += vec3( sin( uTime * 3.1 + position.y * 1.7 + ph ), .5 * sin( uTime * 2.3 + position.x * 2. ), cos( uTime * 2.7 + position.z * 1.9 ) ) * .006 * wl * min( 1., length( position.xz ) ); }`;
    this.nm = patch(new THREE.MeshLambertMaterial({ map: this.tex, color: LEAFC, alphaTest: .42, side: THREE.DoubleSide, vertexColors: true, alphaToCoverage: true }), { key: 'leafN', leaf: true, vBegin: sway + ' vFd = 1. - smoothstep( nearR - 3., nearR, distance( cameraPosition, instanceMatrix[ 3 ].xyz ) );', vPars: 'uniform float nearR; varying float vFd;', uniforms: { nearR: { value: this.near } }, vWorld: offs + '1.9;', fPars: 'varying float vFd; float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( .06711056, .00583715 ) ) ) ); }', fColor: 'if ( vFd < .999 && ign( gl_FragCoord.xy ) > vFd + .001 ) discard;', fNormal: 'normal = normalize( vNormal );', heat: '.24' });
    this.ins = this.geo.map(gm => { const m = new THREE.InstancedMesh(gm, this.nm, q.treeMax); m.frustumCulled = false; m.receiveShadow = true; m.count = 0; m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(q.treeMax * 3), 3); this.group.add(m); return m; });
    this.last = new THREE.Vector3(1e9, 0, 0);
  }
  casters() { // full forest for the one-time sun shadow pass
    const g = new THREE.Group(), M = new THREE.Matrix4(); this.geo.forEach((gm, k) => { const l = this.list.filter(t => t.ki === k); if (!l.length) return; const m = new THREE.InstancedMesh(gm, new THREE.MeshLambertMaterial({ map: this.tex, alphaTest: .42, side: THREE.DoubleSide }), l.length); l.forEach((t, i) => m.setMatrixAt(i, this.mat(t, M))); m.castShadow = true; m.frustumCulled = false; g.add(m); }); return g;
  }
  mat(t, M) { const c = Math.cos(t.r) * t.s, s = Math.sin(t.r) * t.s; return M.set(c, 0, s, t.x, 0, t.s, 0, t.y, -s, 0, c, t.z, 0, 0, 0, 1); }
  update(cam, force) {
    if (!force && this.last.distanceToSquared(cam) < 16) return; this.last.copy(cam); const R = this.near + 5, M = FM, cnt = this.ins.map(() => 0);
    for (let i = Math.floor((cam.x - R) / 40); i <= Math.floor((cam.x + R) / 40); i++) for (let j = Math.floor((cam.z - R) / 40); j <= Math.floor((cam.z + R) / 40); j++) { const c = this.cells.get(i * 4096 + j); if (c) for (const t of c) { const dx = t.x - cam.x, dz = t.z - cam.z, dy = t.y - cam.y; if (dx * dx + dz * dz + dy * dy > R * R) continue; const m = this.ins[t.ki], n = cnt[t.ki]; if (n >= this.q.treeMax) continue; m.setMatrixAt(n, this.mat(t, M)); const a = m.instanceColor.array; a[n * 3] = a[n * 3 + 1] = a[n * 3 + 2] = t.tint; cnt[t.ki]++; } }
    this.ins.forEach((m, k) => { m.count = cnt[k]; m.visible = cnt[k] > 0; m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, cnt[k] * 16); m.instanceMatrix.needsUpdate = true; m.instanceColor.clearUpdateRanges(); m.instanceColor.addUpdateRange(0, cnt[k] * 3); m.instanceColor.needsUpdate = true; });
  }
  dispose() { this.atl.forEach(a => a.dispose()); this.geo.forEach(g => g.dispose()); this.far.geometry.dispose(); this.ins.forEach(i => i.dispose()); }
}
const FM = new THREE.Matrix4();

// ---------- grass that wraps around the camera ----------
export function makeGrass(terrain, n, R, aniso) { const cen = { value: new THREE.Vector3() }, pad = { value: new THREE.Vector3() };
  const S = 256, [c, g] = canvas(S), r = rng(11), rr = (a, b) => a + r() * (b - a); for (let i = 0; i < 60; i++) { const x = rr(30, 226), h = rr(90, 246), b = rr(-46, 46), w = rr(3, 7), v = rr(.55, 1.1) * 205; const gr = g.createLinearGradient(0, S, 0, S - h); gr.addColorStop(0, `rgb(${v * .5 | 0},${v * .5 | 0},${v * .5 | 0})`); gr.addColorStop(1, `rgb(${v * 1.15 | 0},${v * 1.15 | 0},${v | 0})`); g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, S); g.quadraticCurveTo(x + b * .2, S - h * .6, x + b, S - h); g.quadraticCurveTo(x + b * .2 + w, S - h * .55, x + w, S); g.fill(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;
  const geo = new THREE.InstancedBufferGeometry(), P = [], T = [], I = []; for (let k = 0; k < 3; k++) { const a = k * 1.047, x = Math.cos(a) * .5, z = Math.sin(a) * .5, v = k * 4; P.push(-x, 0, -z, x, 0, z, x, 1, z, -x, 1, -z); T.push(0, 0, 1, 0, 1, 1, 0, 1); I.push(v, v + 1, v + 2, v, v + 2, v + 3); }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(12).fill([0, 1, 0]).flat(), 3)); geo.setIndex(I); const ip = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) ip[i] = r(); geo.setAttribute('ig', new THREE.InstancedBufferAttribute(ip, 4)); geo.instanceCount = n;
  const mat = patch(new THREE.MeshLambertMaterial({ map: tex, alphaTest: .4, side: THREE.DoubleSide, alphaToCoverage: true }), {
    key: 'grass', leaf: true, uniforms: { tH: { value: terrain.tH }, uMac: { value: terrain.macro }, uCen: cen, uPad: pad },
    vPars: `attribute vec4 ig; uniform sampler2D tH, uMac; uniform vec3 uCen, uPad; varying vec3 vGc; varying float vGt;
      float hT( vec2 p ) { vec2 g = ( p + 800. ) / 4., i = floor( g ), f = g - i; ivec2 a = ivec2( i ); float h1 = texelFetch( tH, a + ivec2( 1, 0 ), 0 ).r, h2 = texelFetch( tH, a + ivec2( 0, 1 ), 0 ).r; if ( f.x + f.y <= 1. ) { float h0 = texelFetch( tH, a, 0 ).r; return h0 + ( h1 - h0 ) * f.x + ( h2 - h0 ) * f.y; } float h3 = texelFetch( tH, a + ivec2( 1, 1 ), 0 ).r; return h3 + ( h2 - h3 ) * ( 1. - f.x ) + ( h1 - h3 ) * ( 1. - f.y ); }`,
    vBegin: `{ float R = ${R.toFixed(1)}; vec2 c = uCen.xz; vec2 p = ig.xy * 2. * R; p = mod( p - c, 2. * R ) - R + c; float d = distance( vec3( p.x, hT( clamp( p, -799., 799. ) ), p.y ), cameraPosition ) * .9; vec4 m = textureLod( uMac, p / 1600. + .5, 1. ); float t = m.a * ( .65 + .7 * ig.z ); float sc = t * smoothstep( R, R * .6, d ) * step( .12, m.a ) * ( m.a > .8 ? 1. : .55 );
        float an = ig.w * 6.283; mat2 rt = mat2( cos( an ), sin( an ), - sin( an ), cos( an ) ); vec3 q = position; q.xz = rt * q.xz * ( .35 + .55 * sc ); q.y *= sc * .56; float b = position.y * position.y * sc;
        float gu = .5 + .5 * sin( uTime * 1.9 - dot( p, uWind ) * .09 + ig.z * 2. ); q.xz += uWind * .035 * b * ( .5 + gu * 1.3 ) + .03 * b * sin( uTime * 5. + ig.x * 40. );
        vec2 dd = p - uDrone.xz; float dl = length( dd ) + .01; q.xz += dd / dl * uDrone.w * b * ( 1.4 + .5 * sin( uTime * 23. + ig.y * 50. ) ) * exp( - dl * .35 ); q.y *= 1. - .5 * uDrone.w * exp( - dl * .5 );
        vGc = m.rgb; vGt = position.y; transformed = vec3( p.x, hT( clamp( p, -799., 799. ) ) - .03, p.y ) + q; if ( sc < .05 || distance( p, uPad.xy ) < uPad.z || abs( p.x ) > 798. || abs( p.y ) > 798. ) transformed = vec3( 0., -900., 0. ); }`,
    fPars: 'varying vec3 vGc; varying float vGt;', fColor: 'diffuseColor.rgb *= vGc * ( 1.1 + 1.2 * vGt ) * 2.5;', fNormal: 'normal = normalize( ( viewMatrix * vec4( 0., 1., 0., 0. ) ).xyz );', heat: '.17'
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.receiveShadow = true; m.userData.R = R; m.userData.max = n; m.userData.uCen = cen.value; m.userData.uPad = pad.value; return m;
}

// ---------- water ----------
export function makeWater(shared, y, size, x, z, deep, shallow, tH) {
  const g = new THREE.PlaneGeometry(size, size); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
  const m = new THREE.Mesh(g, patch(new THREE.MeshStandardMaterial({ roughness: .1, metalness: 0, transparent: true, envMapIntensity: 1.1 }), {
    key: 'water', uniforms: { uWN: { value: shared.waterN }, uDeep: { value: new THREE.Vector3(...deep) }, uShal: { value: new THREE.Vector3(...shallow) }, tH: { value: tH }, uWY: { value: y } },
    fPars: 'uniform sampler2D uWN, tH; uniform vec3 uDeep, uShal; uniform float uWY; float dep;',
    fMap: `{ vec2 g = ( vWP.xz + 800. ) / 4.; vec2 i = floor( g ), f = g - i; ivec2 a = ivec2( clamp( i, 0., 399. ) ); float h = mix( mix( texelFetch( tH, a, 0 ).r, texelFetch( tH, a + ivec2( 1, 0 ), 0 ).r, f.x ), mix( texelFetch( tH, a + ivec2( 0, 1 ), 0 ).r, texelFetch( tH, a + ivec2( 1, 1 ), 0 ).r, f.x ), f.y ); dep = max( abs( vWP.x ), abs( vWP.z ) ) > 799. ? 9. : uWY - h; diffuseColor.rgb = mix( uShal, uDeep, 1. - exp( - dep * .45 ) ); diffuseColor.a = smoothstep( 0., 1.1, dep ) * .5 + .5 * ( 1. - exp( - dep * .9 ) ); }`,
    fNormal: `{ float ds = length( vWP - cameraPosition ); vec3 a = texture2D( uWN, vWP.xz * .045 + uTime * .012 ).xyz * 2. - 1., b = texture2D( uWN, vWP.zx * .11 - uTime * .021 ).xyz * 2. - 1., c = texture2D( uWN, vWP.xz * .008 + uTime * .002 ).xyz * 2. - 1.; vec2 n2 = ( a.xy * .5 + b.xy * .5 ) * mix( .16, .035, smoothstep( 20., 500., ds ) ) + c.xy * .03; 
      vec2 dd = vWP.xz - uDrone.xz; float dl = length( dd ); n2 += dd / ( dl + .1 ) * sin( dl * 5. - uTime * 16. ) * uDrone.w * .35 * exp( - dl * .28 ); normal = normalize( ( viewMatrix * vec4( normalize( vec3( n2.x, 1., n2.y ) ), 0. ) ).xyz ); }`, heat: '.06'
  })); m.receiveShadow = true; m.renderOrder = 5; return m;
}
