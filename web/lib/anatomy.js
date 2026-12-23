// Procedural anatomical base-mesh morphs and vertex-weighted anatomical attachments.
// Built on top of the bundled CC0 MakeHuman / MPFB2 base mesh (decimeters, Y-up, +Z forward, +X left).
// All procedural attachments interpolate bone weights directly from MakeHuman's rig skin weights
// (pelvis/hips, spine_01, spine_02/chest, spine_03/upperChest, thigh_l, thigh_r) and share the
// exact same skin MeshStandardMaterial and matching UV patches so lighting, roughness, and skin
// tone match the base body seamlessly with zero manual file imports.

const ANCHORS = {
  chestL: 8474,
  chestR: 1802,
  pelvisFront: 4323,
  pelvisLow: 4335,
  crotch: 4374,
  gluteL: 10862,
  glutePeakL: 10854,
};

const SKIN_UV = {
  chestL: [0.436, 0.692],
  chestR: [0.325, 0.692],
  pelvis: [0.381, 0.452],
};

export const DEFAULT_ANATOMY = {
  detail: "standard", // "off" | "standard" | "detailed"
  size: 1.0,
  length: 1.0,
  girth: 1.0,
  firmness: 0.5,
  position: 0.0,
};

export const BODY_MORPH_SLIDERS = [
  { id: "bustSize", label: "Chest / bust size", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "bustVolume", label: "Chest / bust volume", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "bustFirmness", label: "Chest / bust firmness", min: -0.5, max: 1.5, step: 0.01, default: 0.5 },
  { id: "gluteSize", label: "Glute / hip projection", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "waistHipRatio", label: "Waist-to-hip ratio", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "hipWidth", label: "Hip width", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "shoulderWidth", label: "Shoulder width", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "thighVolume", label: "Thigh fullness", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "height", label: "Height", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "proportions", label: "Proportions", min: -0.5, max: 1.5, step: 0.01, default: 0 },
];

export const ANATOMY_SLIDERS = [
  { id: "size", label: "Size", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "length", label: "Length", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "girth", label: "Girth / volume", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "firmness", label: "Firmness", min: -0.5, max: 1.5, step: 0.01, default: 0.5 },
  { id: "position", label: "Position", min: -1.0, max: 1.0, step: 0.01, default: 0.0 },
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};
const gauss = (d2, r) => Math.exp(-d2 / (r * r));

function cubeCenter(rig, pos, name) {
  const list = rig.cubes[name];
  if (!list?.length) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (const i of list) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; }
  const n = list.length;
  return [x / n, y / n, z / n];
}

function getVert(pos, idx) {
  const o = idx * 3;
  return [pos[o], pos[o + 1], pos[o + 2]];
}

/**
 * Apply smooth regional anatomical morph deformations directly onto the MakeHuman base mesh
 * positions (decimeters). Because this runs right after morphBody(), all worn items (.mhclo),
 * rig fitting, and VRM/GLB exports automatically follow these sliders.
 */
export function applyBodyAnatomyMorphs(base, body, pos) {
  const bustSize = body.bustSize ?? 0;
  const bustVolume = body.bustVolume ?? 0;
  const bustFirmness = (body.bustFirmness ?? 0.5) - 0.5; // centered at 0
  const gluteSize = body.gluteSize ?? 0;
  const waistHip = body.waistHipRatio ?? 0;
  const hipWidth = body.hipWidth ?? 0;
  const shoulderWidth = body.shoulderWidth ?? 0;
  const thighVol = body.thighVolume ?? 0;
  const height = body.height ?? 0;
  const proportions = body.proportions ?? 0;

  const active = bustSize || bustVolume || bustFirmness || gluteSize || waistHip ||
    hipWidth || shoulderWidth || thighVol || height || proportions;
  if (!active) return pos;

  const rig = base.rig;
  const pelvis = cubeCenter(rig, pos, "joint-pelvis");
  const spine2 = cubeCenter(rig, pos, "joint-spine-2");
  const spine3 = cubeCenter(rig, pos, "joint-spine-3");
  const ground = cubeCenter(rig, pos, "joint-ground");
  const neck = cubeCenter(rig, pos, "joint-neck");
  const shL = cubeCenter(rig, pos, "joint-l-shoulder");
  const hipL = cubeCenter(rig, pos, "joint-l-upper-leg");
  const kneeL = cubeCenter(rig, pos, "joint-l-knee");

  const torsoSpan = Math.max(2.0, neck[1] - pelvis[1]);
  const cL = getVert(pos, ANCHORS.chestL);
  const cR = getVert(pos, ANCHORS.chestR);
  const chestY = (cL[1] + cR[1]) * 0.5;
  const chestX = Math.max(0.55, Math.abs(cL[0] - cR[0]) * 0.5);
  const chestZ = (cL[2] + cR[2]) * 0.5;

  const glL = getVert(pos, ANCHORS.glutePeakL);
  const glY = glL[1];
  const glX = Math.max(0.42, Math.abs(glL[0]));
  const glZ = glL[2];

  const waistY = (spine2[1] + spine3[1]) * 0.5 + torsoSpan * 0.04;
  const hipY = pelvis[1];
  const thighMinY = kneeL[1] + 0.3;
  const thighMaxY = hipL[1] + 0.1;
  const floorY = ground[1];
  const headY = neck[1];

  const N = base.N;
  for (let i = 0; i < N; i++) {
    const o = i * 3;
    let x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const ax = Math.abs(x);

    // 1. Chest / Bust sculpting (size, volume, firmness)
    if ((bustSize || bustVolume || bustFirmness) && z > spine2[2] - 0.1 && y > chestY - 2.0 && y < chestY + 2.0 && ax < 2.6) {
      const cx = x >= 0 ? chestX : -chestX;
      const dx = x - cx;
      const dy = y - chestY;
      const dz = z - (chestZ - 0.35);
      const frontMask = smoothstep(spine2[2] - 0.05, chestZ - 0.35, z);
      const rSize = gauss(dx * dx * 1.15 + dy * dy * 1.2 + Math.max(0, -dz) * 0.4, 0.95);
      const rVol = gauss(dx * dx * 0.72 + (dy + 0.22) * (dy + 0.22) * 0.85, 1.25);

      const sizeW = bustSize * rSize * frontMask;
      const volW = bustVolume * rVol * frontMask;
      // Size pushes forward and subtly outward.
      z += sizeW * 0.58 + volW * 0.34;
      x += Math.sign(x || 1) * (sizeW * 0.14 + volW * 0.22) * smoothstep(0.05, 0.55, ax);
      // Natural fullness lowers slightly; firmness lifts upward and increases upper projection.
      y += -Math.max(0, bustSize) * rSize * frontMask * 0.16 - volW * 0.14;
      if (bustFirmness) {
        const liftW = bustFirmness * rSize * frontMask;
        y += liftW * 0.34;
        z += liftW * 0.18 * (dy > -0.15 ? 1 : -0.35);
      }
    }

    // 2. Glute / posterior projection
    if (gluteSize && z < pelvis[2] + 0.1 && y > glY - 1.9 && y < glY + 1.8 && ax < 2.5) {
      const backMask = smoothstep(pelvis[2] + 0.05, glZ + 0.25, z);
      const gx = x >= 0 ? glX : -glX;
      const dx = x - gx;
      const dy = y - glY;
      const w = gluteSize * gauss(dx * dx * 0.85 + dy * dy * 0.95, 1.08) * backMask;
      z -= w * 0.62;
      y += w * 0.08 * (dy > 0 ? 1 : 0.3);
      x += Math.sign(x || 1) * w * 0.16 * smoothstep(0.05, 0.6, ax);
    }

    // 3. Waist-to-hip ratio (cinch waist & flare hips inversely)
    if (waistHip && y > hipY - 1.8 && y < waistY + 1.9) {
      const waistBand = gauss((y - waistY) * (y - waistY), torsoSpan * 0.21);
      const hipBand = gauss((y - (hipY - 0.15)) * (y - (hipY - 0.15)), torsoSpan * 0.24);
      const s = 1 - waistHip * waistBand * 0.18 + waistHip * hipBand * 0.14;
      x *= s;
      z = spine2[2] + (z - spine2[2]) * (1 - waistHip * waistBand * 0.08);
    }

    // 4. Hip width (iliac crest + outer thigh root)
    if (hipWidth && y > thighMaxY - 1.8 && y < waistY + 0.5) {
      const w = hipWidth * gauss((y - hipY) * (y - hipY), 1.35);
      x *= 1 + w * 0.18;
    }

    // 5. Shoulder width (smoothly shifts outer chest/deltoid/arm outward)
    if (shoulderWidth && y > spine3[1] - 0.6 && y < neck[1] + 0.4) {
      const vy = smoothstep(spine3[1] - 0.6, shL[1] - 0.15, y) * (1 - smoothstep(shL[1] + 0.55, neck[1] + 0.4, y));
      const vx = smoothstep(0.35, Math.max(1.1, shL[0] * 0.85), ax);
      x += Math.sign(x || 0) * shoulderWidth * 0.55 * vy * vx;
    }

    // 6. Thigh fullness (bilateral around thigh axis)
    if (thighVol && y > thighMinY - 0.4 && y < thighMaxY + 0.35 && ax > 0.08 && ax < 2.9) {
      const t = clamp((y - kneeL[1]) / Math.max(0.5, hipL[1] - kneeL[1]), 0, 1);
      const cx = (x >= 0 ? 1 : -1) * (kneeL[0] + (hipL[0] - kneeL[0]) * t);
      const cz = kneeL[2] + (hipL[2] - kneeL[2]) * t;
      const env = smoothstep(0.0, 0.25, t) * (1 - smoothstep(0.85, 1.0, t)) * 0.9 + 0.1 * t;
      const w = thighVol * 0.18 * env * smoothstep(thighMinY - 0.4, thighMinY + 0.6, y) * (1 - smoothstep(thighMaxY, thighMaxY + 0.35, y));
      x += (x - cx) * w;
      z += (z - cz) * w;
    }

    // 7. Proportions (subtle leg vs torso balance)
    if (proportions) {
      const legFactor = smoothstep(hipY + 0.6, hipY - 1.2, y);
      y += proportions * legFactor * 0.45 * clamp((hipY - y) / Math.max(1, hipY - floorY), 0, 1.2);
      if (y > hipY) {
        y -= proportions * (y - hipY) * 0.045;
      }
    }

    // 8. Overall height (keeps head slightly less stretched for natural look)
    if (height) {
      const scale = 1 + height * 0.14;
      const headMask = smoothstep(headY - 0.2, headY + 0.9, y);
      const effective = scale * (1 - headMask) + (1 + height * 0.06) * headMask;
      y = floorY + (y - floorY) * effective;
      x *= 1 + height * 0.035;
      z *= 1 + height * 0.035;
    }

    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
  }
  return pos;
}

/**
 * Retrieve normalized bone weights (top 4) from a base mesh vertex so procedural attachments
 * deform identically to the underlying skin on the VRM/Humanoid skeleton.
 */
function vertexBoneWeights(base, vertexIdx) {
  const joints = new Uint16Array(4);
  const weights = new Float32Array(4);
  let sum = 0;
  for (let k = 0; k < 4; k++) {
    const w = base.weights[vertexIdx * 4 + k];
    joints[k] = base.joints[vertexIdx * 4 + k];
    weights[k] = w;
    sum += w;
  }
  if (sum > 0) for (let k = 0; k < 4; k++) weights[k] /= sum;
  else weights[0] = 1;
  return { joints, weights };
}

function blendBoneWeights(base, pairs) {
  const acc = new Map();
  for (const [vIdx, factor] of pairs) {
    if (factor <= 0) continue;
    for (let k = 0; k < 4; k++) {
      const w = base.weights[vIdx * 4 + k] * factor;
      if (w <= 0.001) continue;
      const j = base.joints[vIdx * 4 + k];
      acc.set(j, (acc.get(j) ?? 0) + w);
    }
  }
  const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = top.reduce((s, [, w]) => s + w, 0) || 1;
  const joints = new Uint16Array(4);
  const weights = new Float32Array(4);
  top.forEach(([j, w], k) => { joints[k] = j; weights[k] = w / total; });
  if (!top.length) weights[0] = 1;
  return { joints, weights };
}

/**
 * Accumulator for building a single combined, smoothly shaded, vertex-weighted anatomical mesh.
 */
class AnatomyMeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.joints = [];
    this.weights = [];
    this.indices = [];
  }

  addVertex(px, py, pz, nx, ny, nz, u, v, jnt, wgt) {
    const idx = this.positions.length / 3;
    this.positions.push(px, py, pz);
    const nl = Math.hypot(nx, ny, nz) || 1;
    this.normals.push(nx / nl, ny / nl, nz / nl);
    this.uvs.push(u, v);
    this.joints.push(jnt[0], jnt[1], jnt[2], jnt[3]);
    this.weights.push(wgt[0], wgt[1], wgt[2], wgt[3]);
    return idx;
  }

  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  /**
   * Adds a smooth subdivided organic dome / teardrop contour seated flush onto a surface point.
   * Uses spherical rings mapped cleanly onto a small skin UV patch.
   */
  addDome({
    center,
    rx, ry, rz,
    sag = 0,
    nipple = 0,
    rings = 8,
    segs = 16,
    uvCenter,
    uvRadius = 0.012,
    skin,
    forward = [0, 0, 1],
    up = [0, 1, 0],
  }) {
    const fwdLen = Math.hypot(...forward) || 1;
    const F = forward.map((c) => c / fwdLen);
    // Gram-Schmidt up orthogonal to forward
    const dotUF = up[0] * F[0] + up[1] * F[1] + up[2] * F[2];
    const uTmp = [up[0] - dotUF * F[0], up[1] - dotUF * F[1], up[2] - dotUF * F[2]];
    const uLen = Math.hypot(...uTmp) || 1;
    const U = uTmp.map((c) => c / uLen);
    // Right = U x F
    const R = [
      U[1] * F[2] - U[2] * F[1],
      U[2] * F[0] - U[0] * F[2],
      U[0] * F[1] - U[1] * F[0],
    ];

    const ringVerts = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings; // 0 = base rim, 1 = apex
      const phi = t * Math.PI * 0.5;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const row = [];
      // Smoothly feather the base rim slightly inside surface so there is no hard gap edge
      const profile = Math.pow(Math.max(0, sinP), 0.85);
      // Optional subtle nipple/areola relief in Detailed mode
      const tipBoost = nipple > 0 ? nipple * Math.exp(-Math.pow((1 - t) / 0.16, 2)) : 0;
      const sagOffset = sag * sinP * sinP;
      const localZ = rz * profile - 0.025 * (1 - t) + tipBoost;
      const rad = r === rings ? 0 : cosP;
      for (let s = 0; s < segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const ct = Math.cos(theta), st = Math.sin(theta);
        // Subtle natural teardrop shape (slightly fuller below apex)
        const tear = st < 0 ? 1 + Math.abs(sag) * 0.25 : 1;
        const lx = rx * rad * ct;
        const ly = ry * rad * st * tear - sagOffset;
        const px = center[0] + R[0] * lx + U[0] * ly + F[0] * localZ;
        const py = center[1] + R[1] * lx + U[1] * ly + F[1] * localZ;
        const pz = center[2] + R[2] * lx + U[2] * ly + F[2] * localZ;
        // Outward smooth normal
        const nxL = ct * cosP / Math.max(rx, 0.01);
        const nyL = st * cosP / Math.max(ry, 0.01);
        const nzL = sinP / Math.max(rz, 0.01);
        const nx = R[0] * nxL + U[0] * nyL + F[0] * nzL;
        const ny = R[1] * nxL + U[1] * nyL + F[1] * nzL;
        const nz = R[2] * nxL + U[2] * nyL + F[2] * nzL;
        const u = uvCenter[0] + ct * rad * uvRadius;
        const v = uvCenter[1] + st * rad * uvRadius;
        row.push(this.addVertex(px, py, pz, nx, ny, nz, u, v, skin.joints, skin.weights));
      }
      ringVerts.push(row);
    }

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const next = (s + 1) % segs;
        this.addQuad(ringVerts[r][s], ringVerts[r][next], ringVerts[r + 1][next], ringVerts[r + 1][s]);
      }
    }
  }

  /**
   * Adds a smooth organic curved tapered tube (for sculpted anatomical cylindrical forms).
   * Vertex weights blend smoothly from `baseSkin` at the root to `tipSkin` along the axis.
   */
  addTaperedForm({
    origin,
    axis,
    up = [0, 1, 0],
    length,
    radiusBase,
    radiusTip,
    curve = 0,
    rings = 10,
    segs = 14,
    uvCenter,
    uvRadius = 0.015,
    baseSkin,
    tipSkin = null,
    roundCap = true,
  }) {
    const aLen = Math.hypot(...axis) || 1;
    const A = axis.map((c) => c / aLen);
    const dotUA = up[0] * A[0] + up[1] * A[1] + up[2] * A[2];
    const uTmp = [up[0] - dotUA * A[0], up[1] - dotUA * A[1], up[2] - dotUA * A[2]];
    const uLen = Math.hypot(...uTmp) || 1;
    const U = uTmp.map((c) => c / uLen);
    const R = [
      U[1] * A[2] - U[2] * A[1],
      U[2] * A[0] - U[0] * A[2],
      U[0] * A[1] - U[1] * A[0],
    ];

    const mixSkin = (t) => {
      if (!tipSkin) return baseSkin;
      const acc = new Map();
      for (let k = 0; k < 4; k++) {
        const j0 = baseSkin.joints[k], w0 = baseSkin.weights[k] * (1 - t);
        const j1 = tipSkin.joints[k], w1 = tipSkin.weights[k] * t;
        if (w0 > 0) acc.set(j0, (acc.get(j0) ?? 0) + w0);
        if (w1 > 0) acc.set(j1, (acc.get(j1) ?? 0) + w1);
      }
      const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
      const j = new Uint16Array(4), w = new Float32Array(4);
      top.forEach(([ji, wi], idx) => { j[idx] = ji; w[idx] = wi / sum; });
      return { joints: j, weights: w };
    };

    const ringVerts = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const baseT = Math.min(1, t / (roundCap ? 0.82 : 1));
      const capT = roundCap && t > 0.82 ? (t - 0.82) / 0.18 : 0;
      const rad = (radiusBase + (radiusTip - radiusBase) * baseT) * (roundCap ? Math.sqrt(Math.max(0, 1 - capT * capT)) : 1);
      const sag = curve * t * t;
      const cx = origin[0] + A[0] * length * t + U[0] * sag;
      const cy = origin[1] + A[1] * length * t + U[1] * sag;
      const cz = origin[2] + A[2] * length * t + U[2] * sag;
      const skin = mixSkin(t * 0.35);
      const row = [];
      for (let s = 0; s < segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const ct = Math.cos(theta), st = Math.sin(theta);
        const px = cx + (R[0] * ct + U[0] * st) * rad;
        const py = cy + (R[1] * ct + U[1] * st) * rad;
        const pz = cz + (R[2] * ct + U[2] * st) * rad;
        const capN = roundCap && t > 0.82 ? capT * 1.4 : 0;
        const nx = R[0] * ct + U[0] * st + A[0] * capN;
        const ny = R[1] * ct + U[1] * st + A[1] * capN;
        const nz = R[2] * ct + U[2] * st + A[2] * capN;
        const u = uvCenter[0] + Math.sin(theta * 0.5) * uvRadius;
        const v = uvCenter[1] + (t - 0.5) * uvRadius * 1.5;
        row.push(this.addVertex(px, py, pz, nx, ny, nz, u, v, skin.joints, skin.weights));
      }
      ringVerts.push(row);
    }

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const next = (s + 1) % segs;
        this.addQuad(ringVerts[r][s], ringVerts[r][next], ringVerts[r + 1][next], ringVerts[r + 1][s]);
      }
    }
  }

  build() {
    const vertCount = this.positions.length / 3;
    const source = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) source[i] = i;
    return {
      vertexCount: vertCount,
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uv: new Float32Array(this.uvs),
      joints: new Uint16Array(this.joints),
      weights: new Float32Array(this.weights),
      indices: new Uint32Array(this.indices),
      source,
      triangles: this.indices.length / 3,
    };
  }
}

/**
 * Generate vertex-weighted procedural anatomical geometry fitted to the current morphed base mesh.
 * Returns null when detail === "off".
 */
export function buildAnatomyMeshData(base, current, body, anatomy = DEFAULT_ANATOMY) {
  const detail = anatomy?.detail ?? "standard";
  if (detail === "off") return null;

  const isDetailed = detail === "detailed";
  const gender = clamp(body.gender ?? 0.5, 0, 1); // 0 = female, 1 = male
  const fem = 1 - gender;
  const male = gender;
  const size = clamp(anatomy.size ?? 1.0, 0.2, 1.8);
  const length = clamp(anatomy.length ?? 1.0, 0.2, 1.8);
  const girth = clamp(anatomy.girth ?? 1.0, 0.2, 1.8);
  const firmness = clamp(anatomy.firmness ?? 0.5, -0.5, 1.5);
  const posOff = clamp(anatomy.position ?? 0.0, -1.0, 1.0);

  const builder = new AnatomyMeshBuilder();

  // Dynamic surface anchors tracked directly on the morphed MakeHuman base mesh.
  const cL = getVert(current, ANCHORS.chestL);
  const cR = getVert(current, ANCHORS.chestR);
  const pelvisF = getVert(current, ANCHORS.pelvisFront);
  const pelvisL = getVert(current, ANCHORS.pelvisLow);
  const crotch = getVert(current, ANCHORS.crotch);

  const chestSkinL = vertexBoneWeights(base, ANCHORS.chestL);
  const chestSkinR = vertexBoneWeights(base, ANCHORS.chestR);
  const pelvisSkin = blendBoneWeights(base, [
    [ANCHORS.pelvisLow, 0.65],
    [ANCHORS.pelvisFront, 0.25],
    [ANCHORS.crotch, 0.1],
  ]);

  const chestSegs = isDetailed ? 20 : 12;
  const chestRings = isDetailed ? 10 : 6;
  const pelvSegs = isDetailed ? 18 : 12;
  const pelvRings = isDetailed ? 10 : 6;

  // --- 1. Chest / Bust sculptural anatomical relief (bound to spine_03 / spine_02 / spine_01) ---
  // Note: the real MakeHuman chest mesh is already sculpted by applyBodyAnatomyMorphs (bustSize,
  // bustVolume, bustFirmness) with zero seams. These procedural attachments sit deeply embedded
  // and feather flush into the sternum/pectoral wall for added sculptural contour and detail.
  const bustBoost = Math.max(0, body.bustSize ?? 0) * 0.25 + Math.max(0, body.bustVolume ?? 0) * 0.15;
  const chestRx = (0.28 + fem * 0.14 + bustBoost * 0.12) * size * (0.75 + girth * 0.25);
  const chestRy = (0.28 + fem * 0.15 + bustBoost * 0.12) * size * (0.75 + length * 0.25);
  const chestRz = (0.04 + fem * 0.09 + bustBoost * 0.14) * size * (0.7 + girth * 0.3);
  const sag = fem * (0.06 - firmness * 0.06) * size;
  const nipple = isDetailed ? (0.032 + fem * 0.025) * size : 0;
  const chestYShift = posOff * 0.2 + (firmness - 0.5) * 0.06 * fem;

  if (fem > 0.1 || isDetailed) {
    // Embedded flush into the ribcage/chest wall using clean uniform chest skin UVs so there is
    // no dark/pink circular rim seam against the MakeHuman base mesh.
    const embedZ = 0.14;
    builder.addDome({
      center: [cL[0], cL[1] + chestYShift, cL[2] - embedZ],
      rx: chestRx * 0.9, ry: chestRy * 0.9, rz: chestRz * 0.55 + embedZ * 0.85,
      sag, nipple: isDetailed ? nipple * 0.7 : 0, rings: chestRings, segs: chestSegs,
      uvCenter: [0.43, 0.74], uvRadius: 0.004,
      skin: chestSkinL,
      forward: [0.16, -0.06 + (firmness - 0.5) * 0.08, 1],
    });
    builder.addDome({
      center: [cR[0], cR[1] + chestYShift, cR[2] - embedZ],
      rx: chestRx * 0.9, ry: chestRy * 0.9, rz: chestRz * 0.55 + embedZ * 0.85,
      sag, nipple: isDetailed ? nipple * 0.7 : 0, rings: chestRings, segs: chestSegs,
      uvCenter: [0.33, 0.74], uvRadius: 0.004,
      skin: chestSkinR,
      forward: [-0.16, -0.06 + (firmness - 0.5) * 0.08, 1],
    });
  }

  // --- 2. Pelvic / Anatomical base sculpting (bound to pelvis / spine_01 / thigh_l / thigh_r) ---
  // Clinical figure-study geometry tucked cleanly along the pubic arch and groin curve.
  const px = (pelvisL[0] + crotch[0]) * 0.5;
  const py = pelvisL[1] * 0.58 + crotch[1] * 0.42 + posOff * 0.14;
  const pz = pelvisL[2] * 0.65 + pelvisF[2] * 0.35 - 0.2;

  if (fem >= 0.45) {
    // Flush low-profile female pelvic contour aligned to the pubic slope.
    const fScale = Math.min(1, (fem - 0.15) / 0.55);
    builder.addDome({
      center: [px, py - 0.04, pz - 0.04],
      rx: (0.28 + 0.05 * fScale) * size * (0.75 + girth * 0.25),
      ry: (0.36 + 0.06 * fScale) * size * (0.75 + length * 0.25),
      rz: (0.1 + 0.04 * fScale) * size * (0.7 + girth * 0.3),
      sag: 0.02,
      rings: pelvRings,
      segs: pelvSegs,
      uvCenter: [0.381, 0.49],
      uvRadius: 0.006,
      skin: pelvisSkin,
      forward: [0, -0.52, 0.85],
    });
    if (isDetailed) {
      // Subtle bilateral lower contour relief embedded flush into the groin crease.
      for (const side of [-1, 1]) {
        builder.addDome({
          center: [px + side * 0.08 * size * girth, py - 0.18 * length, pz - 0.18],
          rx: 0.085 * size * girth,
          ry: 0.22 * size * length,
          rz: 0.06 * size * girth,
          rings: 8,
          segs: 12,
          uvCenter: [0.381, 0.49],
          uvRadius: 0.005,
          skin: pelvisSkin,
          forward: [side * 0.12, -0.78, 0.62],
        });
      }
    }
  }

  if (male >= 0.45) {
    // Proportional male pelvic figure-study geometry tucked cleanly under the pubic arch.
    const mScale = Math.min(1, (male - 0.15) / 0.55);
    const baseRad = (0.145 + 0.045 * mScale) * size * (0.7 + girth * 0.3);
    const formLen = (0.48 + 0.22 * mScale) * size * (0.6 + length * 0.4);
    const liftAngle = (firmness - 0.5) * 0.5;
    const axis = [0, -0.78 + liftAngle, 0.62 + Math.max(0, liftAngle * 0.35)];

    builder.addDome({
      center: [px, py - 0.06, pz - 0.02],
      rx: 0.24 * size * (0.75 + girth * 0.25),
      ry: 0.25 * size * (0.75 + length * 0.25),
      rz: 0.13 * size * (0.75 + girth * 0.25),
      rings: isDetailed ? 10 : 6,
      segs: isDetailed ? 16 : 12,
      uvCenter: [0.381, 0.49],
      uvRadius: 0.006,
      skin: pelvisSkin,
      forward: [0, -0.58, 0.81],
    });

    builder.addTaperedForm({
      origin: [px, py - 0.05, pz + 0.06],
      axis,
      length: formLen,
      radiusBase: baseRad,
      radiusTip: baseRad * (isDetailed ? 0.85 : 0.8),
      curve: -0.05 * (1 - firmness),
      rings: isDetailed ? 12 : 8,
      segs: isDetailed ? 16 : 12,
      uvCenter: [0.381, 0.49],
      uvRadius: 0.006,
      baseSkin: pelvisSkin,
      roundCap: true,
    });

    if (isDetailed) {
      for (const side of [-1, 1]) {
        builder.addDome({
          center: [px + side * 0.115 * size * girth, py - 0.27 * size, pz - 0.08],
          rx: 0.125 * size * girth,
          ry: 0.16 * size * length,
          rz: 0.13 * size * girth,
          rings: 8,
          segs: 12,
          uvCenter: [0.381, 0.49],
          uvRadius: 0.005,
          skin: pelvisSkin,
          forward: [side * 0.14, -0.82, 0.56],
        });
      }
    }
  }

  return builder.build();
}
