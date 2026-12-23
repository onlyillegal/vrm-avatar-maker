// Rich Pose Library & Smooth Looping Animation Controller.
// Supports 12+ natural contrapposto poses (with spinal S-curves & posed fingers)
// and 5 smooth looping animations that actively drive hair, cloth, and soft-body physics.
import * as THREE from "three";

// Angles in degrees [x, y, z] around local humanoid bone rest axes (VRM T-pose standard).
const DEG = Math.PI / 180;

export const POSE_PRESETS = [
  {
    id: "casual_hip_shift",
    label: "Hip Shift",
    category: "contrapposto",
    bones: {
      pelvis: [0, -8, -6],
      spine_01: [2, 4, 4],
      spine_02: [3, 5, 3],
      spine_03: [2, 3, 2],
      neck_01: [0, -4, -3],
      head: [2, -6, -4],
      clavicle_l: [0, 0, -4],
      clavicle_r: [0, 0, 4],
      upperarm_l: [6, 8, -72],
      lowerarm_l: [0, -18, 0],
      hand_l: [0, 0, -10],
      upperarm_r: [-8, -14, 64],
      lowerarm_r: [0, 42, 16],
      hand_r: [8, 0, 12],
      thigh_l: [4, -4, 4],
      calf_l: [-2, 0, 0],
      thigh_r: [-12, 8, -7],
      calf_r: [24, 0, 0],
      foot_r: [-10, 0, 0],
      fingersCurl: 0.35,
    },
    hipOffset: [0.02, -0.02, 0],
  },
  {
    id: "runway_stance",
    label: "Runway",
    category: "contrapposto",
    bones: {
      pelvis: [-4, 14, -8],
      spine_01: [4, -6, 5],
      spine_02: [4, -8, 4],
      spine_03: [2, -4, 2],
      neck_01: [-2, 4, -2],
      head: [-3, 8, -3],
      clavicle_l: [0, -4, -6],
      clavicle_r: [0, 4, 6],
      upperarm_l: [8, 18, -58],
      lowerarm_l: [0, -56, -18],
      upperarm_r: [12, 12, 74],
      lowerarm_r: [0, 16, 0],
      thigh_l: [-18, -8, 6],
      calf_l: [12, 0, 0],
      thigh_r: [10, 6, -4],
      calf_r: [4, 0, 0],
      fingersCurl: 0.25,
    },
    hipOffset: [0, -0.015, 0],
  },
  {
    id: "over_shoulder",
    label: "Over Shoulder",
    category: "glamour",
    bones: {
      pelvis: [-5, 32, -7],
      spine_01: [3, 14, 4],
      spine_02: [4, 18, 3],
      spine_03: [2, 16, 2],
      neck_01: [2, 18, -4],
      head: [4, 26, -6],
      upperarm_l: [8, 12, -70],
      lowerarm_l: [0, -24, 0],
      upperarm_r: [-6, -12, 66],
      lowerarm_r: [0, 32, 8],
      thigh_l: [6, -6, 5],
      calf_l: [4, 0, 0],
      thigh_r: [-14, 10, -6],
      calf_r: [22, 0, 0],
      fingersCurl: 0.3,
    },
    hipOffset: [0, -0.02, 0],
  },
  {
    id: "hands_on_hips",
    label: "Hands on Hips",
    category: "contrapposto",
    bones: {
      pelvis: [-3, -6, 6],
      spine_01: [2, 3, -3],
      spine_02: [3, 3, -3],
      spine_03: [-2, 2, -2],
      neck_01: [0, 0, 2],
      head: [2, -5, 3],
      upperarm_l: [-8, -14, -42],
      lowerarm_l: [0, -96, 12],
      hand_l: [0, 0, -22],
      upperarm_r: [-8, 14, 42],
      lowerarm_r: [0, 96, -12],
      hand_r: [0, 0, 22],
      thigh_l: [-10, -6, 6],
      calf_l: [18, 0, 0],
      thigh_r: [4, 4, -4],
      calf_r: [0, 0, 0],
      fingersCurl: 0.45,
    },
    hipOffset: [-0.015, -0.018, 0],
  },
  {
    id: "glamour_pinup",
    label: "Pin-Up",
    category: "glamour",
    bones: {
      pelvis: [-8, -16, -9],
      spine_01: [8, 8, 6],
      spine_02: [8, 10, 5],
      spine_03: [-4, 6, 3],
      neck_01: [-2, -6, -4],
      head: [-4, -10, -7],
      upperarm_l: [-24, -18, -32],
      lowerarm_l: [0, -104, 16],
      hand_l: [-12, 0, -20],
      upperarm_r: [8, -12, 68],
      lowerarm_r: [0, 34, 8],
      thigh_l: [4, -4, 5],
      calf_l: [4, 0, 0],
      thigh_r: [-24, 14, -8],
      calf_r: [42, 0, 0],
      foot_r: [-24, 0, 0],
      fingersCurl: 0.4,
    },
    hipOffset: [0.02, -0.03, 0],
  },
  {
    id: "arch_stretch",
    label: "Arch Stretch",
    category: "glamour",
    bones: {
      pelvis: [-10, 4, 0],
      spine_01: [-10, 0, 0],
      spine_02: [-12, 0, 0],
      spine_03: [-10, 0, 0],
      neck_01: [-8, 0, 0],
      head: [-10, 6, -4],
      upperarm_l: [-14, 12, 58],
      lowerarm_l: [0, -48, 0],
      upperarm_r: [-14, -12, -58],
      lowerarm_r: [0, 48, 0],
      thigh_l: [-4, -3, 3],
      calf_l: [8, 0, 0],
      thigh_r: [4, 4, -3],
      calf_r: [4, 0, 0],
      fingersCurl: 0.18,
    },
    hipOffset: [0, -0.01, -0.02],
  },
  {
    id: "seated_relaxed",
    label: "Seated",
    category: "floor",
    bones: {
      pelvis: [-10, -4, -3],
      spine_01: [12, 4, 2],
      spine_02: [8, 4, 2],
      spine_03: [-4, 0, 0],
      head: [6, -6, -3],
      upperarm_l: [18, 14, -56],
      lowerarm_l: [0, -54, 12],
      upperarm_r: [14, -18, 52],
      lowerarm_r: [0, 62, -10],
      thigh_l: [-84, -8, 12],
      calf_l: [88, 0, 0],
      thigh_r: [-76, 12, -8],
      calf_r: [82, 0, 0],
      foot_l: [-12, 0, 0],
      foot_r: [-8, 0, 0],
      fingersCurl: 0.35,
    },
    hipOffset: [0, -0.44, 0],
  },
  {
    id: "kneeling_grace",
    label: "Kneeling",
    category: "floor",
    bones: {
      pelvis: [-8, 10, -4],
      spine_01: [8, -4, 3],
      spine_02: [6, -6, 2],
      spine_03: [-4, -4, 1],
      head: [4, 8, -4],
      upperarm_l: [14, 18, -62],
      lowerarm_l: [0, -46, 0],
      upperarm_r: [10, -18, 60],
      lowerarm_r: [0, 48, 0],
      thigh_l: [-12, -4, 8],
      calf_l: [118, 0, 0],
      thigh_r: [-18, 8, -6],
      calf_r: [126, 0, 0],
      foot_l: [-38, 0, 0],
      foot_r: [-42, 0, 0],
      fingersCurl: 0.32,
    },
    hipOffset: [0, -0.37, 0],
  },
  {
    id: "flirty_lean",
    label: "Flirty Lean",
    category: "glamour",
    bones: {
      pelvis: [-6, -12, 7],
      spine_01: [10, 6, -4],
      spine_02: [8, 6, -4],
      spine_03: [4, 4, -2],
      head: [-8, 10, 6],
      upperarm_l: [-18, -10, -52],
      lowerarm_l: [0, -72, 16],
      upperarm_r: [12, 8, 66],
      lowerarm_r: [0, 38, -8],
      thigh_l: [-8, -6, 8],
      calf_l: [14, 0, 0],
      thigh_r: [6, 8, -6],
      calf_r: [8, 0, 0],
      fingersCurl: 0.38,
    },
    hipOffset: [-0.015, -0.025, 0.02],
  },
  {
    id: "goddess_sway",
    label: "Goddess",
    category: "contrapposto",
    bones: {
      pelvis: [-5, 10, -8],
      spine_01: [4, -4, 5],
      spine_02: [4, -6, 5],
      spine_03: [-2, -2, 3],
      head: [-2, 10, -4],
      upperarm_l: [-12, 10, -34],
      lowerarm_l: [0, -82, 10],
      upperarm_r: [10, -14, 66],
      lowerarm_r: [0, 26, 0],
      thigh_l: [4, -6, 5],
      calf_l: [2, 0, 0],
      thigh_r: [-16, 12, -8],
      calf_r: [30, 0, 0],
      foot_r: [-18, 0, 0],
      fingersCurl: 0.28,
    },
    hipOffset: [0.02, -0.022, 0],
  },
  {
    id: "studio_a_pose",
    label: "Studio A-Pose",
    category: "utility",
    bones: {
      upperarm_l: [0, 0, -58],
      upperarm_r: [0, 0, 58],
      lowerarm_l: [0, -6, 0],
      lowerarm_r: [0, 6, 0],
      fingersCurl: 0.16,
    },
    hipOffset: [0, 0, 0],
  },
  {
    id: "t_pose",
    label: "T-Pose",
    category: "utility",
    bones: {
      fingersCurl: 0.04,
    },
    hipOffset: [0, 0, 0],
  },
];

export const ANIMATION_PRESETS = [
  { id: "idle_breathing", label: "Idle Breathing", description: "Soft organic chest breath & gentle weight shift" },
  { id: "runway_walk", label: "Runway Catwalk", description: "Confident hip-swaying catwalk stride triggering physics" },
  { id: "hip_sway", label: "Hip Sway", description: "Smooth figure-eight rhythmic hip & shoulder sway" },
  { id: "playful_turn", label: "Playful Turn", description: "Lively over-shoulder look-back turn with hair & jiggle motion" },
  { id: "turntable", label: "360° Turntable", description: "Silky continuous showcase rotation" },
  { id: "none", label: "Static Pose", description: "Freeze active pose with live physics response" },
];

export function createAnimationSystem(physicsSolver) {
  let bonesByName = {};
  let restQuats = {};
  let restPositions = {};
  let avatarRoot = null;
  let activePose = POSE_PRESETS[0];
  let activeAnim = "idle_breathing";
  let time = 0;
  let turntableAngle = 0;
  let autoBlinkTimer = 2.4;
  let blinkAmount = 0;

  const currentPoseEuler = {};
  const targetQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler(0, 0, 0, "XYZ");
  const curHipOffset = new THREE.Vector3();
  const tgtHipOffset = new THREE.Vector3();

  function bind(root, bones) {
    avatarRoot = root;
    bonesByName = bones || {};
    restQuats = {};
    restPositions = {};
    for (const [k, b] of Object.entries(bonesByName)) {
      restQuats[k] = b.quaternion.clone();
      restPositions[k] = b.position.clone();
    }
    setPose(activePose.id, true);
  }

  function setPose(poseId, instant = false) {
    const found = POSE_PRESETS.find((p) => p.id === poseId);
    if (!found) return;
    activePose = found;
    tgtHipOffset.set(...(found.hipOffset || [0, 0, 0]));
    if (instant) {
      curHipOffset.copy(tgtHipOffset);
      applyPoseImmediate(found);
    } else {
      physicsSolver?.addImpulse(0.95, 0.25, -0.45, 0.35);
    }
  }

  function setAnimation(animId) {
    activeAnim = animId || "none";
    if (animId !== "turntable" && avatarRoot) {
      turntableAngle = 0;
      avatarRoot.rotation.y = 0;
    }
    if (animId === "runway_walk" || animId === "playful_turn") {
      physicsSolver?.addImpulse(1.2, 0.3, -0.5, 0.4);
    }
  }

  function applyFingerCurl(amount) {
    const fingerBases = ["index", "middle", "ring", "pinky"];
    for (const [side, sgn] of [["l", 1], ["r", -1]]) {
      for (const f of fingerBases) {
        for (let seg = 1; seg <= 3; seg++) {
          const name = `${f}_0${seg}_${side}`;
          const b = bonesByName[name];
          if (!b || !restQuats[name]) continue;
          const deg = (seg === 1 ? 36 : seg === 2 ? 48 : 30) * amount;
          tmpEuler.set(0, 0, -sgn * deg * DEG);
          targetQuat.copy(restQuats[name]).multiply(new THREE.Quaternion().setFromEuler(tmpEuler));
          b.quaternion.slerp(targetQuat, 0.18);
        }
      }
      // Subtle thumb fold
      const tb = bonesByName[`thumb_02_${side}`];
      if (tb && restQuats[`thumb_02_${side}`]) {
        tmpEuler.set(0, sgn * 18 * amount * DEG, -sgn * 14 * amount * DEG);
        tb.quaternion.slerp(restQuats[`thumb_02_${side}`].clone().multiply(new THREE.Quaternion().setFromEuler(tmpEuler)), 0.18);
      }
    }
  }

  function applyPoseImmediate(pose) {
    for (const [name, b] of Object.entries(bonesByName)) {
      if (["bust_l", "bust_r", "glute_l", "glute_r"].includes(name)) continue;
      const e = pose.bones[name];
      if (e) {
        tmpEuler.set(e[0] * DEG, e[1] * DEG, e[2] * DEG);
        b.quaternion.copy(restQuats[name]).multiply(new THREE.Quaternion().setFromEuler(tmpEuler));
      } else if (restQuats[name]) {
        b.quaternion.copy(restQuats[name]);
      }
    }
    if (bonesByName.pelvis && restPositions.pelvis) {
      bonesByName.pelvis.position.copy(restPositions.pelvis).add(curHipOffset);
    }
    applyFingerCurl(pose.bones.fingersCurl ?? 0.25);
  }

  function update(dt, expressionCb = null) {
    const stepDt = Math.min(0.05, Math.max(0.001, dt));
    time += stepDt;

    // Auto natural blink
    autoBlinkTimer -= stepDt;
    if (autoBlinkTimer <= 0) {
      if (blinkAmount === 0) { blinkAmount = 1; autoBlinkTimer = 0.12; }
      else { blinkAmount = 0; autoBlinkTimer = 2.6 + Math.random() * 2.8; }
      expressionCb?.("blink", blinkAmount);
    }

    // Smooth hip offset transition
    curHipOffset.lerp(tgtHipOffset, Math.min(1, stepDt * 7));

    const animAdd = {};
    const add = (name, x, y, z) => {
      if (!animAdd[name]) animAdd[name] = [0, 0, 0];
      animAdd[name][0] += x;
      animAdd[name][1] += y;
      animAdd[name][2] += z;
    };
    let hipAddX = 0, hipAddY = 0, hipAddZ = 0;

    if (activeAnim === "idle_breathing") {
      const b = Math.sin(time * 1.45);
      const s = Math.sin(time * 0.72);
      add("spine_02", b * 1.8, s * 1.6, s * 1.2);
      add("spine_03", b * 2.2, 0, 0);
      add("clavicle_l", 0, 0, b * 1.4);
      add("clavicle_r", 0, 0, -b * 1.4);
      add("head", -b * 1.2, Math.sin(time * 0.55) * 3.2, s * 1.5);
      hipAddY = b * 0.004;
    } else if (activeAnim === "runway_walk") {
      const w = time * 4.4;
      const sinW = Math.sin(w), cosW = Math.cos(w);
      hipAddY = Math.abs(cosW) * 0.022 - 0.012;
      hipAddX = sinW * 0.028;
      add("pelvis", 2 * cosW, sinW * 9, -sinW * 6.5);
      add("spine_01", 2, -sinW * 6, sinW * 4.5);
      add("spine_02", 2, -sinW * 7, sinW * 3.5);
      add("spine_03", 1, -sinW * 4, sinW * 2);
      add("head", -2, sinW * 5, -sinW * 2);
      add("thigh_l", sinW * 24, 0, 2);
      add("calf_l", Math.max(0, -cosW * 34) + 6, 0, 0);
      add("thigh_r", -sinW * 24, 0, -2);
      add("calf_r", Math.max(0, cosW * 34) + 6, 0, 0);
      add("upperarm_l", -sinW * 18, 0, 0);
      add("upperarm_r", sinW * 18, 0, 0);
    } else if (activeAnim === "hip_sway") {
      const s = Math.sin(time * 2.4);
      const c = Math.cos(time * 2.4);
      hipAddX = s * 0.048;
      hipAddY = Math.abs(c) * 0.012 - 0.008;
      add("pelvis", c * 4, s * 8, -s * 9.5);
      add("spine_01", -c * 3, -s * 6, s * 6.5);
      add("spine_02", -c * 2, -s * 5, s * 5.0);
      add("spine_03", 1, -s * 4, s * 2.5);
      add("head", c * 2, s * 8, -s * 4);
      add("thigh_l", -s * 4, 0, s * 4.5);
      add("thigh_r", s * 4, 0, s * 4.5);
    } else if (activeAnim === "playful_turn") {
      const t = time * 1.45;
      const sway = Math.sin(t);
      if (avatarRoot) avatarRoot.rotation.y = Math.sin(t * 0.65) * 0.85;
      add("pelvis", 0, sway * 14, -sway * 7);
      add("spine_02", 4, sway * 10, sway * 4);
      add("neck_01", 0, -sway * 10, -sway * 3);
      add("head", 2, -sway * 18, -sway * 4);
      hipAddY = Math.sin(t * 2) * 0.016;
      hipAddX = sway * 0.025;
    } else if (activeAnim === "turntable") {
      turntableAngle += stepDt * 0.65;
      if (avatarRoot) avatarRoot.rotation.y = turntableAngle;
      const b = Math.sin(time * 1.5);
      add("spine_03", b * 2.0, 0, 0);
      hipAddY = b * 0.004;
    }

    // Slerp every humanoid bone smoothly (leaving physics soft-body bones untouched!)
    const blend = Math.min(1, stepDt * 8.5);
    for (const [name, b] of Object.entries(bonesByName)) {
      if (["bust_l", "bust_r", "glute_l", "glute_r"].includes(name)) continue;
      if (!restQuats[name]) continue;
      const pE = activePose.bones[name] || [0, 0, 0];
      const aE = animAdd[name] || [0, 0, 0];
      tmpEuler.set(
        (pE[0] + aE[0]) * DEG,
        (pE[1] + aE[1]) * DEG,
        (pE[2] + aE[2]) * DEG
      );
      targetQuat.copy(restQuats[name]).multiply(new THREE.Quaternion().setFromEuler(tmpEuler));
      b.quaternion.slerp(targetQuat, blend);
    }

    if (bonesByName.pelvis && restPositions.pelvis) {
      bonesByName.pelvis.position.set(
        restPositions.pelvis.x + curHipOffset.x + hipAddX,
        restPositions.pelvis.y + curHipOffset.y + hipAddY,
        restPositions.pelvis.z + curHipOffset.z + hipAddZ
      );
    }
    applyFingerCurl(activePose.bones.fingersCurl ?? 0.25);
  }

  return {
    bind,
    setPose,
    setAnimation,
    update,
    get activePoseId() { return activePose.id; },
    get activeAnimId() { return activeAnim; },
  };
}
