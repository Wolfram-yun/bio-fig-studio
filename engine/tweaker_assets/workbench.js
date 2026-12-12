/* BioFig Studio Universal Dual-Mode Layout Workbench Engine (v2.3 modular) */
(() => {
"use strict";

/* --- module: 00_boot_state.js --- */
const NS = "http://www.w3.org/2000/svg";
const BOOT = JSON.parse(document.getElementById("workbenchBootstrap").textContent || "{}");
const MASTER_LIB = Array.isArray(BOOT.masterLibrary) ? BOOT.masterLibrary : [];
const MASTER_BY_STEM = Object.fromEntries(MASTER_LIB.map(m => [m.stem, m]));
const LAYER_LABELS = BOOT.layerLabels || {};
const WASH_MAP = BOOT.washMap || {};
const IS_LIVE = BOOT.mode === "live";
const IS_NATIVE = BOOT.mode === "native";
const HAS_BACKEND = IS_LIVE || IS_NATIVE;
const API_BASE = BOOT.apiBase || "";
const UI_PREFS = (BOOT.uiPrefs && typeof BOOT.uiPrefs === "object") ? BOOT.uiPrefs : {};
const INIT_DRAWER_OPEN = Boolean(UI_PREFS.drawerOpen);
const INIT_SHOW_HANDLES = Boolean(UI_PREFS.showVesselHandles);

function applyLeftDrawerOpen(open, persist = false) {
  const flag = !!open;
  const ld = document.getElementById("leftDrawer");
  const btn = document.getElementById("btnToggleLeft");
  if (ld) ld.classList.toggle("collapsed", !flag);
  if (btn) btn.classList.toggle("active", flag);
  if (flag && typeof ensureCellLibraryRendered === "function") ensureCellLibraryRendered();
  if (flag && window.innerWidth < 1260 && rightSidebarOpen) {
    applyRightSidebarOpen(false, false);
  }
  if (persist && IS_NATIVE && window.pywebview?.api?.set_ui_prefs) {
    try { window.pywebview.api.set_ui_prefs(flag, null); } catch {}
  }
}

let rightSidebarOpen = true;
function applyRightSidebarOpen(open, refit = true) {
  const flag = !!open;
  rightSidebarOpen = flag;
  const rs = document.getElementById("rightSidebar");
  const btn = document.getElementById("btnToggleRight");
  if (rs) rs.classList.toggle("collapsed", !flag);
  if (btn) btn.classList.toggle("active", flag);
  if (flag && window.innerWidth < 1260) {
    const ld = document.getElementById("leftDrawer");
    if (ld && !ld.classList.contains("collapsed")) applyLeftDrawerOpen(false, false);
  }
  if (refit && typeof fitToViewport === "function" && svg) setTimeout(fitToViewport, 90);
}

function syncGridUi() {
  if (gridOverlay) gridOverlay.style.display = state.showGrid ? "inline" : "none";
  document.getElementById("btnGrid")?.classList.toggle("active", state.showGrid);
  document.getElementById("btnTopGrid")?.classList.toggle("active", state.showGrid);
}

function syncHandlesUi() {
  document.getElementById("btnHandles")?.classList.toggle("active", state.showHandles);
  document.getElementById("btnTopVesselHandles")?.classList.toggle("active", state.showHandles);
  document.getElementById("btnArrowHandles")?.classList.toggle("active-green", state.showArrowHandles);
  document.getElementById("btnTopHandles")?.classList.toggle("active", state.showHandles || state.showArrowHandles);
}

function applyShowVesselHandles(flag, persist = false) {
  state.showHandles = !!flag;
  syncHandlesUi();
  if (typeof rebuildHandles === "function" && svg) rebuildHandles();
  if (persist && IS_NATIVE && window.pywebview?.api?.set_ui_prefs) {
    try { window.pywebview.api.set_ui_prefs(null, state.showHandles); } catch {}
  }
}

function getNativeApi() {
  if (window.pywebview && window.pywebview.api) return Promise.resolve(window.pywebview.api);
  return new Promise((resolve, reject) => {
    let done = false;
    const onReady = () => {
      if (done) return;
      done = true;
      resolve(window.pywebview && window.pywebview.api ? window.pywebview.api : null);
    };
    window.addEventListener("pywebviewready", onReady, { once: true });
    setTimeout(() => {
      if (!done) {
        done = true;
        if (window.pywebview && window.pywebview.api) resolve(window.pywebview.api);
        else reject(new Error("原生桌面通信桥未就绪"));
      }
    }, 3500);
  });
}

function applyTheme(theme, persist = false) {
  const t = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", t);
  const btn = document.getElementById("btnThemeToggle");
  if (btn) {
    const labelSpan = btn.querySelector("span");
    const txt = t === "dark" ? "切换为浅色主题" : "切换为深色主题";
    if (labelSpan) labelSpan.textContent = txt;
    else btn.textContent = txt;
  }
  if (persist) {
    try { localStorage.setItem("biofig_theme", t); } catch {}
    if (IS_NATIVE && window.pywebview?.api?.set_theme) {
      try { window.pywebview.api.set_theme(t); } catch {}
    }
  }
}

let BASE_CFG = deepClone(BOOT.cfg || {});
let svg = null;
let CANVAS_W = 600;
let CANVAS_H = 320;
let ALL_LAYERS = [];
let INITIAL_LAYER_SNAPSHOT = {};
let INITIAL_LABEL_HTML = {};
let ORIGINAL_CELL_PROTOS = {};
let ORIGINAL_TUMOUR_PROTOS = {};
let baselineSvgMarkup = "";

// Persistent file handle for offline File System Access API single-file overwrite
let offlineFileHandle = null;
let currentFixedFile = BOOT.fixedSaveFile || "layout_overrides_working.json";
let isDirty = false;
let lastReportedDirty = null;
let draftTimer = null;
let compareMode = 0; // 0=current, 1=baseline solid, 2=ghost overlay
let currentTool = "select"; // select | pan | ruler | annot
let spaceHeld = false;
let activeDrag = null;
let panState = { x: 24, y: 24, zoom: 1.0, basePxPerPt: 1.7 };
let lockedLayers = new Set();
let hiddenLayers = new Set();
let expandedLayers = new Set();
let qaIssues = [];
let showQaOverlay = false;
let replyByUid = {};
let knownMtimes = deepClone(BOOT.watchMtimes || {});
let watchTimer = null;
let watchInFlight = false;
let latestPollMtimes = null;
let pendingReloadAfterSaveAs = false;
let currentRevision = typeof BOOT.revision === "string" ? BOOT.revision : "";
let externalConflict = false;
let revisionSeq = 0;
let rebuildInFlight = false;
let nativeWriteInFlight = 0;
let autosaveInFlight = Promise.resolve();
let altPeekHandles = false;
let handoffDirty = false;
let lastHandoffSavedAt = "";
let lastHandoffRev = "";
let lastExtChangedKeys = [];

const REPLY_STAGE_META = {
  received: { label: "Agent 已收到", tag: "[已收到] ", pinFill: "#6366F1", cls: "received" },
  working: { label: "Agent 处理中", tag: "[处理中] ", pinFill: "#2563EB", cls: "working" },
  needs_info: { label: "待补充信息", tag: "[待补充] ", pinFill: "#D97706", cls: "needs_info" },
  done: { label: "Agent 已完成", tag: "[已完成] ", pinFill: "#059669", cls: "done" },
  rejected: { label: "Agent 已驳回", tag: "[已驳回] ", pinFill: "#64748B", cls: "rejected" },
};

const state = {
  cfg: deepClone(BASE_CFG),
  cellTransforms: {},
  addedCells: [],
  deletedCells: [],
  tumourNest: { dx: 0, dy: 0, scale: 1.0, cx0: 410, cy0: 205 },
  tumourCells: {},
  addedTumourCells: [],
  labelOffsets: {},
  labelMeta: {},
  rtOffset: { dx: 0, dy: 0, baseTf: "" },
  selectedId: null,
  selectedKind: null,
  selectedMeta: null,
  selectedIds: new Set(),
  vesselDimToastShown: false,
  clipboard: null,
  undoStack: [],
  redoStack: [],
  showGrid: false,
  snapEnabled: true,
  gridSnapStep: 0,
  showHandles: INIT_SHOW_HANDLES,
  showArrowHandles: false,
  showAnnots: true,
  customCapSeq: 1,
  customArrowSeq: 1,
  customLabelSeq: 1,
  customCellSeq: 1,
  customTumourSeq: 1,
  annotSeq: 1,
  annotations: [],
  layerOverrides: {},
  zOrder: {}
};

// Overlay DOM references
let gridOverlay = null;
let handlesOverlay = null;
let annotsOverlay = null;
let guidesOverlay = null;
let marqueeOverlay = null;
let rulerOverlay = null;
let qaOverlay = null;

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg, ms = 2100) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), ms);
}

function markDirty(dirty = true) {
  const d = !!dirty;
  isDirty = d;
  if (d) handoffDirty = true;
  const dot = document.getElementById("dirtyDot");
  if (dot) dot.classList.toggle("clean", !d);
  if (d) scheduleDraftSave();
  if (typeof updateAgentSyncUi === "function") updateAgentSyncUi();
  if (IS_NATIVE && lastReportedDirty !== d) {
    lastReportedDirty = d;
    getNativeApi().then(a => a && a.set_dirty(d)).catch(() => {});
  }
}

function updateAgentSyncUi() {
  const dot = document.getElementById("syncDot");
  const lbl = document.getElementById("syncStatusLabel");
  const btnH = document.getElementById("btnHandoff");
  const revEl = document.getElementById("syncRevVal");
  const savedEl = document.getElementById("syncSavedAtVal");
  const annotEl = document.getElementById("syncAnnotStatVal");
  const replyEl = document.getElementById("syncReplyStatVal");

  const activeReplies = Object.values(replyByUid || {}).filter(r => r && !r.__stale);
  const workingCnt = activeReplies.filter(r => r.status === "working" || r.status === "received").length;
  const needsInfoCnt = activeReplies.filter(r => r.status === "needs_info").length;
  const doneCnt = activeReplies.filter(r => r.status === "done").length;
  const totalAnnots = (state.annotations || []).length;
  const openAnnots = (state.annotations || []).filter(a => {
    const rep = getAnnotReply(a);
    return !rep || rep.__stale || !["done", "rejected"].includes(String(rep.status || "").toLowerCase());
  }).length;

  let tone = "synced";
  let text = "已同步";
  if (externalConflict) {
    tone = isDirty ? "conflict" : "external";
    text = isDirty ? "写入冲突" : "外部已更新";
  } else if (workingCnt > 0) {
    tone = "working";
    text = `Agent 处理中 (${workingCnt})`;
  } else if (needsInfoCnt > 0) {
    tone = "dirty";
    text = `待补充 (${needsInfoCnt})`;
  } else if (isDirty) {
    tone = "dirty";
    text = "未保存";
  } else if (handoffDirty || (openAnnots > 0 && !lastHandoffSavedAt)) {
    tone = "pending";
    text = openAnnots > 0 ? `待交接 (${openAnnots}批注)` : "待交接";
  } else if (doneCnt > 0) {
    tone = "replied";
    text = `有回执 (${doneCnt})`;
  }

  if (dot) dot.className = "sync-dot " + tone;
  if (lbl) lbl.textContent = text;
  if (btnH) btnH.classList.toggle("has-badge", isDirty || handoffDirty || (openAnnots > 0 && !lastHandoffSavedAt));
  if (revEl) revEl.textContent = currentRevision ? currentRevision.replace(/^sha256:/, "").slice(0, 10) : "-";
  if (savedEl) savedEl.textContent = lastHandoffSavedAt ? lastHandoffSavedAt.replace("T", " ").slice(0, 19) : "尚未交接";
  if (annotEl) annotEl.textContent = `${totalAnnots} 条（未结 ${openAnnots}）`;
  if (replyEl) {
    if (!activeReplies.length) replyEl.textContent = "暂无";
    else replyEl.textContent = `完成 ${doneCnt} · 处理 ${workingCnt} · 待补 ${needsInfoCnt}`;
  }
}

function applyNativeSyncMeta(data) {
  if (!data || typeof data !== "object") return;
  if (typeof data.revision === "string" && data.revision) currentRevision = data.revision;
  if (data.mtimes && typeof data.mtimes === "object") knownMtimes = deepClone(data.mtimes);
  revisionSeq++;
  updateAgentSyncUi();
}

function handleExternalConflict(data, label = "") {
  externalConflict = true;
  if (data && typeof data.revision === "string" && data.revision) currentRevision = data.revision;
  if (data && data.mtimes && typeof data.mtimes === "object") knownMtimes = deepClone(data.mtimes);
  const st = document.getElementById("statusDraft");
  if (st) st.textContent = "外部文件已更新，自动暂存已暂停";
  updateAgentSyncUi();
  showExternalUpdateBanner(data && data.mtimes ? data.mtimes : latestPollMtimes);
  toast((label ? label + "：" : "") + "外部文件已更新，本次修改尚未写入", 3600);
}

function confirmOverwriteIfConflict() {
  if (!externalConflict) return true;
  const ok = confirm("检测到外部文件已更新。继续保存将覆盖外部修改，确定继续吗？");
  if (!ok) {
    showExternalUpdateBanner(latestPollMtimes);
    return false;
  }
  externalConflict = false;
  return true;
}

function updateFileChip() {
  const nameEl = document.getElementById("fileChipName");
  if (!nameEl) return;
  if (HAS_BACKEND) {
    nameEl.textContent = currentFixedFile;
  } else if (offlineFileHandle) {
    nameEl.textContent = offlineFileHandle.name;
  } else {
    nameEl.textContent = currentFixedFile + " (未绑定)";
  }
}

function clientToSvgPt(clientX, clientY) {
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
}

function getViewportCenterSvgPt() {
  const vp = document.getElementById("viewport");
  const r = vp.getBoundingClientRect();
  return clientToSvgPt(r.left + r.width * 0.5, r.top + r.height * 0.5);
}

function normalizeHexColor(c, fallback = "#3B4754") {
  if (!c) return fallback;
  const s = String(c).trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return fallback;
}

function hasRouteAVessel() {
  return Boolean(
    state.cfg &&
    Array.isArray(state.cfg.trunk_cubic_segments) &&
    Array.isArray(state.cfg.upper_hev_cubic_segments) &&
    Array.isArray(state.cfg.lower_tumour_cubic_segments)
  );
}

function hasCapillaryTrees() {
  return Boolean(
    state.cfg &&
    state.cfg.capillary_trees &&
    document.getElementById("cap_all_base_fills")
  );
}

function hasTumourNest() {
  return Boolean(document.getElementById("tumour_voronoi_nest"));
}

/* --- module: 01_viewport_history.js --- */
// =========================================================================
// 1. Viewport Pan & Zoom
// =========================================================================
function applyViewportTransform() {
  const stage = document.getElementById("stageTransform");
  if (!stage) return;
  const pxW = CANVAS_W * panState.basePxPerPt;
  const pxH = CANVAS_H * panState.basePxPerPt;
  if (svg) {
    svg.style.width = pxW + "px";
    svg.style.height = pxH + "px";
  }
  stage.style.transform = `translate(${panState.x.toFixed(1)}px, ${panState.y.toFixed(1)}px) scale(${panState.zoom.toFixed(4)})`;
  const pct = Math.round(panState.zoom * 100);
  const zr = document.getElementById("zoomRange");
  const zl = document.getElementById("zoomLabel");
  if (zr) zr.value = String(Math.max(40, Math.min(400, pct)));
  if (zl) zl.textContent = pct + "%";
}

function fitToViewport() {
  const vp = document.getElementById("viewport");
  if (!vp) return;
  const r = vp.getBoundingClientRect();
  const pxW = CANVAS_W * panState.basePxPerPt;
  const pxH = CANVAS_H * panState.basePxPerPt;
  const pad = 32;
  const z = Math.min((r.width - pad * 2) / pxW, (r.height - pad * 2) / pxH);
  panState.zoom = Math.max(0.4, Math.min(2.5, z || 1.0));
  panState.x = (r.width - pxW * panState.zoom) * 0.5;
  panState.y = (r.height - pxH * panState.zoom) * 0.5;
  applyViewportTransform();
}

function zoomAtClientPoint(newZoom, clientX, clientY) {
  const vp = document.getElementById("viewport");
  const r = vp.getBoundingClientRect();
  const mx = clientX - r.left;
  const my = clientY - r.top;
  const clamped = Math.max(0.4, Math.min(4.0, newZoom));
  const ratio = clamped / panState.zoom;
  panState.x = mx - (mx - panState.x) * ratio;
  panState.y = my - (my - panState.y) * ratio;
  panState.zoom = clamped;
  applyViewportTransform();
}

// =========================================================================
// 2. Undo / Redo & Auto-Draft
// =========================================================================
function captureStateSnapshot() {
  return {
    cfg: deepClone(state.cfg),
    cellTransforms: deepClone(state.cellTransforms),
    addedCells: deepClone(state.addedCells),
    deletedCells: deepClone(state.deletedCells),
    tumourNest: deepClone(state.tumourNest),
    tumourCells: deepClone(state.tumourCells),
    addedTumourCells: deepClone(state.addedTumourCells),
    labelOffsets: deepClone(state.labelOffsets),
    labelMeta: deepClone(state.labelMeta),
    rtOffset: deepClone(state.rtOffset),
    annotations: deepClone(state.annotations),
    selectedId: state.selectedId,
    selectedKind: state.selectedKind,
    selectedMeta: state.selectedMeta ? deepClone(state.selectedMeta) : null,
    selectedIds: Array.from(state.selectedIds),
    layerOverrides: deepClone(state.layerOverrides),
    zOrder: deepClone(state.zOrder)
  };
}

function snapshotUndo() {
  state.undoStack.push(captureStateSnapshot());
  if (state.undoStack.length > 80) state.undoStack.shift();
  state.redoStack = [];
  markDirty(true);
}

// Lightweight structured command layer (unifies undo, dirty, and mutation log)
const commandLog = [];

function executeCommand(type, targetId, mutator, meta = null) {
  if (typeof mutator !== "function") return null;
  snapshotUndo();
  const result = mutator();
  commandLog.push({
    type: String(type || "edit"),
    targetId: targetId || "",
    ts: Date.now(),
    meta: meta || null,
  });
  if (commandLog.length > 50) commandLog.shift();
  return result;
}

// Coalesce repeated input events (slider drag, colour picking, typing) into one undo step.
let activeEditKey = null;

function beginDocumentEdit(key) {
  if (!key || activeEditKey === key) return false;
  activeEditKey = key;
  snapshotUndo();
  return true;
}

function endDocumentEdit(key) {
  if (!key || activeEditKey === key) activeEditKey = null;
}

function bindDocumentEditEnd(el, key, opts = {}) {
  if (!el) return;
  const end = () => endDocumentEdit(key);
  ["change", "pointerup", "pointercancel", "blur"].forEach(ev => el.addEventListener(ev, end));
  if (opts.endOnKeyup) el.addEventListener("keyup", end);
}

function restoreStateSnapshot(snap) {
  activeEditKey = null;
  state.cfg = snap.cfg;
  state.cellTransforms = snap.cellTransforms;
  state.addedCells = snap.addedCells || [];
  state.deletedCells = snap.deletedCells || [];
  state.tumourNest = snap.tumourNest || state.tumourNest;
  state.tumourCells = snap.tumourCells || {};
  state.addedTumourCells = snap.addedTumourCells || [];
  state.labelOffsets = snap.labelOffsets;
  state.labelMeta = snap.labelMeta;
  state.rtOffset = snap.rtOffset;
  state.annotations = snap.annotations || [];
  state.layerOverrides = snap.layerOverrides || {};
  state.zOrder = snap.zOrder || {};

  syncDynamicObjectsDom();
  Object.keys(state.cellTransforms).forEach(applyCellTransform);
  applyTumourNestTransform();
  Object.keys(state.tumourCells).forEach(applyTumourCellTransform);
  syncAllLabelsDom();
  applyRtOffset();
  restoreDomLayersAndOrder(state.layerOverrides, state.zOrder);
  if (hasRouteAVessel()) redrawVessels(false);
  if (hasCapillaryTrees()) rebuildCapillarySvg();
  rebuildArrowsSvg();
  rebuildLeadersSvg();
  syncWashesDom();
  rebuildAnnotationsSvg();
  renderAnnotationsSidebar();

  state.selectedIds = new Set(snap.selectedIds || []);
  if (state.selectedIds.size > 1) {
    applyMultiSelectClasses();
    updateSidebar();
  } else {
    selectSingle(snap.selectedId, snap.selectedKind, snap.selectedMeta);
  }
  rebuildHandles();
  renderLayerTree();
  markDirty(true);
}

function undoLast() {
  if (!state.undoStack.length) { toast("已到最早记录"); return; }
  state.redoStack.push(captureStateSnapshot());
  restoreStateSnapshot(state.undoStack.pop());
  toast("已撤销");
}

function redoLast() {
  if (!state.redoStack.length) { toast("已到最新状态"); return; }
  state.undoStack.push(captureStateSnapshot());
  restoreStateSnapshot(state.redoStack.pop());
  toast("已重做");
}

function getDraftKey() {
  return "biofig_wb_draft_v2::" + (BOOT.figId || "default");
}

function scheduleDraftSave() {
  clearTimeout(draftTimer);
  if (!isDirty) return;
  draftTimer = setTimeout(async () => {
    if (!isDirty) return;
    const jsonStr = buildOverridesJson();
    if (IS_NATIVE) {
      if (externalConflict || rebuildInFlight || nativeWriteInFlight > 0) {
        const el = document.getElementById("statusDraft");
        if (el) {
          el.textContent = rebuildInFlight || nativeWriteInFlight > 0
            ? "正在保存，自动暂存暂缓"
            : "外部文件已更新，自动暂存已暂停";
        }
        return;
      }
      autosaveInFlight = (async () => {
        const seqBefore = revisionSeq;
        try {
          const api = await getNativeApi();
          const res = await api.autosave(
            BOOT.projectId || "",
            jsonStr,
            currentRevision || null,
            currentFixedFile
          );
          if (res && res.reason === "external_conflict") {
            handleExternalConflict(res, "自动暂存");
            return;
          }
          if (res && res.ok) {
            if (revisionSeq === seqBefore) applyNativeSyncMeta(res);
            const el = document.getElementById("statusDraft");
            if (el && isDirty) el.textContent = `已自动暂存到文件 ${res.ts || ""}`;
          }
        } catch {
          // ignore transient IPC error
        }
      })();
      await autosaveInFlight;
      return;
    }
    try {
      const payload = {
        ts: Date.now(),
        overrides: JSON.parse(jsonStr)
      };
      localStorage.setItem(getDraftKey(), JSON.stringify(payload));
      const d = new Date(payload.ts);
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      const ss = String(d.getSeconds()).padStart(2, "0");
      const el = document.getElementById("statusDraft");
      if (el) el.textContent = `草稿已暂存 ${hh}:${mm}:${ss}`;
    } catch {
      // ignore quota errors
    }
  }, 1400);
}

function clearDraft() {
  clearTimeout(draftTimer);
  if (!IS_NATIVE) {
    try { localStorage.removeItem(getDraftKey()); } catch {}
  }
  document.getElementById("draftBanner")?.classList.remove("show");
}

function checkPendingDraft() {
  if (IS_NATIVE) {
    if (!BOOT.pendingOverrides || typeof BOOT.pendingOverrides !== "object") return;
    const src = BOOT.pendingSource || "working";
    const isAuto = src === "autosave";
    applyImportedOverrides(
      BOOT.pendingOverrides,
      isAuto ? "已恢复上次未保存的自动暂存" : "已载入尚未重渲染的 working 修改"
    );
    runScientificQa();
    markDirty(isAuto);
    const txt = document.getElementById("draftBannerText");
    const btnKeep = document.getElementById("btnRestoreDraft");
    const btnDrop = document.getElementById("btnDismissDraft");
    if (txt) {
      txt.textContent = isAuto
        ? "已恢复上次未保存的自动暂存（未写入 working）。"
        : "已载入尚未重渲染的 working 修改。";
    }
    if (btnKeep) {
      btnKeep.textContent = "保留";
      btnKeep.onclick = () => {
        document.getElementById("draftBanner")?.classList.remove("show");
      };
    }
    if (btnDrop) {
      btnDrop.textContent = "放弃，回到已渲染状态";
      btnDrop.onclick = async () => {
        if (!confirm("确定放弃当前未重渲染的修改，回到已渲染的 SVG 基准状态吗？")) return;
        try {
          const api = await getNativeApi();
          await api.discard_autosave(BOOT.projectId || "");
          markDirty(false);
          const res = await api.open_project(BOOT.projectId || "", true);
          if (res && !res.ok) throw new Error(res.error || "重载失败");
        } catch (err) {
          toast("回退失败: " + err.message, 3200);
        }
      };
    }
    document.getElementById("draftBanner")?.classList.add("show");
    return;
  }
  try {
    const raw = localStorage.getItem(getDraftKey());
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.overrides) return;
    const curStr = buildOverridesJson();
    const draftStr = JSON.stringify(parsed.overrides, null, 2);
    if (curStr === draftStr) return;
    const d = new Date(parsed.ts || Date.now());
    const txt = document.getElementById("draftBannerText");
    if (txt) txt.textContent = `检测到上次未保存草稿（${d.toLocaleString()}），是否恢复？`;
    document.getElementById("draftBanner")?.classList.add("show");
    document.getElementById("btnRestoreDraft").onclick = () => {
      applyImportedOverrides(parsed.overrides, "已恢复浏览器暂存草稿");
      document.getElementById("draftBanner")?.classList.remove("show");
    };
    document.getElementById("btnDismissDraft").onclick = () => {
      clearDraft();
      toast("已清除旧草稿");
    };
  } catch {
    // ignore
  }
}

/* --- module: 02_objects_cells.js --- */
// =========================================================================
// 3. Cell, Tumour, Label & RT Transforms + Master Library Insertion
// =========================================================================
function getCellLayerDefault() {
  const sel = document.getElementById("selInsertLayer");
  if (sel && sel.value && document.getElementById(sel.value)) return sel.value;
  if (document.getElementById("layer_05_cells")) return "layer_05_cells";
  return ALL_LAYERS[ALL_LAYERS.length - 1] || "";
}

function buildMasterCellDomGroup(item, cid, cx, cy, targetW, rotateDeg, flipX, strokePt) {
  const [tx0, ty0, tx1, ty1] = item.tight_bbox || item.vb || [0, 0, 100, 100];
  const tw = Math.max(1e-3, tx1 - tx0);
  const th = Math.max(1e-3, ty1 - ty0);
  const scale = Number(targetW) / tw;
  const txCenter = -(tx0 + tw * 0.5);
  const tyCenter = -(ty0 + th * 0.5);
  const sx = flipX ? -scale : scale;
  const baseTf = `translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${Number(rotateDeg).toFixed(2)}) scale(${sx.toFixed(5)},${scale.toFixed(5)}) translate(${txCenter.toFixed(2)},${tyCenter.toFixed(2)})`;

  const g = document.createElementNS(NS, "g");
  g.setAttribute("id", cid);
  g.setAttribute("data-cell", item.stem);
  g.setAttribute("data-stem", item.stem);
  g.setAttribute("data-cx", cx.toFixed(2));
  g.setAttribute("data-cy", cy.toFixed(2));
  g.setAttribute("data-target-w", Number(targetW).toFixed(2));
  g.setAttribute("data-rotate-deg", Number(rotateDeg).toFixed(1));
  g.setAttribute("data-flip-x", flipX ? "1" : "0");
  g.setAttribute("data-stroke-pt", Number(strokePt).toFixed(2));
  g.setAttribute("transform", baseTf);
  g.innerHTML = item.inner_svg || "";

  // Prefix child IDs & normalize stroke width to exact target_stroke_pt
  const rawSw = (Number(strokePt) / Math.max(1e-5, scale)).toFixed(3);
  let idx = 0;
  g.querySelectorAll("*").forEach(el => {
    const oldId = el.getAttribute("id");
    if (oldId) el.setAttribute("id", `${cid}_${oldId}`);
    else el.setAttribute("id", `${cid}_p${++idx}`);
    const sw = el.getAttribute("stroke-width");
    const st = el.getAttribute("stroke");
    if (st && st !== "none") {
      el.setAttribute("stroke-width", rawSw);
    } else if (sw && parseFloat(sw) > 0) {
      el.setAttribute("stroke-width", rawSw);
    }
  });
  return { g, baseTf };
}

function insertCellFromLibrary(stem, cx, cy) {
  const item = MASTER_BY_STEM[stem];
  if (!item) { toast("未找到细胞母版: " + stem); return; }
  snapshotUndo();
  const cid = `custom_cell_${state.customCellSeq++}`;
  const targetLayerId = getCellLayerDefault();
  const targetW = Number(item.default_w || 18.0);
  const strokePt = Number(item.stroke_pt || 0.90);
  const { g, baseTf } = buildMasterCellDomGroup(item, cid, cx, cy, targetW, 0, false, strokePt);
  const layerEl = document.getElementById(targetLayerId) || svg;
  layerEl.appendChild(g);

  state.cellTransforms[cid] = {
    dx: 0, dy: 0, drot: 0, scale: 1.0, dflip: false,
    cx0: cx, cy0: cy, baseTf,
    isCustom: true, sourceId: cid, layer: targetLayerId,
    stem: item.stem, baseTargetW: targetW, baseRotateDeg: 0, baseFlipX: false, strokePt
  };
  ORIGINAL_CELL_PROTOS[cid] = g.cloneNode(true);
  bindCellDomInteractions(g, cid);
  applyCellTransform(cid);
  selectSingle(cid, "cell");
  renderLayerTree();
  recordRecentCell(item.stem);
  toast(`已添加 ${item.name}（宽 ${targetW} pt）`);
}

function applyCellTransform(id) {
  const g = document.getElementById(id);
  const tr = state.cellTransforms[id];
  if (!g || !tr) return;
  const isDel = state.deletedCells.includes(id);
  g.style.display = isDel ? "none" : "";
  if (isDel) return;
  if (
    Math.abs(tr.dx) < 0.01 &&
    Math.abs(tr.dy) < 0.01 &&
    Math.abs(tr.drot) < 0.05 &&
    Math.abs(tr.scale - 1.0) < 0.001 &&
    !tr.dflip
  ) {
    if (tr.baseTf) g.setAttribute("transform", tr.baseTf);
    else g.removeAttribute("transform");
    return;
  }
  const sx = tr.dflip ? -tr.scale : tr.scale;
  const sy = tr.scale;
  const prefix = `translate(${tr.dx.toFixed(2)},${tr.dy.toFixed(2)}) translate(${tr.cx0.toFixed(2)},${tr.cy0.toFixed(2)}) rotate(${tr.drot.toFixed(1)}) scale(${sx.toFixed(4)},${sy.toFixed(4)}) translate(${(-tr.cx0).toFixed(2)},${(-tr.cy0).toFixed(2)})`;
  g.setAttribute("transform", `${prefix} ${tr.baseTf}`.trim());
}

function applyTumourNestTransform() {
  const nest = document.getElementById("tumour_voronoi_nest");
  if (!nest) return;
  const tn = state.tumourNest;
  if (Math.abs(tn.dx) < 0.01 && Math.abs(tn.dy) < 0.01 && Math.abs(tn.scale - 1.0) < 0.001) {
    nest.removeAttribute("transform");
  } else {
    const tf = `translate(${tn.dx.toFixed(2)},${tn.dy.toFixed(2)}) translate(${tn.cx0.toFixed(2)},${tn.cy0.toFixed(2)}) scale(${tn.scale.toFixed(4)},${tn.scale.toFixed(4)}) translate(${(-tn.cx0).toFixed(2)},${(-tn.cy0).toFixed(2)})`;
    nest.setAttribute("transform", tf);
  }
}

function applyTumourCellTransform(id) {
  const g = document.getElementById(id);
  const tc = state.tumourCells[id];
  if (!g || !tc) return;
  g.style.display = tc.deleted ? "none" : "";
  if (tc.deleted) return;
  if (Math.abs(tc.dx) < 0.01 && Math.abs(tc.dy) < 0.01 && Math.abs(tc.drot) < 0.05 && Math.abs(tc.scale - 1.0) < 0.001 && !tc.flip_x) {
    g.removeAttribute("transform");
  } else {
    const sx = tc.flip_x ? -tc.scale : tc.scale;
    const tf = `translate(${tc.dx.toFixed(2)},${tc.dy.toFixed(2)}) translate(${tc.cx0.toFixed(2)},${tc.cy0.toFixed(2)}) rotate(${tc.drot.toFixed(1)}) scale(${sx.toFixed(4)},${tc.scale.toFixed(4)}) translate(${(-tc.cx0).toFixed(2)},${(-tc.cy0).toFixed(2)})`;
    g.setAttribute("transform", tf);
  }
}

function getElementKind(id) {
  if (id in state.cellTransforms) return "cell";
  if (id in state.tumourCells) return "tumour_cell";
  if (id in state.labelOffsets) return "label";
  if (id === "rt_trefoil_group") return "rt";
  if (id === "tumour_voronoi_nest") return "tumour_nest";
  return null;
}

function getElementLayerId(el) {
  let cur = el;
  while (cur && cur.parentElement && cur.parentElement !== svg) {
    cur = cur.parentElement;
  }
  return cur?.getAttribute?.("id") || "";
}

function isElementLockedOrHidden(el) {
  const lid = getElementLayerId(el);
  return lockedLayers.has(lid) || hiddenLayers.has(lid);
}

function startObjectDrag(evt, id, kind) {
  if (currentTool === "pan" || spaceHeld || currentTool === "ruler") return;
  if (currentTool === "annot") {
    evt.stopPropagation(); evt.preventDefault();
    const p = clientToSvgPt(evt.clientX, evt.clientY);
    addAnnotationAt(p.x, p.y, id);
    return;
  }
  const el = document.getElementById(id);
  if (el && isElementLockedOrHidden(el)) return;

  evt.stopPropagation(); evt.preventDefault();

  if (evt.shiftKey && ["cell", "tumour_cell", "label", "rt"].includes(kind)) {
    toggleMultiSelect(id, kind);
    return;
  }

  // If clicking an item already in a multi-selection, drag the whole group
  if (state.selectedIds.size > 1 && state.selectedIds.has(id)) {
    const startPt = clientToSvgPt(evt.clientX, evt.clientY);
    const items = [];
    state.selectedIds.forEach(sid => {
      const sk = getElementKind(sid);
      if (sk === "cell") items.push({ id: sid, kind: sk, origDx: state.cellTransforms[sid].dx, origDy: state.cellTransforms[sid].dy });
      else if (sk === "tumour_cell") items.push({ id: sid, kind: sk, origDx: state.tumourCells[sid].dx, origDy: state.tumourCells[sid].dy });
      else if (sk === "label") items.push({ id: sid, kind: sk, origDx: state.labelOffsets[sid].dx, origDy: state.labelOffsets[sid].dy });
      else if (sk === "rt") items.push({ id: sid, kind: sk, origDx: state.rtOffset.dx, origDy: state.rtOffset.dy });
    });
    activeDrag = { kind: "multi", startPt, items, dragSnapshotPending: true };
    return;
  }

  selectSingle(id, kind);
  const startPt = clientToSvgPt(evt.clientX, evt.clientY);
  if (kind === "cell") {
    activeDrag = { kind: "cell", id, startPt, origDx: state.cellTransforms[id].dx, origDy: state.cellTransforms[id].dy, dragSnapshotPending: true };
  } else if (kind === "tumour_cell") {
    activeDrag = { kind: "tumour_cell", id, startPt, origDx: state.tumourCells[id].dx, origDy: state.tumourCells[id].dy, dragSnapshotPending: true };
  } else if (kind === "label") {
    activeDrag = { kind: "label", id, startPt, origDx: state.labelOffsets[id].dx, origDy: state.labelOffsets[id].dy, dragSnapshotPending: true };
  } else if (kind === "rt") {
    activeDrag = { kind: "rt", id, startPt, origDx: state.rtOffset.dx, origDy: state.rtOffset.dy, dragSnapshotPending: true };
  }
}

function bindCellDomInteractions(g, gid) {
  if (g.dataset.wbBound) return;
  g.dataset.wbBound = "1";
  g.classList.add("draggable");
  g.addEventListener("pointerdown", evt => startObjectDrag(evt, gid, "cell"));
}

function bindTumourCellDomInteractions(g, gid) {
  if (g.dataset.wbBound) return;
  g.dataset.wbBound = "1";
  g.classList.add("draggable");
  g.addEventListener("pointerdown", evt => {
    if (state.selectedKind === "tumour_nest" && !evt.shiftKey && currentTool === "select") {
      evt.stopPropagation(); evt.preventDefault();
      const startPt = clientToSvgPt(evt.clientX, evt.clientY);
      activeDrag = { kind: "tumour_nest", startPt, origDx: state.tumourNest.dx, origDy: state.tumourNest.dy, dragSnapshotPending: true };
      return;
    }
    startObjectDrag(evt, gid, "tumour_cell");
  });
}

function applyLabelOffset(id) {
  const t = document.getElementById(id);
  const lo = state.labelOffsets[id];
  if (!t || !lo) return;
  const lm = state.labelMeta[id];
  if (lm && lm.deleted) { t.style.display = "none"; return; }
  t.style.display = "";
  const nx = lo.origX + lo.dx;
  const ny = lo.origY + lo.dy;
  t.setAttribute("x", nx.toFixed(2));
  t.setAttribute("y", ny.toFixed(2));
  const tspans = t.querySelectorAll("tspan");
  if (lm && (lm.edited || lm.isCustom)) {
    tspans.forEach(sp => { if (sp.hasAttribute("x")) sp.setAttribute("x", nx.toFixed(2)); });
  } else {
    tspans.forEach((sp, i) => {
      if (lo.tspansOrigX && lo.tspansOrigX[i] !== null && lo.tspansOrigX[i] !== undefined) {
        sp.setAttribute("x", (lo.tspansOrigX[i] + lo.dx).toFixed(2));
      }
    });
  }
}

function bindLabelInteractions(t, tid) {
  if (t.dataset.wbBound) return;
  t.dataset.wbBound = "1";
  t.classList.add("draggable");
  t.addEventListener("pointerdown", evt => startObjectDrag(evt, tid, "label"));
  t.addEventListener("dblclick", evt => {
    if (currentTool !== "select") return;
    evt.stopPropagation(); evt.preventDefault();
    selectSingle(tid, "label");
    switchRightTab("props");
    const box = document.getElementById("inpTextContent");
    if (box) { box.focus(); box.select(); }
  });
}

function renderLabelDom(id) {
  const meta = state.labelMeta[id];
  const lo = state.labelOffsets[id];
  if (!meta || !lo) return;
  const lblLayer = document.getElementById("layer_07_labels") || document.getElementById(ALL_LAYERS[ALL_LAYERS.length - 1]) || svg;
  let t = document.getElementById(id);
  if (meta.deleted) {
    if (t) t.style.display = "none";
    return;
  }
  if (!t) {
    t = document.createElementNS(NS, "text");
    t.setAttribute("id", id);
    t.setAttribute("font-family", "Helvetica Neue, Helvetica, Arial, sans-serif");
    lblLayer.appendChild(t);
    bindLabelInteractions(t, id);
  }
  t.style.display = "";
  if (!meta.edited && !meta.isCustom && INITIAL_LABEL_HTML[id] !== undefined) {
    t.innerHTML = INITIAL_LABEL_HTML[id];
    t.setAttribute("font-size", String(meta.origFontSize));
    t.setAttribute("fill", meta.origFill);
    t.setAttribute("text-anchor", meta.origAnchor);
    if (meta.origBold) t.setAttribute("font-weight", "bold"); else t.removeAttribute("font-weight");
    if (meta.origItalic) t.setAttribute("font-style", "italic"); else t.removeAttribute("font-style");
    applyLabelOffset(id);
    return;
  }
  t.setAttribute("font-size", Number(meta.fontSize).toFixed(1));
  t.setAttribute("fill", meta.fill);
  t.setAttribute("text-anchor", meta.anchor || "middle");
  if (meta.bold) t.setAttribute("font-weight", "bold"); else t.removeAttribute("font-weight");
  if (meta.italic) t.setAttribute("font-style", "italic"); else t.removeAttribute("font-style");
  const lines = (meta.lines && meta.lines.length) ? meta.lines : [""];
  const xNow = (lo.origX + lo.dx).toFixed(2);
  const yNow = (lo.origY + lo.dy).toFixed(2);
  t.setAttribute("x", xNow);
  t.setAttribute("y", yNow);
  t.innerHTML = "";
  lines.forEach((ln, idx) => {
    const sp = document.createElementNS(NS, "tspan");
    sp.setAttribute("x", xNow);
    sp.setAttribute("dy", idx === 0 ? "0" : (Number(meta.fontSize) * 1.24).toFixed(2));
    sp.textContent = ln;
    t.appendChild(sp);
  });
}

function syncAllLabelsDom() {
  Object.keys(state.labelMeta).forEach(renderLabelDom);
  const lblLayer = document.getElementById("layer_07_labels");
  if (lblLayer) {
    Array.from(lblLayer.querySelectorAll("text")).forEach(t => {
      const tid = t.getAttribute("id");
      if (tid && tid.startsWith("custom_lbl_") && !(tid in state.labelMeta)) t.remove();
    });
  }
}

function syncDynamicObjectsDom() {
  // Custom cells
  const validCustomCells = new Set(Object.keys(state.cellTransforms).filter(id => state.cellTransforms[id].isCustom));
  svg.querySelectorAll('g[id^="custom_cell_"]').forEach(el => {
    if (!validCustomCells.has(el.getAttribute("id"))) el.remove();
  });
  validCustomCells.forEach(cid => {
    const tr = state.cellTransforms[cid];
    let existing = document.getElementById(cid);
    if (existing && !tr.baseTf) {
      if (tr.stem && MASTER_BY_STEM[tr.stem]) {
        existing.remove();
        existing = null;
      } else {
        tr.baseTf = existing.getAttribute("transform") || "";
      }
    }
    if (!existing) {
      let node = null;
      if (!tr.baseTf && tr.stem && MASTER_BY_STEM[tr.stem]) {
        const built = buildMasterCellDomGroup(MASTER_BY_STEM[tr.stem], cid, tr.cx0, tr.cy0, tr.baseTargetW, tr.baseRotateDeg, tr.baseFlipX, tr.strokePt);
        node = built.g;
        tr.baseTf = built.baseTf;
        if (!ORIGINAL_CELL_PROTOS[cid]) ORIGINAL_CELL_PROTOS[cid] = node.cloneNode(true);
      } else if (ORIGINAL_CELL_PROTOS[cid]) {
        node = ORIGINAL_CELL_PROTOS[cid].cloneNode(true);
        if (!tr.baseTf) tr.baseTf = node.getAttribute("transform") || "";
      } else if (tr.sourceId && ORIGINAL_CELL_PROTOS[tr.sourceId]) {
        node = ORIGINAL_CELL_PROTOS[tr.sourceId].cloneNode(true);
        node.setAttribute("id", cid);
        if (!tr.baseTf) tr.baseTf = node.getAttribute("transform") || "";
      } else if (tr.stem && MASTER_BY_STEM[tr.stem]) {
        const built = buildMasterCellDomGroup(MASTER_BY_STEM[tr.stem], cid, tr.cx0, tr.cy0, tr.baseTargetW, tr.baseRotateDeg, tr.baseFlipX, tr.strokePt);
        node = built.g;
        tr.baseTf = built.baseTf;
        if (!ORIGINAL_CELL_PROTOS[cid]) ORIGINAL_CELL_PROTOS[cid] = node.cloneNode(true);
      }
      if (node) {
        delete node.dataset.wbBound;
        const targetLayer = document.getElementById(tr.layer || getCellLayerDefault()) || svg;
        targetLayer.appendChild(node);
        bindCellDomInteractions(node, cid);
      }
    }
  });

  // Custom tumour cells
  const validCustomTumours = new Set(Object.keys(state.tumourCells).filter(id => state.tumourCells[id].isCustom));
  svg.querySelectorAll('g[id^="custom_tumour_"]').forEach(el => {
    if (!validCustomTumours.has(el.getAttribute("id"))) el.remove();
  });
  const tumNest = document.getElementById("tumour_voronoi_nest");
  validCustomTumours.forEach(tid => {
    const tc = state.tumourCells[tid];
    if (!document.getElementById(tid) && tumNest) {
      const proto = ORIGINAL_TUMOUR_PROTOS[tc.sourceId];
      if (proto) {
        const clone = proto.cloneNode(true);
        clone.setAttribute("id", tid);
        delete clone.dataset.wbBound;
        tumNest.appendChild(clone);
        bindTumourCellDomInteractions(clone, tid);
      }
    }
  });
}

function applyRtOffset() {
  const rt = document.getElementById("rt_trefoil_group");
  if (!rt) return;
  rt.setAttribute("transform", `translate(${state.rtOffset.dx.toFixed(2)},${state.rtOffset.dy.toFixed(2)}) ${state.rtOffset.baseTf}`.trim());
}

/* --- module: 03_vessels_arrows.js --- */
// =========================================================================
// 4. Route A Vessel, Capillary, Arrow & Leader Geometry (Preserved 100%)
// =========================================================================
function evalCubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
  ];
}

function sampleCubicPolyline(segs, nPerSeg) {
  const pts = [];
  segs.forEach((seg, idx) => {
    const startK = idx === 0 ? 0 : 1;
    for (let k = startK; k <= nPerSeg; k++) pts.push(evalCubic(seg[0], seg[1], seg[2], seg[3], k / nPerSeg));
  });
  return pts;
}

function buildCorridorPolygon(centerPts, halfWidths) {
  const left = [], right = [];
  const n = centerPts.length;
  for (let i = 0; i < n; i++) {
    const [x, y] = centerPts[i];
    let dx, dy;
    if (i === 0) { dx = centerPts[1][0] - x; dy = centerPts[1][1] - y; }
    else if (i === n - 1) { dx = x - centerPts[n - 2][0]; dy = y - centerPts[n - 2][1]; }
    else { dx = centerPts[i + 1][0] - centerPts[i - 1][0]; dy = centerPts[i + 1][1] - centerPts[i - 1][1]; }
    const ln = Math.hypot(dx, dy) || 1;
    const nx = -dy / ln, ny = dx / ln;
    const hw = halfWidths[i];
    left.push([x + nx * hw, y + ny * hw]);
    right.push([x - nx * hw, y - ny * hw]);
  }
  return "M " + left.concat(right.reverse()).map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L ") + " Z";
}

function evalQuad(p0, p1, p2, t) {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}

function buildTaperedBranchPolygon(pts, w0, w1, nSteps = 20, flareRoot = 0.0) {
  const samples = [];
  for (let i = 0; i <= nSteps; i++) samples.push(evalQuad(pts[0], pts[1], pts[2], i / nSteps));
  const left = [], right = [];
  for (let i = 0; i <= nSteps; i++) {
    const u = i / nSteps;
    const [x, y] = samples[i];
    let dx, dy;
    if (i === 0) { dx = samples[1][0] - x; dy = samples[1][1] - y; }
    else if (i === nSteps) { dx = x - samples[nSteps - 1][0]; dy = y - samples[nSteps - 1][1]; }
    else { dx = samples[i + 1][0] - samples[i - 1][0]; dy = samples[i + 1][1] - samples[i - 1][1]; }
    const ln = Math.hypot(dx, dy) || 1;
    const nx = -dy / ln, ny = dx / ln;
    let hw = 0.5 * (w0 + (w1 - w0) * u);
    if (flareRoot > 0 && u < 0.22) hw *= 1.0 + flareRoot * Math.pow(1.0 - u / 0.22, 2);
    left.push([x + nx * hw, y + ny * hw]);
    right.push([x - nx * hw, y - ny * hw]);
  }
  const dxE = samples[nSteps][0] - samples[nSteps - 1][0];
  const dyE = samples[nSteps][1] - samples[nSteps - 1][1];
  const lnE = Math.hypot(dxE, dyE) || 1;
  const tipR = 0.5 * w1 * 1.15;
  const tipMid = [samples[nSteps][0] + (dxE / lnE) * tipR, samples[nSteps][1] + (dyE / lnE) * tipR];
  return "M " + left.concat([tipMid], right.reverse()).map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L ") + " Z";
}

function getVesselWidths() {
  const vw = state.cfg.vessel_widths || {};
  return {
    trunkStart: Number(vw.trunk_hw_start ?? 15.2),
    trunkEnd: Number(vw.trunk_hw_end ?? 14.2),
    upperStart: Number(vw.upper_hw_start ?? 13.6),
    upperEnd: Number(vw.upper_hw_end ?? 11.8),
    lowerStart: Number(vw.lower_hw_start ?? 14.2),
    lowerEnd: Number(vw.lower_hw_end ?? 12.6),
    wallT: Number(vw.wall_t ?? 1.75),
    flatThick: Number(vw.flat_thick ?? 2.0),
    hevThick: Number(vw.hev_thick ?? 3.9)
  };
}

function offsetSides(pts, hws) {
  const topPts = [], botPts = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    const dx = pts[i1][0] - pts[i0][0], dy = pts[i1][1] - pts[i0][1];
    const ln = Math.hypot(dx, dy) || 1.0;
    const nxTop = dy / ln, nyTop = -dx / ln;
    const hw = hws[i];
    topPts.push([pts[i][0] + nxTop * hw, pts[i][1] + nyTop * hw]);
    botPts.push([pts[i][0] - nxTop * hw, pts[i][1] - nyTop * hw]);
  }
  return { topPts, botPts };
}

function unitTangent(pts, idx) {
  const i0 = Math.max(0, idx - 1), i1 = Math.min(pts.length - 1, idx + 1);
  const dx = pts[i1][0] - pts[i0][0], dy = pts[i1][1] - pts[i0][1];
  const ln = Math.hypot(dx, dy) || 1.0;
  return [dx / ln, dy / ln];
}

function cubicTangentBlend(p0, t0, p3, t3, handleFrac = 0.45, steps = 22) {
  const d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) * handleFrac;
  const p1 = [p0[0] + t0[0] * d, p0[1] + t0[1] * d];
  const p2 = [p3[0] - t3[0] * d, p3[1] - t3[1] * d];
  const out = [];
  for (let k = 1; k < steps; k++) out.push(evalCubic(p0, p1, p2, p3, k / steps));
  return out;
}

function offsetCurveInward(pts, dist, sign = 1.0) {
  const res = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    const dx = pts[i1][0] - pts[i0][0], dy = pts[i1][1] - pts[i0][1];
    const ln = Math.hypot(dx, dy) || 1.0;
    const nx = (-dy / ln) * sign, ny = (dx / ln) * sign;
    res.push([pts[i][0] + nx * dist, pts[i][1] + ny * dist]);
  }
  return res;
}

function buildYChains(trunkPts, trunkHw, upperPts, upperHw, lowerPts, lowerHw, trCutOffset = 4, brCut = 11, filletSteps = 22) {
  const { topPts: trTop, botPts: trBot } = offsetSides(trunkPts, trunkHw);
  const { topPts: upTop, botPts: upBot } = offsetSides(upperPts, upperHw);
  const { topPts: loTop, botPts: loBot } = offsetSides(lowerPts, lowerHw);

  const trCut = trunkPts.length - 1 - trCutOffset;
  const topBlend = cubicTangentBlend(trTop[trCut], unitTangent(trTop, trCut), upTop[brCut], unitTangent(upTop, brCut), 0.45, filletSteps);
  const tLoBot = unitTangent(loBot, brCut);
  const tTrBot = unitTangent(trBot, trCut);
  const botBlend = cubicTangentBlend(loBot[brCut], [-tLoBot[0], -tLoBot[1]], trBot[trCut], [-tTrBot[0], -tTrBot[1]], 0.45, filletSteps);

  const crotchUp = upBot[brCut];
  const tUpBot = unitTangent(upBot, brCut);
  const tUpBotRev = [-tUpBot[0], -tUpBot[1]];
  const crotchLo = loTop[brCut];
  const tLoTop = unitTangent(loTop, brCut);
  const crotchApex = [Math.min(crotchUp[0], crotchLo[0]) - 6.0, 0.5 * (crotchUp[1] + crotchLo[1])];
  const d1 = Math.max(8.0, Math.hypot(crotchApex[0] - crotchUp[0], crotchApex[1] - crotchUp[1]) * 0.65);
  const d2 = Math.max(8.0, Math.hypot(crotchLo[0] - crotchApex[0], crotchLo[1] - crotchApex[1]) * 0.65);
  const crotchCurve = [crotchUp];
  for (let k = 1; k <= filletSteps; k++) {
    crotchCurve.push(evalCubic(
      crotchUp,
      [crotchUp[0] + tUpBotRev[0] * d1 * 0.55, crotchUp[1] + tUpBotRev[1] * d1 * 0.55],
      [crotchApex[0], crotchApex[1] - 0.55 * Math.abs(crotchApex[1] - crotchUp[1])],
      crotchApex,
      k / filletSteps
    ));
  }
  for (let k = 1; k <= filletSteps; k++) {
    crotchCurve.push(evalCubic(
      crotchApex,
      [crotchApex[0], crotchApex[1] + 0.55 * Math.abs(crotchLo[1] - crotchApex[1])],
      [crotchLo[0] - tLoTop[0] * d2 * 0.55, crotchLo[1] - tLoTop[1] * d2 * 0.55],
      crotchLo,
      k / filletSteps
    ));
  }

  const poly = []
    .concat(trTop.slice(0, trCut + 1))
    .concat(topBlend)
    .concat(upTop.slice(brCut))
    .concat(upBot.slice(brCut + 1).slice().reverse())
    .concat(crotchCurve)
    .concat(loTop.slice(brCut + 1))
    .concat(loBot.slice(brCut).slice().reverse())
    .concat(botBlend)
    .concat(trBot.slice(0, trCut + 1).slice().reverse());
  const dClosed = "M " + poly.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L ") + " Z";
  return { dClosed, trTop, trBot, upTop, upBot, loTop, loBot, topBlend, botBlend: botBlend.slice().reverse(), crotchCurve };
}

function getRouteAOuterTops() {
  if (!hasRouteAVessel()) return { upTop: [], loTop: [] };
  const vw = getVesselWidths();
  const upperPts = sampleCubicPolyline(state.cfg.upper_hev_cubic_segments, 22);
  const lowerPts = sampleCubicPolyline(state.cfg.lower_tumour_cubic_segments, 24);
  const upHw = upperPts.map((_, i) => vw.upperStart - (vw.upperStart - vw.upperEnd) * (i / (upperPts.length - 1)));
  const loHw = lowerPts.map((_, i) => vw.lowerStart - (vw.lowerStart - vw.lowerEnd) * (i / (lowerPts.length - 1)));
  const { topPts: upTop } = offsetSides(upperPts, upHw);
  const { topPts: loTop } = offsetSides(lowerPts, loHw);
  return {
    upTop: upTop.map((p, i) => ({ ox: p[0], oy: p[1], cx: upperPts[i][0], cy: upperPts[i][1] })),
    loTop: loTop.map((p, i) => ({ ox: p[0], oy: p[1], cx: lowerPts[i][0], cy: lowerPts[i][1] }))
  };
}

function updateLumenClearanceBox() {
  const el = document.getElementById("lumenClearanceLive");
  if (!el || !hasRouteAVessel()) return;
  const vw = getVesselWidths();
  const netTrunk = 2 * vw.trunkEnd - 2 * (vw.wallT + vw.flatThick);
  const netHev = 2 * vw.upperEnd - 2 * (vw.wallT + vw.hevThick);
  const netTum = 2 * vw.lowerEnd - 2 * (vw.wallT + vw.flatThick);
  el.innerHTML =
    `<b>净腔宽参考</b>（末段扣除管壁与内皮）：<br>` +
    `主干 <b>${netTrunk.toFixed(1)} pt</b> · 上支HEV <b style="color:${netHev < 11 ? "#DC2626" : "#059669"}">${netHev.toFixed(1)} pt</b> · 下支肿瘤 <b>${netTum.toFixed(1)} pt</b>`;
}

function redrawVessels(markEdited = true) {
  if (!hasRouteAVessel()) return;
  const vw = getVesselWidths();
  const trunkPts = sampleCubicPolyline(state.cfg.trunk_cubic_segments, 24);
  const upperPts = sampleCubicPolyline(state.cfg.upper_hev_cubic_segments, 22);
  const lowerPts = sampleCubicPolyline(state.cfg.lower_tumour_cubic_segments, 24);
  const trunkHw = trunkPts.map((_, i) => vw.trunkStart - (vw.trunkStart - vw.trunkEnd) * (i / (trunkPts.length - 1)));
  const upperHw = upperPts.map((_, i) => vw.upperStart - (vw.upperStart - vw.upperEnd) * (i / (upperPts.length - 1)));
  const lowerHw = lowerPts.map((_, i) => vw.lowerStart - (vw.lowerStart - vw.lowerEnd) * (i / (lowerPts.length - 1)));

  if (document.getElementById("vessel_outer_wall_fill")) {
    const outerY = buildYChains(trunkPts, trunkHw, upperPts, upperHw, lowerPts, lowerHw, 4, 11, 22);
    const sleeveIdx = 3;
    const lumenY = buildYChains(
      trunkPts.slice(sleeveIdx),
      trunkHw.slice(sleeveIdx).map(hw => Math.max(2.0, hw - vw.wallT)),
      upperPts,
      upperHw.map(hw => Math.max(2.0, hw - vw.wallT)),
      lowerPts,
      lowerHw.map(hw => Math.max(2.0, hw - vw.wallT)),
      4, 11, 22
    );
    const lumenCrotch = offsetCurveInward(outerY.crotchCurve, vw.wallT, 1.0);
    lumenCrotch[0] = lumenY.upBot[11];
    lumenCrotch[lumenCrotch.length - 1] = lumenY.loTop[11];
    const lTrCut = trunkPts.slice(sleeveIdx).length - 1 - 4;
    const lumenPoly = []
      .concat(lumenY.trTop.slice(0, lTrCut + 1))
      .concat(lumenY.topBlend)
      .concat(lumenY.upTop.slice(11))
      .concat(lumenY.upBot.slice(12).slice().reverse())
      .concat(lumenCrotch)
      .concat(lumenY.loTop.slice(12))
      .concat(lumenY.loBot.slice(11).slice().reverse())
      .concat(lumenY.botBlend.slice().reverse())
      .concat(lumenY.trBot.slice(0, lTrCut + 1).slice().reverse());
    const lumenD = "M " + lumenPoly.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L ") + " Z";

    document.getElementById("vessel_outer_wall_stroke")?.setAttribute("d", outerY.dClosed);
    document.getElementById("vessel_outer_wall_fill")?.setAttribute("d", outerY.dClosed);
    document.getElementById("vessel_lumen_fill")?.setAttribute("d", lumenD);

    const pSTop = outerY.trTop[sleeveIdx + 2];
    const pSBot = outerY.trBot[sleeveIdx - 1];
    const cutCurve = [];
    for (let k = 1; k < 14; k++) {
      cutCurve.push(evalCubic(
        pSTop,
        [pSTop[0] + 2.5, 0.72 * pSTop[1] + 0.28 * pSBot[1]],
        [pSBot[0] + 5.5, 0.32 * pSTop[1] + 0.68 * pSBot[1]],
        pSBot,
        k / 14.0
      ));
    }
    const sleevePoly = []
      .concat(outerY.trTop.slice(0, sleeveIdx + 3))
      .concat(cutCurve)
      .concat(outerY.trBot.slice(0, sleeveIdx).slice().reverse());
    const sleeveD = "M " + sleevePoly.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L ") + " Z";
    document.getElementById("vessel_left_intact_sleeve")?.setAttribute("d", sleeveD);

    const endoGrp = document.getElementById("vessel_endothelial_lining");
    if (endoGrp) {
      endoGrp.setAttribute("opacity", markEdited ? "0.38" : "1");
      if (markEdited && !state.vesselDimToastShown) {
        state.vesselDimToastShown = true;
        toast(IS_LIVE ? "血管已变形，点顶部「保存并重渲染」即可一键重贴内皮" : "血管已变形，保存 JSON 回灌脚本后将自动重贴内皮");
      }
    }
    if (hasCapillaryTrees()) rebuildCapillarySvg();
    updateLumenClearanceBox();
    return;
  }

  if (!document.getElementById("guide_corridor_trunk")) return;
  document.getElementById("guide_corridor_trunk")?.setAttribute("d", buildCorridorPolygon(trunkPts, trunkHw));
  document.getElementById("guide_corridor_upper_hev")?.setAttribute("d", buildCorridorPolygon(upperPts, upperHw));
  document.getElementById("guide_corridor_lower_tumour")?.setAttribute("d", buildCorridorPolygon(lowerPts, lowerHw));
}

function rebuildCapillarySvg() {
  if (!hasCapillaryTrees()) return;
  const baseStrokeGrp = document.getElementById("cap_all_base_strokes");
  const baseFillGrp = document.getElementById("cap_all_base_fills");
  const invStrokeGrp = document.getElementById("cap_invade_strokes");
  const invFillGrp = document.getElementById("cap_invade_fills");
  const invBlendGrp = document.getElementById("cap_invade_wall_blends");
  if (!baseStrokeGrp || !baseFillGrp || !invStrokeGrp || !invFillGrp || !invBlendGrp) return;

  baseStrokeGrp.innerHTML = "";
  baseFillGrp.innerHTML = "";
  invStrokeGrp.innerHTML = "";
  invFillGrp.innerHTML = "";
  invBlendGrp.innerHTML = "";

  const baseItems = [], invItems = [];
  Object.keys(state.cfg.capillary_trees || {}).forEach(tname => {
    (state.cfg.capillary_trees[tname] || []).forEach((b, bIdx) => {
      if (b.invade_over_tumour) invItems.push({ tname, bIdx, b });
      else baseItems.push({ tname, bIdx, b });
    });
  });

  const appendBranchPair = (sGrp, fGrp, item, dStr) => {
    const bid = item.b.id;
    const sEl = document.createElementNS(NS, "path");
    sEl.setAttribute("id", `${bid}_stroke`);
    sEl.setAttribute("d", dStr);
    sEl.setAttribute("fill", "none");
    sEl.setAttribute("stroke", "#C07A78");
    sEl.setAttribute("stroke-width", "1.56");
    sEl.setAttribute("stroke-linejoin", "round");
    sEl.setAttribute("stroke-linecap", "round");
    sGrp.appendChild(sEl);

    const fEl = document.createElementNS(NS, "path");
    fEl.setAttribute("id", `${bid}_fill`);
    fEl.setAttribute("d", dStr);
    fEl.setAttribute("fill", "#F2C4C0");
    fEl.setAttribute("stroke", "none");
    fEl.style.cursor = "pointer";
    fEl.addEventListener("pointerdown", evt => {
      if (currentTool !== "select" || spaceHeld) return;
      evt.stopPropagation();
      selectSingle(bid, "capillary", { tname: item.tname, bIdx: item.bIdx });
    });
    fGrp.appendChild(fEl);
  };

  const { upTop: routeAUpTop, loTop: routeALoTop } = getRouteAOuterTops();
  baseItems.forEach(it => {
    const b = it.b;
    const ptsUse = b.pts.map(p => [Number(p[0]), Number(p[1])]);
    let bestI = 0, bestD = 1e9;
    routeAUpTop.forEach((q, idx) => {
      const d = Math.hypot(q.ox - ptsUse[0][0], q.oy - ptsUse[0][1]);
      if (d < bestD) { bestD = d; bestI = idx; }
    });
    const isWallStem = bestD <= 5.5 || String(b.id || "").endsWith("_stem");
    if (isWallStem && bestD <= 6.5 && routeAUpTop[bestI]) {
      const q = routeAUpTop[bestI];
      const vx = q.cx - q.ox, vy = q.cy - q.oy;
      const vl = Math.hypot(vx, vy) || 1;
      ptsUse[0] = [q.ox + (vx / vl) * 1.50, q.oy + (vy / vl) * 1.50];
    }
    appendBranchPair(baseStrokeGrp, baseFillGrp, it, buildTaperedBranchPolygon(ptsUse, b.w0, b.w1, 20, isWallStem ? 0.35 : 0.14));
  });

  invItems.forEach(it => {
    const b = it.b;
    const ptsUse = b.pts.map(p => [Number(p[0]), Number(p[1])]);
    let bestI = 0, bestD = 1e9;
    routeALoTop.forEach((q, idx) => {
      const d = Math.hypot(q.ox - ptsUse[0][0], q.oy - ptsUse[0][1]);
      if (d < bestD) { bestD = d; bestI = idx; }
    });
    const isWallStem = bestD <= 5.5 || String(b.id || "").endsWith("_stem") || b.id === "custom_br_7";
    const flare = isWallStem ? 0.35 : 0.14;
    if (isWallStem && bestD <= 6.5 && routeALoTop[bestI]) {
      const q = routeALoTop[bestI];
      const i0T = Math.max(0, bestI - 2), i1T = Math.min(routeALoTop.length - 1, bestI + 2);
      const tdx = routeALoTop[i1T].ox - routeALoTop[i0T].ox;
      const tdy = routeALoTop[i1T].oy - routeALoTop[i0T].oy;
      const tlen = Math.hypot(tdx, tdy) || 1;
      const tx = tdx / tlen, ty = tdy / tlen;
      const nxIn = -ty, nyIn = tx;
      ptsUse[0] = [q.ox + nxIn * 0.85, q.oy + nyIn * 0.85];
      const halfBot = Math.max(0.8, 0.5 * Number(b.w0) * (1.0 + flare) - 0.15);
      const halfTop = Math.max(0.6, 0.5 * Number(b.w0) * 1.05 - 0.30);
      const topD = -0.95, botD = 1.35;
      const p1 = [q.ox - tx * halfTop + nxIn * topD, q.oy - ty * halfTop + nyIn * topD];
      const p2 = [q.ox + tx * halfTop + nxIn * topD, q.oy + ty * halfTop + nyIn * topD];
      const p3 = [q.ox + tx * halfBot + nxIn * botD, q.oy + ty * halfBot + nyIn * botD];
      const p4 = [q.ox - tx * halfBot + nxIn * botD, q.oy - ty * halfBot + nyIn * botD];
      const poly = document.createElementNS(NS, "polygon");
      poly.setAttribute("id", `${b.id}_wall_root_blend`);
      poly.setAttribute("points", [p1, p2, p3, p4].map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" "));
      poly.setAttribute("fill", "#F2C4C0");
      poly.setAttribute("stroke", "none");
      invBlendGrp.appendChild(poly);
    }
    appendBranchPair(invStrokeGrp, invFillGrp, it, buildTaperedBranchPolygon(ptsUse, b.w0, b.w1, 20, flare));
  });

  if (state.selectedKind === "capillary" && state.selectedId) {
    document.getElementById(`${state.selectedId}_fill`)?.classList.add("selected-target");
  }
}

function renderSingleArrowDom(a) {
  const arrLayer = document.getElementById("layer_06_arrows") || document.getElementById(ALL_LAYERS[ALL_LAYERS.length - 1]) || svg;
  let grp = document.getElementById(a.id);
  if (!grp) {
    grp = document.createElementNS(NS, "g");
    grp.setAttribute("id", a.id);
    arrLayer.appendChild(grp);
  }
  grp.innerHTML = "";
  const color = a.color || "#52606D";

  if (a.id === "arrow_self_renewal" && a.style !== "arc") {
    const ptsSr = a.pts || [];
    const cx = ptsSr.length >= 2 ? 0.5 * (Math.min(...ptsSr.map(p => p[0])) + Math.max(...ptsSr.map(p => p[0]))) : 127.7;
    const cy = (a.cy !== undefined) ? Number(a.cy) : 46.2;
    const r = 6.6;
    const headLen = 3.6, headHalfW = 1.6, notchDepth = 0.95;
    const sw = Number(a.stroke_width || 0.85).toFixed(2);
    [[201.0, 339.0], [21.0, 159.0]].forEach(([a0Deg, a1Deg], idx) => {
      const a0 = a0Deg * Math.PI / 180.0, a1 = a1Deg * Math.PI / 180.0;
      const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
      const tipX = cx + r * Math.cos(a1), tipY = cy + r * Math.sin(a1);
      const tx = -Math.sin(a1), ty = Math.cos(a1);
      const nx = -ty, ny = tx;
      const baseX = tipX - tx * headLen, baseY = tipY - ty * headLen;
      const notchX = tipX - tx * (headLen - notchDepth), notchY = tipY - ty * (headLen - notchDepth);
      const aTrim = a1 - (headLen * 0.72) / r;
      const endX = cx + r * Math.cos(aTrim), endY = cy + r * Math.sin(aTrim);
      const arc = document.createElementNS(NS, "path");
      arc.setAttribute("id", `${a.id}_arc_${idx + 1}`);
      arc.setAttribute("d", `M ${x0.toFixed(2)},${y0.toFixed(2)} A ${r.toFixed(2)},${r.toFixed(2)} 0 0,1 ${endX.toFixed(2)},${endY.toFixed(2)}`);
      arc.setAttribute("fill", "none");
      arc.setAttribute("stroke", color);
      arc.setAttribute("stroke-width", sw);
      arc.setAttribute("stroke-linecap", "round");
      grp.appendChild(arc);

      const p1x = baseX + nx * headHalfW, p1y = baseY + ny * headHalfW;
      const p2x = baseX - nx * headHalfW, p2y = baseY - ny * headHalfW;
      const head = document.createElementNS(NS, "polygon");
      head.setAttribute("id", `${a.id}_head_${idx + 1}`);
      head.setAttribute("points", `${tipX.toFixed(2)},${tipY.toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)} ${notchX.toFixed(2)},${notchY.toFixed(2)} ${p2x.toFixed(2)},${p2y.toFixed(2)}`);
      head.setAttribute("fill", color);
      head.setAttribute("stroke", "none");
      grp.appendChild(head);
    });
    const hitC = document.createElementNS(NS, "circle");
    hitC.setAttribute("cx", cx.toFixed(2));
    hitC.setAttribute("cy", cy.toFixed(2));
    hitC.setAttribute("r", (r + 3.0).toFixed(1));
    hitC.setAttribute("fill", "transparent");
    hitC.classList.add("tweaker-hit", "draggable");
    hitC.addEventListener("pointerdown", evt => {
      if (currentTool !== "select" || spaceHeld) return;
      evt.stopPropagation(); evt.preventDefault();
      snapshotUndo();
      const aIdx = state.cfg.arrows.findIndex(x => x.id === a.id);
      selectSingle(a.id, "arrow", { aIdx });
      const startPt = clientToSvgPt(evt.clientX, evt.clientY);
      activeDrag = { kind: "arrow_whole", aIdx, startPt, origPts: deepClone(a.pts), origCy: (a.cy !== undefined ? Number(a.cy) : 46.2) };
    });
    grp.appendChild(hitC);
    return;
  }

  const pts = a.pts;
  const pPrev = pts[pts.length - 2];
  const pEnd = pts[pts.length - 1];
  const dx = pEnd[0] - pPrev[0], dy = pEnd[1] - pPrev[1];
  const segLen = Math.hypot(dx, dy) || 1.0;
  const ux = dx / segLen, uy = dy / segLen;
  const hl = Number(a.head_len || 5.8);
  const hhw = Number(a.head_half_w || 2.4);
  const notch = Math.min(1.4, hl * 0.28);
  const retract = hl - notch + 0.3;
  const sx = pEnd[0] - ux * retract;
  const sy = pEnd[1] - uy * retract;

  const dStr = pts.length === 2
    ? `M ${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)} L ${sx.toFixed(2)},${sy.toFixed(2)}`
    : `M ${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)} Q ${pts[1][0].toFixed(2)},${pts[1][1].toFixed(2)} ${sx.toFixed(2)},${sy.toFixed(2)}`;

  const shaft = document.createElementNS(NS, "path");
  shaft.setAttribute("id", `${a.id}_shaft`);
  shaft.setAttribute("d", dStr);
  shaft.setAttribute("fill", "none");
  shaft.setAttribute("stroke", color);
  shaft.setAttribute("stroke-width", Number(a.stroke_width || 0.95).toFixed(2));
  shaft.setAttribute("stroke-linecap", "round");
  shaft.setAttribute("stroke-linejoin", "round");
  if (a.dashed) shaft.setAttribute("stroke-dasharray", a.dash_array || "2.8,2.2");
  grp.appendChild(shaft);

  const hit = document.createElementNS(NS, "path");
  hit.setAttribute("d", dStr);
  hit.setAttribute("fill", "none");
  hit.setAttribute("stroke", "transparent");
  hit.setAttribute("stroke-width", "7");
  hit.classList.add("tweaker-hit", "draggable");
  hit.addEventListener("pointerdown", evt => {
    if (currentTool !== "select" || spaceHeld) return;
    evt.stopPropagation(); evt.preventDefault();
    snapshotUndo();
    const aIdx = state.cfg.arrows.findIndex(x => x.id === a.id);
    selectSingle(a.id, "arrow", { aIdx });
    const startPt = clientToSvgPt(evt.clientX, evt.clientY);
    activeDrag = { kind: "arrow_whole", aIdx, startPt, origPts: deepClone(a.pts) };
  });
  grp.appendChild(hit);

  const bx = pEnd[0] - ux * hl, by = pEnd[1] - uy * hl;
  const pxP = -uy, pyP = ux;
  const w1x = bx + pxP * hhw, w1y = by + pyP * hhw;
  const w2x = bx - pxP * hhw, w2y = by - pyP * hhw;
  const nx = pEnd[0] - ux * (hl - notch), ny = pEnd[1] - uy * (hl - notch);
  const head = document.createElementNS(NS, "polygon");
  head.setAttribute("id", `${a.id}_head`);
  head.setAttribute("points", `${pEnd[0].toFixed(2)},${pEnd[1].toFixed(2)} ${w1x.toFixed(2)},${w1y.toFixed(2)} ${nx.toFixed(2)},${ny.toFixed(2)} ${w2x.toFixed(2)},${w2y.toFixed(2)}`);
  head.setAttribute("fill", color);
  head.style.cursor = "pointer";
  head.addEventListener("pointerdown", evt => {
    if (currentTool !== "select" || spaceHeld) return;
    evt.stopPropagation(); evt.preventDefault();
    const aIdx = state.cfg.arrows.findIndex(x => x.id === a.id);
    selectSingle(a.id, "arrow", { aIdx });
  });
  grp.appendChild(head);
}

function rebuildArrowsSvg() {
  if (!Array.isArray(state.cfg.arrows)) return;
  const arrLayer = document.getElementById("layer_06_arrows");
  if (arrLayer) {
    const validIds = new Set(state.cfg.arrows.map(a => a.id));
    Array.from(arrLayer.children).forEach(ch => {
      const cid = ch.getAttribute("id") || "";
      if ((cid.startsWith("arrow_") || cid.startsWith("rt_arrow_") || cid.startsWith("custom_arr_")) && !validIds.has(cid)) {
        ch.remove();
      }
    });
  }
  state.cfg.arrows.forEach(renderSingleArrowDom);
  if (state.selectedKind === "arrow" && state.selectedId) {
    document.getElementById(state.selectedId)?.classList.add("selected-target");
  }
}

function rebuildLeadersSvg() {
  if (!Array.isArray(state.cfg.leaders)) return;
  state.cfg.leaders.forEach(ld => {
    const pathEl = document.getElementById(ld.id);
    if (pathEl) pathEl.setAttribute("d", "M " + ld.pts.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" L "));
    const dotEl = document.getElementById(`${ld.id}_dot`);
    if (dotEl) {
      const last = ld.pts[ld.pts.length - 1];
      dotEl.setAttribute("cx", last[0].toFixed(2));
      dotEl.setAttribute("cy", last[1].toFixed(2));
    }
  });
}

/* --- module: 04_overlays_handles.js --- */
// =========================================================================
// 5. Overlays (Grid, Handles, Smart Guides, Marquee, Ruler, Annotations, QA)
// =========================================================================
function buildOverlays() {
  ["tweaker_grid_overlay", "tweaker_handles_overlay", "tweaker_annotations_overlay", "tweaker_guides_overlay", "tweaker_marquee_overlay", "tweaker_ruler_overlay", "tweaker_qa_overlay"].forEach(id => {
    document.getElementById(id)?.remove();
  });

  gridOverlay = document.createElementNS(NS, "g");
  gridOverlay.setAttribute("id", "tweaker_grid_overlay");
  gridOverlay.setAttribute("pointer-events", "none");
  for (let x = 50; x < CANVAS_W; x += 50) {
    const ln = document.createElementNS(NS, "line");
    ln.setAttribute("x1", x); ln.setAttribute("y1", 0); ln.setAttribute("x2", x); ln.setAttribute("y2", CANVAS_H);
    ln.setAttribute("stroke", "#93C5FD"); ln.setAttribute("stroke-width", "0.4"); ln.setAttribute("stroke-opacity", "0.40");
    gridOverlay.appendChild(ln);
    const tx = document.createElementNS(NS, "text");
    tx.setAttribute("x", x + 2); tx.setAttribute("y", 9); tx.setAttribute("font-size", "6"); tx.setAttribute("fill", "#60A5FA"); tx.setAttribute("fill-opacity", "0.75");
    tx.textContent = String(x);
    gridOverlay.appendChild(tx);
  }
  for (let y = 50; y < CANVAS_H; y += 50) {
    const ln = document.createElementNS(NS, "line");
    ln.setAttribute("x1", 0); ln.setAttribute("y1", y); ln.setAttribute("x2", CANVAS_W); ln.setAttribute("y2", y);
    ln.setAttribute("stroke", "#93C5FD"); ln.setAttribute("stroke-width", "0.4"); ln.setAttribute("stroke-opacity", "0.40");
    gridOverlay.appendChild(ln);
    const ty = document.createElementNS(NS, "text");
    ty.setAttribute("x", 3); ty.setAttribute("y", y - 2); ty.setAttribute("font-size", "6"); ty.setAttribute("fill", "#60A5FA"); ty.setAttribute("fill-opacity", "0.75");
    ty.textContent = String(y);
    gridOverlay.appendChild(ty);
  }
  gridOverlay.style.display = state.showGrid ? "inline" : "none";
  svg.appendChild(gridOverlay);

  qaOverlay = document.createElementNS(NS, "g");
  qaOverlay.setAttribute("id", "tweaker_qa_overlay");
  qaOverlay.setAttribute("pointer-events", "none");
  svg.appendChild(qaOverlay);

  handlesOverlay = document.createElementNS(NS, "g");
  handlesOverlay.setAttribute("id", "tweaker_handles_overlay");
  svg.appendChild(handlesOverlay);

  guidesOverlay = document.createElementNS(NS, "g");
  guidesOverlay.setAttribute("id", "tweaker_guides_overlay");
  guidesOverlay.setAttribute("pointer-events", "none");
  svg.appendChild(guidesOverlay);

  marqueeOverlay = document.createElementNS(NS, "g");
  marqueeOverlay.setAttribute("id", "tweaker_marquee_overlay");
  marqueeOverlay.setAttribute("pointer-events", "none");
  svg.appendChild(marqueeOverlay);

  rulerOverlay = document.createElementNS(NS, "g");
  rulerOverlay.setAttribute("id", "tweaker_ruler_overlay");
  rulerOverlay.setAttribute("pointer-events", "none");
  svg.appendChild(rulerOverlay);

  annotsOverlay = document.createElementNS(NS, "g");
  annotsOverlay.setAttribute("id", "tweaker_annotations_overlay");
  svg.appendChild(annotsOverlay);

  rebuildHandles();
  rebuildAnnotationsSvg();
  renderAnnotationsSidebar();
}

function clearSmartGuides() {
  if (guidesOverlay) guidesOverlay.innerHTML = "";
}

function computeSmartSnap(dragId, rawCx, rawCy) {
  clearSmartGuides();
  if (!state.snapEnabled) return { cx: rawCx, cy: rawCy };
  let snappedX = rawCx, snappedY = rawCy;
  const step = Number(state.gridSnapStep || 0);
  if (step > 0) {
    const gx = Math.round(rawCx / step) * step;
    const gy = Math.round(rawCy / step) * step;
    if (Math.abs(gx - rawCx) <= 2.2) snappedX = gx;
    if (Math.abs(gy - rawCy) <= 2.2) snappedY = gy;
    return { cx: snappedX, cy: snappedY };
  }

  // Object center snapping within 2.0 pt
  const threshold = 2.0;
  let bestDx = threshold + 1, bestX = null, bestXRefY = null;
  let bestDy = threshold + 1, bestY = null, bestYRefX = null;

  const checkCandidate = (id, cx, cy) => {
    if (id === dragId) return;
    const dx = Math.abs(cx - rawCx);
    if (dx < bestDx) { bestDx = dx; bestX = cx; bestXRefY = cy; }
    const dy = Math.abs(cy - rawCy);
    if (dy < bestDy) { bestDy = dy; bestY = cy; bestYRefX = cx; }
  };

  Object.entries(state.cellTransforms).forEach(([id, tr]) => {
    if (state.deletedCells.includes(id)) return;
    checkCandidate(id, tr.cx0 + tr.dx, tr.cy0 + tr.dy);
  });
  Object.entries(state.labelOffsets).forEach(([id, lo]) => {
    if (state.labelMeta[id]?.deleted) return;
    checkCandidate(id, lo.origX + lo.dx, lo.origY + lo.dy);
  });

  if (bestX !== null) {
    snappedX = bestX;
    const ln = document.createElementNS(NS, "line");
    ln.setAttribute("x1", bestX.toFixed(2)); ln.setAttribute("x2", bestX.toFixed(2));
    ln.setAttribute("y1", Math.min(rawCy, bestXRefY) - 18);
    ln.setAttribute("y2", Math.max(rawCy, bestXRefY) + 18);
    ln.setAttribute("stroke", "#EC4899"); ln.setAttribute("stroke-width", "0.65"); ln.setAttribute("stroke-dasharray", "2.2,1.6");
    guidesOverlay.appendChild(ln);
  }
  if (bestY !== null) {
    snappedY = bestY;
    const ln = document.createElementNS(NS, "line");
    ln.setAttribute("y1", bestY.toFixed(2)); ln.setAttribute("y2", bestY.toFixed(2));
    ln.setAttribute("x1", Math.min(rawCx, bestYRefX) - 18);
    ln.setAttribute("x2", Math.max(rawCx, bestYRefX) + 18);
    ln.setAttribute("stroke", "#EC4899"); ln.setAttribute("stroke-width", "0.65"); ln.setAttribute("stroke-dasharray", "2.2,1.6");
    guidesOverlay.appendChild(ln);
  }
  return { cx: snappedX, cy: snappedY };
}

function rebuildHandles() {
  if (!handlesOverlay) return;
  handlesOverlay.innerHTML = "";

  const showAllVessels = state.showHandles || altPeekHandles;
  const showAllArrows = state.showArrowHandles || altPeekHandles;

  if (showAllVessels || state.selectedKind === "vessel") {
    if (hasRouteAVessel()) {
      const addCubicHandles = (key, color) => {
        (state.cfg[key] || []).forEach((seg, sIdx) => {
          [[0, 1], [3, 2]].forEach(([aI, cI]) => {
            const ln = document.createElementNS(NS, "line");
            ln.setAttribute("x1", seg[aI][0]); ln.setAttribute("y1", seg[aI][1]);
            ln.setAttribute("x2", seg[cI][0]); ln.setAttribute("y2", seg[cI][1]);
            ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", "0.6");
            ln.setAttribute("stroke-dasharray", "1.8,1.5"); ln.setAttribute("opacity", "0.75");
            handlesOverlay.appendChild(ln);
          });
          seg.forEach((pt, pIdx) => {
            if (sIdx > 0 && pIdx === 0) return;
            const c = document.createElementNS(NS, "circle");
            const isAnchor = (pIdx === 0 || pIdx === 3);
            c.setAttribute("cx", pt[0]); c.setAttribute("cy", pt[1]);
            c.setAttribute("r", isAnchor ? "3.2" : "2.4");
            c.setAttribute("fill", isAnchor ? "#FFFFFF" : color);
            c.setAttribute("stroke", color); c.setAttribute("stroke-width", "1.15");
            c.classList.add("v-handle");
            c.addEventListener("pointerdown", evt => startHandleDrag(evt, "cubic", { key, sIdx, pIdx }));
            handlesOverlay.appendChild(c);
          });
        });
      };
      addCubicHandles("trunk_cubic_segments", "#0284C7");
      addCubicHandles("upper_hev_cubic_segments", "#0369A1");
      addCubicHandles("lower_tumour_cubic_segments", "#1D4ED8");
    }
  }

  if (showAllVessels || state.selectedKind === "capillary") {
    if (hasCapillaryTrees()) {
      Object.keys(state.cfg.capillary_trees || {}).forEach(tname => {
        (state.cfg.capillary_trees[tname] || []).forEach((br, bIdx) => {
          const isSel = (state.selectedKind === "capillary" && state.selectedId === br.id);
          if (!showAllVessels && !isSel) return;
          const col = isSel ? "#DC2626" : "#E11D48";
          const poly = document.createElementNS(NS, "path");
          poly.setAttribute("d", `M ${br.pts[0][0]},${br.pts[0][1]} L ${br.pts[1][0]},${br.pts[1][1]} L ${br.pts[2][0]},${br.pts[2][1]}`);
          poly.setAttribute("fill", "none"); poly.setAttribute("stroke", col);
          poly.setAttribute("stroke-width", isSel ? "0.9" : "0.55");
          poly.setAttribute("stroke-dasharray", "1.8,1.4"); poly.setAttribute("opacity", isSel ? "0.95" : "0.65");
          handlesOverlay.appendChild(poly);
          br.pts.forEach((pt, pIdx) => {
            const c = document.createElementNS(NS, "circle");
            c.setAttribute("cx", pt[0]); c.setAttribute("cy", pt[1]);
            c.setAttribute("r", pIdx === 1 ? (isSel ? "2.9" : "2.1") : (isSel ? "3.2" : "2.4"));
            c.setAttribute("fill", pIdx === 1 ? col : "#FFFFFF");
            c.setAttribute("stroke", col); c.setAttribute("stroke-width", "1.1");
            c.classList.add("v-handle");
            c.addEventListener("pointerdown", evt => {
              selectSingle(br.id, "capillary", { tname, bIdx });
              startHandleDrag(evt, "capillary", { tname, bIdx, pIdx });
            });
            handlesOverlay.appendChild(c);
          });
        });
      });
    }
  }

  if (showAllArrows || state.selectedKind === "arrow" || state.selectedKind === "leader") {
    (state.cfg.arrows || []).forEach((a, aIdx) => {
      if (a.id === "arrow_self_renewal" && a.style !== "arc") return;
      const isSel = (state.selectedKind === "arrow" && state.selectedId === a.id);
      if (!showAllArrows && !isSel) return;
      const col = isSel ? "#047857" : "#10B981";
      if (a.pts.length === 3) {
        const guide = document.createElementNS(NS, "path");
        guide.setAttribute("d", `M ${a.pts[0][0]},${a.pts[0][1]} L ${a.pts[1][0]},${a.pts[1][1]} L ${a.pts[2][0]},${a.pts[2][1]}`);
        guide.setAttribute("fill", "none"); guide.setAttribute("stroke", col);
        guide.setAttribute("stroke-width", "0.5"); guide.setAttribute("stroke-dasharray", "1.6,1.4");
        guide.setAttribute("opacity", isSel ? "0.9" : "0.45");
        handlesOverlay.appendChild(guide);
      }
      a.pts.forEach((pt, pIdx) => {
        const isMid = (a.pts.length === 3 && pIdx === 1);
        const isTip = (pIdx === a.pts.length - 1);
        const c = document.createElementNS(NS, "circle");
        c.setAttribute("cx", pt[0]); c.setAttribute("cy", pt[1]);
        c.setAttribute("r", isSel ? (isMid ? "2.8" : "3.2") : (isMid ? "2.1" : "2.5"));
        c.setAttribute("fill", isTip ? col : (isMid ? "#A7F3D0" : "#FFFFFF"));
        c.setAttribute("stroke", col); c.setAttribute("stroke-width", "1.1");
        c.classList.add("v-handle");
        c.addEventListener("pointerdown", evt => {
          selectSingle(a.id, "arrow", { aIdx });
          startHandleDrag(evt, "arrow_pt", { aIdx, pIdx });
        });
        handlesOverlay.appendChild(c);
      });
    });

    (state.cfg.leaders || []).forEach((ld, lIdx) => {
      const isSel = (state.selectedKind === "leader" && state.selectedId === ld.id);
      if (!showAllArrows && !isSel) return;
      ld.pts.forEach((pt, pIdx) => {
        const c = document.createElementNS(NS, "circle");
        c.setAttribute("cx", pt[0]); c.setAttribute("cy", pt[1]);
        c.setAttribute("r", "2.4");
        c.setAttribute("fill", pIdx === ld.pts.length - 1 ? "#F59E0B" : "#FFFFFF");
        c.setAttribute("stroke", "#B45309"); c.setAttribute("stroke-width", "1.0");
        c.classList.add("v-handle");
        c.addEventListener("pointerdown", evt => {
          selectSingle(ld.id, "leader", { lIdx });
          startHandleDrag(evt, "leader_pt", { lIdx, pIdx });
        });
        handlesOverlay.appendChild(c);
      });
    });
  }
}

function startHandleDrag(evt, kind, meta) {
  if (currentTool !== "select" || spaceHeld) return;
  evt.stopPropagation(); evt.preventDefault();
  snapshotUndo();
  activeDrag = { kind, meta };
}

/* --- module: 05_selection_align.js --- */
// =========================================================================
// 6. Selection, Multi-Selection, Alignment & Bulk Operations
// =========================================================================
function clearSelectionClasses() {
  svg.querySelectorAll(".selected-target, .multi-selected-target").forEach(el => {
    el.classList.remove("selected-target", "multi-selected-target");
  });
}

function applyMultiSelectClasses() {
  clearSelectionClasses();
  state.selectedIds.forEach(id => {
    document.getElementById(id)?.classList.add("multi-selected-target");
  });
}

function selectSingle(id, kind, meta = null) {
  const prevKind = state.selectedKind;
  clearSelectionClasses();
  state.selectedIds.clear();
  state.selectedId = id;
  state.selectedKind = kind;
  state.selectedMeta = meta;
  if (id) {
    state.selectedIds.add(id);
    if (kind === "capillary") document.getElementById(`${id}_fill`)?.classList.add("selected-target");
    else if (kind !== "annot" && kind !== "vessel") document.getElementById(id)?.classList.add("selected-target");
    if (!rightSidebarOpen) applyRightSidebarOpen(true, true);
  }
  updateSidebar();
  updateStatusSel();
  const handleKinds = ["capillary", "arrow", "leader", "vessel"];
  if (handleKinds.includes(kind) || handleKinds.includes(prevKind)) rebuildHandles();
  if (kind === "annot" || prevKind === "annot") { rebuildAnnotationsSvg(); renderAnnotationsSidebar(); }
  if (typeof qaFilter !== "undefined" && qaFilter === "selected" && typeof renderQaResults === "function") renderQaResults();
  highlightLayerTreeSelection();
}

function toggleMultiSelect(id, kind) {
  if (state.selectedIds.has(id)) {
    state.selectedIds.delete(id);
  } else {
    state.selectedIds.add(id);
  }
  if (state.selectedIds.size === 0) {
    selectSingle(null, null);
  } else if (state.selectedIds.size === 1) {
    const only = Array.from(state.selectedIds)[0];
    selectSingle(only, getElementKind(only));
  } else {
    state.selectedId = id;
    state.selectedKind = "multi";
    state.selectedMeta = null;
    applyMultiSelectClasses();
    updateSidebar();
    updateStatusSel();
    highlightLayerTreeSelection();
  }
}

function updateStatusSel() {
  const el = document.getElementById("statusSel");
  if (!el) return;
  if (state.selectedIds.size > 1) {
    el.textContent = `已多选 ${state.selectedIds.size} 个对象`;
  } else if (state.selectedId) {
    el.textContent = `选中: ${state.selectedId} (${state.selectedKind})`;
  } else {
    el.textContent = "未选中";
  }
}

function getSvgBBoxInRoot(el) {
  try {
    const bb = el.getBBox();
    const ctm = el.getCTM();
    const rootCtm = svg.getCTM();
    if (!ctm || !rootCtm) return bb;
    const m = rootCtm.inverse().multiply(ctm);
    const pts = [
      [bb.x, bb.y],
      [bb.x + bb.width, bb.y],
      [bb.x + bb.width, bb.y + bb.height],
      [bb.x, bb.y + bb.height]
    ].map(([x, y]) => {
      const p = svg.createSVGPoint();
      p.x = x; p.y = y;
      const t = p.matrixTransform(m);
      return [t.x, t.y];
    });
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
  } catch {
    return null;
  }
}

function shiftObjectByDelta(id, dx, dy) {
  const k = getElementKind(id);
  if (k === "cell") {
    state.cellTransforms[id].dx += dx;
    state.cellTransforms[id].dy += dy;
    applyCellTransform(id);
  } else if (k === "tumour_cell") {
    state.tumourCells[id].dx += dx;
    state.tumourCells[id].dy += dy;
    applyTumourCellTransform(id);
  } else if (k === "label") {
    state.labelOffsets[id].dx += dx;
    state.labelOffsets[id].dy += dy;
    applyLabelOffset(id);
  } else if (k === "rt") {
    state.rtOffset.dx += dx;
    state.rtOffset.dy += dy;
    applyRtOffset();
  }
}

function alignSelectedObjects(mode) {
  const ids = Array.from(state.selectedIds).filter(id => ["cell", "tumour_cell", "label", "rt"].includes(getElementKind(id)));
  if (ids.length < 2) return;
  const boxes = ids.map(id => {
    const el = document.getElementById(id);
    const b = el ? getSvgBBoxInRoot(el) : null;
    return b ? { id, b } : null;
  }).filter(Boolean);
  if (boxes.length < 2) return;

  snapshotUndo();
  if (mode === "left") {
    const target = Math.min(...boxes.map(x => x.b.x));
    boxes.forEach(x => shiftObjectByDelta(x.id, target - x.b.x, 0));
  } else if (mode === "right") {
    const target = Math.max(...boxes.map(x => x.b.x + x.b.width));
    boxes.forEach(x => shiftObjectByDelta(x.id, target - (x.b.x + x.b.width), 0));
  } else if (mode === "hcenter") {
    const target = boxes.reduce((s, x) => s + x.b.cx, 0) / boxes.length;
    boxes.forEach(x => shiftObjectByDelta(x.id, target - x.b.cx, 0));
  } else if (mode === "top") {
    const target = Math.min(...boxes.map(x => x.b.y));
    boxes.forEach(x => shiftObjectByDelta(x.id, 0, target - x.b.y));
  } else if (mode === "bottom") {
    const target = Math.max(...boxes.map(x => x.b.y + x.b.height));
    boxes.forEach(x => shiftObjectByDelta(x.id, 0, target - (x.b.y + x.b.height)));
  } else if (mode === "vcenter") {
    const target = boxes.reduce((s, x) => s + x.b.cy, 0) / boxes.length;
    boxes.forEach(x => shiftObjectByDelta(x.id, 0, target - x.b.cy));
  } else if (mode === "distH" && boxes.length >= 3) {
    boxes.sort((a, b) => a.b.cx - b.b.cx);
    const first = boxes[0].b.cx, last = boxes[boxes.length - 1].b.cx;
    const step = (last - first) / (boxes.length - 1);
    boxes.forEach((x, i) => shiftObjectByDelta(x.id, (first + step * i) - x.b.cx, 0));
  } else if (mode === "distV" && boxes.length >= 3) {
    boxes.sort((a, b) => a.b.cy - b.b.cy);
    const first = boxes[0].b.cy, last = boxes[boxes.length - 1].b.cy;
    const step = (last - first) / (boxes.length - 1);
    boxes.forEach((x, i) => shiftObjectByDelta(x.id, 0, (first + step * i) - x.b.cy));
  }
  toast("已执行对齐/分布");
}

function finishMarqueeSelect(x0, y0, x1, y1) {
  const rx = Math.min(x0, x1), ry = Math.min(y0, y1);
  const rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0);
  if (marqueeOverlay) marqueeOverlay.innerHTML = "";
  if (rw < 3 && rh < 3) {
    selectSingle(null, null);
    return;
  }
  const hit = [];
  const testId = id => {
    const el = document.getElementById(id);
    if (!el || el.style.display === "none" || isElementLockedOrHidden(el)) return;
    const b = getSvgBBoxInRoot(el);
    if (!b) return;
    if (b.x <= rx + rw && b.x + b.width >= rx && b.y <= ry + rh && b.y + b.height >= ry) {
      hit.push(id);
    }
  };
  Object.keys(state.cellTransforms).forEach(id => { if (!state.deletedCells.includes(id)) testId(id); });
  Object.keys(state.labelOffsets).forEach(id => { if (!state.labelMeta[id]?.deleted) testId(id); });
  Object.keys(state.tumourCells).forEach(id => { if (!state.tumourCells[id]?.deleted) testId(id); });
  if (document.getElementById("rt_trefoil_group")) testId("rt_trefoil_group");

  if (hit.length === 0) {
    selectSingle(null, null);
  } else if (hit.length === 1) {
    selectSingle(hit[0], getElementKind(hit[0]));
  } else {
    state.selectedIds = new Set(hit);
    state.selectedId = hit[0];
    state.selectedKind = "multi";
    state.selectedMeta = null;
    applyMultiSelectClasses();
    updateSidebar();
    updateStatusSel();
    highlightLayerTreeSelection();
    toast(`已框选 ${hit.length} 个对象`);
  }
}

/* --- module: 06_inspector_layers.js --- */
// =========================================================================
// 7. Sidebar Inspector Update & Dynamic Washes
// =========================================================================
function updateSidebar() {
  const emptyBox = document.getElementById("emptySelectBox");
  const multiBox = document.getElementById("multiSelectBox");
  const singleBox = document.getElementById("singleSelectBox");
  const isMulti = state.selectedIds.size > 1;
  multiBox.classList.toggle("hidden", !isMulti);
  if (isMulti) {
    if (emptyBox) emptyBox.classList.add("hidden");
    singleBox.classList.add("hidden");
    document.getElementById("multiCount").textContent = String(state.selectedIds.size);
    return;
  }

  const selIdEl = document.getElementById("selId");
  const selKindEl = document.getElementById("selKind");
  const inpX = document.getElementById("inpX");
  const inpY = document.getElementById("inpY");
  const posControls = document.getElementById("posControls");
  const cellControls = document.getElementById("cellControls");
  const textControls = document.getElementById("textControls");
  const capControls = document.getElementById("capControls");
  const vesselControls = document.getElementById("vesselControls");
  const arrowControls = document.getElementById("arrowControls");
  const zOrderControls = document.getElementById("zOrderControls");
  const btnAnnotSel = document.getElementById("btnAnnotSelected");

  [cellControls, textControls, capControls, vesselControls, arrowControls, zOrderControls, btnAnnotSel].forEach(el => el.classList.add("hidden"));
  posControls.classList.remove("hidden");

  if (!state.selectedId) {
    if (emptyBox) emptyBox.classList.remove("hidden");
    singleBox.classList.add("hidden");
    selIdEl.textContent = "未选中";
    selKindEl.textContent = "-";
    inpX.value = ""; inpY.value = ""; inpX.disabled = true; inpY.disabled = true;
    return;
  }
  if (emptyBox) emptyBox.classList.add("hidden");
  singleBox.classList.remove("hidden");

  selIdEl.textContent = state.selectedId;
  selKindEl.textContent = state.selectedKind;
  inpX.disabled = false; inpY.disabled = false;

  if (["cell", "tumour_cell", "tumour_nest", "label", "rt", "capillary", "arrow", "vessel"].includes(state.selectedKind)) {
    btnAnnotSel.classList.remove("hidden");
  }
  if (["cell", "tumour_cell", "tumour_nest", "label", "rt", "capillary", "arrow"].includes(state.selectedKind)) {
    zOrderControls.classList.remove("hidden");
    const layerRow = document.getElementById("layerSelectRow");
    const showLayerSel = ["cell", "label", "rt", "arrow"].includes(state.selectedKind);
    layerRow.classList.toggle("hidden", !showLayerSel);
    if (showLayerSel) {
      const pid = document.getElementById(state.selectedId)?.parentElement?.id || "";
      const selLayer = document.getElementById("selLayer");
      if (ALL_LAYERS.includes(pid)) selLayer.value = pid;
    }
  }

  const rotRow = document.getElementById("rotRow");
  const cellActionRow = document.getElementById("cellActionRow");
  const tumourActionRow = document.getElementById("tumourActionRow");
  const nestActionRow = document.getElementById("nestActionRow");
  const btnDelCell = document.getElementById("btnDelCell");

  if (state.selectedKind === "cell") {
    const tr = state.cellTransforms[state.selectedId];
    inpX.value = (tr.cx0 + tr.dx).toFixed(1);
    inpY.value = (tr.cy0 + tr.dy).toFixed(1);
    cellControls.classList.remove("hidden");
    rotRow.classList.remove("hidden");
    cellActionRow.classList.remove("hidden");
    tumourActionRow.classList.add("hidden");
    nestActionRow.classList.add("hidden");
    btnDelCell.classList.remove("hidden");
    document.getElementById("inpScale").value = tr.scale;
    document.getElementById("valScale").textContent = tr.scale.toFixed(2) + "x";
    document.getElementById("inpRot").value = tr.drot;
    document.getElementById("valRot").textContent = Math.round(tr.drot) + "°";
  } else if (state.selectedKind === "tumour_cell") {
    const tc = state.tumourCells[state.selectedId];
    inpX.value = (tc.cx0 + tc.dx).toFixed(1);
    inpY.value = (tc.cy0 + tc.dy).toFixed(1);
    cellControls.classList.remove("hidden");
    rotRow.classList.remove("hidden");
    cellActionRow.classList.remove("hidden");
    tumourActionRow.classList.remove("hidden");
    nestActionRow.classList.add("hidden");
    btnDelCell.classList.remove("hidden");
    document.getElementById("inpScale").value = tc.scale;
    document.getElementById("valScale").textContent = tc.scale.toFixed(2) + "x";
    document.getElementById("inpRot").value = tc.drot;
    document.getElementById("valRot").textContent = Math.round(tc.drot) + "°";
  } else if (state.selectedKind === "tumour_nest") {
    const tn = state.tumourNest;
    inpX.value = (tn.cx0 + tn.dx).toFixed(1);
    inpY.value = (tn.cy0 + tn.dy).toFixed(1);
    cellControls.classList.remove("hidden");
    rotRow.classList.add("hidden");
    cellActionRow.classList.add("hidden");
    tumourActionRow.classList.add("hidden");
    nestActionRow.classList.remove("hidden");
    btnDelCell.classList.add("hidden");
    document.getElementById("inpScale").value = tn.scale;
    document.getElementById("valScale").textContent = tn.scale.toFixed(2) + "x";
  } else if (state.selectedKind === "label") {
    const lo = state.labelOffsets[state.selectedId];
    const lm = state.labelMeta[state.selectedId];
    inpX.value = (lo.origX + lo.dx).toFixed(1);
    inpY.value = (lo.origY + lo.dy).toFixed(1);
    textControls.classList.remove("hidden");
    if (lm) {
      document.getElementById("inpTextContent").value = (lm.lines || []).join("\n");
      document.getElementById("inpTextSize").value = lm.fontSize;
      document.getElementById("valTextSize").textContent = Number(lm.fontSize).toFixed(1);
      document.getElementById("selTextAnchor").value = lm.anchor || "middle";
      document.getElementById("inpTextBold").checked = !!lm.bold;
      document.getElementById("inpTextItalic").checked = !!lm.italic;
      document.getElementById("inpTextColor").value = normalizeHexColor(lm.fill);
    }
  } else if (state.selectedKind === "rt") {
    const rt = state.cfg.rt_icon || { cx: 0, cy: 0 };
    inpX.value = (Number(rt.cx) + state.rtOffset.dx).toFixed(1);
    inpY.value = (Number(rt.cy) + state.rtOffset.dy).toFixed(1);
  } else if (state.selectedKind === "vessel") {
    posControls.classList.add("hidden");
    vesselControls.classList.remove("hidden");
    const vw = getVesselWidths();
    document.getElementById("inpTrunkHw").value = vw.trunkStart;
    document.getElementById("valTrunkHw").textContent = vw.trunkStart.toFixed(1);
    document.getElementById("inpUpperHw").value = vw.upperStart;
    document.getElementById("valUpperHw").textContent = vw.upperStart.toFixed(1);
    document.getElementById("inpLowerHw").value = vw.lowerStart;
    document.getElementById("valLowerHw").textContent = vw.lowerStart.toFixed(1);
    document.getElementById("inpHevThk").value = vw.hevThick;
    document.getElementById("valHevThk").textContent = vw.hevThick.toFixed(1);
    updateLumenClearanceBox();
  } else if (state.selectedKind === "capillary" && state.selectedMeta) {
    posControls.classList.add("hidden");
    capControls.classList.remove("hidden");
    const br = state.cfg.capillary_trees[state.selectedMeta.tname]?.[state.selectedMeta.bIdx];
    if (br) {
      document.getElementById("inpCapW0").value = br.w0;
      document.getElementById("valCapW0").textContent = Number(br.w0).toFixed(1);
      document.getElementById("inpCapW1").value = br.w1;
      document.getElementById("valCapW1").textContent = Number(br.w1).toFixed(2);
      document.getElementById("inpCapInvade").checked = !!br.invade_over_tumour;
    }
  } else if (state.selectedKind === "arrow" && state.selectedMeta) {
    posControls.classList.add("hidden");
    arrowControls.classList.remove("hidden");
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    if (a) {
      document.getElementById("inpArrDash").checked = !!a.dashed;
      const evSel = document.getElementById("selArrEvidence");
      if (evSel) evSel.value = a.evidence || "";
      document.getElementById("inpArrSw").value = a.stroke_width || 0.95;
      document.getElementById("valArrSw").textContent = Number(a.stroke_width || 0.95).toFixed(2);
      document.getElementById("inpArrHead").value = a.head_len || 5.8;
      document.getElementById("valArrHead").textContent = Number(a.head_len || 5.8).toFixed(1);
      document.getElementById("inpArrColor").value = normalizeHexColor(a.color || "#52606D");
    }
  } else {
    posControls.classList.add("hidden");
  }
}

// Lightweight coordinate-only refresh during 60fps drag (avoids full sidebar DOM churn)
function updateSidebarCoordsOnly() {
  if (!state.selectedId || state.selectedIds.size > 1) return;
  const inpX = document.getElementById("inpX");
  const inpY = document.getElementById("inpY");
  if (!inpX || !inpY) return;
  if (state.selectedKind === "cell") {
    const tr = state.cellTransforms[state.selectedId];
    if (tr) { inpX.value = (tr.cx0 + tr.dx).toFixed(1); inpY.value = (tr.cy0 + tr.dy).toFixed(1); }
  } else if (state.selectedKind === "tumour_cell") {
    const tc = state.tumourCells[state.selectedId];
    if (tc) { inpX.value = (tc.cx0 + tc.dx).toFixed(1); inpY.value = (tc.cy0 + tc.dy).toFixed(1); }
  } else if (state.selectedKind === "tumour_nest") {
    inpX.value = (state.tumourNest.cx0 + state.tumourNest.dx).toFixed(1);
    inpY.value = (state.tumourNest.cy0 + state.tumourNest.dy).toFixed(1);
  } else if (state.selectedKind === "label") {
    const lo = state.labelOffsets[state.selectedId];
    if (lo) { inpX.value = (lo.origX + lo.dx).toFixed(1); inpY.value = (lo.origY + lo.dy).toFixed(1); }
  } else if (state.selectedKind === "rt") {
    const rt = state.cfg.rt_icon || { cx: 0, cy: 0 };
    inpX.value = (Number(rt.cx) + state.rtOffset.dx).toFixed(1);
    inpY.value = (Number(rt.cy) + state.rtOffset.dy).toFixed(1);
  }
}

function buildDynamicWashesUi() {
  const box = document.getElementById("washesBox");
  const host = document.getElementById("washesSliders");
  if (!box || !host) return;
  host.innerHTML = "";
  const washes = state.cfg.washes || {};
  const keys = Object.keys(washes);
  if (!keys.length) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  keys.forEach(wk => {
    const info = WASH_MAP[wk] || {};
    const svgId = info.svgId || (document.getElementById(wk + "_wash") ? wk + "_wash" : wk);
    const label = info.label || wk;
    const val = Number(washes[wk]?.opacity ?? 0.8);
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `<label>${label}</label><input type="range" min="0" max="1" step="0.02" value="${val.toFixed(2)}" data-wash-key="${wk}" data-wash-svg="${svgId}"><span class="mono">${val.toFixed(2)}</span>`;
    const inp = row.querySelector("input");
    const span = row.querySelector("span");
    bindDocumentEditEnd(inp, "wash:" + wk, { endOnKeyup: true });
    inp.addEventListener("input", () => {
      beginDocumentEdit("wash:" + wk);
      markDirty(true);
      const v = parseFloat(inp.value);
      span.textContent = v.toFixed(2);
      document.getElementById(svgId)?.setAttribute("opacity", v.toFixed(2));
      if (!state.cfg.washes[wk]) state.cfg.washes[wk] = {};
      state.cfg.washes[wk].opacity = v;
    });
    host.appendChild(row);
  });
}

function syncWashesDom() {
  const washes = state.cfg.washes || {};
  Object.keys(washes).forEach(wk => {
    const info = WASH_MAP[wk] || {};
    const svgId = info.svgId || (document.getElementById(wk + "_wash") ? wk + "_wash" : wk);
    const v = Number(washes[wk]?.opacity ?? 0.8);
    document.getElementById(svgId)?.setAttribute("opacity", v.toFixed(2));
    const inp = document.querySelector(`input[data-wash-key="${wk}"]`);
    if (inp) {
      inp.value = v.toFixed(2);
      const sp = inp.parentElement?.querySelector("span");
      if (sp) sp.textContent = v.toFixed(2);
    }
  });
}

// =========================================================================
// 8. Layer Tree Manager & Z-Order
// =========================================================================
function populateLayerSelects() {
  const ids = ["selLayer", "selInsertLayer", "selBulkLayer"];
  ids.forEach(sid => {
    const sel = document.getElementById(sid);
    if (!sel) return;
    sel.innerHTML = "";
    if (sid === "selBulkLayer") {
      const opt0 = document.createElement("option");
      opt0.value = ""; opt0.textContent = "-- 选择目标图层 --";
      sel.appendChild(opt0);
    }
    ALL_LAYERS.forEach(lid => {
      const opt = document.createElement("option");
      opt.value = lid;
      opt.textContent = LAYER_LABELS[lid] || lid;
      sel.appendChild(opt);
    });
    if (sid === "selInsertLayer" && ALL_LAYERS.includes("layer_05_cells")) {
      sel.value = "layer_05_cells";
    }
  });
}

function renderLayerTree() {
  const host = document.getElementById("layerTreeHost");
  if (!host) return;
  const q = (document.getElementById("inpLayerSearch")?.value || "").trim().toLowerCase();
  host.innerHTML = "";

  ALL_LAYERS.slice().reverse().forEach(lid => {
    const g = document.getElementById(lid);
    if (!g) return;
    const children = Array.from(g.children).filter(c => c.getAttribute("id") && c.style.display !== "none");
    const filtered = q ? children.filter(c => (c.getAttribute("id") || "").toLowerCase().includes(q)) : children;
    if (q && filtered.length === 0) return;

    const card = document.createElement("div");
    card.className = "layer-card" + (expandedLayers.has(lid) || q ? " expanded" : "");

    const isHidden = hiddenLayers.has(lid);
    const isLocked = lockedLayers.has(lid);

    const hdr = document.createElement("div");
    hdr.className = "layer-header";
    hdr.innerHTML = `
      <span style="font-size:10px; color:#64748B;">${expandedLayers.has(lid) || q ? "▾" : "▸"}</span>
      <span class="layer-title" title="${lid}">${LAYER_LABELS[lid] || lid}</span>
      <span class="layer-cnt">${filtered.length}</span>
      <button class="layer-icon-btn ${isHidden ? "off" : ""}" data-act="eye" title="显示/隐藏图层" type="button">${isHidden ? "闭" : "显"}</button>
      <button class="layer-icon-btn ${isLocked ? "locked" : ""}" data-act="lock" title="锁定/解锁防误拖" type="button">${isLocked ? "锁" : "开"}</button>
    `;
    hdr.addEventListener("click", evt => {
      const btn = evt.target.closest("button");
      if (btn) {
        evt.stopPropagation();
        if (btn.dataset.act === "eye") {
          if (hiddenLayers.has(lid)) hiddenLayers.delete(lid); else hiddenLayers.add(lid);
          g.style.display = hiddenLayers.has(lid) ? "none" : "";
          renderLayerTree();
        } else if (btn.dataset.act === "lock") {
          if (lockedLayers.has(lid)) lockedLayers.delete(lid); else lockedLayers.add(lid);
          g.classList.toggle("locked-layer", lockedLayers.has(lid));
          renderLayerTree();
        }
        return;
      }
      if (expandedLayers.has(lid)) expandedLayers.delete(lid); else expandedLayers.add(lid);
      renderLayerTree();
    });
    card.appendChild(hdr);

    const list = document.createElement("div");
    list.className = "layer-children";
    filtered.slice().reverse().forEach(ch => {
      const cid = ch.getAttribute("id");
      const item = document.createElement("div");
      item.className = "layer-child-item" + (state.selectedIds.has(cid) ? " active" : "");
      item.dataset.elemId = cid;
      item.innerHTML = `<span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(cid)}</span>`;
      item.addEventListener("click", () => {
        const k = getElementKind(cid);
        if (k) selectSingle(cid, k);
        else if (cid.startsWith("arrow_") || cid.startsWith("rt_arrow_") || cid.startsWith("custom_arr_")) {
          const aIdx = (state.cfg.arrows || []).findIndex(a => a.id === cid);
          if (aIdx >= 0) selectSingle(cid, "arrow", { aIdx });
        }
      });
      list.appendChild(item);
    });
    card.appendChild(list);
    host.appendChild(card);
  });
}

function highlightLayerTreeSelection() {
  document.querySelectorAll(".layer-child-item").forEach(el => {
    el.classList.toggle("active", state.selectedIds.has(el.dataset.elemId));
  });
}

function restoreDomLayersAndOrder(layerOv, zOrd) {
  ALL_LAYERS.forEach(lid => {
    const targetLayer = document.getElementById(lid);
    if (!targetLayer || !INITIAL_LAYER_SNAPSHOT[lid]) return;
    INITIAL_LAYER_SNAPSHOT[lid].forEach(cid => {
      const el = document.getElementById(cid);
      if (el) targetLayer.appendChild(el);
    });
  });
  Object.entries(layerOv || {}).forEach(([eid, lid]) => {
    const el = document.getElementById(eid);
    const tl = document.getElementById(lid);
    if (el && tl && eid !== "canvas_bg_rect") tl.appendChild(el);
  });
  Object.entries(zOrd || {}).forEach(([lid, ids]) => {
    const container = document.getElementById(lid);
    if (!container || !Array.isArray(ids)) return;
    const rank = Object.fromEntries(ids.map((cid, i) => [cid, i]));
    const ch = Array.from(container.children);
    ch.sort((a, b) => {
      const ia = a.getAttribute("id") || "", ib = b.getAttribute("id") || "";
      if (ia === "canvas_bg_rect") return -1;
      if (ib === "canvas_bg_rect") return 1;
      const ra = (ia in rank) ? rank[ia] : 9999;
      const rb = (ib in rank) ? rank[ib] : 9999;
      return ra - rb;
    });
    ch.forEach(c => container.appendChild(c));
  });
}

function moveZOrder(mode) {
  if (!state.selectedId) return;
  snapshotUndo();
  if (state.selectedKind === "capillary" && state.selectedMeta) {
    const list = state.cfg.capillary_trees[state.selectedMeta.tname];
    let idx = state.selectedMeta.bIdx;
    if (!list || idx < 0 || idx >= list.length) return;
    const [item] = list.splice(idx, 1);
    if (mode === "top") idx = list.length;
    else if (mode === "bottom") idx = 0;
    else if (mode === "up") idx = Math.min(list.length, idx + 1);
    else if (mode === "down") idx = Math.max(0, idx - 1);
    list.splice(idx, 0, item);
    state.selectedMeta.bIdx = idx;
    rebuildCapillarySvg();
    rebuildHandles();
    return;
  }
  const el = document.getElementById(state.selectedId);
  const parent = el?.parentElement;
  if (!el || !parent) return;
  const children = Array.from(parent.children);
  const minIdx = (parent.id === "layer_01_bg_stroma" && children[0]?.id === "canvas_bg_rect") ? 1 : 0;
  const curIdx = children.indexOf(el);
  if (curIdx < 0) return;
  if (mode === "top") parent.appendChild(el);
  else if (mode === "bottom") parent.insertBefore(el, children[minIdx] || null);
  else if (mode === "up" && curIdx < children.length - 1) parent.insertBefore(children[curIdx + 1], el);
  else if (mode === "down" && curIdx > minIdx) parent.insertBefore(el, children[curIdx - 1]);
  state.zOrder[parent.id] = Array.from(parent.children).map(c => c.getAttribute("id")).filter(Boolean);
  renderLayerTree();
}

/* --- module: 07_cell_library.js --- */
// =========================================================================
// 9. Cell Master Library Drawer UI (Recent + Favorites + Compact Cards)
// =========================================================================
let activeCellCat = "全部";
let recentCellStems = [];
let favCellStems = new Set();
let cellLibraryDomReady = false;

function ensureCellLibraryRendered() {
  if (cellLibraryDomReady) return;
  cellLibraryDomReady = true;
  renderCellLibraryGrid();
}

function loadCellLibraryPrefs() {
  try {
    const r = JSON.parse(localStorage.getItem("biofig_recent_cells") || "[]");
    if (Array.isArray(r)) recentCellStems = r.filter(s => typeof s === "string").slice(0, 8);
  } catch {}
  try {
    const f = JSON.parse(localStorage.getItem("biofig_fav_cells") || "[]");
    if (Array.isArray(f)) favCellStems = new Set(f.filter(s => typeof s === "string"));
  } catch {}
}

function recordRecentCell(stem) {
  if (!stem) return;
  recentCellStems = [stem, ...recentCellStems.filter(s => s !== stem)].slice(0, 8);
  try { localStorage.setItem("biofig_recent_cells", JSON.stringify(recentCellStems)); } catch {}
  renderCellCatChips();
  if (activeCellCat === "最近") renderCellLibraryGrid();
}

function toggleFavCell(stem) {
  if (!stem) return;
  if (favCellStems.has(stem)) favCellStems.delete(stem);
  else favCellStems.add(stem);
  try { localStorage.setItem("biofig_fav_cells", JSON.stringify(Array.from(favCellStems))); } catch {}
  renderCellCatChips();
  renderCellLibraryGrid();
}

function renderCellCatChips() {
  const chipHost = document.getElementById("cellCatChips");
  if (!chipHost) return;
  const cats = ["全部"];
  if (recentCellStems.some(s => MASTER_BY_STEM[s])) cats.push("最近");
  if (Array.from(favCellStems).some(s => MASTER_BY_STEM[s])) cats.push("收藏");
  Array.from(new Set(MASTER_LIB.map(m => m.category))).forEach(c => {
    if (!cats.includes(c)) cats.push(c);
  });
  if (!cats.includes(activeCellCat)) activeCellCat = "全部";
  chipHost.innerHTML = "";
  cats.forEach(cat => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cat-chip" + (cat === activeCellCat ? " active" : "");
    b.textContent = cat;
    b.addEventListener("click", () => {
      activeCellCat = cat;
      chipHost.querySelectorAll(".cat-chip").forEach(x => x.classList.toggle("active", x.textContent === cat));
      renderCellLibraryGrid();
    });
    chipHost.appendChild(b);
  });
}

function initCellLibraryUi() {
  loadCellLibraryPrefs();
  const cntEl = document.getElementById("cellLibCount");
  if (cntEl) cntEl.textContent = String(MASTER_LIB.length);
  renderCellCatChips();
  const ld = document.getElementById("leftDrawer");
  if (ld && !ld.classList.contains("collapsed")) {
    cellLibraryDomReady = true;
    renderCellLibraryGrid();
  } else {
    cellLibraryDomReady = false;
  }
}

function renderCellLibraryGrid() {
  cellLibraryDomReady = true;
  const grid = document.getElementById("cellLibraryGrid");
  if (!grid) return;
  const q = (document.getElementById("inpCellSearch")?.value || "").trim().toLowerCase();
  grid.innerHTML = "";
  let list;
  if (activeCellCat === "最近") {
    list = recentCellStems.map(s => MASTER_BY_STEM[s]).filter(Boolean);
  } else if (activeCellCat === "收藏") {
    list = MASTER_LIB.filter(m => favCellStems.has(m.stem));
  } else {
    list = MASTER_LIB.filter(m => activeCellCat === "全部" || m.category === activeCellCat);
  }
  if (q) {
    list = list.filter(m => m.name.toLowerCase().includes(q) || m.stem.toLowerCase().includes(q));
  }
  if (!list.length) {
    grid.innerHTML = `<div class="hint" style="grid-column:1/-1; padding:12px 4px; text-align:center;">未匹配到细胞母版</div>`;
    return;
  }
  list.forEach(item => {
    const [tx0, ty0, tx1, ty1] = item.tight_bbox || item.vb || [0, 0, 100, 100];
    const pad = Math.max(tx1 - tx0, ty1 - ty0) * 0.10;
    const vbStr = `${(tx0 - pad).toFixed(1)} ${(ty0 - pad).toFixed(1)} ${(tx1 - tx0 + pad * 2).toFixed(1)} ${(ty1 - ty0 + pad * 2).toFixed(1)}`;
    const isFav = favCellStems.has(item.stem);

    const card = document.createElement("div");
    card.className = "cell-card";
    card.draggable = true;
    card.title = `${item.name} · ${item.stem}（默认宽 ${item.default_w} pt，拖入或点击放置）`;
    card.innerHTML = `
      <button class="cell-fav-btn${isFav ? " faved" : ""}" type="button" aria-label="收藏母版" title="${isFav ? "取消收藏" : "加入收藏"}">
        <svg class="ic sm"><use href="#ic-star"></use></svg>
      </button>
      <div class="cell-thumb"><svg viewBox="${vbStr}">${item.inner_svg}</svg></div>
      <div class="cell-name">${escapeHtml(item.name)}</div>
    `;
    card.querySelector(".cell-fav-btn").addEventListener("click", evt => {
      evt.stopPropagation();
      toggleFavCell(item.stem);
    });
    card.addEventListener("click", () => {
      const c = getViewportCenterSvgPt();
      const cx = Math.max(20, Math.min(CANVAS_W - 20, c.x));
      const cy = Math.max(20, Math.min(CANVAS_H - 20, c.y));
      insertCellFromLibrary(item.stem, cx, cy);
    });
    card.addEventListener("dragstart", evt => {
      evt.dataTransfer.setData("text/plain", "biofig-cell:" + item.stem);
      evt.dataTransfer.effectAllowed = "copy";
    });
    grid.appendChild(card);
  });
}

/* --- module: 08_agent_sync_annot.js --- */
// =========================================================================
// 10. Annotations & Real-Time Scientific QA
// =========================================================================
function genAnnotUid(num) {
  const rnd = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0");
  return `a${num}_${rnd}`;
}

function ensureAnnotUids(list) {
  (list || []).forEach((a, idx) => {
    if (!a || typeof a !== "object") return;
    if (!a.num) a.num = idx + 1;
    if (!a.id) a.id = `annot_${a.num}`;
    if (!a.uid) a.uid = genAnnotUid(a.num);
  });
}

function getAnnotReply(a) {
  if (!a) return null;
  if (a.uid && replyByUid[a.uid]) return replyByUid[a.uid];
  if (a.id && replyByUid[a.id]) return replyByUid[a.id];
  return null;
}

function getCompactQaJson() {
  const list = qaIssues
    .filter(i => i.sev === "err" || i.sev === "warn")
    .map(i => ({ rule: i.rule || "", sev: i.sev, title: i.title || "", target_id: i.targetId || "" }));
  return JSON.stringify(list);
}

async function loadAgentReply(showToast = false) {
  if (!IS_NATIVE) return;
  try {
    const api = await getNativeApi();
    const res = await api.read_reply(BOOT.projectId || "");
    const nextMap = {};
    let staleReply = false;
    if (res && res.ok) {
      if (res.handoff_saved_at) lastHandoffSavedAt = String(res.handoff_saved_at);
      if (res.handoff_revision) lastHandoffRev = String(res.handoff_revision);
    }
    if (res && res.ok && res.exists && res.reply && Array.isArray(res.reply.items)) {
      const replyRev = String(res.reply.for_revision || "");
      const handoffRev = String(res.handoff_revision || "");
      staleReply = Boolean(replyRev && handoffRev && replyRev !== handoffRev);
      res.reply.items.forEach(it => {
        if (!it || typeof it !== "object") return;
        const key = String(it.uid || it.id || "").trim();
        if (key) nextMap[key] = staleReply ? Object.assign({}, it, { __stale: true }) : it;
      });
      if (typeof res.mtime === "number" && res.mtime > 0) {
        knownMtimes.reply = res.mtime;
      }
    }
    replyByUid = nextMap;
    rebuildAnnotationsSvg();
    renderAnnotationsSidebar();
    updateAgentSyncUi();
    if (showToast && Object.keys(nextMap).length) {
      toast(
        staleReply
          ? "已收到 Agent 回执（针对旧版交接单，可能已过期）"
          : "已收到 Agent 批注回执，对应图钉已更新状态",
        2600
      );
    }
  } catch {
    // ignore transient IPC error
  }
}

function showExternalUpdateBanner(mtimes) {
  latestPollMtimes = mtimes || latestPollMtimes;
  const banner = document.getElementById("externalUpdateBanner");
  const txt = document.getElementById("extBannerText");
  const btnSaveReload = document.getElementById("btnExtSaveAndReload");
  const btnReload = document.getElementById("btnExtReload");
  if (!banner) return;
  if (isDirty) {
    if (txt) txt.textContent = "外部图文件已更新，但当前画布有未保存修改：";
    if (btnSaveReload) btnSaveReload.classList.remove("hidden");
    if (btnReload) btnReload.textContent = "放弃本地修改并刷新";
  } else {
    if (txt) txt.textContent = "检测到 Agent 已更新图文件，点击一键热刷新。";
    if (btnSaveReload) btnSaveReload.classList.add("hidden");
    if (btnReload) btnReload.textContent = "一键热刷新";
  }
  banner.classList.add("show");
}

async function performHotReloadFromDisk(skipConfirm = false) {
  if (!IS_NATIVE) return;
  if (!skipConfirm && isDirty && !confirm("确认放弃当前未保存的本地修改，热刷新为磁盘上的最新图稿？")) return;
  try {
    const api = await getNativeApi();
    const r = await api.reload_project_payload(BOOT.projectId || "", currentFixedFile);
    if (!r || !r.ok) throw new Error((r && r.error) || "热刷新失败");
    document.getElementById("svgHost").innerHTML = r.svg_inline;
    BASE_CFG = deepClone(r.cfg || {});
    initSceneFromDom(BASE_CFG, true);
    runScientificQa();
    markDirty(false);
    clearDraft();
    applyNativeSyncMeta(r);
    externalConflict = false;
    document.getElementById("externalUpdateBanner")?.classList.remove("show");
    const sd = document.getElementById("statusDraft");
    if (sd) sd.textContent = "已同步到磁盘最新图稿";
    refreshLiveVersionsList();
    await loadAgentReply(false);
    toast("已热刷新为最新图稿", 2400);
  } catch (err) {
    toast("热刷新失败: " + err.message, 3200);
  }
}

function startExternalWatch() {
  if (!IS_NATIVE || watchTimer) return;
  watchTimer = setInterval(async () => {
    if (watchInFlight) return;
    watchInFlight = true;
    const seqBefore = revisionSeq;
    try {
      const api = await getNativeApi();
      const res = await api.poll_changes(BOOT.projectId || "", knownMtimes);
      if (!res || !res.ok) return;
      const changed = Array.isArray(res.changed) ? res.changed : [];
      if (changed.includes("reply")) {
        if (res.mtimes) knownMtimes.reply = res.mtimes.reply;
        await loadAgentReply(true);
      }
      // A local write may have completed while this poll was in flight; ignore stale content reports.
      if (revisionSeq === seqBefore) {
        const contentChanged = changed.filter(k => ["svg", "config", "working", "autosave"].includes(k));
        if (contentChanged.length) {
          if (res.mtimes) knownMtimes = deepClone(res.mtimes);
          // Adopt the remote revision so an explicitly confirmed save can proceed; the confirm gate
          // prevents any silent overwrite of the external change.
          if (typeof res.revision === "string" && res.revision) currentRevision = res.revision;
          externalConflict = true;
          lastExtChangedKeys = contentChanged.slice();
          const sd = document.getElementById("statusDraft");
          if (sd) sd.textContent = `外部已更新 (${contentChanged.join("/")})，保存前需确认`;
          updateAgentSyncUi();
          showExternalUpdateBanner(res.mtimes || {});
        }
      }
      const cmd = res.inbox_cmd || null;
      if (cmd && cmd.action === "open_project" && cmd.project_id) {
        if (cmd.project_id === (BOOT.projectId || "")) {
          toast("已在当前图工作台", 1800);
        } else if (!isDirty || confirm(`外部命令请求切换到「${cmd.title || cmd.project_id}」，当前图有未保存修改，确定切换吗？`)) {
          toast("正在切换到: " + (cmd.title || cmd.project_id));
          await api.open_project(cmd.project_id);
        } else {
          toast("已取消切换（当前图有未保存修改）", 2200);
        }
      } else if (cmd && cmd.action === "open_hub") {
        if (!isDirty || confirm("外部命令请求返回项目总台，当前图有未保存修改，确定返回吗？")) {
          await api.open_hub(cmd.tab || "projects");
        }
      }
    } catch {
      // ignore transient errors
    } finally {
      watchInFlight = false;
    }
  }, 2000);
}

function addAnnotationAt(x, y, targetId = "") {
  snapshotUndo();
  const num = state.annotSeq++;
  const aid = `annot_${num}`;
  const uid = genAnnotUid(num);
  state.annotations.push({ num, id: aid, uid, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), target_id: targetId || "", note: "" });
  state.showAnnots = true;
  selectSingle(aid, "annot");
  switchRightTab("qa");
  rebuildAnnotationsSvg();
  renderAnnotationsSidebar();
  setTool("select");
  setTimeout(() => document.getElementById("inpAnnotNote")?.focus(), 40);
}

function rebuildAnnotationsSvg() {
  if (!annotsOverlay) return;
  annotsOverlay.innerHTML = "";
  const btnT = document.getElementById("btnToggleAnnots");
  if (btnT) {
    btnT.textContent = `批注 (${state.annotations.length})`;
    btnT.classList.toggle("active-orange", state.showAnnots);
  }
  updateQaTabBadge();
  if (!state.showAnnots) return;
  state.annotations.forEach(a => {
    const rep = getAnnotReply(a);
    const status = rep ? String(rep.status || "").toLowerCase() : "";
    const meta = REPLY_STAGE_META[status] || null;
    const pinFill = meta ? meta.pinFill : "#EA580C";
    const g = document.createElementNS(NS, "g");
    g.setAttribute("id", a.id);
    g.setAttribute("transform", `translate(${a.x.toFixed(2)},${a.y.toFixed(2)})`);
    g.classList.add("annot-pin");
    if (state.selectedKind === "annot" && state.selectedId === a.id) g.classList.add("selected-annot");
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("r", "5.2"); c.setAttribute("fill", pinFill); c.setAttribute("stroke", "#FFFFFF"); c.setAttribute("stroke-width", "1.1");
    g.appendChild(c);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("text-anchor", "middle"); t.setAttribute("dy", "2.1");
    t.setAttribute("font-size", "6.2"); t.setAttribute("font-weight", "700"); t.setAttribute("fill", "#FFFFFF");
    t.textContent = String(a.num);
    g.appendChild(t);
    g.addEventListener("pointerdown", evt => {
      if (currentTool !== "select" || spaceHeld) return;
      evt.stopPropagation(); evt.preventDefault();
      selectSingle(a.id, "annot");
      switchRightTab("qa");
      const startPt = clientToSvgPt(evt.clientX, evt.clientY);
      activeDrag = { kind: "annot", id: a.id, startPt, origX: a.x, origY: a.y, dragSnapshotPending: true };
    });
    annotsOverlay.appendChild(g);
  });
}

function renderAnnotationsSidebar() {
  const list = document.getElementById("annotList");
  const hint = document.getElementById("annotEmptyHint");
  const ed = document.getElementById("annotEditor");
  const repBox = document.getElementById("annotReplyBox");
  if (!list) return;
  list.innerHTML = "";
  hint.classList.toggle("hidden", state.annotations.length > 0);
  const selA = (state.selectedKind === "annot") ? state.annotations.find(a => a.id === state.selectedId) : null;
  ed.classList.toggle("hidden", !selA);
  if (selA) {
    document.getElementById("annotPinTitle").textContent = `#${selA.num} [${selA.uid || selA.id}] (${selA.x}, ${selA.y})`;
    document.getElementById("inpAnnotTarget").value = selA.target_id || "";
    document.getElementById("inpAnnotNote").value = selA.note || "";
    const rep = getAnnotReply(selA);
    if (repBox) {
      if (rep) {
        const st = String(rep.status || "").toLowerCase();
        const badge = document.getElementById("annotReplyStatus");
        const chgEl = document.getElementById("annotReplyChanged");
        const rsnEl = document.getElementById("annotReplyReason");
        if (badge) {
          const meta = REPLY_STAGE_META[st] || null;
          const staleTag = rep.__stale ? "（旧版回执）" : "";
          badge.textContent = (meta ? meta.label : st) + staleTag;
          badge.className = "reply-badge " + (!rep.__stale && meta ? meta.cls : "rejected");
        }
        if (chgEl) {
          const cids = Array.isArray(rep.changed_ids) ? rep.changed_ids.filter(Boolean) : [];
          chgEl.textContent = cids.length ? cids.join(", ") : "";
          chgEl.classList.toggle("hidden", !cids.length);
        }
        if (rsnEl) {
          const staleNote = rep.__stale ? "该回执针对旧版交接单，可能已过期。" : "";
          rsnEl.textContent = rep.reason
            ? `说明：${staleNote}${rep.reason}`
            : (st === "done"
                ? `${staleNote}Agent 已按要求更新，确认无误后可删除此批注。`
                : (st === "working" ? `${staleNote}Agent 正在处理该批注。` : staleNote));
        }
        repBox.classList.remove("hidden");
      } else {
        repBox.classList.add("hidden");
      }
    }
  } else if (repBox) {
    repBox.classList.add("hidden");
  }
  state.annotations.forEach(a => {
    const rep = getAnnotReply(a);
    const st = rep ? String(rep.status || "").toLowerCase() : "";
    const meta = REPLY_STAGE_META[st] || null;
    const div = document.createElement("div");
    div.className = "annot-item" + (selA && selA.id === a.id ? " active" : "") + (meta ? ` reply-${meta.cls}` : "");
    const stTag = meta ? meta.tag : "";
    const staleTag = (rep && rep.__stale) ? "[旧版回执] " : "";
    const rsnTag = (rep && rep.reason) ? ` -> ${rep.reason}` : "";
    div.textContent = `${staleTag}${stTag}#${a.num} (${a.x},${a.y})${a.target_id ? " [" + a.target_id + "]" : ""}: ${a.note || "(未填写)"}${rsnTag}`;
    div.addEventListener("click", () => { selectSingle(a.id, "annot"); });
    list.appendChild(div);
  });
  updateAgentSyncUi();
}

function updateQaTabBadge() {
  const badge = document.getElementById("qaTabBadge");
  if (!badge) return;
  const errWarn = qaIssues.filter(i => i.sev === "err" || i.sev === "warn").length;
  const total = errWarn + state.annotations.length;
  badge.textContent = String(total);
  badge.classList.toggle("warn", errWarn > 0);
}

/* --- module: 09_scientific_qa.js --- */
const QA_PRESETS = {
  wide_panel: {
    label: "宽幅机制图",
    minFontPt: 5.0,
    warnFontPt: 5.5,
    maxArrowGapPt: 36,
    maxScale: 1.40,
    minScale: 0.65,
    requireEvidence: false,
  },
  nature_double_column: {
    label: "Nature 双栏",
    minFontPt: 5.2,
    warnFontPt: 5.8,
    maxArrowGapPt: 30,
    maxScale: 1.35,
    minScale: 0.70,
    requireEvidence: false,
  },
  nature_single_column: {
    label: "Nature 单栏",
    minFontPt: 5.5,
    warnFontPt: 6.0,
    maxArrowGapPt: 26,
    maxScale: 1.30,
    minScale: 0.72,
    requireEvidence: false,
  },
  strict_nature: {
    label: "严格投稿自查",
    minFontPt: 5.5,
    warnFontPt: 5.9,
    maxArrowGapPt: 24,
    maxScale: 1.28,
    minScale: 0.75,
    requireEvidence: true,
  },
};

let activeQaPreset = (BOOT.qaRules && BOOT.qaRules.publication_preset && QA_PRESETS[BOOT.qaRules.publication_preset])
  ? BOOT.qaRules.publication_preset
  : "wide_panel";
let qaFilter = "all"; // all | err | warn | selected

function getEffectiveQaRules() {
  const base = QA_PRESETS[activeQaPreset] || QA_PRESETS.wide_panel;
  const ov = (BOOT.qaRules && typeof BOOT.qaRules === "object") ? BOOT.qaRules : {};
  return {
    preset: activeQaPreset,
    label: base.label,
    minFontPt: Number(ov.min_font_pt ?? base.minFontPt),
    warnFontPt: Number(ov.warn_font_pt ?? Math.max(base.warnFontPt, Number(ov.min_font_pt ?? base.minFontPt))),
    maxArrowGapPt: Number(ov.max_arrow_gap_pt ?? base.maxArrowGapPt),
    maxScale: Number(ov.max_cell_scale ?? base.maxScale),
    minScale: Number(ov.min_cell_scale ?? base.minScale),
    requireEvidence: ov.require_evidence_style !== undefined ? Boolean(ov.require_evidence_style) : base.requireEvidence,
    checkArrowEndpoints: ov.require_arrow_endpoints !== undefined ? Boolean(ov.require_arrow_endpoints) : true,
    lockMasterFootprint: ov.lock_master_footprint !== undefined ? Boolean(ov.lock_master_footprint) : true,
    expectedFinalStrokePt: Number(ov.expected_stroke_pt ?? 1.65),
  };
}

function distPointToBox(px, py, b) {
  const dx = Math.max(b.x - px, 0, px - (b.x + b.width));
  const dy = Math.max(b.y - py, 0, py - (b.y + b.height));
  return Math.hypot(dx, dy);
}

function collectAnchorBoxes() {
  const boxes = [];
  const pushEl = el => {
    if (!el || el.style.display === "none") return;
    const b = getSvgBBoxInRoot(el);
    if (b && (b.width > 0.5 || b.height > 0.5)) boxes.push(b);
  };
  Object.keys(state.cellTransforms).forEach(cid => {
    if (!state.deletedCells.includes(cid)) pushEl(document.getElementById(cid));
  });
  Object.keys(state.tumourCells).forEach(tid => {
    if (!state.tumourCells[tid]?.deleted) pushEl(document.getElementById(tid));
  });
  Object.keys(state.labelMeta).forEach(lid => {
    if (!state.labelMeta[lid]?.deleted) pushEl(document.getElementById(lid));
  });
  ["tumour_voronoi_nest", "rt_trefoil_group", "vessel_outer_wall_fill", "vessel_lumen_fill", "tls_b_follicle_wash", "tls_t_zone_crescent_wash"].forEach(id => {
    pushEl(document.getElementById(id));
  });
  return boxes;
}

function runScientificQa() {
  qaIssues = [];
  if (qaOverlay) qaOverlay.innerHTML = "";
  if (!svg) return;
  svg.querySelectorAll(".qa-highlight").forEach(el => el.classList.remove("qa-highlight"));

  const rules = getEffectiveQaRules();
  const presetSel = document.getElementById("selQaPreset");
  if (presetSel && presetSel.value !== activeQaPreset) presetSel.value = activeQaPreset;

  // 1. Font size floor & out-of-bounds labels (preset-aware)
  const labelBoxes = [];
  let fontOk = true;
  Object.entries(state.labelMeta).forEach(([tid, lm]) => {
    if (lm.deleted) return;
    const t = document.getElementById(tid);
    if (!t || t.style.display === "none") return;
    const fs = Number(lm.fontSize || 5.8);
    if (fs < rules.minFontPt) {
      fontOk = false;
      qaIssues.push({
        rule: "font_floor",
        sev: "err",
        title: `字号低于 ${rules.minFontPt.toFixed(1)} pt 底线 (${fs.toFixed(1)} pt)`,
        detail: `预设「${rules.label}」下文字 ${tid}: "${(lm.lines || []).join(" ")}" 缩印将难以辨认。`,
        targetId: tid,
      });
    } else if (fs < rules.warnFontPt) {
      qaIssues.push({
        rule: "font_floor",
        sev: "warn",
        title: `副标签字号偏小 (${fs.toFixed(1)} pt < ${rules.warnFontPt.toFixed(1)} pt)`,
        detail: `文字 ${tid}: "${(lm.lines || []).join(" ")}"，建议微调至 ≥ ${rules.warnFontPt.toFixed(1)} pt。`,
        targetId: tid,
      });
    }
    const b = getSvgBBoxInRoot(t);
    if (b) {
      labelBoxes.push({ id: tid, b, text: (lm.lines || []).join(" ") });
      if (b.x < 1 || b.y < 1 || b.x + b.width > CANVAS_W - 1 || b.y + b.height > CANVAS_H - 1) {
        qaIssues.push({
          rule: "label_oob",
          sev: "warn",
          title: `文字逼近或超出画布边界`,
          detail: `${tid} 边界 [${b.x.toFixed(1)}, ${b.y.toFixed(1)}] 超出 ${CANVAS_W}×${CANVAS_H} pt。`,
          targetId: tid,
        });
      }
    }
  });
  if (fontOk) {
    qaIssues.push({
      rule: "font_floor",
      sev: "ok",
      title: `字号底线检查通过（${rules.label}）`,
      detail: `全部可见标签字号均 ≥ ${rules.minFontPt.toFixed(1)} pt。`,
    });
  }

  // 2. Label-label overlap check
  let overlapCnt = 0;
  for (let i = 0; i < labelBoxes.length; i++) {
    for (let j = i + 1; j < labelBoxes.length; j++) {
      const a = labelBoxes[i].b, b = labelBoxes[j].b;
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox > 1.0 && oy > 1.0) {
        overlapCnt++;
        qaIssues.push({
          rule: "label_overlap",
          sev: "warn",
          title: `文字框相互重叠 (${labelBoxes[i].id} ↔ ${labelBoxes[j].id})`,
          detail: `重叠区域约 ${ox.toFixed(1)}×${oy.toFixed(1)} pt，建议微调拉开呼吸空间。`,
          targetId: labelBoxes[i].id,
          box: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w: ox, h: oy },
        });
      }
    }
  }
  if (overlapCnt === 0) {
    qaIssues.push({ rule: "label_overlap", sev: "ok", title: "文字之间零重叠", detail: `已扫描 ${labelBoxes.length} 处文字框。` });
  }

  // 3. Cells out of bounds + Master footprint scale lock + Stroke unit contract
  let oobCells = 0;
  let scaleOutliers = 0;
  let strokeOutliers = 0;
  Object.entries(state.cellTransforms).forEach(([cid, tr]) => {
    if (state.deletedCells.includes(cid)) return;
    const cx = tr.cx0 + tr.dx, cy = tr.cy0 + tr.dy;
    if (cx < 4 || cy < 4 || cx > CANVAS_W - 4 || cy > CANVAS_H - 4) {
      oobCells++;
      qaIssues.push({
        rule: "cell_oob",
        sev: "warn",
        title: `细胞越出画布边界 (${cid})`,
        detail: `中心位于 (${cx.toFixed(1)}, ${cy.toFixed(1)}) pt。`,
        targetId: cid,
      });
    }
    if (rules.lockMasterFootprint && (tr.scale > rules.maxScale || tr.scale < rules.minScale)) {
      scaleOutliers++;
      qaIssues.push({
        rule: "footprint_scale",
        sev: "warn",
        title: `细胞缩放偏离母版比例 (${cid}: ${tr.scale.toFixed(2)}x)`,
        detail: `建议保持在 ${rules.minScale.toFixed(2)}x–${rules.maxScale.toFixed(2)}x 内，避免以单个细胞大小表达数量或权重。`,
        targetId: cid,
      });
    }
    const sp = Number(tr.strokePt || 0.9);
    if (sp > 0 && (sp < 0.70 || sp > 1.15)) {
      strokeOutliers++;
      qaIssues.push({
        rule: "stroke_contract",
        sev: "warn",
        title: `细胞画布描边偏离规范 (${cid}: ${sp.toFixed(2)} pt)`,
        detail: `画布工作坐标描边推荐 0.75–1.05 pt（对应 Illustrator 定稿统一 ${rules.expectedFinalStrokePt.toFixed(2)} pt）。`,
        targetId: cid,
      });
    }
  });
  if (oobCells === 0) qaIssues.push({ rule: "cell_oob", sev: "ok", title: "细胞均在画布安全区内", detail: "无越界游离细胞。" });
  if (rules.lockMasterFootprint && scaleOutliers === 0) {
    qaIssues.push({ rule: "footprint_scale", sev: "ok", title: "细胞母版比例一致", detail: `所有细胞均在 ${rules.minScale.toFixed(2)}x–${rules.maxScale.toFixed(2)}x 安全区间内。` });
  }
  if (strokeOutliers === 0) {
    qaIssues.push({
      rule: "stroke_contract",
      sev: "ok",
      title: "母版描边单位契约一致",
      detail: `画布源描边与 Illustrator 定稿目标（${rules.expectedFinalStrokePt.toFixed(2)} pt）换算无异常。`,
    });
  }

  // 4. Route A net lumen clearance check
  if (hasRouteAVessel()) {
    const vw = getVesselWidths();
    const netTrunk = 2 * vw.trunkEnd - 2 * (vw.wallT + vw.flatThick);
    const netHev = 2 * vw.upperEnd - 2 * (vw.wallT + vw.hevThick);
    const netTum = 2 * vw.lowerEnd - 2 * (vw.wallT + vw.flatThick);
    const minNet = Math.min(netTrunk, netHev, netTum);
    const circCells = Object.entries(state.cellTransforms).filter(([cid, tr]) => {
      if (state.deletedCells.includes(cid)) return false;
      const st = (tr.stem || "").toLowerCase();
      return st.includes("mono_circulating") || st.includes("rbc");
    });
    let pinchCnt = 0;
    circCells.forEach(([cid, tr]) => {
      const effW = tr.baseTargetW * tr.scale;
      if (effW > netTrunk - 0.8) {
        pinchCnt++;
        qaIssues.push({
          rule: "lumen_clearance",
          sev: "err",
          title: `腔内细胞可能压壁 (${cid})`,
          detail: `细胞宽 ${effW.toFixed(1)} pt 逼近主干净腔宽 ${netTrunk.toFixed(1)} pt。`,
          targetId: cid,
        });
      }
    });
    if (netHev < 11.0) {
      qaIssues.push({
        rule: "lumen_clearance",
        sev: "warn",
        title: `上支 HEV 末段净腔偏窄 (${netHev.toFixed(1)} pt)`,
        detail: `半宽 ${vw.upperEnd} pt、HEV 内皮厚 ${vw.hevThick} pt，建议保留 ≥ 11 pt 净腔。`,
        targetId: "routeA_y_vessel",
      });
    }
    if (pinchCnt === 0 && minNet >= 11.0) {
      qaIssues.push({
        rule: "lumen_clearance",
        sev: "ok",
        title: "血管净腔宽校准通过",
        detail: `主干 ${netTrunk.toFixed(1)} / HEV ${netHev.toFixed(1)} / 肿瘤支 ${netTum.toFixed(1)} pt，${circCells.length} 颗循环细胞均具呼吸间隙。`,
      });
    }
  }

  // 5. Arrow endpoint anchoring + 6. Evidence line-style consistency
  const arrows = Array.isArray(state.cfg.arrows) ? state.cfg.arrows : [];
  if (arrows.length) {
    const anchorBoxes = rules.checkArrowEndpoints ? collectAnchorBoxes() : [];
    let danglingCnt = 0;
    let evidenceWarnCnt = 0;
    arrows.forEach(a => {
      if (!a || !Array.isArray(a.pts) || a.pts.length < 2) return;
      if (rules.checkArrowEndpoints && anchorBoxes.length) {
        const pStart = a.pts[0];
        const pEnd = a.pts[a.pts.length - 1];
        const dStart = Math.min(...anchorBoxes.map(b => distPointToBox(pStart[0], pStart[1], b)));
        const dEnd = Math.min(...anchorBoxes.map(b => distPointToBox(pEnd[0], pEnd[1], b)));
        if (dStart > rules.maxArrowGapPt || dEnd > rules.maxArrowGapPt) {
          danglingCnt++;
          const which = (dStart > rules.maxArrowGapPt && dEnd > rules.maxArrowGapPt)
            ? "起/终点均悬空"
            : (dStart > rules.maxArrowGapPt ? `起点距最近对象 ${dStart.toFixed(1)} pt` : `箭尖距最近对象 ${dEnd.toFixed(1)} pt`);
          qaIssues.push({
            rule: "arrow_endpoint",
            sev: "warn",
            title: `机制箭头可能悬空 (${a.id})`,
            detail: `${which}（阈值 ${rules.maxArrowGapPt} pt），请核对起止锚定对象。`,
            targetId: a.id,
          });
        }
      }
      const ev = String(a.evidence || "").trim().toLowerCase();
      if (ev === "established" && a.dashed) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头线型与证据冲突 (${a.id})`,
          detail: "已标注为「已证实 (established)」，规范建议使用实线而非虚线。",
          targetId: a.id,
        });
      } else if ((ev === "proposed" || ev === "correlative") && !a.dashed) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头线型与证据冲突 (${a.id})`,
          detail: `已标注为「${ev}」，规范建议使用虚线表示推测或相关性。`,
          targetId: a.id,
        });
      } else if (rules.requireEvidence && !ev) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头缺少证据级别标注 (${a.id})`,
          detail: "严格投稿模式下建议在右侧箭头属性中标注「已证实 / 推测 / 相关性」。",
          targetId: a.id,
        });
      }
    });
    if (rules.checkArrowEndpoints && danglingCnt === 0) {
      qaIssues.push({ rule: "arrow_endpoint", sev: "ok", title: "机制箭头端点锚定正常", detail: `已扫描 ${arrows.length} 条箭头，无明显悬空端点。` });
    }
    if (evidenceWarnCnt === 0) {
      qaIssues.push({ rule: "evidence_style", sev: "ok", title: "箭头证据线型无冲突", detail: `已核验 ${arrows.length} 条箭头的实/虚线与证据元数据。` });
    }
  }

  renderQaResults();
}

function renderQaResults() {
  const errCnt = qaIssues.filter(i => i.sev === "err").length;
  const warnCnt = qaIssues.filter(i => i.sev === "warn").length;
  const okCnt = qaIssues.filter(i => i.sev === "ok").length;
  const errEl = document.getElementById("qaErrCnt");
  const warnEl = document.getElementById("qaWarnCnt");
  const okEl = document.getElementById("qaPassCnt");
  if (errEl) errEl.textContent = String(errCnt);
  if (warnEl) warnEl.textContent = String(warnCnt);
  if (okEl) okEl.textContent = String(okCnt);
  updateQaTabBadge();

  const host = document.getElementById("qaList");
  if (!host) return;
  host.innerHTML = "";
  const visible = qaIssues.filter(item => {
    if (qaFilter === "err") return item.sev === "err";
    if (qaFilter === "warn") return item.sev === "warn";
    if (qaFilter === "selected") return Boolean(state.selectedId && item.targetId === state.selectedId);
    return true;
  });
  if (!visible.length) {
    host.innerHTML = `<div class="hint" style="padding:8px 4px; text-align:center;">${qaFilter === "selected" ? "当前选中对象无质检提醒" : "当前筛选条件下无质检条目"}</div>`;
  }
  visible.forEach(item => {
    const div = document.createElement("div");
    div.className = `qa-item sev-${item.sev}`;
    div.innerHTML = `<div style="font-weight:600; color:var(--text);">${escapeHtml(item.title)}</div><div class="hint">${escapeHtml(item.detail)}</div>`;
    if (item.targetId) {
      div.addEventListener("click", () => {
        if (item.targetId === "routeA_y_vessel") {
          selectSingle("routeA_y_vessel", "vessel");
          switchRightTab("props");
        } else {
          const aIdx = (state.cfg.arrows || []).findIndex(a => a && a.id === item.targetId);
          if (aIdx >= 0) {
            selectSingle(item.targetId, "arrow", { aIdx });
            switchRightTab("props");
          } else {
            const k = getElementKind(item.targetId);
            if (k) {
              selectSingle(item.targetId, k);
              document.getElementById(item.targetId)?.classList.add("qa-highlight");
              setTimeout(() => document.getElementById(item.targetId)?.classList.remove("qa-highlight"), 2000);
            }
          }
        }
      });
    }
    host.appendChild(div);
  });

  if (qaOverlay) {
    qaOverlay.innerHTML = "";
    if (showQaOverlay) {
      qaIssues.forEach(item => {
        if (item.sev === "ok" || !item.targetId) return;
        const el = document.getElementById(item.targetId);
        const b = item.box ? { x: item.box.x, y: item.box.y, width: item.box.w, height: item.box.h } : (el ? getSvgBBoxInRoot(el) : null);
        if (!b) return;
        const r = document.createElementNS(NS, "rect");
        r.setAttribute("x", (b.x - 2).toFixed(1)); r.setAttribute("y", (b.y - 2).toFixed(1));
        r.setAttribute("width", (b.width + 4).toFixed(1)); r.setAttribute("height", (b.height + 4).toFixed(1));
        r.setAttribute("fill", item.sev === "err" ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.12)");
        r.setAttribute("stroke", item.sev === "err" ? "#DC2626" : "#D97706");
        r.setAttribute("stroke-width", "1.1"); r.setAttribute("stroke-dasharray", "2.5,1.5");
        qaOverlay.appendChild(r);
      });
    }
  }
}

/* --- module: 10_persistence_export.js --- */
// =========================================================================
// 11. Overrides Export, Import, Fixed-File Save, Save-As & Live Rebuild
// =========================================================================
function buildOverridesJson() {
  const cfgCellMap = Object.fromEntries((BASE_CFG.cells || []).map(c => [c.id, c]));
  const priorPacked = BASE_CFG.packed_cell_deltas || {};
  const cellsOv = {};
  const addedCellsOut = [];
  Object.entries(state.cellTransforms).forEach(([id, tr]) => {
    if (tr.isCustom) {
      if (!state.deletedCells.includes(id)) {
        const curParent = document.getElementById(id)?.parentElement?.id || tr.layer || getCellLayerDefault();
        addedCellsOut.push({
          id,
          stem: tr.stem,
          cx: Number((tr.cx0 + tr.dx).toFixed(2)),
          cy: Number((tr.cy0 + tr.dy).toFixed(2)),
          target_w: Number((tr.baseTargetW * tr.scale).toFixed(2)),
          rotate_deg: Number((tr.baseRotateDeg + tr.drot).toFixed(1)),
          flip_x: (!!tr.baseFlipX) !== (!!tr.dflip),
          layer: curParent,
          stroke_pt: Number(tr.strokePt || 0.90)
        });
      }
      return;
    }
    if (state.deletedCells.includes(id)) return;
    const prevP = priorPacked[id];
    const hasDelta = Math.abs(tr.dx) > 0.05 || Math.abs(tr.dy) > 0.05 || Math.abs(tr.drot) > 0.1 || Math.abs(tr.scale - 1.0) > 0.005 || tr.dflip;
    if (hasDelta || prevP) {
      if (cfgCellMap[id]) {
        const c = cfgCellMap[id];
        cellsOv[id] = {
          cx: Number((c.cx + tr.dx).toFixed(2)),
          cy: Number((c.cy + tr.dy).toFixed(2)),
          target_w: Number((c.target_w * tr.scale).toFixed(2)),
          rotate_deg: Number((c.rotate_deg + tr.drot).toFixed(1)),
          flip_x: (!!c.flip_x) !== (!!tr.dflip)
        };
      } else {
        const pDx = prevP ? Number(prevP.dx || 0) : 0;
        const pDy = prevP ? Number(prevP.dy || 0) : 0;
        const pRot = prevP ? Number(prevP.drot || 0) : 0;
        const pSc = prevP ? Number(prevP.scale || 1.0) : 1.0;
        const pFx = prevP ? !!prevP.flip_x : false;
        cellsOv[id] = {
          dx: Number((pDx + tr.dx).toFixed(2)),
          dy: Number((pDy + tr.dy).toFixed(2)),
          drot: Number((pRot + tr.drot).toFixed(1)),
          scale: Number((pSc * tr.scale).toFixed(3)),
          flip_x: pFx !== (!!tr.dflip)
        };
      }
    }
  });

  const tumourCellsOv = {};
  const addedTumourOut = [];
  Object.entries(state.tumourCells).forEach(([id, tc]) => {
    if (tc.isCustom) {
      if (!tc.deleted) {
        const curParent = document.getElementById(id)?.parentElement?.id || "tumour_voronoi_nest";
        addedTumourOut.push({
          id, source_id: tc.sourceId,
          dx: Number(tc.dx.toFixed(2)), dy: Number(tc.dy.toFixed(2)),
          drot: Number(tc.drot.toFixed(1)), scale: Number(tc.scale.toFixed(3)),
          flip_x: !!tc.flip_x, layer: curParent
        });
      }
      return;
    }
    if (tc.deleted) {
      tumourCellsOv[id] = { deleted: true };
    } else if (Math.abs(tc.dx) > 0.05 || Math.abs(tc.dy) > 0.05 || Math.abs(tc.drot) > 0.1 || Math.abs(tc.scale - 1.0) > 0.005 || tc.flip_x) {
      tumourCellsOv[id] = {
        dx: Number(tc.dx.toFixed(2)), dy: Number(tc.dy.toFixed(2)),
        drot: Number(tc.drot.toFixed(1)), scale: Number(tc.scale.toFixed(3)),
        flip_x: !!tc.flip_x
      };
    }
  });

  const labelsOv = {};
  const customLabels = [];
  Object.entries(state.labelOffsets).forEach(([id, lo]) => {
    const lm = state.labelMeta[id];
    if (lm && lm.isCustom) {
      if (!lm.deleted) {
        customLabels.push({
          id, x: Number((lo.origX + lo.dx).toFixed(2)), y: Number((lo.origY + lo.dy).toFixed(2)),
          anchor: lm.anchor || "middle", lines: lm.lines, font_size: Number(lm.fontSize),
          fill: lm.fill, bold: !!lm.bold, italic: !!lm.italic
        });
      }
      return;
    }
    const moved = Math.abs(lo.dx) > 0.05 || Math.abs(lo.dy) > 0.05;
    if (moved || (lm && (lm.edited || lm.deleted))) {
      const entry = { x: Number((lo.origX + lo.dx).toFixed(2)), y: Number((lo.origY + lo.dy).toFixed(2)) };
      if (lm && lm.deleted) entry.deleted = true;
      if (lm && lm.edited) {
        entry.anchor = lm.anchor; entry.lines = lm.lines; entry.font_size = Number(lm.fontSize);
        entry.fill = lm.fill; entry.bold = !!lm.bold; entry.italic = !!lm.italic;
      }
      labelsOv[id] = entry;
    } else if (BASE_CFG.labels?.[id] && ("lines" in BASE_CFG.labels[id])) {
      labelsOv[id] = deepClone(BASE_CFG.labels[id]);
    }
  });
  Object.entries(BASE_CFG.labels || {}).forEach(([id, lcfg]) => {
    if (lcfg && lcfg.deleted && !(id in labelsOv)) labelsOv[id] = deepClone(lcfg);
  });

  const ov = {
    cells: cellsOv,
    added_cells: addedCellsOut,
    deleted_cells: state.deletedCells.filter(id => !id.startsWith("custom_cell_")),
    labels: labelsOv,
    custom_labels: customLabels,
    annotations: state.annotations.map(a => ({ num: a.num, id: a.id, uid: a.uid || genAnnotUid(a.num), x: a.x, y: a.y, target_id: a.target_id, note: a.note })),
    arrows: state.cfg.arrows || [],
    leaders: state.cfg.leaders || [],
    washes: state.cfg.washes || {},
    layer_overrides: state.layerOverrides,
    z_order: state.zOrder
  };

  if ("show_bottom_funnel" in state.cfg) ov.show_bottom_funnel = !!state.cfg.show_bottom_funnel;
  if (state.cfg.b_follicle_config) ov.b_follicle_config = deepClone(state.cfg.b_follicle_config);
  if (hasTumourNest()) {
    ov.tumour_nest_offset = { dx: Number(state.tumourNest.dx.toFixed(2)), dy: Number(state.tumourNest.dy.toFixed(2)), scale: Number(state.tumourNest.scale.toFixed(3)) };
    ov.tumour_cells = tumourCellsOv;
    ov.added_tumour_cells = addedTumourOut;
  }
  if (hasRouteAVessel()) {
    ov.trunk_cubic_segments = state.cfg.trunk_cubic_segments;
    ov.upper_hev_cubic_segments = state.cfg.upper_hev_cubic_segments;
    ov.lower_tumour_cubic_segments = state.cfg.lower_tumour_cubic_segments;
    ov.vessel_widths = deepClone(state.cfg.vessel_widths || {});
  }
  if (state.cfg.capillary_trees) ov.capillary_trees = state.cfg.capillary_trees;
  if (state.cfg.rt_icon && (Math.abs(state.rtOffset.dx) > 0.05 || Math.abs(state.rtOffset.dy) > 0.05)) {
    const rt = deepClone(state.cfg.rt_icon);
    rt.cx = Number((rt.cx + state.rtOffset.dx).toFixed(2));
    rt.cy = Number((rt.cy + state.rtOffset.dy).toFixed(2));
    ["upper_bolt_tip", "upper_ctrl", "upper_target", "lower_bolt_tip", "lower_ctrl", "lower_target"].forEach(k => {
      if (Array.isArray(rt[k])) rt[k] = [Number((rt[k][0] + state.rtOffset.dx).toFixed(2)), Number((rt[k][1] + state.rtOffset.dy).toFixed(2))];
    });
    ov.rt_icon = rt;
  }
  return JSON.stringify(ov, null, 2);
}

function applyImportedOverrides(ov, msg = "已载入 Overrides JSON") {
  if (!ov || typeof ov !== "object") { toast("JSON 格式无效"); return; }
  snapshotUndo();

  // Reset deltas back to BASE before applying imported overrides
  Object.values(state.cellTransforms).forEach(tr => { tr.dx = 0; tr.dy = 0; tr.drot = 0; tr.scale = 1.0; tr.dflip = false; });
  Object.keys(state.cellTransforms).forEach(id => { if (state.cellTransforms[id].isCustom) delete state.cellTransforms[id]; });
  state.addedCells = deepClone(ov.added_cells || []);
  state.deletedCells = Array.isArray(ov.deleted_cells) ? deepClone(ov.deleted_cells) : [];

  const cfgCellMap = Object.fromEntries((BASE_CFG.cells || []).map(c => [c.id, c]));
  Object.entries(ov.cells || {}).forEach(([cid, patch]) => {
    const tr = state.cellTransforms[cid];
    if (!tr || !patch) return;
    if ("cx" in patch && cfgCellMap[cid]) {
      tr.dx = Number(patch.cx) - tr.cx0;
      tr.dy = Number(patch.cy) - tr.cy0;
      if ("target_w" in patch && tr.baseTargetW > 0) tr.scale = Number(patch.target_w) / tr.baseTargetW;
      if ("rotate_deg" in patch) tr.drot = Number(patch.rotate_deg) - tr.baseRotateDeg;
      if ("flip_x" in patch) tr.dflip = (!!patch.flip_x) !== (!!tr.baseFlipX);
    } else {
      tr.dx = Number(patch.dx || 0);
      tr.dy = Number(patch.dy || 0);
      tr.drot = Number(patch.drot || 0);
      tr.scale = Number(patch.scale || 1.0);
      tr.dflip = !!patch.flip_x;
    }
  });

  (ov.added_cells || []).forEach(ac => {
    if (!ac || !ac.id) return;
    const cid = ac.id;
    const existingEl = document.getElementById(cid);
    const hasMaster = Boolean(ac.stem && MASTER_BY_STEM[ac.stem]);
    if (existingEl && hasMaster) {
      existingEl.remove();
    }
    let fallbackBaseTf = "";
    if (!hasMaster) {
      const proto = existingEl || ORIGINAL_CELL_PROTOS[cid];
      if (proto) fallbackBaseTf = proto.getAttribute("transform") || "";
    }
    state.cellTransforms[cid] = {
      dx: 0, dy: 0, drot: 0, scale: 1.0, dflip: false,
      cx0: Number(ac.cx || 100), cy0: Number(ac.cy || 100), baseTf: fallbackBaseTf,
      isCustom: true, sourceId: cid, layer: ac.layer || getCellLayerDefault(),
      stem: ac.stem || "", baseTargetW: Number(ac.target_w || 16),
      baseRotateDeg: Number(ac.rotate_deg || 0), baseFlipX: !!ac.flip_x,
      strokePt: Number(ac.stroke_pt || 0.90)
    };
    if (cid.startsWith("custom_cell_")) {
      const seqN = parseInt(cid.slice("custom_cell_".length), 10);
      if (!isNaN(seqN) && seqN >= state.customCellSeq) state.customCellSeq = seqN + 1;
    }
  });

  if (ov.tumour_nest_offset) {
    state.tumourNest.dx = Number(ov.tumour_nest_offset.dx || 0);
    state.tumourNest.dy = Number(ov.tumour_nest_offset.dy || 0);
    state.tumourNest.scale = Number(ov.tumour_nest_offset.scale || 1.0);
  }
  Object.values(state.tumourCells).forEach(tc => { tc.dx = 0; tc.dy = 0; tc.drot = 0; tc.scale = 1.0; tc.flip_x = false; tc.deleted = false; });
  Object.entries(ov.tumour_cells || {}).forEach(([tid, patch]) => {
    if (state.tumourCells[tid]) Object.assign(state.tumourCells[tid], patch);
  });

  Object.entries(ov.labels || {}).forEach(([lid, patch]) => {
    if (!state.labelOffsets[lid] || !state.labelMeta[lid]) return;
    const lo = state.labelOffsets[lid], lm = state.labelMeta[lid];
    if ("x" in patch) lo.dx = Number(patch.x) - lo.origX;
    if ("y" in patch) lo.dy = Number(patch.y) - lo.origY;
    if ("deleted" in patch) lm.deleted = !!patch.deleted;
    if ("lines" in patch) {
      lm.edited = true;
      lm.lines = patch.lines;
      if ("font_size" in patch) lm.fontSize = Number(patch.font_size);
      if ("fill" in patch) lm.fill = patch.fill;
      if ("anchor" in patch) lm.anchor = patch.anchor;
      if ("bold" in patch) lm.bold = !!patch.bold;
      if ("italic" in patch) lm.italic = !!patch.italic;
    }
  });
  (ov.custom_labels || []).forEach(cl => {
    if (!cl || !cl.id) return;
    state.labelOffsets[cl.id] = { dx: 0, dy: 0, origX: Number(cl.x), origY: Number(cl.y), tspansOrigX: [] };
    state.labelMeta[cl.id] = {
      origX: Number(cl.x), origY: Number(cl.y), origFontSize: Number(cl.font_size || 6),
      origFill: cl.fill || "#3B4754", origAnchor: cl.anchor || "middle",
      origBold: !!cl.bold, origItalic: !!cl.italic,
      edited: true, deleted: false, isCustom: true,
      lines: cl.lines || [""], fontSize: Number(cl.font_size || 6),
      fill: cl.fill || "#3B4754", anchor: cl.anchor || "middle", bold: !!cl.bold, italic: !!cl.italic
    };
  });

  if (Array.isArray(ov.annotations)) {
    state.annotations = deepClone(ov.annotations);
    ensureAnnotUids(state.annotations);
    state.annotSeq = state.annotations.reduce((mx, a) => Math.max(mx, Number(a.num || 0)), 0) + 1;
  }
  for (const k of ["trunk_cubic_segments", "upper_hev_cubic_segments", "lower_tumour_cubic_segments", "vessel_widths", "capillary_trees", "arrows", "leaders", "washes", "show_bottom_funnel", "b_follicle_config"]) {
    if (k in ov) state.cfg[k] = deepClone(ov[k]);
  }
  if (ov.layer_overrides) state.layerOverrides = deepClone(ov.layer_overrides);
  if (ov.z_order) state.zOrder = deepClone(ov.z_order);

  syncDynamicObjectsDom();
  Object.keys(state.cellTransforms).forEach(applyCellTransform);
  applyTumourNestTransform();
  Object.keys(state.tumourCells).forEach(applyTumourCellTransform);
  syncAllLabelsDom();
  restoreDomLayersAndOrder(state.layerOverrides, state.zOrder);
  if (hasRouteAVessel()) redrawVessels(false);
  if (hasCapillaryTrees()) rebuildCapillarySvg();
  rebuildArrowsSvg();
  rebuildLeadersSvg();
  syncWashesDom();
  rebuildAnnotationsSvg();
  renderAnnotationsSidebar();
  rebuildHandles();
  renderLayerTree();
  updateSidebar();
  toast(msg);
}

async function saveFixedFile(opts = {}) {
  const publishHandoff = Boolean(opts && opts.publishHandoff);
  const copyCmd = Boolean(opts && opts.copyCmd);
  const jsonText = buildOverridesJson();
  if (IS_NATIVE) {
    if (rebuildInFlight) { toast("正在重渲染，请稍候再保存", 2400); return; }
    if (!confirmOverwriteIfConflict()) return;
    clearTimeout(draftTimer);
    nativeWriteInFlight++;
    try { await autosaveInFlight; } catch {}
    // A pending autosave may have discovered an external change while we waited.
    if (!confirmOverwriteIfConflict()) { nativeWriteInFlight--; return; }
    const seqBefore = revisionSeq;
    try {
      const api = await getNativeApi();
      const data = await api.commit_save(
        BOOT.projectId || "",
        currentFixedFile,
        jsonText,
        getCompactQaJson(),
        currentRevision || null,
        publishHandoff
      );
      if (data && data.reason === "external_conflict") {
        handleExternalConflict(data, "保存未完成");
        return;
      }
      if (!data || !data.ok) throw new Error((data && data.error) || "保存失败");
      currentFixedFile = data.filename || currentFixedFile;
      if (revisionSeq === seqBefore) applyNativeSyncMeta(data);
      externalConflict = false;
      markDirty(false);
      if (publishHandoff) {
        handoffDirty = false;
        if (data.saved_at) lastHandoffSavedAt = String(data.saved_at);
        if (data.revision) lastHandoffRev = String(data.revision);
      } else {
        handoffDirty = true;
      }
      clearDraft();
      updateFileChip();
      refreshLiveVersionsList();
      updateAgentSyncUi();
      const sd = document.getElementById("statusDraft");
      if (publishHandoff) {
        let copiedMsg = "";
        if (copyCmd && api.copy_handoff_command) {
          try {
            const cRes = await api.copy_handoff_command(BOOT.projectId || "");
            if (cRes && cRes.copied) copiedMsg = "（读取指令已复制）";
          } catch {}
        }
        if (sd) sd.textContent = `已交接给 Agent · ${currentFixedFile}`;
        toast(`已保存并交接给 Agent${copiedMsg}`, 2600);
      } else {
        if (sd) sd.textContent = `已本地保存 ${currentFixedFile}（未交接）`;
        toast(`已保存至 ${currentFixedFile}（点击纸飞机图标交接给 Agent）`, 2300);
      }
    } catch (err) {
      toast("保存失败: " + err.message, 3200);
    } finally {
      nativeWriteInFlight--;
    }
    return;
  }
  if (IS_LIVE) {
    try {
      const resp = await fetch(`${API_BASE}/api/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: currentFixedFile, content: jsonText })
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || "保存失败");
      currentFixedFile = data.filename || currentFixedFile;
      markDirty(false);
      clearDraft();
      updateFileChip();
      refreshLiveVersionsList();
      toast(`已覆盖保存至 ${currentFixedFile}`);
    } catch (err) {
      toast("保存失败: " + err.message, 3200);
    }
    return;
  }

  // Offline mode: prefer File System Access API for true single-file overwrite
  if (typeof window.showSaveFilePicker === "function") {
    try {
      if (!offlineFileHandle) {
        offlineFileHandle = await window.showSaveFilePicker({
          suggestedName: currentFixedFile,
          types: [{ description: "JSON Overrides", accept: { "application/json": [".json"] } }]
        });
      }
      const writable = await offlineFileHandle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      markDirty(false);
      clearDraft();
      updateFileChip();
      toast(`已直接覆盖保存：${offlineFileHandle.name}`);
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
      // fall through to legacy download
    }
  }
  downloadBlob(jsonText, currentFixedFile, "application/json");
  markDirty(false);
  clearDraft();
  toast(`已下载 ${currentFixedFile}`);
}

async function saveAsNewFile() {
  const jsonText = buildOverridesJson();
  if (HAS_BACKEND) {
    // Open Save As modal with smart next filename suggestion
    const nextName = suggestNextVersionName(currentFixedFile);
    document.getElementById("inpSaveAsName").value = nextName;
    document.getElementById("inpSaveAsSwitch").checked = false;
    openModal("modalSaveAs");
    return;
  }

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const newHandle = await window.showSaveFilePicker({
        suggestedName: suggestNextVersionName(offlineFileHandle?.name || currentFixedFile),
        types: [{ description: "JSON Overrides", accept: { "application/json": [".json"] } }]
      });
      const writable = await newHandle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      offlineFileHandle = newHandle;
      markDirty(false);
      clearDraft();
      updateFileChip();
      toast(`已另存为并绑定：${newHandle.name}`);
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  const fname = prompt("输入另存为快照文件名：", suggestNextVersionName(currentFixedFile));
  if (!fname) return;
  downloadBlob(jsonText, fname.endsWith(".json") ? fname : fname + ".json", "application/json");
  toast("已另存为 " + fname);
}

function suggestNextVersionName(baseName) {
  const m = String(baseName || "").match(/^(.*?)_r(\d+)\.json$/i);
  if (m) return `${m[1]}_r${parseInt(m[2], 10) + 1}.json`;
  const stem = String(baseName || "layout_overrides.json").replace(/\.json$/i, "");
  const d = new Date();
  const stamp = `${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  return `${stem}_${stamp}.json`;
}

async function refreshLiveVersionsList() {
  if (!HAS_BACKEND) return;
  const host = document.getElementById("liveVersionsList");
  if (!host) return;
  try {
    let data;
    if (IS_NATIVE) {
      const api = await getNativeApi();
      data = await api.list_versions(BOOT.projectId || "");
    } else {
      const resp = await fetch(`${API_BASE}/api/versions`);
      data = await resp.json();
    }
    host.innerHTML = "";
    const files = (data && data.files) || [];
    if (!files.length) {
      host.innerHTML = `<div class="hint" style="padding:4px 8px;">暂无历史快照</div>`;
    } else {
      files.forEach(f => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dropdown-item";
        const isCur = f.name === currentFixedFile;
        btn.innerHTML = `<span style="overflow:hidden; text-overflow:ellipsis;">${isCur ? "* " : ""}${escapeHtml(f.name)}</span><span class="mono">${(f.size / 1024).toFixed(1)}K</span>`;
        btn.addEventListener("click", async () => {
          closeAllDropdowns();
          let d2;
          if (IS_NATIVE) {
            const api = await getNativeApi();
            d2 = await api.load_version(BOOT.projectId || "", f.name);
          } else {
            const r2 = await fetch(`${API_BASE}/api/version?name=${encodeURIComponent(f.name)}`);
            d2 = await r2.json();
          }
          if (d2 && d2.ok && d2.data) {
            applyImportedOverrides(d2.data, `已载入历史版本: ${f.name}`);
          } else {
            toast("载入失败: " + ((d2 && d2.error) || "未知错误"));
          }
        });
        host.appendChild(btn);
      });
    }
    if (IS_NATIVE) {
      const api = await getNativeApi();
      const hRes = await api.list_history(BOOT.projectId || "");
      const hItems = (hRes && hRes.ok && Array.isArray(hRes.items)) ? hRes.items : [];
      if (hItems.length) {
        const sep = document.createElement("div");
        sep.className = "dropdown-sep";
        host.appendChild(sep);
        const hdr = document.createElement("div");
        hdr.className = "hint";
        hdr.style.cssText = "padding:4px 8px; font-weight:600;";
        hdr.textContent = "重渲染前历史（可回滚）";
        host.appendChild(hdr);
        hItems.forEach(item => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "dropdown-item";
          const fCnt = Array.isArray(item.files) ? item.files.length : 0;
          btn.innerHTML = `<span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(item.ts)}</span><span class="mono">${fCnt} 文件</span>`;
          btn.addEventListener("click", async () => {
            closeAllDropdowns();
            if (isDirty && !confirm("当前画布有未保存修改，确认回滚到该轮重渲染前状态？")) return;
            try {
              const r = await api.restore_history(BOOT.projectId || "", item.ts, currentFixedFile);
              if (!r || !r.ok) throw new Error((r && r.error) || "回滚失败");
              document.getElementById("svgHost").innerHTML = r.svg_inline;
              BASE_CFG = deepClone(r.cfg || {});
              initSceneFromDom(BASE_CFG, true);
              runScientificQa();
              markDirty(false);
              clearDraft();
              applyNativeSyncMeta(r);
              externalConflict = false;
              document.getElementById("externalUpdateBanner")?.classList.remove("show");
              toast(`已回滚至重渲染前历史 ${item.ts}`, 2800);
            } catch (err) {
              toast("回滚失败: " + err.message, 3200);
            }
          });
          host.appendChild(btn);
        });
      }
    }
  } catch {
    host.innerHTML = `<div class="hint" style="padding:4px 8px;">读取版本列表失败</div>`;
  }
}

async function refreshProjectSwitchList() {
  if (!IS_NATIVE) return;
  const host = document.getElementById("projectSwitchList");
  if (!host) return;
  try {
    const api = await getNativeApi();
    const res = await api.list_projects_compact();
    host.innerHTML = "";
    const items = (res && res.projects) || [];
    if (!items.length) {
      host.innerHTML = `<div class="hint" style="padding:4px 8px;">暂无其他已发现项目</div>`;
      return;
    }
    items.forEach(p => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dropdown-item";
      const isCur = p.id === BOOT.projectId;
      btn.innerHTML = `<span style="overflow:hidden; text-overflow:ellipsis;">${isCur ? "* " : ""}${escapeHtml(p.title)}</span><span class="mono">${escapeHtml(p.badge || "SVG")}</span>`;
      btn.addEventListener("click", async () => {
        closeAllDropdowns();
        if (isCur) return;
        if (isDirty && !confirm("当前画布有未保存修改，确认切换至其他机制图？")) return;
        await api.open_project(p.id);
      });
      host.appendChild(btn);
    });
  } catch {
    host.innerHTML = `<div class="hint" style="padding:4px 8px;">读取项目列表失败</div>`;
  }
}

async function liveSaveAndRebuild() {
  if (!HAS_BACKEND) return;
  if (rebuildInFlight) return;
  if (!confirmOverwriteIfConflict()) return;
  clearTimeout(draftTimer);
  const btn = document.getElementById("btnRebuild");
  const btnLbl = document.getElementById("btnRebuildLabel");
  btn.disabled = true;
  if (btnLbl) btnLbl.textContent = "重渲染中...";
  else btn.textContent = "重渲染中...";
  rebuildInFlight = true;
  try { await autosaveInFlight; } catch {}
  // A pending autosave may have discovered an external change while we waited.
  if (!confirmOverwriteIfConflict()) {
    rebuildInFlight = false;
    btn.disabled = false;
    if (btnLbl) btnLbl.textContent = "重渲染";
    else btn.textContent = "保存并重渲染";
    return;
  }
  const seqBefore = revisionSeq;
  try {
    const jsonText = buildOverridesJson();
    let data;
    if (IS_NATIVE) {
      const api = await getNativeApi();
      data = await api.rebuild_figure(
        BOOT.projectId || "",
        currentFixedFile,
        jsonText,
        getCompactQaJson(),
        currentRevision || null
      );
      if (data && data.reason === "external_conflict") {
        handleExternalConflict(data, "重渲染未开始");
        return;
      }
      if (!data || !data.ok) throw new Error((data && data.error) || "后端重建失败");
    } else {
      const resp = await fetch(`${API_BASE}/api/rebuild`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: currentFixedFile, content: jsonText })
      });
      data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || "后端重建失败");
    }
    // Hot-reload fresh SVG and BASE_CFG while preserving viewport pan/zoom
    document.getElementById("svgHost").innerHTML = data.svg_inline;
    BASE_CFG = deepClone(data.cfg || {});
    initSceneFromDom(BASE_CFG, true);
    runScientificQa();
    markDirty(false);
    handoffDirty = false;
    clearDraft();
    if (revisionSeq === seqBefore) applyNativeSyncMeta(data);
    externalConflict = false;
    updateAgentSyncUi();
    document.getElementById("externalUpdateBanner")?.classList.remove("show");
    refreshLiveVersionsList();
    toast(data.snapshot ? `已存档 ${data.snapshot}，画布已热刷新` : "保存并重贴 Route A 内皮完成，画布已热刷新！", 2800);
  } catch (err) {
    toast("重渲染失败: " + err.message, 4000);
  } finally {
    rebuildInFlight = false;
    btn.disabled = false;
    if (btnLbl) btnLbl.textContent = "重渲染";
    else btn.textContent = "保存并重渲染";
  }
}

function downloadBlob(content, filename, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function getCleanSvgString() {
  const clone = svg.cloneNode(true);
  ["tweaker_grid_overlay", "tweaker_handles_overlay", "tweaker_annotations_overlay", "tweaker_guides_overlay", "tweaker_marquee_overlay", "tweaker_ruler_overlay", "tweaker_qa_overlay"].forEach(id => {
    clone.querySelector("#" + id)?.remove();
  });
  clone.querySelectorAll(".tweaker-hit").forEach(n => n.remove());
  clone.querySelectorAll('[style*="display: none"], [style*="display:none"]').forEach(n => n.remove());
  clone.querySelectorAll(".selected-target, .multi-selected-target, .qa-highlight, .locked-layer").forEach(n => {
    n.classList.remove("selected-target", "multi-selected-target", "qa-highlight", "locked-layer");
  });
  clone.setAttribute("width", `${CANVAS_W}pt`);
  clone.setAttribute("height", `${CANVAS_H}pt`);
  clone.removeAttribute("style");
  return '<?xml version="1.0" encoding="utf-8"?>\n' + new XMLSerializer().serializeToString(clone);
}

function exportHighResPng(scaleMult, bgColor, opts = {}) {
  const cleanSvg = getCleanSvgString();
  const pxW = Math.round(CANVAS_W * 1.333333 * scaleMult);
  const pxH = Math.round(CANVAS_H * 1.333333 * scaleMult);
  const blob = new Blob([cleanSvg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext("2d");
    if (bgColor && bgColor !== "transparent") {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, pxW, pxH);
    }
    ctx.drawImage(img, 0, 0, pxW, pxH);
    URL.revokeObjectURL(url);
    if (IS_NATIVE) {
      const dataUrl = canvas.toDataURL("image/png");
      if (opts && opts.quickPreview) {
        getNativeApi().then(api => api.export_preview(BOOT.projectId || "", dataUrl, scaleMult)).then(res => {
          if (res && res.ok) {
            toast(`已生成 ${scaleMult}x 预览图 ${res.filename}${res.copied ? "（路径已复制并记入交接单）" : "（已记入交接单）"}`, 3200);
          } else {
            toast("预览图导出失败: " + ((res && res.error) || "未知错误"), 3200);
          }
        }).catch(err => toast("预览图导出失败: " + err.message, 3200));
        return;
      }
      getNativeApi().then(api => api.export_png_dialog(`${BOOT.figId || "figure"}_${scaleMult}x.png`, dataUrl)).then(res => {
        if (res && res.ok) toast(`已保存 ${pxW}×${pxH} px PNG 至 ${res.filename}`);
        else if (res && !res.cancelled) toast("导出 PNG 失败: " + (res.error || "未知错误"));
      }).catch(err => toast("导出 PNG 失败: " + err.message));
      return;
    }
    canvas.toBlob(pngBlob => {
      if (pngBlob) {
        downloadBlob(pngBlob, `${BOOT.figId || "figure"}_${scaleMult}x.png`, "image/png");
        toast(`已导出 ${pxW}×${pxH} px (${scaleMult}x) PNG`);
      }
    }, "image/png");
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast("PNG 渲染失败");
  };
  img.src = url;
}

/* --- module: 11_scene_events.js --- */
// =========================================================================
// 12. Tool Modes, Compare Mode, Modals & Tabs
// =========================================================================
function setTool(t) {
  currentTool = t;
  const vp = document.getElementById("viewport");
  vp.classList.toggle("pan-mode", t === "pan" || spaceHeld);
  vp.classList.toggle("annot-mode", t === "annot");
  vp.classList.toggle("ruler-mode", t === "ruler");
  document.getElementById("toolSelect").classList.toggle("active", t === "select");
  document.getElementById("toolPan").classList.toggle("active", t === "pan");
  document.getElementById("toolRuler").classList.toggle("active", t === "ruler");
  document.getElementById("toolAnnot").classList.toggle("active", t === "annot");
  if (t !== "ruler" && rulerOverlay) {
    rulerOverlay.innerHTML = "";
    document.getElementById("statusRuler")?.classList.add("hidden");
  }
}

function cycleCompareMode() {
  compareMode = (compareMode + 1) % 3;
  const host = document.getElementById("compareBaselineHost");
  const pill = document.getElementById("comparePill");
  const btn = document.getElementById("btnCompareMode");
  host.classList.remove("show-solid", "show-ghost");
  if (compareMode === 0) {
    pill.classList.remove("show");
    btn.classList.remove("active");
    btn.textContent = "对比";
  } else if (compareMode === 1) {
    host.classList.add("show-solid");
    pill.textContent = "原版基准态（按 \\ 切换残影/返回）";
    pill.classList.add("show");
    btn.classList.add("active");
    btn.textContent = "原版";
  } else {
    host.classList.add("show-ghost");
    pill.textContent = "半透明残影叠加对比（按 \\ 返回当前）";
    pill.classList.add("show");
    btn.classList.add("active");
    btn.textContent = "残影";
  }
}

function switchRightTab(tabName) {
  document.querySelectorAll("[data-right-tab]").forEach(b => b.classList.toggle("active", b.dataset.rightTab === tabName));
  document.getElementById("rightTabProps").classList.toggle("active", tabName === "props");
  document.getElementById("rightTabLayers").classList.toggle("active", tabName === "layers");
  document.getElementById("rightTabQa").classList.toggle("active", tabName === "qa");
  if (tabName === "layers") renderLayerTree();
}

function openModal(id) { document.getElementById(id)?.classList.add("open"); }
function closeModal(id) {
  document.getElementById(id)?.classList.remove("open");
  if (id === "modalSaveAs") pendingReloadAfterSaveAs = false;
}
function closeAllDropdowns() { document.querySelectorAll(".dropdown-menu.open").forEach(m => m.classList.remove("open")); }

// =========================================================================
// 13. Scene Initialization (Reusable across cold boot & live hot-reload!)
// =========================================================================
function initSceneFromDom(baseCfg, preserveView = false) {
  svg = document.getElementById("sceneSvg") || document.querySelector("#svgHost svg");
  if (!svg) return;
  if (!svg.id) svg.id = "sceneSvg";

  // Capture clean baseline SVG for before/after compare
  baselineSvgMarkup = svg.outerHTML;
  const cmpHost = document.getElementById("compareBaselineHost");
  if (cmpHost) {
    cmpHost.innerHTML = baselineSvgMarkup;
    const cmpSvg = cmpHost.querySelector("svg");
    if (cmpSvg) cmpSvg.removeAttribute("id");
  }

  const vb = (svg.getAttribute("viewBox") || "0 0 600 320").trim().split(/[\s,]+/).map(Number);
  CANVAS_W = vb[2] || 600;
  CANVAS_H = vb[3] || 320;

  // Discover all top-level SVG layer groups dynamically
  ALL_LAYERS = Array.from(svg.children)
    .filter(el => el.tagName.toLowerCase() === "g" && el.getAttribute("id") && !el.getAttribute("id").startsWith("tweaker_"))
    .map(el => el.getAttribute("id"));

  INITIAL_LAYER_SNAPSHOT = {};
  INITIAL_LABEL_HTML = {};
  ORIGINAL_CELL_PROTOS = {};
  ORIGINAL_TUMOUR_PROTOS = {};

  state.cfg = deepClone(baseCfg || {});
  state.cellTransforms = {};
  state.tumourCells = {};
  state.labelOffsets = {};
  state.labelMeta = {};
  state.rtOffset = { dx: 0, dy: 0, baseTf: "" };
  state.selectedId = null;
  state.selectedKind = null;
  state.selectedMeta = null;
  state.selectedIds = new Set();
  state.vesselDimToastShown = false;
  state.undoStack = [];
  state.redoStack = [];
  activeEditKey = null;

  const maxSeq = (items, prefix) => {
    let m = 0;
    (items || []).forEach(it => {
      const id = typeof it === "string" ? it : (it && it.id) || "";
      if (id.startsWith(prefix)) {
        const n = parseInt(id.slice(prefix.length), 10);
        if (!isNaN(n) && n > m) m = n;
      }
    });
    return m + 1;
  };
  state.customCapSeq = maxSeq(state.cfg.capillary_trees?.custom_cap || [], "custom_br_");
  state.customArrowSeq = maxSeq(state.cfg.arrows || [], "custom_arr_");
  state.customLabelSeq = maxSeq(state.cfg.custom_labels || [], "custom_lbl_");
  state.customCellSeq = maxSeq(state.cfg.added_cells || [], "custom_cell_");
  state.customTumourSeq = maxSeq(state.cfg.added_tumour_cells || [], "custom_tumour_");
  state.annotSeq = (state.cfg.annotations || []).reduce((mx, a) => Math.max(mx, Number(a.num || 0)), 0) + 1;

  state.addedCells = deepClone(state.cfg.added_cells || []);
  state.deletedCells = deepClone(state.cfg.deleted_cells || []);
  state.layerOverrides = deepClone(state.cfg.layer_overrides || {});
  state.zOrder = deepClone(state.cfg.z_order || {});
  state.annotations = deepClone(state.cfg.annotations || []);
  ensureAnnotUids(state.annotations);

  const tc = state.cfg.tumour_center || [CANVAS_W * 0.65, CANVAS_H * 0.62];
  state.tumourNest = {
    dx: Number(state.cfg.tumour_nest_offset?.dx || 0),
    dy: Number(state.cfg.tumour_nest_offset?.dy || 0),
    scale: Number(state.cfg.tumour_nest_offset?.scale || 1.0),
    cx0: Number(tc[0]),
    cy0: Number(tc[1])
  };

  // Discover all draggable cell groups dynamically: prefer explicit data-wb-kind, fall back to legacy heuristics
  const addedCellIdSet = new Set(state.addedCells.map(c => c.id));
  const cfgCellMap = Object.fromEntries((state.cfg.cells || []).concat(state.cfg.added_cells || []).map(c => [c.id, c]));

  ALL_LAYERS.forEach(lname => {
    const layerEl = document.getElementById(lname);
    if (!layerEl) return;
    const isCellLayer = /cell|anatomy|icon/i.test(lname);
    Array.from(layerEl.children).forEach(g => {
      if (g.tagName.toLowerCase() !== "g") return;
      const gid = g.getAttribute("id");
      if (!gid || gid === "tumour_voronoi_nest" || gid === "rt_trefoil_group") return;
      const wbKind = (g.dataset.wbKind || "").trim().toLowerCase();
      if (wbKind && wbKind !== "cell") return;
      const hasCellMeta = Boolean(wbKind === "cell" || g.dataset.stem || g.dataset.cell || cfgCellMap[gid] || isCellLayer);
      if (!hasCellMeta) return;
      const baseTf = g.getAttribute("transform") || "";
      let cx0, cy0;
      if (cfgCellMap[gid]) {
        cx0 = Number(cfgCellMap[gid].cx); cy0 = Number(cfgCellMap[gid].cy);
      } else {
        const rb = getSvgBBoxInRoot(g);
        if (rb && rb.width > 0.1) {
          cx0 = rb.cx; cy0 = rb.cy;
        } else if (g.dataset.cx !== undefined && g.dataset.cy !== undefined) {
          cx0 = parseFloat(g.dataset.cx); cy0 = parseFloat(g.dataset.cy);
        } else {
          const m = baseTf.match(/translate\(([-\d.]+)[,\s]+([-\d.]+)\)/);
          if (m) { cx0 = parseFloat(m[1]); cy0 = parseFloat(m[2]); }
          else { const bb = g.getBBox(); cx0 = bb.x + bb.width * 0.5; cy0 = bb.y + bb.height * 0.5; }
        }
      }
      const cInfo = cfgCellMap[gid] || {};
      state.cellTransforms[gid] = {
        dx: 0, dy: 0, drot: 0, scale: 1.0, dflip: false, cx0, cy0, baseTf,
        isCustom: addedCellIdSet.has(gid) || gid.startsWith("custom_cell_"),
        sourceId: gid, layer: lname,
        stem: g.dataset.stem || g.dataset.cell || cInfo.stem || "",
        baseTargetW: parseFloat(g.dataset.targetW || cInfo.target_w || "12.0"),
        baseRotateDeg: parseFloat(g.dataset.rotateDeg || cInfo.rotate_deg || "0"),
        baseFlipX: (g.dataset.flipX === "1") || !!cInfo.flip_x,
        strokePt: parseFloat(g.dataset.strokePt || cInfo.stroke_pt || "0.90")
      };
      ORIGINAL_CELL_PROTOS[gid] = g.cloneNode(true);
      bindCellDomInteractions(g, gid);
    });
  });

  // Optional Tumour Voronoi Nest
  const tumNest = document.getElementById("tumour_voronoi_nest");
  if (tumNest) {
    Array.from(tumNest.children).forEach(g => {
      const gid = g.getAttribute("id");
      if (!gid) return;
      const bb = g.getBBox();
      const cx0 = parseFloat(g.dataset.cx || (bb.x + bb.width * 0.5));
      const cy0 = parseFloat(g.dataset.cy || (bb.y + bb.height * 0.5));
      state.tumourCells[gid] = { dx: 0, dy: 0, drot: 0, scale: 1.0, flip_x: false, deleted: false, isCustom: false, sourceId: gid, cx0, cy0 };
      ORIGINAL_TUMOUR_PROTOS[gid] = g.cloneNode(true);
      bindTumourCellDomInteractions(g, gid);
    });
  }

  // Labels across label layers or all top-level text (respect explicit data-wb-kind when present)
  svg.querySelectorAll("text[id]").forEach(t => {
    const tid = t.getAttribute("id");
    if (!tid || t.closest("#tweaker_grid_overlay, #tweaker_annotations_overlay, #rt_trefoil_group")) return;
    const wbKind = (t.dataset.wbKind || "").trim().toLowerCase();
    if (wbKind && wbKind !== "label") return;
    INITIAL_LABEL_HTML[tid] = t.innerHTML;
    const origX = parseFloat(t.getAttribute("x") || "0");
    const origY = parseFloat(t.getAttribute("y") || "0");
    const tspansOrigX = Array.from(t.querySelectorAll("tspan")).map(sp => sp.hasAttribute("x") ? parseFloat(sp.getAttribute("x")) : null);
    const directTspans = Array.from(t.children).filter(n => n.tagName.toLowerCase() === "tspan");
    const lines = directTspans.length ? directTspans.map(sp => sp.textContent) : [t.textContent];
    const origFontSize = parseFloat(t.getAttribute("font-size") || "5.8");
    const origFill = normalizeHexColor(t.getAttribute("fill") || "#3B4754");
    const origAnchor = t.getAttribute("text-anchor") || "middle";
    const origBold = directTspans.length ? directTspans.every(sp => sp.getAttribute("font-weight") === "bold") : (t.getAttribute("font-weight") === "bold");
    const origItalic = directTspans.length ? directTspans.every(sp => sp.getAttribute("font-style") === "italic") : (t.getAttribute("font-style") === "italic");
    state.labelOffsets[tid] = { dx: 0, dy: 0, origX, origY, tspansOrigX };
    state.labelMeta[tid] = {
      origX, origY, origFontSize, origFill, origAnchor, origBold, origItalic,
      edited: false, deleted: false, isCustom: false,
      lines, fontSize: origFontSize, fill: origFill, anchor: origAnchor, bold: origBold, italic: origItalic
    };
    bindLabelInteractions(t, tid);
  });

  // Optional RT Icon
  const rtGrp = document.getElementById("rt_trefoil_group");
  if (rtGrp) {
    state.rtOffset.baseTf = rtGrp.getAttribute("transform") || "";
    rtGrp.classList.add("draggable");
    rtGrp.addEventListener("pointerdown", evt => startObjectDrag(evt, "rt_trefoil_group", "rt"));
  }

  // Optional Route A Vessel click bindings
  ["vessel_outer_wall_fill", "vessel_lumen_fill", "vessel_left_intact_sleeve"].forEach(vid => {
    const vel = document.getElementById(vid);
    if (vel) {
      vel.style.cursor = "pointer";
      vel.addEventListener("pointerdown", evt => {
        if (currentTool !== "select" || spaceHeld) return;
        evt.stopPropagation();
        selectSingle("routeA_y_vessel", "vessel");
      });
    }
  });

  ALL_LAYERS.forEach(lid => {
    const le = document.getElementById(lid);
    if (le) INITIAL_LAYER_SNAPSHOT[lid] = Array.from(le.children).map(c => c.getAttribute("id")).filter(Boolean);
  });

  // Feature-gated UI elements
  document.getElementById("btnAddBaseCap").classList.toggle("hidden", !hasCapillaryTrees());
  document.getElementById("btnAddInvadeCap").classList.toggle("hidden", !hasCapillaryTrees());
  const hasVesselFeature = hasRouteAVessel() || hasCapillaryTrees();
  document.getElementById("btnHandles").classList.toggle("hidden", !hasVesselFeature);
  document.getElementById("btnTopVesselHandles")?.classList.toggle("hidden", !hasVesselFeature);
  document.getElementById("btnHandles")?.classList.toggle("active", state.showHandles);
  document.getElementById("btnTopVesselHandles")?.classList.toggle("active", state.showHandles);
  const showSpecial = hasTumourNest() || ("show_bottom_funnel" in state.cfg);
  document.getElementById("specialGroupBox").classList.toggle("hidden", !showSpecial);
  document.getElementById("btnTumourNest").classList.toggle("hidden", !hasTumourNest());
  const funnelRow = document.getElementById("bottomFunnelRow");
  if ("show_bottom_funnel" in state.cfg) {
    funnelRow.classList.remove("hidden");
    document.getElementById("inpShowBottomFunnel").checked = !!state.cfg.show_bottom_funnel;
  } else {
    funnelRow.classList.add("hidden");
  }

  populateLayerSelects();
  buildDynamicWashesUi();
  if (hasCapillaryTrees()) rebuildCapillarySvg();
  rebuildArrowsSvg();
  buildOverlays();
  renderLayerTree();
  updateSidebar();
  updateStatusSel();

  if (!preserveView) {
    fitToViewport();
  } else {
    applyViewportTransform();
  }
}

// =========================================================================
// 14. Pointer Events (Pan, Marquee, Drag + Smart Snap, Ruler, Drop Cell)
// =========================================================================
function initGlobalEvents() {
  const vp = document.getElementById("viewport");

  // Wheel zoom around cursor
  vp.addEventListener("wheel", evt => {
    evt.preventDefault();
    const factor = evt.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAtClientPoint(panState.zoom * factor, evt.clientX, evt.clientY);
  }, { passive: false });

  // Drag & drop from Cell Library Drawer
  vp.addEventListener("dragover", evt => { evt.preventDefault(); evt.dataTransfer.dropEffect = "copy"; });
  vp.addEventListener("drop", evt => {
    evt.preventDefault();
    const raw = evt.dataTransfer.getData("text/plain") || "";
    if (!raw.startsWith("biofig-cell:")) return;
    const stem = raw.slice("biofig-cell:".length);
    const pt = clientToSvgPt(evt.clientX, evt.clientY);
    insertCellFromLibrary(stem, Math.max(8, Math.min(CANVAS_W - 8, pt.x)), Math.max(8, Math.min(CANVAS_H - 8, pt.y)));
  });

  // Viewport pointerdown (Pan / Marquee / Annot / Ruler)
  vp.addEventListener("pointerdown", evt => {
    closeAllDropdowns();
    if (evt.button === 1 || currentTool === "pan" || spaceHeld) {
      evt.preventDefault();
      vp.classList.add("panning");
      activeDrag = { kind: "pan", startClientX: evt.clientX, startClientY: evt.clientY, origPanX: panState.x, origPanY: panState.y };
      return;
    }
    if (evt.button !== 0) return;
    const p = clientToSvgPt(evt.clientX, evt.clientY);
    if (currentTool === "annot") {
      evt.preventDefault();
      addAnnotationAt(p.x, p.y, "");
      return;
    }
    if (currentTool === "ruler") {
      evt.preventDefault();
      activeDrag = { kind: "ruler", x0: p.x, y0: p.y };
      return;
    }
    // Empty canvas click/drag -> Marquee box select
    if (currentTool === "select") {
      evt.preventDefault();
      activeDrag = { kind: "marquee", x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    }
  });

  // Coalesced requestAnimationFrame pointermove handler for smooth 60fps dragging
  let pendingMoveEvt = null;
  let moveRafId = 0;

  function flushPointerMove(evt) {
    if (!evt) return;
    if (svg) {
      const sp = clientToSvgPt(evt.clientX, evt.clientY);
      const sc = document.getElementById("statusCoords");
      if (sc) sc.textContent = `X: ${sp.x.toFixed(1)} , Y: ${sp.y.toFixed(1)} pt`;
    }
    if (!activeDrag) return;

    if (activeDrag.kind === "pan") {
      panState.x = activeDrag.origPanX + (evt.clientX - activeDrag.startClientX);
      panState.y = activeDrag.origPanY + (evt.clientY - activeDrag.startClientY);
      applyViewportTransform();
      return;
    }

    const pt = clientToSvgPt(evt.clientX, evt.clientY);

    if (activeDrag.kind === "marquee") {
      activeDrag.x1 = pt.x; activeDrag.y1 = pt.y;
      if (marqueeOverlay) {
        const rx = Math.min(activeDrag.x0, pt.x), ry = Math.min(activeDrag.y0, pt.y);
        const rw = Math.abs(pt.x - activeDrag.x0), rh = Math.abs(pt.y - activeDrag.y0);
        marqueeOverlay.innerHTML = `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="rgba(37,99,235,0.10)" stroke="#2563EB" stroke-width="0.9" stroke-dasharray="3,2"/>`;
      }
      return;
    }

    if (activeDrag.kind === "ruler") {
      const dx = pt.x - activeDrag.x0, dy = pt.y - activeDrag.y0;
      const dist = Math.hypot(dx, dy);
      const ang = (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1);
      if (rulerOverlay) {
        const mx = (activeDrag.x0 + pt.x) * 0.5, my = (activeDrag.y0 + pt.y) * 0.5;
        rulerOverlay.innerHTML = `
          <line x1="${activeDrag.x0.toFixed(1)}" y1="${activeDrag.y0.toFixed(1)}" x2="${pt.x.toFixed(1)}" y2="${pt.y.toFixed(1)}" stroke="#2563EB" stroke-width="1.0" stroke-dasharray="3,2"/>
          <circle cx="${activeDrag.x0.toFixed(1)}" cy="${activeDrag.y0.toFixed(1)}" r="2.2" fill="#2563EB"/>
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.2" fill="#2563EB"/>
          <rect x="${(mx - 22).toFixed(1)}" y="${(my - 11).toFixed(1)}" width="44" height="10" rx="2.5" fill="#1E293B" fill-opacity="0.88"/>
          <text x="${mx.toFixed(1)}" y="${(my - 4).toFixed(1)}" text-anchor="middle" font-size="6.2" font-weight="700" fill="#FFFFFF">${dist.toFixed(1)} pt</text>
        `;
      }
      const sr = document.getElementById("statusRuler");
      if (sr) {
        sr.classList.remove("hidden");
        sr.textContent = `标尺: ${dist.toFixed(1)} pt (Δx=${dx.toFixed(1)}, Δy=${dy.toFixed(1)}, ${ang}° | ≈ ${(dist / 28).toFixed(2)}× 巨噬细胞)`;
      }
      return;
    }

    if (activeDrag.dragSnapshotPending && activeDrag.startPt) {
      if (Math.hypot(pt.x - activeDrag.startPt.x, pt.y - activeDrag.startPt.y) < 0.25) return;
      snapshotUndo();
      activeDrag.dragSnapshotPending = false;
    }

    if (activeDrag.kind === "multi") {
      const dx = pt.x - activeDrag.startPt.x;
      const dy = pt.y - activeDrag.startPt.y;
      activeDrag.items.forEach(it => {
        if (it.kind === "cell") { state.cellTransforms[it.id].dx = it.origDx + dx; state.cellTransforms[it.id].dy = it.origDy + dy; applyCellTransform(it.id); }
        else if (it.kind === "tumour_cell") { state.tumourCells[it.id].dx = it.origDx + dx; state.tumourCells[it.id].dy = it.origDy + dy; applyTumourCellTransform(it.id); }
        else if (it.kind === "label") { state.labelOffsets[it.id].dx = it.origDx + dx; state.labelOffsets[it.id].dy = it.origDy + dy; applyLabelOffset(it.id); }
        else if (it.kind === "rt") { state.rtOffset.dx = it.origDx + dx; state.rtOffset.dy = it.origDy + dy; applyRtOffset(); }
      });
      return;
    }

    if (activeDrag.kind === "cell") {
      const tr = state.cellTransforms[activeDrag.id];
      const rawCx = tr.cx0 + activeDrag.origDx + (pt.x - activeDrag.startPt.x);
      const rawCy = tr.cy0 + activeDrag.origDy + (pt.y - activeDrag.startPt.y);
      const sn = computeSmartSnap(activeDrag.id, rawCx, rawCy);
      tr.dx = sn.cx - tr.cx0;
      tr.dy = sn.cy - tr.cy0;
      applyCellTransform(activeDrag.id);
      updateSidebarCoordsOnly();
    } else if (activeDrag.kind === "tumour_cell") {
      const tc = state.tumourCells[activeDrag.id];
      tc.dx = activeDrag.origDx + (pt.x - activeDrag.startPt.x);
      tc.dy = activeDrag.origDy + (pt.y - activeDrag.startPt.y);
      applyTumourCellTransform(activeDrag.id);
      updateSidebarCoordsOnly();
    } else if (activeDrag.kind === "tumour_nest") {
      state.tumourNest.dx = activeDrag.origDx + (pt.x - activeDrag.startPt.x);
      state.tumourNest.dy = activeDrag.origDy + (pt.y - activeDrag.startPt.y);
      applyTumourNestTransform();
      updateSidebarCoordsOnly();
    } else if (activeDrag.kind === "label") {
      const lo = state.labelOffsets[activeDrag.id];
      const rawX = lo.origX + activeDrag.origDx + (pt.x - activeDrag.startPt.x);
      const rawY = lo.origY + activeDrag.origDy + (pt.y - activeDrag.startPt.y);
      const sn = computeSmartSnap(activeDrag.id, rawX, rawY);
      lo.dx = sn.cx - lo.origX;
      lo.dy = sn.cy - lo.origY;
      applyLabelOffset(activeDrag.id);
      updateSidebarCoordsOnly();
    } else if (activeDrag.kind === "rt") {
      state.rtOffset.dx = activeDrag.origDx + (pt.x - activeDrag.startPt.x);
      state.rtOffset.dy = activeDrag.origDy + (pt.y - activeDrag.startPt.y);
      applyRtOffset();
      updateSidebarCoordsOnly();
    } else if (activeDrag.kind === "annot") {
      const a = state.annotations.find(x => x.id === activeDrag.id);
      if (a) {
        a.x = Number(Math.max(4, Math.min(CANVAS_W - 4, activeDrag.origX + (pt.x - activeDrag.startPt.x))).toFixed(1));
        a.y = Number(Math.max(4, Math.min(CANVAS_H - 4, activeDrag.origY + (pt.y - activeDrag.startPt.y))).toFixed(1));
        rebuildAnnotationsSvg();
      }
    } else if (activeDrag.kind === "cubic") {
      const { key, sIdx, pIdx } = activeDrag.meta;
      const segs = state.cfg[key];
      const nx = Number(pt.x.toFixed(2)), ny = Number(pt.y.toFixed(2));
      const old = segs[sIdx][pIdx];
      const dx = nx - old[0], dy = ny - old[1];
      segs[sIdx][pIdx] = [nx, ny];
      if (pIdx === 3 && sIdx + 1 < segs.length) {
        segs[sIdx + 1][0] = [nx, ny];
        segs[sIdx + 1][1] = [Number((segs[sIdx + 1][1][0] + dx).toFixed(2)), Number((segs[sIdx + 1][1][1] + dy).toFixed(2))];
        segs[sIdx][2] = [Number((segs[sIdx][2][0] + dx).toFixed(2)), Number((segs[sIdx][2][1] + dy).toFixed(2))];
      }
      redrawVessels(true);
      rebuildHandles();
    } else if (activeDrag.kind === "capillary") {
      const { tname, bIdx, pIdx } = activeDrag.meta;
      state.cfg.capillary_trees[tname][bIdx].pts[pIdx] = [Number(pt.x.toFixed(2)), Number(pt.y.toFixed(2))];
      rebuildCapillarySvg();
      rebuildHandles();
    } else if (activeDrag.kind === "arrow_pt") {
      const { aIdx, pIdx } = activeDrag.meta;
      const a = state.cfg.arrows[aIdx];
      a.pts[pIdx] = [Number(pt.x.toFixed(2)), Number(pt.y.toFixed(2))];
      renderSingleArrowDom(a);
      rebuildHandles();
    } else if (activeDrag.kind === "arrow_whole") {
      const a = state.cfg.arrows[activeDrag.aIdx];
      const dx = pt.x - activeDrag.startPt.x, dy = pt.y - activeDrag.startPt.y;
      a.pts = activeDrag.origPts.map(p => [Number((p[0] + dx).toFixed(2)), Number((p[1] + dy).toFixed(2))]);
      if (activeDrag.origCy !== undefined) a.cy = Number((activeDrag.origCy + dy).toFixed(2));
      renderSingleArrowDom(a);
      rebuildHandles();
    } else if (activeDrag.kind === "leader_pt") {
      const { lIdx, pIdx } = activeDrag.meta;
      state.cfg.leaders[lIdx].pts[pIdx] = [Number(pt.x.toFixed(2)), Number(pt.y.toFixed(2))];
      rebuildLeadersSvg();
      rebuildHandles();
    }
  }

  window.addEventListener("pointermove", evt => {
    pendingMoveEvt = evt;
    if (moveRafId) return;
    moveRafId = requestAnimationFrame(() => {
      moveRafId = 0;
      const ev = pendingMoveEvt;
      pendingMoveEvt = null;
      flushPointerMove(ev);
    });
  });

  window.addEventListener("pointerup", () => {
    if (moveRafId) {
      cancelAnimationFrame(moveRafId);
      moveRafId = 0;
    }
    if (pendingMoveEvt) {
      const ev = pendingMoveEvt;
      pendingMoveEvt = null;
      flushPointerMove(ev);
    }
    if (!activeDrag) return;
    const finishedKind = activeDrag.kind;
    if (finishedKind === "pan") vp.classList.remove("panning");
    if (finishedKind === "marquee") finishMarqueeSelect(activeDrag.x0, activeDrag.y0, activeDrag.x1, activeDrag.y1);
    clearSmartGuides();
    activeDrag = null;
    if (finishedKind === "annot") renderAnnotationsSidebar();
    else if (finishedKind !== "pan" && finishedKind !== "ruler" && finishedKind !== "marquee") updateSidebar();
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", evt => {
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    const editing = (tag === "input" || tag === "textarea" || tag === "select");

    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "s") {
      evt.preventDefault();
      if (evt.shiftKey) saveAsNewFile(); else saveFixedFile({ publishHandoff: false });
      return;
    }
    if ((evt.ctrlKey || evt.metaKey) && evt.shiftKey && evt.key.toLowerCase() === "h") {
      evt.preventDefault();
      if (IS_NATIVE) saveFixedFile({ publishHandoff: true, copyCmd: true });
      return;
    }
    if (evt.key === "Alt" && !altPeekHandles && !editing) {
      altPeekHandles = true;
      document.getElementById("statusAltHint")?.classList.remove("hidden");
      rebuildHandles();
      return;
    }
    if (editing) return;

    if (evt.code === "Space" && !spaceHeld) {
      evt.preventDefault();
      spaceHeld = true;
      vp.classList.add("pan-mode");
      return;
    }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "z") { evt.preventDefault(); undoLast(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "y") { evt.preventDefault(); redoLast(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "d") { evt.preventDefault(); duplicateSelected(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "c") { evt.preventDefault(); copySelected(); return; }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === "v") { evt.preventDefault(); pasteClipboard(); return; }

    if (evt.key === "Escape") {
      setTool("select");
      document.querySelectorAll(".modal-backdrop.open").forEach(m => m.classList.remove("open"));
      closeAllDropdowns();
      return;
    }
    if (evt.key === "\\") { evt.preventDefault(); cycleCompareMode(); return; }
    if (evt.key === "0" || evt.key.toLowerCase() === "f") { evt.preventDefault(); fitToViewport(); return; }
    if (evt.key.toLowerCase() === "v") { setTool("select"); return; }
    if (evt.key.toLowerCase() === "h") { setTool("pan"); return; }
    if (evt.key.toLowerCase() === "m") { setTool("ruler"); return; }
    if (evt.key.toLowerCase() === "n") { setTool("annot"); return; }
    if (evt.key.toLowerCase() === "g") { document.getElementById("btnGrid").click(); return; }
    if (evt.key.toLowerCase() === "s") { document.getElementById("btnSnap").click(); return; }
    if (evt.key.toLowerCase() === "x") { toggleFlipSelected(); return; }
    if (evt.key.toLowerCase() === "r") { rotateSelected(evt.shiftKey ? -15 : 15); return; }
    if (evt.key === "[" || evt.key === "{") { evt.preventDefault(); moveZOrder(evt.shiftKey ? "bottom" : "down"); return; }
    if (evt.key === "]" || evt.key === "}") { evt.preventDefault(); moveZOrder(evt.shiftKey ? "top" : "up"); return; }
    if (evt.key === "Delete" || evt.key === "Backspace") { evt.preventDefault(); deleteSelected(); return; }

    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(evt.key) && (state.selectedIds.size > 0 || state.selectedId)) {
      evt.preventDefault();
      snapshotUndo();
      const step = evt.shiftKey ? 5.0 : 0.5;
      const dx = evt.key === "ArrowLeft" ? -step : evt.key === "ArrowRight" ? step : 0;
      const dy = evt.key === "ArrowUp" ? -step : evt.key === "ArrowDown" ? step : 0;
      if (state.selectedIds.size > 1) {
        state.selectedIds.forEach(id => shiftObjectByDelta(id, dx, dy));
      } else if (["cell", "tumour_cell", "label", "rt"].includes(state.selectedKind)) {
        shiftObjectByDelta(state.selectedId, dx, dy);
      } else if (state.selectedKind === "tumour_nest") {
        state.tumourNest.dx += dx; state.tumourNest.dy += dy; applyTumourNestTransform();
      } else if (state.selectedKind === "arrow" && state.selectedMeta) {
        const a = state.cfg.arrows[state.selectedMeta.aIdx];
        if (a) { a.pts = a.pts.map(p => [Number((p[0] + dx).toFixed(2)), Number((p[1] + dy).toFixed(2))]); renderSingleArrowDom(a); rebuildHandles(); }
      } else if (state.selectedKind === "capillary" && state.selectedMeta) {
        const br = state.cfg.capillary_trees[state.selectedMeta.tname]?.[state.selectedMeta.bIdx];
        if (br) { br.pts = br.pts.map(p => [Number((p[0] + dx).toFixed(2)), Number((p[1] + dy).toFixed(2))]); rebuildCapillarySvg(); rebuildHandles(); }
      }
      updateSidebar();
    }
  });

  window.addEventListener("keyup", evt => {
    if (evt.code === "Space") {
      spaceHeld = false;
      vp.classList.toggle("pan-mode", currentTool === "pan");
    }
    if (evt.key === "Alt" && altPeekHandles) {
      altPeekHandles = false;
      document.getElementById("statusAltHint")?.classList.add("hidden");
      rebuildHandles();
    }
  });
  window.addEventListener("blur", () => {
    if (altPeekHandles) {
      altPeekHandles = false;
      document.getElementById("statusAltHint")?.classList.add("hidden");
      rebuildHandles();
    }
  });
}

// =========================================================================
// 15. Duplicate, Copy/Paste, Flip, Rotate, Delete (Single & Bulk)
// =========================================================================
function toggleFlipSelected() {
  if (state.selectedIds.size > 1) {
    snapshotUndo();
    state.selectedIds.forEach(id => {
      if (id in state.cellTransforms) { state.cellTransforms[id].dflip = !state.cellTransforms[id].dflip; applyCellTransform(id); }
      else if (id in state.tumourCells) { state.tumourCells[id].flip_x = !state.tumourCells[id].flip_x; applyTumourCellTransform(id); }
    });
    toast("已批量水平翻转");
    return;
  }
  if (state.selectedKind === "cell" && state.selectedId) {
    snapshotUndo();
    state.cellTransforms[state.selectedId].dflip = !state.cellTransforms[state.selectedId].dflip;
    applyCellTransform(state.selectedId);
  } else if (state.selectedKind === "tumour_cell" && state.selectedId) {
    snapshotUndo();
    state.tumourCells[state.selectedId].flip_x = !state.tumourCells[state.selectedId].flip_x;
    applyTumourCellTransform(state.selectedId);
  }
}

function rotateSelected(deltaDeg) {
  if (state.selectedKind === "cell" && state.selectedId) {
    snapshotUndo();
    let r = state.cellTransforms[state.selectedId].drot + deltaDeg;
    if (r > 180) r -= 360; if (r < -180) r += 360;
    state.cellTransforms[state.selectedId].drot = r;
    applyCellTransform(state.selectedId);
    updateSidebar();
  } else if (state.selectedKind === "tumour_cell" && state.selectedId) {
    snapshotUndo();
    let r = state.tumourCells[state.selectedId].drot + deltaDeg;
    if (r > 180) r -= 360; if (r < -180) r += 360;
    state.tumourCells[state.selectedId].drot = r;
    applyTumourCellTransform(state.selectedId);
    updateSidebar();
  }
}

function copySelected() {
  if (!state.selectedId) return;
  if (state.selectedKind === "cell") {
    state.clipboard = { kind: "cell", id: state.selectedId, tr: deepClone(state.cellTransforms[state.selectedId]) };
    toast("已复制细胞");
  } else if (state.selectedKind === "tumour_cell") {
    state.clipboard = { kind: "tumour_cell", id: state.selectedId, tc: deepClone(state.tumourCells[state.selectedId]) };
    toast("已复制肿瘤细胞");
  } else if (state.selectedKind === "label") {
    state.clipboard = { kind: "label", lo: deepClone(state.labelOffsets[state.selectedId]), lm: deepClone(state.labelMeta[state.selectedId]) };
    toast("已复制文字");
  } else if (state.selectedKind === "arrow" && state.selectedMeta) {
    state.clipboard = { kind: "arrow", arrow: deepClone(state.cfg.arrows[state.selectedMeta.aIdx]) };
    toast("已复制箭头");
  }
}

function pasteClipboard() {
  if (!state.clipboard) return;
  snapshotUndo();
  const cb = state.clipboard;
  if (cb.kind === "cell") {
    const cid = `custom_cell_${state.customCellSeq++}`;
    const tr = deepClone(cb.tr);
    tr.dx += 10; tr.dy += 8; tr.isCustom = true;
    tr.sourceId = cb.tr.sourceId || cb.id;
    state.cellTransforms[cid] = tr;
    syncDynamicObjectsDom();
    applyCellTransform(cid);
    selectSingle(cid, "cell");
    renderLayerTree();
  } else if (cb.kind === "tumour_cell") {
    const tid = `custom_tumour_${state.customTumourSeq++}`;
    const tc = deepClone(cb.tc);
    tc.dx += 10; tc.dy += 8; tc.isCustom = true; tc.deleted = false;
    state.tumourCells[tid] = tc;
    syncDynamicObjectsDom();
    applyTumourCellTransform(tid);
    selectSingle(tid, "tumour_cell");
  } else if (cb.kind === "label") {
    const lid = `custom_lbl_${state.customLabelSeq++}`;
    const x = cb.lo.origX + cb.lo.dx + 10, y = cb.lo.origY + cb.lo.dy + 10;
    state.labelOffsets[lid] = { dx: 0, dy: 0, origX: x, origY: y, tspansOrigX: [] };
    state.labelMeta[lid] = Object.assign(deepClone(cb.lm), { origX: x, origY: y, edited: true, deleted: false, isCustom: true });
    renderLabelDom(lid);
    selectSingle(lid, "label");
    renderLayerTree();
  } else if (cb.kind === "arrow") {
    const aid = `custom_arr_${state.customArrowSeq++}`;
    const arr = deepClone(cb.arrow);
    arr.id = aid;
    arr.pts = arr.pts.map(p => [Number((p[0] + 10).toFixed(2)), Number((p[1] + 8).toFixed(2))]);
    state.cfg.arrows.push(arr);
    rebuildArrowsSvg();
    selectSingle(aid, "arrow", { aIdx: state.cfg.arrows.length - 1 });
    rebuildHandles();
  }
}

function duplicateSelected() {
  if (state.selectedIds.size > 1) {
    snapshotUndo();
    const newIds = [];
    Array.from(state.selectedIds).forEach(id => {
      const k = getElementKind(id);
      if (k === "cell") {
        const cid = `custom_cell_${state.customCellSeq++}`;
        const tr = deepClone(state.cellTransforms[id]);
        tr.dx += 10; tr.dy += 8; tr.isCustom = true; tr.sourceId = tr.sourceId || id;
        state.cellTransforms[cid] = tr;
        newIds.push(cid);
      } else if (k === "label") {
        const lid = `custom_lbl_${state.customLabelSeq++}`;
        const lo = state.labelOffsets[id], lm = state.labelMeta[id];
        const x = lo.origX + lo.dx + 10, y = lo.origY + lo.dy + 10;
        state.labelOffsets[lid] = { dx: 0, dy: 0, origX: x, origY: y, tspansOrigX: [] };
        state.labelMeta[lid] = Object.assign(deepClone(lm), { origX: x, origY: y, edited: true, deleted: false, isCustom: true });
        newIds.push(lid);
      }
    });
    syncDynamicObjectsDom();
    newIds.forEach(nid => {
      if (nid in state.cellTransforms) applyCellTransform(nid);
      if (nid in state.labelMeta) renderLabelDom(nid);
    });
    state.selectedIds = new Set(newIds);
    applyMultiSelectClasses();
    renderLayerTree();
    toast(`已批量克隆 ${newIds.length} 个对象`);
    return;
  }
  copySelected();
  pasteClipboard();
}

function deleteSelected() {
  if (state.selectedIds.size > 1) {
    snapshotUndo();
    let cnt = 0;
    Array.from(state.selectedIds).forEach(id => {
      const k = getElementKind(id);
      if (k === "cell") { if (!state.deletedCells.includes(id)) state.deletedCells.push(id); applyCellTransform(id); cnt++; }
      else if (k === "tumour_cell") { state.tumourCells[id].deleted = true; applyTumourCellTransform(id); cnt++; }
      else if (k === "label") { state.labelMeta[id].deleted = true; renderLabelDom(id); cnt++; }
    });
    selectSingle(null, null);
    renderLayerTree();
    toast(`已批量删除 ${cnt} 个对象（Ctrl+Z 可恢复）`);
    return;
  }
  if (!state.selectedId) return;
  snapshotUndo();
  if (state.selectedKind === "cell") {
    if (!state.deletedCells.includes(state.selectedId)) state.deletedCells.push(state.selectedId);
    applyCellTransform(state.selectedId);
  } else if (state.selectedKind === "tumour_cell") {
    state.tumourCells[state.selectedId].deleted = true;
    applyTumourCellTransform(state.selectedId);
  } else if (state.selectedKind === "label") {
    state.labelMeta[state.selectedId].deleted = true;
    renderLabelDom(state.selectedId);
  } else if (state.selectedKind === "arrow" && state.selectedMeta) {
    state.cfg.arrows.splice(state.selectedMeta.aIdx, 1);
    rebuildArrowsSvg();
  } else if (state.selectedKind === "capillary" && state.selectedMeta) {
    state.cfg.capillary_trees[state.selectedMeta.tname].splice(state.selectedMeta.bIdx, 1);
    rebuildCapillarySvg();
  } else if (state.selectedKind === "annot") {
    state.annotations = state.annotations.filter(a => a.id !== state.selectedId);
    rebuildAnnotationsSvg();
    renderAnnotationsSidebar();
  }
  selectSingle(null, null);
  rebuildHandles();
  renderLayerTree();
  toast("已删除（Ctrl+Z 可恢复）");
}

/* --- module: 12_ui_bindings_boot.js --- */
// =========================================================================
// 16. Bind All UI Controls & Boot
// =========================================================================
function bindUiControls() {
  // Theme init (native prefers studio_config.json BOOT.defaultTheme; offline falls back to localStorage)
  let savedTheme = BOOT.defaultTheme || "dark";
  if (!IS_NATIVE) {
    try {
      const lsTheme = localStorage.getItem("biofig_theme");
      if (lsTheme === "dark" || lsTheme === "light") savedTheme = lsTheme;
    } catch {}
  }
  applyTheme(savedTheme, false);
  document.getElementById("btnThemeToggle")?.addEventListener("click", () => {
    closeAllDropdowns();
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(cur === "dark" ? "light" : "dark", true);
  });

  // Mode badge & Live / Native buttons
  const badge = document.getElementById("modeBadge");
  if (IS_NATIVE) {
    badge.textContent = "原生";
    badge.classList.remove("offline", "live");
    badge.classList.add("native");
    if (BOOT.hasRebuild) document.getElementById("btnRebuild").classList.remove("hidden");
    document.getElementById("btnHandoff")?.classList.remove("hidden");
    document.getElementById("syncStatusWrap")?.classList.remove("hidden");
    document.getElementById("btnExportOfflineHtml").classList.remove("hidden");
    document.getElementById("btnQuickPreviewPng")?.classList.remove("hidden");
    if (BOOT.studioHub) {
      document.getElementById("btnBackHub")?.classList.remove("hidden");
      document.getElementById("projectSwitcherWrap")?.classList.remove("hidden");
    }
    getNativeApi().then(() => {
      refreshLiveVersionsList();
      if (BOOT.studioHub) refreshProjectSwitchList();
      updateAgentSyncUi();
    }).catch(() => {});
  } else if (IS_LIVE) {
    badge.textContent = "LIVE";
    badge.classList.remove("offline", "native");
    badge.classList.add("live");
    if (BOOT.hasRebuild) document.getElementById("btnRebuild").classList.remove("hidden");
    document.getElementById("btnExportOfflineHtml").classList.remove("hidden");
    refreshLiveVersionsList();
  }
  updateFileChip();
  syncGridUi();
  syncHandlesUi();
  updateAgentSyncUi();

  // Studio Hub navigation & quick switcher
  document.getElementById("btnBackHub")?.addEventListener("click", async () => {
    if (isDirty && !confirm("当前画布有未保存修改，确认返回项目总台？")) return;
    try {
      const api = await getNativeApi();
      await api.open_hub("projects");
    } catch (err) {
      toast("返回总台失败: " + err.message);
    }
  });
  document.getElementById("btnProjectSwitch")?.addEventListener("click", evt => {
    evt.stopPropagation();
    const dd = document.getElementById("projectSwitchDropdown");
    const open = !dd.classList.contains("open");
    closeAllDropdowns();
    if (open) { dd.classList.add("open"); refreshProjectSwitchList(); }
  });
  document.getElementById("btnSwitchOpenAnySvg")?.addEventListener("click", async () => {
    closeAllDropdowns();
    if (isDirty && !confirm("当前画布有未保存修改，确认打开新的本地 SVG？")) return;
    try {
      const api = await getNativeApi();
      await api.open_any_svg_dialog();
    } catch (err) {
      toast("打开 SVG 失败: " + err.message);
    }
  });
  document.getElementById("btnSwitchOpenGallery")?.addEventListener("click", async () => {
    closeAllDropdowns();
    if (isDirty && !confirm("当前画布有未保存修改，确认跳转到细胞母版图鉴？")) return;
    try {
      const api = await getNativeApi();
      await api.open_hub("gallery");
    } catch (err) {
      toast("打开图鉴失败: " + err.message);
    }
  });

  // Left drawer toggle & tabs
  document.getElementById("btnToggleLeft").addEventListener("click", () => {
    const ld = document.getElementById("leftDrawer");
    const nextOpen = ld ? ld.classList.contains("collapsed") : false;
    applyLeftDrawerOpen(nextOpen, true);
    setTimeout(fitToViewport, 80);
  });
  document.getElementById("btnTopVesselHandles")?.addEventListener("click", () => {
    applyShowVesselHandles(!state.showHandles, true);
  });
  document.querySelectorAll("[data-left-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.leftTab;
      document.querySelectorAll("[data-left-tab]").forEach(b => b.classList.toggle("active", b.dataset.leftTab === t));
      document.getElementById("leftTabCells").classList.toggle("active", t === "cells");
      document.getElementById("leftTabTools").classList.toggle("active", t === "tools");
    });
  });
  document.querySelectorAll("[data-right-tab]").forEach(btn => {
    btn.addEventListener("click", () => switchRightTab(btn.dataset.rightTab));
  });

  // Topbar tool buttons, drawers, Agent sync popover & empty-state quick actions
  document.getElementById("btnToggleRight")?.addEventListener("click", () => {
    applyRightSidebarOpen(!rightSidebarOpen, true);
  });
  document.getElementById("zoomLabel")?.addEventListener("click", fitToViewport);
  document.getElementById("btnTopGrid")?.addEventListener("click", () => {
    document.getElementById("btnGrid")?.click();
  });
  document.getElementById("btnTopHandles")?.addEventListener("click", () => {
    const next = !(state.showArrowHandles || state.showHandles);
    state.showArrowHandles = next;
    applyShowVesselHandles(next, true);
    syncHandlesUi();
    toast(next ? "已开启全部控制手柄" : "已切换为仅选中对象显示手柄（按住 Alt 临时透视）", 2000);
  });
  document.getElementById("btnSyncStatus")?.addEventListener("click", evt => {
    evt.stopPropagation();
    const dd = document.getElementById("syncDropdown");
    const open = !dd.classList.contains("open");
    closeAllDropdowns();
    if (open) { updateAgentSyncUi(); dd.classList.add("open"); }
  });
  document.getElementById("btnSyncHandoffNow")?.addEventListener("click", () => {
    closeAllDropdowns();
    saveFixedFile({ publishHandoff: true, copyCmd: true });
  });
  document.getElementById("btnSyncCopyCmd")?.addEventListener("click", async () => {
    closeAllDropdowns();
    try {
      const api = await getNativeApi();
      const res = await api.copy_handoff_command(BOOT.projectId || "");
      if (res && res.ok) toast("已复制 Agent 读取指令到剪贴板");
      else toast("复制失败: " + ((res && res.error) || "未知错误"));
    } catch (e) { toast("复制失败: " + e.message); }
  });
  document.getElementById("btnSyncCheckReply")?.addEventListener("click", async () => {
    closeAllDropdowns();
    await loadAgentReply(true);
    if (!Object.keys(replyByUid || {}).length) toast("当前暂无新的 Agent 回执");
  });
  document.getElementById("btnHandoff")?.addEventListener("click", () => {
    saveFixedFile({ publishHandoff: true, copyCmd: true });
  });
  document.getElementById("btnExtDiff")?.addEventListener("click", () => {
    compareMode = 2;
    const host = document.getElementById("compareBaselineHost");
    const pill = document.getElementById("comparePill");
    const btn = document.getElementById("btnCompareMode");
    if (host) host.className = "show-ghost";
    if (pill) {
      const chgTxt = lastExtChangedKeys.length ? `（外部变更: ${lastExtChangedKeys.join(", ")}）` : "";
      pill.textContent = `差异残影对比${chgTxt} — 按 \\ 退出`;
      pill.classList.add("show");
    }
    if (btn) btn.classList.add("active");
    toast("已进入半透明残影对比模式，可直观对照改动后决定热刷新或另存", 2800);
  });

  // Empty-state quick actions in right inspector
  document.getElementById("btnQuickInsertCell")?.addEventListener("click", () => {
    applyLeftDrawerOpen(true, true);
    document.querySelector('[data-left-tab="cells"]')?.click();
    setTimeout(() => document.getElementById("inpCellSearch")?.focus(), 80);
  });
  document.getElementById("btnQuickAddArrow")?.addEventListener("click", () => {
    document.getElementById("btnAddArrow")?.click();
  });
  document.getElementById("btnQuickAddText")?.addEventListener("click", () => {
    document.getElementById("btnAddText")?.click();
  });
  document.getElementById("btnQuickRunQa")?.addEventListener("click", () => {
    switchRightTab("qa");
    runScientificQa();
  });

  document.getElementById("toolSelect").addEventListener("click", () => setTool("select"));
  document.getElementById("toolPan").addEventListener("click", () => setTool("pan"));
  document.getElementById("toolRuler").addEventListener("click", () => setTool("ruler"));
  document.getElementById("toolAnnot").addEventListener("click", () => setTool("annot"));
  document.getElementById("btnUndo").addEventListener("click", undoLast);
  document.getElementById("btnRedo").addEventListener("click", redoLast);
  document.getElementById("btnZoomFit").addEventListener("click", fitToViewport);
  document.getElementById("zoomRange").addEventListener("input", evt => {
    const vp = document.getElementById("viewport");
    const r = vp.getBoundingClientRect();
    zoomAtClientPoint(parseInt(evt.target.value, 10) / 100, r.left + r.width * 0.5, r.top + r.height * 0.5);
  });
  document.getElementById("btnCompareMode").addEventListener("click", cycleCompareMode);

  // Dropdown toggles
  document.getElementById("btnVersionsMenu").addEventListener("click", evt => {
    evt.stopPropagation();
    const dd = document.getElementById("versionsDropdown");
    const open = !dd.classList.contains("open");
    closeAllDropdowns();
    if (open) { dd.classList.add("open"); refreshLiveVersionsList(); }
  });
  document.getElementById("btnExportMenu").addEventListener("click", evt => {
    evt.stopPropagation();
    const dd = document.getElementById("exportDropdown");
    const open = !dd.classList.contains("open");
    closeAllDropdowns();
    if (open) dd.classList.add("open");
  });
  document.addEventListener("click", closeAllDropdowns);

  // Save / Save As / Rebuild / Import / Export
  document.getElementById("btnSave").addEventListener("click", () => saveFixedFile({ publishHandoff: false }));
  document.getElementById("btnSaveAs").addEventListener("click", () => { closeAllDropdowns(); saveAsNewFile(); });
  document.getElementById("btnRebuild").addEventListener("click", liveSaveAndRebuild);
  document.getElementById("btnImportJson").addEventListener("click", () => {
    closeAllDropdowns();
    document.getElementById("fileImportJson").click();
  });
  document.getElementById("fileImportJson").addEventListener("change", evt => {
    const f = evt.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        applyImportedOverrides(JSON.parse(String(reader.result)), `已导入 ${f.name}`);
      } catch (e) {
        toast("JSON 解析失败: " + e.message, 3200);
      }
    };
    reader.readAsText(f, "utf-8");
    evt.target.value = "";
  });

  document.getElementById("btnConfirmSaveAs").addEventListener("click", async () => {
    const name = (document.getElementById("inpSaveAsName").value || "").trim();
    const sw = document.getElementById("inpSaveAsSwitch").checked;
    if (!name) { toast("请输入文件名"); return; }
    try {
      let data;
      if (IS_NATIVE) {
        const api = await getNativeApi();
        data = await api.save_as(BOOT.projectId || "", name, buildOverridesJson());
        if (!data || !data.ok) throw new Error((data && data.error) || "另存失败");
      } else {
        const resp = await fetch(`${API_BASE}/api/save-as`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: name, content: buildOverridesJson() })
        });
        data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || "另存失败");
      }
      if (sw) {
        currentFixedFile = data.filename;
        if (typeof data.revision === "string" && data.revision) {
          currentRevision = data.revision;
          revisionSeq++;
        }
      }
      closeModal("modalSaveAs");
      markDirty(false);
      clearDraft();
      updateFileChip();
      refreshLiveVersionsList();
      if (pendingReloadAfterSaveAs) {
        pendingReloadAfterSaveAs = false;
        toast(`已另存 ${data.filename}，正在热刷新...`, 2000);
        await performHotReloadFromDisk(true);
      } else {
        toast(`已新建版本快照：${data.filename}`);
      }
    } catch (err) {
      toast("另存失败: " + err.message, 3200);
    }
  });

  document.getElementById("btnCopyJson").addEventListener("click", async () => {
    closeAllDropdowns();
    const txt = buildOverridesJson();
    try { await navigator.clipboard.writeText(txt); toast("Overrides JSON 已复制到剪贴板"); }
    catch { prompt("复制下方 JSON：", txt); }
  });
  document.getElementById("btnDownloadJsonLegacy").addEventListener("click", () => {
    closeAllDropdowns();
    downloadBlob(buildOverridesJson(), currentFixedFile, "application/json");
    toast("已下载 " + currentFixedFile);
  });
  document.getElementById("btnExportSvg").addEventListener("click", async () => {
    closeAllDropdowns();
    const svgText = getCleanSvgString();
    const defName = `${BOOT.figId || "figure"}_clean.svg`;
    if (IS_NATIVE) {
      try {
        const api = await getNativeApi();
        const res = await api.export_text_dialog(defName, svgText, "SVG 矢量图 (*.svg)");
        if (res && res.ok) toast(`已导出洁净矢量 SVG 至 ${res.filename}`);
        else if (res && !res.cancelled) toast("导出 SVG 失败: " + (res.error || "未知错误"));
      } catch (err) {
        toast("导出 SVG 失败: " + err.message);
      }
      return;
    }
    downloadBlob(svgText, defName, "image/svg+xml");
    toast("已导出洁净矢量 SVG");
  });
  document.getElementById("btnQuickPreviewPng")?.addEventListener("click", () => {
    closeAllDropdowns();
    exportHighResPng(3, "#FFFFFF", { quickPreview: true });
  });
  document.getElementById("btnOpenPngModal").addEventListener("click", () => {
    closeAllDropdowns();
    openModal("modalPng");
  });
  document.getElementById("btnConfirmExportPng").addEventListener("click", () => {
    const sc = parseInt(document.getElementById("selPngScale").value, 10) || 3;
    const bg = document.getElementById("selPngBg").value;
    closeModal("modalPng");
    exportHighResPng(sc, bg);
  });
  document.getElementById("btnExportOfflineHtml").addEventListener("click", async () => {
    closeAllDropdowns();
    try {
      if (IS_NATIVE) {
        const api = await getNativeApi();
        const res = await api.export_offline_html_dialog(BOOT.projectId || "");
        if (res && res.ok) toast(`已导出单文件离线 HTML 至 ${res.filename}`);
        else if (res && !res.cancelled) toast("导出离线 HTML 失败: " + (res.error || "未知错误"));
        return;
      }
      const resp = await fetch(`${API_BASE}/api/export-offline`, { method: "POST" });
      if (!resp.ok) throw new Error("导出失败");
      const html = await resp.text();
      downloadBlob(html, `${BOOT.figId || "figure"}_offline_tweaker.html`, "text/html;charset=utf-8");
      toast("已导出零依赖单文件离线工作台 HTML");
    } catch (err) {
      toast("导出离线 HTML 失败: " + err.message);
    }
  });
  document.getElementById("btnResetAll").addEventListener("click", () => {
    closeAllDropdowns();
    if (!confirm("确认重置所有未固化改动并恢复到初始状态？")) return;
    document.getElementById("svgHost").innerHTML = baselineSvgMarkup;
    initSceneFromDom(BASE_CFG, true);
    markDirty(false);
    clearDraft();
    toast("已重置为初始态");
  });

  // Modals close & Help
  document.getElementById("btnHelpModal").addEventListener("click", () => { closeAllDropdowns(); openModal("modalHelp"); });
  document.querySelectorAll("[data-close-modal]").forEach(btn => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  // Left Drawer search & primitives
  document.getElementById("inpCellSearch").addEventListener("input", renderCellLibraryGrid);
  document.getElementById("inpLayerSearch").addEventListener("input", renderLayerTree);

  document.getElementById("btnAddArrow").addEventListener("click", () => {
    snapshotUndo();
    if (!Array.isArray(state.cfg.arrows)) state.cfg.arrows = [];
    const aid = `custom_arr_${state.customArrowSeq++}`;
    const c = getViewportCenterSvgPt();
    const cx = Math.max(40, Math.min(CANVAS_W - 40, c.x));
    const cy = Math.max(30, Math.min(CANVAS_H - 30, c.y));
    state.cfg.arrows.push({
      id: aid,
      pts: [[Number((cx - 26).toFixed(1)), Number(cy.toFixed(1))], [Number(cx.toFixed(1)), Number((cy - 10).toFixed(1))], [Number((cx + 26).toFixed(1)), Number(cy.toFixed(1))]],
      stroke_width: 0.95, head_len: 5.5, head_half_w: 2.3, dashed: false, dash_array: "2.8,2.2", color: "#52606D"
    });
    state.showArrowHandles = true;
    document.getElementById("btnArrowHandles").classList.add("active-green");
    rebuildArrowsSvg();
    selectSingle(aid, "arrow", { aIdx: state.cfg.arrows.length - 1 });
    rebuildHandles();
    renderLayerTree();
    toast("已新增机制箭头");
  });

  document.getElementById("btnAddText").addEventListener("click", () => {
    snapshotUndo();
    const lid = `custom_lbl_${state.customLabelSeq++}`;
    const c = getViewportCenterSvgPt();
    const cx = Number(Math.max(30, Math.min(CANVAS_W - 30, c.x)).toFixed(1));
    const cy = Number(Math.max(20, Math.min(CANVAS_H - 20, c.y)).toFixed(1));
    state.labelOffsets[lid] = { dx: 0, dy: 0, origX: cx, origY: cy, tspansOrigX: [] };
    state.labelMeta[lid] = {
      origX: cx, origY: cy, origFontSize: 6.2, origFill: "#3B4754", origAnchor: "middle", origBold: false, origItalic: false,
      edited: true, deleted: false, isCustom: true,
      lines: ["New label"], fontSize: 6.2, fill: "#3B4754", anchor: "middle", bold: false, italic: false
    };
    renderLabelDom(lid);
    selectSingle(lid, "label");
    switchRightTab("props");
    renderLayerTree();
    setTimeout(() => { const b = document.getElementById("inpTextContent"); b.focus(); b.select(); }, 30);
  });

  const addCap = invade => {
    if (!hasCapillaryTrees()) return;
    snapshotUndo();
    if (!state.cfg.capillary_trees.custom_cap) state.cfg.capillary_trees.custom_cap = [];
    const bid = `custom_br_${state.customCapSeq++}`;
    const br = invade
      ? { id: bid, pts: [[428.0, 244.0], [435.0, 222.0], [446.0, 200.0]], w0: 1.8, w1: 0.6, invade_over_tumour: true }
      : { id: bid, pts: [[318.0, 146.0], [312.0, 120.0], [326.0, 96.0]], w0: 1.8, w1: 0.6, invade_over_tumour: false };
    state.cfg.capillary_trees.custom_cap.push(br);
    applyShowVesselHandles(true, true);
    rebuildCapillarySvg();
    selectSingle(bid, "capillary", { tname: "custom_cap", bIdx: state.cfg.capillary_trees.custom_cap.length - 1 });
    rebuildHandles();
  };
  document.getElementById("btnAddBaseCap").addEventListener("click", () => addCap(false));
  document.getElementById("btnAddInvadeCap").addEventListener("click", () => addCap(true));

  // View overlay toggles
  document.getElementById("btnGrid").addEventListener("click", () => {
    state.showGrid = !state.showGrid;
    syncGridUi();
  });
  document.getElementById("btnSnap").addEventListener("click", evt => {
    state.snapEnabled = !state.snapEnabled;
    evt.currentTarget.classList.toggle("active", state.snapEnabled);
    toast(state.snapEnabled ? "已开启智能对齐参考线" : "已关闭智能吸附");
  });
  document.getElementById("selGridSnap").addEventListener("change", evt => {
    state.gridSnapStep = parseInt(evt.target.value, 10) || 0;
  });
  document.getElementById("btnHandles").addEventListener("click", () => {
    applyShowVesselHandles(!state.showHandles, true);
  });
  document.getElementById("btnArrowHandles").addEventListener("click", () => {
    state.showArrowHandles = !state.showArrowHandles;
    rebuildHandles();
    syncHandlesUi();
  });
  document.getElementById("btnToggleAnnots").addEventListener("click", () => {
    state.showAnnots = !state.showAnnots;
    rebuildAnnotationsSvg();
  });
  document.getElementById("btnToggleQaOverlay").addEventListener("click", evt => {
    showQaOverlay = !showQaOverlay;
    evt.currentTarget.classList.toggle("active", showQaOverlay);
    if (showQaOverlay && !qaIssues.length) runScientificQa();
    else renderQaResults();
  });

  // Special Group controls
  document.getElementById("btnTumourNest").addEventListener("click", () => {
    if (!hasTumourNest()) return;
    selectSingle("tumour_voronoi_nest", "tumour_nest");
    switchRightTab("props");
    toast("已选中整个肿瘤巢（拖拽任意肿瘤细胞即可整体移动）");
  });
  document.getElementById("inpShowBottomFunnel").addEventListener("change", evt => {
    snapshotUndo();
    state.cfg.show_bottom_funnel = !!evt.target.checked;
    const f = document.getElementById("bottom_funnel_arrow");
    if (f) f.style.display = state.cfg.show_bottom_funnel ? "" : "none";
  });

  // Multi-select alignment & bulk controls
  document.querySelectorAll("[data-align]").forEach(btn => {
    btn.addEventListener("click", () => alignSelectedObjects(btn.dataset.align));
  });
  document.getElementById("btnBulkFlip").addEventListener("click", toggleFlipSelected);
  document.getElementById("btnBulkDup").addEventListener("click", duplicateSelected);
  document.getElementById("btnBulkDel").addEventListener("click", deleteSelected);
  document.getElementById("selBulkLayer").addEventListener("change", evt => {
    const lid = evt.target.value;
    if (!lid) return;
    const targetEl = document.getElementById(lid);
    if (!targetEl) return;
    snapshotUndo();
    state.selectedIds.forEach(id => {
      const el = document.getElementById(id);
      if (el && ["cell", "label", "rt"].includes(getElementKind(id))) {
        targetEl.appendChild(el);
        state.layerOverrides[id] = lid;
      }
    });
    evt.target.value = "";
    renderLayerTree();
    toast("已批量移动至 " + (LAYER_LABELS[lid] || lid));
  });

  // Single-object property inputs
  const onCoordChange = () => {
    const x = parseFloat(document.getElementById("inpX").value);
    const y = parseFloat(document.getElementById("inpY").value);
    if (isNaN(x) || isNaN(y) || !state.selectedId) return;
    snapshotUndo();
    if (state.selectedKind === "cell") {
      const tr = state.cellTransforms[state.selectedId];
      tr.dx = x - tr.cx0; tr.dy = y - tr.cy0; applyCellTransform(state.selectedId);
    } else if (state.selectedKind === "tumour_cell") {
      const tc = state.tumourCells[state.selectedId];
      tc.dx = x - tc.cx0; tc.dy = y - tc.cy0; applyTumourCellTransform(state.selectedId);
    } else if (state.selectedKind === "tumour_nest") {
      state.tumourNest.dx = x - state.tumourNest.cx0; state.tumourNest.dy = y - state.tumourNest.cy0; applyTumourNestTransform();
    } else if (state.selectedKind === "label") {
      const lo = state.labelOffsets[state.selectedId];
      lo.dx = x - lo.origX; lo.dy = y - lo.origY; applyLabelOffset(state.selectedId);
    } else if (state.selectedKind === "rt") {
      const rt = state.cfg.rt_icon || { cx: 0, cy: 0 };
      state.rtOffset.dx = x - Number(rt.cx); state.rtOffset.dy = y - Number(rt.cy); applyRtOffset();
    }
  };
  document.getElementById("inpX").addEventListener("change", onCoordChange);
  document.getElementById("inpY").addEventListener("change", onCoordChange);

  [
    "inpScale", "inpRot", "inpTextSize", "inpCapW0", "inpCapW1",
    "inpTrunkHw", "inpUpperHw", "inpLowerHw", "inpHevThk", "inpArrSw", "inpArrHead"
  ].forEach(id => {
    bindDocumentEditEnd(document.getElementById(id), "slider:" + id, { endOnKeyup: true });
  });

  document.getElementById("inpScale").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpScale");
    markDirty(true);
    const v = parseFloat(evt.target.value);
    document.getElementById("valScale").textContent = v.toFixed(2) + "x";
    if (state.selectedKind === "cell") { state.cellTransforms[state.selectedId].scale = v; applyCellTransform(state.selectedId); }
    else if (state.selectedKind === "tumour_cell") { state.tumourCells[state.selectedId].scale = v; applyTumourCellTransform(state.selectedId); }
    else if (state.selectedKind === "tumour_nest") { state.tumourNest.scale = v; applyTumourNestTransform(); }
  });
  document.getElementById("inpRot").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpRot");
    markDirty(true);
    const v = parseFloat(evt.target.value);
    document.getElementById("valRot").textContent = Math.round(v) + "°";
    if (state.selectedKind === "cell") { state.cellTransforms[state.selectedId].drot = v; applyCellTransform(state.selectedId); }
    else if (state.selectedKind === "tumour_cell") { state.tumourCells[state.selectedId].drot = v; applyTumourCellTransform(state.selectedId); }
  });
  document.getElementById("btnFlipCell").addEventListener("click", toggleFlipSelected);
  document.getElementById("btnDupObj").addEventListener("click", duplicateSelected);
  document.getElementById("btnDelCell").addEventListener("click", deleteSelected);
  document.getElementById("btnSelectNestFromCell").addEventListener("click", () => selectSingle("tumour_voronoi_nest", "tumour_nest"));
  document.getElementById("btnBackSingleTumour").addEventListener("click", () => selectSingle(null, null));
  document.getElementById("btnSnapTumourCell").addEventListener("click", () => {
    if (state.selectedKind !== "tumour_cell") return;
    snapshotUndo();
    const tc = state.tumourCells[state.selectedId];
    tc.dx = 0; tc.dy = 0; tc.drot = 0; tc.scale = 1.0; tc.flip_x = false;
    applyTumourCellTransform(state.selectedId);
    updateSidebar();
  });
  document.getElementById("btnSnapAllTumour").addEventListener("click", () => {
    snapshotUndo();
    state.tumourNest.dx = 0; state.tumourNest.dy = 0; state.tumourNest.scale = 1.0;
    applyTumourNestTransform();
    Object.keys(state.tumourCells).forEach(id => {
      const tc = state.tumourCells[id];
      tc.dx = 0; tc.dy = 0; tc.drot = 0; tc.scale = 1.0; tc.flip_x = false;
      applyTumourCellTransform(id);
    });
    updateSidebar();
  });

  // Text controls
  bindDocumentEditEnd(document.getElementById("inpTextContent"), "text:content");
  document.getElementById("inpTextContent").addEventListener("input", evt => {
    if (state.selectedKind !== "label") return;
    beginDocumentEdit("text:content");
    markDirty(true);
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.lines = evt.target.value.split("\n");
    renderLabelDom(state.selectedId);
  });
  document.getElementById("inpTextSize").addEventListener("input", evt => {
    if (state.selectedKind !== "label") return;
    beginDocumentEdit("slider:inpTextSize");
    markDirty(true);
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.fontSize = parseFloat(evt.target.value);
    document.getElementById("valTextSize").textContent = lm.fontSize.toFixed(1);
    renderLabelDom(state.selectedId);
  });
  document.getElementById("selTextAnchor").addEventListener("change", evt => {
    if (state.selectedKind !== "label") return;
    snapshotUndo();
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.anchor = evt.target.value;
    renderLabelDom(state.selectedId);
  });
  document.getElementById("inpTextBold").addEventListener("change", evt => {
    if (state.selectedKind !== "label") return;
    snapshotUndo();
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.bold = !!evt.target.checked;
    renderLabelDom(state.selectedId);
  });
  document.getElementById("inpTextItalic").addEventListener("change", evt => {
    if (state.selectedKind !== "label") return;
    snapshotUndo();
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.italic = !!evt.target.checked;
    renderLabelDom(state.selectedId);
  });
  bindDocumentEditEnd(document.getElementById("inpTextColor"), "label-color", { endOnKeyup: true });
  document.getElementById("inpTextColor").addEventListener("input", evt => {
    if (state.selectedKind !== "label") return;
    beginDocumentEdit("label-color");
    markDirty(true);
    const lm = state.labelMeta[state.selectedId];
    lm.edited = true; lm.fill = normalizeHexColor(evt.target.value);
    renderLabelDom(state.selectedId);
  });
  document.querySelectorAll(".swatch-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      if (state.selectedKind !== "label") return;
      snapshotUndo();
      const lm = state.labelMeta[state.selectedId];
      lm.edited = true; lm.fill = btn.dataset.txtColor;
      document.getElementById("inpTextColor").value = lm.fill;
      renderLabelDom(state.selectedId);
    });
  });
  document.getElementById("btnDelText").addEventListener("click", deleteSelected);

  // Capillary controls
  document.getElementById("inpCapW0").addEventListener("input", evt => {
    if (state.selectedKind !== "capillary" || !state.selectedMeta) return;
    beginDocumentEdit("slider:inpCapW0");
    markDirty(true);
    const br = state.cfg.capillary_trees[state.selectedMeta.tname][state.selectedMeta.bIdx];
    br.w0 = parseFloat(evt.target.value);
    document.getElementById("valCapW0").textContent = br.w0.toFixed(1);
    rebuildCapillarySvg();
  });
  document.getElementById("inpCapW1").addEventListener("input", evt => {
    if (state.selectedKind !== "capillary" || !state.selectedMeta) return;
    beginDocumentEdit("slider:inpCapW1");
    markDirty(true);
    const br = state.cfg.capillary_trees[state.selectedMeta.tname][state.selectedMeta.bIdx];
    br.w1 = parseFloat(evt.target.value);
    document.getElementById("valCapW1").textContent = br.w1.toFixed(2);
    rebuildCapillarySvg();
  });
  document.getElementById("inpCapInvade").addEventListener("change", evt => {
    if (state.selectedKind !== "capillary" || !state.selectedMeta) return;
    snapshotUndo();
    const br = state.cfg.capillary_trees[state.selectedMeta.tname][state.selectedMeta.bIdx];
    br.invade_over_tumour = !!evt.target.checked;
    rebuildCapillarySvg();
  });
  document.getElementById("btnDelCap").addEventListener("click", deleteSelected);

  // Vessel width controls
  const ensureVw = () => {
    if (!state.cfg.vessel_widths) state.cfg.vessel_widths = {};
    const vw = getVesselWidths();
    state.cfg.vessel_widths.trunk_hw_start ??= vw.trunkStart;
    state.cfg.vessel_widths.trunk_hw_end ??= vw.trunkEnd;
    state.cfg.vessel_widths.upper_hw_start ??= vw.upperStart;
    state.cfg.vessel_widths.upper_hw_end ??= vw.upperEnd;
    state.cfg.vessel_widths.lower_hw_start ??= vw.lowerStart;
    state.cfg.vessel_widths.lower_hw_end ??= vw.lowerEnd;
    state.cfg.vessel_widths.wall_t ??= vw.wallT;
    state.cfg.vessel_widths.flat_thick ??= vw.flatThick;
    state.cfg.vessel_widths.hev_thick ??= vw.hevThick;
    return state.cfg.vessel_widths;
  };
  document.getElementById("inpTrunkHw").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpTrunkHw");
    markDirty(true);
    const v = parseFloat(evt.target.value), w = ensureVw();
    w.trunk_hw_start = v; w.trunk_hw_end = Number((v - 1.0).toFixed(2));
    document.getElementById("valTrunkHw").textContent = v.toFixed(1);
    redrawVessels(true);
  });
  document.getElementById("inpUpperHw").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpUpperHw");
    markDirty(true);
    const v = parseFloat(evt.target.value), w = ensureVw();
    w.upper_hw_start = v; w.upper_hw_end = Number((v - 1.8).toFixed(2));
    document.getElementById("valUpperHw").textContent = v.toFixed(1);
    redrawVessels(true);
  });
  document.getElementById("inpLowerHw").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpLowerHw");
    markDirty(true);
    const v = parseFloat(evt.target.value), w = ensureVw();
    w.lower_hw_start = v; w.lower_hw_end = Number((v - 1.6).toFixed(2));
    document.getElementById("valLowerHw").textContent = v.toFixed(1);
    redrawVessels(true);
  });
  document.getElementById("inpHevThk").addEventListener("input", evt => {
    beginDocumentEdit("slider:inpHevThk");
    markDirty(true);
    const v = parseFloat(evt.target.value), w = ensureVw();
    w.hev_thick = v;
    document.getElementById("valHevThk").textContent = v.toFixed(1);
    document.getElementById("vessel_endothelial_lining")?.setAttribute("opacity", "0.38");
    updateLumenClearanceBox();
  });

  // Arrow controls
  document.getElementById("btnToggleCurve").addEventListener("click", () => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    snapshotUndo();
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    if (a.pts.length === 2) {
      const p0 = a.pts[0], p1 = a.pts[1];
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], ln = Math.hypot(dx, dy) || 1;
      a.pts = [p0, [Number((0.5 * (p0[0] + p1[0]) - (dy / ln) * 10).toFixed(2)), Number((0.5 * (p0[1] + p1[1]) + (dx / ln) * 10).toFixed(2))], p1];
    } else {
      a.pts = [a.pts[0], a.pts[a.pts.length - 1]];
    }
    renderSingleArrowDom(a);
    rebuildHandles();
  });
  document.getElementById("inpArrDash").addEventListener("change", evt => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    snapshotUndo();
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    a.dashed = !!evt.target.checked;
    renderSingleArrowDom(a);
  });
  document.getElementById("selArrEvidence")?.addEventListener("change", evt => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    snapshotUndo();
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    const ev = String(evt.target.value || "").trim();
    a.evidence = ev;
    if (ev === "established") {
      a.dashed = false;
      document.getElementById("inpArrDash").checked = false;
    } else if (ev === "proposed" || ev === "correlative") {
      a.dashed = true;
      document.getElementById("inpArrDash").checked = true;
    }
    renderSingleArrowDom(a);
    runScientificQa();
  });
  document.getElementById("inpArrSw").addEventListener("input", evt => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    beginDocumentEdit("slider:inpArrSw");
    markDirty(true);
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    a.stroke_width = parseFloat(evt.target.value);
    document.getElementById("valArrSw").textContent = a.stroke_width.toFixed(2);
    renderSingleArrowDom(a);
  });
  document.getElementById("inpArrHead").addEventListener("input", evt => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    beginDocumentEdit("slider:inpArrHead");
    markDirty(true);
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    a.head_len = parseFloat(evt.target.value);
    a.head_half_w = Number((a.head_len * 0.42).toFixed(2));
    document.getElementById("valArrHead").textContent = a.head_len.toFixed(1);
    renderSingleArrowDom(a);
  });
  bindDocumentEditEnd(document.getElementById("inpArrColor"), "arrow-color", { endOnKeyup: true });
  document.getElementById("inpArrColor").addEventListener("input", evt => {
    if (state.selectedKind !== "arrow" || !state.selectedMeta) return;
    beginDocumentEdit("arrow-color");
    markDirty(true);
    const a = state.cfg.arrows[state.selectedMeta.aIdx];
    a.color = normalizeHexColor(evt.target.value, "#52606D");
    renderSingleArrowDom(a);
  });
  document.getElementById("btnDelArrow").addEventListener("click", deleteSelected);

  // Z-Order & Layer select
  document.getElementById("btnZTop").addEventListener("click", () => moveZOrder("top"));
  document.getElementById("btnZUp").addEventListener("click", () => moveZOrder("up"));
  document.getElementById("btnZDown").addEventListener("click", () => moveZOrder("down"));
  document.getElementById("btnZBottom").addEventListener("click", () => moveZOrder("bottom"));
  document.getElementById("selLayer").addEventListener("change", evt => {
    const lid = evt.target.value;
    if (!state.selectedId || state.selectedKind === "capillary") return;
    const el = document.getElementById(state.selectedId);
    const tl = document.getElementById(lid);
    if (!el || !tl || el.parentElement === tl) return;
    snapshotUndo();
    const oldP = el.parentElement;
    tl.appendChild(el);
    state.layerOverrides[state.selectedId] = lid;
    if (oldP?.id) state.zOrder[oldP.id] = Array.from(oldP.children).map(c => c.getAttribute("id")).filter(Boolean);
    state.zOrder[lid] = Array.from(tl.children).map(c => c.getAttribute("id")).filter(Boolean);
    renderLayerTree();
  });

  // Annotations & QA buttons
  document.getElementById("btnAnnotSelected").addEventListener("click", () => {
    if (!state.selectedId) return;
    const el = document.getElementById(state.selectedId);
    const b = el ? getSvgBBoxInRoot(el) : null;
    const x = b ? b.cx : CANVAS_W * 0.5;
    const y = b ? Math.max(8, b.y - 6) : CANVAS_H * 0.5;
    addAnnotationAt(x, y, state.selectedId);
  });
  bindDocumentEditEnd(document.getElementById("inpAnnotTarget"), "annot-target");
  document.getElementById("inpAnnotTarget").addEventListener("input", evt => {
    const a = state.annotations.find(x => x.id === state.selectedId);
    if (a) {
      beginDocumentEdit("annot-target");
      markDirty(true);
      a.target_id = evt.target.value.trim();
      renderAnnotationsSidebar();
    }
  });
  bindDocumentEditEnd(document.getElementById("inpAnnotNote"), "annot-note");
  document.getElementById("inpAnnotNote").addEventListener("input", evt => {
    const a = state.annotations.find(x => x.id === state.selectedId);
    if (a) {
      beginDocumentEdit("annot-note");
      markDirty(true);
      a.note = evt.target.value;
      renderAnnotationsSidebar();
    }
  });
  document.getElementById("btnDelAnnot").addEventListener("click", deleteSelected);
  document.getElementById("btnAckDelAnnot")?.addEventListener("click", deleteSelected);
  document.getElementById("btnExtReload")?.addEventListener("click", () => performHotReloadFromDisk(false));
  document.getElementById("btnExtSaveAndReload")?.addEventListener("click", () => {
    pendingReloadAfterSaveAs = true;
    saveAsNewFile();
  });
  document.getElementById("btnExtDismiss")?.addEventListener("click", async () => {
    if (latestPollMtimes) knownMtimes = deepClone(latestPollMtimes);
    if (IS_NATIVE) {
      try {
        const api = await getNativeApi();
        const r = await api.ack_watch(BOOT.projectId || "");
        if (r && r.ok && r.mtimes) knownMtimes = deepClone(r.mtimes);
      } catch {
        // ignore transient IPC error
      }
    }
    document.getElementById("externalUpdateBanner")?.classList.remove("show");
  });
  document.getElementById("btnCopyAnnots").addEventListener("click", async () => {
    if (!state.annotations.length) { toast("暂无批注"); return; }
    const txt = state.annotations.map(a => `#${a.num} (${a.x}, ${a.y})${a.target_id ? " [" + a.target_id + "]" : ""}: ${a.note || "(未填写)"}`).join("\n");
    try { await navigator.clipboard.writeText(txt); toast("已复制批注摘要"); }
    catch { prompt("复制批注摘要：", txt); }
  });
  document.getElementById("selQaPreset")?.addEventListener("change", evt => {
    const val = String(evt.target.value || "wide_panel");
    if (QA_PRESETS[val]) {
      activeQaPreset = val;
      runScientificQa();
      toast(`已切换科研质检预设：${QA_PRESETS[val].label}`);
    }
  });
  document.querySelectorAll("[data-qa-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      qaFilter = btn.dataset.qaFilter || "all";
      document.querySelectorAll("[data-qa-filter]").forEach(b => b.classList.toggle("active", b === btn));
      renderQaResults();
    });
  });
  document.getElementById("btnRunQa").addEventListener("click", () => {
    runScientificQa();
    toast("科研质检完成");
  });
}

// Boot
applyLeftDrawerOpen(INIT_DRAWER_OPEN, false);
initCellLibraryUi();
bindUiControls();
initGlobalEvents();
initSceneFromDom(BASE_CFG, false);
runScientificQa();
checkPendingDraft();
if (IS_NATIVE) {
  loadAgentReply(false);
  startExternalWatch();
}
window.addEventListener("resize", fitToViewport);

})();
