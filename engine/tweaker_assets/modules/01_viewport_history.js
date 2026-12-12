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
