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
