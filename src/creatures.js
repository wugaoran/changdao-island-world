// src/creatures.js — 75 fish in four schools, plus turtles, jellyfish, dolphins, seabirds and fiddler crabs.
// Every animal is driven from the same wave model as the ocean shader and stays inside real water depth.
import * as THREE from 'three';
import { CREATURES, WORLD } from './config.js';
import { heightAt, coastRadius, LANDMARKS, REEF, HARBOR } from './terrain.js';
import { waveHeight, shoreAtten } from './waves.js';
import { instanceOf, placeholder } from './assets.js';

const TAGS = ['body', 'tail', 'flipper_L', 'flipper_R', 'wing_L', 'wing_R', 'bell', 'tentacles', 'claw_L', 'claw_R'];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every mesh of a model as {geo, mat, rel (matrix relative to the model root), tag (named part)}. */
function partsOf(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    let tag = null, p = o;
    while (p) {
      if (TAGS.includes(p.name)) { tag = p.name; break; }
      if (p === root) break;
      p = p.parent;
    }
    out.push({ geo: o.geometry, mat: o.material, rel: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), tag });
  });
  return out;
}

function nodeOf(root, name) {
  let found = null;
  root.traverse((o) => { if (!found && o.name === name) found = o; });
  return found;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createCreatures(models) {
  const group = new THREE.Group();
  group.name = 'creatures';
  const R = rng(WORLD.seed + 7);
  const counts = { fish: 0, turtles: 0, jellyfish: 0, dolphins: 0, seabirds: 0, crabs: 0 };
  const placeholders = [];
  const src = (n) => { if (!models[n]) placeholders.push(n); return models[n] || placeholder(n); };
  const clone = (n) => { if (!models[n]) placeholders.push(n); return instanceOf(models, n) || placeholder(n); };

  const m4 = new THREE.Matrix4(), m4b = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  const nrm = [0, 1, 0];

  // ------------------------------------------------ fish (instanced) ------------------------------------------------
  const fishModel = src('fish');
  const N = CREATURES.fish;
  const fishParts = partsOf(fishModel).map((p) => {
    const im = new THREE.InstancedMesh(p.geo, p.mat, N);
    im.frustumCulled = false;
    im.name = 'fish_' + (p.tag || 'body');
    group.add(im);
    return { rel: p.rel, tag: p.tag, im };
  });
  const pier = LANDMARKS.pier;
  const out = [pier.dir[0], pier.dir[1]];
  const opp = HARBOR.ang + 2.2;
  const schools = [
    { cx: HARBOR.center[0], cz: HARBOR.center[1], rx: 20, rz: 16, w: 0.16, ph: 0.3, y: -1.5, n: 22 },
    { cx: pier.end[0] + out[0] * 18, cz: pier.end[1] + out[1] * 18, rx: 16, rz: 22, w: 0.13, ph: 2.1, y: -2.4, n: 20 },
    { cx: Math.cos(REEF.ang) * 245, cz: Math.sin(REEF.ang) * 245, rx: 22, rz: 14, w: 0.11, ph: 4.0, y: -0.9, n: 15 },
    { cx: Math.cos(opp) * 275, cz: Math.sin(opp) * 275, rx: 30, rz: 24, w: 0.09, ph: 5.2, y: -3.2, n: 18 },
  ];
  const fX = new Float32Array(N), fY = new Float32Array(N), fZ = new Float32Array(N);
  const fH = new Float32Array(N), fP = new Float32Array(N), fS = new Float32Array(N);
  const fSch = new Uint8Array(N), fOx = new Float32Array(N), fOz = new Float32Array(N);
  {
    let i = 0;
    schools.forEach((s, si) => {
      for (let k = 0; k < s.n && i < N; k++, i++) {
        fSch[i] = si;
        const a = R() * Math.PI * 2, r = 2 + R() * 9;
        fOx[i] = Math.cos(a) * r; fOz[i] = Math.sin(a) * r;
        fX[i] = s.cx + fOx[i]; fZ[i] = s.cz + fOz[i];
        fY[i] = s.y; fH[i] = R() * Math.PI * 2; fP[i] = R() * 6.28; fS[i] = 0.75 + R() * 0.6;
      }
    });
    for (; i < N; i++) { fSch[i] = 0; fOx[i] = 0; fOz[i] = 0; fX[i] = schools[0].cx; fZ[i] = schools[0].cz; fS[i] = 1; }
  }
  counts.fish = N;

  // ------------------------------------------------ turtles ------------------------------------------------
  const turtles = [];
  for (let i = 0; i < CREATURES.turtles; i++) {
    const obj = clone('turtle');
    group.add(obj);
    turtles.push({
      obj, fl: nodeOf(obj, 'flipper_L'), fr: nodeOf(obj, 'flipper_R'),
      a: R() * Math.PI * 2, r: 205 + R() * 40, w: (0.014 + R() * 0.01) * (R() < 0.5 ? -1 : 1),
      y: -1.6 - R() * 1.2, ph: R() * 6.28, sc: 0.9 + R() * 0.4,
    });
    counts.turtles++;
  }

  // ------------------------------------------------ jellyfish ------------------------------------------------
  const jellies = [];
  for (let i = 0; i < CREATURES.jellyfish; i++) {
    const obj = clone('jellyfish');
    group.add(obj);
    let x = 0, z = 0, bed = 0;
    for (let tries = 0; tries < 60; tries++) {
      if (i % 2 === 0) {
        const a = R() * Math.PI * 2, r = 4 + R() * 22;
        x = HARBOR.center[0] + Math.cos(a) * r; z = HARBOR.center[1] + Math.sin(a) * r;
      } else {
        const a = REEF.ang + (R() - 0.5) * 0.7, r = 195 + R() * 90;
        x = Math.cos(a) * r; z = Math.sin(a) * r;
      }
      bed = heightAt(x, z);
      if (bed < -1.3) break;
    }
    jellies.push({
      obj, bell: nodeOf(obj, 'bell'), tent: nodeOf(obj, 'tentacles'), x, z,
      y0: clamp(bed * 0.5, -2.6, -0.8), ph: R() * 6.28, sc: 0.8 + R() * 0.6,
    });
    counts.jellyfish++;
  }

  // ------------------------------------------------ dolphins ------------------------------------------------
  const dolphins = [];
  for (let i = 0; i < CREATURES.dolphins; i++) {
    const obj = clone('dolphin');
    group.add(obj);
    dolphins.push({ obj, a: R() * Math.PI * 2, r: 285 + i * 9, w: 0.03, ph: R() * 7, period: 7 + i * 1.3, dur: 1.7, sc: 1 });
    counts.dolphins++;
  }

  // ------------------------------------------------ seabirds ------------------------------------------------
  const birds = [];
  for (let i = 0; i < CREATURES.seabirds; i++) {
    const obj = clone('seagull');
    group.add(obj);
    const b = {
      obj, wl: nodeOf(obj, 'wing_L'), wr: nodeOf(obj, 'wing_R'),
      perched: i >= CREATURES.seabirds - 4, ph: R() * 6.28, sc: 0.9 + R() * 0.3,
    };
    if (b.perched) {
      const k = i - (CREATURES.seabirds - 4);
      const side = k % 2 === 0 ? 1 : -1;
      const back = 2 + Math.floor(k / 2) * 3.4;
      b.x = pier.end[0] - out[0] * back + side * pier.dir[1] * 1.5;
      b.z = pier.end[1] - out[1] * back - side * pier.dir[0] * 1.5;
      b.y = pier.deckY + 0.14;
      b.yaw = R() * Math.PI * 2;
    } else {
      b.cx = (R() - 0.5) * 120; b.cz = (R() - 0.5) * 120;
      b.r = 50 + R() * 110; b.h = 26 + R() * 34; b.w = (0.2 + R() * 0.16) * (R() < 0.5 ? -1 : 1);
      b.flap = 5 + R() * 3;
    }
    birds.push(b);
    counts.seabirds++;
  }

  // ------------------------------------------------ fiddler crabs ------------------------------------------------
  const crabs = [];
  for (let i = 0; i < CREATURES.crabs; i++) {
    const obj = clone('crab');
    group.add(obj);
    let x = 0, z = 0, h = 0;
    for (let tries = 0; tries < 200; tries++) {
      const a = HARBOR.ang + (R() - 0.5) * 2.4;
      const r = coastRadius(a) - 2 - R() * 14;
      x = Math.cos(a) * r; z = Math.sin(a) * r;
      h = heightAt(x, z);
      if (h > 0.25 && h < 1.1) break;
    }
    crabs.push({
      obj, cl: nodeOf(obj, 'claw_L'), cr: nodeOf(obj, 'claw_R'), x, z, h,
      dir: R() * Math.PI * 2, walk: R() < 0.5, timer: 1 + R() * 3, ph: R() * 6.28, sc: 1,
    });
    counts.crabs++;
  }

  // ------------------------------------------------ update ------------------------------------------------
  function update(dt, t, boat) {
    const bs = boat.state;

    // --- fish ---
    for (let i = 0; i < N; i++) {
      const s = schools[fSch[i]];
      const tt = t * s.w + s.ph;
      let tx = s.cx + Math.cos(tt) * s.rx + fOx[i];
      let tz = s.cz + Math.sin(tt * 1.3) * s.rz + fOz[i];
      // flee the boat
      const dx = tx - bs.x, dz = tz - bs.z;
      const d = Math.hypot(dx, dz);
      if (d < 8 && d > 0.01) { const k = ((8 - d) / d) * 6; tx += dx * k; tz += dz * k; }
      // never swim onto land
      if (heightAt(tx, tz) > -0.9) { tx = s.cx + (tx - s.cx) * 0.4; tz = s.cz + (tz - s.cz) * 0.4; }
      const px = fX[i], pz = fZ[i];
      const k = Math.min(1, dt * 2.6);
      fX[i] += (tx - px) * k; fZ[i] += (tz - pz) * k;
      const vx = fX[i] - px, vz = fZ[i] - pz;
      const sp = Math.hypot(vx, vz);
      if (sp > 0.002) {
        let dh = Math.atan2(vx, vz) - fH[i];
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        fH[i] += dh * Math.min(1, dt * 6);
      }
      const bed = heightAt(fX[i], fZ[i]);
      const ty = clamp(s.y + Math.sin(t * 0.6 + fP[i]) * 0.3, Math.max(bed + 0.35, -8), -0.4);
      fY[i] += (ty - fY[i]) * Math.min(1, dt * 3);

      const yaw = fH[i] + Math.sin(t * 2.3 + fP[i]) * 0.12;
      q.setFromAxisAngle(Y, yaw);
      v3.set(fX[i], fY[i], fZ[i]);
      s3.setScalar(fS[i]);
      m4.compose(v3, q, s3);
      const swing = Math.sin(t * 7 + fP[i]) * (0.35 + Math.min(0.4, sp * 6));
      for (const p of fishParts) {
        if (p.tag === 'tail') {
          m4b.makeRotationY(swing);
          m4b.premultiply(p.rel);
          m4b.premultiply(m4);
          p.im.setMatrixAt(i, m4b);
        } else {
          m4b.multiplyMatrices(m4, p.rel);
          p.im.setMatrixAt(i, m4b);
        }
      }
    }
    for (const p of fishParts) p.im.instanceMatrix.needsUpdate = true;

    // --- turtles ---
    for (const b of turtles) {
      b.a += b.w * dt;
      const r = Math.max(b.r, coastRadius(b.a) + 30);
      const x = Math.cos(b.a) * r, z = Math.sin(b.a) * r;
      const sg = b.w >= 0 ? 1 : -1;
      const hx = -Math.sin(b.a) * sg, hz = Math.cos(b.a) * sg;
      const y = clamp(b.y + Math.sin(t * 0.4 + b.ph) * 0.35, heightAt(x, z) + 0.5, -0.5);
      b.obj.position.set(x, y, z);
      b.obj.rotation.set(Math.sin(t * 0.5 + b.ph) * 0.08, Math.atan2(hx, hz), 0, 'YXZ');
      b.obj.scale.setScalar(b.sc);
      const f = 0.2 + 0.55 * Math.sin(t * 2.2 + b.ph);
      if (b.fl) b.fl.rotation.z = f;
      if (b.fr) b.fr.rotation.z = -f;
    }

    // --- jellyfish ---
    for (const j of jellies) {
      const pulse = Math.sin(t * 2.2 + j.ph);
      const y = clamp(j.y0 + 0.35 * Math.sin(t * 0.9 + j.ph), heightAt(j.x, j.z) + 0.5, -0.35);
      j.obj.position.set(j.x, y, j.z);
      j.obj.rotation.set(0.1 * Math.sin(t * 0.7 + j.ph), t * 0.15 + j.ph, 0.1 * Math.cos(t * 0.6 + j.ph));
      j.obj.scale.setScalar(j.sc);
      if (j.bell) j.bell.scale.set(1 + 0.12 * pulse, 1 - 0.1 * pulse, 1 + 0.12 * pulse);
      if (j.tent) j.tent.rotation.x = 0.25 * Math.sin(t * 1.7 + j.ph);
    }

    // --- dolphins ---
    for (const d of dolphins) {
      d.a += d.w * dt;
      const x = Math.cos(d.a) * d.r, z = Math.sin(d.a) * d.r;
      const att = shoreAtten(Math.max(0, WORLD.seaLevel - heightAt(x, z)));
      const surf = waveHeight(x, z, t, att);
      const u = (((t + d.ph) % d.period) + d.period) % d.period / d.dur;
      let y = surf - 1.1, pitch = 0.06 * Math.sin(t * 1.3 + d.ph);
      if (u < 1) { y = surf - 1.1 + 3.6 * Math.sin(Math.PI * u); pitch = 0.9 * Math.cos(Math.PI * u); }
      d.obj.position.set(x, y, z);
      d.obj.rotation.set(-pitch, Math.atan2(-Math.sin(d.a), Math.cos(d.a)), 0, 'YXZ');
      d.obj.scale.setScalar(d.sc);
    }

    // --- seabirds ---
    for (const b of birds) {
      if (b.perched) {
        b.obj.position.set(b.x, b.y + Math.max(0, Math.sin(t * 0.7 + b.ph) - 0.92) * 0.6, b.z);
        b.obj.rotation.set(0, b.yaw, 0);
        if (b.wl) b.wl.rotation.z = 1.15;
        if (b.wr) b.wr.rotation.z = -1.15;
      } else {
        const a = b.ph + b.w * t;
        const sg = b.w >= 0 ? 1 : -1;
        b.obj.position.set(b.cx + Math.cos(a) * b.r, b.h + 3 * Math.sin(t * 0.5 + b.ph), b.cz + Math.sin(a) * b.r);
        b.obj.rotation.set(0, Math.atan2(-Math.sin(a) * sg, Math.cos(a) * sg), -0.35 * sg, 'YXZ');
        const glide = Math.sin(t * 0.3 + b.ph) > 0.3;
        const f = glide ? 0.12 : 0.15 + 0.6 * Math.sin(t * b.flap + b.ph);
        if (b.wl) b.wl.rotation.z = f;
        if (b.wr) b.wr.rotation.z = -f;
      }
      b.obj.scale.setScalar(b.sc);
    }

    // --- crabs ---
    for (const c of crabs) {
      const dx = c.x - bs.x, dz = c.z - bs.z;
      const d = Math.hypot(dx, dz);
      c.timer -= dt;
      if (d < 12) { c.dir = Math.atan2(dz, dx); c.walk = true; c.speed = 1.6; c.timer = 0.6; }
      else if (c.timer <= 0) { c.walk = !c.walk; c.timer = 1 + R() * 3; c.speed = 0.55; if (c.walk) c.dir += (R() - 0.5) * 1.2; }
      if (c.walk) {
        const nx = c.x + Math.cos(c.dir) * c.speed * dt, nz = c.z + Math.sin(c.dir) * c.speed * dt;
        const h = heightAt(nx, nz);
        if (h > 0.08 && h < 1.5) { c.x = nx; c.z = nz; c.h = h; } else { c.dir += Math.PI; }
      }
      c.obj.position.set(c.x, c.h + 0.03, c.z);
      c.obj.rotation.set(0, Math.atan2(-Math.sin(c.dir), Math.cos(c.dir)), 0);
      c.obj.scale.setScalar(c.sc);
      const w = 0.3 + 0.4 * Math.sin(t * 6 + c.ph);
      if (c.cl) c.cl.rotation.z = w;
      if (c.cr) c.cr.rotation.z = -w * 0.6;
    }
  }

  return { group, update, counts, placeholders: [...new Set(placeholders)] };
}
