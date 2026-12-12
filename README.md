# BioFig Studio

> **Native zero-port desktop workbench for publication-grade scientific SVG mechanism figures — built for human–AI collaborative refinement.**

[中文文档 (README_CN.md)](README_CN.md) · [License (MIT)](LICENSE)

![BioFig Studio Light Workbench](docs/screenshots/workbench_light.png)

---

## Why BioFig Studio?

Drafting multi-panel biomedical mechanism figures (e.g., *Nature* / *Cell* / *Science* review figures) in code or AI-assisted pipelines often gets stuck in a painful loop: generating an SVG is fast, yet nudging a single cell by 6 pt, fixing an overlapping label, or checking arrow evidence styling takes dozens of blind coordinate edits.

**BioFig Studio** bridges programmatic SVG assembly and visual fine-tuning without locking you into a cloud SaaS or bloated web server:

- **Zero-Port Native Desktop Architecture**: Runs via `pywebview` (Windows Edge WebView2) with direct `file:///` rendering and native JS–Python IPC (`js_api`). Zero localhost HTTP server, zero port conflicts, zero proxy interception, and single-instance Win32 Mutex + zero-port inbox handoff.
- **Interactive Vector Layout Workbench**: Drag, scale, rotate, and flip master cells with **tight-body proportional locking** (`scale_by="tight_body"`), edit multi-line labels, adjust curved/notched arrows, toggle 7 Illustrator-safe layers, and drag-and-drop new cells from the Master Cell Library drawer.
- **Built-in Scientific QA Engine**: One-click publication presets (e.g., *Nature* single/double-column), minimum font size audit, evidence-coded arrow validation (solid = established vs. dashed = proposed/correlative), arrow endpoint clearance, and uniform stroke (`1.65 pt`) contract checks.
- **0-Token Human–AI Handoff Loop**: Drop numbered pin annotations directly on the canvas and publish a compact `.biofig/handoff.json` + `HANDOFF.md`. Any coding agent can read the full change delta and annotations in `<=30` lines via `engine/biofig_handoff.py read <fig_dir>`, reply with 5-stage statuses (`received` / `working` / `needs_info` / `done` / `rejected`), and trigger live hot-reload back in the Studio.
- **Data-Safe Round-Trip Rebuilds**: Atomic writes, content-hash revision conflict detection (`sha256`), read-only protection for `*final*` snapshots, automatic pre-rebuild backup history (pruned to last 10 rounds) with automatic SVG rollback if a rebuild script fails, and SVG sanitization against active script/event payloads.
- **Zero-Build Modular Frontend**: 13 vanilla JS modules in `engine/tweaker_assets/modules/` assembled into a single IIFE bundle (`engine/build_workbench.py --sync-bundle`) with zero `npm` / bundler dependencies.

<details>
<summary><strong>Dark Theme Preview</strong></summary>

![BioFig Studio Dark Workbench](docs/screenshots/workbench_dark.png)

</details>

---

## Quick Start

### Requirements

- **OS**: Windows 10/11 (with Edge WebView2 runtime, pre-installed on modern Windows) for the native desktop window; the offline HTML workbench generator (`engine/build_workbench.py`) and SVG kit (`engine/svg_assembler_kit.py`) work cross-platform on macOS/Linux/Windows.
- **Python**: 3.10+

### Installation

```bash
git clone https://github.com/Wolfram-yun/bio-fig-studio.git
cd bio-fig-studio
pip install -r requirements.txt
```

### Launch with the Built-in Demo Figure

```bash
# Open the unified Project Hub + Demo Cell Library
python biofig_studio.py

# Or jump directly into the bundled synthetic signaling demo
python biofig_studio.py --project examples/demo_signaling_panel

# Windowless launch on Windows (no console window)
pythonw launch_studio.pyw
```

By default, BioFig Studio discovers `examples/demo_signaling_panel/` and loads the 3 synthetic geometric master cells from `examples/demo_cells/`. To point Studio at your own figure workspaces and custom master cell SVG directory, either configure paths inside the Hub UI or copy `studio_config.example.json` to `studio_config.json` (git-ignored).

---

## Workflow Overview

```text
  build_*.py (SvgCanvas + master SVG cells)
        │
        ▼  generates Illustrator-safe 7-layer .svg + *_layout_config.json
  BioFig Studio (Native WebView2 Workbench)
        │  • Visual cell/label/arrow fine-tuning & Scientific QA
        │  • Pin annotations + Ctrl+S → .biofig/handoff.json
        ▼
  engine/biofig_handoff.py read / reply   ◄──►   AI Coding Agent
        │
        ▼  Rebuild SVG (--overrides layout_overrides_working.json --commit-spec)
  Updated .svg + versioned snapshot (layout_overrides_rN.json) + .biofig/history/
```

### 1. Create a New Script-Driven Figure

Copy `engine/templates/build_fig_template.py` into a new figure folder, edit `FIG_ID` and `DEFAULT_CONFIG`, and run:

```bash
python build_my_figure.py
```

BioFig Studio automatically detects any `build_*.py` script supporting `--overrides` and enables live one-click **Rebuild SVG** inside the workbench.

### 2. Standalone Offline HTML Workbench (No Desktop Window Needed)

Export any SVG into a single self-contained HTML editor that opens directly in any browser:

```bash
python engine/build_workbench.py \
  --svg examples/demo_signaling_panel/demo_signaling.svg \
  --config examples/demo_signaling_panel/demo_signaling_layout_config.json \
  --master-dir examples/demo_cells \
  --output demo_offline_workbench.html
```

### 3. AI Agent Handoff CLI

```bash
# Read compact handoff summary (<=30 lines)
python engine/biofig_handoff.py read examples/demo_signaling_panel

# Post a structured agent reply for an annotation pin
python engine/biofig_handoff.py reply examples/demo_signaling_panel \
  --uid a1_7f2c --status done --changed sentinel_01

# Open or focus the figure inside a running BioFig Studio window
python engine/biofig_handoff.py open examples/demo_signaling_panel
```

---

## Repository Structure

```text
bio-fig-studio/
├── biofig_studio.py                # Native zero-port desktop entrypoint (Win32 Mutex + pywebview)
├── launch_studio.pyw               # Windowless Windows launcher
├── studio_core.py                  # Core workspace discovery, persistence, conflict guard & js_api
├── make_icon.py                    # Multi-resolution .ico generator
├── studio_config.example.json      # Sample local configuration template
├── assets/                         # Hub UI (hub.html, hub.css, hub.js, biofig.ico)
├── engine/
│   ├── build_workbench.py          # Self-contained HTML workbench renderer & JS module bundler
│   ├── svg_assembler_kit.py        # 7-layer Illustrator-safe SVG canvas & overrides merge contract
│   ├── biofig_handoff.py           # 0-token CLI for human–AI annotation handoff
│   ├── templates/
│   │   └── build_fig_template.py   # Starter template for script-rebuilt figures
│   └── tweaker_assets/             # Workbench HTML/CSS + 13 modular JS sources + bundle
├── examples/
│   ├── demo_cells/                 # 3 synthetic geometric master cell SVGs (1.65 pt stroke)
│   └── demo_signaling_panel/       # Runnable synthetic mechanism panel & config
└── tests/                          # 6-phase regression test suite (100% self-contained)
```

---

## Running Tests & Frontend Checks

```bash
# Run all 6 regression test suites
python tests/test_v22_phase1.py
python tests/test_v22_phase2.py
python tests/test_v22_phase3_4.py
python tests/test_v22_phase5.py
python tests/test_v22_phase6.py
python tests/test_v22_phase7.py

# Or with pytest
pytest

# Re-bundle JS modules after editing engine/tweaker_assets/modules/*.js
python engine/build_workbench.py --sync-bundle
```

---

## Related Projects

- [biomed-figure-skills](https://github.com/Wolfram-yun/biomed-figure-skills) — Upstream biomedical mechanism illustration skills (prompt design, vectorization, and Illustrator master workflows) that pair directly with BioFig Studio.

## License

Released under the [MIT License](LICENSE).
