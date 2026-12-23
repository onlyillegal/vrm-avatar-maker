// Fast watertight 1->4 PN-Triangle / Loop smooth subdivision engine for the base human mesh.
// Takes ~26,756 MakeHuman triangles -> ~107,024 smooth triangles while keeping UV seams watertight
// (edge positions & normals interpolate from welded `source` vertex indices, while UVs interpolate
// from render vertex indices). Precomputes the split graph once at load so slider drags update
// positions, normals, and face morph targets in a few milliseconds with zero topology rebuild.

/**
 * Build a reusable 1->4 subdivision graph for the base mesh.
 * `body`: { source: Uint32Array, uv: Float32Array, indices: Uint32Array }
 * `baseJoints`: Uint16Array(N * 4), `baseWeights`: Float32Array(N * 4)
 * `faceShapes`: { [name]: Float32Array(N * 3) } (meters, dense per source vertex)
 */
export function buildSubdivision(body, baseJoints, baseWeights, faceShapes = {}, unitsPerMeter = 10) {
  const { source, uv, indices } = body;
  const origVertCount = source.length;
  const origTriCount = indices.length / 3;

  // Map render edge (minR, maxR) -> new child render vertex index
  const edgeMap = new Map();
  const childPosA = []; // source vertex A
  const childPosB = []; // source vertex B
  const childUvA = [];  // render vertex A (for UV interpolation)
  const childUvB = [];  // render vertex B

  const getEdgeVert = (r0, r1) => {
    const a = r0 < r1 ? r0 : r1;
    const b = r0 < r1 ? r1 : r0;
    const key = a * 65536 + b;
    let id = edgeMap.get(key);
    if (id !== undefined) return id;
    id = origVertCount + childPosA.length;
    edgeMap.set(key, id);
    childPosA.push(source[a]);
    childPosB.push(source[b]);
    childUvA.push(a);
    childUvB.push(b);
    return id;
  };

  // Pre-build 4 child triangles per original triangle.
  const subIndices = new Uint32Array(origTriCount * 12);
  // Store source triangle index (0..origTriCount-1) for each of the 4 child triangles (for garment masking).
  const triSourceVerts = new Uint32Array(origTriCount * 3);
  for (let t = 0; t < origTriCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    triSourceVerts[t * 3] = source[i0];
    triSourceVerts[t * 3 + 1] = source[i1];
    triSourceVerts[t * 3 + 2] = source[i2];

    const m01 = getEdgeVert(i0, i1);
    const m12 = getEdgeVert(i1, i2);
    const m20 = getEdgeVert(i2, i0);

    const o = t * 12;
    subIndices[o]     = i0;  subIndices[o + 1]  = m01; subIndices[o + 2]  = m20;
    subIndices[o + 3] = i1;  subIndices[o + 4]  = m12; subIndices[o + 5]  = m01;
    subIndices[o + 6] = i2;  subIndices[o + 7]  = m20; subIndices[o + 8]  = m12;
    subIndices[o + 9] = m01; subIndices[o + 10] = m12; subIndices[o + 11] = m20;
  }

  const edgeCount = childPosA.length;
  const vertCount = origVertCount + edgeCount;

  const pA = Uint32Array.from(childPosA);
  const pB = Uint32Array.from(childPosB);
  const uA = Uint32Array.from(childUvA);
  const uB = Uint32Array.from(childUvB);

  // Interpolated UVs (static)
  const subUv = new Float32Array(vertCount * 2);
  subUv.set(uv);
  for (let e = 0; e < edgeCount; e++) {
    const d = (origVertCount + e) * 2;
    const a = uA[e] * 2;
    const b = uB[e] * 2;
    subUv[d] = (uv[a] + uv[b]) * 0.5;
    subUv[d + 1] = (uv[a + 1] + uv[b + 1]) * 0.5;
  }

  // Interpolated skin weights (top 4 normalized per render vertex)
  const skinIndex = new Uint16Array(vertCount * 4);
  const skinWeight = new Float32Array(vertCount * 4);
  for (let r = 0; r < origVertCount; r++) {
    const s = source[r] * 4;
    const d = r * 4;
    for (let k = 0; k < 4; k++) {
      skinIndex[d + k] = baseJoints[s + k];
      skinWeight[d + k] = baseWeights[s + k];
    }
  }
  const acc = new Map();
  for (let e = 0; e < edgeCount; e++) {
    acc.clear();
    const s0 = pA[e] * 4;
    const s1 = pB[e] * 4;
    for (let k = 0; k < 4; k++) {
      const w0 = baseWeights[s0 + k] * 0.5;
      if (w0 > 1e-4) acc.set(baseJoints[s0 + k], (acc.get(baseJoints[s0 + k]) ?? 0) + w0);
      const w1 = baseWeights[s1 + k] * 0.5;
      if (w1 > 1e-4) acc.set(baseJoints[s1 + k], (acc.get(baseJoints[s1 + k]) ?? 0) + w1);
    }
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    const d = (origVertCount + e) * 4;
    top.forEach(([j, w], k) => { skinIndex[d + k] = j; skinWeight[d + k] = w / total; });
    if (!top.length) skinWeight[d] = 1;
  }

  // Interpolated morph targets (expression shapes) in display units (decimeters).
  const morphs = {};
  for (const [name, deltas] of Object.entries(faceShapes)) {
    const out = new Float32Array(vertCount * 3);
    let moved = false;
    for (let r = 0; r < origVertCount; r++) {
      const s = source[r] * 3;
      const d = r * 3;
      const dx = deltas[s] * unitsPerMeter;
      const dy = deltas[s + 1] * unitsPerMeter;
      const dz = deltas[s + 2] * unitsPerMeter;
      out[d] = dx; out[d + 1] = dy; out[d + 2] = dz;
      if (dx || dy || dz) moved = true;
    }
    if (!moved) continue;
    for (let e = 0; e < edgeCount; e++) {
      const d = (origVertCount + e) * 3;
      const s0 = pA[e] * 3;
      const s1 = pB[e] * 3;
      out[d] = (deltas[s0] + deltas[s1]) * 0.5 * unitsPerMeter;
      out[d + 1] = (deltas[s0 + 1] + deltas[s1 + 1]) * 0.5 * unitsPerMeter;
      out[d + 2] = (deltas[s0 + 2] + deltas[s1 + 2]) * 0.5 * unitsPerMeter;
    }
    morphs[name] = out;
  }

  // Map original render vertex -> source vertex (for updating orig vertices cleanly)
  const origSource = new Uint32Array(source);

  // Build unique source-vertex adjacency list for fast post-displacement smoothing if desired.
  return {
    origVertCount,
    origTriCount,
    edgeCount,
    vertCount,
    triCount: origTriCount * 4,
    indices: subIndices,
    uv: subUv,
    skinIndex,
    skinWeight,
    morphs,
    origSource,
    pA,
    pB,
    triSourceVerts,
  };
}

/**
 * Evaluate curved watertight PN-triangle positions & smooth normals into `outPos` / `outNor`.
 * Returns the lowest Y value (decimeters) for grounding feet on the floor grid.
 * `smoothness`: 0 = flat linear subdivision, 1 = full cubic PN-triangle curvature (default 0.92).
 */
export function evalSubdivision(sub, sourcePos, sourceNor, outPos, outNor, smoothness = 0.92) {
  const { origVertCount, edgeCount, origSource, pA, pB } = sub;
  const k = (3 / 16) * smoothness;
  let lowest = Infinity;

  // Copy original render vertices from welded source arrays.
  for (let r = 0; r < origVertCount; r++) {
    const s = origSource[r] * 3;
    const d = r * 3;
    const y = sourcePos[s + 1];
    if (y < lowest) lowest = y;
    outPos[d] = sourcePos[s];
    outPos[d + 1] = y;
    outPos[d + 2] = sourcePos[s + 2];
    outNor[d] = sourceNor[s];
    outNor[d + 1] = sourceNor[s + 1];
    outNor[d + 2] = sourceNor[s + 2];
  }

  // Curved PN-triangle midpoints using welded source positions & normals (zero UV seam cracks!).
  for (let e = 0; e < edgeCount; e++) {
    const a = pA[e] * 3;
    const b = pB[e] * 3;
    const d = (origVertCount + e) * 3;

    const ax = sourcePos[a], ay = sourcePos[a + 1], az = sourcePos[a + 2];
    const bx = sourcePos[b], by = sourcePos[b + 1], bz = sourcePos[b + 2];
    const nax = sourceNor[a], nay = sourceNor[a + 1], naz = sourceNor[a + 2];
    const nbx = sourceNor[b], nby = sourceNor[b + 1], nbz = sourceNor[b + 2];

    const ex = bx - ax, ey = by - ay, ez = bz - az;
    const dotA = ex * nax + ey * nay + ez * naz;
    const dotB = ex * nbx + ey * nby + ez * nbz;

    const px = 0.5 * (ax + bx) - k * (dotA * nax - dotB * nbx);
    const py = 0.5 * (ay + by) - k * (dotA * nay - dotB * nby);
    const pz = 0.5 * (az + bz) - k * (dotA * naz - dotB * nbz);
    if (py < lowest) lowest = py;

    outPos[d] = px; outPos[d + 1] = py; outPos[d + 2] = pz;

    let nx = nax + nbx, ny = nay + nby, nz = naz + nbz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    outNor[d] = nx / nl; outNor[d + 1] = ny / nl; outNor[d + 2] = nz / nl;
  }

  return lowest;
}

/**
 * Filter subdivided indices according to worn item delete_verts (unless bypassMask is true).
 */
export function visibleSubIndices(sub, items, baseN, bypassMask = false) {
  if (bypassMask) return sub.indices;
  const hidden = new Uint8Array(baseN);
  for (const it of items) for (const v of it.hides) hidden[v] = 1;
  const { origTriCount, indices, triSourceVerts } = sub;
  const out = [];
  for (let t = 0; t < origTriCount; t++) {
    const a = triSourceVerts[t * 3];
    const b = triSourceVerts[t * 3 + 1];
    const c = triSourceVerts[t * 3 + 2];
    if (hidden[a] || hidden[b] || hidden[c]) continue;
    const o = t * 12;
    for (let i = 0; i < 12; i++) out.push(indices[o + i]);
  }
  return new Uint32Array(out);
}
