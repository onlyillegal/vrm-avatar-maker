// Live skeleton & pose controller for the editor viewport.
// Builds a real THREE.Skeleton matching base.rig (with rest positions updated on refit)
// so body, worn items, and procedural anatomical attachments deform together in real time
// when switching pose presets or dragging joint rotation sliders.
import * as THREE from "three";

export const POSE_PRESETS = {
  apose: {
    label: "A-Pose",
    joints: {},
  },
  tpose: {
    label: "T-Pose",
    joints: {
      armLRaise: 43,
      armRRaise: 43,
    },
  },
  standing: {
    label: "Standing",
    joints: {
      spinePitch: 2,
      chestPitch: -2,
      armLRaise: -14,
      armRRaise: -14,
      forearmLBend: 6,
      forearmRBend: 6,
      thighLPitch: -1,
      thighRPitch: -1,
      thighSpread: 1,
      kneeLBend: 2,
      kneeRBend: 2,
    },
  },
  sitting: {
    label: "Sitting",
    joints: {
      pelvisPitch: -6,
      spinePitch: 6,
      chestPitch: -4,
      headPitch: 2,
      armLRaise: -18,
      armRRaise: -18,
      armLSwing: 16,
      armRSwing: 16,
      forearmLBend: 42,
      forearmRBend: 42,
      thighLPitch: -86,
      thighRPitch: -86,
      thighSpread: 6,
      kneeLBend: 86,
      kneeRBend: 86,
    },
  },
  model: {
    label: "Model",
    joints: {
      pelvisRoll: -7,
      pelvisPitch: 4,
      spinePitch: -4,
      spineYaw: 8,
      chestPitch: -6,
      headYaw: -10,
      headRoll: 4,
      headPitch: 2,
      armLRaise: -8,
      armRRaise: -24,
      armLSwing: 14,
      forearmLBend: 65,
      forearmRBend: 18,
      thighLPitch: -6,
      thighRPitch: 5,
      thighSpread: -3,
      kneeLBend: 12,
      kneeRBend: 2,
    },
  },
  pinup: {
    label: "Pin-up",
    joints: {
      pelvisRoll: 9,
      pelvisPitch: 8,
      spinePitch: -9,
      spineYaw: -12,
      chestPitch: -8,
      headYaw: 14,
      headRoll: -6,
      headPitch: -4,
      armLRaise: 22,
      armLSwing: 24,
      forearmLBend: 88,
      armRRaise: -20,
      armRSwing: -12,
      forearmRBend: 58,
      thighLPitch: -12,
      thighRPitch: 6,
      thighSpread: 2,
      kneeLBend: 24,
      kneeRBend: 6,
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

export const DEFAULT_POSE = { preset: "apose", joints: {} };

const DEG = Math.PI / 180;

/**
 * Create a reusable Three.js Skeleton from MakeHuman rig definition.
 * Bone nodes are stored in decimeter space matching `avatar` group scaling (1/unitsPerMeter).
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
 * in the exact current unposed parent world frame (so bindMatrix = avatar.matrixWorld cancels cleanly
 * in rest AND posed states), then reapply pose rotations.
 */
export function updateRigRest(rigState, rig, heads, poseJoints = {}) {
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
  applyPose(rigState, poseJoints);
}

/**
 * Apply custom joint rotation sliders (in degrees) onto the live Three.js skeleton.
 * Axes follow MakeHuman Y-up, +Z forward, +X left conventions.
 */
export function applyPose(rigState, joints = {}) {
  const { bones, byName } = rigState;
  for (const b of bones) b.rotation.set(0, 0, 0);
  const g = (k) => (joints[k] ?? 0) * DEG;

  const set = (name, x, y, z) => {
    const b = byName[name];
    if (b) b.rotation.set(x, y, z, "XYZ");
  };

  set("pelvis", g("pelvisPitch"), 0, g("pelvisRoll"));
  set("spine_01", g("spinePitch") * 0.55, g("spineYaw") * 0.5, 0);
  set("spine_02", g("spinePitch") * 0.45, g("spineYaw") * 0.5, 0);
  set("spine_03", g("chestPitch"), 0, 0);
  set("head", g("headPitch") * 0.7, g("headYaw") * 0.7, g("headRoll") * 0.7);
  set("neck_01", g("headPitch") * 0.3, g("headYaw") * 0.3, g("headRoll") * 0.3);

  // Arms: MakeHuman left is +X, right is -X.
  // Raising arm moves left arm around +Z (up from A-pose toward T-pose), right arm around -Z.
  // Swinging forward moves arm forward toward +Z around -X.
  set("upperarm_l", -g("armLSwing"), 0, g("armLRaise"));
  set("upperarm_r", -g("armRSwing"), 0, -g("armRRaise"));
  set("lowerarm_l", -g("forearmLBend"), 0, 0);
  set("lowerarm_r", -g("forearmRBend"), 0, 0);

  // Legs: negative X rotation swings leg forward (+Z); knee positive X bends calf backward (-Z).
  set("thigh_l", g("thighLPitch"), 0, g("thighSpread"));
  set("thigh_r", g("thighRPitch"), 0, -g("thighSpread"));
  set("calf_l", g("kneeLBend"), 0, 0);
  set("calf_r", g("kneeRBend"), 0, 0);

  // Keep avatar root feet roughly resting when sitting/standing pose is active.
  rigState.root.updateMatrixWorld(true);
}
