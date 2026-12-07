// src/terrainMesh.js — island mesh from terrain.heightAt with vertex colours (wet sand, sand, grass,
// granite on steep slopes, stone path between the landmarks) and a darker seabed.
import * as THREE from 'three';
import { heightAt, fbm, LANDMARKS } from './terrain.js';
import { PALETTE, WORLD } from './config.js';
import { createDetailTextures } from './noise.js';

const HALF = 360, STEP = 2.5;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function segDist(px, pz, a, b) {
  const vx = b[0] - a[0], vz = b[1] - a[1], wx = px - a[0], wz = pz - a[1];
  const t = Math.min(1, Math.max(0, (wx * vx + wz * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(px - (a[0] + vx * t), pz - (a[1] + vz * t));
}

export function pathDistance(x, z) {
  let d = Infinity;
  const p = LANDMARKS.path;
  for (let i = 0; i < p.length - 1; i++) d = Math.min(d, segDist(x, z, p[i], p[i + 1]));
  return d;
}

export function createTerrain() {
  const n = Math.round((HALF * 2) / STEP) + 1;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const C = {};
  for (const k of Object.keys(PALETTE)) C[k] = new THREE.Color(PALETTE[k]);
  const seabed = new THREE.Color('#4a5a55');
  const c = new THREE.Color(), t2 = new THREE.Color();

  let p = 0;
  for (let j = 0; j < n; j++) {
    const z = -HALF + j * STEP;
    for (let i = 0; i < n; i++) {
      const x = -HALF + i * STEP;
      const h = heightAt(x, z);
      pos[p] = x; pos[p + 1] = h; pos[p + 2] = z;
      uv[(p / 3) * 2] = x / 7; uv[(p / 3) * 2 + 1] = z / 7;

      const e = 1.2;
      const sx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const sz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      const slope = Math.hypot(sx, sz);
      const n1 = fbm(x * 0.06 + 5, z * 0.06 + 9, 3, 991);
      const n2 = fbm(x * 0.21 + 1, z * 0.21 + 4, 2, 443);

      if (h < WORLD.seaLevel - 0.25) {
        c.copy(C.sandWet).lerp(seabed, smoothstep(-0.4, -8, h));
        if (h > -3.5) c.lerp(C.rockDark, 0.25 * smoothstep(0.5, 0.9, n2));
      } else {
        c.copy(C.sandWet).lerp(C.sand, smoothstep(-0.25, 1.2, h));
        c.multiplyScalar(0.62 + 0.38 * smoothstep(0.0, 0.9, h));
        const grassT = smoothstep(1.6, 3.4, h + (n1 - 0.5) * 2.2);
        t2.copy(C.grass).lerp(C.grassDry, smoothstep(0.35, 0.7, n1));
        c.lerp(t2, grassT);
        // granite outcrops on real slopes only; smooth noise so they read as rock, not stains
        const rockT = smoothstep(0.6, 0.9, slope + (n2 - 0.5) * 0.25);
        t2.copy(C.rock).lerp(C.rockDark, 0.3 * smoothstep(0.4, 0.8, n2));
        c.lerp(t2, rockT);
        const pd = pathDistance(x, z);
        if (pd < 1.5) {
          t2.copy(C.rock).lerp(C.stoneWall, 0.5 * n2);
          c.lerp(t2, 1 - smoothstep(0.75, 1.5, pd));
        }
        c.multiplyScalar(0.95 + 0.1 * n2);
      }
      col[p] = c.r; col[p + 1] = c.g; col[p + 2] = c.b;
      p += 3;
    }
  }

  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let q = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
      idx[q++] = a; idx[q++] = d; idx[q++] = b;
      idx[q++] = b; idx[q++] = d; idx[q++] = e;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  // world-space detail: grain + mottling on albedo, grain normals for micro relief
  const { detail, normal } = createDetailTextures(512);
  normal.repeat.set(3, 3);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.96, metalness: 0,
    map: detail, normalMap: normal, normalScale: new THREE.Vector2(0.6, 0.6),
  });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', [
      'float dtlA = texture2D( map, vMapUv ).r;',
      'float dtlB = texture2D( map, vMapUv * 0.23 ).g;',
      'diffuseColor.rgb *= ( 0.8 + 0.4 * dtlA ) * ( 0.93 + 0.14 * dtlB );',
    ].join('\n'));
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}
