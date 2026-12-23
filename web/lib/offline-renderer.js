// Stage 2: Offline Frame-by-Frame Ultra Video Baker.
// Renders recorded mocap frames at full 4K-Shadow + GTAO + Bloom + SMAA + Spring Physics quality
// using WebCodecs VideoEncoder + bundled mp4-muxer.mjs, outputting an H.264 MP4 binary buffer.
import { Muxer, ArrayBufferTarget } from "../vendor/mp4-muxer/mp4-muxer.mjs";

export async function bakeMocapToMp4({
  take,
  width = 1080,
  height = 1920,
  fps = 30,
  renderFrame,
  onProgress,
}) {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    throw new Error("WebCodecs VideoEncoder is not supported on this browser/WebView.");
  }
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width, height },
    fastStart: "in-memory",
  });

  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { throw err; },
  });

  encoder.configure({
    codec: "avc1.420028",
    width,
    height,
    bitrate: 8_000_000,
    framerate: fps,
  });

  const srcFrames = take.frames;
  if (!srcFrames?.length) throw new Error("No motion capture frames recorded.");
  const totalOut = Math.max(1, Math.round(take.duration * fps));

  const offscreen = document.createElement("canvas");
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext("2d");

  for (let i = 0; i < totalOut; i++) {
    const t = i / fps;
    // Find nearest recorded sample.
    let s = srcFrames[srcFrames.length - 1];
    for (let j = 0; j < srcFrames.length; j++) {
      if (srcFrames[j].t >= t) { s = srcFrames[j]; break; }
    }
    renderFrame(s, ctx, width, height, 1 / fps);
    const vf = new VideoFrame(offscreen, { timestamp: Math.round((i / fps) * 1_000_000) });
    encoder.encode(vf, { keyFrame: i % fps === 0 });
    vf.close();
    onProgress?.(i + 1, totalOut);
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  await encoder.flush();
  muxer.finalize();
  return target.buffer;
}
