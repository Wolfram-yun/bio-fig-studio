# -*- coding: utf-8 -*-
"""Regression test suite for BioFig Studio v2.2 Phase 6 (UI Simplification + Agent Sync UX + SVG Sanitization)."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
ENGINE_DIR = APP_DIR / "engine"
DEMO_PANEL = APP_DIR / "examples" / "demo_signaling_panel"
HANDOFF_CLI = ENGINE_DIR / "biofig_handoff.py"
WORKBENCH_HTML = ENGINE_DIR / "tweaker_assets" / "workbench.html"
WORKBENCH_CSS = ENGINE_DIR / "tweaker_assets" / "workbench.css"
WORKBENCH_JS = ENGINE_DIR / "tweaker_assets" / "workbench.js"
HUB_HTML = APP_DIR / "assets" / "hub.html"
HUB_JS = APP_DIR / "assets" / "hub.js"

for p in (str(APP_DIR), str(ENGINE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import build_workbench  # noqa: E402
import studio_core  # noqa: E402


def snapshot_hashes(folder: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for ext in ("*.svg", "*.json"):
        for p in sorted(folder.glob(ext)):
            if p.is_file():
                out[p.name] = hashlib.sha1(p.read_bytes()).hexdigest()
    return out


def main() -> int:
    demo_before = snapshot_hashes(DEMO_PANEL)
    assert demo_before, "Demo panel folder missing expected files"

    orig_cfg = studio_core.CONFIG_FILE
    orig_rt = studio_core.RUNTIME_DIR
    orig_inbox = studio_core.INBOX_DIR
    tmp_root = Path(tempfile.mkdtemp(prefix="biofig_v22_p6_"))
    try:
        # 1. SVG Sanitization
        dirty_svg = (
            '<?xml version="1.0"?>'
            '<svg viewBox="0 0 100 100" onload="alert(1)">'
            '<script>evil()</script>'
            '<foreignObject width="10" height="10"><div>x</div></foreignObject>'
            '<a href="javascript:alert(2)"><rect x="1" y="1" width="10" height="10" onclick="boom()"/></a>'
            '<circle id="ok_node" cx="50" cy="50" r="10" fill="#10B981"/>'
            '</svg>'
        )
        cleaned, canvas_pt = build_workbench.normalize_inline_svg(dirty_svg)
        assert canvas_pt == [100.0, 100.0], canvas_pt
        assert "<script" not in cleaned.lower(), cleaned
        assert "<foreignobject" not in cleaned.lower(), cleaned
        assert "onload=" not in cleaned.lower(), cleaned
        assert "onclick=" not in cleaned.lower(), cleaned
        assert "javascript:" not in cleaned.lower(), cleaned
        assert 'id="ok_node"' in cleaned, cleaned
        print("[PASS] SVG sanitization strips active script/event payloads")

        # 2. Save vs Handoff separation + copy_handoff_command + 5-stage replies
        studio_core.CONFIG_FILE = tmp_root / "studio_config.json"
        studio_core.RUNTIME_DIR = tmp_root / "runtime"
        studio_core.INBOX_DIR = studio_core.RUNTIME_DIR / "inbox"
        studio_core.RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        studio_core.INBOX_DIR.mkdir(parents=True, exist_ok=True)

        work_copy = tmp_root / "demo_copy"
        shutil.copytree(
            DEMO_PANEL,
            work_copy,
            ignore=shutil.ignore_patterns("__pycache__", ".biofig", "*.png", "*.html"),
        )
        api = studio_core.StudioApi(window_ref={"win": None})
        entry = studio_core.build_project_entry(
            svg_path=work_copy / "demo_signaling.svg",
            work_dir=work_copy,
            config_path=work_copy / "demo_signaling_layout_config.json",
            source_kind="workspace",
            include_thumb=False,
        )
        pid = entry["id"]
        api._projects[pid] = entry
        ov_str = json.dumps({"version": "2.2", "cells": {}, "labels": {}, "annotations": []}, indent=2)
        hf_path = work_copy / ".biofig" / "handoff.json"
        assert not hf_path.exists()

        # Quiet local save: publish_handoff=False
        rev0 = studio_core._project_revision(entry)
        r_quiet = api.commit_save(pid, "layout_overrides_working.json", ov_str, "[]", rev0, False)
        assert r_quiet.get("ok") is True and r_quiet.get("handoff_published") is False, r_quiet
        assert not hf_path.exists(), "publish_handoff=False must not write handoff.json"

        # Explicit handoff publish: publish_handoff=True
        r_pub = api.commit_save(pid, "layout_overrides_working.json", ov_str, "[]", r_quiet["revision"], True)
        assert r_pub.get("ok") is True and r_pub.get("handoff_published") is True, r_pub
        assert hf_path.exists(), "publish_handoff=True must write handoff.json"

        # copy_handoff_command returns exact CLI string
        r_cmd = api.copy_handoff_command(pid)
        assert r_cmd.get("ok") is True and "biofig_handoff.py" in r_cmd.get("command", ""), r_cmd
        print("[PASS] Quiet local save vs explicit Agent handoff + CLI command helper")

        # 3. 5-stage biofig_handoff.py reply
        for idx, stage in enumerate(("received", "working", "needs_info", "done", "rejected"), 1):
            proc = subprocess.run(
                [
                    sys.executable, "-X", "utf8", str(HANDOFF_CLI),
                    "reply", str(work_copy),
                    "--uid", f"a{idx}_test",
                    "--status", stage,
                    "--reason", f"stage={stage}",
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=20,
            )
            assert proc.returncode == 0, (stage, proc.stderr)

        rep = api.read_reply(pid)
        assert rep.get("ok") is True and rep.get("exists") is True, rep
        assert rep.get("handoff_saved_at"), "read_reply should return handoff_saved_at"
        got_stages = {it["status"] for it in rep["reply"]["items"]}
        assert got_stages == {"received", "working", "needs_info", "done", "rejected"}, got_stages
        print("[PASS] 5-stage Agent reply contract (received/working/needs_info/done/rejected)")

        # 4. Workbench & Hub UI contracts
        wb_html = WORKBENCH_HTML.read_text(encoding="utf-8")
        wb_css = WORKBENCH_CSS.read_text(encoding="utf-8")
        wb_js = WORKBENCH_JS.read_text(encoding="utf-8")
        hub_html = HUB_HTML.read_text(encoding="utf-8")
        hub_js = HUB_JS.read_text(encoding="utf-8")

        for token in (
            'class="svg-sprite"',
            'id="ic-save"',
            'id="ic-handoff"',
            'id="syncStatusWrap"',
            'id="btnHandoff"',
            'id="btnToggleRight"',
            'id="emptySelectBox"',
            'id="btnExtDiff"',
            'data-tip="撤销 · Ctrl+Z"',
        ):
            assert token in wb_html, f"workbench.html missing {token}"

        assert "[data-tip]::after" in wb_css, "Custom hover tooltip CSS missing"
        assert "showGrid: false" in wb_js, "Default canvas grid should be off"
        assert "showArrowHandles: false" in wb_js, "Default arrow handles should be off"
        assert "altPeekHandles" in wb_js, "Alt-peek handles support missing"
        assert "REPLY_STAGE_META" in wb_js, "Multi-stage reply metadata missing"
        assert "updateAgentSyncUi" in wb_js, "Agent sync status updater missing"
        assert "toggleFavCell" in wb_js and "recordRecentCell" in wb_js, "Cell library recent/favorites missing"
        assert 'class="svg-sprite"' in hub_html and "data-tip=" in hub_html, "Hub icon sprite / tooltips missing"
        assert "data-tip=" in hub_js, "Hub dynamic card tooltips missing"
        print("[PASS] Workbench & Hub UI iconification, tooltips, and clean-canvas contracts")

        print("ALL_V22_PHASE6_TESTS_PASSED")
        return 0
    finally:
        studio_core.CONFIG_FILE = orig_cfg
        studio_core.RUNTIME_DIR = orig_rt
        studio_core.INBOX_DIR = orig_inbox
        demo_after = snapshot_hashes(DEMO_PANEL)
        assert demo_before == demo_after, f"DEMO PANEL MODIFIED!\nBefore: {demo_before}\nAfter: {demo_after}"
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase6() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
