#!/usr/bin/env python3
"""Reusable stdlib-only SVG assembly kit for biomedical mechanism figures."""

from __future__ import annotations

import copy
import json
import math
import os
import random
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

LAYER_NAMES = (
    "layer_01_bg_stroma",
    "layer_02_vessel_hev",
    "layer_03_anatomy_icons",
    "layer_04_tls_tumour_bg",
    "layer_05_cells",
    "layer_06_arrows",
    "layer_07_labels",
)

TYPOGRAPHY_PRESETS: dict[str, dict[str, Any]] = {
    "title": {"font_size": 9.5, "weight": "bold", "fill": "#2C3640"},
    "zone_header": {"font_size": 7.5, "weight": "bold", "fill": "#3B4754"},
    "body": {"font_size": 6.5, "weight": "normal", "fill": "#3B4754"},
    "caption_gene": {"font_size": 6.1, "weight": "normal", "fill": "#4F5D6B"},
}

DEFAULT_FONT_FAMILY = "Helvetica Neue, Helvetica, Arial, sans-serif"

_PATH_TOKEN_RE = re.compile(
    r"[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?"
)


def _resolve_master_dir(master_dir: str | Path | None) -> Path:
    if master_dir is not None:
        return Path(master_dir)
    env_dir = os.environ.get("BIOFIG_MASTER_SVG_DIR", "").strip()
    if env_dir:
        return Path(env_dir)
    raise ValueError(
        "master_dir must be passed explicitly (or set via BIOFIG_MASTER_SVG_DIR env var)"
    )


def load_tokens(tokens_path: str | Path) -> dict[str, str]:
    """Load flat hex color tokens from a JSON palette file."""
    with open(tokens_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return dict(data.get("flat_tokens", data))


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def _sample_path_points(d: str) -> list[tuple[float, float]]:
    """Parse an SVG path string into sampled (x, y) geometry points for tight bbox."""
    tokens = _PATH_TOKEN_RE.findall(d)
    pts: list[tuple[float, float]] = []
    cx = cy = sx = sy = 0.0
    last_c2: tuple[float, float] | None = None
    last_q1: tuple[float, float] | None = None
    cmd = ""
    i = 0

    def _is_cmd(tok: str) -> bool:
        return len(tok) == 1 and tok.isalpha()

    def _num() -> float:
        nonlocal i
        val = float(tokens[i])
        i += 1
        return val

    while i < len(tokens):
        if _is_cmd(tokens[i]):
            cmd = tokens[i]
            i += 1
            if cmd in ("Z", "z"):
                cx, cy = sx, sy
                pts.append((cx, cy))
                last_c2 = last_q1 = None
                continue

        if not cmd:
            break

        if cmd in ("M", "m"):
            x, y = _num(), _num()
            if cmd == "m":
                x += cx
                y += cy
            cx, cy = x, y
            sx, sy = x, y
            pts.append((cx, cy))
            cmd = "L" if cmd == "M" else "l"
            last_c2 = last_q1 = None
        elif cmd in ("L", "l"):
            x, y = _num(), _num()
            if cmd == "l":
                x += cx
                y += cy
            cx, cy = x, y
            pts.append((cx, cy))
            last_c2 = last_q1 = None
        elif cmd in ("H", "h"):
            x = _num()
            if cmd == "h":
                x += cx
            cx = x
            pts.append((cx, cy))
            last_c2 = last_q1 = None
        elif cmd in ("V", "v"):
            y = _num()
            if cmd == "v":
                y += cy
            cy = y
            pts.append((cx, cy))
            last_c2 = last_q1 = None
        elif cmd in ("C", "c"):
            x1, y1, x2, y2, x, y = _num(), _num(), _num(), _num(), _num(), _num()
            if cmd == "c":
                x1 += cx
                y1 += cy
                x2 += cx
                y2 += cy
                x += cx
                y += cy
            for k in range(1, 9):
                t = k / 8.0
                mt = 1.0 - t
                px = mt**3 * cx + 3 * mt**2 * t * x1 + 3 * mt * t**2 * x2 + t**3 * x
                py = mt**3 * cy + 3 * mt**2 * t * y1 + 3 * mt * t**2 * y2 + t**3 * y
                pts.append((px, py))
            last_c2 = (x2, y2)
            last_q1 = None
            cx, cy = x, y
        elif cmd in ("S", "s"):
            x2, y2, x, y = _num(), _num(), _num(), _num()
            if cmd == "s":
                x2 += cx
                y2 += cy
                x += cx
                y += cy
            x1, y1 = (2 * cx - last_c2[0], 2 * cy - last_c2[1]) if last_c2 else (cx, cy)
            for k in range(1, 9):
                t = k / 8.0
                mt = 1.0 - t
                px = mt**3 * cx + 3 * mt**2 * t * x1 + 3 * mt * t**2 * x2 + t**3 * x
                py = mt**3 * cy + 3 * mt**2 * t * y1 + 3 * mt * t**2 * y2 + t**3 * y
                pts.append((px, py))
            last_c2 = (x2, y2)
            last_q1 = None
            cx, cy = x, y
        elif cmd in ("Q", "q"):
            x1, y1, x, y = _num(), _num(), _num(), _num()
            if cmd == "q":
                x1 += cx
                y1 += cy
                x += cx
                y += cy
            for k in range(1, 9):
                t = k / 8.0
                mt = 1.0 - t
                px = mt**2 * cx + 2 * mt * t * x1 + t**2 * x
                py = mt**2 * cy + 2 * mt * t * y1 + t**2 * y
                pts.append((px, py))
            last_q1 = (x1, y1)
            last_c2 = None
            cx, cy = x, y
        elif cmd in ("T", "t"):
            x, y = _num(), _num()
            if cmd == "t":
                x += cx
                y += cy
            x1, y1 = (2 * cx - last_q1[0], 2 * cy - last_q1[1]) if last_q1 else (cx, cy)
            for k in range(1, 9):
                t = k / 8.0
                mt = 1.0 - t
                px = mt**2 * cx + 2 * mt * t * x1 + t**2 * x
                py = mt**2 * cy + 2 * mt * t * y1 + t**2 * y
                pts.append((px, py))
            last_q1 = (x1, y1)
            last_c2 = None
            cx, cy = x, y
        elif cmd in ("A", "a"):
            rx, ry, _rot, _laf, _sf, x, y = _num(), _num(), _num(), _num(), _num(), _num(), _num()
            if cmd == "a":
                x += cx
                y += cy
            pts.append((cx, cy))
            pts.append((0.5 * (cx + x), 0.5 * (cy + y)))
            pts.append((x, y))
            cx, cy = x, y
            last_c2 = last_q1 = None
        else:
            break
    return pts


def compute_tight_svg_bbox(root: ET.Element) -> tuple[float, float, float, float] | None:
    """Compute tight geometry bbox (min_x, min_y, max_x, max_y) in SVG user coordinates."""
    pts: list[tuple[float, float]] = []
    for el in root.iter():
        tag = _strip_ns(el.tag)
        if tag == "path" and "d" in el.attrib:
            pts.extend(_sample_path_points(el.attrib["d"]))
        elif tag == "circle":
            cx = float(el.attrib.get("cx", "0"))
            cy = float(el.attrib.get("cy", "0"))
            r = float(el.attrib.get("r", "0"))
            pts.extend([(cx - r, cy - r), (cx + r, cy + r)])
        elif tag == "ellipse":
            cx = float(el.attrib.get("cx", "0"))
            cy = float(el.attrib.get("cy", "0"))
            rx = float(el.attrib.get("rx", "0"))
            ry = float(el.attrib.get("ry", "0"))
            pts.extend([(cx - rx, cy - ry), (cx + rx, cy + ry)])
        elif tag == "rect":
            x = float(el.attrib.get("x", "0"))
            y = float(el.attrib.get("y", "0"))
            w = float(el.attrib.get("width", "0"))
            h = float(el.attrib.get("height", "0"))
            pts.extend([(x, y), (x + w, y + h)])
        elif tag in ("polygon", "polyline") and "points" in el.attrib:
            nums = [float(v) for v in re.split(r"[\s,]+", el.attrib["points"].strip()) if v]
            for j in range(0, len(nums) - 1, 2):
                pts.append((nums[j], nums[j + 1]))

    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))


def _clone_clean_element(
    elem: ET.Element,
    prefix: str,
    target_stroke_pt: float | None,
    scale: float,
    color_overrides: dict[str, str] | None,
) -> ET.Element:
    """Deep-clone an SVG element tree, stripping namespaces, prefixing IDs, and locking stroke."""
    tag = _strip_ns(elem.tag)
    attrib: dict[str, str] = {}
    orig_id = elem.attrib.get("id", "")

    for k, v in elem.attrib.items():
        ck = _strip_ns(k)
        if ck == "id":
            attrib["id"] = f"{prefix}__{v}"
        else:
            if "url(#" in v:
                v = re.sub(r"url\(#([^)]+)\)", lambda m: f"url(#{prefix}__{m.group(1)})", v)
            if ck == "href" and v.startswith("#"):
                v = f"#{prefix}__{v[1:]}"
            attrib[ck] = v

    if color_overrides:
        for attr_name in ("fill", "stroke"):
            cur_val = attrib.get(attr_name)
            if not cur_val or cur_val == "none":
                continue
            applied = False
            for match_key, new_hex in color_overrides.items():
                if "." in match_key:
                    part_sub, target_attr = match_key.split(".", 1)
                    if target_attr == attr_name and part_sub in orig_id:
                        attrib[attr_name] = new_hex
                        applied = True
                        break
            if not applied:
                if cur_val in color_overrides:
                    attrib[attr_name] = color_overrides[cur_val]
                elif orig_id in color_overrides and attr_name == "fill":
                    attrib[attr_name] = color_overrides[orig_id]

    if target_stroke_pt is not None:
        stroke_val = attrib.get("stroke")
        if stroke_val and stroke_val.lower() != "none":
            attrib["stroke-width"] = f"{target_stroke_pt / scale:.3f}"
            attrib.setdefault("stroke-linejoin", "round")
            attrib.setdefault("stroke-linecap", "round")

    new_el = ET.Element(tag, attrib)
    new_el.text = elem.text
    new_el.tail = elem.tail
    for child in elem:
        new_el.append(
            _clone_clean_element(child, prefix, target_stroke_pt, scale, color_overrides)
        )
    return new_el


def _eval_bezier(pts: list[tuple[float, float]], t: float) -> tuple[float, float]:
    work = list(pts)
    while len(work) > 1:
        work = [
            (work[i][0] * (1.0 - t) + work[i + 1][0] * t, work[i][1] * (1.0 - t) + work[i + 1][1] * t)
            for i in range(len(work) - 1)
        ]
    return work[0]


def _sample_curve(pts: list[tuple[float, float]], n_samples: int = 200) -> list[tuple[float, float]]:
    if len(pts) < 2:
        raise ValueError("Curve requires at least 2 points")
    if len(pts) == 2:
        x0, y0 = pts[0]
        x1, y1 = pts[1]
        return [
            (x0 + (x1 - x0) * (i / (n_samples - 1)), y0 + (y1 - y0) * (i / (n_samples - 1)))
            for i in range(n_samples)
        ]
    return [_eval_bezier(pts, i / (n_samples - 1)) for i in range(n_samples)]


def _polyline_arc_lengths(pts: list[tuple[float, float]]) -> list[float]:
    s = [0.0]
    for i in range(1, len(pts)):
        s.append(s[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    return s


def _interp_along_polyline(
    pts: list[tuple[float, float]],
    arc_s: list[float],
    target_s: float,
) -> tuple[tuple[float, float], tuple[float, float]]:
    total = arc_s[-1]
    target_s = max(0.0, min(total, target_s))
    for i in range(1, len(pts)):
        if arc_s[i] >= target_s or i == len(pts) - 1:
            seg_len = arc_s[i] - arc_s[i - 1]
            u = (target_s - arc_s[i - 1]) / seg_len if seg_len > 1e-9 else 0.0
            x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u
            y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u
            dx = pts[i][0] - pts[i - 1][0]
            dy = pts[i][1] - pts[i - 1][1]
            norm = math.hypot(dx, dy) or 1.0
            return (x, y), (dx / norm, dy / norm)
    return pts[-1], (1.0, 0.0)


def _offset_curve(pts: list[tuple[float, float]], offset_fn) -> list[tuple[float, float]]:
    n = len(pts)
    out: list[tuple[float, float]] = []
    for i in range(n):
        p_prev = pts[max(0, i - 1)]
        p_next = pts[min(n - 1, i + 1)]
        dx = p_next[0] - p_prev[0]
        dy = p_next[1] - p_prev[1]
        norm = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / norm, dx / norm
        d = offset_fn(i / (n - 1))
        out.append((pts[i][0] + nx * d, pts[i][1] + ny * d))
    return out


class SvgCanvas:
    """Clean, Illustrator-safe layered SVG canvas."""

    def __init__(
        self,
        width: float = 600.0,
        height: float = 340.0,
        bg: str = "#FFFFFF",
        master_dir: str | Path | None = None,
    ) -> None:
        self.width = float(width)
        self.height = float(height)
        self.bg = bg
        self.master_dir = Path(master_dir) if master_dir is not None else None
        self._id_counter = 0
        self.root = ET.Element(
            "svg",
            {
                "xmlns": "http://www.w3.org/2000/svg",
                "version": "1.1",
                "width": f"{self.width:g}pt",
                "height": f"{self.height:g}pt",
                "viewBox": f"0 0 {self.width:g} {self.height:g}",
            },
        )
        self.layers: dict[str, ET.Element] = {}
        for lname in LAYER_NAMES:
            g = ET.SubElement(self.root, "g", {"id": lname})
            self.layers[lname] = g

        if bg:
            ET.SubElement(
                self.layers["layer_01_bg_stroma"],
                "rect",
                {
                    "id": "canvas_bg_rect",
                    "x": "0",
                    "y": "0",
                    "width": f"{self.width:g}",
                    "height": f"{self.height:g}",
                    "fill": bg,
                },
            )

    def _next_id(self, prefix: str) -> str:
        self._id_counter += 1
        return f"{prefix}_{self._id_counter:03d}"

    def _get_layer(self, layer: str) -> ET.Element:
        if layer not in self.layers:
            raise ValueError(f"Unknown layer '{layer}'. Must be one of {LAYER_NAMES}")
        return self.layers[layer]

    def _get_master_dir(self, master_dir: str | Path | None) -> Path:
        return _resolve_master_dir(master_dir if master_dir is not None else self.master_dir)

    def add_group(
        self,
        layer: str | ET.Element,
        group_id: str | None = None,
        attrib: dict[str, Any] | None = None,
    ) -> ET.Element:
        parent = self._get_layer(layer) if isinstance(layer, str) else layer
        attrs = {k: str(v) for k, v in (attrib or {}).items()}
        attrs["id"] = group_id or self._next_id("grp")
        return ET.SubElement(parent, "g", attrs)

    def add_raw_el(
        self,
        layer_or_group: str | ET.Element,
        tag: str,
        attrib: dict[str, Any],
        text: str | None = None,
    ) -> ET.Element:
        parent = (
            self._get_layer(layer_or_group)
            if isinstance(layer_or_group, str)
            else layer_or_group
        )
        attrs = {k: str(v) for k, v in attrib.items()}
        el = ET.SubElement(parent, tag, attrs)
        if text is not None:
            el.text = text
        return el

    def place_master_cell(
        self,
        cell_stem: str,
        cx: float,
        cy: float,
        target_w: float,
        rotate_deg: float = 0.0,
        flip_x: bool = False,
        flip_y: bool = False,
        anchor_y_frac: float = 0.5,
        scale_by: str = "tight_body",
        instance_id: str | None = None,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        master_dir: str | Path | None = None,
    ) -> ET.Element:
        """Load a master SVG cell, scale by tight body width (default) or viewBox, prefix IDs, and lock stroke."""
        mdir = self._get_master_dir(master_dir)
        svg_path = mdir / f"{cell_stem}.svg"
        if not svg_path.exists():
            raise FileNotFoundError(f"Master cell SVG not found: {svg_path}")

        tree = ET.parse(svg_path)
        src_root = tree.getroot()
        vb_str = src_root.attrib.get("viewBox")
        if vb_str:
            parts = [float(p) for p in re.split(r"[\s,]+", vb_str.strip()) if p]
            vx, vy, vw, vh = parts[0], parts[1], parts[2], parts[3]
        else:
            vx, vy = 0.0, 0.0
            vw = float(re.sub(r"[a-zA-Z]+", "", src_root.attrib.get("width", "100")))
            vh = float(re.sub(r"[a-zA-Z]+", "", src_root.attrib.get("height", "100")))

        tight = compute_tight_svg_bbox(src_root) or (vx, vy, vx + vw, vy + vh)
        tx0, ty0, tx1, ty1 = tight
        tight_w = max(1e-3, tx1 - tx0)
        tight_h = max(1e-3, ty1 - ty0)

        if scale_by == "tight_body":
            scale = float(target_w) / tight_w
            tx_center = -(tx0 + tight_w / 2.0)
            ty_anchor = -(ty0 + tight_h * anchor_y_frac)
        elif scale_by == "viewbox":
            scale = float(target_w) / vw
            tx_center = -(vx + vw / 2.0)
            ty_anchor = -(vy + vh * anchor_y_frac)
        else:
            raise ValueError(f"scale_by must be 'tight_body' or 'viewbox', got '{scale_by}'")

        eff_body_w = tight_w * scale
        sx = -scale if flip_x else scale
        sy = -scale if flip_y else scale
        inst_id = instance_id or self._next_id(cell_stem)

        transform = (
            f"translate({cx:.2f},{cy:.2f}) "
            f"rotate({rotate_deg:.2f}) "
            f"scale({sx:.5f},{sy:.5f}) "
            f"translate({tx_center:.2f},{ty_anchor:.2f})"
        )

        parent = self._get_layer(layer) if isinstance(layer, str) else layer
        wrapper = ET.SubElement(
            parent,
            "g",
            {
                "id": inst_id,
                "data-wb-kind": "cell",
                "data-stem": cell_stem,
                "data-cell": cell_stem,
                "data-scale": f"{scale:.5f}",
                "data-body-w": f"{eff_body_w:.2f}",
                "data-target-w": f"{float(target_w):.2f}",
                "data-stroke-pt": f"{float(target_stroke_pt):.2f}",
                "transform": transform,
            },
        )

        source_children: list[ET.Element] = []
        for child in src_root:
            if _strip_ns(child.tag) == "g" and child.attrib.get("id") == "cell_vector":
                source_children = list(child)
                break
        if not source_children:
            source_children = [
                c for c in src_root if _strip_ns(c.tag) not in ("defs", "metadata", "title", "desc")
            ]

        for child in source_children:
            wrapper.append(
                _clone_clean_element(child, inst_id, target_stroke_pt, scale, color_overrides)
            )
        return wrapper

    def place_organic_cluster(
        self,
        cell_stems: str | list[str],
        center: tuple[float, float],
        rx: float,
        ry: float,
        spacing: float,
        target_w: float,
        seed: int = 42,
        jitter_pt: float = 2.5,
        rotate_range: tuple[float, float] = (0.0, 360.0),
        allow_flip: bool = True,
        exclude_zones: list[tuple[float, float, float]] | None = None,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        prefix: str = "cluster",
        master_dir: str | Path | None = None,
    ) -> list[tuple[float, float]]:
        """Place an organic hex-packed cluster cycling deterministically across cell_stems."""
        mdir = self._get_master_dir(master_dir)
        stems = [cell_stems] if isinstance(cell_stems, str) else list(cell_stems)
        rng = random.Random(seed)
        cx0, cy0 = center
        row_h = spacing * 0.866
        placed: list[tuple[float, float]] = []
        excludes = exclude_zones or []

        n_rows = int(math.ceil(ry * 1.25 / row_h))
        n_cols = int(math.ceil(rx * 1.25 / spacing))
        idx = 0

        for r in range(-n_rows, n_rows + 1):
            y_base = cy0 + r * row_h
            x_shift = (spacing * 0.5) if (r % 2 != 0) else 0.0
            for c in range(-n_cols, n_cols + 1):
                x_base = cx0 + c * spacing + x_shift
                dx = x_base - cx0
                dy = y_base - cy0
                theta = math.atan2(dy, dx)
                wob = 1.0 + 0.11 * math.sin(3.0 * theta + seed) + 0.07 * math.cos(5.0 * theta - seed)
                norm_r = math.hypot(dx / max(rx, 1e-3), dy / max(ry, 1e-3))
                if norm_r > wob:
                    continue

                px = x_base + rng.uniform(-jitter_pt, jitter_pt)
                py = y_base + rng.uniform(-jitter_pt, jitter_pt)
                if any(math.hypot(px - ex, py - ey) < er for ex, ey, er in excludes):
                    continue

                stem = stems[idx % len(stems)] if len(stems) == 1 else rng.choice(stems)
                idx += 1
                self.place_master_cell(
                    stem,
                    cx=px,
                    cy=py,
                    target_w=target_w,
                    rotate_deg=rng.uniform(rotate_range[0], rotate_range[1]),
                    flip_x=rng.choice((False, True)) if allow_flip else False,
                    instance_id=f"{prefix}_{idx:02d}",
                    target_stroke_pt=target_stroke_pt,
                    color_overrides=color_overrides,
                    layer=layer,
                    master_dir=mdir,
                )
                placed.append((round(px, 2), round(py, 2)))

        return placed

    def place_dense_tumour_mass(
        self,
        cell_stems: str | list[str],
        center: tuple[float, float],
        rx: float,
        ry: float,
        target_w: float = 26.0,
        overlap_factor: float = 0.78,
        seed: int = 42,
        jitter_pt: float = 2.2,
        exclude_zones: list[tuple[float, float, float]] | None = None,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        prefix: str = "tumour_mass",
        master_dir: str | Path | None = None,
    ) -> list[tuple[float, float]]:
        """Pack 25-35+ tightly abutting/interlocking tumour cells into a dense solid tissue mass."""
        spacing = target_w * overlap_factor
        return self.place_organic_cluster(
            cell_stems=cell_stems,
            center=center,
            rx=rx,
            ry=ry,
            spacing=spacing,
            target_w=target_w,
            seed=seed,
            jitter_pt=jitter_pt,
            rotate_range=(0.0, 360.0),
            allow_flip=True,
            exclude_zones=exclude_zones,
            target_stroke_pt=target_stroke_pt,
            color_overrides=color_overrides,
            layer=layer,
            prefix=prefix,
            master_dir=master_dir,
        )

    def place_organic_ring(
        self,
        cell_stems: str | list[str],
        center: tuple[float, float],
        rx: float,
        ry: float,
        count: int,
        target_w: float,
        seed: int = 42,
        radial_jitter_pt: float = 2.4,
        angle_jitter_deg: float = 7.5,
        inner_scatter: int = 0,
        inner_r_frac: float = 0.62,
        exclude_center_r: float = 22.0,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        prefix: str = "ring",
        master_dir: str | Path | None = None,
    ) -> list[tuple[float, float]]:
        """Place cells around an organically wobbled ring plus optional inner scatter."""
        mdir = self._get_master_dir(master_dir)
        stems = [cell_stems] if isinstance(cell_stems, str) else list(cell_stems)
        rng = random.Random(seed)
        cx0, cy0 = center
        placed: list[tuple[float, float]] = []
        idx = 0

        for i in range(count):
            base_deg = (360.0 / max(1, count)) * i
            ang = math.radians(base_deg + rng.uniform(-angle_jitter_deg, angle_jitter_deg))
            wob = 1.0 + 0.08 * math.sin(3.0 * ang + seed) + 0.05 * math.cos(2.0 * ang - seed)
            dr = rng.uniform(-radial_jitter_pt, radial_jitter_pt)
            px = cx0 + (rx * wob + dr) * math.cos(ang)
            py = cy0 + (ry * wob + dr) * math.sin(ang)
            stem = stems[idx % len(stems)] if len(stems) == 1 else rng.choice(stems)
            idx += 1
            self.place_master_cell(
                stem,
                cx=px,
                cy=py,
                target_w=target_w,
                rotate_deg=rng.uniform(0.0, 360.0),
                flip_x=rng.choice((False, True)),
                instance_id=f"{prefix}_{idx:02d}",
                target_stroke_pt=target_stroke_pt,
                color_overrides=color_overrides,
                layer=layer,
                master_dir=mdir,
            )
            placed.append((round(px, 2), round(py, 2)))

        attempts = 0
        inner_done = 0
        while inner_done < inner_scatter and attempts < inner_scatter * 30:
            attempts += 1
            ang = rng.uniform(0.0, 2.0 * math.pi)
            frac = rng.uniform(0.35, inner_r_frac)
            px = cx0 + rx * frac * math.cos(ang)
            py = cy0 + ry * frac * math.sin(ang)
            if math.hypot(px - cx0, py - cy0) < exclude_center_r:
                continue
            if any(math.hypot(px - ox, py - oy) < target_w * 0.85 for ox, oy in placed):
                continue
            stem = stems[idx % len(stems)] if len(stems) == 1 else rng.choice(stems)
            idx += 1
            inner_done += 1
            self.place_master_cell(
                stem,
                cx=px,
                cy=py,
                target_w=target_w,
                rotate_deg=rng.uniform(0.0, 360.0),
                flip_x=rng.choice((False, True)),
                instance_id=f"{prefix}_{idx:02d}",
                target_stroke_pt=target_stroke_pt,
                color_overrides=color_overrides,
                layer=layer,
                master_dir=mdir,
            )
            placed.append((round(px, 2), round(py, 2)))

        return placed

    def place_dense_follicle(
        self,
        cell_stems: str | list[str],
        center: tuple[float, float],
        rx: float,
        ry: float,
        target_w: float = 11.5,
        outer_count: int = 15,
        inner_count: int = 9,
        exclude_center_r: float = 21.0,
        seed: int = 42,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        prefix: str = "follicle_b",
        master_dir: str | Path | None = None,
    ) -> list[tuple[float, float]]:
        """Pack ~20-26 B cells into a dense staggered 2-layer mantle collar around central FDC."""
        placed_outer = self.place_organic_ring(
            cell_stems=cell_stems,
            center=center,
            rx=rx,
            ry=ry,
            count=outer_count,
            target_w=target_w,
            seed=seed,
            radial_jitter_pt=1.8,
            angle_jitter_deg=5.0,
            inner_scatter=0,
            target_stroke_pt=target_stroke_pt,
            color_overrides=color_overrides,
            layer=layer,
            prefix=f"{prefix}_outer",
            master_dir=master_dir,
        )

        # Inner staggered mantle ring outside exclude_center_r
        mdir = self._get_master_dir(master_dir)
        stems = [cell_stems] if isinstance(cell_stems, str) else list(cell_stems)
        rng = random.Random(seed + 101)
        cx0, cy0 = center
        placed_inner: list[tuple[float, float]] = []
        idx = 0
        for i in range(inner_count):
            base_deg = (360.0 / max(1, inner_count)) * (i + 0.5)
            ang = math.radians(base_deg + rng.uniform(-6.0, 6.0))
            irx = max(exclude_center_r + 1.0, rx * 0.72 + rng.uniform(-1.5, 1.5))
            iry = max(exclude_center_r + 1.0, ry * 0.72 + rng.uniform(-1.5, 1.5))
            px = cx0 + irx * math.cos(ang)
            py = cy0 + iry * math.sin(ang)
            if math.hypot(px - cx0, py - cy0) < exclude_center_r:
                continue
            stem = stems[idx % len(stems)] if len(stems) == 1 else rng.choice(stems)
            idx += 1
            self.place_master_cell(
                stem,
                cx=px,
                cy=py,
                target_w=target_w,
                rotate_deg=rng.uniform(0.0, 360.0),
                flip_x=rng.choice((False, True)),
                instance_id=f"{prefix}_inner_{idx:02d}",
                target_stroke_pt=target_stroke_pt,
                color_overrides=color_overrides,
                layer=layer,
                master_dir=mdir,
            )
            placed_inner.append((round(px, 2), round(py, 2)))

        return placed_outer + placed_inner

    def place_dense_zone(
        self,
        cell_stems: str | list[str],
        center: tuple[float, float],
        rx: float,
        ry: float,
        count: int = 18,
        target_w: float = 11.5,
        exclude_zones: list[tuple[float, float, float]] | None = None,
        seed: int = 42,
        target_stroke_pt: float = 0.95,
        color_overrides: dict[str, str] | None = None,
        layer: str | ET.Element = "layer_05_cells",
        prefix: str = "t_zone",
        master_dir: str | Path | None = None,
    ) -> list[tuple[float, float]]:
        """Pack ~16-22 densely clustered T cells inside an elliptical zone avoiding exclusion circles."""
        mdir = self._get_master_dir(master_dir)
        stems = [cell_stems] if isinstance(cell_stems, str) else list(cell_stems)
        rng = random.Random(seed)
        cx0, cy0 = center
        excludes = exclude_zones or []
        placed: list[tuple[float, float]] = []
        min_dist = target_w * 0.92
        attempts = 0
        idx = 0

        while len(placed) < count and attempts < count * 60:
            attempts += 1
            ang = rng.uniform(0.0, 2.0 * math.pi)
            rad = math.sqrt(rng.uniform(0.0, 1.0))
            px = cx0 + rx * rad * math.cos(ang)
            py = cy0 + ry * rad * math.sin(ang)
            if any(math.hypot(px - ex, py - ey) < er for ex, ey, er in excludes):
                continue
            if any(math.hypot(px - ox, py - oy) < min_dist for ox, oy in placed):
                continue
            stem = stems[idx % len(stems)] if len(stems) == 1 else rng.choice(stems)
            idx += 1
            self.place_master_cell(
                stem,
                cx=px,
                cy=py,
                target_w=target_w,
                rotate_deg=rng.uniform(0.0, 360.0),
                flip_x=rng.choice((False, True)),
                instance_id=f"{prefix}_{idx:02d}",
                target_stroke_pt=target_stroke_pt,
                color_overrides=color_overrides,
                layer=layer,
                master_dir=mdir,
            )
            placed.append((round(px, 2), round(py, 2)))

        return placed

    def draw_natrev_y_vessel(
        self,
        main_pts: list[tuple[float, float]],
        hev_pts: list[tuple[float, float]],
        main_half_w: float = 14.5,
        hev_half_w: float = 10.5,
        wall_thickness: float = 2.6,
        main_top_gaps: list[tuple[float, float]] | None = None,
        hev_top_gaps: list[tuple[float, float]] | None = None,
        hev_transition_t: float = 0.24,
        endo_w: float = 19.0,
        hev_w: float = 9.0,
        wall_fill: str = "#F4D6D4",
        lumen_fill: str = "#FDF5F5",
        wall_stroke: str = "#C48E8C",
        endo_fill: str = "#FBF4EB",
        endo_nuc_fill: str = "#E5B4BC",
        hev_fill: str = "#DF9EA8",
        hev_nuc_fill: str = "#B57582",
        hev_stroke: str = "#A36875",
        target_stroke_pt: float = 0.95,
        layer: str | ET.Element = "layer_02_vessel_hev",
        vessel_id: str = "natrev_vessel",
        master_dir: str | Path | None = None,
    ) -> dict[str, list[dict[str, float]]]:
        """Draw a clean flat Nat Rev Immunol Y-vessel with real master endothelial/HEV cells."""
        mdir = self._get_master_dir(master_dir)
        vg = self.add_group(layer, vessel_id)
        main_gaps = main_top_gaps or []
        hev_gaps = hev_top_gaps or []

        main_samples = _sample_curve(main_pts, 180)
        main_arc = _polyline_arc_lengths(main_samples)
        main_total = main_arc[-1]

        hev_samples = _sample_curve(hev_pts, 140)
        hev_arc = _polyline_arc_lengths(hev_samples)
        hev_total = hev_arc[-1]

        def _main_taper(u: float) -> float:
            if u > 0.92:
                k = (u - 0.92) / 0.08
                return max(0.0, math.sqrt(max(0.0, 1.0 - k * k)))
            return 1.0

        def _hev_taper(u: float) -> float:
            if u > 0.90:
                k = (u - 0.90) / 0.10
                return max(0.0, math.sqrt(max(0.0, 1.0 - k * k)))
            return 1.0

        x_entry, y_entry = main_samples[0]
        stub_len = 24.0
        stub_hw = main_half_w * 0.76
        outer_hw = main_half_w + wall_thickness

        main_top_outer = _offset_curve(main_samples, lambda u: -outer_hw * _main_taper(u))
        main_bot_outer = _offset_curve(main_samples, lambda u: outer_hw * _main_taper(u))
        sx_mid = x_entry - stub_len * 0.48
        main_outer_d = (
            f"M {x_entry - stub_len:.2f},{y_entry - stub_hw:.2f} "
            f"L {sx_mid:.2f},{y_entry - stub_hw:.2f} "
            f"C {sx_mid + 6.0:.2f},{y_entry - stub_hw:.2f} {x_entry - 6.0:.2f},{main_top_outer[0][1]:.2f} {main_top_outer[0][0]:.2f},{main_top_outer[0][1]:.2f} "
            + " ".join(f"L {px:.2f},{py:.2f}" for px, py in main_top_outer[1:])
            + " "
            + " ".join(f"L {px:.2f},{py:.2f}" for px, py in reversed(main_bot_outer))
            + f" C {x_entry - 6.0:.2f},{main_bot_outer[0][1]:.2f} {sx_mid + 6.0:.2f},{y_entry + stub_hw:.2f} {sx_mid:.2f},{y_entry + stub_hw:.2f} "
            f"L {x_entry - stub_len:.2f},{y_entry + stub_hw:.2f} "
            f"Q {x_entry - stub_len - 3.5:.2f},{y_entry:.2f} {x_entry - stub_len:.2f},{y_entry - stub_hw:.2f} Z"
        )
        self.add_raw_el(
            vg,
            "path",
            {
                "id": f"{vessel_id}_main_outer_wall",
                "d": main_outer_d,
                "fill": wall_fill,
                "stroke": wall_stroke,
                "stroke-width": f"{target_stroke_pt:.2f}",
                "stroke-linejoin": "round",
            },
        )

        hev_outer_hw = hev_half_w + wall_thickness
        hev_top_outer = _offset_curve(hev_samples, lambda u: -hev_outer_hw * _hev_taper(u))
        hev_bot_outer = _offset_curve(hev_samples, lambda u: hev_outer_hw * _hev_taper(u))
        hev_outer_pts = hev_top_outer + list(reversed(hev_bot_outer))
        hev_outer_d = "M " + " L ".join(f"{px:.2f},{py:.2f}" for px, py in hev_outer_pts) + " Z"
        self.add_raw_el(
            vg,
            "path",
            {
                "id": f"{vessel_id}_hev_outer_wall",
                "d": hev_outer_d,
                "fill": wall_fill,
                "stroke": wall_stroke,
                "stroke-width": f"{target_stroke_pt:.2f}",
                "stroke-linejoin": "round",
            },
        )

        main_top_lumen = _offset_curve(main_samples, lambda u: -main_half_w * _main_taper(u))
        main_bot_lumen = _offset_curve(main_samples, lambda u: main_half_w * _main_taper(u))
        main_lumen_pts = main_top_lumen + list(reversed(main_bot_lumen))
        main_lumen_d = (
            f"M {main_top_lumen[0][0]:.2f},{main_top_lumen[0][1]:.2f} "
            + " L ".join(f"{px:.2f},{py:.2f}" for px, py in main_lumen_pts[1:])
            + f" Q {x_entry + 7.5:.2f},{y_entry:.2f} {main_top_lumen[0][0]:.2f},{main_top_lumen[0][1]:.2f} Z"
        )
        self.add_raw_el(
            vg,
            "path",
            {
                "id": f"{vessel_id}_main_lumen",
                "d": main_lumen_d,
                "fill": lumen_fill,
                "stroke": "none",
            },
        )

        hev_top_lumen = _offset_curve(hev_samples, lambda u: -hev_half_w * _hev_taper(u))
        hev_bot_lumen = _offset_curve(hev_samples, lambda u: hev_half_w * _hev_taper(u))
        hev_lumen_pts = hev_top_lumen + list(reversed(hev_bot_lumen))
        hev_lumen_d = "M " + " L ".join(f"{px:.2f},{py:.2f}" for px, py in hev_lumen_pts) + " Z"
        self.add_raw_el(
            vg,
            "path",
            {
                "id": f"{vessel_id}_hev_lumen",
                "d": hev_lumen_d,
                "fill": lumen_fill,
                "stroke": "none",
            },
        )

        self.add_raw_el(
            vg,
            "ellipse",
            {
                "id": f"{vessel_id}_left_mouth",
                "cx": f"{x_entry - stub_len:.2f}",
                "cy": f"{y_entry:.2f}",
                "rx": "2.4",
                "ry": f"{max(4.0, stub_hw - 1.6):.2f}",
                "fill": lumen_fill,
                "stroke": wall_stroke,
                "stroke-width": f"{target_stroke_pt * 0.85:.2f}",
            },
        )
        self.add_raw_el(
            vg,
            "path",
            {
                "id": f"{vessel_id}_cutaway_s_curve",
                "d": (
                    f"M {main_top_lumen[0][0]:.2f},{main_top_lumen[0][1]:.2f} "
                    f"C {x_entry + 8.5:.2f},{y_entry - main_half_w * 0.35:.2f} "
                    f"{x_entry - 5.5:.2f},{y_entry + main_half_w * 0.35:.2f} "
                    f"{main_bot_lumen[0][0]:.2f},{main_bot_lumen[0][1]:.2f}"
                ),
                "fill": "none",
                "stroke": wall_stroke,
                "stroke-width": f"{target_stroke_pt * 0.90:.2f}",
                "stroke-linecap": "round",
            },
        )

        fork_origin = hev_samples[0]
        fork_clear_r = hev_half_w + 6.5

        def _in_ranges(u: float, ranges: list[tuple[float, float]]) -> bool:
            return any(a <= u <= b for a, b in ranges)

        inner_sw = f"{target_stroke_pt * 0.72:.2f}"
        bot_line_pts = [p for idx, p in enumerate(main_bot_lumen) if idx / (len(main_bot_lumen) - 1) <= 0.94]
        if len(bot_line_pts) >= 2:
            self.add_raw_el(
                vg,
                "path",
                {
                    "id": f"{vessel_id}_main_bot_inner_edge",
                    "d": "M " + " L ".join(f"{px:.2f},{py:.2f}" for px, py in bot_line_pts),
                    "fill": "none",
                    "stroke": wall_stroke,
                    "stroke-width": inner_sw,
                },
            )

        seg_pts: list[tuple[float, float]] = []
        seg_idx = 0
        for idx, pt in enumerate(main_top_lumen):
            u = idx / (len(main_top_lumen) - 1)
            in_fork = math.hypot(pt[0] - fork_origin[0], pt[1] - fork_origin[1]) < fork_clear_r
            if u > 0.94 or in_fork or _in_ranges(u, main_gaps):
                if len(seg_pts) >= 2:
                    seg_idx += 1
                    self.add_raw_el(
                        vg,
                        "path",
                        {
                            "id": f"{vessel_id}_main_top_inner_edge_{seg_idx}",
                            "d": "M " + " L ".join(f"{px:.2f},{py:.2f}" for px, py in seg_pts),
                            "fill": "none",
                            "stroke": wall_stroke,
                            "stroke-width": inner_sw,
                        },
                    )
                seg_pts = []
            else:
                seg_pts.append(pt)
        if len(seg_pts) >= 2:
            seg_idx += 1
            self.add_raw_el(
                vg,
                "path",
                {
                    "id": f"{vessel_id}_main_top_inner_edge_{seg_idx}",
                    "d": "M " + " L ".join(f"{px:.2f},{py:.2f}" for px, py in seg_pts),
                    "fill": "none",
                    "stroke": wall_stroke,
                    "stroke-width": inner_sw,
                },
            )

        endo_overrides = {
            "part_01_cytoplasm.fill": endo_fill,
            "part_02_nucleus.fill": endo_nuc_fill,
            "stroke": wall_stroke,
        }
        hev_overrides = {
            "part_01_cytoplasm.fill": hev_fill,
            "part_02_nucleus.fill": hev_nuc_fill,
            "stroke": hev_stroke,
        }

        endo_step = endo_w * 0.92
        endo_idx = 0
        s_pos = 18.0
        while s_pos <= main_total * 0.90:
            u = s_pos / main_total
            (cx, cy), (tx, ty) = _interp_along_polyline(main_samples, main_arc, s_pos)
            ang = math.degrees(math.atan2(ty, tx))
            nx_r, ny_r = -ty, tx

            endo_idx += 1
            self.place_master_cell(
                "09_endothelial",
                cx=cx + nx_r * (main_half_w - 0.4),
                cy=cy + ny_r * (main_half_w - 0.4),
                target_w=endo_w,
                rotate_deg=ang,
                flip_y=False,
                anchor_y_frac=0.797,
                scale_by="viewbox",
                instance_id=f"{vessel_id}_endo_bot_{endo_idx:02d}",
                target_stroke_pt=target_stroke_pt,
                color_overrides=endo_overrides,
                layer=vg,
                master_dir=mdir,
            )

            ux = cx - nx_r * (main_half_w - 0.4)
            uy = cy - ny_r * (main_half_w - 0.4)
            near_fork = math.hypot(ux - fork_origin[0], uy - fork_origin[1]) < (hev_half_w + endo_w * 0.45)
            if not near_fork and not _in_ranges(u, main_gaps):
                endo_idx += 1
                self.place_master_cell(
                    "09_endothelial",
                    cx=ux,
                    cy=uy,
                    target_w=endo_w,
                    rotate_deg=ang,
                    flip_y=True,
                    anchor_y_frac=0.797,
                    scale_by="viewbox",
                    instance_id=f"{vessel_id}_endo_top_{endo_idx:02d}",
                    target_stroke_pt=target_stroke_pt,
                    color_overrides=endo_overrides,
                    layer=vg,
                    master_dir=mdir,
                )
            s_pos += endo_step

        hev_idx = 0
        s_hev = main_half_w + wall_thickness + (endo_w * 0.72) * 0.52 + 2.0
        while s_hev <= hev_total * 0.89:
            u = s_hev / hev_total
            (cx, cy), (tx, ty) = _interp_along_polyline(hev_samples, hev_arc, s_hev)
            ang = math.degrees(math.atan2(ty, tx))
            nx_r, ny_r = -ty, tx

            if u < hev_transition_t:
                cell_w = endo_w * 0.72
                step_advance = cell_w * 0.94
                if not _in_ranges(u, hev_gaps):
                    hev_idx += 1
                    self.place_master_cell(
                        "09_endothelial",
                        cx=cx - nx_r * (hev_half_w - 0.4),
                        cy=cy - ny_r * (hev_half_w - 0.4),
                        target_w=cell_w,
                        rotate_deg=ang,
                        flip_y=True,
                        anchor_y_frac=0.797,
                        scale_by="viewbox",
                        instance_id=f"{vessel_id}_hev_flat_L_{hev_idx:02d}",
                        target_stroke_pt=target_stroke_pt,
                        color_overrides=endo_overrides,
                        layer=vg,
                        master_dir=mdir,
                    )
                hev_idx += 1
                self.place_master_cell(
                    "09_endothelial",
                    cx=cx + nx_r * (hev_half_w - 0.4),
                    cy=cy + ny_r * (hev_half_w - 0.4),
                    target_w=cell_w,
                    rotate_deg=ang,
                    flip_y=False,
                    anchor_y_frac=0.797,
                    scale_by="viewbox",
                    instance_id=f"{vessel_id}_hev_flat_R_{hev_idx:02d}",
                    target_stroke_pt=target_stroke_pt,
                    color_overrides=endo_overrides,
                    layer=vg,
                    master_dir=mdir,
                )
                s_hev += step_advance
            else:
                step_advance = hev_w * 0.86
                wall_offset = hev_half_w - hev_w * 0.30
                if not _in_ranges(u, hev_gaps):
                    hev_idx += 1
                    self.place_master_cell(
                        "09_hev_endothelial",
                        cx=cx - nx_r * wall_offset,
                        cy=cy - ny_r * wall_offset,
                        target_w=hev_w,
                        rotate_deg=ang,
                        flip_y=True,
                        anchor_y_frac=0.5,
                        scale_by="viewbox",
                        instance_id=f"{vessel_id}_hev_cob_L_{hev_idx:02d}",
                        target_stroke_pt=target_stroke_pt,
                        color_overrides=hev_overrides,
                        layer=vg,
                        master_dir=mdir,
                    )
                hev_idx += 1
                self.place_master_cell(
                    "09_hev_endothelial",
                    cx=cx + nx_r * wall_offset,
                    cy=cy + ny_r * wall_offset,
                    target_w=hev_w,
                    rotate_deg=ang,
                    flip_y=False,
                    anchor_y_frac=0.5,
                    scale_by="viewbox",
                    instance_id=f"{vessel_id}_hev_cob_R_{hev_idx:02d}",
                    target_stroke_pt=target_stroke_pt,
                    color_overrides=hev_overrides,
                    layer=vg,
                    master_dir=mdir,
                )
                s_hev += step_advance

        gap_anchors: dict[str, list[dict[str, float]]] = {"main_top_gaps": [], "hev_top_gaps": []}
        for t0, t1 in main_gaps:
            u_mid = 0.5 * (t0 + t1)
            (cx, cy), (tx, ty) = _interp_along_polyline(main_samples, main_arc, u_mid * main_total)
            onx, ony = ty, -tx
            gx = cx + onx * (main_half_w + wall_thickness * 0.4)
            gy = cy + ony * (main_half_w + wall_thickness * 0.4)
            rot = math.degrees(math.atan2(ony, onx)) + 90.0
            gap_anchors["main_top_gaps"].append({"cx": round(gx, 2), "cy": round(gy, 2), "rotate_deg": round(rot, 2)})

        for t0, t1 in hev_gaps:
            u_mid = 0.5 * (t0 + t1)
            (cx, cy), (tx, ty) = _interp_along_polyline(hev_samples, hev_arc, u_mid * hev_total)
            onx, ony = ty, -tx
            gx = cx + onx * (hev_half_w + wall_thickness * 0.4)
            gy = cy + ony * (hev_half_w + wall_thickness * 0.4)
            rot = math.degrees(math.atan2(ony, onx)) + 90.0
            gap_anchors["hev_top_gaps"].append({"cx": round(gx, 2), "cy": round(gy, 2), "rotate_deg": round(rot, 2)})

        return gap_anchors

    def draw_embryo_icon(
        self,
        cx: float,
        cy: float,
        height: float = 58.0,
        fill: str = "#F7E3D7",
        stroke: str = "#C49B85",
        accent: str = "#D9A994",
        stroke_width: float = 0.95,
        layer: str | ET.Element = "layer_03_anatomy_icons",
        icon_id: str = "embryo_icon",
    ) -> ET.Element:
        """DEPRECATED / GATE-0-ONLY: Requires explicit user approval; prefer vectorised master SVG."""
        s = height / 64.0
        grp = self.add_group(
            layer,
            icon_id,
            {"transform": f"translate({cx:.2f},{cy:.2f}) scale({s:.4f})"},
        )
        body_d = (
            "M -1,-28 "
            "C 12,-28 19,-18 17,-7 "
            "C 16,-3 12,-1 10,1 "
            "C 15,3 17,9 13,13 "
            "C 10,16 6,15 5,18 "
            "C 9,20 11,25 7,28 "
            "C 2,31 -6,29 -12,23 "
            "C -19,15 -21,2 -19,-10 "
            "C -17,-22 -10,-28 -1,-28 Z"
        )
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{icon_id}_body",
                "d": body_d,
                "fill": fill,
                "stroke": stroke,
                "stroke-width": f"{stroke_width / s:.3f}",
                "stroke-linejoin": "round",
            },
        )
        self.add_raw_el(
            grp,
            "circle",
            {"id": f"{icon_id}_eye", "cx": "9.5", "cy": "-14.5", "r": "1.9", "fill": stroke},
        )
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{icon_id}_limb_fold",
                "d": "M 3,2 C 9,2 12,7 8,11 C 5,13 2,11 1,8",
                "fill": "none",
                "stroke": stroke,
                "stroke-width": f"{(stroke_width * 0.85) / s:.3f}",
                "stroke-linecap": "round",
            },
        )
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{icon_id}_dorsal_arc",
                "d": "M -13,-8 C -15,1 -14,11 -8,19",
                "fill": "none",
                "stroke": accent,
                "stroke-width": f"{(stroke_width * 0.85) / s:.3f}",
                "stroke-linecap": "round",
            },
        )
        return grp

    def draw_bone_marrow_icon(
        self,
        cx: float,
        cy: float,
        height: float = 128.0,
        bone_fill: str = "#FBF5EA",
        bone_stroke: str = "#B8A88E",
        marrow_fill: str = "#E6A492",
        marrow_stroke: str = "#C48E8C",
        stroke_width: float = 0.95,
        layer: str | ET.Element = "layer_03_anatomy_icons",
        icon_id: str = "bone_marrow_icon",
    ) -> ET.Element:
        """DEPRECATED / GATE-0-ONLY: Requires explicit user approval; prefer vectorised master SVG."""
        s = height / 132.0
        grp = self.add_group(
            layer,
            icon_id,
            {"transform": f"translate({cx:.2f},{cy:.2f}) scale({s:.4f})"},
        )
        outer_d = (
            "M -8,-40 "
            "C -18,-44 -20,-57 -11,-63 "
            "C -5,-66 -2,-61 0,-61 "
            "C 2,-61 5,-66 11,-63 "
            "C 20,-57 18,-44 8,-40 "
            "L 7,40 "
            "C 18,44 20,57 11,63 "
            "C 5,66 2,61 0,61 "
            "C -2,61 -5,66 -11,63 "
            "C -20,57 -18,44 -8,40 Z"
        )
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{icon_id}_cortex",
                "d": outer_d,
                "fill": bone_fill,
                "stroke": bone_stroke,
                "stroke-width": f"{stroke_width / s:.3f}",
                "stroke-linejoin": "round",
            },
        )
        marrow_d = (
            "M -3.8,-36 "
            "C -3.8,-41 3.8,-41 3.8,-36 "
            "L 3.8,36 "
            "C 3.8,41 -3.8,41 -3.8,36 Z"
        )
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{icon_id}_marrow",
                "d": marrow_d,
                "fill": marrow_fill,
                "stroke": marrow_stroke,
                "stroke-width": f"{(stroke_width * 0.85) / s:.3f}",
            },
        )
        return grp

    def add_brake_gate(
        self,
        layer: str | ET.Element,
        cx: float,
        cy: float,
        angle_deg: float = 0.0,
        height: float = 12.0,
        cap_w: float = 6.0,
        color: str = "#D49A52",
        stroke_width: float = 1.4,
        gate_id: str | None = None,
    ) -> ET.Element:
        """Draw a pathway inhibition brake gate (vertical bar + top/bottom caps) per FIG_RULES §4."""
        gid = gate_id or self._next_id("brake_gate")
        grp = self.add_group(
            layer,
            gid,
            {"transform": f"translate({cx:.2f},{cy:.2f}) rotate({angle_deg:.2f})"},
        )
        hh = height / 2.0
        hc = cap_w / 2.0
        d = f"M 0,{-hh:.2f} L 0,{hh:.2f} M {-hc:.2f},{-hh:.2f} L {hc:.2f},{-hh:.2f} M {-hc:.2f},{hh:.2f} L {hc:.2f},{hh:.2f}"
        self.add_raw_el(
            grp,
            "path",
            {
                "id": f"{gid}_bar",
                "d": d,
                "fill": "none",
                "stroke": color,
                "stroke-width": f"{stroke_width:.2f}",
                "stroke-linecap": "round",
            },
        )
        return grp

    def add_arrow(
        self,
        layer: str | ET.Element,
        points: list[tuple[float, float]],
        color: str = "#52606D",
        stroke_width: float = 1.0,
        dashed: bool = False,
        dash_array: str = "3.5,2.5",
        head_style: str = "notched",
        head_len: float = 5.8,
        head_half_w: float = 2.4,
        notch_depth: float = 1.4,
        bend_pt: float = 0.0,
        arrow_id: str | None = None,
        evidence: str = "",
    ) -> ET.Element:
        """Draw a sleek editorial arrow (notched chevron default) with optional bend_pt on 2-point curves."""
        if len(points) < 2:
            raise ValueError("Arrow requires at least 2 points")

        pts = list(points)
        if len(pts) == 2 and abs(bend_pt) > 1e-6:
            dx0 = pts[1][0] - pts[0][0]
            dy0 = pts[1][1] - pts[0][1]
            ln0 = math.hypot(dx0, dy0) or 1.0
            px0, py0 = -dy0 / ln0, dx0 / ln0
            mx = 0.5 * (pts[0][0] + pts[1][0]) + px0 * bend_pt
            my = 0.5 * (pts[0][1] + pts[1][1]) + py0 * bend_pt
            pts = [pts[0], (mx, my), pts[1]]

        aid = arrow_id or self._next_id("arrow")
        grp = self.add_group(layer, aid)
        grp.set("data-wb-kind", "arrow")
        if evidence:
            grp.set("data-evidence", str(evidence))

        p_prev = pts[-2]
        p_end = pts[-1]
        dx = p_end[0] - p_prev[0]
        dy = p_end[1] - p_prev[1]
        seg_len = math.hypot(dx, dy) or 1.0
        ux, uy = dx / seg_len, dy / seg_len

        retract = (head_len - notch_depth + 0.3) if head_style == "notched" else (head_len * 0.72)
        shaft_end_x = p_end[0] - ux * retract
        shaft_end_y = p_end[1] - uy * retract

        if len(pts) == 2:
            d = f"M {pts[0][0]:.2f},{pts[0][1]:.2f} L {shaft_end_x:.2f},{shaft_end_y:.2f}"
        elif len(pts) == 3:
            d = (
                f"M {pts[0][0]:.2f},{pts[0][1]:.2f} "
                f"Q {pts[1][0]:.2f},{pts[1][1]:.2f} {shaft_end_x:.2f},{shaft_end_y:.2f}"
            )
        elif len(pts) == 4:
            d = (
                f"M {pts[0][0]:.2f},{pts[0][1]:.2f} "
                f"C {pts[1][0]:.2f},{pts[1][1]:.2f} "
                f"{pts[2][0]:.2f},{pts[2][1]:.2f} "
                f"{shaft_end_x:.2f},{shaft_end_y:.2f}"
            )
        else:
            segs = [f"M {pts[0][0]:.2f},{pts[0][1]:.2f}"]
            for pt in pts[1:-1]:
                segs.append(f"L {pt[0]:.2f},{pt[1]:.2f}")
            segs.append(f"L {shaft_end_x:.2f},{shaft_end_y:.2f}")
            d = " ".join(segs)

        path_attrib: dict[str, str] = {
            "id": f"{aid}_shaft",
            "d": d,
            "fill": "none",
            "stroke": color,
            "stroke-width": f"{stroke_width:.2f}",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
        }
        if dashed:
            path_attrib["stroke-dasharray"] = dash_array
        ET.SubElement(grp, "path", path_attrib)

        bx = p_end[0] - ux * head_len
        by = p_end[1] - uy * head_len
        px_perp, py_perp = -uy, ux
        w1x = bx + px_perp * head_half_w
        w1y = by + py_perp * head_half_w
        w2x = bx - px_perp * head_half_w
        w2y = by - py_perp * head_half_w

        if head_style == "notched":
            nx = p_end[0] - ux * (head_len - notch_depth)
            ny = p_end[1] - uy * (head_len - notch_depth)
            poly_pts = f"{p_end[0]:.2f},{p_end[1]:.2f} {w1x:.2f},{w1y:.2f} {nx:.2f},{ny:.2f} {w2x:.2f},{w2y:.2f}"
        else:
            poly_pts = f"{p_end[0]:.2f},{p_end[1]:.2f} {w1x:.2f},{w1y:.2f} {w2x:.2f},{w2y:.2f}"

        ET.SubElement(
            grp,
            "polygon",
            {"id": f"{aid}_head", "points": poly_pts, "fill": color},
        )
        return grp

    def add_curved_arrow(
        self,
        layer: str | ET.Element,
        p0: tuple[float, float],
        p1: tuple[float, float],
        p2: tuple[float, float],
        **kwargs: Any,
    ) -> ET.Element:
        return self.add_arrow(layer, [p0, p1, p2], **kwargs)

    def add_label(
        self,
        layer: str | ET.Element,
        x: float,
        y: float,
        lines: list[Any],
        font_size: float | None = None,
        fill: str | None = None,
        weight: str | None = None,
        italic: bool = False,
        anchor: str = "middle",
        line_height: float = 1.22,
        font_family: str = DEFAULT_FONT_FAMILY,
        preset: str | None = None,
        label_id: str | None = None,
    ) -> ET.Element:
        """Add sans-serif typography with 4-tier presets and mixed italic/bold spans."""
        p_cfg = TYPOGRAPHY_PRESETS.get(preset or "", {})
        eff_fs = float(font_size if font_size is not None else p_cfg.get("font_size", 6.5))
        eff_fill = str(fill if fill is not None else p_cfg.get("fill", "#3B4754"))
        eff_weight = str(weight if weight is not None else p_cfg.get("weight", "normal"))

        lid = label_id or self._next_id("label")
        parent = self._get_layer(layer) if isinstance(layer, str) else layer
        text_el = ET.SubElement(
            parent,
            "text",
            {
                "id": lid,
                "data-wb-kind": "label",
                "x": f"{x:.2f}",
                "y": f"{y:.2f}",
                "font-family": font_family,
                "font-size": f"{eff_fs:.2f}",
                "fill": eff_fill,
                "font-weight": eff_weight,
                "font-style": "italic" if italic else "normal",
                "text-anchor": anchor,
            },
        )

        dy_step = eff_fs * line_height
        for idx, line in enumerate(lines):
            line_attrs: dict[str, str] = {"x": f"{x:.2f}"}
            if idx > 0:
                line_attrs["dy"] = f"{dy_step:.2f}"

            if isinstance(line, str):
                sp = ET.SubElement(text_el, "tspan", line_attrs)
                sp.text = line
            elif isinstance(line, tuple):
                txt, sp_italic, sp_bold = line
                if sp_italic:
                    line_attrs["font-style"] = "italic"
                if sp_bold:
                    line_attrs["font-weight"] = "bold"
                sp = ET.SubElement(text_el, "tspan", line_attrs)
                sp.text = txt
            elif isinstance(line, list):
                for seg_idx, seg in enumerate(line):
                    seg_attrs = dict(line_attrs) if seg_idx == 0 else {}
                    if isinstance(seg, str):
                        sp = ET.SubElement(text_el, "tspan", seg_attrs)
                        sp.text = seg
                    else:
                        txt, sp_italic, sp_bold = seg
                        if sp_italic:
                            seg_attrs["font-style"] = "italic"
                        if sp_bold:
                            seg_attrs["font-weight"] = "bold"
                        sp = ET.SubElement(text_el, "tspan", seg_attrs)
                        sp.text = txt
        return text_el

    def save(self, out_path: str | Path) -> Path:
        """Write clean UTF-8 SVG without DOCTYPE or clipPath."""
        p = Path(out_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        ET.indent(self.root, space="  ")
        xml_bytes = ET.tostring(self.root, encoding="utf-8", xml_declaration=True)
        p.write_bytes(xml_bytes)
        return p


_CORE_OVERRIDE_KEYS = frozenset(
    {
        "cells",
        "added_cells",
        "deleted_cells",
        "labels",
        "custom_labels",
        "annotations",
    }
)
_META_OVERRIDE_KEYS = frozenset(
    {
        "version",
        "schema",
        "fig_id",
        "saved_at",
        "source",
        "_meta",
        "meta",
    }
)


def apply_overrides_core(
    cfg: dict[str, Any],
    ov: dict[str, Any] | None,
) -> tuple[dict[str, Any], list[str]]:
    """Apply the universal BioFig Studio Overrides core subset onto a figure layout_config.

    Handles the portable subset shared across all figures (Panel A/B/C/D, Fig 2-4):
      - deleted_cells: list of cell IDs to drop from cfg["cells"] and cfg["added_cells"]
      - cells: dict[cell_id, patch] updating cx, cy, target_w, rotate_deg, flip_x, flip_y,
               layer, stem (and relative dx/dy/scale/drot if absolute fields are absent)
      - added_cells: list of new cell entries added from the Studio master cell drawer
      - labels: dict[label_id, patch] updating x, y, anchor, lines, font_size, fill,
                bold, italic, deleted
      - custom_labels: list of new user-created label dicts
      - annotations: list of annotation pin dicts (preserving persistent uid)

    Returns:
      (merged_cfg, unhandled_keys) where unhandled_keys is a sorted list of any
      non-empty figure-specific top-level keys in ov (e.g. vessel, capillary_trees,
      tumour_nest, washes, arrows) that the caller's build script may process separately.
    """
    merged: dict[str, Any] = copy.deepcopy(cfg) if isinstance(cfg, dict) else {}
    if not isinstance(ov, dict) or not ov:
        return merged, []

    # 1. deleted_cells
    del_set: set[str] = {str(x) for x in (merged.get("deleted_cells") or []) if x}
    if isinstance(ov.get("deleted_cells"), list):
        del_set.update(str(x) for x in ov["deleted_cells"] if x)
        merged["deleted_cells"] = sorted(del_set)

    # 2. cells
    ov_cells = ov.get("cells")
    if isinstance(ov_cells, dict):
        cfg_cells = merged.get("cells")
        if isinstance(cfg_cells, list):
            kept: list[Any] = []
            for item in cfg_cells:
                if not isinstance(item, dict):
                    kept.append(item)
                    continue
                cid = str(item.get("id") or "")
                if cid and cid in del_set:
                    continue
                patch = ov_cells.get(cid)
                if isinstance(patch, dict):
                    _merge_cell_patch(item, patch)
                kept.append(item)
            merged["cells"] = kept
        elif isinstance(cfg_cells, dict):
            for cid in list(cfg_cells.keys()):
                if str(cid) in del_set:
                    del cfg_cells[cid]
            for cid, patch in ov_cells.items():
                if str(cid) in del_set or not isinstance(patch, dict):
                    continue
                if isinstance(cfg_cells.get(cid), dict):
                    _merge_cell_patch(cfg_cells[cid], patch)
                else:
                    cfg_cells[cid] = copy.deepcopy(patch)
    elif del_set and isinstance(merged.get("cells"), list):
        merged["cells"] = [
            c for c in merged["cells"]
            if not (isinstance(c, dict) and str(c.get("id") or "") in del_set)
        ]

    # 3. added_cells
    if isinstance(ov.get("added_cells"), list):
        merged["added_cells"] = [
            copy.deepcopy(c)
            for c in ov["added_cells"]
            if isinstance(c, dict) and str(c.get("id") or "") not in del_set
        ]
    elif del_set and isinstance(merged.get("added_cells"), list):
        merged["added_cells"] = [
            c for c in merged["added_cells"]
            if not (isinstance(c, dict) and str(c.get("id") or "") in del_set)
        ]

    # 4. labels
    ov_labels = ov.get("labels")
    if isinstance(ov_labels, dict):
        cfg_labels = merged.get("labels")
        if isinstance(cfg_labels, list):
            by_id = {
                str(it.get("id")): it
                for it in cfg_labels
                if isinstance(it, dict) and it.get("id")
            }
            for lid, patch in ov_labels.items():
                if not isinstance(patch, dict):
                    continue
                if str(lid) in by_id:
                    _merge_label_patch(by_id[str(lid)], patch)
                else:
                    new_lbl = {"id": str(lid)}
                    _merge_label_patch(new_lbl, patch)
                    cfg_labels.append(new_lbl)
        else:
            if not isinstance(cfg_labels, dict):
                cfg_labels = {}
                merged["labels"] = cfg_labels
            for lid, patch in ov_labels.items():
                if not isinstance(patch, dict):
                    continue
                target = cfg_labels.setdefault(str(lid), {})
                if isinstance(target, dict):
                    _merge_label_patch(target, patch)

    # 5. custom_labels
    if isinstance(ov.get("custom_labels"), list):
        merged["custom_labels"] = [
            copy.deepcopy(lbl) for lbl in ov["custom_labels"] if isinstance(lbl, dict)
        ]

    # 6. annotations (preserve persistent uid)
    if isinstance(ov.get("annotations"), list):
        merged["annotations"] = [
            copy.deepcopy(a) for a in ov["annotations"] if isinstance(a, dict)
        ]

    unhandled: list[str] = []
    for k, v in ov.items():
        if k in _CORE_OVERRIDE_KEYS or k in _META_OVERRIDE_KEYS:
            continue
        if v is None or v == {} or v == []:
            continue
        unhandled.append(str(k))
    unhandled.sort()
    return merged, unhandled


def _merge_cell_patch(target: dict[str, Any], patch: dict[str, Any]) -> None:
    if "cx" in patch and patch["cx"] is not None:
        target["cx"] = round(float(patch["cx"]), 2)
    elif "dx" in patch and "cx" in target:
        target["cx"] = round(float(target["cx"]) + float(patch["dx"]), 2)

    if "cy" in patch and patch["cy"] is not None:
        target["cy"] = round(float(patch["cy"]), 2)
    elif "dy" in patch and "cy" in target:
        target["cy"] = round(float(target["cy"]) + float(patch["dy"]), 2)

    if "target_w" in patch and patch["target_w"] is not None:
        target["target_w"] = round(float(patch["target_w"]), 2)
    elif "scale" in patch and "target_w" in target:
        target["target_w"] = round(float(target["target_w"]) * float(patch["scale"]), 2)

    if "rotate_deg" in patch and patch["rotate_deg"] is not None:
        target["rotate_deg"] = round(float(patch["rotate_deg"]), 2)
    elif "drot" in patch:
        target["rotate_deg"] = round(float(target.get("rotate_deg", 0.0)) + float(patch["drot"]), 2)

    for key in ("flip_x", "flip_y"):
        if key in patch and patch[key] is not None:
            target[key] = bool(patch[key])
    for key in ("layer", "stem"):
        if key in patch and patch[key]:
            target[key] = str(patch[key])


def _merge_label_patch(target: dict[str, Any], patch: dict[str, Any]) -> None:
    if "x" in patch and patch["x"] is not None:
        target["x"] = round(float(patch["x"]), 2)
    elif "dx" in patch and "x" in target:
        target["x"] = round(float(target["x"]) + float(patch["dx"]), 2)

    if "y" in patch and patch["y"] is not None:
        target["y"] = round(float(patch["y"]), 2)
    elif "dy" in patch and "y" in target:
        target["y"] = round(float(target["y"]) + float(patch["dy"]), 2)

    for key in ("anchor", "fill", "preset"):
        if key in patch and patch[key] is not None:
            target[key] = str(patch[key])
    if "font_size" in patch and patch["font_size"] is not None:
        target["font_size"] = round(float(patch["font_size"]), 2)
    if "lines" in patch and isinstance(patch["lines"], list):
        target["lines"] = copy.deepcopy(patch["lines"])
    for key in ("bold", "italic", "deleted"):
        if key in patch and patch[key] is not None:
            target[key] = bool(patch[key])
