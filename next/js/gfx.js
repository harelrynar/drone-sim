// Shared rendering layer: lighting patches, fog, thermal view, sky, procedural textures.
import * as THREE from '../lib/three.module.min.js';
export { THREE };

// ---------- deterministic noise ----------
export function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const PERM = new Uint8Array(512); { const r = rng(7), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = r() * (i + 1) | 0;[p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const GX = new Float32Array(256), GY = new Float32Array(256); for (let i = 0; i < 256; i++) { GX[i] = Math.cos(i / 256 * 6.2832); GY[i] = Math.sin(i / 256 * 6.2832); }
export function noise(x, y) { // gradient noise, about -0.7..0.7
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, X = xi & 255, Y = yi & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = PERM[X + PERM[Y]], b = PERM[X + 1 + PERM[Y]], c = PERM[X + PERM[Y + 1]], d = PERM[X + 1 + PERM[Y + 1]];
  const n0 = GX[a] * fx + GY[a] * fy, n1 = GX[b] * (fx - 1) + GY[b] * fy, n2 = GX[c] * fx + GY[c] * (fy - 1), n3 = GX[d] * (fx - 1) + GY[d] * (fy - 1);
  return n0 + u * (n1 - n0) + v * (n2 + u * (n3 - n2) - n0 - u * (n1 - n0));
}
export function fbm(x, y, o = 5, g = .5) { let s = 0, a = 1; for (let i = 0; i < o; i++) { s += a * noise(x, y); a *= g; const t = x * 1.6 - y * 1.2; y = x * 1.2 + y * 1.6 + 17.3; x = t + 5.1; } return s; }
export function ridged(x, y, o = 5) { let s = 0, a = 1, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise(x, y)) * 1.9; n = n * n * w; w = Math.min(1, Math.max(0, n * 1.6)); s += n * a; a *= .5; const t = x * 1.6 - y * 1.2; y = x * 1.2 + y * 1.6 + 9.7; x = t + 3.3; } return s; }
export const smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
export const mix = (a, b, t) => a + (b - a) * t;

// ---------- shared uniforms ----------
export const U = {
  uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) }, uSun: { value: new THREE.Vector3(0, 1, 0) },
  uFogCol: { value: new THREE.Color() }, uFogSun: { value: new THREE.Color() }, uFogD: { value: 1e-4 }, uFogH: { value: .002 },
  uCloud: { value: null }, uCloudAmt: { value: .5 }, uTherm: { value: 0 }, uNight: { value: 0 }, uDrone: { value: new THREE.Vector4() },
  uSpotP: { value: new THREE.Vector3() }, uSpotD: { value: new THREE.Vector3(0, -1, 0) }, uSpotI: { value: 0 }
};

const C = THREE.ShaderChunk;
C.lights_fragment_maps = C.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
{ // one sun, two shadow maps: [0] whole world rendered once, [1] small sharp map that follows the aircraft
  const src = C.lights_fragment_begin, a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  C.lights_fragment_begin = src.slice(0, a) + `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	getDirectionalLightInfo( directionalLights[ 0 ], directLight );
	float sunVis = 1.0;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
	if ( receiveShadow ) {
		sunVis = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, 1.0, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
		vec2 dsc = vDirectionalShadowCoord[ 1 ].xy;
		if ( dsc.x > 0.0 && dsc.x < 1.0 && dsc.y > 0.0 && dsc.y < 1.0 )
		sunVis = min( sunVis, getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, 1.0, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] ) );
	}
	#endif
	#ifdef WP
	sunVis *= cloudShade( vWP );
	#endif
	directLight.color *= sunVis;
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	#ifdef LEAF
	reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(.26,.27,.08) * ( .35 + .65 * pow( saturate( dot( -geometryViewDir, directLight.direction ) ), 3.0 ) );
	#endif
	#ifdef WP
	{ // search light
		vec3 sl = vWP - uSpotP; float sd = length( sl ); sl /= sd; float cone = smoothstep( .955, .985, dot( sl, uSpotD ) );
		if ( uSpotI * cone > 0.0 ) { directLight.color = vec3( 1.0, .96, .88 ) * uSpotI * cone / ( 1.0 + sd * sd * .0012 ); directLight.direction = normalize( ( viewMatrix * vec4( - sl, 0.0 ) ).xyz );
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }
	}
	#endif
#endif
` + src.slice(b);
}
export const FOG_GLSL = `
uniform vec3 uFogCol, uFogSun, uSun; uniform float uFogD, uFogH;
vec3 fogColor3( vec3 v ) { float s = max( dot( v, uSun ), 0.0 ); return mix( uFogCol, uFogSun, .65 * pow( s, 5.0 ) * smoothstep( -.25, .05, uSun.y ) ); }
float fogAmount( vec3 cam, vec3 v, float l ) { float k = v.y * uFogH * l; float i = abs( k ) < 1e-3 ? l : l * ( 1.0 - exp( - k ) ) / k; return 1.0 - exp( - uFogD * i * exp( - max( cam.y, 0.0 ) * uFogH ) ); }
`;
export const THERM_GLSL = `
uniform float uTherm;
vec3 ironbow( float t ) { t = clamp( t, 0., 1. ); vec3 c = mix( vec3( .01, .01, .06 ), vec3( .25, .02, .42 ), smoothstep( .05, .32, t ) ); c = mix( c, vec3( .78, .12, .36 ), smoothstep( .3, .5, t ) ); c = mix( c, vec3( .98, .48, .06 ), smoothstep( .48, .68, t ) ); return mix( c, vec3( 1., .97, .72 ), smoothstep( .68, .95, t ) ); }
`;
// Every world material goes through patch(): world position, aerial fog, cloud shadows, search light, thermal view.
let pid = 0;
export function patch(mat, o = {}) {
  const key = 'p' + (o.key || ++pid);
  mat.fog = false;
  mat.defines = Object.assign(mat.defines || {}, { WP: 1 }, o.leaf ? { LEAF: 1 } : {}, o.defines || {});
  mat.onBeforeCompile = s => {
    for (const k in U) s.uniforms[k] = U[k];
    if (o.uniforms) for (const k in o.uniforms) s.uniforms[k] = o.uniforms[k];
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; uniform float uTime, uNight; uniform vec2 uWind; uniform vec4 uDrone; uniform vec3 uSun; ${o.vPars || ''}`)
      .replace('#include <worldpos_vertex>', `vec4 worldPosition = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        worldPosition = instanceMatrix * worldPosition;
      #endif
      worldPosition = modelMatrix * worldPosition; vWP = worldPosition.xyz; ${o.vWorld || ''}`);
    if (o.vNormal) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + o.vNormal);
    if (o.vBegin) s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + o.vBegin);
    let f = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; uniform float uTime, uNight, uCloudAmt, uSpotI; uniform sampler2D uCloud; uniform vec3 uSpotP, uSpotD; uniform vec4 uDrone; uniform vec2 uWind;
      float cloudShade( vec3 p ) { vec2 q = ( p.xz - uSun.xz / max( uSun.y, .25 ) * ( p.y - 500.0 ) ) * .00042 + uTime * uWind * .0011; return 1.0 - uCloudAmt * smoothstep( .47, .66, texture2D( uCloud, q ).r ); }
      ${o.fPars || ''}`.replace('float cloudShade', FOG_GLSL + THERM_GLSL + 'float cloudShade'));
    if (o.fMap) f = f.replace('#include <map_fragment>', o.fMap);
    if (o.fColor) f = f.replace('#include <color_fragment>', '#include <color_fragment>\n' + o.fColor);
    if (o.fNormal) f = f.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.fNormal);
    if (o.fRough) f = f.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + o.fRough);
    if (o.fEmis) f = f.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + o.fEmis);
    f = f.replace('#include <tonemapping_fragment>', `
      vec3 fd = vWP - cameraPosition; float fl = length( fd ); fd /= fl;
      float fa = fogAmount( cameraPosition, fd, fl );
      float heatL = dot( gl_FragColor.rgb, vec3( .3, .5, .2 ) );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor3( fd ), fa );
      #include <tonemapping_fragment>`)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
      if ( uTherm > .5 ) { float heat = ${o.heat || '.28'} + clamp( heatL, 0.0, 1.2 ) * .16; gl_FragColor.rgb = ironbow( mix( heat, .2, fa * .8 ) ); }`);
    s.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// ---------- GPU texture baking ----------
const fsGeo = new THREE.BufferGeometry(); fsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const fsCam = new THREE.Camera(), fsScene = new THREE.Scene(), fsMesh = new THREE.Mesh(fsGeo); fsMesh.frustumCulled = false; fsScene.add(fsMesh);
export const GLSL_NOISE = `
float h21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float vn( vec2 p, float per ) { vec2 i = floor( p ), f = fract( p ); f = f*f*f*(f*(f*6.-15.)+10.); vec2 a = mod( i, per ), b = mod( i + 1.0, per ); return mix( mix( h21( a ), h21( vec2( b.x, a.y ) ), f.x ), mix( h21( vec2( a.x, b.y ) ), h21( b ), f.x ), f.y ); }
float pf( vec2 p, float per, int o ) { float s = 0., a = .5, t = 0.; for ( int i = 0; i < 8; i++ ) { if ( i >= o ) break; s += a * vn( p * per + float( i ) * 7.0, per ); t += a; a *= .5; per *= 2.; } return s / t; }
float cells( vec2 p, float per ) { vec2 q = p * per, i = floor( q ), f = fract( q ); float m = 9.; for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) { vec2 g = vec2( x, y ), c = mod( i + g, per ); vec2 o = vec2( h21( c + .5 ), h21( c + 9.7 ) ); m = min( m, length( g + o - f ) ); } return m; }
`;
export function bake(renderer, w, h, frag, uniforms = {}, o = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: o.type || THREE.UnsignedByteType, format: o.format || THREE.RGBAFormat, colorSpace: o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace, generateMipmaps: !o.noMip, minFilter: o.noMip ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, wrapT: o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, depthBuffer: false, anisotropy: o.aniso || 1 });
  const m = new THREE.ShaderMaterial({ uniforms, vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4( position.xy, 0., 1. ); }', fragmentShader: 'varying vec2 vUv;\n' + GLSL_NOISE + frag, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending });
  fsMesh.material = m; const prev = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(fsScene, fsCam); renderer.setRenderTarget(prev); m.dispose();
  return rt.texture;
}
export function makeShared(renderer, aniso) {
  U.uCloud.value = bake(renderer, 256, 256, 'void main(){ gl_FragColor = vec4( pf( vUv, 5., 5 ) ); }');
  const detail = bake(renderer, 1024, 1024, `
    void main(){ vec2 p = vUv;
      float g = pf( p + .03*vec2( pf(p,16.,3), pf(p+.5,16.,3) ), 48., 4 ); float bl = pf( vec2( p.x*1., p.y ), 128., 2 ); g = .55*g + .45*bl;
      float c1 = cells( p, 40. ), c2 = cells( p + .37, 96. ); float d = .5*pf( p, 24., 5 ) + .28*smoothstep( .05, .5, c1 ) + .22*smoothstep( .05, .45, c2 );
      float r1 = pf( p + .06*pf( p, 6., 4 ), 10., 6 ); float crk = smoothstep( 0., .09, abs( pf( p + .05*r1, 9., 5 ) - .5 ) ); float r = r1*.75 + .25*crk;
      gl_FragColor = vec4( g, d, r, pf( p, 200., 2 ) ); }`, {}, { aniso });
  const waterN = bake(renderer, 512, 512, `
    float H( vec2 p ){ return pf( p + .04*pf( p, 7., 3 ), 9., 5 ); }
    void main(){ float e = 1./512.; float a = H( vUv ); vec2 g = vec2( H( vUv + vec2( e, 0. ) ) - a, H( vUv + vec2( 0., e ) ) - a ) * 26.; vec3 n = normalize( vec3( -g, 1. ) ); gl_FragColor = vec4( n*.5+.5, 1. ); }`, {}, { aniso });
  return { detail, waterN };
}

// ---------- sky ----------
export const TIMES = {
  day: { name: 'יום', el: 46, az: 145, sun: [1, .955, .88], sunI: 5.2, sky: [.34, .49, .78], ground: [.30, .26, .20], hemi: .66, zen: [.05, .165, .50], hor: [.46, .63, .86], glow: [.92, .88, .80], cloud: [1, 1, 1], cshade: [.46, .54, .68], cover: .53, exp: .86, env: .8, fog: 1, night: 0, cshadow: .5 },
  gold: { name: 'שקיעה', el: 15, az: 318, sun: [1, .62, .30], sunI: 5.4, sky: [.42, .44, .62], ground: [.38, .28, .22], hemi: .95, zen: [.12, .20, .43], hor: [.80, .60, .47], glow: [1.5, .78, .36], cloud: [1.25, .78, .52], cshade: [.38, .34, .46], cover: .50, exp: 1.05, env: .75, fog: 1.3, night: .25, cshadow: .3 },
  night: { name: 'לילה', el: 38, az: 120, sun: [.55, .68, 1], sunI: .55, sky: [.10, .15, .30], ground: [.07, .07, .10], hemi: .42, zen: [.006, .012, .035], hor: [.035, .05, .095], glow: [.06, .08, .14], cloud: [.05, .06, .10], cshade: [.012, .018, .036], cover: .44, exp: 1.3, env: .8, fog: 1.1, night: 1, cshadow: .35 }
};
const SKY = `
uniform vec3 uZen, uHor, uGlow, uCl, uCs; uniform float uCover;
${FOG_GLSL}
float fb( vec2 p ) { float s = 0., a = .5; for ( int i = 0; i < 7; i++ ) { s += a * vn( p, 4096. ); p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 11.3; a *= .5; } return s; }
vec3 skyCol( vec3 d ) {
  float y = max( d.y, 0. ), s = max( dot( d, uSun ), 0. );
  vec3 c = mix( uHor, uZen, 1. - exp( - y * 3.4 ) ); c += uGlow * ( .30 * pow( s, 6. ) + .45 * pow( s, 60. ) ) ;
  c = mix( c, fogColor3( normalize( vec3( d.x, 0., d.z ) ) ), exp( - y * 11. ) );
  if ( d.y > .015 ) {
    vec2 p = d.xz / ( d.y + .11 ) * 1.25 + 40.; float n = fb( p ), b = fb( p * .31 + 9. ); n = n * .72 + b * .42;
    float cov = smoothstep( uCover + .03, uCover + .20, n ); vec2 l = uSun.xz * .16; float n2 = fb( p + l ) * .72 + b * .42;
    float lit = clamp( .55 + ( n - n2 ) * 4.2, 0., 1. ); float thick = smoothstep( uCover + .05, uCover + .36, n );
    vec3 cc = mix( uCs, uCl, lit * ( 1. - .45 * thick ) + .12 ); cc += uGlow * pow( s, 12. ) * ( 1. - thick ) * .6;
    float ci = smoothstep( .48, .9, fb( vec2( p.x * .5 + p.y * .12, p.y * 1.6 ) * .7 + 70. ) ) * .35; c = mix( c, uCl * .9, ci * smoothstep( .05, .3, d.y ) );
    c = mix( c, cc, cov * smoothstep( .015, .16, d.y ) * .94 );
  }
  return c;
}`;
export class Sky {
  constructor(renderer, scene) {
    this.r = renderer; this.scene = scene;
    this.rt = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cc = new THREE.CubeCamera(1, 100, this.rt);
    this.u = { uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uCl: { value: new THREE.Color() }, uCs: { value: new THREE.Color() }, uCover: { value: .5 } };
    const vs = 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }';
    this.bakeScene = new THREE.Scene();
    this.bakeScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, toneMapped: false, uniforms: { ...this.u, ...pick(U, ['uFogCol', 'uFogSun', 'uSun', 'uFogD', 'uFogH']) }, vertexShader: vs, fragmentShader: 'varying vec3 vD;' + GLSL_NOISE + SKY + 'void main(){ gl_FragColor = vec4( skyCol( normalize( vD ) ), 1. ); }' })));
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, uniforms: { uSky: { value: this.rt.texture }, uDisc: { value: new THREE.Color() }, ...pick(U, ['uSun', 'uTherm', 'uNight', 'uTime']) },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( position, 1. ); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform samplerCube uSky; uniform vec3 uSun, uDisc; uniform float uNight, uTime; ${GLSL_NOISE} ${THERM_GLSL}
      void main(){ vec3 d = normalize( vD ); vec3 c = textureCube( uSky, vec3( - d.x, d.yz ) ).rgb; float s = dot( d, uSun );
        c += uDisc * ( smoothstep( .99988, .99996, s ) * 14. + .35 * pow( max( s, 0. ), 900. ) );
        if ( uNight > .5 && d.y > 0. ) { vec2 g = d.xz / ( 1. + d.y ) * 140.; vec2 id = floor( g ); float h = h21( id ); vec2 o = vec2( h21( id + 3.1 ), h21( id + 7.7 ) ) * .7 + .15; float st = step( .965, h ) * smoothstep( .16, .0, length( fract( g ) - o ) ) * ( .5 + h21( id + 1.3 ) ); c += st * .55 * smoothstep( .1, .0, max( c.r, c.b ) - .05 ); }
        gl_FragColor = vec4( c, 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if ( uTherm > .5 ) gl_FragColor.rgb = ironbow( .05 + .1 * ( 1. - d.y ) );
      }` }));
    this.dome.frustumCulled = false; this.dome.renderOrder = 10; scene.add(this.dome);
    this.pm = new THREE.PMREMGenerator(renderer);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1); scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.near = new THREE.DirectionalLight(0xffffff, 0);
    for (const l of [this.sun, this.near]) { l.castShadow = true; scene.add(l, l.target); }
    this.sun.shadow.autoUpdate = false;
  }
  set(time, fogBase, R, mapSize, nearSize) {
    const t = TIMES[time], c = (u, v) => u.value.setRGB(...v); this.t = t;
    const el = t.el * Math.PI / 180, az = t.az * Math.PI / 180;
    U.uSun.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    c(this.u.uZen, t.zen); c(this.u.uHor, t.hor); c(this.u.uGlow, t.glow); c(this.u.uCl, t.cloud); c(this.u.uCs, t.cshade); this.u.uCover.value = t.cover;
    U.uFogCol.value.setRGB(...t.hor).multiplyScalar(.97); U.uFogSun.value.setRGB(...t.glow); U.uFogD.value = fogBase * t.fog; U.uNight.value = t.night; U.uCloudAmt.value = t.cshadow;
    this.dome.material.uniforms.uDisc.value.setRGB(...t.sun).multiplyScalar(time === 'night' ? .25 : 1);
    this.cc.update(this.r, this.bakeScene);
    if (this.env) this.env.dispose(); this.env = this.pm.fromCubemap(this.rt.texture); this.scene.environment = this.env.texture; this.scene.environmentIntensity = t.env;
    this.hemi.color.setRGB(...t.sky); this.hemi.groundColor.setRGB(...t.ground); this.hemi.intensity = t.hemi * 3.1;
    this.sun.color.setRGB(...t.sun); this.sun.intensity = t.sunI; this.near.intensity = 0; this.r.toneMappingExposure = t.exp;
    const s = this.sun.shadow; s.mapSize.set(mapSize, mapSize); if (s.map) { s.map.depthTexture?.dispose(); s.map.dispose(); s.map = null; }
    this.sun.position.copy(U.uSun.value).multiplyScalar(2200); this.sun.target.position.set(0, 0, 0);
    Object.assign(s.camera, { left: -R, right: R, top: R, bottom: -R, near: 900, far: 3600 }); s.camera.updateProjectionMatrix(); s.bias = -.0006; s.normalBias = R / mapSize * 2.2; s.radius = 1.6; s.needsUpdate = true;
    const n = this.near.shadow; n.mapSize.set(nearSize, nearSize); n.bias = -.0008; n.radius = 1.6;
    if (n.map) { n.map.depthTexture?.dispose(); n.map.dispose(); n.map = null; }
  }
  follow(p, size, agl) { // keep the sharp map tight around the aircraft and the point where its shadow lands
    const s = U.uSun.value, n = this.near.shadow, R = Math.max(size * 2.2, 1.2), L = Math.min(260, (agl + size * 2) / Math.max(.12, s.y)) + 20;
    this.near.position.set(p.x + s.x * 30, p.y + s.y * 30, p.z + s.z * 30); this.near.target.position.set(p.x, p.y, p.z);
    if (this._R !== R) { this._R = R; Object.assign(n.camera, { left: -R, right: R, top: R, bottom: -R }); n.normalBias = R * 2 / n.mapSize.x * 2; }
    n.camera.near = 30 - R * 1.6; n.camera.far = 30 + L; n.camera.updateProjectionMatrix();
  }
}
const pick = (o, k) => Object.fromEntries(k.map(x => [x, o[x]]));

// ---------- canvas textures ----------
export function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }

// Facades, roofs, roads: one texture array, so a whole city block is one draw call. Alpha marks glass.
export const L = { plaster: 0, concrete: 1, resA: 2, resB: 3, office: 4, glass: 5, shop: 6, asphalt: 7, road: 8, pave: 9, roof: 10, tile: 11, metal: 12, wood: 13, solar: 14, cross: 15, stone: 16, hay: 17 };
export function solidTextures(S, aniso) {
  const layers = Object.keys(L).length, data = new Uint8Array(S * S * 4 * layers), k = S / 1024; const R = rng(42);
  const rr = (a, b) => a + R() * (b - a);
  const speck = (g, n, a, lo, hi, s = 3) => { for (let i = 0; i < n; i++) { const v = rr(lo, hi) | 0; g.fillStyle = `rgba(${v},${v},${v},${a})`; const q = rr(.6, s); g.fillRect(rr(0, 1024), rr(0, 1024), q, q); } };
  const stain = (g, n, a) => { for (let i = 0; i < n; i++) { const x = rr(0, 1024), y = rr(0, 1024), r = rr(40, 220), v = R() < .6 ? 60 : 255, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${v},${v - 8},${v - 18},${a})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) if (x + ox + r > 0 && x + ox - r < 1024 && y + oy + r > 0 && y + oy - r < 1024) { g.save(); g.translate(ox, oy); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); } } };
  const fill = (g, c) => { g.fillStyle = c; g.fillRect(0, 0, 1024, 1024); };
  const win = (g, m, x, y, w, h, o = {}) => { // recessed window with frame, blind, curtain; m = glass mask
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x - 5, y - 5, w + 10, h + 8); g.fillStyle = o.frame || '#d9d7d0'; g.fillRect(x, y, w, h);
    const f = o.f || 6, top = g.createLinearGradient(0, y, 0, y + h); top.addColorStop(0, '#1b242b'); top.addColorStop(1, '#3d4c55'); const n = o.panes || 2, pw = (w - f * (n + 1)) / n;
    for (let i = 0; i < n; i++) { const px = x + f + i * (pw + f); g.fillStyle = top; g.fillRect(px, y + f, pw, h - 2 * f); m.fillStyle = '#fff'; m.fillRect(px, y + f, pw, h - 2 * f);
      if (R() < .5) { g.fillStyle = `rgba(${rr(170, 225) | 0},${rr(165, 210) | 0},${rr(150, 190) | 0},.5)`; const cw = pw * rr(.15, .5); g.fillRect(R() < .5 ? px : px + pw - cw, y + f, cw, h - 2 * f); } }
    const bl = R(); if (o.blind !== false && bl < .55) { const bh = (h - 2 * f) * rr(.15, .85); g.fillStyle = '#cfccc2'; g.fillRect(x + f, y + f, w - 2 * f, bh); m.fillStyle = '#000'; m.fillRect(x + f, y + f, w - 2 * f, bh); g.fillStyle = 'rgba(0,0,0,.18)'; for (let yy = y + f; yy < y + f + bh; yy += 7) g.fillRect(x + f, yy, w - 2 * f, 2); }
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(x, y, w, 7); g.fillRect(x, y, 5, h); g.fillStyle = '#e6e2d8'; g.fillRect(x - 8, y + h, w + 16, 8); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x - 8, y + h + 8, w + 16, 7);
  };
  const D = {
    plaster: g => { fill(g, '#eeeae2'); stain(g, 30, .05); speck(g, 9000, .05, 0, 255); },
    concrete: g => { fill(g, '#b9b6af'); stain(g, 40, .09); speck(g, 14000, .09, 0, 255); g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 3; for (let i = 0; i < 1024; i += 256) { g.strokeRect(-5, i, 1034, 256); } for (let x = 128; x < 1024; x += 256) for (let y = 64; y < 1024; y += 128) { g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } },
    resA: (g, m) => { fill(g, '#efeae0'); stain(g, 26, .05); speck(g, 9000, .05, 0, 255); for (let r = 0; r < 4; r++) { g.fillStyle = 'rgba(90,80,65,.16)'; g.fillRect(0, r * 256 + 248, 1024, 6); for (let c = 0; c < 4; c++) { const x = c * 256, y = r * 256; if ((c + r) % 4 === 1) { win(g, m, x + 86, y + 76, 84, 96, { panes: 1 }); g.fillStyle = '#f4f4f1'; g.fillRect(x + 186, y + 148, 52, 40); g.fillStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.arc(x + 204, y + 168, 14, 0, 7); g.fill(); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 186, y + 188, 52, 6); } else win(g, m, x + 46, y + 62, 164, 130, { panes: 2 }); } } for (let i = 0; i < 26; i++) { const x = rr(0, 1024); g.fillStyle = `rgba(70,60,45,${rr(.02, .07)})`; g.fillRect(x, rr(0, 800), rr(2, 8), rr(60, 300)); } },
    resB: (g, m) => { fill(g, '#dccfb6'); for (let y = 0; y < 1024; y += 32) for (let x = (y / 32 % 2) * 32 - 32; x < 1024; x += 64) { const v = rr(-16, 14); g.fillStyle = `rgb(${220 + v | 0},${206 + v | 0},${180 + v | 0})`; g.fillRect(x + 1, y + 1, 62, 30); } stain(g, 20, .05); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const x = c * 256, y = r * 256; win(g, m, x + 74, y + 54, 108, 150, { panes: 2, frame: R() < .5 ? '#6f7f78' : '#efe9dc' }); } },
    office: (g, m) => { fill(g, '#c9ccce'); stain(g, 20, .04); for (let r = 0; r < 4; r++) { const y = r * 256 + 74; g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(0, y - 6, 1024, 150); for (let c = 0; c < 8; c++) { const x = c * 128, gr = g.createLinearGradient(0, y, 0, y + 140); const t = rr(0, 22); gr.addColorStop(0, `rgb(${26 + t | 0},${40 + t | 0},${52 + t | 0})`); gr.addColorStop(1, `rgb(${66 + t | 0},${88 + t | 0},${102 + t | 0})`); g.fillStyle = gr; g.fillRect(x + 4, y, 120, 140); m.fillStyle = '#fff'; m.fillRect(x + 4, y, 120, 140); if (R() < .35) { const bh = rr(20, 100); g.fillStyle = 'rgba(214,214,206,.75)'; g.fillRect(x + 6, y, 116, bh); m.fillStyle = '#555'; m.fillRect(x + 6, y, 116, bh); } g.fillStyle = '#8d9397'; g.fillRect(x - 3, y, 7, 140); } g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, y, 1024, 8); g.fillStyle = 'rgba(0,0,0,.15)'; g.fillRect(0, y + 146, 1024, 10); } },
    glass: (g, m) => { fill(g, '#33424c'); m.fillStyle = '#fff'; m.fillRect(0, 0, 1024, 1024); for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) { const t = rr(-10, 14), x = c * 128, y = r * 256; g.fillStyle = `rgb(${44 + t | 0},${62 + t | 0},${74 + t | 0})`; g.fillRect(x, y, 128, 196); g.fillStyle = `rgb(${34 + t | 0},${46 + t | 0},${54 + t | 0})`; g.fillRect(x, y + 196, 128, 60); } g.fillStyle = '#9aa3a8'; m.fillStyle = '#222'; for (let c = 0; c < 8; c++) { g.fillRect(c * 128 - 3, 0, 7, 1024); m.fillRect(c * 128 - 3, 0, 7, 1024); } for (let r = 0; r < 4; r++) for (const q of [0, 196]) { g.fillRect(0, r * 256 + q - 2, 1024, 5); m.fillRect(0, r * 256 + q - 2, 1024, 5); } },
    shop: (g, m) => { fill(g, '#8f8a83'); stain(g, 20, .06); const cs = ['#a33a2c', '#2f5d7c', '#d8a23a', '#3d6b4f', '#e9e4da', '#55443a', '#7a2f4a', '#f0efe9']; for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) { const x = c * 256, y = r * 512; g.fillStyle = cs[r * 4 + c]; g.fillRect(x + 10, y + 50, 236, 82); g.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0, px = x + 40; i < 7; i++) { const w = rr(10, 24); g.fillRect(px, y + 76, w, 30); px += w + 7; } const gr = g.createLinearGradient(0, y + 150, 0, y + 490); gr.addColorStop(0, '#1e2428'); gr.addColorStop(1, '#566066'); g.fillStyle = gr; g.fillRect(x + 14, y + 150, 228, 346); m.fillStyle = '#ddd'; m.fillRect(x + 14, y + 150, 228, 346); g.fillStyle = '#35393b'; g.fillRect(x + 152, y + 150, 7, 346); for (let i = 0; i < 6; i++) { g.fillStyle = `hsla(${rr(0, 360) | 0},35%,55%,.55)`; g.fillRect(x + rr(22, 120), y + rr(300, 430), rr(12, 30), rr(30, 60)); } g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(x + 10, y + 132, 236, 20); } },
    asphalt: g => { fill(g, '#55565a'); stain(g, 40, .08); speck(g, 40000, .13, 0, 255, 3); g.strokeStyle = 'rgba(20,20,22,.35)'; g.lineWidth = 2; for (let i = 0; i < 7; i++) { g.beginPath(); let x = rr(0, 1024), y = rr(0, 1024); g.moveTo(x, y); for (let j = 0; j < 9; j++) { x += rr(-60, 60); y += rr(-20, 70); g.lineTo(x, y); } g.stroke(); } },
    road: g => { D.asphalt(g); for (const x of [.17, .33, .67, .83]) { const gr = g.createLinearGradient(x * 1024 - 50, 0, x * 1024 + 50, 0); gr.addColorStop(0, 'rgba(20,20,22,0)'); gr.addColorStop(.5, 'rgba(20,20,22,.20)'); gr.addColorStop(1, 'rgba(20,20,22,0)'); g.fillStyle = gr; g.fillRect(x * 1024 - 50, 0, 100, 1024); } g.fillStyle = '#e2dfd6'; g.fillRect(498, 0, 9, 1024); g.fillRect(517, 0, 9, 1024); for (const x of [262, 754]) for (const y of [90, 602]) g.fillRect(x, y, 9, 250); g.fillStyle = 'rgba(85,86,90,.35)'; for (let i = 0; i < 260; i++) g.fillRect(rr(250, 770), rr(0, 1024), rr(2, 7), rr(2, 9)); },
    pave: g => { fill(g, '#a9a49b'); for (let y = 0; y < 1024; y += 64) for (let x = (y / 64 % 2) * 64; x < 1088; x += 128) { const v = rr(-14, 12); g.fillStyle = `rgb(${176 + v | 0},${170 + v | 0},${160 + v | 0})`; g.fillRect(x - 62, y + 2, 124, 60); } stain(g, 30, .08); speck(g, 9000, .08, 0, 255); },
    roof: g => { fill(g, '#cfccc4'); stain(g, 60, .11); speck(g, 20000, .08, 0, 255); g.strokeStyle = 'rgba(0,0,0,.13)'; g.lineWidth = 4; for (let i = 0; i < 1024; i += 205) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.stroke(); } },
    tile: g => { fill(g, '#8d4630'); for (let y = 0; y < 1024; y += 64) for (let x = 0; x < 1024; x += 64) { const v = rr(-18, 18), gr = g.createLinearGradient(x, 0, x + 64, 0); gr.addColorStop(0, `rgb(${110 + v | 0},${52 + v * .5 | 0},${34 + v * .4 | 0})`); gr.addColorStop(.45, `rgb(${196 + v | 0},${104 + v * .6 | 0},${72 + v * .4 | 0})`); gr.addColorStop(1, `rgb(${104 + v | 0},${48 + v * .5 | 0},${32 + v * .4 | 0})`); g.fillStyle = gr; g.fillRect(x, y, 64, 64); g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(x, y + 56, 64, 8); } stain(g, 20, .06); },
    metal: g => { for (let x = 0; x < 1024; x += 32) { const gr = g.createLinearGradient(x, 0, x + 32, 0); gr.addColorStop(0, '#a9adae'); gr.addColorStop(.5, '#dadddd'); gr.addColorStop(1, '#a2a6a8'); g.fillStyle = gr; g.fillRect(x, 0, 32, 1024); } stain(g, 30, .07); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(120,70,35,${rr(.03, .14)})`; g.fillRect(rr(0, 1024), rr(0, 900), rr(3, 12), rr(40, 200)); } },
    wood: g => { for (let x = 0; x < 1024; x += 64) { const v = rr(-16, 16); g.fillStyle = `rgb(${134 + v | 0},${103 + v | 0},${74 + v | 0})`; g.fillRect(x, 0, 64, 1024); for (let i = 0; i < 12; i++) { g.fillStyle = `rgba(50,32,18,${rr(.05, .2)})`; g.fillRect(x + rr(0, 62), rr(-200, 900), rr(1, 3), rr(150, 700)); } g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x, 0, 3, 1024); } },
    solar: (g, m) => { fill(g, '#15203a'); m.fillStyle = '#bbb'; m.fillRect(0, 0, 1024, 1024); g.strokeStyle = 'rgba(150,170,200,.35)'; g.lineWidth = 3; for (let i = 0; i <= 1024; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.moveTo(0, i); g.lineTo(1024, i); g.stroke(); } g.strokeStyle = '#cfd4d8'; g.lineWidth = 26; g.strokeRect(0, 0, 1024, 1024); },
    cross: g => { D.asphalt(g); g.fillStyle = '#e4e1d8'; for (let x = 32; x < 1024; x += 128) g.fillRect(x, 190, 66, 560); g.fillStyle = 'rgba(85,86,90,.4)'; for (let i = 0; i < 400; i++) g.fillRect(rr(0, 1024), rr(190, 750), rr(2, 8), rr(2, 10)); g.fillStyle = '#e4e1d8'; g.fillRect(0, 870, 490, 46); },
    stone: g => { fill(g, '#8d857a'); for (let i = 0; i < 260; i++) { const v = rr(-26, 26), x = rr(0, 1024), y = rr(0, 1024), w = rr(40, 130), h = rr(26, 70); g.fillStyle = `rgb(${158 + v | 0},${149 + v | 0},${136 + v | 0})`; g.strokeStyle = 'rgba(40,34,28,.6)'; g.lineWidth = 5; g.beginPath(); g.ellipse(x, y, w / 2, h / 2, rr(-.2, .2), 0, 7); g.fill(); g.stroke(); } speck(g, 9000, .08, 0, 255); },
    hay: g => { fill(g, '#b8964f'); for (let i = 0; i < 9000; i++) { const v = rr(-45, 45); g.strokeStyle = `rgba(${196 + v | 0},${160 + v | 0},${92 + v | 0},.8)`; g.lineWidth = rr(1, 4); const x = rr(0, 1024), y = rr(0, 1024); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-70, 70), y + rr(-16, 16)); g.stroke(); } }
  };
  const [c, g] = canvas(S), [mc, m] = canvas(S);
  for (const n in L) {
    g.setTransform(k, 0, 0, k, 0, 0); m.setTransform(k, 0, 0, k, 0, 0); m.fillStyle = '#000'; m.fillRect(0, 0, 1024, 1024); D[n](g, m);
    const a = g.getImageData(0, 0, S, S).data, b = m.getImageData(0, 0, S, S).data, off = L[n] * S * S * 4;
    for (let y = 0; y < S; y++) { const so = (S - 1 - y) * S * 4, d = off + y * S * 4; for (let i = 0; i < S * 4; i += 4) { data[d + i] = a[so + i]; data[d + i + 1] = a[so + i + 1]; data[d + i + 2] = a[so + i + 2]; data[d + i + 3] = b[so + i]; } }
  }
  const t = new THREE.DataArrayTexture(data, S, S, layers); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}
export function solidMaterial(tex) {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9, metalness: 0 }), {
    key: 'solid', uniforms: { uArr: { value: tex } },
    vPars: 'attribute vec2 ls; attribute vec2 tuv; varying vec2 vT; flat varying vec2 vLS;', vBegin: 'vT = tuv; vLS = ls;',
    fPars: 'precision highp sampler2DArray; uniform sampler2DArray uArr; varying vec2 vT; flat varying vec2 vLS; float gls;',
    fMap: 'vec4 tx = texture( uArr, vec3( vT, vLS.x ) ); gls = tx.a; diffuseColor.rgb *= tx.rgb;',
    fColor: 'if ( gls > .5 ) diffuseColor.rgb = mix( diffuseColor.rgb, tx.rgb, .7 );',
    fRough: 'roughnessFactor = mix( vLS.x > 11.5 && vLS.x < 12.5 ? .5 : .92, .07, gls ); metalnessFactor = gls * ( vLS.x > 3.5 ? .62 : .35 );',
    fEmis: `if ( uNight > .1 && gls > .2 && vLS.x > 1.5 && vLS.x < 6.5 ) { vec2 cid = floor( vT * ( vLS.x > 3.5 && vLS.x < 5.5 ? vec2( 8., 4. ) : vec2( 4. ) ) ); float hh = fract( sin( dot( cid + vLS.y * 91.7, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
      float on = step( vLS.x > 5.5 ? .3 : vLS.x > 4.5 ? .80 : vLS.x > 3.5 ? .7 : .66, hh ); totalEmissiveRadiance += on * gls * uNight * mix( vec3( 1., .62, .28 ), vec3( .8, .9, 1. ), step( .5, fract( hh * 17. ) ) * .8 ) * ( .35 + .65 * fract( hh * 7. ) ) * ( vLS.x > 3.5 && vLS.x < 5.5 ? .32 : .8 ) * ( .55 + .6 * fract( vT.y * 4. ) ); }`,
    heat: '( .26 + .16 * gls )'
  });
}
