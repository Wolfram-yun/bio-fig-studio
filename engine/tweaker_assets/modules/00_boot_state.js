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
