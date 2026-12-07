// src/effects.js — boat wake (three foam bands riding the live wave surface) and bow/stern spray particles.
import * as THREE from 'three';
import { PALETTE } from './config.js';
import { waveHeight, shoreAtten } from './waves.js';
import { heightAt } from './terrain.js';
import { WORLD, BOAT } from './config.js';

const LIFE = 11;        // seconds a wake point stays visible
const MAX_PTS = 120;

export function createEffects(noiseTex, hull) {
  const group = new THREE.Group();
  group.name = 'effects';

  // ---------------- wake bands ----------------
  const pts = []; // newest last: {x,z,nx,nz,t0,strength}
  const vertCount = MAX_PTS * 6;
  const pos = new Float32Array(vertCount * 3);
  const uv = new Float32Array(vertCount * 2);
  const alpha = new Float32Array(vertCount);
  const idx = new Uint16Array((MAX_PTS - 1) * 18);
  let q = 0;
  for (let i = 0; i < MAX_PTS - 1; i++) {
    for (let b = 0; b < 3; b++) {
      const a0 = i * 6 + b * 2, a1 = a0 + 1, c0 = a0 + 6, c1 = c0 + 1;
      idx[q++] = a0; idx[q++] = c0; idx[q++] = a1;
      idx[q++] = a1; idx[q++] = c0; idx[q++] = c1;
    }
  }
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  wgeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  wgeo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  wgeo.setIndex(new THREE.BufferAttribute(idx, 1));
  wgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const wakeUniforms = {
    uTime: { value: 0 },
    uNoise: { value: noiseTex },
    uFoamCol: { value: new THREE.Color(PALETTE.foam) },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
  };
  const wakeMat = new THREE.ShaderMaterial({
    uniforms: wakeUniforms,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: [
      'attribute float aAlpha;',
      'varying vec2 vUv; varying float vAlpha; varying vec3 vWorld;',
      'void main() { vUv = uv; vAlpha = aAlpha; vWorld = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime; uniform sampler2D uNoise; uniform vec3 uFoamCol; uniform vec3 uAmbient;',
      'varying vec2 vUv; varying float vAlpha; varying vec3 vWorld;',
      'void main() {',
      '  float edge = smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.55, vUv.x);',
      '  float n = texture2D(uNoise, vWorld.xz * 0.55 + vec2(uTime * 0.02, -uTime * 0.013)).b;',
      '  float n2 = texture2D(uNoise, vWorld.xz * 1.35 - vec2(uTime * 0.03, 0.0)).g;',
      '  float n3 = texture2D(uNoise, vWorld.xz * 3.1 + vec2(uTime * 0.05, uTime * 0.02)).r;',

      '  // breakup must stay visible at every alpha: the previous version added vAlpha into the threshold,',
      '  // which saturated the arms to solid white wherever vAlpha > 0.3 and made them read as painted strips.',
      '  float a = edge * vAlpha * (0.30 + 0.70 * smoothstep(0.34, 0.74, n * 0.45 + n2 * 0.35 + n3 * 0.20));',
      '  if (a < 0.01) discard;',
      '  gl_FragColor = vec4(uFoamCol * uAmbient, a);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
  });
  const wake = new THREE.Mesh(wgeo, wakeMat);
  wake.frustumCulled = false;
  wake.renderOrder = 6;
  wake.name = 'wake';
  group.add(wake);

  // ---------------- hull contact: dark halo + foam fringe where the hull meets the water ----------------
  // The outline is sliced out of the real GLB at the waterline (model space: origin = waterline centre, bow = +Z).
  // An analytic outline cannot track the mesh: the first version pinched the stern to a point while the model has
  // a flat transom at full beam, so the foam band flared into a lobe off the quarters and read as a decal.
  const RING_N = 72;
  const ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  function sliceWaterline(obj) {
    const pts = [];
    if (!obj) return pts;
    obj.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
    const m = new THREE.Matrix4();
    const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    obj.traverse((o) => {
      if (!o.isMesh) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i + 2 < n; i += 3) {
        for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(m);
        for (let k = 0; k < 3; k++) {
          const a = p[k], b = p[(k + 1) % 3];
          if ((a.y > 0) === (b.y > 0)) continue;
          const t = a.y / (a.y - b.y);
          pts.push([a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t]);
        }
      }
    });
    return pts;
  }
  // support function of the waterline section: the point furthest along each direction. The hull is convex there,
  // so this traces the real outline, flat transom included, and the direction doubles as the outward normal.
  const sliced = sliceWaterline(hull);
  const ring = [];
  for (let i = 0; i <= RING_N; i++) {
    const th = (i / RING_N) * Math.PI * 2, dx = Math.sin(th), dz = Math.cos(th);
    let best = -1e9, bx = 0, bz = 0;
    for (const q of sliced) { const d = q[0] * dx + q[1] * dz; if (d > best) { best = d; bx = q[0]; bz = q[1]; } }
    if (!sliced.length) {   // no geometry crosses the waterline: fall back to the bounding box
      const r = Math.min((BOAT.beam * 0.5) / Math.max(Math.abs(dx), 1e-6), (BOAT.length * 0.5) / Math.max(Math.abs(dz), 1e-6));
      bx = dx * r; bz = dz * r;
    }
    ring.push({ x: bx, z: bz, nx: dx, nz: dz });
  }
  ring[RING_N] = ring[0];
  // the band runs wider off the stern (churn) and narrower along the bow
  const wgt = ring.map((p) => {
    const t = p.z / (BOAT.length * 0.5);
    return 1 + 0.5 * ss(0.2, -1, t) - 0.35 * ss(-0.2, 1, t);
  });
  function makeRibbon(width, inset) {
    const n = RING_N + 1;
    const pos = new Float32Array(n * 2 * 3);
    const edge = new Float32Array(n * 2);
    const idx = new Uint16Array(RING_N * 6);
    for (let i = 0; i < n; i++) { edge[i * 2] = 0; edge[i * 2 + 1] = 1; }
    let q = 0;
    for (let i = 0; i < RING_N; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx[q++] = a; idx[q++] = b; idx[q++] = c;
      idx[q++] = b; idx[q++] = d; idx[q++] = c;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    return { geo, pos, width, inset };
  }
  const RIB_VERT = [
    'attribute float aEdge; varying float vEdge; varying vec3 vWorld;',
    'void main() { vEdge = aEdge; vWorld = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
  ].join('\n');
  const haloRb = makeRibbon(1, 0.25);
  const halo = new THREE.Mesh(haloRb.geo, new THREE.ShaderMaterial({
    uniforms: { uDark: { value: new THREE.Color(PALETTE.seaDeep).multiplyScalar(0.26) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: RIB_VERT,
    fragmentShader: [
      'uniform vec3 uDark; varying float vEdge; varying vec3 vWorld;',
      'void main() { float k = 1.0 - vEdge; gl_FragColor = vec4(uDark, pow(k, 1.3) * 0.92);',
      '#include <tonemapping_fragment>',
      '#include <colorspace_fragment>',
      '}',
    ].join('\n'),
  }));
  halo.frustumCulled = false; halo.renderOrder = 6; halo.name = 'hullHalo';
  halo.visible = false; // superseded by the analytic contact occlusion in ocean.js
  group.add(halo);
  // fake reflection: a crescent of hull-coloured water on the viewer's side of the hull, broken into ripple
  // streaks. A true planar reflection is out of budget, but without any mirror image the boat reads as a
  // cut-out sitting on top of the water instead of sitting in it.
  const reflRb = makeRibbon(1, 0.15);
  const reflUniforms = {
    uTime: { value: 0 },
    uNoise: { value: noiseTex },
    uTint: { value: new THREE.Color(0x4a1a1e) },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
  };
  const refl = new THREE.Mesh(reflRb.geo, new THREE.ShaderMaterial({
    uniforms: reflUniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: RIB_VERT,
    fragmentShader: [
      'uniform float uTime; uniform sampler2D uNoise; uniform vec3 uTint; uniform vec3 uAmbient;',
      'varying float vEdge; varying vec3 vWorld;',
      'void main() {',
      '  float s1 = texture2D(uNoise, vWorld.xz * 0.9 + vec2(uTime * 0.05, uTime * 0.03)).g;',
      '  float s2 = texture2D(uNoise, vWorld.xz * 2.3 - vec2(uTime * 0.07, 0.0)).b;',
      '  float streak = smoothstep(0.30, 0.62, s1 * 0.6 + s2 * 0.4);',
      '  float a = pow(1.0 - vEdge, 1.5) * (0.22 + 0.5 * streak) * 0.75;',
      '  if (a < 0.01) discard;',
      '  gl_FragColor = vec4(uTint * uAmbient, a);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
  }));
  refl.frustumCulled = false; refl.renderOrder = 5; refl.name = 'hullRefl';
  refl.visible = false; // superseded by the analytic mirror image in ocean.js
  group.add(refl);
  const fringeRb = makeRibbon(1, 0.12);
  const fringeUniforms = {
    uTime: { value: 0 },
    uNoise: { value: noiseTex },
    uFoamCol: { value: new THREE.Color(PALETTE.foam) },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
    uStrength: { value: 0.78 },
  };
  const fringe = new THREE.Mesh(fringeRb.geo, new THREE.ShaderMaterial({
    uniforms: fringeUniforms,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: RIB_VERT,
    fragmentShader: [
      'uniform float uTime; uniform sampler2D uNoise; uniform vec3 uFoamCol; uniform vec3 uAmbient; uniform float uStrength;',
      'varying float vEdge; varying vec3 vWorld;',
      'void main() {',
      '  vec2 p = vWorld.xz;',
      '  vec2 drift = vec2(uTime * 0.02, -uTime * 0.015);',
      '  // domain warp, so the web never lines up with the noise grid',
      '  vec2 w = (texture2D(uNoise, p * 0.9 + drift).gb - 0.5) * 0.3;',
      '  // ridged noise thresholded high = thin connected filaments with water showing between them. Thresholded',
      '  // blobs (the previous version) only ever read as a soft airbrushed band at this viewing distance.',
      '  float n1 = texture2D(uNoise, (p + w) * 1.15 + drift).r;',
      '  float n2 = texture2D(uNoise, (p - w) * 2.4 - drift * 2.0).g;',
      '  // contour lines of the noise field, not ridged noise: 1-abs(2n-1) peaks where n=0.5, which is where fbm',
      '  // spends most of its time, so it saturates to a solid white stripe. Contours give thin filaments.',
      '  float l1 = 1.0 - smoothstep(0.012, 0.045, abs(n1 - 0.5));',
      '  float l2 = 1.0 - smoothstep(0.012, 0.050, abs(n2 - 0.52));',
      '  // torn sheet of foam between the hull and the web, thinning out toward the rim',
      '  float s = texture2D(uNoise, (p + w * 0.6) * 1.4 + drift * 1.3).b;',
      '  float web = max(l1, l2 * 0.85);',
      '  // vEdge: 0 at the hull, 1 at the outer rim. Only the first few centimetres stay unbroken.',
      '  float sheet = smoothstep(mix(0.50, 0.70, vEdge), mix(0.55, 0.76, vEdge), s);',
      '  float rim = smoothstep(1.0, 0.84, vEdge);',
      '  // the band is not continuous: it thins out along the hull',
      '  float brk = smoothstep(0.42, 0.58, texture2D(uNoise, p * 0.22 + drift * 0.4).r);',
      '  float core = (1.0 - smoothstep(0.02, 0.08, vEdge)) * 0.8;',
      '  float a = max(core * mix(0.55, 1.0, brk), max(web * 0.8, sheet * 0.4) * brk) * rim * uStrength;',
      '  // (core moved above the alpha line: GLSL needs every name declared before it is read)',
      '  if (a < 0.01) discard;',
      '  gl_FragColor = vec4(uFoamCol * uAmbient * 0.9, a);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
  }));
  fringe.frustumCulled = false; fringe.renderOrder = 7; fringe.name = 'hullFoam';
  fringe.visible = false; // superseded by the hull foam in ocean.js, which rides the real water surface
  group.add(fringe);

  // ---------------- spray particles ----------------
  const MAXP = 320;
  const ppos = new Float32Array(MAXP * 3);
  const palpha = new Float32Array(MAXP);
  const psize = new Float32Array(MAXP);
  const pvel = new Float32Array(MAXP * 3);
  const plife = new Float32Array(MAXP);
  const pmax = new Float32Array(MAXP);
  let cursor = 0, emitAcc = 0;

  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
  pgeo.setAttribute('aAlpha', new THREE.BufferAttribute(palpha, 1));
  pgeo.setAttribute('aSize', new THREE.BufferAttribute(psize, 1));
  pgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const sprayUniforms = {
    uFoamCol: { value: new THREE.Color(PALETTE.foam) },
    uAmbient: { value: new THREE.Color(1, 1, 1) },
    uScale: { value: 600 },
  };
  const spray = new THREE.Points(pgeo, new THREE.ShaderMaterial({
    uniforms: sprayUniforms, transparent: true, depthWrite: false,
    vertexShader: [
      'attribute float aAlpha; attribute float aSize; uniform float uScale; varying float vAlpha;',
      'void main() { vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv; }',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 uFoamCol; uniform vec3 uAmbient; varying float vAlpha;',
      'void main() {',
      '  vec2 c = gl_PointCoord - 0.5; float d = length(c);',
      '  float a = smoothstep(0.5, 0.12, d) * vAlpha;',
      '  if (a < 0.01) discard;',
      '  gl_FragColor = vec4(uFoamCol * uAmbient, a);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
  }));
  spray.frustumCulled = false;
  spray.renderOrder = 7;
  spray.name = 'spray';
  group.add(spray);

  function emit(x, y, z, vx, vy, vz, life, size) {
    const i = cursor; cursor = (cursor + 1) % MAXP;
    ppos[i * 3] = x; ppos[i * 3 + 1] = y; ppos[i * 3 + 2] = z;
    pvel[i * 3] = vx; pvel[i * 3 + 1] = vy; pvel[i * 3 + 2] = vz;
    plife[i] = life; pmax[i] = life; psize[i] = size;
  }

  let lastX = 0, lastZ = 0, haveLast = false;

  function update(dt, t, boat, ambient, camera) {
    const s = boat.state;
    const [fx, fz] = boat.forward();
    const [lx, lz] = boat.left();
    const sp = Math.abs(s.speed);
    const att = shoreAtten(Math.max(0, WORLD.seaLevel - heightAt(s.x, s.z)));

    // drop a new wake point every ~0.8 m of travel
    if (!haveLast) { lastX = s.x; lastZ = s.z; haveLast = true; }
    const moved = Math.hypot(s.x - lastX, s.z - lastZ);
    if (moved > 0.8) {
      const mx = (s.x + lastX) / 2, mz = (s.z + lastZ) / 2;
      const dx = (s.x - lastX) / moved, dz = (s.z - lastZ) / moved;
      pts.push({ x: mx - fx * 3.2, z: mz - fz * 3.2, nx: dz, nz: -dx, t0: t, strength: Math.min(1, sp / 7) });
      if (pts.length > MAX_PTS) pts.shift();
      lastX = s.x; lastZ = s.z;
    }
    while (pts.length && t - pts[0].t0 > LIFE) pts.shift();

    // rebuild the three bands on the live water surface
    const n = pts.length;
    for (let i = 0; i < MAX_PTS; i++) {
      const p = i < n ? pts[i] : null;
      const base = i * 6;
      if (!p) { for (let k = 0; k < 6; k++) alpha[base + k] = 0; continue; }
      const age = t - p.t0;
      const lifeT = 1 - age / LIFE;
      const w = 1.3 + age * 1.25;
      const aArm = Math.pow(Math.max(0, lifeT), 1.4) * p.strength * 0.85 * Math.min(1, age * 3);
      const aCore = Math.pow(Math.max(0, 1 - age / 3.6), 2) * p.strength * 0.95;
      const offs = [w * 0.45, w, -w * 0.45, -w, -0.55, 0.55];
      const alphas = [aArm, aArm, aArm, aArm, aCore, aCore];
      for (let k = 0; k < 6; k++) {
        const o = offs[k];
        const x = p.x + p.nx * o, z = p.z + p.nz * o;
        const v = (base + k) * 3;
        pos[v] = x;
        pos[v + 1] = waveHeight(x, z, t, att) + 0.06;
        pos[v + 2] = z;
        uv[(base + k) * 2] = k % 2;
        uv[(base + k) * 2 + 1] = i / MAX_PTS;
        alpha[base + k] = alphas[k];
      }
    }
    wgeo.attributes.position.needsUpdate = true;
    wgeo.attributes.uv.needsUpdate = true;
    wgeo.attributes.aAlpha.needsUpdate = true;
    wgeo.setDrawRange(0, Math.max(0, (n - 1) * 18));

    const spn = Math.min(1, sp / 6);
    // hull ribbons ride the same wave field as the ocean mesh
    const placeRibbon = (rb, lift, wBase, wGain) => {
      for (let i = 0; i <= RING_N; i++) {
        const p = ring[i];
        for (let k = 0; k < 2; k++) {
          const d = k ? (wBase + wGain * spn) * wgt[i] : -rb.inset;
          const ux = p.x + p.nx * d, uz = p.z + p.nz * d;
          const x = s.x + ux * lx + uz * fx, z = s.z + ux * lz + uz * fz;
          const v = (i * 2 + k) * 3;
          rb.pos[v] = x;
          rb.pos[v + 1] = waveHeight(x, z, t, att) + lift;
          rb.pos[v + 2] = z;
        }
      }
      rb.geo.attributes.position.needsUpdate = true;
    };
    placeRibbon(haloRb, 0.03, 1.5, 1.4);
    placeRibbon(fringeRb, 0.1, 0.85, 1.5);
    // reflection crescent: widest where the hull faces the camera, nothing on the far side
    const cx = camera.position.x - s.x, cz = camera.position.z - s.z;
    const cl = Math.hypot(cx, cz) || 1;
    const tx = cx / cl, tz = cz / cl;
    for (let i = 0; i <= RING_N; i++) {
      const p = ring[i];
      const wx = p.nx * lx + p.nz * fx, wz = p.nx * lz + p.nz * fz;
      const facing = Math.max(0, wx * tx + wz * tz);
      const wOut = 0.3 + 2.6 * Math.pow(facing, 1.6);
      for (let k = 0; k < 2; k++) {
        const d = k ? wOut : -0.15;
        const ux = p.x + p.nx * d, uz = p.z + p.nz * d;
        const x = s.x + ux * lx + uz * fx, z = s.z + ux * lz + uz * fz;
        const v = (i * 2 + k) * 3;
        reflRb.pos[v] = x;
        reflRb.pos[v + 1] = waveHeight(x, z, t, att) + 0.02;
        reflRb.pos[v + 2] = z;
      }
    }
    reflRb.geo.attributes.position.needsUpdate = true;
    reflUniforms.uTime.value = t;
    reflUniforms.uAmbient.value.copy(ambient);
    fringeUniforms.uTime.value = t;
    fringeUniforms.uAmbient.value.copy(ambient);
    fringeUniforms.uStrength.value = 0.88 + 0.12 * spn;

    // spray: bow sheets when moving, churn at the stern
    if (sp > 1.8) {
      emitAcc += dt * (18 + sp * 9);
      while (emitAcc >= 1) {
        emitAcc -= 1;
        const side = Math.random() < 0.5 ? 1 : -1;
        const along = 3.4 + Math.random() * 1.2;
        const bx = s.x + fx * along + lx * side * 0.9, bz = s.z + fz * along + lz * side * 0.9;
        const out = 1.6 + sp * 0.38;
        emit(
          bx, s.y + 0.5, bz,
          fx * sp * 0.55 + lx * side * out + (Math.random() - 0.5) * 1.2,
          1.6 + sp * 0.26 + Math.random() * 1.2,
          fz * sp * 0.55 + lz * side * out + (Math.random() - 0.5) * 1.2,
          0.55 + Math.random() * 0.5, 0.16 + Math.random() * 0.2,
        );
        if (Math.random() < 0.6) {
          const sx = s.x - fx * 4.4 + (Math.random() - 0.5) * 1.6, sz = s.z - fz * 4.4 + (Math.random() - 0.5) * 1.6;
          emit(sx, s.y + 0.15, sz, -fx * sp * 0.2 + (Math.random() - 0.5) * 1.4, 0.9 + Math.random() * 1.3,
            -fz * sp * 0.2 + (Math.random() - 0.5) * 1.4, 0.45 + Math.random() * 0.4, 0.13 + Math.random() * 0.16);
        }
      }
    }
    for (let i = 0; i < MAXP; i++) {
      if (plife[i] <= 0) { palpha[i] = 0; continue; }
      plife[i] -= dt;
      pvel[i * 3 + 1] -= WORLD.gravity * dt;
      ppos[i * 3] += pvel[i * 3] * dt;
      ppos[i * 3 + 1] += pvel[i * 3 + 1] * dt;
      ppos[i * 3 + 2] += pvel[i * 3 + 2] * dt;
      const k = Math.max(0, plife[i] / (pmax[i] || 1));
      palpha[i] = Math.min(1, k * 1.6) * 0.8;
    }
    pgeo.attributes.position.needsUpdate = true;
    pgeo.attributes.aAlpha.needsUpdate = true;
    pgeo.attributes.aSize.needsUpdate = true;

    wakeUniforms.uTime.value = t;
    wakeUniforms.uAmbient.value.copy(ambient);
    sprayUniforms.uAmbient.value.copy(ambient);
  }

  function setPixelScale(v) { sprayUniforms.uScale.value = v; }

  return { group, update, setPixelScale, get wakePoints() { return pts.length; }, reset() { pts.length = 0; haveLast = false; } };
}
