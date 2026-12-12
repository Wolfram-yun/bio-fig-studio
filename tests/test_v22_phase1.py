# -*- coding: utf-8 -*-
"""Regression test suite for BioFig Studio v2.2 Phase 1 (P0 data safety + API hygiene)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
DEMO_PANEL = APP_DIR / "examples" / "demo_signaling_panel"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import studio_core  # noqa: E402


def snapshot_hashes(folder: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for ext in ("*.svg", "*.json"):
        for p in sorted(folder.glob(ext)):
            if p.is_file():
                out[p.name] = hashlib.sha1(p.read_bytes()).hexdigest()
    return out


def _seed_demo_copy(tmp_root: Path) -> Path:
    work_copy = tmp_root / "demo_copy"
    shutil.copytree(
        DEMO_PANEL,
        work_copy,
        ignore=shutil.ignore_patterns("__pycache__", ".biofig", "*.png", "*.html"),
    )
    # Seed fixture snapshots to exercise read-only final protection & Save As collision guard
    base_ov = {"version": "2.2", "cells": {}, "labels": {}, "annotations": []}
    for name in ("layout_overrides_final.json", "layout_overrides_r2.json"):
        (work_copy / name).write_text(json.dumps(base_ov, indent=2), encoding="utf-8")
    return work_copy


def main() -> int:
    demo_before = snapshot_hashes(DEMO_PANEL)
    assert len(demo_before) > 0, "Demo panel folder missing expected files"

    orig_cfg = studio_core.CONFIG_FILE
    orig_rt = studio_core.RUNTIME_DIR
    orig_inbox = studio_core.INBOX_DIR
    tmp_root = Path(tempfile.mkdtemp(prefix="biofig_v22_p1_"))
    try:
        studio_core.CONFIG_FILE = tmp_root / "studio_config.json"
        studio_core.RUNTIME_DIR = tmp_root / "runtime"
        studio_core.INBOX_DIR = studio_core.RUNTIME_DIR / "inbox"
        studio_core.RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        studio_core.INBOX_DIR.mkdir(parents=True, exist_ok=True)

        work_copy = _seed_demo_copy(tmp_root)
        api = studio_core.StudioApi(window_ref={"win": None})

        # a. Internal helpers must not be exposed publicly on StudioApi
        for hidden_name in ("register_svg_path", "render_project_to_runtime", "render_hub_to_runtime"):
            assert not hasattr(api, hidden_name), f"Public helper still exposed: {hidden_name}"

        svg_path = work_copy / "demo_signaling.svg"
        cfg_path = work_copy / "demo_signaling_layout_config.json"
        entry = studio_core.build_project_entry(
            svg_path=svg_path,
            work_dir=work_copy,
            config_path=cfg_path,
            source_kind="workspace",
            include_thumb=False,
        )
        pid = entry["id"]
        api._projects[pid] = entry

        # j. set_dirty(True) works safely when window is None
        r_dirty = api.set_dirty(True)
        assert r_dirty.get("ok") is True, r_dirty

        ov_obj = json.loads((work_copy / "layout_overrides_final.json").read_text(encoding="utf-8"))
        ov_str = json.dumps(ov_obj, ensure_ascii=False, indent=2)

        # b. save_fixed rejects *final* filename
        r_final = api.save_fixed(pid, "layout_overrides_final.json", ov_str)
        assert r_final.get("ok") is False, f"Expected final protection failure: {r_final}"

        # c. save_as rejects existing r2, accepts new name
        r_dup = api.save_as(pid, "layout_overrides_r2.json", ov_str)
        assert r_dup.get("ok") is False, f"Expected save_as collision rejection: {r_dup}"
        r_new = api.save_as(pid, "layout_overrides_custom_test.json", ov_str)
        assert r_new.get("ok") is True, r_new
        assert (work_copy / "layout_overrides_custom_test.json").exists()

        # d. autosave -> _render_project_to_runtime embeds pendingSource="autosave"; skip_pending=True omits it
        r_auto = api.autosave(pid, ov_str)
        assert r_auto.get("ok") is True, r_auto
        assert (work_copy / ".biofig" / "autosave.json").exists()
        svg_mt = svg_path.stat().st_mtime
        work_p = work_copy / "layout_overrides_working.json"
        base_mt = max(svg_mt, work_p.stat().st_mtime if work_p.exists() else svg_mt)
        os.utime(work_copy / ".biofig" / "autosave.json", (base_mt + 5.0, base_mt + 5.0))
        wb_auto = api._render_project_to_runtime(pid)
        html_auto = wb_auto.read_text(encoding="utf-8")
        assert '"pendingSource": "autosave"' in html_auto, "Missing pendingSource=autosave in rendered HTML"

        wb_skip = api._render_project_to_runtime(pid, skip_pending=True)
        assert wb_auto.as_uri() != wb_skip.as_uri(), "Consecutive runtime renders must use distinct URIs"
        html_skip = wb_skip.read_text(encoding="utf-8")
        assert '"pendingSource"' not in html_skip, "skip_pending=True should not embed pendingSource"

        # e. Backdate SVG mtime then save_fixed -> pendingSource="working" (and autosave deleted)
        r_fix = api.save_fixed(pid, "layout_overrides_working.json", ov_str)
        assert r_fix.get("ok") is True, r_fix
        assert not (work_copy / ".biofig" / "autosave.json").exists(), "save_fixed must clear autosave.json"
        work_mt = (work_copy / "layout_overrides_working.json").stat().st_mtime
        os.utime(svg_path, (work_mt - 10.0, work_mt - 10.0))
        wb_work = api._render_project_to_runtime(pid)
        html_work = wb_work.read_text(encoding="utf-8")
        assert '"pendingSource": "working"' in html_work, "Missing pendingSource=working in rendered HTML"

        # f. Real rebuild_figure on copy -> ok, r{N+1} created, 1 history dir, autosave deleted
        # Point rebuild script to repo engine via env var
        os.environ["BIOFIG_STUDIO_DIR"] = str(APP_DIR)
        # Ensure build_demo_panel.py inside work_copy resolves engine/ via BIOFIG_STUDIO_DIR
        rebuild_script = work_copy / "build_demo_panel.py"
        rebuild_script.write_text(
            rebuild_script.read_text(encoding="utf-8").replace(
                "STUDIO_ROOT = HERE.parent.parent",
                f"STUDIO_ROOT = Path(r'{APP_DIR}')",
            ),
            encoding="utf-8",
        )
        existing_r = [
            int(m.group(1))
            for p in work_copy.glob("layout_overrides_r*.json")
            if (m := re.match(r"^layout_overrides_r(\d+)\.json$", p.name))
        ]
        expected_snap = f"layout_overrides_r{(max(existing_r) + 1) if existing_r else 1}.json"
        api.autosave(pid, ov_str)
        r_reb = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str)
        assert r_reb.get("ok") is True, f"Real rebuild failed: {r_reb}"
        assert r_reb.get("snapshot") == expected_snap, (expected_snap, r_reb)
        assert (work_copy / expected_snap).exists()
        assert not (work_copy / ".biofig" / "autosave.json").exists(), "rebuild must clear autosave.json"
        hist_res = api.list_history(pid)
        assert hist_res.get("ok") is True and len(hist_res.get("items", [])) == 1, hist_res
        first_hist_ts = hist_res["items"][0]["ts"]

        # g. Failing rebuild script -> ok=False, auto-restores SVG content
        saved_script = api._projects[pid]["rebuild_script"]
        original_svg_text = svg_path.read_text(encoding="utf-8")
        fake_corrupt = work_copy / "fake_corrupt_rebuild.py"
        fake_corrupt.write_text(
            "import sys\nfrom pathlib import Path\n"
            "Path('demo_signaling.svg').write_text('CORRUPTED', encoding='utf-8')\n"
            "sys.exit(3)\n",
            encoding="utf-8",
        )
        api._projects[pid]["rebuild_script"] = str(fake_corrupt)
        r_fail = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str)
        assert r_fail.get("ok") is False, r_fail
        assert "已自动恢复" in r_fail.get("error", ""), r_fail
        assert svg_path.read_text(encoding="utf-8") == original_svg_text, "SVG was not restored on failed rebuild!"

        api._projects[pid]["rebuild_script"] = saved_script

        # h. Pre-create 12 dummy history dirs then run one successful rebuild -> pruned to 10
        hist_root = work_copy / ".biofig" / "history"
        for i in range(1, 13):
            d = hist_root / f"20260101_0000{i:02d}"
            d.mkdir(parents=True, exist_ok=True)
            (d / "dummy.txt").write_text("x", encoding="utf-8")
        r_reb2 = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str)
        assert r_reb2.get("ok") is True, r_reb2
        remaining_hist = [d for d in hist_root.iterdir() if d.is_dir()]
        assert len(remaining_hist) == 10, f"Expected 10 history dirs after prune, got {len(remaining_hist)}"

        # i. restore_history returns ok and svg_inline
        svg_path.write_text("<svg viewBox='0 0 100 100'></svg>", encoding="utf-8")
        r_rest = api.restore_history(pid, first_hist_ts)
        assert r_rest.get("ok") is True, r_rest
        assert "svg_inline" in r_rest and "sceneSvg" in r_rest["svg_inline"]
        assert "layer_01_bg_stroma" in svg_path.read_text(encoding="utf-8")

        print("ALL_V22_PHASE1_TESTS_PASSED")
        return 0
    finally:
        studio_core.CONFIG_FILE = orig_cfg
        studio_core.RUNTIME_DIR = orig_rt
        studio_core.INBOX_DIR = orig_inbox
        demo_after = snapshot_hashes(DEMO_PANEL)
        assert demo_before == demo_after, f"DEMO PANEL MODIFIED!\nBefore: {demo_before}\nAfter: {demo_after}"
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase1() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
