# -*- coding: utf-8 -*-
"""Regression test suite for BioFig Studio v2.2 Phase 2 (Agent handoff, reply, polling, preview)."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
HANDOFF_CLI = APP_DIR / "engine" / "biofig_handoff.py"
DEMO_PANEL = APP_DIR / "examples" / "demo_signaling_panel"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import studio_core  # noqa: E402

TINY_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def snapshot_hashes(folder: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for ext in ("*.svg", "*.json"):
        for p in sorted(folder.glob(ext)):
            if p.is_file():
                out[p.name] = hashlib.sha1(p.read_bytes()).hexdigest()
    return out


def main() -> int:
    demo_before = snapshot_hashes(DEMO_PANEL)
    assert len(demo_before) > 0, "Demo panel folder missing expected files"

    orig_cfg = studio_core.CONFIG_FILE
    orig_rt = studio_core.RUNTIME_DIR
    orig_inbox = studio_core.INBOX_DIR
    tmp_root = Path(tempfile.mkdtemp(prefix="biofig_v22_p2_"))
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

        wb_path = api._render_project_to_runtime(pid)
        wb_html = wb_path.read_text(encoding="utf-8")
        assert '"watchMtimes"' in wb_html, "Missing watchMtimes in bootstrap"
        init_mtimes = api._get_watch_mtimes(entry)

        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        cfg_cells = cfg.get("cells") or []
        assert len(cfg_cells) >= 3
        c_move, c_resize, c_rot = cfg_cells[0], cfg_cells[1], cfg_cells[2]
        ov: dict[str, object] = {"version": "2.2", "cells": {}, "labels": {}}
        ov_cells = ov["cells"]
        assert isinstance(ov_cells, dict)
        ov_cells[c_move["id"]] = {
            "cx": round(float(c_move["cx"]) + 6.0, 2),
            "cy": round(float(c_move["cy"]) - 3.0, 2),
            "target_w": float(c_move["target_w"]),
            "rotate_deg": float(c_move["rotate_deg"]),
            "flip_x": bool(c_move.get("flip_x", False)),
        }
        ov_cells[c_resize["id"]] = {
            "cx": float(c_resize["cx"]),
            "cy": float(c_resize["cy"]),
            "target_w": round(float(c_resize["target_w"]) + 2.5, 2),
            "rotate_deg": float(c_resize["rotate_deg"]),
            "flip_x": bool(c_resize.get("flip_x", False)),
        }
        ov_cells[c_rot["id"]] = {
            "cx": float(c_rot["cx"]),
            "cy": float(c_rot["cy"]),
            "target_w": float(c_rot["target_w"]),
            "rotate_deg": round(float(c_rot["rotate_deg"]) + 15.0, 1),
            "flip_x": bool(c_rot.get("flip_x", False)),
        }
        lbl_keys = list((cfg.get("labels") or {}).keys())
        assert lbl_keys
        lbl_id = lbl_keys[0]
        ov_labels = ov["labels"]
        assert isinstance(ov_labels, dict)
        ov_labels[lbl_id] = {
            **cfg["labels"][lbl_id],
            "x": round(float(cfg["labels"][lbl_id]["x"]) + 5.0, 2),
        }
        ov["annotations"] = [
            {"num": 1, "id": "annot_1", "uid": "a1_7f2c", "x": 150.0, "y": 140.0, "target_id": c_move["id"], "note": "向右微调留出间距"},
            {"num": 2, "id": "annot_2", "uid": "a2_9b4e", "x": 270.0, "y": 120.0, "target_id": c_resize["id"], "note": "核对细胞比例"},
        ]
        qa_json = json.dumps([{"sev": "warn", "title": "文字框相互重叠", "target_id": lbl_id}], ensure_ascii=False)
        ov_str = json.dumps(ov, ensure_ascii=False, indent=2)

        r_save = api.commit_save(pid, "layout_overrides_working.json", ov_str, qa_json)
        assert r_save.get("ok") is True, r_save
        hf_json = work_copy / ".biofig" / "handoff.json"
        hf_md = work_copy / ".biofig" / "HANDOFF.md"
        assert hf_json.exists() and hf_md.exists(), "Handoff files missing"
        hf = json.loads(hf_json.read_text(encoding="utf-8"))
        assert hf["schema"] == "biofig.handoff/1"
        assert hf["figure"]["rendered"] is False
        assert c_move["id"] in hf["changes_since_render"]["moved"], hf["changes_since_render"]
        assert c_resize["id"] in hf["changes_since_render"]["resized"], hf["changes_since_render"]
        assert c_rot["id"] in hf["changes_since_render"]["rotated"], hf["changes_since_render"]
        assert lbl_id in hf["changes_since_render"]["labels_edited"], hf["changes_since_render"]
        assert len(hf["annotations"]) == 2 and hf["annotations"][0]["uid"] == "a1_7f2c"
        assert len(hf["qa"]) == 1 and hf["qa"][0]["sev"] == "warn"

        # 2. Test biofig_handoff.py read (<=30 lines)
        p_read = subprocess.run(
            [sys.executable, "-X", "utf8", str(HANDOFF_CLI), "read", str(work_copy)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        assert p_read.returncode == 0, p_read.stderr
        out_lines = [ln for ln in p_read.stdout.splitlines() if ln.strip()]
        assert 1 <= len(out_lines) <= 30, f"Read output exceeded 30 lines: {len(out_lines)}"
        assert "a1_7f2c" in p_read.stdout and "a2_9b4e" in p_read.stdout, p_read.stdout

        # 3. Test biofig_handoff.py reply (done + rejected) -> read_reply & poll_changes
        p_rep1 = subprocess.run(
            [sys.executable, "-X", "utf8", str(HANDOFF_CLI), "reply", str(work_copy), "--uid", "a1_7f2c", "--status", "done", "--changed", c_move["id"]],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        assert p_rep1.returncode == 0, p_rep1.stderr
        p_rep2 = subprocess.run(
            [sys.executable, "-X", "utf8", str(HANDOFF_CLI), "reply", str(work_copy), "--uid", "a2_9b4e", "--status", "rejected", "--reason", "超出比例上限"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        assert p_rep2.returncode == 0, p_rep2.stderr

        r_rep = api.read_reply(pid)
        assert r_rep.get("ok") is True and r_rep.get("exists") is True, r_rep
        items = r_rep["reply"]["items"]
        assert len(items) == 2
        by_uid = {it["uid"]: it for it in items}
        assert by_uid["a1_7f2c"]["status"] == "done"
        assert by_uid["a2_9b4e"]["status"] == "rejected" and "比例上限" in by_uid["a2_9b4e"]["reason"]

        p_chg1 = api.poll_changes(pid, init_mtimes)
        assert p_chg1.get("ok") is True and "reply" in p_chg1["changed"], p_chg1

        # 4. External SVG mtime bump -> poll_changes detects "svg" -> reload_project_payload clears it
        cur_svg_mt = svg_path.stat().st_mtime
        os.utime(svg_path, (cur_svg_mt + 3.0, cur_svg_mt + 3.0))
        p_chg2 = api.poll_changes(pid, init_mtimes)
        assert "svg" in p_chg2["changed"], p_chg2

        r_rel = api.reload_project_payload(pid)
        assert r_rel.get("ok") is True and "sceneSvg" in r_rel["svg_inline"], r_rel
        p_chg3 = api.poll_changes(pid, r_rel["mtimes"])
        assert p_chg3.get("ok") is True and p_chg3["changed"] == [], p_chg3

        # 5. Real rebuild_figure with annotation uid present -> succeeds, rendered=True, poll_changes clean
        r_reb = api.rebuild_figure(pid, "layout_overrides_working.json", ov_str, qa_json)
        assert r_reb.get("ok") is True, r_reb
        hf_after_reb = json.loads(hf_json.read_text(encoding="utf-8"))
        assert hf_after_reb["figure"]["rendered"] is True
        p_chg4 = api.poll_changes(pid, r_reb["mtimes"])
        assert p_chg4["changed"] == [], f"Self-rebuild triggered false external change: {p_chg4}"

        # 6. export_preview -> writes PNG under .biofig/previews and logs in handoff.json
        r_pv = api.export_preview(pid, f"data:image/png;base64,{TINY_PNG_B64}", 3)
        assert r_pv.get("ok") is True, r_pv
        pv_file = Path(r_pv["path"])
        assert pv_file.exists() and pv_file.stat().st_size == len(base64.b64decode(TINY_PNG_B64))
        hf_pv = json.loads(hf_json.read_text(encoding="utf-8"))
        assert r_pv["rel_path"] in hf_pv.get("previews", []), hf_pv

        p_read2 = subprocess.run(
            [sys.executable, "-X", "utf8", str(HANDOFF_CLI), "read", str(work_copy)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        assert p_read2.returncode == 0 and "[PREVIEW]" in p_read2.stdout and "[done]" in p_read2.stdout and "[rejected]" in p_read2.stdout, p_read2.stdout

        print("ALL_V22_PHASE2_TESTS_PASSED")
        return 0
    finally:
        studio_core.CONFIG_FILE = orig_cfg
        studio_core.RUNTIME_DIR = orig_rt
        studio_core.INBOX_DIR = orig_inbox
        demo_after = snapshot_hashes(DEMO_PANEL)
        assert demo_before == demo_after, f"DEMO PANEL MODIFIED!\nBefore: {demo_before}\nAfter: {demo_after}"
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase2() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
