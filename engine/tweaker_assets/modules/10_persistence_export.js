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
