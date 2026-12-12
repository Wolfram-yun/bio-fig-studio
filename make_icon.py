# -*- coding: utf-8 -*-
"""Generate crisp multi-resolution Windows .ico icon for BioFig Studio."""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT_ICO = Path(__file__).resolve().parent / "assets" / "biofig.ico"


def render_icon(size: int = 256) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded dark-blue studio tile background with gradient feel
    pad = int(size * 0.06)
    rad = int(size * 0.22)
    draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=rad, fill=(15, 23, 42, 255))

    # Subtle inner grid lines (precision layout studio)
    grid_col = (51, 65, 85, 130)
    step = size // 4
    for g in (step, step * 2, step * 3):
        draw.line([(g, pad + rad // 2), (g, size - pad - rad // 2)], fill=grid_col, width=max(1, size // 96))
        draw.line([(pad + rad // 2, g), (size - pad - rad // 2, g)], fill=grid_col, width=max(1, size // 96))

    # Stylized 6-lobe phagocyte silhouette (pastel teal-blue fill + bright stroke)
    cx, cy = size * 0.5, size * 0.5
    pts = []
    n_steps = 120
    for i in range(n_steps):
        ang = 2 * math.pi * i / n_steps
        r = size * (0.28 + 0.065 * math.sin(6 * ang + 0.4))
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    draw.polygon(pts, fill=(56, 189, 248, 220))
    # Smooth thick outline
    stroke_w = max(2, int(size * 0.032))
    draw.line(pts + [pts[0]], fill=(224, 242, 254, 255), width=stroke_w, joint="curve")

    # Kidney-shaped nucleus inside
    nr = size * 0.11
    draw.ellipse([cx - nr * 1.1, cy - nr * 0.85, cx + nr * 0.9, cy + nr * 0.95], fill=(16, 185, 129, 255), outline=(236, 253, 245, 255), width=max(1, int(size * 0.018)))

    # Subtle border ring
    draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=rad, outline=(59, 130, 246, 200), width=max(2, int(size * 0.025)))
    return img


def main() -> None:
    OUT_ICO.parent.mkdir(parents=True, exist_ok=True)
    base = render_icon(256)
    base.save(OUT_ICO, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print(f"ICON_OK={OUT_ICO}")


if __name__ == "__main__":
    main()
