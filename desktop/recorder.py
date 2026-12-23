"""녹음 분석: 파일·링크를 받아 글자로 바꾸고, 찾고, 기록으로 보관한다.

- 분석은 전부 이 Mac 안에서 한다. 인터넷은 링크 영상을 받을 때와 받기 도구를 업데이트할 때만 쓴다.
- 모델 실행은 rec_worker.py가 맡는다(전용 가상환경의 파이썬으로 따로 띄워 앱 크기와 메모리를 줄인다).
- 기록은 git 폴더 밖 ~/Library/Application Support/Local AX Hub/rec/records/<id>/ 에 둔다.
    meta.json  이름, 길이, 말한 사람, 나
    lines.json 문장 목록 [{t, e, w, o, k}]  시작, 끝, 화자, 원문(인식 결과 그대로), 번역
    audio.m4a  재생용 소리 사본 (기록을 지우면 함께 지워진다)
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

AUDIO = {"m4a", "mp3", "wav", "aac", "flac", "ogg", "oga", "opus", "amr", "3ga", "wma", "aif", "aiff", "caf"}
VIDEO = {"mp4", "mov", "mkv", "webm", "avi", "m4v", "3gp", "wmv", "flv", "ts", "mts", "mpg", "mpeg"}
SLOTS = 5
SHORT = 600   # 10분 이하면 긴 파일을 분석하는 중에도 바로 시작한다


# ---------- 비슷한 소리 찾기 ----------
# 음성 인식은 욕설을 소리가 비슷한 다른 말로 적곤 한다(씨발 → 십팔·18, 좆같네 → 족갓네).
# 글자는 고치지 않고, 단어 검색에서 "비슷하게 들린 곳"으로 따로 보여 준다.
_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_JONG = ["", *"ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"]
_SOFT = str.maketrans("ㄲㅋㄸㅌㅃㅍㅆㅉㅊㅒㅔㅖㅙㅞ", "ㄱㄱㄷㄷㅂㅂㅅㅈㅈㅐㅐㅐㅚㅚ")   # 된소리·거센소리, 거의 같은 모음
_END = str.maketrans("ㄲㅋㄳㄺㅅㅆㅈㅊㅌㅎㅍㅄㄿㄵㄶㄻㄼㄽㄾㅀ", "ㄱㄱㄱㄱㄷㄷㄷㄷㄷㄷㅂㅂㅂㄴㄴㅁㄹㄹㄹㄹ")     # 받침 소리
_DIGIT = "영일이삼사오육칠팔구"


def _sound(text: str) -> list:
    """글을 소리 단위로 푼다. [(소리, 원래 글자 위치, 글자 첫 소리인지)]"""
    out = []

    def add(ch: str, i: int) -> None:
        c = ord(ch) - 0xAC00
        a, b, z = _CHO[c // 588], _JUNG[c % 588 // 28], _JONG[c % 28]
        out.append(((a if a != "ㅇ" else "-").translate(_SOFT), i, True))
        out.append((b.translate(_SOFT), i, False))
        if z:
            out.append((z.translate(_END), i, False))
    for m in re.finditer(r"\d+|[가-힣]", text):
        g = m[0]
        if not g.isdigit():
            add(g, m.start())
        elif len(g) <= 4:   # 18 → 십팔
            for k, d in enumerate(g):
                u = ["", "십", "백", "천"][len(g) - 1 - k]
                if d != "0":
                    for ch in ("" if d == "1" and u else _DIGIT[int(d)]) + u:
                        add(ch, m.start() + k)
    return out


def similar(text: str, q: str) -> list:
    """q와 소리가 비슷한 첫 자리 [[시작, 끝]]. 두 글자 이상 한글에만 쓴다."""
    if len(re.findall(r"[가-힣]", q)) < 2 or re.search(r"[A-Za-z]", q):
        return []
    a, b = [x[0] for x in _sound(q)], _sound(text)
    limit, best = max(1, len(a) // 5), None
    heads = [i for i, x in enumerate(b) if x[2]]
    ends = set(heads[1:]) | {len(b)}
    for s in heads:
        row = list(range(len(a) + 1))
        for j in range(s, min(len(b), s + len(a) + limit)):
            new = [row[0] + 1]
            for k, ch in enumerate(a):
                new.append(min(row[k + 1] + 1, new[k] + 1, row[k] + (ch != b[j][0])))
            row = new
            if j + 1 in ends and row[-1] <= limit and (best is None or row[-1] < best[0]) \
                    and not re.search(r"\d$", text[:b[s][1]] if text[b[s][1]].isdigit() else "") \
                    and not (text[b[j][1]].isdigit() and re.match(r"\d| ?[년월일시분초호층번만원살개명세차회점%]", text[b[j][1] + 1:])):
                best = (row[-1], [b[s][1], b[j][1] + 1])
    return [best[1]] if best else []


class Failed(Exception):
    """화면에 그대로 보여 줄 실패 이유."""


class Canceled(Exception):
    pass


class Worker:
    """rec_worker.py 프로세스 하나. 한 번에 한 일만 하고, 5분 쉬면 꺼서 메모리를 돌려준다."""
    IDLE = 300

    def __init__(self, base: Path, script: Path) -> None:
        self._base, self._script = base, script
        self._p: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self._used = 0.0
        self._tag = None   # 지금 누구의 일을 하는지

    def _start(self) -> subprocess.Popen:
        py = self._base / "venv" / "bin" / "python"
        if not py.exists():
            raise Failed("분석 도구가 설치되어 있지 않습니다")
        # 분석 중에는 모델 도구가 인터넷을 쓰지 못하게 한다
        env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "HF_HUB_DISABLE_TELEMETRY": "1",
               "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8"}
        for k in ("PYTHONHOME", "PYTHONPATH"):
            env.pop(k, None)
        return subprocess.Popen([str(py), "-I", str(self._script), str(self._base)], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, text=True, encoding="utf-8")

    def call(self, req: dict, on_event, tag=None, still=lambda: True) -> dict:
        with self._lock:
            if not still():   # 기다리는 사이 취소됨
                raise Failed("취소했습니다")
            self._tag = tag
            if not self._p or self._p.poll() is not None:
                self._p = self._start()
            p = self._p
            try:
                p.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
                p.stdin.flush()
                for line in p.stdout:
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    if ev.get("ev") == "done":
                        self._used = time.time()
                        threading.Timer(self.IDLE + 1, self._idle).start()
                        return ev
                    if ev.get("ev") == "error":
                        raise Failed(ev.get("why") or "분석하지 못했습니다")
                    on_event(ev)
            except OSError:
                pass
            raise Failed("분석 프로그램이 멈췄습니다. 다시 시도해 주세요")

    def _idle(self) -> None:
        if self._lock.acquire(blocking=False):
            try:
                if time.time() - self._used >= self.IDLE:
                    self.kill()
            finally:
                self._lock.release()

    def kill(self, tag=None) -> None:
        """tag를 주면 그 일을 하고 있을 때만 끈다 (다른 일은 건드리지 않는다)."""
        if tag is not None and tag != self._tag:
            return
        p = self._p
        if p and p.poll() is None:
            p.kill()


class Recorder:
    ID_OK = staticmethod(lambda s: isinstance(s, str) and re.fullmatch(r"[0-9a-f]{12}", s) is not None)
    OPS = ("state", "pick", "link", "rm", "retry", "start", "tool", "records", "record", "set", "delete",
           "search", "search_state", "search_stop", "open_at")

    def __init__(self, app_dir: Path, path: str) -> None:
        self.base = app_dir / "rec"
        self.records_dir = self.base / "records"
        self.tmp = self.base / "tmp"
        self._path = path
        self.window = None
        here = Path(getattr(sys, "_MEIPASS", "")) if getattr(sys, "frozen", False) else Path(__file__).resolve().parent
        # 글자 변환 두 줄: 0번은 짧은 파일부터 차례로, 1번은 긴 파일을 하는 동안 들어온 짧은 파일만
        self._asr = [Worker(self.base, here / "rec_worker.py") for _ in range(2)]
        self._now: list[dict | None] = [None, None]
        self._llm = Worker(self.base, here / "rec_worker.py")
        self._lock = threading.RLock()
        self._slots: list[dict | None] = [None] * SLOTS
        self._busy = [False, False]
        self._closing = False
        self._tool = ""
        self._find: dict = {"phase": "idle"}
        self._server = None
        self._port = 0
        self._token = secrets.token_urlsafe(24)
        for d in (self.base, self.records_dir):
            d.mkdir(parents=True, exist_ok=True)
            os.chmod(d, 0o700)
        shutil.rmtree(self.tmp, ignore_errors=True)   # 지난번에 끝나지 않은 임시 파일

    # ---- 화면에서 부르는 입구 ----
    def call(self, op: str, a: dict | None = None):
        if op not in self.OPS:
            return {"ok": False, "error": "알 수 없는 요청"}
        try:
            r = getattr(self, "op_" + op)(a or {})
            return {"ok": True, **(r or {})}
        except Failed as e:
            return {"ok": False, "error": str(e)}

    # ---- 1. 파일 칸 ----
    def op_state(self, a: dict) -> dict:
        with self._lock:
            out = []
            for s in self._slots:
                if not s:
                    out.append(None)
                    continue
                d = {k: s.get(k) for k in ("name", "kind", "len", "st", "p", "why", "id")}
                if s["st"] == "run":
                    d["eta"] = self._left(s) if s["p"] >= 5 else None
                elif s["st"] == "wait":
                    run = self._now[0]
                    if run and run["len"] > SHORT and s["len"] <= SHORT:
                        run = self._now[1]   # 긴 파일 옆 줄로 들어가므로 그 줄만 기다린다
                    before = [x for x in self._slots if x and x["st"] == "wait" and x is not s and x["len"] < s["len"]]
                    d["eta"] = round((self._left(run) if run else 0) + sum(self._guess(x) for x in before))
                out.append(d)
            return {"slots": out, "tool": self._tool}

    @staticmethod
    def _guess(s: dict) -> float:
        return 5 + s["len"] * .042   # 시험한 속도: 1시간에 약 2분 30초

    def _left(self, s: dict) -> int:
        """남은 시간(초)."""
        if s.get("tr"):   # 번역 중: 번역 속도로 계산
            t0, f = s["tr"]
            return max(1, round((time.time() - t0) * (1 - f) / f)) if f else round(self._guess(s))
        if s["p"] < 5:
            return round(self._guess(s))
        return max(1, round((time.time() - s["t0"]) * (100 - s["p"]) / s["p"]))

    def op_pick(self, a: dict) -> dict:
        import webview
        i = self._index(a)
        ext = ";".join("*." + e for e in sorted(AUDIO | VIDEO))
        got = self.window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True,
                                             file_types=(f"녹음과 동영상 ({ext})",))
        if not got:
            return {}
        with self._lock:
            free = [i] + [k for k in range(SLOTS) if k != i and not self._slots[k]]
            for k, f in zip(free, got):
                self._drop(k)
                self._slots[k] = self._new_file(Path(f))
        return {"left": max(0, len(got) - len(free))}

    def _new_file(self, f: Path) -> dict:
        e = f.suffix.lower().lstrip(".")
        s = {"key": uuid.uuid4().hex[:12], "name": f.name, "kind": "영상" if e in VIDEO else "녹음",
             "path": str(f), "url": "", "len": self._length(f), "st": "ready", "p": 0}
        if not s["len"]:
            s.update(st="fail", why="파일을 읽을 수 없습니다. 옮기거나 지운 파일인지 확인해 주세요")
        return s

    def op_link(self, a: dict) -> dict:
        i, url = self._index(a), str(a.get("url") or "").strip()
        if not re.match(r"https?://[^\s/]+\.[^\s/]+", url, re.I):
            raise Failed("http로 시작하는 영상 주소를 넣어 주세요")
        with self._lock:
            self._drop(i)
            s = self._slots[i] = {"key": uuid.uuid4().hex[:12], "name": url, "kind": "링크", "path": "", "url": url,
                                  "len": 0, "st": "down", "p": 0}
        threading.Thread(target=self._download, args=(s,), daemon=True).start()
        return {}

    def op_rm(self, a: dict) -> dict:
        with self._lock:
            self._drop(self._index(a))
        return {}

    def op_retry(self, a: dict) -> dict:
        with self._lock:
            i = self._index(a)
            s = self._slots[i]
            if not s or s["st"] != "fail":
                return {}
            if s["url"] and not s["path"]:
                return self.op_link({"i": i, "url": s["url"]})
            n = self._new_file(Path(s["path"])) if not s["url"] else {**s, "st": "ready", "p": 0, "why": ""}
            self._slots[i] = n
        return {}

    def op_start(self, a: dict) -> dict:
        with self._lock:
            for s in self._slots:
                if s and s["st"] == "ready":
                    s["st"] = "wait"
            for lane in (0, 1):
                if not self._busy[lane]:
                    self._busy[lane] = True
                    threading.Thread(target=self._loop, args=(lane,), daemon=True).start()
        return {}

    def _index(self, a: dict) -> int:
        i = int(a.get("i", -1))
        if not 0 <= i < SLOTS:
            raise Failed("없는 칸입니다")
        return i

    def _drop(self, i: int) -> None:
        """칸을 비운다. 받는 중이거나 분석 중이면 멈추고 임시 파일을 지운다."""
        s = self._slots[i]
        self._slots[i] = None
        if not s:
            return
        s["gone"] = True
        if s.get("proc") and s["proc"].poll() is None:
            s["proc"].kill()
        if s["st"] == "run":
            for w in (*self._asr, self._llm):
                w.kill(s["key"])
        else:
            shutil.rmtree(self.tmp / s["key"], ignore_errors=True)

    # ---- 받기와 분석 ----
    def _ffmpeg(self) -> str:
        return str(self.base / "bin" / "ffmpeg")

    def _length(self, f: Path) -> float:
        try:
            r = subprocess.run([self._ffmpeg(), "-hide_banner", "-protocol_whitelist", "file", "-i", str(f)],
                               capture_output=True, timeout=30)
        except (OSError, subprocess.SubprocessError):
            return 0
        m = re.search(rb"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", r.stderr)
        return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0

    def _download(self, s: dict) -> None:
        d = self.tmp / s["key"]
        d.mkdir(parents=True, exist_ok=True)
        args = [str(self.base / "venv" / "bin" / "python"), "-I", "-m", "yt_dlp", "--ignore-config", "--no-playlist",
                "--no-cache-dir", "--match-filters", "!is_live", "-f", "ba/b", "--ffmpeg-location", self._ffmpeg(),
                "--js-runtimes", "node", "--no-simulate", "--progress", "--newline",
                "--print", "before_dl:AXMETA %(.{title,duration,webpage_url})j",
                "--progress-template", "download:AXP %(progress._percent_str)s",
                "-o", str(d / "src.%(ext)s"), "--", s["url"]]
        err = []
        try:
            p = s["proc"] = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                             encoding="utf-8", errors="replace", env={**os.environ, "PATH": self._path})
            if s.get("gone"):
                p.kill()
            for line in p.stdout:
                line = line.strip()
                if line.startswith("AXMETA "):
                    m = json.loads(line[7:])
                    with self._lock:
                        s["name"] = m.get("title") or s["name"]
                        s["len"] = m.get("duration") or 0
                        s["url"] = m.get("webpage_url") or s["url"]
                elif line.startswith("AXP "):
                    m = re.search(r"([\d.]+)%", line)
                    if m:
                        s["p"] = float(m[1])
                elif "ERROR" in line:
                    err.append(line)
            p.wait()
            got = [f for f in d.glob("src.*") if f.suffix != ".part"]
            if p.returncode or not got:
                raise Failed(self._why(" ".join(err)))
            n = self._length(got[0]) or s["len"]
            with self._lock:
                s.update(path=str(got[0]), len=n, st="ready", p=0)
        except (Failed, OSError, ValueError) as e:
            s.update(st="fail", why=str(e) if isinstance(e, Failed) else self._why(""))
        finally:
            if s.get("gone") or s["st"] == "fail":
                shutil.rmtree(d, ignore_errors=True)

    @staticmethod
    def _why(err: str) -> str:
        e = err.lower()
        tail = " 영상 파일을 직접 넣어 주세요"
        if "drm" in e:
            return "복사 방지(DRM)가 걸린 영상이라 받을 수 없습니다."
        if re.search(r"sign in|log ?in|cookies|members|private|age", e) and "unsupported url" not in e:
            return "로그인해야 볼 수 있는 영상이라 받지 못했습니다." + tail
        if "unsupported url" in e or "no video" in e:
            return "이 주소에서 영상을 찾지 못했습니다." + tail
        if re.search(r"resolve|timed out|connection|network", e):
            return "인터넷 연결이 안 되어 받지 못했습니다. 연결을 확인하고 다시 시도해 주세요"
        return "영상을 받지 못했습니다. 아래 '영상 받기 도구 업데이트'를 누른 뒤 다시 시도하거나, 영상 파일을 직접 넣어 주세요"

    def _next(self, lane: int) -> dict | None:
        """다음 파일: 짧은 것부터. 1번 줄은 0번이 긴 파일을 잡고 있을 때 짧은 파일만 가져간다."""
        wait = sorted((x for x in self._slots if x and x["st"] == "wait"), key=lambda x: x["len"])
        if lane == 0:
            return wait[0] if wait else None
        run = self._now[0]
        return wait[0] if wait and wait[0]["len"] <= SHORT and run and run["len"] > SHORT else None

    def _loop(self, lane: int) -> None:
        if lane:
            time.sleep(.3)   # 0번 줄이 먼저 고르게 한다
        while True:
            with self._lock:
                s = None if self._closing else self._next(lane)
                self._now[lane] = s
                if not s:
                    self._busy[lane] = False
                    return
                s.update(st="run", p=0, t0=time.time(), tr=None)
            try:
                self._analyze(s, self._asr[lane])
            except Canceled:
                pass
            except Exception as e:
                if not s.get("gone"):
                    s.update(st="fail", why=str(e) if isinstance(e, Failed) else "분석하지 못했습니다. 다시 시도해 주세요")
            finally:
                # 링크에서 받은 원본은 다시 시도할 수 있게 실패했을 때만 남긴다
                if s.get("gone") or s["st"] == "done" or not s["url"]:
                    shutil.rmtree(self.tmp / s["key"], ignore_errors=True)

    def _analyze(self, s: dict, asr: Worker) -> None:
        d = self.tmp / s["key"]
        out = d / "rec"
        shutil.rmtree(out, ignore_errors=True)
        out.mkdir(parents=True)
        wav = d / "a.wav"
        if not Path(s["path"]).is_file():
            raise Failed("파일을 읽을 수 없습니다. 옮기거나 지운 파일인지 확인해 주세요")
        p = s["proc"] = subprocess.Popen(
            [self._ffmpeg(), "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-i", s["path"],
             "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav),
             "-map", "0:a:0", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", str(out / "audio.m4a")],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        err = p.communicate()[1]
        if s.get("gone"):
            raise Canceled()
        if p.returncode or not wav.exists():
            raise Failed("소리가 없는 파일입니다" if b"matches no streams" in err else "파일을 읽을 수 없습니다")
        s["p"] = 2

        def on(ev: dict) -> None:
            if ev.get("ev") == "lang":   # 외국어면 뒤에 번역이 남아 있으니 진행률을 나눠 쓴다
                s["half"] = ev["l"] != "ko"
            s["p"] = max(s["p"], min(99, 2 + ev.get("p", 0) * (.58 if s.get("half") else .97)))
        alive = lambda: not s.get("gone")   # noqa: E731
        try:
            r = asr.call({"cmd": "analyze", "wav": str(wav), "split": True}, on, s["key"], alive)
            self._translate(s, r["lines"], alive)
        except Failed:
            if s.get("gone"):
                raise Canceled()
            raise
        if not r["lines"]:
            raise Failed("말소리를 찾지 못했습니다")
        rid = uuid.uuid4().hex[:12]
        meta = {"id": rid, "name": s["name"], "kind": s["kind"], "url": s["url"], "at": time.time(),
                "len": wav.stat().st_size / 32000, "who": [f"화자 {i + 1}" for i in range(r["speakers"])], "me": None,
                "strip": self._strip(r["lines"], wav.stat().st_size / 32000)}
        self._write(out / "lines.json", r["lines"])
        self._write(out / "meta.json", meta)
        with self._lock:
            if s.get("gone"):
                raise Canceled()
            os.replace(out, self.records_dir / rid)
            s.update(st="done", p=100, id=rid, len=meta["len"])

    def _translate(self, s: dict, lines: list, alive) -> None:
        """외국어 줄만 40줄씩 번역한다. 사이사이 비워서 검색이 오래 기다리지 않게 한다."""
        todo = [i for i, l in enumerate(lines) if l["l"] != "ko"]
        if not todo:
            return
        t0 = time.time()
        s["p"] = max(s["p"], 60)
        for j in range(0, len(todo), 40):
            part = todo[j:j + 40]
            lo, a, b = max(0, part[0] - 2), part[0], part[-1] + 1
            r = self._llm.call({"cmd": "translate", "lines": lines[lo:b], "a": a - lo, "b": b - lo}, lambda ev: None, s["key"], alive)
            for l, k in zip(lines[a:b], r["k"]):
                if k:
                    l["k"] = k
            f = min(1, (j + 40) / len(todo))
            s.update(tr=(t0, f), p=max(s["p"], min(99, 60 + 39 * f)))
            time.sleep(.05)

    @staticmethod
    def _strip(lines: list, n: float) -> list:
        """대화 띠: 170칸마다 가장 오래 말한 사람과 말한 비율."""
        N, out = 170, []
        cell = [{} for _ in range(N)]
        w = n / N
        for l in lines:
            for i in range(max(0, int(l["t"] / w)), min(N, int(l["e"] / w) + 1)):
                o = min(l["e"], (i + 1) * w) - max(l["t"], i * w)
                if o > 0:
                    cell[i][l["w"]] = cell[i].get(l["w"], 0) + o
        for c in cell:
            k = max(c, key=c.get) if c else -1
            out.append([k, round(min(1, c[k] / w), 2) if c else 0])
        return out

    # ---- 받기 도구 업데이트 ----
    def op_tool(self, a: dict) -> dict:
        with self._lock:
            if self._tool == "busy":
                return {}
            self._tool = "busy"

        def run() -> None:
            try:
                r = subprocess.run([str(self.base / "venv" / "bin" / "python"), "-I", "-m", "pip", "install", "-q", "-U",
                                    "yt-dlp[default]"], capture_output=True, timeout=300)
                self._tool = "ok" if r.returncode == 0 else "fail"
            except (OSError, subprocess.SubprocessError):
                self._tool = "fail"
        threading.Thread(target=run, daemon=True).start()
        return {}

    # ---- 2. 기록 ----
    @staticmethod
    def _write(f: Path, data) -> None:
        t = f.with_suffix(".tmp")
        t.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(t, f)

    def _dir(self, rid) -> Path:
        d = self.records_dir / rid if self.ID_OK(rid) else None
        if not d or not (d / "meta.json").is_file():
            raise Failed("기록을 찾을 수 없습니다")
        return d

    def _meta(self, rid) -> dict:
        try:
            return json.loads((self._dir(rid) / "meta.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise Failed("기록을 읽을 수 없습니다") from None

    def _lines(self, rid) -> list:
        try:
            return json.loads((self._dir(rid) / "lines.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise Failed("기록을 읽을 수 없습니다") from None

    def _all(self) -> list:
        out = []
        for d in self.records_dir.iterdir():
            try:
                out.append(self._meta(d.name))
            except Failed:
                pass
        return sorted(out, key=lambda m: -m["at"])

    def op_records(self, a: dict) -> dict:
        return {"records": self._all()}

    def op_record(self, a: dict) -> dict:
        m = self._meta(a.get("id"))
        return {"meta": m, "lines": self._lines(m["id"]), "audio": self._audio_url(m["id"])}

    def op_set(self, a: dict) -> dict:
        with self._lock:
            m = self._meta(a.get("id"))
            if "me" in a:   # 번호 = 나, -1 = 이 파일에는 내가 없음
                me = int(a["me"])
                m["me"] = me if -1 <= me < len(m["who"]) else m["me"]
            if "w" in a and 0 <= int(a["w"]) < len(m["who"]):
                w = int(a["w"])
                m["who"][w] = str(a.get("name") or "").strip()[:30] or f"화자 {w + 1}"
            self._write(self._dir(m["id"]) / "meta.json", m)
        return {"meta": m}

    def op_delete(self, a: dict) -> dict:
        ids = [m["id"] for m in self._all()] if a.get("id") == "all" else [self._meta(a.get("id"))["id"]]
        for rid in ids:
            shutil.rmtree(self.records_dir / rid)
        with self._lock:
            for i, s in enumerate(self._slots):
                if s and s.get("id") in ids:
                    self._slots[i] = None
            self._find = {"phase": "idle"}
        return {}

    def op_open_at(self, a: dict) -> dict:
        url = self._meta(a.get("id")).get("url") or ""
        u = urlsplit(url)
        if u.scheme not in ("http", "https"):
            raise Failed("열 수 있는 주소가 없습니다")
        if re.search(r"(^|\.)(youtube\.com|youtu\.be)$", u.hostname or ""):
            q = [(k, v) for k, v in parse_qsl(u.query) if k != "t"] + [("t", f"{int(a.get('t') or 0)}s")]
            url = urlunsplit(u._replace(query=urlencode(q)))
        webbrowser.open(url)
        return {}

    # ---- 3. 찾기 ----
    @staticmethod
    def spans(text: str, q: str) -> list:
        """띄어쓰기와 대소문자를 무시하고 q가 나오는 모든 자리 [[시작, 끝]]."""
        idx, flat = [], []
        for i, c in enumerate(text):
            if not c.isspace():
                for x in c.lower():
                    idx.append(i)
                    flat.append(x)
        q = "".join(q.lower().split())
        t, out, p = "".join(flat), [], 0
        while q and (p := t.find(q, p)) >= 0:
            out.append([idx[p], idx[p + len(q) - 1] + 1])
            p += len(q)
        return out

    def op_search(self, a: dict) -> dict:
        q, scope = str(a.get("q") or "").strip()[:300], a.get("scope") or "all"
        if not q:
            raise Failed("찾을 내용을 적어 주세요")
        ids = scope if isinstance(scope, list) else [scope]
        metas = self._all() if scope == "all" else [self._meta(x) for x in ids]
        self.op_search_stop({})
        if a.get("mode") == "word":
            res = {}
            for m in metas:
                hits = []
                for n, l in enumerate(self._lines(m["id"])):
                    o, k = self.spans(l["o"], q), self.spans(l.get("k") or "", q)
                    if o or k:
                        hits.append({"n": n, "o": o, "k": k, "line": l})
                    elif near := similar(l["o"], q):
                        hits.append({"n": n, "o": near, "k": [], "near": True, "line": l})
                if hits:
                    res[m["id"]] = hits
            self._find = {"phase": "done", "key": uuid.uuid4().hex, "res": res}
            return dict(self._find)
        f = self._find = {"phase": "busy", "key": uuid.uuid4().hex, "p": 0, "res": {}}
        threading.Thread(target=self._situ, args=(f, q, metas), daemon=True).start()
        return dict(f)

    def _situ(self, f: dict, q: str, metas: list) -> None:
        try:
            total = sum(m["len"] for m in metas) or 1
            did = 0.0
            for m in metas:
                if f is not self._find:
                    return
                lines = self._lines(m["id"])
                who = ["나" if i == m["me"] else n for i, n in enumerate(m["who"])]

                def on(ev: dict, base=did, n=m["len"]) -> None:
                    f["p"] = round((base + n * ev.get("p", 0) / 100) / total * 100)
                r = self._llm.call({"cmd": "find", "q": q, "who": who, "me": m["me"], "lines": lines}, on, f["key"],
                                   lambda: f is self._find)
                hits = []
                for n in r["hits"]:   # AI는 줄 번호만 고른다. 글은 항상 저장된 원문에서 가져온다
                    hits.append({"n": n, "o": [[0, len(lines[n]["o"])]], "k": [], "line": lines[n]})
                if hits:
                    f["res"][m["id"]] = hits
                did += m["len"]
            f["phase"] = "done"
        except Failed as e:
            if f is self._find:
                f.update(phase="error", error=str(e))

    def op_search_state(self, a: dict) -> dict:
        f = dict(self._find)
        if f["phase"] == "busy":
            f.pop("res", None)
        return f

    def op_search_stop(self, a: dict) -> dict:
        f, self._find = self._find, {"phase": "idle"}
        if f["phase"] == "busy":
            self._llm.kill(f["key"])
        return {}

    # ---- 재생: 이 Mac에서만 열리는 주소. 열쇠(token)를 모르면 404 ----
    def _audio_url(self, rid: str) -> str:
        if not self._server:
            self._serve()
        return f"http://127.0.0.1:{self._port}/{self._token}/{rid}.m4a" if self._port else ""

    def _serve(self) -> None:
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        me = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                m = re.fullmatch(r"/([\w-]+)/([0-9a-f]{12})\.m4a", self.path)
                f = me.records_dir / m[2] / "audio.m4a" if m and secrets.compare_digest(m[1], me._token) else None
                if not f or not f.is_file():
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                size = f.stat().st_size
                a, b = 0, size - 1
                r = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
                if r and (r[1] or r[2]):
                    a = int(r[1]) if r[1] else max(0, size - int(r[2]))
                    b = min(b, int(r[2])) if r[1] and r[2] else b
                    if a > b:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                self.send_response(206 if r else 200)
                self.send_header("Content-Type", "audio/mp4")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "no-store")
                if r:
                    self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
                self.send_header("Content-Length", str(b - a + 1))
                self.end_headers()
                try:
                    with f.open("rb") as h:
                        h.seek(a)
                        left = b - a + 1
                        while left > 0 and (buf := h.read(min(left, 1 << 18))):
                            self.wfile.write(buf)
                            left -= len(buf)
                except OSError:
                    pass

            def log_message(self, *x):
                pass
        try:
            self._server = ThreadingHTTPServer(("127.0.0.1", 0), H)
            self._server.daemon_threads = True
            self._port = self._server.server_address[1]
            threading.Thread(target=self._server.serve_forever, daemon=True).start()
        except OSError:
            self._server, self._port = None, 0

    def stop(self) -> None:
        self._closing = True
        with self._lock:
            for i in range(SLOTS):
                self._drop(i)
        self._find = {"phase": "idle"}
        for w in (*self._asr, self._llm):
            w.kill()
        shutil.rmtree(self.tmp, ignore_errors=True)
        if self._server:
            self._server.shutdown()
            self._server = None
