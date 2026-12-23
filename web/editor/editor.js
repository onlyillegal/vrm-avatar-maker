// Avatar Studio Ultra — Console-grade mobile-first 3D character creator & VRM studio.
// Features:
//  - 1->4 watertight PN-triangle subdivided base mesh (~107k smooth triangles)
//  - Continuous seamless Gaussian/radial anatomical & Genshin-style sculpting (zero detached overlays)
//  - IndexedDB-cached PBR micro-pore skin maps + custom Subsurface Scattering shader
//  - Refractive cornea domes + procedural 4K-style radial iris generator
//  - Real floating-point Radiance HDRIs (HDRLoader + PMREMGenerator)
//  - EffectComposer (GTAOPass + UnrealBloomPass + SMAAPass + OutputPass) + 4096x4096 PCFSoftShadowMap
//  - 27-piece fitted procedural wardrobe with 8 PBR fabric weaves + classic MakeHuman catalog
//  - Full-screen 32° portrait viewport, glassmorphic bottom SVG dock, draggable 36vh drawer
//  - Nano Banana Reference Importer, Photoshoot Mode (9:16 / 4:5 / 1:1), 2-Stage Motion Capture
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { fetchRetry, loadBase, morphBody, loadItem, fitItem, ageYears, skinBucket, skinGender } from "../lib/avatar-core.js";
import { fitRig, tPose, skinPositions, smoothNormals, encodeImage, writeVRM } from "../lib/vrm-export.js";
import { addHairSprings, springBoneExtension } from "../lib/springs.js";
import { skirtSkin } from "../lib/cloth.js";
import { DEFAULT_ANATOMY, BODY_MORPH_SLIDERS, ANATOMY_SLIDERS, getEyeCenters } from "../lib/anatomy.js";
import { buildSubdivision, evalSubdivision, visibleSubIndices } from "../lib/subdivide.js";
import { POSE_PRESETS, JOINT_SLIDERS, DEFAULT_POSE, createRigSkeleton, updateRigRest, applyPose } from "../lib/poses.js";
import {
  HDRI_PRESETS, loadSkinPbrMaps, applySkinSubsurfaceOverlay, createSkinMaterial,
  generateIrisCanvas, createCorneaDomes, createHdriLoader, createPostPipeline,
} from "../lib/materials.js";
import { FABRIC_PRESETS, WARDROBE_ITEMS, WARDROBE_BY_ID, buildWardrobeMesh } from "../lib/wardrobe.js";
import { analyzeReferenceImage } from "../lib/image-to-avatar.js";
import { createMocapSession } from "../lib/mocap.js";
import { bakeMocapToMp4 } from "../lib/offline-renderer.js";

const A = "../assets/";
const HAIR_COLORS = { Black: "#1d1a18", "Dark brown": "#3a281d", Brown: "#5e4029", Auburn: "#6f3420", Red: "#9a4524",
  "Dark blonde": "#8c6c45", Blonde: "#c4a36d", "Light blonde": "#ddc797", Grey: "#8e8a86", White: "#e6e3de" };
const FANTASY_HAIR = { Violet: "#4f3a6e", Blue: "#2f5fd0", Teal: "#1f9a94", Green: "#3f9a3a", Purple: "#7a3fb8", Pink: "#e05a9a", Silver: "#c8ccd4" };
const SKIN_COLORS = { Porcelain: "#f7e2d4", Peach: "#f0c8b0", Honey: "#d29d76", Bronze: "#9e6b4a", Green: "#5fa85a", Teal: "#3fa3a0", Blue: "#5a7fd0", Purple: "#9a6ad0", Grey: "#9a9aa2" };
const CLOTHES = ["outfit", "top", "bottom", "shoes"];
const ITEM_SLOTS = ["hair", "eyebrows", "moustache", "beard", "glasses", "hat", ...CLOTHES];
const ALWAYS = ["eyes", "eyelashes01", "teeth_front", "tongue01"];
const INFLATE = { top: 0.05, outfit: 0.03, bottom: 0.02 };

const DEFAULT_RECIPE = {
  version: 2, editor: "AvatarEditor", name: "",
  body: {
    gender: 0.0, age: 0.44, muscle: 0.36, weight: 0.42,
    race: { african: 0.04, asian: 0.42, caucasian: 0.54 },
    bustSize: 0.62, bustVolume: 0.42, bustFirmness: 0.85, bustSpacing: -0.18,
    waistHipRatio: 0.65, hipWidth: 0.38, gluteSize: 0.62, gluteLift: 0.48,
    shoulderWidth: -0.16, thighVolume: 0.36, height: -0.05, proportions: 0.35,
  },
  anatomy: structuredClone(DEFAULT_ANATOMY),
  fullSkin: false,
  pose: { preset: "contrapposto", joints: { ...POSE_PRESETS.contrapposto.joints } },
  physics: 0.55,
  skin: { tone: 0.08, color: null, sss: 0.72, gloss: 0.32, blush: 0.45, freckles: 0.0 },
  eyes: "bluegreen",
  customIris: null,
  face: {
    eyeSize: 0.95, noseSize: -0.45, noseWidth: -0.35, noseDepth: -0.2, noseTip: 0.25,
    headWidth: -0.18, headLength: -0.22, chinWidth: -0.52, chinProminent: -0.15,
    cheekbones: 0.18, lips: 0.42, mouthWidth: -0.28,
  },
  hair: { style: "toigo_blunt_bob_with_bangs", color: "#4f3a6e", highlight: "#c5a3ff", tipColor: "#8b6cc9", sheen: 0.75 },
  eyebrows: "eyebrow002", eyebrowHeight: 1.1,
  moustache: null, beard: null, glasses: null, hat: null,
  outfit: "toigo_cut_out_dress", top: null, bottom: null, shoes: null,
  wardrobe: {},
  makeup: { eyeshadow: { amount: 0.32, color: "#a85c74" }, lips: { amount: 0.52, color: "#d45d72" }, nails: { amount: 0.35, color: "#c95b78" } },
};
let recipe = structuredClone(DEFAULT_RECIPE);

const $ = (id) => document.getElementById(id);

// ---- Scene, Renderer, HDRI & Post-Processing -------------------------------------------------
const viewEl = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
viewEl.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1d24);

// 3-point studio lights + 4096x4096 soft shadows on key light.
const hemiLight = new THREE.HemisphereLight(0xffffff, 0x3b3533, 0.65);
const keyLight = new THREE.DirectionalLight(0xfffbf7, 2.3);
keyLight.position.set(1.4, 3.2, 2.4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(4096, 4096);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 12;
keyLight.shadow.camera.left = -1.6;
keyLight.shadow.camera.right = 1.6;
keyLight.shadow.camera.top = 2.4;
keyLight.shadow.camera.bottom = -0.4;
keyLight.shadow.bias = -0.00025;
keyLight.shadow.normalBias = 0.015;
const fillLight = new THREE.DirectionalLight(0xe6eeff, 0.75);
const rimLight = new THREE.DirectionalLight(0xffffff, 1.2);
scene.add(hemiLight, keyLight, fillLight, rimLight);

// Soft shadow-receiving studio floor disc + subtle grid.
const floorMat = new THREE.ShadowMaterial({ opacity: 0.34 });
const shadowFloor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 64), floorMat);
shadowFloor.rotation.x = -Math.PI / 2;
shadowFloor.position.y = 0.001;
shadowFloor.receiveShadow = true;
scene.add(shadowFloor);

let gridHelper = new THREE.GridHelper(4, 16, 0x555966, 0x2f323c);
scene.add(gridHelper);

// 32° portrait focal length camera.
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.45;
controls.maxDistance = 6.5;

const hdriLoader = createHdriLoader(renderer, A);
const post = createPostPipeline(renderer, scene, camera);

let currentHdri = "soft_beauty";
async function applyHdriPreset(id) {
  currentHdri = id;
  const p = HDRI_PRESETS[id] ?? HDRI_PRESETS.soft_beauty;
  hemiLight.color.setHex(p.hemi[0]); hemiLight.groundColor.setHex(p.hemi[1]); hemiLight.intensity = p.hemi[2];
  keyLight.color.setHex(p.key[0]); keyLight.intensity = p.key[1]; keyLight.position.set(...p.key[2]);
  fillLight.color.setHex(p.fill[0]); fillLight.intensity = p.fill[1]; fillLight.position.set(...p.fill[2]);
  rimLight.color.setHex(p.rim[0]); rimLight.intensity = p.rim[1]; rimLight.position.set(...p.rim[2]);
  renderer.toneMappingExposure = p.exposure;
  document.querySelectorAll("#hdri-presets button").forEach((b) => b.classList.toggle("on", b.dataset.hdri === id));
  try {
    scene.environment = await hdriLoader.load(id);
  } catch (err) {
    console.warn("HDRI load fallback:", err.message);
  }
}

let bgPhotoUrl = null;
function applyBackground(id) {
  viewEl.classList.remove("bg-light", "bg-transparent");
  viewEl.style.backgroundImage = "";
  if (id === "light") {
    scene.background = new THREE.Color(0xe4e6eb);
    viewEl.classList.add("bg-light");
    recolorGrid(0x9aa0ab, 0xc3c8d1);
    floorMat.opacity = 0.22;
  } else if (id === "transparent") {
    scene.background = null;
    viewEl.classList.add("bg-transparent");
    recolorGrid(0x7c828f, 0x525763);
    floorMat.opacity = 0.25;
  } else if (id === "custom") {
    scene.background = new THREE.Color($("bg-color").value);
    recolorGrid(0x666a75, 0x3b3e48);
    floorMat.opacity = 0.3;
  } else if (id === "photo" && bgPhotoUrl) {
    scene.background = null;
    viewEl.style.backgroundImage = `url("${bgPhotoUrl}")`;
    recolorGrid(0xffffff, 0xffffff);
    gridHelper.visible = false;
    floorMat.opacity = 0.22;
    return;
  } else {
    scene.background = new THREE.Color(0x1b1d24);
    recolorGrid(0x555966, 0x2f323c);
    floorMat.opacity = 0.34;
  }
  gridHelper.visible = true;
  document.querySelectorAll("#bg-presets button").forEach((b) => b.classList.toggle("on", b.dataset.bg === id));
}

function recolorGrid(c1, c2) {
  scene.remove(gridHelper);
  gridHelper.geometry.dispose();
  if (Array.isArray(gridHelper.material)) gridHelper.material.forEach((m) => m.dispose());
  else gridHelper.material.dispose();
  gridHelper = new THREE.GridHelper(4, 16, c1, c2);
  scene.add(gridHelper);
}

// Smooth camera tweening.
let faceHeight = 1.56;
let lastCamera = "body";
let camTween = null;
controls.addEventListener("start", () => { camTween = null; });

function cameraPoseFor(which) {
  const narrow = camera.aspect < 0.9;
  const k = narrow ? 1.15 : 1.0;
  if (which === "face") return [[0.14, faceHeight + 0.02, 0.72 * k], [0, faceHeight - 0.01, 0]];
  if (which === "upper") return [[0.34 * k, faceHeight - 0.18, 1.48 * k], [0, faceHeight - 0.25, 0]];
  if (which === "back") return [[-0.55 * k, 1.16, -2.95 * k], [0, 0.9, 0]];
  return [[0.55 * k, 1.15, 2.95 * k], [0, 0.9, 0]];
}

function setCamera(which, instant = false) {
  lastCamera = which;
  document.querySelectorAll("#cam-strip button[data-cam]").forEach((b) => b.classList.toggle("on", b.dataset.cam === which));
  const [pos, target] = cameraPoseFor(which);
  const toPos = new THREE.Vector3(...pos);
  const toTarget = new THREE.Vector3(...target);
  if (instant) {
    camTween = null;
    camera.position.copy(toPos);
    controls.target.copy(toTarget);
    controls.update();
    return;
  }
  camTween = { fromPos: camera.position.clone(), toPos, fromTarget: controls.target.clone(), toTarget, t: 0, dur: 0.5 };
}

// Double-tap / double-click resets camera to Full Body.
let lastTap = 0;
renderer.domElement.addEventListener("pointerup", () => {
  const now = performance.now();
  if (now - lastTap < 280) setCamera("body");
  lastTap = now;
});

function resize() {
  const w = viewEl.clientWidth || window.innerWidth;
  const h = viewEl.clientHeight || window.innerHeight;
  const pr = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  post.setSize(w, h, pr);
}
new ResizeObserver(resize).observe(viewEl);
resize();

const avatar = new THREE.Group();
scene.add(avatar);

// ---- Load Base Mesh, Subdivide (~107k tris), PBR Skin & HDRI ---------------------------------
const base = await loadBase(A);
avatar.scale.setScalar(1 / base.unitsPerMeter);
const index = base.index;
const N = base.N;
const current = new Float32Array(N * 3);
const bodySource = base.body.source;

// 1->4 smooth PN-triangle subdivision (26,756 -> 107,024 triangles) preserving UVs & bone weights!
const sub = buildSubdivision(base.body, base.joints, base.weights, base.faceShapes, base.unitsPerMeter);

const rigState = createRigSkeleton(base.rig);
avatar.add(rigState.root);

function bindToRig(mesh) {
  avatar.updateMatrixWorld(true);
  mesh.bind(rigState.skeleton, avatar.matrixWorld);
}
function syncBindMatrices() {
  avatar.updateMatrixWorld(true);
  for (const m of [bodyMesh, ...[...worn.values()].map((e) => e.mesh), ...[...wardrobeMeshes.values()]]) {
    if (m?.isSkinnedMesh) {
      m.bindMatrix.copy(avatar.matrixWorld);
      m.bindMatrixInverse.copy(avatar.matrixWorld).invert();
    }
  }
}

const skinPbrMaps = await loadSkinPbrMaps(1024);
const skinCanvas = document.createElement("canvas");
skinCanvas.width = skinCanvas.height = 1024;
const skinTexture = new THREE.CanvasTexture(skinCanvas);
skinTexture.colorSpace = THREE.SRGBColorSpace;
skinTexture.anisotropy = 8;

const bodyMaterial = createSkinMaterial(skinTexture, skinPbrMaps);

const bodyGeom = new THREE.BufferGeometry();
const subPosArr = new Float32Array(sub.vertCount * 3);
const subNorArr = new Float32Array(sub.vertCount * 3);
bodyGeom.setAttribute("position", new THREE.BufferAttribute(subPosArr, 3));
bodyGeom.setAttribute("normal", new THREE.BufferAttribute(subNorArr, 3));
bodyGeom.setAttribute("uv", new THREE.BufferAttribute(sub.uv, 2));
bodyGeom.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(sub.skinIndex, 4));
bodyGeom.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sub.skinWeight, 4));
bodyGeom.setIndex(new THREE.BufferAttribute(sub.indices, 1));

const morphList = Object.entries(sub.morphs).map(([name, arr]) => {
  const attr = new THREE.BufferAttribute(arr, 3);
  attr.name = name;
  return attr;
});
if (morphList.length) {
  bodyGeom.morphAttributes.position = morphList;
  bodyGeom.morphTargetsRelative = true;
}

const bodyMesh = new THREE.SkinnedMesh(bodyGeom, bodyMaterial);
bodyMesh.frustumCulled = false;
bodyMesh.castShadow = true;
bodyMesh.receiveShadow = true;
bodyMesh.updateMorphTargets();
avatar.add(bodyMesh);
bindToRig(bodyMesh);

// Refractive Cornea Dome pair bound directly to eye bones.
const corneas = createCorneaDomes(rigState.skeleton, avatar.matrixWorld);

// Load initial HDRI environment non-blockingly.
applyHdriPreset("soft_beauty");

// ---- Classic MakeHuman Items & Procedural High-Detail Wardrobe -------------------------------
const bitmapCache = new Map();
const bitmap = (url) => {
  if (!bitmapCache.has(url)) {
    const job = fetchRetry(url).then((r) => r.blob()).then((b) => createImageBitmap(b));
    job.catch(() => bitmapCache.delete(url));
    bitmapCache.set(url, job);
  }
  return bitmapCache.get(url);
};

function applyItemSkin(geometry, source, joints, weights) {
  const n = source.length;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let r = 0; r < n; r++) {
    const s = source[r] * 4, d = r * 4;
    for (let k = 0; k < 4; k++) { si[d + k] = joints[s + k]; sw[d + k] = weights[s + k]; }
  }
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
}

function addMorphs(geometry, source, shapes) {
  const list = [];
  for (const [name, deltas] of Object.entries(shapes)) {
    const out = new Float32Array(source.length * 3);
    let moved = false;
    for (let r = 0; r < source.length; r++) for (let k = 0; k < 3; k++) {
      const d = deltas[source[r] * 3 + k] * base.unitsPerMeter;
      out[r * 3 + k] = d; if (d) moved = true;
    }
    if (!moved) continue;
    const attr = new THREE.BufferAttribute(out, 3); attr.name = name; list.push(attr);
  }
  if (!list.length) return;
  geometry.morphAttributes.position = list;
  geometry.morphTargetsRelative = true;
}

const TONGUE_TINT = 0x7a5a5a;
const cutoff = (slot) => (slot === "eyebrows" || slot === "eyelashes01" ? 0.3 : 0.5);
const worn = new Map();
const wardrobeMeshes = new Map(); // wardrobe itemId -> THREE.SkinnedMesh / Group

async function makeWorn(id, slot) {
  const item = await loadItem(base, id);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(item.source.length * 3), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(item.uv, 2));
  g.setIndex(new THREE.BufferAttribute(item.indices, 1));
  applyItemSkin(g, item.source, item.skin.joints, item.skin.weights);
  addMorphs(g, item.source, item.faceShapes);
  const inMouth = slot === "teeth_front" || slot === "tongue01";
  const isHair = slot === "hair";
  const material = isHair
    ? new THREE.MeshPhysicalMaterial({
        roughness: 0.38, metalness: 0.05, clearcoat: 0.45, clearcoatRoughness: 0.25,
        sheen: recipe.hair.sheen ?? 0.75, sheenColor: new THREE.Color(recipe.hair.highlight ?? "#c5a3ff"),
        sheenRoughness: 0.32, side: THREE.DoubleSide, alphaTest: item.info.cutout ? cutoff(slot) : 0, color: 0xffffff,
      })
    : new THREE.MeshStandardMaterial({
        roughness: inMouth ? 0.42 : slot === "eyes" ? 0.08 : 0.75,
        side: inMouth ? THREE.FrontSide : THREE.DoubleSide,
        color: 0xf2efe8, alphaTest: item.info.cutout ? cutoff(slot) : 0,
      });
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.frustumCulled = false;
  mesh.castShadow = !inMouth && slot !== "eyes" && slot !== "eyelashes01";
  mesh.receiveShadow = true;
  bindToRig(mesh);
  const entry = { item, mesh, fitted: new Float32Array(item.info.vertexCount * 3) };
  entry.mesh.updateMorphTargets();
  const textureFile = slot === "eyes" ? index.eyeColors[recipe.eyes] : item.info.texture;
  if (textureFile) await setItemTexture(entry, textureFile, slot);
  return entry;
}

async function setItemTexture(entry, file, slot) {
  const url = A + "textures/" + file;
  const img = await bitmap(A + "textures/view/" + file);
  const size = Math.min(1024, img.width);
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = Math.round(img.height * size / img.width);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  entry.canvas = canvas; entry.url = url;
  entry.original = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  entry.mesh.material.map?.dispose();
  entry.mesh.material.map = texture;
  entry.mesh.material.color.set(slot === "tongue01" ? TONGUE_TINT : 0xffffff);
  entry.mesh.material.needsUpdate = true;
  recolor(entry, slot);
}

function applyCustomIrisTexture(hex) {
  const entry = worn.get("eyes");
  if (!entry) return;
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const ctx = c.getContext("2d");
  // White sclera base matching MakeHuman dual-eye UV layout
  ctx.fillStyle = "#f2efed";
  ctx.fillRect(0, 0, 1024, 1024);
  const iris = generateIrisCanvas(hex, 512);
  const drawAt = (u, v) => {
    const r = 128;
    ctx.drawImage(iris, u * 1024 - r, (1 - v) * 1024 - r, r * 2, r * 2);
  };
  // Standard MakeHuman left/right iris UV centers
  drawAt(0.703, 0.702);
  drawAt(0.297, 0.702);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  entry.mesh.material.map?.dispose();
  entry.mesh.material.map = tex;
  entry.mesh.material.needsUpdate = true;
}

const HAIR_SLOTS = { hair: 1, eyebrows: 0.8, moustache: 0.9, beard: 0.9 };
function recolor(entry, slot) {
  if (!(slot in HAIR_SLOTS) || !entry.original) return;
  const ctx = entry.canvas.getContext("2d");
  const hair = worn.get("hair");
  const color = recipe.hair.color ?? (slot !== "hair" && hair?.original ? meanColor(hair.original) : null);
  if (!color) { ctx.putImageData(entry.original, 0, 0); entry.recolored = false; }
  else {
    const src = entry.original.data, out = new ImageData(new Uint8ClampedArray(src), entry.original.width, entry.original.height);
    const target = new THREE.Color(color).multiplyScalar(HAIR_SLOTS[slot]);
    const [tr, tg, tb] = [target.r, target.g, target.b].map((c) => Math.pow(c, 1 / 2.2) * 255);
    const tipCol = slot === "hair" && recipe.hair.tipColor ? new THREE.Color(recipe.hair.tipColor) : null;
    const [er, eg, eb] = tipCol ? [tipCol.r, tipCol.g, tipCol.b].map((c) => Math.pow(c, 1 / 2.2) * 255) : [tr, tg, tb];
    let sum = 0, count = 0;
    for (let i = 0; i < src.length; i += 4) if (src[i + 3] > 128) { sum += 0.3 * src[i] + 0.59 * src[i + 1] + 0.11 * src[i + 2]; count++; }
    const mean = sum / Math.max(count, 1) || 1;
    const h = entry.original.height, w = entry.original.width;
    for (let i = 0; i < src.length; i += 4) {
      const yPct = Math.floor((i / 4) / w) / h;
      const g = slot === "hair" && tipCol ? Math.max(0, Math.min(1, (yPct - 0.35) / 0.6)) : 0;
      const l = Math.pow((0.3 * src[i] + 0.59 * src[i + 1] + 0.11 * src[i + 2]) / mean, 0.85);
      out.data[i] = (tr + (er - tr) * g) * l;
      out.data[i + 1] = (tg + (eg - tg) * g) * l;
      out.data[i + 2] = (tb + (eb - tb) * g) * l;
    }
    ctx.putImageData(out, 0, 0);
    entry.recolored = true;
  }
  if (slot === "hair" && entry.mesh.material.isMeshPhysicalMaterial) {
    entry.mesh.material.sheen = recipe.hair.sheen ?? 0.75;
    entry.mesh.material.sheenColor.set(recipe.hair.highlight ?? "#c5a3ff");
    entry.mesh.material.clearcoat = 0.25 + (recipe.hair.sheen ?? 0.75) * 0.45;
  }
  entry.mesh.material.map.needsUpdate = true;
}

function meanColor(image) {
  const d = image.data; let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  const hex = (v) => Math.round(v / Math.max(n, 1)).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const paintOf = (slot, id) => id ? index.categories[slot]?.items.find((i) => i.id === id)?.paint ?? null : null;
async function setSlot(slot, id) {
  if (slot === "beard") scheduleSkin();
  if (paintOf(slot, id)) id = null;
  const old = worn.get(slot);
  if ((old?.item.id ?? null) === id) return;
  if (old) {
    avatar.remove(old.mesh);
    old.mesh.geometry.dispose();
    old.mesh.material.map?.dispose();
    old.mesh.material.dispose();
    worn.delete(slot);
  }
  if (id) {
    const entry = await makeWorn(id, slot);
    if (slotId(slot) !== id) {
      entry.mesh.geometry.dispose();
      entry.mesh.material.map?.dispose();
      entry.mesh.material.dispose();
      return;
    }
    worn.set(slot, entry);
    avatar.add(entry.mesh);
  }
  if (slot === "hair") { for (const s of ["eyebrows", "moustache", "beard"]) { const e = worn.get(s); if (e) recolor(e, s); } scheduleSkin(); }
  updateBodyIndices();
  refit();
}
const slotId = (slot) => slot === "hair" ? recipe.hair.style : slot === "eyes" ? "low-poly" : ALWAYS.includes(slot) ? slot : recipe[slot];

function clearWardrobeMeshes() {
  for (const [, obj] of wardrobeMeshes) {
    obj.parent?.remove(obj);
    obj.userData.dispose?.();
  }
  wardrobeMeshes.clear();
}

function rebuildWardrobe(normals) {
  clearWardrobeMeshes();
  avatar.updateMatrixWorld(true);
  for (const [itemId, style] of Object.entries(recipe.wardrobe ?? {})) {
    if (!style) continue;
    const obj = buildWardrobeMesh(itemId, style, base, current, normals, rigState.skeleton, avatar.matrixWorld);
    if (!obj) continue;
    if (obj.userData.attachBone && rigState.byName[obj.userData.attachBone]) {
      rigState.byName[obj.userData.attachBone].add(obj);
    } else {
      avatar.add(obj);
    }
    wardrobeMeshes.set(itemId, obj);
  }
}

const hasClothes = () => CLOTHES.some((c) => !!recipe[c]) || Object.values(recipe.wardrobe ?? {}).some(Boolean);
let visibleBody = null;
function updateBodyIndices() {
  const bypassMask = !!recipe.fullSkin || !hasClothes();
  visibleBody = visibleSubIndices(sub, [...worn.values()].map((e) => e.item), base.N, bypassMask);
  bodyGeom.setIndex(new THREE.BufferAttribute(visibleBody, 1));
  updateStatus();
}

// ---- Refit & Continuous Subdivision Update ---------------------------------------------------
function refit(only = null) {
  morphBody(base, recipe.body, current, recipe.face, recipe.anatomy);
  const normals = smoothNormals(current, bodySource, base.body.indices);
  const lowest = evalSubdivision(sub, current, normals, subPosArr, subNorArr, 0.92);
  bodyGeom.attributes.position.needsUpdate = true;
  bodyGeom.attributes.normal.needsUpdate = true;
  bodyGeom.computeBoundingSphere();

  avatar.position.y = -lowest / base.unitsPerMeter;
  const head = base.rig.cubes["joint-head"];
  faceHeight = (head.reduce((s, v) => s + current[v * 3 + 1], 0) / head.length - lowest) / base.unitsPerMeter + 0.04;

  for (const [slot, entry] of worn) {
    if (only && !only.has(slot)) continue;
    fitItem(entry.item, current, entry.fitted);
    if (slot === "eyebrows") raiseAlongSkin(entry, normals, recipe.eyebrowHeight / 10);
    if (INFLATE[slot]) inflate(entry, INFLATE[slot]);
  }
  if (!only) {
    const { heads } = fitRig(base.rig, current);
    const fingers = POSE_PRESETS[recipe.pose?.preset]?.fingers ?? null;
    updateRigRest(rigState, base.rig, heads, recipe.pose?.joints ?? {}, fingers);
    corneas.updatePositions(getEyeCenters(base.rig, current), rigState.byName);
    rebuildWardrobe(normals);
    syncBindMatrices();
  }
  for (const [slot, entry] of worn) {
    if (only && !only.has(slot)) continue;
    const p = entry.mesh.geometry.attributes.position.array, src = entry.item.source;
    for (let r = 0; r < src.length; r++) for (let k = 0; k < 3; k++) p[r * 3 + k] = entry.fitted[src[r] * 3 + k];
    entry.mesh.geometry.attributes.position.needsUpdate = true;
    entry.mesh.geometry.computeVertexNormals();
    entry.mesh.geometry.computeBoundingSphere();
  }
  bodyMaterial.userData.setSkinParams({ sss: recipe.skin.sss ?? 0.72, gloss: recipe.skin.gloss ?? 0.32 });
  if (!only) updateStatus();
}

function raiseAlongSkin(entry, normals, h) {
  if (!h) return;
  const { refs, weights } = entry.item, f = entry.fitted;
  for (let v = 0; v < entry.item.info.vertexCount; v++) {
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 3; k++) {
      const w = weights[v * 3 + k], r = refs[v * 3 + k] * 3;
      nx += w * normals[r]; ny += w * normals[r + 1]; nz += w * normals[r + 2];
    }
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    let tx = -ny * nx, ty = 1 - ny * ny, tz = -ny * nz;
    const tl = Math.hypot(tx, ty, tz) || 1;
    f[v * 3] += h * tx / tl; f[v * 3 + 1] += h * ty / tl; f[v * 3 + 2] += h * tz / tl;
  }
}

function inflate(entry, d) {
  const n = smoothNormals(entry.fitted, entry.item.source, entry.item.indices), f = entry.fitted;
  for (let i = 0; i < f.length; i++) f[i] += n[i] * d;
}

// ---- Skin Texture Composer (with SSS Blood-Flow Overlay & Freckles) --------------------------
const maskCanvases = {};
async function maskCanvas(name) {
  if (!maskCanvases[name]) maskCanvases[name] = (async () => {
    const img = await bitmap(`${A}masks/mask_${name}.png`);
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < data.data.length; i += 4) { data.data[i + 3] = data.data[i]; data.data[i] = data.data[i + 1] = data.data[i + 2] = 255; }
    ctx.putImageData(data, 0, 0);
    return c;
  })();
  return maskCanvases[name];
}

let skinJob = 0;
async function composeSkin() {
  const job = ++skinJob;
  const done = await paintSkin(skinCanvas, "textures/view/", () => job === skinJob);
  if (!done) return;
  skinTexture.needsUpdate = true;
  document.documentElement.style.setProperty("--tone-light", `rgb(${done.light.swatch.join(",")})`);
  document.documentElement.style.setProperty("--tone-dark", `rgb(${done.dark.swatch.join(",")})`);
}

async function paintSkin(canvas, folder, isCurrent = () => true) {
  const S = canvas.width;
  const layer = document.createElement("canvas"); layer.width = layer.height = S;
  const bucket = skinBucket(recipe.body), gender = skinGender(recipe.body);
  const light = index.skins[`${bucket}_caucasian_${gender}`], dark = index.skins[`${bucket}_african_${gender}`];
  const [lightImg, darkImg] = await Promise.all([bitmap(A + folder + light.texture), bitmap(A + folder + dark.texture)]);
  const masks = {};
  for (const name of ["eyeshadow", "lips", "nails"]) if (recipe.makeup[name].amount > 0) masks[name] = await maskCanvas(name);
  if (!isCurrent()) return null;
  const ctx = canvas.getContext("2d");
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1; ctx.drawImage(lightImg, 0, 0, S, S);
  ctx.globalAlpha = recipe.skin.tone; ctx.drawImage(darkImg, 0, 0, S, S);
  const warm = Math.sin(Math.PI * recipe.skin.tone) * 0.42;
  if (warm > 0.005 && !recipe.skin.color) {
    ctx.globalAlpha = warm; ctx.globalCompositeOperation = "soft-light"; ctx.fillStyle = "#c97d54"; ctx.fillRect(0, 0, S, S);
    ctx.globalCompositeOperation = "source-over";
  }
  if (recipe.skin.color) {
    ctx.fillStyle = recipe.skin.color;
    ctx.globalAlpha = 0.55; ctx.globalCompositeOperation = "color"; ctx.fillRect(0, 0, S, S);
    ctx.globalAlpha = 0.14; ctx.globalCompositeOperation = "soft-light"; ctx.fillRect(0, 0, S, S);
    ctx.globalCompositeOperation = "source-over";
  }
  applySkinSubsurfaceOverlay(ctx, S, { sss: recipe.skin.sss ?? 0.72, freckles: recipe.skin.freckles ?? 0, blush: recipe.skin.blush ?? 0.45 });
  const lctx = layer.getContext("2d");
  for (const [name, mask] of Object.entries(masks)) {
    const { amount, color } = recipe.makeup[name];
    lctx.globalCompositeOperation = "source-over"; lctx.clearRect(0, 0, S, S);
    lctx.drawImage(mask, 0, 0, S, S);
    lctx.globalCompositeOperation = "source-in"; lctx.fillStyle = color; lctx.fillRect(0, 0, S, S);
    ctx.globalAlpha = amount; ctx.globalCompositeOperation = "color"; ctx.drawImage(layer, 0, 0);
    ctx.globalAlpha = amount * 0.52; ctx.globalCompositeOperation = "multiply"; ctx.drawImage(layer, 0, 0);
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  return { light, dark };
}

// ---- Dock & Draggable Half-Height Drawer UI --------------------------------------------------
const TAB_TITLES = {
  face: "Face & Eyes", hair: "Hair", body: "Body & Anatomy",
  skin: "Skin & Tone", wardrobe: "Wardrobe", pose: "Pose & Physics", scene: "Scene & Lighting",
};
let activeTab = null;

function openTab(tab) {
  if (activeTab === tab) { closeDrawer(); return; }
  activeTab = tab;
  $("app").classList.add("drawer-open");
  $("drawer-title").textContent = TAB_TITLES[tab] ?? tab;
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === tab));
  showThumbs($("drawer-body"));
}
function closeDrawer() {
  activeTab = null;
  $("app").classList.remove("drawer-open");
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.remove("on"));
}
document.querySelectorAll(".dock-btn").forEach((b) => b.addEventListener("click", () => openTab(b.dataset.tab)));
$("drawer-close").addEventListener("click", closeDrawer);

// Drag handle to resize drawer height smoothly (18vh..74vh).
let dragStartY = 0, dragStartH = 0;
$("drawer-handle").addEventListener("pointerdown", (e) => {
  dragStartY = e.clientY;
  dragStartH = $("drawer").getBoundingClientRect().height;
  $("drawer-handle").setPointerCapture(e.pointerId);
});
$("drawer-handle").addEventListener("pointermove", (e) => {
  if (!dragStartH) return;
  const h = Math.max(120, Math.min(window.innerHeight * 0.74, dragStartH + (dragStartY - e.clientY)));
  document.documentElement.style.setProperty("--drawer-h", `${h}px`);
});
$("drawer-handle").addEventListener("pointerup", () => { dragStartH = 0; });

$("hide-ui").addEventListener("click", () => $("app").classList.add("ui-hidden"));
$("hud-restore").addEventListener("click", () => $("app").classList.remove("ui-hidden"));

// ---- UI Controls & Builders ------------------------------------------------------------------
const SLIDERS = ["gender", "age", "muscle", "weight"];
const RACES = ["african", "asian", "caucasian"];
let skinTimer = 0;
const scheduleSkin = () => { clearTimeout(skinTimer); skinTimer = setTimeout(composeSkin, 40); };

for (const id of [...SLIDERS, ...RACES]) $(id).addEventListener("input", () => {
  const before = skinBucket(recipe.body) + skinGender(recipe.body);
  if (SLIDERS.includes(id)) recipe.body[id] = +$(id).value; else recipe.body.race[id] = +$(id).value;
  refit(); showValues();
  if (skinBucket(recipe.body) + skinGender(recipe.body) !== before) scheduleSkin();
});

$("tone").addEventListener("input", () => { recipe.skin.tone = +$("tone").value; scheduleSkin(); });
$("skin-sss").addEventListener("input", () => { recipe.skin.sss = +$("skin-sss").value; $("v-sss").textContent = recipe.skin.sss.toFixed(2); bodyMaterial.userData.setSkinParams({ sss: recipe.skin.sss, gloss: recipe.skin.gloss }); scheduleSkin(); });
$("skin-gloss").addEventListener("input", () => { recipe.skin.gloss = +$("skin-gloss").value; $("v-gloss").textContent = recipe.skin.gloss.toFixed(2); bodyMaterial.userData.setSkinParams({ sss: recipe.skin.sss, gloss: recipe.skin.gloss }); });
$("skin-blush").addEventListener("input", () => { recipe.skin.blush = +$("skin-blush").value; $("v-blush").textContent = recipe.skin.blush.toFixed(2); scheduleSkin(); });
$("skin-freckles").addEventListener("input", () => { recipe.skin.freckles = +$("skin-freckles").value; $("v-freckles").textContent = recipe.skin.freckles.toFixed(2); scheduleSkin(); });

for (const name of ["eyeshadow", "lips", "nails"]) {
  $(`mk-${name}`).addEventListener("input", () => { recipe.makeup[name].amount = +$(`mk-${name}`).value; scheduleSkin(); });
  $(`mc-${name}`).addEventListener("input", () => {
    recipe.makeup[name].color = $(`mc-${name}`).value;
    if (!recipe.makeup[name].amount) { recipe.makeup[name].amount = 0.6; $(`mk-${name}`).value = 0.6; }
    scheduleSkin();
  });
}

$("hair-highlight").addEventListener("input", () => { recipe.hair.highlight = $("hair-highlight").value; const h = worn.get("hair"); if (h) recolor(h, "hair"); });
$("hair-tip").addEventListener("input", () => { recipe.hair.tipColor = $("hair-tip").value; const h = worn.get("hair"); if (h) recolor(h, "hair"); });
$("hair-sheen").addEventListener("input", () => { recipe.hair.sheen = +$("hair-sheen").value; $("v-hair-sheen").textContent = recipe.hair.sheen.toFixed(2); const h = worn.get("hair"); if (h) recolor(h, "hair"); });
$("apply-iris").addEventListener("click", () => { recipe.customIris = $("custom-iris").value; applyCustomIrisTexture(recipe.customIris); });
$("physics-amount").addEventListener("input", () => { recipe.physics = +$("physics-amount").value; $("v-physics").textContent = recipe.physics.toFixed(2); });

$("name").addEventListener("input", () => { recipe.name = $("name").value; });
$("brow-height").addEventListener("input", () => { recipe.eyebrowHeight = +$("brow-height").value; $("v-brow-height").textContent = recipe.eyebrowHeight.toFixed(1) + " cm"; refit(); });

document.querySelectorAll("#cam-strip button[data-cam]").forEach((b) => b.addEventListener("click", () => setCamera(b.dataset.cam)));
document.querySelectorAll("#hdri-presets button").forEach((b) => b.addEventListener("click", () => applyHdriPreset(b.dataset.hdri)));
document.querySelectorAll("#bg-presets button").forEach((b) => b.addEventListener("click", () => applyBackground(b.dataset.bg)));
$("bg-color").addEventListener("input", () => applyBackground("custom"));
$("toggle-hq").addEventListener("change", () => {
  const on = $("toggle-hq").checked;
  post.setDraftMode(!on);
  keyLight.castShadow = on;
});

$("btn-bg-photo").addEventListener("click", () => $("bg-file").click());
$("bg-file").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (bgPhotoUrl) URL.revokeObjectURL(bgPhotoUrl);
  bgPhotoUrl = URL.createObjectURL(f);
  applyBackground("photo");
  e.target.value = "";
});

function showValues() {
  $("v-gender").textContent = recipe.body.gender.toFixed(2);
  $("v-age").textContent = ageYears(recipe.body.age) + " y";
  $("v-muscle").textContent = recipe.body.muscle.toFixed(2);
  $("v-weight").textContent = recipe.body.weight.toFixed(2);
  const sum = RACES.reduce((s, r) => s + recipe.body.race[r], 0) || 1;
  for (const r of RACES) $(`v-${r}`).textContent = Math.round(recipe.body.race[r] / sum * 100) + "%";
}

function buildRangeSliders(containerId, specs, getVal, setVal, { suffix = "", onChange } = {}) {
  const box = $(containerId); if (!box) return;
  box.replaceChildren();
  let group = null;
  for (const s of specs) {
    if (s.group && s.group !== group) {
      group = s.group;
      const h = document.createElement("div"); h.className = "sub"; h.textContent = group; box.append(h);
    }
    const label = document.createElement("label"); label.className = "slider";
    const span = document.createElement("span");
    const input = document.createElement("input");
    input.type = "range"; input.min = s.min; input.max = s.max; input.step = s.step; input.dataset.key = s.id;
    const fmt = (v) => suffix ? `${Math.round(v)}${suffix}` : (+v).toFixed(2);
    input.value = getVal(s); span.textContent = fmt(input.value);
    label.append(document.createTextNode(s.label + " "), span, input);
    input.addEventListener("input", () => { const v = +input.value; setVal(s, v); span.textContent = fmt(v); onChange(); });
    input.addEventListener("dblclick", () => { input.value = s.default ?? 0; input.dispatchEvent(new Event("input")); });
    box.append(label);
  }
}

function tile(label, thumb, on, click) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tile" + (on ? " on" : ""); b.title = label;
  b.innerHTML = (thumb ? `<img loading="lazy" data-src="${thumb}" alt="">` : "") + `<span>${label}</span>`;
  b.addEventListener("click", click);
  return b;
}

function renderTiles(cat) {
  const box = $(`cat-${cat}`), def = index.categories[cat];
  if (!box || !def) return;
  const selected = cat === "hair" ? recipe.hair.style : recipe[cat];
  box.replaceChildren();
  const noneLabel = CLOTHES.includes(cat) ? "None" : def.none;
  if (noneLabel !== undefined && noneLabel !== null) box.append(tile(noneLabel, null, !selected, () => choose(cat, null)));
  for (const it of def.items) box.append(tile(it.label, it.thumb ? `${A}thumbs/${it.id}.webp` : null, selected === it.id, () => choose(cat, it.id)));
  showThumbs(box);
}

function showThumbs(root) {
  for (const img of root.querySelectorAll("img[data-src]")) { img.src = img.dataset.src; img.removeAttribute("data-src"); }
}

async function choose(cat, id) {
  if (cat === "hair") recipe.hair.style = id; else recipe[cat] = id;
  if (cat === "outfit" && id) { recipe.top = null; recipe.bottom = null; }
  if ((cat === "top" || cat === "bottom") && id) recipe.outfit = null;
  for (const c of ITEM_SLOTS) renderTiles(c);
  await Promise.all(ITEM_SLOTS.map((c) => setSlot(c, c === "hair" ? recipe.hair.style : recipe[c])));
  updateBodyIndices();
  refit();
}

// ---- High-Detail Wardrobe UI -----------------------------------------------------------------
let activeWCat = "top";
let selectedWItem = null;

function populateFabricSelect() {
  const sel = $("w-fabric");
  sel.replaceChildren(...Object.entries(FABRIC_PRESETS).map(([k, v]) => new Option(v.label, k)));
}
populateFabricSelect();

function renderWardrobeList() {
  const box = $("wardrobe-list");
  const list = WARDROBE_ITEMS.filter((w) => activeWCat === "shoes" ? (w.cat === "shoes" || w.cat === "acc") : w.cat === activeWCat);
  box.replaceChildren(...list.map((w) => {
    const equipped = !!recipe.wardrobe?.[w.id];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "w-tile" + (equipped ? " on" : "");
    btn.innerHTML = `<span class="dot" style="background:${recipe.wardrobe?.[w.id]?.color ?? w.color}"></span><span>${w.label}</span>`;
    btn.addEventListener("click", () => {
      recipe.wardrobe ??= {};
      if (recipe.wardrobe[w.id]) {
        delete recipe.wardrobe[w.id];
        if (selectedWItem === w.id) selectedWItem = null;
      } else {
        // Equipping a full outfit clears conflicting procedural tops/bottoms.
        if (w.cat === "outfit") {
          for (const k of Object.keys(recipe.wardrobe)) {
            const c = WARDROBE_BY_ID[k]?.cat;
            if (c === "outfit" || c === "top" || c === "bottom") delete recipe.wardrobe[k];
          }
        } else if (w.cat === "top" || w.cat === "bottom") {
          for (const k of Object.keys(recipe.wardrobe)) {
            if (WARDROBE_BY_ID[k]?.cat === "outfit" || WARDROBE_BY_ID[k]?.cat === w.cat) delete recipe.wardrobe[k];
          }
        }
        recipe.wardrobe[w.id] = { color: w.color, trim: w.trim, fabric: w.fabric, opacity: w.opacity };
        selectedWItem = w.id;
      }
      renderWardrobeList();
      syncWardrobeTweaker();
      updateBodyIndices();
      refit();
    });
    return btn;
  }));
}

function syncWardrobeTweaker() {
  const tw = $("w-tweaker");
  const st = selectedWItem && recipe.wardrobe?.[selectedWItem];
  tw.hidden = !st;
  if (!st) return;
  $("w-color").value = st.color;
  $("w-trim").value = st.trim;
  $("w-fabric").value = st.fabric;
  $("w-opacity").value = st.opacity;
  $("v-w-opacity").textContent = (+st.opacity).toFixed(2);
}

for (const id of ["w-color", "w-trim", "w-fabric", "w-opacity"]) {
  $(id).addEventListener("input", () => {
    const st = selectedWItem && recipe.wardrobe?.[selectedWItem];
    if (!st) return;
    if (id === "w-color") st.color = $(id).value;
    if (id === "w-trim") st.trim = $(id).value;
    if (id === "w-fabric") st.fabric = $(id).value;
    if (id === "w-opacity") { st.opacity = +$(id).value; $("v-w-opacity").textContent = st.opacity.toFixed(2); }
    renderWardrobeList();
    refit();
  });
}

document.querySelectorAll("#w-cat-tabs button").forEach((b) => b.addEventListener("click", () => {
  activeWCat = b.dataset.wcat;
  document.querySelectorAll("#w-cat-tabs button").forEach((x) => x.classList.toggle("on", x === b));
  renderWardrobeList();
}));

$("strip-clothes").addEventListener("click", async () => {
  recipe.outfit = recipe.top = recipe.bottom = recipe.shoes = null;
  recipe.wardrobe = {};
  selectedWItem = null;
  recipe.fullSkin = true;
  $("full-skin").checked = true;
  for (const c of ITEM_SLOTS) renderTiles(c);
  renderWardrobeList();
  syncWardrobeTweaker();
  await Promise.all(CLOTHES.map((c) => setSlot(c, null)));
  updateBodyIndices();
  refit();
});

// ---- Presets, Swatches, Face & Body Sliders --------------------------------------------------
let basePresetList = null;
async function renderBasePresets() {
  try {
    basePresetList ??= (await fetchRetry(A + "bases/bases.json").then((r) => r.json())).presets;
    $("base-presets").replaceChildren(...basePresetList.map((p) => {
      const btn = document.createElement("button");
      btn.type = "button"; btn.textContent = p.label; btn.title = p.description || p.label;
      btn.addEventListener("click", async () => {
        const next = structuredClone(recipe);
        next.body = { ...structuredClone(DEFAULT_RECIPE.body), ...structuredClone(p.body) };
        if (p.face) next.face = { ...structuredClone(p.face) };
        if (p.skin) next.skin = { ...structuredClone(DEFAULT_RECIPE.skin), ...structuredClone(p.skin) };
        if (p.eyes) next.eyes = p.eyes;
        if (p.hair) next.hair = { ...structuredClone(DEFAULT_RECIPE.hair), ...structuredClone(p.hair) };
        if (p.eyebrows) next.eyebrows = p.eyebrows;
        if (p.eyebrowHeight !== undefined) next.eyebrowHeight = p.eyebrowHeight;
        if (p.makeup) next.makeup = { ...structuredClone(DEFAULT_RECIPE.makeup), ...structuredClone(p.makeup) };
        if (p.anatomy) next.anatomy = { ...structuredClone(DEFAULT_ANATOMY), ...structuredClone(p.anatomy) };
        next.customIris = null;
        await applyRecipe(next);
      });
      return btn;
    }));
  } catch { /* ignore */ }
}

function renderSwatches() {
  const eyes = $("eyes"); eyes.replaceChildren();
  for (const [name, file] of Object.entries(index.eyeColors)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch" + (recipe.eyes === name && !recipe.customIris ? " on" : ""); b.title = name;
    const size = 30 / 0.25;
    b.style.backgroundImage = `url(${A}thumbs/eye_${name}.jpg)`; b.style.backgroundSize = `${size}px`;
    b.style.backgroundPosition = `${15 - 0.703 * size}px ${15 - 0.298 * size}px`;
    b.addEventListener("click", async () => {
      recipe.eyes = name; recipe.customIris = null; renderSwatches();
      const entry = worn.get("eyes"); if (entry) await setItemTexture(entry, file, "eyes");
    });
    eyes.append(b);
  }
  const hair = $("hair-color"); hair.replaceChildren();
  const nat = document.createElement("button");
  nat.type = "button"; nat.className = "swatch natural" + (recipe.hair.color ? "" : " on"); nat.title = "As made";
  nat.addEventListener("click", () => setHairColor(null)); hair.append(nat);
  for (const [name, color] of Object.entries({ ...HAIR_COLORS, ...FANTASY_HAIR })) {
    const b = document.createElement("button"); b.type = "button";
    b.className = "swatch" + (recipe.hair.color === color ? " on" : ""); b.title = name; b.style.background = color;
    b.addEventListener("click", () => setHairColor(color)); hair.append(b);
  }
  const custom = document.createElement("input"); custom.type = "color"; custom.value = recipe.hair.color ?? "#4f3a6e";
  custom.addEventListener("input", () => setHairColor(custom.value, true)); hair.append(custom);

  const skinBox = $("skin-color"); skinBox.replaceChildren();
  const sNat = document.createElement("button"); sNat.type = "button";
  sNat.className = "swatch" + (recipe.skin.color ? "" : " on"); sNat.title = "Natural";
  sNat.style.background = "linear-gradient(135deg, #f3d5be, #5a3a28)";
  sNat.addEventListener("click", () => { recipe.skin.color = null; renderSwatches(); scheduleSkin(); });
  skinBox.append(sNat);
  for (const [name, color] of Object.entries(SKIN_COLORS)) {
    const b = document.createElement("button"); b.type = "button";
    b.className = "swatch" + (recipe.skin.color === color ? " on" : ""); b.title = name; b.style.background = color;
    b.addEventListener("click", () => { recipe.skin.color = color; renderSwatches(); scheduleSkin(); });
    skinBox.append(b);
  }
}

function setHairColor(color, keepSwatches) {
  recipe.hair.color = color;
  if (!keepSwatches) renderSwatches();
  for (const slot of Object.keys(HAIR_SLOTS)) { const e = worn.get(slot); if (e) recolor(e, slot); }
  scheduleSkin();
}

function buildFaceSliders() {
  buildRangeSliders("face-shape", base.modifiers.map((m) => ({ id: m.id, label: m.label, group: m.group, min: m.decr ? -1 : 0, max: 1, step: 0.01, default: 0 })),
    (s) => recipe.face[s.id] ?? 0, (s, v) => { recipe.face[s.id] = v; }, { onChange: () => refit() });
}
function buildBodyMorphSliders() {
  buildRangeSliders("body-morphs", BODY_MORPH_SLIDERS, (s) => recipe.body[s.id] ?? s.default ?? 0, (s, v) => { recipe.body[s.id] = v; }, { onChange: () => refit() });
}
function buildAnatomySliders() {
  buildRangeSliders("anatomy-sliders", ANATOMY_SLIDERS, (s) => recipe.anatomy[s.id] ?? s.default ?? 1, (s, v) => { recipe.anatomy[s.id] = v; }, { onChange: () => refit() });
}
function buildPoseControls() {
  $("pose-presets").replaceChildren(...Object.entries(POSE_PRESETS).map(([id, def]) => {
    const b = document.createElement("button"); b.type = "button"; b.dataset.poseId = id; b.textContent = def.label;
    b.addEventListener("click", () => {
      recipe.pose = { preset: id, joints: { ...def.joints } };
      applyPose(rigState, recipe.pose.joints, def.fingers);
      syncPoseControls();
    });
    return b;
  }));
  buildRangeSliders("pose-sliders", JOINT_SLIDERS, (s) => recipe.pose?.joints?.[s.id] ?? 0, (s, v) => {
    recipe.pose.preset = "custom"; recipe.pose.joints[s.id] = v;
  }, { suffix: "°", onChange: () => { applyPose(rigState, recipe.pose.joints); syncPosePresetButtons(); } });
}
function syncPosePresetButtons() {
  const cur = recipe.pose?.preset ?? "model";
  document.querySelectorAll("#pose-presets button").forEach((b) => b.classList.toggle("on", b.dataset.poseId === cur));
}
function syncPoseControls() {
  syncPosePresetButtons();
  for (const input of $("pose-sliders").querySelectorAll("input[data-key]")) {
    const v = recipe.pose?.joints?.[input.dataset.key] ?? 0;
    input.value = v; input.previousElementSibling.textContent = `${Math.round(v)}°`;
  }
}

document.querySelectorAll("#anatomy-detail button").forEach((b) => b.addEventListener("click", () => {
  recipe.anatomy.detail = b.dataset.detail;
  syncAnatomyControls();
  refit();
}));
function syncAnatomyControls() {
  const d = recipe.anatomy?.detail ?? "standard";
  document.querySelectorAll("#anatomy-detail button").forEach((b) => b.classList.toggle("on", b.dataset.detail === d));
  $("anatomy-sliders").hidden = d === "off";
  $("full-skin").checked = !!recipe.fullSkin;
  for (const input of $("anatomy-sliders").querySelectorAll("input[data-key]")) {
    const v = recipe.anatomy?.[input.dataset.key] ?? 1;
    input.value = v; input.previousElementSibling.textContent = (+v).toFixed(2);
  }
}

$("full-skin").addEventListener("change", () => { recipe.fullSkin = $("full-skin").checked; updateBodyIndices(); refit(); });
$("reset-body-morphs").addEventListener("click", () => { for (const s of BODY_MORPH_SLIDERS) recipe.body[s.id] = s.default ?? 0; syncControls(); refit(); });
$("reset-pose").addEventListener("click", () => { recipe.pose = structuredClone(DEFAULT_POSE); applyPose(rigState, {}); syncPoseControls(); });

function syncControls() {
  for (const id of SLIDERS) $(id).value = recipe.body[id];
  for (const r of RACES) $(r).value = recipe.body.race[r];
  $("tone").value = recipe.skin.tone;
  $("skin-sss").value = recipe.skin.sss ?? 0.72; $("v-sss").textContent = (+$("skin-sss").value).toFixed(2);
  $("skin-gloss").value = recipe.skin.gloss ?? 0.32; $("v-gloss").textContent = (+$("skin-gloss").value).toFixed(2);
  $("skin-blush").value = recipe.skin.blush ?? 0.45; $("v-blush").textContent = (+$("skin-blush").value).toFixed(2);
  $("skin-freckles").value = recipe.skin.freckles ?? 0; $("v-freckles").textContent = (+$("skin-freckles").value).toFixed(2);
  $("hair-highlight").value = recipe.hair.highlight ?? "#c5a3ff";
  $("hair-tip").value = recipe.hair.tipColor ?? "#8b6cc9";
  $("hair-sheen").value = recipe.hair.sheen ?? 0.75; $("v-hair-sheen").textContent = (+$("hair-sheen").value).toFixed(2);
  $("physics-amount").value = recipe.physics ?? 0.55; $("v-physics").textContent = (+$("physics-amount").value).toFixed(2);
  $("brow-height").value = recipe.eyebrowHeight; $("v-brow-height").textContent = recipe.eyebrowHeight.toFixed(1) + " cm";
  for (const input of $("face-shape").querySelectorAll("input[data-key]")) {
    const v = recipe.face[input.dataset.key] ?? 0; input.value = v; input.previousElementSibling.textContent = (+v).toFixed(2);
  }
  for (const input of $("body-morphs").querySelectorAll("input[data-key]")) {
    const v = recipe.body[input.dataset.key] ?? 0; input.value = v; input.previousElementSibling.textContent = (+v).toFixed(2);
  }
  syncAnatomyControls(); syncPoseControls();
  for (const name of ["eyeshadow", "lips", "nails"]) { $(`mk-${name}`).value = recipe.makeup[name].amount; $(`mc-${name}`).value = recipe.makeup[name].color; }
  $("name").value = recipe.name ?? "";
  showValues(); renderSwatches();
  for (const c of ITEM_SLOTS) renderTiles(c);
  renderWardrobeList(); syncWardrobeTweaker();
}

let transientStatus = "", statusTimer = 0;
function flashStatus(html, ms = 5000) {
  transientStatus = html; $("status").innerHTML = html;
  clearTimeout(statusTimer); statusTimer = setTimeout(() => { transientStatus = ""; updateStatus(); }, ms);
}
function updateStatus() {
  if (transientStatus) return;
  const tris = Math.round(bodyGeom.index.count / 3) + [...worn.values()].reduce((s, e) => s + e.item.info.triangles, 0);
  $("status").textContent = `${tris.toLocaleString()} tris · Subdiv + 4K Shadows + SSS`;
}

// Expressions
const exprSelect = $("expr");
for (const name of Object.keys(base.expressions)) exprSelect.append(new Option(name.replace("_", " "), name));
function applyExpression(weights) {
  for (const mesh of [bodyMesh, ...[...worn.values()].map((e) => e.mesh)]) {
    const dict = mesh.morphTargetDictionary, inf = mesh.morphTargetInfluences;
    if (!dict) continue;
    inf.fill(0);
    for (const [expr, w] of Object.entries(weights)) for (const [shape, sw] of base.expressions[expr] ?? []) {
      if (shape in dict) inf[dict[shape]] = Math.min(1, inf[dict[shape]] + w * sw);
    }
  }
}

// ---- Ready-Made Presets, Surprise & Share ----------------------------------------------------
let presetList = null;
async function renderPresets() {
  try {
    presetList ??= (await fetchRetry(A + "presets/presets.json").then((r) => r.json())).presets;
    $("presets").replaceChildren(...presetList.map((p) => tile(p.label, `${A}presets/${p.id}.webp`, false, () => {
      applyRecipe({ ...structuredClone(p.recipe), name: recipe.name });
    })));
  } catch { /* ignore */ }
}
$("surprise").addEventListener("click", async () => {
  if (!basePresetList?.length) return;
  const pick = basePresetList[Math.floor(Math.random() * basePresetList.length)];
  const next = structuredClone(recipe);
  next.body = { ...structuredClone(DEFAULT_RECIPE.body), ...structuredClone(pick.body) };
  next.face = { ...structuredClone(pick.face ?? {}) };
  next.hair.color = Object.values({ ...HAIR_COLORS, ...FANTASY_HAIR })[Math.floor(Math.random() * 14)];
  const wPick = WARDROBE_ITEMS.filter((w) => w.cat === "outfit");
  const out = wPick[Math.floor(Math.random() * wPick.length)];
  next.wardrobe = { [out.id]: { color: out.color, trim: out.trim, fabric: out.fabric, opacity: out.opacity } };
  await applyRecipe(next);
});
$("share").addEventListener("click", async () => {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(recipe));
    const packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    let bin = ""; for (const b of packed) bin += String.fromCharCode(b);
    const link = `${location.origin}${location.pathname}#r=${btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
    history.replaceState(null, "", link);
    await navigator.clipboard?.writeText(link);
    flashStatus('<span class="ok">Share link copied</span>');
  } catch { flashStatus('<span class="bad">Could not copy link</span>'); }
});

// ---- Native Capacitor / Browser File Save Helper ---------------------------------------------
function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function saveBinaryFile(buffer, filename, folder = "AvatarStudio", mime = "application/octet-stream", directory = "DOCUMENTS") {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem?.writeFile) {
    const res = await cap.Plugins.Filesystem.writeFile({
      path: `${folder}/${filename}`, data: bufferToBase64(buffer), directory, recursive: true,
    });
    return res?.uri || `${directory}/${folder}/${filename}`;
  }
  const url = URL.createObjectURL(new Blob([buffer], { type: mime }));
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return filename;
}

// ---- Nano Banana Reference Portrait Importer -------------------------------------------------
$("btn-ref").addEventListener("click", () => $("ref-file").click());
$("ref-file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = "";
  flashStatus("Analyzing reference portrait…", 10000);
  try {
    const info = await analyzeReferenceImage(f);
    $("ref-img").src = info.previewUrl;
    $("ref-card").hidden = false;
    if (info.detected) {
      recipe.face = { ...recipe.face, ...info.face };
      recipe.skin.tone = info.tone;
      if (info.hairHex) recipe.hair.color = info.hairHex;
      if (info.irisHex) { recipe.customIris = info.irisHex; applyCustomIrisTexture(info.irisHex); }
    }
    if (info.outfitColor && Object.keys(recipe.wardrobe ?? {}).length) {
      const first = Object.keys(recipe.wardrobe)[0];
      recipe.wardrobe[first].color = info.outfitColor;
    }
    syncControls(); composeSkin(); refit();
    const h = worn.get("hair"); if (h) recolor(h, "hair");
    flashStatus(`<span class="ok">Reference applied</span> (${info.detected ? "face + palette" : "palette sampled"})`);
  } catch (err) {
    flashStatus(`<span class="bad">Import failed: ${err.message}</span>`);
  }
});
$("ref-opacity").addEventListener("input", () => { $("ref-img").style.opacity = $("ref-opacity").value; });
$("ref-close").addEventListener("click", () => { $("ref-card").hidden = true; });

// ---- Photoshoot Studio (9:16 / 4:5 / 1:1, 35/50/85mm, Capture 4K Photo) ---------------------
let shootAspect = "9:16";
function updateShootFrame() {
  const el = $("shoot-frame");
  const [aw, ah] = shootAspect.split(":").map(Number);
  const maxW = window.innerWidth * 0.88, maxH = window.innerHeight * 0.72;
  const r = aw / ah;
  const w = maxW / maxH > r ? maxH * r : maxW;
  const h = w / r;
  el.style.width = `${w}px`; el.style.height = `${h}px`;
}
$("btn-shoot").addEventListener("click", () => {
  const open = $("shoot-hud").hidden;
  $("shoot-hud").hidden = !open;
  $("shoot-guide").hidden = !open;
  $("btn-shoot").classList.toggle("active", open);
  if (open) updateShootFrame();
});
$("btn-shoot-close").addEventListener("click", () => {
  $("shoot-hud").hidden = true; $("shoot-guide").hidden = true; $("btn-shoot").classList.remove("active");
  camera.fov = 32; camera.updateProjectionMatrix();
});
document.querySelectorAll("#shoot-hud [data-aspect]").forEach((b) => b.addEventListener("click", () => {
  shootAspect = b.dataset.aspect;
  document.querySelectorAll("#shoot-hud [data-aspect]").forEach((x) => x.classList.toggle("on", x === b));
  updateShootFrame();
}));
document.querySelectorAll("#shoot-hud [data-lens]").forEach((b) => b.addEventListener("click", () => {
  const mm = +b.dataset.lens;
  camera.fov = 2 * Math.atan(18 / mm) * (180 / Math.PI);
  camera.updateProjectionMatrix();
  document.querySelectorAll("#shoot-hud [data-lens]").forEach((x) => x.classList.toggle("on", x === b));
}));
$("btn-capture-4k").addEventListener("click", async () => {
  flashStatus("Capturing 4K PNG…", 8000);
  const oldPR = renderer.getPixelRatio();
  try {
    renderer.setPixelRatio(3);
    renderer.setSize(viewEl.clientWidth, viewEl.clientHeight, false);
    post.setSize(viewEl.clientWidth, viewEl.clientHeight, 3);
    post.render();
    const blob = await new Promise((res) => renderer.domElement.toBlob(res, "image/png"));
    const buf = await blob.arrayBuffer();
    const saved = await saveBinaryFile(buf, `avatar_${Date.now()}.png`, "AvatarStudio", "image/png", "DOCUMENTS");
    flashStatus(`<span class="ok">Saved 4K photo</span> (${saved})`);
  } catch (err) {
    flashStatus(`<span class="bad">Capture failed: ${err.message}</span>`);
  } finally {
    renderer.setPixelRatio(oldPR);
    resize();
  }
});

// ---- 2-Stage Motion Capture ------------------------------------------------------------------
const mocap = createMocapSession({
  onStatus: (msg) => { $("mocap-status").textContent = msg; },
  onFrame: (f) => {
    const merged = { ...(recipe.pose?.joints ?? {}), ...f.joints };
    applyPose(rigState, merged);
    applyExpression(f.expr);
  },
});
let lastTake = null;
$("btn-mocap").addEventListener("click", () => { $("mocap-modal").hidden = false; });
$("mocap-close").addEventListener("click", () => { mocap.unload(); $("mocap-modal").hidden = true; post.setDraftMode(!$("toggle-hq").checked); });
$("mocap-cam").addEventListener("click", async () => {
  post.setDraftMode(true); $("mocap-stop").disabled = false; $("mocap-bake").disabled = true;
  try { await mocap.startCamera($("mocap-video")); } catch (err) { $("mocap-status").textContent = err.message; }
});
$("mocap-file-btn").addEventListener("click", () => $("mocap-file").click());
$("mocap-file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = "";
  post.setDraftMode(true); $("mocap-stop").disabled = false; $("mocap-bake").disabled = true;
  try { await mocap.startVideoFile($("mocap-video"), f); } catch (err) { $("mocap-status").textContent = err.message; }
});
$("mocap-stop").addEventListener("click", () => {
  lastTake = mocap.stop();
  $("mocap-stop").disabled = true;
  $("mocap-bake").disabled = !lastTake?.frames?.length;
  post.setDraftMode(!$("toggle-hq").checked);
});
$("mocap-bake").addEventListener("click", async () => {
  if (!lastTake?.frames?.length) return;
  mocap.unload(); // Free MediaPipe RAM before Stage 2 Ultra bake!
  const [w, h] = $("mocap-res").value.split("x").map(Number);
  const fps = +$("mocap-fps").value;
  $("mocap-bake").disabled = true;
  post.setDraftMode(false);
  try {
    const mp4 = await bakeMocapToMp4({
      take: lastTake, width: w, height: h, fps,
      renderFrame: (sample, ctx, cw, ch) => {
        applyPose(rigState, { ...(recipe.pose?.joints ?? {}), ...sample.joints });
        applyExpression(sample.expr);
        post.render();
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(renderer.domElement, 0, 0, cw, ch);
      },
      onProgress: (i, n) => { $("mocap-status").textContent = `Baking Ultra MP4 frame ${i}/${n}…`; },
    });
    const saved = await saveBinaryFile(mp4, `avatar_mocap_${Date.now()}.mp4`, "AvatarStudio", "video/mp4", "DOCUMENTS");
    $("mocap-status").textContent = `Saved Ultra MP4: ${saved}`;
    flashStatus(`<span class="ok">Saved MP4</span> (${saved})`);
  } catch (err) {
    $("mocap-status").textContent = `Bake failed: ${err.message}`;
  } finally {
    $("mocap-bake").disabled = false;
  }
});

// ---- Export Modal (VRM / GLB / Open) ---------------------------------------------------------
$("btn-export").addEventListener("click", () => { $("export-modal").hidden = false; });
$("export-close").addEventListener("click", () => { $("export-modal").hidden = true; });

async function exportVRM() {
  await base.loadMore();
  const fullSkin = document.createElement("canvas"); fullSkin.width = fullSkin.height = 2048;
  await paintSkin(fullSkin, "textures/");
  const skinImage = await encodeImage(fullSkin, { jpeg: true });
  const { heads, tails } = fitRig(base.rig, current);
  const matrices = tPose(base.rig, heads, tails);
  const bodyPosed = skinPositions(current, base.joints, base.weights, matrices);
  let lowest = Infinity;
  for (let r = 0; r < bodySource.length; r++) lowest = Math.min(lowest, bodyPosed[bodySource[r] * 3 + 1]);
  const u = base.unitsPerMeter;
  const toMeters = (a) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { o[i] = a[i] / u; o[i + 1] = (a[i + 1] - lowest) / u; o[i + 2] = a[i + 2] / u; } return o; };
  const bones = base.rig.bones.map((b, i) => {
    const h = heads[i].clone().applyMatrix4(matrices[i]);
    return { name: b.name, parent: b.parent, head: new THREE.Vector3(h.x / u, (h.y - lowest) / u, h.z / u) };
  });
  const bodyPos = toMeters(bodyPosed);
  const meshes = [{ name: "body", positions: bodyPos, normals: smoothNormals(bodyPos, bodySource, base.body.indices), source: bodySource,
    uv: base.body.uv, indices: base.body.indices, joints: base.joints, weights: base.weights, morphs: base.faceShapes,
    image: skinImage, alpha: "OPAQUE", doubleSided: false }];
  let springs = null;
  for (const [slot, e] of worn) {
    const it = e.item;
    const pos = toMeters(skinPositions(e.fitted, it.skin.joints, it.skin.weights, matrices));
    let skin = it.skin;
    if (slot === "hair") {
      springs = addHairSprings({ bones, hair: { positions: pos, joints: it.skin.joints, weights: it.skin.weights }, body: { positions: bodyPos, ids: [...new Set(bodySource)] } });
      if (springs) skin = { joints: springs.joints, weights: springs.weights };
    }
    if (index.categories[slot]?.items.find((i) => i.id === it.id)?.skirt) skin = skirtSkin({ bones, positions: pos, joints: skin.joints, weights: skin.weights });
    const cut = it.info.cutout;
    const image = e.canvas ? await encodeImage(e.recolored ? e.canvas : e.url, { jpeg: !cut, maxSize: cut ? 1024 : 2048 }) : null;
    meshes.push({ name: slot === "eyes" ? "eyes" : it.id, positions: pos, normals: smoothNormals(pos, it.source, it.indices), source: it.source,
      uv: it.uv, indices: it.indices, joints: skin.joints, weights: skin.weights, morphs: it.faceShapes,
      image, color: [0.95, 0.94, 0.91, 1], tint: slot === "tongue01" ? new THREE.Color(TONGUE_TINT).toArray().concat(1) : null, alpha: cut ? "MASK" : "OPAQUE", alphaCutoff: cutoff(slot), doubleSided: slot !== "teeth_front" && slot !== "tongue01" });
  }
  const meta = { name: recipe.name || "Avatar Studio Character", version: "1", authors: ["Avatar Studio Ultra"],
    copyrightInformation: "CC0 MakeHuman base with Avatar Studio procedural sculpting", licenseUrl: "https://vrm.dev/licenses/1.0/",
    avatarPermission: "everyone", allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false,
    commercialUsage: "corporation", allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false,
    creditNotation: "unnecessary", allowRedistribution: true, modification: "allowModificationRedistribution" };
  return writeVRM({ bones, humanoid: base.rig.humanoid, meshes, expressions: base.expressions, meta, recipe, generator: "AvatarEditor",
    springBone: springs ? springBoneExtension(bones, springs.springBone) : null });
}

function plainGLB(vrm) {
  const dv = new DataView(vrm), jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(vrm, 20, jsonLen)));
  for (const k of Object.keys(json.extensions ?? {})) if (k.startsWith("VRMC_")) delete json.extensions[k];
  if (json.extensions && !Object.keys(json.extensions).length) delete json.extensions;
  json.extensionsUsed = (json.extensionsUsed ?? []).filter((k) => !k.startsWith("VRMC_"));
  if (!json.extensionsUsed.length) delete json.extensionsUsed;
  const bytes = new TextEncoder().encode(JSON.stringify(json)), padded = (bytes.length + 3) & ~3;
  const bin = new Uint8Array(vrm, 20 + jsonLen), out = new Uint8Array(20 + padded + bin.length);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, 0x46546c67, true); odv.setUint32(4, 2, true); odv.setUint32(8, out.length, true);
  odv.setUint32(12, padded, true); odv.setUint32(16, 0x4e4f534a, true);
  out.set(bytes, 20); out.fill(0x20, 20 + bytes.length, 20 + padded); out.set(bin, 20 + padded);
  return out.buffer;
}

async function doExport(asGLB, btn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Building…";
  try {
    const vrm = await exportVRM();
    const payload = asGLB ? plainGLB(vrm) : vrm;
    const baseName = (recipe.name || "avatar").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "avatar";
    const filename = baseName + (asGLB ? ".glb" : ".vrm");
    const saved = await saveBinaryFile(payload, filename, "AvatarStudio", "model/gltf-binary", "DOCUMENTS");
    flashStatus(`<span class="ok">Saved ${filename}</span> (${saved})`);
  } catch (err) {
    flashStatus(`<span class="bad">Export failed: ${err.message}</span>`);
  } finally { btn.textContent = label; btn.disabled = false; }
}
$("download").addEventListener("click", () => doExport(false, $("download")));
$("download-glb").addEventListener("click", () => doExport(true, $("download-glb")));
$("open").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = "";
  try {
    const buf = await f.arrayBuffer();
    const dv = new DataView(buf);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, dv.getUint32(12, true))));
    const found = json.asset?.extras?.avatarEditorRecipe;
    if (!found) throw new Error("Only avatars exported from Avatar Studio can reopen.");
    await applyRecipe(found);
    $("export-modal").hidden = true;
  } catch (err) { flashStatus(`<span class="bad">${err.message}</span>`); }
});

// ---- Apply Recipe & Startup ------------------------------------------------------------------
async function applyRecipe(next) {
  const merged = structuredClone(DEFAULT_RECIPE);
  for (const [k, v] of Object.entries(next)) merged[k] = typeof v === "object" && v && !Array.isArray(v) ? { ...merged[k], ...v } : v;
  merged.body = { ...structuredClone(DEFAULT_RECIPE.body), ...(next.body ?? {}), race: { ...DEFAULT_RECIPE.body.race, ...(next.body?.race ?? {}) } };
  merged.anatomy = { ...structuredClone(DEFAULT_ANATOMY), ...(next.anatomy ?? {}) };
  merged.pose = { preset: next.pose?.preset ?? DEFAULT_POSE.preset, joints: { ...(next.pose?.joints ?? {}) } };
  merged.skin = { ...structuredClone(DEFAULT_RECIPE.skin), ...(next.skin ?? {}) };
  merged.hair = { ...structuredClone(DEFAULT_RECIPE.hair), ...(next.hair ?? {}) };
  merged.makeup = { ...structuredClone(DEFAULT_RECIPE.makeup), ...(next.makeup ?? {}) };
  merged.wardrobe = structuredClone(next.wardrobe ?? {});
  recipe = merged;
  syncControls();
  await composeSkin();
  await Promise.all(ITEM_SLOTS.map((c) => setSlot(c, c === "hair" ? recipe.hair.style : recipe[c])));
  updateBodyIndices();
  refit();
  for (const slot of Object.keys(HAIR_SLOTS)) { const e = worn.get(slot); if (e) recolor(e, slot); }
  if (recipe.customIris) applyCustomIrisTexture(recipe.customIris);
  else { const eyes = worn.get("eyes"); if (eyes) await setItemTexture(eyes, index.eyeColors[recipe.eyes], "eyes"); }
}

buildFaceSliders();
buildBodyMorphSliders();
buildAnatomySliders();
buildPoseControls();
renderBasePresets();
renderPresets();

for (const slot of ALWAYS) {
  const entry = await makeWorn(slot === "eyes" ? "low-poly" : slot, slot);
  worn.set(slot, entry); avatar.add(entry.mesh);
}

// Open with Genshin Female preset right out of the box!
await applyRecipe(DEFAULT_RECIPE);
$("loading").style.opacity = "0";
setTimeout(() => $("loading")?.remove(), 350);
setCamera("body", true);
base.loadMore().then(refit, () => {});
window.avatarEditor = { applyRecipe, setCamera, applyHdriPreset, applyBackground, camera, controls, scene, avatar, renderer, get recipe() { return recipe; } };

// ---- Animation Loop (Smooth Camera Tween + Real-Time Soft-Body/Breathing Physics) ------------
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05); last = now;
  const t = now / 1000;

  if (camTween) {
    camTween.t = Math.min(1, camTween.t + dt / camTween.dur);
    const ease = 1 - Math.pow(1 - camTween.t, 3);
    camera.position.lerpVectors(camTween.fromPos, camTween.toPos, ease);
    controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, ease);
    if (camTween.t >= 1) camTween = null;
  }

  // Subtle living breathing & secondary jiggle/physics driven by recipe.physics slider.
  const phys = recipe.physics ?? 0.55;
  if (phys > 0.01 && !mocap.recording) {
    const breath = Math.sin(t * 1.65) * 0.018 * phys;
    const sway = Math.sin(t * 0.92) * 0.012 * phys;
    if (rigState.byName.spine_02) rigState.byName.spine_02.rotation.x = ((recipe.pose?.joints?.spinePitch ?? 0) * 0.45 * Math.PI / 180) + breath;
    if (rigState.byName.spine_03) rigState.byName.spine_03.rotation.x = ((recipe.pose?.joints?.chestPitch ?? 0) * Math.PI / 180) - breath * 0.85;
    if (rigState.byName.pelvis) rigState.byName.pelvis.rotation.z = ((recipe.pose?.joints?.pelvisRoll ?? 0) * Math.PI / 180) + sway * 0.5;
  }

  if (!mocap.recording) {
    const weights = {};
    if (exprSelect.value) weights[exprSelect.value] = 1;
    if ($("live").checked) {
      const b = t % 3.8;
      if (b < 0.16) weights.blink = Math.sin((b / 0.16) * Math.PI);
    }
    applyExpression(weights);
  }

  controls.update();
  post.render();
});
