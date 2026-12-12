/* BioFig Studio Unified Hub & Cell Master Gallery Controller (v2.2) */
(() => {
"use strict";

const BOOT = JSON.parse(document.getElementById("hubBootstrap")?.textContent || "{}");
let hubState = {
  theme: BOOT.defaultTheme || "dark",
  scan_roots: [],
  master_dir: "",
  projects: [],
  master_cells: []
};
let activeCat = "全部";

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg, ms = 2200) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), ms);
}

function getNativeApi() {
  if (window.pywebview && window.pywebview.api) return Promise.resolve(window.pywebview.api);
  return new Promise((resolve, reject) => {
    let done = false;
    const onReady = () => {
      if (done) return;
      done = true;
      resolve(window.pywebview && window.pywebview.api ? window.pywebview.api : null);
    };
    window.addEventListener("pywebviewready", onReady, { once: true });
    setTimeout(() => {
      if (!done) {
        done = true;
        if (window.pywebview && window.pywebview.api) resolve(window.pywebview.api);
        else reject(new Error("未连接到 BioFig Studio 原生后端"));
      }
    }, 3000);
  });
}

function applyTheme(theme, persist = false) {
  const t = theme === "light" ? "light" : "dark";
  hubState.theme = t;
  document.documentElement.setAttribute("data-theme", t);
  const btn = document.getElementById("btnThemeToggle");
  if (btn) {
    const sp = btn.querySelector("span");
    const txt = t === "dark" ? "浅色主题" : "深色主题";
    if (sp) sp.textContent = txt;
    else btn.textContent = txt;
  }
  if (persist) {
    try { localStorage.setItem("biofig_theme", t); } catch {}
    if (window.pywebview?.api?.set_theme) {
      try { window.pywebview.api.set_theme(t); } catch {}
    }
  }
}

function switchTab(tab) {
  const isGallery = tab === "gallery";
  document.getElementById("navProjects").classList.toggle("active", !isGallery);
  document.getElementById("navGallery").classList.toggle("active", isGallery);
  document.getElementById("viewProjects").classList.toggle("active", !isGallery);
  document.getElementById("viewGallery").classList.toggle("active", isGallery);
}

function renderScanRoots() {
  const host = document.getElementById("rootsList");
  if (!host) return;
  host.innerHTML = "";
  const roots = hubState.scan_roots || [];
  if (!roots.length) {
    host.innerHTML = `<div style="font-size:11px; color:var(--text-muted); padding:4px;">暂未配置扫描目录</div>`;
    return;
  }
  roots.forEach(r => {
    const row = document.createElement("div");
    row.className = "root-chip";
    row.innerHTML = `<span class="root-path" title="${escapeHtml(r)}">${escapeHtml(r)}</span><button class="root-del" type="button" title="移除该扫描目录">×</button>`;
    row.querySelector(".root-del").addEventListener("click", async () => {
      try {
        const api = await getNativeApi();
        const st = await api.remove_scan_root(r);
        if (st && st.ok) { applyHubState(st); toast("已移除扫描目录"); }
      } catch (e) { toast("操作失败: " + e.message); }
    });
    host.appendChild(row);
  });
}

function renderProjects() {
  const grid = document.getElementById("projectGrid");
  if (!grid) return;
  const q = (document.getElementById("inpProjSearch")?.value || "").trim().toLowerCase();
  const list = (hubState.projects || []).filter(p => {
    if (!q) return true;
    return (
      String(p.title || "").toLowerCase().includes(q) ||
      String(p.work_dir || "").toLowerCase().includes(q) ||
      String(p.svg_name || "").toLowerCase().includes(q)
    );
  });
  document.getElementById("cntProjects").textContent = String((hubState.projects || []).length);

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
      <div style="font-size:14px; font-weight:700; margin-bottom:6px; color:var(--text);">未匹配到机制图项目</div>
      <div>点击右上角「+ 打开任意 SVG（批注模式）」，或在左侧添加新的工作区扫描目录。</div>
    </div>`;
    return;
  }

  grid.innerHTML = "";
  list.forEach(p => {
    const card = document.createElement("article");
    card.className = "project-card";
    const badgesHtml = (p.badges || [])
      .map(b => `<span class="badge ${escapeHtml(b.tone || "slate")}">${escapeHtml(b.text)}</span>`)
      .join("");
    const dimTag = `${p.canvas_pt?.[0] || 600}×${p.canvas_pt?.[1] || 320} pt`;
    const thumbHtml = p.thumb_url
      ? `<img loading="lazy" src="${escapeHtml(p.thumb_url)}" alt="${escapeHtml(p.title)}" onerror="this.style.display='none'">`
      : (p.thumb_svg || `<div style="color:#64748B; font-size:12px;">SVG 预览不可用</div>`);
    card.innerHTML = `
      <div class="proj-preview" title="点击进入交互排版工作台">
        ${thumbHtml}
        <span class="proj-size-tag">${escapeHtml(dimTag)}</span>
      </div>
      <div class="proj-body">
        <div class="proj-title-row">
          <div class="proj-title">${escapeHtml(p.title)}</div>
        </div>
        <div class="badge-row">${badgesHtml}</div>
        <div class="proj-meta">
          <div class="proj-path" title="${escapeHtml(p.svg_path)}">${escapeHtml(p.work_dir)}</div>
          <div>主图: ${escapeHtml(p.svg_name)} · 历史快照: ${p.versions_count || 0} · 更新: ${escapeHtml(p.mtime_str || "")}</div>
        </div>
        <div class="proj-actions">
          <button class="btn primary sm" data-act="open" type="button" style="flex:1;">进入工作台</button>
          <button class="btn icon-sm tip-top" data-act="offline" type="button" aria-label="导出离线 HTML" data-tip="导出零依赖单文件离线 HTML">
            <svg class="ic sm"><use href="#ic-export"></use></svg>
          </button>
          <button class="btn icon-sm tip-top tip-right" data-act="folder" type="button" aria-label="打开所在目录" data-tip="在资源管理器中打开所在目录">
            <svg class="ic sm"><use href="#ic-folder"></use></svg>
          </button>
        </div>
      </div>
    `;
    const openFn = async () => {
      try {
        const api = await getNativeApi();
        toast("正在载入工作台: " + p.title);
        const res = await api.open_project(p.id);
        if (res && !res.ok) toast("打开失败: " + (res.error || "未知错误"), 3500);
      } catch (e) { toast("打开失败: " + e.message, 3500); }
    };
    card.querySelector(".proj-preview").addEventListener("click", openFn);
    card.querySelector('[data-act="open"]').addEventListener("click", openFn);
    card.querySelector('[data-act="offline"]').addEventListener("click", async () => {
      try {
        const api = await getNativeApi();
        const res = await api.export_offline_html_dialog(p.id);
        if (res && res.ok) toast("已导出离线 HTML: " + res.filename);
        else if (res && !res.cancelled) toast("导出失败: " + (res.error || "未知错误"), 3200);
      } catch (e) { toast("导出失败: " + e.message); }
    });
    card.querySelector('[data-act="folder"]').addEventListener("click", async () => {
      try {
        const api = await getNativeApi();
        await api.open_in_explorer(p.work_dir);
      } catch (e) { toast("打开目录失败: " + e.message); }
    });
    grid.appendChild(card);
  });
}

function renderGallery() {
  const cells = hubState.master_cells || [];
  document.getElementById("cntCells").textContent = String(cells.length);
  const desc = document.getElementById("masterDirDesc");
  if (desc) {
    desc.textContent = hubState.master_dir
      ? `当前母版库：${hubState.master_dir}（共 ${cells.length} 个均宽 1.65 pt 矢量母版）`
      : "未检测到母版库目录，请点击右侧「更换母版目录」指定 SVG 目录。";
  }

  // Category chips
  const cats = ["全部"];
  cells.forEach(c => { if (c.category && !cats.includes(c.category)) cats.push(c.category); });
  if (!cats.includes(activeCat)) activeCat = "全部";
  const chipsHost = document.getElementById("galleryCatChips");
  chipsHost.innerHTML = "";
  cats.forEach(cat => {
    const cnt = cat === "全部" ? cells.length : cells.filter(c => c.category === cat).length;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cat-chip" + (cat === activeCat ? " active" : "");
    b.textContent = `${cat} (${cnt})`;
    b.addEventListener("click", () => { activeCat = cat; renderGallery(); });
    chipsHost.appendChild(b);
  });

  const q = (document.getElementById("inpCellSearch")?.value || "").trim().toLowerCase();
  const filtered = cells.filter(c => {
    if (activeCat !== "全部" && c.category !== activeCat) return false;
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.stem.toLowerCase().includes(q) || c.category.toLowerCase().includes(q);
  });
  document.getElementById("galleryCountHint").textContent = `显示 ${filtered.length} / ${cells.length} 个母版`;

  const grid = document.getElementById("galleryGrid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">没有匹配的细胞母版</div>`;
    return;
  }
  grid.innerHTML = "";
  filtered.forEach(c => {
    const tb = c.tight_bbox || [0, 0, 100, 100];
    const bw = Math.max(1, tb[2] - tb[0]);
    const bh = Math.max(1, tb[3] - tb[1]);
    const pad = Math.max(bw, bh) * 0.08;
    const vbStr = `${(tb[0] - pad).toFixed(1)} ${(tb[1] - pad).toFixed(1)} ${(bw + pad * 2).toFixed(1)} ${(bh + pad * 2).toFixed(1)}`;
    const card = document.createElement("div");
    card.className = "cell-card";
    card.innerHTML = `
      <div class="cell-well">
        <svg viewBox="${vbStr}" xmlns="http://www.w3.org/2000/svg">${c.inner_svg}</svg>
      </div>
      <div class="cell-info">
        <div class="cell-cn">${escapeHtml(c.name)}</div>
        <div class="cell-stem" title="${escapeHtml(c.stem)}">${escapeHtml(c.stem)}</div>
        <div class="cell-specs">
          <span class="spec-tag" title="Gate 1 真实胞体默认宽">宽 ${Number(c.default_w || 18).toFixed(1)} pt</span>
          <span class="spec-tag" title="紧致高宽比">比 ${(bh / bw).toFixed(2)}</span>
          <button class="btn icon-xs tip-top tip-right" type="button" data-copy="1" aria-label="复制母版 ID" data-tip="复制母版 ID">
            <svg class="ic sm"><use href="#ic-copy"></use></svg>
          </button>
        </div>
      </div>
    `;
    card.querySelector('[data-copy="1"]').addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(c.stem);
        toast(`已复制母版 ID：${c.stem}`);
      } catch {
        toast(c.stem);
      }
    });
    grid.appendChild(card);
  });
}

function applyHubState(st) {
  hubState = st;
  applyTheme(st.theme || "dark", false);
  renderScanRoots();
  renderProjects();
  renderGallery();
}

async function refreshFromBackend() {
  try {
    const api = await getNativeApi();
    const st = await api.get_hub_state();
    if (st && st.ok) applyHubState(st);
  } catch (e) {
    // Allow static headless preview when BOOT.mockState is injected
    if (BOOT.mockState) applyHubState(BOOT.mockState);
  }
}

function bindEvents() {
  document.getElementById("navProjects").addEventListener("click", () => switchTab("projects"));
  document.getElementById("navGallery").addEventListener("click", () => switchTab("gallery"));
  document.getElementById("inpProjSearch").addEventListener("input", renderProjects);
  document.getElementById("inpCellSearch").addEventListener("input", renderGallery);

  document.getElementById("btnThemeToggle").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(cur === "dark" ? "light" : "dark", true);
  });

  document.getElementById("btnRefreshHub").addEventListener("click", async () => {
    await refreshFromBackend();
    toast("已重新扫描所有工作区项目");
  });

  document.getElementById("btnOpenAnySvg").addEventListener("click", async () => {
    try {
      const api = await getNativeApi();
      const res = await api.open_any_svg_dialog();
      if (res && !res.ok && !res.cancelled) toast("打开失败: " + (res.error || "未知错误"));
    } catch (e) { toast("打开失败: " + e.message); }
  });

  document.getElementById("btnAddScanRoot").addEventListener("click", async () => {
    try {
      const api = await getNativeApi();
      const st = await api.add_scan_root_dialog();
      if (st && st.ok) { applyHubState(st); toast("已添加扫描目录并刷新项目列表"); }
    } catch (e) { toast("添加失败: " + e.message); }
  });

  document.getElementById("btnChangeMasterDir").addEventListener("click", async () => {
    try {
      const api = await getNativeApi();
      const st = await api.change_master_dir_dialog();
      if (st && st.ok) { applyHubState(st); toast("已切换细胞母版库目录"); }
    } catch (e) { toast("切换失败: " + e.message); }
  });

  const openMasterFn = async () => {
    if (!hubState.master_dir) { toast("未设置母版目录"); return; }
    try {
      const api = await getNativeApi();
      await api.open_in_explorer(hubState.master_dir);
    } catch (e) { toast("打开目录失败: " + e.message); }
  };
  document.getElementById("btnOpenMasterDir").addEventListener("click", openMasterFn);
  document.getElementById("btnOpenMasterDirTop").addEventListener("click", openMasterFn);

  // New Blank Canvas modal (frozen in v2.2 UI, retained for compatibility)
  const modal = document.getElementById("modalNewCanvas");
  const closeModal = () => modal?.classList.remove("open");
  document.getElementById("btnNewCanvas")?.addEventListener("click", () => modal?.classList.add("open"));
  document.getElementById("btnCloseNewModal").addEventListener("click", closeModal);
  document.getElementById("btnCancelNewModal").addEventListener("click", closeModal);
  document.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
      const [w, h] = btn.dataset.preset.split(",");
      document.getElementById("inpCanvasW").value = w;
      document.getElementById("inpCanvasH").value = h;
    });
  });
  document.getElementById("btnConfirmNewCanvas").addEventListener("click", async () => {
    const title = (document.getElementById("inpCanvasTitle").value || "new_figure").trim();
    const w = parseFloat(document.getElementById("inpCanvasW").value) || 600;
    const h = parseFloat(document.getElementById("inpCanvasH").value) || 320;
    closeModal();
    try {
      const api = await getNativeApi();
      const res = await api.create_blank_canvas_dialog(title, w, h);
      if (res && !res.ok && !res.cancelled) toast("创建失败: " + (res.error || "未知错误"));
    } catch (e) { toast("创建失败: " + e.message); }
  });
}

let inboxTimer = null;
let inboxInFlight = false;
function startInboxWatch() {
  if (inboxTimer) return;
  inboxTimer = setInterval(async () => {
    if (inboxInFlight || !window.pywebview?.api?.poll_inbox) return;
    inboxInFlight = true;
    try {
      const res = await window.pywebview.api.poll_inbox();
      const cmd = res && res.ok ? res.inbox_cmd : null;
      if (cmd && cmd.action === "open_project" && cmd.project_id) {
        toast("正在切换到: " + (cmd.title || cmd.project_id));
        await window.pywebview.api.open_project(cmd.project_id);
      } else if (cmd && cmd.action === "open_hub" && cmd.tab) {
        switchTab(cmd.tab);
      }
    } catch {
      // ignore transient errors
    } finally {
      inboxInFlight = false;
    }
  }, 1500);
}

applyTheme(BOOT.defaultTheme || "dark", false);
switchTab(BOOT.initialTab || "projects");
bindEvents();
if (BOOT.initialState && BOOT.initialState.ok) {
  applyHubState(BOOT.initialState);
} else if (BOOT.mockState) {
  applyHubState(BOOT.mockState);
} else {
  refreshFromBackend();
}
startInboxWatch();
})();
