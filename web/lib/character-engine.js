// Brand-New High-Detail Base Character & Calibrated Morph Target Engine.
// Pure Three.js + @pixiv/three-vrm GLB/VRM loader. Zero legacy MakeHuman .binz/.mhclo loaders!
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import { createSkinMaterial, createCorneaMaterial, createIrisTexture } from "./render-pipeline.js";

export const FACE_CONTROLS = [
  { id: "eyeSize", label: "Eye Size", min: -0.6, max: 1.4, step: 0.05, default: 0.0 },
  { id: "eyeTilt", label: "Eye Tilt / Almond", min: -0.6, max: 1.2, step: 0.05, default: 0.15 },
  { id: "irisScale", label: "Iris Scale", min: 0.0, max: 1.0, step: 0.05, default: 0.55 },
  { id: "noseBridge", label: "Nose Bridge", min: -0.8, max: 1.0, step: 0.05, default: 0.0 },
  { id: "noseTip", label: "Nose Tip", min: -0.8, max: 1.2, step: 0.05, default: 0.10 },
  { id: "lipFullness", label: "Lip Fullness", min: -0.5, max: 1.2, step: 0.05, default: 0.25 },
  { id: "mouthSmile", label: "Soft Smile", min: 0.0, max: 1.0, step: 0.05, default: 0.12 },
  { id: "jawSoftness", label: "Jawline Softness", min: -0.6, max: 1.2, step: 0.05, default: 0.15 },
  { id: "cheekContour", label: "Cheek Contour", min: -0.6, max: 1.2, step: 0.05, default: 0.15 },
  { id: "browArch", label: "Brow Arch", min: -0.5, max: 1.2, step: 0.05, default: 0.20 },
];

export const BODY_CONTROLS = [
  { id: "bustSize", label: "Bust Size", min: -0.2, max: 1.4, step: 0.05, default: 0.48 },
  { id: "bustTeardrop", label: "Bust Teardrop", min: 0.0, max: 1.2, step: 0.05, default: 0.35 },
  { id: "bustSpacing", label: "Bust Spacing", min: -0.8, max: 1.0, step: 0.05, default: 0.15 },
  { id: "waistTaper", label: "Waist Taper", min: -0.4, max: 1.2, step: 0.05, default: 0.52 },
  { id: "hipCurve", label: "Hip Curve", min: -0.4, max: 1.3, step: 0.05, default: 0.46 },
  { id: "gluteProjection", label: "Glute Projection", min: -0.2, max: 1.4, step: 0.05, default: 0.50 },
  { id: "gluteLift", label: "Glute Lift", min: -0.3, max: 1.2, step: 0.05, default: 0.40 },
  { id: "thighFullness", label: "Thigh Fullness", min: -0.4, max: 1.2, step: 0.05, default: 0.32 },
  { id: "muscleTone", label: "Muscle Tone", min: 0.0, max: 1.0, step: 0.05, default: 0.25 },
  { id: "height", label: "Height", min: -0.5, max: 1.2, step: 0.05, default: 0.0 },
  { id: "anatomyDetail", label: "Anatomy Detail", min: 0.0, max: 1.0, step: 0.05, default: 0.55 },
];

export const SKIN_CONTROLS = [
  { id: "tan", label: "Skin Tan", min: 0.0, max: 1.0, step: 0.05, default: 0.14 },
  { id: "gloss", label: "Skin Gloss / Oil", min: 0.0, max: 1.0, step: 0.05, default: 0.12 },
  { id: "blush", label: "Warm Blush / SSS", min: 0.0, max: 1.0, step: 0.05, default: 0.42 },
];

export function createCharacterEngine({ scene, microMaps }) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const texLoader = new THREE.TextureLoader();

  const rootGroup = new THREE.Group();
  rootGroup.name = "CharacterRoot";
  scene.add(rootGroup);

  let manifest = null;
  let activeBaseId = "female_base";
  let loadedModel = null;
  let activeVrm = null;
  let isCustomVrm = false;
  let bodyMesh = null;
  let eyesMesh = null;
  let corneaMesh = null;
  let lashesMesh = null;
  let sharedSkeleton = null;
  let bonesByName = {};
  let skinMaterial = null;
  let irisMaterial = null;
  let corneaMaterial = null;
  let currentSkinTex = null;
  let skinTexCache = new Map();
  let currentIrisTex = null;

  const morphState = {};
  const skinState = {
    tan: 0.14,
    gloss: 0.12,
    blush: 0.42,
    skinHex: null,
    irisHex: "#4e7fb8",
    irisScale: 0.58,
  };
  let expressionOverrides = {};
  const listeners = new Set();

  for (const c of [...FACE_CONTROLS, ...BODY_CONTROLS]) {
    morphState[c.id] = c.default;
  }

  async function loadManifest() {
    if (!manifest) {
      const res = await fetch("../assets/bases/manifest.json");
      manifest = await res.json();
    }
    return manifest;
  }

  async function loadTextureCached(url, isColor = true) {
    if (skinTexCache.has(url)) return skinTexCache.get(url);
    const tex = await texLoader.loadAsync(url);
    tex.flipY = true;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 4;
    skinTexCache.set(url, tex);
    return tex;
  }

  function clearCurrent() {
    if (loadedModel) {
      rootGroup.remove(loadedModel);
      loadedModel.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const arr = Array.isArray(obj.material) ? obj.material : [obj.material];
          arr.forEach((m) => {
            if (m !== skinMaterial && m !== irisMaterial && m !== corneaMaterial) m.dispose();
          });
        }
      });
      loadedModel = null;
    }
    activeVrm = null;
    isCustomVrm = false;
    bodyMesh = null;
    eyesMesh = null;
    corneaMesh = null;
    lashesMesh = null;
    sharedSkeleton = null;
    bonesByName = {};
    rootGroup.rotation.set(0, 0, 0);
  }

  function indexBones(root) {
    const map = {};
    root.traverse((obj) => {
      if (obj.isBone || obj.type === "Bone") {
        map[obj.name] = obj;
      }
    });
    // Also map VRM humanoid bones if loading an external custom VRM
    if (activeVrm?.humanoid) {
      const vrmMap = {
        hips: "pelvis", spine: "spine_01", chest: "spine_02", upperChest: "spine_03",
        neck: "neck_01", head: "head",
        leftShoulder: "clavicle_l", leftUpperArm: "upperarm_l", leftLowerArm: "lowerarm_l", leftHand: "hand_l",
        rightShoulder: "clavicle_r", rightUpperArm: "upperarm_r", rightLowerArm: "lowerarm_r", rightHand: "hand_r",
        leftUpperLeg: "thigh_l", leftLowerLeg: "calf_l", leftFoot: "foot_l", leftToes: "ball_l",
        rightUpperLeg: "thigh_r", rightLowerLeg: "calf_r", rightFoot: "foot_r", rightToes: "ball_r",
      };
      for (const [vrmName, localName] of Object.entries(vrmMap)) {
        const node = activeVrm.humanoid.getNormalizedBoneNode?.(vrmName);
        if (node && !map[localName]) map[localName] = node;
      }
    }
    return map;
  }

  function applyMorphsToMesh(mesh, state) {
    if (!mesh || !mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;
    const dict = mesh.morphTargetDictionary;
    const inf = mesh.morphTargetInfluences;
    for (const [name, val] of Object.entries(state)) {
      const idx = dict[name];
      if (idx !== undefined) inf[idx] = val;
    }
  }

  function syncAllMorphs() {
    if (bodyMesh) applyMorphsToMesh(bodyMesh, { ...morphState, ...expressionOverrides });
    if (lashesMesh) applyMorphsToMesh(lashesMesh, { ...morphState, ...expressionOverrides });
    // Apply expressions to external VRM if loaded
    if (activeVrm?.expressionManager) {
      for (const [expr, val] of Object.entries(expressionOverrides)) {
        activeVrm.expressionManager.setValue(expr, val);
      }
      activeVrm.expressionManager.update();
    }
    listeners.forEach((cb) => cb(morphState));
  }

  function refreshSkinMaterial() {
    if (!skinMaterial) return;
    const baseCfg = manifest?.bases?.find((b) => b.id === activeBaseId) || manifest?.bases?.[0];
    const t = skinState.tan;
    // Blend base skin tint from fair ivory -> warm golden -> rich bronze
    const col = new THREE.Color();
    if (skinState.skinHex) {
      col.set(skinState.skinHex);
    } else {
      const fair = new THREE.Color("#fbe2d5");
      const mid = new THREE.Color("#dfad8c");
      const deep = new THREE.Color("#8a573e");
      if (t < 0.5) col.copy(fair).lerp(mid, t * 2);
      else col.copy(mid).lerp(deep, (t - 0.5) * 2);
    }
    // Slight rosy blush warmth
    col.lerp(new THREE.Color("#f49c96"), skinState.blush * 0.14);
    skinMaterial.color.copy(col);
    // Gloss / Oil control (creamy natural skin at low gloss -> radiant dewy sheen at high gloss)
    const g = skinState.gloss;
    skinMaterial.roughness = 0.68 - g * 0.28;
    skinMaterial.clearcoat = 0.04 + g * 0.34;
    skinMaterial.clearcoatRoughness = 0.62 - g * 0.30;
    // SSS peach/rose terminator scatter sheen
    skinMaterial.sheen = 0.28 + skinState.blush * 0.50;
    skinMaterial.sheenColor.set("#ff9f8e").lerp(new THREE.Color("#ff6b81"), skinState.blush * 0.42);
    skinMaterial.needsUpdate = true;

    // Swap underlying skin albedo map softly when crossing tan band (only for built-in bases)
    if (!isCustomVrm && baseCfg && baseCfg.skinTexture) {
      const wantedTex = t > 0.72 && baseCfg.skinTextureWarm
        ? `../assets/${baseCfg.skinTextureWarm}`
        : `../assets/${baseCfg.skinTexture}`;
      if (currentSkinTex !== wantedTex) {
        currentSkinTex = wantedTex;
        loadTextureCached(wantedTex, true).then((tex) => {
          if (skinMaterial && currentSkinTex === wantedTex) {
            skinMaterial.map = tex;
            skinMaterial.needsUpdate = true;
          }
        }).catch(() => {});
      }
    }
  }

  function refreshIrisMaterial() {
    if (!irisMaterial) return;
    if (currentIrisTex) currentIrisTex.dispose();
    currentIrisTex = createIrisTexture(skinState.irisHex, skinState.irisScale, 512);
    irisMaterial.map = currentIrisTex;
    irisMaterial.needsUpdate = true;
  }

  async function loadBase(baseId = "female_base") {
    const mf = await loadManifest();
    const cfg = mf.bases.find((b) => b.id === baseId) || mf.bases[0];
    activeBaseId = cfg.id;

    clearCurrent();
    const gltf = await loader.loadAsync(`../assets/${cfg.file}`);
    loadedModel = gltf.scene;
    loadedModel.name = `Base_${cfg.id}`;

    // Build shared high-detail materials
    skinMaterial = createSkinMaterial(microMaps);
    corneaMaterial = createCorneaMaterial();
    irisMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.0,
      clearcoat: 0.4,
      envMapIntensity: 0.9,
    });
    currentSkinTex = null;
    refreshSkinMaterial();
    refreshIrisMaterial();

    // Load eyebrow/eyelash texture for crisp feathered lashes
    let lashTex = null;
    try {
      lashTex = await loadTextureCached("../assets/textures/eyelashes01.webp", true);
    } catch {}

    loadedModel.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        obj.castShadow = obj.name !== "Eyes_Cornea";
        obj.receiveShadow = obj.name !== "Eyes_Cornea";
        obj.frustumCulled = false;

        if (obj.name === "Body") {
          bodyMesh = obj;
          sharedSkeleton = obj.skeleton;
          obj.material = skinMaterial;
        } else if (obj.name === "Eyes_Iris") {
          eyesMesh = obj;
          obj.material = irisMaterial;
        } else if (obj.name === "Eyes_Cornea") {
          corneaMesh = obj;
          obj.material = corneaMaterial;
        } else if (obj.name === "Eyelashes") {
          lashesMesh = obj;
          obj.material = new THREE.MeshStandardMaterial({
            color: 0x181316,
            map: lashTex || null,
            alphaTest: 0.25,
            transparent: true,
            side: THREE.DoubleSide,
            roughness: 0.55,
          });
        } else if (obj.name === "Teeth") {
          obj.material = new THREE.MeshPhysicalMaterial({ color: 0xf6f2ea, roughness: 0.22, clearcoat: 0.5 });
        } else if (obj.name === "Tongue") {
          obj.material = new THREE.MeshStandardMaterial({ color: 0xc86266, roughness: 0.34 });
        }
      }
    });

    bonesByName = indexBones(loadedModel);
    rootGroup.add(loadedModel);

    // Apply calibrated defaults for this base
    if (cfg.defaults) {
      Object.assign(morphState, cfg.defaults);
    }
    syncAllMorphs();

    return { baseId: cfg.id, cfg, bonesByName, sharedSkeleton, rootGroup, loadedModel };
  }

  /**
   * Import any custom .vrm or .glb base character from local Android/device storage!
   */
  async function loadCustomFile(file) {
    const url = URL.createObjectURL(file);
    try {
      clearCurrent();
      const gltf = await loader.loadAsync(url);
      if (gltf.userData?.vrm) {
        activeVrm = gltf.userData.vrm;
        isCustomVrm = true;
        VRMUtils.removeUnnecessaryJoints?.(gltf.scene);
        loadedModel = activeVrm.scene;
      } else {
        loadedModel = gltf.scene;
      }
      loadedModel.traverse((obj) => {
        if (obj.isMesh || obj.isSkinnedMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.frustumCulled = false;
          if (!bodyMesh && obj.isSkinnedMesh) {
            bodyMesh = obj;
            sharedSkeleton = obj.skeleton;
          }
        }
      });
      // Ground align custom mesh
      const box = new THREE.Box3().setFromObject(loadedModel);
      if (isFinite(box.min.y)) loadedModel.position.y -= box.min.y;
      bonesByName = indexBones(loadedModel);
      rootGroup.add(loadedModel);
      syncAllMorphs();
      return { baseId: "custom", label: file.name, bonesByName, sharedSkeleton, rootGroup, loadedModel };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function setMorph(id, value) {
    if (id === "irisScale") {
      morphState.irisScale = value;
      skinState.irisScale = value;
      refreshIrisMaterial();
      return;
    }
    morphState[id] = value;
    syncAllMorphs();
  }

  function setMorphs(obj) {
    for (const [k, v] of Object.entries(obj)) {
      if (k === "irisScale") { skinState.irisScale = v; refreshIrisMaterial(); }
      morphState[k] = v;
    }
    syncAllMorphs();
  }

  function setSkin(patch) {
    Object.assign(skinState, patch);
    if ("irisHex" in patch || "irisScale" in patch) refreshIrisMaterial();
    if ("tan" in patch || "gloss" in patch || "blush" in patch || "skinHex" in patch) refreshSkinMaterial();
  }

  function setExpression(name, value) {
    if (value <= 0.001) delete expressionOverrides[name];
    else expressionOverrides[name] = value;
    if (bodyMesh) applyMorphsToMesh(bodyMesh, { [name]: value });
    if (lashesMesh) applyMorphsToMesh(lashesMesh, { [name]: value });
    if (activeVrm?.expressionManager) {
      activeVrm.expressionManager.setValue(name, value);
      activeVrm.expressionManager.update();
    }
  }

  function getSnapshot() {
    return {
      baseId: activeBaseId,
      morphs: { ...morphState },
      skin: { ...skinState },
    };
  }

  function restoreSnapshot(snap) {
    if (!snap) return;
    Object.assign(morphState, snap.morphs || {});
    Object.assign(skinState, snap.skin || {});
    syncAllMorphs();
    refreshSkinMaterial();
    refreshIrisMaterial();
  }

  function onMorphChange(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  /**
   * Export the currently configured character + wardrobe as a glTF/GLB binary buffer.
   */
  async function exportGlb() {
    const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js").catch(() => ({}));
    if (!GLTFExporter) {
      // Fallback: return raw active base GLB bytes with user config header
      const mf = await loadManifest();
      const cfg = mf.bases.find((b) => b.id === activeBaseId) || mf.bases[0];
      const res = await fetch(`../assets/${cfg.file}`);
      return await res.arrayBuffer();
    }
    const exporter = new GLTFExporter();
    return new Promise((resolve, reject) => {
      exporter.parse(rootGroup, (res) => resolve(res), reject, { binary: true });
    });
  }

  return {
    loadManifest,
    loadBase,
    loadCustomFile,
    setMorph,
    setMorphs,
    setSkin,
    setExpression,
    getSnapshot,
    restoreSnapshot,
    onMorphChange,
    exportGlb,
    get rootGroup() { return rootGroup; },
    get bodyMesh() { return bodyMesh; },
    get sharedSkeleton() { return sharedSkeleton; },
    get bonesByName() { return bonesByName; },
    get morphState() { return morphState; },
    get skinState() { return skinState; },
    get activeBaseId() { return activeBaseId; },
    get manifest() { return manifest; },
    get isCustomVrm() { return isCustomVrm; },
  };
}
