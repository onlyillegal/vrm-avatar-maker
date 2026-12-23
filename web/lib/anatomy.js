// Continuous seamless anatomical & semi-realistic anime sculpting directly on the MakeHuman base mesh.
// NO detached sphere/dome overlays: every contour (bust, cleavage spacing, waist, hips, glutes,
// pelvic/groin silhouette, jawline, nose bridge, almond eyes, glossy lips) deforms the continuous
// base topology smoothly before 1->4 PN-triangle subdivision (~107k smooth triangles).

const ANCHORS = {
  chestL: 8474,
  chestR: 1802,
  pelvisFront: 4323,
  pelvisLow: 4335,
  crotch: 4374,
  gluteL: 10862,
  glutePeakL: 10854,
};

export const DEFAULT_ANATOMY = {
  detail: "standard", // "off" | "standard" | "detailed"
  size: 1.0,
  length: 1.0,
  girth: 1.0,
  firmness: 0.6,
  position: 0.0,
  spacing: 0.0,
};

export const BODY_MORPH_SLIDERS = [
  { id: "bustSize", label: "Bust / chest size", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "bustVolume", label: "Bust volume", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "bustFirmness", label: "Bust firmness / lift", min: -0.5, max: 1.5, step: 0.01, default: 0.6 },
  { id: "bustSpacing", label: "Bust spacing", min: -1.0, max: 1.0, step: 0.01, default: 0 },
  { id: "waistHipRatio", label: "Waist cinch / hourglass", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "hipWidth", label: "Hip width", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "gluteSize", label: "Glute projection", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "gluteLift", label: "Glute lift", min: -0.5, max: 1.5, step: 0.01, default: 0.2 },
  { id: "shoulderWidth", label: "Shoulder width", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "thighVolume", label: "Thigh fullness", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "height", label: "Height", min: -0.5, max: 1.5, step: 0.01, default: 0 },
  { id: "proportions", label: "Leg-to-torso ratio", min: -0.5, max: 1.5, step: 0.01, default: 0 },
];

export const ANATOMY_SLIDERS = [
  { id: "size", label: "Contour depth", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "length", label: "Length", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "girth", label: "Volume / fullness", min: 0.2, max: 1.8, step: 0.01, default: 1.0 },
  { id: "firmness", label: "Firmness / lift", min: -0.5, max: 1.5, step: 0.01, default: 0.6 },
  { id: "position", label: "Vertical position", min: -1.0, max: 1.0, step: 0.01, default: 0.0 },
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
 * Apply smooth continuous Gaussian/radial anatomical and stylized sculpting directly onto the
 * base mesh vertex positions (decimeters). Everything stays 100% watertight on a single skin
 * surface before smooth 1->4 PN-triangle subdivision.
 */
export function applyBodyAnatomyMorphs(base, body, pos, anatomy = DEFAULT_ANATOMY) {
  const bustSize = body.bustSize ?? 0;
  const bustVolume = body.bustVolume ?? 0;
  const bustFirmness = (body.bustFirmness ?? 0.6) - 0.5;
  const bustSpacing = body.bustSpacing ?? 0;
  const gluteSize = body.gluteSize ?? 0;
  const gluteLift = body.gluteLift ?? 0;
  const waistHip = body.waistHipRatio ?? 0;
  const hipWidth = body.hipWidth ?? 0;
  const shoulderWidth = body.shoulderWidth ?? 0;
  const thighVol = body.thighVolume ?? 0;
  const height = body.height ?? 0;
  const proportions = body.proportions ?? 0;
  const gender = clamp(body.gender ?? 0.5, 0, 1);
  const fem = 1 - gender;
  const male = gender;

  const detailMode = anatomy?.detail ?? "standard";
  const detailStrength = detailMode === "off" ? 0 : detailMode === "detailed" ? 1.0 : 0.55;
  const aSize = clamp(anatomy?.size ?? 1.0, 0.2, 1.8);
  const aLength = clamp(anatomy?.length ?? 1.0, 0.2, 1.8);
  const aGirth = clamp(anatomy?.girth ?? 1.0, 0.2, 1.8);
  const aFirm = clamp(anatomy?.firmness ?? 0.6, -0.5, 1.5);
  const aPos = clamp(anatomy?.position ?? 0.0, -1.0, 1.0);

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

  const pvF = getVert(pos, ANCHORS.pelvisFront);
  const pvL = getVert(pos, ANCHORS.pelvisLow);
  const cr = getVert(pos, ANCHORS.crotch);
  const pelvAnchorY = pvL[1] * 0.62 + cr[1] * 0.38 + aPos * 0.16;
  const pelvAnchorZ = pvL[2] * 0.72 + pvF[2] * 0.28;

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

    // 1. Seamless Continuous Bust / Chest Sculpting (no detached domes!)
    if ((bustSize || bustVolume || bustFirmness || bustSpacing || detailStrength) &&
        z > spine2[2] - 0.15 && y > chestY - 2.1 && y < chestY + 2.1 && ax < 2.5) {
      const cx = (x >= 0 ? 1 : -1) * Math.max(0.45, chestX + bustSpacing * 0.26);
      const dx = x - cx;
      const dy = y - chestY;
      const frontMask = smoothstep(spine2[2] - 0.05, chestZ - 0.35, z);
      const rCore = gauss(dx * dx * 1.15 + dy * dy * 1.22, 0.92);
      const rLower = gauss(dx * dx * 0.78 + (dy + 0.28) * (dy + 0.28) * 0.88, 1.18);
      const rApex = gauss(dx * dx * 1.8 + dy * dy * 1.8, 0.36);

      // Gentle cleavage trough right on sternum midline when bust grows.
      const sternumPin = smoothstep(0.48, 0.0, ax) * gauss(dy * dy, 0.75) * Math.max(0, bustSize + fem * 0.25);

      const sW = bustSize * rCore * frontMask;
      const vW = bustVolume * rLower * frontMask;
      const fW = bustFirmness * rCore * frontMask;

      z += sW * 0.54 + vW * 0.32 - sternumPin * 0.11;
      x += Math.sign(x || 1) * (sW * 0.10 + vW * 0.16 + bustSpacing * 0.18 * rCore * frontMask) * smoothstep(0.06, 0.5, ax);
      y += -Math.max(0, bustSize) * rCore * frontMask * 0.10 - vW * 0.10 + fW * 0.30;
      z += fW * 0.16 * (dy > -0.15 ? 1 : -0.3);

      // Subtle continuous apex contour sculpted right into the base mesh (no overlay mesh!)
      if (detailStrength > 0 && (fem > 0.15 || detailMode === "detailed")) {
        const apexBoost = detailStrength * (0.045 + fem * 0.045) * aSize * rApex * frontMask;
        z += apexBoost;
        y += (aFirm - 0.5) * apexBoost * 0.3;
      }
    }

    // 2. Continuous Glute / Posterior Sculpting (fullness + lift)
    if ((gluteSize || gluteLift) && z < pelvis[2] + 0.1 && y > glY - 2.0 && y < glY + 1.9 && ax < 2.5) {
      const backMask = smoothstep(pelvis[2] + 0.05, glZ + 0.25, z);
      const gx = x >= 0 ? glX : -glX;
      const dx = x - gx;
      const dy = y - glY;
      const gCore = gauss(dx * dx * 0.82 + dy * dy * 0.92, 1.08) * backMask;
      const cleftPin = smoothstep(0.28, 0.0, ax) * gauss(dy * dy, 0.78) * backMask * Math.max(0, gluteSize);

      z -= gluteSize * gCore * 0.62 - cleftPin * 0.09;
      y += (gluteSize * 0.08 + gluteLift * 0.24) * gCore;
      x += Math.sign(x || 1) * gluteSize * gCore * 0.14 * smoothstep(0.05, 0.55, ax);
    }

    // 3. Continuous Seamless Pelvic / Groin Anatomical Contour (zero detached masses!)
    if (detailStrength > 0 && y > cr[1] - 0.9 && y < pvF[1] + 0.8 && z > cr[2] - 0.55 && ax < 1.15) {
      const dy = (y - pelvAnchorY) / Math.max(0.45, aLength);
      const dx = x / Math.max(0.45, aGirth);
      const frontMask = smoothstep(cr[2] - 0.4, pelvAnchorZ - 0.15, z);

      if (fem > 0.35) {
        const fW = smoothstep(0.35, 0.8, fem) * detailStrength * aSize * frontMask;
        const mons = gauss(dx * dx * 2.2 + (dy - 0.12) * (dy - 0.12) * 1.6, 0.52);
        const crease = gauss((x * x) * 16.0 + (dy + 0.22) * (dy + 0.22) * 2.8, 0.42);
        z += fW * (0.095 * mons - 0.032 * crease);
        y -= fW * 0.015 * crease;
      }
      if (male > 0.35) {
        const mW = smoothstep(0.35, 0.8, male) * detailStrength * aSize * frontMask;
        const bulge = gauss(dx * dx * 2.4 + (dy - 0.02) * (dy - 0.02) * 1.4, 0.55);
        z += mW * 0.19 * bulge * (0.65 + aGirth * 0.35);
        y -= mW * (0.04 + (0.6 - aFirm) * 0.03) * bulge;
      }
    }

    // 4. Waist-to-hip hourglass cinch & hip curve
    if (waistHip && y > hipY - 1.9 && y < waistY + 2.0) {
      const waistBand = gauss((y - waistY) * (y - waistY), torsoSpan * 0.22);
      const hipBand = gauss((y - (hipY - 0.15)) * (y - (hipY - 0.15)), torsoSpan * 0.25);
      const s = 1 - waistHip * waistBand * 0.2 + waistHip * hipBand * 0.14;
      x *= s;
      z = spine2[2] + (z - spine2[2]) * (1 - waistHip * waistBand * 0.09);
    }

    // 5. Hip width (iliac crest + upper thigh root)
    if (hipWidth && y > thighMaxY - 1.9 && y < waistY + 0.5) {
      const w = hipWidth * gauss((y - hipY) * (y - hipY), 1.38);
      x *= 1 + w * 0.18;
    }

    // 6. Shoulder width
    if (shoulderWidth && y > spine3[1] - 0.6 && y < neck[1] + 0.4) {
      const vy = smoothstep(spine3[1] - 0.6, shL[1] - 0.15, y) * (1 - smoothstep(shL[1] + 0.55, neck[1] + 0.4, y));
      const vx = smoothstep(0.35, Math.max(1.1, shL[0] * 0.85), ax);
      x += Math.sign(x || 0) * shoulderWidth * 0.52 * vy * vx;
    }

    // 7. Thigh fullness (smooth continuous curves)
    if (thighVol && y > thighMinY - 0.4 && y < thighMaxY + 0.35 && ax > 0.08 && ax < 2.9) {
      const t = clamp((y - kneeL[1]) / Math.max(0.5, hipL[1] - kneeL[1]), 0, 1);
      const cx = (x >= 0 ? 1 : -1) * (kneeL[0] + (hipL[0] - kneeL[0]) * t);
      const cz = kneeL[2] + (hipL[2] - kneeL[2]) * t;
      const env = smoothstep(0.0, 0.25, t) * (1 - smoothstep(0.85, 1.0, t)) * 0.9 + 0.1 * t;
      const w = thighVol * 0.17 * env * smoothstep(thighMinY - 0.4, thighMinY + 0.6, y) * (1 - smoothstep(thighMaxY, thighMaxY + 0.35, y));
      x += (x - cx) * w;
      z += (z - cz) * w;
    }

    // 8. Leg-to-torso proportions
    if (proportions) {
      const legFactor = smoothstep(hipY + 0.6, hipY - 1.2, y);
      y += proportions * legFactor * 0.48 * clamp((hipY - y) / Math.max(1, hipY - floorY), 0, 1.2);
      if (y > hipY) y -= proportions * (y - hipY) * 0.04;
    }

    // 9. Overall height (keeps head gracefully proportioned)
    if (height) {
      const scale = 1 + height * 0.14;
      const headMask = smoothstep(headY - 0.2, headY + 0.9, y);
      const effective = scale * (1 - headMask) + (1 + height * 0.06) * headMask;
      y = floorY + (y - floorY) * effective;
      x *= 1 + height * 0.032;
      z *= 1 + height * 0.032;
    }

    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
  }
  return pos;
}

/**
 * Compute world-space eye centers (decimeters) for placing refractive cornea domes over the eyeballs.
 */
export function getEyeCenters(rig, pos) {
  return {
    left: cubeCenter(rig, pos, "joint-l-eye"),
    right: cubeCenter(rig, pos, "joint-r-eye"),
  };
}
