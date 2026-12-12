# -*- coding: utf-8 -*-
"""Windowless desktop launcher for BioFig Studio (runs via pythonw.exe — zero CMD box)."""
from __future__ import annotations

import ctypes
import sys
import traceback
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
RUNTIME_DIR = APP_DIR / "runtime"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))


def _show_error_box(title: str, text: str) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(0, text, title, 0x10)
    except Exception:
        pass


def main() -> None:
    try:
        from biofig_studio import run_studio

        raise SystemExit(run_studio(sys.argv[1:]))
    except SystemExit:
        raise
    except Exception:
        tb = traceback.format_exc()
        try:
            RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
            log_path = RUNTIME_DIR / "last_error.log"
            log_path.write_text(tb, encoding="utf-8")
            _show_error_box(
                "BioFig Studio 启动异常",
                f"启动过程中出现错误，日志已写入：\n{log_path}\n\n{tb[-600:]}",
            )
        except Exception:
            _show_error_box("BioFig Studio 启动异常", tb[-600:])
        raise SystemExit(1)


if __name__ == "__main__":
    main()
