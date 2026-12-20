import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

/* ================================================================
   Skyline Rush 3D v2
   Modes: Endless · Race vs AI (8 racers) · Online PvP rooms
          (PeerJS/WebRTC, room codes) · Local Wi-Fi LAN rooms
          (WebSocket server in /server)
   - All models/textures/sounds are procedural => royalty-free.
   - Optimisation: instanced scenery, pooled traffic/coins/
     particles, shared geometry+materials, capped pixel ratio,
     auto quality scaling, one 1024px shadow map, fog culling,
     throttled HUD + 10 Hz network state (positions only).
   ================================================================ */

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

const CARS = [
  { id: 'db10', name: 'Aston DB10', color: 0xc7ccd4, top: 72, accel: 20, grip: 15, blurb: 'Real 3D model · V12 grand tourer' },
  { id: 'falcon', name: 'Falcon GT', color: 0xffb703, top: 64, accel: 18, grip: 15.5, blurb: 'Balanced all-rounder' },
  { id: 'viper', name: 'Viper X', color: 0xff2e63, top: 75, accel: 21, grip: 13, blurb: 'Fastest, twitchy steering' },
  { id: 'atlas', name: 'Atlas SUV', color: 0x00b4d8, top: 56, accel: 15, grip: 18.5, blurb: 'Stable, forgiving, tough' },
];
const PAINTS = [null, 0xffb703, 0xff2e63, 0x00d4ff, 0x7c5cff, 0x2ee66b, 0xf5f7fa, 0x14151a, 0xff6b00];
const TRAFFIC_COLORS = [0xe8e8ec, 0x9aa5b1, 0x355070, 0x6d597a, 0xb56576, 0x2a9d8f, 0xe9c46a, 0xf4a261];
const LANES = [-4.9, -1.65, 1.65, 4.9];
const ROAD_HALF = 6.6;
const RACE_LENGTH = 3000; // metres

/* persistent garage */
const save = JSON.parse(localStorage.getItem('skyline-rush-save') || '{}');
const garage = {
  wallet: save.wallet ?? 250,
  paint: save.paint ?? 0,
  upgrades: Object.assign({ top: 0, accel: 0, nitro: 0, grip: 0 }, save.upgrades),
  name: save.name || '',
};
function persist() {
  localStorage.setItem('skyline-rush-save', JSON.stringify(garage));
  $('wallet').textContent = garage.wallet;
}
const UPGRADE_DEFS = [
  ['top', '🚀 Top speed'], ['accel', '⚡ Acceleration'],
  ['nitro', '🔥 Nitro'], ['grip', '🛞 Handling'],
];
const upgradeCost = (lvl) => 100 + lvl * 150;

/* ---------- renderer / scene: sunset city ---------- */
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: true, powerPreference: 'high-performance' });
let quality = 'auto';
let pixelCap = Math.min(devicePixelRatio || 1, 2);
renderer.setPixelRatio(pixelCap);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x0a1026, 55, 215);
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
}
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 320);
camera.position.set(0, 5.2, 10.5);

const hemi = new THREE.HemisphereLight(0x8fb7ff, 0x141a2e, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xaac8ff, 1.5);
sun.position.set(-26, 24, -40);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 22, bottom: -34, far: 110 });
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xffc9a3, 1.15);
fill.position.set(14, 20, 34);
scene.add(fill);
/* bloom: neon glow (auto-disabled if frame rate drops) */
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.85, 0.55, 0.72);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
let bloomOn = true;

/* gradient sky dome + sun glow (shader, no texture download) */
const skyUniforms = {
  uHorizon: { value: new THREE.Color(0xfa5c38) },
  uMid: { value: new THREE.Color(0x29246b) },
  uTop: { value: new THREE.Color(0x040821) },
};
{
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(300, 24, 14),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `varying vec3 vP;
        uniform vec3 uHorizon; uniform vec3 uMid; uniform vec3 uTop;
        void main(){
          float h = clamp(normalize(vP).y, -0.08, 1.0);
          vec3 c = h < 0.28 ? mix(uHorizon, uMid, smoothstep(0.0, 0.28, h))
                            : mix(uMid, uTop, smoothstep(0.28, 0.85, h));
          gl_FragColor = vec4(c, 1.0);
        }`,
    })
  );
  scene.add(sky);
}
function glowSprite(color, size, opacity = 0.8) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(c), color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  sp.scale.set(size, size, 1);
  return sp;
}
const sunGlow = glowSprite(0xff7a3c, 80, 0.8);
sunGlow.position.set(-70, 26, -235);
scene.add(sunGlow);

/* procedural canvas textures */
function canvasTexture(w, h, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const asphaltTex = canvasTexture(256, 256, (g, w, h) => {
  g.fillStyle = '#14161d'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 5200; i++) {
    g.fillStyle = `rgba(${140 + Math.random() * 80},${145 + Math.random() * 80},${160 + Math.random() * 80},${Math.random() * 0.16})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
  }
  g.fillStyle = 'rgba(0,0,0,.22)';
  for (let i = 0; i < 14; i++) g.fillRect(Math.random() * w, 0, rand(4, 18), h);
  for (let i = 0; i < 46; i++) { // wet streaks / puddle sheen
    g.fillStyle = `rgba(150,190,255,${rand(0.04, 0.13)})`;
    g.fillRect(Math.random() * w, Math.random() * h, rand(2, 7), rand(24, 90));
  }
}, 2, 60);
const buildingTex = canvasTexture(128, 256, (g, w, h) => {
  g.fillStyle = '#11182b'; g.fillRect(0, 0, w, h);
  for (let y = 8; y < h - 10; y += 17) for (let x = 8; x < w - 10; x += 16) {
    const lit = Math.random() < 0.58;
    g.fillStyle = lit ? ['#ffd98a','#7df9ff','#ff7ad9','#ffb37a','#e8f4ff'][(Math.random()*5)|0] : '#1c2742';
    g.fillRect(x, y, 10, 11);
  }
});
buildingTex.repeat.set(2, 6);
function billboardTexture(text, bg, fg) {
  return canvasTexture(192, 640, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, bg); grad.addColorStop(1, '#140b2e');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 7; g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = fg; g.font = '900 58px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = fg; g.shadowBlur = 22;
    const letters = text.replace(/\s/g, '').split('');
    letters.forEach((ch, i) => g.fillText(ch, w / 2, (h / (letters.length + 1)) * (i + 1)));
  });
}

/* ---------- shared geometry / materials ---------- */
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 18, 12),
  wheel: new THREE.CylinderGeometry(0.37, 0.37, 0.32, 18),
  coin: new THREE.CylinderGeometry(0.55, 0.55, 0.12, 18),
  cone: new THREE.ConeGeometry(1, 1, 8),
  trunk: new THREE.CylinderGeometry(0.14, 0.19, 1, 6),
  pole: new THREE.CylinderGeometry(0.07, 0.07, 1, 6),
  dash: new THREE.BoxGeometry(0.18, 0.02, 2.4),
  plane: new THREE.PlaneGeometry(1, 1),
  torus: new THREE.TorusGeometry(0.34, 0.035, 8, 24),
  rock: new THREE.IcosahedronGeometry(1, 0),
};
const matCache = new Map();
function mat(color, rough = 0.55, metal = 0.25) {
  const key = `${color}|${rough}|${metal}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }));
  return matCache.get(key);
}
function paintMat(color) {
  const key = `paint|${color}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshPhysicalMaterial({
    color, roughness: 0.16, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.25,
  }));
  return matCache.get(key);
}
const MAT = {
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0d1526, roughness: 0.08, metalness: 0.4, clearcoat: 1 }),
  tyre: mat(0x121318, 0.95, 0),
  hub: mat(0xe2e8f2, 0.22, 0.9),
  chrome: mat(0xb9c4d6, 0.25, 0.85),
  carbon: mat(0x1a1c22, 0.45, 0.6),
  brake: mat(0xc22e2e, 0.4, 0.5),
  headlight: new THREE.MeshStandardMaterial({ color: 0xfff6c9, emissive: 0xffe9a0, emissiveIntensity: 2.4 }),
  taillight: new THREE.MeshStandardMaterial({ color: 0x7a0d1d, emissive: 0xff1e3c, emissiveIntensity: 2.0 }),
  coin: new THREE.MeshStandardMaterial({ color: 0xffc400, emissive: 0x9a6200, emissiveIntensity: 0.7, roughness: 0.22, metalness: 0.9 }),
  nitroFlame: new THREE.MeshBasicMaterial({ color: 0x37c8ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  beam: new THREE.MeshBasicMaterial({ color: 0xfff2bb, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
};
function part(parent, geo, material, x, y, z, sx, sy, sz, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = shadow;
  parent.add(m); return m;
}

/* ---------- detailed procedural car factory (royalty-free) ---------- */
function createCar(color, { sporty = true, truck = false, glow = false } = {}) {
  const car = new THREE.Group();
  const body = paintMat(color);
  const g = new THREE.Group(); car.add(g);

  if (truck) {
    part(g, GEO.box, body, 0, 1.02, 0.45, 2.08, 1.28, 3.35);
    part(g, GEO.box, MAT.carbon, 0, 0.34, 0.45, 2.12, 0.3, 3.4);
    part(g, GEO.box, body, 0, 0.82, -1.95, 2.02, 1.0, 1.3);
    const shield = part(g, GEO.box, MAT.glass, 0, 1.18, -2.32, 1.82, 0.52, 0.5);
    shield.rotation.x = 0.18;
    part(g, GEO.box, MAT.chrome, 0, 0.52, -2.62, 1.7, 0.34, 0.08); // grille
  } else {
    // sculpted body: layered, tapered volumes instead of one slab
    part(g, GEO.box, body, 0, 0.46, 0.1, 1.94, 0.5, 4.3);
    const nose = part(g, GEO.sphere, body, 0, 0.42, -2.02, 1.86, 0.62, 1.25);
    nose.rotation.x = 0.08;
    part(g, GEO.sphere, body, 0, 0.58, 1.95, 1.92, 0.78, 1.15);        // rear haunches
    for (const s of [-1, 1]) {
      part(g, GEO.sphere, body, s * 0.88, 0.52, -1.42, 0.42, 0.55, 1.25); // front fenders
      part(g, GEO.sphere, body, s * 0.9, 0.56, 1.45, 0.46, 0.62, 1.35);   // rear fenders
      part(g, GEO.box, MAT.carbon, s * 0.99, 0.3, 0, 0.08, 0.22, 2.2);     // side skirts
      const mirror = part(g, GEO.box, body, s * 1.06, 0.94, -0.62, 0.24, 0.13, 0.16);
      mirror.rotation.y = s * 0.25;
    }
    const cabin = part(g, GEO.sphere, MAT.glass, 0, 0.82, 0.28, 1.58, 0.72, 2.35);
    cabin.rotation.x = sporty ? 0.05 : 0;
    part(g, GEO.box, body, 0, 1.12, 0.5, 1.34, 0.08, 1.3);              // roof panel
    part(g, GEO.box, MAT.carbon, 0, 0.3, -2.42, 1.72, 0.2, 0.34);       // front splitter
    for (const s of [-1, 1]) { // angular aero blades + canards
      const blade = part(g, GEO.box, MAT.carbon, s * 1.0, 0.52, 0.55, 0.09, 0.34, 1.9);
      blade.rotation.x = 0.1;
      const canard = part(g, GEO.box, MAT.carbon, s * 0.98, 0.44, -2.2, 0.34, 0.05, 0.5);
      canard.rotation.z = s * 0.28;
      const intake = part(g, GEO.box, MAT.carbon, s * 0.97, 0.62, 1.05, 0.1, 0.42, 0.95);
      intake.rotation.x = -0.12;
    }
    part(g, GEO.box, MAT.carbon, 0, 0.52, -2.38, 1.25, 0.3, 0.1);       // intake
    if (sporty) {
      const wing = part(g, GEO.box, MAT.carbon, 0, 1.0, 2.18, 1.92, 0.07, 0.46);
      wing.rotation.x = -0.1;
      for (const s of [-1, 1]) part(g, GEO.box, MAT.carbon, s * 0.74, 0.78, 2.18, 0.09, 0.42, 0.14);
      part(g, GEO.box, MAT.carbon, 0, 0.3, 2.3, 1.74, 0.3, 0.18);       // diffuser
      for (let f = -2; f <= 2; f++) part(g, GEO.box, MAT.carbon, f * 0.32, 0.26, 2.42, 0.05, 0.34, 0.3); // diffuser fins
      for (const s of [-1, 1]) {                                        // exhausts
        const ex = part(g, GEO.wheel, MAT.chrome, s * 0.46, 0.36, 2.42, 0.34, 0.5, 0.34);
        ex.rotation.x = Math.PI / 2;
      }
    }
  }
  const fz = truck ? -2.62 : -2.44, rz = truck ? 2.14 : 2.34;
  for (const s of [-1, 1]) {
    const hl = part(g, GEO.box, MAT.headlight, s * 0.63, 0.56, fz, 0.5, 0.15, 0.09, false);
    hl.rotation.y = -s * 0.18;
    part(g, GEO.box, MAT.taillight, s * 0.6, 0.66, rz, 0.52, 0.13, 0.08, false);
  }
  if (!truck) part(g, GEO.box, MAT.taillight, 0, 0.66, rz, 0.72, 0.07, 0.06, false); // light bar

  if (glow) { // player/opponent dressing: underglow + headlight beams + glow sprites
    const under = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    under.rotation.x = -Math.PI / 2; under.position.y = 0.04; under.scale.set(2.7, 5.2, 1);
    car.add(under);
    for (const s of [-1, 1]) {
      const beam = new THREE.Mesh(GEO.cone, MAT.beam);
      beam.rotation.x = Math.PI / 2 + 0.05;
      beam.position.set(s * 0.63, 0.52, fz - 4.4);
      beam.scale.set(1.15, 8.8, 0.6);
      car.add(beam);
      const sp = glowSprite(0xffe9a0, 1.15, 0.75);
      sp.material.fog = true;
      sp.position.set(s * 0.63, 0.56, fz - 0.12);
      car.add(sp);
    }
    const tail = glowSprite(0xff2e4d, 1.7, 0.55);
    tail.material.fog = true; tail.position.set(0, 0.66, rz + 0.15);
    car.add(tail);
  }

  const blob = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.025; blob.scale.set(2.75, 5.3, 1);
  car.add(blob);
  const wheels = [], frontWheels = [];
  for (const [x, z, front] of [[-0.94, -1.45, 1], [0.94, -1.45, 1], [-0.94, 1.45, 0], [0.94, 1.45, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.37, z);
    const spin = new THREE.Group(); pivot.add(spin);
    const tyre = new THREE.Mesh(GEO.wheel, MAT.tyre);
    tyre.rotation.z = Math.PI / 2; tyre.castShadow = true; spin.add(tyre);
    const ring = new THREE.Mesh(GEO.torus, new THREE.MeshStandardMaterial({
      color: 0x111111, emissive: color, emissiveIntensity: 1.1, roughness: 0.4 }));
    ring.rotation.y = Math.PI / 2; ring.position.x = x > 0 ? 0.17 : -0.17;
    spin.add(ring);
    const disc = new THREE.Mesh(GEO.wheel, MAT.brake);
    disc.rotation.z = Math.PI / 2; disc.scale.set(0.62, 0.9, 0.62); spin.add(disc);
    for (let i = 0; i < 5; i++) { // rim spokes
      const spoke = new THREE.Mesh(GEO.box, MAT.hub);
      spoke.scale.set(0.34, 0.62, 0.09);
      spoke.rotation.x = (i / 5) * Math.PI * 2;
      spoke.position.x = x > 0 ? 0.15 : -0.15;
      spin.add(spoke);
    }
    car.add(pivot); wheels.push(spin);
    if (front) frontWheels.push(pivot);
  }
  const flames = new THREE.Group();
  for (const s of [-1, 1]) {
    const f = new THREE.Mesh(GEO.cone, MAT.nitroFlame);
    f.rotation.x = -Math.PI / 2; f.position.set(s * 0.46, 0.36, 3.0); f.scale.set(0.26, 1.25, 0.26);
    flames.add(f);
    const sp = glowSprite(0x37c8ff, 1.3, 0.8); sp.material.fog = true;
    sp.position.set(s * 0.46, 0.36, 2.55); flames.add(sp);
  }
  flames.visible = false; car.add(flames);
  car.userData = { bodyG: g, wheels, frontWheels, flames };
  return car;
}
function nameTag(text, color = '#ffffff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d');
  g.font = '800 30px system-ui, sans-serif'; g.textAlign = 'center';
  g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 7;
  g.fillStyle = color; g.fillText(text.slice(0, 14), 128, 38);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false,
  }));
  sp.scale.set(3.4, 0.74, 1); sp.position.y = 2.05;
  return sp;
}

/* ---------- world ---------- */
const WORLD_LEN = 220;
const cityStatic = [], groundMats = [], mountainMats = [];
let asphaltMesh = null;
{
  const asphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF * 2 + 1.8, WORLD_LEN + 70),
    new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.08, metalness: 0.62, envMapIntensity: 1.7 })
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.z = -WORLD_LEN / 2 + 20;
  asphalt.receiveShadow = true;
  asphaltMesh = asphalt;
  scene.add(asphalt);
  for (const s of [-1, 1]) {
    const gMat = mat(0x10182a, 1, 0); groundMats.push(gMat);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(110, WORLD_LEN + 70), gMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(s * (ROAD_HALF + 55.9), -0.03, -WORLD_LEN / 2 + 20);
    ground.receiveShadow = true; scene.add(ground);
    const walk = new THREE.Mesh(GEO.box, mat(0x232c44, 0.85, 0.1));
    walk.scale.set(2.4, 0.14, WORLD_LEN + 70);
    walk.position.set(s * (ROAD_HALF + 1.9), 0.07, -WORLD_LEN / 2 + 20);
    walk.receiveShadow = true; scene.add(walk); cityStatic.push(walk);
    const edge = new THREE.Mesh(GEO.box, mat(0xf5f7fa, 0.7, 0));
    edge.scale.set(0.22, 0.02, WORLD_LEN + 70);
    edge.position.set(s * (ROAD_HALF - 0.25), 0.012, -WORLD_LEN / 2 + 20);
    scene.add(edge); cityStatic.push(edge);
    const rail = new THREE.Mesh(GEO.box, MAT.chrome);
    rail.scale.set(0.1, 0.3, WORLD_LEN + 70);
    rail.position.set(s * (ROAD_HALF + 0.85), 0.58, -WORLD_LEN / 2 + 20);
    scene.add(rail); cityStatic.push(rail);
  }
  const mMat = mat(0x16203e, 1, 0); mountainMats.push(mMat);
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(GEO.cone, mMat);
    m.position.set((i % 2 ? 1 : -1) * rand(58, 100), 0, -70 - i * 24);
    m.scale.set(rand(28, 46), rand(20, 36), rand(28, 46));
    scene.add(m);
  }
}
function makeInstanced(geo, material, count, shadow = false) {
  const mesh = new THREE.InstancedMesh(geo, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = shadow; mesh.frustumCulled = false;
  scene.add(mesh); return mesh;
}
const dummy = new THREE.Object3D();
const scenery = [];
let canopyMat = null, cloudMat = null;
const addScenery = (mesh, items, kind = 'both') => scenery.push({ mesh, items, kind });
{ // lane dashes
  const items = [];
  for (const x of [-3.27, 0, 3.27]) for (let i = 0; i < 28; i++) items.push({ x, y: 0.015, off: i * 8, sx: 1, sy: 1, sz: 1 });
  addScenery(makeInstanced(GEO.dash, mat(0xf8fafc, 0.7, 0), items.length), items);
}
{ // red/white barrier blocks
  const items = [], mesh = makeInstanced(GEO.box, new THREE.MeshStandardMaterial({ roughness: 0.7 }), 56);
  for (let i = 0; i < 56; i++) {
    const side = i % 2 ? 1 : -1;
    items.push({ x: side * (ROAD_HALF + 0.85), y: 0.24, off: Math.floor(i / 2) * 8, sx: 0.42, sy: 0.48, sz: 2.2 });
    mesh.setColorAt(i, new THREE.Color(i % 4 < 2 ? 0xd7263d : 0xf5f7fa));
  }
  mesh.instanceColor.needsUpdate = true;
  addScenery(mesh, items);
}
{ // trees
  const trunks = [], canopies = [];
  for (let i = 0; i < 80; i++) {
    const x = (i % 2 ? 1 : -1) * rand(11, 30), off = rand(0, WORLD_LEN), s = rand(0.85, 1.75);
    trunks.push({ x, y: 0.7 * s, off, sx: s, sy: 1.4 * s, sz: s });
    canopies.push({ x, y: 2.75 * s, off, sx: 3.1 * s, sy: 3.3 * s, sz: 3.1 * s });
  }
  addScenery(makeInstanced(GEO.trunk, mat(0x5d4030, 1, 0), trunks.length), trunks);
  canopyMat = mat(0x14352a, 0.95, 0);
  addScenery(makeInstanced(GEO.sphere, canopyMat, canopies.length, true), canopies);
}
{ // lit city buildings
  const items = [];
  const mesh = makeInstanced(GEO.box,
    new THREE.MeshStandardMaterial({ map: buildingTex, emissive: 0xffca7a, emissiveMap: buildingTex, emissiveIntensity: 0.85, roughness: 0.85 }),
    46, true);
  const palette = [0xbfcbe8, 0x9fb4dd, 0xd8c2e8, 0xa8c8e0, 0xe8c8d8].map(c => new THREE.Color(c));
  for (let i = 0; i < 46; i++) {
    const h = rand(12, 42);
    items.push({ x: (i % 2 ? 1 : -1) * rand(16.5, 34), y: h / 2, off: rand(0, WORLD_LEN), sx: rand(7, 12), sy: h, sz: rand(7, 12) });
    mesh.setColorAt(i, pick(palette));
  }
  mesh.instanceColor.needsUpdate = true;
  addScenery(mesh, items, 'city');
}
{ // lamp posts + glowing heads
  const poles = [], heads = [];
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1, off = i * (WORLD_LEN / 26);
    poles.push({ x: side * (ROAD_HALF + 1.6), y: 2.7, off, sx: 1, sy: 5.4, sz: 1 });
    heads.push({ x: side * (ROAD_HALF + 0.9), y: 5.45, off, sx: 1.5, sy: 0.16, sz: 0.34 });
  }
  addScenery(makeInstanced(GEO.pole, MAT.chrome, poles.length), poles, 'city');
  addScenery(makeInstanced(GEO.box,
    new THREE.MeshStandardMaterial({ color: 0xfff1c4, emissive: 0xffdf94, emissiveIntensity: 2.6 }), heads.length), heads, 'city');
}
{ // clouds
  const items = [];
  for (let i = 0; i < 26; i++) items.push({
    x: rand(-110, 110), y: rand(34, 58), off: rand(0, WORLD_LEN),
    sx: rand(18, 42), sy: rand(2.4, 4.5), sz: rand(7, 13),
  });
  addScenery(makeInstanced(GEO.sphere,
    cloudMat = new THREE.MeshStandardMaterial({ color: 0x2a3a66, transparent: true, opacity: 0.3, roughness: 1 }), items.length), items);
}
{ // neon edge strips — cyan left, magenta right
  for (const [side, color] of [[-1, 0x00e5ff], [1, 0xff2e88]]) {
    const items = [];
    for (let i = 0; i < 28; i++) items.push({ x: side * (ROAD_HALF + 0.28), y: 0.09, off: i * 8, sx: 0.14, sy: 0.14, sz: 4.6 });
    addScenery(makeInstanced(GEO.box,
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2 }), items.length), items, 'city');
  }
}
{ // neon reflections smeared on the wet asphalt
  const items = [];
  const mesh = makeInstanced(GEO.plane, new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false,
  }), 64);
  const cols = [0x00e5ff, 0xff2e88, 0xff9500, 0x7c5cff, 0x00ffa3].map(c => new THREE.Color(c));
  for (let i = 0; i < 64; i++) {
    const side = i % 2 ? 1 : -1;
    items.push({ x: side * rand(2.2, 6.1), y: 0.03, off: rand(0, WORLD_LEN),
      sx: rand(0.7, 1.7), sy: rand(7, 15), sz: 1, rx: -Math.PI / 2 });
    mesh.setColorAt(i, pick(cols));
  }
  mesh.instanceColor.needsUpdate = true;
  addScenery(mesh, items, 'city');
}
{ // tire stacks along the barriers
  const items = [];
  for (let i = 0; i < 28; i++) {
    const side = i % 2 ? 1 : -1;
    items.push({ x: side * (ROAD_HALF + 1.75), y: 0.45, off: Math.floor(i / 2) * 16 + 6, sx: 1.15, sy: 0.9, sz: 1.15 });
  }
  addScenery(makeInstanced(GEO.wheel, mat(0x17181e, 0.95, 0), items.length), items, 'city');
}
{ // rolling hills + rocks for Slow Roads scenic mode
  const hills = [], mesh = makeInstanced(GEO.sphere,
    new THREE.MeshStandardMaterial({ roughness: 1 }), 44);
  const greens = [0x5d8f4e, 0x6fa356, 0x4c7a42, 0x86b364, 0x77995a].map(c => new THREE.Color(c));
  for (let i = 0; i < 44; i++) {
    const side = i % 2 ? 1 : -1, sc = rand(16, 42);
    hills.push({ x: side * rand(24, 78), y: -sc * rand(0.32, 0.45), off: rand(0, WORLD_LEN),
      sx: sc, sy: sc * rand(0.42, 0.62), sz: sc });
    mesh.setColorAt(i, pick(greens));
  }
  mesh.instanceColor.needsUpdate = true;
  addScenery(mesh, hills, 'scenic');
  const rocks = [];
  for (let i = 0; i < 36; i++)
    rocks.push({ x: (i % 2 ? 1 : -1) * rand(9.5, 20), y: 0.3, off: rand(0, WORLD_LEN),
      sx: rand(0.7, 2.2), sy: rand(0.6, 1.6), sz: rand(0.7, 2.2) });
  addScenery(makeInstanced(GEO.rock, mat(0x8a8d94, 1, 0), rocks.length, true), rocks, 'scenic');
}
/* Slow Roads scenic mode: winding road through hills */
let scenic = false;
const roadCenter = d => 15 * Math.sin(d * 0.0038) + 8 * Math.sin(d * 0.0015 + 1.7);
const roadSlope = d => (roadCenter(d + 4) - roadCenter(d - 4)) / 8;
const scenicRoad = makeInstanced(GEO.plane,
  new THREE.MeshStandardMaterial({ color: 0x3c4149, roughness: 0.82, metalness: 0.04 }), 64);
scenicRoad.receiveShadow = true;
const scenicEdges = makeInstanced(GEO.plane,
  new THREE.MeshStandardMaterial({ color: 0xf5f7fa, roughness: 0.7 }), 128);
function updateScenicRoad(distance) {
  for (let i = 0; i < 64; i++) {
    const ahead = i * 4 - 14, d = distance + ahead;
    dummy.position.set(roadCenter(d), 0.012, -ahead);
    dummy.scale.set(ROAD_HALF * 2 + 1.6, 4.7, 1);
    dummy.rotation.set(-Math.PI / 2, 0, -Math.atan(roadSlope(d)));
    dummy.updateMatrix();
    scenicRoad.setMatrixAt(i, dummy.matrix);
    for (let e = 0; e < 2; e++) {
      dummy.position.x += (e ? 1 : -1) * (ROAD_HALF - 0.3);
      dummy.position.y = 0.025;
      dummy.scale.set(0.22, 4.7, 1);
      dummy.updateMatrix();
      scenicEdges.setMatrixAt(i * 2 + e, dummy.matrix);
      dummy.position.x -= (e ? 1 : -1) * (ROAD_HALF - 0.3);
    }
  }
  scenicRoad.instanceMatrix.needsUpdate = true;
  scenicEdges.instanceMatrix.needsUpdate = true;
}
function setTheme(toScenic) {
  scenic = toScenic;
  for (const { mesh, kind } of scenery)
    mesh.visible = kind === 'both' || (toScenic ? kind === 'scenic' : kind === 'city');
  for (const m of cityStatic) m.visible = !toScenic;
  for (const b of billboards) b.grp.visible = !toScenic;
  asphaltMesh.visible = !toScenic;
  scenicRoad.visible = scenicEdges.visible = toScenic;
  rain.visible = !toScenic;
  bloomPass.strength = toScenic ? 0.25 : 0.85;
  if (toScenic) { // Slow Roads golden-hour countryside
    skyUniforms.uHorizon.value.set(0xffd9a0);
    skyUniforms.uMid.value.set(0x9fc7e8);
    skyUniforms.uTop.value.set(0x4a90d9);
    scene.fog.color.set(0xcfe0ea); scene.fog.near = 90; scene.fog.far = 290;
    hemi.color.set(0xcfe8ff); hemi.groundColor.set(0x6a8f5a); hemi.intensity = 1.15;
    sun.color.set(0xffe3b3); sun.intensity = 2.4;
    fill.color.set(0xffffff); fill.intensity = 0.55;
    sunGlow.material.color.set(0xffdf9e);
    groundMats.forEach(m => m.color.set(0x6f9a52));
    mountainMats.forEach(m => m.color.set(0x7d94b8));
    if (canopyMat) canopyMat.color.set(0x3e7d3a);
    if (cloudMat) { cloudMat.color.set(0xffffff); cloudMat.opacity = 0.75; }
  } else { // neon night city
    skyUniforms.uHorizon.value.set(0xfa5c38);
    skyUniforms.uMid.value.set(0x29246b);
    skyUniforms.uTop.value.set(0x040821);
    scene.fog.color.set(0x0a1026); scene.fog.near = 55; scene.fog.far = 215;
    hemi.color.set(0x8fb7ff); hemi.groundColor.set(0x141a2e); hemi.intensity = 0.85;
    sun.color.set(0xaac8ff); sun.intensity = 1.5;
    fill.color.set(0xffc9a3); fill.intensity = 1.15;
    sunGlow.material.color.set(0xff7a3c);
    groundMats.forEach(m => m.color.set(0x10182a));
    mountainMats.forEach(m => m.color.set(0x16203e));
    if (canopyMat) canopyMat.color.set(0x14352a);
    if (cloudMat) { cloudMat.color.set(0x2a3a66); cloudMat.opacity = 0.3; }
  }
}
/* billboards (few, recycled by hand) */
const billboards = [];
{
  const designs = [
    ['SKYLINE', '#3b0764', '#ff7ad9'], ['NITRO ⚡', '#082f49', '#7df9ff'],
    ['TURBO', '#4a0e18', '#ffb37a'], ['HOTEL', '#052e2b', '#5eead4'],
    ['RAMEN', '#3f1d02', '#ffd166'], ['CLUB 9', '#1e1b4b', '#a5b4fc'],
    ['BAR', '#500724', '#fda4af'], ['24H', '#052e16', '#86efac'],
  ];
  for (let i = 0; i < 8; i++) {
    const [text, bg, fg] = designs[i % designs.length];
    const grp = new THREE.Group();
    const board = new THREE.Mesh(GEO.plane,
      new THREE.MeshBasicMaterial({ map: billboardTexture(text, bg, fg), side: THREE.DoubleSide }));
    board.scale.set(3.4, 10.5, 1); board.position.y = 7.2;
    const post = new THREE.Mesh(GEO.pole, MAT.chrome);
    post.scale.set(1.6, 3.4, 1.6); post.position.y = 1.7;
    grp.add(board, post);
    grp.position.x = (i % 2 ? 1 : -1) * 12.6;
    grp.rotation.y = (i % 2 ? -1 : 1) * 0.32;
    scene.add(grp);
    billboards.push({ grp, off: i * (WORLD_LEN / 8) + 12 });
  }
}
function updateScenery(distance) {
  for (const { mesh, items } of scenery) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const rel = ((it.off - distance) % WORLD_LEN + WORLD_LEN) % WORLD_LEN;
      const aheadD = distance + rel - 18;
      dummy.position.set(it.x + (scenic ? roadCenter(aheadD) : 0), it.y, 18 - rel);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.rotation.set(it.rx || 0, scenic && !it.rx ? -Math.atan(roadSlope(aheadD)) : 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  for (const b of billboards) b.grp.position.z = 18 - (((b.off - distance) % WORLD_LEN + WORLD_LEN) % WORLD_LEN);
  if (scenic) updateScenicRoad(distance);
  asphaltTex.offset.y = (distance / (WORLD_LEN + 70)) * 60 % 1;
}

/* nitro / speed particles (pooled Points) */
const P_COUNT = 260;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(P_COUNT * 3);
const pVel = new Float32Array(P_COUNT * 3);
const pLife = new Float32Array(P_COUNT);
const pCol = new Float32Array(P_COUNT * 3);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
  vertexColors: true, size: 0.17, transparent: true, opacity: 0.9,
  blending: THREE.AdditiveBlending, depthWrite: false,
}));
particles.frustumCulled = false;
scene.add(particles);
let pCursor = 0;
const _c = new THREE.Color();
function emitParticle(x, y, z, vx, vy, vz, life, color = 0x9be7ff) {
  const i = pCursor; pCursor = (pCursor + 1) % P_COUNT;
  pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3); pLife[i] = life;
  _c.set(color); pCol.set([_c.r, _c.g, _c.b], i * 3);
  pGeo.attributes.color.needsUpdate = true;
}
function updateParticles(dt) {
  for (let i = 0; i < P_COUNT; i++) {
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -50; continue; }
    pLife[i] -= dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
}

/* rain: pooled points wrapping around the camera */
const R_COUNT = 650;
const rGeo = new THREE.BufferGeometry();
const rPos = new Float32Array(R_COUNT * 3);
for (let i = 0; i < R_COUNT; i++) rPos.set([rand(-26, 26), rand(0, 22), rand(-70, 14)], i * 3);
rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
const rain = new THREE.Points(rGeo, new THREE.PointsMaterial({
  color: 0xa8d4ff, size: 0.09, transparent: true, opacity: 0.55, depthWrite: false,
}));
rain.frustumCulled = false;
scene.add(rain);
function updateRain(dt, speed) {
  for (let i = 0; i < R_COUNT; i++) {
    rPos[i * 3 + 1] -= dt * 17;
    rPos[i * 3 + 2] += dt * (speed * 0.92 + 3);
    if (rPos[i * 3 + 1] < 0 || rPos[i * 3 + 2] > 15) {
      rPos[i * 3] = state.x + rand(-26, 26);
      rPos[i * 3 + 1] = rand(13, 22);
      rPos[i * 3 + 2] = rand(-75, -18);
    }
  }
  rGeo.attributes.position.needsUpdate = true;
}

/* skid marks: pooled quads stamped by distance */
const skids = [];
for (let i = 0; i < 90; i++) {
  const m = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({
    color: 0x05060a, transparent: true, opacity: 0.5, depthWrite: false,
  }));
  m.rotation.x = -Math.PI / 2; m.scale.set(0.34, 1.5, 1); m.visible = false;
  scene.add(m);
  skids.push({ mesh: m, stamp: -999, x: 0 });
}
let skidCursor = 0, lastSkidAt = -99;
function stampSkid(x) {
  const sk = skids[skidCursor]; skidCursor = (skidCursor + 1) % skids.length;
  sk.stamp = state.distance; sk.x = x; sk.mesh.visible = true;
}
function updateSkids() {
  for (const sk of skids) {
    if (sk.stamp < 0) continue;
    const z = state.distance - sk.stamp;
    sk.mesh.visible = z < 42;
    sk.mesh.position.set(sk.x, 0.035, z);
    sk.mesh.material.opacity = 0.5 * clamp(1 - z / 42, 0, 1);
  }
}

/* pools */
const traffic = [];
for (let i = 0; i < 14; i++) {
  const truck = i % 5 === 4;
  const car = createCar(pick(TRAFFIC_COLORS), { sporty: !truck && Math.random() < 0.5, truck });
  car.visible = false; scene.add(car);
  traffic.push({ car, active: false, lane: 0, x: 0, z: 0, speed: 0, passed: false, truck });
}
const coins = [];
for (let i = 0; i < 26; i++) {
  const c = new THREE.Mesh(GEO.coin, MAT.coin);
  c.rotation.z = Math.PI / 2; c.visible = false; scene.add(c);
  coins.push({ mesh: c, active: false, x: 0, z: 0 });
}

/* ---------- game state ---------- */
const state = {
  mode: 'menu',           // menu | lobby | countdown | playing | paused | over
  gameMode: 'endless',    // endless | race | online
  carIndex: 0,
  speed: 0, steer: 0, x: 0, distance: 0,
  score: 0, coinCount: 0, nearMisses: 0,
  nitro: 1, health: 100, invulnerable: 0, shake: 0,
  best: Number(localStorage.getItem('skyline-rush-best') || 0),
  spawnTimer: 0, coinTimer: 1.2, time: 0,
  countdown: 0, position: 1, finished: false, banked: false,
};
let player = null;
const playerColor = () => PAINTS[garage.paint] ?? CARS[state.carIndex].color;
function spec() {
  const base = CARS[state.carIndex], u = garage.upgrades;
  return {
    top: base.top + u.top * 2.4, accel: base.accel + u.accel * 1.5,
    grip: base.grip + u.grip * 0.9, nitroBoost: 1.3 + u.nitro * 0.035,
    nitroDrain: 0.32 - u.nitro * 0.028,
  };
}
/* ---------- Aston Martin DB10: real GLB model (user-supplied) ----------
   Optimised from 21 MB / 514 meshes to ~2.1 MB: interior+engine stripped,
   geometry simplified, textures 512px WebP, meshopt compression.
   At runtime static meshes merge by material (~58 draw calls);
   WHEEL_LF/RF/LR/RR groups stay separate so wheels spin and steer. */
let db10Template = null, db10PaintMats = [];
function mergeMeshes(meshes, matrixFor) {
  const byMat = new Map();
  for (const mesh of meshes) {
    let geo = mesh.geometry.clone();
    for (const name of Object.keys(geo.attributes))
      if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    if (!geo.attributes.uv) {
      const n = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (geo.index) geo = geo.toNonIndexed();
    geo.applyMatrix4(matrixFor(mesh));
    const key = mesh.material.uuid;
    if (!byMat.has(key)) byMat.set(key, { material: mesh.material, geos: [] });
    byMat.get(key).geos.push(geo);
  }
  const group = new THREE.Group();
  for (const { material, geos } of byMat.values()) {
    const merged = BufferGeometryUtils.mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (!merged) continue;
    const m = new THREE.Mesh(merged, material);
    m.castShadow = true;
    group.add(m);
  }
  return group;
}
function prepareDB10(sceneRoot) {
  sceneRoot.updateMatrixWorld(true);
  const wheelNodes = [], staticMeshes = [];
  sceneRoot.traverse(o => { if (/^WHEEL_/.test(o.name)) wheelNodes.push(o); });
  const inWheel = o => { for (let n = o; n; n = n.parent) if (/^WHEEL_/.test(n.name)) return true; return false; };
  sceneRoot.traverse(o => { if (o.isMesh && !inWheel(o)) staticMeshes.push(o); });
  const model = new THREE.Group();
  model.add(mergeMeshes(staticMeshes, m => m.matrixWorld));
  const wheels = [], frontWheels = [];
  for (const node of wheelNodes) {
    const pos = new THREE.Vector3();
    node.getWorldPosition(pos);
    const pivot = new THREE.Group(); pivot.position.copy(pos);
    const spin = new THREE.Group();
    const meshes = [];
    node.traverse(o => { if (o.isMesh) meshes.push(o); });
    const inv = new THREE.Matrix4().makeTranslation(-pos.x, -pos.y, -pos.z);
    spin.add(mergeMeshes(meshes, m => inv.clone().multiply(m.matrixWorld)));
    pivot.add(spin); model.add(pivot);
    wheels.push(spin);
    if (/_[LR]F_/.test(node.name)) frontWheels.push(pivot);
  }
  const wrap = new THREE.Group();       // model nose is +Z; game nose is -Z
  wrap.rotation.y = Math.PI;
  wrap.scale.setScalar(4.75 / 4.406);
  wrap.position.y = 0.15;               // ground the tyres (bounds min y -0.14)
  wrap.add(model);
  const car = new THREE.Group();
  const bodyG = new THREE.Group(); bodyG.add(wrap); car.add(bodyG);
  const blob = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.025; blob.scale.set(2.75, 5.3, 1);
  car.add(blob);
  const glow = new THREE.Mesh(GEO.plane, new THREE.MeshBasicMaterial({
    color: 0x37c8ff, transparent: true, opacity: 0.26,
    blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.04; glow.scale.set(2.9, 5.6, 1);
  car.add(glow);
  const flames = new THREE.Group();
  for (const sd of [-1, 1]) {
    const f = new THREE.Mesh(GEO.cone, MAT.nitroFlame);
    f.rotation.x = -Math.PI / 2; f.position.set(sd * 0.46, 0.36, 3.0); f.scale.set(0.26, 1.25, 0.26);
    flames.add(f);
    const sp = glowSprite(0x37c8ff, 1.3, 0.8); sp.material.fog = true;
    sp.position.set(sd * 0.46, 0.36, 2.55); flames.add(sp);
  }
  flames.visible = false; car.add(flames);
  car.userData = { bodyG, wheels, frontWheels, flames, spinDir: 1 };
  return car;
}
{
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load('./models/aston-db10.glb', gltf => {
    gltf.scene.traverse(o => {
      if (o.isMesh && o.material && o.material.clearcoat > 0 && !db10PaintMats.includes(o.material))
        db10PaintMats.push(o.material);
    });
    db10Template = prepareDB10(gltf.scene);
    const el = document.getElementById('db10-status');
    if (el) el.textContent = 'Real 3D model · V12 grand tourer';
    if (CARS[state.carIndex].id === 'db10') buildPlayer();
  }, ev => {
    const el = document.getElementById('db10-status');
    if (el && ev.total) el.textContent = `Loading 3D model… ${Math.round(ev.loaded / ev.total * 100)}%`;
  }, () => {
    const el = document.getElementById('db10-status');
    if (el) el.textContent = 'Model failed to load — using stand-in';
  });
}
function applyDB10Paint() {
  const paint = PAINTS[garage.paint];
  for (const m of db10PaintMats) m.color.set(paint === null ? 0xffffff : paint);
}
function buildPlayer() {
  if (player) scene.remove(player);
  if (CARS[state.carIndex].id === 'db10' && db10Template) {
    applyDB10Paint();
    player = db10Template;
  } else {
    player = createCar(playerColor(), { sporty: true, glow: true });
    player.scale.setScalar(1.13);
  }
  if (!player.userData.lightsAdded) {
    player.userData.lightsAdded = true;
    const tailLight = new THREE.PointLight(0xff5a2e, 20, 15, 2);
    tailLight.position.set(0, 1.0, 3.6); player.add(tailLight);
    const headLight = new THREE.PointLight(0x66d9ff, 13, 16, 2);
    headLight.position.set(0, 0.9, -4.2); player.add(headLight);
  }
  player.position.set(state.x, 0, 0);
  scene.add(player);
}
setTheme(false);
buildPlayer();
$('best').textContent = state.best;
$('player-name').value = garage.name;

/* opponents: AI racers or remote PvP racers, same rendering path */
const opponents = []; // {id,name,car,distance,x,speed,ai,skill,laneTimer,finished}
function clearOpponents() {
  for (const o of opponents) scene.remove(o.car);
  opponents.length = 0;
}
function addOpponent(id, name, color, carIndex = 0) {
  let o = opponents.find((v) => v.id === id);
  if (o) return o;
  const car = createCar(color, { sporty: carIndex !== 2, glow: true });
  car.add(nameTag(name));
  car.visible = false;
  scene.add(car);
  o = { id, name, car, distance: 0, x: pick(LANES), speed: 0, ai: false, skill: 1, laneTimer: rand(1, 3), finished: false, targetX: 0 };
  o.targetX = o.x;
  opponents.push(o);
  return o;
}
const AI_NAMES = ['Nova', 'Rex', 'Mira', 'Kaito', 'Zara', 'Leo', 'Ivy'];
function setupAIRace() {
  clearOpponents();
  AI_NAMES.forEach((name, i) => {
    const o = addOpponent(`ai-${i}`, name, pick(TRAFFIC_COLORS.concat([0xff2e63, 0x00d4ff, 0x7c5cff])), i % 3);
    o.ai = true;
    o.skill = rand(0.86, 1.0);
    o.distance = -6 - i * 5;              // staggered grid behind/ahead mix
    if (i < 3) o.distance = 6 + i * 5;    // a few start ahead: something to chase
    o.x = o.targetX = LANES[i % 4];
  });
}
function racePosition() {
  return 1 + opponents.filter((o) => o.distance > state.distance).length;
}

/* ---------- input ---------- */
const input = { gas: false, brake: false, left: false, right: false, nitro: false };
const KEYMAP = {
  ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'nitro',
};
addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (KEYMAP[e.code]) { input[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
});
addEventListener('keyup', (e) => { if (KEYMAP[e.code]) input[KEYMAP[e.code]] = false; });
document.querySelectorAll('#touch button').forEach((btn) => {
  const key = btn.dataset.key;
  const on = (e) => { e.preventDefault(); input[key] = true; };
  const off = (e) => { e.preventDefault(); input[key] = false; };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
});

/* ---------- audio (synthesised, no files) ---------- */
const audio = { ctx: null, osc: null, gain: null, muted: false };
function initAudio() {
  if (audio.ctx || !$('sound-on').checked) return;
  try {
    audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
    audio.osc = audio.ctx.createOscillator(); audio.osc.type = 'sawtooth';
    const filter = audio.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 460;
    audio.gain = audio.ctx.createGain(); audio.gain.gain.value = 0;
    audio.osc.connect(filter).connect(audio.gain).connect(audio.ctx.destination);
    audio.osc.start();
    // ambient menu pad: slow Am-add9 chord, very quiet
    audio.padGain = audio.ctx.createGain(); audio.padGain.gain.value = 0.028;
    const padFilter = audio.ctx.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.frequency.value = 900;
    audio.padGain.connect(padFilter).connect(audio.ctx.destination);
    for (const f of [110, 164.81, 261.63, 329.63, 493.88]) {
      const o = audio.ctx.createOscillator();
      o.type = 'triangle'; o.frequency.value = f;
      o.detune.value = rand(-4, 4);
      o.connect(audio.padGain); o.start();
    }
    const lfo = audio.ctx.createOscillator(), lfoGain = audio.ctx.createGain();
    lfo.frequency.value = 0.07; lfoGain.gain.value = 320;
    lfo.connect(lfoGain).connect(padFilter.frequency); lfo.start();
  } catch { /* optional */ }
}
function beep(freq, dur = 0.12, type = 'sine', vol = 0.16) {
  if (!audio.ctx || audio.muted) return;
  const o = audio.ctx.createOscillator(), g = audio.ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audio.ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.ctx.currentTime + dur);
  o.connect(g).connect(audio.ctx.destination);
  o.start(); o.stop(audio.ctx.currentTime + dur);
}
function updateAudio() {
  if (!audio.ctx) return;
  const on = state.mode === 'playing' && !audio.muted;
  audio.gain.gain.value = on ? 0.032 + (state.speed / 80) * 0.05 : 0;
  if (audio.padGain) audio.padGain.gain.value = audio.muted ? 0 : (state.mode === 'playing' ? 0.008 : 0.028);
  audio.osc.frequency.value = 52 + state.speed * 2.7 + (input.nitro && state.nitro > 0 ? 38 : 0);
}

/* ---------- menu UI: cars, paint, upgrades ---------- */
const picker = $('car-picker');
CARS.forEach((car, i) => {
  const b = document.createElement('button');
  b.className = 'car-card' + (i === 0 ? ' selected' : '');
  b.innerHTML = `<div class="car-swatch" style="background:#${car.color.toString(16).padStart(6, '0')}">🏎️</div>
    <strong>${car.name}</strong><small>${car.id === 'db10' ? '<span id="db10-status">Loading 3D model…</span>' : car.blurb}<br>Top ${Math.round(car.top * 3.6)} km/h</small>`;
  b.onclick = () => {
    state.carIndex = i;
    picker.querySelectorAll('.car-card').forEach((el, j) => el.classList.toggle('selected', j === i));
    buildPlayer();
  };
  picker.appendChild(b);
});
PAINTS.forEach((color, i) => {
  const b = document.createElement('button');
  b.className = 'paint' + (i === garage.paint ? ' selected' : '');
  b.title = i === 0 ? 'Factory paint' : 'Paint';
  b.style.background = i === 0
    ? 'conic-gradient(#ffb703,#ff2e63,#00d4ff,#2ee66b,#ffb703)'
    : `#${color.toString(16).padStart(6, '0')}`;
  b.onclick = () => {
    garage.paint = i; persist(); buildPlayer();
    document.querySelectorAll('.paint').forEach((el, j) => el.classList.toggle('selected', j === i));
  };
  $('paint-picker').appendChild(b);
});
function renderUpgrades() {
  const wrap = $('upgrades'); wrap.innerHTML = '';
  for (const [key, label] of UPGRADE_DEFS) {
    const lvl = garage.upgrades[key];
    const b = document.createElement('button');
    b.className = 'upgrade';
    b.disabled = lvl >= 5 || garage.wallet < upgradeCost(lvl);
    b.innerHTML = `<span>${label}<br><span class="pips">${'●'.repeat(lvl)}${'○'.repeat(5 - lvl)}</span></span>
      <span class="cost">${lvl >= 5 ? 'MAX' : `🪙 ${upgradeCost(lvl)}`}</span>`;
    b.onclick = () => {
      if (garage.wallet < upgradeCost(lvl) || lvl >= 5) return;
      garage.wallet -= upgradeCost(lvl);
      garage.upgrades[key]++;
      persist(); renderUpgrades(); beep(990, 0.1);
    };
    wrap.appendChild(b);
  }
}
persist(); renderUpgrades();

$('quality').onchange = (e) => { quality = e.target.value; applyQuality(); };
function applyQuality() {
  if (quality === 'low') { pixelCap = 1; renderer.shadowMap.enabled = false; }
  else if (quality === 'high') { pixelCap = Math.min(devicePixelRatio || 1, 2); renderer.shadowMap.enabled = true; }
  else { pixelCap = Math.min(devicePixelRatio || 1, 2); renderer.shadowMap.enabled = true; }
  renderer.setPixelRatio(pixelCap);
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
}
let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text; el.style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = 0; }, 1200);
}

/* ================================================================
   Multiplayer
   Online rooms: PeerJS (WebRTC data channels). The room creator is
   the host/relay; guests connect with a 6-letter code. Works from
   the static Vercel deploy — no game server to pay for.
   LAN rooms: WebSocket to the tiny server in /server on the same
   Wi-Fi. Same message protocol, different transport.
   Protocol: hello{name,color,carIndex} · roster{players[]} ·
             start{} · state{distance,x,speed,finished} · bye{}
   ================================================================ */
const net = {
  kind: null,          // 'peer-host' | 'peer-guest' | 'lan'
  peer: null, conns: new Map(), ws: null,
  code: '', isHost: false, myId: 'me', players: new Map(),
};
const myName = () => ($('player-name').value.trim() || 'Racer').slice(0, 14);
function saveName() { garage.name = myName(); persist(); }
function netStatus(text) { $('net-status').textContent = text; }
const roomCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[(Math.random() * 31) | 0]).join('');

function netSend(msg) {
  const data = JSON.stringify(msg);
  if (net.kind === 'lan') { if (net.ws?.readyState === 1) net.ws.send(data); }
  else for (const conn of net.conns.values()) if (conn.open) conn.send(data);
}
function broadcastRoster() { // host only (peer mode)
  const players = [{ id: net.myId, name: myName(), color: playerColor(), carIndex: state.carIndex, host: true },
    ...[...net.players.values()]];
  netSend({ type: 'roster', players });
  renderLobby(players);
}
function renderLobby(players) {
  $('lobby-players').innerHTML = players
    .map((p) => `<li>${p.host ? '👑 ' : '🏎️ '}${escapeHtml(p.name)}<span>${CARS[p.carIndex]?.name || ''}${p.id === net.myId ? ' · you' : ''}</span></li>`)
    .join('');
  $('lobby-start').classList.toggle('hidden', !net.isHost);
  $('lobby-wait').classList.toggle('hidden', net.isHost);
}
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function enterLobby(kindLabel, code) {
  state.mode = 'lobby';
  state.gameMode = 'online';
  $('lobby-kind').textContent = kindLabel;
  $('lobby-code').textContent = code;
  show('lobby');
}
function handleNetMessage(fromId, msg) {
  if (msg.type === 'hello' && net.kind === 'peer-host') {
    net.players.set(fromId, { id: fromId, name: msg.name, color: msg.color, carIndex: msg.carIndex });
    broadcastRoster();
  } else if (msg.type === 'roster') {
    net.players = new Map(msg.players.filter((p) => p.id !== net.myId).map((p) => [p.id, p]));
    renderLobby(msg.players);
    syncOpponentCars();
  } else if (msg.type === 'start') {
    beginOnlineRace();
  } else if (msg.type === 'state') {
    const o = opponents.find((v) => v.id === msg.id);
    if (o) { o.distance = msg.distance; o.x = msg.x; o.speed = msg.speed; o.finished = msg.finished; }
    if (net.kind === 'peer-host') netSend(msg); // relay to other guests
  } else if (msg.type === 'bye') {
    net.players.delete(fromId);
    if (net.kind === 'peer-host') broadcastRoster();
    toast('A racer left the room');
  }
}
function syncOpponentCars() {
  const keep = new Set(net.players.keys());
  for (const o of [...opponents]) if (!keep.has(o.id)) { scene.remove(o.car); opponents.splice(opponents.indexOf(o), 1); }
  for (const p of net.players.values()) addOpponent(p.id, p.name, p.color, p.carIndex);
}
function leaveNet() {
  try { netSend({ type: 'bye' }); } catch { /* closing anyway */ }
  for (const conn of net.conns.values()) try { conn.close(); } catch { /* noop */ }
  net.conns.clear(); net.players.clear();
  try { net.peer?.destroy(); } catch { /* noop */ }
  try { net.ws?.close(); } catch { /* noop */ }
  Object.assign(net, { kind: null, peer: null, ws: null, code: '', isHost: false });
  clearOpponents();
}

/* --- online rooms via PeerJS --- */
function peerAvailable() {
  if (typeof Peer === 'undefined') { netStatus('Online rooms need internet (PeerJS CDN unreachable). LAN mode still works.'); return false; }
  return true;
}
$('create-room').onclick = () => {
  saveName();
  if (!peerAvailable()) return;
  leaveNet();
  net.kind = 'peer-host'; net.isHost = true; net.code = roomCode();
  net.myId = `host-${net.code}`;
  netStatus('Creating room…');
  net.peer = new Peer(`skyline-rush-${net.code.toLowerCase()}`);
  net.peer.on('open', () => { netStatus(''); enterLobby('Online room — you are the host', net.code); broadcastRoster(); });
  net.peer.on('connection', (conn) => {
    net.conns.set(conn.peer, conn);
    conn.on('data', (raw) => { try { handleNetMessage(conn.peer, JSON.parse(raw)); } catch { /* ignore */ } });
    conn.on('close', () => { net.conns.delete(conn.peer); handleNetMessage(conn.peer, { type: 'bye' }); });
  });
  net.peer.on('error', (err) => netStatus(`Room error: ${err.type || err.message}. Try creating again.`));
};
$('join-room').onclick = () => {
  saveName();
  if (!peerAvailable()) return;
  const code = $('room-code').value.trim().toUpperCase();
  if (code.length !== 6) { netStatus('Enter the 6-letter room code from your friend.'); return; }
  leaveNet();
  net.kind = 'peer-guest'; net.isHost = false; net.code = code;
  netStatus(`Joining room ${code}…`);
  net.peer = new Peer();
  net.peer.on('open', (id) => {
    net.myId = id;
    const conn = net.peer.connect(`skyline-rush-${code.toLowerCase()}`, { reliable: true });
    net.conns.set(conn.peer, conn);
    conn.on('open', () => {
      netStatus('');
      enterLobby('Online room', code);
      conn.send(JSON.stringify({ type: 'hello', name: myName(), color: playerColor(), carIndex: state.carIndex }));
      renderLobby([{ id: net.myId, name: myName(), color: playerColor(), carIndex: state.carIndex }]);
    });
    conn.on('data', (raw) => { try { handleNetMessage(conn.peer, JSON.parse(raw)); } catch { /* ignore */ } });
    conn.on('close', () => { if (state.mode === 'lobby') { netStatus('Host closed the room.'); show('menu'); state.mode = 'menu'; } });
    setTimeout(() => { if (!conn.open) netStatus('Could not reach that room. Check the code and that the host is still in the lobby.'); }, 9000);
  });
  net.peer.on('error', (err) => netStatus(`Join error: ${err.type || err.message}. Check the code and try again.`));
};

/* --- LAN rooms via WebSocket server in /server --- */
function lanConnect(create) {
  saveName();
  const address = $('lan-address').value.trim();
  if (!/^wss?:\/\//.test(address)) { netStatus('Enter the LAN server address, e.g. ws://192.168.1.10:8080'); return; }
  const code = create ? roomCode() : $('room-code').value.trim().toUpperCase();
  if (!create && code.length !== 6) { netStatus('Enter the 6-letter LAN room code.'); return; }
  leaveNet();
  net.kind = 'lan'; net.code = code; net.isHost = create;
  netStatus(`Connecting to ${address}…`);
  let ws;
  try { ws = new WebSocket(address); } catch { netStatus('That address is not a valid WebSocket URL.'); return; }
  net.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({
    type: create ? 'create' : 'join', room: code,
    name: myName(), color: playerColor(), carIndex: state.carIndex,
  }));
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'welcome') {
      net.myId = msg.id; net.isHost = msg.host;
      netStatus(''); enterLobby('Local Wi-Fi room', code);
    } else if (msg.type === 'error') {
      netStatus(msg.message || 'LAN server error.');
    } else handleNetMessage(msg.id || 'server', msg);
  };
  ws.onerror = () => netStatus('Could not reach the LAN server. Same Wi-Fi? Server running? Address right?');
  ws.onclose = () => { if (state.mode === 'lobby') { netStatus('LAN connection closed.'); show('menu'); state.mode = 'menu'; } };
}
$('create-lan').onclick = () => lanConnect(true);
$('join-lan').onclick = () => lanConnect(false);

$('lobby-leave').onclick = () => { leaveNet(); state.mode = 'menu'; state.gameMode = 'endless'; show('menu'); };
$('lobby-start').onclick = () => {
  if (!net.isHost) return;
  if (net.players.size === 0 && !confirm('No other racers yet — start solo anyway?')) return;
  netSend({ type: 'start' });
  beginOnlineRace();
};
function beginOnlineRace() {
  syncOpponentCars();
  opponents.forEach((o, i) => { o.distance = 0; o.x = o.targetX = LANES[i % 4]; o.finished = false; });
  startRun('online');
}

/* ---------- run flow ---------- */
function show(id) {
  for (const el of ['menu', 'lobby', 'pause', 'gameover']) $(el).classList.toggle('hidden', el !== id);
  const inGame = id === null;
  $('hud').classList.toggle('hidden', !inGame && id !== 'pause');
  $('touch').classList.toggle('hidden', !inGame);
}
function resetRun() {
  Object.assign(state, {
    speed: 0, steer: 0, x: 0, distance: 0, score: 0, coinCount: 0, nearMisses: 0,
    nitro: 1, health: 100, invulnerable: 0, shake: 0, spawnTimer: 0.8,
    coinTimer: 1.4, time: 0, position: 1, finished: false, banked: false,
  });
  for (const t of traffic) { t.active = false; t.car.visible = false; }
  for (const c of coins) { c.active = false; c.mesh.visible = false; }
  buildPlayer();
  const solo = state.gameMode === 'endless' || state.gameMode === 'scenic';
  $('race-progress').classList.toggle('hidden', solo);
  $('position-pill').style.display = solo ? 'none' : '';
}
function startRun(gameMode) {
  initAudio();
  if (audio.ctx?.state === 'suspended') audio.ctx.resume();
  state.gameMode = gameMode;
  setTheme(gameMode === 'scenic');
  if (gameMode === 'race') setupAIRace();
  if (gameMode === 'endless' || gameMode === 'scenic') clearOpponents();
  resetRun();
  show(null);
  if (gameMode === 'endless' || gameMode === 'scenic') {
    state.mode = 'playing';
    toast(gameMode === 'scenic' ? '🌄 Slow Roads — auto-cruise on, just steer' : 'GO! 🏁');
  } else {
    state.mode = 'countdown';
    state.countdown = 3.999;
    $('countdown').classList.remove('hidden');
  }
}
$('mode-endless').onclick = () => { saveName(); startRun('endless'); };
$('mode-race').onclick = () => { saveName(); startRun('race'); };
$('mode-scenic').onclick = () => { saveName(); startRun('scenic'); };
addEventListener('pointerdown', () => { initAudio(); if (audio.ctx?.state === 'suspended') audio.ctx.resume(); }, { once: true });
function togglePause() {
  if (state.mode === 'playing') { state.mode = 'paused'; show('pause'); }
  else if (state.mode === 'paused') { state.mode = 'playing'; show(null); }
}
function bankRewards(positionReward = 0) {
  if (state.banked) return 0;
  state.banked = true;
  const earned = state.coinCount * 10 + positionReward;
  garage.wallet += earned;
  persist(); renderUpgrades();
  return earned;
}
function finishRace() {
  state.finished = true;
  const pos = racePosition();
  const rewards = [500, 350, 250, 180, 140, 110, 90, 70];
  const earned = bankRewards(rewards[pos - 1] ?? 50);
  if (state.gameMode === 'online') sendNetState(true);
  const standings = [
    { name: `${myName()} (you)`, distance: state.distance, me: true },
    ...opponents.map((o) => ({ name: o.name, distance: o.distance })),
  ].sort((a, b) => b.distance - a.distance);
  endRun(`P${pos}`, `Finished ${pos}${['st', 'nd', 'rd'][pos - 1] || 'th'} of ${standings.length} · ${(state.distance / 1000).toFixed(2)} km · +🪙 ${earned}`, standings);
}
function endRun(headline, stats, standings = null) {
  state.mode = 'over';
  const final = Math.floor(state.score);
  if (final > state.best) {
    state.best = final;
    localStorage.setItem('skyline-rush-best', String(final));
    $('best').textContent = final;
  }
  $('final-eyebrow').textContent = state.gameMode === 'endless' ? 'Run over' : 'Race finished';
  $('final-score').textContent = headline;
  $('final-stats').textContent = stats;
  $('final-standings').innerHTML = standings
    ? standings.map((s, i) => `<li>${s.me ? `<b>${escapeHtml(s.name)}</b>` : escapeHtml(s.name)} — ${(s.distance / 1000).toFixed(2)} km</li>`).join('')
    : '';
  $('again-btn').textContent = state.gameMode === 'online' ? 'Back to lobby' : 'Drive again';
  show('gameover');
  beep(660, 0.18, 'triangle', 0.18);
  setTimeout(() => beep(990, 0.3, 'triangle', 0.18), 160);
}
function gameOverCrash() {
  const earned = bankRewards(0);
  endRun(Math.floor(state.score).toLocaleString(),
    `${(state.distance / 1000).toFixed(2)} km driven · ${state.coinCount} coins (+🪙 ${earned}) · ${state.nearMisses} near-misses · Best ${state.best.toLocaleString()}`);
}
$('again-btn').onclick = () => {
  if (state.gameMode === 'online' && net.kind) { state.mode = 'lobby'; show('lobby'); }
  else startRun(state.gameMode === 'online' ? 'race' : state.gameMode);
};
$('restart-btn').onclick = () => startRun(state.gameMode === 'online' ? 'race' : state.gameMode);
$('resume-btn').onclick = togglePause;
$('pause-btn').onclick = togglePause;
$('quit-btn').onclick = $('menu-btn').onclick = () => {
  bankRewards(0);
  if (net.kind) leaveNet();
  state.mode = 'menu'; state.gameMode = 'endless'; setTheme(false);
  clearOpponents(); resetRun(); show('menu');
};
$('mute-btn').onclick = () => {
  audio.muted = !audio.muted;
  $('mute-btn').textContent = audio.muted ? '🔇' : '🔊';
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.mode === 'playing' && state.gameMode !== 'online') togglePause();
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

/* ---------- spawning ---------- */
function spawnTraffic() {
  const t = traffic.find((v) => !v.active);
  if (!t) return;
  const blocked = new Set(traffic.filter((v) => v.active && v.z < -150).map((v) => v.lane));
  const free = LANES.map((_, i) => i).filter((i) => !blocked.has(i));
  if (free.length <= 1) return;
  t.lane = pick(free);
  t.x = LANES[t.lane] + rand(-0.25, 0.25);
  t.z = rand(-195, -175);
  t.speed = rand(11, 19) + Math.min(6, state.time / 45);
  t.passed = false; t.active = true; t.car.visible = true;
  t.car.position.set(t.x, 0, t.z);
}
function spawnCoins() {
  const lane = pick(LANES);
  const n = 5 + ((Math.random() * 4) | 0);
  let placed = 0;
  for (const c of coins) {
    if (placed >= n) break;
    if (c.active) continue;
    c.active = true; c.x = lane; c.z = -185 - placed * 7;
    c.mesh.visible = true; c.mesh.position.set(c.x, 0.85, c.z);
    placed++;
  }
}

/* ---------- network state out (10 Hz) ---------- */
let netTimer = 0;
function sendNetState(finished = false) {
  if (!net.kind) return;
  netSend({
    type: 'state', id: net.myId,
    distance: Math.round(state.distance * 10) / 10,
    x: Math.round(state.x * 100) / 100,
    speed: Math.round(state.speed * 10) / 10,
    finished: finished || state.finished,
  });
}

/* ---------- main update ---------- */
const clock = new THREE.Clock();
let hudTimer = 0, fpsEMA = 60, qualityTimer = 0;

function update(dt) {
  const s = spec();
  state.time += dt;

  const nitroOn = input.nitro && state.nitro > 0.02 && state.speed > 4;
  if (nitroOn) state.nitro = Math.max(0, state.nitro - dt * s.nitroDrain);
  else state.nitro = Math.min(1, state.nitro + dt * 0.045);
  const top = s.top * (nitroOn ? s.nitroBoost : 1);
  if (input.gas) state.speed += s.accel * (nitroOn ? 1.7 : 1) * dt * (1 - state.speed / (top * 1.25));
  else state.speed -= 5.5 * dt;
  if (input.brake) state.speed -= 32 * dt;
  state.speed = clamp(state.speed, 0, top);
  if (!input.gas && state.speed < 9 && state.gameMode === 'endless') state.speed = Math.min(state.speed + 4 * dt, 9);
  if (state.gameMode === 'scenic' && !input.brake) // Slow Roads auto-cruise
    state.speed = lerp(state.speed, input.gas ? Math.min(top, 44) : 25, 1 - Math.exp(-0.8 * dt));

  const steerTarget = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  state.steer = lerp(state.steer, steerTarget, 1 - Math.exp(-9 * dt));
  state.x = clamp(state.x + state.steer * s.grip * clamp(state.speed / 26, 0, 1.15) * dt,
    -ROAD_HALF + 0.95, ROAD_HALF - 0.95);
  state.distance += state.speed * dt;
  state.score += state.speed * dt * (nitroOn ? 2.2 : 1) * 0.9;
  state.invulnerable = Math.max(0, state.invulnerable - dt);
  state.shake = Math.max(0, state.shake - dt * 2.2);

  // player visuals
  const centre = scenic ? roadCenter(state.distance) : 0;
  player.position.x = state.x + centre;
  player.rotation.y = -state.steer * 0.17 * clamp(state.speed / 30, 0, 1)
    - (scenic ? Math.atan(roadSlope(state.distance)) : 0);
  player.userData.bodyG.rotation.z = state.steer * 0.055;
  player.userData.bodyG.position.y = Math.sin(state.distance * 0.9) * 0.012 * clamp(state.speed / 30, 0, 1);
  for (const w of player.userData.wheels) w.rotation.x += (player.userData.spinDir || -1) * state.speed * dt / 0.37;
  for (const p of player.userData.frontWheels) p.rotation.y = -state.steer * 0.42;
  player.userData.flames.visible = nitroOn;
  if (nitroOn) {
    player.userData.flames.scale.z = rand(0.85, 1.4);
    for (let i = 0; i < 3; i++) emitParticle(
      player.position.x + rand(-0.6, 0.6), rand(0.2, 0.6), 2.8,
      rand(-1.2, 1.2), rand(0.4, 1.6), rand(9, 16), rand(0.25, 0.55));
  }
  if ((nitroOn || (Math.abs(state.steer) > 0.72 && state.speed > 30)) && Math.random() < 0.85) {
    for (let i = 0; i < 3; i++) emitParticle(
      player.position.x + (Math.random() < 0.5 ? -0.95 : 0.95), 0.14, 1.7,
      rand(-3.4, 3.4), rand(0.6, 3.2), rand(7, 15), rand(0.25, 0.6),
      Math.random() < 0.75 ? 0xffa028 : 0xffd76a);
  }
  if (Math.abs(state.steer) > 0.55 && state.speed > 26 && state.distance - lastSkidAt > 1.15) {
    lastSkidAt = state.distance;
    stampSkid(player.position.x - 0.95); stampSkid(player.position.x + 0.95);
  }
  if (state.speed > 42) { // speed streaks
    emitParticle(player.position.x + rand(-6, 6), rand(0.3, 3.4), rand(-26, -8),
      0, 0, state.speed * 1.15, 0.5);
  }
  player.visible = state.invulnerable <= 0 || (state.time * 10 | 0) % 2 === 0;

  // opponents (AI physics or remote state, same rendering)
  for (const o of opponents) {
    if (o.ai && !o.finished) {
      const rubberBand = clamp(1 + (state.distance - o.distance) / 900, 0.9, 1.09);
      const target = s.top * o.skill * rubberBand * (0.94 + Math.sin(state.time * 0.35 + o.distance * 0.01) * 0.05);
      o.speed = lerp(o.speed, target, 1 - Math.exp(-0.55 * dt));
      o.distance += o.speed * dt;
      o.laneTimer -= dt;
      if (o.laneTimer <= 0) { o.targetX = pick(LANES); o.laneTimer = rand(1.6, 4.2); }
      o.x = lerp(o.x, o.targetX, 1 - Math.exp(-1.6 * dt));
      if (o.distance >= RACE_LENGTH) o.finished = true;
    }
    const z = -(o.distance - state.distance);
    o.car.visible = z > -195 && z < 18;
    if (o.car.visible) {
      o.car.position.set(o.x, 0, z);
      o.car.rotation.y = clamp((o.targetX - o.x) * -0.04, -0.14, 0.14);
      for (const w of o.car.userData.wheels) w.rotation.x -= (o.speed || state.speed) * dt / 0.37;
      o.car.userData.flames.visible = o.speed > s.top * 0.97;
    }
    // soft collision with racers: bump, don't total
    if (Math.abs(z) < 3.4 && Math.abs(o.x - state.x) < 1.6 && state.invulnerable <= 0) {
      state.speed *= 0.86;
      state.x += (state.x < o.x ? -1 : 1) * 0.55;
      state.invulnerable = 0.7; state.shake = Math.max(state.shake, 0.45);
      toast('💥 Bump!');
      beep(120, 0.2, 'sawtooth', 0.16);
    }
  }
  if (state.gameMode === 'race' || state.gameMode === 'online') {
    const pos = racePosition();
    if (pos !== state.position) {
      if (pos < state.position) { toast(`P${pos}! ⬆️`); beep(1040, 0.1); }
      state.position = pos;
    }
    if (state.distance >= RACE_LENGTH && !state.finished) { finishRace(); return; }
  }

  // traffic (lighter in race modes so racers are the challenge; none in scenic)
  state.spawnTimer -= dt;
  if (state.gameMode === 'scenic') state.spawnTimer = 1;
  if (state.spawnTimer <= 0) {
    spawnTraffic();
    const density = state.gameMode === 'endless' ? 1 : 1.9;
    const base = clamp(1.15 - state.time / 160, 0.42, 1.15) * density;
    state.spawnTimer = base * rand(0.75, 1.3) * clamp(30 / Math.max(state.speed, 12), 0.55, 1.6);
  }
  state.coinTimer -= dt;
  if (state.coinTimer <= 0) { spawnCoins(); state.coinTimer = rand(4, 8); }

  for (const t of traffic) {
    if (!t.active) continue;
    t.z += (state.speed - t.speed) * dt;
    t.car.position.z = t.z;
    for (const w of t.car.userData.wheels) w.rotation.x -= t.speed * dt / 0.37;
    if (t.z > 16) { t.active = false; t.car.visible = false; continue; }
    const dz = Math.abs(t.z), dx = Math.abs(t.x - state.x);
    if (!t.passed && t.z > 2.4) {
      t.passed = true;
      if (dx > 1.75 && dx < 3.1 && state.speed > 24) {
        state.nearMisses++; state.score += 150;
        state.nitro = Math.min(1, state.nitro + 0.14);
        toast('Near miss +150 🔥'); beep(880, 0.1, 'sine', 0.12);
      }
    }
    if (dz < (t.truck ? 4.1 : 3.55) && dx < 1.72 && state.invulnerable <= 0) {
      state.health -= t.truck ? 34 : 24;
      state.speed *= 0.32; state.invulnerable = 1.4; state.shake = 1;
      t.z -= 7;
      for (let i = 0; i < 22; i++) emitParticle(state.x, 0.7, -1.6,
        rand(-4, 4), rand(1, 5), rand(2, 9), rand(0.3, 0.8));
      toast(state.health > 0 ? '💥 Crash!' : '💥 Totalled!');
      beep(90, 0.35, 'sawtooth', 0.22);
      if (navigator.vibrate) navigator.vibrate(120);
      if (state.health <= 0) {
        state.health = 0;
        if (state.gameMode === 'endless') { gameOverCrash(); return; }
        state.health = 45; state.speed = 6; toast('🔧 Repaired — keep racing!');
      }
    }
  }
  for (const c of coins) {
    if (!c.active) continue;
    c.z += state.speed * dt;
    c.mesh.position.z = c.z;
    c.mesh.rotation.y += dt * 4;
    c.mesh.position.y = 0.85 + Math.sin(state.time * 3 + c.z * 0.1) * 0.12;
    if (c.z > 14) { c.active = false; c.mesh.visible = false; continue; }
    if (Math.abs(c.z) < 2.1 && Math.abs(c.x - state.x) < 1.5) {
      c.active = false; c.mesh.visible = false;
      state.coinCount++; state.score += 50;
      state.nitro = Math.min(1, state.nitro + 0.06);
      beep(1320, 0.09, 'sine', 0.1);
    }
  }

  // camera
  camera.position.x = lerp(camera.position.x, centre + state.x * 0.62, 1 - Math.exp(-5 * dt));
  camera.position.y = 4.15 + clamp(state.speed / s.top, 0, 1) * 0.5;
  camera.position.z = 9.1;
  if (state.shake > 0) {
    camera.position.x += rand(-1, 1) * 0.22 * state.shake;
    camera.position.y += rand(-1, 1) * 0.18 * state.shake;
  }
  camera.lookAt(centre + state.x * 0.85 + (scenic ? roadSlope(state.distance + 16) * 6 : 0), 1.0, -16);
  const targetFov = 68 + clamp(state.speed / (s.top * 1.35), 0, 1) * 14;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-3.5 * dt));
    camera.updateProjectionMatrix();
  }
  $('speed-fx').style.opacity = clamp((state.speed - 38) / 55, 0, 0.85);

  updateScenery(state.distance);
  updateParticles(dt);
  if (!scenic) updateRain(dt, state.speed);
  updateSkids();
  updateAudio();

  if (state.gameMode === 'online') {
    netTimer -= dt;
    if (netTimer <= 0) { netTimer = 0.1; sendNetState(); }
  }
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.08;
    $('score').textContent = Math.floor(state.score).toLocaleString();
    const mm = String(Math.floor(state.time / 60)).padStart(2, '0');
    const ss = String(Math.floor(state.time % 60)).padStart(2, '0');
    const ms = String(Math.floor((state.time % 1) * 1000)).padStart(3, '0');
    $('race-timer').textContent = `${mm}:${ss}.${ms}`;
    $('dist').textContent = (state.gameMode === 'endless' || state.gameMode === 'scenic')
      ? `${(state.distance / 1000).toFixed(1)} km`
      : `${Math.floor(clamp(state.distance / RACE_LENGTH, 0, 1) * 100)}%`;
    $('coins').textContent = state.coinCount;
    $('speed').textContent = Math.round(state.speed * 3.6);
    $('nitro-bar').style.width = `${state.nitro * 100}%`;
    $('health-bar').style.width = `${state.health}%`;
    if (state.gameMode === 'race' || state.gameMode === 'online') {
      $('position').textContent = `${state.position}/${opponents.length + 1}`;
      const pct = clamp(state.distance / RACE_LENGTH, 0, 1);
      $('race-progress-bar').style.width = `${pct * 100}%`;
      $('race-progress-text').textContent = `${Math.max(0, RACE_LENGTH - state.distance).toFixed(0)} m to finish`;
    }
  }
}

function menuScene(dt) {
  state.distance += dt * 11;
  const t = performance.now() / 1000;
  player.position.x = 0;
  player.rotation.y = Math.sin(t * 0.32) * 0.9; // showcase turntable sway
  for (const w of player.userData.wheels) w.rotation.x += (player.userData.spinDir || -1) * dt * 11 / 0.37;
  camera.position.set(Math.sin(t * 0.32) * 2.6, 3.0, 10.2);
  camera.lookAt(0, -0.9, -6); // frame car in top third, above menu panel
  $('speed-fx').style.opacity = 0;
  updateScenery(state.distance);
  updateParticles(dt);
  if (!scenic) updateRain(dt, 11);
}
function countdownScene(dt) {
  state.countdown -= dt;
  const n = Math.ceil(state.countdown);
  const el = $('countdown');
  if (state.countdown > 0.12) {
    if (el.textContent !== String(n)) { el.textContent = n; beep(440, 0.14, 'square', 0.14); }
  } else {
    el.textContent = 'GO!';
    beep(880, 0.35, 'square', 0.18);
    setTimeout(() => el.classList.add('hidden'), 650);
    state.mode = 'playing';
    if (state.gameMode === 'online') sendNetState();
  }
  // grid view: player + nearby racers
  player.position.x = state.x;
  camera.position.set(state.x * 0.6, 3.8, 10.4);
  camera.lookAt(state.x * 0.8, 1.1, -14);
  for (const o of opponents) {
    const z = -(o.distance - state.distance);
    o.car.visible = z > -60 && z < 18;
    o.car.position.set(o.x, 0, z);
  }
  updateScenery(state.distance);
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (dt > 0) fpsEMA = lerp(fpsEMA, 1 / dt, 0.04);
  qualityTimer += dt;
  if (quality === 'auto' && qualityTimer > 2.5) {
    qualityTimer = 0;
    const current = renderer.getPixelRatio();
    if (fpsEMA < 36 && bloomOn) bloomOn = false;
    else if (fpsEMA < 42 && current > 1) renderer.setPixelRatio(Math.max(1, current - 0.25));
    else if (fpsEMA > 57 && current < pixelCap) renderer.setPixelRatio(Math.min(pixelCap, current + 0.25));
  }
  if (state.mode === 'playing') update(dt);
  else if (state.mode === 'countdown') countdownScene(dt);
  else if (state.mode === 'menu' || state.mode === 'lobby') menuScene(dt);
  if (bloomOn && quality !== 'low') composer.render(); else renderer.render(scene, camera);
}
updateScenery(0);
show('menu');
$('loading').remove();
animate();
