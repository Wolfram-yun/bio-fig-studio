# -*- coding: utf-8 -*-
"""BioFig Studio Core Engine (v2.2 — Zero-Port Native Desktop Workbench).

Manages:
  - Persistent studio configuration (scan_roots, master_dir, theme, recent_svgs)
  - Automatic multi-figure project discovery across user workspaces
  - Master Cell Library catalog loading
  - Blank 7-layer Nature-style SVG canvas creation
  - Native pywebview js_api bridge (atomic single-file overwrite, Save As, versions,
    Route A rebuild + hot-reload, standalone offline HTML export, native file dialogs)
"""
from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
ASSETS_DIR = APP_DIR / "assets"
RUNTIME_DIR = APP_DIR / "runtime"
INBOX_DIR = RUNTIME_DIR / "inbox"
CONFIG_FILE = APP_DIR / "studio_config.json"

ENGINE_DIR = APP_DIR / "engine"
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from build_workbench import (  # noqa: E402
    normalize_inline_svg,
    render_workbench_html,
    resolve_default_master_dir,
    scan_master_cell_library,
)

SAFE_JSON_RE = re.compile(r"^[A-Za-z0-9._\-\u4e00-\u9fff]+\.json$")
HISTORY_TS_RE = re.compile(r"^\d{8}_\d{6}$")
SNAPSHOT_R_RE = re.compile(r"^layout_overrides_r(\d+)\.json$")
SIDE_DIR_NAME = ".biofig"
MAX_HISTORY_ROUNDS = 10
SKIP_DIR_NAMES = {
    "__pycache__",
    ".git",
    "node_modules",
    "assets_final",
    "illustrator_export",
    "final_audit_renders",
    "final_export",
    "demo_cells",
    "cell_master_library",
}
DEFAULT_SCAN_ROOTS = [
    str(APP_DIR / "examples"),
]
DEFAULT_MASTER_DIR = str(APP_DIR / "examples" / "demo_cells")


def _atomic_write_text(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".bfs_tmp_", suffix=target.suffix or ".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".bfs_tmp_", suffix=target.suffix or ".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _side_dir(work_dir: Path) -> Path:
    d = work_dir / SIDE_DIR_NAME
    d.mkdir(parents=True, exist_ok=True)
    return d


def _guard_writable_name(safe: str) -> None:
    if "final" in safe.lower():
        raise ValueError(f"定稿快照只读，禁止覆盖: {safe}")


def _fingerprint_file(path: Path) -> str:
    """Return a content fingerprint, distinguishing a missing file from an empty one."""
    try:
        data = path.read_bytes()
    except OSError:
        return "missing"
    return f"{len(data)}:{hashlib.sha256(data).hexdigest()}"


def _project_revision(proj: dict[str, Any], target_name: str | None = None) -> str:
    """Content revision of the render-relevant files, used to reject stale writes.

    Deliberately excludes historical snapshots, previews and reply files so that
    reading a version or receiving an Agent reply never invalidates a pending save.
    """
    work_dir = Path(proj["work_dir"]).resolve()
    fixed_name = proj.get("fixed_file") or "layout_overrides_working.json"
    parts: list[tuple[str, Path]] = [("svg", Path(proj["svg_path"]))]
    cfg_raw = proj.get("config_path") or ""
    if cfg_raw:
        parts.append(("config", Path(cfg_raw)))
    parts.append(("working", work_dir / fixed_name))
    parts.append(("autosave", work_dir / SIDE_DIR_NAME / "autosave.json"))
    if target_name and target_name != fixed_name:
        parts.append(("target", work_dir / target_name))
    h = hashlib.sha256()
    for label, path in parts:
        h.update(label.encode("utf-8"))
        h.update(b"\x00")
        h.update(_fingerprint_file(path).encode("utf-8"))
        h.update(b"\x00")
    return "sha256:" + h.hexdigest()


def _copy_text_to_clipboard(text: str) -> bool:
    """Copy Unicode text to Windows clipboard using Win32 ctypes (zero subprocess)."""
    if sys.platform != "win32":
        return False
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

        user32.OpenClipboard.argtypes = [wintypes.HWND]
        user32.OpenClipboard.restype = wintypes.BOOL
        user32.EmptyClipboard.argtypes = []
        user32.EmptyClipboard.restype = wintypes.BOOL
        user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
        user32.SetClipboardData.restype = wintypes.HANDLE
        user32.CloseClipboard.argtypes = []
        user32.CloseClipboard.restype = wintypes.BOOL

        kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
        kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
        kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
        kernel32.GlobalUnlock.restype = wintypes.BOOL
        kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
        kernel32.GlobalFree.restype = wintypes.HGLOBAL

        CF_UNICODETEXT = 13
        GMEM_MOVEABLE = 0x0002
        raw = text.encode("utf-16-le") + b"\x00\x00"

        hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(raw))
        if not hmem:
            return False
        ptr = kernel32.GlobalLock(hmem)
        if not ptr:
            kernel32.GlobalFree(hmem)
            return False
        try:
            ctypes.memmove(ptr, raw, len(raw))
        finally:
            kernel32.GlobalUnlock(hmem)

        opened = False
        for _ in range(5):
            if user32.OpenClipboard(None):
                opened = True
                break
            time.sleep(0.03)
        if not opened:
            kernel32.GlobalFree(hmem)
            return False
        try:
            user32.EmptyClipboard()
            if not user32.SetClipboardData(CF_UNICODETEXT, hmem):
                kernel32.GlobalFree(hmem)
                return False
            return True
        finally:
            user32.CloseClipboard()
    except Exception:
        return False


def _latest_round_snapshot(work_dir: Path) -> Path | None:
    best_n = -1
    best_p: Path | None = None
    for p in work_dir.glob("layout_overrides_r*.json"):
        m = SNAPSHOT_R_RE.match(p.name)
        if m:
            n = int(m.group(1))
            if n > best_n:
                best_n = n
                best_p = p
    return best_p


def _compute_changes_since_render(proj: dict[str, Any], ov: dict[str, Any]) -> dict[str, list[str]]:
    """Diff current overrides against latest rN snapshot (or config baseline)."""
    work_dir = Path(proj["work_dir"]).resolve()
    cfg_path = Path(proj["config_path"]) if proj.get("config_path") else None
    base_cfg: dict[str, Any] = {}
    if cfg_path and cfg_path.exists():
        try:
            base_cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        except Exception:
            base_cfg = {}

    ref_ov: dict[str, Any] = {}
    snap_path = _latest_round_snapshot(work_dir)
    if snap_path and snap_path.exists():
        try:
            ref_ov = json.loads(snap_path.read_text(encoding="utf-8"))
        except Exception:
            ref_ov = {}

    # Build baseline cell map
    base_cells: dict[str, dict[str, Any]] = {}
    for c in (base_cfg.get("cells") or []):
        if isinstance(c, dict) and c.get("id"):
            base_cells[str(c["id"])] = dict(c)
    for ac in (base_cfg.get("added_cells") or []):
        if isinstance(ac, dict) and ac.get("id"):
            base_cells[str(ac["id"])] = dict(ac)
    base_added_ids: set[str] = {str(ac["id"]) for ac in (base_cfg.get("added_cells") or []) if isinstance(ac, dict) and ac.get("id")}

    if ref_ov:
        for cid, patch in (ref_ov.get("cells") or {}).items():
            if isinstance(patch, dict):
                base_cells.setdefault(str(cid), {}).update(patch)
        if isinstance(ref_ov.get("added_cells"), list):
            base_added_ids = set()
            for ac in ref_ov["added_cells"]:
                if isinstance(ac, dict) and ac.get("id"):
                    cid = str(ac["id"])
                    base_cells[cid] = dict(ac)
                    base_added_ids.add(cid)

    base_deleted: set[str] = set(str(x) for x in (ref_ov.get("deleted_cells") if ref_ov else base_cfg.get("deleted_cells") or []))

    moved: set[str] = set()
    resized: set[str] = set()
    rotated: set[str] = set()
    added: set[str] = set()
    deleted: set[str] = set()

    def _check_cell_diff(cid: str, cur: dict[str, Any], base: dict[str, Any]) -> None:
        if "cx" in cur and "cy" in cur and "cx" in base and "cy" in base:
            dist = math.hypot(float(cur["cx"]) - float(base["cx"]), float(cur["cy"]) - float(base["cy"]))
            if dist > 0.5:
                moved.add(cid)
        elif "dx" in cur or "dy" in cur:
            dist = math.hypot(float(cur.get("dx", 0.0)) - float(base.get("dx", 0.0)), float(cur.get("dy", 0.0)) - float(base.get("dy", 0.0)))
            if dist > 0.5:
                moved.add(cid)

        if "target_w" in cur and "target_w" in base:
            if abs(float(cur["target_w"]) - float(base["target_w"])) > 0.2:
                resized.add(cid)
        elif "scale" in cur:
            if abs(float(cur.get("scale", 1.0)) - float(base.get("scale", 1.0))) > 0.02:
                resized.add(cid)

        if "rotate_deg" in cur and "rotate_deg" in base:
            if abs(float(cur["rotate_deg"]) - float(base["rotate_deg"])) > 0.5:
                rotated.add(cid)
        elif "drot" in cur:
            if abs(float(cur.get("drot", 0.0)) - float(base.get("drot", 0.0))) > 0.5:
                rotated.add(cid)

    for cid, patch in (ov.get("cells") or {}).items():
        if not isinstance(patch, dict):
            continue
        base = base_cells.get(str(cid), {})
        _check_cell_diff(str(cid), patch, base)

    cur_added_ids: set[str] = set()
    for ac in (ov.get("added_cells") or []):
        if not isinstance(ac, dict) or not ac.get("id"):
            continue
        cid = str(ac["id"])
        cur_added_ids.add(cid)
        if cid not in base_cells:
            added.add(cid)
        else:
            _check_cell_diff(cid, ac, base_cells[cid])

    cur_deleted = set(str(x) for x in (ov.get("deleted_cells") or []))
    deleted.update(cur_deleted - base_deleted)
    deleted.update(base_added_ids - cur_added_ids)

    # Labels diff
    base_labels: dict[str, dict[str, Any]] = {}
    for lid, lv in (base_cfg.get("labels") or {}).items():
        if isinstance(lv, dict):
            base_labels[str(lid)] = dict(lv)
    if ref_ov:
        for lid, lv in (ref_ov.get("labels") or {}).items():
            if isinstance(lv, dict):
                base_labels.setdefault(str(lid), {}).update(lv)

    labels_edited: set[str] = set()
    for lid, patch in (ov.get("labels") or {}).items():
        if not isinstance(patch, dict):
            continue
        bl = base_labels.get(str(lid), {})
        if "x" in patch and "y" in patch and "x" in bl and "y" in bl:
            if math.hypot(float(patch["x"]) - float(bl["x"]), float(patch["y"]) - float(bl["y"])) > 0.5:
                labels_edited.add(str(lid))
        for k in ("lines", "font_size", "fill", "anchor", "bold", "italic", "deleted"):
            if k in patch and patch.get(k) != bl.get(k):
                labels_edited.add(str(lid))

    base_cl = {str(cl["id"]): cl for cl in ((ref_ov.get("custom_labels") if ref_ov else base_cfg.get("custom_labels")) or []) if isinstance(cl, dict) and cl.get("id")}
    for cl in (ov.get("custom_labels") or []):
        if isinstance(cl, dict) and cl.get("id"):
            cid = str(cl["id"])
            if cid not in base_cl or cl != base_cl[cid]:
                labels_edited.add(cid)

    return {
        "moved": sorted(moved),
        "resized": sorted(resized),
        "rotated": sorted(rotated),
        "deleted": sorted(deleted),
        "added": sorted(added),
        "labels_edited": sorted(labels_edited),
    }


def _render_handoff_markdown(handoff: dict[str, Any]) -> str:
    fig = handoff.get("figure") or {}
    annots = handoff.get("annotations") or []
    chg = handoff.get("changes_since_render") or {}
    qa = handoff.get("qa") or []
    previews = handoff.get("previews") or []

    lines = [
        f"# BioFig Handoff — {fig.get('id', '')}",
        "",
        f"- Saved At: `{handoff.get('saved_at', '')}`",
        f"- Revision: `{handoff.get('revision', '') or '-'}`",
        f"- Rendered: `{'yes' if fig.get('rendered') else 'no (overrides pending render)'}`",
        f"- SVG: `{fig.get('svg', '')}`",
        f"- Config: `{fig.get('config', '')}`",
        f"- Overrides: `{fig.get('overrides', '')}`",
    ]
    if fig.get("rebuild_script"):
        lines.append(f"- Rebuild Script: `{fig.get('rebuild_script')}`")

    lines.append("")
    lines.append(f"## Annotations ({len(annots)})")
    if not annots:
        lines.append("- (none)")
    else:
        for a in annots:
            uid = a.get("uid") or a.get("id") or ""
            tid = f" [{a.get('target_id')}]" if a.get("target_id") else ""
            lines.append(f"- `{uid}` #{a.get('num', '?')} ({a.get('x', 0)}, {a.get('y', 0)}){tid}: {a.get('note') or '(empty)'}")

    lines.append("")
    lines.append("## Changes Since Last Render")
    has_chg = False
    for k in ("moved", "resized", "rotated", "added", "deleted", "labels_edited"):
        vals = chg.get(k) or []
        if vals:
            has_chg = True
            lines.append(f"- {k}: {', '.join(vals[:20])}" + (f" (+{len(vals) - 20} more)" if len(vals) > 20 else ""))
    if not has_chg:
        lines.append("- (none)")

    lines.append("")
    lines.append(f"## Scientific QA Warnings/Errors ({len(qa)})")
    if not qa:
        lines.append("- (clean)")
    else:
        for q in qa[:20]:
            tid = f" [{q.get('target_id')}]" if q.get("target_id") else ""
            lines.append(f"- [{str(q.get('sev', 'warn')).upper()}]{tid} {q.get('title', '')}")

    if previews:
        lines.append("")
        lines.append("## Previews")
        for pv in previews[-5:]:
            lines.append(f"- `{pv}`")
    lines.append("")
    return "\n".join(lines)


def _write_handoff_files(
    proj: dict[str, Any],
    ov: dict[str, Any],
    overrides_filename: str,
    qa_list: list[dict[str, Any]] | None = None,
    rendered: bool = False,
    append_preview: str | None = None,
    revision: str = "",
) -> dict[str, Any]:
    work_dir = Path(proj["work_dir"]).resolve()
    side = _side_dir(work_dir)
    hf_json_path = side / "handoff.json"
    hf_md_path = side / "HANDOFF.md"

    existing_previews: list[str] = []
    if hf_json_path.exists():
        try:
            old_hf = json.loads(hf_json_path.read_text(encoding="utf-8"))
            if isinstance(old_hf, dict) and isinstance(old_hf.get("previews"), list):
                for pv in old_hf["previews"]:
                    if isinstance(pv, str) and (work_dir / pv).exists():
                        existing_previews.append(pv)
        except Exception:
            pass
    if append_preview and append_preview not in existing_previews:
        existing_previews.append(append_preview)
    existing_previews = existing_previews[-10:]

    clean_annots: list[dict[str, Any]] = []
    for a in (ov.get("annotations") or []):
        if not isinstance(a, dict):
            continue
        num = a.get("num", 0)
        aid = str(a.get("id") or f"annot_{num}")
        uid = str(a.get("uid") or "").strip()
        if not uid:
            sig = hashlib.sha1(f"{aid}:{a.get('x')}:{a.get('y')}:{a.get('note')}".encode("utf-8")).hexdigest()[:4]
            uid = f"a{num}_{sig}"
        clean_annots.append(
            {
                "id": aid,
                "num": num,
                "uid": uid,
                "target_id": str(a.get("target_id") or ""),
                "x": a.get("x", 0),
                "y": a.get("y", 0),
                "note": str(a.get("note") or ""),
            }
        )

    clean_qa: list[dict[str, Any]] = []
    for q in (qa_list or []):
        if not isinstance(q, dict):
            continue
        sev = str(q.get("sev") or "")
        if sev in ("err", "warn"):
            clean_qa.append(
                {
                    "sev": sev,
                    "title": str(q.get("title") or ""),
                    "target_id": str(q.get("target_id") or q.get("targetId") or ""),
                }
            )

    saved_at = datetime.now().astimezone().isoformat(timespec="seconds")
    handoff = {
        "schema": "biofig.handoff/1",
        "saved_at": saved_at,
        "revision": revision or "",
        "figure": {
            "id": proj["id"],
            "svg": proj["svg_path"],
            "config": proj.get("config_path") or "",
            "overrides": overrides_filename,
            "rebuild_script": proj.get("rebuild_script") or "",
            "rendered": bool(rendered),
        },
        "annotations": clean_annots,
        "changes_since_render": (
            {"moved": [], "resized": [], "rotated": [], "deleted": [], "added": [], "labels_edited": []}
            if rendered
            else _compute_changes_since_render(proj, ov)
        ),
        "qa": clean_qa,
        "previews": existing_previews,
    }
    _atomic_write_text(hf_json_path, json.dumps(handoff, ensure_ascii=False, indent=2))
    _atomic_write_text(hf_md_path, _render_handoff_markdown(handoff))
    return handoff


def validate_json_filename(name: str) -> str:
    clean = (name or "").strip()
    if not clean:
        raise ValueError("文件名不能为空")
    if not clean.lower().endswith(".json"):
        clean += ".json"
    if "/" in clean or "\\" in clean or ".." in clean or not SAFE_JSON_RE.match(clean):
        raise ValueError(f"非法文件名（仅允许当前目录内安全 .json 文件名）: {clean}")
    return clean


def enqueue_inbox_command(cmd: str, path: str | None = None, tab: str = "projects") -> Path:
    """Write a zero-port single-instance wake/open command into runtime/inbox/."""
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    ts_ms = int(time.time() * 1000)
    target = INBOX_DIR / f"cmd_{ts_ms}_{os.getpid()}.json"
    payload = {
        "cmd": str(cmd or "focus"),
        "path": str(Path(path).resolve()) if path else "",
        "tab": str(tab or "projects"),
        "ts": time.time(),
    }
    _atomic_write_text(target, json.dumps(payload, ensure_ascii=False))
    return target


def _bring_window_to_front(win: Any) -> None:
    """Best-effort bring existing BioFig Studio window to foreground on Windows."""
    try:
        if win is not None and hasattr(win, "restore"):
            win.restore()
    except Exception:
        pass
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
        user32.FindWindowW.restype = wintypes.HWND
        user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.ShowWindow.restype = wintypes.BOOL
        user32.BringWindowToTop.argtypes = [wintypes.HWND]
        user32.BringWindowToTop.restype = wintypes.BOOL
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.SetForegroundWindow.restype = wintypes.BOOL
        user32.GetForegroundWindow.argtypes = []
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
        user32.AttachThreadInput.restype = wintypes.BOOL
        kernel32.GetCurrentThreadId.argtypes = []
        kernel32.GetCurrentThreadId.restype = wintypes.DWORD

        title = getattr(win, "title", None) or "BioFig Studio — 机制图排版工作台"
        hwnd = user32.FindWindowW(None, str(title))
        if hwnd:
            fg = user32.GetForegroundWindow()
            fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
            cur_tid = kernel32.GetCurrentThreadId()
            attached = False
            if fg_tid and fg_tid != cur_tid:
                attached = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
            try:
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                user32.BringWindowToTop(hwnd)
                user32.SetForegroundWindow(hwnd)
            finally:
                if attached:
                    user32.AttachThreadInput(cur_tid, fg_tid, False)
    except Exception:
        pass


def load_studio_config() -> dict[str, Any]:
    cfg: dict[str, Any] = {
        "theme": "dark",
        "scan_roots": list(DEFAULT_SCAN_ROOTS),
        "master_dir": DEFAULT_MASTER_DIR,
        "recent_svgs": [],
        "drawer_open": False,
        "show_vessel_handles": False,
    }
    if CONFIG_FILE.exists():
        try:
            raw = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if raw.get("theme") in ("dark", "light"):
                    cfg["theme"] = raw["theme"]
                if isinstance(raw.get("scan_roots"), list):
                    cfg["scan_roots"] = [str(p) for p in raw["scan_roots"] if str(p).strip()]
                if isinstance(raw.get("master_dir"), str) and raw["master_dir"].strip():
                    cfg["master_dir"] = raw["master_dir"].strip()
                if isinstance(raw.get("recent_svgs"), list):
                    cfg["recent_svgs"] = [str(p) for p in raw["recent_svgs"] if str(p).strip()]
                if isinstance(raw.get("drawer_open"), bool):
                    cfg["drawer_open"] = raw["drawer_open"]
                if isinstance(raw.get("show_vessel_handles"), bool):
                    cfg["show_vessel_handles"] = raw["show_vessel_handles"]
        except Exception:
            pass
    return cfg


def save_studio_config(cfg: dict[str, Any]) -> None:
    _atomic_write_text(CONFIG_FILE, json.dumps(cfg, ensure_ascii=False, indent=2))


def _project_id_for_path(p: Path) -> str:
    norm = str(p.resolve()).lower()
    h = hashlib.sha1(norm.encode("utf-8")).hexdigest()[:10]
    slug = re.sub(r"[^A-Za-z0-9]+", "_", p.stem).strip("_")[:24] or "fig"
    return f"{slug}_{h}"


def _pick_primary_svg(folder: Path) -> Path | None:
    svgs = sorted(folder.glob("*.svg"))
    if not svgs:
        return None
    # Prefer Route A assembled SVG first
    for s in svgs:
        if "routea" in s.stem.lower() and "guide" not in s.stem.lower():
            return s
    # Next prefer non-guide / non-skeleton / non-clean SVGs
    for s in svgs:
        low = s.stem.lower()
        if all(k not in low for k in ("guide", "skeleton", "_clean", "preview")):
            return s
    return svgs[0]


def _pick_rebuild_script(folder: Path) -> Path | None:
    for pattern in ("build_vessel_routeA.py", "build_*routeA*.py", "build_*route*.py"):
        found = sorted(folder.glob(pattern))
        if found:
            return found[0]
    for cand in sorted(folder.glob("build_*.py")):
        low = cand.stem.lower()
        if any(skip in low for skip in ("tweaker", "deliverable", "skeleton", "guide")):
            continue
        try:
            head = cand.read_text(encoding="utf-8", errors="ignore")[:8192]
            if "--overrides" in head:
                return cand
        except OSError:
            continue
    return None


def _extract_canvas_pt(svg_path: Path) -> list[float]:
    try:
        head = svg_path.read_text(encoding="utf-8", errors="replace")[:4096]
        if "viewBox=" not in head:
            head = svg_path.read_text(encoding="utf-8", errors="replace")
        _, canvas_pt = normalize_inline_svg(head)
        return canvas_pt
    except Exception:
        return [600.0, 320.0]


def _make_thumb_url(svg_path: Path, work_dir: Path) -> tuple[str, list[float]]:
    """Return a lightweight file:/// thumbnail URI (cached 520px PNG or SVG URI) without inlining 400KB SVG."""
    canvas_pt = _extract_canvas_pt(svg_path)
    try:
        svg_mtime = svg_path.stat().st_mtime
    except OSError:
        svg_mtime = 0.0

    sib_png = svg_path.with_suffix(".png")
    if sib_png.exists() and sib_png.is_file():
        try:
            png_mtime = sib_png.stat().st_mtime
            if png_mtime >= svg_mtime - 2.0:
                thumb_path = _side_dir(work_dir) / "thumb.png"
                need_gen = True
                if thumb_path.exists():
                    try:
                        if thumb_path.stat().st_mtime >= max(png_mtime, svg_mtime) - 0.5:
                            need_gen = False
                    except OSError:
                        need_gen = True
                if need_gen:
                    try:
                        from PIL import Image

                        with Image.open(sib_png) as im:
                            im.thumbnail((520, 360), Image.Resampling.LANCZOS)
                            fd, tmp_name = tempfile.mkstemp(prefix=".bfs_th_", suffix=".png", dir=str(thumb_path.parent))
                            os.close(fd)
                            try:
                                im.save(tmp_name, format="PNG", optimize=True)
                                os.replace(tmp_name, thumb_path)
                            except Exception:
                                try:
                                    os.unlink(tmp_name)
                                except OSError:
                                    pass
                                raise
                        return thumb_path.as_uri(), canvas_pt
                    except Exception:
                        return sib_png.as_uri(), canvas_pt
                return thumb_path.as_uri(), canvas_pt
        except OSError:
            pass
    return svg_path.as_uri(), canvas_pt


def _make_thumb_svg(svg_path: Path) -> tuple[str, list[float]]:
    try:
        raw = svg_path.read_text(encoding="utf-8", errors="replace")
        inline, canvas_pt = normalize_inline_svg(raw)
        inline = re.sub(r'\bid="sceneSvg"', "", inline, count=1)
        return inline, canvas_pt
    except Exception:
        return "", [600.0, 320.0]


def build_project_entry(
    *,
    svg_path: Path,
    work_dir: Path | None = None,
    config_path: Path | None = None,
    rebuild_script: Path | None = None,
    source_kind: str = "workspace",
    include_thumb: bool = True,
) -> dict[str, Any]:
    svg_path = svg_path.resolve()
    wdir = (work_dir or svg_path.parent).resolve()
    pid = _project_id_for_path(svg_path)

    cfg_path = config_path.resolve() if (config_path and config_path.exists()) else None
    if cfg_path is None:
        cands = sorted(wdir.glob("*layout_config*.json"))
        if cands:
            cfg_path = cands[0].resolve()

    rb_path = rebuild_script.resolve() if (rebuild_script and rebuild_script.exists()) else _pick_rebuild_script(wdir)
    has_final = (wdir / "final_export").is_dir() and any((wdir / "final_export").glob("*.svg"))
    versions_cnt = sum(
        1
        for p in wdir.glob("*.json")
        if "override" in p.name.lower() or p.name == "layout_overrides_working.json"
    )

    if include_thumb:
        thumb_url, canvas_pt = _make_thumb_url(svg_path, wdir)
    else:
        thumb_url = ""
        canvas_pt = _extract_canvas_pt(svg_path)
    thumb_svg = ""

    # Friendly title
    folder_name = wdir.name
    if cfg_path:
        title = f"{folder_name} · {svg_path.stem}"
    else:
        title = svg_path.stem

    badges: list[dict[str, str]] = []
    if rb_path:
        rb_label = "Route A 可重渲染" if "route" in rb_path.stem.lower() else "脚本可重渲染"
        badges.append({"text": rb_label, "tone": "green"})
    elif cfg_path:
        badges.append({"text": "配置驱动图", "tone": "blue"})
    else:
        badges.append({"text": "通用矢量 SVG", "tone": "slate"})
    if has_final:
        badges.append({"text": "已定稿", "tone": "amber"})

    st = svg_path.stat()
    mtime_str = datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M")

    return {
        "id": pid,
        "title": title,
        "folder_name": folder_name,
        "work_dir": str(wdir),
        "svg_path": str(svg_path),
        "svg_name": svg_path.name,
        "config_path": str(cfg_path) if cfg_path else "",
        "rebuild_script": str(rb_path) if rb_path else "",
        "has_rebuild": bool(rb_path),
        "has_final": has_final,
        "fixed_file": "layout_overrides_working.json",
        "versions_count": versions_cnt,
        "canvas_pt": [round(canvas_pt[0], 1), round(canvas_pt[1], 1)],
        "mtime": st.st_mtime,
        "mtime_str": mtime_str,
        "source_kind": source_kind,
        "badge": badges[0]["text"] if badges else "SVG",
        "badges": badges,
        "thumb_url": thumb_url,
        "thumb_svg": thumb_svg,
    }


def discover_projects(cfg: dict[str, Any], include_thumb: bool = True) -> list[dict[str, Any]]:
    seen_svgs: set[str] = set()
    projects: list[dict[str, Any]] = []

    def _skip_dir(d: Path) -> bool:
        n = d.name
        if n.startswith(".") or n.startswith("_backup") or n in SKIP_DIR_NAMES:
            return True
        return False

    def _scan_dir(folder: Path, depth: int) -> None:
        if not folder.exists() or not folder.is_dir() or _skip_dir(folder):
            return
        cfgs = sorted(folder.glob("*layout_config*.json"))
        primary_svg = _pick_primary_svg(folder)
        if cfgs and primary_svg:
            key = str(primary_svg.resolve()).lower()
            if key not in seen_svgs:
                seen_svgs.add(key)
                projects.append(
                    build_project_entry(
                        svg_path=primary_svg,
                        work_dir=folder,
                        config_path=cfgs[0],
                        source_kind="workspace",
                        include_thumb=include_thumb,
                    )
                )
        if depth > 0:
            try:
                children = sorted([c for c in folder.iterdir() if c.is_dir() and not _skip_dir(c)])
            except OSError:
                children = []
            for ch in children:
                _scan_dir(ch, depth - 1)

    for root_str in cfg.get("scan_roots") or []:
        root = Path(root_str)
        if root.exists() and root.is_dir():
            _scan_dir(root, depth=2)

    # Add recent standalone SVGs or newly created canvases
    for svg_str in cfg.get("recent_svgs") or []:
        p = Path(svg_str)
        if not p.exists() or not p.is_file() or p.suffix.lower() != ".svg":
            continue
        key = str(p.resolve()).lower()
        if key in seen_svgs:
            continue
        seen_svgs.add(key)
        projects.append(
            build_project_entry(
                svg_path=p,
                work_dir=p.parent,
                source_kind="recent",
                include_thumb=include_thumb,
            )
        )

    projects.sort(key=lambda x: (0 if x["has_rebuild"] else 1, -x["mtime"]))
    return projects


def create_blank_canvas_svg(target_svg: Path, title: str, width_pt: float, height_pt: float) -> Path:
    """Create a clean 7-layer Nature-style empty SVG ready for Master Cell Library assembly."""
    w = max(120.0, min(2000.0, float(width_pt)))
    h = max(100.0, min(2000.0, float(height_pt)))
    safe_title = (title or target_svg.stem).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    svg_text = f'''<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w:.1f}pt" height="{h:.1f}pt" viewBox="0 0 {w:.1f} {h:.1f}">
  <g id="layer_01_bg_stroma">
    <rect id="canvas_bg_rect" x="0" y="0" width="{w:.1f}" height="{h:.1f}" fill="#FFFFFF"/>
  </g>
  <g id="layer_02_vessel_hev"></g>
  <g id="layer_03_anatomy_icons"></g>
  <g id="layer_04_tls_tumour_bg"></g>
  <g id="layer_05_cells"></g>
  <g id="layer_06_arrows"></g>
  <g id="layer_07_labels">
    <text id="panel_title" x="14.0" y="18.0" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="8.0" font-weight="700" fill="#1E293B" text-anchor="start">{safe_title}</text>
  </g>
</svg>
'''
    _atomic_write_text(target_svg, svg_text)
    return target_svg.resolve()


def render_hub_html(
    initial_tab: str = "projects",
    default_theme: str = "dark",
    initial_state: dict[str, Any] | None = None,
) -> str:
    tpl = (ASSETS_DIR / "hub.html").read_text(encoding="utf-8")
    css = (ASSETS_DIR / "hub.css").read_text(encoding="utf-8")
    js = (ASSETS_DIR / "hub.js").read_text(encoding="utf-8")
    payload: dict[str, Any] = {"initialTab": initial_tab, "defaultTheme": default_theme}
    if initial_state is not None:
        payload["initialState"] = initial_state
    boot = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    return (
        tpl.replace("__HUB_CSS__", css)
        .replace("__HUB_BOOTSTRAP__", boot)
        .replace("__HUB_JS__", js)
    )


class StudioApi:
    """Native pywebview js_api backend (100% zero-port IPC)."""

    def __init__(self, window_ref: dict[str, Any] | None = None) -> None:
        self._window_ref = window_ref if window_ref is not None else {"win": None}
        self._cfg = load_studio_config()
        self._projects: dict[str, dict[str, Any]] = {}
        self._rebuild_lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._wb_slot = 0
        self._hub_slot = 0
        self._own_mtimes: dict[str, dict[str, float]] = {}
        self._pending_dirty_cmd: dict[str, Any] | None = None
        self._inbox_lock = threading.Lock()
        self._inbox_stop = threading.Event()
        self._inbox_thread: threading.Thread | None = None
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        self._reload_project_index(include_thumb=False)

    def _win(self) -> Any:
        return self._window_ref.get("win")

    def _navigate_async(self, url: str) -> None:
        win = self._win()
        if win is not None:
            threading.Timer(0.05, lambda: win.load_url(url)).start()

    def _master_dir(self) -> Path | None:
        raw = self._cfg.get("master_dir") or ""
        p = Path(raw) if raw else None
        return resolve_default_master_dir(p)

    def _reload_project_index(self, include_thumb: bool = True) -> list[dict[str, Any]]:
        items = discover_projects(self._cfg, include_thumb=include_thumb)
        self._projects = {it["id"]: it for it in items}
        return items

    def _resolve_project(self, project_id: str) -> dict[str, Any]:
        if project_id in self._projects:
            return self._projects[project_id]
        self._reload_project_index(include_thumb=False)
        if project_id in self._projects:
            return self._projects[project_id]
        raise ValueError(f"未找到项目 ID: {project_id}")

    def _register_svg_path(self, svg_path: Path) -> dict[str, Any]:
        resolved = svg_path.resolve()
        recents = [str(resolved)] + [
            r for r in (self._cfg.get("recent_svgs") or []) if str(Path(r).resolve()).lower() != str(resolved).lower()
        ]
        self._cfg["recent_svgs"] = recents[:20]
        save_studio_config(self._cfg)
        entry = build_project_entry(svg_path=resolved, source_kind="recent", include_thumb=False)
        self._projects[entry["id"]] = entry
        return entry

    def _collect_pending_overrides(self, proj: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
        svg_path = Path(proj["svg_path"])
        if not svg_path.exists():
            return None, ""
        svg_mtime = svg_path.stat().st_mtime
        work_dir = Path(proj["work_dir"]).resolve()
        cands = [
            (work_dir / SIDE_DIR_NAME / "autosave.json", "autosave"),
            (work_dir / proj["fixed_file"], "working"),
        ]
        newer: list[tuple[float, Path, str]] = []
        for p, src in cands:
            if p.exists() and p.is_file():
                mt = p.stat().st_mtime
                if mt > svg_mtime + 1.0:
                    newer.append((mt, p, src))
        newer.sort(key=lambda x: x[0], reverse=True)
        for _, p, src in newer:
            try:
                obj = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(obj, dict):
                    return obj, src
            except Exception:
                continue
        return None, ""

    def _get_watch_mtimes(self, proj: dict[str, Any]) -> dict[str, float]:
        work_dir = Path(proj["work_dir"]).resolve()
        side = work_dir / SIDE_DIR_NAME
        svg_path = Path(proj["svg_path"])
        cfg_path = Path(proj["config_path"]) if proj.get("config_path") else None
        fixed_path = work_dir / (proj.get("fixed_file") or "layout_overrides_working.json")

        def _mt(p: Path | None) -> float:
            if p and p.exists():
                try:
                    return round(p.stat().st_mtime, 3)
                except OSError:
                    return 0.0
            return 0.0

        return {
            "svg": _mt(svg_path),
            "config": _mt(cfg_path),
            "working": _mt(fixed_path),
            "autosave": _mt(side / "autosave.json"),
            "handoff": _mt(side / "handoff.json"),
            "reply": _mt(side / "handoff_reply.json"),
        }

    def _mark_own(self, project_id: str, proj: dict[str, Any], keys: tuple[str, ...]) -> dict[str, float]:
        """Record mtimes written by this process so the watcher ignores our own writes."""
        cur = self._get_watch_mtimes(proj)
        own = self._own_mtimes.setdefault(project_id, {})
        for k, v in cur.items():
            if k not in own or k in keys:
                own[k] = v
        return cur

    def _revision_conflict(
        self,
        proj: dict[str, Any],
        expected_revision: Any,
        target_name: str,
    ) -> dict[str, Any] | None:
        expected = str(expected_revision or "").strip()
        if not expected:
            return None
        current = _project_revision(proj, target_name)
        if current == expected:
            return None
        return {
            "ok": False,
            "reason": "external_conflict",
            "error": "外部文件已更新，本次写入已取消。请先刷新，或另存为新快照。",
            "revision": current,
            "mtimes": self._get_watch_mtimes(proj),
        }

    def _render_project_to_runtime(self, project_id: str, skip_pending: bool = False) -> Path:
        proj = self._resolve_project(project_id)
        svg_path = Path(proj["svg_path"])
        cfg_path = Path(proj["config_path"]) if proj["config_path"] else None
        pending_overrides, pending_source = (None, "") if skip_pending else self._collect_pending_overrides(proj)
        watch_mtimes = self._get_watch_mtimes(proj)
        self._own_mtimes[project_id] = dict(watch_mtimes)
        html = render_workbench_html(
            svg_path=svg_path,
            config_path=cfg_path,
            master_dir=self._master_dir(),
            title=proj["title"],
            fig_id=svg_path.stem,
            mode="native",
            fixed_save_file=proj["fixed_file"],
            has_rebuild=bool(proj["has_rebuild"]),
            api_base="",
            studio_hub=True,
            project_id=proj["id"],
            default_theme=self._cfg.get("theme", "dark"),
            pending_overrides=pending_overrides,
            pending_source=pending_source,
            watch_mtimes=watch_mtimes,
            revision=_project_revision(proj),
            ui_prefs={
                "drawerOpen": bool(self._cfg.get("drawer_open", False)),
                "showVesselHandles": bool(self._cfg.get("show_vessel_handles", False)),
            },
        )
        self._wb_slot = 1 - self._wb_slot
        fname = "active_workbench.html" if self._wb_slot == 1 else "active_workbench_alt.html"
        out_path = RUNTIME_DIR / fname
        _atomic_write_text(out_path, html)
        return out_path

    def _render_hub_to_runtime(self, tab: str = "projects") -> Path:
        st = self.get_hub_state()
        html = render_hub_html(
            initial_tab=tab,
            default_theme=self._cfg.get("theme", "dark"),
            initial_state=st,
        )
        self._hub_slot = 1 - self._hub_slot
        fname = "hub.html" if self._hub_slot == 1 else "hub_alt.html"
        out_path = RUNTIME_DIR / fname
        _atomic_write_text(out_path, html)
        return out_path

    def _reload_payload(self, proj: dict[str, Any], target_name: str = "") -> dict[str, Any]:
        svg_path = Path(proj["svg_path"])
        cfg_path = Path(proj["config_path"]) if proj["config_path"] else None
        svg_inline, _ = normalize_inline_svg(svg_path.read_text(encoding="utf-8"))
        cfg_obj = json.loads(cfg_path.read_text(encoding="utf-8")) if (cfg_path and cfg_path.exists()) else {}
        return {
            "svg_inline": svg_inline,
            "cfg": cfg_obj,
            "revision": _project_revision(proj, target_name or None),
        }

    # ---------------- Exposed JS API methods ----------------

    def get_hub_state(self) -> dict[str, Any]:
        projects = self._reload_project_index(include_thumb=True)
        mdir = self._master_dir()
        cells = scan_master_cell_library(mdir)
        return {
            "ok": True,
            "theme": self._cfg.get("theme", "dark"),
            "scan_roots": list(self._cfg.get("scan_roots") or []),
            "master_dir": str(mdir) if mdir else "",
            "projects": projects,
            "master_cells": cells,
        }

    def set_theme(self, theme: str) -> dict[str, Any]:
        t = "light" if theme == "light" else "dark"
        self._cfg["theme"] = t
        save_studio_config(self._cfg)
        return {"ok": True, "theme": t}

    def set_ui_prefs(self, drawer_open: Any = None, show_vessel_handles: Any = None) -> dict[str, Any]:
        if drawer_open is not None:
            self._cfg["drawer_open"] = bool(drawer_open)
        if show_vessel_handles is not None:
            self._cfg["show_vessel_handles"] = bool(show_vessel_handles)
        save_studio_config(self._cfg)
        return {
            "ok": True,
            "drawer_open": bool(self._cfg.get("drawer_open", False)),
            "show_vessel_handles": bool(self._cfg.get("show_vessel_handles", False)),
        }

    def _consume_inbox_command(self) -> dict[str, Any] | None:
        if not INBOX_DIR.exists():
            return None
        files = sorted(INBOX_DIR.glob("cmd_*.json"))
        if not files:
            return None
        latest_obj: dict[str, Any] | None = None
        for f in files:
            try:
                parsed = json.loads(f.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    latest_obj = parsed
            except Exception:
                pass
            try:
                f.unlink()
            except OSError:
                pass
        if not latest_obj:
            return None
        _bring_window_to_front(self._win())
        cmd = str(latest_obj.get("cmd") or "focus").strip().lower()
        raw_path = str(latest_obj.get("path") or "").strip()
        tab = str(latest_obj.get("tab") or "projects").strip().lower()
        if cmd == "open" and raw_path:
            p = Path(raw_path).resolve()
            entry: dict[str, Any] | None = None
            if p.is_dir():
                svg = _pick_primary_svg(p)
                if svg:
                    entry = build_project_entry(svg_path=svg, work_dir=p, source_kind="workspace", include_thumb=False)
                    self._projects[entry["id"]] = entry
            elif p.is_file() and p.suffix.lower() == ".svg":
                entry = self._register_svg_path(p)
            if entry:
                return {"action": "open_project", "project_id": entry["id"], "title": entry["title"]}
        if cmd in ("hub", "open_hub") or tab == "gallery":
            return {"action": "open_hub", "tab": "gallery" if tab == "gallery" else "projects"}
        return {"action": "focus"}

    def _start_inbox_watcher(self) -> None:
        if self._inbox_thread is not None and self._inbox_thread.is_alive():
            return
        self._inbox_stop.clear()

        def _loop() -> None:
            while not self._inbox_stop.wait(0.5):
                try:
                    if not INBOX_DIR.exists():
                        continue
                    if not any(INBOX_DIR.glob("cmd_*.json")):
                        continue
                    with self._inbox_lock:
                        cmd = self._consume_inbox_command()
                    if not cmd:
                        continue
                    win = self._win()
                    is_dirty = bool(getattr(win, "confirm_close", False)) if win is not None else False
                    if is_dirty and cmd.get("action") in ("open_project", "open_hub"):
                        with self._inbox_lock:
                            self._pending_dirty_cmd = cmd
                    elif cmd.get("action") == "open_project" and cmd.get("project_id"):
                        self.open_project(cmd["project_id"])
                    elif cmd.get("action") == "open_hub":
                        self.open_hub(cmd.get("tab") or "projects")
                except Exception:
                    pass

        self._inbox_thread = threading.Thread(target=_loop, name="BioFigInboxWatcher", daemon=True)
        self._inbox_thread.start()

    def _stop_inbox_watcher(self) -> None:
        self._inbox_stop.set()

    def _pop_inbox_for_js(self) -> dict[str, Any] | None:
        with self._inbox_lock:
            if self._pending_dirty_cmd is not None:
                cmd = self._pending_dirty_cmd
                self._pending_dirty_cmd = None
                return cmd
            return self._consume_inbox_command()

    def poll_inbox(self) -> dict[str, Any]:
        try:
            return {"ok": True, "inbox_cmd": self._pop_inbox_for_js()}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "inbox_cmd": None}

    def list_projects_compact(self) -> dict[str, Any]:
        items = self._reload_project_index(include_thumb=False)
        compact = [
            {
                "id": p["id"],
                "title": p["title"],
                "badge": p["badge"],
                "work_dir": p["work_dir"],
            }
            for p in items
        ]
        return {"ok": True, "projects": compact}

    def open_project(self, project_id: str, skip_pending: bool = False) -> dict[str, Any]:
        try:
            win = self._win()
            if win is not None:
                win.confirm_close = False
            wb_path = self._render_project_to_runtime(project_id, skip_pending=bool(skip_pending))
            self._navigate_async(wb_path.as_uri())
            return {"ok": True, "url": wb_path.as_uri()}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def open_hub(self, tab: str = "projects") -> dict[str, Any]:
        try:
            win = self._win()
            if win is not None:
                win.confirm_close = False
            hub_path = self._render_hub_to_runtime(tab=tab or "projects")
            self._navigate_async(hub_path.as_uri())
            return {"ok": True, "url": hub_path.as_uri()}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def open_any_svg_dialog(self) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            start_dir = (self._cfg.get("scan_roots") or [str(Path.home())])[0]
            res = win.create_file_dialog(
                webview.FileDialog.OPEN,
                directory=start_dir if Path(start_dir).exists() else "",
                allow_multiple=False,
                file_types=("SVG 矢量机制图 (*.svg)",),
            )
            if not res:
                return {"ok": False, "cancelled": True}
            chosen = Path(res[0] if isinstance(res, (list, tuple)) else str(res))
            entry = self._register_svg_path(chosen)
            return self.open_project(entry["id"])
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def create_blank_canvas_dialog(self, title: str, width_pt: float, height_pt: float) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            safe_stem = re.sub(r'[\\/:*?"<>|]+', "_", (title or "new_figure").strip()) or "new_figure"
            start_dir = (self._cfg.get("scan_roots") or [str(Path.home())])[0]
            res = win.create_file_dialog(
                webview.FileDialog.SAVE,
                directory=start_dir if Path(start_dir).exists() else "",
                save_filename=f"{safe_stem}.svg",
                file_types=("SVG 矢量机制图 (*.svg)",),
            )
            if not res:
                return {"ok": False, "cancelled": True}
            chosen = Path(res[0] if isinstance(res, (list, tuple)) else str(res))
            if chosen.suffix.lower() != ".svg":
                chosen = chosen.with_suffix(".svg")
            create_blank_canvas_svg(chosen, title or chosen.stem, width_pt, height_pt)
            entry = self._register_svg_path(chosen)
            return self.open_project(entry["id"])
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def add_scan_root_dialog(self) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            res = win.create_file_dialog(webview.FileDialog.FOLDER)
            if not res:
                return {"ok": False, "cancelled": True}
            folder = str(Path(res[0] if isinstance(res, (list, tuple)) else str(res)).resolve())
            roots = list(self._cfg.get("scan_roots") or [])
            if all(Path(r).resolve() != Path(folder) for r in roots if Path(r).exists()):
                roots.append(folder)
                self._cfg["scan_roots"] = roots
                save_studio_config(self._cfg)
            return self.get_hub_state()
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def remove_scan_root(self, folder_str: str) -> dict[str, Any]:
        roots = [r for r in (self._cfg.get("scan_roots") or []) if r != folder_str]
        self._cfg["scan_roots"] = roots
        save_studio_config(self._cfg)
        return self.get_hub_state()

    def change_master_dir_dialog(self) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            res = win.create_file_dialog(webview.FileDialog.FOLDER)
            if not res:
                return {"ok": False, "cancelled": True}
            folder = str(Path(res[0] if isinstance(res, (list, tuple)) else str(res)).resolve())
            self._cfg["master_dir"] = folder
            save_studio_config(self._cfg)
            return self.get_hub_state()
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def open_in_explorer(self, folder_str: str) -> dict[str, Any]:
        try:
            p = Path(folder_str)
            target = p.parent if p.is_file() else p
            if not target.exists():
                return {"ok": False, "error": f"目录不存在: {target}"}
            os.startfile(str(target))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_dirty(self, flag: bool) -> dict[str, Any]:
        try:
            win = self._win()
            if win is not None:
                win.confirm_close = bool(flag)
            return {"ok": True, "dirty": bool(flag)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def autosave(
        self,
        project_id: str,
        content: str,
        expected_revision: Any = None,
        target_name: str = "",
    ) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            json.loads(content)
            with self._write_lock:
                conflict = self._revision_conflict(proj, expected_revision, target_name or proj["fixed_file"])
                if conflict:
                    return conflict
                target = _side_dir(work_dir) / "autosave.json"
                _atomic_write_text(target, content)
                mtimes = self._mark_own(project_id, proj, ("autosave",))
                revision = _project_revision(proj, target_name or proj["fixed_file"])
            return {
                "ok": True,
                "ts": datetime.now().strftime("%H:%M:%S"),
                "revision": revision,
                "mtimes": mtimes,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def discard_autosave(self, project_id: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            as_path = work_dir / SIDE_DIR_NAME / "autosave.json"
            if as_path.exists():
                as_path.unlink()
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def save_fixed(
        self,
        project_id: str,
        filename: str,
        content: str,
        expected_revision: Any = None,
    ) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            safe = validate_json_filename(filename or proj["fixed_file"])
            _guard_writable_name(safe)
            json.loads(content)
            target = (work_dir / safe).resolve()
            if target.parent != work_dir:
                raise ValueError("不允许越界写入")
            with self._write_lock:
                conflict = self._revision_conflict(proj, expected_revision, safe)
                if conflict:
                    return conflict
                _atomic_write_text(target, content)
                as_path = work_dir / SIDE_DIR_NAME / "autosave.json"
                if as_path.exists():
                    try:
                        as_path.unlink()
                    except OSError:
                        pass
                mtimes = self._mark_own(project_id, proj, ("working", "autosave"))
                revision = _project_revision(proj, safe)
            return {
                "ok": True,
                "filename": safe,
                "path": str(target),
                "bytes": len(content.encode("utf-8")),
                "revision": revision,
                "mtimes": mtimes,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def save_as(self, project_id: str, filename: str, content: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            safe = validate_json_filename(filename)
            _guard_writable_name(safe)
            json.loads(content)
            target = (work_dir / safe).resolve()
            if target.parent != work_dir:
                raise ValueError("不允许越界写入")
            if target.exists():
                return {"ok": False, "error": f"已存在: {safe}，请换一个文件名"}
            with self._write_lock:
                _atomic_write_text(target, content)
                revision = _project_revision(proj, safe)
            return {
                "ok": True,
                "filename": safe,
                "path": str(target),
                "bytes": len(content.encode("utf-8")),
                "revision": revision,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def commit_save(
        self,
        project_id: str,
        filename: str,
        content: str,
        qa_json: str = "[]",
        expected_revision: Any = None,
        publish_handoff: bool = True,
    ) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            safe = validate_json_filename(filename or proj["fixed_file"])
            _guard_writable_name(safe)
            ov_obj = json.loads(content)
            if not isinstance(ov_obj, dict):
                raise ValueError("Overrides 内容必须为 JSON 对象")
            qa_list: list[dict[str, Any]] = []
            if qa_json:
                try:
                    parsed_qa = json.loads(qa_json) if isinstance(qa_json, str) else qa_json
                    if isinstance(parsed_qa, list):
                        qa_list = parsed_qa
                except Exception:
                    qa_list = []
            target = (work_dir / safe).resolve()
            if target.parent != work_dir:
                raise ValueError("不允许越界写入")
            with self._write_lock:
                conflict = self._revision_conflict(proj, expected_revision, safe)
                if conflict:
                    return conflict
                _atomic_write_text(target, content)
                as_path = work_dir / SIDE_DIR_NAME / "autosave.json"
                if as_path.exists():
                    try:
                        as_path.unlink()
                    except OSError:
                        pass
                revision = _project_revision(proj, safe)
                handoff_saved_at = ""
                if publish_handoff:
                    handoff = _write_handoff_files(
                        proj, ov_obj, safe, qa_list=qa_list, rendered=False, revision=revision
                    )
                    handoff_saved_at = handoff["saved_at"]
                    mtimes = self._mark_own(project_id, proj, ("working", "autosave", "handoff"))
                else:
                    mtimes = self._mark_own(project_id, proj, ("working", "autosave"))
            return {
                "ok": True,
                "filename": safe,
                "path": str(target),
                "bytes": len(content.encode("utf-8")),
                "saved_at": handoff_saved_at,
                "handoff": str(work_dir / SIDE_DIR_NAME / "handoff.json") if publish_handoff else "",
                "handoff_published": bool(publish_handoff),
                "revision": revision,
                "mtimes": mtimes,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def poll_changes(self, project_id: str, known: dict[str, Any] | None = None) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            cur = self._get_watch_mtimes(proj)
            ref = self._own_mtimes.get(project_id)
            if not isinstance(ref, dict) or not ref:
                ref = known if isinstance(known, dict) and known else {}
            changed: list[str] = []
            for k in cur:
                cur_v = float(cur.get(k, 0.0) or 0.0)
                ref_v = float(ref.get(k, 0.0) or 0.0)
                if abs(cur_v - ref_v) > 0.05:
                    changed.append(k)
            if "reply" in changed and project_id in self._own_mtimes:
                self._own_mtimes[project_id]["reply"] = cur["reply"]
            inbox_cmd = self._pop_inbox_for_js()
            return {
                "ok": True,
                "changed": changed,
                "mtimes": cur,
                "revision": _project_revision(proj),
                "inbox_cmd": inbox_cmd,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc), "changed": [], "mtimes": {}, "revision": "", "inbox_cmd": None}

    def ack_watch(self, project_id: str) -> dict[str, Any]:
        """Acknowledge the current on-disk watch state after the user dismisses an update banner."""
        try:
            proj = self._resolve_project(project_id)
            self._own_mtimes[project_id] = self._get_watch_mtimes(proj)
            return {"ok": True, "mtimes": dict(self._own_mtimes[project_id])}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def read_reply(self, project_id: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            side = work_dir / SIDE_DIR_NAME
            handoff_rev = ""
            handoff_saved_at = ""
            hf_path = side / "handoff.json"
            if hf_path.exists():
                try:
                    hf = json.loads(hf_path.read_text(encoding="utf-8"))
                    handoff_rev = str(hf.get("revision") or "")
                    handoff_saved_at = str(hf.get("saved_at") or "")
                except Exception:
                    handoff_rev = ""
                    handoff_saved_at = ""
            rp = side / "handoff_reply.json"
            if not rp.exists():
                return {
                    "ok": True,
                    "exists": False,
                    "reply": None,
                    "mtime": 0.0,
                    "handoff_revision": handoff_rev,
                    "handoff_saved_at": handoff_saved_at,
                    "handoff_path": str(hf_path) if hf_path.exists() else "",
                    "work_dir": str(work_dir),
                }
            data = json.loads(rp.read_text(encoding="utf-8"))
            return {
                "ok": True,
                "exists": True,
                "reply": data,
                "mtime": round(rp.stat().st_mtime, 3),
                "handoff_revision": handoff_rev,
                "handoff_saved_at": handoff_saved_at,
                "handoff_path": str(hf_path) if hf_path.exists() else "",
                "work_dir": str(work_dir),
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc), "exists": False, "reply": None, "handoff_revision": ""}

    def copy_handoff_command(self, project_id: str) -> dict[str, Any]:
        """Copy a concise biofig_handoff.py read command for the active figure to the clipboard."""
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            cli = ENGINE_DIR / "biofig_handoff.py"
            cmd = f'python "{cli}" read "{work_dir}"'
            copied = _copy_text_to_clipboard(cmd)
            return {
                "ok": True,
                "copied": copied,
                "command": cmd,
                "handoff_md": str(work_dir / SIDE_DIR_NAME / "HANDOFF.md"),
                "work_dir": str(work_dir),
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def reload_project_payload(self, project_id: str, target_name: str = "") -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            payload = self._reload_payload(proj, target_name)
            mtimes = self._get_watch_mtimes(proj)
            self._own_mtimes[project_id] = dict(mtimes)
            return {"ok": True, "mtimes": mtimes, **payload}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def export_preview(self, project_id: str, data_url: str, scale: int = 3) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            if "," not in (data_url or ""):
                return {"ok": False, "error": "无效的 PNG 数据"}
            raw = base64.b64decode(data_url.split(",", 1)[1])
            pv_dir = _side_dir(work_dir) / "previews"
            pv_dir.mkdir(parents=True, exist_ok=True)
            stem = Path(proj["svg_path"]).stem
            sc = max(1, min(6, int(scale or 3)))
            stamp = datetime.now().strftime("%m%d_%H%M")
            target = pv_dir / f"{stem}_{stamp}_{sc}x.png"
            if target.exists():
                stamp_s = datetime.now().strftime("%m%d_%H%M%S")
                target = pv_dir / f"{stem}_{stamp_s}_{sc}x.png"
            _atomic_write_bytes(target, raw)
            rel_path = str(target.relative_to(work_dir))
            copied = _copy_text_to_clipboard(str(target))

            # Record preview into existing handoff.json (or create a minimal handoff)
            hf_path = _side_dir(work_dir) / "handoff.json"
            if hf_path.exists():
                try:
                    hf = json.loads(hf_path.read_text(encoding="utf-8"))
                    pvs = [p for p in (hf.get("previews") or []) if isinstance(p, str)]
                    if rel_path not in pvs:
                        pvs.append(rel_path)
                    hf["previews"] = pvs[-10:]
                    _atomic_write_text(hf_path, json.dumps(hf, ensure_ascii=False, indent=2))
                    _atomic_write_text(_side_dir(work_dir) / "HANDOFF.md", _render_handoff_markdown(hf))
                except Exception:
                    pass
            else:
                _write_handoff_files(
                    proj,
                    {},
                    proj["fixed_file"],
                    qa_list=[],
                    rendered=False,
                    append_preview=rel_path,
                    revision=_project_revision(proj),
                )
            mtimes = self._mark_own(project_id, proj, ("handoff",))

            return {
                "ok": True,
                "path": str(target),
                "rel_path": rel_path,
                "filename": target.name,
                "copied": copied,
                "mtimes": mtimes,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def list_versions(self, project_id: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            fixed_name = proj["fixed_file"]
            files = []
            for p in work_dir.glob("*.json"):
                low = p.name.lower()
                if "override" in low or p.name == fixed_name:
                    st = p.stat()
                    files.append({"name": p.name, "size": st.st_size, "mtime": st.st_mtime})
            files.sort(key=lambda x: x["mtime"], reverse=True)
            return {"ok": True, "files": files}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "files": []}

    def load_version(self, project_id: str, name: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            safe = validate_json_filename(name)
            target = (work_dir / safe).resolve()
            if target.parent != work_dir or not target.exists():
                return {"ok": False, "error": f"未找到文件: {safe}"}
            data = json.loads(target.read_text(encoding="utf-8"))
            return {"ok": True, "name": safe, "data": data}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def rebuild_figure(
        self,
        project_id: str,
        filename: str,
        content: str,
        qa_json: str = "[]",
        expected_revision: Any = None,
    ) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            rb_str = proj.get("rebuild_script") or ""
            rb_script = Path(rb_str).resolve() if rb_str else None
            if not rb_script or not rb_script.exists():
                return {"ok": False, "error": "当前图未配置 Route A 后端重渲染脚本"}
            with self._rebuild_lock:
                safe = validate_json_filename(filename or proj["fixed_file"])
                _guard_writable_name(safe)
                ov_obj = json.loads(content)
                target = (work_dir / safe).resolve()
                if target.parent != work_dir:
                    raise ValueError("不允许越界写入")

                with self._write_lock:
                    conflict = self._revision_conflict(proj, expected_revision, safe)
                    if conflict:
                        return conflict

                    # a/b. Save round snapshot layout_overrides_rN.json
                    r_nums: list[int] = []
                    for p in work_dir.glob("layout_overrides_r*.json"):
                        m = SNAPSHOT_R_RE.match(p.name)
                        if m:
                            r_nums.append(int(m.group(1)))
                    next_r = (max(r_nums) + 1) if r_nums else 1
                    snap_name = f"layout_overrides_r{next_r}.json"
                    _atomic_write_text(work_dir / snap_name, content)

                    # c. Save pre-rebuild SVG/config/spec into .biofig/history/<ts>/
                    hist_root = _side_dir(work_dir) / "history"
                    hist_root.mkdir(parents=True, exist_ok=True)
                    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                    hdir = hist_root / ts
                    while hdir.exists():
                        time.sleep(0.25)
                        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                        hdir = hist_root / ts
                    hdir.mkdir(parents=True, exist_ok=True)

                    svg_path = Path(proj["svg_path"])
                    cfg_path = Path(proj["config_path"]) if proj["config_path"] else None
                    if svg_path.exists():
                        shutil.copy2(svg_path, hdir / svg_path.name)
                    if cfg_path and cfg_path.exists():
                        shutil.copy2(cfg_path, hdir / cfg_path.name)
                    for sp in sorted(work_dir.glob("*_spec.json")):
                        if sp.is_file():
                            shutil.copy2(sp, hdir / sp.name)

                    old_dirs = sorted(
                        [d for d in hist_root.iterdir() if d.is_dir() and HISTORY_TS_RE.match(d.name)],
                        key=lambda d: d.name,
                        reverse=True,
                    )
                    for old_d in old_dirs[MAX_HISTORY_ROUNDS:]:
                        shutil.rmtree(old_d, ignore_errors=True)

                    # d. Write working file, then run the rebuild script outside the write lock
                    _atomic_write_text(target, content)

                def _restore_hdir() -> None:
                    with self._write_lock:
                        for f in hdir.iterdir():
                            if f.is_file():
                                shutil.copy2(f, work_dir / f.name)

                cmd = [sys.executable, str(rb_script), "--overrides", str(target), "--commit-spec"]
                try:
                    proc = subprocess.run(
                        cmd,
                        cwd=str(work_dir),
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=90,
                    )
                    if proc.returncode != 0:
                        _restore_hdir()
                        err_msg = (proc.stderr or proc.stdout or "").strip()[-600:]
                        return {"ok": False, "error": f"重建脚本返回码 {proc.returncode}: {err_msg}（已自动恢复上一轮 SVG/config）"}
                except subprocess.TimeoutExpired:
                    _restore_hdir()
                    return {"ok": False, "error": "后端重渲染超时（>90s）（已自动恢复上一轮 SVG/config）"}
                except Exception as exc:
                    _restore_hdir()
                    return {"ok": False, "error": f"{exc}（已自动恢复上一轮 SVG/config）"}

                as_path = work_dir / SIDE_DIR_NAME / "autosave.json"
                if as_path.exists():
                    try:
                        as_path.unlink()
                    except OSError:
                        pass
                qa_list: list[dict[str, Any]] = []
                if qa_json:
                    try:
                        parsed_qa = json.loads(qa_json) if isinstance(qa_json, str) else qa_json
                        if isinstance(parsed_qa, list):
                            qa_list = parsed_qa
                    except Exception:
                        qa_list = []
                with self._write_lock:
                    revision = _project_revision(proj, safe)
                    _write_handoff_files(
                        proj,
                        ov_obj if isinstance(ov_obj, dict) else {},
                        safe,
                        qa_list=qa_list,
                        rendered=True,
                        revision=revision,
                    )
                    mtimes = self._mark_own(
                        project_id, proj, ("svg", "config", "working", "autosave", "handoff")
                    )
                payload = self._reload_payload(proj)
                return {
                    "ok": True,
                    "filename": safe,
                    "snapshot": snap_name,
                    "revision": revision,
                    "history": ts,
                    "mtimes": mtimes,
                    "svg_inline": payload["svg_inline"],
                    "cfg": payload["cfg"],
                    "log": (proc.stdout or "").strip()[-400:],
                }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def list_history(self, project_id: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            hist_root = work_dir / SIDE_DIR_NAME / "history"
            if not hist_root.exists():
                return {"ok": True, "items": []}
            items = []
            for d in sorted(
                [x for x in hist_root.iterdir() if x.is_dir() and HISTORY_TS_RE.match(x.name)],
                key=lambda x: x.name,
                reverse=True,
            ):
                files = sorted([f.name for f in d.iterdir() if f.is_file()])
                items.append({"ts": d.name, "files": files})
            return {"ok": True, "items": items}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "items": []}

    def restore_history(self, project_id: str, ts: str, target_name: str = "") -> dict[str, Any]:
        try:
            clean_ts = (ts or "").strip()
            if not HISTORY_TS_RE.match(clean_ts):
                raise ValueError(f"非法历史时间戳: {clean_ts}")
            proj = self._resolve_project(project_id)
            work_dir = Path(proj["work_dir"]).resolve()
            hist_root = (work_dir / SIDE_DIR_NAME / "history").resolve()
            hdir = (hist_root / clean_ts).resolve()
            if hdir.parent != hist_root or not hdir.is_dir():
                return {"ok": False, "error": f"未找到历史记录: {clean_ts}"}
            with self._write_lock:
                for f in hdir.iterdir():
                    if f.is_file():
                        shutil.copy2(f, work_dir / f.name)
                self._own_mtimes[project_id] = self._get_watch_mtimes(proj)
            payload = self._reload_payload(proj, target_name)
            mtimes = dict(self._own_mtimes.get(project_id, {}))
            return {"ok": True, "ts": clean_ts, "mtimes": mtimes, **payload}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def export_offline_html_dialog(self, project_id: str) -> dict[str, Any]:
        try:
            proj = self._resolve_project(project_id)
            svg_path = Path(proj["svg_path"])
            cfg_path = Path(proj["config_path"]) if proj["config_path"] else None
            html = render_workbench_html(
                svg_path=svg_path,
                config_path=cfg_path,
                master_dir=self._master_dir(),
                title=proj["title"] + "（纯离线单文件）",
                fig_id=svg_path.stem,
                mode="offline",
                fixed_save_file=proj["fixed_file"],
                has_rebuild=False,
                default_theme=self._cfg.get("theme", "dark"),
            )
            def_name = f"{svg_path.stem}_offline_tweaker.html"
            return self.export_text_dialog(def_name, html, "独立离线网页 (*.html)", default_dir=proj["work_dir"])
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def export_text_dialog(
        self,
        default_name: str,
        content: str,
        file_type_label: str = "所有文件 (*.*)",
        default_dir: str = "",
    ) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            start_dir = default_dir if (default_dir and Path(default_dir).exists()) else ""
            res = win.create_file_dialog(
                webview.FileDialog.SAVE,
                directory=start_dir,
                save_filename=default_name,
                file_types=(file_type_label,),
            )
            if not res:
                return {"ok": False, "cancelled": True}
            target = Path(res[0] if isinstance(res, (list, tuple)) else str(res))
            _atomic_write_text(target, content)
            return {"ok": True, "filename": target.name, "path": str(target)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def export_png_dialog(self, default_name: str, data_url: str) -> dict[str, Any]:
        win = self._win()
        if win is None:
            return {"ok": False, "error": "窗口未就绪"}
        try:
            import webview

            if "," not in data_url:
                return {"ok": False, "error": "无效的 PNG 数据"}
            raw = base64.b64decode(data_url.split(",", 1)[1])
            res = win.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=default_name,
                file_types=("PNG 高清图片 (*.png)",),
            )
            if not res:
                return {"ok": False, "cancelled": True}
            target = Path(res[0] if isinstance(res, (list, tuple)) else str(res))
            if target.suffix.lower() != ".png":
                target = target.with_suffix(".png")
            _atomic_write_bytes(target, raw)
            return {"ok": True, "filename": target.name, "path": str(target)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
