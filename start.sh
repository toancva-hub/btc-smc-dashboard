#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "▶ 1/3 Building frontend (lightweight-charts)..."
cd "$ROOT_DIR/frontend"
if command -v pnpm >/dev/null 2>&1; then
  pnpm install && pnpm build
else
  npm install && npm run build
fi

echo "▶ 2/3 Setting up Python backend (smartmoneyconcepts)..."
cd "$ROOT_DIR/backend"
if [ ! -d ".venv" ]; then
  python3 -m venv .venv
fi
.venv/bin/pip install --quiet -r requirements.txt

echo "▶ 3/3 Starting live server at http://localhost:8000 ..."
exec .venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000
