// High-detail fitted procedural wardrobe with real PBR fabric weave normal/alpha maps.
// Extracts watertight vertex-weighted garment shells directly from the morphed MakeHuman base mesh
// so every top, bottom, dress, lingerie piece, swimwear, boot, and sleeve conforms tightly to all
// body sliders (bust, waist, hips, glutes, height) and deforms live on the Three.js Skeleton.
import * as THREE from "three";

export const FABRIC_PRESETS = {
  matte: { label: "Matte Cotton", roughness: 0.88, metalness: 0.0, clearcoat: 0.0, sheen: 0.35, sheenRoughness: 0.8, normalScale: 0.45, alphaCut: false },
  satin: { label: "Satin Silk", roughness: 0.24, metalness: 0.08, clearcoat: 0.35, sheen: 0.9, sheenRoughness: 0.28, normalScale: 0.2, alphaCut: false },
  latex: { label: "Glossy Latex", roughness: 0.07, metalness: 0.05, clearcoat: 1.0, sheen: 0.0, sheenRoughness: 0.2, normalScale: 0.08, alphaCut: false },
  sheer: { label: "Sheer Mesh", roughness: 0.45, metalness: 0.0, clearcoat: 0.1, sheen: 0.5, sheenRoughness: 0.5, normalScale: 0.5, alphaCut: true },
  lace: { label: "Lace Cutout", roughness: 0.65, metalness: 0.0, clearcoat: 0.0, sheen: 0.55, sheenRoughness: 0.6, normalScale: 0.55, alphaCut: true },
  knit: { label: "Ribbed Knit", roughness: 0.9, metalness: 0.0, clearcoat: 0.0, sheen: 0.6, sheenRoughness: 0.85, normalScale: 0.72, alphaCut: false },
  leather: { label: "Fine Leather", roughness: 0.38, metalness: 0.04, clearcoat: 0.42, sheen: 0.12, sheenRoughness: 0.5, normalScale: 0.48, alphaCut: false },
  metallic: { label: "Metallic", roughness: 0.22, metalness: 0.92, clearcoat: 0.5, sheen: 0.0, sheenRoughness: 0.2, normalScale: 0.15, alphaCut: false },
};

const fabricTexCache = new Map();

function getFabricTextures(kind) {
  if (fabricTexCache.has(kind)) return fabricTexCache.get(kind);
  const S = 512;
  const nCanvas = document.createElement("canvas"); nCanvas.width = nCanvas.height = S;
  const nCtx = nCanvas.getContext("2d");
  const nImg = nCtx.createImageData(S, S);
  const aCanvas = document.createElement("canvas"); aCanvas.width = aCanvas.height = S;
  const aCtx = aCanvas.getContext("2d");
  const aImg = aCtx.createImageData(S, S);

  const height = new Float32Array(S * S);
  const alpha = new Float32Array(S * S).fill(1);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      let h = 0.5, a = 1.0;
      if (kind === "knit") {
        h = 0.5 + 0.38 * Math.sin(u * Math.PI * 2 * 24) + 0.12 * Math.sin(v * Math.PI * 2 * 64 + Math.sin(u * Math.PI * 2 * 24));
      } else if (kind === "satin") {
        h = 0.5 + 0.12 * Math.sin((u * 48 + v * 12) * Math.PI * 2) + 0.08 * Math.cos(v * Math.PI * 2 * 96);
      } else if (kind === "leather") {
        const p1 = Math.sin(u * 38 * Math.PI * 2) * Math.sin(v * 34 * Math.PI * 2);
        const p2 = Math.cos((u * 19 + v * 23) * Math.PI * 2);
        h = 0.5 + 0.25 * p1 + 0.15 * p2;
      } else if (kind === "sheer") {
        const g1 = Math.abs(Math.sin((u + v) * Math.PI * 28));
        const g2 = Math.abs(Math.sin((u - v) * Math.PI * 28));
        const thread = Math.max(g1 < 0.22 ? 1 : 0, g2 < 0.22 ? 1 : 0);
        h = thread ? 0.8 : 0.25;
        a = thread ? 0.92 : 0.24;
      } else if (kind === "lace") {
        const r = Math.hypot((u * 8 % 1) - 0.5, (v * 8 % 1) - 0.5);
        const ang = Math.atan2((v * 8 % 1) - 0.5, (u * 8 % 1) - 0.5);
        const petal = 0.28 + 0.11 * Math.cos(ang * 6);
        const ring = Math.abs(r - petal) < 0.07 || r < 0.11;
        const net = Math.abs(Math.sin((u + v) * Math.PI * 24)) < 0.12 || Math.abs(Math.sin((u - v) * Math.PI * 24)) < 0.12;
        const solid = ring || net;
        h = solid ? 0.85 : 0.2;
        a = solid ? 0.98 : 0.08;
      } else if (kind === "latex" || kind === "metallic") {
        h = 0.5 + 0.02 * Math.sin(u * 40) * Math.cos(v * 40);
      } else {
        // Matte cotton plain weave
        h = 0.5 + 0.22 * (Math.sin(u * Math.PI * 2 * 56) * Math.cos(v * Math.PI * 2 * 56));
      }
      height[y * S + x] = h;
      alpha[y * S + x] = a;
    }
  }

  for (let y = 0; y < S; y++) {
    const ym = ((y - 1 + S) % S) * S, yp = ((y + 1) % S) * S, row = y * S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S, xp = (x + 1) % S;
      const dx = (height[row + xp] - height[row + xm]) * 3.0;
      const dy = (height[yp + x] - height[ym + x]) * 3.0;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (row + x) * 4;
      nImg.data[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[o + 3] = 255;

      const av = Math.round(alpha[row + x] * 255);
      aImg.data[o] = aImg.data[o + 1] = aImg.data[o + 2] = 255;
      aImg.data[o + 3] = av;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  aCtx.putImageData(aImg, 0, 0);

  const mkTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const out = {
    normalMap: mkTex(nCanvas, false),
    alphaMap: kind === "sheer" || kind === "lace" ? mkTex(aCanvas, false) : null,
  };
  fabricTexCache.set(kind, out);
  return out;
}

function cubeCenter(rig, pos, name) {
  const list = rig.cubes[name];
  if (!list?.length) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (const i of list) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; }
  const n = list.length;
  return [x / n, y / n, z / n];
}

// Wardrobe catalog metadata (category, label, default color/trim/fabric/opacity, region filter).
export const WARDROBE_ITEMS = [
  // Tops
  { id: "halter_crop", cat: "top", label: "Halter Crop", color: "#22242c", trim: "#e0a458", fabric: "satin", opacity: 1.0, off: 0.06 },
  { id: "off_shoulder_knit", cat: "top", label: "Off-Shldr Knit", color: "#f0e6dc", trim: "#c9b5a3", fabric: "knit", opacity: 1.0, off: 0.1 },
  { id: "lace_bralette", cat: "top", label: "Lace Bralette", color: "#1c1c22", trim: "#a8445c", fabric: "lace", opacity: 0.96, off: 0.045 },
  { id: "sports_bra", cat: "top", label: "Sports Bra", color: "#3b4252", trim: "#68c7d4", fabric: "matte", opacity: 1.0, off: 0.05 },
  { id: "plunging_bodysuit", cat: "top", label: "Plunge Body", color: "#1a1a20", trim: "#d4af37", fabric: "latex", opacity: 1.0, off: 0.048 },
  { id: "tube_top", cat: "top", label: "Tube Top", color: "#a8324c", trim: "#f5d0d8", fabric: "satin", opacity: 1.0, off: 0.055 },
  { id: "sheer_mesh_top", cat: "top", label: "Sheer Mesh", color: "#1e1f26", trim: "#8f6cb8", fabric: "sheer", opacity: 0.72, off: 0.075 },
  { id: "fantasy_corset", cat: "top", label: "Corset", color: "#3b1c2e", trim: "#d4af37", fabric: "leather", opacity: 1.0, off: 0.065 },
  // Bottoms
  { id: "micro_shorts", cat: "bottom", label: "Micro Shorts", color: "#2d3d5c", trim: "#6d84ad", fabric: "matte", opacity: 1.0, off: 0.06 },
  { id: "pleated_mini", cat: "bottom", label: "Pleated Skirt", color: "#1f2333", trim: "#d4af37", fabric: "satin", opacity: 1.0, off: 0.14, flare: 0.42 },
  { id: "slit_long_skirt", cat: "bottom", label: "Slit Skirt", color: "#4a192c", trim: "#e0a458", fabric: "satin", opacity: 1.0, off: 0.12, flare: 0.35 },
  { id: "bikini_bottom", cat: "bottom", label: "Bikini Bottom", color: "#b8294a", trim: "#ffffff", fabric: "latex", opacity: 1.0, off: 0.045 },
  { id: "leather_shorts", cat: "bottom", label: "Leather Shorts", color: "#19191d", trim: "#b8b8c2", fabric: "leather", opacity: 1.0, off: 0.06 },
  { id: "lace_panties", cat: "bottom", label: "Lace Panties", color: "#1d1d24", trim: "#e8a0b0", fabric: "lace", opacity: 0.94, off: 0.04 },
  { id: "stockings_garter", cat: "bottom", label: "Stockings", color: "#18181f", trim: "#d4af37", fabric: "sheer", opacity: 0.85, off: 0.038 },
  // Full Outfits / Dresses
  { id: "evening_dress", cat: "outfit", label: "Evening Dress", color: "#68182e", trim: "#d4af37", fabric: "satin", opacity: 1.0, off: 0.11, flare: 0.32 },
  { id: "bunny_bodysuit", cat: "outfit", label: "Idol Bodysuit", color: "#1b1c22", trim: "#f5c2d1", fabric: "latex", opacity: 1.0, off: 0.05 },
  { id: "adventurer_dress", cat: "outfit", label: "Adventurer", color: "#2c3a59", trim: "#e0b35e", fabric: "satin", opacity: 1.0, off: 0.12, flare: 0.36 },
  { id: "latex_catsuit", cat: "outfit", label: "Latex Catsuit", color: "#16171d", trim: "#ff4db8", fabric: "latex", opacity: 1.0, off: 0.046 },
  { id: "bikini_set", cat: "outfit", label: "Bikini Set", color: "#d43b5e", trim: "#ffd966", fabric: "satin", opacity: 1.0, off: 0.048 },
  { id: "lingerie_set", cat: "outfit", label: "Lingerie Set", color: "#211c26", trim: "#d97592", fabric: "lace", opacity: 0.95, off: 0.046 },
  // Footwear & Accessories
  { id: "strappy_heels", cat: "shoes", label: "Strappy Heels", color: "#1a1a20", trim: "#d4af37", fabric: "leather", opacity: 1.0, off: 0.05 },
  { id: "thigh_boots", cat: "shoes", label: "Thigh Boots", color: "#17171c", trim: "#a8b2c4", fabric: "leather", opacity: 1.0, off: 0.068 },
  { id: "choker", cat: "acc", label: "Choker", color: "#18181f", trim: "#d4af37", fabric: "leather", opacity: 1.0, off: 0.055 },
  { id: "cat_ears", cat: "acc", label: "Cat Ears", color: "#28222e", trim: "#f2a6b8", fabric: "matte", opacity: 1.0 },
  { id: "fox_ears", cat: "acc", label: "Fox Ears", color: "#c96e3c", trim: "#fff0e6", fabric: "matte", opacity: 1.0 },
  { id: "arm_sleeves", cat: "acc", label: "Arm Sleeves", color: "#1b1c24", trim: "#d4af37", fabric: "sheer", opacity: 0.85, off: 0.048 },
];

export const WARDROBE_BY_ID = Object.fromEntries(WARDROBE_ITEMS.map((w) => [w.id, w]));

function makeRegionFilter(id, lm) {
  const { pelvisY, waistY, chestY, neckY, shoulderX, kneeY, ankleY, thighMaxY, floorY } = lm;
  const H = Math.max(2, neckY - pelvisY);
  const absX = (x) => Math.abs(x);

  switch (id) {
    case "halter_crop":
      return (x, y, z) => y > waistY + H * 0.08 && y < neckY - H * 0.06 && absX(x) < shoulderX * 0.92 && (z > -0.35 || (y > waistY + H * 0.14 && y < chestY + H * 0.05));
    case "off_shoulder_knit":
      return (x, y) => y > waistY + H * 0.02 && y < chestY + H * 0.25 && absX(x) < shoulderX * 1.38;
    case "lace_bralette":
      return (x, y, z) => y > chestY - H * 0.18 && y < chestY + H * 0.16 && absX(x) < shoulderX * 0.78 && (z > -0.25 || (y > chestY - H * 0.12 && y < chestY - H * 0.02));
    case "sports_bra":
      return (x, y) => y > chestY - H * 0.22 && y < chestY + H * 0.24 && absX(x) < shoulderX * 0.86;
    case "plunging_bodysuit":
      return (x, y, z) => y > pelvisY - H * 0.22 && y < neckY - H * 0.12 && absX(x) < shoulderX * 0.9 && !(z > 0.2 && y > chestY - H * 0.05 && absX(x) < 0.22);
    case "tube_top":
      return (x, y) => y > waistY + H * 0.12 && y < chestY + H * 0.12 && absX(x) < shoulderX * 0.86;
    case "sheer_mesh_top":
      return (x, y) => y > waistY - H * 0.04 && y < neckY - H * 0.05 && absX(x) < shoulderX * 1.48;
    case "fantasy_corset":
      return (x, y) => y > pelvisY + H * 0.06 && y < chestY + H * 0.14 && absX(x) < shoulderX * 0.82;
    case "micro_shorts":
      return (x, y) => y > thighMaxY - H * 0.34 && y < waistY - H * 0.05;
    case "pleated_mini":
      return (x, y) => y > kneeY + (pelvisY - kneeY) * 0.45 && y < waistY - H * 0.04;
    case "slit_long_skirt":
      return (x, y, z) => y > ankleY + 0.35 && y < waistY - H * 0.03 && !(x > 0.45 && z > 0.1 && y < pelvisY - 0.15);
    case "bikini_bottom":
      return (x, y, z) => y > pelvisY - H * 0.2 && y < pelvisY + H * 0.06 && (absX(x) < 0.85 || Math.abs(y - pelvisY) < 0.25) && !(z > 0.1 && absX(x) > 0.65 && y < pelvisY - 0.06);
    case "leather_shorts":
      return (x, y) => y > thighMaxY - H * 0.38 && y < waistY - H * 0.02;
    case "lace_panties":
      return (x, y) => y > pelvisY - H * 0.22 && y < pelvisY + H * 0.03 && (absX(x) < 0.82 || y > pelvisY - 0.15);
    case "stockings_garter":
      return (x, y) => (y > floorY + 0.15 && y < thighMaxY - 0.22) || (y > pelvisY - 0.06 && y < pelvisY + 0.14);
    case "evening_dress":
      return (x, y, z) => y > ankleY + 0.4 && y < chestY + H * 0.16 && absX(x) < shoulderX * 0.9 && !(z < -0.15 && y > waistY + H * 0.12) && !(x > 0.45 && z > 0.1 && y < pelvisY - 0.15);
    case "bunny_bodysuit":
      return (x, y) => y > pelvisY - H * 0.2 && y < chestY + H * 0.14 && absX(x) < shoulderX * 0.84;
    case "adventurer_dress":
      return (x, y) => y > kneeY + 0.5 && y < chestY + H * 0.18 && absX(x) < shoulderX * 0.95;
    case "latex_catsuit":
      return (x, y) => y > ankleY + 0.15 && y < neckY - H * 0.04 && absX(x) < shoulderX * 1.45;
    case "bikini_set":
      return (x, y, z) => {
        const top = y > chestY - H * 0.16 && y < chestY + H * 0.12 && absX(x) < shoulderX * 0.72 && (z > -0.1 || Math.abs(y - (chestY - H * 0.08)) < 0.14);
        const bot = y > pelvisY - H * 0.2 && y < pelvisY + H * 0.05 && (absX(x) < 0.8 || y > pelvisY - 0.14);
        return top || bot;
      };
    case "lingerie_set":
      return (x, y, z) => {
        const top = y > chestY - H * 0.18 && y < chestY + H * 0.14 && absX(x) < shoulderX * 0.76 && (z > -0.18 || Math.abs(y - (chestY - H * 0.09)) < 0.14);
        const bot = y > pelvisY - H * 0.2 && y < pelvisY + H * 0.04 && (absX(x) < 0.8 || y > pelvisY - 0.14);
        return top || bot;
      };
    case "strappy_heels":
      return (x, y) => y < ankleY + 0.65 && y >= floorY - 0.1;
    case "thigh_boots":
      return (x, y) => y < thighMaxY - 0.45 && y >= floorY - 0.1;
    case "choker":
      return (x, y) => y > neckY - 0.08 && y < neckY + 0.26 && absX(x) < 0.85;
    case "arm_sleeves":
      return (x, y) => absX(x) > shoulderX * 1.1 && y > kneeY - 1 && y < chestY + H * 0.35;
    default:
      return () => false;
  }
}

export function createFabricMaterial(spec) {
  const preset = FABRIC_PRESETS[spec.fabric] ?? FABRIC_PRESETS.matte;
  const tex = getFabricTextures(spec.fabric ?? "matte");
  const opacity = spec.opacity ?? 1.0;
  const isTransparent = opacity < 0.99 || preset.alphaCut;
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.color ?? "#22242c"),
    roughness: preset.roughness,
    metalness: preset.metalness,
    clearcoat: preset.clearcoat,
    clearcoatRoughness: Math.max(0.04, preset.roughness * 0.5),
    sheen: preset.sheen,
    sheenRoughness: preset.sheenRoughness,
    sheenColor: new THREE.Color(spec.trim ?? "#e0a458"),
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(preset.normalScale, preset.normalScale),
    alphaMap: tex.alphaMap,
    alphaTest: preset.alphaCut ? (spec.fabric === "lace" ? 0.35 : 0.08) : 0,
    transparent: isTransparent,
    opacity,
    side: THREE.DoubleSide,
    envMapIntensity: preset.clearcoat > 0.5 || preset.metalness > 0.5 ? 1.5 : 0.9,
  });
  return mat;
}

/**
 * Build fitted, vertex-weighted SkinnedMesh for any procedural wardrobe item.
 * Shares the base character's live Three.js Skeleton directly.
 */
export function buildWardrobeMesh(itemId, style, base, current, normals, skeleton, bindMatrix) {
  const meta = WARDROBE_BY_ID[itemId];
  if (!meta) return null;
  const spec = { ...meta, ...style };
  const mat = createFabricMaterial(spec);

  // Sculpted Cat Ears / Fox Ears attached directly to head bone.
  if (itemId === "cat_ears" || itemId === "fox_ears") {
    const group = new THREE.Group();
    group.name = itemId;
    const isFox = itemId === "fox_ears";
    const earH = isFox ? 1.15 : 0.78;
    const earR = isFox ? 0.38 : 0.34;
    const innerMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(spec.trim), roughness: 0.75, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const outer = new THREE.Mesh(new THREE.ConeGeometry(earR, earH, 12, 4), mat);
      outer.scale.set(1.0, 1.0, 0.42);
      outer.position.set(side * 0.56, 1.24, 0.05);
      outer.rotation.set(0.14, side * 0.25, side * -0.44);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(earR * 0.66, earH * 0.78, 10, 2), innerMat);
      inner.scale.set(0.95, 1.0, 0.24);
      inner.position.set(0, -0.04, 0.08);
      outer.add(inner);
      group.add(outer);
    }
    group.userData.attachBone = "head";
    group.userData.dispose = () => {
      group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
      mat.dispose();
      innerMat.dispose();
    };
    return group;
  }

  // Extract region directly from the morphed MakeHuman base mesh.
  const rig = base.rig;
  const lm = {
    pelvisY: cubeCenter(rig, current, "joint-pelvis")[1],
    waistY: cubeCenter(rig, current, "joint-spine-2")[1],
    chestY: cubeCenter(rig, current, "joint-spine-3")[1] * 0.42 + cubeCenter(rig, current, "joint-neck")[1] * 0.58,
    neckY: cubeCenter(rig, current, "joint-neck")[1],
    shoulderX: Math.abs(cubeCenter(rig, current, "joint-l-shoulder")[0]),
    kneeY: cubeCenter(rig, current, "joint-l-knee")[1],
    ankleY: cubeCenter(rig, current, "joint-l-ankle")[1],
    thighMaxY: cubeCenter(rig, current, "joint-l-upper-leg")[1],
    floorY: cubeCenter(rig, current, "joint-ground")[1],
  };
  const filter = makeRegionFilter(itemId, lm);
  const { source, indices } = base.body;
  const off = (meta.off ?? 0.08) + 0.085;
  const flare = meta.flare ?? 0;

  const remap = new Map();
  const posArr = [], norArr = [], uvArr = [], siArr = [], swArr = [], idxArr = [];

  const pushVert = (rIdx) => {
    let nId = remap.get(rIdx);
    if (nId !== undefined) return nId;
    const sv = source[rIdx];
    const vo = sv * 3;
    let x = current[vo], y = current[vo + 1], z = current[vo + 2];
    const nx = normals[vo], ny = normals[vo + 1], nz = normals[vo + 2];

    let flareOff = 0;
    if (flare > 0 && y < lm.waistY) {
      const t = Math.max(0, Math.min(1, (lm.waistY - y) / Math.max(1.2, lm.waistY - lm.kneeY)));
      flareOff = flare * t * t;
    }
    x += nx * (off + flareOff);
    y += ny * off * 0.4;
    z += nz * (off + flareOff);

    nId = posArr.length / 3;
    remap.set(rIdx, nId);
    posArr.push(x, y, z);
    norArr.push(nx, ny, nz);
    // Cylindrical wrap UVs for crisp tiled fabric weave normal maps.
    uvArr.push(Math.atan2(x, z) / (Math.PI * 2) + 0.5, (y - lm.floorY) / 16.0);
    const so = sv * 4;
    for (let k = 0; k < 4; k++) {
      siArr.push(base.joints[so + k]);
      swArr.push(base.weights[so + k]);
    }
    return nId;
  };

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const sa = source[a] * 3, sb = source[b] * 3, sc = source[c] * 3;
    const mx = (current[sa] + current[sb] + current[sc]) / 3;
    const my = (current[sa + 1] + current[sb + 1] + current[sc + 1]) / 3;
    const mz = (current[sa + 2] + current[sb + 2] + current[sc + 2]) / 3;
    if (!filter(mx, my, mz)) continue;
    idxArr.push(pushVert(a), pushVert(b), pushVert(c));
  }

  if (!idxArr.length) { mat.dispose(); return null; }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(posArr, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(norArr, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvArr, 2));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(siArr, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(swArr, 4));
  g.setIndex(idxArr);
  g.computeVertexNormals();
  g.computeBoundingSphere();

  const mesh = new THREE.SkinnedMesh(g, mat);
  mesh.name = `wardrobe_${itemId}`;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.bind(skeleton, bindMatrix);
  mesh.userData.dispose = () => {
    mesh.geometry.dispose();
    mat.dispose();
  };
  return mesh;
}
