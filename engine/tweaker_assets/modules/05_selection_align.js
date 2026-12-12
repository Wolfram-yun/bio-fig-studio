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
