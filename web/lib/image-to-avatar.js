// Nano Banana / Reference Portrait Importer.
// Uses offline MediaPipe FaceLandmarker with lower detection threshold (0.35) tuned for
// semi-realistic / anime portraits plus a multi-crop fallback (full -> center square -> upper crop),
// and samples skin tone, iris color, hair color, and dominant outfit color.

const MP = new URL("../vendor/mediapipe-tasks-vision-1.1.1/", import.meta.url).href;

let animeLandmarker = null;
export async function loadAnimeLandmarker() {
  if (animeLandmarker) return animeLandmarker;
  const { FaceLandmarker, FilesetResolver } = await import(MP + "vision_bundle.mjs");
  const fileset = await FilesetResolver.forVisionTasks(MP + "wasm");
  const make = (delegate) => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MP + "face_landmarker.task", delegate },
    runningMode: "IMAGE",
    numFaces: 1,
    minFaceDetectionConfidence: 0.35,
    minFacePresenceConfidence: 0.35,
    minTrackingConfidence: 0.35,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
  try { animeLandmarker = await make("GPU"); } catch { animeLandmarker = await make("CPU"); }
  return animeLandmarker;
}

export function disposeAnimeLandmarker() {
  try { animeLandmarker?.close?.(); } catch { /* ignore */ }
  animeLandmarker = null;
}

function cropCanvas(source, sx, sy, sw, sh, outSize = 768) {
  const scale = Math.min(1, outSize / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sw * scale));
  c.height = Math.max(1, Math.round(sh * scale));
  c.getContext("2d", { willReadFrequently: true }).drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

/**
 * Multi-crop face detection fallback tuned for illustrated/semi-anime portraits.
 */
export function detectFaceMultiCrop(lm, image) {
  const w = image.width, h = image.height;
  const sq = Math.min(w, h);
  const crops = [
    [0, 0, w, h, "full"],
    [(w - sq) / 2, (h - sq) / 2, sq, sq, "center"],
    [(w - sq) / 2, 0, sq, Math.round(h * 0.65), "upper"],
  ];
  for (const [sx, sy, sw, sh, label] of crops) {
    const c = cropCanvas(image, sx, sy, sw, sh, 896);
    const res = lm.detect(c);
    if (res?.faceLandmarks?.[0]) {
      return { canvas: c, result: res, crop: label };
    }
  }
  return null;
}

function avgHex(ctx, cx, cy, r, w, h) {
  const x0 = Math.max(0, Math.floor(cx - r)), y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(w, Math.ceil(cx + r)), y1 = Math.min(h, Math.ceil(cy + r));
  const data = ctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++;
  }
  if (!n) return null;
  const h2 = (v) => Math.max(0, Math.min(255, Math.round(v / n))).toString(16).padStart(2, "0");
  return `#${h2(sr)}${h2(sg)}${h2(sb)}`;
}

/**
 * Sample palette (skin, iris, hair, outfit) and estimate semi-anime face morph deltas from a reference image.
 */
export async function analyzeReferenceImage(file) {
  const bitmap = await createImageBitmap(file);
  const full = cropCanvas(bitmap, 0, 0, bitmap.width, bitmap.height, 1024);
  const ctx = full.getContext("2d", { willReadFrequently: true });
  const W = full.width, H = full.height;

  // Sample outfit color from lower torso/bottom band regardless of face detection.
  const outfitColor = avgHex(ctx, W * 0.5, H * 0.8, Math.min(W, H) * 0.14, W, H);
  let skinHex = null, hairHex = null, irisHex = null;
  let face = {};
  let detected = false;

  try {
    const lm = await loadAnimeLandmarker();
    const hit = detectFaceMultiCrop(lm, full);
    if (hit) {
      detected = true;
      const c = hit.canvas;
      const cCtx = c.getContext("2d", { willReadFrequently: true });
      const raw = hit.result.faceLandmarks[0];
      const pt = (i) => [raw[i].x * c.width, raw[i].y * c.height];

      // Sample cheek skin, forehead-above hair, and right iris center.
      skinHex = avgHex(cCtx, pt(234)[0] * 0.35 + pt(1)[0] * 0.65, pt(234)[1] * 0.35 + pt(1)[1] * 0.65, 8, c.width, c.height);
      const top = pt(10), chin = pt(152), faceH = Math.hypot(top[0] - chin[0], top[1] - chin[1]);
      hairHex = avgHex(cCtx, top[0], Math.max(4, top[1] - faceH * 0.22), Math.max(6, faceH * 0.08), c.width, c.height);
      if (raw[468]) irisHex = avgHex(cCtx, pt(468)[0], pt(468)[1], Math.max(2, faceH * 0.02), c.width, c.height);

      // Map facial proportions onto semi-anime face morph sliders.
      const faceW = Math.hypot(pt(234)[0] - pt(454)[0], pt(234)[1] - pt(454)[1]) || 1;
      const eyeW = Math.hypot(pt(33)[0] - pt(133)[0], pt(33)[1] - pt(133)[1]);
      const eyeH = Math.hypot(pt(159)[0] - pt(145)[0], pt(159)[1] - pt(145)[1]);
      const noseW = Math.hypot(pt(129)[0] - pt(358)[0], pt(129)[1] - pt(358)[1]);
      const mouthW = Math.hypot(pt(61)[0] - pt(291)[0], pt(61)[1] - pt(291)[1]);
      const jawW = Math.hypot(pt(172)[0] - pt(397)[0], pt(172)[1] - pt(397)[1]);

      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      face = {
        eyeSize: clamp((eyeH / eyeW - 0.26) * 4.5 + 0.5, 0.2, 1.0),
        noseWidth: clamp((noseW / faceW - 0.25) * 3.0, -0.7, 0.5),
        noseSize: -0.35,
        mouthWidth: clamp((mouthW / faceW - 0.36) * 3.2, -0.6, 0.5),
        chinWidth: clamp((jawW / faceW - 0.78) * 3.5, -0.8, 0.4),
        lips: 0.42,
      };
    }
  } catch { /* fallback gracefully to color sampling only */ }

  // Estimate skin lightness 0 (light) -> 1 (dark)
  let tone = 0.14;
  if (skinHex) {
    const r = parseInt(skinHex.slice(1, 3), 16) / 255;
    const g = parseInt(skinHex.slice(3, 5), 16) / 255;
    const b = parseInt(skinHex.slice(5, 7), 16) / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    tone = Math.max(0, Math.min(1, (0.86 - lum) / 0.58));
  }

  return {
    previewUrl: full.toDataURL("image/jpeg", 0.85),
    detected,
    skinHex,
    tone: +tone.toFixed(2),
    hairHex,
    irisHex,
    outfitColor,
    face,
  };
}
