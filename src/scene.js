// src/scene.js — places every built asset on the terrain: pier, three stone houses, lighthouse, viewing platform,
// umbrellas, kelp racks, rocks, buoys and moored fishing boats. Floating props ride the same wave model as the ocean.
import * as THREE from 'three';
import { heightAt, coastRadius, LANDMARKS, REEF, STACKS, HARBOR } from './terrain.js';
import { PALETTE, WORLD } from './config.js';
import { waveHeight, waveNormal, shoreAtten } from './waves.js';
import { createTerrain } from './terrainMesh.js';
import { instanceOf, placeholder } from './assets.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createScene(models) {
  const group = new THREE.Group();
  group.name = 'island';
  const R = rng(WORLD.seed + 3);
  const placed = [];
  const floating = [];
  const placeholders = [];

  const terrain = createTerrain();
  group.add(terrain);

  function place(name, x, y, z, rotY, scale = 1) {
    const isPlaceholder = !models[name];
    if (isPlaceholder) placeholders.push(name);
    const obj = instanceOf(models, name) || placeholder(name);
    obj.position.set(x, y, z);
    obj.rotation.set(0, rotY, 0);
    obj.scale.setScalar(scale);
    group.add(obj);
    placed.push({ name, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), rotY: +rotY.toFixed(3), scale: +scale.toFixed(2), placeholder: isPlaceholder });
    return obj;
  }
  function float(obj, x, z, yaw, lift = 0) {
    floating.push({ obj, x, z, yaw, lift, ph: R() * 6.28 });
  }

  const L = LANDMARKS;
  const pier = L.pier;
  const pierYaw = Math.atan2(pier.dir[0], pier.dir[1]);

  // ---- pier (model origin = root at sea level, deck top at +1.6) ----
  place('pier', pier.root[0], WORLD.seaLevel, pier.root[1], pierYaw);

  // ---- lighthouse + rotating beam ----
  const lh = L.lighthouse;
  place('lighthouse', lh.pos[0], lh.baseY, lh.pos[1], Math.atan2(-lh.pos[0], -lh.pos[1]));
  const lampY = lh.baseY + 14.6;
  const beamGeo = new THREE.ConeGeometry(5, 95, 20, 1, true);
  beamGeo.translate(0, -47.5, 0);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: PALETTE.lantern, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const beam = new THREE.Group();
  beam.position.set(lh.pos[0], lampY, lh.pos[1]);
  const b1 = new THREE.Mesh(beamGeo, beamMat), b2 = new THREE.Mesh(beamGeo, beamMat);
  b2.rotation.y = Math.PI;
  beam.add(b1, b2);
  beam.name = 'lighthouse_beam';
  group.add(beam);
  const lampLight = new THREE.PointLight(PALETTE.lantern, 0, 140, 1.6);
  lampLight.position.set(lh.pos[0], lampY, lh.pos[1]);
  group.add(lampLight);

  // ---- stone houses and the seaview villa facing the sea ----
  const houseModels = ['house_a', 'house_b', 'house_a', 'house_villa'];
  L.houses.forEach((h, i) => {
    const ang = Math.atan2(h.pos[1], h.pos[0]);
    place(houseModels[i], h.pos[0], heightAt(h.pos[0], h.pos[1]), h.pos[1], Math.PI / 2 - ang - h.rot * 0.5);
  });

  // ---- viewing platform on the lighthouse ridge ----
  const vp = L.viewing;
  place('viewing_platform', vp.pos[0], heightAt(vp.pos[0], vp.pos[1]), vp.pos[1], Math.atan2(-vp.pos[0], -vp.pos[1]));
  for (const [dx, dz] of [[2.4, 1.2], [-2.2, 1.5]]) {
    const x = vp.pos[0] + dx, z = vp.pos[1] + dz;
    place('umbrella', x, heightAt(x, z), z, R() * 6.28);
  }

  // ---- umbrellas + kelp racks on the beach side of the houses ----
  const beach = [];
  for (let tries = 0; tries < 400 && beach.length < 5; tries++) {
    const a = HARBOR.ang + (R() - 0.5) * 1.5;
    const r = coastRadius(a) - 4 - R() * 16;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z);
    if (h > 0.7 && h < 2.0) beach.push([x, z]);
  }
  beach.forEach(([x, z], i) => {
    if (i < 3) place('umbrella', x, heightAt(x, z), z, R() * 6.28);
    else place('kelp_rack', x, heightAt(x, z), z, Math.PI / 2 - Math.atan2(z, x) + (R() - 0.5) * 0.5);
  });

  // ---- rocks along the shore and around the sea stacks ----
  const rockNames = ['rock_a', 'rock_b', 'rock_c'];
  let rocks = 0;
  for (let tries = 0; tries < 900 && rocks < 46; tries++) {
    const a = R() * Math.PI * 2;
    const r = coastRadius(a) + (R() - 0.35) * 22;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z);
    if (h < -1.8 || h > 1.6) continue;
    if (Math.hypot(x - pier.root[0], z - pier.root[1]) < 12) continue;
    const sc = 0.7 + R() * 1.0;
    place(rockNames[rocks % 3], x, h - 0.15 * sc, z, R() * 6.28, sc);
    rocks++;
  }
  for (const s of STACKS) {
    for (let k = 0; k < 5; k++) {
      const a = R() * Math.PI * 2, r = s.r * (1.05 + R() * 0.6);
      const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
      const sc = 1.0 + R() * 1.2;
      place(rockNames[k % 3], x, heightAt(x, z) - 0.2 * sc, z, R() * 6.28, sc);
    }
  }

  // ---- channel buoys + reef marker ----
  const left = [pier.dir[1], -pier.dir[0]];
  for (const d of [22, 44, 68]) {
    for (const side of [1, -1]) {
      const x = pier.end[0] + pier.dir[0] * d + left[0] * side * 10;
      const z = pier.end[1] + pier.dir[1] * d + left[1] * side * 10;
      if (WORLD.seaLevel - heightAt(x, z) < 1.2) continue;
      const b = place('buoy', x, 0, z, R() * 6.28);
      float(b, x, z, b.rotation.y);
    }
  }
  {
    const x = Math.cos(REEF.ang) * 232, z = Math.sin(REEF.ang) * 232;
    const b = place('buoy', x, 0, z, 0);
    float(b, x, z, 0);
  }

  // ---- moored fishing boats in the harbour ----
  let boats = 0;
  for (let tries = 0; tries < 300 && boats < 3; tries++) {
    const a = R() * Math.PI * 2, r = 6 + R() * 24;
    const x = HARBOR.center[0] + Math.cos(a) * r, z = HARBOR.center[1] + Math.sin(a) * r;
    if (WORLD.seaLevel - heightAt(x, z) < 1.3) continue;
    if (Math.hypot(x - L.boatSpawn.pos[0], z - L.boatSpawn.pos[1]) < 16) continue;
    const yaw = R() * Math.PI * 2;
    const fb = place('fishing_boat', x, 0, z, yaw);
    float(fb, x, z, yaw);
    boats++;
  }

  const nrm = [0, 1, 0];
  function update(dt, t, light) {
    const win = light && light.state ? light.state.win : 0;
    beam.rotation.y = t * 0.55;
    beamMat.opacity = 0.13 * win;
    beam.visible = win > 0.02;
    lampLight.intensity = 90 * win;

    for (const f of floating) {
      const att = shoreAtten(Math.max(0, WORLD.seaLevel - heightAt(f.x, f.z)));
      const y = waveHeight(f.x, f.z, t, att) + f.lift;
      waveNormal(f.x, f.z, t, att, nrm);
      const cy = Math.cos(f.yaw), sy = Math.sin(f.yaw);
      f.obj.position.set(f.x, y, f.z);
      f.obj.rotation.set(
        nrm[0] * sy + nrm[2] * cy,
        f.yaw + Math.sin(t * 0.3 + f.ph) * 0.06,
        -(nrm[0] * cy - nrm[2] * sy),
        'YXZ',
      );
    }
  }

  return { group, update, placed, floating, placeholders: [...new Set(placeholders)], terrain };
}
