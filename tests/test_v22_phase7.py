# -*- coding: utf-8 -*-
"""Regression test suite for BioFig Studio v2.2 Phase 7 (Stage 3 Modularity & Perf + Stage 4 Scientific QA)."""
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

for p in (str(APP_DIR), str(ENGINE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import build_workbench as bw  # noqa: E402
from svg_assembler_kit import SvgCanvas  # noqa: E402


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

    tmp_root = Path(tempfile.mkdtemp(prefix="biofig_v22_p7_"))
    try:
        # 1. Modular JS assembly parity + syntax check
        assert bw.MODULES_DIR.is_dir(), f"Missing modules dir: {bw.MODULES_DIR}"
        assert len(bw.JS_MODULES) == 13, len(bw.JS_MODULES)
        for name in bw.JS_MODULES:
            assert (bw.MODULES_DIR / name).is_file(), f"Missing module: {name}"
        assembled = bw.assemble_workbench_js(write_bundle=False)
        bundle = (bw.ASSETS_DIR / "workbench.js").read_text(encoding="utf-8")
        assert assembled == bundle, "workbench.js bundle is out of sync with tweaker_assets/modules/*.js"

        node = shutil.which("node")
        if node:
            chk = subprocess.run(
                [node, "--check", str(bw.ASSETS_DIR / "workbench.js")],
                capture_output=True, text=True, encoding="utf-8", timeout=30,
            )
            assert chk.returncode == 0, chk.stderr
            print("[PASS] 13-module JS assembly parity + node --check")

        # 2. Master library stroke & scale unit contract
        mdir = bw.resolve_default_master_dir(None)
        assert mdir and mdir.exists()
        lib = bw.scan_master_cell_library(mdir)
        assert len(lib) >= 3
        for item in lib:
            assert item.get("source_stroke_pt") == item.get("stroke_pt"), item
            assert item.get("final_stroke_pt") == 1.65, item
            assert item.get("scale_policy") == "tight_body_locked", item
        print(f"[PASS] Master library stroke/scale unit contract ({len(lib)} cells)")

        # 3. SvgCanvas emits data-wb-kind & data-evidence
        canvas = SvgCanvas(510, 320, master_dir=mdir)
        canvas.place_master_cell("demo_sentinel_cell", cx=120, cy=140, target_w=28.0, instance_id="sentinel_demo_1")
        canvas.add_arrow("layer_06_arrows", [(140, 140), (220, 140)], dashed=True, arrow_id="arr_demo_1", evidence="proposed")
        canvas.add_label("layer_07_labels", 120, 110, ["Sentinel phagocyte"], label_id="lbl_demo_1")
        demo_svg = tmp_root / "demo.svg"
        canvas.save(demo_svg)
        svg_text = demo_svg.read_text(encoding="utf-8")
        assert 'id="sentinel_demo_1"' in svg_text and 'data-wb-kind="cell"' in svg_text, svg_text
        assert 'id="arr_demo_1"' in svg_text and 'data-wb-kind="arrow"' in svg_text and 'data-evidence="proposed"' in svg_text, svg_text
        assert 'id="lbl_demo_1"' in svg_text and 'data-wb-kind="label"' in svg_text, svg_text
        print("[PASS] SvgCanvas emits explicit data-wb-kind and data-evidence attributes")

        # 4. workbench_meta.qa_rules injected into bootstrap
        demo_cfg = tmp_root / "demo_layout_config.json"
        demo_cfg.write_text(
            json.dumps(
                {
                    "workbench_meta": {
                        "qa_rules": {
                            "publication_preset": "nature_double_column",
                            "min_font_pt": 5.9,
                            "require_evidence_style": True,
                            "require_arrow_endpoints": True,
                            "lock_master_footprint": True,
                            "expected_stroke_pt": 1.65,
                        }
                    }
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        html = bw.render_workbench_html(svg_path=demo_svg, config_path=demo_cfg, master_dir=mdir, mode="offline")
        assert '"qaRules": {"publication_preset": "nature_double_column"' in html, "qaRules missing from bootstrap"
        print("[PASS] workbench_meta.qa_rules injected into workbench bootstrap")

        # 5. Stage 3 & Stage 4 source contracts
        wb_html = (bw.ASSETS_DIR / "workbench.html").read_text(encoding="utf-8")
        for token in ('id="selQaPreset"', 'id="qaFilterBar"', 'id="selArrEvidence"', 'data-qa-filter="selected"'):
            assert token in wb_html, f"workbench.html missing {token}"
        for token in (
            "function executeCommand(",
            "function updateSidebarCoordsOnly(",
            "function ensureCellLibraryRendered(",
            "requestAnimationFrame(",
            "dataset.wbKind",
            "const QA_PRESETS =",
            'rule: "arrow_endpoint"',
            'rule: "evidence_style"',
            'rule: "footprint_scale"',
            'rule: "stroke_contract"',
        ):
            assert token in bundle, f"workbench.js bundle missing {token}"
        print("[PASS] Stage 3 modularity/perf & Stage 4 scientific QA contracts")

        print("ALL_V22_PHASE7_TESTS_PASSED")
        return 0
    finally:
        demo_after = snapshot_hashes(DEMO_PANEL)
        assert demo_before == demo_after, f"DEMO PANEL MODIFIED!\nBefore: {demo_before}\nAfter: {demo_after}"
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_v22_phase7() -> None:
    assert main() == 0


if __name__ == "__main__":
    raise SystemExit(main())
