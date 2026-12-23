// Real-Time Damped Spring-Bone & Soft-Body Jiggle Physics Solver.
// Drives:
//   - Soft-body anatomical bones (bust_l, bust_r, glute_l, glute_r)
//   - Secondary hair sway on head-mounted hair meshes
//   - Skirt/strap hem flare & bounce during poses and looping animations
// Intensity scales smoothly from 0% (locked) to 100% (expressive soft physics).
import * as THREE from "three";

class DampedSpring3 {
  constructor(stiffness = 120, damping = 12) {
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.stiffness = stiffness;
    this.damping = damping;
  }
  impulse(fx, fy, fz) {
    this.vel.x += fx;
    this.vel.y += fy;
    this.vel.z += fz;
  }
  step(targetX, targetY, targetZ, dt) {
    const k = this.stiffness;
    const c = this.damping;
    const ax = (targetX - this.pos.x) * k - this.vel.x * c;
    const ay = (targetY - this.pos.y) * k - this.vel.y * c;
    const az = (targetZ - this.pos.z) * k - this.vel.z * c;
    this.vel.x += ax * dt;
    this.vel.y += ay * dt;
    this.vel.z += az * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;
    return this.pos;
  }
  reset() {
    this.pos.set(0, 0, 0);
    this.vel.set(0, 0, 0);
  }
}

export function createPhysicsSolver() {
  let intensity = 0.65; // 0..1
  let boneMap = {};
  let restPos = {};
  let restQuat = {};
  let hairGroup = null;
  let hairRestRot = new THREE.Euler();
  let skirtMesh = null;
  let skirtRestRot = new THREE.Euler();

  const bustLSpring = new DampedSpring3(145, 9.5);
  const bustRSpring = new DampedSpring3(140, 9.8);
  const gluteLSpring = new DampedSpring3(165, 11.5);
  const gluteRSpring = new DampedSpring3(160, 11.8);
  const hairSpring = new DampedSpring3(72, 6.2);
  const skirtSpring = new DampedSpring3(95, 7.5);

  const prevChestWorld = new THREE.Vector3();
  const prevPelvisWorld = new THREE.Vector3();
  const prevHeadWorld = new THREE.Vector3();
  const curWorld = new THREE.Vector3();
  const prevChestVel = new THREE.Vector3();
  const prevPelvisVel = new THREE.Vector3();
  const prevHeadVel = new THREE.Vector3();
  let initialized = false;

  function bindSkeleton(bonesByName) {
    boneMap = bonesByName || {};
    restPos = {};
    restQuat = {};
    for (const [name, bone] of Object.entries(boneMap)) {
      restPos[name] = bone.position.clone();
      restQuat[name] = bone.quaternion.clone();
    }
    initialized = false;
    reset();
  }

  function setHairObject(obj) {
    hairGroup = obj;
    if (obj) hairRestRot.copy(obj.rotation);
    hairSpring.reset();
  }

  function setSkirtObject(obj) {
    skirtMesh = obj;
    if (obj) skirtRestRot.copy(obj.rotation);
    skirtSpring.reset();
  }

  function setIntensity(val) {
    intensity = Math.max(0, Math.min(1, Number(val) || 0));
  }

  function addImpulse(strength = 1.0, dirX = 0, dirY = -0.35, dirZ = 0.2) {
    const s = strength * intensity;
    bustLSpring.impulse(dirX * s * 0.45, dirY * s * 0.85, dirZ * s * 0.55);
    bustRSpring.impulse(dirX * s * 0.42, dirY * s * 0.88, dirZ * s * 0.52);
    gluteLSpring.impulse(dirX * s * 0.35, dirY * s * 0.55, -dirZ * s * 0.45);
    gluteRSpring.impulse(dirX * s * 0.32, dirY * s * 0.58, -dirZ * s * 0.42);
    hairSpring.impulse(dirX * s * 1.4, dirY * s * 0.5, dirZ * s * 1.2);
    skirtSpring.impulse(dirX * s * 1.1, dirY * s * 0.3, dirZ * s * 0.9);
  }

  function reset() {
    bustLSpring.reset();
    bustRSpring.reset();
    gluteLSpring.reset();
    gluteRSpring.reset();
    hairSpring.reset();
    skirtSpring.reset();
    for (const name of ["bust_l", "bust_r", "glute_l", "glute_r"]) {
      if (boneMap[name] && restPos[name]) boneMap[name].position.copy(restPos[name]);
      if (boneMap[name] && restQuat[name]) boneMap[name].quaternion.copy(restQuat[name]);
    }
  }

  const tmpVel = new THREE.Vector3();
  const tmpAcc = new THREE.Vector3();

  function update(dt) {
    const stepDt = Math.min(0.033, Math.max(0.001, dt));
    const chest = boneMap.spine_01 || boneMap.upperChest || boneMap.spine_03;
    const pelvis = boneMap.pelvis || boneMap.hips;
    const head = boneMap.head;

    if (!initialized && (chest || pelvis || head)) {
      if (chest) chest.getWorldPosition(prevChestWorld);
      if (pelvis) pelvis.getWorldPosition(prevPelvisWorld);
      if (head) head.getWorldPosition(prevHeadWorld);
      initialized = true;
      return;
    }

    const scale = intensity;
    const maxOffset = 0.018 * scale;
    const maxRot = 0.24 * scale;

    const sampleAccel = (bone, prevPos, prevVel) => {
      if (!bone) return tmpAcc.set(0, 0, 0);
      bone.getWorldPosition(curWorld);
      tmpVel.subVectors(curWorld, prevPos).divideScalar(stepDt);
      tmpVel.clampLength(0, 3.0);
      tmpAcc.subVectors(tmpVel, prevVel).divideScalar(stepDt);
      tmpAcc.clampLength(0, 18.0);
      prevPos.copy(curWorld);
      prevVel.copy(tmpVel);
      return tmpAcc;
    };

    // Chest -> bust_l & bust_r soft-body bounce
    if (chest && scale > 0.005) {
      const a = sampleAccel(chest, prevChestWorld, prevChestVel);
      bustLSpring.impulse(-a.x * 0.0024, -a.y * 0.0038, -a.z * 0.0028);
      bustRSpring.impulse(-a.x * 0.0022, -a.y * 0.0040, -a.z * 0.0026);
    }
    const bl = bustLSpring.step(0, 0, 0, stepDt);
    const br = bustRSpring.step(0, 0, 0, stepDt);
    const applySoft = (name, disp) => {
      const bone = boneMap[name];
      if (!bone || !restPos[name]) return;
      const dx = Math.max(-maxOffset, Math.min(maxOffset, disp.x * scale));
      const dy = Math.max(-maxOffset, Math.min(maxOffset, disp.y * scale));
      const dz = Math.max(-maxOffset, Math.min(maxOffset, disp.z * scale));
      bone.position.set(restPos[name].x + dx, restPos[name].y + dy, restPos[name].z + dz);
      bone.rotation.set(
        Math.max(-maxRot, Math.min(maxRot, -dy * 12.0)),
        Math.max(-maxRot, Math.min(maxRot, dx * 9.0)),
        Math.max(-maxRot, Math.min(maxRot, dx * 6.0))
      );
    };
    applySoft("bust_l", bl);
    applySoft("bust_r", br);

    // Pelvis -> glute_l & glute_r soft-body motion
    if (pelvis && scale > 0.005) {
      const a = sampleAccel(pelvis, prevPelvisWorld, prevPelvisVel);
      gluteLSpring.impulse(-a.x * 0.0020, -a.y * 0.0032, -a.z * 0.0022);
      gluteRSpring.impulse(-a.x * 0.0018, -a.y * 0.0034, -a.z * 0.0020);
      skirtSpring.impulse(-a.x * 0.045, -a.y * 0.025, -a.z * 0.055);
    }
    applySoft("glute_l", gluteLSpring.step(0, 0, 0, stepDt));
    applySoft("glute_r", gluteRSpring.step(0, 0, 0, stepDt));

    // Hair subtle sway driven by head acceleration
    if (head && scale > 0.005) {
      const a = sampleAccel(head, prevHeadWorld, prevHeadVel);
      hairSpring.impulse(-a.x * 0.045, -a.y * 0.02, -a.z * 0.05);
    }
    const hs = hairSpring.step(0, 0, 0, stepDt);
    if (hairGroup) {
      hairGroup.position.set(
        Math.max(-0.012, Math.min(0.012, hs.x * 0.012 * scale)),
        Math.max(-0.006, Math.min(0.006, hs.y * 0.006 * scale)),
        Math.max(-0.012, Math.min(0.012, hs.z * 0.012 * scale))
      );
    }

    // Skirt flare micro-sway (bounded translation lag so waistband never detaches)
    const ss = skirtSpring.step(0, 0, 0, stepDt);
    if (skirtMesh) {
      skirtMesh.position.set(
        Math.max(-0.009, Math.min(0.009, ss.x * 0.009 * scale)),
        Math.max(-0.005, Math.min(0.005, ss.y * 0.005 * scale)),
        Math.max(-0.009, Math.min(0.009, ss.z * 0.009 * scale))
      );
    }
  }

  return {
    bindSkeleton,
    setHairObject,
    setSkirtObject,
    setIntensity,
    addImpulse,
    reset,
    update,
    get intensity() { return intensity; },
  };
}
