#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${PORT:-3000}"
URL="http://localhost:${PORT}/index.html"

open_browser() {
  sleep 1
  if command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
}

echo "======================================================"
echo "  UHPC 最紧密堆积三维可视化与配合比设计系统"
echo "  访问地址: $URL"
echo "======================================================"

if command -v node >/dev/null 2>&1; then
  open_browser &
  exec node "$SCRIPT_DIR/serve.js"
elif command -v python3 >/dev/null 2>&1; then
  open_browser &
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
elif command -v python >/dev/null 2>&1; then
  open_browser &
  exec python -m SimpleHTTPServer "$PORT"
else
  echo "未检测到 node 或 python3，请安装任一运行时后重试。"
  exit 1
fi
