#!/usr/bin/env node
/**
 * Offline glTF 2.0 (.glb) Studio Asset Compiler
 *
 * Compiles the bundled CC0 MakeHuman/MPFB2 source topology + macro/modifier/expression
 * datasets ONCE offline into clean, self-contained binary glTF 2.0 (.glb) files:
 *   - web/assets/bases/female_base.glb  (Loop-subdivided smooth body + eyes + cornea + lashes + teeth + tongue + 59 bones + 34 sparse morph targets)
 *   - web/assets/bases/male_base.glb    (Loop-subdivided smooth athletic male base + same skeleton & morph targets)
 *   - web/assets/bases/manifest.json    (Base metadata, bone names, humanoid map, morph target list)
 *   - web/assets/hair/*.glb             (6 curated CC0 hairstyles bound to head with soft tip sway weights)
 *   - web/assets/eyebrows/*.glb         (4 curated eyebrow styles bound to head)
 *   - web/assets/wardrobe/*.glb         (16+ high-detail skinned garments sharing exact 59-bone skeleton & ALL 11 body morph targets)
 *   - web/assets/wardrobe/manifest.json (Wardrobe catalog metadata)
 *
 * Zero runtime MakeHuman .binz / .mhclo loaders are required after running this script.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "web", "assets");
const OUT_BASES = path.join(ASSETS, "bases");
const OUT_HAIR = path.join(ASSETS, "hair");
const OUT_BROWS = path.join(ASSETS, "eyebrows");
const OUT_WARDROBE = path.join(ASSETS, "wardrobe");

for (const d of [OUT_BASES, OUT_HAIR, OUT_BROWS, OUT_WARDROBE]) {
  fs.mkdirSync(d, { recursive: true });
}

// ============================================================================
// 1. Minimal Math Utilities (vec3, mat4, quat)
// ============================================================================
const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const v3Add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const v3Sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const v3Scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const v3Dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const v3Cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const v3Len = (a) => Math.hypot(a[0], a[1], a[2]);
const v3Norm = (a) => {
  const l = v3Len(a);
  return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};
const gauss = (d2, r) => Math.exp(-d2 / (r * r));

function mat4Identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}
function mat4Translate(x, y, z) {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}
function mat4FromQuat(q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return new Float32Array([
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1,
  ]);
}
function quatFromUnitVectors(from, to) {
  const f = v3Norm(from), t = v3Norm(to);
  let r = v3Dot(f, t) + 1;
  let x, y, z, w;
  if (r < 1e-6) {
    r = 0;
    if (Math.abs(f[0]) > Math.abs(f[2])) { x = -f[1]; y = f[0]; z = 0; w = r; }
    else { x = 0; y = -f[2]; z = f[1]; w = r; }
  } else {
    const c = v3Cross(f, t);
    x = c[0]; y = c[1]; z = c[2]; w = r;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}
function transformPoint(m, p) {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}
function transformDir(m, d) {
  const [x, y, z] = d;
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
}

// ============================================================================
// 2. Binary CC0 Source Reader (runs offline only!)
// ============================================================================
const TYPED = { f: Float32Array, I: Uint32Array, h: Int16Array, H: Uint16Array };
const readJSON = (rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
const readBinz = (rel) => {
  const actual = rel.endsWith(".bin") ? rel + "z" : rel;
  const gz = fs.readFileSync(path.join(ASSETS, actual));
  const raw = zlib.gunzipSync(gz);
  const copy = Buffer.from(raw);
  return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
};
const view = (ab, [off, count, kind]) => new TYPED[kind](ab, off, count);

function unplane(ab, layout) {
  for (const [off, count, , flag] of Object.values(layout)) {
    if (flag !== "planes" && flag !== "xyz") continue;
    const u8 = new Uint8Array(ab, off, count * 2);
    const copy = u8.slice();
    if (flag === "planes") {
      for (let i = 0; i < count; i++) {
        u8[i * 2] = copy[i];
        u8[i * 2 + 1] = copy[count + i];
      }
    } else {
      const n = count / 3;
      for (let k = 0; k < 3; k++) {
        for (let i = 0; i < n; i++) {
          const from = k * n + i;
          const to = (i * 3 + k) * 2;
          u8[to] = copy[from];
          u8[to + 1] = copy[count + from];
        }
      }
    }
  }
}

function sparseTarget(ab, layout, name) {
  const gaps = view(ab, layout[name + ":g"]);
  const idx = new Uint32Array(gaps.length);
  for (let i = 0, v = -1; i < gaps.length; i++) idx[i] = (v += gaps[i]);
  return { idx, d: view(ab, layout[name + ":d"]) };
}

function loadSourceDataset() {
  const baseInfo = readJSON("base.json");
  const baseBin = readBinz("base.binz");
  const macroInfo = readJSON("macros.json");
  const macroBin = readBinz("macros.binz");
  const macroMoreBin = readBinz(macroInfo.more.file);
  const modInfo = readJSON("modifiers.json");
  const modBin = readBinz("modifiers.binz");
  const faceInfo = readJSON("faces.json");
  const faceBin = readBinz("faces.binz");
  const rig = readJSON("rig.json");
  const skinBin = readBinz("skin.binz");

  unplane(baseBin, baseInfo.layout);
  unplane(macroBin, macroInfo.layout);
  unplane(macroMoreBin, macroInfo.more.layout);
  unplane(modBin, modInfo.layout);
  unplane(faceBin, faceInfo.layout);
  unplane(skinBin, rig.layout);

  const targets = {};
  for (const name of Object.keys(macroInfo.targets)) {
    if (macroInfo.layout[name + ":g"]) targets[name] = sparseTarget(macroBin, macroInfo.layout, name);
  }
  for (const name of Object.keys(macroInfo.targets)) {
    if (macroInfo.more.layout[name + ":g"]) targets[name] = sparseTarget(macroMoreBin, macroInfo.more.layout, name);
  }
  for (const name of Object.keys(modInfo.targets)) {
    targets[name] = sparseTarget(modBin, modInfo.layout, name);
  }

  const N = baseInfo.vertexCount;
  const units = baseInfo.unitsPerMeter; // 10 (decimeters)
  const faceShapes = {};
  for (const name of Object.keys(faceInfo.targets)) {
    const { idx, d } = sparseTarget(faceBin, faceInfo.layout, name);
    const dense = new Float32Array(N * 3);
    const s = faceInfo.quant / units;
    for (let i = 0; i < idx.length; i++) {
      for (let k = 0; k < 3; k++) dense[idx[i] * 3 + k] = d[i * 3 + k] * s;
    }
    faceShapes[name] = dense;
  }

  return {
    N, units, rig, targets,
    macro: macroInfo.macro, quant: macroInfo.quant,
    modifiers: modInfo.modifiers,
    expressions: faceInfo.expressions,
    faceShapes,
    rest: view(baseBin, baseInfo.layout.positions),
    source: view(baseBin, baseInfo.layout.source),
    uv: view(baseBin, baseInfo.layout.uv),
    indices: view(baseBin, baseInfo.layout.indices),
    joints: view(skinBin, rig.layout.joints),
    weights: view(skinBin, rig.layout.weights),
  };
}

function macroComponents(ds, name, value) {
  const parts = ds.macro.macrotargets[name].parts;
  const out = [];
  for (const p of parts) {
    if (value > p.lowest && value < p.highest) {
      const pct = (value - p.lowest) / (p.highest - p.lowest);
      if (p.low) out.push([p.low, 1 - pct]);
      if (p.high) out.push([p.high, pct]);
    }
  }
  return out;
}

function evalMacros(ds, body, face = {}) {
  const out = new Float32Array(ds.rest);
  const c = Object.fromEntries(["gender", "age", "muscle", "weight"].map((k) => [k, macroComponents(ds, k, body[k])]));
  const raceSum = Object.values(body.race).reduce((a, b) => a + b, 0) || 1;
  const stack = [];
  for (const [r, rw] of Object.entries(body.race)) {
    if (rw / raceSum <= 1e-4) continue;
    for (const [a, aw] of c.age) {
      for (const [g, gw] of c.gender) {
        stack.push([`${r}-${g}-${a}`, (rw / raceSum) * gw * aw]);
      }
    }
  }
  for (const [g, gw] of c.gender) {
    for (const [a, aw] of c.age) {
      for (const [mu, mw] of c.muscle) {
        for (const [we, ww] of c.weight) {
          stack.push([`universal-${g}-${a}-${mu}-${we}`, gw * aw * mw * ww]);
        }
      }
    }
  }
  for (const m of ds.modifiers) {
    const val = face[m.id] ?? 0;
    if (Math.abs(val) <= 1e-3) continue;
    for (const t of (val < 0 ? m.decr : m.incr) ?? []) {
      stack.push([t, Math.abs(val)]);
    }
  }
  for (const [name, w] of stack) {
    const t = ds.targets[name];
    if (!t || Math.abs(w) < 0.005) continue;
    const s = w * ds.quant;
    for (let i = 0; i < t.idx.length; i++) {
      const v = t.idx[i] * 3;
      out[v] += t.d[i * 3] * s;
      out[v + 1] += t.d[i * 3 + 1] * s;
      out[v + 2] += t.d[i * 3 + 2] * s;
    }
  }
  // Convert decimeters -> meters
  for (let i = 0; i < out.length; i++) out[i] /= ds.units;
  return out;
}

function loadSourceItem(id) {
  const info = readJSON(`items/${id}.json`);
  const ab = readBinz(`items/${id}.binz`);
  unplane(ab, info.layout);
  const L = info.layout;
  return {
    id, info,
    source: view(ab, L.source),
    uv: view(ab, L.uv),
    indices: view(ab, L.indices),
    refs: view(ab, L.refs),
    weights: view(ab, L.weights),
    offsets: view(ab, L.offsets),
  };
}

function fitSourceItemToMeters(item, bodyMeters, baseUnits = 10) {
  const sc = item.info.scale;
  const axisScale = (axis, k) => {
    if (!sc[axis]) return 1;
    const [a, b, restDist] = sc[axis];
    return Math.abs(bodyMeters[a * 3 + k] - bodyMeters[b * 3 + k]) / (restDist / baseUnits);
  };
  const s = [axisScale("x", 0), axisScale("y", 1), axisScale("z", 2)];
  const n = item.info.vertexCount;
  const out = new Float32Array(n * 3);
  const { refs, weights: w, offsets: o } = item;
  for (let i = 0; i < n; i++) {
    const r0 = refs[i * 3] * 3, r1 = refs[i * 3 + 1] * 3, r2 = refs[i * 3 + 2] * 3;
    const w0 = w[i * 3], w1 = w[i * 3 + 1], w2 = w[i * 3 + 2];
    for (let k = 0; k < 3; k++) {
      out[i * 3 + k] =
        w0 * bodyMeters[r0 + k] +
        w1 * bodyMeters[r1 + k] +
        w2 * bodyMeters[r2 + k] +
        (o[i * 3 + k] / baseUnits) * s[k];
    }
  }
  return out;
}

function itemSkinFromBase(baseJoints, baseWeights, refs, refWeights) {
  const n = refs.length / 3;
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const acc = new Map();
    for (let r = 0; r < 3; r++) {
      const rw = refWeights[v * 3 + r];
      if (!rw) continue;
      const b = refs[v * 3 + r];
      for (let k = 0; k < 4; k++) {
        const bw = baseWeights[b * 4 + k];
        if (!bw) continue;
        const j = baseJoints[b * 4 + k];
        acc.set(j, (acc.get(j) ?? 0) + bw * rw);
      }
    }
    const top = [...acc].filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([j, w], k) => {
      joints[v * 4 + k] = j;
      weights[v * 4 + k] = w / total;
    });
    if (!top.length) weights[v * 4] = 1;
  }
  return { joints, weights };
}

// ============================================================================
// 3. Topology Smoothing (Taubin) + Real 1->4 Loop Smooth Subdivision
// ============================================================================
function buildSourceAdjacency(N, source, indices) {
  const adj = Array.from({ length: N }, () => new Set());
  for (let t = 0; t < indices.length; t += 3) {
    const a = source[indices[t]];
    const b = source[indices[t + 1]];
    const c = source[indices[t + 2]];
    if (a !== b) { adj[a].add(b); adj[b].add(a); }
    if (b !== c) { adj[b].add(c); adj[c].add(b); }
    if (c !== a) { adj[c].add(a); adj[a].add(c); }
  }
  return adj.map((s) => Uint32Array.from(s));
}

function taubinSmooth(pos, adj, iterations = 3, lambda = 0.42, mu = -0.44, weightFn = null) {
  const N = pos.length / 3;
  const tmp = new Float32Array(pos.length);
  const step = (factor) => {
    for (let i = 0; i < N; i++) {
      const nb = adj[i];
      if (!nb.length) {
        tmp[i * 3] = pos[i * 3];
        tmp[i * 3 + 1] = pos[i * 3 + 1];
        tmp[i * 3 + 2] = pos[i * 3 + 2];
        continue;
      }
      const w = weightFn ? weightFn(i, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) : 1.0;
      const f = factor * w;
      let mx = 0, my = 0, mz = 0;
      for (let j = 0; j < nb.length; j++) {
        const k = nb[j] * 3;
        mx += pos[k]; my += pos[k + 1]; mz += pos[k + 2];
      }
      const inv = 1 / nb.length;
      mx *= inv; my *= inv; mz *= inv;
      tmp[i * 3] = pos[i * 3] + f * (mx - pos[i * 3]);
      tmp[i * 3 + 1] = pos[i * 3 + 1] + f * (my - pos[i * 3 + 1]);
      tmp[i * 3 + 2] = pos[i * 3 + 2] + f * (mz - pos[i * 3 + 2]);
    }
    pos.set(tmp);
  };
  for (let it = 0; it < iterations; it++) {
    step(lambda);
    step(mu);
  }
}

function smoothDeltaField(delta, adj, iterations = 2, alpha = 0.45) {
  const N = delta.length / 3;
  const tmp = new Float32Array(delta.length);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < N; i++) {
      const nb = adj[i];
      if (!nb.length) {
        tmp[i * 3] = delta[i * 3];
        tmp[i * 3 + 1] = delta[i * 3 + 1];
        tmp[i * 3 + 2] = delta[i * 3 + 2];
        continue;
      }
      let mx = 0, my = 0, mz = 0;
      for (let j = 0; j < nb.length; j++) {
        const k = nb[j] * 3;
        mx += delta[k]; my += delta[k + 1]; mz += delta[k + 2];
      }
      const inv = 1 / nb.length;
      tmp[i * 3] = delta[i * 3] + alpha * (mx * inv - delta[i * 3]);
      tmp[i * 3 + 1] = delta[i * 3 + 1] + alpha * (my * inv - delta[i * 3 + 1]);
      tmp[i * 3 + 2] = delta[i * 3 + 2] + alpha * (mz * inv - delta[i * 3 + 2]);
    }
    delta.set(tmp);
  }
}

/**
 * Real 1->4 Loop Subdivision on welded source topology, preserving UV seams watertight.
 * Returns { positions, uv, indices, skinIndex, skinWeight, sourceMap, srcCount, subAdj, applySubdivisionToField }.
 */
function buildLoopSubdivision(sourcePos, sourceIdx, renderSource, renderUv, baseJoints, baseWeights, srcN) {
  const origRenderV = renderSource.length;
  const origTriCount = sourceIdx.length / 3;

  // Build source-edge opposite-vertex table for true Loop edge mask: 3/8(a+b) + 1/8(c+d)
  const srcEdgeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const srcEdgeOpp = new Map();
  const srcAdj = Array.from({ length: srcN }, () => new Set());
  for (let t = 0; t < origTriCount; t++) {
    const a = renderSource[sourceIdx[t * 3]];
    const b = renderSource[sourceIdx[t * 3 + 1]];
    const c = renderSource[sourceIdx[t * 3 + 2]];
    srcAdj[a].add(b); srcAdj[a].add(c);
    srcAdj[b].add(a); srcAdj[b].add(c);
    srcAdj[c].add(a); srcAdj[c].add(b);
    for (const [u, v, opp] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const k = srcEdgeKey(u, v);
      let arr = srcEdgeOpp.get(k);
      if (!arr) { arr = []; srcEdgeOpp.set(k, arr); }
      if (arr.length < 2) arr.push(opp);
    }
  }
  const srcAdjArr = srcAdj.map((s) => Uint32Array.from(s));

  // Build render-edge split vertices (keeps UVs watertight across seams!)
  const renderEdgeMap = new Map();
  const eSA = [], eSB = [], eSC = [], eSD = [];
  const eUA = [], eUB = [];
  const getEdgeVert = (r0, r1) => {
    const a = r0 < r1 ? r0 : r1;
    const b = r0 < r1 ? r1 : r0;
    const k = a * 65536 + b;
    let id = renderEdgeMap.get(k);
    if (id !== undefined) return id;
    id = origRenderV + eSA.length;
    renderEdgeMap.set(k, id);
    const sa = renderSource[a], sb = renderSource[b];
    const opp = srcEdgeOpp.get(srcEdgeKey(sa, sb)) || [];
    eSA.push(sa); eSB.push(sb);
    eSC.push(opp.length === 2 ? opp[0] : -1);
    eSD.push(opp.length === 2 ? opp[1] : -1);
    eUA.push(a); eUB.push(b);
    return id;
  };

  const subIndices = new Uint32Array(origTriCount * 12);
  for (let t = 0; t < origTriCount; t++) {
    const i0 = sourceIdx[t * 3], i1 = sourceIdx[t * 3 + 1], i2 = sourceIdx[t * 3 + 2];
    const m01 = getEdgeVert(i0, i1);
    const m12 = getEdgeVert(i1, i2);
    const m20 = getEdgeVert(i2, i0);
    const o = t * 12;
    subIndices[o] = i0;     subIndices[o + 1] = m01;  subIndices[o + 2] = m20;
    subIndices[o + 3] = i1; subIndices[o + 4] = m12;  subIndices[o + 5] = m01;
    subIndices[o + 6] = i2; subIndices[o + 7] = m20;  subIndices[o + 8] = m12;
    subIndices[o + 9] = m01; subIndices[o + 10] = m12; subIndices[o + 11] = m20;
  }

  const edgeCount = eSA.length;
  const vertCount = origRenderV + edgeCount;

  // Map welded source vertex IDs for seamless normal calculation
  const subSourceId = new Uint32Array(vertCount);
  const srcEdgeIdMap = new Map();
  let nextSrcId = srcN;
  for (let r = 0; r < origRenderV; r++) subSourceId[r] = renderSource[r];
  for (let e = 0; e < edgeCount; e++) {
    const ek = srcEdgeKey(eSA[e], eSB[e]);
    let sid = srcEdgeIdMap.get(ek);
    if (sid === undefined) { sid = nextSrcId++; srcEdgeIdMap.set(ek, sid); }
    subSourceId[origRenderV + e] = sid;
  }

  // Loop subdivide helper for positions (smooth)
  const loopEvalPos = (srcPos) => {
    const out = new Float32Array(vertCount * 3);
    // Even vertices (Loop stencil with mild beta to retain delicate lips/eyelids!)
    const even = new Float32Array(srcN * 3);
    for (let i = 0; i < srcN; i++) {
      const nb = srcAdjArr[i];
      const n = nb.length;
      if (n < 3) {
        even[i * 3] = srcPos[i * 3]; even[i * 3 + 1] = srcPos[i * 3 + 1]; even[i * 3 + 2] = srcPos[i * 3 + 2];
        continue;
      }
      // Subtle Loop beta (0.65x standard) keeps facial eyelids/lips crisp while rounding body silhouettes smoothly
      const stdBeta = n === 3 ? 3 / 16 : (1 / n) * (0.625 - Math.pow(0.375 + 0.25 * Math.cos((2 * Math.PI) / n), 2));
      const beta = stdBeta * 0.65;
      const centerW = 1 - n * beta;
      let sx = 0, sy = 0, sz = 0;
      for (let j = 0; j < n; j++) {
        const k = nb[j] * 3;
        sx += srcPos[k]; sy += srcPos[k + 1]; sz += srcPos[k + 2];
      }
      even[i * 3] = centerW * srcPos[i * 3] + beta * sx;
      even[i * 3 + 1] = centerW * srcPos[i * 3 + 1] + beta * sy;
      even[i * 3 + 2] = centerW * srcPos[i * 3 + 2] + beta * sz;
    }
    for (let r = 0; r < origRenderV; r++) {
      const s = renderSource[r] * 3;
      out[r * 3] = even[s]; out[r * 3 + 1] = even[s + 1]; out[r * 3 + 2] = even[s + 2];
    }
    // Odd edge vertices: 3/8(a+b) + 1/8(c+d)
    for (let e = 0; e < edgeCount; e++) {
      const d = (origRenderV + e) * 3;
      const a = eSA[e] * 3, b = eSB[e] * 3;
      const c = eSC[e], dd = eSD[e];
      if (c >= 0 && dd >= 0) {
        const c3 = c * 3, d3 = dd * 3;
        for (let k = 0; k < 3; k++) {
          out[d + k] = 0.375 * (srcPos[a + k] + srcPos[b + k]) + 0.125 * (srcPos[c3 + k] + srcPos[d3 + k]);
        }
      } else {
        for (let k = 0; k < 3; k++) out[d + k] = 0.5 * (srcPos[a + k] + srcPos[b + k]);
      }
    }
    return out;
  };

  // Interpolated delta field (linear midpoint so morphs match subdivided base seamlessly)
  const evalLinearField = (srcField) => {
    const out = new Float32Array(vertCount * 3);
    for (let r = 0; r < origRenderV; r++) {
      const s = renderSource[r] * 3;
      out[r * 3] = srcField[s]; out[r * 3 + 1] = srcField[s + 1]; out[r * 3 + 2] = srcField[s + 2];
    }
    for (let e = 0; e < edgeCount; e++) {
      const d = (origRenderV + e) * 3;
      const a = eSA[e] * 3, b = eSB[e] * 3;
      out[d] = 0.5 * (srcField[a] + srcField[b]);
      out[d + 1] = 0.5 * (srcField[a + 1] + srcField[b + 1]);
      out[d + 2] = 0.5 * (srcField[a + 2] + srcField[b + 2]);
    }
    return out;
  };

  // Interpolated UVs
  const subUv = new Float32Array(vertCount * 2);
  subUv.set(renderUv);
  for (let e = 0; e < edgeCount; e++) {
    const d = (origRenderV + e) * 2;
    const a = eUA[e] * 2, b = eUB[e] * 2;
    subUv[d] = 0.5 * (renderUv[a] + renderUv[b]);
    subUv[d + 1] = 0.5 * (renderUv[a + 1] + renderUv[b + 1]);
  }

  // Interpolated skin weights (top 4 normalized)
  const skinIndex = new Uint16Array(vertCount * 4);
  const skinWeight = new Float32Array(vertCount * 4);
  for (let r = 0; r < origRenderV; r++) {
    const s = renderSource[r] * 4, d = r * 4;
    for (let k = 0; k < 4; k++) { skinIndex[d + k] = baseJoints[s + k]; skinWeight[d + k] = baseWeights[s + k]; }
  }
  for (let e = 0; e < edgeCount; e++) {
    const acc = new Map();
    const s0 = eSA[e] * 4, s1 = eSB[e] * 4;
    for (let k = 0; k < 4; k++) {
      const w0 = baseWeights[s0 + k] * 0.5;
      if (w0 > 1e-4) acc.set(baseJoints[s0 + k], (acc.get(baseJoints[s0 + k]) ?? 0) + w0);
      const w1 = baseWeights[s1 + k] * 0.5;
      if (w1 > 1e-4) acc.set(baseJoints[s1 + k], (acc.get(baseJoints[s1 + k]) ?? 0) + w1);
    }
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    const d = (origRenderV + e) * 4;
    top.forEach(([j, w], k) => { skinIndex[d + k] = j; skinWeight[d + k] = w / total; });
    if (!top.length) skinWeight[d] = 1;
  }

  const positions = loopEvalPos(sourcePos);

  return {
    positions,
    uv: subUv,
    indices: subIndices,
    skinIndex,
    skinWeight,
    subSourceId,
    uniqueSrcCount: nextSrcId,
    vertCount,
    srcAdjArr,
    evalLinearField,
  };
}

function computeSmoothNormals(positions, indices, sourceId, uniqueSrcCount) {
  const acc = new Float32Array(uniqueSrcCount * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3] - ax, by = positions[i1 * 3 + 1] - ay, bz = positions[i1 * 3 + 2] - az;
    const cx = positions[i2 * 3] - ax, cy = positions[i2 * 3 + 1] - ay, cz = positions[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    for (const rv of [i0, i1, i2]) {
      const s = sourceId[rv] * 3;
      acc[s] += nx; acc[s + 1] += ny; acc[s + 2] += nz;
    }
  }
  const out = new Float32Array(positions.length);
  for (let r = 0; r < positions.length / 3; r++) {
    const s = sourceId[r] * 3;
    const l = Math.hypot(acc[s], acc[s + 1], acc[s + 2]);
    if (l > 1e-8) { out[r * 3] = acc[s] / l; out[r * 3 + 1] = acc[s + 1] / l; out[r * 3 + 2] = acc[s + 2] / l; }
    else { out[r * 3] = 0; out[r * 3 + 1] = 1; out[r * 3 + 2] = 0; }
  }
  return out;
}

function computeSimpleNormals(positions, indices) {
  const out = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3] - ax, by = positions[i1 * 3 + 1] - ay, bz = positions[i1 * 3 + 2] - az;
    const cx = positions[i2 * 3] - ax, cy = positions[i2 * 3 + 1] - ay, cz = positions[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    for (const rv of [i0, i1, i2]) {
      out[rv * 3] += nx; out[rv * 3 + 1] += ny; out[rv * 3 + 2] += nz;
    }
  }
  for (let r = 0; r < out.length; r += 3) {
    const l = Math.hypot(out[r], out[r + 1], out[r + 2]);
    if (l > 1e-8) { out[r] /= l; out[r + 1] /= l; out[r + 2] /= l; }
    else { out[r + 1] = 1; }
  }
  return out;
}

// ============================================================================
// 4. Skeleton Building (+ 4 Soft-Body Physics Bones!) & T-Pose Baking
// ============================================================================
function cubePoint(rig, pos, end) {
  const list = end.cube ? rig.cubes[end.cube] : end.mean;
  let x = 0, y = 0, z = 0;
  for (const i of list) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; }
  const inv = 1 / list.length;
  return [x * inv, y * inv, z * inv];
}

function buildSkeletonAndTPose(ds, srcPosMeters) {
  const rig = ds.rig;
  const heads = rig.bones.map((b) => cubePoint(rig, srcPosMeters, b.head));
  const tails = rig.bones.map((b) => cubePoint(rig, srcPosMeters, b.tail));
  const idx = Object.fromEntries(rig.bones.map((b, i) => [b.name, i]));

  // Build world transform matrices turning MakeHuman A-pose into standard VRM T-pose
  const mats = rig.bones.map(() => mat4Identity());
  for (const [side, sign] of [["l", 1], ["r", -1]]) {
    for (const part of ["upperarm", "lowerarm", "hand"]) {
      const bi = idx[`${part}_${side}`];
      const h = transformPoint(mats[bi], heads[bi]);
      const t = transformPoint(mats[bi], tails[bi]);
      const q = quatFromUnitVectors(v3Sub(t, h), [sign, 0, 0]);
      const turn = mat4Mul(
        mat4Mul(mat4Translate(h[0], h[1], h[2]), mat4FromQuat(q)),
        mat4Translate(-h[0], -h[1], -h[2])
      );
      const moved = rig.bones.map(() => false);
      rig.bones.forEach((b, j) => {
        moved[j] = j === bi || (b.parent >= 0 && moved[b.parent]);
      });
      moved.forEach((m, j) => { if (m) mats[j] = mat4Mul(turn, mats[j]); });
    }
  }

  const tHeads = heads.map((h, i) => transformPoint(mats[i], h));
  const tTails = tails.map((t, i) => transformPoint(mats[i], t));

  // Skin srcPosMeters into T-pose
  const srcTPose = new Float32Array(srcPosMeters.length);
  for (let v = 0; v < ds.N; v++) {
    const x = srcPosMeters[v * 3], y = srcPosMeters[v * 3 + 1], z = srcPosMeters[v * 3 + 2];
    let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 4; k++) {
      const w = ds.weights[v * 4 + k];
      if (!w) continue;
      const m = mats[ds.joints[v * 4 + k]];
      ox += w * (m[0] * x + m[4] * y + m[8] * z + m[12]);
      oy += w * (m[1] * x + m[5] * y + m[9] * z + m[13]);
      oz += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
    }
    srcTPose[v * 3] = ox; srcTPose[v * 3 + 1] = oy; srcTPose[v * 3 + 2] = oz;
  }

  // Ground align so feet rest at y = 0.0
  let minY = 1e9;
  for (let v = 0; v < ds.N; v++) if (srcTPose[v * 3 + 1] < minY) minY = srcTPose[v * 3 + 1];
  const groundShift = -minY;
  for (let v = 0; v < ds.N; v++) srcTPose[v * 3 + 1] += groundShift;
  for (const p of tHeads) p[1] += groundShift;
  for (const p of tTails) p[1] += groundShift;

  // Locate bust & glute landmarks from grounded T-pose mesh
  // NOTE: MakeHuman rig numbers spine_01 at the UPPER CHEST (~1.16m) and spine_03/04 near WAIST (~0.92m)!
  const chestY = Math.max(tHeads[idx.spine_01][1], tHeads[idx.spine_03][1]);
  const pelvisY = tHeads[idx.pelvis][1];
  const findPeak = (side, yLo, yHi, front) => {
    let bestZ = front ? -1e9 : 1e9;
    let sum = [0, 0, 0], cnt = 0;
    for (let v = 0; v < ds.N; v++) {
      const x = srcTPose[v * 3], y = srcTPose[v * 3 + 1], z = srcTPose[v * 3 + 2];
      if (y < yLo || y > yHi) continue;
      if (side * x < 0.035 || side * x > 0.145) continue;
      if ((front && z > bestZ) || (!front && z < bestZ)) bestZ = z;
    }
    for (let v = 0; v < ds.N; v++) {
      const x = srcTPose[v * 3], y = srcTPose[v * 3 + 1], z = srcTPose[v * 3 + 2];
      if (y < yLo || y > yHi) continue;
      if (side * x < 0.035 || side * x > 0.145) continue;
      if (Math.abs(z - bestZ) < 0.025) {
        sum[0] += x; sum[1] += y; sum[2] += z; cnt++;
      }
    }
    return cnt ? v3Scale(sum, 1 / cnt) : [side * 0.08, (yLo + yHi) * 0.5, front ? 0.10 : -0.10];
  };

  // Search true upper-chest band (~70% to ~79% of total height)
  let maxY = 0;
  for (let v = 0; v < ds.N; v++) if (srcTPose[v * 3 + 1] > maxY) maxY = srcTPose[v * 3 + 1];
  const bustBandLo = maxY * 0.67;
  const bustBandHi = maxY * 0.77;
  const bustL = findPeak(1, bustBandLo, bustBandHi, true);
  const bustR = findPeak(-1, bustBandLo, bustBandHi, true);
  const bustLRoot = [bustL[0] * 0.92, bustL[1] + 0.015, bustL[2] - 0.055];
  const bustRRoot = [bustR[0] * 0.92, bustR[1] + 0.015, bustR[2] - 0.055];
  const gluteL = findPeak(1, pelvisY - 0.10, pelvisY + 0.04, false);
  const gluteR = findPeak(-1, pelvisY - 0.10, pelvisY + 0.04, false);
  const gluteLRoot = [gluteL[0] * 0.92, gluteL[1] + 0.01, gluteL[2] + 0.055];
  const gluteRRoot = [gluteR[0] * 0.92, gluteR[1] + 0.01, gluteR[2] + 0.055];

  const bones = rig.bones.map((b, i) => ({
    name: b.name,
    parent: b.parent,
    worldPos: tHeads[i],
  }));
  // Append 4 dedicated soft-body physics bones
  bones.push(
    { name: "bust_l", parent: idx.spine_01, worldPos: bustLRoot },
    { name: "bust_r", parent: idx.spine_01, worldPos: bustRRoot },
    { name: "glute_l", parent: idx.pelvis, worldPos: gluteLRoot },
    { name: "glute_r", parent: idx.pelvis, worldPos: gluteRRoot }
  );

  // Add subtle soft-body weights to chest & glute vertices (on top of spine_03 / pelvis!)
  const addSoftWeights = (skinIndex, skinWeight, positions, isFemale) => {
    const nV = positions.length / 3;
    const bStrength = isFemale ? 0.62 : 0.22;
    const gStrength = isFemale ? 0.50 : 0.25;
    for (let v = 0; v < nV; v++) {
      const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
      let targetBone = -1, bw = 0;
      if (z > bustLRoot[2] - 0.01 && Math.abs(y - bustL[1]) < 0.11) {
        const dL = v3Len([x - bustL[0], (y - bustL[1]) * 1.15, (z - bustL[2]) * 0.9]);
        const dR = v3Len([x - bustR[0], (y - bustR[1]) * 1.15, (z - bustR[2]) * 0.9]);
        const d = Math.min(dL, dR);
        if (d < 0.105) {
          targetBone = dL <= dR ? 55 : 56;
          bw = bStrength * smoothstep(0.105, 0.025, d) * smoothstep(bustLRoot[2] - 0.01, bustLRoot[2] + 0.04, z);
        }
      }
      if (z < gluteLRoot[2] + 0.01 && Math.abs(y - gluteL[1]) < 0.12) {
        const dL = v3Len([x - gluteL[0], (y - gluteL[1]) * 1.1, (z - gluteL[2]) * 0.9]);
        const dR = v3Len([x - gluteR[0], (y - gluteR[1]) * 1.1, (z - gluteR[2]) * 0.9]);
        const d = Math.min(dL, dR);
        if (d < 0.115) {
          const gw = gStrength * smoothstep(0.115, 0.028, d) * smoothstep(gluteLRoot[2] + 0.01, gluteLRoot[2] - 0.04, z);
          if (gw > bw) { targetBone = dL <= dR ? 57 : 58; bw = gw; }
        }
      }
      if (targetBone >= 0 && bw > 0.01) {
        const o = v * 4;
        const acc = new Map();
        const rem = 1 - bw;
        for (let k = 0; k < 4; k++) {
          const w = skinWeight[o + k] * rem;
          if (w > 1e-4) acc.set(skinIndex[o + k], (acc.get(skinIndex[o + k]) ?? 0) + w);
        }
        acc.set(targetBone, (acc.get(targetBone) ?? 0) + bw);
        const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
        for (let k = 0; k < 4; k++) {
          if (k < top.length) { skinIndex[o + k] = top[k][0]; skinWeight[o + k] = top[k][1] / sum; }
          else { skinIndex[o + k] = 0; skinWeight[o + k] = 0; }
        }
      }
    }
  };

  return {
    bones, idx, mats, groundShift,
    srcTPose,
    landmarks: {
      bustL, bustR, bustLRoot, bustRRoot,
      gluteL, gluteR, gluteLRoot, gluteRRoot,
      eyeL: tHeads[idx.eye_l], eyeR: tHeads[idx.eye_r],
      head: tHeads[idx.head], neck: tHeads[idx.neck_01],
      pelvis: tHeads[idx.pelvis], spine01: tHeads[idx.spine_01],
      spine02: tHeads[idx.spine_02], spine03: tHeads[idx.spine_03],
      shoulderL: tHeads[idx.upperarm_l], shoulderR: tHeads[idx.upperarm_r],
      kneeL: tHeads[idx.calf_l], ankleL: tHeads[idx.foot_l],
      ballL: tHeads[idx.ball_l], footR: tHeads[idx.foot_r],
    },
    addSoftWeights,
  };
}

// ============================================================================
// 5. Calibrated Smooth Morph Targets (ZERO creases, ZERO detached primitives!)
// ============================================================================
function buildBodyAndFaceMorphs(ds, skel, adj, isFemale) {
  const N = ds.N;
  const pos = skel.srcTPose;
  const { bustL, bustR, gluteL, gluteR, eyeL, eyeR, head, neck, pelvis, spine01, spine02, spine03 } = skel.landmarks;
  const morphs = {};
  const empty = () => new Float32Array(N * 3);

  // Transform a raw MakeHuman modifier delta from rest-space into grounded T-pose space
  const evalModDelta = (modMap) => {
    const out = empty();
    for (const [id, w] of Object.entries(modMap)) {
      const m = ds.modifiers.find((x) => x.id === id);
      if (!m) continue;
      for (const tName of (w < 0 ? m.decr : m.incr) ?? []) {
        const t = ds.targets[tName];
        if (!t) continue;
        const s = (Math.abs(w) * ds.quant) / ds.units;
        for (let i = 0; i < t.idx.length; i++) {
          const v = t.idx[i] * 3;
          out[v] += t.d[i * 3] * s;
          out[v + 1] += t.d[i * 3 + 1] * s;
          out[v + 2] += t.d[i * 3 + 2] * s;
        }
      }
    }
    smoothDeltaField(out, adj, 2, 0.35);
    return out;
  };

  // --- FACE MORPHS (10 calibrated targets) ---
  morphs.eyeSize = evalModDelta({ eyeSize: 0.72 });

  // Eye tilt (almond / cat-eye outer corner lift)
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (z < eyeL[2] - 0.04) continue;
      for (const [eye, sgn] of [[eyeL, 1], [eyeR, -1]]) {
        const dx = (x - eye[0]) * sgn;
        const dy = y - eye[1];
        const dist2 = dx * dx + dy * dy * 1.4;
        if (dist2 < 0.032 * 0.032 && dx > -0.008) {
          const f = gauss(dist2, 0.017) * smoothstep(-0.008, 0.018, dx);
          d[v * 3 + 1] += 0.0075 * f;
          d[v * 3] += sgn * 0.003 * f;
        }
      }
    }
    smoothDeltaField(d, adj, 2, 0.4);
    morphs.eyeTilt = d;
  }

  // Iris scale (placeholder tiny socket micro-adjust; iris texture scaling happens in engine!)
  morphs.irisScale = empty();

  // Nose bridge refinement
  morphs.noseBridge = evalModDelta({ noseDepth: 0.55, noseHump: -0.35, noseWidth: -0.35 });

  // Nose tip upturn
  morphs.noseTip = evalModDelta({ noseTip: 0.85, noseSize: -0.25 });

  // Lip fullness
  morphs.lipFullness = evalModDelta({ lips: 0.90 });

  // Mouth smile (smooth gentle corner lift + cheek lift)
  {
    const d = empty();
    const smL = ds.faceShapes.mouthSmileLeft;
    const smR = ds.faceShapes.mouthSmileRight;
    if (smL && smR) {
      for (let i = 0; i < N * 3; i++) d[i] = 0.75 * (smL[i] + smR[i]);
    }
    smoothDeltaField(d, adj, 1, 0.35);
    morphs.mouthSmile = d;
  }

  // Jaw softness (soft feminine V-line / rounded contour)
  morphs.jawSoftness = evalModDelta({ chinWidth: -0.68, chinProminent: -0.32, headWidth: -0.18 });

  // Cheek contour (sculpted cheekbones)
  morphs.cheekContour = evalModDelta({ cheekbones: 0.85 });

  // Brow arch (graceful raised outer-mid brow)
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (z < eyeL[2] - 0.025) continue;
      for (const [eye, sgn] of [[eyeL, 1], [eyeR, -1]]) {
        const bx = eye[0] + sgn * 0.010;
        const by = eye[1] + 0.026;
        const d2 = (x - bx) ** 2 + (y - by) ** 2 * 1.6;
        if (d2 < 0.026 * 0.026) {
          d[v * 3 + 1] += 0.0085 * gauss(d2, 0.015);
        }
      }
    }
    smoothDeltaField(d, adj, 2, 0.4);
    morphs.browArch = d;
  }

  // --- BODY & ANATOMY MORPHS (11 smooth C2-continuous targets) ---
  const chestY = bustL[1];
  const hipY = gluteL[1];
  const waistY = pelvis[1] + (bustL[1] - pelvis[1]) * 0.46;

  // 1. bustSize: full smooth natural volume expansion (teardrop curvature, zero cones!)
  {
    const d = empty();
    const scale = isFemale ? 1.0 : 0.45;
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (y < chestY - 0.14 || y > chestY + 0.14 || z < -0.02) continue;
      // Exclude arms smoothly
      if (Math.abs(x) > 0.185) continue;
      const armFade = smoothstep(0.185, 0.135, Math.abs(x));
      for (const [c, sgn] of [[bustL, 1], [bustR, -1]]) {
        const dx = x - c[0];
        const dy = y - c[1];
        const dz = z - (c[2] - 0.055);
        const r = Math.hypot(dx * 0.92, dy * 1.05);
        const env = gauss(r * r, 0.082) * smoothstep(-0.02, 0.065, dz) * armFade;
        if (env > 1e-4) {
          const dropBias = smoothstep(0.08, -0.07, dy) * 0.35; // gentle natural fullness on lower pole
          d[v * 3] += sgn * 0.014 * env * scale * (Math.abs(dx) / 0.06);
          d[v * 3 + 1] += (-0.016 * dropBias + (dy < -0.02 ? -0.008 : 0.003)) * env * scale;
          d[v * 3 + 2] += 0.068 * env * scale * (1 + dropBias * 0.35);
        }
      }
    }
    smoothDeltaField(d, adj, 4, 0.48);
    morphs.bustSize = d;
  }

  // 2. bustTeardrop: fullness shifts to natural teardrop lower curve
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (Math.abs(x) > 0.175 || z < 0.01 || y < chestY - 0.13 || y > chestY + 0.10) continue;
      for (const c of [bustL, bustR]) {
        const dx = x - c[0], dy = y - c[1];
        const lower = smoothstep(0.03, -0.06, dy) * gauss(dx * dx + (dy + 0.032) ** 2, 0.065);
        const upper = smoothstep(-0.02, 0.07, dy) * gauss(dx * dx + (dy - 0.04) ** 2, 0.065);
        d[v * 3 + 1] += (-0.024 * lower + 0.004 * upper) * smoothstep(0.01, 0.06, z);
        d[v * 3 + 2] += (0.026 * lower - 0.012 * upper) * smoothstep(0.01, 0.06, z);
      }
    }
    smoothDeltaField(d, adj, 4, 0.48);
    morphs.bustTeardrop = d;
  }

  // 3. bustSpacing: pushes cleavage subtly closer together (positive) or wider
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (Math.abs(x) > 0.175 || z < 0.01 || y < chestY - 0.12 || y > chestY + 0.11) continue;
      for (const [c, sgn] of [[bustL, 1], [bustR, -1]]) {
        const dx = x - c[0], dy = y - c[1];
        const env = gauss(dx * dx + dy * dy, 0.075) * smoothstep(0.01, 0.06, z);
        d[v * 3] += -sgn * 0.020 * env;
      }
    }
    smoothDeltaField(d, adj, 3, 0.45);
    morphs.bustSpacing = d;
  }

  // 4. waistTaper: smooth hourglass cinch along waist & obliques
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (Math.abs(x) > 0.22) continue;
      const dy = y - waistY;
      if (Math.abs(dy) > 0.16) continue;
      const f = gauss(dy * dy, 0.085) * smoothstep(0.22, 0.14, Math.abs(x));
      d[v * 3] += -x * 0.24 * f;
      d[v * 3 + 2] += -z * 0.12 * f;
    }
    smoothDeltaField(d, adj, 3, 0.45);
    morphs.waistTaper = d;
  }

  // 5. hipCurve: smooth lateral pelvis + upper thigh iliac curve
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      const dy = y - (hipY - 0.015);
      if (Math.abs(dy) > 0.19 || Math.abs(x) > 0.24) continue;
      const f = gauss(dy * dy, 0.095) * smoothstep(0.02, 0.12, Math.abs(x));
      d[v * 3] += Math.sign(x) * 0.036 * f * smoothstep(0.24, 0.14, Math.abs(x));
      d[v * 3 + 2] += (z < 0 ? -0.014 : 0.008) * f;
    }
    smoothDeltaField(d, adj, 4, 0.48);
    morphs.hipCurve = d;
  }

  // 6. gluteProjection: smooth rounded posterior gluteal fullness
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (z > 0.02 || Math.abs(y - hipY) > 0.16 || Math.abs(x) > 0.22) continue;
      for (const [c, sgn] of [[gluteL, 1], [gluteR, -1]]) {
        const dx = x - c[0], dy = y - c[1];
        const env = gauss(dx * dx * 0.85 + dy * dy * 1.05, 0.092) * smoothstep(0.02, -0.05, z);
        if (env > 1e-4) {
          d[v * 3] += sgn * 0.010 * env;
          d[v * 3 + 1] += 0.008 * env * smoothstep(-0.08, 0.04, dy);
          d[v * 3 + 2] += -0.064 * env;
        }
      }
    }
    smoothDeltaField(d, adj, 4, 0.48);
    morphs.gluteProjection = d;
  }

  // 7. gluteLift: elevates & sculpts the glute curve upward
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (z > 0.02 || Math.abs(y - hipY) > 0.17 || Math.abs(x) > 0.22) continue;
      for (const c of [gluteL, gluteR]) {
        const dx = x - c[0], dy = y - (c[1] - 0.02);
        const env = gauss(dx * dx * 0.9 + dy * dy, 0.09) * smoothstep(0.02, -0.055, z);
        d[v * 3 + 1] += 0.028 * env;
        d[v * 3 + 2] += -0.018 * env * smoothstep(-0.06, 0.04, dy);
      }
    }
    smoothDeltaField(d, adj, 3, 0.45);
    morphs.gluteLift = d;
  }

  // 8. thighFullness: smooth volumetric upper/mid-thigh shaping
  {
    const d = empty();
    const kneeY = skel.landmarks.kneeL[1];
    const topY = pelvis[1] - 0.04;
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      if (y < kneeY || y > topY) continue;
      const t = (y - kneeY) / (topY - kneeY);
      const env = Math.sin(t * Math.PI) * smoothstep(0.0, 0.25, t);
      const legCx = Math.sign(x) * 0.095;
      const dx = x - legCx;
      const dz = z - 0.005;
      // Preserve inner-thigh gap gently so legs never intersect
      const innerFade = Math.abs(x) < 0.04 ? smoothstep(0.008, 0.04, Math.abs(x)) * 0.45 : 1.0;
      const rLen = Math.hypot(dx, dz) || 1;
      d[v * 3] += (dx / rLen) * 0.024 * env * innerFade;
      d[v * 3 + 2] += (dz / rLen) * 0.026 * env;
    }
    smoothDeltaField(d, adj, 3, 0.45);
    morphs.thighFullness = d;
  }

  // 9. muscleTone: derived from REAL CC0 MakeHuman muscle delta!
  {
    const baseCfg = {
      gender: isFemale ? 0.0 : 1.0,
      age: isFemale ? 0.44 : 0.46,
      muscle: isFemale ? 0.36 : 0.55,
      weight: 0.40,
      race: { asian: 0.34, caucasian: 0.58, african: 0.08 },
    };
    const musCfg = { ...baseCfg, muscle: isFemale ? 0.92 : 1.0 };
    const m0 = evalMacros(ds, baseCfg);
    const m1 = evalMacros(ds, musCfg);
    const rawDiff = empty();
    for (let i = 0; i < N; i++) {
      const rx = m1[i * 3] - m0[i * 3];
      const ry = m1[i * 3 + 1] - m0[i * 3 + 1];
      const rz = m1[i * 3 + 2] - m0[i * 3 + 2];
      // Transform vector delta through bone matrix rotation
      let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) {
        const w = ds.weights[i * 4 + k];
        if (!w) continue;
        const td = transformDir(skel.mats[ds.joints[i * 4 + k]], [rx, ry, rz]);
        ox += td[0] * w; oy += td[1] * w; oz += td[2] * w;
      }
      rawDiff[i * 3] = ox; rawDiff[i * 3 + 1] = oy; rawDiff[i * 3 + 2] = oz;
    }
    smoothDeltaField(rawDiff, adj, 2, 0.35);
    morphs.muscleTone = rawDiff;
  }

  // 10. height: smooth proportional elongation (+8% stature)
  {
    const d = empty();
    for (let v = 0; v < N; v++) {
      const y = pos[v * 3 + 1];
      const x = pos[v * 3];
      const z = pos[v * 3 + 2];
      const legBias = y < pelvis[1] ? 1.15 : 0.85;
      d[v * 3] = x * 0.015;
      d[v * 3 + 1] = y * 0.078 * legBias;
      d[v * 3 + 2] = z * 0.012;
    }
    morphs.height = d;
  }

  // 11. anatomyDetail: smooth uncensored continuous anatomical contour enhancement (zero detached spheres/cones!)
  {
    const d = empty();
    const crotchY = pelvis[1] - 0.115;
    for (let v = 0; v < N; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      // Subtle sculpted bust apex contour + soft inframammary crease
      if (y > chestY - 0.10 && y < chestY + 0.08 && z > 0.04 && Math.abs(x) < 0.16) {
        for (const c of [bustL, bustR]) {
          const dx = x - c[0], dy = y - c[1];
          const r2 = dx * dx + dy * dy;
          if (r2 < 0.042 * 0.042) {
            const apex = gauss(r2, 0.016);
            d[v * 3 + 2] += 0.0085 * apex * (isFemale ? 1.0 : 0.35);
          }
          const crease = gauss(dx * dx * 0.55 + (dy + 0.068) ** 2 * 4.5, 0.025);
          d[v * 3 + 2] += -0.006 * crease * (isFemale ? 1.0 : 0.2);
        }
      }
      // Smooth sculpted clavicle & sternum hollow
      const neckY = neck[1];
      if (y > neckY - 0.12 && y < neckY - 0.01 && z > 0.02 && Math.abs(x) < 0.14) {
        const stern = gauss(x * x * 4 + (y - (neckY - 0.075)) ** 2 * 1.6, 0.032);
        d[v * 3 + 2] += -0.0055 * stern;
      }
      // Smooth linea alba / subtle abs definition + navel recess
      if (y > pelvis[1] - 0.02 && y < chestY - 0.08 && z > 0.03 && Math.abs(x) < 0.085) {
        const midline = gauss(x * x, 0.018) * smoothstep(pelvis[1], pelvis[1] + 0.08, y) * smoothstep(chestY - 0.07, chestY - 0.14, y);
        d[v * 3 + 2] += -0.0045 * midline;
      }
      // Smooth lower pelvic & sacral dimple contour
      if (z < -0.02 && y > hipY + 0.02 && y < hipY + 0.12 && Math.abs(x) < 0.09) {
        for (const sgn of [-1, 1]) {
          const dimple = gauss((x - sgn * 0.042) ** 2 + (y - (hipY + 0.075)) ** 2, 0.020);
          d[v * 3 + 2] += 0.0055 * dimple;
        }
      }
      // Smooth continuous pelvic / anatomical detail (no detached cones/spheres!)
      if (Math.abs(x) < 0.055 && y > crotchY - 0.05 && y < crotchY + 0.09 && z > -0.05) {
        if (isFemale) {
          const mound = gauss(x * x * 1.6 + (y - (crotchY + 0.04)) ** 2 * 1.2, 0.045) * smoothstep(-0.02, 0.05, z);
          d[v * 3 + 2] += 0.007 * mound;
          const cleft = gauss(x * x, 0.009) * smoothstep(crotchY + 0.025, crotchY - 0.01, y) * smoothstep(crotchY - 0.05, crotchY - 0.02, y);
          d[v * 3 + 1] += 0.0045 * cleft;
          d[v * 3 + 2] += -0.003 * cleft;
        } else {
          // Subtle smooth anatomical masculine contour directly in base topology
          const env = gauss(x * x * 1.8 + (y - (crotchY + 0.015)) ** 2 * 1.3, 0.042) * smoothstep(-0.01, 0.05, z);
          d[v * 3 + 2] += 0.022 * env;
          d[v * 3 + 1] += -0.006 * env;
        }
      }
    }
    smoothDeltaField(d, adj, 3, 0.45);
    morphs.anatomyDetail = d;
  }

  // --- VRM 1.0 FACIAL EXPRESSIONS (13 targets from CC0 faces.binz!) ---
  for (const [exprName, parts] of Object.entries(ds.expressions)) {
    const out = empty();
    for (const [shapeName, w] of parts) {
      const f = ds.faceShapes[shapeName];
      if (!f) continue;
      for (let i = 0; i < N * 3; i++) out[i] += f[i] * w;
    }
    // Transform expression deltas with head bone rotation (usually identity, safe!)
    const key = exprName === "blink_left" ? "blinkLeft" : exprName === "blink_right" ? "blinkRight" : exprName;
    morphs[key] = out;
  }

  return morphs;
}

// ============================================================================
// 6. Procedural Sub-Mesh Builders (Eyes + Cornea Domes, Pleated Skirt, Heels, Garters, Choker, Glasses)
// ============================================================================
function buildEyeSubMeshes(skel, isFemale) {
  const { eyeL, eyeR } = skel.landmarks;
  const r = isFemale ? 0.0138 : 0.0132;
  const segsU = 28, segsV = 20;

  const makeSpherePair = (radius, boneL, boneR, frontUvScale) => {
    const positions = [], uvs = [], indices = [], joints = [], weights = [];
    for (const [center, bone] of [[eyeL, boneL], [eyeR, boneR]]) {
      const base = positions.length / 3;
      for (let iv = 0; iv <= segsV; iv++) {
        const v = iv / segsV;
        const phi = v * Math.PI;
        const cy = Math.cos(phi), sy = Math.sin(phi);
        for (let iu = 0; iu <= segsU; iu++) {
          const u = iu / segsU;
          const theta = u * Math.PI * 2;
          // Local sphere facing +Z
          const lx = Math.sin(theta) * sy;
          const ly = cy;
          const lz = Math.cos(theta) * sy;
          positions.push(center[0] + lx * radius, center[1] + ly * radius, center[2] + lz * radius);
          // Frontal iris planar UV centered at (0.5, 0.5)
          const uvx = 0.5 + (lx * frontUvScale) * 0.5;
          const uvy = 0.5 - (ly * frontUvScale) * 0.5;
          uvs.push(clamp(uvx, 0, 1), clamp(uvy, 0, 1));
          joints.push(bone, 0, 0, 0);
          weights.push(1, 0, 0, 0);
        }
      }
      const stride = segsU + 1;
      for (let iv = 0; iv < segsV; iv++) {
        for (let iu = 0; iu < segsU; iu++) {
          const a = base + iv * stride + iu;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    const pos = new Float32Array(positions);
    const idx = new Uint32Array(indices);
    return {
      positions: pos,
      normals: computeSimpleNormals(pos, idx),
      uv: new Float32Array(uvs),
      indices: idx,
      skinIndex: new Uint16Array(joints),
      skinWeight: new Float32Array(weights),
    };
  };

  return {
    iris: makeSpherePair(r, skel.idx.eye_l, skel.idx.eye_r, 1.0),
    cornea: makeSpherePair(r * 1.045, skel.idx.eye_l, skel.idx.eye_r, 1.0),
  };
}

// ============================================================================
// 7. Garment Extraction & Tailoring Engine (EXACT skeleton + ALL 11 body morphs!)
// ============================================================================
const BODY_MORPH_KEYS = [
  "bustSize", "bustTeardrop", "bustSpacing", "waistTaper",
  "hipCurve", "gluteProjection", "gluteLift", "thighFullness",
  "muscleTone", "height", "anatomyDetail",
];

function extractSurfacePatch(body, bodyMorphs, triPred, opts = {}) {
  const {
    offset = 0.004,
    extraOffsetFn = null,
    uvScale = [2.4, 2.4],
    smoothPasses = 2,
    trimBandFn = null,
  } = opts;

  const { positions, normals, indices, skinIndex, skinWeight } = body;
  const keepTris = [];
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
    const cx = (positions[i0 * 3] + positions[i1 * 3] + positions[i2 * 3]) / 3;
    const cy = (positions[i0 * 3 + 1] + positions[i1 * 3 + 1] + positions[i2 * 3 + 1]) / 3;
    const cz = (positions[i0 * 3 + 2] + positions[i1 * 3 + 2] + positions[i2 * 3 + 2]) / 3;
    const nx = (normals[i0 * 3] + normals[i1 * 3] + normals[i2 * 3]) / 3;
    const ny = (normals[i0 * 3 + 1] + normals[i1 * 3 + 1] + normals[i2 * 3 + 1]) / 3;
    const nz = (normals[i0 * 3 + 2] + normals[i1 * 3 + 2] + normals[i2 * 3 + 2]) / 3;
    if (triPred(cx, cy, cz, nx, ny, nz, i0, i1, i2)) {
      keepTris.push([i0, i1, i2]);
    }
  }
  if (!keepTris.length) return null;

  // Remap kept vertices
  const remap = new Map();
  const srcList = [];
  const getV = (oldIdx) => {
    let id = remap.get(oldIdx);
    if (id !== undefined) return id;
    id = srcList.length;
    remap.set(oldIdx, id);
    srcList.push(oldIdx);
    return id;
  };
  const newTris = keepTris.map(([a, b, c]) => [getV(a), getV(b), getV(c)]);

  const V = srcList.length;
  const pos = new Float32Array(V * 3);
  const uv = new Float32Array(V * 2);
  const si = new Uint16Array(V * 4);
  const sw = new Float32Array(V * 4);

  for (let i = 0; i < V; i++) {
    const o = srcList[i];
    const x = positions[o * 3], y = positions[o * 3 + 1], z = positions[o * 3 + 2];
    const nx = normals[o * 3], ny = normals[o * 3 + 1], nz = normals[o * 3 + 2];
    const off = offset + (extraOffsetFn ? extraOffsetFn(x, y, z, nx, ny, nz) : 0);
    pos[i * 3] = x + nx * off;
    pos[i * 3 + 1] = y + ny * off;
    pos[i * 3 + 2] = z + nz * off;
    // Cylindrical wrap UV for clean distortion-free fabric/lace tiling
    const ang = Math.atan2(x, z);
    uv[i * 2] = (ang / (Math.PI * 2) + 0.5) * uvScale[0];
    uv[i * 2 + 1] = y * uvScale[1];
    for (let k = 0; k < 4; k++) {
      si[i * 4 + k] = skinIndex[o * 4 + k];
      sw[i * 4 + k] = skinWeight[o * 4 + k];
    }
  }

  // Smooth the garment surface slightly to soften harsh boundaries & bridge tiny valleys
  if (smoothPasses > 0) {
    const gAdj = Array.from({ length: V }, () => new Set());
    for (const [a, b, c] of newTris) {
      gAdj[a].add(b); gAdj[a].add(c);
      gAdj[b].add(a); gAdj[b].add(c);
      gAdj[c].add(a); gAdj[c].add(b);
    }
    const gAdjArr = gAdj.map((s) => Uint32Array.from(s));
    const tmp = new Float32Array(pos.length);
    for (let p = 0; p < smoothPasses; p++) {
      for (let i = 0; i < V; i++) {
        const nb = gAdjArr[i];
        if (nb.length < 3) { tmp[i * 3] = pos[i * 3]; tmp[i * 3 + 1] = pos[i * 3 + 1]; tmp[i * 3 + 2] = pos[i * 3 + 2]; continue; }
        let mx = 0, my = 0, mz = 0;
        for (let j = 0; j < nb.length; j++) { const k = nb[j] * 3; mx += pos[k]; my += pos[k + 1]; mz += pos[k + 2]; }
        const inv = 1 / nb.length;
        // Blend slightly outward so smoothing NEVER pulls garment into skin!
        const sx = pos[i * 3] + 0.25 * (mx * inv - pos[i * 3]);
        const sy = pos[i * 3 + 1] + 0.25 * (my * inv - pos[i * 3 + 1]);
        const sz = pos[i * 3 + 2] + 0.25 * (mz * inv - pos[i * 3 + 2]);
        const o = srcList[i];
        const minX = positions[o * 3] + normals[o * 3] * (offset * 0.88);
        const minY = positions[o * 3 + 1] + normals[o * 3 + 1] * (offset * 0.88);
        const minZ = positions[o * 3 + 2] + normals[o * 3 + 2] * (offset * 0.88);
        const dot = (sx - minX) * normals[o * 3] + (sy - minY) * normals[o * 3 + 1] + (sz - minZ) * normals[o * 3 + 2];
        const push = dot < 0 ? -dot + 0.0005 : 0;
        tmp[i * 3] = sx + normals[o * 3] * push;
        tmp[i * 3 + 1] = sy + normals[o * 3 + 1] * push;
        tmp[i * 3 + 2] = sz + normals[o * 3 + 2] * push;
      }
      pos.set(tmp);
    }
  }

  // Partition into primary vs trim triangles (e.g., scalloped lace borders, hem piping)
  const primaryIdx = [], trimIdx = [];
  for (const [a, b, c] of newTris) {
    if (trimBandFn) {
      const cx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3;
      const cy = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3;
      const cz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
      if (trimBandFn(cx, cy, cz)) { trimIdx.push(a, b, c); continue; }
    }
    primaryIdx.push(a, b, c);
  }

  // Transfer EXACT body morph-target deltas onto every garment vertex!
  const morphs = {};
  for (const key of BODY_MORPH_KEYS) {
    const bm = bodyMorphs[key];
    if (!bm) continue;
    const out = new Float32Array(V * 3);
    for (let i = 0; i < V; i++) {
      const o = srcList[i] * 3;
      // Add slight positive inflation (+2.5%) on bust/glute/hip morphs to guarantee ZERO poke-through at extreme slider values!
      const boost = ["bustSize", "gluteProjection", "hipCurve", "thighFullness"].includes(key) ? 1.04 : 1.0;
      out[i * 3] = bm[o] * boost;
      out[i * 3 + 1] = bm[o + 1] * boost;
      out[i * 3 + 2] = bm[o + 2] * boost;
    }
    morphs[key] = out;
  }

  const allIdx = new Uint32Array([...primaryIdx, ...trimIdx]);
  const normalsOut = computeSimpleNormals(pos, allIdx);

  return {
    positions: pos,
    normals: normalsOut,
    uv,
    skinIndex: si,
    skinWeight: sw,
    primaryIndices: new Uint32Array(primaryIdx),
    trimIndices: new Uint32Array(trimIdx),
    morphs,
  };
}

/**
 * Helper to create a clean ribbon/strap mesh bound to the closest base-body vertices
 * (inherits exact skeleton weights + exact morph targets!).
 */
function buildBodyRibbon(body, bodyMorphs, pathPoints, width, thickness, skel) {
  const N = pathPoints.length;
  const positions = [], uvs = [], indices = [], si = [], sw = [];
  const nearestVerts = [];

  // Find closest body vertex for every ring point (for exact skin & morph transfer)
  const findNearest = (p) => {
    let best = 0, bestD = 1e9;
    const bp = body.positions;
    const step = 3; // fast stride on subdivided mesh
    for (let i = 0; i < bp.length / 3; i += step) {
      const dx = bp[i * 3] - p[0], dy = bp[i * 3 + 1] - p[1], dz = bp[i * 3 + 2] - p[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };

  for (let i = 0; i < N; i++) {
    const p = pathPoints[i];
    const prev = pathPoints[Math.max(0, i - 1)];
    const next = pathPoints[Math.min(N - 1, i + 1)];
    const tang = v3Norm(v3Sub(next, prev));
    const nv = findNearest(p);
    nearestVerts.push(nv);
    const bn = [body.normals[nv * 3], body.normals[nv * 3 + 1], body.normals[nv * 3 + 2]];
    const side = v3Norm(v3Cross(tang, bn));
    const out = v3Norm(bn);

    const hw = width * 0.5;
    const corners = [
      v3Add(v3Add(p, v3Scale(side, -hw)), v3Scale(out, thickness)),
      v3Add(v3Add(p, v3Scale(side, hw)), v3Scale(out, thickness)),
      v3Add(p, v3Scale(side, hw)),
      v3Add(p, v3Scale(side, -hw)),
    ];
    for (let c = 0; c < 4; c++) {
      positions.push(...corners[c]);
      uvs.push(c / 3, (i / Math.max(1, N - 1)) * 4);
      for (let k = 0; k < 4; k++) {
        si.push(body.skinIndex[nv * 4 + k]);
        sw.push(body.skinWeight[nv * 4 + k]);
      }
    }
  }
  for (let i = 0; i < N - 1; i++) {
    const a = i * 4, b = (i + 1) * 4;
    for (let c = 0; c < 4; c++) {
      const c2 = (c + 1) % 4;
      indices.push(a + c, b + c, a + c2, a + c2, b + c, b + c2);
    }
  }
  const posArr = new Float32Array(positions);
  const idxArr = new Uint32Array(indices);
  const morphs = {};
  for (const key of BODY_MORPH_KEYS) {
    const bm = bodyMorphs[key];
    if (!bm) continue;
    const out = new Float32Array(posArr.length);
    for (let i = 0; i < N; i++) {
      const nv = nearestVerts[i] * 3;
      const boost = ["bustSize", "gluteProjection", "hipCurve", "thighFullness"].includes(key) ? 1.04 : 1.0;
      for (let c = 0; c < 4; c++) {
        const d = (i * 4 + c) * 3;
        out[d] = bm[nv] * boost;
        out[d + 1] = bm[nv + 1] * boost;
        out[d + 2] = bm[nv + 2] * boost;
      }
    }
    morphs[key] = out;
  }
  return {
    positions: posArr,
    normals: computeSimpleNormals(posArr, idxArr),
    uv: new Float32Array(uvs),
    skinIndex: new Uint16Array(si),
    skinWeight: new Float32Array(sw),
    primaryIndices: new Uint32Array(0),
    trimIndices: idxArr,
    morphs,
  };
}

function mergeParts(parts) {
  const valid = parts.filter(Boolean);
  let totalV = 0, totalP = 0, totalT = 0;
  for (const p of valid) {
    totalV += p.positions.length / 3;
    totalP += p.primaryIndices.length;
    totalT += p.trimIndices.length;
  }
  const positions = new Float32Array(totalV * 3);
  const normals = new Float32Array(totalV * 3);
  const uv = new Float32Array(totalV * 2);
  const skinIndex = new Uint16Array(totalV * 4);
  const skinWeight = new Float32Array(totalV * 4);
  const primaryIndices = new Uint32Array(totalP);
  const trimIndices = new Uint32Array(totalT);
  const morphs = {};
  for (const k of BODY_MORPH_KEYS) morphs[k] = new Float32Array(totalV * 3);

  let vOff = 0, pOff = 0, tOff = 0;
  for (const p of valid) {
    const nV = p.positions.length / 3;
    positions.set(p.positions, vOff * 3);
    normals.set(p.normals, vOff * 3);
    uv.set(p.uv, vOff * 2);
    skinIndex.set(p.skinIndex, vOff * 4);
    skinWeight.set(p.skinWeight, vOff * 4);
    for (let i = 0; i < p.primaryIndices.length; i++) primaryIndices[pOff + i] = p.primaryIndices[i] + vOff;
    for (let i = 0; i < p.trimIndices.length; i++) trimIndices[tOff + i] = p.trimIndices[i] + vOff;
    for (const k of BODY_MORPH_KEYS) {
      if (p.morphs[k]) morphs[k].set(p.morphs[k], vOff * 3);
    }
    vOff += nV; pOff += p.primaryIndices.length; tOff += p.trimIndices.length;
  }
  return { positions, normals, uv, skinIndex, skinWeight, primaryIndices, trimIndices, morphs };
}

/**
 * Sample body surface radius at height `y` and angle `theta` (0 = +Z front).
 */
function sampleTorsoRing(body, y, samples = 48) {
  const bp = body.positions;
  const ring = Array.from({ length: samples }, () => ({ r: 0, x: 0, z: 0, nv: -1 }));
  for (let i = 0; i < bp.length / 3; i++) {
    const vx = bp[i * 3], vy = bp[i * 3 + 1], vz = bp[i * 3 + 2];
    if (Math.abs(vy - y) > 0.018 || Math.abs(vx) > 0.24) continue;
    const ang = (Math.atan2(vx, vz) + Math.PI * 2) % (Math.PI * 2);
    const bin = Math.min(samples - 1, Math.floor((ang / (Math.PI * 2)) * samples));
    const r = Math.hypot(vx, vz);
    if (r > ring[bin].r) ring[bin] = { r, x: vx, z: vz, nv: i };
  }
  // Fill any empty bins via neighbors
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < samples; i++) {
      if (ring[i].r > 0.02) continue;
      const a = ring[(i - 1 + samples) % samples];
      const b = ring[(i + 1) % samples];
      if (a.r > 0.02 && b.r > 0.02) {
        ring[i] = { r: 0.5 * (a.r + b.r), x: 0.5 * (a.x + b.x), z: 0.5 * (a.z + b.z), nv: a.nv };
      } else if (a.r > 0.02) ring[i] = { ...a };
      else if (b.r > 0.02) ring[i] = { ...b };
    }
  }
  return ring;
}

/**
 * Tailored 24-pleat A-line mini skirt with fitted waistband & spring-ready lower hem weights!
 */
function buildPleatedMiniSkirt(body, bodyMorphs, skel) {
  const { pelvis, spine02 } = skel.landmarks;
  const waistY = pelvis[1] + 0.145;
  const hipY = pelvis[1] - 0.01;
  const length = 0.285;
  const segsU = 144; // 24 crisp pleats * 6 verts per pleat!
  const segsV = 12;
  const pleats = 24;

  const topRing = sampleTorsoRing(body, waistY, 48);
  const midRing = sampleTorsoRing(body, hipY, 48);

  const positions = [], uvs = [], primaryIdx = [], trimIdx = [], si = [], sw = [];
  const nearestVerts = [];
  const pelvisBone = skel.idx.pelvis;
  const thighL = skel.idx.thigh_l, thighR = skel.idx.thigh_r;

  for (let iv = 0; iv <= segsV; iv++) {
    const v = iv / segsV; // 0 = waist top, 1 = hem
    const y = waistY - v * length;
    const pleatEnv = smoothstep(0.14, 0.34, v);
    const flare = 0.006 + Math.pow(v, 1.4) * 0.048;

    for (let iu = 0; iu <= segsU; iu++) {
      const u = iu / segsU;
      const theta = u * Math.PI * 2;
      const binF = u * 48;
      const b0 = Math.floor(binF) % 48, b1 = (b0 + 1) % 48, frac = binF - Math.floor(binF);
      const tR = topRing[b0].r * (1 - frac) + topRing[b1].r * frac;
      const mR = midRing[b0].r * (1 - frac) + midRing[b1].r * frac;
      const baseR = tR * (1 - smoothstep(0, 0.45, v)) + Math.max(tR * 1.04, mR + 0.014) * smoothstep(0, 0.45, v);
      // Slight elliptical bias matching pelvis width vs depth
      const sx = Math.sin(theta), cz = Math.cos(theta);
      const pleatWave = Math.sin(u * pleats * Math.PI * 2);
      const pleatFold = (pleatWave * 0.5 + 0.5) * 0.015 * pleatEnv + (Math.abs(pleatWave) < 0.2 ? -0.003 * pleatEnv : 0);
      const r = baseR + flare + pleatFold;
      // Offset center slightly backward to accommodate glute volume cleanly
      const zShift = (cz < 0 ? -0.016 : 0.008) * smoothstep(0.05, 0.5, v);
      const x = sx * r * 1.04;
      const z = cz * r * 0.96 + zShift;
      positions.push(x, y, z);
      uvs.push(u * 4, v * 1.5);
      nearestVerts.push(v < 0.45 ? topRing[b0].nv : midRing[b0].nv);

      // Blend weights cleanly between pelvis & thigh/glute bones so skirt moves dynamically!
      const tW = smoothstep(0.35, 1.0, v) * 0.42;
      const pW = 1 - tW;
      if (x >= 0) {
        si.push(pelvisBone, thighL, skel.idx.glute_l, 0);
        sw.push(pW * 0.85, tW, pW * 0.15, 0);
      } else {
        si.push(pelvisBone, thighR, skel.idx.glute_r, 0);
        sw.push(pW * 0.85, tW, pW * 0.15, 0);
      }
    }
  }
  const stride = segsU + 1;
  for (let iv = 0; iv < segsV; iv++) {
    const isTrim = iv < 2 || iv >= segsV - 1;
    for (let iu = 0; iu < segsU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      const arr = isTrim ? trimIdx : primaryIdx;
      arr.push(a, c, b, b, c, d);
    }
  }
  const posArr = new Float32Array(positions);
  const allIdx = new Uint32Array([...primaryIdx, ...trimIdx]);
  const morphs = {};
  for (const key of BODY_MORPH_KEYS) {
    const bm = bodyMorphs[key];
    if (!bm) continue;
    const out = new Float32Array(posArr.length);
    for (let i = 0; i < nearestVerts.length; i++) {
      const nv = Math.max(0, nearestVerts[i]) * 3;
      const boost = ["waistTaper", "hipCurve", "gluteProjection", "gluteLift"].includes(key) ? 1.08 : 1.0;
      out[i * 3] = bm[nv] * boost;
      out[i * 3 + 1] = bm[nv + 1] * boost;
      out[i * 3 + 2] = bm[nv + 2] * boost;
    }
    morphs[key] = out;
  }
  return {
    positions: posArr,
    normals: computeSimpleNormals(posArr, allIdx),
    uv: new Float32Array(uvs),
    skinIndex: new Uint16Array(si),
    skinWeight: new Float32Array(sw),
    primaryIndices: new Uint32Array(primaryIdx),
    trimIndices: new Uint32Array(trimIdx),
    morphs,
  };
}

/**
 * Sculpted stiletto strappy heels fitted directly to left & right feet!
 */
function buildStrappyHeels(body, bodyMorphs, skel) {
  const { ankleL, ballL, footR } = skel.landmarks;
  const footL = ankleL;
  const positions = [], uvs = [], primaryIdx = [], trimIdx = [], si = [], sw = [];

  for (const sgn of [1, -1]) {
    const ax = footL[0] * sgn;
    const footBone = sgn > 0 ? skel.idx.foot_l : skel.idx.foot_r;
    const ballBone = sgn > 0 ? skel.idx.ball_l : skel.idx.ball_r;
    const heelZ = -0.042;
    const ballZ = ballL[2] + 0.015;
    const toeZ = ballL[2] + 0.068;

    const addBox = (cx, cy, cz, sx, sy, sz, bone, isTrim) => {
      const b = positions.length / 3;
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const verts = [
        [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
        [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
        [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
        [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
      ];
      for (const v of verts) {
        positions.push(...v); uvs.push(v[0] * 10, v[2] * 10);
        si.push(bone, 0, 0, 0); sw.push(1, 0, 0, 0);
      }
      const f = [
        [0, 1, 2, 0, 2, 3], [5, 4, 7, 5, 7, 6], [4, 0, 3, 4, 3, 7],
        [1, 5, 6, 1, 6, 2], [3, 2, 6, 3, 6, 7], [4, 5, 1, 4, 1, 0],
      ];
      const arr = isTrim ? trimIdx : primaryIdx;
      for (const face of f) for (const idx of face) arr.push(b + idx);
    };

    const addRingStrap = (cx, cy, cz, rx, rz, h, bone, isTrim) => {
      const segs = 24;
      const b = positions.length / 3;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const x = cx + Math.sin(a) * rx, z = cz + Math.cos(a) * rz;
        positions.push(x, cy - h * 0.5, z, x, cy + h * 0.5, z);
        uvs.push(i / segs * 2, 0, i / segs * 2, 1);
        si.push(bone, 0, 0, 0, bone, 0, 0, 0);
        sw.push(1, 0, 0, 0, 1, 0, 0, 0);
      }
      const arr = isTrim ? trimIdx : primaryIdx;
      for (let i = 0; i < segs; i++) {
        const k = b + i * 2;
        arr.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    };

    // Cushioned sole footbed
    addBox(ax, 0.008, (heelZ + toeZ) * 0.5 + 0.01, 0.088, 0.014, toeZ - heelZ + 0.01, ballBone, false);
    // Tapered stiletto heel post under heel
    addBox(ax, 0.025, heelZ + 0.004, 0.018, 0.056, 0.018, footBone, true);
    // Ankle strap + front toe strap
    addRingStrap(ax, footL[1] + 0.012, -0.002, 0.044, 0.048, 0.014, footBone, true);
    addRingStrap(ax, 0.036, ballZ - 0.008, 0.046, 0.024, 0.016, ballBone, false);
    addRingStrap(ax, 0.028, ballZ + 0.024, 0.044, 0.018, 0.013, ballBone, true);
  }

  const posArr = new Float32Array(positions);
  const allIdx = new Uint32Array([...primaryIdx, ...trimIdx]);
  const morphs = {};
  for (const k of BODY_MORPH_KEYS) morphs[k] = new Float32Array(posArr.length);
  return {
    positions: posArr,
    normals: computeSimpleNormals(posArr, allIdx),
    uv: new Float32Array(uvs),
    skinIndex: new Uint16Array(si),
    skinWeight: new Float32Array(sw),
    primaryIndices: new Uint32Array(primaryIdx),
    trimIndices: new Uint32Array(trimIdx),
    morphs,
  };
}

/**
 * Velvet choker with gleaming metallic center O-ring.
 */
function buildChoker(body, bodyMorphs, skel) {
  const neckY = skel.landmarks.neck[1] + 0.018;
  const ring = sampleTorsoRing(body, neckY, 32);
  const segs = 36;
  const positions = [], uvs = [], primaryIdx = [], trimIdx = [], si = [], sw = [];
  const neckBone = skel.idx.neck_01;
  const h = 0.022;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const theta = u * Math.PI * 2;
    const r = 0.056;
    const x = Math.sin(theta) * r;
    const z = Math.cos(theta) * r * 0.96 + 0.012;
    positions.push(x, neckY - h * 0.5, z, x, neckY + h * 0.5, z);
    uvs.push(u * 3, 0, u * 3, 1);
    si.push(neckBone, 0, 0, 0, neckBone, 0, 0, 0);
    sw.push(1, 0, 0, 0, 1, 0, 0, 0);
  }
  for (let i = 0; i < segs; i++) {
    const k = i * 2;
    primaryIdx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  }
  // Center metallic O-ring charm
  const oBase = positions.length / 3;
  const oSegs = 16;
  const oR = 0.011;
  const cz = 0.068;
  for (let i = 0; i <= oSegs; i++) {
    const a = (i / oSegs) * Math.PI * 2;
    positions.push(Math.cos(a) * oR, neckY - 0.012 + Math.sin(a) * oR, cz);
    positions.push(Math.cos(a) * (oR - 0.003), neckY - 0.012 + Math.sin(a) * (oR - 0.003), cz + 0.003);
    uvs.push(i / oSegs, 0, i / oSegs, 1);
    si.push(neckBone, 0, 0, 0, neckBone, 0, 0, 0);
    sw.push(1, 0, 0, 0, 1, 0, 0, 0);
  }
  for (let i = 0; i < oSegs; i++) {
    const k = oBase + i * 2;
    trimIdx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  }
  const posArr = new Float32Array(positions);
  const allIdx = new Uint32Array([...primaryIdx, ...trimIdx]);
  const morphs = {};
  for (const k of BODY_MORPH_KEYS) {
    const out = new Float32Array(posArr.length);
    if (k === "height") {
      for (let i = 0; i < posArr.length / 3; i++) out[i * 3 + 1] = neckY * 0.078 * 0.85;
    }
    morphs[k] = out;
  }
  return {
    positions: posArr,
    normals: computeSimpleNormals(posArr, allIdx),
    uv: new Float32Array(uvs),
    skinIndex: new Uint16Array(si),
    skinWeight: new Float32Array(sw),
    primaryIndices: new Uint32Array(primaryIdx),
    trimIndices: new Uint32Array(trimIdx),
    morphs,
  };
}

/**
 * Sleek cat-eye glasses anchored to head bone.
 */
function buildGlasses(body, bodyMorphs, skel) {
  const { eyeL, eyeR } = skel.landmarks;
  const headBone = skel.idx.head;
  const positions = [], uvs = [], primaryIdx = [], trimIdx = [], si = [], sw = [];
  const z = eyeL[2] + 0.025;
  const addFrameRing = (cx, cy, rx, ry) => {
    const b = positions.length / 3;
    const segs = 24;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const lift = Math.sin(a) > 0 && Math.cos(a) * Math.sign(cx) > 0.2 ? 0.005 : 0;
      const ox = cx + Math.cos(a) * rx, oy = cy + Math.sin(a) * ry + lift;
      const ix = cx + Math.cos(a) * (rx - 0.004), iy = cy + Math.sin(a) * (ry - 0.004) + lift * 0.7;
      positions.push(ox, oy, z, ix, iy, z + 0.002);
      uvs.push(i / segs, 0, i / segs, 1);
      si.push(headBone, 0, 0, 0, headBone, 0, 0, 0);
      sw.push(1, 0, 0, 0, 1, 0, 0, 0);
    }
    for (let i = 0; i < segs; i++) {
      const k = b + i * 2;
      primaryIdx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    // Tinted lens disc inside frame (trim slot for translucent lens finish!)
    const lb = positions.length / 3;
    positions.push(cx, cy, z + 0.001); uvs.push(0.5, 0.5);
    si.push(headBone, 0, 0, 0); sw.push(1, 0, 0, 0);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const lift = Math.sin(a) > 0 && Math.cos(a) * Math.sign(cx) > 0.2 ? 0.0035 : 0;
      positions.push(cx + Math.cos(a) * (rx - 0.0035), cy + Math.sin(a) * (ry - 0.0035) + lift, z + 0.001);
      uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      si.push(headBone, 0, 0, 0); sw.push(1, 0, 0, 0);
    }
    for (let i = 0; i < segs; i++) trimIdx.push(lb, lb + 1 + i, lb + 2 + i);
  };
  addFrameRing(eyeL[0] + 0.002, eyeL[1], 0.025, 0.017);
  addFrameRing(eyeR[0] - 0.002, eyeR[1], 0.025, 0.017);
  // Nose bridge bar
  const bb = positions.length / 3;
  const xL = eyeL[0] - 0.022, xR = eyeR[0] + 0.022, yB = eyeL[1] + 0.002;
  positions.push(xR, yB - 0.002, z + 0.001, xL, yB - 0.002, z + 0.001, xL, yB + 0.002, z + 0.001, xR, yB + 0.002, z + 0.001);
  for (let i = 0; i < 4; i++) { uvs.push(i, 0); si.push(headBone, 0, 0, 0); sw.push(1, 0, 0, 0); }
  primaryIdx.push(bb, bb + 1, bb + 2, bb, bb + 2, bb + 3);

  const posArr = new Float32Array(positions);
  const allIdx = new Uint32Array([...primaryIdx, ...trimIdx]);
  const morphs = {};
  for (const k of BODY_MORPH_KEYS) {
    const out = new Float32Array(posArr.length);
    if (k === "height") {
      for (let i = 0; i < posArr.length / 3; i++) out[i * 3 + 1] = eyeL[1] * 0.078 * 0.85;
    }
    morphs[k] = out;
  }
  return {
    positions: posArr,
    normals: computeSimpleNormals(posArr, allIdx),
    uv: new Float32Array(uvs),
    skinIndex: new Uint16Array(si),
    skinWeight: new Float32Array(sw),
    primaryIndices: new Uint32Array(primaryIdx),
    trimIndices: new Uint32Array(trimIdx),
    morphs,
  };
}

/**
 * Generates ALL 16+ high-detail skinned garments conformed precisely over the female base mesh!
 */
function buildWardrobeSet(body, bodyMorphs, skel) {
  const { bustL, bustR, gluteL, gluteR, pelvis, spine02, spine03, neck, shoulderL, kneeL, ankleL } = skel.landmarks;
  const bustY = bustL[1];
  const underbustY = bustY - 0.068;
  const waistY = pelvis[1] + 0.145;
  const hipY = pelvis[1];
  const crotchY = pelvis[1] - 0.115;
  const chestTopY = neck[1] - 0.04;
  const thighMidY = (pelvis[1] + kneeL[1]) * 0.49;

  const isTorso = (x) => Math.abs(x) < 0.185;
  const garments = {};

  // ---- 1. Bikini Top (triangle cups + neck/back straps) ----
  {
    const cups = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
      if (!isTorso(x) || z < 0.015) return false;
      const inL = Math.hypot((x - bustL[0]) * 1.15, (y - (bustY - 0.006)) * 1.0) < 0.068 && y > underbustY - 0.008 && y < bustY + 0.075 - Math.abs(x - bustL[0]) * 0.85;
      const inR = Math.hypot((x - bustR[0]) * 1.15, (y - (bustY - 0.006)) * 1.0) < 0.068 && y > underbustY - 0.008 && y < bustY + 0.075 - Math.abs(x - bustR[0]) * 0.85;
      return inL || inR;
    }, {
      offset: 0.0038,
      uvScale: [5, 5],
      smoothPasses: 2,
      trimBandFn: (x, y) => y < underbustY + 0.010 || Math.abs(x) < 0.022,
    });
    const band = extractSurfacePatch(body, bodyMorphs, (x, y) => isTorso(x) && Math.abs(y - (underbustY + 0.005)) < 0.009, {
      offset: 0.0044, uvScale: [6, 6], smoothPasses: 1, trimBandFn: () => true,
    });
    const strapL = buildBodyRibbon(body, bodyMorphs, [
      [bustL[0], bustY + 0.065, bustL[2] - 0.005],
      [bustL[0] * 0.78, chestTopY - 0.02, bustL[2] - 0.04],
      [0.036, neck[1] - 0.008, -0.022],
      [0.0, neck[1] - 0.012, -0.056],
    ], 0.009, 0.0035, skel);
    const strapR = buildBodyRibbon(body, bodyMorphs, [
      [bustR[0], bustY + 0.065, bustR[2] - 0.005],
      [bustR[0] * 0.78, chestTopY - 0.02, bustR[2] - 0.04],
      [-0.036, neck[1] - 0.008, -0.022],
      [0.0, neck[1] - 0.012, -0.056],
    ], 0.009, 0.0035, skel);
    garments.bikini_top = mergeParts([cups, band, strapL, strapR]);
  }

  // ---- 2. Bikini Bottom (high-cut Brazilian briefs + side tie bands) ----
  {
    const bottom = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
      if (Math.abs(x) > 0.21 || y < crotchY - 0.025 || y > hipY + 0.055) return false;
      const frontCut = z >= 0 ? Math.abs(x) < 0.038 + smoothstep(crotchY, hipY + 0.03, y) * 0.135 : true;
      const backCut = z < 0 ? Math.abs(x) < 0.045 + smoothstep(crotchY, hipY + 0.01, y) * 0.145 : true;
      const sideBand = y > hipY + 0.012 && y < hipY + 0.036;
      return (frontCut && backCut) || sideBand;
    }, {
      offset: 0.0036, uvScale: [5, 5], smoothPasses: 2,
      trimBandFn: (x, y) => y > hipY + 0.020,
    });
    garments.bikini_bottom = bottom;
  }

  // ---- 3. Lace Bralette (delicate scalloped cups + wide lace underband + straps) ----
  {
    const bralette = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
      if (!isTorso(x) || y < underbustY - 0.026 || y > bustY + 0.072) return false;
      if (z < 0.01) return y > underbustY - 0.026 && y < underbustY + 0.028;
      return y < bustY + 0.072 - Math.abs(Math.abs(x) - bustL[0]) * 0.65;
    }, {
      offset: 0.0038, uvScale: [6, 6], smoothPasses: 2,
      trimBandFn: (x, y) => y < underbustY + 0.004 || y > bustY + 0.048,
    });
    const strapL = buildBodyRibbon(body, bodyMorphs, [
      [bustL[0], bustY + 0.064, bustL[2] - 0.01],
      [bustL[0] + 0.01, shoulderL[1] + 0.022, 0.008],
      [bustL[0], underbustY + 0.01, -0.095],
    ], 0.007, 0.003, skel);
    const strapR = buildBodyRibbon(body, bodyMorphs, [
      [bustR[0], bustY + 0.064, bustR[2] - 0.01],
      [bustR[0] - 0.01, shoulderL[1] + 0.022, 0.008],
      [bustR[0], underbustY + 0.01, -0.095],
    ], 0.007, 0.003, skel);
    garments.lace_bralette = mergeParts([bralette, strapL, strapR]);
  }

  // ---- 4. Lace Panties (high-waist lace briefs + scalloped trims) ----
  garments.lace_panties = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
    if (Math.abs(x) > 0.22 || y < crotchY - 0.02 || y > hipY + 0.078) return false;
    const t = smoothstep(crotchY, hipY + 0.015, y);
    if (z >= 0) return Math.abs(x) < 0.042 + t * 0.165;
    return Math.abs(x) < 0.056 + t * 0.165;
  }, {
    offset: 0.0034, uvScale: [6, 6], smoothPasses: 2,
    trimBandFn: (x, y) => y > hipY + 0.056 || (y < hipY - 0.04 && Math.abs(x) > 0.04),
  });

  // ---- 5. Cropped Halter Top ----
  {
    const halter = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
      if (!isTorso(x) || y < waistY + 0.02 || y > chestTopY - 0.025) return false;
      if (z >= 0) return Math.abs(x) < 0.175 - smoothstep(bustY, chestTopY, y) * 0.105;
      return y < underbustY + 0.055;
    }, {
      offset: 0.0052, uvScale: [3.2, 3.2], smoothPasses: 3,
      trimBandFn: (x, y) => y < waistY + 0.040 || y > chestTopY - 0.045,
    });
    garments.cropped_halter = halter;
  }

  // ---- 6. Off-Shoulder Sweater (cozy draped torso + upper arm bands!) ----
  garments.off_shoulder_sweater = extractSurfacePatch(body, bodyMorphs, (x, y) => {
    if (Math.abs(x) < 0.20) return y > waistY - 0.03 && y < bustY + 0.095;
    return Math.abs(x) < 0.34 && y > bustY - 0.04 && y < bustY + 0.092;
  }, {
    offset: 0.0082, uvScale: [3.0, 3.0], smoothPasses: 4,
    extraOffsetFn: (x, y, z) => (Math.abs(y - bustY) < 0.05 && z > 0.05 && Math.abs(x) < 0.04 ? 0.006 : 0),
    trimBandFn: (x, y) => y < waistY - 0.002 || y > bustY + 0.072,
  });

  // ---- 7. Sports Crop Top ----
  garments.sports_crop = extractSurfacePatch(body, bodyMorphs, (x, y, z) => {
    if (!isTorso(x) || y < underbustY - 0.035 || y > chestTopY - 0.015) return false;
    if (y > bustY + 0.06) return Math.abs(x) > 0.058 && Math.abs(x) < 0.145;
    return true;
  }, {
    offset: 0.0046, uvScale: [4.0, 4.0], smoothPasses: 2,
    trimBandFn: (x, y) => y < underbustY - 0.010,
  });

  // ---- 8. Pleated Mini Skirt (real 24-pleat tailored A-line geometry!) ----
  garments.pleated_mini_skirt = buildPleatedMiniSkirt(body, bodyMorphs, skel);

  // ---- 9. Leather Micro Shorts ----
  garments.leather_shorts = extractSurfacePatch(body, bodyMorphs, (x, y) => {
    return Math.abs(x) < 0.23 && y > crotchY - 0.088 && y < waistY - 0.005;
  }, {
    offset: 0.0050, uvScale: [3.0, 3.0], smoothPasses: 2,
    trimBandFn: (x, y) => y > waistY - 0.028 || y < crotchY - 0.068,
  });

  // ---- 10. Thigh-High Stockings + Garter Belt + 4 Straps! ----
  {
    const stockings = extractSurfacePatch(body, bodyMorphs, (x, y) => {
      return Math.abs(x) > 0.01 && Math.abs(x) < 0.30 && y > ankleL[1] - 0.06 && y < thighMidY + 0.08;
    }, {
      offset: 0.0026, uvScale: [4.0, 6.0], smoothPasses: 1,
      trimBandFn: (x, y) => y > thighMidY + 0.048,
    });
    const belt = extractSurfacePatch(body, bodyMorphs, (x, y) => {
      return Math.abs(x) < 0.22 && Math.abs(y - (hipY + 0.052)) < 0.018;
    }, {
      offset: 0.0042, uvScale: [5, 5], smoothPasses: 1, trimBandFn: () => true,
    });
    const straps = [];
    for (const [sx, zSign] of [[0.095, 1], [-0.095, 1], [0.095, -1], [-0.095, -1]]) {
      const zOff = zSign > 0 ? 0.098 : -0.105;
      straps.push(buildBodyRibbon(body, bodyMorphs, [
        [sx, hipY + 0.048, zOff],
        [sx * 1.06, hipY - 0.07, zOff * 1.02],
        [sx * 1.12, thighMidY + 0.062, zOff * 0.94],
      ], 0.010, 0.003, skel));
    }
    garments.thigh_highs_garters = mergeParts([stockings, belt, ...straps]);
  }

  // ---- 11. Bodycon Mini Dress ----
  {
    const dress = extractSurfacePatch(body, bodyMorphs, (x, y) => {
      return Math.abs(x) < 0.22 && y > thighMidY + 0.01 && y < bustY + 0.075;
    }, {
      offset: 0.0054, uvScale: [3.2, 3.2], smoothPasses: 3,
      extraOffsetFn: (x, y, z) => (Math.abs(y - bustY) < 0.05 && z > 0.05 && Math.abs(x) < 0.04 ? 0.007 : 0),
      trimBandFn: (x, y) => y < thighMidY + 0.036 || y > bustY + 0.052,
    });
    const strapL = buildBodyRibbon(body, bodyMorphs, [
      [bustL[0], bustY + 0.068, bustL[2] - 0.01],
      [bustL[0] + 0.008, shoulderL[1] + 0.022, 0.008],
      [bustL[0], bustY + 0.06, -0.095],
    ], 0.007, 0.003, skel);
    const strapR = buildBodyRibbon(body, bodyMorphs, [
      [bustR[0], bustY + 0.068, bustR[2] - 0.01],
      [bustR[0] - 0.008, shoulderL[1] + 0.022, 0.008],
      [bustR[0], bustY + 0.06, -0.095],
    ], 0.007, 0.003, skel);
    garments.bodycon_dress = mergeParts([dress, strapL, strapR]);
  }

  // ---- 12. Satin Slip Dress ----
  {
    const slip = extractSurfacePatch(body, bodyMorphs, (x, y) => {
      return Math.abs(x) < 0.23 && y > thighMidY - 0.07 && y < bustY + 0.070;
    }, {
      offset: 0.0068, uvScale: [2.8, 2.8], smoothPasses: 4,
      extraOffsetFn: (x, y, z) => smoothstep(hipY, thighMidY - 0.07, y) * 0.014,
      trimBandFn: (x, y) => y < thighMidY - 0.04 || y > bustY + 0.048,
    });
    const strapL = buildBodyRibbon(body, bodyMorphs, [
      [bustL[0] * 0.95, bustY + 0.062, bustL[2] - 0.01],
      [bustL[0] + 0.008, shoulderL[1] + 0.022, 0.008],
      [bustL[0], bustY + 0.045, -0.095],
    ], 0.0055, 0.0025, skel);
    const strapR = buildBodyRibbon(body, bodyMorphs, [
      [bustR[0] * 0.95, bustY + 0.062, bustR[2] - 0.01],
      [bustR[0] - 0.008, shoulderL[1] + 0.022, 0.008],
      [bustR[0], bustY + 0.045, -0.095],
    ], 0.0055, 0.0025, skel);
    garments.satin_slip_dress = mergeParts([slip, strapL, strapR]);
  }

  // ---- 13. Strappy Heels ----
  garments.strappy_heels = buildStrappyHeels(body, bodyMorphs, skel);

  // ---- 14. Ankle Boots ----
  garments.ankle_boots = extractSurfacePatch(body, bodyMorphs, (x, y) => y < ankleL[1] + 0.145, {
    offset: 0.0065, uvScale: [4.5, 4.5], smoothPasses: 2,
    trimBandFn: (x, y) => y < 0.028 || y > ankleL[1] + 0.125,
  });

  // ---- 15. Velvet Choker ----
  garments.velvet_choker = buildChoker(body, bodyMorphs, skel);

  // ---- 16. Cat-Eye Glasses ----
  garments.cat_eye_glasses = buildGlasses(body, bodyMorphs, skel);

  return garments;
}

// ============================================================================
// 8. GLB 2.0 Binary Writer (with sparse morph target support!)
// ============================================================================
class GlbWriter {
  constructor() {
    this.chunks = [];
    this.byteLen = 0;
    this.bufferViews = [];
    this.accessors = [];
  }
  _pad4() {
    const rem = this.byteLen & 3;
    if (rem) {
      const pad = Buffer.alloc(4 - rem);
      this.chunks.push(pad);
      this.byteLen += pad.length;
    }
  }
  addBufferView(typedArray, target) {
    this._pad4();
    const buf = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const bvIdx = this.bufferViews.length;
    const bv = { buffer: 0, byteOffset: this.byteLen, byteLength: buf.length };
    if (target) bv.target = target;
    this.bufferViews.push(bv);
    this.chunks.push(buf);
    this.byteLen += buf.length;
    return bvIdx;
  }
  addAccessor(typedArray, type, componentType, target, opts = {}) {
    const bv = this.addBufferView(typedArray, target);
    const numComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const count = typedArray.length / numComp;
    const acc = { bufferView: bv, componentType, count, type };
    if (opts.minMax && count > 0) {
      const min = new Array(numComp).fill(Infinity);
      const max = new Array(numComp).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < numComp; k++) {
          const val = typedArray[i * numComp + k];
          if (val < min[k]) min[k] = val;
          if (val > max[k]) max[k] = val;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = this.accessors.length;
    this.accessors.push(acc);
    return idx;
  }
  /**
   * Add a sparse glTF 2.0 VEC3 Float32 morph target accessor!
   * Drops vertices with delta magnitude < threshold (shrinks GLB by ~88%).
   */
  addSparseMorphAccessor(denseVec3, threshold = 0.00018) {
    const nV = denseVec3.length / 3;
    const idxList = [];
    const valList = [];
    const min = [0, 0, 0], max = [0, 0, 0];
    const thr2 = threshold * threshold;
    for (let i = 0; i < nV; i++) {
      const x = denseVec3[i * 3], y = denseVec3[i * 3 + 1], z = denseVec3[i * 3 + 2];
      if (x * x + y * y + z * z >= thr2) {
        idxList.push(i);
        valList.push(x, y, z);
        if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
        if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
        if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
      }
    }
    if (idxList.length === 0) {
      // Empty zero morph target (tiny 0-byte sparse fallback)
      const z = new Float32Array(nV * 3);
      return this.addAccessor(z, "VEC3", 5126, 34962, { minMax: true });
    }
    const useU16 = idxList[idxList.length - 1] < 65535;
    const idxArr = useU16 ? new Uint16Array(idxList) : new Uint32Array(idxList);
    const valArr = new Float32Array(valList);
    const idxBv = this.addBufferView(idxArr);
    const valBv = this.addBufferView(valArr);
    const acc = {
      componentType: 5126,
      count: nV,
      type: "VEC3",
      min,
      max,
      sparse: {
        count: idxList.length,
        indices: { bufferView: idxBv, componentType: useU16 ? 5123 : 5125 },
        values: { bufferView: valBv },
      },
    };
    const aIdx = this.accessors.length;
    this.accessors.push(acc);
    return aIdx;
  }
  build(json) {
    this._pad4();
    const binBuf = Buffer.concat(this.chunks);
    json.asset = { version: "2.0", generator: "AvatarStudio GLB Compiler v2" };
    json.buffers = [{ byteLength: binBuf.length }];
    json.bufferViews = this.bufferViews;
    json.accessors = this.accessors;

    let jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
    const jPad = (4 - (jsonBuf.length & 3)) & 3;
    if (jPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jPad, 0x20)]);

    const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0); // "glTF"
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHead = Buffer.alloc(8);
    jsonHead.writeUInt32LE(jsonBuf.length, 0);
    jsonHead.writeUInt32LE(0x4e4f534a, 4); // "JSON"

    const binHead = Buffer.alloc(8);
    binHead.writeUInt32LE(binBuf.length, 0);
    binHead.writeUInt32LE(0x004e4942, 4); // "BIN\0"

    return Buffer.concat([header, jsonHead, jsonBuf, binHead, binBuf]);
  }
}

function addSkeletonNodes(writer, skel) {
  const nodes = [];
  const childrenMap = skel.bones.map(() => []);
  skel.bones.forEach((b, i) => {
    if (b.parent >= 0) childrenMap[b.parent].push(i);
  });
  const ibm = new Float32Array(skel.bones.length * 16);
  skel.bones.forEach((b, i) => {
    const parentPos = b.parent >= 0 ? skel.bones[b.parent].worldPos : [0, 0, 0];
    const rel = v3Sub(b.worldPos, parentPos);
    const node = { name: b.name, translation: rel.map((v) => +v.toFixed(6)) };
    if (childrenMap[i].length) node.children = childrenMap[i];
    nodes.push(node);
    // Inverse bind matrix = translation(-worldPos)
    const m = mat4Translate(-b.worldPos[0], -b.worldPos[1], -b.worldPos[2]);
    ibm.set(m, i * 16);
  });
  const ibmAcc = writer.addAccessor(ibm, "MAT4", 5126, undefined);
  return {
    nodes,
    skin: {
      inverseBindMatrices: ibmAcc,
      skeleton: 0,
      joints: skel.bones.map((_, i) => i),
    },
  };
}

function writeBaseGlb(outPath, body, eyeMeshes, extraMeshes, morphNames, bodyMorphsSub, skel) {
  const w = new GlbWriter();
  const { nodes, skin } = addSkeletonNodes(w, skel);
  const materials = [
    { name: "Skin", pbrMetallicRoughness: { baseColorFactor: [0.95, 0.80, 0.72, 1], metallicFactor: 0, roughnessFactor: 0.48 } },
    { name: "Eyes_Iris", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.14 } },
    { name: "Eyes_Cornea", alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.12], metallicFactor: 0, roughnessFactor: 0.02 } },
    { name: "Eyelashes", alphaMode: "MASK", alphaCutoff: 0.35, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.06, 0.04, 0.04, 1], metallicFactor: 0, roughnessFactor: 0.55 } },
    { name: "Teeth", pbrMetallicRoughness: { baseColorFactor: [0.96, 0.94, 0.90, 1], metallicFactor: 0, roughnessFactor: 0.25 } },
    { name: "Tongue", pbrMetallicRoughness: { baseColorFactor: [0.78, 0.36, 0.38, 1], metallicFactor: 0, roughnessFactor: 0.32 } },
  ];

  const meshes = [];
  const meshNodes = [];

  // 1. Main High-Density Loop-Subdivided Body Mesh (with ALL 34 sparse morph targets!)
  const bPos = w.addAccessor(body.positions, "VEC3", 5126, 34962, { minMax: true });
  const bNrm = w.addAccessor(body.normals, "VEC3", 5126, 34962);
  const bUv = w.addAccessor(body.uv, "VEC2", 5126, 34962);
  const bJnt = w.addAccessor(body.skinIndex, "VEC4", 5123, 34962);
  const bWt = w.addAccessor(body.skinWeight, "VEC4", 5126, 34962);
  const bIdx = w.addAccessor(body.indices, "SCALAR", 5125, 34963);
  const targets = morphNames.map((name) => ({ POSITION: w.addSparseMorphAccessor(bodyMorphsSub[name], 0.00018) }));
  meshes.push({
    name: "Body",
    extras: { targetNames: morphNames },
    primitives: [{
      attributes: { POSITION: bPos, NORMAL: bNrm, TEXCOORD_0: bUv, JOINTS_0: bJnt, WEIGHTS_0: bWt },
      indices: bIdx,
      material: 0,
      targets,
    }],
  });
  meshNodes.push({ name: "Body", mesh: 0, skin: 0 });

  // Helper to append simple skinned sub-mesh
  const addSub = (name, m, matIdx, withEyeMorph = false) => {
    const pAcc = w.addAccessor(m.positions, "VEC3", 5126, 34962, { minMax: true });
    const nAcc = w.addAccessor(m.normals, "VEC3", 5126, 34962);
    const uAcc = w.addAccessor(m.uv, "VEC2", 5126, 34962);
    const jAcc = w.addAccessor(m.skinIndex, "VEC4", 5123, 34962);
    const wAcc = w.addAccessor(m.skinWeight, "VEC4", 5126, 34962);
    const iAcc = w.addAccessor(m.indices, "SCALAR", 5125, 34963);
    const prim = {
      attributes: { POSITION: pAcc, NORMAL: nAcc, TEXCOORD_0: uAcc, JOINTS_0: jAcc, WEIGHTS_0: wAcc },
      indices: iAcc,
      material: matIdx,
    };
    const meshObj = { name, primitives: [prim] };
    if (withEyeMorph && m.morphs) {
      const mNames = Object.keys(m.morphs);
      meshObj.extras = { targetNames: mNames };
      prim.targets = mNames.map((k) => ({ POSITION: w.addSparseMorphAccessor(m.morphs[k], 0.0001) }));
    }
    const meshIdx = meshes.length;
    meshes.push(meshObj);
    meshNodes.push({ name, mesh: meshIdx, skin: 0 });
  };

  addSub("Eyes_Iris", eyeMeshes.iris, 1);
  addSub("Eyes_Cornea", eyeMeshes.cornea, 2);
  if (extraMeshes.eyelashes) addSub("Eyelashes", extraMeshes.eyelashes, 3, true);
  if (extraMeshes.teeth) addSub("Teeth", extraMeshes.teeth, 4);
  if (extraMeshes.tongue) addSub("Tongue", extraMeshes.tongue, 5);

  const rootChildren = [0, ...meshNodes.map((_, i) => nodes.length + i)];
  const sceneRootIdx = nodes.length + meshNodes.length;
  nodes.push(...meshNodes, { name: "AvatarRoot", children: rootChildren });

  const glb = w.build({
    scene: 0,
    scenes: [{ nodes: [sceneRootIdx] }],
    nodes,
    meshes,
    materials,
    skins: [skin],
  });
  fs.writeFileSync(outPath, glb);
  return glb.length;
}

function writeGarmentGlb(outPath, name, g, skel) {
  const w = new GlbWriter();
  const { nodes, skin } = addSkeletonNodes(w, skel);
  const materials = [
    { name: `${name}_primary`, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.85, 0.25, 0.42, 1], metallicFactor: 0.05, roughnessFactor: 0.55 } },
    { name: `${name}_trim`, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.95, 0.90, 0.88, 1], metallicFactor: 0.12, roughnessFactor: 0.45 } },
  ];
  const pAcc = w.addAccessor(g.positions, "VEC3", 5126, 34962, { minMax: true });
  const nAcc = w.addAccessor(g.normals, "VEC3", 5126, 34962);
  const uAcc = w.addAccessor(g.uv, "VEC2", 5126, 34962);
  const jAcc = w.addAccessor(g.skinIndex, "VEC4", 5123, 34962);
  const wAcc = w.addAccessor(g.skinWeight, "VEC4", 5126, 34962);

  const morphNames = BODY_MORPH_KEYS.filter((k) => g.morphs[k]);
  const targets = morphNames.map((k) => ({ POSITION: w.addSparseMorphAccessor(g.morphs[k], 0.00018) }));

  const prims = [];
  if (g.primaryIndices.length) {
    prims.push({
      attributes: { POSITION: pAcc, NORMAL: nAcc, TEXCOORD_0: uAcc, JOINTS_0: jAcc, WEIGHTS_0: wAcc },
      indices: w.addAccessor(g.primaryIndices, "SCALAR", 5125, 34963),
      material: 0,
      targets,
    });
  }
  if (g.trimIndices.length) {
    prims.push({
      attributes: { POSITION: pAcc, NORMAL: nAcc, TEXCOORD_0: uAcc, JOINTS_0: jAcc, WEIGHTS_0: wAcc },
      indices: w.addAccessor(g.trimIndices, "SCALAR", 5125, 34963),
      material: 1,
      targets,
    });
  }
  const meshNodeIdx = nodes.length;
  nodes.push({ name, mesh: 0, skin: 0 });
  const glb = w.build({
    scene: 0,
    scenes: [{ nodes: [0, meshNodeIdx] }],
    nodes,
    meshes: [{ name, extras: { targetNames: morphNames }, primitives: prims }],
    materials,
    skins: [skin],
  });
  fs.writeFileSync(outPath, glb);
  return glb.length;
}

function writeAccessoryItemGlb(outPath, name, item, skel, srcPosMeters, alphaMode = "MASK", boneName = "head") {
  const fitM = fitSourceItemToMeters(item, srcPosMeters, 10);
  const skin = itemSkinFromBase(skel._srcJoints, skel._srcWeights, item.refs, item.weights);
  const nS = item.info.vertexCount;
  const srcPosT = new Float32Array(nS * 3);
  for (let v = 0; v < nS; v++) {
    const p = [fitM[v * 3], fitM[v * 3 + 1], fitM[v * 3 + 2]];
    let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 4; k++) {
      const wt = skin.weights[v * 4 + k];
      if (!wt) continue;
      const tp = transformPoint(skel.mats[skin.joints[v * 4 + k]], p);
      ox += tp[0] * wt; oy += tp[1] * wt; oz += tp[2] * wt;
    }
    srcPosT[v * 3] = ox; srcPosT[v * 3 + 1] = oy + skel.groundShift; srcPosT[v * 3 + 2] = oz;
  }

  // Expand source vertices -> render vertices via item.source so indices & UVs align 1:1!
  const nR = item.source.length;
  const pos = new Float32Array(nR * 3);
  for (let r = 0; r < nR; r++) {
    const s = item.source[r] * 3;
    pos[r * 3] = srcPosT[s];
    pos[r * 3 + 1] = srcPosT[s + 1];
    pos[r * 3 + 2] = srcPosT[s + 2];
  }
  const idx = item.indices;
  const nrm = computeSmoothNormals(pos, idx, item.source, nS);

  const bIdx = skel.idx[boneName];
  const jnt = new Uint16Array(nR * 4);
  const wt = new Float32Array(nR * 4);
  for (let r = 0; r < nR; r++) { jnt[r * 4] = bIdx; wt[r * 4] = 1; }

  const w = new GlbWriter();
  const { nodes, skin: gSkin } = addSkeletonNodes(w, skel);
  const meshNodeIdx = nodes.length;
  nodes.push({ name, mesh: 0, skin: 0 });
  const mat = {
    name,
    doubleSided: true,
    alphaMode,
    pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.04, roughnessFactor: 0.42 },
  };
  if (alphaMode === "MASK") mat.alphaCutoff = 0.28;
  const glb = w.build({
    scene: 0,
    scenes: [{ nodes: [0, meshNodeIdx] }],
    nodes,
    meshes: [{
      name,
      primitives: [{
        attributes: {
          POSITION: w.addAccessor(pos, "VEC3", 5126, 34962, { minMax: true }),
          NORMAL: w.addAccessor(nrm, "VEC3", 5126, 34962),
          TEXCOORD_0: w.addAccessor(item.uv, "VEC2", 5126, 34962),
          JOINTS_0: w.addAccessor(jnt, "VEC4", 5123, 34962),
          WEIGHTS_0: w.addAccessor(wt, "VEC4", 5126, 34962),
        },
        indices: w.addAccessor(idx, "SCALAR", 5125, 34963),
        material: 0,
      }],
    }],
    materials: [mat],
    skins: [gSkin],
  });
  fs.writeFileSync(outPath, glb);
  return glb.length;
}

// ============================================================================
// 9. Compile Everything!
// ============================================================================
function buildBase(ds, cfg) {
  console.log(`\n=== Building ${cfg.id} ===`);
  const srcPos = evalMacros(ds, cfg.body, cfg.face);
  const adj = buildSourceAdjacency(ds.N, ds.source, ds.indices);

  // Gentle volume-preserving Taubin smoothing (softer cheeks/shoulders/torso, crisp lips/eyes!)
  taubinSmooth(srcPos, adj, 3, 0.40, -0.42, (i, x, y, z) => {
    // Keep eyelids, lips, nostrils slightly crisper
    if (y > 0.62 && z > 0.06 && Math.abs(x) < 0.065) return 0.35;
    return 1.0;
  });

  const skel = buildSkeletonAndTPose(ds, srcPos);
  skel._srcJoints = ds.joints;
  skel._srcWeights = ds.weights;

  const srcMorphs = buildBodyAndFaceMorphs(ds, skel, adj, cfg.isFemale);

  // 1->4 Loop smooth subdivision (~107k silky-smooth triangles!)
  const sub = buildLoopSubdivision(
    skel.srcTPose, ds.indices, ds.source, ds.uv,
    ds.joints, ds.weights, ds.N
  );
  skel.addSoftWeights(sub.skinIndex, sub.skinWeight, sub.positions, cfg.isFemale);
  sub.normals = computeSmoothNormals(sub.positions, sub.indices, sub.subSourceId, sub.uniqueSrcCount);

  // Subdivide all 34 morph target delta fields linearly to match the Loop-subdivided mesh
  const morphNames = Object.keys(srcMorphs);
  const subMorphs = {};
  for (const k of morphNames) {
    subMorphs[k] = sub.evalLinearField(srcMorphs[k]);
  }

  // Build multi-layered eyes (iris sphere + refractive outer cornea dome)
  const eyeMeshes = buildEyeSubMeshes(skel, cfg.isFemale);

  // Convert eyelashes, teeth, tongue fitted to this base (expanding source -> render verts via it.source!)
  const fitHeadMesh = (itemId, extraZ = 0, withMorphs = false) => {
    const it = loadSourceItem(itemId);
    const fitM = fitSourceItemToMeters(it, srcPos, 10);
    const nS = it.info.vertexCount;
    const srcPosT = new Float32Array(nS * 3);
    const skin = itemSkinFromBase(ds.joints, ds.weights, it.refs, it.weights);
    for (let v = 0; v < nS; v++) {
      const p = [fitM[v * 3], fitM[v * 3 + 1], fitM[v * 3 + 2]];
      let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) {
        const w = skin.weights[v * 4 + k];
        if (!w) continue;
        const tp = transformPoint(skel.mats[skin.joints[v * 4 + k]], p);
        ox += tp[0] * w; oy += tp[1] * w; oz += tp[2] * w;
      }
      srcPosT[v * 3] = ox; srcPosT[v * 3 + 1] = oy + skel.groundShift; srcPosT[v * 3 + 2] = oz + extraZ;
    }
    const nR = it.source.length;
    const pos = new Float32Array(nR * 3);
    for (let r = 0; r < nR; r++) {
      const s = it.source[r] * 3;
      pos[r * 3] = srcPosT[s];
      pos[r * 3 + 1] = srcPosT[s + 1];
      pos[r * 3 + 2] = srcPosT[s + 2];
    }
    const jnt = new Uint16Array(nR * 4);
    const wt = new Float32Array(nR * 4);
    const hBone = skel.idx.head;
    for (let r = 0; r < nR; r++) { jnt[r * 4] = hBone; wt[r * 4] = 1; }
    const out = {
      positions: pos,
      normals: computeSmoothNormals(pos, it.indices, it.source, nS),
      uv: it.uv,
      indices: it.indices,
      skinIndex: jnt,
      skinWeight: wt,
    };
    if (withMorphs) {
      out.morphs = {};
      for (const mk of ["blink", "blinkLeft", "blinkRight", "eyeSize", "eyeTilt", "surprised"]) {
        const bm = srcMorphs[mk];
        if (!bm) continue;
        const mdSrc = new Float32Array(nS * 3);
        for (let v = 0; v < nS; v++) {
          for (let r = 0; r < 3; r++) {
            const rw = it.weights[v * 3 + r];
            const b = it.refs[v * 3 + r] * 3;
            if (rw) for (let k = 0; k < 3; k++) mdSrc[v * 3 + k] += rw * bm[b + k];
          }
        }
        const md = new Float32Array(nR * 3);
        for (let r = 0; r < nR; r++) {
          const s = it.source[r] * 3;
          md[r * 3] = mdSrc[s];
          md[r * 3 + 1] = mdSrc[s + 1];
          md[r * 3 + 2] = mdSrc[s + 2];
        }
        out.morphs[mk] = md;
      }
    }
    return out;
  };

  const extras = {
    eyelashes: fitHeadMesh("eyelashes01", 0.0005, true),
    teeth: fitHeadMesh("teeth_front"),
    tongue: fitHeadMesh("tongue01"),
  };

  const bytes = writeBaseGlb(
    path.join(OUT_BASES, `${cfg.id}.glb`),
    sub, eyeMeshes, extras, morphNames, subMorphs, skel
  );
  console.log(`  Wrote ${cfg.id}.glb (${(bytes / 1024 / 1024).toFixed(2)} MB, ${sub.indices.length / 3} tris, ${sub.vertCount} verts, ${morphNames.length} morph targets, ${skel.bones.length} bones)`);

  return { skel, sub, subMorphs, srcPos, morphNames };
}

console.log("Loading CC0 source dataset for offline GLB compilation...");
const ds = loadSourceDataset();

const femaleResult = buildBase(ds, {
  id: "female_base",
  isFemale: true,
  body: { gender: 0.0, age: 0.43, muscle: 0.36, weight: 0.39, race: { asian: 0.38, caucasian: 0.54, african: 0.08 } },
  face: {
    eyeSize: 0.65, noseSize: -0.35, noseWidth: -0.28, noseDepth: -0.12, noseTip: 0.22,
    headWidth: -0.14, headLength: -0.14, chinWidth: -0.40, chinProminent: -0.14,
    cheekbones: 0.22, lips: 0.40, mouthWidth: -0.22,
  },
});

const maleResult = buildBase(ds, {
  id: "male_base",
  isFemale: false,
  body: { gender: 1.0, age: 0.45, muscle: 0.68, weight: 0.40, race: { asian: 0.32, caucasian: 0.60, african: 0.08 } },
  face: {
    eyeSize: 0.28, noseSize: -0.10, noseWidth: -0.16, noseDepth: 0.10,
    headWidth: -0.08, headLength: -0.04, chinWidth: -0.14, chinProminent: 0.14,
    cheekbones: 0.26, lips: 0.18, mouthWidth: -0.10,
  },
});

// Build hair & eyebrow GLBs fitted cleanly to female head (and works on male too)
console.log("\n=== Building Hair & Eyebrow GLBs ===");
const HAIR_LIST = [
  { id: "toigo_blunt_bob_with_bangs", label: "Blunt Bob w/ Bangs", tex: "toigo_blunt_bob_with_bangs.webp" },
  { id: "long01", label: "Long Flowing", tex: "long01.webp" },
  { id: "ponytail01", label: "High Ponytail", tex: "ponytail01.webp" },
  { id: "toigo_curled_under_bob_with_bangs", label: "Curled Bob", tex: "toigo_curled_under_bob_with_bangs.webp" },
  { id: "bob01", label: "Classic Bob", tex: "bob01.webp" },
  { id: "cortu_short_messy_hair", label: "Short Messy", tex: "cortu_short_messy_hair.webp" },
];
for (const h of HAIR_LIST) {
  const it = loadSourceItem(h.id);
  const b = writeAccessoryItemGlb(path.join(OUT_HAIR, `${h.id}.glb`), h.id, it, femaleResult.skel, femaleResult.srcPos, "MASK", "head");
  const bm = writeAccessoryItemGlb(path.join(OUT_HAIR, `male_${h.id}.glb`), `male_${h.id}`, it, maleResult.skel, maleResult.srcPos, "MASK", "head");
  console.log(`  hair/${h.id}.glb (${(b / 1024).toFixed(0)} KB) | male (${(bm / 1024).toFixed(0)} KB)`);
}

const BROW_LIST = [
  { id: "eyebrow002", label: "Soft Arch", tex: "eyebrow002.webp" },
  { id: "eyebrow004", label: "Sleek Wing", tex: "eyebrow004.webp" },
  { id: "eyebrow006", label: "Defined Bold", tex: "eyebrow006.webp" },
  { id: "eyebrow008", label: "Natural Full", tex: "eyebrow008.webp" },
];
for (const br of BROW_LIST) {
  const it = loadSourceItem(br.id);
  const b = writeAccessoryItemGlb(path.join(OUT_BROWS, `${br.id}.glb`), br.id, it, femaleResult.skel, femaleResult.srcPos, "BLEND", "head");
  writeAccessoryItemGlb(path.join(OUT_BROWS, `male_${br.id}.glb`), `male_${br.id}`, it, maleResult.skel, maleResult.srcPos, "BLEND", "head");
  console.log(`  eyebrows/${br.id}.glb (${(b / 1024).toFixed(0)} KB)`);
}

// Build ALL 16 Skinned Wardrobe GLBs with exact 59-bone skeleton & ALL 11 body morph targets!
console.log("\n=== Building Skinned Wardrobe GLBs ===");
const garments = buildWardrobeSet(femaleResult.sub, femaleResult.subMorphs, femaleResult.skel);
const WARDROBE_META = {
  bikini_top:          { label: "Triangle Bikini Top", category: "lingerie", slot: "top", defaultPrimary: "#e03e6b", defaultTrim: "#f5d0dc", defaultFinish: "satin", defaultOpacity: 1.0 },
  bikini_bottom:       { label: "Brazilian Bikini Bottom", category: "lingerie", slot: "bottom", defaultPrimary: "#e03e6b", defaultTrim: "#f5d0dc", defaultFinish: "satin", defaultOpacity: 1.0 },
  lace_bralette:       { label: "Lace Bralette", category: "lingerie", slot: "top", defaultPrimary: "#1d1b22", defaultTrim: "#d99ab2", defaultFinish: "lace", defaultOpacity: 0.92 },
  lace_panties:        { label: "Lace High-Waist Briefs", category: "lingerie", slot: "bottom", defaultPrimary: "#1d1b22", defaultTrim: "#d99ab2", defaultFinish: "lace", defaultOpacity: 0.92 },
  cropped_halter:      { label: "Cropped Halter Top", category: "tops", slot: "top", defaultPrimary: "#f2eff5", defaultTrim: "#d8ccd8", defaultFinish: "cotton", defaultOpacity: 1.0 },
  off_shoulder_sweater:{ label: "Off-Shoulder Sweater", category: "tops", slot: "top", defaultPrimary: "#c4a3b5", defaultTrim: "#e8d5de", defaultFinish: "cotton", defaultOpacity: 1.0 },
  sports_crop:         { label: "Racerback Crop", category: "tops", slot: "top", defaultPrimary: "#242731", defaultTrim: "#8fa7d6", defaultFinish: "cotton", defaultOpacity: 1.0 },
  pleated_mini_skirt:  { label: "Pleated Mini Skirt", category: "bottoms", slot: "bottom", defaultPrimary: "#212028", defaultTrim: "#b99aa8", defaultFinish: "cotton", defaultOpacity: 1.0 },
  leather_shorts:      { label: "Leather Micro Shorts", category: "bottoms", slot: "bottom", defaultPrimary: "#1c191d", defaultTrim: "#4a3f4d", defaultFinish: "leather", defaultOpacity: 1.0 },
  thigh_highs_garters: { label: "Thigh-Highs & Garters", category: "bottoms", slot: "legs", defaultPrimary: "#1b181f", defaultTrim: "#c89cb0", defaultFinish: "sheer", defaultOpacity: 0.78 },
  bodycon_dress:       { label: "Bodycon Mini Dress", category: "full", slot: "outfit", defaultPrimary: "#7d2240", defaultTrim: "#e0b6c6", defaultFinish: "satin", defaultOpacity: 1.0 },
  satin_slip_dress:    { label: "Satin Slip Dress", category: "full", slot: "outfit", defaultPrimary: "#d8c4d2", defaultTrim: "#f5edf2", defaultFinish: "satin", defaultOpacity: 1.0 },
  strappy_heels:       { label: "Strappy Stiletto Heels", category: "footwear", slot: "shoes", defaultPrimary: "#1e1a1f", defaultTrim: "#d4af78", defaultFinish: "latex", defaultOpacity: 1.0 },
  ankle_boots:         { label: "Heeled Ankle Boots", category: "footwear", slot: "shoes", defaultPrimary: "#1d1a1f", defaultTrim: "#3e3742", defaultFinish: "leather", defaultOpacity: 1.0 },
  velvet_choker:       { label: "Velvet Choker & O-Ring", category: "accessories", slot: "neck", defaultPrimary: "#19171d", defaultTrim: "#e2c388", defaultFinish: "cotton", defaultOpacity: 1.0 },
  cat_eye_glasses:     { label: "Cat-Eye Glasses", category: "accessories", slot: "face", defaultPrimary: "#1a181e", defaultTrim: "#88a4c8", defaultFinish: "latex", defaultOpacity: 0.55 },
};

const wardrobeCatalog = [];
for (const [id, g] of Object.entries(garments)) {
  const bytes = writeGarmentGlb(path.join(OUT_WARDROBE, `${id}.glb`), id, g, femaleResult.skel);
  const meta = WARDROBE_META[id];
  wardrobeCatalog.push({ id, file: `wardrobe/${id}.glb`, ...meta, bytes });
  console.log(`  wardrobe/${id}.glb (${(bytes / 1024).toFixed(0)} KB, ${(g.primaryIndices.length + g.trimIndices.length) / 3} tris)`);
}

fs.writeFileSync(path.join(OUT_WARDROBE, "manifest.json"), JSON.stringify({
  version: 2,
  items: wardrobeCatalog,
  hair: HAIR_LIST.map((h) => ({ ...h, file: `hair/${h.id}.glb`, texture: `textures/${h.tex}` })),
  eyebrows: BROW_LIST.map((b) => ({ ...b, file: `eyebrows/${b.id}.glb`, texture: `textures/${b.tex}` })),
}, null, 2));

fs.writeFileSync(path.join(OUT_BASES, "manifest.json"), JSON.stringify({
  version: 2,
  bases: [
    {
      id: "female_base",
      label: "Stylized Female",
      description: "High-density Loop-subdivided female rig with smooth anatomy, refractive eyes & soft-body bones",
      file: "bases/female_base.glb",
      skinTexture: "textures/skin_young_caucasian_female.jpg",
      skinTextureWarm: "textures/skin_young_african_female.jpg",
      skinTextureAsian: "textures/skin_young_asian_female.jpg",
      defaults: { bustSize: 0.48, bustTeardrop: 0.35, bustSpacing: 0.15, waistTaper: 0.52, hipCurve: 0.46, gluteProjection: 0.50, gluteLift: 0.40, thighFullness: 0.32, muscleTone: 0.25, height: 0.0, anatomyDetail: 0.55 },
    },
    {
      id: "athletic_female",
      label: "Athletic Goddess",
      description: "Sculpted hourglass figure with toned muscle definition, elevated curves & radiant glow",
      file: "bases/female_base.glb",
      skinTexture: "textures/skin_young_caucasian_female.jpg",
      skinTextureWarm: "textures/skin_young_african_female.jpg",
      skinTextureAsian: "textures/skin_young_asian_female.jpg",
      defaults: { bustSize: 0.68, bustTeardrop: 0.22, bustSpacing: 0.25, waistTaper: 0.72, hipCurve: 0.64, gluteProjection: 0.78, gluteLift: 0.68, thighFullness: 0.48, muscleTone: 0.80, height: 0.35, anatomyDetail: 0.65 },
    },
    {
      id: "male_base",
      label: "Stylized Male",
      description: "High-density Loop-subdivided athletic male rig with broad shoulders & calibrated anatomy",
      file: "bases/male_base.glb",
      skinTexture: "textures/skin_young_caucasian_male.jpg",
      skinTextureWarm: "textures/skin_young_african_male.jpg",
      skinTextureAsian: "textures/skin_young_asian_male.jpg",
      defaults: { bustSize: 0.0, bustTeardrop: 0.0, bustSpacing: 0.0, waistTaper: 0.18, hipCurve: 0.0, gluteProjection: 0.22, gluteLift: 0.25, thighFullness: 0.25, muscleTone: 0.62, height: 0.45, anatomyDetail: 0.50 },
    },
  ],
  bones: femaleResult.skel.bones.map((b) => b.name),
  humanoid: ds.rig.humanoid,
  softBodyBones: ["bust_l", "bust_r", "glute_l", "glute_r"],
  morphTargets: femaleResult.morphNames,
  bodyMorphKeys: BODY_MORPH_KEYS,
}, null, 2));

console.log("\n✅ Done! All studio GLB bases, hair, eyebrows, and skinned wardrobe garments compiled cleanly.");
