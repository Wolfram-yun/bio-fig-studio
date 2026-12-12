// =========================================================================
// 9. Cell Master Library Drawer UI (Recent + Favorites + Compact Cards)
// =========================================================================
let activeCellCat = "全部";
let recentCellStems = [];
let favCellStems = new Set();
let cellLibraryDomReady = false;

function ensureCellLibraryRendered() {
  if (cellLibraryDomReady) return;
  cellLibraryDomReady = true;
  renderCellLibraryGrid();
}

function loadCellLibraryPrefs() {
  try {
    const r = JSON.parse(localStorage.getItem("biofig_recent_cells") || "[]");
    if (Array.isArray(r)) recentCellStems = r.filter(s => typeof s === "string").slice(0, 8);
  } catch {}
  try {
    const f = JSON.parse(localStorage.getItem("biofig_fav_cells") || "[]");
    if (Array.isArray(f)) favCellStems = new Set(f.filter(s => typeof s === "string"));
  } catch {}
}

function recordRecentCell(stem) {
  if (!stem) return;
  recentCellStems = [stem, ...recentCellStems.filter(s => s !== stem)].slice(0, 8);
  try { localStorage.setItem("biofig_recent_cells", JSON.stringify(recentCellStems)); } catch {}
  renderCellCatChips();
  if (activeCellCat === "最近") renderCellLibraryGrid();
}

function toggleFavCell(stem) {
  if (!stem) return;
  if (favCellStems.has(stem)) favCellStems.delete(stem);
  else favCellStems.add(stem);
  try { localStorage.setItem("biofig_fav_cells", JSON.stringify(Array.from(favCellStems))); } catch {}
  renderCellCatChips();
  renderCellLibraryGrid();
}

function renderCellCatChips() {
  const chipHost = document.getElementById("cellCatChips");
  if (!chipHost) return;
  const cats = ["全部"];
  if (recentCellStems.some(s => MASTER_BY_STEM[s])) cats.push("最近");
  if (Array.from(favCellStems).some(s => MASTER_BY_STEM[s])) cats.push("收藏");
  Array.from(new Set(MASTER_LIB.map(m => m.category))).forEach(c => {
    if (!cats.includes(c)) cats.push(c);
  });
  if (!cats.includes(activeCellCat)) activeCellCat = "全部";
  chipHost.innerHTML = "";
  cats.forEach(cat => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cat-chip" + (cat === activeCellCat ? " active" : "");
    b.textContent = cat;
    b.addEventListener("click", () => {
      activeCellCat = cat;
      chipHost.querySelectorAll(".cat-chip").forEach(x => x.classList.toggle("active", x.textContent === cat));
      renderCellLibraryGrid();
    });
    chipHost.appendChild(b);
  });
}

function initCellLibraryUi() {
  loadCellLibraryPrefs();
  const cntEl = document.getElementById("cellLibCount");
  if (cntEl) cntEl.textContent = String(MASTER_LIB.length);
  renderCellCatChips();
  const ld = document.getElementById("leftDrawer");
  if (ld && !ld.classList.contains("collapsed")) {
    cellLibraryDomReady = true;
    renderCellLibraryGrid();
  } else {
    cellLibraryDomReady = false;
  }
}

function renderCellLibraryGrid() {
  cellLibraryDomReady = true;
  const grid = document.getElementById("cellLibraryGrid");
  if (!grid) return;
  const q = (document.getElementById("inpCellSearch")?.value || "").trim().toLowerCase();
  grid.innerHTML = "";
  let list;
  if (activeCellCat === "最近") {
    list = recentCellStems.map(s => MASTER_BY_STEM[s]).filter(Boolean);
  } else if (activeCellCat === "收藏") {
    list = MASTER_LIB.filter(m => favCellStems.has(m.stem));
  } else {
    list = MASTER_LIB.filter(m => activeCellCat === "全部" || m.category === activeCellCat);
  }
  if (q) {
    list = list.filter(m => m.name.toLowerCase().includes(q) || m.stem.toLowerCase().includes(q));
  }
  if (!list.length) {
    grid.innerHTML = `<div class="hint" style="grid-column:1/-1; padding:12px 4px; text-align:center;">未匹配到细胞母版</div>`;
    return;
  }
  list.forEach(item => {
    const [tx0, ty0, tx1, ty1] = item.tight_bbox || item.vb || [0, 0, 100, 100];
    const pad = Math.max(tx1 - tx0, ty1 - ty0) * 0.10;
    const vbStr = `${(tx0 - pad).toFixed(1)} ${(ty0 - pad).toFixed(1)} ${(tx1 - tx0 + pad * 2).toFixed(1)} ${(ty1 - ty0 + pad * 2).toFixed(1)}`;
    const isFav = favCellStems.has(item.stem);

    const card = document.createElement("div");
    card.className = "cell-card";
    card.draggable = true;
    card.title = `${item.name} · ${item.stem}（默认宽 ${item.default_w} pt，拖入或点击放置）`;
    card.innerHTML = `
      <button class="cell-fav-btn${isFav ? " faved" : ""}" type="button" aria-label="收藏母版" title="${isFav ? "取消收藏" : "加入收藏"}">
        <svg class="ic sm"><use href="#ic-star"></use></svg>
      </button>
      <div class="cell-thumb"><svg viewBox="${vbStr}">${item.inner_svg}</svg></div>
      <div class="cell-name">${escapeHtml(item.name)}</div>
    `;
    card.querySelector(".cell-fav-btn").addEventListener("click", evt => {
      evt.stopPropagation();
      toggleFavCell(item.stem);
    });
    card.addEventListener("click", () => {
      const c = getViewportCenterSvgPt();
      const cx = Math.max(20, Math.min(CANVAS_W - 20, c.x));
      const cy = Math.max(20, Math.min(CANVAS_H - 20, c.y));
      insertCellFromLibrary(item.stem, cx, cy);
    });
    card.addEventListener("dragstart", evt => {
      evt.dataTransfer.setData("text/plain", "biofig-cell:" + item.stem);
      evt.dataTransfer.effectAllowed = "copy";
    });
    grid.appendChild(card);
  });
}
