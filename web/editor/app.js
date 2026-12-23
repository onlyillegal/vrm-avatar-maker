// Avatar Studio v2 — Main Mobile Controller
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createRenderPipeline, STUDIO_ENVIRONMENTS } from "../lib/render-pipeline.js";
import { createPhysicsSolver } from "../lib/physics.js";
import {
  createCharacterEngine,
  FACE_CONTROLS,
  BODY_CONTROLS,
  SKIN_CONTROLS,
} from "../lib/character-engine.js";
import {
  createWardrobeSystem,
  FABRIC_FINISHES,
  WARDROBE_CATEGORIES,
} from "../lib/wardrobe-system.js";
import {
  createAnimationSystem,
  POSE_PRESETS,
  ANIMATION_PRESETS,
} from "../lib/animation-system.js";
import { analyzeReferenceImage } from "../lib/image-to-avatar.js";
import { createMocapSession } from "../lib/mocap.js";
import { bakeMocapToMp4 } from "../lib/offline-renderer.js";

const $ = (id) => document.getElementById(id);

// Subtle Capacitor Haptics tick (no-op on desktop web)
async function hapticLight() {
  try {
    const Haptics = window.Capacitor?.Plugins?.Haptics;
    if (Haptics?.impact) await Haptics.impact({ style: "LIGHT" });
  } catch { /* ignore */ }
}

let toastTimer = 0;
function showToast(msg, duration = 2400) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), duration);
}

// Save binary buffers cleanly to Android public folders via Capacitor Filesystem, else browser download
function bufToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function saveBinary(buffer, filename, folder = "Pictures/AvatarStudio", mime = "application/octet-stream") {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem?.writeFile) {
    try {
      const res = await cap.Plugins.Filesystem.writeFile({
        path: `${folder}/${filename}`,
        data: bufToBase64(buffer),
        directory: "EXTERNAL_STORAGE",
        recursive: true,
      });
      return res?.uri || `${folder}/${filename}`;
    } catch {
      const res = await cap.Plugins.Filesystem.writeFile({
        path: `${folder}/${filename}`,
        data: bufToBase64(buffer),
        directory: "DOCUMENTS",
        recursive: true,
      });
      return res?.uri || `Documents/${folder}/${filename}`;
    }
  }
  const blob = new Blob([buffer], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  return filename;
}

// ============================================================================
// Core Engine Bootstrapping
// ============================================================================
const viewport = $("viewport");
const pipeline = createRenderPipeline(viewport);
const physics = createPhysicsSolver();
const character = createCharacterEngine({ scene: pipeline.scene, microMaps: pipeline.microMaps });
const wardrobe = createWardrobeSystem({ characterEngine: character, physicsSolver: physics });
const animator = createAnimationSystem(physics);

// Camera & Touch Controls (1-finger orbit, pinch-to-zoom, 2-finger pan, double-tap reset)
const DEFAULT_CAM_POS = new THREE.Vector3(0.0, 0.90, 4.35);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, 0.78, 0.0);
const controls = new OrbitControls(pipeline.camera, pipeline.renderer.domElement);
controls.target.copy(DEFAULT_CAM_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.enablePan = true;
controls.minDistance = 0.52;
controls.maxDistance = 6.8;
controls.maxPolarAngle = Math.PI * 0.52;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.update();

function resetCamera(focus = "full") {
  if (focus === "face") {
    pipeline.camera.position.set(0.0, 1.44, 0.72);
    controls.target.set(0.0, 1.41, 0.04);
  } else {
    pipeline.camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
  }
  controls.update();
}

// Double-tap viewport to reset camera
let lastTapMs = 0;
pipeline.renderer.domElement.addEventListener("pointerup", () => {
  const now = performance.now();
  if (now - lastTapMs < 290) {
    hapticLight();
    resetCamera("full");
    showToast("Camera reset");
  }
  lastTapMs = now;
});

function syncViewportSize() {
  pipeline.resize(viewport.clientWidth || window.innerWidth, viewport.clientHeight || window.innerHeight);
}
window.addEventListener("resize", syncViewportSize);
syncViewportSize();

// ============================================================================
// UI State
// ============================================================================
let activeTab = null; // null = drawer closed
let activeWardrobeCat = "all";
let selectedGarmentId = null;
let photoRatio = "9:16";
let defaultSnapshot = null;
let compareHoldSnap = null;
let sceneState = { exposure: 1.08, bloom: 0.16, physics: 0.65 };

const IRIS_SWATCHES = ["#4e7fb8", "#2d9c8a", "#5c3d2e", "#b87a3d", "#7c65b8", "#6d8194", "#3b8756", "#d44b7c"];
const HAIR_SWATCHES = ["#231b24", "#342246", "#5a3825", "#a36c42", "#d8b98a", "#8c2b42", "#596e8c", "#ece8f2"];
const FABRIC_SWATCHES = ["#1b181f", "#f2eff5", "#e03e6b", "#7d2240", "#d4af78", "#5f78b8", "#8f6cb8", "#3a8c76"];
const SKIN_SWATCHES = ["#fbe2d5", "#f2cab4", "#e3af8f", "#c98e6a", "#9e6649", "#6f4430"];

// ============================================================================
// Scroll-Safe Apple-Style Stepper Row Builder (NO <input type="range">!)
// ============================================================================
function createStepperRow({ id, label, min, max, step = 0.05, defaultVal = 0, getValue, setValue, format }) {
  const row = document.createElement("div");
  row.className = "stepper-row";
  row.dataset.stepperId = id;

  const btnDec = document.createElement("button");
  btnDec.type = "button";
  btnDec.className = "step-btn dec";
  btnDec.textContent = "−";
  btnDec.setAttribute("aria-label", `Decrease ${label}`);

  const mid = document.createElement("div");
  mid.className = "stepper-mid";
  const labels = document.createElement("div");
  labels.className = "stepper-labels";
  const nameEl = document.createElement("span");
  nameEl.className = "stepper-name";
  nameEl.textContent = label;
  const valEl = document.createElement("span");
  valEl.className = "stepper-val";
  labels.append(nameEl, valEl);

  const track = document.createElement("div");
  track.className = "stepper-track";
  const fill = document.createElement("div");
  fill.className = "stepper-fill";
  track.appendChild(fill);
  mid.append(labels, track);

  const btnReset = document.createElement("button");
  btnReset.type = "button";
  btnReset.className = "step-reset";
  btnReset.textContent = "↺";
  btnReset.setAttribute("aria-label", `Reset ${label}`);

  const btnInc = document.createElement("button");
  btnInc.type = "button";
  btnInc.className = "step-btn inc";
  btnInc.textContent = "+";
  btnInc.setAttribute("aria-label", `Increase ${label}`);

  const renderVal = (v) => {
    const clamped = Math.max(min, Math.min(max, v));
    valEl.textContent = format ? format(clamped) : clamped.toFixed(2);
    const pct = ((clamped - min) / (max - min || 1)) * 100;
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  };
  renderVal(getValue());

  const applyDelta = (dir) => {
    const cur = getValue();
    const next = Math.max(min, Math.min(max, Math.round((cur + dir * step) * 1000) / 1000));
    if (next !== cur) {
      setValue(next);
      renderVal(next);
      hapticLight();
    }
  };

  // Single tap + smooth press-and-hold repeat
  const wireHold = (btn, dir) => {
    let holdTimeout = null;
    let repeatTimer = null;
    const stop = () => {
      clearTimeout(holdTimeout);
      clearInterval(repeatTimer);
      holdTimeout = repeatTimer = null;
    };
    btn.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      applyDelta(dir);
      holdTimeout = setTimeout(() => {
        repeatTimer = setInterval(() => applyDelta(dir), 85);
      }, 320);
    });
    btn.addEventListener("pointerup", stop);
    btn.addEventListener("pointerleave", stop);
    btn.addEventListener("pointercancel", stop);
  };
  wireHold(btnDec, -1);
  wireHold(btnInc, +1);

  btnReset.addEventListener("click", (e) => {
    e.stopPropagation();
    setValue(defaultVal);
    renderVal(defaultVal);
    hapticLight();
  });

  row.append(btnDec, mid, btnReset, btnInc);
  return row;
}

function makeSwatches(colors, activeHex, onPick, withPicker = true) {
  const wrap = document.createElement("div");
  wrap.className = "swatch-row";
  for (const hex of colors) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch" + (activeHex?.toLowerCase() === hex.toLowerCase() ? " active" : "");
    b.style.background = hex;
    b.addEventListener("click", () => {
      wrap.querySelectorAll(".swatch").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      onPick(hex);
      hapticLight();
    });
    wrap.appendChild(b);
  }
  if (withPicker) {
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = activeHex || colors[0];
    inp.addEventListener("input", () => onPick(inp.value));
    wrap.appendChild(inp);
  }
  return wrap;
}

function sectionLabel(text) {
  const d = document.createElement("div");
  d.className = "section-label";
  d.textContent = text;
  return d;
}

// ============================================================================
// Drawer Rendering per Tab
// ============================================================================
function renderTab(tab) {
  const body = $("drawer-body");
  body.innerHTML = "";
  body.scrollTop = 0;

  if (tab === "face") {
    $("drawer-title").textContent = "Face & Eyes";
    const row = document.createElement("div");
    row.className = "row-between";
    const bFace = document.createElement("button");
    bFace.className = "pill-btn subtle";
    bFace.textContent = "Zoom to Face";
    bFace.onclick = () => { hapticLight(); resetCamera("face"); };
    const bFull = document.createElement("button");
    bFull.className = "pill-btn subtle";
    bFull.textContent = "Full Body";
    bFull.onclick = () => { hapticLight(); resetCamera("full"); };
    row.append(bFace, bFull);
    body.appendChild(row);

    body.appendChild(sectionLabel("Iris Color"));
    body.appendChild(makeSwatches(IRIS_SWATCHES, character.skinState.irisHex, (hex) => {
      character.setSkin({ irisHex: hex });
    }));

    body.appendChild(sectionLabel("Facial Morphs"));
    for (const c of FACE_CONTROLS) {
      body.appendChild(createStepperRow({
        ...c,
        defaultVal: c.default,
        getValue: () => character.morphState[c.id] ?? c.default,
        setValue: (v) => character.setMorph(c.id, v),
      }));
    }
  } else if (tab === "hair") {
    $("drawer-title").textContent = "Hair & Brows";
    const hairs = wardrobe.manifest?.hair || [];
    body.appendChild(sectionLabel("Hairstyle"));
    const grid = document.createElement("div");
    grid.className = "chip-grid";
    const noneBtn = document.createElement("button");
    noneBtn.className = "card-chip" + (wardrobe.activeHairId === "none" ? " active" : "");
    noneBtn.innerHTML = `<span>None</span><small>Bald base</small>`;
    noneBtn.onclick = async () => { hapticLight(); await wardrobe.setHair("none"); renderTab("hair"); };
    grid.appendChild(noneBtn);
    for (const h of hairs) {
      const btn = document.createElement("button");
      btn.className = "card-chip" + (wardrobe.activeHairId === h.id ? " active" : "");
      btn.innerHTML = `<span>${h.label}</span><small>Skinned</small>`;
      btn.onclick = async () => {
        hapticLight();
        await wardrobe.setHair(h.id);
        renderTab("hair");
      };
      grid.appendChild(btn);
    }
    body.appendChild(grid);

    body.appendChild(sectionLabel("Hair Color"));
    body.appendChild(makeSwatches(HAIR_SWATCHES, wardrobe.hairColor, (hex) => {
      wardrobe.setHairColor(hex);
    }));

    body.appendChild(sectionLabel("Eyebrows"));
    const bGrid = document.createElement("div");
    bGrid.className = "chip-grid";
    for (const br of wardrobe.manifest?.eyebrows || []) {
      const btn = document.createElement("button");
      btn.className = "card-chip" + (wardrobe.activeBrowId === br.id ? " active" : "");
      btn.innerHTML = `<span>${br.label}</span>`;
      btn.onclick = async () => { hapticLight(); await wardrobe.setEyebrows(br.id); renderTab("hair"); };
      bGrid.appendChild(btn);
    }
    body.appendChild(bGrid);
  } else if (tab === "body") {
    $("drawer-title").textContent = "Body & Anatomy";
    for (const c of BODY_CONTROLS) {
      body.appendChild(createStepperRow({
        ...c,
        defaultVal: c.default,
        getValue: () => character.morphState[c.id] ?? c.default,
        setValue: (v) => character.setMorph(c.id, v),
      }));
    }
    body.appendChild(sectionLabel("Soft-Body & Cloth Physics"));
    body.appendChild(createStepperRow({
      id: "physics",
      label: "Jiggle & Cloth Physics",
      min: 0, max: 1, step: 0.05, defaultVal: 0.65,
      getValue: () => sceneState.physics,
      setValue: (v) => { sceneState.physics = v; physics.setIntensity(v); physics.addImpulse(0.9); },
      format: (v) => `${Math.round(v * 100)}%`,
    }));
  } else if (tab === "skin") {
    $("drawer-title").textContent = "Skin & Finish";
    body.appendChild(sectionLabel("Complexion"));
    body.appendChild(makeSwatches(SKIN_SWATCHES, character.skinState.skinHex || "#f2cab4", (hex) => {
      character.setSkin({ skinHex: hex });
    }));
    body.appendChild(sectionLabel("PBR Skin Controls"));
    for (const c of SKIN_CONTROLS) {
      body.appendChild(createStepperRow({
        ...c,
        defaultVal: c.default,
        getValue: () => character.skinState[c.id] ?? c.default,
        setValue: (v) => character.setSkin({ [c.id]: v, ...(c.id === "tan" ? { skinHex: null } : {}) }),
      }));
    }
  } else if (tab === "wardrobe") {
    $("drawer-title").textContent = "Wardrobe";
    const topRow = document.createElement("div");
    topRow.className = "row-between";
    const stripBtn = document.createElement("button");
    stripBtn.className = "pill-btn danger";
    stripBtn.textContent = "Strip All / Nude Base";
    stripBtn.onclick = () => {
      hapticLight();
      wardrobe.stripAll();
      selectedGarmentId = null;
      showToast("Nude base active");
      renderTab("wardrobe");
    };
    const countLbl = document.createElement("span");
    countLbl.style.cssText = "font-size:12px;color:var(--text-secondary);";
    countLbl.textContent = `${wardrobe.wornIds.length} worn`;
    topRow.append(stripBtn, countLbl);
    body.appendChild(topRow);

    // Category pill bar
    const segs = document.createElement("div");
    segs.className = "seg-group";
    for (const cat of WARDROBE_CATEGORIES) {
      const s = document.createElement("button");
      s.className = "seg" + (activeWardrobeCat === cat.id ? " active" : "");
      s.textContent = cat.label;
      s.onclick = () => { hapticLight(); activeWardrobeCat = cat.id; renderTab("wardrobe"); };
      segs.appendChild(s);
    }
    body.appendChild(segs);

    const items = (wardrobe.manifest?.items || []).filter(
      (i) => activeWardrobeCat === "all" || i.category === activeWardrobeCat
    );
    const grid = document.createElement("div");
    grid.className = "chip-grid";
    for (const it of items) {
      const worn = wardrobe.wornItems.has(it.id);
      const btn = document.createElement("button");
      btn.className = "card-chip" + (worn ? " active" : "");
      btn.innerHTML = `<span>${it.label}</span><small>${worn ? "Equipped · Tap to remove" : it.defaultFinish}</small>`;
      btn.onclick = async () => {
        hapticLight();
        if (worn && selectedGarmentId === it.id) {
          wardrobe.unequipItem(it.id);
          selectedGarmentId = null;
        } else if (worn) {
          selectedGarmentId = it.id;
        } else {
          await wardrobe.equipItem(it.id);
          selectedGarmentId = it.id;
          physics.addImpulse(0.5);
        }
        renderTab("wardrobe");
      };
      grid.appendChild(btn);
    }
    body.appendChild(grid);

    // Style editor for selected worn garment
    const sel = selectedGarmentId && wardrobe.wornItems.get(selectedGarmentId);
    if (sel) {
      const card = document.createElement("div");
      card.className = "style-card";
      card.appendChild(sectionLabel(`Editing: ${sel.meta.label}`));
      card.appendChild(sectionLabel("Primary Color"));
      card.appendChild(makeSwatches(FABRIC_SWATCHES, sel.style.primaryColor, (hex) => {
        wardrobe.updateItemStyle(sel.meta.id, { primaryColor: hex });
      }));
      card.appendChild(sectionLabel("Trim / Lace Color"));
      card.appendChild(makeSwatches(FABRIC_SWATCHES, sel.style.trimColor, (hex) => {
        wardrobe.updateItemStyle(sel.meta.id, { trimColor: hex });
      }));
      card.appendChild(sectionLabel("PBR Fabric Finish"));
      const fGrid = document.createElement("div");
      fGrid.className = "chip-grid three";
      for (const fin of FABRIC_FINISHES) {
        const fb = document.createElement("button");
        fb.className = "card-chip" + (sel.style.finish === fin.id ? " active" : "");
        fb.innerHTML = `<span style="font-size:11px;">${fin.label}</span>`;
        fb.onclick = () => {
          hapticLight();
          wardrobe.updateItemStyle(sel.meta.id, { finish: fin.id });
          renderTab("wardrobe");
        };
        fGrid.appendChild(fb);
      }
      card.appendChild(fGrid);
      card.appendChild(createStepperRow({
        id: "opacity",
        label: "Sheer / Opacity",
        min: 0.2, max: 1.0, step: 0.05, defaultVal: 1.0,
        getValue: () => sel.style.opacity ?? 1.0,
        setValue: (v) => wardrobe.updateItemStyle(sel.meta.id, { opacity: v }),
        format: (v) => `${Math.round(v * 100)}%`,
      }));
      body.appendChild(card);
    }
  } else if (tab === "poses") {
    $("drawer-title").textContent = "Poses & Animation";
    body.appendChild(sectionLabel("Looping Animations"));
    const aGrid = document.createElement("div");
    aGrid.className = "chip-grid";
    for (const a of ANIMATION_PRESETS) {
      const btn = document.createElement("button");
      btn.className = "card-chip" + (animator.activeAnimId === a.id ? " active" : "");
      btn.innerHTML = `<span>${a.label}</span><small>${a.id === "none" ? "Hold pose" : "Live loop"}</small>`;
      btn.onclick = () => { hapticLight(); animator.setAnimation(a.id); renderTab("poses"); };
      aGrid.appendChild(btn);
    }
    body.appendChild(aGrid);

    body.appendChild(sectionLabel("12 Natural Poses"));
    const pGrid = document.createElement("div");
    pGrid.className = "chip-grid three";
    for (const p of POSE_PRESETS) {
      const btn = document.createElement("button");
      btn.className = "card-chip" + (animator.activePoseId === p.id ? " active" : "");
      btn.innerHTML = `<span style="font-size:11.5px;">${p.label}</span>`;
      btn.onclick = () => { hapticLight(); animator.setPose(p.id, false); renderTab("poses"); };
      pGrid.appendChild(btn);
    }
    body.appendChild(pGrid);

    body.appendChild(sectionLabel("Physics Response"));
    body.appendChild(createStepperRow({
      id: "physics_pose",
      label: "Jiggle & Cloth Physics",
      min: 0, max: 1, step: 0.05, defaultVal: 0.65,
      getValue: () => sceneState.physics,
      setValue: (v) => { sceneState.physics = v; physics.setIntensity(v); physics.addImpulse(1.0); },
      format: (v) => `${Math.round(v * 100)}%`,
    }));
  } else if (tab === "scene") {
    $("drawer-title").textContent = "Studio Lighting";
    body.appendChild(sectionLabel("HDR Environment"));
    const eGrid = document.createElement("div");
    eGrid.className = "chip-grid";
    for (const env of STUDIO_ENVIRONMENTS) {
      const btn = document.createElement("button");
      btn.className = "card-chip" + (pipeline.currentEnvId === env.id ? " active" : "");
      btn.innerHTML = `<span>${env.label}</span><small>HDR Studio</small>`;
      btn.onclick = async () => {
        hapticLight();
        const cfg = await pipeline.setEnvironment(env.id);
        sceneState.exposure = cfg.exposure;
        renderTab("scene");
      };
      eGrid.appendChild(btn);
    }
    body.appendChild(eGrid);

    body.appendChild(sectionLabel("Tone & Bloom"));
    body.appendChild(createStepperRow({
      id: "exposure",
      label: "Exposure",
      min: 0.5, max: 1.8, step: 0.05, defaultVal: 1.08,
      getValue: () => sceneState.exposure,
      setValue: (v) => { sceneState.exposure = v; pipeline.setExposure(v); },
    }));
    body.appendChild(createStepperRow({
      id: "bloom",
      label: "Studio Bloom",
      min: 0.0, max: 0.6, step: 0.05, defaultVal: 0.16,
      getValue: () => sceneState.bloom,
      setValue: (v) => { sceneState.bloom = v; pipeline.setBloomStrength(v); },
    }));
  }
}

function setDrawerTab(tab) {
  const drawer = $("drawer");
  document.querySelectorAll(".dock-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  if (!tab || tab === activeTab) {
    activeTab = null;
    drawer.classList.add("closed");
    drawer.setAttribute("aria-hidden", "true");
    document.querySelectorAll(".dock-btn").forEach((b) => b.classList.remove("active"));
    pipeline.setDrawerOpenFraction(0.0);
    return;
  }
  activeTab = tab;
  drawer.classList.remove("closed");
  drawer.setAttribute("aria-hidden", "false");
  // Shift camera frustum upward so full body frames cleanly above the 38vh sheet!
  pipeline.setDrawerOpenFraction(0.38);
  renderTab(tab);
}

// ============================================================================
// Wire Controls & Popovers
// ============================================================================
document.querySelectorAll(".dock-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    hapticLight();
    setDrawerTab(btn.dataset.tab);
  });
});
$("btn-drawer-close").addEventListener("click", () => {
  hapticLight();
  setDrawerTab(null);
});

// Close popovers on outside tap
const closePopovers = () => {
  $("base-popover").classList.add("hidden");
  $("more-popover").classList.add("hidden");
};
$("btn-base-menu").addEventListener("click", (e) => {
  e.stopPropagation();
  hapticLight();
  $("more-popover").classList.add("hidden");
  $("base-popover").classList.toggle("hidden");
});
$("btn-more").addEventListener("click", (e) => {
  e.stopPropagation();
  hapticLight();
  $("base-popover").classList.add("hidden");
  $("more-popover").classList.toggle("hidden");
});
window.addEventListener("click", closePopovers);

// Base switcher items
document.querySelectorAll("[data-base]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    closePopovers();
    hapticLight();
    const id = btn.dataset.base;
    showToast(`Loading ${btn.querySelector("span").textContent}…`);
    await character.loadBase(id);
    $("base-label").textContent = id === "male_base" ? "Male" : id === "athletic_female" ? "Goddess" : "Female";
    physics.bindSkeleton(character.bonesByName);
    animator.bind(character.rootGroup, character.bonesByName);
    await wardrobe.rebindAllAfterBaseSwap();
    defaultSnapshot = character.getSnapshot();
    if (activeTab) renderTab(activeTab);
    showToast("Rig ready");
  });
});

// Custom .VRM / .GLB import
$("btn-import-model").addEventListener("click", () => { closePopovers(); $("input-model").click(); });
$("input-model").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    showToast(`Importing ${file.name}…`);
    await character.loadCustomFile(file);
    $("base-label").textContent = "Custom";
    physics.bindSkeleton(character.bonesByName);
    animator.bind(character.rootGroup, character.bonesByName);
    wardrobe.stripAll();
    showToast("Custom model loaded");
  } catch (err) {
    showToast(`Import failed: ${err.message}`, 3500);
  }
});

// Hide / Show UI
$("btn-hide-ui").addEventListener("click", () => {
  hapticLight();
  document.body.classList.add("ui-hidden");
  $("btn-show-ui").classList.remove("hidden");
  pipeline.setDrawerOpenFraction(0.0);
});
$("btn-show-ui").addEventListener("click", () => {
  hapticLight();
  document.body.classList.remove("ui-hidden");
  $("btn-show-ui").classList.add("hidden");
  if (activeTab) pipeline.setDrawerOpenFraction(0.38);
});

// Hold to Compare
const startCompare = () => {
  if (!defaultSnapshot || compareHoldSnap) return;
  compareHoldSnap = character.getSnapshot();
  character.restoreSnapshot(defaultSnapshot);
  showToast("Default comparison", 800);
};
const endCompare = () => {
  if (!compareHoldSnap) return;
  character.restoreSnapshot(compareHoldSnap);
  compareHoldSnap = null;
};
$("btn-compare").addEventListener("pointerdown", startCompare);
$("btn-compare").addEventListener("pointerup", endCompare);
$("btn-compare").addEventListener("pointerleave", endCompare);
$("btn-compare").addEventListener("pointercancel", endCompare);

// Photoshoot Mode (9:16 / 4:5 / 1:1 + 3x DPI PNG capture)
$("btn-photo").addEventListener("click", () => {
  hapticLight();
  setDrawerTab(null);
  $("photo-overlay").classList.remove("hidden");
  document.body.classList.add("ui-hidden");
});
$("btn-photo-close").addEventListener("click", () => {
  hapticLight();
  $("photo-overlay").classList.add("hidden");
  document.body.classList.remove("ui-hidden");
});
document.querySelectorAll("#photo-ratios .seg").forEach((seg) => {
  seg.addEventListener("click", () => {
    hapticLight();
    photoRatio = seg.dataset.ratio;
    document.querySelectorAll("#photo-ratios .seg").forEach((x) => x.classList.toggle("active", x === seg));
    const g = $("photo-guide");
    g.className = "photo-guide ratio-" + photoRatio.replace(":", "-");
  });
});
$("btn-shutter").addEventListener("click", async () => {
  hapticLight();
  showToast("Capturing 3× studio PNG…");
  try {
    const dataUrl = pipeline.captureDataUrl(3, photoRatio);
    const bin = await (await fetch(dataUrl)).arrayBuffer();
    const saved = await saveBinary(bin, `avatar_${Date.now()}.png`, "Pictures/AvatarStudio", "image/png");
    showToast(`Saved ${saved}`);
  } catch (err) {
    showToast(`Capture error: ${err.message}`, 3200);
  }
});

// Reset Camera & Export GLB
$("btn-reset-cam").addEventListener("click", () => { closePopovers(); resetCamera("full"); });
$("btn-export-glb").addEventListener("click", async () => {
  closePopovers();
  showToast("Exporting .GLB avatar…");
  try {
    const buf = await character.exportGlb();
    const saved = await saveBinary(buf, `avatar_${Date.now()}.glb`, "Documents/AvatarStudio", "model/gltf-binary");
    showToast(`Exported ${saved}`);
  } catch (err) {
    showToast(`Export failed: ${err.message}`, 3200);
  }
});

// Nano Banana Reference Image Importer
$("btn-import-ref").addEventListener("click", () => { closePopovers(); $("input-ref-img").click(); });
$("input-ref-img").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  showToast("Analyzing reference portrait…");
  try {
    const res = await analyzeReferenceImage(file);
    if (res.skinHex) character.setSkin({ skinHex: res.skinHex, tan: res.tone });
    if (res.irisHex) character.setSkin({ irisHex: res.irisHex });
    if (res.hairHex) wardrobe.setHairColor(res.hairHex);
    if (res.outfitColor && wardrobe.wornIds.length) {
      wardrobe.updateItemStyle(wardrobe.wornIds[0], { primaryColor: res.outfitColor });
    }
    if (res.face) {
      character.setMorphs({
        eyeSize: (res.face.eyeSize ?? 0.5) * 0.7,
        jawSoftness: Math.max(-0.4, -(res.face.chinWidth ?? 0) * 0.8),
        lipFullness: res.face.lips ?? 0.35,
        noseTip: 0.25,
      });
    }
    showToast(res.detected ? "Matched face & palette!" : "Matched color palette!");
  } catch (err) {
    showToast(`Reference import error: ${err.message}`, 3200);
  }
});

// 2-Stage Motion Capture -> Ultra MP4
let lastTake = null;
const mocap = createMocapSession({
  onStatus: (s) => { $("mocap-status").textContent = s; },
  onFrame: (f) => {
    const head = character.bonesByName.head;
    if (head) {
      head.rotation.y = THREE.MathUtils.degToRad(f.joints.headYaw * 0.7);
      head.rotation.x = THREE.MathUtils.degToRad(f.joints.headPitch * 0.6);
      head.rotation.z = THREE.MathUtils.degToRad(f.joints.headRoll * 0.5);
    }
    if (f.expr.blink) character.setExpression("blink", f.expr.blink);
    if (f.expr.happy) character.setExpression("happy", f.expr.happy);
    if (f.expr.aa) character.setExpression("aa", f.expr.aa);
  },
});
$("btn-open-mocap").addEventListener("click", () => { closePopovers(); $("mocap-modal").classList.remove("hidden"); });
$("btn-mocap-close").addEventListener("click", () => { mocap.stop(); $("mocap-modal").classList.add("hidden"); });
$("btn-mocap-cam").addEventListener("click", async () => {
  try {
    $("btn-mocap-stop").disabled = false;
    await mocap.startCamera($("mocap-video"));
  } catch (err) {
    $("mocap-status").textContent = `Camera error: ${err.message}`;
  }
});
$("btn-mocap-file").addEventListener("click", () => $("input-mocap-video").click());
$("input-mocap-video").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  $("btn-mocap-stop").disabled = false;
  await mocap.startVideoFile($("mocap-video"), f);
});
$("btn-mocap-stop").addEventListener("click", () => {
  lastTake = mocap.stop();
  $("btn-mocap-stop").disabled = true;
  $("btn-mocap-bake").disabled = !lastTake?.frames?.length;
});
$("btn-mocap-bake").addEventListener("click", async () => {
  if (!lastTake?.frames?.length) return;
  $("btn-mocap-bake").disabled = true;
  try {
    const mp4 = await bakeMocapToMp4({
      take: lastTake,
      width: 720,
      height: 1280,
      fps: 30,
      renderFrame: (s, ctx, w, h, dt) => {
        const head = character.bonesByName.head;
        if (head) {
          head.rotation.y = THREE.MathUtils.degToRad(s.joints.headYaw * 0.7);
          head.rotation.x = THREE.MathUtils.degToRad(s.joints.headPitch * 0.6);
          head.rotation.z = THREE.MathUtils.degToRad(s.joints.headRoll * 0.5);
        }
        physics.update(dt);
        pipeline.composer.render();
        ctx.drawImage(pipeline.renderer.domElement, 0, 0, w, h);
      },
      onProgress: (i, n) => { $("mocap-status").textContent = `Baking H.264 MP4 frame ${i}/${n}…`; },
    });
    const saved = await saveBinary(mp4, `avatar_mocap_${Date.now()}.mp4`, "Movies/AvatarStudio", "video/mp4");
    $("mocap-status").textContent = `Saved: ${saved}`;
    showToast("Saved Ultra MP4!");
  } catch (err) {
    $("mocap-status").textContent = `Bake failed: ${err.message}`;
  } finally {
    $("btn-mocap-bake").disabled = false;
  }
});

// ============================================================================
// Initial Load & Render Loop
// ============================================================================
let lastTime = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  animator.update(dt, (expr, val) => character.setExpression(expr, val));
  physics.update(dt);
  controls.update();
  pipeline.render(dt);
}

async function boot() {
  try {
    $("loading-sub").textContent = "Loading HDR studio environment…";
    await pipeline.setEnvironment("soft_beauty");

    $("loading-sub").textContent = "Loading 107k-tri female base rig…";
    await character.loadBase("female_base");
    physics.bindSkeleton(character.bonesByName);
    animator.bind(character.rootGroup, character.bonesByName);

    $("loading-sub").textContent = "Loading hair & skinned wardrobe…";
    await wardrobe.loadManifest();
    await wardrobe.setEyebrows("eyebrow002");
    await wardrobe.setHair("toigo_blunt_bob_with_bangs", "#342246");
    // Equip a gorgeous starting outfit: Lace Bralette + Pleated Mini Skirt + Strappy Heels + Velvet Choker
    await wardrobe.equipItem("bikini_top", { primaryColor: "#e03e6b", trimColor: "#f5d0dc", finish: "satin", opacity: 1.0 });
    await wardrobe.equipItem("pleated_mini_skirt", { primaryColor: "#212028", trimColor: "#d99ab2", finish: "cotton", opacity: 1.0 });
    await wardrobe.equipItem("strappy_heels", { primaryColor: "#1d1920", trimColor: "#d4af78", finish: "latex", opacity: 1.0 });
    await wardrobe.equipItem("velvet_choker");

    defaultSnapshot = character.getSnapshot();
    physics.setIntensity(sceneState.physics);

    // Verification & debug handle (read-only/helper)
    window.__STUDIO__ = {
      ready: true,
      character,
      wardrobe,
      physics,
      animator,
      pipeline,
      controls,
      setDrawerTab,
      resetCamera,
      getActiveTab: () => activeTab,
      getCameraViewOffset: () => pipeline.camera.view ? { ...pipeline.camera.view } : null,
      renderOnce: (dt = 0.016) => {
        animator.update(dt, (expr, val) => character.setExpression(expr, val));
        physics.update(dt);
        controls.update();
        pipeline.render(dt);
      },
    };

    const overlay = $("loading-overlay");
    overlay.classList.add("fade-out");
    setTimeout(() => overlay.remove(), 450);

    loop();
  } catch (err) {
    console.error("Avatar Studio boot error:", err);
    $("loading-sub").textContent = `Error: ${err.message}`;
  }
}

boot();
