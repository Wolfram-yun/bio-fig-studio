# -*- coding: utf-8 -*-
"""Regression test suite for BioFig Studio v2.2 Phase 5.

Covers:
  1. Native revision bootstrap + extended watch state (svg/config/working/autosave/handoff/reply)
  2. Stale expected-revision rejection for commit_save / save_fixed / autosave / rebuild_figure
  3. External working/autosave change + deletion detection in poll_changes, ack_watch
  4. Handoff revision -> reply for_revision propagation via biofig_handoff.py
  5. Workbench edit-gesture wiring contracts (dirty/undo) + node --check
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
ENGINE_DIR = APP_DIR / "engine"
DEMO_PANEL = APP_DIR / "examples" / "demo_signaling_panel"
HANDOFF_CLI = ENGINE_DIR / "biofig_handoff.py"
WORKBENCH_JS = ENGINE_DIR / "tweaker_assets" / "workbench.js"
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


def sha1_file(path: Path) -> str:
    return hashlib.sha1(path.read_bytes()).hexdigest()


def main() -> int:
    demo_before = snapshot_hashes(DEMO_PANEL)
    assert demo_before, "Demo panel folder missing expected files"

    orig_cfg = studio_core.CONFIG_FILE
    orig_rt = studio_core.RUNTIME_DIR
    orig_inbox = studio_core.INBOX_DIR
    tmp_root = Path(tempfile.mkdtemp(prefix="biofig_v22_p5_"))
    try:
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
        rebuild_script = work_copy / "build_demo_panel.py"
        rebuild_script.write_text(
            rebuild_script.read_text(encoding="utf-8").replace(
                "STUDIO_ROOT = HERE.parent.parent",
                f"STUDIO_ROOT = Path(r'{APP_DIR}')",
            ),
            encoding="utf-8",
        )

        api = studio_core.StudioApi(window_ref={"win": None})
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
        working_path = work_copy / "layout_overrides_working.json"
        autosave_path = work_copy / ".biofig" / "autosave.json"
        handoff_path = work_copy / ".biofig" / "handoff.json"
        ov_str = json.dumps({"version": "2.2", "cells": {}, "labels": {}, "annotations": []}, indent=2)

        # 0. Final snapshots stay read-only.
        r_final = api.commit_save(pid, "layout_overrides_final.json", ov_str)
        assert r_final.get("ok") is False, r_final

        # 1. Bootstrap carries a content revision + extended watch state.
        wb_path = api._render_project_to_runtime(pid, skip_pending=True)
        wb_html = wb_path.read_text(encoding="utf-8")
        assert '"revision": "sha256:' in wb_html, "Bootstrap revision missing"
        m_watch = re.search(r'"watchMtimes": (\{[^}]*\})', wb_html)
        assert m_watch, "watchMtimes missing from bootstrap"
        watch = json.loads(m_watch.group(1))
        for key in ("svg", "config", "working", "autosave", "handoff", "reply"):
            assert key in watch, f"watchMtimes missing {key}: {watch}"
        for key in ("cells", "annotations", "added_cells", "labels"):
            assert f'"{key}"' in wb_html, f"Overrides-compatible key {key} missing from cfg bootstrap"
        rev0 = studio_core._project_revision(entry)
        assert rev0.startswith("sha256:") and rev0 == studio_core._project_revision(entry), rev0

        # 2. commit_save with a fresh revision succeeds and stamps handoff.
        r1 = api.commit_save(pid, "layout_overrides_working.json", ov_str, "[]", rev0)
        assert r1.get("ok") is True, r1
        rev1 = r1["revision"]
        assert rev1.startswith("sha256:") and rev1 != rev0
        hf = json.loads(handoff_path.read_text(encoding="utf-8"))
        assert hf.get("revision") == rev1, hf.get("revision")
        assert r1.get("mtimes", {}).get("handoff", 0) > 0

        # 3. Stale commit is rejected without touching the working file.
        before_hash = sha1_file(working_path)
        r2 = api.commit_save(pid, "layout_overrides_working.json", ov_str + "\n", "[]", rev0)
        assert r2.get("ok") is False and r2.get("reason") == "external_conflict", r2
        assert r2.get("revision") == rev1, r2
        assert sha1_file(working_path) == before_hash, "Stale write modified the working file"
        r3 = api.commit_save(pid, "layout_overrides_working.json", ov_str, "[]", r2["revision"])
        assert r3.get("ok") is True, r3
        rev2 = r3["revision"]

        # 4. autosave honours the revision and reports its own new revision.
        r4 = api.autosave(pid, ov_str, rev2, "layout_overrides_working.json")
        assert r4.get("ok") is True, r4
        assert autosave_path.exists()
        r5 = api.autosave(pid, ov_str, rev2, "layout_overrides_working.json")
        assert r5.get("reason") == "external_conflict", r5
        r5b = api.autosave(pid, ov_str, r5["revision"], "layout_overrides_working.json")
        assert r5b.get("ok") is True, r5b
        rev4 = r5b["revision"]

        # 5. save_fixed honours the revision and clears autosave on success.
        r6 = api.save_fixed(pid, "layout_overrides_working.json", ov_str, rev4)
        assert r6.get("ok") is True, r6
        assert not autosave_path.exists(), "save_fixed must clear autosave.json"
        r7 = api.save_fixed(pid, "layout_overrides_working.json", ov_str, rev4)
        assert r7.get("reason") == "external_conflict", r7

        # 6. External working-file edits are reported by the watcher.
        working_path.write_text('{"external": true}\n', encoding="utf-8")
        future = time.time() + 5.0
        os.utime(working_path, (future, future))
        p1 = api.poll_changes(pid)
        assert p1.get("ok") is True and "working" in p1["changed"], p1
        assert p1.get("revision", "").startswith("sha256:"), p1
        api.ack_watch(pid)
        p2 = api.poll_changes(pid)
        assert p2["changed"] == [], f"ack_watch did not settle the watcher: {p2}"

        # 7. File deletion is detected (nonzero mtime -> 0).
        assert api.autosave(pid, ov_str).get("ok") is True
        api.ack_watch(pid)
        autosave_path.unlink()
        p3 = api.poll_changes(pid)
        assert "autosave" in p3["changed"], p3

        # 8. Handoff revision flows into the Agent reply as for_revision.
        current = studio_core._project_revision(entry)
        r8 = api.commit_save(pid, "layout_overrides_working.json", ov_str, "[]", current)
        assert r8.get("ok") is True, r8
        p_rep = subprocess.run(
            [sys.executable, "-X", "utf8", str(HANDOFF_CLI), "reply", str(work_copy),
             "--uid", "a9_beef", "--status", "done", "--changed", "cell_demo"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
        )
        assert p_rep.returncode == 0, p_rep.stderr
        rep = api.read_reply(pid)
        assert rep.get("ok") is True and rep.get("exists") is True, rep
        assert rep["reply"].get("for_revision") == r8["revision"], rep["reply"]
        assert rep.get("handoff_revision") == r8["revision"], rep
        assert rep["reply"]["items"][0]["status"] == "done"

        # 9. Rebuild rejects a stale revision before snapshot/history writes.
        snaps_before = sorted(p.name for p in work_copy.glob("layout_overrides_r*.json"))
        hist_before = api.list_history(pid).get("items", [])
        rr_bad = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str, "[]", "sha256:deadbeef")
        assert rr_bad.get("ok") is False and rr_bad.get("reason") == "external_conflict", rr_bad
        assert sorted(p.name for p in work_copy.glob("layout_overrides_r*.json")) == snaps_before
        assert api.list_history(pid).get("items", []) == hist_before

        # 10. Rebuild with the current revision succeeds, stamps handoff, clears autosave.
        assert api.autosave(pid, ov_str).get("ok") is True
        current = studio_core._project_revision(entry)
        rr_ok = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str, "[]", current)
        assert rr_ok.get("ok") is True, rr_ok
        assert rr_ok.get("revision", "").startswith("sha256:"), rr_ok
        assert not autosave_path.exists(), "rebuild must clear autosave.json"
        hf_after = json.loads(handoff_path.read_text(encoding="utf-8"))
        assert hf_after.get("revision") == rr_ok["revision"], (hf_after.get("revision"), rr_ok["revision"])

        # 11. Workbench source contracts: one undo snapshot per gesture, dirty on every edit.
        js = WORKBENCH_JS.read_text(encoding="utf-8")
        assert "function beginDocumentEdit(" in js
        assert "function bindDocumentEditEnd(" in js
        assert "function handleExternalConflict(" in js
        assert "function confirmOverwriteIfConflict(" in js
        assert "function applyNativeSyncMeta(" in js
        assert "ack_watch(" in js
        assert "external_conflict" in js
        assert "sliderArmed" not in js, "Legacy sliderArmed flag should be gone"
        assert "txtArmed" not in js, "Legacy txtArmed flag should be gone"
        for sid in (
            "inpScale", "inpRot", "inpTextSize", "inpCapW0", "inpCapW1",
            "inpTrunkHw", "inpUpperHw", "inpLowerHw", "inpHevThk", "inpArrSw", "inpArrHead",
        ):
            assert f'beginDocumentEdit("slider:{sid}")' in js, f"Slider {sid} not using edit gesture"
        for gesture in ("label-color", "arrow-color", "annot-note", "annot-target", "text:content"):
            assert f'beginDocumentEdit("{gesture}")' in js, f"Gesture {gesture} missing"
        assert 'beginDocumentEdit("wash:" + wk)' in js, "Wash slider gesture missing"
        assert 'bindDocumentEditEnd(document.getElementById("inpTextColor"), "label-color"' in js
        assert 'bindDocumentEditEnd(document.getElementById("inpArrColor"), "arrow-color"' in js

        node = shutil.which("node")
        if node:
            chk = subprocess.run(
                [node, "--check", str(WORKBENCH_JS)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=30,
            )
            assert chk.returncode == 0, chk.stderr
            print(f"[PASS] node --check {WORKBENCH_JS.name}")
        else:
            print("[SKIP] node not found on PATH; JS syntax check skipped")

        print("ALL_V22_PHASE5_TESTS_PASSED")
        return 0
    finally:
        studio_core.CONFIG_FILE = orig_cfg
        studio_core.RUNTIME_DIR = orig_rt
        studio_core.INBOX_DIR = orig_inbox
        demo_after = snapshot_hashes(DEMO_PANEL)
        assert demo_before == demo_after, f"DEMO PANEL MODIFIED!\nBefore: {demo_before}\nAfter: {demo_after}"
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase5() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
