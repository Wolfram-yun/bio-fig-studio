// =========================================================================
// 10. Annotations & Real-Time Scientific QA
// =========================================================================
function genAnnotUid(num) {
  const rnd = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0");
  return `a${num}_${rnd}`;
}

function ensureAnnotUids(list) {
  (list || []).forEach((a, idx) => {
    if (!a || typeof a !== "object") return;
    if (!a.num) a.num = idx + 1;
    if (!a.id) a.id = `annot_${a.num}`;
    if (!a.uid) a.uid = genAnnotUid(a.num);
  });
}

function getAnnotReply(a) {
  if (!a) return null;
  if (a.uid && replyByUid[a.uid]) return replyByUid[a.uid];
  if (a.id && replyByUid[a.id]) return replyByUid[a.id];
  return null;
}

function getCompactQaJson() {
  const list = qaIssues
    .filter(i => i.sev === "err" || i.sev === "warn")
    .map(i => ({ rule: i.rule || "", sev: i.sev, title: i.title || "", target_id: i.targetId || "" }));
  return JSON.stringify(list);
}

async function loadAgentReply(showToast = false) {
  if (!IS_NATIVE) return;
  try {
    const api = await getNativeApi();
    const res = await api.read_reply(BOOT.projectId || "");
    const nextMap = {};
    let staleReply = false;
    if (res && res.ok) {
      if (res.handoff_saved_at) lastHandoffSavedAt = String(res.handoff_saved_at);
      if (res.handoff_revision) lastHandoffRev = String(res.handoff_revision);
    }
    if (res && res.ok && res.exists && res.reply && Array.isArray(res.reply.items)) {
      const replyRev = String(res.reply.for_revision || "");
      const handoffRev = String(res.handoff_revision || "");
      staleReply = Boolean(replyRev && handoffRev && replyRev !== handoffRev);
      res.reply.items.forEach(it => {
        if (!it || typeof it !== "object") return;
        const key = String(it.uid || it.id || "").trim();
        if (key) nextMap[key] = staleReply ? Object.assign({}, it, { __stale: true }) : it;
      });
      if (typeof res.mtime === "number" && res.mtime > 0) {
        knownMtimes.reply = res.mtime;
      }
    }
    replyByUid = nextMap;
    rebuildAnnotationsSvg();
    renderAnnotationsSidebar();
    updateAgentSyncUi();
    if (showToast && Object.keys(nextMap).length) {
      toast(
        staleReply
          ? "已收到 Agent 回执（针对旧版交接单，可能已过期）"
          : "已收到 Agent 批注回执，对应图钉已更新状态",
        2600
      );
    }
  } catch {
    // ignore transient IPC error
  }
}

function showExternalUpdateBanner(mtimes) {
  latestPollMtimes = mtimes || latestPollMtimes;
  const banner = document.getElementById("externalUpdateBanner");
  const txt = document.getElementById("extBannerText");
  const btnSaveReload = document.getElementById("btnExtSaveAndReload");
  const btnReload = document.getElementById("btnExtReload");
  if (!banner) return;
  if (isDirty) {
    if (txt) txt.textContent = "外部图文件已更新，但当前画布有未保存修改：";
    if (btnSaveReload) btnSaveReload.classList.remove("hidden");
    if (btnReload) btnReload.textContent = "放弃本地修改并刷新";
  } else {
    if (txt) txt.textContent = "检测到 Agent 已更新图文件，点击一键热刷新。";
    if (btnSaveReload) btnSaveReload.classList.add("hidden");
    if (btnReload) btnReload.textContent = "一键热刷新";
  }
  banner.classList.add("show");
}

async function performHotReloadFromDisk(skipConfirm = false) {
  if (!IS_NATIVE) return;
  if (!skipConfirm && isDirty && !confirm("确认放弃当前未保存的本地修改，热刷新为磁盘上的最新图稿？")) return;
  try {
    const api = await getNativeApi();
    const r = await api.reload_project_payload(BOOT.projectId || "", currentFixedFile);
    if (!r || !r.ok) throw new Error((r && r.error) || "热刷新失败");
    document.getElementById("svgHost").innerHTML = r.svg_inline;
    BASE_CFG = deepClone(r.cfg || {});
    initSceneFromDom(BASE_CFG, true);
    runScientificQa();
    markDirty(false);
    clearDraft();
    applyNativeSyncMeta(r);
    externalConflict = false;
    document.getElementById("externalUpdateBanner")?.classList.remove("show");
    const sd = document.getElementById("statusDraft");
    if (sd) sd.textContent = "已同步到磁盘最新图稿";
    refreshLiveVersionsList();
    await loadAgentReply(false);
    toast("已热刷新为最新图稿", 2400);
  } catch (err) {
    toast("热刷新失败: " + err.message, 3200);
  }
}

function startExternalWatch() {
  if (!IS_NATIVE || watchTimer) return;
  watchTimer = setInterval(async () => {
    if (watchInFlight) return;
    watchInFlight = true;
    const seqBefore = revisionSeq;
    try {
      const api = await getNativeApi();
      const res = await api.poll_changes(BOOT.projectId || "", knownMtimes);
      if (!res || !res.ok) return;
      const changed = Array.isArray(res.changed) ? res.changed : [];
      if (changed.includes("reply")) {
        if (res.mtimes) knownMtimes.reply = res.mtimes.reply;
        await loadAgentReply(true);
      }
      // A local write may have completed while this poll was in flight; ignore stale content reports.
      if (revisionSeq === seqBefore) {
        const contentChanged = changed.filter(k => ["svg", "config", "working", "autosave"].includes(k));
        if (contentChanged.length) {
          if (res.mtimes) knownMtimes = deepClone(res.mtimes);
          // Adopt the remote revision so an explicitly confirmed save can proceed; the confirm gate
          // prevents any silent overwrite of the external change.
          if (typeof res.revision === "string" && res.revision) currentRevision = res.revision;
          externalConflict = true;
          lastExtChangedKeys = contentChanged.slice();
          const sd = document.getElementById("statusDraft");
          if (sd) sd.textContent = `外部已更新 (${contentChanged.join("/")})，保存前需确认`;
          updateAgentSyncUi();
          showExternalUpdateBanner(res.mtimes || {});
        }
      }
      const cmd = res.inbox_cmd || null;
      if (cmd && cmd.action === "open_project" && cmd.project_id) {
        if (cmd.project_id === (BOOT.projectId || "")) {
          toast("已在当前图工作台", 1800);
        } else if (!isDirty || confirm(`外部命令请求切换到「${cmd.title || cmd.project_id}」，当前图有未保存修改，确定切换吗？`)) {
          toast("正在切换到: " + (cmd.title || cmd.project_id));
          await api.open_project(cmd.project_id);
        } else {
          toast("已取消切换（当前图有未保存修改）", 2200);
        }
      } else if (cmd && cmd.action === "open_hub") {
        if (!isDirty || confirm("外部命令请求返回项目总台，当前图有未保存修改，确定返回吗？")) {
          await api.open_hub(cmd.tab || "projects");
        }
      }
    } catch {
      // ignore transient errors
    } finally {
      watchInFlight = false;
    }
  }, 2000);
}

function addAnnotationAt(x, y, targetId = "") {
  snapshotUndo();
  const num = state.annotSeq++;
  const aid = `annot_${num}`;
  const uid = genAnnotUid(num);
  state.annotations.push({ num, id: aid, uid, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), target_id: targetId || "", note: "" });
  state.showAnnots = true;
  selectSingle(aid, "annot");
  switchRightTab("qa");
  rebuildAnnotationsSvg();
  renderAnnotationsSidebar();
  setTool("select");
  setTimeout(() => document.getElementById("inpAnnotNote")?.focus(), 40);
}

function rebuildAnnotationsSvg() {
  if (!annotsOverlay) return;
  annotsOverlay.innerHTML = "";
  const btnT = document.getElementById("btnToggleAnnots");
  if (btnT) {
    btnT.textContent = `批注 (${state.annotations.length})`;
    btnT.classList.toggle("active-orange", state.showAnnots);
  }
  updateQaTabBadge();
  if (!state.showAnnots) return;
  state.annotations.forEach(a => {
    const rep = getAnnotReply(a);
    const status = rep ? String(rep.status || "").toLowerCase() : "";
    const meta = REPLY_STAGE_META[status] || null;
    const pinFill = meta ? meta.pinFill : "#EA580C";
    const g = document.createElementNS(NS, "g");
    g.setAttribute("id", a.id);
    g.setAttribute("transform", `translate(${a.x.toFixed(2)},${a.y.toFixed(2)})`);
    g.classList.add("annot-pin");
    if (state.selectedKind === "annot" && state.selectedId === a.id) g.classList.add("selected-annot");
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("r", "5.2"); c.setAttribute("fill", pinFill); c.setAttribute("stroke", "#FFFFFF"); c.setAttribute("stroke-width", "1.1");
    g.appendChild(c);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("text-anchor", "middle"); t.setAttribute("dy", "2.1");
    t.setAttribute("font-size", "6.2"); t.setAttribute("font-weight", "700"); t.setAttribute("fill", "#FFFFFF");
    t.textContent = String(a.num);
    g.appendChild(t);
    g.addEventListener("pointerdown", evt => {
      if (currentTool !== "select" || spaceHeld) return;
      evt.stopPropagation(); evt.preventDefault();
      selectSingle(a.id, "annot");
      switchRightTab("qa");
      const startPt = clientToSvgPt(evt.clientX, evt.clientY);
      activeDrag = { kind: "annot", id: a.id, startPt, origX: a.x, origY: a.y, dragSnapshotPending: true };
    });
    annotsOverlay.appendChild(g);
  });
}

function renderAnnotationsSidebar() {
  const list = document.getElementById("annotList");
  const hint = document.getElementById("annotEmptyHint");
  const ed = document.getElementById("annotEditor");
  const repBox = document.getElementById("annotReplyBox");
  if (!list) return;
  list.innerHTML = "";
  hint.classList.toggle("hidden", state.annotations.length > 0);
  const selA = (state.selectedKind === "annot") ? state.annotations.find(a => a.id === state.selectedId) : null;
  ed.classList.toggle("hidden", !selA);
  if (selA) {
    document.getElementById("annotPinTitle").textContent = `#${selA.num} [${selA.uid || selA.id}] (${selA.x}, ${selA.y})`;
    document.getElementById("inpAnnotTarget").value = selA.target_id || "";
    document.getElementById("inpAnnotNote").value = selA.note || "";
    const rep = getAnnotReply(selA);
    if (repBox) {
      if (rep) {
        const st = String(rep.status || "").toLowerCase();
        const badge = document.getElementById("annotReplyStatus");
        const chgEl = document.getElementById("annotReplyChanged");
        const rsnEl = document.getElementById("annotReplyReason");
        if (badge) {
          const meta = REPLY_STAGE_META[st] || null;
          const staleTag = rep.__stale ? "（旧版回执）" : "";
          badge.textContent = (meta ? meta.label : st) + staleTag;
          badge.className = "reply-badge " + (!rep.__stale && meta ? meta.cls : "rejected");
        }
        if (chgEl) {
          const cids = Array.isArray(rep.changed_ids) ? rep.changed_ids.filter(Boolean) : [];
          chgEl.textContent = cids.length ? cids.join(", ") : "";
          chgEl.classList.toggle("hidden", !cids.length);
        }
        if (rsnEl) {
          const staleNote = rep.__stale ? "该回执针对旧版交接单，可能已过期。" : "";
          rsnEl.textContent = rep.reason
            ? `说明：${staleNote}${rep.reason}`
            : (st === "done"
                ? `${staleNote}Agent 已按要求更新，确认无误后可删除此批注。`
                : (st === "working" ? `${staleNote}Agent 正在处理该批注。` : staleNote));
        }
        repBox.classList.remove("hidden");
      } else {
        repBox.classList.add("hidden");
      }
    }
  } else if (repBox) {
    repBox.classList.add("hidden");
  }
  state.annotations.forEach(a => {
    const rep = getAnnotReply(a);
    const st = rep ? String(rep.status || "").toLowerCase() : "";
    const meta = REPLY_STAGE_META[st] || null;
    const div = document.createElement("div");
    div.className = "annot-item" + (selA && selA.id === a.id ? " active" : "") + (meta ? ` reply-${meta.cls}` : "");
    const stTag = meta ? meta.tag : "";
    const staleTag = (rep && rep.__stale) ? "[旧版回执] " : "";
    const rsnTag = (rep && rep.reason) ? ` -> ${rep.reason}` : "";
    div.textContent = `${staleTag}${stTag}#${a.num} (${a.x},${a.y})${a.target_id ? " [" + a.target_id + "]" : ""}: ${a.note || "(未填写)"}${rsnTag}`;
    div.addEventListener("click", () => { selectSingle(a.id, "annot"); });
    list.appendChild(div);
  });
  updateAgentSyncUi();
}

function updateQaTabBadge() {
  const badge = document.getElementById("qaTabBadge");
  if (!badge) return;
  const errWarn = qaIssues.filter(i => i.sev === "err" || i.sev === "warn").length;
  const total = errWarn + state.annotations.length;
  badge.textContent = String(total);
  badge.classList.toggle("warn", errWarn > 0);
}
