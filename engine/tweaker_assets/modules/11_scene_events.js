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
