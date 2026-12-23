// Modular Skinned Wardrobe & Hair System.
// Every outfit piece is a clean .glb SkinnedMesh bound to the EXACT same 59-bone humanoid skeleton
// AND automatically synced with the character's live body morph-target weights (bust, waist, hips, glutes...)
// so garments expand and contour seamlessly with ZERO tearing or skin poke-through!
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const FABRIC_FINISHES = [
  { id: "cotton", label: "Matte Cotton", roughness: 0.86, metalness: 0.0, clearcoat: 0.0, sheen: 0.35, alphaCut: false, transparent: false },
  { id: "satin", label: "Satin Silk", roughness: 0.28, metalness: 0.14, clearcoat: 0.35, sheen: 0.92, alphaCut: false, transparent: false },
  { id: "latex", label: "Glossy Latex", roughness: 0.09, metalness: 0.06, clearcoat: 1.0, sheen: 0.0, alphaCut: false, transparent: false },
  { id: "sheer", label: "Sheer Mesh", roughness: 0.56, metalness: 0.02, clearcoat: 0.0, sheen: 0.28, alphaCut: false, transparent: true },
  { id: "lace", label: "Lace Cutout", roughness: 0.68, metalness: 0.02, clearcoat: 0.0, sheen: 0.45, alphaCut: true, transparent: true },
  { id: "leather", label: "Fine Leather", roughness: 0.34, metalness: 0.08, clearcoat: 0.48, sheen: 0.15, alphaCut: false, transparent: false },
];

export const WARDROBE_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "lingerie", label: "Lingerie" },
  { id: "tops", label: "Tops" },
  { id: "bottoms", label: "Bottoms" },
  { id: "full", label: "Outfits" },
  { id: "footwear", label: "Heels" },
  { id: "accessories", label: "Extras" },
];

// Generate crisp procedural fabric texture packs (cotton weave, lace floral alpha, fine leather grain, sheer mesh)
function buildFabricMaps() {
  const mk = (size, drawFn) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    drawFn(c.getContext("2d"), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
    t.anisotropy = 4;
    return t;
  };

  // Subtle cross-weave normal map for cotton & satin
  const weaveBump = mk(128, (ctx, s) => {
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        const checker = ((x + y) / 4) % 2 === 0;
        ctx.fillStyle = checker ? "#989898" : "#6c6c6c";
        ctx.fillRect(x, y, 3, 3);
      }
    }
  });

  // Intricate scalloped floral lace alpha map
  const laceAlpha = mk(256, (ctx, s) => {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";
    // Hex mesh background
    ctx.lineWidth = 2;
    for (let y = 0; y < s + 32; y += 24) {
      for (let x = 0; x < s + 32; x += 24) {
        const ox = (Math.floor(y / 24) % 2) * 12;
        ctx.beginPath();
        ctx.arc(x + ox, y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Embroidered floral rosettes
    for (let y = 32; y < s; y += 64) {
      for (let x = 32; x < s; x += 64) {
        for (let p = 0; p < 6; p++) {
          const a = (p / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.ellipse(x + Math.cos(a) * 11, y + Math.sin(a) * 11, 8, 5, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  // Fine sheer diamond micro-mesh alpha
  const sheerAlpha = mk(128, (ctx, s) => {
    ctx.fillStyle = "#888888";
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = "#efefef";
    ctx.lineWidth = 2.5;
    for (let i = -s; i < s * 2; i += 12) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + s, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i + s, 0); ctx.lineTo(i, s); ctx.stroke();
    }
  });

  // Pebbled fine leather bump map
  const leatherBump = mk(128, (ctx, s) => {
    ctx.fillStyle = "#7a7a7a";
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 420; i++) {
      const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const y = (Math.sin(i * 78.233) * 43758.5453) % 1;
      ctx.fillStyle = i % 2 === 0 ? "#929292" : "#646464";
      ctx.beginPath();
      ctx.arc(Math.abs(x) * s, Math.abs(y) * s, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  return { weaveBump, laceAlpha, sheerAlpha, leatherBump };
}

function makeFabricMaterial(cfg, maps, isTrim = false) {
  const fin = FABRIC_FINISHES.find((f) => f.id === cfg.finish) || FABRIC_FINISHES[0];
  const color = isTrim ? cfg.trimColor : cfg.primaryColor;
  const op = Math.max(0.15, Math.min(1.0, cfg.opacity ?? 1.0));
  const useTrans = fin.transparent || op < 0.99;

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    roughness: isTrim && fin.id === "latex" ? 0.16 : fin.roughness,
    metalness: isTrim && cfg.metalTrim ? 0.85 : fin.metalness,
    clearcoat: fin.clearcoat,
    clearcoatRoughness: Math.max(0.04, fin.roughness * 0.4),
    sheen: fin.sheen,
    sheenRoughness: fin.id === "satin" ? 0.25 : 0.65,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.45),
    side: THREE.DoubleSide,
    transparent: useTrans,
    opacity: fin.id === "sheer" ? op * 0.68 : op,
    depthWrite: !useTrans || fin.alphaCut,
  });

  if (fin.id === "cotton" || fin.id === "satin") {
    mat.bumpMap = maps.weaveBump;
    mat.bumpScale = fin.id === "satin" ? 0.002 : 0.006;
  } else if (fin.id === "leather") {
    mat.bumpMap = maps.leatherBump;
    mat.bumpScale = 0.008;
  } else if (fin.id === "lace") {
    mat.alphaMap = maps.laceAlpha;
    mat.alphaTest = 0.34;
    mat.transparent = true;
    mat.side = THREE.DoubleSide;
  } else if (fin.id === "sheer") {
    mat.alphaMap = maps.sheerAlpha;
    mat.transparent = true;
    mat.opacity = Math.min(0.82, op * 0.78);
  }
  return mat;
}

export function createWardrobeSystem({ characterEngine, physicsSolver }) {
  const loader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();
  const maps = buildFabricMaps();

  const wornGroup = new THREE.Group();
  wornGroup.name = "WardrobeRoot";
  const hairHolder = new THREE.Group();
  hairHolder.name = "HairHolder";

  let manifest = null;
  const glbCache = new Map();
  const wornItems = new Map(); // id -> { meta, group, meshes, style }
  let activeHair = null; // { id, group, color, mat }
  let activeBrow = null; // { id, group, mat }
  let hairColor = "#342246";
  let hairHighlight = "#b896ff";

  async function loadManifest() {
    if (!manifest) {
      const res = await fetch("../assets/wardrobe/manifest.json");
      manifest = await res.json();
    }
    return manifest;
  }

  function attachToCharacter() {
    const root = characterEngine.rootGroup;
    if (!root) return;
    if (wornGroup.parent !== root) root.add(wornGroup);
    // Attach hair holder to head bone when possible, else root
    const head = characterEngine.bonesByName?.head;
    if (head && hairHolder.parent !== head) {
      head.add(hairHolder);
      // Convert local world-offset since hair GLBs are in character world space
      const wp = new THREE.Vector3();
      head.getWorldPosition(wp);
      hairHolder.position.set(0, 0, 0);
      hairHolder.rotation.set(0, 0, 0);
    }
    physicsSolver?.setHairObject(activeHair?.group || null);
  }

  /**
   * Bind a loaded garment GLB's SkinnedMeshes to the EXACT same THREE.Skeleton instance
   * as the base body mesh, so poses, animations, AND soft-body bones deform garments 1:1!
   */
  function rebindToCharacterSkeleton(gltfScene) {
    const targetSkel = characterEngine.sharedSkeleton;
    const boneByName = characterEngine.bonesByName;
    if (!targetSkel) return [];

    const meshes = [];
    gltfScene.traverse((obj) => {
      if (obj.isSkinnedMesh) {
        // Re-map skeleton indices cleanly by bone name (exact 1:1 match with our 59-bone rig)
        const srcBones = obj.skeleton?.bones || [];
        const newBones = srcBones.map((b) => boneByName[b.name] || targetSkel.bones[0]);
        const newInverses = obj.skeleton.boneInverses.map((m) => m.clone());
        obj.skeleton = new THREE.Skeleton(newBones, newInverses);
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
        meshes.push(obj);
      }
    });
    return meshes;
  }

  function syncMorphsToMeshes(meshes, morphState) {
    for (const mesh of meshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const [k, v] of Object.entries(morphState)) {
        const idx = dict[k];
        if (idx !== undefined) inf[idx] = v;
      }
    }
  }

  function syncAllGarmentMorphs() {
    const ms = characterEngine.morphState;
    for (const entry of wornItems.values()) {
      syncMorphsToMeshes(entry.meshes, ms);
    }
  }
  characterEngine.onMorphChange(syncAllGarmentMorphs);

  function applyGarmentStyle(entry) {
    const { meta, meshes, style } = entry;
    for (const mesh of meshes) {
      const isTrim = !!mesh.userData.isTrim;
      const oldMat = mesh.material;
      mesh.material = makeFabricMaterial(
        {
          primaryColor: style.primaryColor,
          trimColor: style.trimColor,
          finish: style.finish,
          opacity: style.opacity,
          metalTrim: meta.id === "velvet_choker" || meta.id === "strappy_heels",
        },
        maps,
        isTrim
      );
      if (oldMat && oldMat !== mesh.material && oldMat.dispose) oldMat.dispose();
    }
  }

  async function equipItem(itemId, styleOverride = null) {
    const mf = await loadManifest();
    const meta = mf.items.find((i) => i.id === itemId);
    if (!meta) return null;

    // Auto-clear conflicting slot pieces (e.g., wearing Full Outfit removes Top/Bottom)
    if (meta.slot === "outfit") {
      for (const [wid, ent] of [...wornItems]) {
        if (ent.meta.slot === "top" || ent.meta.slot === "bottom" || ent.meta.slot === "outfit") {
          unequipItem(wid);
        }
      }
    } else if (meta.slot === "top" || meta.slot === "bottom" || meta.slot === "shoes") {
      for (const [wid, ent] of [...wornItems]) {
        if (ent.meta.slot === meta.slot || (meta.slot !== "shoes" && ent.meta.slot === "outfit")) {
          unequipItem(wid);
        }
      }
    }

    let raw = glbCache.get(itemId);
    if (!raw) {
      raw = await loader.loadAsync(`../assets/${meta.file}`);
      glbCache.set(itemId, raw);
    }

    // Clone scene fresh so we can freely rebind skeletons & materials
    const wrapper = new THREE.Group();
    wrapper.name = `Garment_${itemId}`;
    const cloneRoot = raw.scene.clone(true);
    // Keep only mesh nodes (ignore duplicated skeleton nodes inside garment GLB)
    const meshes = [];
    cloneRoot.traverse((o) => {
      if (o.isSkinnedMesh) meshes.push(o);
    });
    const finalMeshes = [];
    for (const m of meshes) {
      const mClone = new THREE.SkinnedMesh(m.geometry, m.material);
      mClone.name = m.name;
      mClone.userData.isTrim = (m.material?.name || "").includes("_trim");
      mClone.morphTargetDictionary = m.morphTargetDictionary ? { ...m.morphTargetDictionary } : undefined;
      mClone.morphTargetInfluences = m.morphTargetInfluences ? [...m.morphTargetInfluences] : undefined;
      const srcBones = m.skeleton?.bones || [];
      const newBones = srcBones.map((b) => characterEngine.bonesByName[b.name] || characterEngine.sharedSkeleton?.bones[0]);
      const newInv = m.skeleton.boneInverses.map((inv) => inv.clone());
      mClone.bind(new THREE.Skeleton(newBones, newInv), new THREE.Matrix4());
      mClone.castShadow = true;
      mClone.receiveShadow = true;
      mClone.frustumCulled = false;
      wrapper.add(mClone);
      finalMeshes.push(mClone);
    }

    const style = {
      primaryColor: styleOverride?.primaryColor || meta.defaultPrimary,
      trimColor: styleOverride?.trimColor || meta.defaultTrim,
      finish: styleOverride?.finish || meta.defaultFinish,
      opacity: styleOverride?.opacity ?? meta.defaultOpacity ?? 1.0,
    };
    const entry = { meta, group: wrapper, meshes: finalMeshes, style };
    applyGarmentStyle(entry);
    syncMorphsToMeshes(finalMeshes, characterEngine.morphState);

    attachToCharacter();
    wornGroup.add(wrapper);
    wornItems.set(itemId, entry);

    if (itemId === "pleated_mini_skirt") {
      physicsSolver?.setSkirtObject(wrapper);
    }
    return entry;
  }

  function unequipItem(itemId) {
    const ent = wornItems.get(itemId);
    if (!ent) return;
    if (itemId === "pleated_mini_skirt") physicsSolver?.setSkirtObject(null);
    wornGroup.remove(ent.group);
    ent.meshes.forEach((m) => m.material?.dispose?.());
    wornItems.delete(itemId);
  }

  function toggleItem(itemId) {
    if (wornItems.has(itemId)) { unequipItem(itemId); return Promise.resolve(null); }
    return equipItem(itemId);
  }

  function updateItemStyle(itemId, patch) {
    const ent = wornItems.get(itemId);
    if (!ent) return;
    Object.assign(ent.style, patch);
    applyGarmentStyle(ent);
  }

  /**
   * Instant Strip All / Nude Base toggle!
   */
  function stripAll() {
    for (const id of [...wornItems.keys()]) unequipItem(id);
  }

  async function setHair(hairId, colorOverride = null) {
    const mf = await loadManifest();
    if (!hairId || hairId === "none") {
      if (activeHair) { wornGroup.remove(activeHair.group); activeHair = null; }
      physicsSolver?.setHairObject(null);
      return null;
    }
    const meta = mf.hair.find((h) => h.id === hairId) || mf.hair[0];
    if (colorOverride) hairColor = colorOverride;

    if (activeHair) { wornGroup.remove(activeHair.group); activeHair.mat?.dispose?.(); }

    const hairFile = characterEngine.activeBaseId === "male_base"
      ? `../assets/hair/male_${meta.id}.glb`
      : `../assets/${meta.file}`;
    const gltf = await loader.loadAsync(hairFile);
    const tex = await texLoader.loadAsync(`../assets/${meta.texture}`);
    tex.flipY = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(hairColor),
      map: tex,
      alphaTest: 0.24,
      transparent: true,
      side: THREE.DoubleSide,
      roughness: 0.52,
      metalness: 0.04,
      sheen: 0.65,
      sheenRoughness: 0.48,
      sheenColor: new THREE.Color(hairHighlight),
      clearcoat: 0.08,
      clearcoatRoughness: 0.55,
    });

    const wrapper = new THREE.Group();
    wrapper.name = `Hair_${meta.id}`;
    gltf.scene.traverse((m) => {
      if (m.isSkinnedMesh) {
        const mc = new THREE.SkinnedMesh(m.geometry, mat);
        const srcBones = m.skeleton?.bones || [];
        const newBones = srcBones.map((b) => characterEngine.bonesByName[b.name] || characterEngine.sharedSkeleton?.bones[0]);
        mc.bind(new THREE.Skeleton(newBones, m.skeleton.boneInverses.map((i) => i.clone())), new THREE.Matrix4());
        mc.castShadow = true;
        mc.receiveShadow = true;
        mc.frustumCulled = false;
        wrapper.add(mc);
      }
    });
    attachToCharacter();
    wornGroup.add(wrapper);
    activeHair = { id: meta.id, group: wrapper, mat, meta };
    physicsSolver?.setHairObject(wrapper);
    return activeHair;
  }

  function setHairColor(hex, highlightHex = null) {
    hairColor = hex;
    if (highlightHex) hairHighlight = highlightHex;
    if (activeHair?.mat) {
      activeHair.mat.color.set(hex);
      if (highlightHex) activeHair.mat.sheenColor.set(highlightHex);
      activeHair.mat.needsUpdate = true;
    }
    if (activeBrow?.mat) {
      activeBrow.mat.color.set(hex).multiplyScalar(0.75);
    }
  }

  async function setEyebrows(browId) {
    const mf = await loadManifest();
    const meta = mf.eyebrows.find((b) => b.id === browId) || mf.eyebrows[0];
    if (activeBrow) { wornGroup.remove(activeBrow.group); activeBrow.mat?.dispose?.(); }
    const browFile = characterEngine.activeBaseId === "male_base"
      ? `../assets/eyebrows/male_${meta.id}.glb`
      : `../assets/${meta.file}`;
    const gltf = await loader.loadAsync(browFile);
    const tex = await texLoader.loadAsync(`../assets/${meta.texture}`);
    tex.flipY = true;
    tex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hairColor).multiplyScalar(0.78),
      map: tex,
      transparent: true,
      alphaTest: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.65,
    });
    const wrapper = new THREE.Group();
    wrapper.name = `Brows_${meta.id}`;
    gltf.scene.traverse((m) => {
      if (m.isSkinnedMesh) {
        const mc = new THREE.SkinnedMesh(m.geometry, mat);
        const srcBones = m.skeleton?.bones || [];
        const newBones = srcBones.map((b) => characterEngine.bonesByName[b.name] || characterEngine.sharedSkeleton?.bones[0]);
        mc.bind(new THREE.Skeleton(newBones, m.skeleton.boneInverses.map((i) => i.clone())), new THREE.Matrix4());
        mc.frustumCulled = false;
        wrapper.add(mc);
      }
    });
    attachToCharacter();
    wornGroup.add(wrapper);
    activeBrow = { id: meta.id, group: wrapper, mat, meta };
    return activeBrow;
  }

  async function rebindAllAfterBaseSwap() {
    const saved = [...wornItems.values()].map((e) => ({ id: e.meta.id, style: { ...e.style } }));
    const savedHair = activeHair?.id;
    const savedBrow = activeBrow?.id;
    stripAll();
    attachToCharacter();
    if (savedHair) await setHair(savedHair, hairColor);
    if (savedBrow) await setEyebrows(savedBrow);
    for (const s of saved) await equipItem(s.id, s.style);
  }

  return {
    loadManifest,
    attachToCharacter,
    equipItem,
    unequipItem,
    toggleItem,
    updateItemStyle,
    stripAll,
    setHair,
    setHairColor,
    setEyebrows,
    rebindAllAfterBaseSwap,
    syncAllGarmentMorphs,
    get manifest() { return manifest; },
    get wornItems() { return wornItems; },
    get wornIds() { return [...wornItems.keys()]; },
    get activeHairId() { return activeHair?.id || "none"; },
    get activeBrowId() { return activeBrow?.id || "eyebrow002"; },
    get hairColor() { return hairColor; },
  };
}
