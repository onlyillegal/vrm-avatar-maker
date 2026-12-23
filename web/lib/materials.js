// Ultra Console-Grade PBR material, IndexedDB 4K texture cache, custom Subsurface Scattering shader,
// refractive cornea domes, real Radiance HDRI loader, and EffectComposer post-processing pipeline.
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export const HDRI_PRESETS = {
  soft_beauty: { label: "Beauty Dish", file: "hdri/soft_beauty.hdr", exposure: 1.04, key: [0xfff5e8, 2.75, [2.2, 2.6, 2.2]], fill: [0xbcd2ff, 0.72, [-2.5, 1.35, 1.45]], rim: [0xe6f0ff, 1.85, [-0.6, 2.45, -2.55]], hemi: [0xf7f5f2, 0x2d2828, 0.52] },
  warm_golden: { label: "Golden Hour", file: "hdri/warm_golden.hdr", exposure: 1.08, key: [0xffcc88, 2.9, [2.4, 2.4, 1.8]], fill: [0xdbe6ff, 0.55, [-2.2, 1.3, 1.4]], rim: [0xffe8bd, 1.8, [-1.5, 2.2, -2.2]], hemi: [0xffe4c4, 0x453528, 0.6] },
  cyberpunk_neon: { label: "Cyber Neon", file: "hdri/cyberpunk_neon.hdr", exposure: 1.12, key: [0xff4db8, 2.2, [2.6, 1.8, 1.6]], fill: [0x2ee8ff, 2.0, [-2.6, 1.7, 0.6]], rim: [0x9e7bff, 2.4, [0.0, 2.2, -2.6]], hemi: [0x9a8cff, 0x1a1626, 0.45] },
  dramatic_contrast: { label: "Dramatic", file: "hdri/dramatic_contrast.hdr", exposure: 1.02, key: [0xfff2e2, 3.2, [2.5, 3.0, 1.1]], fill: [0x5d7aa8, 0.4, [-2.5, 1.0, 1.0]], rim: [0xd6e8ff, 2.6, [-1.0, 2.6, -2.4]], hemi: [0xb4c2d8, 0x1a1c22, 0.35] },
};

// ---- IndexedDB PBR Texture Cache -------------------------------------------------------------
const DB_NAME = "avatar-studio-pbr-v1";
const STORE = "maps";

function openDb() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function getCachedBitmap(db, key) {
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        if (!req.result) { resolve(null); return; }
        createImageBitmap(req.result).then(resolve, () => resolve(null));
      };
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function putCachedBlob(db, key, blob) {
  if (!db || !blob) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, key);
  } catch { /* ignore quota failures gracefully */ }
}

// Fast deterministic hash noise for tileable skin micro-pores & weave generation.
function hash2(x, y, p) {
  const xi = ((x % p) + p) % p;
  const yi = ((y % p) + p) % p;
  let n = xi * 374761393 + yi * 668265263;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, p) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, p), b = hash2(x0 + 1, y0, p);
  const c = hash2(x0, y0 + 1, p), d = hash2(x0 + 1, y0 + 1, p);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Generate (or load from IndexedDB) tileable skin micro-pore normal, roughness, and cavity AO maps.
 * Defaults to 1024px live tile (repeated 6x6 -> effective 6K+ micro-pore detail across the body!)
 * or up to 2048/4096 when requested, keeping GPU RAM lean inside Android WebView.
 */
export async function loadSkinPbrMaps(tileSize = 1024) {
  const db = await openDb();
  const nKey = `skin_normal_${tileSize}`;
  const rKey = `skin_rough_${tileSize}`;
  const aKey = `skin_ao_${tileSize}`;

  let [nBmp, rBmp, aBmp] = await Promise.all([
    getCachedBitmap(db, nKey),
    getCachedBitmap(db, rKey),
    getCachedBitmap(db, aKey),
  ]);

  const makeCanvas = (s) => {
    const c = document.createElement("canvas");
    c.width = c.height = s;
    return c;
  };

  if (!nBmp || !rBmp || !aBmp) {
    const s = tileSize;
    const heights = new Float32Array(s * s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const u = x / s, v = y / s;
        // Multi-scale cellular micro-pores + gentle skin grain
        const g1 = smoothNoise(u * 28, v * 28, 28);
        const g2 = smoothNoise(u * 76, v * 76, 76);
        const pore = Math.pow(Math.max(0, 1 - smoothNoise(u * 168, v * 168, 168) * 1.35), 2.2);
        const fine = (hash2(x, y, s) - 0.5) * 0.08;
        heights[y * s + x] = g1 * 0.35 + g2 * 0.32 - pore * 0.35 + fine;
      }
    }

    const nCanvas = makeCanvas(s), nCtx = nCanvas.getContext("2d");
    const nImg = nCtx.createImageData(s, s);
    const rCanvas = makeCanvas(s), rCtx = rCanvas.getContext("2d");
    const rImg = rCtx.createImageData(s, s);
    const aCanvas = makeCanvas(s), aCtx = aCanvas.getContext("2d");
    const aImg = aCtx.createImageData(s, s);

    const strength = 2.6;
    for (let y = 0; y < s; y++) {
      const ym = ((y - 1 + s) % s) * s, yp = ((y + 1) % s) * s, row = y * s;
      for (let x = 0; x < s; x++) {
        const xm = (x - 1 + s) % s, xp = (x + 1) % s;
        const dx = (heights[row + xp] - heights[row + xm]) * strength;
        const dy = (heights[yp + x] - heights[ym + x]) * strength;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const o = (row + x) * 4;
        nImg.data[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
        nImg.data[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
        nImg.data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
        nImg.data[o + 3] = 255;

        const h = heights[row + x];
        // Subtle roughness micro-variation (peaks slightly glossier than pores)
        const rv = Math.max(90, Math.min(220, Math.round(148 - h * 58)));
        rImg.data[o] = rImg.data[o + 1] = rImg.data[o + 2] = rv;
        rImg.data[o + 3] = 255;

        // Subtle cavity AO in pores
        const av = Math.max(195, Math.min(255, Math.round(240 + h * 34)));
        aImg.data[o] = aImg.data[o + 1] = aImg.data[o + 2] = av;
        aImg.data[o + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    aCtx.putImageData(aImg, 0, 0);

    // Persist asynchronously to IndexedDB for instant subsequent boots.
    nCanvas.toBlob((b) => putCachedBlob(db, nKey, b), "image/png");
    rCanvas.toBlob((b) => putCachedBlob(db, rKey, b), "image/png");
    aCanvas.toBlob((b) => putCachedBlob(db, aKey, b), "image/png");

    nBmp = nCanvas;
    rBmp = rCanvas;
    aBmp = aCanvas;
  }

  const wrapTex = (src, repeat = 7) => {
    const tex = new THREE.Texture(src);
    tex.needsUpdate = true;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 8;
    return tex;
  };

  return {
    normalMap: wrapTex(nBmp, 7),
    roughnessMap: wrapTex(rBmp, 7),
    aoMap: wrapTex(aBmp, 7),
  };
}

/**
 * Overlay warm peach/rose subsurface blood-flow tinting & subtle optional freckles onto a composed
 * skin texture canvas (cheeks, nose tip, ears, lips, shoulders, elbows, knees, fingertips).
 */
export function applySkinSubsurfaceOverlay(ctx, S, { sss = 0.72, freckles = 0, blush = 0.45 } = {}) {
  // Baked anatomical Cavity & Crevice Ambient Occlusion (subtle natural shadowing).
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  const aoSpots = [
    // Approximate MakeHuman UV coordinates for subtle crevice depth
    [0.381, 0.252, 0.055, "#7d5b52", 0.26], // under chin / submental shadow
    [0.335, 0.285, 0.045, "#8a685e", 0.16], // left supraclavicular hollow
    [0.427, 0.285, 0.045, "#8a685e", 0.16], // right supraclavicular hollow
    [0.381, 0.292, 0.028, "#7e5d54", 0.22], // sternal notch
    [0.335, 0.365, 0.048, "#7a5850", 0.2],  // left inframammary crease
    [0.427, 0.365, 0.048, "#7a5850", 0.2],  // right inframammary crease
    [0.381, 0.562, 0.048, "#755249", 0.22], // inner thigh / pelvic crease
  ];
  for (const [u, v, r, hex, alpha] of aoSpots) {
    const cx = u * S, cy = v * S, rad = r * S;
    const g = ctx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
    g.addColorStop(0, hex);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  ctx.restore();

  if (sss > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    const spots = [
      // Approximate MakeHuman UV regions for soft rose/orange blood-flow warmth
      [0.381, 0.215, 0.055, "#e87872", 0.25 * sss], // nose/cheeks center-face
      [0.335, 0.21, 0.042, "#ee6e7d", (0.28 + blush * 0.42) * sss], // left cheek blush
      [0.427, 0.21, 0.042, "#ee6e7d", (0.28 + blush * 0.42) * sss], // right cheek blush
      [0.381, 0.305, 0.06, "#e89078", 0.14 * sss], // sternum/collarbone warmth
      [0.381, 0.515, 0.06, "#e48078", 0.12 * sss], // pelvis warmth
    ];
    for (const [u, v, r, hex, alpha] of spots) {
      const cx = u * S, cy = v * S, rad = r * S;
      const g = ctx.createRadialGradient(cx, cy, rad * 0.05, cx, cy, rad);
      g.addColorStop(0, hex);
      g.addColorStop(1, "rgba(232,120,114,0)");
      ctx.globalAlpha = Math.min(0.65, alpha);
      ctx.fillStyle = g;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    ctx.restore();
  }
  if (freckles > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = `rgba(115, 68, 46, ${0.42 * freckles})`;
    for (let i = 0; i < Math.round(160 * freckles); i++) {
      const side = i % 2 === 0 ? 0.335 : 0.427;
      const x = (side + (hash2(i, 7, 997) - 0.5) * 0.08) * S;
      const y = (0.205 + (hash2(i, 19, 997) - 0.5) * 0.032) * S;
      const r = (0.5 + hash2(i, 31, 997) * 1.1) * (S / 1024);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Create a high-detail MeshPhysicalMaterial for skin with custom wrap-lighting and warm peach/rose
 * Subsurface Scattering terminator shader via onBeforeCompile.
 */
export function createSkinMaterial(skinTexture, pbrMaps) {
  const uniforms = {
    uSSSIntensity: { value: 0.72 },
    uSSSColor: { value: new THREE.Color(0xff8070) },
  };
  const mat = new THREE.MeshPhysicalMaterial({
    map: skinTexture,
    normalMap: pbrMaps?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: pbrMaps?.roughnessMap ?? null,
    roughness: 0.58,
    metalness: 0.0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
    sheen: 0.24,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0xffd2c4),
    envMapIntensity: 0.85,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSSSIntensity = uniforms.uSSSIntensity;
    shader.uniforms.uSSSColor = uniforms.uSSSColor;
    shader.fragmentShader =
      "uniform float uSSSIntensity;\nuniform vec3 uSSSColor;\n" + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      // Warm peach/rose subsurface scattering terminator glow (softens shadows & prevents grey tones).
      float _sssNdotV = clamp(abs(dot(normalize(geometryNormal), normalize(geometryViewDir))), 0.0, 1.0);
      float _sssRim = pow(1.0 - _sssNdotV, 2.4);
      vec3 _sssBand = uSSSColor * diffuseColor.rgb * uSSSIntensity * (0.14 + 0.26 * _sssRim);
      float _lum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
      float _term = smoothstep(0.0, 0.35, _lum) * (1.0 - smoothstep(0.25, 0.85, _lum));
      reflectedLight.directDiffuse += _sssBand * (0.45 + 1.15 * _term);
      `
    );
  };
  mat.customProgramCacheKey = () => "avatar-studio-sss-v1";

  mat.userData.setSkinParams = ({ sss = 0.72, gloss = 0.32 } = {}) => {
    uniforms.uSSSIntensity.value = sss;
    // Higher gloss = subtle skin oil / athletic sheen.
    mat.roughness = 0.72 - gloss * 0.44;
    mat.clearcoat = 0.06 + gloss * 0.68;
    mat.clearcoatRoughness = 0.52 - gloss * 0.38;
    if (mat.normalScale) mat.normalScale.setScalar(0.22 + gloss * 0.14);
  };

  return mat;
}

/**
 * Generate a lush radial-fiber iris texture (512–1024px) for close-up anime/semi-real eyes.
 */
export function generateIrisCanvas(baseHex = "#4f8ec9", size = 512) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  const cx = size * 0.5, cy = size * 0.5, R = size * 0.48;
  const col = new THREE.Color(baseHex);
  const dark = col.clone().multiplyScalar(0.32).getStyle();
  const mid = col.getStyle();
  const bright = col.clone().lerp(new THREE.Color(0xffffff), 0.45).getStyle();

  ctx.fillStyle = "#08090c";
  ctx.fillRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(cx, cy, R * 0.18, cx, cy, R);
  grad.addColorStop(0, bright);
  grad.addColorStop(0.35, mid);
  grad.addColorStop(0.82, dark);
  grad.addColorStop(1, "#090b10");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();

  // Layered radial stroma fibers
  for (let i = 0; i < 240; i++) {
    const a = (i / 240) * Math.PI * 2 + (hash2(i, 3, 991) - 0.5) * 0.03;
    const inner = R * (0.24 + hash2(i, 5, 991) * 0.08);
    const outer = R * (0.86 + hash2(i, 9, 991) * 0.1);
    ctx.strokeStyle = i % 3 === 0 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.26)";
    ctx.lineWidth = (0.7 + hash2(i, 11, 991) * 1.4) * (size / 512);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.stroke();
  }

  // Soft anime lower-iris luminous crescent
  const cres = ctx.createRadialGradient(cx, cy + R * 0.42, R * 0.05, cx, cy + R * 0.3, R * 0.5);
  cres.addColorStop(0, "rgba(255,255,255,0.48)");
  cres.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = cres;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.88, 0, Math.PI * 2);
  ctx.fill();

  // Deep pupil
  ctx.fillStyle = "#07080b";
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.28, 0, Math.PI * 2);
  ctx.fill();

  // Dark limbal ring
  ctx.strokeStyle = "rgba(8,10,16,0.85)";
  ctx.lineWidth = R * 0.08;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.94, 0, Math.PI * 2);
  ctx.stroke();

  return c;
}

/**
 * Create a pair of refractive Cornea Dome meshes bound to the left/right eye bones.
 */
export function createCorneaDomes(skeleton, bindMatrix) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x050608,
    roughness: 0.02,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.376,
    reflectivity: 1.0,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    envMapIntensity: 0.55,
  });
  const makeDome = (name) => {
    const g = new THREE.SphereGeometry(0.132, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.48);
    g.rotateX(Math.PI * 0.5);
    const m = new THREE.Mesh(g, mat);
    m.name = name;
    m.renderOrder = 2;
    return m;
  };
  const left = makeDome("cornea_l");
  const right = makeDome("cornea_r");
  return {
    left, right, material: mat,
    updatePositions(eyeCenters, boneByName) {
      if (boneByName?.eye_l && !left.parent) boneByName.eye_l.add(left);
      if (boneByName?.eye_r && !right.parent) boneByName.eye_r.add(right);
      // Seated tightly over iris apex for crisp specular catchlights.
      left.position.set(0, 0, 0.032);
      right.position.set(0, 0, 0.032);
      void skeleton; void bindMatrix; void eyeCenters;
    },
    dispose() {
      left.parent?.remove(left); right.parent?.remove(right);
      left.geometry.dispose(); right.geometry.dispose();
      mat.dispose();
    },
  };
}

/**
 * Load & cache real Radiance floating-point studio HDRI environments via HDRLoader + PMREMGenerator.
 */
export function createHdriLoader(renderer, assetsBase) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rgbe = new HDRLoader();
  const cache = new Map();

  return {
    async load(id) {
      const def = HDRI_PRESETS[id] ?? HDRI_PRESETS.soft_beauty;
      if (cache.has(id)) return cache.get(id);
      const tex = await rgbe.loadAsync(assetsBase + def.file);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      const env = pmrem.fromEquirectangular(tex).texture;
      tex.dispose();
      cache.set(id, env);
      return env;
    },
    dispose() {
      for (const tex of cache.values()) tex.dispose();
      cache.clear();
      pmrem.dispose();
    },
  };
}

/**
 * Build EffectComposer post-processing stack: RenderPass -> GTAOPass -> UnrealBloomPass -> SMAAPass -> OutputPass.
 * Supports toggling draft mode (skips heavy passes for fast live Mocap tracking) and transparent background bypass.
 */
export function createPostPipeline(renderer, scene, camera) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let gtaoPass = null;
  try {
    gtaoPass = new GTAOPass(scene, camera, 1024, 1024);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.updateGtaoMaterial({ radius: 0.22, distanceExponent: 1.5, thickness: 1.0, scale: 1.0 });
    gtaoPass.blendIntensity = 0.42;
    composer.addPass(gtaoPass);
  } catch { gtaoPass = null; }

  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1024, 1024), 0.06, 0.24, 1.15);
  composer.addPass(bloomPass);

  const smaaPass = new SMAAPass();
  composer.addPass(smaaPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let draftMode = false;
  let useComposer = true;

  return {
    composer,
    gtaoPass,
    bloomPass,
    smaaPass,
    setSize(w, h, pr = renderer.getPixelRatio()) {
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      bloomPass.resolution.set(Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr)));
      if (gtaoPass) gtaoPass.setSize(Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr)));
    },
    setDraftMode(enabled) {
      draftMode = !!enabled;
      if (gtaoPass) gtaoPass.enabled = !draftMode;
      bloomPass.enabled = !draftMode;
      smaaPass.enabled = !draftMode;
    },
    setUseComposer(enabled) {
      useComposer = !!enabled;
    },
    render() {
      if (!useComposer || draftMode || scene.background === null) {
        renderer.render(scene, camera);
      } else {
        composer.render();
      }
    },
    dispose() {
      gtaoPass?.dispose?.();
      bloomPass?.dispose?.();
      composer.dispose();
    },
  };
}
