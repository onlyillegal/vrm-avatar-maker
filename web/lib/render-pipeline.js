// Ultra-Realistic PBR Skin, Refractive Multi-Layer Eyes & HDR Studio Lighting Pipeline.
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export const STUDIO_ENVIRONMENTS = [
  {
    id: "soft_beauty",
    label: "Soft Beauty",
    hdr: "../assets/hdri/soft_beauty.hdr",
    bgTop: "#27242e",
    bgMid: "#3c3542",
    bgBot: "#1c1922",
    exposure: 1.08,
    envIntensity: 0.85,
    keyColor: 0xfff5ec,
    keyIntensity: 2.6,
    keyPos: [2.2, 3.8, 3.2],
    fillColor: 0xd4e2ff,
    fillIntensity: 0.95,
    fillPos: [-2.6, 2.2, 2.0],
    rimColor: 0xffe4f0,
    rimIntensity: 1.65,
    rimPos: [-1.4, 2.8, -2.8],
    floorColor: 0x26222c,
  },
  {
    id: "warm_golden",
    label: "Warm Golden",
    hdr: "../assets/hdri/warm_golden.hdr",
    bgTop: "#2a1e18",
    bgMid: "#4d3528",
    bgBot: "#1a120f",
    exposure: 1.12,
    envIntensity: 0.92,
    keyColor: 0xffd7a8,
    keyIntensity: 3.1,
    keyPos: [3.0, 2.9, 2.6],
    fillColor: 0xffe0c4,
    fillIntensity: 0.85,
    fillPos: [-2.2, 1.8, 2.2],
    rimColor: 0xffab72,
    rimIntensity: 2.0,
    rimPos: [-2.0, 2.4, -2.5],
    floorColor: 0x241914,
  },
  {
    id: "cyberpunk_neon",
    label: "Cyberpunk Neon",
    hdr: "../assets/hdri/cyberpunk_neon.hdr",
    bgTop: "#0e1022",
    bgMid: "#1e1a3a",
    bgBot: "#080814",
    exposure: 1.14,
    envIntensity: 0.88,
    keyColor: 0xff62b8,
    keyIntensity: 2.5,
    keyPos: [2.4, 3.2, 2.8],
    fillColor: 0x36e6ff,
    fillIntensity: 1.75,
    fillPos: [-2.8, 2.0, 2.2],
    rimColor: 0x9b66ff,
    rimIntensity: 2.3,
    rimPos: [0.0, 2.6, -2.9],
    floorColor: 0x111224,
  },
  {
    id: "dramatic_contrast",
    label: "Dramatic Contrast",
    hdr: "../assets/hdri/dramatic_contrast.hdr",
    bgTop: "#111216",
    bgMid: "#22242c",
    bgBot: "#090a0d",
    exposure: 1.05,
    envIntensity: 0.52,
    keyColor: 0xfff8f0,
    keyIntensity: 3.5,
    keyPos: [3.2, 4.0, 2.4],
    fillColor: 0x9eb4d4,
    fillIntensity: 0.42,
    fillPos: [-3.0, 1.8, 1.6],
    rimColor: 0xffffff,
    rimIntensity: 2.4,
    rimPos: [-1.8, 3.2, -2.8],
    floorColor: 0x14151a,
  },
];

// Deterministic pseudo-random helper for silky procedural micro-textures
function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Generates ultra-subtle silky micro-smooth normal & roughness maps for skin.
 * Avoids harsh pores/boney artifacts while giving lifelike soft highlight rolloff.
 */
export function createSkinMicroMaps(size = 256) {
  const nCanvas = document.createElement("canvas");
  nCanvas.width = nCanvas.height = size;
  const nCtx = nCanvas.getContext("2d");
  const nImg = nCtx.createImageData(size, size);

  const rCanvas = document.createElement("canvas");
  rCanvas.width = rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d");
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const h0 = hash2(x, y);
      const hx = hash2((x + 1) % size, y);
      const hy = hash2(x, (y + 1) % size);
      const wave = Math.sin(x * 0.19) * Math.cos(y * 0.19) * 0.15;
      const dx = (hx - h0) * 0.35 + wave * 0.1;
      const dy = (hy - h0) * 0.35 - wave * 0.1;
      nImg.data[i] = Math.round(128 + dx * 48);
      nImg.data[i + 1] = Math.round(128 + dy * 48);
      nImg.data[i + 2] = 255;
      nImg.data[i + 3] = 255;

      const rv = Math.round(115 + h0 * 24 + Math.sin(x * 0.08 + y * 0.07) * 10);
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(6, 6);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(6, 6);

  return { normalMap, roughnessMap };
}

/**
 * Generates a deep radial-fiber iris texture with crisp dark limbal ring,
 * inner golden pupil collar, soft sclera shading, and upper eyelid AO shadow.
 */
export function createIrisTexture(hexColor = "#4e7fb8", irisScale = 0.56, size = 512) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  const cx = size * 0.5, cy = size * 0.5;

  // Sclera base with warm corner vignette
  const scGrad = ctx.createRadialGradient(cx, cy, size * 0.12, cx, cy, size * 0.5);
  scGrad.addColorStop(0.0, "#fbfaf8");
  scGrad.addColorStop(0.62, "#f3efec");
  scGrad.addColorStop(0.92, "#e0cfd0");
  scGrad.addColorStop(1.0, "#c8a9ac");
  ctx.fillStyle = scGrad;
  ctx.fillRect(0, 0, size, size);

  const irisR = size * (0.28 + irisScale * 0.14);
  const pupilR = irisR * 0.48;
  const baseCol = new THREE.Color(hexColor);
  const darkCol = baseCol.clone().multiplyScalar(0.28);
  const brightCol = baseCol.clone().offsetHSL(0.02, 0.12, 0.14);

  // Outer limbal ring
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 1.06, 0, Math.PI * 2);
  ctx.fillStyle = `#${darkCol.getHexString()}`;
  ctx.fill();

  // Radial iris body gradient
  const iGrad = ctx.createRadialGradient(cx, cy, pupilR * 0.9, cx, cy, irisR);
  iGrad.addColorStop(0.0, `#${brightCol.getHexString()}`);
  iGrad.addColorStop(0.42, `#${baseCol.getHexString()}`);
  iGrad.addColorStop(0.84, `#${baseCol.clone().multiplyScalar(0.62).getHexString()}`);
  iGrad.addColorStop(1.0, `#${darkCol.getHexString()}`);
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fillStyle = iGrad;
  ctx.fill();

  // Crisp radial fiber striations
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 0.98, 0, Math.PI * 2);
  ctx.clip();
  for (let i = 0; i < 160; i++) {
    const a = (i / 160) * Math.PI * 2;
    const len = irisR * (0.55 + hash2(i, 1.3) * 0.44);
    ctx.strokeStyle = i % 3 === 0 ? "rgba(255,255,255,0.22)" : "rgba(10,12,24,0.20)";
    ctx.lineWidth = 1.0 + hash2(i, 3.7) * 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * pupilR, cy + Math.sin(a) * pupilR);
    ctx.lineTo(cx + Math.cos(a + (hash2(i, 7) - 0.5) * 0.04) * len, cy + Math.sin(a + (hash2(i, 7) - 0.5) * 0.04) * len);
    ctx.stroke();
  }
  // Subtle lower luminous crescent
  const cres = ctx.createRadialGradient(cx, cy + irisR * 0.35, 2, cx, cy + irisR * 0.35, irisR * 0.65);
  cres.addColorStop(0, "rgba(255,248,235,0.34)");
  cres.addColorStop(1, "rgba(255,248,235,0)");
  ctx.fillStyle = cres;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Deep pupil
  ctx.beginPath();
  ctx.arc(cx, cy, pupilR, 0, Math.PI * 2);
  ctx.fillStyle = "#08080e";
  ctx.fill();

  // Crisp studio catchlight reflections baked gently beneath cornea dome
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.beginPath();
  ctx.ellipse(cx - irisR * 0.34, cy - irisR * 0.36, irisR * 0.16, irisR * 0.11, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.58)";
  ctx.beginPath();
  ctx.arc(cx + irisR * 0.32, cy + irisR * 0.28, irisR * 0.06, 0, Math.PI * 2);
  ctx.fill();

  // Upper eyelid soft ambient occlusion shadow
  const lidAO = ctx.createLinearGradient(0, cy - irisR * 1.15, 0, cy + irisR * 0.1);
  lidAO.addColorStop(0, "rgba(32,16,22,0.42)");
  lidAO.addColorStop(1, "rgba(32,16,22,0)");
  ctx.fillStyle = lidAO;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a soft studio cyclorama backdrop texture matching the active lighting preset.
 */
function createBackdropTexture(envCfg) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 512;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, envCfg.bgTop);
  g.addColorStop(0.55, envCfg.bgMid);
  g.addColorStop(1.0, envCfg.bgBot);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const rad = ctx.createRadialGradient(256, 210, 30, 256, 240, 300);
  rad.addColorStop(0, "rgba(255,255,255,0.09)");
  rad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds an ultra-realistic MeshPhysicalMaterial for skin with SSS sheen, warm peach/rose
 * terminator scatter, silky micro-normals (normalScale: 0.22), gloss/oil, blush, and tan!
 */
export function createSkinMaterial(microMaps) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#f4d4c3"),
    roughness: 0.46,
    metalness: 0.0,
    normalMap: microMaps.normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: microMaps.roughnessMap,
    sheen: 0.42,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color("#ff9f8e"),
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.72,
  });
  return mat;
}

/**
 * Refractive glossy cornea dome material for crisp wet catchlights.
 */
export function createCorneaMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.13,
    ior: 1.376,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    roughness: 0.02,
    metalness: 0.0,
    depthWrite: false,
    envMapIntensity: 2.2,
  });
}

/**
 * Creates the full studio WebGL2 + HDR + 4K Shadows + Bloom render pipeline.
 */
export function createRenderPipeline(container) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.prepend(renderer.domElement);

  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
  const isSoftwareGl = /swiftshader|llvmpipe|software/i.test(gpuName);
  const shadowSize = isSoftwareGl ? 1024 : 4096;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 390 / 844, 0.05, 40);
  camera.position.set(0.0, 1.08, 3.65);

  // Post-processing composer with subtle studio Bloom
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(390, 844), 0.16, 0.42, 0.92);
  composer.addPass(bloomPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // 3-point Studio Lights (4096x4096 PCFShadowMap on hardware GPU Key)
  const keyLight = new THREE.DirectionalLight(0xfff5ec, 2.6);
  keyLight.position.set(2.2, 3.8, 3.2);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(shadowSize, shadowSize);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 12;
  const sc = 1.45;
  keyLight.shadow.camera.left = -sc;
  keyLight.shadow.camera.right = sc;
  keyLight.shadow.camera.top = 2.2;
  keyLight.shadow.camera.bottom = -0.3;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.018;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xd4e2ff, 0.95);
  fillLight.position.set(-2.6, 2.2, 2.0);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xffe4f0, 1.65);
  rimLight.position.set(-1.4, 2.8, -2.8);
  scene.add(rimLight);

  const hemiLight = new THREE.HemisphereLight(0xfff2eb, 0x2c2432, 0.65);
  scene.add(hemiLight);

  // Studio Cyclorama Floor with subtle specular reflection + soft radial fade
  const floorGeo = new THREE.CircleGeometry(6, 64);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x26222c,
    roughness: 0.62,
    metalness: 0.08,
    envMapIntensity: 0.35,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // Contact shadow disc under feet
  const shCanvas = document.createElement("canvas");
  shCanvas.width = shCanvas.height = 256;
  const shCtx = shCanvas.getContext("2d");
  const shGrad = shCtx.createRadialGradient(128, 128, 8, 128, 128, 124);
  shGrad.addColorStop(0.0, "rgba(0,0,0,0.48)");
  shGrad.addColorStop(0.45, "rgba(0,0,0,0.18)");
  shGrad.addColorStop(1.0, "rgba(0,0,0,0.0)");
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 256, 256);
  const contactTex = new THREE.CanvasTexture(shCanvas);
  const contactDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 1.15).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false })
  );
  contactDisc.position.y = 0.002;
  scene.add(contactDisc);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rgbeLoader = new HDRLoader();
  const hdrCache = new Map();
  let currentEnvId = "soft_beauty";
  let bgTex = null;

  async function setEnvironment(envId = "soft_beauty") {
    const cfg = STUDIO_ENVIRONMENTS.find((e) => e.id === envId) || STUDIO_ENVIRONMENTS[0];
    currentEnvId = cfg.id;

    renderer.toneMappingExposure = cfg.exposure;
    keyLight.color.setHex(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    keyLight.position.set(...cfg.keyPos);
    fillLight.color.setHex(cfg.fillColor);
    fillLight.intensity = cfg.fillIntensity;
    fillLight.position.set(...cfg.fillPos);
    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(...cfg.rimPos);
    floorMat.color.setHex(cfg.floorColor);

    if (bgTex) bgTex.dispose();
    bgTex = createBackdropTexture(cfg);
    scene.background = bgTex;
    scene.fog = new THREE.Fog(new THREE.Color(cfg.bgBot), 4.5, 11.5);

    if (hdrCache.has(cfg.id)) {
      scene.environment = hdrCache.get(cfg.id);
      scene.environmentIntensity = cfg.envIntensity;
      return cfg;
    }
    try {
      const hdr = await rgbeLoader.loadAsync(cfg.hdr);
      const envRT = pmrem.fromEquirectangular(hdr);
      hdr.dispose();
      hdrCache.set(cfg.id, envRT.texture);
      if (currentEnvId === cfg.id) {
        scene.environment = envRT.texture;
        scene.environmentIntensity = cfg.envIntensity;
      }
    } catch {
      // Graceful fallback if HDR file unavailable
    }
    return cfg;
  }

  let viewW = 390, viewH = 844;
  let sheetRatio = 0; // 0..0.5 fraction of bottom viewport occupied by open drawer
  let targetSheetRatio = 0;

  function resize(w, h) {
    viewW = Math.max(1, w);
    viewH = Math.max(1, h);
    renderer.setSize(viewW, viewH, false);
    composer.setSize(viewW, viewH);
    bloomPass.setSize(viewW, viewH);
    camera.aspect = viewW / viewH;
    applyViewOffset();
  }

  /**
   * Smart Camera Offset: when the bottom customization drawer opens (e.g. 0.38 = 38vh),
   * shifts the frustum projection smoothly so the full character frames cleanly inside
   * the visible top 62% of the screen above the sheet — never hidden behind controls!
   */
  function applyViewOffset() {
    if (sheetRatio > 0.002) {
      // Positive y offset shifts viewport window downward -> character moves UP into top visible area!
      const shiftY = viewH * sheetRatio * 0.34;
      camera.setViewOffset(viewW, viewH, 0, shiftY, viewW, viewH);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
  }

  function setDrawerOpenFraction(fraction = 0) {
    targetSheetRatio = Math.max(0, Math.min(0.55, fraction));
  }

  function stepCameraFraming(dt) {
    const diff = targetSheetRatio - sheetRatio;
    if (Math.abs(diff) > 0.0005) {
      sheetRatio += diff * Math.min(1, dt * 11);
      applyViewOffset();
    } else if (Math.abs(diff) > 0) {
      sheetRatio = targetSheetRatio;
      applyViewOffset();
    }
  }

  function render(dt = 0.016) {
    stepCameraFraming(dt);
    composer.render();
  }

  function setExposure(v) {
    renderer.toneMappingExposure = v;
  }

  function setBloomStrength(v) {
    bloomPass.strength = v;
  }

  function captureDataUrl(scale = 1, aspect = null) {
    const origW = viewW, origH = viewH;
    const origPR = renderer.getPixelRatio();
    const targetW = Math.round(origW * scale);
    let targetH = Math.round(origH * scale);
    if (aspect === "9:16") targetH = Math.round(targetW * (16 / 9));
    else if (aspect === "4:5") targetH = Math.round(targetW * (5 / 4));
    else if (aspect === "1:1") targetH = targetW;

    const prevOffset = sheetRatio;
    sheetRatio = 0;
    camera.clearViewOffset();
    camera.aspect = targetW / targetH;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(targetW, targetH, false);
    composer.setSize(targetW, targetH);
    composer.render();
    const dataUrl = renderer.domElement.toDataURL("image/png");

    // Restore live viewport
    renderer.setPixelRatio(origPR);
    sheetRatio = prevOffset;
    resize(origW, origH);
    return dataUrl;
  }

  const microMaps = createSkinMicroMaps(256);

  return {
    renderer,
    scene,
    camera,
    composer,
    keyLight,
    fillLight,
    rimLight,
    floor,
    microMaps,
    setEnvironment,
    setDrawerOpenFraction,
    setExposure,
    setBloomStrength,
    resize,
    render,
    captureDataUrl,
    get currentEnvId() { return currentEnvId; },
    get viewWidth() { return viewW; },
    get viewHeight() { return viewH; },
  };
}
