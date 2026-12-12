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
