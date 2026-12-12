const QA_PRESETS = {
  wide_panel: {
    label: "宽幅机制图",
    minFontPt: 5.0,
    warnFontPt: 5.5,
    maxArrowGapPt: 36,
    maxScale: 1.40,
    minScale: 0.65,
    requireEvidence: false,
  },
  nature_double_column: {
    label: "Nature 双栏",
    minFontPt: 5.2,
    warnFontPt: 5.8,
    maxArrowGapPt: 30,
    maxScale: 1.35,
    minScale: 0.70,
    requireEvidence: false,
  },
  nature_single_column: {
    label: "Nature 单栏",
    minFontPt: 5.5,
    warnFontPt: 6.0,
    maxArrowGapPt: 26,
    maxScale: 1.30,
    minScale: 0.72,
    requireEvidence: false,
  },
  strict_nature: {
    label: "严格投稿自查",
    minFontPt: 5.5,
    warnFontPt: 5.9,
    maxArrowGapPt: 24,
    maxScale: 1.28,
    minScale: 0.75,
    requireEvidence: true,
  },
};

let activeQaPreset = (BOOT.qaRules && BOOT.qaRules.publication_preset && QA_PRESETS[BOOT.qaRules.publication_preset])
  ? BOOT.qaRules.publication_preset
  : "wide_panel";
let qaFilter = "all"; // all | err | warn | selected

function getEffectiveQaRules() {
  const base = QA_PRESETS[activeQaPreset] || QA_PRESETS.wide_panel;
  const ov = (BOOT.qaRules && typeof BOOT.qaRules === "object") ? BOOT.qaRules : {};
  return {
    preset: activeQaPreset,
    label: base.label,
    minFontPt: Number(ov.min_font_pt ?? base.minFontPt),
    warnFontPt: Number(ov.warn_font_pt ?? Math.max(base.warnFontPt, Number(ov.min_font_pt ?? base.minFontPt))),
    maxArrowGapPt: Number(ov.max_arrow_gap_pt ?? base.maxArrowGapPt),
    maxScale: Number(ov.max_cell_scale ?? base.maxScale),
    minScale: Number(ov.min_cell_scale ?? base.minScale),
    requireEvidence: ov.require_evidence_style !== undefined ? Boolean(ov.require_evidence_style) : base.requireEvidence,
    checkArrowEndpoints: ov.require_arrow_endpoints !== undefined ? Boolean(ov.require_arrow_endpoints) : true,
    lockMasterFootprint: ov.lock_master_footprint !== undefined ? Boolean(ov.lock_master_footprint) : true,
    expectedFinalStrokePt: Number(ov.expected_stroke_pt ?? 1.65),
  };
}

function distPointToBox(px, py, b) {
  const dx = Math.max(b.x - px, 0, px - (b.x + b.width));
  const dy = Math.max(b.y - py, 0, py - (b.y + b.height));
  return Math.hypot(dx, dy);
}

function collectAnchorBoxes() {
  const boxes = [];
  const pushEl = el => {
    if (!el || el.style.display === "none") return;
    const b = getSvgBBoxInRoot(el);
    if (b && (b.width > 0.5 || b.height > 0.5)) boxes.push(b);
  };
  Object.keys(state.cellTransforms).forEach(cid => {
    if (!state.deletedCells.includes(cid)) pushEl(document.getElementById(cid));
  });
  Object.keys(state.tumourCells).forEach(tid => {
    if (!state.tumourCells[tid]?.deleted) pushEl(document.getElementById(tid));
  });
  Object.keys(state.labelMeta).forEach(lid => {
    if (!state.labelMeta[lid]?.deleted) pushEl(document.getElementById(lid));
  });
  ["tumour_voronoi_nest", "rt_trefoil_group", "vessel_outer_wall_fill", "vessel_lumen_fill", "tls_b_follicle_wash", "tls_t_zone_crescent_wash"].forEach(id => {
    pushEl(document.getElementById(id));
  });
  return boxes;
}

function runScientificQa() {
  qaIssues = [];
  if (qaOverlay) qaOverlay.innerHTML = "";
  if (!svg) return;
  svg.querySelectorAll(".qa-highlight").forEach(el => el.classList.remove("qa-highlight"));

  const rules = getEffectiveQaRules();
  const presetSel = document.getElementById("selQaPreset");
  if (presetSel && presetSel.value !== activeQaPreset) presetSel.value = activeQaPreset;

  // 1. Font size floor & out-of-bounds labels (preset-aware)
  const labelBoxes = [];
  let fontOk = true;
  Object.entries(state.labelMeta).forEach(([tid, lm]) => {
    if (lm.deleted) return;
    const t = document.getElementById(tid);
    if (!t || t.style.display === "none") return;
    const fs = Number(lm.fontSize || 5.8);
    if (fs < rules.minFontPt) {
      fontOk = false;
      qaIssues.push({
        rule: "font_floor",
        sev: "err",
        title: `字号低于 ${rules.minFontPt.toFixed(1)} pt 底线 (${fs.toFixed(1)} pt)`,
        detail: `预设「${rules.label}」下文字 ${tid}: "${(lm.lines || []).join(" ")}" 缩印将难以辨认。`,
        targetId: tid,
      });
    } else if (fs < rules.warnFontPt) {
      qaIssues.push({
        rule: "font_floor",
        sev: "warn",
        title: `副标签字号偏小 (${fs.toFixed(1)} pt < ${rules.warnFontPt.toFixed(1)} pt)`,
        detail: `文字 ${tid}: "${(lm.lines || []).join(" ")}"，建议微调至 ≥ ${rules.warnFontPt.toFixed(1)} pt。`,
        targetId: tid,
      });
    }
    const b = getSvgBBoxInRoot(t);
    if (b) {
      labelBoxes.push({ id: tid, b, text: (lm.lines || []).join(" ") });
      if (b.x < 1 || b.y < 1 || b.x + b.width > CANVAS_W - 1 || b.y + b.height > CANVAS_H - 1) {
        qaIssues.push({
          rule: "label_oob",
          sev: "warn",
          title: `文字逼近或超出画布边界`,
          detail: `${tid} 边界 [${b.x.toFixed(1)}, ${b.y.toFixed(1)}] 超出 ${CANVAS_W}×${CANVAS_H} pt。`,
          targetId: tid,
        });
      }
    }
  });
  if (fontOk) {
    qaIssues.push({
      rule: "font_floor",
      sev: "ok",
      title: `字号底线检查通过（${rules.label}）`,
      detail: `全部可见标签字号均 ≥ ${rules.minFontPt.toFixed(1)} pt。`,
    });
  }

  // 2. Label-label overlap check
  let overlapCnt = 0;
  for (let i = 0; i < labelBoxes.length; i++) {
    for (let j = i + 1; j < labelBoxes.length; j++) {
      const a = labelBoxes[i].b, b = labelBoxes[j].b;
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox > 1.0 && oy > 1.0) {
        overlapCnt++;
        qaIssues.push({
          rule: "label_overlap",
          sev: "warn",
          title: `文字框相互重叠 (${labelBoxes[i].id} ↔ ${labelBoxes[j].id})`,
          detail: `重叠区域约 ${ox.toFixed(1)}×${oy.toFixed(1)} pt，建议微调拉开呼吸空间。`,
          targetId: labelBoxes[i].id,
          box: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w: ox, h: oy },
        });
      }
    }
  }
  if (overlapCnt === 0) {
    qaIssues.push({ rule: "label_overlap", sev: "ok", title: "文字之间零重叠", detail: `已扫描 ${labelBoxes.length} 处文字框。` });
  }

  // 3. Cells out of bounds + Master footprint scale lock + Stroke unit contract
  let oobCells = 0;
  let scaleOutliers = 0;
  let strokeOutliers = 0;
  Object.entries(state.cellTransforms).forEach(([cid, tr]) => {
    if (state.deletedCells.includes(cid)) return;
    const cx = tr.cx0 + tr.dx, cy = tr.cy0 + tr.dy;
    if (cx < 4 || cy < 4 || cx > CANVAS_W - 4 || cy > CANVAS_H - 4) {
      oobCells++;
      qaIssues.push({
        rule: "cell_oob",
        sev: "warn",
        title: `细胞越出画布边界 (${cid})`,
        detail: `中心位于 (${cx.toFixed(1)}, ${cy.toFixed(1)}) pt。`,
        targetId: cid,
      });
    }
    if (rules.lockMasterFootprint && (tr.scale > rules.maxScale || tr.scale < rules.minScale)) {
      scaleOutliers++;
      qaIssues.push({
        rule: "footprint_scale",
        sev: "warn",
        title: `细胞缩放偏离母版比例 (${cid}: ${tr.scale.toFixed(2)}x)`,
        detail: `建议保持在 ${rules.minScale.toFixed(2)}x–${rules.maxScale.toFixed(2)}x 内，避免以单个细胞大小表达数量或权重。`,
        targetId: cid,
      });
    }
    const sp = Number(tr.strokePt || 0.9);
    if (sp > 0 && (sp < 0.70 || sp > 1.15)) {
      strokeOutliers++;
      qaIssues.push({
        rule: "stroke_contract",
        sev: "warn",
        title: `细胞画布描边偏离规范 (${cid}: ${sp.toFixed(2)} pt)`,
        detail: `画布工作坐标描边推荐 0.75–1.05 pt（对应 Illustrator 定稿统一 ${rules.expectedFinalStrokePt.toFixed(2)} pt）。`,
        targetId: cid,
      });
    }
  });
  if (oobCells === 0) qaIssues.push({ rule: "cell_oob", sev: "ok", title: "细胞均在画布安全区内", detail: "无越界游离细胞。" });
  if (rules.lockMasterFootprint && scaleOutliers === 0) {
    qaIssues.push({ rule: "footprint_scale", sev: "ok", title: "细胞母版比例一致", detail: `所有细胞均在 ${rules.minScale.toFixed(2)}x–${rules.maxScale.toFixed(2)}x 安全区间内。` });
  }
  if (strokeOutliers === 0) {
    qaIssues.push({
      rule: "stroke_contract",
      sev: "ok",
      title: "母版描边单位契约一致",
      detail: `画布源描边与 Illustrator 定稿目标（${rules.expectedFinalStrokePt.toFixed(2)} pt）换算无异常。`,
    });
  }

  // 4. Route A net lumen clearance check
  if (hasRouteAVessel()) {
    const vw = getVesselWidths();
    const netTrunk = 2 * vw.trunkEnd - 2 * (vw.wallT + vw.flatThick);
    const netHev = 2 * vw.upperEnd - 2 * (vw.wallT + vw.hevThick);
    const netTum = 2 * vw.lowerEnd - 2 * (vw.wallT + vw.flatThick);
    const minNet = Math.min(netTrunk, netHev, netTum);
    const circCells = Object.entries(state.cellTransforms).filter(([cid, tr]) => {
      if (state.deletedCells.includes(cid)) return false;
      const st = (tr.stem || "").toLowerCase();
      return st.includes("mono_circulating") || st.includes("rbc");
    });
    let pinchCnt = 0;
    circCells.forEach(([cid, tr]) => {
      const effW = tr.baseTargetW * tr.scale;
      if (effW > netTrunk - 0.8) {
        pinchCnt++;
        qaIssues.push({
          rule: "lumen_clearance",
          sev: "err",
          title: `腔内细胞可能压壁 (${cid})`,
          detail: `细胞宽 ${effW.toFixed(1)} pt 逼近主干净腔宽 ${netTrunk.toFixed(1)} pt。`,
          targetId: cid,
        });
      }
    });
    if (netHev < 11.0) {
      qaIssues.push({
        rule: "lumen_clearance",
        sev: "warn",
        title: `上支 HEV 末段净腔偏窄 (${netHev.toFixed(1)} pt)`,
        detail: `半宽 ${vw.upperEnd} pt、HEV 内皮厚 ${vw.hevThick} pt，建议保留 ≥ 11 pt 净腔。`,
        targetId: "routeA_y_vessel",
      });
    }
    if (pinchCnt === 0 && minNet >= 11.0) {
      qaIssues.push({
        rule: "lumen_clearance",
        sev: "ok",
        title: "血管净腔宽校准通过",
        detail: `主干 ${netTrunk.toFixed(1)} / HEV ${netHev.toFixed(1)} / 肿瘤支 ${netTum.toFixed(1)} pt，${circCells.length} 颗循环细胞均具呼吸间隙。`,
      });
    }
  }

  // 5. Arrow endpoint anchoring + 6. Evidence line-style consistency
  const arrows = Array.isArray(state.cfg.arrows) ? state.cfg.arrows : [];
  if (arrows.length) {
    const anchorBoxes = rules.checkArrowEndpoints ? collectAnchorBoxes() : [];
    let danglingCnt = 0;
    let evidenceWarnCnt = 0;
    arrows.forEach(a => {
      if (!a || !Array.isArray(a.pts) || a.pts.length < 2) return;
      if (rules.checkArrowEndpoints && anchorBoxes.length) {
        const pStart = a.pts[0];
        const pEnd = a.pts[a.pts.length - 1];
        const dStart = Math.min(...anchorBoxes.map(b => distPointToBox(pStart[0], pStart[1], b)));
        const dEnd = Math.min(...anchorBoxes.map(b => distPointToBox(pEnd[0], pEnd[1], b)));
        if (dStart > rules.maxArrowGapPt || dEnd > rules.maxArrowGapPt) {
          danglingCnt++;
          const which = (dStart > rules.maxArrowGapPt && dEnd > rules.maxArrowGapPt)
            ? "起/终点均悬空"
            : (dStart > rules.maxArrowGapPt ? `起点距最近对象 ${dStart.toFixed(1)} pt` : `箭尖距最近对象 ${dEnd.toFixed(1)} pt`);
          qaIssues.push({
            rule: "arrow_endpoint",
            sev: "warn",
            title: `机制箭头可能悬空 (${a.id})`,
            detail: `${which}（阈值 ${rules.maxArrowGapPt} pt），请核对起止锚定对象。`,
            targetId: a.id,
          });
        }
      }
      const ev = String(a.evidence || "").trim().toLowerCase();
      if (ev === "established" && a.dashed) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头线型与证据冲突 (${a.id})`,
          detail: "已标注为「已证实 (established)」，规范建议使用实线而非虚线。",
          targetId: a.id,
        });
      } else if ((ev === "proposed" || ev === "correlative") && !a.dashed) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头线型与证据冲突 (${a.id})`,
          detail: `已标注为「${ev}」，规范建议使用虚线表示推测或相关性。`,
          targetId: a.id,
        });
      } else if (rules.requireEvidence && !ev) {
        evidenceWarnCnt++;
        qaIssues.push({
          rule: "evidence_style",
          sev: "warn",
          title: `箭头缺少证据级别标注 (${a.id})`,
          detail: "严格投稿模式下建议在右侧箭头属性中标注「已证实 / 推测 / 相关性」。",
          targetId: a.id,
        });
      }
    });
    if (rules.checkArrowEndpoints && danglingCnt === 0) {
      qaIssues.push({ rule: "arrow_endpoint", sev: "ok", title: "机制箭头端点锚定正常", detail: `已扫描 ${arrows.length} 条箭头，无明显悬空端点。` });
    }
    if (evidenceWarnCnt === 0) {
      qaIssues.push({ rule: "evidence_style", sev: "ok", title: "箭头证据线型无冲突", detail: `已核验 ${arrows.length} 条箭头的实/虚线与证据元数据。` });
    }
  }

  renderQaResults();
}

function renderQaResults() {
  const errCnt = qaIssues.filter(i => i.sev === "err").length;
  const warnCnt = qaIssues.filter(i => i.sev === "warn").length;
  const okCnt = qaIssues.filter(i => i.sev === "ok").length;
  const errEl = document.getElementById("qaErrCnt");
  const warnEl = document.getElementById("qaWarnCnt");
  const okEl = document.getElementById("qaPassCnt");
  if (errEl) errEl.textContent = String(errCnt);
  if (warnEl) warnEl.textContent = String(warnCnt);
  if (okEl) okEl.textContent = String(okCnt);
  updateQaTabBadge();

  const host = document.getElementById("qaList");
  if (!host) return;
  host.innerHTML = "";
  const visible = qaIssues.filter(item => {
    if (qaFilter === "err") return item.sev === "err";
    if (qaFilter === "warn") return item.sev === "warn";
    if (qaFilter === "selected") return Boolean(state.selectedId && item.targetId === state.selectedId);
    return true;
  });
  if (!visible.length) {
    host.innerHTML = `<div class="hint" style="padding:8px 4px; text-align:center;">${qaFilter === "selected" ? "当前选中对象无质检提醒" : "当前筛选条件下无质检条目"}</div>`;
  }
  visible.forEach(item => {
    const div = document.createElement("div");
    div.className = `qa-item sev-${item.sev}`;
    div.innerHTML = `<div style="font-weight:600; color:var(--text);">${escapeHtml(item.title)}</div><div class="hint">${escapeHtml(item.detail)}</div>`;
    if (item.targetId) {
      div.addEventListener("click", () => {
        if (item.targetId === "routeA_y_vessel") {
          selectSingle("routeA_y_vessel", "vessel");
          switchRightTab("props");
        } else {
          const aIdx = (state.cfg.arrows || []).findIndex(a => a && a.id === item.targetId);
          if (aIdx >= 0) {
            selectSingle(item.targetId, "arrow", { aIdx });
            switchRightTab("props");
          } else {
            const k = getElementKind(item.targetId);
            if (k) {
              selectSingle(item.targetId, k);
              document.getElementById(item.targetId)?.classList.add("qa-highlight");
              setTimeout(() => document.getElementById(item.targetId)?.classList.remove("qa-highlight"), 2000);
            }
          }
        }
      });
    }
    host.appendChild(div);
  });

  if (qaOverlay) {
    qaOverlay.innerHTML = "";
    if (showQaOverlay) {
      qaIssues.forEach(item => {
        if (item.sev === "ok" || !item.targetId) return;
        const el = document.getElementById(item.targetId);
        const b = item.box ? { x: item.box.x, y: item.box.y, width: item.box.w, height: item.box.h } : (el ? getSvgBBoxInRoot(el) : null);
        if (!b) return;
        const r = document.createElementNS(NS, "rect");
        r.setAttribute("x", (b.x - 2).toFixed(1)); r.setAttribute("y", (b.y - 2).toFixed(1));
        r.setAttribute("width", (b.width + 4).toFixed(1)); r.setAttribute("height", (b.height + 4).toFixed(1));
        r.setAttribute("fill", item.sev === "err" ? "rgba(220,38,38,0.12)" : "rgba(217,119,6,0.12)");
        r.setAttribute("stroke", item.sev === "err" ? "#DC2626" : "#D97706");
        r.setAttribute("stroke-width", "1.1"); r.setAttribute("stroke-dasharray", "2.5,1.5");
        qaOverlay.appendChild(r);
      });
    }
  }
}
