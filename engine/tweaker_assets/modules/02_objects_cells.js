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
