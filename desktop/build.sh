#!/bin/zsh
# Local AX Hub.app 빌드
# 사용: ax-hub 폴더에서  zsh desktop/build.sh
# 결과: dist/Local AX Hub.app
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PY="$ROOT/.venv/bin/python"
if [[ ! -x "$PY" ]]; then
  echo "가상환경이 없습니다. 먼저 실행하세요:"
  echo "  /opt/homebrew/bin/python3.12 -m venv .venv && .venv/bin/pip install pywebview pyinstaller"
  exit 1
fi

# 아이콘이 없으면 만든다
[[ -f desktop/icon.icns ]] || "$PY" desktop/make_icon.py

"$PY" -m PyInstaller \
  --noconfirm --clean --windowed \
  --name "Local AX Hub" \
  --icon "$ROOT/desktop/icon.icns" \
  --osx-bundle-identifier local.axhub.app \
  --add-data "$ROOT/web:web" \
  --add-data "$ROOT/desktop/rec_worker.py:." \
  --distpath dist \
  --workpath build \
  --specpath build \
  desktop/app.py

echo ""
echo "완료: $ROOT/dist/Local AX Hub.app"
