# -*- coding: utf-8 -*-
"""BioFig Studio Agent Handoff CLI (0-Token local companion script).

Subcommands:
  read  <fig_dir>                                               Print compact handoff summary (<=30 lines)
  reply <fig_dir> --uid <uid> --status <stage> [opts]           Atomically append/update agent reply
  open  <fig_dir>                                               Launch BioFig Studio directly on <fig_dir>
"""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Any

SIDE_DIR = ".biofig"
PYTHONW_EXE = Path(sys.executable).with_name("pythonw.exe")
STUDIO_DIR = Path(__file__).resolve().parent.parent
STUDIO_ENTRY = STUDIO_DIR / "biofig_studio.py"
STUDIO_INBOX = STUDIO_DIR / "runtime" / "inbox"
MUTEX_NAME = "Local\\BioFigStudio_SingleInstance"


def _atomic_write_text(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".bfh_tmp_", suffix=target.suffix or ".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp, target)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _resolve_dir(raw: str) -> Path:
    p = Path(raw).resolve()
    if p.is_file():
        return p.parent
    return p


def cmd_read(fig_dir: Path) -> int:
    hf_path = fig_dir / SIDE_DIR / "handoff.json"
    rp_path = fig_dir / SIDE_DIR / "handoff_reply.json"
    if not hf_path.exists():
        print(f"NO_HANDOFF: {hf_path} 不存在（请先在 BioFig Studio 按 Ctrl+S 保存）")
        return 1

    hf = json.loads(hf_path.read_text(encoding="utf-8"))
    reply_map: dict[str, dict[str, Any]] = {}
    if rp_path.exists():
        try:
            rp = json.loads(rp_path.read_text(encoding="utf-8"))
            for it in (rp.get("items") or []):
                if isinstance(it, dict) and it.get("uid"):
                    reply_map[str(it["uid"])] = it
        except Exception:
            pass

    fig = hf.get("figure") or {}
    annots = hf.get("annotations") or []
    chg = hf.get("changes_since_render") or {}
    qa = hf.get("qa") or []
    previews = hf.get("previews") or []

    lines: list[str] = []
    rev_short = str(hf.get("revision") or "")[:19]
    rev_part = f" | rev={rev_short}" if rev_short else ""
    lines.append(f"[HANDOFF] {fig.get('id', fig_dir.name)} | saved_at={hf.get('saved_at', '')}{rev_part} | rendered={fig.get('rendered', False)}")
    lines.append(f"  dir={fig_dir}")
    lines.append(f"  svg={Path(fig.get('svg', '')).name if fig.get('svg') else '-'} | overrides={fig.get('overrides', '-')} | rebuild={Path(fig.get('rebuild_script', '')).name if fig.get('rebuild_script') else '-'}")

    # Annotations (budget up to 12 lines)
    lines.append(f"[ANNOTATIONS] ({len(annots)})")
    if not annots:
        lines.append("  (none)")
    else:
        for a in annots[:12]:
            uid = str(a.get("uid") or a.get("id") or "")
            rep = reply_map.get(uid)
            st = f" [{rep.get('status', '')}]" if rep else " [open]"
            tid = f" target={a.get('target_id')}" if a.get("target_id") else ""
            note = str(a.get("note") or "(empty)").replace("\n", " ")[:90]
            lines.append(f"  {uid}{st} #{a.get('num', '?')} ({a.get('x', 0)},{a.get('y', 0)}){tid}: {note}")
        if len(annots) > 12:
            lines.append(f"  ... (+{len(annots) - 12} more in {hf_path.name})")

    # Changes since render (compact)
    chg_parts = []
    for k in ("moved", "resized", "rotated", "added", "deleted", "labels_edited"):
        vals = chg.get(k) or []
        if vals:
            head = ",".join(vals[:6]) + (f"+{len(vals) - 6}" if len(vals) > 6 else "")
            chg_parts.append(f"{k}=[{head}]")
    lines.append("[CHANGES] " + ("; ".join(chg_parts) if chg_parts else "(none)"))

    # QA warnings/errors (budget up to 5 lines)
    lines.append(f"[QA] ({len(qa)} err/warn)")
    if not qa:
        lines.append("  (clean)")
    else:
        for q in qa[:5]:
            tid = f" [{q.get('target_id')}]" if q.get("target_id") else ""
            lines.append(f"  [{str(q.get('sev', 'warn')).upper()}]{tid} {str(q.get('title', ''))[:90]}")
        if len(qa) > 5:
            lines.append(f"  ... (+{len(qa) - 5} more)")

    # Latest preview
    if previews:
        lines.append(f"[PREVIEW] {fig_dir / previews[-1]}")

    # Enforce <= 30 lines ceiling
    for line in lines[:30]:
        print(line)
    return 0


def cmd_reply(fig_dir: Path, uid: str, status: str, reason: str, changed: str) -> int:
    clean_uid = (uid or "").strip()
    if not clean_uid:
        print("ERROR: --uid 不能为空", file=sys.stderr)
        return 2
    side = fig_dir / SIDE_DIR
    side.mkdir(parents=True, exist_ok=True)
    hf_path = side / "handoff.json"
    rp_path = side / "handoff_reply.json"

    for_saved_at = ""
    for_revision = ""
    if hf_path.exists():
        try:
            hf_obj = json.loads(hf_path.read_text(encoding="utf-8"))
            for_saved_at = str(hf_obj.get("saved_at") or "")
            for_revision = str(hf_obj.get("revision") or "")
        except Exception:
            for_saved_at = ""
            for_revision = ""

    items: list[dict[str, Any]] = []
    if rp_path.exists():
        try:
            old = json.loads(rp_path.read_text(encoding="utf-8"))
            if isinstance(old, dict) and isinstance(old.get("items"), list):
                items = [it for it in old["items"] if isinstance(it, dict)]
        except Exception:
            items = []

    changed_ids = [x.strip() for x in (changed or "").split(",") if x.strip()]
    new_item = {
        "uid": clean_uid,
        "status": status,
        "reason": reason or "",
        "changed_ids": changed_ids,
        "replied_at": datetime.now().astimezone().isoformat(timespec="seconds"),
    }

    replaced = False
    for idx, it in enumerate(items):
        if str(it.get("uid") or "") == clean_uid:
            items[idx] = new_item
            replaced = True
            break
    if not replaced:
        items.append(new_item)

    payload = {
        "schema": "biofig.reply/1",
        "for_saved_at": for_saved_at,
        "for_revision": for_revision,
        "updated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "items": items,
    }
    _atomic_write_text(rp_path, json.dumps(payload, ensure_ascii=False, indent=2))
    print(f"REPLY_SAVED uid={clean_uid} status={status} file={rp_path}")
    return 0


def _is_studio_running() -> bool:
    if sys.platform != "win32":
        return False
    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenMutexW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
        kernel32.OpenMutexW.restype = wintypes.HANDLE
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL
        SYNCHRONIZE = 0x00100000
        h = kernel32.OpenMutexW(SYNCHRONIZE, False, MUTEX_NAME)
        if h:
            kernel32.CloseHandle(h)
            return True
    except Exception:
        pass
    return False


def cmd_open(fig_dir: Path) -> int:
    if not STUDIO_ENTRY.exists():
        print(f"ERROR: BioFig Studio 入口不存在: {STUDIO_ENTRY}", file=sys.stderr)
        return 2
    if _is_studio_running():
        STUDIO_INBOX.mkdir(parents=True, exist_ok=True)
        target = STUDIO_INBOX / f"cmd_{int(time.time() * 1000)}_{os.getpid()}.json"
        payload = {
            "cmd": "open",
            "path": str(fig_dir.resolve()),
            "tab": "projects",
            "ts": time.time(),
        }
        _atomic_write_text(target, json.dumps(payload, ensure_ascii=False))
        print(f"SIGNALED_STUDIO project={fig_dir} inbox={target.name}")
        return 0

    exe = str(PYTHONW_EXE) if PYTHONW_EXE.exists() else sys.executable
    if sys.platform == "win32":
        try:
            shell32 = ctypes.WinDLL("shell32", use_last_error=True)
            shell32.ShellExecuteW.argtypes = [
                wintypes.HWND,
                wintypes.LPCWSTR,
                wintypes.LPCWSTR,
                wintypes.LPCWSTR,
                wintypes.LPCWSTR,
                ctypes.c_int,
            ]
            shell32.ShellExecuteW.restype = wintypes.HINSTANCE
            params = f'"{STUDIO_ENTRY}" --project "{fig_dir}"'
            rc = shell32.ShellExecuteW(None, "open", exe, params, str(STUDIO_DIR), 1)
            if rc and int(rc) > 32:
                print(f"LAUNCHED_STUDIO project={fig_dir}")
                return 0
        except Exception:
            pass
    flags = (subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP) if sys.platform == "win32" else 0
    subprocess.Popen([exe, str(STUDIO_ENTRY), "--project", str(fig_dir)], creationflags=flags)
    print(f"LAUNCHED_STUDIO project={fig_dir}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BioFig Studio 0-Token agent handoff CLI.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_read = sub.add_parser("read", help="Print compact handoff summary (<=30 lines)")
    p_read.add_argument("fig_dir", type=str, help="Figure directory (or SVG path)")

    p_reply = sub.add_parser("reply", help="Write/update agent reply for an annotation uid")
    p_reply.add_argument("fig_dir", type=str, help="Figure directory (or SVG path)")
    p_reply.add_argument("--uid", required=True, help="Annotation uid (e.g. a3_7f2c)")
    p_reply.add_argument(
        "--status",
        required=True,
        choices=("received", "working", "needs_info", "done", "rejected"),
        help="Resolution stage/status",
    )
    p_reply.add_argument("--reason", default="", help="Optional rationale (required/recommended for rejected)")
    p_reply.add_argument("--changed", default="", help="Comma-separated changed element IDs")

    p_open = sub.add_parser("open", help="Launch BioFig Studio directly on fig_dir")
    p_open.add_argument("fig_dir", type=str, help="Figure directory (or SVG path)")

    args = parser.parse_args(argv)
    fig_dir = _resolve_dir(args.fig_dir)
    if args.cmd == "read":
        return cmd_read(fig_dir)
    if args.cmd == "reply":
        return cmd_reply(fig_dir, args.uid, args.status, args.reason, args.changed)
    if args.cmd == "open":
        return cmd_open(fig_dir)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
