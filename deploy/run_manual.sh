#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/Users/admin/.gemini/antigravity/scratch/yiyao-erhao"
cd "$ROOT_DIR"

MODE="${1:-all}"

case "$MODE" in
  morning)
    /usr/bin/python3 scripts/run_morning.py --force
    ;;
  close)
    /usr/bin/python3 scripts/run_close.py --force
    ;;
  all)
    /usr/bin/python3 scripts/run_morning.py --force
    /usr/bin/python3 scripts/run_close.py --force
    ;;
  serve)
    echo "启动本地看板预览: http://127.0.0.1:8080 (默认口令 0925)"
    /usr/bin/python3 -m http.server 8080
    ;;
  *)
    echo "用法: $0 {morning|close|all|serve}"
    exit 1
    ;;
esac
