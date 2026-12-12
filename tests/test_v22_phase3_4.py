# -*- coding: utf-8 -*-
"""Automated regression suite for BioFig Studio v2.2 Phase 3 + Phase 4.

Verifies:
  1. Hub thumbnail lightweighting (file:/// URI, hub.html < 320 KB, blank-canvas UI hidden)
  2. Master cell library mtime/size cache hit
  3. UI prefs persistence (drawer_open & show_vessel_handles default False, bootstrap injection)
  4. Generic apply_overrides_core(cfg, ov) contract + unhandled_keys reporting
  5. build_fig_template.py standalone run + Studio auto-discovery + rebuild_figure
  6. Win32 single-instance Mutex detection + zero-port runtime/inbox/ wake/open flow
  7. Bundled Demo Panel files remain byte-for-byte untouched
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
ENGINE_DIR = APP_DIR / "engine"
DEMO_PANEL = APP_DIR / "examples" / "demo_signaling_panel"
TEMPLATE_SCRIPT = ENGINE_DIR / "templates" / "build_fig_template.py"

for p in (str(APP_DIR), str(ENGINE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import biofig_studio as bs  # noqa: E402
import build_workbench as bw  # noqa: E402
import studio_core as sc  # noqa: E402
from svg_assembler_kit import apply_overrides_core  # noqa: E402


def _sha1(path: Path) -> str:
    return hashlib.sha1(path.read_bytes()).hexdigest()


def _demo_hashes() -> dict[str, str]:
    targets = [
        DEMO_PANEL / "demo_signaling.svg",
        DEMO_PANEL / "demo_signaling_layout_config.json",
    ]
    return {str(t): _sha1(t) for t in targets if t.exists()}


def main() -> int:
    before_hashes = _demo_hashes()
    orig_cfg = sc.CONFIG_FILE
    orig_rt = sc.RUNTIME_DIR
    orig_inbox = sc.INBOX_DIR
    tmp_root = Path(tempfile.mkdtemp(prefix="bfs_v22_p34_"))

    try:
        sc.CONFIG_FILE = tmp_root / "studio_config.json"
        sc.RUNTIME_DIR = tmp_root / "runtime"
        sc.INBOX_DIR = sc.RUNTIME_DIR / "inbox"
        sc.RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        sc.INBOX_DIR.mkdir(parents=True, exist_ok=True)

        # 1. Master cell library cache
        bw._MASTER_LIB_CACHE.clear()
        mdir = bw.resolve_default_master_dir(None)
        assert mdir and mdir.exists(), "Default demo master cell dir missing"
        t0 = time.perf_counter()
        c1 = bw.scan_master_cell_library(mdir)
        dt1 = time.perf_counter() - t0
        t1 = time.perf_counter()
        c2 = bw.scan_master_cell_library(mdir)
        dt2 = time.perf_counter() - t1
        assert len(c1) >= 3 and len(c1) == len(c2), f"Expected >=3 master cells, got {len(c1)}"
        assert dt2 < max(0.05, dt1 * 0.5), f"Cache did not speed up scan: cold={dt1:.4f}s warm={dt2:.4f}s"
        print(f"[PASS] Master library cache: {len(c1)} cells (cold={dt1*1000:.1f}ms, warm={dt2*1000:.2f}ms)")

        # 2. Hub lightweighting & blank canvas hidden
        api = sc.StudioApi(window_ref={"win": None})
        hub_path = api._render_hub_to_runtime(tab="projects")
        hub_bytes = hub_path.stat().st_size
        hub_html = hub_path.read_text(encoding="utf-8")
        assert hub_bytes < 320_000, f"Hub HTML too large: {hub_bytes:,} bytes"
        assert 'id="btnNewCanvas"' in hub_html and 'display:none' in hub_html, "Blank canvas button should be hidden"
        assert "打开任意 SVG（批注模式）" in hub_html, "Open SVG label missing"
        st = api.get_hub_state()
        demo_entries = [p for p in st["projects"] if "demo_signaling" in p["svg_name"].lower()]
        assert demo_entries, f"Demo signaling project not discovered in Hub: {st['projects']}"
        dp = demo_entries[0]
        assert dp["thumb_url"].startswith("file:///"), f"Expected file:/// thumb_url, got {dp['thumb_url']}"
        assert dp["thumb_svg"] == "", "thumb_svg should be empty when thumb_url is used"
        print(f"[PASS] Hub lightweighting: {hub_bytes:,} bytes (<320 KB), thumb_url={dp['thumb_url']}")

        # 3. UI prefs defaults & persistence
        assert api._cfg.get("drawer_open") is False, "drawer_open should default False"
        assert api._cfg.get("show_vessel_handles") is False, "show_vessel_handles should default False"
        wb_def = api._render_project_to_runtime(dp["id"], skip_pending=True)
        wb_def_html = wb_def.read_text(encoding="utf-8")
        assert '"uiPrefs": {"drawerOpen": false, "showVesselHandles": false}' in wb_def_html
        r_pref = api.set_ui_prefs(True, True)
        assert r_pref["ok"] and r_pref["drawer_open"] is True and r_pref["show_vessel_handles"] is True
        wb_on = api._render_project_to_runtime(dp["id"], skip_pending=True)
        assert '"uiPrefs": {"drawerOpen": true, "showVesselHandles": true}' in wb_on.read_text(encoding="utf-8")
        api.set_ui_prefs(False, False)
        print("[PASS] UI prefs default False + set_ui_prefs persistence + bootstrap injection")

        # 4. Generic apply_overrides_core(cfg, ov)
        base_cfg = {
            "cells": [
                {"id": "c1", "stem": "demo_sentinel_cell", "cx": 100.0, "cy": 100.0, "target_w": 28.0, "rotate_deg": 0.0},
                {"id": "c2", "stem": "demo_target_cell", "cx": 200.0, "cy": 100.0, "target_w": 25.0, "rotate_deg": 0.0},
            ],
            "labels": {
                "lbl_1": {"x": 50.0, "y": 40.0, "lines": ["Old title"], "anchor": "start"},
            },
            "annotations": [],
        }
        ov_sample = {
            "version": "2.2",
            "cells": {"c1": {"cx": 145.5, "cy": 112.0, "target_w": 30.0, "rotate_deg": 15.0, "flip_x": True}},
            "deleted_cells": ["c2"],
            "added_cells": [{"id": "custom_cell_1", "stem": "demo_effector_cell", "cx": 300.0, "cy": 120.0, "target_w": 13.0}],
            "labels": {"lbl_1": {"x": 60.0, "lines": ["New title"], "bold": True}},
            "custom_labels": [{"id": "custom_lbl_1", "x": 180.0, "y": 50.0, "lines": ["Added note"]}],
            "annotations": [{"id": "annot_1", "num": 1, "uid": "a1_9f2a", "x": 145.5, "y": 95.0, "note": "check"}],
            "vessel": {"spine": [[10, 20]]},
            "custom_zone": {"dx": 5.0},
        }
        merged, unhandled = apply_overrides_core(base_cfg, ov_sample)
        assert len(base_cfg["cells"]) == 2, "Input cfg must not be mutated"
        assert len(merged["cells"]) == 1 and merged["cells"][0]["id"] == "c1"
        assert merged["cells"][0]["cx"] == 145.5 and merged["cells"][0]["flip_x"] is True
        assert merged["deleted_cells"] == ["c2"]
        assert len(merged["added_cells"]) == 1 and merged["added_cells"][0]["id"] == "custom_cell_1"
        assert merged["labels"]["lbl_1"]["lines"] == ["New title"] and merged["labels"]["lbl_1"]["bold"] is True
        assert len(merged["custom_labels"]) == 1
        assert merged["annotations"][0]["uid"] == "a1_9f2a"
        assert unhandled == ["custom_zone", "vessel"], f"Unexpected unhandled keys: {unhandled}"
        print(f"[PASS] apply_overrides_core contract (unhandled={unhandled})")

        # 5. build_fig_template.py + Studio auto-discovery + rebuild_figure
        fig_dir = tmp_root / "panelB_demo"
        fig_dir.mkdir(parents=True, exist_ok=True)
        tpl_copy = fig_dir / "build_panelB.py"
        shutil.copy2(TEMPLATE_SCRIPT, tpl_copy)
        env = {**os.environ, "BIOFIG_STUDIO_DIR": str(APP_DIR)}
        proc = subprocess.run(
            [sys.executable, str(tpl_copy)],
            cwd=str(fig_dir),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
        )
        assert proc.returncode == 0, f"Template script failed: {proc.stderr or proc.stdout}"
        svg_b = fig_dir / "fig_template_demo.svg"
        cfg_b = fig_dir / "fig_template_demo_layout_config.json"
        assert svg_b.exists() and cfg_b.exists(), "Template outputs missing"

        picked = sc._pick_rebuild_script(fig_dir)
        assert picked and picked.name == "build_panelB.py", f"Auto-discovery failed: {picked}"
        entry_b = sc.build_project_entry(svg_path=svg_b, work_dir=fig_dir, source_kind="workspace", include_thumb=True)
        assert entry_b["has_rebuild"] is True
        assert entry_b["badge"] == "脚本可重渲染", f"Unexpected badge: {entry_b['badge']}"
        assert entry_b["thumb_url"].endswith(".svg"), f"Expected SVG URI fallback without PNG: {entry_b['thumb_url']}"
        api._projects[entry_b["id"]] = entry_b

        os.environ["BIOFIG_STUDIO_DIR"] = str(APP_DIR)
        ov_b = {
            "cells": {"sentinel_01": {"cx": 166.0, "cy": 144.0, "target_w": 29.0}},
            "labels": {"lbl_sentinel": {"lines": ["Activated sentinel"]}},
            "annotations": [{"id": "annot_1", "num": 1, "uid": "a1_b001", "x": 166.0, "y": 120.0, "note": "moved right"}],
        }
        rb_res = api.rebuild_figure(entry_b["id"], "layout_overrides_working.json", json.dumps(ov_b))
        assert rb_res["ok"], f"Template rebuild_figure failed: {rb_res}"
        assert rb_res["snapshot"] == "layout_overrides_r1.json"
        updated_cfg_b = json.loads(cfg_b.read_text(encoding="utf-8"))
        s_entry = [c for c in updated_cfg_b["cells"] if c["id"] == "sentinel_01"][0]
        assert s_entry["cx"] == 166.0 and s_entry["target_w"] == 29.0
        assert "Activated sentinel" in svg_b.read_text(encoding="utf-8")
        print("[PASS] build_fig_template.py auto-discovery + Studio rebuild_figure")

        # 6. Single-instance Mutex (Win32) + zero-port Inbox
        if sys.platform == "win32":
            test_mutex_name = f"Local\\BioFigStudio_TestMutex_{os.getpid()}"
            h1, dup1 = bs.acquire_single_instance_mutex(test_mutex_name)
            assert h1 and not dup1, "First mutex acquisition should succeed as primary"
            h2, dup2 = bs.acquire_single_instance_mutex(test_mutex_name)
            assert h2 and dup2, "Second mutex acquisition should detect already_running=True"
            bs.release_single_instance_mutex(h2)
            bs.release_single_instance_mutex(h1)

        cmd_file = sc.enqueue_inbox_command("open", path=str(fig_dir), tab="projects")
        assert cmd_file.exists()
        inbox_res = api.poll_inbox()
        assert inbox_res["ok"] and inbox_res["inbox_cmd"] is not None
        assert inbox_res["inbox_cmd"]["action"] == "open_project"
        assert inbox_res["inbox_cmd"]["project_id"] == entry_b["id"]
        assert not cmd_file.exists(), "Consumed inbox command file must be deleted"

        cmd_file2 = sc.enqueue_inbox_command("open", path=str(svg_b))
        pc_res = api.poll_changes(entry_b["id"], api._get_watch_mtimes(entry_b))
        assert pc_res["ok"] and pc_res["inbox_cmd"] and pc_res["inbox_cmd"]["project_id"] == entry_b["id"]
        assert not cmd_file2.exists()
        print("[PASS] Single-instance Mutex + zero-port inbox wake/open")

        # 7. API hygiene + bundled Demo Panel untouched
        public_attrs = [k for k in dir(api) if not k.startswith("_")]
        for k in public_attrs:
            val = getattr(api, k)
            assert not hasattr(val, "create_file_dialog"), f"Public attribute exposes window: {k}"
        after_hashes = _demo_hashes()
        assert before_hashes == after_hashes, "Demo Panel files were modified!"
        print("ALL_V22_PHASE3_4_TESTS_PASSED")
        return 0
    finally:
        sc.CONFIG_FILE = orig_cfg
        sc.RUNTIME_DIR = orig_rt
        sc.INBOX_DIR = orig_inbox
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase3_4() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
