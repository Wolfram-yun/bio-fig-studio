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
