// src/waves.js — one wave model shared by CPU (buoyancy) and GPU (ocean shader).
// GPU Gems ch.1 Gerstner convention:
//   ph = k*(d.p) - omega*t + phase ;  y = A*sin(ph) ;  xz += Q*A*d*cos(ph)
//   normal = (-sum d.x*k*A*cos(ph), 1 - sum Q*k*A*sin(ph), -sum d.z*k*A*cos(ph))
// Pure module: no three.js, no DOM. Importable from Node for verification.
import { WORLD } from './config.js';

const G = WORLD.gravity;
const D2R = Math.PI / 180;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Wind from the south-west; the big swell runs roughly along +x/+z. */
const DEFS = [
  { dirDeg: 23, len: 68, amp: 0.34, steep: 0.50, phase: 0.0 },
  { dirDeg: 56, len: 41, amp: 0.20, steep: 0.50, phase: 1.7 },
  { dirDeg: 110, len: 23, amp: 0.11, steep: 0.45, phase: 4.2 },
  { dirDeg: -12, len: 13, amp: 0.055, steep: 0.40, phase: 2.9 },
  { dirDeg: 78, len: 7.5, amp: 0.028, steep: 0.35, phase: 5.1 },
];

export const WAVES = DEFS.map((w) => {
  const k = (2 * Math.PI) / w.len;
  const a = w.dirDeg * D2R;
  return { ...w, k, dx: Math.cos(a), dz: Math.sin(a), omega: Math.sqrt(G * k), speed: Math.sqrt(G / k) };
});

export const WAVE_AMPLITUDE_MAX = WAVES.reduce((s, w) => s + w.amp, 0);

/** Waves flatten out in shallow water so the hull does not bob through the beach. */
export const shoreAtten = (depth) => 0.22 + 0.78 * smoothstep(0.4, 7.0, depth);

/** Geometric fade for a wave of wavelength len at distance dist (kills tessellation aliasing). */
export const distFade = (len, dist) => 1 - smoothstep(len * 10, len * 40, dist);

function dispAt(px, pz, t, att, out) {
  let dx = 0, dy = 0, dz = 0;
  for (const w of WAVES) {
    const ph = w.k * (w.dx * px + w.dz * pz) - w.omega * t + w.phase;
    const c = Math.cos(ph), s = Math.sin(ph);
    dy += w.amp * s;
    dx += w.steep * w.amp * w.dx * c;
    dz += w.steep * w.amp * w.dz * c;
  }
  out[0] = dx * att; out[1] = dy * att; out[2] = dz * att;
  return out;
}

const tmp = [0, 0, 0];

/** Water surface height at world (x,z). att = shore attenuation (0..1). */
export function waveHeight(x, z, t, att = 1) {
  let px = x, pz = z;
  for (let i = 0; i < 3; i++) {
    dispAt(px, pz, t, att, tmp);
    px = x - tmp[0]; pz = z - tmp[2];
  }
  dispAt(px, pz, t, att, tmp);
  return tmp[1];
}

/** Surface normal at world (x,z). */
export function waveNormal(x, z, t, att = 1, out = [0, 1, 0]) {
  let px = x, pz = z;
  for (let i = 0; i < 3; i++) {
    dispAt(px, pz, t, att, tmp);
    px = x - tmp[0]; pz = z - tmp[2];
  }
  let nx = 0, ny = 1, nz = 0;
  for (const w of WAVES) {
    const ph = w.k * (w.dx * px + w.dz * pz) - w.omega * t + w.phase;
    const c = Math.cos(ph), s = Math.sin(ph);
    const wa = w.k * w.amp * att;
    nx -= w.dx * wa * c;
    nz -= w.dz * wa * c;
    ny -= w.steep * wa * s;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
  return out;
}

const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** GLSL source generated from the SAME table, so CPU and GPU can never drift apart. */
export function wavesGLSL() {
  const n = WAVES.length;
  let disp = '', nrm = '';
  WAVES.forEach((w, i) => {
    const head = '  { float ph = ' + f(w.k) + ' * dot(vec2(' + f(w.dx) + ',' + f(w.dz) + '), p) - ' + f(w.omega) + ' * uTime + ' + f(w.phase) + ';'
      + ' float fade = att * (1.0 - smoothstep(' + f(w.len * 10) + ', ' + f(w.len * 40) + ', dist));'
      + ' float a = ' + f(w.amp) + ' * fade;';
    disp += head + ' d += vec3(' + f(w.steep) + ' * a * ' + f(w.dx) + ' * cos(ph), a * sin(ph), ' + f(w.steep) + ' * a * ' + f(w.dz) + ' * cos(ph)); }\n';
    nrm += head + ' float wa = ' + f(w.k) + ' * a; n.x -= ' + f(w.dx) + ' * wa * cos(ph); n.z -= ' + f(w.dz) + ' * wa * cos(ph); n.y -= ' + f(w.steep) + ' * wa * sin(ph); }\n';
  });
  return [
    '// AUTO-GENERATED from src/waves.js. Do not edit.',
    'vec3 waveDisp(vec2 p, float att, float dist) {',
    '  vec3 d = vec3(0.0);',
    disp,
    '  return d;',
    '}',
    'vec3 waveNormal(vec2 p, float att, float dist) {',
    '  vec3 n = vec3(0.0, 1.0, 0.0);',
    nrm,
    '  return normalize(n);',
    '}',
  ].join('\n');
}
