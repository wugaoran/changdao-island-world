// src/camera.js — chase / helm / orbit / top views around the boat. Drag to look around in every mode.
import * as THREE from 'three';
import { heightAt, LANDMARKS } from './terrain.js';
import { WORLD } from './config.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export function createCameraRig(camera, boat) {
  let mode = 'chase';
  let yaw = 0, pitch = 0, dist = 24;
  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
  let primed = false;

  function setMode(m) {
    if (!['chase', 'helm', 'orbit', 'top'].includes(m)) return mode;
    mode = m;
    if (m === 'orbit') { yaw = 0.6; pitch = 0.22; dist = 26; }
    if (m === 'chase') { yaw = 0; pitch = 0; }
    if (m === 'helm') { yaw = 0; pitch = 0; }
    if (m === 'top') { yaw = 0; pitch = 0; }
    return mode;
  }
  const cycle = () => setMode(['chase', 'helm', 'orbit', 'top'][(['chase', 'helm', 'orbit', 'top'].indexOf(mode) + 1) % 4]);

  function drag(dx, dy) {
    yaw -= dx * 0.005;
    pitch = clamp(pitch + dy * 0.004, -0.5, 1.2);
  }
  function zoom(delta) {
    if (mode === 'top') dist = clamp(dist * (1 + delta * 0.001), 40, 400);
    else dist = clamp(dist * (1 + delta * 0.001), 8, 120);
  }

  function update(dt, t) {
    const s = boat.state;
    const [fx, fz] = boat.forward();
    const [lx, lz] = boat.left();
    const baseY = Math.max(s.y, WORLD.seaLevel);
    const a = s.heading + yaw;

    if (mode === 'chase') {
      const d = clamp(dist, 10, 60);
      const h = 5.5 + d * 0.22 + pitch * 14;
      wantPos.set(s.x - Math.sin(a) * d, baseY + h, s.z - Math.cos(a) * d);
      wantLook.set(s.x + fx * 5, baseY + 2.2, s.z + fz * 5);
    } else if (mode === 'helm') {
      const p = clamp(pitch, -0.45, 0.6);
      wantPos.set(s.x + fx * 0.4, baseY + 3.5, s.z + fz * 0.4);
      wantLook.set(wantPos.x + Math.sin(a) * 30, wantPos.y - p * 30 + 1.0, wantPos.z + Math.cos(a) * 30);
    } else if (mode === 'orbit') {
      const p = clamp(0.22 + pitch, -0.05, 1.35);
      wantPos.set(s.x + Math.sin(a) * Math.cos(p) * dist, baseY + Math.sin(p) * dist + 2, s.z + Math.cos(a) * Math.cos(p) * dist);
      wantLook.set(s.x, baseY + 1.8, s.z);
      yaw += dt * 0.05;
    } else {
      const d = clamp(dist, 40, 400);
      wantPos.set(s.x - Math.sin(a) * 0.01, baseY + d, s.z - Math.cos(a) * 0.01);
      wantLook.set(s.x + Math.sin(a) * 0.01, baseY, s.z + Math.cos(a) * 0.01);
    }

    // keep the camera out of the hill and out of the sea
    const ground = Math.max(heightAt(wantPos.x, wantPos.z), WORLD.seaLevel) + 1.6;
    if (wantPos.y < ground) wantPos.y = ground;

    if (!primed) { pos.copy(wantPos); look.copy(wantLook); primed = true; }
    const k = mode === 'helm' ? 14 : mode === 'top' ? 6 : 5;
    pos.x = damp(pos.x, wantPos.x, k, dt);
    pos.y = damp(pos.y, wantPos.y, k, dt);
    pos.z = damp(pos.z, wantPos.z, k, dt);
    look.x = damp(look.x, wantLook.x, k * 1.3, dt);
    look.y = damp(look.y, wantLook.y, k * 1.3, dt);
    look.z = damp(look.z, wantLook.z, k * 1.3, dt);

    camera.position.copy(pos);
    camera.up.set(0, 1, 0);
    if (mode === 'top') camera.up.set(Math.sin(a), 0, Math.cos(a));
    camera.lookAt(look);
    if (mode === 'helm') {
      camera.rotateZ(-s.roll * 0.6);
      camera.rotateX(-s.pitch * 0.5);
    }
  }

  return { update, setMode, cycle, drag, zoom, get mode() { return mode; }, get yaw() { return yaw; }, reset() { primed = false; } };
}
