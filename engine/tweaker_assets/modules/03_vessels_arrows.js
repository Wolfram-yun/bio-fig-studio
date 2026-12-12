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
