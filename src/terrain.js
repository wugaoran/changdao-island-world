// src/terrain.js — pure deterministic terrain. No three.js, no DOM: importable from Node for verification.
// Contract: heightAt(x,z) is the ONLY height source. Sea level is y = WORLD.seaLevel.
import { WORLD } from './config.js';

const SEED = WORLD.seed;
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t) => t * t * (3 - 2 * t);

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x, y, octaves, seed) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x * freq, y * freq, seed + i * 101);
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return sum / norm;
}

/** Coast radius for a bearing (radians). Periodic in ang. */
export function coastRadius(ang) {
  const cx = Math.cos(ang), cz = Math.sin(ang);
  const wob = fbm(cx * 1.7 + 11.3, cz * 1.7 + 4.1, 3, SEED + 31) - 0.5;
  return 158 + 46 * wob + 12 * Math.sin(ang * 3 + 0.7) + 6 * Math.sin(ang * 5 - 1.3);
}

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, wx = px - ax, wz = pz - az;
  const len2 = vx * vx + vz * vz || 1;
  const t = clamp01((wx * vx + wz * vz) / len2);
  return { d: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t };
}

// ---- fixed feature anchors (deterministic) ----
const HARBOR_ANG = 1.05, LIGHTHOUSE_ANG = 2.55, REEF_ANG = 4.3;
const harborR = coastRadius(HARBOR_ANG) - 6;
export const HARBOR = {
  ang: HARBOR_ANG, radius: 34, depth: 3.2,
  center: [Math.cos(HARBOR_ANG) * harborR, Math.sin(HARBOR_ANG) * harborR],
};
const lhR0 = coastRadius(LIGHTHOUSE_ANG) - 26, lhR1 = 212;
export const LIGHTHOUSE = {
  ang: LIGHTHOUSE_ANG, padRadius: 9, padY: 3.4,
  base: [Math.cos(LIGHTHOUSE_ANG) * lhR0, Math.sin(LIGHTHOUSE_ANG) * lhR0],
  tip: [Math.cos(LIGHTHOUSE_ANG) * lhR1, Math.sin(LIGHTHOUSE_ANG) * lhR1],
};
export const REEF = { ang: REEF_ANG, r0: 185, r1: 300, halfWidth: 0.55 };
export const STACKS = [
  { x: -252, z: 58, r: 10, h: 17 }, { x: -272, z: 94, r: 7, h: 12 },
  { x: 118, z: -262, r: 9, h: 14 }, { x: -60, z: -300, r: 8, h: 15 },
];

function rawHeight(x, z) {
  const r = Math.hypot(x, z);
  const ang = Math.atan2(z, x);
  const d = coastRadius(ang) - r;
  let h;
  if (d > 0) {
    const t = clamp01(d / 95);
    const n = fbm(x * 0.011 + 3.1, z * 0.011 + 7.7, 4, SEED + 7);
    const land = 0.55 + 36 * Math.pow(smooth(t), 1.25) * (0.55 + 0.9 * n);
    const beach = Math.exp(-d / 8);
    h = land * (1 - 0.82 * beach) + 0.3 * beach;
  } else {
    const s = -d;
    h = 0.3 - 13.5 * (1 - Math.exp(-s / 55)) - 0.015 * s;
  }

  const hd = Math.hypot(x - HARBOR.center[0], z - HARBOR.center[1]);
  const bite = 1 - smooth(clamp01(hd / HARBOR.radius));
  if (bite > 0) h = h * (1 - bite) - HARBOR.depth * bite;

  const sd = segDist(x, z, LIGHTHOUSE.base[0], LIGHTHOUSE.base[1], LIGHTHOUSE.tip[0], LIGHTHOUSE.tip[1]);
  const ridge = 1 - smooth(clamp01(sd.d / (17 - 7 * sd.t)));
  if (ridge > 0) {
    const target = 5.2 - 2.0 * sd.t + 1.2 * (fbm(x * 0.08, z * 0.08, 2, SEED + 55) - 0.5);
    h = h * (1 - ridge) + Math.max(h, target) * ridge;
  }

  const dr = Math.abs(Math.atan2(Math.sin(ang - REEF.ang), Math.cos(ang - REEF.ang)));
  const band = (1 - smooth(clamp01((dr - REEF.halfWidth * 0.6) / (REEF.halfWidth * 0.4))))
    * smooth(clamp01((r - REEF.r0) / 30)) * (1 - smooth(clamp01((r - REEF.r1) / 40)));
  if (band > 0) {
    const target = -1.2 - 1.9 * fbm(x * 0.045 + 9, z * 0.045 + 2, 3, SEED + 77);
    h = h * (1 - band) + Math.max(h, target) * band;
  }

  for (const s of STACKS) {
    const dd = Math.hypot(x - s.x, z - s.z);
    if (dd < s.r * 1.6) {
      const m = 1 - smooth(clamp01(dd / s.r));
      const target = s.h * m + 2.5 * (fbm(x * 0.2, z * 0.2, 2, SEED + 91) - 0.5) - 2.0 * (1 - m);
      h = Math.max(h, target);
    }
  }
  return Math.max(h, WORLD.waterDeep);
}

// ---- flattened pads (houses, lighthouse, viewing platform) ----
const houseDefs = [
  { ang: HARBOR_ANG + 0.62, back: 24, rot: 0.4, w: 11, d: 7.5 },
  { ang: HARBOR_ANG + 0.86, back: 42, rot: -0.3, w: 9.5, d: 7 },
  { ang: HARBOR_ANG - 0.55, back: 28, rot: 1.1, w: 12, d: 8 },
  { ang: HARBOR_ANG + 0.35, back: 18, rot: 0.25, w: 13, d: 9 },
];
export const HOUSES = houseDefs.map((h, i) => {
  const r = coastRadius(h.ang) - h.back;
  return { id: i, pos: [Math.cos(h.ang) * r, Math.sin(h.ang) * r], rot: h.ang + h.rot, w: h.w, d: h.d, padRadius: 8 };
});
const vt = 0.35;
export const VIEWING = {
  pos: [
    LIGHTHOUSE.base[0] + (LIGHTHOUSE.tip[0] - LIGHTHOUSE.base[0]) * vt,
    LIGHTHOUSE.base[1] + (LIGHTHOUSE.tip[1] - LIGHTHOUSE.base[1]) * vt,
  ],
  padRadius: 6.5,
};

const PADS = [
  ...HOUSES.map((h) => ({ c: h.pos, r: h.padRadius, y: rawHeight(h.pos[0], h.pos[1]) })),
  { c: LIGHTHOUSE.tip, r: LIGHTHOUSE.padRadius, y: LIGHTHOUSE.padY },
  { c: VIEWING.pos, r: VIEWING.padRadius, y: rawHeight(VIEWING.pos[0], VIEWING.pos[1]) },
];
HOUSES.forEach((h, i) => { h.padY = PADS[i].y; });
VIEWING.padY = PADS[PADS.length - 1].y;

/** Ground height at (x,z). Sea level = WORLD.seaLevel. */
export function heightAt(x, z) {
  let h = rawHeight(x, z);
  for (const p of PADS) {
    const dd = Math.hypot(x - p.c[0], z - p.c[1]);
    const outer = p.r * 1.9;
    if (dd < outer) {
      const m = 1 - smooth(clamp01((dd - p.r) / (outer - p.r)));
      h = h * (1 - m) + p.y * m;
    }
  }
  return h;
}

/** Water depth (positive under water, negative on land). */
export const depthAt = (x, z) => WORLD.seaLevel - heightAt(x, z);

function findCrossing(ang, level, rStart, rEnd) {
  const cx = Math.cos(ang), cz = Math.sin(ang);
  let prevR = rStart, prevH = heightAt(cx * prevR, cz * prevR);
  for (let r = rStart + 1; r <= rEnd; r += 1) {
    const h = heightAt(cx * r, cz * r);
    if (prevH >= level && h < level) {
      let lo = prevR, hi = r;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (heightAt(cx * mid, cz * mid) >= level) lo = mid; else hi = mid;
      }
      return (lo + hi) / 2;
    }
    prevR = r; prevH = h;
  }
  return null;
}

function buildLandmarks() {
  const pierR = findCrossing(HARBOR_ANG, 1.1, coastRadius(HARBOR_ANG) - 70, coastRadius(HARBOR_ANG) + 40);
  const dir = [Math.cos(HARBOR_ANG), Math.sin(HARBOR_ANG)];
  const length = 46, width = 4.2, deckY = 1.6;
  const root = [dir[0] * pierR, dir[1] * pierR];
  const end = [dir[0] * (pierR + length), dir[1] * (pierR + length)];
  const pier = { root, dir, length, width, deckY, end, berth: [end[0] + dir[0] * 11, end[1] + dir[1] * 11] };
  const lighthouse = { pos: LIGHTHOUSE.tip, baseY: heightAt(LIGHTHOUSE.tip[0], LIGHTHOUSE.tip[1]), height: 17 };
  const path = [pier.root, HOUSES[0].pos, HOUSES[1].pos, HOUSES[2].pos, VIEWING.pos, LIGHTHOUSE.tip];
  // forward() = [sin h, cos h] while terrain bearings are atan2(z, x): the outward course is PI/2 - HARBOR_ANG.
  const boatSpawn = { pos: pier.berth, heading: Math.PI / 2 - HARBOR_ANG + -0.137 };
  return { pier, lighthouse, houses: HOUSES, viewing: VIEWING, harbor: HARBOR, reef: REEF, stacks: STACKS, path, boatSpawn };
}

export const LANDMARKS = buildLandmarks();

/** Coarse stats for verification. */
export function terrainStats() {
  let min = Infinity, max = -Infinity, land = 0, n = 0;
  for (let x = -320; x <= 320; x += 4) for (let z = -320; z <= 320; z += 4) {
    const h = heightAt(x, z);
    if (h < min) min = h;
    if (h > max) max = h;
    if (h > 0) land++;
    n++;
  }
  const L = LANDMARKS;
  return {
    min, max, landFraction: land / n,
    pierRootH: heightAt(L.pier.root[0], L.pier.root[1]),
    pierEndDepth: depthAt(L.pier.end[0], L.pier.end[1]),
    berthDepth: depthAt(L.boatSpawn.pos[0], L.boatSpawn.pos[1]),
    houseH: L.houses.map((h) => heightAt(h.pos[0], h.pos[1])),
    lighthouseBaseY: L.lighthouse.baseY,
    viewingY: heightAt(L.viewing.pos[0], L.viewing.pos[1]),
    reefDepth: depthAt(Math.cos(REEF.ang) * 240, Math.sin(REEF.ang) * 240),
    stackTop: heightAt(STACKS[0].x, STACKS[0].z),
  };
}
