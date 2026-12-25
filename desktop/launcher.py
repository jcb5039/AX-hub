"""Local AX Hub.app 안에 들어가는 실행기. 앱 코드는 담지 않고, ax-hub 폴더의 desktop/app.py를 바로 읽어 실행한다.

그래서 desktop/·web/ 코드를 고치면 앱을 껐다 켜기만 하면 된다. 이 파일을 고쳤을 때만 desktop/build.sh로 다시 만든다."""
import runpy
import subprocess
import sys
import time
import traceback
from pathlib import Path


def fail(title: str, detail: str) -> None:
    """앱이 열리지 않을 때 이유를 창으로 보여 주고, 전체 내용은 파일로 남긴다."""
    log = Path.home() / "Library" / "Logs" / "Local AX Hub 오류.txt"
    try:
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(f"{time.strftime('%F %T')}\n{detail}", encoding="utf-8")
    except OSError:
        pass
    last = (detail.strip().splitlines() or [""])[-1][:400]
    script = ('on run a\ndisplay dialog (item 1 of a) with title "Local AX Hub" buttons {"닫기"} '
              'default button 1 with icon stop\nend run')
    subprocess.run(["/usr/bin/osascript", "-e", script, f"{title}\n\n{last}\n\n전체 내용: {log}"], capture_output=True)


def main() -> None:
    root = Path((Path(sys._MEIPASS) / "root.txt").read_text(encoding="utf-8").strip())  # type: ignore[attr-defined]
    app = root / "desktop" / "app.py"
    if not app.is_file():
        fail("앱 코드 폴더를 찾지 못했습니다. ax-hub 폴더를 옮기거나 지웠는지 확인해 주세요.", str(app))
        return
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(app.parent))
    sys.path += [str(p) for p in (root / ".venv" / "lib").glob("python3.*/site-packages")]   # 나중에 추가로 설치한 것
    try:
        runpy.run_path(str(app), run_name="__main__")
    except SystemExit as e:
        if e.code not in (None, 0):
            fail("앱을 열지 못했습니다.", str(e.code))
    except BaseException:
        fail("앱 코드에 오류가 있어 열지 못했습니다.", traceback.format_exc())


main()
