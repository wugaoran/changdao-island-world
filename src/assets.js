// src/assets.js — GLB loading with honest reporting: anything that fails to load is listed in `missing`
// and replaced by a simple placeholder so the scene still runs (and the probe says so).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PALETTE } from './config.js';

const loader = new GLTFLoader();

export async function loadModels(names) {
  const models = {}, missing = [];
  await Promise.all(names.map(async (n) => {
    try {
      const gltf = await loader.loadAsync('assets/models/' + n + '.glb');
      const root = gltf.scene.getObjectByName(n) || gltf.scene;
      root.traverse((o) => {
        if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      });
      models[n] = root;
    } catch (e) {
      missing.push(n);
    }
  }));
  return { models, missing };
}

/** Collect materials by name across all loaded models so the day/night cycle can drive them. */
export function collectMaterials(models) {
  const windows = [], lamps = [];
  for (const root of Object.values(models)) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m.name === 'window') windows.push(m);
        else if (m.name === 'lamp') lamps.push(m);
      }
    });
  }
  for (const m of [...windows, ...lamps]) m.userData.baseEmissive = m.emissiveIntensity ?? 1;
  return { windows, lamps };
}

/** Clone a model for repeated placement. Returns null when the model is missing. */
export function instanceOf(models, name) {
  const src = models[name];
  if (!src) return null;
  const c = src.clone(true);
  c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return c;
}

function colored(geo, color) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const mesh = new THREE.Mesh(geo, m);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

/** Placeholder of the right size when a GLB is absent. Never silently pretends to be the real model. */
export function placeholder(name) {
  const g = new THREE.Group();
  g.name = name + '_placeholder';
  const C = (k) => new THREE.Color(PALETTE[k]);
  const add = (mesh, parent = g, x = 0, y = 0, z = 0) => { mesh.position.set(x, y, z); parent.add(mesh); return mesh; };
  const part = (n, parent = g, x = 0, y = 0, z = 0) => { const p = new THREE.Group(); p.name = n; p.position.set(x, y, z); parent.add(p); return p; };

  if (name === 'tugboat') {
    add(colored(new THREE.BoxGeometry(3.6, 1.6, 9.2), C('hullRed')), g, 0, 0.1, 0);
    add(colored(new THREE.BoxGeometry(2.4, 2.2, 3), C('cabinWhite')), g, 0, 2.1, 0.8);
    add(colored(new THREE.CylinderGeometry(0.32, 0.36, 1.6, 10), C('hullBlack')), g, 0, 3.6, -0.6);
  } else if (name === 'fishing_boat') {
    add(colored(new THREE.BoxGeometry(2.0, 0.9, 5.2), C('wood')), g, 0, 0.05, 0);
    add(colored(new THREE.BoxGeometry(1.0, 1.1, 1.4), C('cabinWhite')), g, 0, 1.0, -1.2);
  } else if (name === 'pier') {
    add(colored(new THREE.BoxGeometry(4.2, 0.3, 46), C('wood')), g, 0, 1.45, 23);
    for (let i = 0; i < 8; i++) {
      add(colored(new THREE.CylinderGeometry(0.18, 0.18, 8.6, 8), C('woodDark')), g, -1.7, -2.7, 3 + i * 6);
      add(colored(new THREE.CylinderGeometry(0.18, 0.18, 8.6, 8), C('woodDark')), g, 1.7, -2.7, 3 + i * 6);
    }
  } else if (name === 'lighthouse') {
    add(colored(new THREE.CylinderGeometry(1.6, 3.0, 13, 10), C('cabinWhite')), g, 0, 8.5, 0);
    add(colored(new THREE.CylinderGeometry(1.3, 1.3, 1.6, 10), C('lantern')), g, 0, 15.2, 0);
    add(colored(new THREE.ConeGeometry(1.8, 1.6, 10), C('roofTile')), g, 0, 16.8, 0);
  } else if (name.startsWith('house')) {
    add(colored(new THREE.BoxGeometry(10, 3.2, 7), C('stoneWall')), g, 0, 1.6, 0);
    add(colored(new THREE.ConeGeometry(6.2, 3, 4), C('roofTile')), g, 0, 4.7, 0).rotation.y = Math.PI / 4;
    add(colored(new THREE.BoxGeometry(1.4, 1.4, 0.12), C('windowGlow')), g, 0, 1.7, 3.52);
  } else if (name.startsWith('rock')) {
    add(colored(new THREE.IcosahedronGeometry(1, 0), C('rock')));
  } else if (name === 'buoy') {
    add(colored(new THREE.CylinderGeometry(0.5, 0.5, 2.1, 10), C('buoy')), g, 0, 0.25, 0);
    add(colored(new THREE.SphereGeometry(0.18, 8, 6), C('lantern')), g, 0, 1.4, 0);
  } else if (name === 'umbrella') {
    add(colored(new THREE.ConeGeometry(1.4, 0.7, 8), C('buoy')), g, 0, 2.3, 0);
    add(colored(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6), C('wood')), g, 0, 1.3, 0);
  } else if (name === 'viewing_platform') {
    add(colored(new THREE.CylinderGeometry(3.25, 3.25, 0.3, 8), C('wood')), g, 0, 0.15, 0);
  } else if (name === 'kelp_rack') {
    add(colored(new THREE.BoxGeometry(4, 0.12, 0.12), C('woodDark')), g, 0, 2.3, 0);
    add(colored(new THREE.BoxGeometry(0.14, 2.4, 0.14), C('woodDark')), g, -1.9, 1.2, 0);
    add(colored(new THREE.BoxGeometry(0.14, 2.4, 0.14), C('woodDark')), g, 1.9, 1.2, 0);
    for (let i = 0; i < 5; i++) add(colored(new THREE.BoxGeometry(0.18, 1.5, 0.04), C('grass')), g, -1.4 + i * 0.7, 1.5, 0);
  } else if (name === 'fish') {
    const body = part('body');
    add(colored(new THREE.SphereGeometry(0.3, 10, 8).scale(0.35, 0.6, 1), C('deckGrey')), body);
    const tail = part('tail', g, 0, 0, -0.26);
    add(colored(new THREE.ConeGeometry(0.14, 0.24, 6).rotateX(Math.PI / 2), C('deckGrey')), tail, 0, 0, -0.1);
  } else if (name === 'turtle') {
    const body = part('body');
    add(colored(new THREE.SphereGeometry(0.55, 12, 8).scale(0.8, 0.35, 1), C('grass')), body);
    const fl = part('flipper_L', g, 0.38, 0, 0.25);
    add(colored(new THREE.BoxGeometry(0.5, 0.05, 0.2), C('grassDry')), fl, 0.25, 0, 0);
    const fr = part('flipper_R', g, -0.38, 0, 0.25);
    add(colored(new THREE.BoxGeometry(0.5, 0.05, 0.2), C('grassDry')), fr, -0.25, 0, 0);
  } else if (name === 'jellyfish') {
    const bell = part('bell');
    add(colored(new THREE.SphereGeometry(0.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), C('foam')), bell);
    const tent = part('tentacles', g, 0, -0.02, 0);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      add(colored(new THREE.CylinderGeometry(0.012, 0.006, 1.0, 5), C('foam')), tent, Math.cos(a) * 0.14, -0.5, Math.sin(a) * 0.14);
    }
  } else if (name === 'dolphin') {
    add(colored(new THREE.SphereGeometry(1.3, 12, 8).scale(0.22, 0.24, 1), C('deckGrey')));
  } else if (name === 'seagull') {
    const body = part('body');
    add(colored(new THREE.BoxGeometry(0.12, 0.1, 0.45), C('cabinWhite')), body);
    const wl = part('wing_L', g, 0.06, 0.02, 0.02);
    add(colored(new THREE.BoxGeometry(0.55, 0.03, 0.22), C('cabinWhite')), wl, 0.28, 0, 0);
    const wr = part('wing_R', g, -0.06, 0.02, 0.02);
    add(colored(new THREE.BoxGeometry(0.55, 0.03, 0.22), C('cabinWhite')), wr, -0.28, 0, 0);
  } else if (name === 'crab') {
    const body = part('body');
    add(colored(new THREE.SphereGeometry(0.1, 10, 6).scale(1.2, 0.5, 0.9), C('rockDark')), body);
    const cl = part('claw_L', g, 0.1, 0, 0.06);
    add(colored(new THREE.BoxGeometry(0.1, 0.04, 0.05), C('buoy')), cl, 0.06, 0, 0);
    const cr = part('claw_R', g, -0.1, 0, 0.06);
    add(colored(new THREE.BoxGeometry(0.05, 0.03, 0.04), C('rockDark')), cr, -0.03, 0, 0);
  }
  return g;
}
