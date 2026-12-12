# -*- coding: utf-8 -*-
"""BioFig Studio — Native Zero-Port Desktop Application Entrypoint (v2.2).

Uses Windows native Edge WebView2 via pywebview with file:/// direct loading and
native IPC (js_api) — ZERO HTTP server, ZERO TCP port, ZERO proxy interception.
Enforces single-instance execution via a Win32 Mutex + zero-port runtime/inbox/.

Usage:
  python biofig_studio.py                          # Open Unified Hub (Projects + Master Cell Gallery)
  python biofig_studio.py --project <dir_or_svg>   # Jump directly into a figure workbench
  python biofig_studio.py --tab gallery            # Open directly on Cell Master Library Gallery
"""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from studio_core import (  # noqa: E402
    StudioApi,
    _pick_primary_svg,
    build_project_entry,
    enqueue_inbox_command,
)

MUTEX_NAME = "Local\\BioFigStudio_SingleInstance"
APP_USER_MODEL_ID = "BioFigStudio.Desktop"
ERROR_ALREADY_EXISTS = 183


def set_windows_app_id(app_id: str = APP_USER_MODEL_ID) -> None:
    """Register an explicit Windows AppUserModelID so the taskbar uses BioFig Studio's own icon."""
    if sys.platform != "win32":
        return
    try:
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        shell32.SetCurrentProcessExplicitAppUserModelID.argtypes = [wintypes.LPCWSTR]
        shell32.SetCurrentProcessExplicitAppUserModelID.restype = ctypes.c_long
        shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
    except Exception:
        pass


def acquire_single_instance_mutex(name: str = MUTEX_NAME) -> tuple[int | None, bool]:
    """Acquire a Windows named mutex. Returns (handle, already_running)."""
    if sys.platform != "win32":
        return None, False
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    kernel32.CreateMutexW.restype = wintypes.HANDLE
    handle = kernel32.CreateMutexW(None, False, name)
    last_err = ctypes.get_last_error()
    if not handle:
        return None, False
    return int(handle), (last_err == ERROR_ALREADY_EXISTS)


def release_single_instance_mutex(handle: int | None) -> None:
    if handle and sys.platform == "win32":
        try:
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel32.CloseHandle.restype = wintypes.BOOL
            kernel32.CloseHandle(wintypes.HANDLE(handle))
        except Exception:
            pass


def resolve_initial_project(api: StudioApi, raw_target: str | None) -> str | None:
    if not raw_target:
        return None
    p = Path(raw_target).resolve()
    if not p.exists():
        return None
    if p.is_dir():
        svg = _pick_primary_svg(p)
        if not svg:
            return None
        entry = build_project_entry(svg_path=svg, work_dir=p, source_kind="workspace", include_thumb=False)
        api._projects[entry["id"]] = entry
        return entry["id"]
    if p.is_file() and p.suffix.lower() == ".svg":
        entry = api._register_svg_path(p)
        return entry["id"]
    return None


def run_studio(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Launch BioFig Studio native zero-port desktop workbench.")
    parser.add_argument("--project", type=str, default=None, help="Optional figure folder or .svg path to open directly")
    parser.add_argument("--tab", type=str, choices=("projects", "gallery"), default="projects", help="Initial Hub tab")
    parser.add_argument("--debug", action="store_true", help="Enable WebView2 DevTools")
    args = parser.parse_args(argv)

    mutex_handle, already_running = acquire_single_instance_mutex()
    if already_running:
        try:
            if args.project:
                enqueue_inbox_command("open", path=args.project, tab=args.tab)
            else:
                enqueue_inbox_command("focus", path=None, tab=args.tab)
        finally:
            release_single_instance_mutex(mutex_handle)
        return 0

    try:
        set_windows_app_id()
        import webview

        window_ref: dict[str, object] = {"win": None}
        api = StudioApi(window_ref=window_ref)

        init_pid = resolve_initial_project(api, args.project)
        if init_pid:
            start_html = api._render_project_to_runtime(init_pid)
        else:
            start_html = api._render_hub_to_runtime(tab=args.tab)

        bg_color = "#111113" if api._cfg.get("theme", "dark") == "dark" else "#F7F7F8"
        icon_file = APP_DIR / "assets" / "biofig.ico"
        icon_arg = str(icon_file) if icon_file.is_file() else None
        win = webview.create_window(
            "BioFig Studio — 机制图排版工作台",
            url=start_html.as_uri(),
            js_api=api,
            width=1520,
            height=920,
            min_size=(1040, 660),
            background_color=bg_color,
            text_select=True,
        )
        window_ref["win"] = win
        api._start_inbox_watcher()
        try:
            webview.start(
                gui="edgechromium",
                debug=args.debug,
                icon=icon_arg,
                localization={"global.quitConfirmation": "当前图有未保存的修改，确定关闭 BioFig Studio 吗？"},
            )
        finally:
            api._stop_inbox_watcher()
        return 0
    finally:
        release_single_instance_mutex(mutex_handle)


if __name__ == "__main__":
    raise SystemExit(run_studio())
