#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Synthetic Demo Mechanism Panel for BioFig Studio (0% private data).

Demonstrates:
  - 7-layer Illustrator-safe SVG canvas via engine/svg_assembler_kit.py
  - Master cell placement with tight_body proportional locking
  - Solid (established) vs dashed (proposed) evidence-coded arrows
  - Nature-style scientific QA metadata (workbench_meta.qa_rules)
  - Full Studio rebuild round-trip (--overrides <json> --commit-spec)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
STUDIO_ROOT = HERE.parent.parent
ENGINE_DIR = STUDIO_ROOT / "engine"
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from svg_assembler_kit import SvgCanvas, apply_overrides_core  # noqa: E402

FIG_ID = "demo_signaling"
DEFAULT_MASTER_DIR = STUDIO_ROOT / "examples" / "demo_cells"

DEFAULT_CONFIG: dict[str, Any] = {
    "fig_id": FIG_ID,
    "canvas": {"width_pt": 520.0, "height_pt": 290.0, "bg": "#FFFFFF"},
    "workbench_meta": {
        "layer_labels": {
            "layer_01_bg_stroma": "01 背景微环境底色层",
            "layer_02_vessel_hev": "02 血管通道层",
            "layer_03_anatomy_icons": "03 分区标识层",
            "layer_04_tls_tumour_bg": "04 组织微区底色层",
            "layer_05_cells": "05 前景细胞层",
            "layer_06_arrows": "06 证据编码箭头层",
            "layer_07_labels": "07 文字标注层",
        },
        "qa_rules": {
            "publication_preset": "nature_double_column",
            "min_font_pt": 5.9,
            "require_evidence_style": True,
            "require_arrow_endpoints": True,
            "lock_master_footprint": True,
            "expected_stroke_pt": 1.65,
        },
    },
    "cells": [
        {
            "id": "sentinel_01",
            "stem": "demo_sentinel_cell",
            "cx": 115.0,
            "cy": 152.0,
            "target_w": 30.0,
            "rotate_deg": 0.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "sentinel_02",
            "stem": "demo_sentinel_cell",
            "cx": 148.0,
            "cy": 205.0,
            "target_w": 28.0,
            "rotate_deg": -12.0,
            "flip_x": True,
            "layer": "layer_05_cells",
        },
        {
            "id": "effector_01",
            "stem": "demo_effector_cell",
            "cx": 265.0,
            "cy": 135.0,
            "target_w": 15.0,
            "rotate_deg": 0.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "effector_02",
            "stem": "demo_effector_cell",
            "cx": 288.0,
            "cy": 168.0,
            "target_w": 15.0,
            "rotate_deg": 18.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "effector_03",
            "stem": "demo_effector_cell",
            "cx": 258.0,
            "cy": 195.0,
            "target_w": 14.5,
            "rotate_deg": -8.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "target_01",
            "stem": "demo_target_cell",
            "cx": 412.0,
            "cy": 144.0,
            "target_w": 26.0,
            "rotate_deg": 5.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
        {
            "id": "target_02",
            "stem": "demo_target_cell",
            "cx": 442.0,
            "cy": 176.0,
            "target_w": 26.0,
            "rotate_deg": -10.0,
            "flip_x": True,
            "layer": "layer_05_cells",
        },
        {
            "id": "target_03",
            "stem": "demo_target_cell",
            "cx": 405.0,
            "cy": 198.0,
            "target_w": 25.0,
            "rotate_deg": 14.0,
            "flip_x": False,
            "layer": "layer_05_cells",
        },
    ],
    "added_cells": [],
    "deleted_cells": [],
    "arrows": [
        {
            "id": "arr_priming",
            "pts": [[142.0, 146.0], [194.0, 128.0], [244.0, 136.0]],
            "color": "#0F766E",
            "stroke_width": 1.1,
            "dashed": False,
            "evidence": "established",
        },
        {
            "id": "arr_cytotoxic",
            "pts": [[306.0, 152.0], [346.0, 138.0], [386.0, 148.0]],
            "color": "#4338CA",
            "stroke_width": 1.1,
            "dashed": False,
            "evidence": "established",
        },
        {
            "id": "arr_feedback",
            "pts": [[388.0, 206.0], [278.0, 236.0], [174.0, 212.0]],
            "color": "#C2410C",
            "stroke_width": 1.0,
            "dashed": True,
            "evidence": "proposed",
        },
    ],
    "labels": {
        "panel_title": {
            "x": 18.0,
            "y": 24.0,
            "anchor": "start",
            "preset": "title",
            "lines": ["a  Paracrine immune signaling demo (BioFig Studio sample)"],
        },
        "zone_left": {
            "x": 102.0,
            "y": 72.0,
            "anchor": "middle",
            "preset": "section",
            "lines": ["Antigen-sensing niche"],
        },
        "zone_mid": {
            "x": 272.0,
            "y": 72.0,
            "anchor": "middle",
            "preset": "section",
            "lines": ["Effector activation"],
        },
        "zone_right": {
            "x": 422.0,
            "y": 72.0,
            "anchor": "middle",
            "preset": "section",
            "lines": ["Target tissue compartment"],
        },
        "lbl_sentinel": {
            "x": 115.0,
            "y": 118.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Sentinel phagocyte"],
        },
        "lbl_effector": {
            "x": 272.0,
            "y": 106.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Effector lymphocyte"],
        },
        "lbl_target": {
            "x": 422.0,
            "y": 110.0,
            "anchor": "middle",
            "preset": "body",
            "lines": ["Target cell cluster"],
        },
        "lbl_arr_priming": {
            "x": 194.0,
            "y": 118.0,
            "anchor": "middle",
            "preset": "annotation",
            "lines": ["Cytokine priming", "(established)"],
        },
        "lbl_arr_effector": {
            "x": 346.0,
            "y": 126.0,
            "anchor": "middle",
            "preset": "annotation",
            "lines": ["Effector engagement"],
        },
        "lbl_arr_feedback": {
            "x": 280.0,
            "y": 248.0,
            "anchor": "middle",
            "preset": "annotation",
            "lines": ["Stress-induced feedback (proposed)"],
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
        width=float(cv_spec.get("width_pt", 520.0)),
        height=float(cv_spec.get("height_pt", 290.0)),
        bg=str(cv_spec.get("bg", "#FFFFFF")),
        master_dir=master_dir,
    )

    # Background microenvironment compartments
    bg_layer = canvas.layers["layer_01_bg_stroma"]
    ET.SubElement(
        bg_layer,
        "rect",
        {
            "id": "bg_stroma_card",
            "x": "16",
            "y": "42",
            "width": "488",
            "height": "230",
            "rx": "12",
            "fill": "#F8FAFC",
            "stroke": "#CBD5E1",
            "stroke-width": "0.85",
        },
    )

    zone_layer = canvas.layers["layer_04_tls_tumour_bg"]
    for zid, x, fill, stroke in (
        ("zone_niche_wash", "34", "#ECFDF5", "#A7F3D0"),
        ("zone_effector_wash", "204", "#EEF2FF", "#C7D2FE"),
        ("zone_target_wash", "354", "#FFF7ED", "#FED7AA"),
    ):
        ET.SubElement(
            zone_layer,
            "rect",
            {
                "id": zid,
                "x": x,
                "y": "56",
                "width": "136",
                "height": "172",
                "rx": "10",
                "fill": fill,
                "stroke": stroke,
                "stroke-width": "0.9",
                "stroke-dasharray": "4,3",
            },
        )

    deleted = {str(x) for x in (cfg.get("deleted_cells") or [])}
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
            evidence=str(arr.get("evidence") or ("proposed" if arr.get("dashed") else "established")),
        )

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
    parser = argparse.ArgumentParser(description="Build synthetic BioFig Studio demo mechanism figure.")
    parser.add_argument("--overrides", type=Path, default=None, help="Optional Studio overrides JSON to merge")
    parser.add_argument("--commit-spec", action="store_true", help="Write merged config back to JSON")
    parser.add_argument("--output-dir", type=Path, default=HERE, help="Output directory")
    parser.add_argument("--master-dir", type=Path, default=DEFAULT_MASTER_DIR, help="Master cell SVG directory")
    args = parser.parse_args()

    out_dir = args.output_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg_path = out_dir / f"{FIG_ID}_layout_config.json"
    svg_path = out_dir / f"{FIG_ID}.svg"

    cfg = load_base_config(cfg_path)
    if args.overrides and args.overrides.exists():
        ov = json.loads(args.overrides.read_text(encoding="utf-8"))
        cfg, unhandled = apply_overrides_core(cfg, ov)
        if isinstance(ov.get("arrows"), list):
            cfg["arrows"] = ov["arrows"]
            unhandled = [k for k in unhandled if k != "arrows"]
        if unhandled:
            print(f"NOTE: unhandled override keys: {', '.join(unhandled)}")

    if args.commit_spec or not cfg_path.exists():
        _atomic_write_json(cfg_path, cfg)

    render_figure(cfg, svg_path, args.master_dir)
    print(f"BUILT_SVG {svg_path}")
    print(f"CONFIG    {cfg_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
