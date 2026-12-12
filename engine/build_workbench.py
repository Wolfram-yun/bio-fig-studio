# -*- coding: utf-8 -*-
"""Universal Dual-Mode Scientific Figure Layout Workbench Packager (v2.0).

Packages any mechanism figure SVG + optional layout_config.json + canonical master cell
master cell SVG library into a zero-dependency self-contained HTML workbench
(mode='offline') or a live-connected workbench HTML (mode='live' for workbench_server.py).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ASSETS_DIR = HERE / "tweaker_assets"
MODULES_DIR = ASSETS_DIR / "modules"
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

JS_MODULES: tuple[str, ...] = (
    "00_boot_state.js",
    "01_viewport_history.js",
    "02_objects_cells.js",
    "03_vessels_arrows.js",
    "04_overlays_handles.js",
    "05_selection_align.js",
    "06_inspector_layers.js",
    "07_cell_library.js",
    "08_agent_sync_annot.js",
    "09_scientific_qa.js",
    "10_persistence_export.js",
    "11_scene_events.js",
    "12_ui_bindings_boot.js",
)


def assemble_workbench_js(*, write_bundle: bool = False) -> str:
    """Concatenate ordered tweaker_assets/modules/*.js into a single IIFE bundle (zero npm)."""
    if MODULES_DIR.is_dir() and all((MODULES_DIR / name).is_file() for name in JS_MODULES):
        parts: list[str] = [
            "/* BioFig Studio Universal Dual-Mode Layout Workbench Engine (v2.3 modular) */",
            "(() => {",
            '"use strict";',
        ]
        for name in JS_MODULES:
            body = (MODULES_DIR / name).read_text(encoding="utf-8").strip("\n")
            parts.append(f"\n/* --- module: {name} --- */\n{body}")
        parts.append("\n})();\n")
        assembled = "\n".join(parts)
        if write_bundle:
            (ASSETS_DIR / "workbench.js").write_text(assembled, encoding="utf-8", newline="\n")
        return assembled
    return (ASSETS_DIR / "workbench.js").read_text(encoding="utf-8")

from svg_assembler_kit import compute_tight_svg_bbox, _resolve_master_dir  # noqa: E402

# Friendly Chinese labels & Gate 1 tight_body default widths (pt)
CELL_CATALOG_META: dict[str, tuple[str, str, float, float]] = {
    # stem: (display_name, category, default_tight_w_pt, default_stroke_pt)
    # Built-in synthetic demo cells
    "demo_sentinel_cell": ("哨兵吞噬细胞 (Demo)", "示例细胞", 28.0, 0.90),
    "demo_target_cell": ("靶上皮细胞 (Demo)", "示例细胞", 25.0, 0.90),
    "demo_effector_cell": ("效应淋巴细胞 (Demo)", "示例细胞", 13.0, 0.84),
    # Standard immunology / microenvironment presets (optional user library)
    "01_mac_trm": ("组织驻留巨噬 (TRM)", "巨噬细胞", 26.0, 0.90),
    "01_mac_mdm": ("单核来源巨噬 (MDM)", "巨噬细胞", 26.0, 0.90),
    "01_mac_m1": ("M1 促炎巨噬", "巨噬细胞", 28.0, 0.90),
    "01_mac_m2": ("M2 促瘤巨噬", "巨噬细胞", 28.0, 0.90),
    "01_mac_neutral": ("中性稳态巨噬", "巨噬细胞", 26.0, 0.90),
    "01_mac_efferocytosing": ("胞葬巨噬细胞", "巨噬细胞", 29.0, 0.90),
    "02_mono_circulating": ("循环单核细胞", "单核细胞", 12.4, 0.85),
    "02_mono_trans_early": ("早期贴壁单核", "单核细胞", 15.0, 0.85),
    "02_mono_trans_mid": ("穿壁中单核", "单核细胞", 16.5, 0.85),
    "02_mono_transmigrating": ("跨壁迁移单核", "单核细胞", 16.5, 0.85),
    "02_mono_trans_emerging": ("穿出血管单核", "单核细胞", 16.5, 0.85),
    "03_tumour_viable": ("活肿瘤细胞", "肿瘤细胞", 25.0, 0.90),
    "03_tumour_viable_a": ("活肿瘤细胞 A", "肿瘤细胞", 25.0, 0.90),
    "03_tumour_viable_c": ("活肿瘤细胞 C", "肿瘤细胞", 25.0, 0.90),
    "03_tumour_apoptotic": ("凋亡肿瘤细胞", "肿瘤细胞", 24.0, 0.90),
    "03_tumour_ferroptotic": ("铁死亡肿瘤细胞", "肿瘤细胞", 25.0, 0.90),
    "03_tumour_necroptotic": ("坏死性凋亡肿瘤", "肿瘤细胞", 25.0, 0.90),
    "03_tumour_senescent": ("衰老肿瘤细胞", "肿瘤细胞", 27.0, 0.90),
    "04_t_cell_rose": ("T 细胞 (玫瑰粉)", "免疫细胞", 11.0, 0.82),
    "04_t_cell_slate": ("T 细胞 (石板灰)", "免疫细胞", 11.0, 0.82),
    "05_b_cell": ("B 细胞", "免疫细胞", 11.0, 0.82),
    "05_plasma_cell": ("浆细胞", "免疫细胞", 14.5, 0.85),
    "06_dc_mature": ("成熟树突细胞 (DC)", "免疫细胞", 24.0, 0.88),
    "07_fdc": ("滤泡树突细胞 (FDC)", "免疫细胞", 26.0, 0.85),
    "10_mdsc": ("髓系抑制细胞 (MDSC)", "免疫细胞", 16.0, 0.85),
    "08_fibroblast": ("成纤维细胞 (CAF)", "基质血管", 26.0, 0.85),
    "09_endothelial": ("扁平内皮细胞", "基质血管", 18.0, 0.82),
    "09_hev_endothelial": ("HEV 高内皮细胞", "基质血管", 14.0, 0.82),
    "09_pericyte": ("周细胞 (Pericyte)", "基质血管", 22.0, 0.85),
    "10_rbc": ("红细胞 (RBC)", "基质血管", 9.8, 0.80),
    "11_embryo_silhouette": ("胚胎轮廓", "解剖与毛细", 34.0, 0.90),
    "11_bone_marrow": ("骨髓长骨", "解剖与毛细", 26.0, 0.90),
    "12_capillary_branch_top": ("上向毛细血管束", "解剖与毛细", 42.0, 0.85),
    "12_capillary_branch_bottom": ("下向毛细血管束", "解剖与毛细", 42.0, 0.85),
}

DEFAULT_LAYER_LABELS: dict[str, str] = {
    "layer_01_bg_stroma": "01 背景间质层",
    "layer_02_vessel_hev": "02 血管与底层分支层",
    "layer_03_anatomy_icons": "03 解剖图标层",
    "layer_04_tls_tumour_bg": "04 组织微环境与肿瘤巢层",
    "layer_05_cells": "05 前景细胞层",
    "layer_06_arrows": "06 箭头与刺激图标层",
    "layer_07_labels": "07 最顶文字标签层",
}

DEFAULT_WASH_MAP: dict[str, dict[str, str]] = {
    "tls_b_follicle": {"svgId": "tls_b_follicle_wash", "label": "B 细胞滤泡底色"},
    "tls_b_gc": {"svgId": "tls_b_gc_halo", "label": "生发中心 GC 光晕"},
    "tls_t_crescent": {"svgId": "tls_t_zone_crescent_wash", "label": "T 细胞区月牙底色"},
}


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


_RE_SVG_SCRIPT = re.compile(r"<script\b[^>]*>.*?</script\s*>", re.IGNORECASE | re.DOTALL)
_RE_SVG_FOREIGN = re.compile(r"<foreignObject\b[^>]*>.*?</foreignObject\s*>", re.IGNORECASE | re.DOTALL)
_RE_SVG_EVENT_ATTR = re.compile(r"""\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", re.IGNORECASE)
_RE_SVG_JS_URI = re.compile(
    r"""(\s+(?:xlink:)?href\s*=\s*["'])\s*javascript:[^"']*(["'])""",
    re.IGNORECASE,
)


def sanitize_inline_svg(svg_text: str) -> str:
    """Strip active script/foreignObject/event-handler payloads from untrusted SVG markup."""
    if not svg_text:
        return ""
    out = _RE_SVG_SCRIPT.sub("", svg_text)
    out = _RE_SVG_FOREIGN.sub("", out)
    out = _RE_SVG_EVENT_ATTR.sub("", out)
    out = _RE_SVG_JS_URI.sub(r"\1#\2", out)
    return out


def _serialize_clean_children(root: ET.Element) -> str:
    """Serialize inner vector children of a master SVG without ns0: prefixes."""
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    source_children: list[ET.Element] = []
    for child in root:
        if _strip_ns(child.tag) == "g" and child.attrib.get("id") == "cell_vector":
            source_children = list(child)
            break
    if not source_children:
        source_children = [
            c for c in root if _strip_ns(c.tag) not in ("defs", "metadata", "title", "desc", "script", "foreignObject")
        ]
    parts: list[str] = []
    for ch in source_children:
        raw = ET.tostring(ch, encoding="unicode")
        raw = re.sub(r'\sxmlns(?::[a-zA-Z0-9_]+)?="[^"]*"', "", raw)
        raw = re.sub(r"<(/?)(?:ns\d+|svg):", r"<\1", raw)
        parts.append(sanitize_inline_svg(raw))
    return "".join(parts)


_MASTER_LIB_CACHE: dict[tuple[str, int, float, int], list[dict[str, Any]]] = {}


def scan_master_cell_library(master_dir: Path | None) -> list[dict[str, Any]]:
    """Scan master SVG directory and build tight_body catalog for the workbench drawer (cached by mtime/size)."""
    if master_dir is None or not master_dir.exists():
        return []
    resolved = master_dir.resolve()
    svg_files = sorted(resolved.glob("*.svg"))
    max_mtime = 0.0
    total_size = 0
    for f in svg_files:
        try:
            st = f.stat()
            if st.st_mtime > max_mtime:
                max_mtime = st.st_mtime
            total_size += st.st_size
        except OSError:
            pass
    cache_key = (str(resolved).lower(), len(svg_files), round(max_mtime, 3), total_size)
    cached = _MASTER_LIB_CACHE.get(cache_key)
    if cached is not None:
        return [dict(item) for item in cached]

    catalog: list[dict[str, Any]] = []
    for svg_file in svg_files:
        stem = svg_file.stem
        try:
            root = ET.parse(svg_file).getroot()
        except Exception:
            continue
        vb_str = root.attrib.get("viewBox", "0 0 100 100")
        vb_nums = [float(x) for x in re.split(r"[\s,]+", vb_str.strip()) if x]
        if len(vb_nums) != 4:
            vb_nums = [0.0, 0.0, 100.0, 100.0]
        tight = compute_tight_svg_bbox(root) or (
            vb_nums[0], vb_nums[1], vb_nums[0] + vb_nums[2], vb_nums[1] + vb_nums[3]
        )
        inner_svg = _serialize_clean_children(root)
        if stem in CELL_CATALOG_META:
            name, cat, default_w, stroke_pt = CELL_CATALOG_META[stem]
        else:
            name = stem.replace("_", " ")
            cat = "其他母版"
            default_w = 18.0
            stroke_pt = 0.90
        catalog.append(
            {
                "stem": stem,
                "name": name,
                "category": cat,
                "default_w": default_w,
                "stroke_pt": stroke_pt,
                "source_stroke_pt": stroke_pt,
                "final_stroke_pt": 1.65,
                "scale_policy": "tight_body_locked",
                "vb": [round(v, 2) for v in vb_nums],
                "tight_bbox": [round(v, 2) for v in tight],
                "inner_svg": inner_svg,
            }
        )
    if len(_MASTER_LIB_CACHE) > 8:
        _MASTER_LIB_CACHE.clear()
    _MASTER_LIB_CACHE[cache_key] = catalog
    return [dict(item) for item in catalog]


def normalize_inline_svg(svg_raw: str) -> tuple[str, list[float]]:
    """Strip XML declaration, sanitize active payloads, and assign id='sceneSvg' while preserving exact viewBox."""
    svg_clean = sanitize_inline_svg(re.sub(r"<\?xml[^>]+\?>\s*", "", svg_raw, count=1))
    m_vb = re.search(r'viewBox="([^"]+)"', svg_clean)
    if m_vb:
        vb_parts = [float(x) for x in re.split(r"[\s,]+", m_vb.group(1).strip()) if x]
        canvas_pt = [vb_parts[2], vb_parts[3]] if len(vb_parts) == 4 else [600.0, 320.0]
        vb_attr = m_vb.group(1).strip()
    else:
        canvas_pt = [600.0, 320.0]
        vb_attr = "0 0 600 320"

    def _repl(m: re.Match[str]) -> str:
        attrs = re.sub(r'\s(?:width|height|id)="[^"]*"', "", m.group(1)).strip()
        if "viewBox=" not in attrs:
            attrs = (attrs + f' viewBox="{vb_attr}"').strip()
        return f'<svg id="sceneSvg" {attrs}>'

    svg_inline = re.sub(r"<svg\b([^>]*)>", _repl, svg_clean, count=1)
    return svg_inline, canvas_pt


def resolve_default_master_dir(explicit: Path | None) -> Path | None:
    if explicit and explicit.exists():
        return explicit
    candidates = [
        Path(__file__).resolve().parent.parent / "examples" / "demo_cells",
    ]
    try:
        candidates.append(_resolve_master_dir(None))
    except Exception:
        pass
    for c in candidates:
        if c and c.exists():
            return c
    return None


def render_workbench_html(
    *,
    svg_path: Path,
    config_path: Path | None = None,
    master_dir: Path | None = None,
    title: str | None = None,
    fig_id: str | None = None,
    mode: str = "offline",
    fixed_save_file: str = "layout_overrides_working.json",
    has_rebuild: bool = False,
    api_base: str = "",
    studio_hub: bool = False,
    project_id: str = "",
    default_theme: str = "dark",
    pending_overrides: dict[str, Any] | None = None,
    pending_source: str = "",
    watch_mtimes: dict[str, float] | None = None,
    ui_prefs: dict[str, Any] | None = None,
    revision: str = "",
) -> str:
    """Build complete HTML document for either offline standalone or live server mode."""
    svg_raw = svg_path.read_text(encoding="utf-8")
    svg_inline, canvas_pt = normalize_inline_svg(svg_raw)

    cfg_obj: dict[str, Any] = {}
    if config_path and config_path.exists():
        cfg_obj = json.loads(config_path.read_text(encoding="utf-8"))

    mdir = resolve_default_master_dir(master_dir)
    master_lib = scan_master_cell_library(mdir)

    meta = cfg_obj.get("workbench_meta", {}) if isinstance(cfg_obj, dict) else {}
    layer_labels = {**DEFAULT_LAYER_LABELS, **(meta.get("layer_labels") or {})}
    wash_map = {**DEFAULT_WASH_MAP, **(meta.get("wash_map") or {})}
    qa_rules = meta.get("qa_rules") if isinstance(meta.get("qa_rules"), dict) else {}

    resolved_fig_id = fig_id or svg_path.stem
    resolved_title = title or f"{resolved_fig_id} 交互微调工作台（{int(canvas_pt[0])}×{int(canvas_pt[1])} pt）"

    bootstrap = {
        "figId": resolved_fig_id,
        "title": resolved_title,
        "mode": mode,
        "apiBase": api_base,
        "studioHub": studio_hub,
        "projectId": project_id,
        "defaultTheme": default_theme,
        "fixedSaveFile": fixed_save_file,
        "hasRebuild": has_rebuild,
        "canvasPt": canvas_pt,
        "cfg": cfg_obj,
        "masterLibrary": master_lib,
        "layerLabels": layer_labels,
        "washMap": wash_map,
        "qaRules": qa_rules,
    }
    if pending_overrides is not None:
        bootstrap["pendingOverrides"] = pending_overrides
        bootstrap["pendingSource"] = pending_source or ""
    if watch_mtimes is not None:
        bootstrap["watchMtimes"] = watch_mtimes
    if ui_prefs is not None:
        bootstrap["uiPrefs"] = ui_prefs
    if revision:
        bootstrap["revision"] = revision

    tpl_html = (ASSETS_DIR / "workbench.html").read_text(encoding="utf-8")
    css_text = (ASSETS_DIR / "workbench.css").read_text(encoding="utf-8")
    js_text = assemble_workbench_js(write_bundle=False)

    # Escape </script> defensively inside embedded JSON
    boot_json = json.dumps(bootstrap, ensure_ascii=False).replace("</", "<\\/")

    out = tpl_html
    out = out.replace("__TITLE__", resolved_title)
    out = out.replace("__INLINE_CSS__", css_text)
    out = out.replace("__SVG_INLINE__", svg_inline)
    out = out.replace("__BOOTSTRAP_JSON__", boot_json)
    out = out.replace("__INLINE_JS__", js_text)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Build universal offline/live scientific SVG layout workbench HTML.")
    parser.add_argument("--svg", type=Path, default=None, help="Input SVG file path")
    parser.add_argument("--config", type=Path, default=None, help="Optional layout_config.json path")
    parser.add_argument("--output", type=Path, default=None, help="Output HTML file path")
    parser.add_argument("--master-dir", type=Path, default=None, help="Master cell SVG library directory")
    parser.add_argument("--title", type=str, default=None, help="Workbench window title")
    parser.add_argument("--fig-id", type=str, default=None, help="Stable figure identifier for draft storage")
    parser.add_argument("--fixed-file", type=str, default="layout_overrides_working.json", help="Default fixed overrides filename")
    parser.add_argument("--mode", choices=["offline", "live"], default="offline")
    parser.add_argument("--sync-bundle", action="store_true", help="Assemble tweaker_assets/modules/*.js into tweaker_assets/workbench.js")
    args = parser.parse_args()

    if args.sync_bundle:
        js_text = assemble_workbench_js(write_bundle=True)
        print(f"SYNCED_BUNDLE {ASSETS_DIR / 'workbench.js'} ({len(js_text):,} chars, {len(JS_MODULES)} modules)")
        if args.svg is None:
            return
    if args.svg is None or args.output is None:
        parser.error("--svg and --output are required unless --sync-bundle is used standalone")

    html = render_workbench_html(
        svg_path=args.svg,
        config_path=args.config,
        master_dir=args.master_dir,
        title=args.title,
        fig_id=args.fig_id,
        mode=args.mode,
        fixed_save_file=args.fixed_file,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(html, encoding="utf-8")
    print(f"WROTE_WORKBENCH {args.output} ({len(html):,} chars, mode={args.mode})")


if __name__ == "__main__":
    main()
