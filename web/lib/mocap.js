// Stage 1: Fast Draft-Mode Motion Capture using offline MediaPipe FaceLandmarker.
// Tracks live camera or local MP4/WebM video and records smoothed head/neck bone rotations
// plus facial blendshape expressions for Stage 2 offline Ultra rendering.

const MP = new URL("../vendor/mediapipe-tasks-vision-1.1.1/", import.meta.url).href;

export function createMocapSession({ onFrame, onStatus }) {
  let lm = null;
  let running = false;
  let rafId = 0;
  let stream = null;
  let frames = [];
  let startTime = 0;
  let smoothYaw = 0, smoothPitch = 0, smoothRoll = 0;

  async function initLandmarker() {
    if (lm) return lm;
    onStatus?.("Loading offline face tracker…");
    const { FaceLandmarker, FilesetResolver } = await import(MP + "vision_bundle.mjs");
    const fileset = await FilesetResolver.forVisionTasks(MP + "wasm");
    const make = (delegate) => FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MP + "face_landmarker.task", delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      minFaceDetectionConfidence: 0.35,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    try { lm = await make("GPU"); } catch { lm = await make("CPU"); }
    return lm;
  }

  function extractFrame(res, t) {
    const m = res?.facialTransformationMatrixes?.[0]?.data;
    if (m) {
      const deg = 180 / Math.PI;
      const rawYaw = Math.atan2(m[8], m[10]) * deg;
      const rawPitch = Math.asin(Math.max(-1, Math.min(1, -m[9]))) * deg;
      const rawRoll = Math.atan2(m[1], m[5]) * deg;
      const a = 0.25;
      smoothYaw += (rawYaw - smoothYaw) * a;
      smoothPitch += (rawPitch - smoothPitch) * a;
      smoothRoll += (rawRoll - smoothRoll) * a;
    }
    const cats = res?.faceBlendshapes?.[0]?.categories ?? [];
    const bs = {};
    for (const c of cats) bs[c.categoryName] = c.score;
    const blink = Math.max(bs.eyeBlinkLeft ?? 0, bs.eyeBlinkRight ?? 0);
    const happy = (bs.mouthSmileLeft ?? 0 + bs.mouthSmileRight ?? 0) * 0.5;
    const aa = Math.min(1, (bs.jawOpen ?? 0) * 1.6);

    const joints = {
      headYaw: Math.max(-45, Math.min(45, smoothYaw)),
      headPitch: Math.max(-30, Math.min(30, -smoothPitch)),
      headRoll: Math.max(-22, Math.min(22, smoothRoll)),
      spineYaw: Math.max(-15, Math.min(15, smoothYaw * 0.25)),
    };
    const expr = {};
    if (blink > 0.15) expr.blink = blink;
    if (happy > 0.15) expr.happy = happy;
    if (aa > 0.12) expr.aa = aa;
    return { t, joints, expr };
  }

  async function startCamera(videoEl) {
    await initLandmarker();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    videoEl.srcObject = stream;
    await videoEl.play();
    startLoop(videoEl);
  }

  async function startVideoFile(videoEl, file) {
    await initLandmarker();
    const url = URL.createObjectURL(file);
    videoEl.srcObject = null;
    videoEl.src = url;
    videoEl.loop = false;
    await videoEl.play();
    videoEl.onended = () => stop();
    startLoop(videoEl);
  }

  function startLoop(videoEl) {
    frames = [];
    running = true;
    startTime = performance.now();
    smoothYaw = smoothPitch = smoothRoll = 0;
    onStatus?.("Recording Draft Mocap take…");
    let lastTs = -1;
    const tick = () => {
      if (!running) return;
      const now = performance.now();
      if (videoEl.readyState >= 2 && videoEl.currentTime !== lastTs) {
        lastTs = videoEl.currentTime;
        const res = lm.detectForVideo(videoEl, now);
        const f = extractFrame(res, (now - startTime) / 1000);
        frames.push(f);
        onFrame?.(f, frames.length);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(rafId);
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    const duration = frames.length ? frames[frames.length - 1].t : 0;
    onStatus?.(`Captured ${frames.length} frames (${duration.toFixed(1)}s).`);
    return { fps: frames.length && duration > 0 ? Math.round(frames.length / duration) : 30, duration, frames: [...frames] };
  }

  function unload() {
    stop();
    try { lm?.close?.(); } catch { /* ignore */ }
    lm = null;
  }

  return { startCamera, startVideoFile, stop, unload, get recording() { return running; }, get frameCount() { return frames.length; } };
}
