// src/heightmap.js — bakes terrain.heightAt into a grid once. Shared by the ocean shader (depth, foam,
// wave attenuation), the boat (grounding, drag) and the creatures (avoid land). Pure: no three.js.
import { heightAt } from './terrain.js';
import { WORLD } from './config.js';

export const HM_SIZE = 512;          // texels per side
export const HM_HALF = 512;          // world half-extent in metres -> 2 m per texel
export const HM_STEP = (HM_HALF * 2) / (HM_SIZE - 1);

let data = null;

export function bakeHeightmap() {
  if (data) return data;
  data = new Float32Array(HM_SIZE * HM_SIZE);
  for (let j = 0; j < HM_SIZE; j++) {
    const z = -HM_HALF + j * HM_STEP;
    for (let i = 0; i < HM_SIZE; i++) {
      const x = -HM_HALF + i * HM_STEP;
      data[j * HM_SIZE + i] = heightAt(x, z);
    }
  }
  return data;
}

/** Bilinear height lookup. Outside the baked square the seabed is the deep floor. */
export function sampleHeight(x, z) {
  if (!data) bakeHeightmap();
  const fx = (x + HM_HALF) / HM_STEP, fz = (z + HM_HALF) / HM_STEP;
  if (fx < 0 || fz < 0 || fx > HM_SIZE - 1 || fz > HM_SIZE - 1) return WORLD.waterDeep;
  const i = Math.min(HM_SIZE - 2, Math.floor(fx)), j = Math.min(HM_SIZE - 2, Math.floor(fz));
  const u = fx - i, v = fz - j;
  const a = data[j * HM_SIZE + i], b = data[j * HM_SIZE + i + 1];
  const c = data[(j + 1) * HM_SIZE + i], d = data[(j + 1) * HM_SIZE + i + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export const sampleDepth = (x, z) => WORLD.seaLevel - sampleHeight(x, z);
