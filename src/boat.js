// src/boat.js — player tugboat: throttle/steer dynamics, grounding on the real terrain, and wave buoyancy
// sampled from the SAME wave model the ocean shader uses (src/waves.js).
import * as THREE from 'three';
import { BOAT, WORLD } from './config.js';
import { heightAt, LANDMARKS } from './terrain.js';
import { waveHeight, waveNormal, shoreAtten } from './waves.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export function createBoat(hull) {
  const group = new THREE.Group();
  group.name = 'boat';
  group.add(hull);

  const spawn = LANDMARKS.boatSpawn;
  const s = {
    x: spawn.pos[0], z: spawn.pos[1], heading: spawn.heading,
    speed: 0, lateral: 0, y: 0, pitch: 0, roll: 0, yawRate: 0,
    throttle: 0, steer: 0, grounded: false, distance: 0,
  };
  const nrm = [0, 1, 0];

  function forward() { return [Math.sin(s.heading), Math.cos(s.heading)]; }
  function left() { return [Math.cos(s.heading), -Math.sin(s.heading)]; }

  function reset() {
    s.x = spawn.pos[0]; s.z = spawn.pos[1]; s.heading = spawn.heading;
    s.speed = 0; s.lateral = 0; s.pitch = 0; s.roll = 0; s.yawRate = 0; s.grounded = false;
  }

  function teleport(x, z, heading) {
    s.x = x; s.z = z; if (heading !== undefined) s.heading = heading;
    s.speed = 0; s.lateral = 0;
  }

  function update(dt, t, input) {
    const thr = clamp(input.throttle || 0, -1, 1);
    const steer = clamp(input.steer || 0, -1, 1);
    s.throttle = thr; s.steer = steer;

    // --- speed along the keel ---
    const target = thr >= 0 ? BOAT.maxSpeed * thr : BOAT.reverseSpeed * thr;
    const rate = Math.abs(target) > Math.abs(s.speed) || target * s.speed < 0 ? BOAT.accel : BOAT.accel * 1.7;
    s.speed += clamp(target - s.speed, -rate * dt, rate * dt);

    // --- turning: needs way on; reverses when backing ---
    const authority = 0.22 + 0.78 * Math.min(1, Math.abs(s.speed) / 4);
    const dir = s.speed >= -0.05 ? 1 : -1;
    const yawTarget = -steer * BOAT.turnRate * authority * dir;
    s.yawRate = damp(s.yawRate, yawTarget, 5, dt);
    s.heading += s.yawRate * dt;

    // --- sideslip: the hull skids outward in a turn, then the water kills it ---
    s.lateral += -s.yawRate * s.speed * 0.22 * dt;
    s.lateral *= Math.exp(-2.4 * dt);

    const [fx, fz] = forward();
    const [lx, lz] = left();

    // --- wave drift pushes the hull down the slope of the swell ---
    const depth0 = WORLD.seaLevel - heightAt(s.x, s.z);
    const att = shoreAtten(Math.max(0, depth0));
    waveNormal(s.x, s.z, t, att, nrm);

    let nx = s.x + (fx * s.speed + lx * s.lateral + nrm[0] * 1.1) * dt;
    let nz = s.z + (fz * s.speed + lz * s.lateral + nrm[2] * 1.1) * dt;

    // --- grounding against the real terrain (never the baked heightmap) ---
    const minDepth = BOAT.draft + 0.35;
    s.grounded = false;
    if (WORLD.seaLevel - heightAt(nx, nz) < minDepth) {
      s.grounded = true;
      // slide along the shore: try each axis separately, then get pushed back to deep water
      const tryX = WORLD.seaLevel - heightAt(nx, s.z) >= minDepth;
      const tryZ = WORLD.seaLevel - heightAt(s.x, nz) >= minDepth;
      if (tryX && !tryZ) { nz = s.z; s.speed *= 0.9; }
      else if (tryZ && !tryX) { nx = s.x; s.speed *= 0.9; }
      else {
        nx = s.x; nz = s.z;
        const e = 1.0;
        const gx = heightAt(s.x + e, s.z) - heightAt(s.x - e, s.z);
        const gz = heightAt(s.x, s.z + e) - heightAt(s.x, s.z - e);
        const gl = Math.hypot(gx, gz) || 1;
        nx -= (gx / gl) * 2.2 * dt;
        nz -= (gz / gl) * 2.2 * dt;
        s.speed *= Math.exp(-6 * dt);
      }
      s.lateral *= Math.exp(-4 * dt);
    }
    s.distance += Math.hypot(nx - s.x, nz - s.z);
    s.x = nx; s.z = nz;

    // --- buoyancy: four hull points on the wave field ---
    const L = BOAT.length * 0.4, B = BOAT.beam * 0.42;
    const hBow = waveHeight(s.x + fx * L, s.z + fz * L, t, att);
    const hStern = waveHeight(s.x - fx * L, s.z - fz * L, t, att);
    const hPort = waveHeight(s.x + lx * B, s.z + lz * B, t, att);
    const hStbd = waveHeight(s.x - lx * B, s.z - lz * B, t, att);
    const yTarget = (hBow + hStern + hPort + hStbd) / 4;
    const pitchTarget = -Math.atan2(hBow - hStern, 2 * L) - s.speed * 0.004;
    const rollTarget = Math.atan2(hPort - hStbd, 2 * B) + s.yawRate * s.speed * 0.035;
    s.y = damp(s.y, yTarget, 9, dt);
    s.pitch = damp(s.pitch, pitchTarget, 7, dt);
    s.roll = damp(s.roll, rollTarget, 6, dt);

    group.position.set(s.x, s.y, s.z);
    group.rotation.set(s.pitch, s.heading, s.roll, 'YXZ');
  }

  return { group, state: s, update, reset, teleport, forward, left };
}
