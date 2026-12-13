#!/usr/bin/env python3
"""Generate data/bundle.js so index.html works seamlessly via file:// without CORS errors."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict


def _read_optional_json(path: Path) -> Any:
    if not path.exists():
        return None
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def write_data_bundle(data_dir: Path) -> Path:
    """Write data/bundle.js exporting window.__YIYAO2_DATA__."""
    payload: Dict[str, Any] = {
        "config": _read_optional_json(data_dir / "config.json"),
        "ledger": _read_optional_json(data_dir / "portfolio_ledger.json"),
        "navHistory": _read_optional_json(data_dir / "nav_history.json"),
        "daily": _read_optional_json(data_dir / "daily_data.json"),
    }
    out_path = data_dir / "bundle.js"
    serialized = json.dumps(payload, ensure_ascii=False)
    # Escape </script> if ever present inside news/titles so HTML parser cannot break
    serialized = serialized.replace("</", "<\\/")
    with out_path.open("w", encoding="utf-8") as f:
        f.write("window.__YIYAO2_DATA__ = ")
        f.write(serialized)
        f.write(";\n")
    return out_path
