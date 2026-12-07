// src/ocean.js — Gerstner ocean: camera-centred polar grid, analytic normals, depth-tinted colour,
// shoreline foam from the baked heightmap, sun/moon glint, sky reflection.
import * as THREE from 'three';
import { WORLD, PALETTE } from './config.js';
import { wavesGLSL } from './waves.js';
import { HM_SIZE, HM_HALF, HM_STEP, bakeHeightmap } from './heightmap.js';
import { shoreAtten } from './waves.js';

const SKY_CHUNK = `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunGlow;
vec3 skyGradient(vec3 d) {
  float y = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uZenith, uHorizon, pow(1.0 - y, 3.2));
  float sd = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(sd, 8.0) * 0.16 + pow(sd, 64.0) * 0.32) * uSunGlow;
  c = mix(c, uHorizon * 0.82, smoothstep(0.0, -0.3, d.y));
  return c;
}
`;

const VERT = `
uniform float uTime;
uniform vec2 uCenter;
uniform sampler2D uHeightMap;
uniform float uHmHalf;
uniform float uSwell;
varying vec2 vBase;
varying vec3 vWorld;
varying float vAtt;
varying float vWaveH;
${wavesGLSL()}
void main() {
  vec2 base = position.xz + uCenter;
  vec2 huv = base / (2.0 * uHmHalf) + 0.5;
  float h = texture2D(uHeightMap, clamp(huv, 0.0, 1.0)).r;
  float depth = max(-h, 0.0);
  float att = (0.22 + 0.78 * smoothstep(0.4, 7.0, depth)) * uSwell;
  float dist = length(vec3(base.x, 0.0, base.y) - cameraPosition);
  vec3 d = waveDisp(base, att, dist);
  vec3 wp = vec3(base.x + d.x, d.y, base.y + d.z);
  vBase = base;
  vWorld = wp;
  vAtt = att;
  vWaveH = d.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const FRAG = `
uniform float uTime;
uniform sampler2D uHeightMap;
uniform float uHmHalf;
uniform sampler2D uNoise;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uFoamCol;
uniform vec3 uAmbient;
uniform vec3 uLight;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uSwell;
varying vec2 vBase;
varying vec3 vWorld;
varying float vAtt;
varying float vWaveH;
${SKY_CHUNK}
${wavesGLSL()}
#include <packing>
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowOn;
// the boat, so the water can react to it analytically: x, z, speed
uniform vec3 uHull;
uniform vec2 uHullFwd;
uniform vec2 uHullSize;
uniform float uHullHeight;
uniform vec3 uHullCol;
uniform float uHullOn;
uniform vec4 uDbg;
uniform float uFoamOff;
uniform float uView;
uniform vec4 uTune; // x = mid-noise share in the mirror normal, y = sky contrast in the mirror, z = glint normal mix
// signed distance in metres from a water point to the hull outline (box with a tapered bow)
float hullSD(vec2 p) {
  vec2 d = p - uHull.xy;
  float f = dot(d, uHullFwd);
  float l = dot(d, vec2(uHullFwd.y, -uHullFwd.x));
  float taper = 1.0 - 0.72 * smoothstep(0.1, 1.0, f / uHullSize.y);
  float dl = abs(l) - uHullSize.x * taper;
  float df = abs(f) - uHullSize.y;
  return length(max(vec2(dl, df), 0.0)) + min(max(dl, df), 0.0);
}
// ray vs axis-aligned box; returns the entry distance, or -1 when the ray misses
float boxEntry(vec3 o, vec3 inv, vec3 b0, vec3 b1) {
  vec3 t0 = (b0 - o) * inv;
  vec3 t1 = (b1 - o) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z);
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  return (tf >= max(tn, 0.0)) ? tn : -1.0;
}
// the sun shadow map is RGBA-packed depth (three r170, non-VSM), same encoding as three's own getShadow()
float sunShadow(vec3 wp) {
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc = uShadowMatrix * vec4(wp, 1.0);
  sc.xyz /= sc.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  // 3x3 taps one and a half texels apart: at ~0.15 m per texel a 4-tap kernel shows the map blocks as stair-steps
  vec2 ts = 2.5 / vec2(textureSize(uShadowMap, 0));
  float lit = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      lit += step(sc.z - 0.00012, unpackRGBAToDepth(texture2D(uShadowMap, sc.xy + vec2(float(i), float(j)) * ts)));
    }
  }
  return lit / 9.0;
}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec2 nzs(vec2 p) { return texture2D(uNoise, p).rg - 0.5; }
void main() {
  float dist = length(cameraPosition - vWorld);
  vec3 V = normalize(cameraPosition - vWorld);

  float h = texture2D(uHeightMap, clamp(vBase / (2.0 * uHmHalf) + 0.5, 0.0, 1.0)).r;
  float depth = max(-h, 0.0);

  vec3 N = waveNormal(vBase, vAtt, dist);
  vec3 Na = N; // analytic Gerstner normal, kept for whitecaps so ripples do not turn into foam speckle
  // each layer samples the noise twice at different rotations and scales: one axis-aligned lookup shows
  // the 256 px tile as a square grid as soon as the camera pulls back
  // large-scale patchiness: a few incommensurate analytic swells, so nothing repeats inside the visible range
  vec2 lo = vec2(0.0);
  lo += vec2(cos(dot(vBase, vec2(0.0713, 0.0231)) + uTime * 0.19), cos(dot(vBase, vec2(0.0197, 0.0811)) - uTime * 0.16)) * 0.42;
  lo += vec2(cos(dot(vBase, vec2(-0.1183, 0.0617)) + uTime * 0.27), cos(dot(vBase, vec2(0.0533, -0.1091)) + uTime * 0.23)) * 0.30;
  lo += vec2(cos(dot(vBase, vec2(0.1811, 0.1423)) - uTime * 0.31), cos(dot(vBase, vec2(-0.1571, 0.1723)) + uTime * 0.37)) * 0.18;
  float loK = 1.0 - smoothstep(250.0, 1600.0, dist);
  // fine ripples: the noise tile stays small (largest blob ~2 m) and is sampled twice at unrelated rotations and
  // scales, so the 256 px texture never shows up as a grid
  vec2 n1 = nzs(rot(vBase, 0.61) * 0.113 + vec2(uTime * 0.012, uTime * 0.008))
          + nzs(rot(vBase, -0.93) * 0.171 + vec2(-uTime * 0.009, uTime * 0.011));
  vec2 n2 = nzs(rot(vBase, 1.27) * 0.331 - vec2(uTime * 0.021, -uTime * 0.016))
          + nzs(rot(vBase, 2.13) * 0.417 + vec2(uTime * 0.017, uTime * 0.013));
  vec2 n3 = nzs(rot(vBase, 0.34) * 1.13 + vec2(-uTime * 0.03, uTime * 0.026)) + nzs(rot(vBase, -1.87) * 0.73 + vec2(uTime * 0.022, -uTime * 0.018));
  float detail = 1.0 - smoothstep(90.0, 700.0, dist);
  float nearK = 1.0 - smoothstep(12.0, 70.0, dist);
  vec2 dnLo = lo * 0.5 * loK;
  vec2 dnMid = (n1 * 0.5 + n2 * 0.42) * detail;
  vec2 dnFine = n3 * 0.32 * nearK;
  vec2 dn = dnLo + dnMid + dnFine;
  N = normalize(N + vec3(dn.x, 0.0, dn.y));
  // The sky mirror and the fresnel term use a normal WITHOUT the 2-9 m noise layer: that layer swung the reflected
  // ray between the bright horizon and the dark zenith and painted the bay in big soft bright patches. Swell plus
  // fine ripple keep the surface reading as water; uTune.x dials the mid layer back in if it ever looks too flat.
  // The 50-90 m analytic swell is left out of the mirror normal on purpose: its smooth fresnel swings turned
  // the whole bay into one or two huge soft bright blobs. The Gerstner normal already carries the crest-aligned
  // swell, so the mirror still varies at wave scale instead of at blob scale.
  vec2 dnR = dnMid * uTune.x + dnFine;
  vec3 Nrefl = normalize(Na + vec3(dnR.x, 0.0, dnR.y));

  // ---- the boat in the water ----
  float sd = uHullOn > 0.5 ? hullSD(vBase) : 1e3;
  float sdC = max(sd, 0.0);
  vec2 hd = vBase - uHull.xy;
  float hl = max(length(hd), 0.001);
  vec2 toCam = cameraPosition.xz - vBase;
  float camDist = max(length(toCam), 0.5);
  // concentric ripples running off the hull: without them the water reads as a texture the boat is pasted on
  float ripK = exp(-sdC / 2.6) * (0.24 + 0.22 * min(uHull.z / 6.0, 1.0));
  float rip = sin(sdC * 7.0 - uTime * 2.2) * ripK;
  // fresnel is needed by the mirror image below, so it has to be known before the hull terms
  float ndv = max(dot(Nrefl, V), 0.0);
  float fres = 0.02 + 0.7 * pow(1.0 - ndv, 5.0);
  N = normalize(N + vec3(hd.x / hl, 0.0, hd.y / hl) * rip);
  // the hull blocks the sky right next to it: contact occlusion
  // wide enough to reach past the foam band: a 0.45 m falloff was completely hidden under it
  float ao = 1.0 - 0.72 * exp(-sdC / 0.85);
  // mirror image: a point sees the hull when it lies between the eye and the hull, within height/tan(elevation)
  // the mirror image of a point H above the water, seen from height h at distance D, ends D*H/(h+H) short of the hull







  // mirror image: trace the reflected ray against the hull boxes, so the reflection carries the boat silhouette
  // (red slab, white wheelhouse, dark roof, stack) instead of one uniform red-brown smear. A calmer normal is
  // used for this ray: the full ripple field shatters the silhouette into noise.
  vec2 rperp = vec2(uHullFwd.y, -uHullFwd.x);
  vec3 ro = vec3(dot(hd, rperp), vWorld.y, dot(hd, uHullFwd));
  vec3 Nr = normalize(mix(vec3(0.0, 1.0, 0.0), Nrefl, 0.5));
  vec3 Rw = reflect(-V, Nr);
  Rw.y = abs(Rw.y) + 0.02;
  vec3 rd = vec3(dot(Rw.xz, rperp), Rw.y, dot(Rw.xz, uHullFwd));
  vec3 rinv = 1.0 / (rd + step(abs(rd), vec3(1e-4)) * 1e-4);
  vec3 rcol = vec3(0.0);
  float rA = 0.0;
  if (uHullOn > 0.5 && sdC < 60.0) {
    float tb = 1e9;
    float tH = boxEntry(ro, rinv, vec3(-1.62, 0.0, -4.6), vec3(1.62, 1.6, 4.6));
    if (tH >= 0.0 && tH < tb) {
      vec3 ph = ro + rd * tH;
      if (abs(ph.x) <= 1.62 * (1.0 - 0.72 * smoothstep(0.1, 1.0, ph.z / 4.6))) { tb = tH; rcol = uHullCol; rA = 1.0; }
    }
    float tC = boxEntry(ro, rinv, vec3(-1.15, 1.1, -1.56), vec3(1.15, 3.1, 1.9));
    if (tC >= 0.0 && tC < tb) { tb = tC; rcol = vec3(0.78, 0.76, 0.72); rA = 1.0; }
    float tR = boxEntry(ro, rinv, vec3(-1.05, 3.03, -1.56), vec3(1.05, 3.53, 1.67));
    if (tR >= 0.0 && tR < tb) { tb = tR; rcol = vec3(0.10, 0.10, 0.11); rA = 1.0; }
    float tF = boxEntry(ro, rinv, vec3(-0.28, 1.1, -0.82), vec3(0.28, 1.92, -0.62));
    if (tF >= 0.0 && tF < tb) { tb = tF; rcol = vec3(0.85, 0.45, 0.20); rA = 1.0; }
  }
  // break the mirror into horizontal streaks, otherwise a clean geometric image reads as a flat haze patch
  float rStreak = 0.45 + 0.55 * smoothstep(0.30, 0.70, texture2D(uNoise, vec2(vBase.x * 0.31 + vBase.y * 0.17, vBase.y * 0.53 - vBase.x * 0.11) + vec2(uTime * 0.02, 0.0)).g);
  float reflA = rA * (0.52 + 0.30 * (1.0 - ndv)) * rStreak * uDbg.z;
  // nearest water mirrors the black bottom, further out the red topsides, then the white wheelhouse



  // foam where the hull breaks the surface: a thin solid line at the waterline, torn lace just outside it.
  // The noise feature size has to match the band width (0.3 m): a finer tile averages to one constant inside
  // the band and the whole band turns solid white, which is exactly what the previous version did.
  float hfW = 0.22 + 0.55 * min(uHull.z / 6.0, 1.0);
  float hf = exp(-sdC / hfW);
  vec2 hp = vBase * 0.34 + vec2(uTime * 0.03, -uTime * 0.02);
  float hn = texture2D(uNoise, hp).r;
  float hn2 = texture2D(uNoise, hp * 2.3 + vec2(0.37, 0.11)).g;
  float hLine = smoothstep(0.55, 0.95, hf);
  float hLace = (1.0 - smoothstep(0.02, 0.07, abs(hn - 0.5))) * smoothstep(0.10, 0.40, hf);
  float hCells = smoothstep(0.62, 0.70, hn2) * smoothstep(0.18, 0.50, hf);
  float hullFoam = max(hLine, max(hLace, hCells * 0.7)) * (0.55 + 0.45 * hn2);

  float sh = sunShadow(vWorld);
  // body colour: shallow sand shows through, deep water goes grey-green
  float dT = 1.0 - exp(-depth * 0.2);
  // shadowed water keeps the skylight, so it only loses the sun share and shifts slightly cool
  vec3 body = mix(uShallow, uDeep, dT) * uAmbient * mix(vec3(0.50, 0.55, 0.62), vec3(1.0), sh) * ao;
  // direct sun share on the wave facets: without it the water never shows the light direction and reads overcast
  body += mix(uShallow, uDeep, dT) * uLight * 0.22 * max(dot(N, uSunDir), 0.0) * sh * ao;
  // troughs darker, crests lighter: the swell stays readable even where there is no sun glitter path
  body *= 1.0 + 0.16 * clamp(vWaveH / max(0.6 * uSwell, 0.001), -1.0, 1.0);
  float crest = smoothstep(0.05, 0.8, vWaveH / max(0.7 * uSwell, 0.001));
  body += uShallow * uAmbient * 0.3 * uDbg.x * crest * pow(max(dot(V, -uSunDir) * 0.5 + 0.5, 0.0), 2.0);

  // the sky mirror uses a calmer normal: at full ripple strength the 30-80 m swells swung the reflected ray between
  // horizon and zenith, which painted the bay in big soft light blobs that read as clouds lying on the water
  vec3 R = reflect(-V, Nrefl);
  R.y = abs(R.y) + 0.03;
  // the sky reflection is not blocked by the sun shadow, only by the hull standing next to it
  vec3 refl = mix(uHorizon, skyGradient(normalize(R)), uTune.y) * (0.6 + 0.4 * ao);

  vec3 col = mix(body, refl, fres);
  col = mix(col, rcol * uAmbient * 0.8, reflA);
  // the ripple rings also read as light and dark bands, otherwise a normal-only ripple is invisible without a glint
  col *= 1.0 + rip * 0.55;

  // glint
  // glint from a calmer normal with a tight lobe: with the full ripple field and a wide lobe, every noise bump
  // that happened to face the half vector lit up and the whole bay turned into soft grey-white flecks
  vec3 Ng = normalize(mix(vec3(0.0, 1.0, 0.0), N, uTune.z));
  vec3 Hh = normalize(uSunDir + V);
  float ndh = max(dot(Ng, Hh), 0.0);
  float path = pow(max(dot(reflect(-V, vec3(0.0, 1.0, 0.0)), uSunDir), 0.0), 8.0);
  float specNoise = 0.55 + 0.85 * texture2D(uNoise, rot(vBase, 0.41) * 1.7 + vec2(uTime * 0.05, -uTime * 0.04)).b;
  float spec = (pow(ndh, 240.0) * 1.9 + pow(ndh, 90.0) * 0.16 * path) * specNoise;
  col += uLight * spec * sh * (0.25 + 0.75 * ao);

  // foam: animated bands rolling up the beach + solid edge + whitecaps on steep crests
  float nz = texture2D(uNoise, vBase * 0.085 + vec2(uTime * 0.011, uTime * 0.006)).b;
  float nz2 = texture2D(uNoise, vBase * 0.21 - vec2(uTime * 0.017, 0.0)).b;
  float nz3 = texture2D(uNoise, vBase * 0.63 + vec2(uTime * 0.02, -uTime * 0.015)).b;
  float lace = smoothstep(0.34, 0.72, nz2 * 0.6 + nz3 * 0.4);
  float shore = 1.0 - smoothstep(0.0, 1.1 + 1.7 * nz, depth);
  // along-shore break-up: ~28 m patches so the rolling bands do not march up the beach as endless parallel stripes
  float shoreBreak = smoothstep(0.30, 0.72, texture2D(uNoise, vBase * 0.035 + vec2(0.0, uTime * 0.008)).r);
  float bands = 0.5 + 0.5 * sin(depth * (3.2 + 4.6 * nz) - uTime * 1.5 + nz * 9.0 + nz2 * 5.0);
  float foam = shore * smoothstep(0.55, 0.78, bands + shore * 0.42) * (0.35 + 0.65 * lace) * (0.35 + 0.65 * shoreBreak);
  float wl = 1.0 - smoothstep(0.0, 0.2, depth);
  foam = max(foam, max(wl * (0.82 + 0.18 * shoreBreak), (1.0 - smoothstep(0.0, 0.55 + 0.45 * nz2, depth)) * (0.55 + 0.45 * smoothstep(0.28, 0.58, nz3 * 0.5 + nz2 * 0.5)) * (0.6 + 0.4 * shoreBreak)));


  // whitecaps: only on the steepest crests of open water, as small torn streaks. The previous low-frequency
  // mask with a soft threshold covered the whole bay in big soft white clouds that read as a sticker.
  float wc = texture2D(uNoise, rot(vBase, 0.7) * 0.42 + vec2(uTime * 0.013, -uTime * 0.009)).g;
  float capMask = smoothstep(0.58, 0.72, wc);
  float capLace = smoothstep(0.45, 0.80, nz3 * 0.55 + nz2 * 0.45);
  float cap = smoothstep(0.62, 0.98, crest) * capMask * capLace * smoothstep(2.0, 6.0, depth) * (1.0 - smoothstep(120.0, 600.0, dist));
  foam = max(foam, cap * 0.6 * uDbg.y);
  foam = max(foam, hullFoam * 0.85 * uDbg.w);
  foam = clamp(foam, 0.0, 1.0);
  if (uFoamOff > 0.5) foam = 0.0;
  col = mix(col, uFoamCol * (uAmbient * 1.5 + uLight * 0.85) * mix(0.6, 1.0, sh) * (0.35 + 0.65 * ao), min(1.0, foam * 1.35));

  // shallow water stays see-through so the wet sand band reads through it instead of being washed out
  float alpha = mix(0.16, 0.985, 1.0 - exp(-depth * 0.55));
  alpha = max(alpha, fres * 0.9);
  alpha = mix(alpha, 1.0, foam);

  // far water dissolves into the sky horizon colour instead of ending on a hard line
  vec3 skyHz = mix(uHorizon, skyGradient(normalize(vec3(-V.x, 0.03, -V.z))), uTune.y);
  col = mix(col, skyHz, smoothstep(700.0, 4500.0, dist) * 0.88);
  float fogF = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
  col = mix(col, mix(uFogColor, skyHz, 0.7), fogF);

  if (uView > 0.5 && uView < 9.5) {
    float dv = 0.0;
    if (uView < 1.5) dv = clamp(vWaveH / 1.5 + 0.5, 0.0, 1.0);
    else if (uView < 2.5) dv = sh;
    else if (uView < 3.5) dv = fres;
    else if (uView < 4.5) dv = clamp(depth / 12.0, 0.0, 1.0);
    else if (uView < 5.5) dv = N.y * 0.5;
    else dv = ao;
    gl_FragColor = vec4(vec3(dv), 1.0);
    return;
  }
  if (uView > 9.5) {
    vec3 c = col;
    if (uView < 10.5) c = body;
    else if (uView < 11.5) c = refl;
    else if (uView < 12.5) c = uLight * spec * sh;
    else if (uView < 13.5) c = mix(body, refl, fres);
    else if (uView < 14.5) c = body * ao;
    else if (uView < 15.5) c = mix(body, refl, fres) + uLight * spec * sh;
    else if (uView < 16.5) c = rcol * reflA; // hull mirror only: white wheelhouse / dark roof / funnel must be readable here
    else c = vec3(rA, reflA, 0.0); // rA = ray hit, reflA = blend weight
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
    return;
  }
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function polarGrid(rings, segs, r0, rMax) {
  const pos = new Float32Array((rings + 1) * segs * 3);
  const idx = new Uint32Array(rings * segs * 6);
  let p = 0;
  for (let i = 0; i <= rings; i++) {
    const r = r0 * Math.pow(rMax / r0, i / rings);
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2 + (i % 2) * (Math.PI / segs);
      pos[p++] = Math.cos(a) * r; pos[p++] = 0; pos[p++] = Math.sin(a) * r;
    }
  }
  let q = 0;
  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * segs + s, b = i * segs + ((s + 1) % segs);
      const c = (i + 1) * segs + s, d = (i + 1) * segs + ((s + 1) % segs);
      idx[q++] = a; idx[q++] = b; idx[q++] = c;
      idx[q++] = b; idx[q++] = d; idx[q++] = c;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rMax * 1.2);
  return g;
}

export function createOcean(noiseTex) {
  const hm = bakeHeightmap();
  const half = new Uint16Array(HM_SIZE * HM_SIZE);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(hm[i]);
  const hmTex = new THREE.DataTexture(half, HM_SIZE, HM_SIZE, THREE.RedFormat, THREE.HalfFloatType);
  hmTex.minFilter = hmTex.magFilter = THREE.LinearFilter;
  hmTex.wrapS = hmTex.wrapT = THREE.ClampToEdgeWrapping;
  hmTex.needsUpdate = true;

  const uniforms = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector2() },
    uHeightMap: { value: hmTex },
    uHmHalf: { value: HM_HALF },
    uNoise: { value: noiseTex },
    uSwell: { value: 1 },
    uShallow: { value: new THREE.Color(PALETTE.seaShallow) },
    uDeep: { value: new THREE.Color(PALETTE.seaDeep) },
    uFoamCol: { value: new THREE.Color(PALETTE.foam) },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
    uLight: { value: new THREE.Color(1, 1, 1) },
    uFogColor: { value: new THREE.Color(PALETTE.seaMid) },
    uFogDensity: { value: 0.0004 },
    uZenith: { value: new THREE.Color('#4f7fb5') },
    uHorizon: { value: new THREE.Color('#b8cfd8') },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color('#ffffff') },
    uSunGlow: { value: 0.35 },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowOn: { value: 0 },
    uHull: { value: new THREE.Vector3(0, 0, 0) },
    uHullFwd: { value: new THREE.Vector2(0, 1) },
    // half beam, half length of the tug (BOAT.beam 3.6, BOAT.length 9.2) and its height above the waterline
    uHullSize: { value: new THREE.Vector2(1.62, 4.6) },
    uHullHeight: { value: 4.5 },
    uHullCol: { value: new THREE.Color(0x7a2420) },
    uHullOn: { value: 1 },
    uFoamOff: { value: 0 },
    uDbg: { value: new THREE.Vector4(1, 1, 1, 1) },
    uView: { value: 0 },
    uTune: { value: new THREE.Vector4(0.35, 0.75, 0.55, 0) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true,
  });
  const mesh = new THREE.Mesh(polarGrid(150, 200, 0.6, 9000), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = 'ocean';
  return { mesh, uniforms, shoreAtten };
}
