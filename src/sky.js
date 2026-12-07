// src/sky.js — day/night cycle: interpolated lighting presets (day / dusk / blue hour / night),
// sky dome with sun, moon, stars and clouds, plus the scene lights driven by the same state.
import * as THREE from 'three';

// hour, zenith, horizon, light colour, light intensity, hemi sky, hemi ground, hemi intensity,
// fog colour, fog density, stars, exposure, sun glow, window glow
const KEYS = [
  { h: 0.0, zenith: '#0a1224', horizon: '#1b2740', sun: '#9fb4e0', sunI: 0.42, hemiSky: '#2a3954', hemiGround: '#10141b', hemiI: 0.5, fog: '#141c2c', fogD: 0.00045, stars: 1.0, exposure: 1.05, glow: 0.15, win: 1.0 },
  { h: 5.3, zenith: '#1c2a4a', horizon: '#6b5a6e', sun: '#ffb38a', sunI: 0.5, hemiSky: '#4a5878', hemiGround: '#1d1f24', hemiI: 0.6, fog: '#4b4a5c', fogD: 0.0005, stars: 0.5, exposure: 1.0, glow: 0.5, win: 1.0 },
  { h: 6.6, zenith: '#4a6a9a', horizon: '#f0b48a', sun: '#ffc79a', sunI: 1.8, hemiSky: '#7f95b8', hemiGround: '#3a342c', hemiI: 0.55, fog: '#c9a58f', fogD: 0.00055, stars: 0.0, exposure: 0.92, glow: 0.9, win: 0.5 },
  { h: 9.0, zenith: '#4f7fb5', horizon: '#b8cfd8', sun: '#fff4e0', sunI: 3.2, hemiSky: '#a9c4de', hemiGround: '#6b6452', hemiI: 0.62, fog: '#a9c0c8', fogD: 0.00038, stars: 0.0, exposure: 0.84, glow: 0.35, win: 0.0 },
  { h: 13.0, zenith: '#4679b3', horizon: '#bcd3da', sun: '#fffaf0', sunI: 3.5, hemiSky: '#b0cade', hemiGround: '#706a58', hemiI: 0.65, fog: '#aec5cc', fogD: 0.00035, stars: 0.0, exposure: 0.82, glow: 0.3, win: 0.0 },
  { h: 16.3, zenith: '#4d78ad', horizon: '#d3cdb8', sun: '#ffe9c4', sunI: 3.0, hemiSky: '#a8bdd0', hemiGround: '#6e6450', hemiI: 0.6, fog: '#b9bfb8', fogD: 0.0004, stars: 0.0, exposure: 0.84, glow: 0.45, win: 0.0 },
  { h: 18.0, zenith: '#3c4f7c', horizon: '#f2a365', sun: '#ff9a52', sunI: 2.1, hemiSky: '#7d7fa0', hemiGround: '#4a3a30', hemiI: 0.75, fog: '#c98f6a', fogD: 0.00038, stars: 0.0, exposure: 0.92, glow: 1.0, win: 0.6 },
  { h: 19.3, zenith: '#18264a', horizon: '#3f5a86', sun: '#7f9ad0', sunI: 0.55, hemiSky: '#3a4d75', hemiGround: '#181c24', hemiI: 0.6, fog: '#2c3d5c', fogD: 0.00048, stars: 0.55, exposure: 1.05, glow: 0.4, win: 1.0 },
  { h: 21.0, zenith: '#0a1224', horizon: '#1b2740', sun: '#9fb4e0', sunI: 0.42, hemiSky: '#2a3954', hemiGround: '#10141b', hemiI: 0.5, fog: '#141c2c', fogD: 0.00045, stars: 1.0, exposure: 1.05, glow: 0.15, win: 1.0 },
  { h: 24.0, zenith: '#0a1224', horizon: '#1b2740', sun: '#9fb4e0', sunI: 0.42, hemiSky: '#2a3954', hemiGround: '#10141b', hemiI: 0.5, fog: '#141c2c', fogD: 0.00045, stars: 1.0, exposure: 1.05, glow: 0.15, win: 1.0 },
];
const COLOR_KEYS = ['zenith', 'horizon', 'sun', 'hemiSky', 'hemiGround', 'fog'];
const NUM_KEYS = ['sunI', 'hemiI', 'fogD', 'stars', 'exposure', 'glow', 'win'];

const cache = KEYS.map((k) => {
  const o = { ...k };
  for (const c of COLOR_KEYS) o[c] = new THREE.Color(k[c]);
  return o;
});

/** Sun direction for an hour (rises 6:00 in the east, sets 18:00 in the west). */
export function sunDirAt(hour, out = new THREE.Vector3()) {
  const a = ((hour - 6) / 12) * Math.PI;
  return out.set(-Math.cos(a), Math.sin(a) * 0.9, 0.38).normalize();
}

/** Interpolated lighting state for an hour in [0,24). */
export function lightingAt(hour, out = {}) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < cache.length - 2 && cache[i + 1].h <= h) i++;
  const a = cache[i], b = cache[i + 1];
  const t = Math.min(1, Math.max(0, (h - a.h) / (b.h - a.h)));
  for (const c of COLOR_KEYS) {
    if (!out[c]) out[c] = new THREE.Color();
    out[c].copy(a[c]).lerp(b[c], t);
  }
  for (const n of NUM_KEYS) out[n] = a[n] + (b[n] - a[n]) * t;
  return out;
}

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`;

const SKY_FRAG = `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunGlow;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform float uStars;
uniform float uTime;
uniform sampler2D uNoise;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
varying vec3 vDir;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 skyGradient(vec3 d) {
  float y = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uZenith, uHorizon, pow(1.0 - y, 3.2));
  float sd = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(sd, 8.0) * 0.16 + pow(sd, 64.0) * 0.32) * uSunGlow;
  c = mix(c, uHorizon * 0.82, smoothstep(0.0, -0.3, d.y));
  return c;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyGradient(d);

  // sun disc
  float sd = dot(d, uSunDir);
  c += uSunColor * smoothstep(0.99935, 0.99975, sd) * 6.0;

  // moon disc + halo
  float md = dot(d, uMoonDir);
  c += uMoonColor * (smoothstep(0.99925, 0.99955, md) * 2.2 + pow(max(md, 0.0), 300.0) * 0.25) * uStars;

  // stars
  if (uStars > 0.01 && d.y > 0.0) {
    vec3 g = floor(d * 240.0);
    float r = hash13(g);
    float tw = 0.75 + 0.25 * sin(uTime * 2.0 + r * 60.0);
    c += vec3(0.85, 0.9, 1.0) * step(0.9972, r) * tw * uStars * smoothstep(0.0, 0.25, d.y) * 1.6;
  }

  // clouds on a plane above the horizon
  if (d.y > 0.01) {
    vec2 cuv = d.xz / (d.y + 0.14) * 0.17 + vec2(uTime * 0.0016, uTime * 0.0007);
    float n = texture2D(uNoise, cuv).b * 0.58 + texture2D(uNoise, cuv * 2.7 + 0.37).b * 0.28 + texture2D(uNoise, cuv * 6.3 + 0.11).b * 0.14;
    float cov = smoothstep(0.41, 0.56, n) * smoothstep(0.015, 0.16, d.y);
    float lit = clamp(0.35 + 0.65 * max(dot(d, uSunDir), 0.0), 0.0, 1.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit * (0.5 + 0.5 * n));
    c = mix(c, cc, cov * 0.9);
  }

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSky(noiseTex) {
  const uniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uSunGlow: { value: 0.35 },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonColor: { value: new THREE.Color('#dfe8ff') },
    uStars: { value: 0 },
    uTime: { value: 0 },
    uNoise: { value: noiseTex },
    uCloudLit: { value: new THREE.Color() },
    uCloudDark: { value: new THREE.Color() },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.name = 'sky';

  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.name = 'sun';
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  hemi.name = 'hemi';

  const state = lightingAt(9);
  const sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), lightDir = new THREE.Vector3();
  const tmp = new THREE.Color();

  function update(hour, time) {
    lightingAt(hour, state);
    sunDirAt(hour, sunDir);
    moonDir.copy(sunDir).multiplyScalar(-1);
    moonDir.y = Math.abs(moonDir.y) + 0.12;
    moonDir.normalize();
    const day = sunDir.y > 0.02;
    lightDir.copy(day ? sunDir : moonDir);
    if (lightDir.y < 0.06) { lightDir.y = 0.06; lightDir.normalize(); }

    uniforms.uZenith.value.copy(state.zenith);
    uniforms.uHorizon.value.copy(state.horizon);
    uniforms.uSunDir.value.copy(sunDir);
    uniforms.uSunColor.value.copy(state.sun);
    uniforms.uSunGlow.value = state.glow;
    uniforms.uMoonDir.value.copy(moonDir);
    uniforms.uStars.value = state.stars;
    uniforms.uTime.value = time;
    const dayK = Math.min(1, state.sunI / 2.4);
    uniforms.uCloudLit.value.copy(state.horizon).lerp(tmp.set('#ffffff'), 0.82).multiplyScalar(0.7 + 0.5 * dayK);
    uniforms.uCloudDark.value.copy(state.zenith).lerp(state.hemiSky, 0.45).multiplyScalar(0.95);

    sun.color.copy(state.sun);
    sun.intensity = state.sunI;
    sun.position.copy(lightDir).multiplyScalar(400);
    hemi.color.copy(state.hemiSky);
    hemi.groundColor.copy(state.hemiGround);
    hemi.intensity = state.hemiI;
    return { state, sunDir, moonDir, lightDir, day };
  }

  return { dome, sun, hemi, uniforms, update, state };
}
