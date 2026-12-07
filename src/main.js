// src/main.js — boot, render loop, input, day/night, HUD wiring and the window.__ISLAND__ probe API.
import * as THREE from 'three';
import { WORLD, TIME, HOMESTAY, CAMERA_MODES, BOAT } from './config.js';
import { LANDMARKS, heightAt } from './terrain.js';
import { createNoiseTexture } from './noise.js';
import { createOcean } from './ocean.js';
import { createSky } from './sky.js';
import { createScene } from './scene.js';
import { createBoat } from './boat.js';
import { createCameraRig } from './camera.js';
import { createEffects } from './effects.js';
import { createCreatures } from './creatures.js';
import { loadModels, collectMaterials, instanceOf, placeholder } from './assets.js';

const MODEL_NAMES = ['tugboat', 'fishing_boat', 'buoy', 'pier', 'rock_a', 'rock_b', 'rock_c', 'lighthouse', 'house_a', 'house_b', 'house_villa',
  'viewing_platform', 'umbrella', 'kelp_rack', 'fish', 'turtle', 'jellyfish', 'dolphin', 'seagull', 'crab'];

const errors = [];
const api = {};
window.__ISLAND__ = { ready: false, errors, api };
window.addEventListener('error', (e) => errors.push('window.onerror: ' + e.message));
window.addEventListener('unhandledrejection', (e) => errors.push('unhandledrejection: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)));

const $ = (id) => document.getElementById(id);
const phaseName = (h) => (h < 5.3 || h >= 21 ? '夜晚' : h < 7 ? '清晨' : h < 16.3 ? '白天' : h < 18.6 ? '黄昏' : '蓝调');

async function boot() {
  const t0 = performance.now();
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene3 = new THREE.Scene();
  scene3.fog = new THREE.FogExp2(0xa9c0c8, 0.0004);
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.3, 12000);

  const noiseTex = createNoiseTexture(256);
  const ocean = createOcean(noiseTex);
  const sky = createSky(noiseTex);
  scene3.add(sky.dome, sky.sun, sky.hemi, ocean.mesh);
  // deep-water floor: without it the transparent ocean would show the sky dome through it past the terrain mesh
  const seabed = new THREE.Mesh(
    new THREE.CircleGeometry(9000, 48).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: '#3f524f' }),
  );
  seabed.position.y = WORLD.waterDeep - 0.6;
  seabed.name = 'seabed';
  scene3.add(seabed);
  sky.sun.castShadow = true;
  // one island-wide shadow frustum centred on the island: nothing pops in or out as the boat sails
  sky.sun.shadow.mapSize.set(4096, 4096);
  sky.sun.shadow.camera.left = -300; sky.sun.shadow.camera.right = 300;
  sky.sun.shadow.camera.top = 300; sky.sun.shadow.camera.bottom = -300;
  sky.sun.shadow.camera.near = 1; sky.sun.shadow.camera.far = 1500;
  sky.sun.shadow.bias = -0.0006; sky.sun.shadow.normalBias = 0.05;
  // REQUIRED: left/right/top/bottom/near/far are only read when the projection matrix is rebuilt. Without this
  // the frustum stays the ±5 m default and the light at 700 m sits beyond its far plane, so nothing is shadowed.
  sky.sun.shadow.camera.updateProjectionMatrix();
  scene3.add(sky.sun.target);

  const { models, missing } = await loadModels(MODEL_NAMES);
  const mats = collectMaterials(models);

  const island = createScene(models);
  scene3.add(island.group);

  const hull = instanceOf(models, 'tugboat') || placeholder('tugboat');
  if (!models.tugboat) island.placeholders.push('tugboat');
  const boat = createBoat(hull);
  scene3.add(boat.group);

  const effects = createEffects(noiseTex, hull);
  scene3.add(effects.group);

  const creatures = createCreatures(models);
  scene3.add(creatures.group);

  const rig = createCameraRig(camera, boat);

  // ---------------- state ----------------
  let simTime = 0, hour = TIME.startHour, autoTime = TIME.auto, frames = 0, fps = 0, fpsAcc = 0, fpsN = 0;
  const keys = new Set();
  const touchKeys = new Set();
  const down = (code) => keys.has(code) || touchKeys.has(code);
  const input = { throttle: 0, steer: 0 };
  const override = { throttle: null, steer: null };
  let viewOverride = null;
  const ambient = new THREE.Color(), tmpC = new THREE.Color();

  function readInput() {
    let thr = 0, st = 0;
    if (down('KeyW') || down('ArrowUp')) thr += 1;
    if (down('KeyS') || down('ArrowDown')) thr -= 1;
    if (down('KeyA') || down('ArrowLeft')) st -= 1;
    if (down('KeyD') || down('ArrowRight')) st += 1;
    input.throttle = override.throttle !== null ? override.throttle : thr;
    input.steer = override.steer !== null ? override.steer : st;
  }

  // camera-side warm fill so the shadow side of the hull never goes dead black at low sun angles
  const fill = new THREE.DirectionalLight(0xffdcb8, 0.5);
  fill.castShadow = false;
  scene3.add(fill);
  scene3.add(fill.target);

  function step(dt) {
    simTime += dt;
    if (autoTime) hour = (hour + (dt * 24) / TIME.dayLengthSec) % 24;
    readInput();
    boat.update(dt, simTime, input);
    const light = sky.update(hour, simTime);

    ambient.copy(light.state.hemiSky).multiplyScalar(light.state.hemiI * 0.7)
      .add(tmpC.copy(light.state.sun).multiplyScalar(light.state.sunI * 0.22));

    island.update(dt, simTime, light);
    creatures.update(dt, simTime, boat);
    effects.update(dt, simTime, boat, ambient, camera);

    rig.update(dt, simTime);
    if (viewOverride) { camera.position.copy(viewOverride.pos); camera.lookAt(viewOverride.target); }

    const u = ocean.uniforms;
    u.uTime.value = simTime;
    u.uCenter.value.set(camera.position.x, camera.position.z);
    u.uAmbient.value.copy(ambient);
    u.uLight.value.copy(light.state.sun).multiplyScalar(light.state.sunI * 0.5);
    u.uFogColor.value.copy(light.state.fog);
    u.uFogDensity.value = light.state.fogD;
    u.uZenith.value.copy(sky.uniforms.uZenith.value);
    u.uHorizon.value.copy(sky.uniforms.uHorizon.value);
    u.uSunDir.value.copy(light.lightDir);
    u.uSunColor.value.copy(light.state.sun);
    u.uSunGlow.value = light.state.glow;
    // hand the ocean the sun shadow map so the pier, the hull and the lighthouse darken the water under them
    const shMap = sky.sun.shadow.map ? sky.sun.shadow.map.texture : null;
    u.uShadowMap.value = shMap;
    u.uShadowOn.value = shMap ? 1 : 0;
    if (shMap) u.uShadowMatrix.value.copy(sky.sun.shadow.matrix);
    const hf = boat.forward();
    u.uHull.value.set(boat.state.x, boat.state.z, Math.abs(boat.state.speed));
    u.uHullFwd.value.set(hf[0], hf[1]);

    scene3.fog.color.copy(light.state.fog);
    scene3.fog.density = light.state.fogD;
    fill.position.copy(camera.position);
    fill.target.position.set(boat.state.x, boat.state.y + 1, boat.state.z);
    renderer.toneMappingExposure = light.state.exposure;

    for (const m of mats.windows) m.emissiveIntensity = (m.userData.baseEmissive ?? 1) * (0.1 + 1.1 * light.state.win);
    for (const m of mats.lamps) m.emissiveIntensity = (m.userData.baseEmissive ?? 1) * (0.15 + 1.2 * light.state.win);

    sky.sun.target.position.set(0, 0, 0);
    sky.sun.position.copy(light.lightDir).multiplyScalar(700);
    sky.sun.target.updateMatrixWorld();
  }

  function render() {
    renderer.render(scene3, camera);
    frames++;
    const px = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    effects.setPixelScale(px);
  }

  // ---------------- HUD ----------------
  const timeEl = $('time'), autoEl = $('auto'), clockEl = $('clock'), statsEl = $('stats'), camsEl = $('cams');
  timeEl.value = String(hour);
  autoEl.checked = autoTime;
  timeEl.addEventListener('input', () => { hour = parseFloat(timeEl.value); autoTime = false; autoEl.checked = false; });
  autoEl.addEventListener('change', () => { autoTime = autoEl.checked; });
  for (const m of CAMERA_MODES) {
    const b = document.createElement('button');
    b.textContent = { chase: '尾随', helm: '舵位', orbit: '环绕', top: '俯瞰' }[m];
    b.dataset.mode = m;
    b.addEventListener('click', () => { rig.setMode(m); syncHud(); });
    camsEl.appendChild(b);
  }
  $('reset').addEventListener('click', () => { boat.reset(); effects.reset(); rig.reset(); });
  function syncHud() {
    for (const b of camsEl.children) b.classList.toggle('on', b.dataset.mode === rig.mode);
    const h = Math.floor(hour), mm = Math.floor((hour - h) * 60);
    clockEl.textContent = String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ' · ' + phaseName(hour);
    statsEl.textContent = '航速 ' + (Math.abs(boat.state.speed) * 1.944).toFixed(1) + ' kn · 航程 ' + boat.state.distance.toFixed(0) + ' m'
      + (boat.state.grounded ? ' · 搁浅' : '');
  }
  syncHud();

  // ---------------- input ----------------
  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    keys.add(e.code);
    if (e.code === 'KeyC') { rig.cycle(); syncHud(); }
    else if (e.code === 'KeyT') { autoTime = !autoTime; autoEl.checked = autoTime; }
    else if (e.code === 'KeyR') { boat.reset(); effects.reset(); rig.reset(); }
    else if (e.code === 'KeyH') document.body.classList.toggle('nohud');
    else if (e.code === 'KeyP') document.body.classList.toggle('photo');
    else if (e.code === 'BracketRight') { hour = (hour + 0.5) % 24; timeEl.value = String(hour); }
    else if (e.code === 'BracketLeft') { hour = (hour + 23.5) % 24; timeEl.value = String(hour); }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); touchKeys.clear(); });
  // ---------------- touch driving controls (hold to steer, tap to cycle camera) ----------------
  if (location.search.includes('touch')) document.body.classList.add('touch-force');
  const bindHold = (id, code) => {
    const el = $(id);
    if (!el) return;
    const press = (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch {} touchKeys.add(code); el.classList.add('held'); };
    const release = (e) => { e.preventDefault(); touchKeys.delete(code); el.classList.remove('held'); };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  bindHold('touchFwd', 'KeyW');
  bindHold('touchBack', 'KeyS');
  bindHold('touchLeft', 'KeyA');
  bindHold('touchRight', 'KeyD');
  const camBtn = $('touchCam');
  if (camBtn) camBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); rig.cycle(); syncHud(); });

  let dragging = false, lx = 0, ly = 0;
  canvas.addEventListener('pointerdown', (e) => { dragging = true; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!dragging) return; rig.drag(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; });
  canvas.addEventListener('pointerup', (e) => { dragging = false; try { canvas.releasePointerCapture(e.pointerId); } catch {} });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); rig.zoom(e.deltaY); }, { passive: false });
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // ---------------- probe API ----------------
  api.probe = () => ({
    simTime: +simTime.toFixed(2), hour: +hour.toFixed(2), phase: phaseName(hour), frames, fps: +fps.toFixed(1),
    boat: {
      x: +boat.state.x.toFixed(2), z: +boat.state.z.toFixed(2), y: +boat.state.y.toFixed(3),
      heading: +boat.state.heading.toFixed(3), speed: +boat.state.speed.toFixed(2),
      pitch: +boat.state.pitch.toFixed(4), roll: +boat.state.roll.toFixed(4),
      grounded: boat.state.grounded, distance: +boat.state.distance.toFixed(1),
      depthBelow: +(WORLD.seaLevel - heightAt(boat.state.x, boat.state.z)).toFixed(2),
    },
    camera: { mode: rig.mode, pos: camera.position.toArray().map((v) => +v.toFixed(2)) },
    counts: creatures.counts, wakePoints: effects.wakePoints,
    modelsLoaded: MODEL_NAMES.length - missing.length, modelsMissing: missing,
    placeholders: [...new Set([...island.placeholders, ...creatures.placeholders])],
    placed: island.placed.length, floating: island.floating.length,
    materials: { windows: mats.windows.length, lamps: mats.lamps.length },
    render: { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls },
    bootMs: Math.round(api.bootMs || 0),
  });
  api.setTime = (h) => { hour = ((Number(h) % 24) + 24) % 24; timeEl.value = String(hour); syncHud(); return hour; };
  api.setAuto = (b) => { autoTime = !!b; autoEl.checked = autoTime; return autoTime; };
  api.teleport = (x, z, h) => { boat.teleport(x, z, h); effects.reset(); rig.reset(); return api.probe().boat; };
  api.setInput = (thr, st) => { override.throttle = thr === null || thr === undefined ? null : Number(thr); override.steer = st === null || st === undefined ? null : Number(st); };
  api.setCamera = (m) => { rig.setMode(m); syncHud(); return rig.mode; };
  api.look = (px, py, pz, tx, ty, tz) => {
    viewOverride = { pos: new THREE.Vector3(px, py, pz), target: new THREE.Vector3(tx, ty, tz) };
    step(1 / 60); render(); return true;
  };
  api.clearView = () => { viewOverride = null; return true; };
  api.foamOff = (b) => { ocean.uniforms.uFoamOff.value = b ? 1 : 0; render(); return !!b; };
  api.uniforms = () => ({
    ambient: ocean.uniforms.uAmbient.value.toArray(),
    light: ocean.uniforms.uLight.value.toArray(),
    foamCol: ocean.uniforms.uFoamCol.value.toArray(),
  });
  api.pixelStats = (x0 = 0, y0 = 0, x1 = -1, y1 = -1) => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    if (x1 < 0) x1 = w - 1;
    if (y1 < 0) y1 = h - 1;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const buf = new Uint8Array(bw * bh * 4);
    render();
    gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let n = 0, sum = 0, min = 255, max = 0, sumR = 0, sumG = 0, sumB = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const l = buf[i] * 0.3 + buf[i + 1] * 0.59 + buf[i + 2] * 0.11;
      sum += l; sumR += buf[i]; sumG += buf[i + 1]; sumB += buf[i + 2];
      if (l < min) min = l; if (l > max) max = l; n++;
    }
    return { box: [x0, y0, x1, y1], mean: +(sum / n).toFixed(1), min: +min.toFixed(1), max: +max.toFixed(1), rgb: [sumR / n, sumG / n, sumB / n].map((v) => +v.toFixed(1)) };
  };
  // wake / spray visibility: hide them, diff the frame, restore. "船尾拖尾" is a headline feature of the
  // reference video, so its on-screen strength must be measurable instead of eyeballed from a screenshot.
  api.wakeDiff = (only) => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
    const objs = [];
    effects.group.traverse((o) => {
      if ((o.isMesh || o.isPoints) && o.visible && (o.name === 'spray' || o.name === 'wake' || o.renderOrder === 6) && (!only || o.name === only)) objs.push(o);
    });
    const cap = (buf) => { render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
    for (const o of objs) o.visible = false;
    cap(b);
    for (const o of objs) o.visible = true;
    cap(a);
    let diff = 0, brighter = 0, sum = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let i = 0; i < a.length; i += 4) {
      const la = a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
      const lb = b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11;
      if (Math.abs(la - lb) > 6) {
        diff++; if (la > lb) brighter++; sum += la - lb;
        const p = i / 4, x = p % w, y = Math.floor(p / w);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return { hidden: objs.map((o) => o.name || o.type), diff, brighter, meanDelta: diff ? +(sum / diff).toFixed(1) : 0, bbox: diff ? [x0, y0, x1, y1] : null, wakePoints: effects.wakePoints };
  };
  // ---------------- shadow diagnostics (used by tools/verify/shot.mjs --eval) ----------------
  api.debug = () => {
    const sh = sky.sun.shadow, gl = renderer.getContext();
    return {
      shadowMapEnabled: renderer.shadowMap.enabled, shadowType: renderer.shadowMap.type,
      cast: sky.sun.castShadow, hasMap: !!sh.map, mapSize: [sh.mapSize.x, sh.mapSize.y],
      cam: { l: sh.camera.left, r: sh.camera.right, t: sh.camera.top, b: sh.camera.bottom, n: sh.camera.near, f: sh.camera.far },
      proj: Array.from(sh.camera.projectionMatrix.elements).map((v) => +v.toFixed(4)),
      sunPos: sky.sun.position.toArray().map((v) => +v.toFixed(1)),
      sunI: +sky.sun.intensity.toFixed(2), hemiI: +sky.hemi.intensity.toFixed(2),
      sunInScene: !!sky.sun.parent, targetInScene: !!sky.sun.target.parent,
      maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE), calls: renderer.info.render.calls,
    };
  };
  // What the ocean shader itself decides: replicate its 3x3 kernel over water points around the boat, so
  // "the map has the shadow" can be told apart from "the shader rejects it".
  api.waterShadowGrid = (half = 30, step = 2) => {
    const sh = sky.sun.shadow, m = sh.map, u = ocean.uniforms;
    if (!m) return { error: "no shadow map" };
    const w = m.width, h = m.height;
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(m, 0, 0, w, h, px);
    const depth = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      depth[i] = px[o] / 255 + px[o + 1] / 65025 + px[o + 2] / 16581375 + px[o + 3] / 4228250625;
    }
    const v = new THREE.Vector3();
    const ts = 2.5 / w;
    const lit = (x, y, z) => {
      v.set(x, y, z).applyMatrix4(u.uShadowMatrix.value);
      if (v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1 || v.z > 1) return 1;
      let s = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const ix = Math.min(w - 1, Math.max(0, Math.floor((v.x + i * ts) * w)));
        const iy = Math.min(h - 1, Math.max(0, Math.floor((v.y + j * ts) * h)));
        if (depth[iy * w + ix] >= v.z - 0.00012) s++;
      }
      return s / 9;
    };
    const rows = [];
    let dark = 0, total = 0;
    for (let dz = -half; dz <= half; dz += step) {
      let row = "";
      for (let dx = -half; dx <= half; dx += step) {
        const l = lit(boat.state.x + dx, 0.0, boat.state.z + dz);
        total++; if (l < 0.5) dark++;
        row += l < 0.2 ? "#" : l < 0.6 ? "+" : l < 0.95 ? "." : " ";
      }
      rows.push(row);
    }
    return { map: [w, h], bias: 0.00012, dark, total, rows };
  };
  // Which ocean term is responsible for what on screen? Switch one multiplier off at a time and diff the frame.
  api.waterTerms = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
    const cap = (buf) => { render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
    const u = ocean.uniforms, d = u.uDbg.value;
    const base = [d.x, d.y, d.z, d.w];
    const cmp = () => {
      let diff = 0, brighter = 0, sum = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let i = 0; i < a.length; i += 4) {
        const la = a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
        const lb = b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11;
        if (Math.abs(la - lb) > 6) {
          diff++; if (lb > la) brighter++; sum += lb - la;
          const p = i / 4, x = p % w, y = Math.floor(p / w);
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      return { diff, brighter, meanDelta: diff ? +(sum / diff).toFixed(1) : 0, bbox: diff ? [x0, y0, x1, y1] : null };
    };
    const names = ['crest', 'cap', 'refl', 'hullFoam'];
    const out = {};
    cap(a);
    for (let k = 0; k < 4; k++) {
      d.setComponent(k, 0); cap(b); d.setComponent(k, base[k]);
      out[names[k]] = cmp();
    }
    u.uHullOn.value = 0; cap(b); u.uHullOn.value = 1; out.hullAll = cmp();
    return out;
  };
  // Render the ocean with one internal quantity as flat grey and measure it: wave height, shadow, fresnel,
  // depth, normal.y, contact occlusion. Gives numbers where a screenshot can only be guessed at.
  api.waterStats = (modes = [1, 2, 3, 4, 5, 6]) => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    const u = ocean.uniforms;
    const names = { 1: 'waveH', 2: 'shadow', 3: 'fresnel', 4: 'depth', 5: 'normalY', 6: 'ao' };
    const out = {};
    for (const m of modes) {
      u.uView.value = m; render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); u.uView.value = 0;
      let mn = 255, mx = 0, sum = 0, sum2 = 0, n = 0;
      const gx = 8, gy = 6, grid = Array.from({ length: gy }, () => new Float32Array(gx));
      const cnt = Array.from({ length: gy }, () => new Float32Array(gx));
      for (let i = 0; i < buf.length; i += 16) {
        const v = buf[i], p = i / 4, x = p % w, y = Math.floor(p / w);
        if (v < mn) mn = v; if (v > mx) mx = v;
        sum += v; sum2 += v * v; n++;
        const cy = Math.min(gy - 1, Math.floor((y / h) * gy)), cx = Math.min(gx - 1, Math.floor((x / w) * gx));
        grid[cy][cx] += v; cnt[cy][cx]++;
      }
      const mean = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
      out[names[m] || String(m)] = {
        min: mn, max: mx, mean: +mean.toFixed(1), std: +sd.toFixed(1),
        grid: grid.map((row, r) => Array.from(row).map((v, c) => Math.round(v / Math.max(1, cnt[r][c]))).join(' ')),
      };
    }
    return out;
  };
  // Which colour layer carries the big soft light patches? Render each layer alone and measure the luminance
  // spread of the near-field water (bottom 60% of the frame): a patchy layer has a much larger std than a flat one.
  api.waterLayers = (modes = [10, 11, 12, 13, 14, 15, 0]) => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    const u = ocean.uniforms;
    const names = { 10: 'body', 11: 'skyRefl', 12: 'glint', 13: 'body+skyRefl', 14: 'body*ao', 15: 'body+skyRefl+glint', 0: 'final' };
    const out = {};
    for (const m of modes) {
      u.uView.value = m; render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); u.uView.value = 0;
      let sum = 0, sum2 = 0, n = 0, mx = 0, mn = 255;
      const gx = 8, gy = 6, grid = Array.from({ length: gy }, () => new Float32Array(gx));
      const cnt = Array.from({ length: gy }, () => new Float32Array(gx));
      for (let i = 0; i < buf.length; i += 4) {
        const p = i / 4, x = p % w, y = Math.floor(p / w);
        const l = buf[i] * 0.3 + buf[i + 1] * 0.59 + buf[i + 2] * 0.11;
        const cy = Math.min(gy - 1, Math.floor((y / h) * gy)), cx = Math.min(gx - 1, Math.floor((x / w) * gx));
        grid[cy][cx] += l; cnt[cy][cx]++;
        if (y < h * 0.6) { sum += l; sum2 += l * l; n++; if (l > mx) mx = l; if (l < mn) mn = l; }
      }
      const mean = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
      out[names[m] || String(m)] = {
        nearMean: +mean.toFixed(1), nearStd: +sd.toFixed(1), nearMin: +mn.toFixed(0), nearMax: +mx.toFixed(0),
        grid: grid.map((row, r) => Array.from(row).map((v, c) => Math.round(v / Math.max(1, cnt[r][c]))).join(' ')),
      };
    }
    return out;
  };
  // Debug helpers: hold the ocean shader on one layer (uView) so a screenshot can show which layer paints a
  // pattern, and dump the uniform values that decide how bright each layer is.
  api.setView = (m = 0) => { ocean.uniforms.uView.value = m; render(); return m; };
  api.uniforms = () => {
    const u = ocean.uniforms;
    const f = (v) => (v && v.toArray ? v.toArray().map((x) => +x.toFixed(4)) : (v && v.isColor ? v.getHexString() : v));
    const out = {};
    for (const k of ['uSwell', 'uAmbient', 'uLight', 'uSunDir', 'uShallow', 'uDeep', 'uZenith', 'uHorizon', 'uSunGlow',
      'uFoamCol', 'uFogDensity', 'uFogColor', 'uShadowOn', 'uHullOn', 'uTime']) out[k] = f(u[k] && u[k].value);
    return out;
  };
  api.tune = (x, y, z) => {
    const t = ocean.uniforms.uTune.value;
    if (x != null) t.x = x; if (y != null) t.y = y; if (z != null) t.z = z;
    render();
    return [t.x, t.y, t.z];
  };
  api.shadowDiff = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
    const cap = (buf) => { render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
    const cmp = () => {
      let diff = 0, darker = 0, sum = 0;
      for (let i = 0; i < a.length; i += 4) {
        const la = a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
        const lb = b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11;
        if (Math.abs(la - lb) > 6) { diff++; if (la < lb) darker++; sum += lb - la; }
      }
      return { diff, darker, meanDelta: diff ? +(sum / diff).toFixed(1) : 0 };
    };
    // pass 1: three.js shadow pass on/off (terrain, props, hull)
    sky.sun.castShadow = true; cap(a);
    sky.sun.castShadow = false; cap(b);
    sky.sun.castShadow = true;
    const props = cmp();
    // pass 2: ocean shadow uniform on/off
    cap(a);
    const u = ocean.uniforms; const keep = u.uShadowOn.value;
    u.uShadowOn.value = 0; cap(b);
    u.uShadowOn.value = keep;
    const water = cmp();
    return { w, h, total: w * h, props, water };
  };
  // Does the hull actually darken the water? Project points on the water around the boat into shadow-map space and
  // compare each against the depth stored there: a point is in shadow when the map holds something nearer the sun.
  api.shadowProbe = () => {
    const sh = sky.sun.shadow, m = sh.map, u = ocean.uniforms;
    if (!m) return { error: "no shadow map", uShadowOn: u.uShadowOn.value };
    const w = m.width, h = m.height;
    // the shadow map is a render target, so read it back through the renderer rather than .image.data
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(m, 0, 0, w, h, px);
    const depth = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      const r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255, a = px[o + 3] / 255;
      depth[i] = r + g / 255 + b / 65025 + a / 16581375;
    }
    const v = new THREE.Vector3();
    const fwd = boat.forward();
    const sample = (px, py, pz) => {
      v.set(px, py, pz).applyMatrix4(u.uShadowMatrix.value);
      if (v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1 || v.z > 1) return null;
      const ix = Math.min(w - 1, Math.max(0, Math.floor(v.x * w)));
      const iy = Math.min(h - 1, Math.max(0, Math.floor(v.y * h)));
      const d = depth[iy * w + ix];
      return { z: +v.z.toFixed(5), d: +d.toFixed(5), shadowed: d < v.z - 0.0003 };
    };
    const sunDir = sky.sun.position.clone().normalize();
    const out = {
      uShadowOn: u.uShadowOn.value, map: [w, h],
      sameMatrix: sh.matrix.equals(u.uShadowMatrix.value),
      sunDir: sunDir.toArray().map((v) => +v.toFixed(3)),
      boat: [boat.state.x, boat.state.z].map((v) => +v.toFixed(1)),
      // a point inside the hull must read as shadowed, otherwise the boat is not in the shadow map at all
      insideHull: [1.2, 2.6].map((y) => {
        const s = sample(boat.state.x, y, boat.state.z);
        return s ? (s.shadowed ? "S" : ".") + " z" + s.z + " d" + s.d : "?";
      }),
      ring: [], box: null, pier: null,
    };
    const radii = [1, 2, 3, 4.5, 6, 9, 13, 18, 25];
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const row = [];
      for (const r of radii) {
        const s = sample(boat.state.x + Math.sin(ang) * r, 0, boat.state.z + Math.cos(ang) * r);
        row.push(s ? (s.shadowed ? "S" : ".") : "?");
      }
      out.ring.push(String(Math.round((ang * 180) / Math.PI)).padStart(3) + " " + row.join(""));
    }
    // every water point in a 60 m box around the boat, 1 m apart: where does the hull shadow actually land?
    let n = 0, sx = 0, sz = 0, minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (let dz = -30; dz <= 30; dz++) for (let dx = -30; dx <= 30; dx++) {
      const s = sample(boat.state.x + dx, 0, boat.state.z + dz);
      if (s && s.shadowed) { n++; sx += dx; sz += dz; minx = Math.min(minx, dx); maxx = Math.max(maxx, dx); minz = Math.min(minz, dz); maxz = Math.max(maxz, dz); }
    }
    out.box = { shadowed: n, of: 3721, centroid: n ? [+(sx / n).toFixed(1), +(sz / n).toFixed(1)] : null, extent: n ? [minx, maxx, minz, maxz] : null };
    // the pier deck: water points along and beside it (root 58.63,102.22 -> end 81.52,142.12)
    const R = [58.63, 102.22], E = [81.52, 142.12], D = [0.4976, 0.8674];
    let pn = 0, ptot = 0;
    for (let t = 0; t <= 1.001; t += 0.05) for (let o = -8; o <= 8; o += 2) {
      const px = R[0] + (E[0] - R[0]) * t + (-D[1]) * o;
      const pz = R[1] + (E[1] - R[1]) * t + D[0] * o;
      const s = sample(px, 0, pz); ptot++;
      if (s && s.shadowed) pn++;
    }
    out.pier = { shadowed: pn, of: ptot };
    return out;
  };
  api.fxDiff = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
    const cap = (buf) => { render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
    const cmp = () => {
      let diff = 0, brighter = 0, sum = 0;
      for (let i = 0; i < a.length; i += 4) {
        const la = a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
        const lb = b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11;
        if (Math.abs(la - lb) > 6) { diff++; if (lb > la) brighter++; sum += Math.abs(lb - la); }
      }
      return { diff, brighter, meanDelta: diff ? +(sum / diff).toFixed(1) : 0 };
    };
    const out = { boat: { x: +boat.state.x.toFixed(2), y: +boat.state.y.toFixed(3), z: +boat.state.z.toFixed(2) } };
    for (const name of ['hullFoam', 'hullHalo']) {
      const m = effects.group.getObjectByName(name);
      if (!m) { out[name] = 'MISSING'; continue; }
      const p = m.geometry.attributes.position;
      let minY = 1e9, maxY = -1e9;
      for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < minY) minY = y; if (y > maxY) maxY = y; }
      cap(a); m.visible = false; cap(b); m.visible = true;
      out[name] = {
        verts: p.count, y: [+minY.toFixed(3), +maxY.toFixed(3)],
        v0: [p.getX(0), p.getY(0), p.getZ(0)].map((v) => +v.toFixed(2)),
        drawRange: m.geometry.drawRange.count, order: m.renderOrder,
        pixelDiff: cmp(),
      };
    }
    return out;
  };
  api.skyStats = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const a = new Uint8Array(w * h * 4);
    render(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
    const lum = (i) => a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
    let mn = 255, mx = 0, sum = 0, sum2 = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) { const l = lum(i); if (l < mn) mn = l; if (l > mx) mx = l; sum += l; sum2 += l * l; n++; }
    const mean = sum / n;
    const gx = 8, gy = 6, grid = [];
    for (let j = 0; j < gy; j++) {
      const row = [];
      for (let i = 0; i < gx; i++) {
        let s = 0, c = 0;
        const x0 = Math.floor((i * w) / gx), x1 = Math.floor(((i + 1) * w) / gx);
        const y0 = Math.floor(((gy - 1 - j) * h) / gy), y1 = Math.floor(((gy - j) * h) / gy);
        for (let y = y0; y < y1; y += 3) for (let x = x0; x < x1; x += 3) { s += lum((y * w + x) * 4); c++; }
        row.push(Math.round(s / c));
      }
      grid.push(row.join(' '));
    }
    const u = sky.uniforms;
    return {
      w, h, min: Math.round(mn), max: Math.round(mx), mean: +mean.toFixed(1), std: +Math.sqrt(Math.max(0, sum2 / n - mean * mean)).toFixed(1),
      grid,
      cloudLit: u.uCloudLit ? u.uCloudLit.value.toArray().map((v) => +v.toFixed(2)) : null,
      cloudDark: u.uCloudDark ? u.uCloudDark.value.toArray().map((v) => +v.toFixed(2)) : null,
      zenith: u.uZenith.value.toArray().map((v) => +v.toFixed(2)),
      horizon: u.uHorizon.value.toArray().map((v) => +v.toFixed(2)),
    };
  };
  api.setHud = (on) => { document.body.classList.toggle('nohud', !on); return !!on; };
  api.frame = () => { step(1 / 60); render(); return api.probe(); };
  api.simulate = (seconds, thr = 0, st = 0, stepDt = 1 / 30) => {
    override.throttle = Number(thr); override.steer = Number(st);
    const n = Math.max(1, Math.round(seconds / stepDt));
    for (let i = 0; i < n; i++) step(stepDt);
    render();
    syncHud();
    return api.probe();
  };

  // ---------------- loop ----------------
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; syncHud(); if (autoTime) timeEl.value = String(hour); }
    step(dt);
    render();
    requestAnimationFrame(loop);
  }

  step(1 / 60);
  render();
  api.bootMs = performance.now() - t0;
  $('loading').style.display = 'none';
  if (missing.length) {
    $('warn').textContent = '以下模型未加载，已用占位体代替：' + missing.join('、');
    $('warn').style.display = 'block';
  }
  document.title = HOMESTAY.name + ' · 海岛航行';
  window.__ISLAND__.ready = true;
  requestAnimationFrame(loop);
}

boot().catch((e) => { errors.push('boot: ' + (e && e.stack ? e.stack : e)); const el = document.getElementById('loading'); if (el) el.textContent = '启动失败：' + (e && e.message ? e.message : e); });
