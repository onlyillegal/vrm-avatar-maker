// Live skeleton & anatomical contrapposto pose controller for the editor viewport.
// Drives linked pelvis tilt -> S-curve spine compensation -> counter-tilted clavicles/shoulders ->
// relaxed neck/head tilt -> elbow/wrist pronation -> naturally curled fingers (no paddle hands).
import * as THREE from "three";

export const POSE_PRESETS = {
  contrapposto: {
    label: "Casual Contrapposto",
    fingers: { l: 0.38, r: 0.44 },
    joints: {
      pelvisRoll: -6,
      pelvisPitch: 3,
      spinePitch: -3,
      spineYaw: 5,
      chestPitch: -3,
      headYaw: -8,
      headRoll: 4,
      headPitch: 1,
      armLRaise: -16,
      armRRaise: -20,
      armLSwing: 6,
      armRSwing: -4,
      forearmLBend: 18,
      forearmRBend: 12,
      thighLPitch: -5,
      thighRPitch: 3,
      thighSpread: 1,
      kneeLBend: 14,
      kneeRBend: 2,
    },
  },
  runway: {
    label: "Runway Hip-Shift",
    fingers: { l: 0.52, r: 0.34 },
    joints: {
      pelvisRoll: 9,
      pelvisPitch: 5,
      spinePitch: -5,
      spineYaw: -9,
      chestPitch: -5,
      headYaw: 11,
      headRoll: -4,
      headPitch: -2,
      armLRaise: -10,
      armRRaise: -22,
      armLSwing: 14,
      armRSwing: -6,
      forearmLBend: 68,
      forearmRBend: 14,
      thighLPitch: -12,
      thighRPitch: 8,
      thighSpread: -2,
      kneeLBend: 22,
      kneeRBend: 4,
    },
  },
  glance: {
    label: "Over-Shoulder Glance",
    fingers: { l: 0.42, r: 0.48 },
    joints: {
      pelvisRoll: -5,
      pelvisPitch: 4,
      spinePitch: -4,
      spineYaw: -18,
      chestPitch: -6,
      headYaw: 34,
      headRoll: -5,
      headPitch: -3,
      armLRaise: -12,
      armRRaise: -18,
      armLSwing: 10,
      armRSwing: -8,
      forearmLBend: 36,
      forearmRBend: 18,
      thighLPitch: -8,
      thighRPitch: 5,
      thighSpread: 2,
      kneeLBend: 16,
      kneeRBend: 4,
    },
  },
  seated: {
    label: "Seated Relaxed",
    fingers: { l: 0.32, r: 0.36 },
    joints: {
      pelvisPitch: -7,
      pelvisRoll: -2,
      spinePitch: 8,
      spineYaw: 4,
      chestPitch: -4,
      headPitch: 2,
      headYaw: -6,
      headRoll: 3,
      armLRaise: -18,
      armRRaise: -18,
      armLSwing: 18,
      armRSwing: 14,
      forearmLBend: 48,
      forearmRBend: 42,
      thighLPitch: -84,
      thighRPitch: -88,
      thighSpread: 6,
      kneeLBend: 86,
      kneeRBend: 90,
    },
  },
  kneeling: {
    label: "Kneeling Grace",
    fingers: { l: 0.28, r: 0.28 },
    joints: {
      pelvisPitch: 10,
      pelvisRoll: 4,
      spinePitch: -8,
      spineYaw: 6,
      chestPitch: -6,
      headYaw: -10,
      headRoll: 4,
      headPitch: 4,
      armLRaise: -14,
      armRRaise: -10,
      armLSwing: 16,
      armRSwing: 12,
      forearmLBend: 42,
      forearmRBend: 32,
      thighLPitch: -24,
      thighRPitch: 16,
      thighSpread: 4,
      kneeLBend: 112,
      kneeRBend: 118,
    },
  },
  stretch: {
    label: "Dynamic Stretch",
    fingers: { l: 0.16, r: 0.22 },
    joints: {
      pelvisRoll: 6,
      pelvisPitch: 6,
      spinePitch: -11,
      spineYaw: 12,
      chestPitch: -9,
      headYaw: -14,
      headRoll: -5,
      headPitch: -8,
      armLRaise: 74,
      armRRaise: -16,
      armLSwing: 12,
      armRSwing: -10,
      forearmLBend: 26,
      forearmRBend: 28,
      thighLPitch: -6,
      thighRPitch: 8,
      thighSpread: 5,
      kneeLBend: 12,
      kneeRBend: 4,
    },
  },
  apose: {
    label: "Studio A-Pose",
    fingers: { l: 0.18, r: 0.18 },
    joints: {},
  },
  tpose: {
    label: "T-Pose",
    fingers: { l: 0.05, r: 0.05 },
    joints: {
      armLRaise: 43,
      armRRaise: 43,
    },
  },
};

export const JOINT_SLIDERS = [
  { id: "headPitch", label: "Head tilt (up–down)", min: -35, max: 35, step: 1, group: "Head & Spine" },
  { id: "headYaw", label: "Head turn (left–right)", min: -55, max: 55, step: 1, group: "Head & Spine" },
  { id: "headRoll", label: "Head lean", min: -25, max: 25, step: 1, group: "Head & Spine" },
  { id: "spinePitch", label: "Spine bend", min: -35, max: 45, step: 1, group: "Head & Spine" },
  { id: "spineYaw", label: "Spine twist", min: -40, max: 40, step: 1, group: "Head & Spine" },
  { id: "chestPitch", label: "Chest arch", min: -30, max: 35, step: 1, group: "Head & Spine" },
  { id: "pelvisPitch", label: "Pelvis tilt", min: -30, max: 30, step: 1, group: "Pelvis & Legs" },
  { id: "pelvisRoll", label: "Pelvis sway", min: -20, max: 20, step: 1, group: "Pelvis & Legs" },
  { id: "thighLPitch", label: "Left hip flex", min: -110, max: 45, step: 1, group: "Pelvis & Legs" },
  { id: "thighRPitch", label: "Right hip flex", min: -110, max: 45, step: 1, group: "Pelvis & Legs" },
  { id: "thighSpread", label: "Leg spread", min: -15, max: 50, step: 1, group: "Pelvis & Legs" },
  { id: "kneeLBend", label: "Left knee bend", min: 0, max: 125, step: 1, group: "Pelvis & Legs" },
  { id: "kneeRBend", label: "Right knee bend", min: 0, max: 125, step: 1, group: "Pelvis & Legs" },
  { id: "armLRaise", label: "Left arm raise", min: -30, max: 95, step: 1, group: "Arms" },
  { id: "armRRaise", label: "Right arm raise", min: -30, max: 95, step: 1, group: "Arms" },
  { id: "armLSwing", label: "Left arm swing", min: -45, max: 95, step: 1, group: "Arms" },
  { id: "armRSwing", label: "Right arm swing", min: -45, max: 95, step: 1, group: "Arms" },
  { id: "forearmLBend", label: "Left elbow bend", min: 0, max: 125, step: 1, group: "Arms" },
  { id: "forearmRBend", label: "Right elbow bend", min: 0, max: 125, step: 1, group: "Arms" },
];

export const DEFAULT_POSE = { preset: "contrapposto", joints: { ...POSE_PRESETS.contrapposto.joints } };

const DEG = Math.PI / 180;

/**
 * Create a reusable Three.js Skeleton from MakeHuman rig definition.
 */
export function createRigSkeleton(rig) {
  const bones = rig.bones.map((b) => {
    const bone = new THREE.Bone();
    bone.name = b.name;
    return bone;
  });
  const byName = Object.fromEntries(rig.bones.map((b, i) => [b.name, bones[i]]));
  rig.bones.forEach((b, i) => {
    if (b.parent >= 0) bones[b.parent].add(bones[i]);
  });
  const root = bones[rig.bones.findIndex((b) => b.parent < 0)];
  const skeleton = new THREE.Skeleton(bones);
  return { root, bones, byName, skeleton };
}

/**
 * Update bone rest positions from fitRig() output (decimeters) and recompute inverse bind matrices
 * in the exact current unposed parent world frame, then reapply pose rotations.
 */
export function updateRigRest(rigState, rig, heads, poseJoints = {}, fingerCurl = null) {
  const { root, bones, skeleton } = rigState;
  for (const b of bones) b.rotation.set(0, 0, 0);
  rig.bones.forEach((b, i) => {
    const h = heads[i];
    if (b.parent >= 0) {
      const p = heads[b.parent];
      bones[i].position.set(h.x - p.x, h.y - p.y, h.z - p.z);
    } else {
      bones[i].position.set(h.x, h.y, h.z);
    }
  });
  (root.parent ?? root).updateMatrixWorld(true);
  skeleton.calculateInverses();
  applyPose(rigState, poseJoints, fingerCurl);
}

/**
 * Apply anatomically curled finger pose to prevent stiff flat paddle hands.
 */
function applyFingerCurl(byName, side, amount = 0.34) {
  const sign = side === "l" ? -1 : 1;
  const fingers = [
    ["index", 0.72],
    ["middle", 0.92],
    ["ring", 1.08],
    ["pinky", 1.2],
  ];
  for (const [f, mult] of fingers) {
    const c = amount * mult;
    byName[`${f}_01_${side}`]?.rotation.set(0, 0, sign * c * 0.42);
    byName[`${f}_02_${side}`]?.rotation.set(0, 0, sign * c * 0.58);
    byName[`${f}_03_${side}`]?.rotation.set(0, 0, sign * c * 0.42);
  }
  byName[`thumb_01_${side}`]?.rotation.set(amount * 0.25, -sign * amount * 0.18, sign * amount * 0.2);
  byName[`thumb_02_${side}`]?.rotation.set(0, 0, sign * amount * 0.28);
  byName[`thumb_03_${side}`]?.rotation.set(0, 0, sign * amount * 0.18);
}

/**
 * Apply linked contrapposto pose chains + natural wrist pronation + finger curl onto the live skeleton.
 */
export function applyPose(rigState, joints = {}, fingerCurl = null) {
  const { bones, byName } = rigState;
  for (const b of bones) b.rotation.set(0, 0, 0);
  const g = (k) => (joints[k] ?? 0) * DEG;
  const set = (name, x, y, z) => { const b = byName[name]; if (b) b.rotation.set(x, y, z, "XYZ"); };

  const pRoll = g("pelvisRoll");
  // Linked contrapposto: pelvis tilts one way, spine/shoulders counter-tilt for natural S-curve.
  set("pelvis", g("pelvisPitch"), 0, pRoll);
  set("spine_01", g("spinePitch") * 0.55, g("spineYaw") * 0.45, -pRoll * 0.45);
  set("spine_02", g("spinePitch") * 0.45, g("spineYaw") * 0.35, -pRoll * 0.35);
  set("spine_03", g("chestPitch"), g("spineYaw") * 0.2, -pRoll * 0.2);

  // Subtle clavicle counter-tilt matching shoulder posture.
  set("clavicle_l", 0, 0, Math.max(-0.08, Math.min(0.08, -pRoll * 0.35)));
  set("clavicle_r", 0, 0, Math.max(-0.08, Math.min(0.08, -pRoll * 0.35)));

  set("neck_01", g("headPitch") * 0.32, g("headYaw") * 0.32, g("headRoll") * 0.35);
  set("head", g("headPitch") * 0.68, g("headYaw") * 0.68, g("headRoll") * 0.65);

  // Arms with natural slight forearm pronation and wrist relaxation.
  set("upperarm_l", -g("armLSwing"), 0.06, g("armLRaise"));
  set("upperarm_r", -g("armRSwing"), -0.06, -g("armRRaise"));
  set("lowerarm_l", -g("forearmLBend"), -0.14, 0);
  set("lowerarm_r", -g("forearmRBend"), 0.14, 0);
  set("hand_l", -0.06, 0.08, -0.08);
  set("hand_r", -0.06, -0.08, 0.08);

  // Legs
  set("thigh_l", g("thighLPitch"), 0.03, g("thighSpread"));
  set("thigh_r", g("thighRPitch"), -0.03, -g("thighSpread"));
  set("calf_l", g("kneeLBend"), 0, 0);
  set("calf_r", g("kneeRBend"), 0, 0);

  // Naturally posed fingers (no flat paddle hands).
  const curlL = fingerCurl?.l ?? 0.34;
  const curlR = fingerCurl?.r ?? 0.38;
  applyFingerCurl(byName, "l", curlL);
  applyFingerCurl(byName, "r", curlR);

  rigState.root.updateMatrixWorld(true);
}
