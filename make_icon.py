# -*- coding: utf-8 -*-
"""Generate crisp Swiss-minimalist multi-resolution Windows .ico and SVG logo for BioFig Studio.

Design (Plan B — Solid 5-Lobe Macrophage + Reniform Nucleus + Swiss Framing Ticks):
- Charcoal squircle tile (#242429 -> #141417) with subtle top-lit rim
- Asymmetric 5-lobe smooth macrophage silhouette (#FFFFFF)
- Reniform (kidney-shaped) nucleus in slate-blue (#3B63A8)
- Minimal Swiss framing corner ticks + crisp top-right vector selection anchor (#6B93D6)
- 4x supersampled rendering (1024px -> target sizes) with optical weight tuning for 16-24px.
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw

ASSETS_DIR = Path(__file__).resolve().parent / "assets"
OUT_ICO = ASSETS_DIR / "biofig.ico"
OUT_SVG = ASSETS_DIR / "biofig_logo.svg"


def _macrophage_points(cx: float, cy: float, base_r: float, n: int = 240) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(n):
        th = 2.0 * math.pi * i / n
        r = base_r * (
            1.0
            + 0.175 * math.cos(5.0 * th - 0.55)
            + 0.065 * math.cos(2.0 * th + 0.90)
            + 0.045 * math.sin(3.0 * th - 0.20)
        )
        pts.append((cx + r * math.cos(th), cy + r * math.sin(th)))
    return pts


def _macrophage_svg_path(cx: float = 126.0, cy: float = 130.0, base_r: float = 62.0, n: int = 40) -> str:
    pts = _macrophage_points(cx, cy, base_r, n=n)
    cmds: list[str] = [f"M {pts[0][0]:.2f} {pts[0][1]:.2f}"]
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n]
        c1x = p1[0] + (p2[0] - p0[0]) / 6.0
        c1y = p1[1] + (p2[1] - p0[1]) / 6.0
        c2x = p2[0] - (p3[0] - p1[0]) / 6.0
        c2y = p2[1] - (p3[1] - p1[1]) / 6.0
        cmds.append(f"C {c1x:.2f} {c1y:.2f}, {c2x:.2f} {c2y:.2f}, {p2[0]:.2f} {p2[1]:.2f}")
    cmds.append("Z")
    return " ".join(cmds)


def _eval_cubic_bezier(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 24,
) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for k in range(steps):
        t = k / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        out.append((x, y))
    return out


def _nucleus_points(scale: float) -> list[tuple[float, float]]:
    # Exact cubic Bezier segments of the reniform (kidney-shaped) macrophage nucleus in 256x256 space
    segs = [
        ((111.0, 102.0), (94.0, 102.0), (86.0, 117.0), (89.0, 134.0)),
        ((89.0, 134.0), (92.0, 154.0), (110.0, 165.0), (128.0, 160.0)),
        ((128.0, 160.0), (143.0, 156.0), (152.0, 143.0), (148.0, 132.0)),
        ((148.0, 132.0), (145.0, 124.0), (136.0, 125.0), (130.0, 128.0)),
        ((130.0, 128.0), (122.0, 132.0), (116.0, 127.0), (117.0, 119.0)),
        ((117.0, 119.0), (118.0, 109.0), (118.0, 102.0), (111.0, 102.0)),
    ]
    pts: list[tuple[float, float]] = []
    for p0, p1, p2, p3 in segs:
        for x, y in _eval_cubic_bezier(p0, p1, p2, p3, steps=24):
            pts.append((x * scale, y * scale))
    return pts


def _draw_round_polyline(
    draw: ImageDraw.ImageDraw,
    pts: list[tuple[float, float]],
    fill: tuple[int, int, int, int],
    width: float,
) -> None:
    r = width / 2.0
    w_int = max(1, int(round(width)))
    for i in range(len(pts) - 1):
        draw.line([pts[i], pts[i + 1]], fill=fill, width=w_int)
    for x, y in pts:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def build_svg() -> str:
    mac_d = _macrophage_svg_path(126.0, 130.0, 62.0, n=40)
    nuc_d = (
        "M 111 102 "
        "C 94 102, 86 117, 89 134 "
        "C 92 154, 110 165, 128 160 "
        "C 143 156, 152 143, 148 132 "
        "C 145 124, 136 125, 130 128 "
        "C 122 132, 116 127, 117 119 "
        "C 118 109, 118 102, 111 102 Z"
    )
    return f"""<svg viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="biofigTileBg" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#242429"/>
      <stop offset="100%" stop-color="#141417"/>
    </linearGradient>
    <linearGradient id="biofigTileRim" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="rgba(255,255,255,0.22)"/>
      <stop offset="100%" stop-color="rgba(255,255,255,0.06)"/>
    </linearGradient>
  </defs>
  <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#biofigTileBg)" stroke="url(#biofigTileRim)" stroke-width="2.5"/>
  <path d="M 44 74 L 44 44 L 74 44" stroke="rgba(107,147,214,0.85)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M 212 182 L 212 212 L 182 212" stroke="rgba(107,147,214,0.85)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="{mac_d}" fill="#FFFFFF"/>
  <path d="{nuc_d}" fill="#3B63A8"/>
  <rect x="186" y="44" width="24" height="24" rx="5" fill="#6B93D6"/>
  <rect x="194" y="52" width="8" height="8" rx="1.5" fill="#FFFFFF"/>
</svg>
"""


def render_icon(target_size: int = 256) -> Image.Image:
    """Render Plan B icon at high supersampled resolution then downsample with LANCZOS."""
    # Supersample at 1024px for crisp anti-aliased Bezier edges
    ss = 1024
    s = ss / 256.0
    small_optical = target_size <= 24

    img = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))

    # 1. Vertical charcoal gradient tile (#242429 -> #141417) clipped to squircle mask
    pad = 8.0 * s if small_optical else 12.0 * s
    rad = 56.0 * s if small_optical else 54.0 * s
    tile_box = [pad, pad, ss - pad, ss - pad]

    grad = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grad)
    y0, y1 = int(pad), int(ss - pad)
    span = max(1, y1 - y0)
    for y in range(y0, y1 + 1):
        t = (y - y0) / span
        r_c = int(round(36 + (20 - 36) * t))
        g_c = int(round(36 + (20 - 36) * t))
        b_c = int(round(41 + (23 - 41) * t))
        gdraw.line([(0, y), (ss, y)], fill=(r_c, g_c, b_c, 255))

    mask = Image.new("L", (ss, ss), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle(tile_box, radius=rad, fill=255)
    img.paste(grad, (0, 0), mask)

    # 2. Subtle top-lit rim border
    rim = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    rdraw = ImageDraw.Draw(rim)
    rim_w = max(2, int(round((3.6 if small_optical else 2.6) * s)))
    rdraw.rounded_rectangle(tile_box, radius=rad, outline=(255, 255, 255, 48), width=rim_w)
    img = Image.alpha_composite(img, rim)

    # 3. Swiss framing corner ticks (slightly bolder at <=24px for crisp taskbar legibility)
    overlay = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)
    tick_w = (9.0 if small_optical else 6.8) * s
    tick_col = (107, 147, 214, 224)
    _draw_round_polyline(odraw, [(44 * s, 74 * s), (44 * s, 44 * s), (74 * s, 44 * s)], tick_col, tick_w)
    _draw_round_polyline(odraw, [(212 * s, 182 * s), (212 * s, 212 * s), (182 * s, 212 * s)], tick_col, tick_w)

    # 4. Solid pure-white 5-lobe asymmetric macrophage silhouette
    mac_r = (65.0 if small_optical else 62.0) * s
    mac_pts = _macrophage_points(126.0 * s, 130.0 * s, mac_r, n=260)
    odraw.polygon(mac_pts, fill=(255, 255, 255, 255))

    # 5. Slate-blue reniform (kidney-shaped) nucleus (#3B63A8)
    nuc_pts = _nucleus_points(s)
    odraw.polygon(nuc_pts, fill=(59, 99, 168, 255))

    # 6. Top-right crisp vector selection anchor node (#6B93D6 + white inner square)
    if small_optical:
        ax0, ay0, aw = 182 * s, 40 * s, 28 * s
        ir, inset = 5.5 * s, 9.0 * s
    else:
        ax0, ay0, aw = 186 * s, 44 * s, 24 * s
        ir, inset = 5.0 * s, 8.0 * s
    odraw.rounded_rectangle([ax0, ay0, ax0 + aw, ay0 + aw], radius=ir, fill=(107, 147, 214, 255))
    odraw.rounded_rectangle(
        [ax0 + inset, ay0 + inset, ax0 + aw - inset, ay0 + aw - inset],
        radius=max(2.0, 1.5 * s),
        fill=(255, 255, 255, 255),
    )

    img = Image.alpha_composite(img, overlay)
    return img.resize((target_size, target_size), Image.Resampling.LANCZOS)


def main() -> None:
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    OUT_SVG.write_text(build_svg(), encoding="utf-8")

    sizes = [256, 128, 64, 48, 32, 24, 16]
    frames = [render_icon(sz) for sz in sizes]
    frames[0].save(
        OUT_ICO,
        format="ICO",
        sizes=[(sz, sz) for sz in sizes],
        append_images=frames[1:],
    )
    print(f"SVG_OK={OUT_SVG} ({OUT_SVG.stat().st_size} bytes)")
    print(f"ICO_OK={OUT_ICO} ({OUT_ICO.stat().st_size} bytes, sizes={sizes})")


if __name__ == "__main__":
    main()
