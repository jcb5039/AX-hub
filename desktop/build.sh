#!/bin/zsh
# Local AX Hub.app 만들기
# 앱은 이 폴더의 desktop/·web/ 코드를 바로 읽는다. 코드를 고쳤을 때는 이 파일을 돌리지 않고 앱만 껐다 켠다.
# desktop/launcher.py나 아이콘을 고쳤을 때, 또는 ax-hub 폴더를 옮겼을 때만 돌린다.
# 사용: ax-hub 폴더에서  zsh desktop/build.sh
# 결과: dist/Local AX Hub.app (앱이 켜져 있으면 끈 뒤에 같은 이름으로 바뀐다. 이전 앱은 휴지통으로)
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

OUT="$ROOT/build/new"
mkdir -p "$OUT"
print -r -- "$ROOT" > build/root.txt

# 앱 코드는 담지 않으므로, 코드가 어떤 기본 모듈을 쓰더라도 되게 파이썬 기본 모듈을 모두 담는다
mods=("${(@f)$("$PY" -c 'import sys
import importlib.util as u
skip = {"antigravity", "this", "idlelib", "turtledemo", "turtle", "tkinter", "lib2to3", "ensurepip", "pydoc_data"}
for m in sorted(sys.stdlib_module_names):
    s = None if m.startswith("_") or m in skip else u.find_spec(m)
    if s: print(("--collect-submodules=" if s.submodule_search_locations else "--hidden-import=") + m)')}")

"$PY" -m PyInstaller \
  --noconfirm --clean --windowed --log-level ERROR \
  --name "Local AX Hub" \
  --icon "$ROOT/desktop/icon.icns" \
  --osx-bundle-identifier local.axhub.app \
  --add-data "$ROOT/build/root.txt:." \
  --hidden-import webview --hidden-import webview.platforms.cocoa \
  --hidden-import AppKit --hidden-import Foundation --hidden-import Quartz \
  "${mods[@]}" \
  --distpath "$OUT" --workpath build --specpath build \
  desktop/launcher.py
rm -rf "$OUT/Local AX Hub"   # 앱과 함께 생기는 부산물
codesign --verify --deep "$OUT/Local AX Hub.app"

[[ ${1:-} == --no-swap ]] && { echo "만들기만 함: $OUT/Local AX Hub.app"; exit 0; }
/bin/zsh -f desktop/swap.sh "$ROOT"
