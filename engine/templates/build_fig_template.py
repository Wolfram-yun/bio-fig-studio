#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Standard BioFig Studio-compatible Figure Assembly Script Template (v2.2).

Copy this template into a new figure directory (e.g. `panelB/build_panelB.py`),
customize `FIG_ID` and `DEFAULT_CONFIG`, and run:

  python build_panelB.py
  python build_panelB.py --overrides layout_overrides_working.json --commit-spec

Outputs:
  - <FIG_ID>.svg                 (Illustrator-safe 7-layer vector figure)
  - <FIG_ID>_layout_config.json  (BioFig Studio auto-discovered config)

Supports the universal Overrides core contract (`apply_overrides_core`) out of the box:
  cells, added_cells, deleted_cells, labels, custom_labels, annotations.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent


def _resolve_studio_root() -> Path:
    env_root = os.environ.get("BIOFIG_STUDIO_DIR", "").strip()
    if env_root:
        p = Path(env_root).resolve()
        if (p / "engine" / "svg_assembler_kit.py").is_file():
            return p
    for cand in (HERE, *HERE.parents):
        if (cand / "engine" / "svg_assembler_kit.py").is_file():
            return cand
    raise RuntimeError(
        "Could not locate BioFig Studio engine/ directory. "
        "Place this script inside the repo or set BIOFIG_STUDIO_DIR."
    )


STUDIO_ROOT = _resolve_studio_root()
KIT_DIR = STUDIO_ROOT / "engine"
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

from svg_assembler_kit import SvgCanvas, apply_overrides_core  # noqa: E402

FIG_ID = "fig_template_demo"
DEFAULT_MASTER_DIR = Path(
    os.environ.get("BIOFIG_MASTER_SVG_DIR", "").strip() or (STUDIO_ROOT / "examples" / "demo_cells")
)

DEFAULT_CONFIG: dict[str, Any] = {
    "fig_id": FIG_ID,
    "canvas": {"width_pt": 510.0, "height_pt": 300.0, "bg": "#FFFFFF"},
    "cells": [
        {
            "id": "sentinel_01",
            "stem": "demo_sentinel_cell",
            "cx": 120.0,
            "cy": 150.0,
            "target_w": 28.0,
            "rotate_deg": 0.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "target_01",
            "stem": "demo_target_cell",
            "cx": 270.0,
            "cy": 150.0,
            "target_w": 25.0,
            "rotate_deg": 0.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "effector_01",
            "stem": "demo_effector_cell",
            "cx": 395.0,
            "cy": 150.0,
            "target_w": 13.0,
            "rotate_deg": 0.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
    ],
    "added_cells": [],
    "deleted_cells": [],
    "arrows": [
        {
            "id": "arr_demo_01",
            "pts": [[144.0, 150.0], [195.0, 138.0], [248.0, 150.0]],
            "color": "#52606D",
            "stroke_width": 1.0,
            "dashed": False,
        },
        {
            "id": "arr_demo_02",
            "pts": [[292.0, 150.0], [338.0, 160.0], [380.0, 150.0]],
            "color": "#52606D",
            "stroke_width": 1.0,
            "dashed": True,
        },
    ],
    "labels": {
        "panel_title": {
            "x": 16.0,
            "y": 22.0,
            "anchor": "start",
            "preset": "title",
            "lines": ["b Mechanism panel template (edit DEFAULT_CONFIG)"],
        },
        "lbl_sentinel": {
            "x": 120.0,
            "y": 182.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Sentinel phagocyte"],
        },
        "lbl_target": {
            "x": 270.0,
            "y": 182.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Target cell"],
        },
        "lbl_effector": {
            "x": 395.0,
            "y": 182.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Effector lymphocyte"],
        },
    },
    "custom_labels": [],
    "annotations": [],
}


def _atomic_write_json(target: Path, obj: dict[str, Any]) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".cfg_", suffix=".json", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(obj, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def load_base_config(cfg_path: Path) -> dict[str, Any]:
    if cfg_path.exists():
        return json.loads(cfg_path.read_text(encoding="utf-8"))
    return json.loads(json.dumps(DEFAULT_CONFIG))


def render_figure(cfg: dict[str, Any], svg_out: Path, master_dir: Path) -> Path:
    cv_spec = cfg.get("canvas") or {}
    canvas = SvgCanvas(
        width=float(cv_spec.get("width_pt", 510.0)),
        height=float(cv_spec.get("height_pt", 300.0)),
        bg=str(cv_spec.get("bg", "#FFFFFF")),
        master_dir=master_dir,
    )

    deleted = {str(x) for x in (cfg.get("deleted_cells") or [])}

    # 1. Render base cells + Studio added cells
    all_cells = list(cfg.get("cells") or []) + list(cfg.get("added_cells") or [])
    for c in all_cells:
        if not isinstance(c, dict):
            continue
        cid = str(c.get("id") or "")
        if cid in deleted:
            continue
        stem = str(c.get("stem") or "")
        if not stem:
            continue
        canvas.place_master_cell(
            cell_stem=stem,
            cx=float(c.get("cx", 100.0)),
            cy=float(c.get("cy", 100.0)),
            target_w=float(c.get("target_w", 24.0)),
            rotate_deg=float(c.get("rotate_deg", 0.0)),
            flip_x=bool(c.get("flip_x", False)),
            flip_y=bool(c.get("flip_y", False)),
            scale_by="tight_body",
            instance_id=cid or None,
            layer=str(c.get("layer") or "layer_05_cells"),
        )

    # 2. Render arrows
    for arr in (cfg.get("arrows") or []):
        if not isinstance(arr, dict):
            continue
        pts = [(float(p[0]), float(p[1])) for p in (arr.get("pts") or []) if len(p) >= 2]
        if len(pts) < 2:
            continue
        canvas.add_arrow(
            "layer_06_arrows",
            pts,
            color=str(arr.get("color", "#52606D")),
            stroke_width=float(arr.get("stroke_width", 1.0)),
            dashed=bool(arr.get("dashed", False)),
            head_style="notched",
            arrow_id=str(arr.get("id") or "") or None,
        )

    # 3. Render base labels + custom labels
    def _draw_label(lid: str, spec: dict[str, Any]) -> None:
        if spec.get("deleted"):
            return
        lines = spec.get("lines") or []
        if not lines:
            return
        weight = "bold" if spec.get("bold") else None
        canvas.add_label(
            "layer_07_labels",
            x=float(spec.get("x", 0.0)),
            y=float(spec.get("y", 0.0)),
            lines=list(lines),
            font_size=spec.get("font_size"),
            fill=spec.get("fill"),
            weight=weight,
            italic=bool(spec.get("italic", False)),
            anchor=str(spec.get("anchor", "middle")),
            preset=spec.get("preset"),
            label_id=lid,
        )

    labels_cfg = cfg.get("labels") or {}
    if isinstance(labels_cfg, dict):
        for lid, lspec in labels_cfg.items():
            if isinstance(lspec, dict):
                _draw_label(str(lid), lspec)
    for cl in (cfg.get("custom_labels") or []):
        if isinstance(cl, dict) and cl.get("id"):
            _draw_label(str(cl["id"]), cl)

    return canvas.save(svg_out)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build BioFig Studio-compatible scientific figure SVG.")
    parser.add_argument("--overrides", type=Path, default=None, help="Optional Studio overrides JSON to merge")
    parser.add_argument("--commit-spec", action="store_true", help="Write merged config back to <FIG_ID>_layout_config.json")
    parser.add_argument("--output-dir", type=Path, default=HERE, help="Output directory (defaults to script folder)")
    parser.add_argument("--master-dir", type=Path, default=DEFAULT_MASTER_DIR, help="Master cell SVG library directory")
    args = parser.parse_args()

    out_dir = args.output_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg_path = out_dir / f"{FIG_ID}_layout_config.json"
    svg_path = out_dir / f"{FIG_ID}.svg"

    cfg = load_base_config(cfg_path)
    if args.overrides and args.overrides.exists():
        ov = json.loads(args.overrides.read_text(encoding="utf-8"))
        cfg, unhandled = apply_overrides_core(cfg, ov)
        # Optional: handle figure-specific keys such as `arrows` if present
        if isinstance(ov.get("arrows"), list):
            cfg["arrows"] = ov["arrows"]
            unhandled = [k for k in unhandled if k != "arrows"]
        if unhandled:
            print(f"NOTE: unhandled figure-specific override keys: {', '.join(unhandled)}")

    if args.commit_spec or not cfg_path.exists():
        _atomic_write_json(cfg_path, cfg)

    render_figure(cfg, svg_path, args.master_dir)
    print(f"BUILT_SVG {svg_path}")
    print(f"CONFIG    {cfg_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
