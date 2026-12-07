// src/noise.js — tileable value-noise fbm baked into an RGBA8 texture (three independent fields).
// R,G drive water detail normals; B drives foam breakup; used by the sky clouds too.
import * as THREE from 'three';

function hash(ix, iy, seed, period) {
  const x = ((ix % period) + period) % period, y = ((iy % period) + period) % period;
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x, y, seed, period) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed, period), b = hash(xi + 1, yi, seed, period);
  const c = hash(xi, yi + 1, seed, period), d = hash(xi + 1, yi + 1, seed, period);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, seed, basePeriod, octaves) {
  let sum = 0, amp = 0.5, norm = 0, period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x * period, y * period, seed + o * 17, period);
    norm += amp; amp *= 0.5; period *= 2;
  }
  return sum / norm;
}

export function createNoiseTexture(size = 256) {
  const px = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size;
      const o = (j * size + i) * 4;
      px[o] = Math.round(255 * fbm(u, v, 11, 4, 5));
      px[o + 1] = Math.round(255 * fbm(u, v, 29, 6, 4));
      px[o + 2] = Math.round(255 * fbm(u, v, 53, 5, 5));
      px[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(px, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Terrain detail pair, both tileable and linear (NoColorSpace):
 *   detail.r = fine grain (albedo modulation), detail.g = coarse mottling,
 *   normal  = tangent-space normal map derived from a grainy height field.
 */
export function createDetailTextures(size = 512) {
  const hf = new Float32Array(size * size);
  const px = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size, o = (j * size + i) * 4;
      const fine = fbm(u, v, 71, 16, 5);
      const coarse = fbm(u, v, 29, 4, 4);
      const grain = hash(i, j, 5, size) - 0.5;
      hf[j * size + i] = fine * 0.8 + grain * 0.22;
      px[o] = Math.round(255 * Math.min(1, Math.max(0, fine + grain * 0.18)));
      px[o + 1] = Math.round(255 * coarse);
      px[o + 2] = 128;
      px[o + 3] = 255;
    }
  }
  const nx = new Uint8Array(size * size * 4);
  const at = (i, j) => hf[((j + size) % size) * size + ((i + size) % size)];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * 5.0;
      const dy = (at(i, j + 1) - at(i, j - 1)) * 5.0;
      const l = Math.hypot(dx, dy, 1), o = (j * size + i) * 4;
      nx[o] = Math.round(255 * (-dx / l * 0.5 + 0.5));
      nx[o + 1] = Math.round(255 * (-dy / l * 0.5 + 0.5));
      nx[o + 2] = Math.round(255 * (1 / l * 0.5 + 0.5));
      nx[o + 3] = 255;
    }
  }
  const mk = (data) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  return { detail: mk(px), normal: mk(nx) };
}
