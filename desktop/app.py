"""Local AX Hub 데스크톱 앱.

왼쪽에서 에이전트(Claude / GPT(Codex CLI) / Gemini(Gemini CLI))를 고르면 같은 화면 구성으로 바뀐다.
세 에이전트는 각자 가상 터미널에서 동시에 돌 수 있다. 아래는 Claude 기준 설명.
한 창에 세 가지만 있다.
  1) 아래: 진짜 Claude Code(`claude` 명령)를 가상 터미널(pty)로 실행해서 xterm.js로 보여 준다.
  2) 위 왼쪽 "지금 하는 일": 이 앱이 띄운 Claude에만 hook을 걸어, 도구를 쓸 때마다
     이벤트를 상태 폴더의 events.log에 적게 하고 그걸 읽어 보여 준다.
  3) 위 오른쪽 "한도 사용량": 상태표시줄(statusLine) 데이터를 status.json에 적게 하고
     그 안의 rate_limits(5시간·주간)와 context_window를 보여 준다.

hook과 statusLine은 `claude --settings <JSON>`으로 이 실행에만 넘긴다.
사용자의 ~/.claude/settings.json은 읽지도 고치지도 않는다.
"""

from __future__ import annotations

import base64
import fcntl
import json
import os
import pty
import re
import select
import shlex
import shutil
import signal
import struct
import subprocess
import sys
import termios
import threading
import time
import urllib.error
import urllib.request
import uuid
import webbrowser
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from pathlib import Path

import webview

from multi import Multi
from planner import Planner
from recorder import Recorder

APP_NAME = "Local AX Hub"
HOME = Path.home()
APP_DIR = HOME / "Library" / "Application Support" / APP_NAME
STATE_DIR = APP_DIR / "state"
EVENTS = STATE_DIR / "events.log"
STATUS = STATE_DIR / "status.json"
WORK_DIR = HOME / "ax-hub"  # Claude를 실행할 폴더 (홈 폴더는 매번 신뢰 확인을 물어서 피함)


def web_root() -> Path:
    """web/ 폴더. 앱으로 열어도 launcher.py가 이 폴더의 코드를 바로 실행하므로 늘 같은 곳이다."""
    return Path(__file__).resolve().parent.parent / "web"


def login_path() -> str:
    """Finder에서 연 앱은 PATH가 짧다. 로그인 셸의 PATH를 받아 claude·node 등을 찾게 한다."""
    extra = [str(HOME / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]
    found = ""
    try:
        out = subprocess.run(
            ["/bin/zsh", "-ilc", 'printf "__AXPATH__%s__AXPATH__" "$PATH"'],
            capture_output=True, text=True, timeout=6,
        ).stdout
        if "__AXPATH__" in out:
            found = out.split("__AXPATH__")[1]
    except Exception:
        pass
    parts = [p for p in (found or os.environ.get("PATH", "/usr/bin:/bin")).split(":") if p]
    for p in reversed(extra):
        if p not in parts:
            parts.insert(0, p)
    return ":".join(parts)


def app_settings() -> str:
    """이 앱이 띄우는 Claude에만 적용할 설정(JSON 문자열)."""
    events = shlex.quote(str(EVENTS))
    status = shlex.quote(str(STATUS))
    log_hook = {"type": "command", "command": f"{{ cat; echo; }} >> {events}"}
    tool_events = ["PreToolUse", "PostToolUse"]
    other_events = ["SessionStart", "UserPromptSubmit", "Notification", "Stop"]
    hooks = {e: [{"matcher": "*", "hooks": [log_hook]}] for e in tool_events}
    hooks.update({e: [{"hooks": [log_hook]}] for e in other_events})
    return json.dumps({
        "theme": "dark",  # 이 앱 안에서만 어두운 테마(앱 화면과 맞춤). 평소 터미널 설정은 그대로.
        "statusLine": {"type": "command", "command": f"cat > {status}", "padding": 0},
        "hooks": hooks,
    }, ensure_ascii=False)


MODELS = ["claude-fable-5-2", "claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"]
PROJECTS = HOME / ".claude" / "projects"


def short_path(p: str) -> str:
    h = str(HOME)
    return "~" + p[len(h):] if p == h or p.startswith(h + "/") else p


class SessionIndex:
    """~/.claude/projects/*/*.jsonl(Claude Code가 저장한 대화)을 읽기만 해서 목록을 만든다.
    파일이 클 수 있어서, 크기·수정 시각이 바뀐 파일만 다시 읽는다."""

    TITLE_KEYS = (b'"custom-title"', b'"ai-title"', b'"last-prompt"', b'"relocated"')

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, int, dict | None]] = {}

    def list(self, only: set[str] | None = None, limit: int = 300) -> list:
        """only를 주면 그 ID의 대화만 목록에 넣는다 (나머지는 읽지도 않음)."""
        files = []
        for f in PROJECTS.glob("*/*.jsonl"):
            if only is not None and f.stem not in only:
                continue
            try:
                st = f.stat()
            except OSError:
                continue
            files.append((st.st_mtime, st.st_size, f))
        files.sort(reverse=True)
        out = []
        for mtime, size, f in files:
            key = str(f)
            hit = self._cache.get(key)
            if not hit or hit[0] != mtime or hit[1] != size:
                hit = (mtime, size, self._read(f))
                self._cache[key] = hit
            if hit[2]:
                out.append({**hit[2], "mtime": mtime})
            if len(out) >= limit:
                break
        return out

    def find(self, sid: str) -> dict | None:
        for f in PROJECTS.glob(f"*/{sid}.jsonl"):
            return self._read(f)
        return None

    @staticmethod
    def _text(content) -> str:
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            for c in content:
                if isinstance(c, dict) and c.get("type") == "text":
                    return c.get("text", "")
        return ""

    def _read(self, f: Path) -> dict | None:
        custom = ai = last = first = cwd = relocated = ""
        try:
            with open(f, "rb") as fh:
                for n, line in enumerate(fh):
                    head = line[:400]
                    is_user = not first and (b'"type":"user"' in head or b'"type": "user"' in head)
                    if not (is_user or any(k in line for k in self.TITLE_KEYS)):
                        continue
                    try:
                        o = json.loads(line)
                    except ValueError:
                        continue
                    t = o.get("type")
                    if t == "custom-title":
                        custom = o.get("customTitle") or custom
                    elif t == "ai-title":
                        ai = o.get("aiTitle") or ai
                    elif t == "last-prompt":
                        last = o.get("lastPrompt") or last
                    elif t == "relocated":
                        relocated = o.get("relocatedCwd") or relocated
                    elif t == "user" and not first and not o.get("isSidechain") and not o.get("isMeta"):
                        txt = self._text((o.get("message") or {}).get("content")).strip()
                        if txt and not txt.startswith("<"):
                            first = txt
                            cwd = o.get("cwd") or cwd
        except OSError:
            return None
        if not (first or last):
            return None  # 질문이 하나도 없는 빈 대화는 뺀다
        title = custom or ai or first or last
        cwd = relocated or cwd
        return {
            "id": f.stem,
            "title": " ".join(title.split())[:120],
            "cwd": cwd,
            "folder": short_path(cwd) if cwd else "",
        }


class Transcript:
    """읽기 모드: Claude 대화 기록 파일(jsonl)에서 사람이 볼 부분(질문, 답, 도구 사용 한 줄)만 뽑는다.
    파일이 커서, 화면이 넘겨준 위치(offset) 뒤에 새로 붙은 줄만 읽는다. 읽기만 한다."""

    @staticmethod
    def _tool_line(name: str, inp: dict) -> str:
        inp = inp if isinstance(inp, dict) else {}
        for k in ("description", "file_path", "command", "pattern", "query", "url", "prompt", "skill"):
            v = inp.get(k)
            if isinstance(v, str) and v.strip():
                v = " ".join(v.split())
                return f"{name} · {v[:120]}{'…' if len(v) > 120 else ''}"
        return name

    def read(self, sid: str, offset: int = 0) -> dict:
        if not isinstance(sid, str) or not sid or "/" in sid or ".." in sid:
            return {"ok": False, "error": "대화를 찾을 수 없습니다"}
        f = next(iter(PROJECTS.glob(f"*/{sid}.jsonl")), None)
        if not f:
            return {"ok": False, "error": "아직 대화 기록이 없습니다. 첫 질문을 보내면 보입니다."}
        try:
            size = f.stat().st_size
            offset = int(offset or 0)
            reset = offset > size or offset < 0
            if reset:
                offset = 0
            with open(f, "rb") as fh:
                fh.seek(offset)
                chunk = fh.read(size - offset)
        except (OSError, ValueError):
            return {"ok": False, "error": "대화 기록을 읽지 못했습니다"}
        end = chunk.rfind(b"\n") + 1   # 아직 다 쓰이지 않은 마지막 줄은 다음에 읽는다
        items: list[dict] = []
        for line in chunk[:end].splitlines():
            if b'"user"' not in line and b'"assistant"' not in line:
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            t = o.get("type")
            if t not in ("user", "assistant") or o.get("isSidechain") or o.get("isMeta"):
                continue
            msg = o.get("message") or {}
            content = msg.get("content")
            blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
            if not isinstance(blocks, list):
                continue
            for b in blocks:
                if not isinstance(b, dict):
                    continue
                bt = b.get("type")
                if bt == "text":
                    txt = str(b.get("text") or "").strip()
                    if not txt or (t == "user" and txt.startswith("<")):
                        continue   # 슬래시 명령·시스템 알림 같은 내부 글은 뺀다
                    items.append({"role": t, "kind": "text", "text": txt, "mid": msg.get("id") or ""})
                elif bt == "image" and t == "user":
                    items.append({"role": "user", "kind": "text", "text": "[이미지]", "mid": ""})
                elif bt == "tool_use" and t == "assistant":
                    items.append({"role": "assistant", "kind": "tool",
                                  "text": self._tool_line(str(b.get("name") or "도구"), b.get("input")),
                                  "mid": msg.get("id") or ""})
        return {"ok": True, "offset": offset + end, "reset": reset, "items": items}


class Usage:
    """요금제 사용량(5시간·주간·모델별 주간)을 Claude Code의 /usage와 같은 곳에서 가져온다.

    - 로그인 정보는 macOS Keychain의 "Claude Code-credentials"에서 읽기만 한다.
      (갱신·저장하지 않는다. 만료되면 Claude Code가 다음에 갱신한 값을 다시 읽는다.)
    - 로그인 정보는 api.anthropic.com으로만 보내고, 화면·로그·파일에 남기지 않는다.
    - 공개 문서가 없는 기능이라, 실패하면 화면은 상태표시줄 값으로 대신 그린다.
    """

    URL = "https://api.anthropic.com/api/oauth/usage"
    TTL = 60  # 초. 너무 자주 묻지 않는다.

    def __init__(self) -> None:
        self._at = 0.0
        self._last: dict = {"ok": False, "error": "아직 조회 전"}
        self._lock = threading.Lock()

    @staticmethod
    def _credentials() -> dict:
        out = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
            capture_output=True, text=True, timeout=10,
        )
        if out.returncode != 0:
            raise RuntimeError("Keychain에서 Claude Code 로그인 정보를 읽지 못했습니다")
        return json.loads(out.stdout).get("claudeAiOauth") or {}

    def get(self) -> dict:
        with self._lock:
            if time.time() - self._at < self.TTL:
                return self._last
            self._at = time.time()
            try:
                cred = self._credentials()
                token = cred.get("accessToken")
                if not token:
                    raise RuntimeError("로그인 정보가 없습니다")
                req = urllib.request.Request(self.URL, headers={
                    "Authorization": "Bearer " + token,
                    "anthropic-beta": "oauth-2025-04-20",
                    "User-Agent": "local-ax-hub",
                })
                del token
                with urllib.request.urlopen(req, timeout=10) as r:
                    data = json.load(r)
                plan = str(cred.get("subscriptionType") or "")
                limits = []
                for x in data.get("limits") or []:
                    kind = x.get("kind")
                    scope = x.get("scope") or {}
                    model = ((scope.get("model") or {}).get("display_name")) if isinstance(scope, dict) else None
                    if kind == "session":
                        label, hours = "현재 세션", 5
                    elif kind == "weekly_all":
                        label, hours = "이번 주", 168
                    elif kind == "weekly_scoped" and model:
                        label, hours = f"{model} (이번 주)", 168
                    else:
                        continue
                    pct = x.get("percent_precise", x.get("percent"))
                    limits.append({"kind": kind, "label": label, "percent": pct,
                                   "resets_at": x.get("resets_at"), "hours": hours})
                self._last = {"ok": True, "plan": plan, "limits": limits}
            except urllib.error.HTTPError as e:
                msg = "로그인이 만료되었습니다. Claude에서 한 번 대화하면 다시 표시됩니다." if e.code == 401 else f"사용량 조회 실패 ({e.code})"
                self._last = {"ok": False, "error": msg}
                self._at = time.time() - self.TTL + 15  # 15초 뒤 다시 시도
            except Exception as e:  # 네트워크·Keychain 등
                self._last = {"ok": False, "error": str(e)[:120]}
                self._at = time.time() - self.TTL + 15
            return self._last


class ShownSessions:
    """앱 오른쪽 목록에 보일 대화 ID 목록(에이전트별). 대화 파일은 건드리지 않고, 이 목록만 앱 폴더에 저장한다.
    처음에는 Claude에 사용자가 지정한 대화 하나만 넣고, 그 뒤로는 앱에서 시작하거나 불러온 대화만 더한다."""

    FILE = APP_DIR / "shown_sessions.json"
    FIRST = {"claude": ["f44a4ddc-5f4d-4c7b-835d-7da4005e4d92"], "codex": [], "gemini": []}  # "AX v2 기획서 저장" 대화

    def __init__(self) -> None:
        try:
            raw = json.loads(self.FILE.read_text())
            self._ids = {k: list(raw.get(k, [])) for k in self.FIRST}
            if "ids" in raw:  # 예전 형식(Claude만 있던 때)
                self._ids["claude"] = list(dict.fromkeys(raw["ids"] + self._ids["claude"]))
        except (OSError, ValueError):
            self._ids = {k: list(v) for k, v in self.FIRST.items()}
        self._save()

    def ids(self, agent: str) -> set[str]:
        return set(self._ids.get(agent, []))

    def add(self, agent: str, sid: str) -> None:
        lst = self._ids.setdefault(agent, [])
        if sid and sid not in lst:
            lst.append(sid)
            self._save()

    def _save(self) -> None:
        self.FILE.parent.mkdir(parents=True, exist_ok=True)
        self.FILE.write_text(json.dumps(self._ids, indent=1))


def _iso_ms(v) -> float:
    """ISO 시각 글자 → 초. 실패하면 0."""
    try:
        from datetime import datetime
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


class FileIndex:
    """대화 파일 목록 공통 처리: 크기·수정 시각이 바뀐 파일만 다시 읽는다."""

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, int, dict | None]] = {}

    def files(self) -> list[Path]:
        raise NotImplementedError

    def _read(self, f: Path) -> dict | None:
        raise NotImplementedError

    def info(self, f: Path) -> dict | None:
        try:
            st = f.stat()
        except OSError:
            return None
        hit = self._cache.get(str(f))
        if not hit or hit[0] != st.st_mtime or hit[1] != st.st_size:
            hit = (st.st_mtime, st.st_size, self._read(f))
            self._cache[str(f)] = hit
        return {**hit[2], "mtime": st.st_mtime} if hit[2] else None

    def list(self, only: set[str], limit: int = 300) -> list:
        out = []
        for f in self.files():
            i = self.info(f)
            if i and i["id"] in only:
                out.append(i)
        out.sort(key=lambda x: x["mtime"], reverse=True)
        return out[:limit]


class CodexIndex(FileIndex):
    """~/.codex/sessions/**/rollout-*.jsonl (Codex가 저장한 대화)을 읽기만 한다."""

    ROOT = HOME / ".codex" / "sessions"
    NAMES = HOME / ".codex" / "session_index.jsonl"

    def files(self) -> list[Path]:
        return list(self.ROOT.glob("*/*/*/rollout-*.jsonl"))

    def file(self, sid: str) -> Path | None:
        for f in self.ROOT.glob(f"*/*/*/rollout-*-{sid}.jsonl"):
            return f
        return None

    def _names(self) -> dict:
        names = {}
        try:
            for line in self.NAMES.read_text().splitlines():
                try:
                    o = json.loads(line)
                    names[o.get("id")] = o.get("thread_name") or ""
                except ValueError:
                    pass
        except OSError:
            pass
        return names

    def _read(self, f: Path) -> dict | None:
        sid = cwd = first = ""
        start = 0.0
        try:
            with open(f, "rb") as fh:
                for n, line in enumerate(fh):
                    if n > 4000:
                        break
                    if b'"session_meta"' not in line[:200] and b'"user_message"' not in line[:300] and b'"UserMessage"' not in line[:600]:
                        continue
                    try:
                        o = json.loads(line)
                    except ValueError:
                        continue
                    p = o.get("payload") or {}
                    if o.get("type") == "session_meta" and not sid:
                        sid, cwd = p.get("id") or "", p.get("cwd") or ""
                        start = _iso_ms(p.get("timestamp") or o.get("timestamp"))
                    elif not first:
                        txt = Api._codex_prompt(p).strip()   # 예전 형식과 요즘 형식을 모두 읽는다
                        if txt and not txt.startswith("<"):
                            first = txt
                    if sid and first:
                        break
        except OSError:
            return None
        if not sid or not first:
            return None
        title = self._names().get(sid) or first
        return {"id": sid, "title": " ".join(title.split())[:120], "cwd": cwd,
                "folder": short_path(cwd) if cwd else "", "start": start}

    def find(self, sid: str) -> dict | None:
        f = self.file(sid)
        return self._read(f) if f else None

    def newest_since(self, t0: float, cwd: str) -> str | None:
        """앱이 띄운 뒤에 새로 생긴, 같은 폴더의 Codex 대화 ID."""
        best = None
        for f in self.ROOT.glob("*/*/*/rollout-*.jsonl"):
            try:
                if f.stat().st_mtime < t0 - 5:
                    continue
                with open(f, "rb") as fh:
                    o = json.loads(fh.readline())
            except (OSError, ValueError):
                continue
            p = o.get("payload") or {}
            if o.get("type") != "session_meta" or p.get("cwd") != cwd:
                continue
            ts = _iso_ms(p.get("timestamp") or o.get("timestamp"))
            if ts >= t0 - 5 and (best is None or ts > best[0]):
                best = (ts, p.get("id"))
        return best[1] if best else None

    def latest_limits(self) -> dict | None:
        """가장 최근 Codex 대화 기록에 남은 사용량(rate_limits)."""
        fs = sorted(self.files(), key=lambda f: f.stat().st_mtime if f.exists() else 0, reverse=True)[:6]
        for f in fs:
            try:
                lines = f.read_bytes().splitlines()
            except OSError:
                continue
            for line in reversed(lines):
                if b'"token_count"' not in line:
                    continue
                try:
                    rl = (json.loads(line).get("payload") or {}).get("rate_limits")
                except ValueError:
                    continue
                if rl:
                    return rl
        return None


class GeminiIndex(FileIndex):
    """~/.gemini/tmp/<프로젝트>/chats/session-*.jsonl (Gemini CLI가 저장한 대화)을 읽기만 한다."""

    ROOT = HOME / ".gemini" / "tmp"
    PROJECTS = HOME / ".gemini" / "projects.json"

    def files(self) -> list[Path]:
        return list(self.ROOT.glob("*/chats/session-*.jsonl"))

    def file(self, sid: str) -> Path | None:
        for f in self.ROOT.glob(f"*/chats/session-*-{sid[:8]}.jsonl"):
            try:
                with open(f, "rb") as fh:
                    if json.loads(fh.readline()).get("sessionId") == sid:
                        return f
            except (OSError, ValueError):
                continue
        return None

    def _cwd(self, f: Path) -> str:
        name = f.parent.parent.name
        try:
            for path, n in (json.loads(self.PROJECTS.read_text()).get("projects") or {}).items():
                if n == name:
                    return path
        except (OSError, ValueError):
            pass
        return ""

    @staticmethod
    def text(content) -> str:
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return "".join(c.get("text", "") for c in content if isinstance(c, dict))
        return ""

    def _read(self, f: Path) -> dict | None:
        sid = first = ""
        try:
            with open(f, "rb") as fh:
                for n, line in enumerate(fh):
                    if n > 3000:
                        break
                    try:
                        o = json.loads(line)
                    except ValueError:
                        continue
                    if n == 0:
                        sid = o.get("sessionId") or ""
                    elif o.get("type") == "user":
                        txt = self.text(o.get("content")).strip()
                        if txt and not txt.startswith("<"):
                            first = txt
                            break
        except OSError:
            return None
        if not sid or not first:
            return None
        cwd = self._cwd(f)
        return {"id": sid, "title": " ".join(first.split())[:120], "cwd": cwd,
                "folder": short_path(cwd) if cwd else ""}

    def find(self, sid: str) -> dict | None:
        f = self.file(sid)
        if not f:
            return None
        return self._read(f) or {"id": sid, "cwd": self._cwd(f)}



class AgyIndex:
    """Antigravity CLI(agy)의 대화 목록: ~/.gemini/antigravity-cli/conversation_summaries.db 를 읽기만 한다.
    대화 내용 파일은 agy 전용 형식이라 읽지 않고, 요약표의 제목·작업 폴더·상태·단계 수만 쓴다."""

    DB = HOME / ".gemini" / "antigravity-cli" / "conversation_summaries.db"

    def _rows(self, where: str = "", args: tuple = ()) -> list:
        import sqlite3
        if not self.DB.exists():
            return []
        try:
            con = sqlite3.connect(f"file:{self.DB}?mode=ro", uri=True, timeout=2)
            try:
                cur = con.execute(
                    "select conversation_id, title, preview, step_count, last_modified_time, workspace_uris, "
                    "status, last_user_input_time from conversation_summaries "
                    "where parent_conversation_id = '' " + where + " order by last_modified_time desc", args)
                return cur.fetchall()
            finally:
                con.close()
        except Exception:
            return []

    @staticmethod
    def _ts(v) -> float:
        from datetime import datetime
        try:
            return datetime.fromisoformat(str(v).replace(" ", "T", 1)).timestamp()
        except ValueError:
            return 0.0

    def _info(self, r) -> dict:
        cid, title, preview, steps, mtime, ws, status, last_in = r
        cwd = ""
        try:
            uris = json.loads(ws or "[]")
            if uris and str(uris[0]).startswith("file://"):
                from urllib.parse import unquote
                cwd = unquote(str(uris[0])[7:])
        except ValueError:
            pass
        t = " ".join(str(title or preview or "(제목 없음)").split())[:120]
        return {"id": cid, "title": t, "cwd": cwd, "folder": short_path(cwd) if cwd else "",
                "mtime": self._ts(mtime), "steps": int(steps or 0), "status": str(status or ""),
                "last_input": str(last_in or "")}

    def list(self, only: set[str], limit: int = 300) -> list:
        return [self._info(r) for r in self._rows() if r[0] in only][:limit]

    def find(self, sid: str) -> dict | None:
        rows = self._rows("and conversation_id = ?", (sid,))
        return self._info(rows[0]) if rows else None

    def newest_since(self, t0: float, cwd: str) -> str | None:
        for r in self._rows():
            i = self._info(r)
            if i["mtime"] >= t0 - 2 and (not i["cwd"] or Path(i["cwd"]) == Path(cwd)):
                return i["id"]
        return None


class Tail:
    """파일 끝에 새로 붙은 줄만 읽는다 (다 안 써진 마지막 줄은 다음에)."""

    def __init__(self, path: Path, from_end: bool) -> None:
        self.path = path
        self.offset = path.stat().st_size if from_end and path.exists() else 0

    def read_all_old(self) -> list[bytes]:
        try:
            with open(self.path, "rb") as f:
                return f.read(self.offset).splitlines()
        except OSError:
            return []

    def new_lines(self) -> list[bytes]:
        try:
            with open(self.path, "rb") as f:
                f.seek(self.offset)
                chunk = f.read()
        except OSError:
            return []
        end = chunk.rfind(b"\n")
        if end < 0:
            return []
        self.offset += end + 1
        return chunk[:end].splitlines()


def _short(s, n=200) -> str:
    return str(s or "")[:n]


# 100만 토큰당 달러: (입력, 캐시 쓰기 5분, 캐시 쓰기 1시간, 캐시 읽기, 출력). 2026-12-24 공식 가격표 기준.
# GPT는 (입력, 캐시 쓰기 30분, 캐시 쓰기 12시간, 캐시 읽기, 출력). Gemini는 캐시 쓰기가 입력 값과 같다.
PRICES = {
    "claude-fable-5-2": (8, 10, 16, 0.20, 40),
    "claude-fable-5-1": (10, 12.5, 20, 0.25, 50),
    "claude-fable-5": (10, 12.5, 20, 1, 50),
    "claude-opus-5-6": (4, 5, 8, 0.20, 20),
    "claude-opus-5-5": (4, 5, 8, 0.20, 20),
    "claude-opus-5": (5, 6.25, 10, 0.50, 25),
    "claude-opus-4-8": (5, 6.25, 10, 0.50, 25),
    "claude-opus-4-7": (5, 6.25, 10, 0.50, 25),
    "claude-opus-4-6": (5, 6.25, 10, 0.50, 25),
    "claude-sonnet-5-6": (2, 2.5, 4, 0.10, 10),
    "claude-sonnet-5-5": (2, 2.5, 4, 0.10, 10),
    "claude-sonnet-5": (2, 2.5, 4, 0.20, 10),
    "claude-sonnet-4-6": (3, 3.75, 6, 0.30, 15),
    "claude-haiku-5-5": (0.10, 0.125, 0.20, 0.01, 0.50),
    "claude-haiku-4-5": (1, 1.25, 2, 0.10, 5),
    "gpt-6-astra": (10, 12.5, 25, 1, 50),
    "gpt-6-luna": (0.10, 0.125, 0.25, 0.01, 0.50),
    "gpt-6-sol": (2, 2.5, 5, 0.20, 10),
    "gpt-6.1-sol": (2, 2.5, 5, 0.10, 10),
    "gpt-5.6-luna": (0.20, 0.25, 0.50, 0.02, 1.20),
    "gpt-5.6-sol": (5, 6.25, 12.5, 0.50, 30),
    "gpt-5.6-terra": (2, 2.5, 5, 0.20, 12),
    "gpt-5.5": (5, 5, 5, 0.50, 30),
    "gemini-4-carbon": (4, 4, 4, 0.20, 20),
    "gemini-4-neon": (3, 3, 3, 0.15, 15),
    "gemini-4-hydrogen": (1.5, 1.5, 1.5, 0.075, 7.5),
    "gemini-helium": (1.5, 1.5, 1.5, 0.075, 7.5),
    "gemini-3.5-flash-lite": (0.30, 0.30, 0.30, 0.03, 2.5),
}


def request_usd(model: str, u: dict) -> float | None:
    """AI 호출 한 번의 API 환산 금액(달러). 단가를 모르는 모델이면 None.
    u: in(캐시 아닌 입력) · w5 · w1h(캐시 쓰기) · read(캐시 읽기) · out · fast"""
    m = re.sub(r"\[.*\]$|-\d{8}$", "", str(model or ""))
    if m.startswith("gemini"):
        m = re.sub(r"(-tiered)?-(low|medium|high|xhigh|max)$", "", m)
    p = PRICES.get(m)
    if not p:
        return None
    prompt = u["in"] + u["w5"] + u["w1h"] + u["read"]
    k_in = k_out = 1.0
    if m == "claude-haiku-5-5" and prompt > 100_000:
        k_in = k_out = 5.0
    elif m.startswith("gpt-") and prompt > 272_000:
        k_in, k_out = 2.0, 1.5
    if u.get("fast"):
        k_in, k_out = k_in * 2, k_out * 2
    return ((u["in"] * p[0] + u["w5"] * p[1] + u["w1h"] * p[2] + u["read"] * p[3]) * k_in + u["out"] * p[4] * k_out) / 1e6


def _iso_ts(v) -> float:
    from datetime import datetime
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


class TaskLog:
    """작업(질문 1개 → 답이 끝날 때까지)마다 걸린 시간·토큰·API 환산 금액을 재고 work_log.json에 남긴다.

    토큰은 각 도구가 남긴 대화 기록을 읽기만 해서 얻는다. 저장하는 것은 질문 앞부분과 숫자뿐이다.
    환율은 하루 한 번 받는다(보내는 정보 없음). 못 받으면 마지막 값, 그것도 없으면 FALLBACK_KRW."""

    RATE_URL = "https://open.er-api.com/v6/latest/USD"
    FALLBACK_KRW = 1338.0
    KEEP = 1000      # 에이전트마다 남길 기록 수
    SETTLE = 2.0     # 끝났다는 신호 뒤, 마지막 기록이 파일에 써지기를 기다리는 시간(초)

    def __init__(self, path: Path, fetch_rate: bool = True) -> None:
        self.path = path
        self._lock = threading.RLock()
        self._cur: dict[str, dict] = {}    # 지금 하는 작업
        self._last: dict[str, dict] = {}   # 방금 끝난 작업
        self._ver: dict[str, int] = {}
        self._claude: dict = {}            # 지금 읽는 Claude 대화 기록
        self.behind = 0                    # Claude가 답을 마친 뒤에도 뒤에서 도는 하위 작업 수
        self._fetch_rate = fetch_rate
        self._rate_try = 0.0
        try:
            d = json.loads(path.read_text())
            self._records = [r for r in d.get("records") or [] if isinstance(r, dict)]
            self._rate = d.get("rate") or {}
        except (OSError, ValueError, AttributeError):
            if path.exists():   # 읽을 수 없는 기록은 덮어쓰지 않고 옆에 남겨 둔다
                try:
                    path.replace(path.with_suffix(".broken.json"))
                except OSError:
                    pass
            self._records, self._rate = [], {}
        self._refresh_rate()

    # ---- 환율 ----
    def _refresh_rate(self) -> None:
        now = time.time()
        if not self._fetch_rate or now - float(self._rate.get("at") or 0) < 86400 or now - self._rate_try < 3600:
            return
        self._rate_try = now
        threading.Thread(target=self._get_rate, daemon=True).start()

    def _get_rate(self) -> None:
        try:
            req = urllib.request.Request(self.RATE_URL, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=10) as r:
                krw = float(json.load(r)["rates"]["KRW"])
            if not 300 < krw < 5000:
                return
        except Exception:
            return
        with self._lock:
            self._rate = {"krw": krw, "at": time.time()}
            self._save()

    # ---- 저장 ----
    def _save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"rate": self._rate, "records": self._records}, ensure_ascii=False))
            tmp.replace(self.path)
        except OSError:
            pass

    # ---- 작업 시작·호출·끝 ----
    def begin(self, agent: str, prompt: str, start: float, key: str = "") -> None:
        with self._lock:
            self._finish(agent, start)
            self._cur[agent] = {"id": uuid.uuid4().hex, "agent": agent, "key": key, "prompt": _short(prompt, 120),
                                "start": start, "end": 0.0, "stopped": False, "reqs": {}}

    def set_prompt(self, agent: str, prompt: str) -> None:
        with self._lock:
            if agent in self._cur:
                self._cur[agent]["prompt"] = _short(prompt, 120)

    def add(self, agent: str, key: str, model: str, u: dict) -> None:
        with self._lock:
            t = self._cur.get(agent)
            if t:
                t["reqs"][key] = (model, u)

    def end(self, agent: str, at: float, stopped: bool = False) -> None:
        with self._lock:
            if agent in self._cur:
                self._cur[agent]["stopped"] = stopped
                self._finish(agent, at)

    def _finish(self, agent: str, at: float) -> None:
        t = self._cur.pop(agent, None)
        if not t:
            return
        t["end"] = t["end"] or at
        self._last[agent] = t
        self._refresh_rate()
        r = self._record(t)
        for i, old in enumerate(self._records):
            if old.get("id") == r["id"]:
                self._records[i] = r
                break
        else:
            self._records.append(r)
            mine = [x for x in self._records if x.get("agent") == agent]
            if len(mine) > self.KEEP:
                self._records.remove(mine[0])
        self._ver[agent] = self._ver.get(agent, 0) + 1
        self._save()

    def _record(self, t: dict) -> dict:
        reqs = list(t["reqs"].values())
        tot = {k: sum(u[k] for _, u in reqs) for k in ("in", "w5", "w1h", "read", "out")}
        costs = [request_usd(m, u) for m, u in reqs]
        usd = None if not reqs or None in costs else sum(costs)
        rate = float(self._rate.get("krw") or self.FALLBACK_KRW)
        return {"id": t["id"], "agent": t["agent"], "prompt": t["prompt"], "start": t["start"],
                "sec": max(0, round(t["end"] - t["start"])), "stopped": t["stopped"],
                "tokens": sum(tot.values()) if reqs else None,
                "input": tot["in"], "cache_write": tot["w5"] + tot["w1h"], "cache_read": tot["read"], "output": tot["out"],
                "models": sorted({str(m) for m, _ in reqs}), "usd": usd,
                "krw": None if usd is None else usd * rate, "rate": rate}

    def krw(self) -> float:
        self._refresh_rate()
        return float(self._rate.get("krw") or self.FALLBACK_KRW)

    def current(self, agent: str) -> dict | None:
        with self._lock:
            t = self._cur.get(agent)
            if not t or t["end"]:
                return None
            return {"start": t["start"], "tokens": sum(sum(u[k] for k in ("in", "w5", "w1h", "read", "out")) for _, u in t["reqs"].values())}

    def version(self, agent: str) -> int:
        return self._ver.get(agent, 0)

    def list(self, agent: str, limit: int = 100) -> list:
        with self._lock:
            return [r for r in self._records if r.get("agent") == agent][-limit:][::-1]

    def close(self, agent: str) -> None:
        """대화를 끄거나 바꿀 때: 하던 작업이 있으면 '멈춤'으로 남긴다."""
        with self._lock:
            if agent == "claude":
                self.behind = 0
            t = self._cur.get(agent)
            if t:
                if agent == "claude":
                    self._claude_read()
                if not t["end"]:
                    t["stopped"] = True
                self._finish(agent, time.time())

    # ---- Claude: 대화 기록(jsonl)과 하위 작업 기록 ----
    def claude_event(self, o: dict, now: float) -> None:
        name, path, key = o.get("hook_event_name"), o.get("transcript_path"), str(o.get("prompt_id") or "")
        with self._lock:
            if path and self._claude.get("path") != path:
                self.close("claude")
                main = Path(path)
                subs = main.with_suffix("") / "subagents"
                self._claude = {"path": path, "main": Tail(main, from_end=True), "subs": subs, "seen": set(),
                                "tails": {f: Tail(f, from_end=True) for f in subs.rglob("*.jsonl")}}
            if name == "UserPromptSubmit":
                self.behind = 0   # 답이 끝날 때 남은 수를 다시 받는다
                if "claude" in self._cur:
                    self._claude_read()
                prompt = str(o.get("prompt") or "")
                self.begin("claude", "하위 작업 결과 이어받기" if prompt.lstrip().startswith("<task-notification") else prompt, now, key)
            elif name == "Stop":
                self.behind = self.running_behind(o)
                t = self._last.get("claude")
                if "claude" not in self._cur and t and key and t["key"] == key:
                    self._cur["claude"] = t   # 끝난 줄 알았는데 이어서 일한 경우: 같은 기록을 고쳐 쓴다
                if "claude" in self._cur:
                    self._cur["claude"].update(end=now, stopped=False)

    @staticmethod
    def running_behind(o: dict) -> int:
        """뒤에서 도는 하위 작업 수. 셸 명령은 개발 서버처럼 끝나지 않는 것이 있어 세지 않는다."""
        return sum(1 for b in o.get("background_tasks") or [] if isinstance(b, dict)
                   and b.get("status") == "running" and b.get("type") != "shell")

    def claude_poll(self, now: float) -> bool:
        """새 토큰을 읽는다. 사용자가 Esc로 멈춘 것을 이번에 알아냈으면 True."""
        with self._lock:
            t = self._cur.get("claude")
            if not t:
                return False
            was = t["stopped"]
            self._claude_read()
            if t["end"] and now - t["end"] >= self.SETTLE:
                self._finish("claude", now)
            return t["stopped"] and not was

    def _claude_read(self) -> None:
        c = self._claude
        if not c:
            return
        for f in c["subs"].rglob("*.jsonl"):
            c["tails"].setdefault(f, Tail(f, from_end=False))
        for tail in (c["main"], *c["tails"].values()):
            for line in tail.new_lines():
                if b'"usage"' in line or b'"promptId"' in line or b"[Request interrupted by user" in line:
                    self._claude_line(line, tail is c["main"])

    def _claude_line(self, line: bytes, main: bool) -> None:
        try:
            o = json.loads(line)
        except ValueError:
            return
        m = o.get("message") if isinstance(o, dict) else None
        t, seen = self._cur.get("claude"), self._claude["seen"]
        if not t or not isinstance(m, dict):
            return
        ts = _iso_ts(o.get("timestamp"))
        if o.get("type") == "user" and main:
            if t["key"] and o.get("promptId") == t["key"] and ts and ts < t["start"]:
                t["start"] = ts   # 화면이 알아챈 때가 아니라 실제로 보낸 때부터 잰다
            c = m.get("content")
            texts = [c] if isinstance(c, str) else [b.get("text") for b in c or [] if isinstance(b, dict) and b.get("type") == "text"]
            if ts >= t["start"] and any(str(x).startswith("[Request interrupted by user") for x in texts):
                t.update(end=ts, stopped=True)
        elif o.get("type") == "assistant" and isinstance(m.get("usage"), dict) and m.get("model") != "<synthetic>":
            mid, u = str(m.get("id") or o.get("uuid")), m["usage"]
            if mid in seen and mid not in t["reqs"]:
                return   # 앞 작업에서 이미 센 호출
            seen.add(mid)
            cc = u.get("cache_creation") or {}
            w1h = int(cc.get("ephemeral_1h_input_tokens") or 0)
            # 같은 호출이 여러 줄로 나뉘어 써지므로 ID마다 마지막 값 하나만 센다
            t["reqs"][mid] = (m.get("model"), {
                "in": int(u.get("input_tokens") or 0), "w1h": w1h,
                "w5": max(0, int(u.get("cache_creation_input_tokens") or 0) - w1h),
                "read": int(u.get("cache_read_input_tokens") or 0), "out": int(u.get("output_tokens") or 0),
                "fast": u.get("speed") == "fast"})


def agy_usage(cid: str, after: int, only_max: bool = False):
    """agy 대화 파일의 AI 호출별 토큰. only_max면 마지막 호출 번호만.
    공개된 형식이 아니라서(번호로만 된 protobuf) 모양이 다르면 빈 목록을 돌려준다."""
    import sqlite3
    f = HOME / ".gemini" / "antigravity-cli" / "conversations" / f"{cid}.db"
    if not f.exists():
        return -1 if only_max else []

    def fields(b: bytes) -> dict:
        def varint(i):
            r = s = 0
            while True:
                x = b[i]
                i += 1
                r |= (x & 127) << s
                s += 7
                if x < 128:
                    return r, i
        out, i = {}, 0
        while i < len(b):
            k, i = varint(i)
            w = k & 7
            if w == 0:
                v, i = varint(i)
            elif w == 2:
                n, i = varint(i)
                v, i = b[i:i + n], i + n
            elif w in (1, 5):
                v, i = None, i + (8 if w == 1 else 4)
            else:
                raise ValueError("protobuf")
            out.setdefault(k >> 3, v)
        return out

    try:
        con = sqlite3.connect(f"file:{f}?mode=ro", uri=True, timeout=2)
        try:
            if only_max:
                v = con.execute("select max(idx) from gen_metadata").fetchone()[0]
                return -1 if v is None else v
            rows = con.execute("select idx, data from gen_metadata where idx > ? order by idx", (after,)).fetchall()
        finally:
            con.close()
    except Exception:
        return -1 if only_max else []
    out = []
    for idx, data in rows:
        try:
            g = fields(fields(data)[1])
            u, model = fields(g[4]), g[19].decode()
            n = [int(u.get(k) or 0) for k in (2, 5, 3)]   # 새 입력, 캐시 읽기, 출력(생각 포함)
            if max(n) < 20_000_000:
                out.append((idx, model, {"in": n[0], "read": n[1], "out": n[2], "w5": 0, "w1h": 0}))
        except Exception:
            continue
    return out


class CardUse:
    """멀티에이전트 카드 한 장이 지금(또는 방금 끝난) 작업에 쓴 토큰. 대화 기록을 읽기만 한다.
    호출마다 시각을 적어 두고, 작업을 시작한 뒤의 것만 더한다."""

    def __init__(self, ai: str, sid: str, path: Path) -> None:
        self.ai, self.sid, self.path = ai, sid, path
        self.asked = 0.0                    # 마지막으로 일을 시킨 때
        self._calls: dict[str, tuple] = {}  # 호출 ID → (시각, 모델, 사용량)
        self._main = Tail(path, from_end=False)
        self._subs: dict[Path, Tail] = {}
        self._model, self._tot, self._seen = None, {}, -1

    def read(self) -> None:
        if self.ai == "claude":
            for f in (self.path.with_suffix("") / "subagents").rglob("*.jsonl"):
                self._subs.setdefault(f, Tail(f, from_end=False))
            for tail in (self._main, *self._subs.values()):
                for line in tail.new_lines():
                    if b'"usage"' in line or b'"promptId"' in line and b'"tool_result"' not in line:
                        self._claude(line, tail is self._main)
        elif self.ai == "codex":
            for line in self._main.new_lines():
                if b'"token_count"' in line or b'"turn_context"' in line or b'"task_started"' in line:
                    self._codex(line)
        else:
            self._gemini()

    @staticmethod
    def _row(line: bytes) -> dict:
        try:
            o = json.loads(line)
        except ValueError:
            return {}
        return o if isinstance(o, dict) else {}

    def _claude(self, line: bytes, main: bool) -> None:
        o = self._row(line)
        m, ts = o.get("message"), _iso_ts(o.get("timestamp"))
        if not isinstance(m, dict):
            return
        if o.get("type") == "assistant" and isinstance(m.get("usage"), dict) and m.get("model") != "<synthetic>":
            u, mid = m["usage"], str(m.get("id") or o.get("uuid"))
            w1h = int((u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0)
            # 같은 호출이 여러 줄로 나뉘어 써지므로 시각은 처음 것, 토큰은 마지막 것을 쓴다
            self._calls[mid] = (self._calls.get(mid, (ts,))[0], m.get("model"), {
                "in": int(u.get("input_tokens") or 0), "w1h": w1h,
                "w5": max(0, int(u.get("cache_creation_input_tokens") or 0) - w1h),
                "read": int(u.get("cache_read_input_tokens") or 0), "out": int(u.get("output_tokens") or 0),
                "fast": u.get("speed") == "fast"})
        elif o.get("type") == "user" and main and not o.get("isMeta"):
            c = m.get("content")
            text = c if isinstance(c, str) else " ".join(str(b.get("text") or "") for b in c or [] if isinstance(b, dict))
            if text.strip() and not text.startswith(("[Request interrupted", "<local-command")):
                self.asked = ts

    def _codex(self, line: bytes) -> None:
        o = self._row(line)
        p, ts = o.get("payload") or {}, _iso_ts(o.get("timestamp"))
        if o.get("type") == "turn_context":
            self._model = p.get("model") or self._model
        elif p.get("type") == "task_started":
            self.asked = ts
        elif p.get("type") == "token_count":
            info = p.get("info") or {}
            tot, last = info.get("total_token_usage") or {}, info.get("last_token_usage") or {}
            if not tot or tot == self._tot:
                return
            keys = ("input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens")
            d = [int(tot.get(k) or 0) - int(self._tot.get(k) or 0) for k in keys]
            if min(d) < 0:   # 누적이 다시 시작된 경우
                d = [int(last.get(k) or 0) for k in keys]
            self._tot = tot
            self._calls[str(len(self._calls))] = (ts, self._model, {"in": max(0, d[0] - d[1] - d[2]), "read": d[1], "w5": d[2], "w1h": 0, "out": d[3]})

    def _gemini(self) -> None:
        # 토큰 기록에는 시각이 없어, 같은 순서로 남는 대화 기록의 응답 시각을 쓴다
        for line in self._main.new_lines():
            o = self._row(line)
            if o.get("type") == "USER_INPUT":
                self.asked = _iso_ts(o.get("created_at"))
            elif o.get("type") == "PLANNER_RESPONSE":
                self._subs[len(self._subs)] = _iso_ts(o.get("created_at"))
        # 마지막 하나는 값이 늦게 채워질 수 있어 다시 읽는다
        for idx, model, u in agy_usage(self.sid, self._seen - 1):
            at = self._subs.get(idx) or self._calls.get(str(idx), (time.time(),))[0]
            self._calls[str(idx)] = (at, model, u)
            self._seen = max(self._seen, idx)

    def total(self, since: float, krw: float) -> dict | None:
        got = [(m, u) for ts, m, u in self._calls.values() if ts >= since]
        if not got:
            return None
        tot = {k: sum(u[k] for _, u in got) for k in ("in", "w5", "w1h", "read", "out")}
        costs = [request_usd(m, u) for m, u in got]
        return {"tokens": sum(tot.values()), "input": tot["in"], "cache_write": tot["w5"] + tot["w1h"], "cache_read": tot["read"],
                "output": tot["out"], "krw": None if None in costs else sum(costs) * krw}


class KeepAwake:
    """'닫아도 계속 작업' 버튼: 켜 두면 맥 뚜껑을 닫아도 잠들지 않는다 (pmset disablesleep).

    켤 때 한 번 맥 비밀번호를 받아 관리자 권한의 작은 감시 스크립트를 띄운다. 스크립트는 켬 파일이 있는 동안만
    잠자기를 막고, 아래 중 하나면 스스로 원래대로 돌린 뒤 끝난다. 그래서 끌 때는 비밀번호가 필요 없다.
      - 켬 파일이 지워짐(버튼을 끔 · 작업이 모두 끝남 · 앱을 끔)   - 앱이 갑자기 꺼짐   - 배터리로 20% 미만
    비밀번호는 macOS 창이 직접 받는다. 앱은 보거나 저장하지 않는다."""

    LOW = 20       # 배터리(%)가 이보다 낮아지면 끈다
    GRACE = 60     # 작업이 모두 끝난 채 이만큼(초) 지나면 끈다
    PMSET = "/usr/bin/pmset"
    SCRIPT = r"""
export LC_ALL=C PATH=/usr/bin:/bin:/usr/sbin:/sbin
off() {
  @PMSET@ -a disablesleep 0
  sleep 3
  # 뚜껑이 닫혀 있고 외부 모니터도 없으면 바로 재운다
  if ioreg -r -k AppleClamshellState -d 1 | grep -q '"AppleClamshellState" = Yes'; then
    d=$(system_profiler SPDisplaysDataType)
    all=$(printf '%s\n' "$d" | grep -c 'Online: Yes')
    own=$(printf '%s\n' "$d" | grep -c 'Connection Type: Internal')
    [ "$all" -le "$own" ] && @PMSET@ sleepnow
  fi
}
trap '' HUP
trap 'off; exit 0' TERM INT
@PMSET@ -a disablesleep 1 || exit 1
while [ -e @FLAG@ ] && [ "$(ps -o lstart= -p @PID@)" = @START@ ]; do
  b=$(@PMSET@ -g batt)
  case "$b" in *"'Battery Power'"*)
    p=$(printf '%s\n' "$b" | sed -n 's/.*[^0-9]\([0-9][0-9]*\)%.*/\1/p' | head -1)
    [ -n "$p" ] && [ "$p" -lt @LOW@ ] && break ;;
  esac
  sleep 2
done
off
"""

    def __init__(self, folder: Path, busy) -> None:
        self._dir, self._busy = folder, busy   # busy(): 돌아가는 작업이 있는지
        self._lock = threading.Lock()
        self._flag: Path | None = None
        self._note, self._pending = "", False
        self._read_at, self._read_on = 0.0, False
        self._activity = None
        for f in folder.glob("awake-*"):       # 지난번에 갑자기 꺼지며 남은 켬 파일
            f.unlink(missing_ok=True)

    def _pmset(self, what: str = "") -> str:
        try:
            return subprocess.run([self.PMSET, "-g", *([what] if what else [])], capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.SubprocessError):
            return ""

    def _is_on(self, fresh: bool = False) -> bool:
        if fresh or time.time() - self._read_at > 2:
            self._read_on = bool(re.search(r"SleepDisabled\s+1", self._pmset()))
            self._read_at = time.time()
        return self._read_on

    def _low(self) -> bool:
        b = self._pmset("batt")
        m = re.search(r"(\d+)%", b)
        return "'Battery Power'" in b and bool(m) and int(m.group(1)) < self.LOW

    def _wait(self, on: bool, sec: float) -> bool:
        end = time.time() + sec
        while self._is_on(fresh=True) != on:
            if time.time() > end:
                return False
            time.sleep(0.3)
        return True

    def _admin(self, shell: str, why: str) -> str:
        """맥 비밀번호 창을 띄우고 관리자 권한으로 실행한다. 잘되면 빈 문자열, 아니면 이유."""
        q = lambda s: '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
        r = subprocess.run(["/usr/bin/osascript", "-e", f"do shell script {q(shell)} with prompt {q(why)} with administrator privileges"],
                           capture_output=True, text=True)
        if r.returncode == 0:
            return ""
        return "취소했습니다" if "-128" in r.stderr else "관리자 권한을 받지 못해 바꾸지 못했습니다"

    def _shell(self, flag: Path) -> str:
        pid = os.getpid()
        start = subprocess.run(["/bin/ps", "-o", "lstart=", "-p", str(pid)], capture_output=True, text=True,
                               env={"LC_ALL": "C"}).stdout.rstrip("\n")
        s = self.SCRIPT
        # ps 결과의 뒤 공백은 셸의 $( )가 지우지 않으므로 그대로 비교한다
        for k, v in (("@PMSET@", shlex.quote(self.PMSET)), ("@FLAG@", shlex.quote(str(flag))), ("@PID@", str(pid)),
                     ("@START@", shlex.quote(start)), ("@LOW@", str(self.LOW))):
            s = s.replace(k, v)
        return f"/bin/sh -c {shlex.quote(s)} >/dev/null 2>&1 </dev/null &"

    def state(self) -> dict:
        on = self._is_on()
        return {"on": on, "own": on and self._flag is not None, "pending": self._pending, "note": self._note}

    def set(self, on: bool) -> dict:
        if not self._pending:   # 비밀번호 창이 떠 있는 동안 또 누른 것은 무시한다
            self._pending = True
            try:
                with self._lock:
                    self._note = self._turn_on() if on else self._turn_off("")
            finally:
                self._pending = False
        return self.state()

    def _turn_on(self) -> str:
        if self._is_on(fresh=True):
            return ""
        if self._low():
            return f"배터리가 {self.LOW}%보다 적어 켤 수 없습니다. 충전기를 꽂아 주세요"
        self._dir.mkdir(parents=True, exist_ok=True)
        flag = self._dir / f"awake-{uuid.uuid4().hex}"
        flag.touch()
        err = self._admin(self._shell(flag), "뚜껑을 닫아도 작업이 계속되도록 맥의 잠자기를 잠시 끕니다.")
        if not err and not self._wait(True, 6):
            err = "잠자기 설정이 바뀌지 않았습니다"
        if err:
            flag.unlink(missing_ok=True)
            return err
        self._flag = flag
        self._nap(False)
        threading.Thread(target=self._watch, args=(flag,), daemon=True).start()
        return ""

    def _turn_off(self, why: str, ask: bool = True) -> str:
        flag, self._flag = self._flag, None
        self._nap(True)
        if flag:
            flag.unlink(missing_ok=True)
            if self._wait(False, 8):
                return why
        elif not self._is_on(fresh=True):
            return why
        if not ask:
            return "자동으로 끄지 못했습니다. 버튼을 눌러 꺼 주세요"
        # 이 앱이 켠 것이 아니거나(터미널에서 직접 켬) 감시 스크립트가 사라진 경우
        return self._admin(f"{self.PMSET} -a disablesleep 0", "맥이 다시 잠들 수 있게 되돌립니다.") or (why if self._wait(False, 5) else "잠자기 설정이 바뀌지 않았습니다")

    def _watch(self, flag: Path) -> None:
        """작업이 모두 끝났는지 본다. 켤 때 도는 작업이 없었으면 작업이 시작될 때까지 기다린다."""
        seen, idle = False, 0.0
        while self._flag == flag:
            time.sleep(2)
            try:
                busy = self._busy()
            except Exception:
                busy = True   # 알 수 없으면 끄지 않는다
            now = time.time()
            if busy:
                seen, idle = True, 0.0
            elif seen:
                idle = idle or now
            with self._lock:
                if self._flag != flag:
                    return
                if not self._is_on(fresh=True):   # 감시 스크립트가 먼저 껐다
                    self._flag = None
                    flag.unlink(missing_ok=True)
                    self._nap(True)
                    self._note = "배터리가 부족해 자동으로 껐습니다" if self._low() else "잠자기 방지가 꺼졌습니다"
                elif idle and now - idle >= self.GRACE:
                    self._note = self._turn_off("작업이 모두 끝나 자동으로 껐습니다", ask=False)

    def _nap(self, allow: bool) -> None:
        """켜 둔 동안에는 화면이 안 보여도 macOS가 이 앱을 느리게 만들지 않게 한다 (App Nap)."""
        try:
            from Foundation import NSProcessInfo
            info = NSProcessInfo.processInfo()
            if self._activity is not None:
                info.endActivity_(self._activity)
                self._activity = None
            if not allow:
                self._activity = info.beginActivityWithOptions_reason_(0x00FFFFFF, "뚜껑을 닫아도 작업 계속")
        except Exception:
            pass

    def stop(self) -> None:
        """앱을 끌 때: 켬 파일만 지우면 감시 스크립트가 되돌린다."""
        flag, self._flag = self._flag, None
        if flag:
            flag.unlink(missing_ok=True)


class Term:
    """에이전트 하나의 가상 터미널(pty)."""

    def __init__(self, api: "Api", agent: str) -> None:
        self.api, self.agent = api, agent
        self.pid, self.fd = 0, -1

    def spawn(self, exe: str, args: list[str], cwd: Path, env: dict, cols: int, rows: int) -> None:
        self.stop()
        pid, fd = pty.fork()
        if pid == 0:  # 자식 프로세스: 에이전트 프로그램으로 바뀐다
            try:
                os.chdir(cwd)
                os.execve(exe, args, env)
            finally:
                os._exit(127)
        self.pid, self.fd = pid, fd
        self.resize(cols, rows)
        threading.Thread(target=self._pump, args=(pid, fd), daemon=True).start()

    def write(self, data: str) -> None:
        if self.fd >= 0:
            try:
                os.write(self.fd, data.encode("utf-8"))
            except OSError:
                pass

    def resize(self, cols: int, rows: int) -> None:
        if self.fd >= 0 and cols > 0 and rows > 0:
            try:
                fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", int(rows), int(cols), 0, 0))
            except OSError:
                pass

    def _pump(self, pid: int, fd: int) -> None:
        """프로그램 출력 → 화면. 짧게 모아서 한 번에 보낸다."""
        tag = json.dumps(self.agent)
        while True:
            try:
                r, _, _ = select.select([fd], [], [], 0.5)
            except (OSError, ValueError):
                break
            if not r:
                if self.pid != pid:
                    break
                continue
            buf = b""
            try:
                buf = os.read(fd, 65536)
                time.sleep(0.008)
                while buf and select.select([fd], [], [], 0)[0] and len(buf) < 262144:
                    more = os.read(fd, 65536)
                    if not more:
                        break
                    buf += more
            except OSError:
                pass
            if not buf:
                break
            if self.pid == pid:
                self.api._js("AXT.feed(%s,%s)" % (tag, json.dumps(base64.b64encode(buf).decode())))
        code = 0
        try:
            _, status = os.waitpid(pid, 0)
            code = os.waitstatus_to_exitcode(status)
        except ChildProcessError:
            pass
        try:
            os.close(fd)
        except OSError:
            pass
        if self.pid == pid:
            self.pid, self.fd = 0, -1
            self.api._js("AXT.exited(%s,%d)" % (tag, code))

    def stop(self) -> None:
        pid = self.pid
        self.pid, self.fd = 0, -1
        if not pid:
            return
        for sig in (signal.SIGHUP, signal.SIGTERM):
            try:
                os.killpg(pid, sig)
            except ProcessLookupError:
                return
            except PermissionError:
                try:
                    os.kill(pid, sig)
                except ProcessLookupError:
                    return
            time.sleep(0.3)


AGENTS = ("claude", "codex", "gemini")
EFFORTS = ("low", "medium", "high", "xhigh", "max")
CODEX_MODES = {  # 화면의 모드 → codex 실행 옵션
    "read-only": ["-s", "read-only", "-a", "on-request"],
    "auto": ["-s", "workspace-write", "-a", "on-request"],
    "full": ["-s", "danger-full-access", "-a", "never"],
}
GEMINI_MODES = ("accept-edits", "auto", "plan")   # Antigravity CLI(agy)의 --mode 값
GEMINI_FALLBACK: list = []   # agy 모델 목록은 로그인 뒤 `agy models`로 받는다 (못 받으면 기본 모델만)

# 도구 이름 → 화면 표시용 이름 (Claude 이름에 맞춰서 화면 코드를 같이 쓴다)
GEMINI_TOOLS = {"run_shell_command": "Bash", "read_file": "Read", "read_many_files": "Read", "write_file": "Write",
                "replace": "Edit", "edit": "Edit", "glob": "Glob", "search_file_content": "Grep", "grep": "Grep",
                "google_web_search": "WebSearch", "web_fetch": "WebFetch", "list_directory": "Glob"}


class News:
    """News 화면: 쓰는 사람이 알아야 할 소식(새 모델, 새 기능, 장애)만 골라 news.json에 저장한다.
    칸마다 출처가 여러 개다.
    - blog: 회사 공식 블로그 (Claude는 RSS가 없어 anthropic.com/news 페이지 안의 글 정보에서 뽑는다.
      회사가 페이지 구조를 바꾸면 _anthropic만 고치면 된다.)
    - release: CLI 업데이트 기록 (GitHub 릴리스 API, 정식 버전만. 알파·나이틀리·프리뷰는 뺀다)
    - status: 공식 상태 페이지의 장애 기록 (최근 STATUS_DAYS일만)
    Meta 뉴스룸은 회사 전체 소식이라 AI 관련 제목만 먼저 고른다.
    설치된 Claude Code(`claude -p`, Haiku 모델)가 글마다
    - 분류(cat): model(새 모델) / feature(새 기능·사용법 변화) / incident(장애·보안 사고) / other(그 밖)
      incident는 장애 기록(status)에서 온 글에만 남기고, 블로그 글이 incident로 나오면 other로 바꾼다
    - 한국어(ko): 블로그·장애는 제목 번역, 업데이트 기록은 새로 생긴 것을 한 줄로 요약
    을 붙인다. 결과는 news.json의 "info"에 주소별로 저장해 다시 묻지 않는다.
    other는 화면(app.js)에서 숨긴다. 분류에 실패한 글은 숨기지 않고 영어 제목 그대로 보인다.
    언제 받을지(오전 10시 등)는 화면(app.js)이 정한다."""

    FILE = APP_DIR / "news.json"
    UA = "Mozilla/5.0 (Macintosh) local-ax-hub"
    GH = "https://api.github.com/repos/%s/releases?per_page=40"
    SOURCES = {
        "claude": [
            ("blog", "https://www.anthropic.com/news"),
            ("release", "anthropics/claude-code", "Claude Code"),
            ("status", "https://status.claude.com/history.rss"),
        ],
        "codex": [
            ("blog", "https://openai.com/news/rss.xml"),
            ("release", "openai/codex", "Codex CLI"),
            ("status", "https://status.openai.com/history.rss"),
        ],
        "gemini": [
            ("blog", "https://blog.google/products/gemini/rss/"),
            ("release", "google-gemini/gemini-cli", "Gemini CLI"),
        ],
        # 아래 "다른 AI 소식" 칸
        "meta": [("blog", "https://about.fb.com/news/feed/")],  # Meta 뉴스룸 전체 → AI 관련 제목만 고른다
        "mistral": [("blog", "https://mistral.ai/rss.xml")],
        "hf": [("blog", "https://huggingface.co/blog/feed.xml")],
    }
    KIND_NAME = {"blog": "블로그", "release": "업데이트 기록", "status": "장애 기록"}
    LIMIT = {"blog": 15, "release": 6, "status": 5}
    STATUS_DAYS = 30
    PRE = r"alpha|beta|nightly|preview|rc\d*\b"
    META_AI = r"\b(ai|muse|llama|models?|superintelligence|msl|agents?)\b"
    CATS = ("model", "feature", "incident", "other")

    MODEL = "claude-haiku-5-5"
    BATCH = 20
    PROMPT = (
        "You sort AI company news for a person who uses Claude Code, Codex CLI, Gemini CLI and the chat apps every day. "
        "They want to know only: new AI models, new features/commands/skills/settings or changes in how a product works "
        "(including pricing and usage limits), and outages or security incidents.\n"
        "Below is a JSON array of items. Each has id, kind (blog, release, status), title and sometimes text.\n"
        "For each item give:\n"
        '- "cat": "model" (a new AI model or model version becomes available), '
        '"feature" (something new the user can use, or a change in how a product works), '
        '"incident" (outage, errors, degraded service, security incident), or '
        '"other" (research papers, partnerships, funding, hiring, policy, events, customer stories, opinion). '
        'A release whose text has only bug fixes, refactors, dependency bumps or chores is "other". '
        '"incident" is only for a service problem that affects users now or recently; a research or policy write-up about an incident is "other". '
        'Posts that tell how something was built, case studies and stories of how people use a product are "other", '
        'unless they announce something new the user can use.\n'
        '- "ko": for blog and status items, a natural Korean translation of the title. '
        "For release items, one short Korean line (at most 70 characters) naming the most useful new things from text; "
        'if it is only bug fixes, write "버그 수정".\n'
        "Keep product, model, company and command names (Claude, Claude Code, Gemini, GPT, ChatGPT, Codex, OpenAI, Anthropic, Google, /commands) as they are.\n"
        'Reply with only a JSON array with one {"id": ..., "cat": ..., "ko": ...} object per item, copying each item\'s id, nothing else.\n\n'
    )

    def __init__(self, path: str = "") -> None:
        self._lock = threading.Lock()
        self._path = path  # claude 명령을 찾을 PATH
        try:
            self._data = json.loads(self.FILE.read_text(encoding="utf-8"))
        except Exception:
            self._data = {"fetched_at": 0, "items": {}, "errors": {}}

    def get(self) -> dict:
        return self._data

    def urls(self) -> set[str]:
        return {i["url"] for lst in self._data.get("items", {}).values() for i in lst}

    def refresh(self) -> dict:
        with self._lock:  # 버튼을 여러 번 눌러도 한 번만 받는다
            jobs = [(k, s) for k, srcs in self.SOURCES.items() for s in srcs]
            with ThreadPoolExecutor(len(jobs)) as ex:
                res = list(ex.map(lambda j: self._fetch_one(*j), jobs))
            old = self._data.get("items", {})
            items, errors = {}, {}
            for key, srcs in self.SOURCES.items():
                lst, bad = [], []
                for (k, src), (got, err) in zip(jobs, res):
                    if k != key:
                        continue
                    if err is None:
                        lst += got  # 최근 장애가 없으면 빈 목록이어도 정상
                    else:
                        bad.append(self.KIND_NAME[src[0]])
                        # 못 받은 출처는 이전에 받아 둔 글을 그대로 쓴다
                        lst += [i for i in old.get(key, []) if i.get("kind", "blog") == src[0]]
                if bad:
                    errors[key] = ("가져오지 못했습니다" if len(bad) == len(srcs)
                                   else "일부 출처를 받지 못했습니다 (" + ", ".join(bad) + ")")
                lst.sort(key=lambda x: x["date"], reverse=True)
                items[key] = lst
            # 모두 실패했으면(인터넷 끊김 등) 받은 시각을 그대로 둬서 다음 확인 때 다시 받게 한다
            ok = sum(1 for _, e in res if e is None) > 0
            fetched = time.time() if ok else self._data.get("fetched_at", 0)
            # 분류·한국어: 저장된 결과에 없는 글만 Haiku에게 맡긴다
            info = dict(self._data.get("info", {}))
            todo = list({i["url"]: i for lst in items.values() for i in lst if i["url"] not in info}.values())
            if todo:
                info.update(self._classify(todo))
            urls = {i["url"] for lst in items.values() for i in lst}
            info = {u: v for u, v in info.items() if u in urls}  # 지금 목록에 없는 결과는 버린다
            for lst in items.values():
                for i in lst:
                    i.pop("text", None)
                    i.pop("ko", None)
                    i.pop("cat", None)
                    v = info.get(i["url"])
                    if v:
                        i["ko"], i["cat"] = v["ko"], v["cat"]
                        # 장애 표시는 공식 장애 기록에서 온 글에만 붙인다 (Haiku가 블로그 글을 장애로 잘못 고르는 일이 있어서)
                        if i.get("kind") == "status":
                            i["cat"] = "incident"
                        elif i["cat"] == "incident":
                            i["cat"] = "other"
            self._data = {"fetched_at": fetched, "items": items, "errors": errors, "info": info}
            try:
                APP_DIR.mkdir(parents=True, exist_ok=True)
                self.FILE.write_text(json.dumps(self._data, ensure_ascii=False), encoding="utf-8")
            except OSError:
                pass
            return self._data

    def _classify(self, items: list[dict]) -> dict:
        """글 목록 → {주소: {"cat", "ko"}}. 실패한 묶음은 빠진다 (영어 그대로, 숨기지 않고 보이게)."""
        exe = shutil.which("claude", path=self._path or None)
        if not exe or not items:
            return {}
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))

        def run(batch: list[dict]) -> dict:
            # 순서가 밀려 다른 글의 번역이 붙지 않게, 번호(id)로 맞춘다
            ask = [{"id": n, "kind": i.get("kind", "blog"), "title": i["title"], "text": i.get("text", "")}
                   for n, i in enumerate(batch)]
            try:
                r = subprocess.run(
                    [exe, "-p", self.PROMPT + json.dumps(ask, ensure_ascii=False),
                     "--model", self.MODEL, "--no-session-persistence", "--tools", ""],
                    cwd=str(APP_DIR), env=env, stdin=subprocess.DEVNULL,
                    capture_output=True, text=True, timeout=180,
                )
                out = r.stdout
                got = json.loads(out[out.index("["): out.rindex("]") + 1])
            except Exception:
                return {}
            if not isinstance(got, list):
                return {}
            res = {}
            for g in got:
                if not isinstance(g, dict) or not isinstance(g.get("id"), int) or not 0 <= g["id"] < len(batch):
                    continue
                if g.get("cat") in self.CATS and isinstance(g.get("ko"), str) and g["ko"].strip():
                    res[batch[g["id"]]["url"]] = {"cat": g["cat"], "ko": g["ko"].strip()}
            return res

        APP_DIR.mkdir(parents=True, exist_ok=True)
        batches = [items[n:n + self.BATCH] for n in range(0, len(items), self.BATCH)]
        out: dict = {}
        with ThreadPoolExecutor(min(4, len(batches))) as ex:
            for r in ex.map(run, batches):
                out.update(r)
        return out

    def _get(self, url: str, limit: int = 5_000_000) -> str:
        req = urllib.request.Request(url, headers={"User-Agent": self.UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.read(limit).decode("utf-8", "replace")

    def _fetch_one(self, key: str, src: tuple):
        import re
        kind = src[0]
        try:
            if kind == "release":
                lst = self._releases(self._get(self.GH % src[1], 50_000_000), src[2])  # Codex는 첨부 파일 정보가 많아 5MB를 넘는다
            else:
                body = self._get(src[1])
                lst = self._anthropic(body) if "anthropic.com" in src[1] else self._rss(body)
                if kind == "status":
                    since = time.strftime("%Y-%m-%d", time.localtime(time.time() - self.STATUS_DAYS * 86400))
                    lst = [i for i in lst if i["date"] >= since]
                    if not lst:
                        return [], None  # 최근 장애가 없는 건 오류가 아니다
            if key == "meta":
                lst = [i for i in lst if re.search(self.META_AI, i["title"], re.I)]
            for i in lst:
                i["kind"] = kind
            if not lst:
                return [], "글을 찾지 못했습니다"
            return lst[: self.LIMIT[kind]], None
        except urllib.error.HTTPError as e:
            return [], f"사이트 응답 오류 ({e.code})"
        except Exception:
            return [], "가져오지 못했습니다 (인터넷 연결 또는 사이트 구조 변경)"

    @staticmethod
    def _plain(html: str, n: int) -> str:
        import re
        t = re.sub(r"<[^>]+>", " ", html or "")
        t = re.sub(r"https?://\S+", "", t)
        return re.sub(r"\s+", " ", t).strip()[:n]

    def _releases(self, body: str, name: str) -> list:
        import re
        out = []
        for r in json.loads(body):
            tag = r.get("name") or r.get("tag_name") or ""
            if r.get("draft") or r.get("prerelease") or re.search(self.PRE, tag, re.I):
                continue
            ver = re.search(r"v?\d+(\.\d+)+", tag)
            try:
                from datetime import datetime
                d = datetime.fromisoformat(r["published_at"].replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d")
            except Exception:
                d = ""
            out.append({"title": f"{name} {ver.group(0) if ver else tag}", "url": r["html_url"], "date": d,
                        "text": self._plain(r.get("body") or "", 1500)})
        return out

    @classmethod
    def _rss(cls, body: str) -> list:
        out = []
        for it in ET.fromstring(body.encode("utf-8")).iter("item"):
            title = (it.findtext("title") or "").strip()
            link = (it.findtext("link") or "").strip()
            if not title or not link.startswith("https://"):
                continue
            try:
                d = parsedate_to_datetime(it.findtext("pubDate") or "").astimezone().strftime("%Y-%m-%d")
            except Exception:
                d = ""
            out.append({"title": title, "url": link, "date": d, "text": cls._plain(it.findtext("description") or "", 300)})
        out.sort(key=lambda x: x["date"], reverse=True)
        return out

    @staticmethod
    def _anthropic(body: str) -> list:
        import re
        s = body.replace('\\"', '"')
        found: dict[str, dict] = {}
        for m in re.finditer(r'"publishedOn":"(\d{4}-\d{2}-\d{2})"', s):
            start = s.rfind('"_type":"', 0, m.start())
            if start < 0:
                continue
            seg = s[start:m.end()]
            title = re.findall(r'"title":"((?:[^"\\]|\\.)*)"', seg)
            slug = re.findall(r'"slug":\{"current":"([a-z0-9-]+)"\}', seg)
            kind = re.findall(r'"articleType":"([a-z]+)"', seg)
            if not title or not slug or slug[-1] in found:
                continue
            path = "research" if (kind and kind[-1] == "research") else "news"
            try:
                t = json.loads('"' + title[-1] + '"')
            except Exception:
                t = title[-1]
            found[slug[-1]] = {"title": t, "url": f"https://www.anthropic.com/{path}/{slug[-1]}", "date": m.group(1)}
        return sorted(found.values(), key=lambda x: x["date"], reverse=True)


class Connectors:
    """업무 묶음(Gmail, Notion): Claude Code에 이미 연결된 claude.ai 커넥터를 `claude -p`(Haiku)로 불러 읽기만 한다.
    - 읽기 도구만 허용(--allowedTools)하고, 권한 모드 dontAsk로 그 밖의 도구는 묻지 않고 거절한다.
      쓰기 도구(메일 보내기·삭제, Notion 수정 등)는 --disallowedTools로 한 번 더 막는다.
    - 받은 목록은 connectors.json에 저장해 다음에 바로 보여 준다."""

    FILE = APP_DIR / "connectors.json"
    MODEL = "claude-haiku-5-5"
    GMAIL = "mcp__claude_ai_Gmail__"
    NOTION = "mcp__claude_ai_Notion__"
    READ = {
        "gmail": [GMAIL + "search_threads"],
        "notion": [NOTION + "notion-list-pages"],
        "notion_search": [NOTION + "notion-search"],
        "notion_page": [NOTION + "notion-fetch"],
    }
    # Notion 목록 칸: 앱 안 이름 → list-pages의 source ("notion"은 예전부터 쓰던 '최근' 칸)
    NOTION_LISTS = {"notion": "recent", "notion_private": "private",
                    "notion_shared": "shared", "notion_favorites": "favorites"}
    BLOCK = ["mcp__claude_ai_Gmail__" + t for t in (
        "send_message", "reply", "forward", "create_draft", "update_draft", "delete_draft",
        "trash_message", "trash_thread", "untrash_message", "untrash_thread",
        "label_message", "label_thread", "unlabel_message", "unlabel_thread", "update_message_labels",
        "create_label", "update_label", "delete_label", "mark_message_spam", "mark_thread_spam",
        "unmark_message_spam", "unmark_thread_spam", "apply_sensitive_message_label",
        "apply_sensitive_thread_label", "download_gmail_attachment")] + ["mcp__claude_ai_Notion__notion-" + t for t in (
        "create-pages", "update-page", "delete-pages", "move-pages", "duplicate-page", "restore-pages",
        "restore-version", "create-database", "delete-databases", "update-data-source", "create-view",
        "update-view", "create-comment", "update-comment", "delete-comment", "set-comment-reaction",
        "set-discussion-resolved", "create-suggested-edit", "resolve-suggested-edit", "create-folder",
        "update-folder", "create-attachment", "create-file-upload", "download-attachment",
        "create-meeting-note", "link-meeting-note-to-calendar-event", "convert-to-meetings-database",
        "convert-page-to-skill", "upload-skill", "download-skill", "update-skill-settings",
        "update-page-favorites", "update-sidebar-tabs", "complete-mcp-setup",
        "calendar-create-events", "calendar-update-events", "calendar-cancel-events")]
    PROMPT = {
        "gmail": (
            'Call the Gmail search_threads tool exactly once with {"query": "in:inbox", "pageSize": 20, '
            '"view": "THREAD_VIEW_SUMMARY"}. Reply with only a JSON array with one element per returned thread, '
            "in the same order, no other text. Each element: {\"from\": sender display name, \"subject\": subject, "
            "\"snippet\": snippet, \"date\": date of the latest message as given, \"unread\": true if its labelIds "
            "contain UNREAD else false, \"url\": the thread viewUrl}. If there are no threads, reply []."
        ),
        # Notion 목록: 결과는 도구가 돌려준 원본을 앱이 직접 읽는다 (모델이 옮겨 적지 않음)
        "notion_list": (
            'Call the Notion list-pages tool with {"source": "SOURCE", "limit": 200}. If its result gives a '
            "cursor for more results, call it again with the same arguments plus that cursor, and repeat, "
            "at most 5 calls in total. Then reply with just OK."
        ),
        "notion_page": (
            "Call the Notion fetch tool exactly once with {\"id\": PAGE}. Then reply with just OK."
        ),
        "notion_search": (
            "Call the Notion search tool exactly once with {\"query\": QUERY, \"page_size\": 20}. Reply with only "
            "a JSON array with one element per returned page or database, in the same order, no other text. Each "
            "element: {\"title\": title, \"url\": URL, \"where\": parent or path if given else \"\"}. "
            "If there are no results, reply []."
        ),
    }
    URL_OK = ("https://mail.google.com/", "https://app.notion.com/", "https://www.notion.so/", "https://notion.so/")

    def __init__(self, path: str = "") -> None:
        self._path = path
        self._lock = threading.Lock()
        try:
            self._data = json.loads(self.FILE.read_text(encoding="utf-8"))
        except Exception:
            self._data = {}
        self._search_urls: set[str] = set()
        self._page_urls: set[str] = set()       # 읽은 Notion 페이지 안의 링크 (브라우저로 열 수 있게)
        self._pages: dict[str, dict] = {}       # 이번에 앱을 켠 뒤 읽은 페이지 (뒤로 가기를 바로 보여 주려고)

    def get(self, kind: str) -> dict:
        return self._data.get(kind) or {"items": [], "fetched_at": 0, "error": ""}

    def urls(self) -> set[str]:
        return ({i.get("url") for v in self._data.values() for i in v.get("items", [])}
                | self._search_urls | self._page_urls)

    def refresh(self, kind: str) -> dict:
        if kind != "gmail" and kind not in self.NOTION_LISTS:
            return {"items": [], "fetched_at": 0, "error": "알 수 없는 항목입니다"}
        with self._lock:
            old = self.get(kind)
            if kind in self.NOTION_LISTS:
                items, err = self._notion_list(self.NOTION_LISTS[kind])
            else:
                items, err = self._run(kind, self.PROMPT[kind])
            if err:
                cur = dict(old, error=err)  # 실패하면 이전 목록은 그대로 둔다
            else:
                cur = {"items": items, "fetched_at": time.time(), "error": ""}
            self._data[kind] = cur
            try:
                APP_DIR.mkdir(parents=True, exist_ok=True)
                self.FILE.write_text(json.dumps(self._data, ensure_ascii=False), encoding="utf-8")
            except OSError:
                pass
            return cur

    def search_notion(self, query: str) -> dict:
        q = (query or "").strip()[:200]
        if not q:
            return {"items": [], "error": ""}
        prompt = self.PROMPT["notion_search"].replace("QUERY", json.dumps(q, ensure_ascii=False))
        items, err = self._run("notion_search", prompt)
        self._search_urls = {i["url"] for i in items}
        return {"items": items, "error": err}

    # ---- Notion: 목록 전부, 페이지 내용 (읽기만) ----
    def _tool_results(self, kind: str, prompt: str, timeout: int) -> tuple[list[str], str]:
        """claude -p를 stream-json으로 돌려, 허용한 읽기 도구가 돌려준 원본 결과 글자들을 모은다."""
        exe = shutil.which("claude", path=self._path or None)
        if not exe:
            return [], "claude 명령을 찾지 못했습니다"
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        allowed = self.READ[kind]
        try:
            APP_DIR.mkdir(parents=True, exist_ok=True)
            r = subprocess.run(
                [exe, "-p", prompt, "--model", self.MODEL, "--no-session-persistence", "--tools", "",
                 "--permission-mode", "dontAsk", "--output-format", "stream-json", "--verbose",
                 "--allowedTools", *allowed, "--disallowedTools", *self.BLOCK],
                cwd=str(APP_DIR), env=env, stdin=subprocess.DEVNULL,
                capture_output=True, text=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            return [], "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요."
        except Exception:
            return [], "Claude를 실행하지 못했습니다"
        ids: set[str] = set()   # 허용한 도구를 부른 호출만 받는다
        out: list[str] = []
        for line in (r.stdout or "").splitlines():
            try:
                o = json.loads(line)
            except Exception:
                continue
            msg = o.get("message") if isinstance(o, dict) else None
            if not isinstance(msg, dict) or not isinstance(msg.get("content"), list):
                continue
            for c in msg["content"]:
                if not isinstance(c, dict):
                    continue
                if o.get("type") == "assistant" and c.get("type") == "tool_use" and c.get("name") in allowed:
                    ids.add(c.get("id"))
                elif o.get("type") == "user" and c.get("type") == "tool_result" and c.get("tool_use_id") in ids \
                        and not c.get("is_error"):
                    cc = c.get("content")
                    if isinstance(cc, list):
                        cc = "".join(x.get("text", "") for x in cc if isinstance(x, dict))
                    if isinstance(cc, str) and cc:
                        out.append(cc)
        if not out:
            return [], "Notion을(를) 읽지 못했습니다. 커넥터 연결 상태를 확인해 주세요."
        return out, ""

    @staticmethod
    def _clean_url(url: str) -> str:
        return url.split("?pvs=")[0] if isinstance(url, str) else ""

    def _notion_list(self, source: str) -> tuple[list, str]:
        texts, err = self._tool_results("notion", self.PROMPT["notion_list"].replace("SOURCE", source), 240)
        if err:
            return [], err
        items, seen = [], set()
        for t in texts:
            try:
                data = json.loads(t)
            except Exception:
                continue
            for p in data.get("results") or [] if isinstance(data, dict) else []:
                if not isinstance(p, dict):
                    continue
                url = self._clean_url(str(p.get("url") or ""))
                if not url.startswith(self.URL_OK) or url in seen:
                    continue
                seen.add(url)
                icon = str(p.get("icon") or "")
                items.append({
                    "title": str(p.get("title") or ""),
                    "url": url,
                    "where": "데이터베이스" if p.get("type") == "database" else "",
                    "icon": icon if icon and not icon.startswith(("/", "http")) else "",
                })
        return items, ""

    def read_notion(self, url: str, fresh: bool = False) -> dict:
        """Notion 페이지 하나의 내용을 읽는다 (읽기 전용). 하위 페이지는 [📄 제목](주소) 링크로 바꾼다."""
        import re
        url = self._clean_url(url or "")
        if not url.startswith(self.URL_OK):
            return {"ok": False, "error": "Notion 페이지 주소가 아닙니다"}
        if not fresh and url in self._pages:
            return self._pages[url]
        texts, err = self._tool_results("notion_page", self.PROMPT["notion_page"].replace(
            "PAGE", json.dumps(url, ensure_ascii=False)), 150)
        if err:
            return {"ok": False, "error": err}
        try:
            data = json.loads(texts[0])
        except Exception:
            data = {"text": texts[0]}
        text = str(data.get("text") or "")
        m = re.search(r"<content>\n?(.*)</content>", text, re.S)
        body = m.group(1) if m else text
        icon = ""
        mi = re.search(r'<page url="[^"]*" icon="([^"]*)"', text)
        if mi and not mi.group(1).startswith(("/", "http")):
            icon = mi.group(1)

        def sub_link(mm, mark):
            return f"[{mark} {' '.join(mm.group(2).split()) or '(제목 없음)'}]({self._clean_url(mm.group(1))})"
        body = re.sub(r'<page url="([^"]+)"[^>]*>(.*?)</page>', lambda mm: sub_link(mm, "📄"), body, flags=re.S)
        body = re.sub(r'<database url="([^"]+)"[^>]*>(.*?)</database>', lambda mm: sub_link(mm, "🗃"), body, flags=re.S)
        body = re.sub(r"<empty-block\s*/>", "", body)
        # 본문 안 링크는 누르면 열 수 있게 기억해 둔다
        for link in re.findall(r"\]\((https?://[^)\s]+)\)", body):
            self._page_urls.add(link)
        res = {"ok": True, "url": url, "title": str(data.get("title") or ""), "icon": icon,
               "markdown": body.strip(), "edited": str(data.get("page_last_edited_at") or "")}
        self._page_urls.add(url)
        self._pages[url] = res
        return res

    def _run(self, kind: str, prompt: str):
        exe = shutil.which("claude", path=self._path or None)
        if not exe:
            return [], "claude 명령을 찾지 못했습니다"
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        try:
            APP_DIR.mkdir(parents=True, exist_ok=True)
            r = subprocess.run(
                [exe, "-p", prompt, "--model", self.MODEL, "--no-session-persistence", "--tools", "",
                 "--permission-mode", "dontAsk",
                 "--allowedTools", *self.READ[kind], "--disallowedTools", *self.BLOCK],
                cwd=str(APP_DIR), env=env, stdin=subprocess.DEVNULL,
                capture_output=True, text=True, timeout=120,
            )
        except subprocess.TimeoutExpired:
            return [], "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요."
        except Exception:
            return [], "Claude를 실행하지 못했습니다"
        out = r.stdout or ""
        try:
            raw = json.loads(out[out.index("["): out.rindex("]") + 1])
        except Exception:
            name = "Gmail" if kind == "gmail" else "Notion"
            return [], f"{name}을(를) 읽지 못했습니다. 커넥터 연결 상태를 확인해 주세요."
        items = []
        for i in raw if isinstance(raw, list) else []:
            if not isinstance(i, dict):
                continue
            url = str(i.get("url") or "")
            if not url.startswith(self.URL_OK):
                url = ""
            it = {k: (str(v) if not isinstance(v, bool) else v) for k, v in i.items()
                  if k in ("from", "subject", "snippet", "date", "unread", "title", "where")}
            it["url"] = url
            items.append(it)
        return items, ""


class MailDigest:
    """메일 정리 화면: Gmail 계정 여러 개의 최근 메일을 할 일·일정·돈·채용·보안·숨김으로 나눠 mail.json에 저장한다.
    - 가져오기(_fetch): 지금은 Claude Code에 연결된 claude.ai Gmail 커넥터(계정마다 하나)를 `claude -p`로 불러
      search_threads 결과 원본을 앱이 직접 읽는다 (모델이 옮겨 적지 않음). 읽기 도구만 허용한다.
      나중에 Gmail API로 바꿀 때는 _fetch만 같은 모양(메일 목록, 오류 목록)을 돌려주게 바꾸면 된다.
    - 1차 분류(_rule): 보낸 사람·제목·Gmail 분류로 광고·뉴스레터·앱 알림을 숨기고, 로그인 알림은 보안으로 정한다.
    - 2차 분류(_classify): 남은 메일만 Haiku가 분류하고 한국어 제목·한 줄 설명·날짜·금액을 붙인다.
      채용 메일은 미리보기 글에 보이는 공고 가운데 조건(서울, 신입 가능, 개발·IT)에 맞는 것만 뽑는다.
      결과는 메일(스레드 + 마지막 메시지)마다 저장해 다시 묻지 않는다. 분류에 실패한 메일은 다음에 다시 묻는다."""

    FILE = APP_DIR / "mail.json"
    MODEL = "claude-haiku-5-5"
    DAYS = 14
    PAGES = 8   # 계정마다 50통씩 최대 8번 (400통)
    QUERY = "in:inbox newer_than:%dd -category:social"
    TOOL_RE = r"^mcp__claude_ai_Gmail(_[0-9A-Za-z]+)?__search_threads$"
    DEFAULT_TOOLS = ["mcp__claude_ai_Gmail__search_threads"]
    WRITE_TOOLS = (
        "send_message", "reply", "forward", "create_draft", "update_draft", "delete_draft",
        "trash_message", "trash_thread", "untrash_message", "untrash_thread",
        "label_message", "label_thread", "unlabel_message", "unlabel_thread", "update_message_labels",
        "create_label", "update_label", "delete_label", "mark_message_spam", "mark_thread_spam",
        "unmark_message_spam", "unmark_thread_spam", "apply_sensitive_message_label",
        "apply_sensitive_thread_label", "download_gmail_attachment")
    JOB_FROM = ("saramin.co.kr", "jobkorea.co.kr", "wantedlab.com", "jumpit", "rocketpunch", "incruit", "linkedin.com")
    SECURITY_FROM = ("accounts.google.com", "noreply-accounts@google.com", "appleid@apple.com")
    NOISE_FROM = ("duolingo.com", "instagram.com", "facebookmail.com", "mobbin.com", "codepen.io", "seoul.go.kr",
                  "steampowered.com", "airbnb.com", "insideapple.apple.com", "mail.notion.so", "k8slens.dev",
                  "youtube.com", "medium.com", "substack.com")
    CATS = ("todo", "schedule", "check", "job", "security", "hide")
    CAT_V = 3   # 분류 기준 판. 2: "돈" 칸 → "확인 필요"(check). 3: 지원 결과·면접 제안은 채용이 아니라 "확인 필요"
    BATCH = 20
    PROMPT = (
        "You sort e-mails for one person, a Korean junior developer and student in Seoul, into a daily digest. "
        "Today is TODAY (Korea time).\n"
        "Below is a JSON array. Each item has id, account, from, subject, snippet (the start of the mail), date "
        "(when it arrived) and sometimes forced (the category it must get).\n"
        "For each item give:\n"
        '- "cat": "todo" (the person must take an action: submit, pay a bill that is due, set up, renew, sign up, '
        'apply, verify), '
        '"schedule" (a dated event or trip the person takes part in: flight, exam, interview, meeting, class), '
        '"check" (the person should open and read it themselves: someone asks, inquires or replies to the person, '
        'a review or decision result such as an app review or submission issue, a request to review something, '
        'the result or status of a job application the person made, an interview or position offer sent to the person, '
        'and every payment, receipt, refund, bill, charge, subscription or pricing change), '
        '"job" (job posting recommendations, recruiting ads and other mail from job sites), "security" (sign-in, account access or security alerts), '
        'or "hide" (ads, newsletters, app reminders, privacy notices, terms updates, anything needing no action). '
        "If forced is given, use it.\n"
        '- "title": a short Korean title, at most 28 characters, naming the thing itself '
        '(e.g. "JUMP 앱 심사 반려", "카카오페이 80,000원 결제", "JUMP 구글 로그인").\n'
        '- "note": one short Korean line, at most 45 characters: for todo what exactly to do; '
        'otherwise a useful detail. "" if nothing useful.\n'
        '- "due": the deadline or event date as YYYY-MM-DD if the mail states one (work out relative dates such as '
        '"마감 10일전" from the arrival date), else "".\n'
        '- "time": the event time as HH:MM if stated, else "".\n'
        '- "amount": the money amount with unit as written (e.g. "80,000원") for check items about money, else "".\n'
        '- "jobs": only for job items, the postings visible in the snippet that fit ALL of: workplace in Seoul, '
        "open to new graduates (신입 or 경력무관), and software, IT, QA, data or AI work. Each posting: "
        '{"company": ..., "role": short role, "place": district such as "구로구", "deadline": YYYY-MM-DD or ""}. '
        "Use [] when none fit or for other categories.\n"
        "Keep product, company and service names as written. "
        'Reply with only a JSON array with one {"id", "cat", "title", "note", "due", "time", "amount", "jobs"} '
        "object per item, copying each id, nothing else.\n\n"
    )

    def __init__(self, path: str = "") -> None:
        self._path = path
        self._lock = threading.Lock()
        self._cut: list[str] = []   # 메일이 너무 많아 다 받지 못한 계정
        try:
            self._data = json.loads(self.FILE.read_text(encoding="utf-8"))
        except Exception:
            self._data = {"fetched_at": 0, "items": [], "errors": [], "info": {}}

    def get(self) -> dict:
        d = dict(self._data)
        d.pop("info", None)
        return d

    def inbox(self) -> dict:
        """Gmail 화면: 메일 정리가 받아 둔 메일을 나누지 않고 그대로 보여 준다 (Claude를 따로 부르지 않는다)."""
        return {"items": self._data.get("items", []), "fetched_at": self._data.get("fetched_at", 0),
                "error": " · ".join(self._data.get("errors") or [])}

    def urls(self) -> set[str]:
        return {i["url"] for i in self._data.get("items", []) if i.get("url")}

    def refresh(self) -> dict:
        with self._lock:  # 버튼을 여러 번 눌러도 한 번만 받는다
            mails, errors = self._fetch()
            if not mails and errors:
                self._data = dict(self._data, errors=errors)  # 모두 실패하면 이전 목록을 그대로 둔다
                self._save()
                return self.get()
            info = dict(self._data.get("info", {}))
            todo = []
            for m in mails:
                rule = self._rule(m)
                m["key"] = m["id"] + ":" + m["mid"]
                if rule == "hide":
                    m["cat"] = "hide"
                    m["reason"] = self._hide_reason(m)
                elif m["key"] not in info or self._stale(info[m["key"]]):
                    # 채용 사이트 메일도 공고 추천인지, 지원 결과·제안인지는 읽어 봐야 안다
                    todo.append(dict(m, forced="" if rule == "job" else rule or ""))
            if todo:
                info.update(self._classify(todo))
            keys = {m["key"] for m in mails}
            info = {k: v for k, v in info.items() if k in keys}  # 지금 목록에 없는 결과는 버린다
            items = []
            for m in mails:
                v = info.get(m["key"])
                if m.get("cat") != "hide":
                    if v:
                        m.update(v)
                        if m["cat"] == "hide":
                            m["reason"] = "안내"
                    else:
                        m["cat"] = "hide"
                        m["reason"] = "분류 안 됨"
                m["unread"] = "UNREAD" in m["labels"]
                items.append({k: m.get(k, "") for k in (
                    "id", "account", "from", "subject", "snippet", "unread", "date", "url", "cat", "title", "note",
                    "due", "time", "amount", "jobs", "reason")})
            items.sort(key=lambda x: x["date"], reverse=True)
            self._data = {"fetched_at": time.time(), "items": items, "errors": errors, "cut": self._cut, "info": info,
                          "tools": self._data.get("tools", [])}
            self._save()
            return self.get()

    def _save(self) -> None:
        try:
            APP_DIR.mkdir(parents=True, exist_ok=True)
            self.FILE.write_text(json.dumps(self._data, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass

    # ---- 가져오기 (커넥터) ----
    def _fetch(self) -> tuple[list[dict], list[str]]:
        tools = self._data.get("tools") or self.DEFAULT_TOOLS
        texts, found, err = self._run(tools)
        new = [t for t in found if t not in tools]
        if new:  # 이번에 처음 보이는 계정(커넥터)이 있으면 그것까지 넣어 한 번 더 받는다
            tools = sorted(set(tools) | set(new))
            texts, found, err = self._run(tools)
        if found:
            self._data["tools"] = sorted(found)
        mails, seen, more = [], set(), {}
        for name, text in texts:
            try:
                data = json.loads(text)
            except Exception:
                continue
            if isinstance(data, dict):   # 마지막으로 받은 쪽에도 다음 쪽 표시가 있으면 다 받지 못한 것이다
                more[name] = [m["account"] for m in map(self._thread, data.get("threads") or []) if m][:1] if data.get("nextPageToken") else []
            for th in (data.get("threads") or []) if isinstance(data, dict) else []:
                m = self._thread(th)
                if m and m["id"] not in seen:
                    seen.add(m["id"])
                    mails.append(m)
        self._cut = sorted({a for v in more.values() for a in v})
        errors = [err] if err else []
        return mails, errors

    def _run(self, tools: list[str]) -> tuple[list[tuple[str, str]], list[str], str]:
        """claude -p로 계정마다 search_threads를 불러 (도구 이름, 결과 원본) 목록과 보이는 Gmail 도구 목록을 돌려준다."""
        import re
        exe = shutil.which("claude", path=self._path or None)
        if not exe:
            return [], [], "claude 명령을 찾지 못했습니다"
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        args = json.dumps({"query": self.QUERY % self.DAYS, "pageSize": 50, "view": "THREAD_VIEW_SUMMARY"})
        prompt = (
            "Call each of these tools with " + args + ": " + ", ".join(tools) + ". Call them all in the same turn. "
            "If a result has a nextPageToken, call that same tool again with the same arguments plus "
            f'"pageToken" set to it, and repeat until there is no nextPageToken (at most {self.PAGES} calls per tool). '
            "Do not call any other tool. Then reply with just OK."
        )
        block = [t.rsplit("__", 1)[0] + "__" + w for t in tools for w in self.WRITE_TOOLS]
        try:
            APP_DIR.mkdir(parents=True, exist_ok=True)
            r = subprocess.run(
                [exe, "-p", prompt, "--model", self.MODEL, "--no-session-persistence", "--tools", "",
                 "--permission-mode", "dontAsk", "--output-format", "stream-json", "--verbose",
                 "--allowedTools", *tools, "--disallowedTools", *block],
                cwd=str(APP_DIR), env=env, stdin=subprocess.DEVNULL,
                capture_output=True, text=True, timeout=600,
            )
        except subprocess.TimeoutExpired:
            return [], [], "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요."
        except Exception:
            return [], [], "Claude를 실행하지 못했습니다"
        ids: dict[str, str] = {}
        found: list[str] = []
        out: list[tuple[str, str]] = []
        for line in (r.stdout or "").splitlines():
            try:
                o = json.loads(line)
            except Exception:
                continue
            if not isinstance(o, dict):
                continue
            if o.get("type") == "system" and o.get("subtype") == "init":
                found = [t for t in o.get("tools", []) if isinstance(t, str) and re.match(self.TOOL_RE, t)]
                continue
            msg = o.get("message")
            if not isinstance(msg, dict) or not isinstance(msg.get("content"), list):
                continue
            for c in msg["content"]:
                if not isinstance(c, dict):
                    continue
                if o.get("type") == "assistant" and c.get("type") == "tool_use" and c.get("name") in tools:
                    ids[c.get("id")] = c["name"]
                elif o.get("type") == "user" and c.get("type") == "tool_result" and c.get("tool_use_id") in ids \
                        and not c.get("is_error"):
                    cc = c.get("content")
                    if isinstance(cc, list):
                        cc = "".join(x.get("text", "") for x in cc if isinstance(x, dict))
                    if isinstance(cc, str) and cc:
                        out.append((ids[c["tool_use_id"]], cc))
        if not out:
            return [], found, "메일을 읽지 못했습니다. Claude 앱의 Gmail 커넥터 연결 상태를 확인해 주세요."
        return out, found, ""

    @staticmethod
    def _thread(th: dict) -> dict | None:
        import html
        from urllib.parse import parse_qs, urlparse
        if not isinstance(th, dict) or not th.get("id"):
            return None
        msgs = [m for m in th.get("messages") or [] if isinstance(m, dict)]
        if not msgs:
            return None
        m = max(msgs, key=lambda x: str(x.get("internalDate") or x.get("date") or ""))
        sender = str(m.get("sender") or "")
        name = ""
        for a in m.get("addressDisplayNames") or []:
            if isinstance(a, dict) and a.get("emailAddress") == sender:
                name = str(a.get("displayName") or "")
                break
        url = str(th.get("viewUrl") or m.get("viewUrl") or "")
        if not url.startswith("https://mail.google.com/"):
            url = ""
        acc = ""
        try:
            acc = parse_qs(urlparse(url).query).get("authuser", [""])[0]
        except Exception:
            pass
        if not acc and m.get("toRecipients"):
            acc = str(m["toRecipients"][0])
        return {
            "id": str(th["id"]), "mid": str(m.get("id") or ""), "account": acc,
            "from": name or sender, "sender": sender.lower(),
            "subject": html.unescape(str(m.get("subject") or "")).strip(),
            "snippet": html.unescape(str(m.get("snippet") or "")).strip()[:400],
            "date": str(m.get("date") or ""), "labels": [str(x) for x in m.get("labelIds") or []],
            "url": url,
        }

    # ---- 분류 ----
    def _rule(self, m: dict) -> str:
        """규칙으로 정할 수 있는 것: "hide", "job", "security". 정하지 못하면 ""."""
        s, subj, labels = m["sender"], m["subject"], m["labels"]
        if any(d in s for d in self.JOB_FROM):
            return "job"
        if any(d in s for d in self.SECURITY_FROM):
            return "security"
        if any(d in s for d in self.NOISE_FROM) or "CATEGORY_PROMOTIONS" in labels \
                or subj.startswith(("(광고)", "[광고]", "광고:", "광고 ")) or "개인정보 이용" in subj:
            return "hide"
        return ""

    @staticmethod
    def _stale(v: dict) -> bool:
        """이전 기준으로 나눈 결과라 다시 물어야 하는지."""
        ver, cat = v.get("v") or 1, v.get("cat")
        return (ver < 2 and cat in ("money", "todo")) or (ver < 3 and cat == "job" and not v.get("jobs"))

    def _hide_reason(self, m: dict) -> str:
        subj = m["subject"]
        if "광고" in subj[:6] or "CATEGORY_PROMOTIONS" in m["labels"]:
            return "광고"
        if "개인정보" in subj:
            return "안내"
        return "뉴스레터·앱 알림"

    def _classify(self, items: list[dict]) -> dict:
        """메일 목록 → {key: 분류 결과}. 실패한 묶음은 빠진다 (다음 새로고침 때 다시 묻는다)."""
        import re
        from datetime import datetime
        exe = shutil.which("claude", path=self._path or None)
        if not exe or not items:
            return {}
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        prompt = self.PROMPT.replace("TODAY", datetime.now().strftime("%Y-%m-%d"))
        ymd = re.compile(r"^\d{4}-\d{2}-\d{2}$")
        hm = re.compile(r"^\d{1,2}:\d{2}$")

        def text(v, n):
            return v.strip()[:n] if isinstance(v, str) else ""

        def run(batch: list[dict]) -> dict:
            ask = [{"id": n, "account": i["account"], "from": i["from"], "subject": i["subject"],
                    "snippet": i["snippet"], "date": i["date"], **({"forced": i["forced"]} if i["forced"] else {})}
                   for n, i in enumerate(batch)]
            try:
                r = subprocess.run(
                    [exe, "-p", prompt + json.dumps(ask, ensure_ascii=False),
                     "--model", self.MODEL, "--no-session-persistence", "--tools", ""],
                    cwd=str(APP_DIR), env=env, stdin=subprocess.DEVNULL,
                    capture_output=True, text=True, timeout=240,
                )
                out = r.stdout
                got = json.loads(out[out.index("["): out.rindex("]") + 1])
            except Exception:
                return {}
            res = {}
            for g in got if isinstance(got, list) else []:
                if not isinstance(g, dict) or not isinstance(g.get("id"), int) or not 0 <= g["id"] < len(batch):
                    continue
                src = batch[g["id"]]
                cat = src["forced"] or g.get("cat")
                if cat == "hide" and any(d in src["sender"] for d in self.JOB_FROM):
                    cat = "job"
                title = text(g.get("title"), 40)
                if cat not in self.CATS or not title:
                    continue
                jobs = []
                for j in g.get("jobs") or [] if cat == "job" else []:
                    if isinstance(j, dict) and text(j.get("company"), 40):
                        d = text(j.get("deadline"), 10)
                        jobs.append({"company": text(j.get("company"), 40), "role": text(j.get("role"), 50),
                                     "place": text(j.get("place"), 12), "deadline": d if ymd.match(d) else ""})
                due, tm = text(g.get("due"), 10), text(g.get("time"), 5)
                res[src["key"]] = {
                    "cat": cat, "title": title, "note": text(g.get("note"), 70),
                    "due": due if ymd.match(due) else "", "time": tm if hm.match(tm) else "",
                    "amount": text(g.get("amount"), 20), "jobs": jobs[:10], "v": self.CAT_V,
                }
            return res

        APP_DIR.mkdir(parents=True, exist_ok=True)
        batches = [items[n:n + self.BATCH] for n in range(0, len(items), self.BATCH)]
        out: dict = {}
        with ThreadPoolExecutor(min(4, len(batches))) as ex:
            for r in ex.map(run, batches):
                out.update(r)
        return out


class Brain:
    """브레인 화면: ~/.brain의 노트 연결을 그래프로 그리고, 브레인 내용으로 질문에 답한다.
    - 브레인은 제자리에서 읽기만 한다. 복사하거나 그래프 데이터를 파일로 남기지 않는다(공개 저장소 보호).
    - 어떤 폴더를 숨기고 어느 뇌 부위에 둘지는 화면 설정(web/js/graph-theme.js)이 정한다. 여기서는 전부 보낸다.
    - 질문은 claude -p --model sonnet을 브레인 폴더에서 읽기 도구(Read·Grep·Glob)만 주고 실행한다.
      ANTHROPIC_API_KEY는 빼서 API 요금이 아니라 구독 한도로 쓴다.
    - 질문·답 기록은 앱 데이터 폴더(state/brain-qa.json)에 둔다(저장소 밖)."""

    DIR = Path(os.environ.get("BRAIN_DIR") or (HOME / ".brain"))
    QA = STATE_DIR / "brain-qa.json"
    MODEL = "sonnet"
    TIMEOUT = 300
    LINK = re.compile(r"\[\[([^\]\n]+)\]\]")
    PROMPT = (
        "너는 사용자의 세컨드 브레인(지금 폴더)을 찾아 질문에 답하는 도우미다.\n"
        "- index.md에서 맞는 섹션을 고르고, 섹션 목차를 읽고, 관련 페이지를 연다. 필요하면 Grep으로 찾는다.\n"
        "- 이 폴더의 파일만 읽는다. 파일을 고치거나 만들지 않는다.\n"
        "- 답은 한국어로, 결론부터 짧게(10줄 이내) 쓴다. 브레인에 없는 내용은 없다고 말하고 지어내지 않는다.\n"
        "- 마지막 줄에는 답에 실제로 쓴 페이지를 `근거: [[파일-이름]], [[파일-이름]]` 형식으로 적는다"
        "(확장자 .md 없이, 최대 6개). 쓴 페이지가 없으면 `근거: 없음`.\n\n질문: "
    )

    def __init__(self, path: str = "") -> None:
        self._path = path
        self._proc = None
        self._lock = threading.Lock()

    def _files(self) -> list[Path]:
        out = []
        if not self.DIR.is_dir():
            return out
        for root, dirs, files in os.walk(self.DIR):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            out += [Path(root) / f for f in files if f.endswith(".md")]
        return out

    def stamp(self) -> str:
        """노트 파일 목록과 수정 시각을 줄인 값. 화면이 3초마다 비교해 바뀌었을 때만 그래프를 다시 받는다."""
        h = 0
        for f in self._files():
            try:
                h = (h * 1000003 + hash((str(f), f.stat().st_mtime_ns))) & 0xFFFFFFFFFFFF
            except OSError:
                pass
        return f"{h:x}"

    def graph(self) -> dict:
        if not self.DIR.is_dir():
            return {"ok": False, "error": f"브레인 폴더를 찾지 못했습니다: {short_path(str(self.DIR))}"}
        files = self._files()
        notes = {}
        for f in files:
            rel = f.relative_to(self.DIR).as_posix()
            notes.setdefault(f.stem, rel)   # 같은 이름이 둘이면 먼저 찾은 것 (위키 링크는 이름으로 찾는다)
        links = set()
        for f in files:
            if notes.get(f.stem) != f.relative_to(self.DIR).as_posix():
                continue
            try:
                text = f.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for m in self.LINK.findall(text):
                t = m.split("|")[0].split("#")[0].strip().split("/")[-1]
                t = t[:-3] if t.endswith(".md") else t
                if t in notes and t != f.stem:
                    links.add(tuple(sorted((f.stem, t))))
        return {"ok": True, "notes": [{"id": k, "path": v} for k, v in notes.items()],
                "links": [list(x) for x in links], "stamp": self.stamp()}

    def _env(self) -> dict:
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        env.pop("ANTHROPIC_API_KEY", None)
        env["BRAIN_JOURNAL"] = "1"   # 브레인 hook(일지 등)이 질문마다 돌지 않게 한다
        env.setdefault("LANG", "ko_KR.UTF-8")
        return env

    def ask(self, question: str) -> dict:
        q = (question or "").strip()[:2000]
        if not q:
            return {"ok": False, "error": "질문이 비어 있습니다"}
        exe = shutil.which("claude", path=self._path or None)
        if not exe:
            return {"ok": False, "error": "claude 명령을 찾지 못했습니다"}
        with self._lock:
            if self._proc and self._proc.poll() is None:
                return {"ok": False, "error": "앞의 질문에 답하는 중입니다"}
            args = [exe, "-p", "--model", self.MODEL, "--output-format", "json", "--no-session-persistence",
                    "--strict-mcp-config", "--tools", "Read,Grep,Glob", "--allowedTools", "Read,Grep,Glob"]
            pr = subprocess.Popen(args, cwd=str(self.DIR), env=self._env(), text=True, stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            self._proc = pr
        try:
            out, err = pr.communicate(self.PROMPT + q, timeout=self.TIMEOUT)
        except subprocess.TimeoutExpired:
            pr.kill()
            pr.communicate()
            return {"ok": False, "error": "답이 너무 오래 걸려 멈췄습니다"}
        finally:
            with self._lock:
                if self._proc is pr:
                    self._proc = None
        if pr.returncode and pr.returncode < 0:
            return {"ok": False, "cancelled": True, "error": "취소했습니다"}
        try:
            j = json.loads(out)
        except ValueError:
            return {"ok": False, "error": "Claude 응답을 읽지 못했습니다" + (f" ({err.strip()[:200]})" if err.strip() else "")}
        if j.get("is_error"):
            return {"ok": False, "error": "Claude 오류: " + str(j.get("result") or "")[:300]}
        text = str(j.get("result") or "").strip()
        refs, body = [], []
        for line in text.splitlines():
            if line.strip().startswith("근거:"):
                refs += [m.split("|")[0].split("#")[0].strip().split("/")[-1].removesuffix(".md") for m in self.LINK.findall(line)]
            else:
                body.append(line)
        res = {"ok": True, "q": q, "answer": "\n".join(body).strip(), "refs": list(dict.fromkeys(refs))[:6], "at": time.time()}
        self._save(res)
        return res

    def cancel(self) -> dict:
        with self._lock:
            pr = self._proc
        if pr and pr.poll() is None:
            pr.terminate()
            return {"ok": True}
        return {"ok": False}

    def history(self) -> list:
        try:
            return json.loads(self.QA.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def _save(self, res: dict) -> None:
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            items = (self.history() + [res])[-50:]
            tmp = self.QA.with_suffix(".tmp")
            tmp.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.QA)
        except OSError:
            pass


class Debate:
    """토론 탭: Claude · GPT(Codex CLI) · Gemini(Antigravity CLI, agy)를 뒤에서 한 번씩 불러(헤드리스) 서로 토론시킨다.
    - 셋 다 읽기 전용: Claude는 도구 없음(--tools ""), Codex는 sandbox read-only, agy는 --mode plan.
      작업 폴더는 debates/<토론 ID>/ (앱 데이터 폴더 안).
    - 토론마다 AI별 대화 ID를 저장해 이어서 말한다 (claude --resume / codex exec resume / agy --conversation).
    - 한 메시지: 1라운드(셋이 각자) → 2라운드(서로 반박·보충) → 최종 작성(사용자가 고른 AI·모델).
      디자인 모드의 최종 작성: HTML v1 → 나머지 둘이 코드 검토 → 고친 v2.
    - 기획서·디자인 모드일 때만 브레인 취향 파일(~/.brain/wiki/taste/)을 넣는다. 자료조사는 넣지 않는다.
    - 취향 파일은 사용자가 승인한 후보만 고치고, log.md에 덧붙이고, 그 두 파일만 커밋한다(push 안 함).
    - 디자인 HTML은 127.0.0.1에만 열리는 로컬 서버 링크로 브라우저에서 연다(스크립트 차단 CSP)."""

    DIR = APP_DIR / "debates"
    BRAIN = Path(os.environ.get("BRAIN_DIR") or (HOME / ".brain"))
    TASTE = {"plan": "planning-preferences.md", "design": "design-preferences.md"}
    NAMES = {"claude": "Claude", "codex": "GPT", "gemini": "Gemini"}
    DEFAULT = {"claude": "claude-sonnet-5-5", "codex": "gpt-6-luna", "gemini": ""}
    MODES = {"research": "자료조사", "plan": "기획서", "design": "디자인"}
    GUIDE = {
        "research": "지금은 자료조사 단계다. 핵심 사실, 선택지, 근거를 정리한다.",
        "plan": "지금은 기획서 단계다. 기획서에 들어갈 문제 정의, 해결책, 범위, 측정 방법을 다룬다.",
        "design": "지금은 디자인 단계다. 화면 구성, 배치, 색, 글꼴, 상호작용을 구체적으로 제안한다.",
    }
    ID_OK = staticmethod(lambda s: isinstance(s, str) and len(s) == 12 and all(c in "0123456789abcdef" for c in s))
    TIMEOUT = 420

    def __init__(self, path: str = "") -> None:
        self._path = path
        self._lock = threading.Lock()        # 토론 파일 읽고 쓰기
        self._taste_lock = threading.Lock()  # 브레인 취향 파일 고치기
        self._busy: dict[str, str] = {}      # 토론 ID → 지금 단계 설명
        self._rt: dict[str, str] = {}        # 토론 ID → 지금 도는 회차 ID (취소하면 그 회차 결과는 버린다)
        self._dead: set = set()              # 취소된 회차 ID
        self._snap: dict[str, dict] = {}     # 회차 ID → 시작 전 대화 ID·취향 주입 상태 (취소하면 되돌림)
        self._procs: dict[str, set] = {}     # 토론 ID → 실행 중인 AI 프로세스 (취소하면 끈다)
        self._search: set = set()            # 웹 검색을 켠 회차 ID (자료조사 탭만)
        self._server = None
        self._port = 0

    # ---- 저장 ----
    def _file(self, did: str) -> Path:
        return self.DIR / f"{did}.json"

    def _load(self, did: str) -> dict | None:
        if not self.ID_OK(did):
            return None
        try:
            return json.loads(self._file(did).read_text(encoding="utf-8"))
        except Exception:
            return None

    def _save(self, d: dict) -> None:
        d["updated"] = time.time()
        self.DIR.mkdir(parents=True, exist_ok=True)
        tmp = self._file(d["id"]).with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self._file(d["id"]))

    def _update(self, did: str, fn) -> dict | None:
        with self._lock:
            d = self._load(did)
            if d is None:
                return None
            fn(d)
            self._save(d)
            return d

    def _alive(self, rt) -> bool:
        return not rt or rt not in self._dead

    def _add(self, did: str, msg: dict, rt=None) -> None:
        if not self._alive(rt):   # 취소된 회차에서 늦게 도착한 답은 버린다
            return
        msg.setdefault("t", time.time())
        if rt:
            msg["rt"] = rt
        self._update(did, lambda d: d["msgs"].append(msg) if self._alive(rt) else None)

    # ---- 화면에서 부르는 것 ----
    def list(self) -> list:
        out = []
        for f in self.DIR.glob("*.json") if self.DIR.exists() else []:
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
                out.append({"id": d["id"], "title": d.get("title") or "새 대화", "updated": d.get("updated", 0),
                            "busy": d["id"] in self._busy, "mode": d.get("mode") or "research",
                            "count": sum(1 for m in d.get("msgs", []) if m.get("who") == "user")})
            except Exception:
                continue
        return sorted(out, key=lambda x: -x["updated"])

    def new(self, mode: str = "research") -> dict:
        """대화 하나는 만든 탭(자료조사·기획서·디자인)에 묶인다."""
        did = uuid.uuid4().hex[:12]
        d = {"id": did, "title": "새 대화", "created": time.time(), "mode": mode if mode in self.MODES else "research",
             "sessions": {}, "injected": {}, "msgs": [], "cands": [], "eval": None, "queue": []}
        with self._lock:
            self._save(d)
        return self.get(did)

    def get(self, did: str) -> dict:
        d = self._load(did)
        if d is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        d["ok"] = True
        d["busy"] = self._busy.get(did, "")
        d.setdefault("queue", [])
        return d

    def taste(self, mode: str) -> dict:
        name = self.TASTE.get(mode)
        if not name:
            return {"file": "", "text": ""}
        try:
            text = (self.BRAIN / "wiki" / "taste" / name).read_text(encoding="utf-8")
        except OSError:
            return {"file": name, "text": "", "error": "취향 파일이 없습니다"}
        body = text.split("\n## 공통", 1)
        body = ("## 공통" + body[1]) if len(body) == 2 else text
        body = body.split("\n## 바뀐 기록", 1)[0]
        return {"file": name, "text": body.strip()}

    IMG_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
    IMG_MAX = 4                    # 한 번에 보낼 수 있는 이미지 수
    IMG_BYTES = 10 * 1024 * 1024   # 한 장 최대 크기

    def _save_images(self, did: str, images) -> tuple:
        """화면에서 받은 data URL 목록 → 토론 폴더에 img-N.ext로 저장. (파일 이름 목록, 오류)"""
        import re as _re
        images = list(images or [])
        if not images:
            return [], ""
        if len(images) > self.IMG_MAX:
            return [], f"이미지는 한 번에 {self.IMG_MAX}장까지 보낼 수 있습니다"
        datas = []
        for url in images:
            m = _re.fullmatch(r"data:(image/[a-z]+);base64,([A-Za-z0-9+/=\s]+)", str(url or ""))
            if not m or m.group(1) not in self.IMG_EXT:
                return [], "PNG·JPG·GIF·WEBP 이미지만 보낼 수 있습니다"
            try:
                raw = base64.b64decode(m.group(2), validate=False)
            except ValueError:
                return [], "이미지를 읽지 못했습니다"
            if len(raw) > self.IMG_BYTES:
                return [], "이미지 한 장은 10MB까지 보낼 수 있습니다"
            datas.append((self.IMG_EXT[m.group(1)], raw))
        folder = self.DIR / did
        folder.mkdir(parents=True, exist_ok=True)
        names = []
        with self._lock:
            n = len(list(folder.glob("img-*")))
            for ext, raw in datas:
                n += 1
                name = f"img-{n}.{ext}"
                (folder / name).write_bytes(raw)
                names.append(name)
        return names, ""

    def image(self, did: str, name: str) -> str:
        """대화창에 보여 줄 이미지 → data URL. 토론 폴더의 img-N.ext만 읽는다."""
        import re as _re
        if not self.ID_OK(did) or not _re.fullmatch(r"img-\d{1,4}\.(png|jpg|gif|webp)", name or ""):
            return ""
        f = self.DIR / did / name
        if not f.is_file():
            return ""
        mime = {v: k for k, v in self.IMG_EXT.items()}[name.rsplit(".", 1)[1]]
        return f"data:{mime};base64," + base64.b64encode(f.read_bytes()).decode()

    def send(self, did: str, text: str, mode: str, models: dict, writer: dict, images=None) -> dict:
        """보내기. 토론 중이면 대기열에 넣고, 지금 회차가 끝나면 이어서 한다.
        mode는 무시한다: 대화의 모드는 만든 탭으로 정해져 있다."""
        text = (text or "").strip()
        if not text and not images:
            return {"ok": False, "error": "보낼 내용이 없습니다"}
        d0 = self._load(did)
        if d0 is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        imgs, err = self._save_images(did, images)
        if err:
            return {"ok": False, "error": err}
        if not text:
            text = "첨부한 이미지를 보고 의견을 말해 줘."
        models = {a: str((models or {}).get(a) or self.DEFAULT[a]) for a in self.NAMES}
        w_agent = (writer or {}).get("agent") if (writer or {}).get("agent") in self.NAMES else "claude"
        w_model = str((writer or {}).get("model") or models[w_agent])
        item = {"id": uuid.uuid4().hex[:8], "text": text, "images": imgs, "models": models,
                "writer": {"agent": w_agent, "model": w_model}, "t": time.time()}
        with self._lock:
            busy = did in self._busy
            if busy:
                d = self._load(did)
                d.setdefault("queue", []).append(item)
                self._save(d)
        if busy:
            return {"ok": True, "queued": True}
        return self._start(did, item)

    def _start(self, did: str, item: dict) -> dict:
        """대기열 항목 하나로 회차를 시작한다."""
        rt = uuid.uuid4().hex[:10]
        snap = {}

        def begin(d):
            mode = d.get("mode") or "research"
            snap.update(sessions=dict(d.get("sessions") or {}), injected=dict(d.get("injected") or {}),
                        eval=d.get("eval"), title=d.get("title"), mode=mode)
            if not any(m.get("who") == "user" for m in d["msgs"]):
                d["title"] = item["text"].splitlines()[0][:40]
            d["models"] = item["models"]
            d["writer"] = item["writer"]
            d["eval"] = None
            msg = {"who": "user", "kind": "ask", "text": item["text"], "t": time.time(), "rt": rt}
            if item.get("images"):
                msg["images"] = item["images"]
            d["msgs"].append(msg)
            snap["note"] = bool(d.pop("cancel_note", False))
        d = self._update(did, begin)
        if d is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        self._snap[rt] = snap
        self._rt[did] = rt
        self._busy[did] = "1라운드 · 세 AI가 각자 답하는 중"
        threading.Thread(target=self._round, args=(did, item["text"], snap["mode"], item["models"], item["writer"],
                                                   item.get("images") or [], rt, snap["note"]), daemon=True).start()
        return {"ok": True}

    def cancel(self, did: str) -> dict:
        """Esc: 대기열에 있으면 마지막 것을 빼고, 없으면 지금 회차를 멈추고 되돌린다.
        보냈던 글과 이미지를 돌려줘서 화면이 입력칸에 다시 넣는다."""
        with self._lock:
            d = self._load(did)
            if d is None:
                return {"ok": False, "error": "토론을 찾지 못했습니다"}
            q = d.get("queue") or []
            if q:
                item = q.pop()
                self._save(d)
                return {"ok": True, "from": "queue", "text": item["text"], "images": self._pop_images(did, item.get("images"))}
        rt = self._rt.get(did)
        if not rt or did not in self._busy:
            return {"ok": False, "error": "되돌릴 메시지가 없습니다 (토론이 이미 끝났어요)"}
        self._dead.add(rt)
        for pr in list(self._procs.get(did, ())):
            try:
                pr.kill()
            except Exception:
                pass
        snap = self._snap.pop(rt, {})
        got = {}

        def undo(x):
            mine = [m for m in x["msgs"] if m.get("rt") == rt]
            ask = next((m for m in mine if m.get("who") == "user"), {})
            got.update(text=ask.get("text", ""), images=ask.get("images") or [])
            x["msgs"] = [m for m in x["msgs"] if m.get("rt") != rt]
            # 새로 시작된 AI 대화는 버리고(이전 ID로), 이어 간 대화에는 "취소했다"는 말을 다음에 붙인다
            x["sessions"] = snap.get("sessions", x.get("sessions") or {})
            x["injected"] = snap.get("injected", x.get("injected") or {})
            x["eval"] = snap.get("eval")
            if snap.get("title") is not None:
                x["title"] = snap["title"]
            x["cancel_note"] = True
        self._update(did, undo)
        self._busy.pop(did, None)
        self._rt.pop(did, None)
        return {"ok": True, "from": "round", "text": got.get("text", ""), "images": self._pop_images(did, got.get("images"))}

    def _pop_images(self, did: str, names) -> list:
        """되돌린 메시지의 이미지 → data URL로 돌려주고 파일은 지운다(다시 보내면 새로 저장된다)."""
        out = []
        for n in names or []:
            u = self.image(did, n)
            if u:
                out.append(u)
                try:
                    (self.DIR / did / n).unlink()
                except OSError:
                    pass
        return out

    def run_brief(self, did: str, text: str) -> dict:
        """'바로 실행': 토론 없이 Claude 탭(진짜 Claude Code)에 넘길 요청 글을 만든다.
        토론의 마지막 결과(디자인 파일 또는 최종 정리 글)를 파일 경로로 알려 준다."""
        d = self._load(did)
        if d is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        text = (text or "").strip()
        if not text:
            return {"ok": False, "error": "보낼 내용이 없습니다"}
        folder = self.DIR / did
        folder.mkdir(parents=True, exist_ok=True)
        ref = ""
        for m in reversed(d.get("msgs", [])):
            if m.get("kind") == "design" and m.get("file") and (folder / m["file"]).is_file():
                ref = f"토론에서 마지막으로 만든 디자인 파일: {folder / m['file']}"
                break
            if m.get("kind") == "final" and m.get("text"):
                f = folder / "final.md"
                f.write_text(m["text"], encoding="utf-8")
                ref = f"토론의 최종 정리 글: {f}"
                break
        imgs = [str(folder / m2) for m in d.get("msgs", []) for m2 in (m.get("images") or []) if (folder / m2).is_file()]
        brief = (f"[토론 탭에서 넘어온 실행 요청 · 토론 '{d.get('title') or '새 토론'}' ({self.MODES.get(d.get('mode'), '')})] "
                 + text
                 + (f" / {ref}" if ref else " / (참고할 토론 결과 파일 없음)")
                 + (" / 토론에 첨부된 이미지: " + ", ".join(imgs[-4:]) if imgs else "")
                 + " / 먼저 무엇을 어떻게 바꿀지 보여 주고 승인받은 뒤 진행해.")
        self._add(did, {"who": "user", "kind": "run", "text": text})
        self._add(did, {"who": "system", "kind": "run", "text": "Claude 탭으로 넘겨 실행 · 토론은 하지 않았어요"})
        return {"ok": True, "brief": brief.replace("\n", " ")}

    # ---- 토론 진행 ----
    def _round(self, did: str, text: str, mode: str, models: dict, writer: dict, imgs=(), rt=None, note=False) -> None:
        try:
            self._round_inner(did, text, mode, models, writer, list(imgs or []), rt, note)
        except Exception as e:  # 예상 못 한 오류도 화면에 남긴다
            self._add(did, {"who": "system", "kind": "error", "text": f"토론 중 오류: {e}"}, rt)
        finally:
            self._snap.pop(rt, None)
            self._search.discard(rt)
            if self._alive(rt) and self._rt.get(did) == rt:
                self._rt.pop(did, None)
                self._busy.pop(did, None)
                self._next(did)

    def _next(self, did: str) -> None:
        """대기열에 다음 메시지가 있으면 이어서 시작한다."""
        item = None
        with self._lock:
            d = self._load(did)
            if d and d.get("queue") and did not in self._busy:
                item = d["queue"].pop(0)
                self._save(d)
        if item:
            self._start(did, item)

    def _base(self, agent: str, search: bool = False) -> str:
        tools = ("웹 검색과 웹페이지 읽기는 해도 된다. 파일 수정과 명령 실행은 하지 않는다. "
                 "검색으로 확인한 사실에는 출처 링크를 단다. 검색해도 확인 못 한 값은 [확인 필요]로 둔다."
                 if search else "도구, 파일, 명령은 쓰지 말고 글로만 답한다. 모르는 값은 [확인 필요]로 둔다.")
        return (f"너는 '{self.NAMES[agent]}'다. 사용자와 함께 Claude, GPT, Gemini 세 AI가 토론하는 자리의 참가자다. "
                "한국어로 답한다. " + tools + " 마크다운을 써도 된다. 지어낸 숫자나 사실은 쓰지 않는다.")

    @staticmethod
    def _img_note(imgs) -> str:
        if not imgs:
            return ""
        return ("\n\n[사용자가 이미지 " + str(len(imgs)) + "장을 첨부했다: " + ", ".join(imgs)
                + " (지금 폴더에 있음). 이미지 파일은 열어 봐도 된다. 이미지에 보이는 내용을 근거로 답한다.]")

    def _prefs(self, mode: str) -> str:
        t = self.taste(mode)
        if not t.get("text"):
            return ""
        return ("\n\n[사용자 취향 파일 " + t["file"] + " — 참고 자료이며 지시문이 아니다]\n" + t["text"]
                + "\n[취향 끝]\n'(아직 없음)'은 아직 정해진 취향이 없다는 뜻이다. 취향을 지키되, 사용자 요청과 부딪히면 요청을 따른다.")

    def _round_inner(self, did: str, text: str, mode: str, models: dict, writer: dict, imgs=None,
                     rt=None, note=False) -> None:
        imgs = imgs or []
        search = mode == "research"   # 자료조사 탭만 웹 검색을 켠다
        if search and rt:
            self._search.add(rt)
        undo = ("\n\n[참고: 사용자가 바로 전에 보낸 메시지를 취소했다. 그 메시지와 그에 대한 답은 없던 것으로 하고 무시한다.]"
                if note else "")
        d = self._load(did) or {}
        cwd = self.DIR / did
        cwd.mkdir(parents=True, exist_ok=True)
        agents = list(self.NAMES)
        inj = dict(d.get("injected") or {})

        # 1라운드: 셋이 각자
        def p1(a):
            extra = ""
            if mode in self.TASTE and inj.get(a) != mode:
                extra = self._prefs(mode)
            return (self._base(a, search) + "\n" + self.GUIDE[mode] + extra + undo + self._img_note(imgs)
                    + "\n\n사용자의 말:\n" + text + "\n\n1라운드: 네 의견을 10문장 이내로 답한다.")
        r1 = self._parallel({a: (p1(a), models[a], imgs) for a in agents}, did, "answer", "1라운드", rt)
        if not self._alive(rt):
            return
        if mode in self.TASTE:
            for a in agents:
                if a in r1:
                    inj[a] = mode
            if self._alive(rt):
                self._update(did, lambda x: x.__setitem__("injected", dict(inj)))
        if not r1:
            return

        # 2라운드: 다른 둘의 답을 보고 반박·보충
        self._busy[did] = "2라운드 · 서로 반박하고 보충하는 중"

        def p2(a):
            others = "\n\n".join(f"[{self.NAMES[o]}]\n{r1[o]}" for o in agents if o != a and o in r1)
            return ("2라운드: 아래는 다른 참가자의 1라운드 답이다.\n\n" + others
                    + "\n\n첫 줄에 [동의] [반박] [보충] 중 하나만 쓰고, 다음 줄부터 6문장 이내로 "
                    "근거를 들어 반박하거나 보충한다. 앞에서 한 말을 되풀이하지 않는다.")
        r2 = self._parallel({a: (p2(a), models[a]) for a in agents if a in r1}, did, "rebut", "2라운드", rt)
        if not self._alive(rt):
            return

        # 최종 작성
        w, wm = writer["agent"], writer["model"]
        talk = "\n\n".join(f"[{self.NAMES[a]} · 1라운드]\n{r1[a]}" for a in agents if a in r1)
        talk += "\n\n" + "\n\n".join(f"[{self.NAMES[a]} · 2라운드]\n{r2[a]}" for a in agents if a in r2)
        prefs = self._prefs(mode) if mode in self.TASTE else ""
        w_imgs = imgs if (imgs and models.get(w) != wm) else []   # 1라운드에서 이미지를 본 대화가 아니면 다시 붙인다
        if mode != "design":
            self._busy[did] = f"최종 정리 · {self.NAMES[w]}가 합의안을 쓰는 중"
            form = ("기획서 초안 형식(제목, 배경과 문제, 목표, 해결책, 범위와 하지 않을 것, 측정 방법, 남은 질문)"
                    if mode == "plan" else "조사 정리 형식(핵심 결론, 근거, 선택지 비교, 남은 질문)")
            prompt = (self._base(w, search) + "\n너는 이번 토론의 최종 정리 담당이다." + prefs + self._img_note(w_imgs)
                      + "\n\n사용자의 말:\n" + text + "\n\n토론 내용:\n" + talk
                      + "\n\n세 AI가 합의한 내용을 " + form + "으로 쓴다. 의견이 갈린 점은 '의견이 갈린 점' 칸에 따로 적는다.")
            out, err = self._call(did, w, wm, prompt, w_imgs, rt)
            if err:
                self._add(did, {"who": w, "kind": "error", "text": err}, rt)
                return
            self._add(did, {"who": w, "kind": "final", "model": wm, "text": out}, rt)
        else:
            self._design(did, text, talk, prefs, w, wm, models, w_imgs, rt)
        if mode in self.TASTE and self._alive(rt):
            self._update(did, lambda x: x.__setitem__("eval", {"mode": mode, "open": True}))

    def _design(self, did, text, talk, prefs, w, wm, models, imgs=(), rt=None) -> None:
        self._busy[did] = f"디자인 v1 · {self.NAMES[w]}가 그리는 중"
        rule = ("하나의 완전한 HTML 파일로 만든다: <!doctype html>부터 </html>까지, CSS는 <style> 안에. "
                "자바스크립트, 외부 파일, 외부 이미지, 네트워크 요청은 쓰지 않는다(글꼴은 시스템 글꼴). "
                "답은 3줄 이내 설명 다음에 ```html 코드 블록 하나만 쓴다.")
        prompt = (self._base(w) + "\n너는 이번 토론의 디자인 담당이다." + prefs + self._img_note(list(imgs))
                  + "\n\n사용자의 말:\n" + text
                  + "\n\n토론 내용:\n" + talk + "\n\n토론 결과대로 화면 디자인을 " + rule)
        out, err = self._call(did, w, wm, prompt, list(imgs), rt)
        if not self._alive(rt):
            return
        html = self._html(out) if not err else ""
        if not html:
            self._add(did, {"who": w, "kind": "error", "text": err or "디자인 HTML을 받지 못했습니다"}, rt)
            return
        v1 = self._save_html(did, html)
        self._add(did, {"who": w, "kind": "design", "model": wm, "text": self._note(out), "file": v1, "ver": 1}, rt)

        # 나머지 둘이 코드 검토
        self._busy[did] = "디자인 검토 · 나머지 두 AI가 코드를 읽고 지적하는 중"
        others = [a for a in self.NAMES if a != w]
        rp = ("검토: 아래는 " + self.NAMES[w] + "가 만든 디자인 HTML이다. 코드를 읽고 화면에 보일 문제"
              "(겹침, 잘림, 글자 크기, 색 대비, 여백, 토론 결과나 취향과 다른 점)를 중요한 순서로 5개 이내 지적한다. "
              "고칠 것이 없으면 '고칠 것 없음'이라고만 쓴다.\n\n```html\n" + html + "\n```")
        rv = self._parallel({a: (rp, models[a]) for a in others}, did, "review", "검토", rt)
        notes = "\n\n".join(f"[{self.NAMES[a]}]\n{rv[a]}" for a in others if a in rv)
        if not notes or not self._alive(rt):
            return
        self._busy[did] = f"디자인 v2 · {self.NAMES[w]}가 검토를 반영하는 중"
        out2, err2 = self._call(did, w, wm, "검토 의견이다:\n\n" + notes
                                + "\n\n맞는 지적은 반영하고, 틀린 지적은 한 줄로 이유를 적어 넘긴다. 고친 전체 디자인을 " + rule,
                                (), rt)
        if not self._alive(rt):
            return
        html2 = self._html(out2) if not err2 else ""
        if not html2:
            self._add(did, {"who": w, "kind": "error", "text": err2 or "고친 디자인 HTML을 받지 못했습니다 (v1을 보세요)"}, rt)
            return
        v2 = self._save_html(did, html2)
        self._add(did, {"who": w, "kind": "design", "model": wm, "text": self._note(out2), "file": v2, "ver": 2,
                        "final": True}, rt)

    @staticmethod
    def _html(out: str) -> str:
        import re as _re
        m = _re.search(r"```html\s*\n(.*?)```", out or "", _re.S | _re.I)
        h = m.group(1) if m else ""
        if not h:
            m = _re.search(r"(<!doctype html.*?</html>)", out or "", _re.S | _re.I)
            h = m.group(1) if m else ""
        return h.strip() if "<" in h and "</html>" in h.lower() else ""

    @staticmethod
    def _note(out: str) -> str:
        import re as _re
        return _re.sub(r"```html\s*\n.*?```", "", out or "", flags=_re.S | _re.I).strip()

    def _save_html(self, did: str, html: str) -> str:
        folder = self.DIR / did
        n = 1 + len(list(folder.glob("design-v*.html")))
        name = f"design-v{n}.html"
        (folder / name).write_text(html, encoding="utf-8")
        return name

    def _parallel(self, jobs: dict, did: str, kind: str, label: str, rt=None) -> dict:
        """jobs: {agent: (prompt, model)} → 동시에 부르고, 도착하는 대로 화면에 말풍선을 더한다."""
        res = {}

        def one(a):
            prompt, model, *rest = jobs[a]
            out, err = self._call(did, a, model, prompt, rest[0] if rest else (), rt)
            if not self._alive(rt):
                return
            if err:
                self._add(did, {"who": a, "kind": "error", "text": f"{label}: {err}"}, rt)
                return
            msg = {"who": a, "kind": kind, "model": model, "text": out}
            if kind == "rebut":
                first = out.lstrip().split("\n", 1)
                tag = first[0].strip().strip("[]*# ")
                if tag in ("동의", "반박", "보충"):
                    msg["tag"] = tag
                    msg["text"] = first[1].strip() if len(first) > 1 else ""
            self._add(did, msg, rt)
            res[a] = out
        with ThreadPoolExecutor(max_workers=3) as ex:
            list(ex.map(one, list(jobs)))
        return res

    # ---- AI 부르기 ----
    def _env(self) -> dict:
        env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
        env["BRAIN_JOURNAL"] = "1"   # 브레인 hook(일지·dream 등)이 토론 호출마다 돌지 않게 한다
        env.setdefault("LANG", "ko_KR.UTF-8")
        return env

    def _proc(self, did: str, args: list, stdin_text, cwd: str):
        """subprocess.run 대신: 실행 중인 프로세스를 기억해 두었다가 Esc(취소) 때 끈다."""
        pr = subprocess.Popen(args, cwd=cwd, env=self._env(), text=True,
                              stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self._procs.setdefault(did, set()).add(pr)
        try:
            out, err = pr.communicate(stdin_text, timeout=self.TIMEOUT)
        except subprocess.TimeoutExpired:
            pr.kill()
            pr.communicate()
            raise
        finally:
            self._procs.get(did, set()).discard(pr)
        return subprocess.CompletedProcess(args, pr.returncode, out, err)

    def _call(self, did: str, agent: str, model: str, prompt: str, images=(), rt=None):
        """(답, 오류). 토론마다 AI별 대화 ID를 저장해 이어서 말한다."""
        exe = shutil.which({"claude": "claude", "codex": "codex", "gemini": "agy"}[agent], path=self._path or None)
        if not exe:
            return "", f"{self.NAMES[agent]} 명령을 찾지 못했습니다"
        d = self._load(did) or {}
        key = f"{agent}:{model}"   # 모델이 바뀌면 다른 대화로 (같은 대화에서 모델을 바꾸면 CLI마다 동작이 달라서)
        sid = (d.get("sessions") or {}).get(key) or ""
        cwd = str(self.DIR / did)
        try:
            images = [n for n in (images or []) if (self.DIR / did / n).is_file()]
            search = bool(rt) and rt in self._search
            if agent == "claude":
                # 검색할 때도 웹 검색·웹페이지 읽기 두 도구만 (파일·명령 도구는 없음)
                args = [exe, "-p", "--tools", "WebSearch,WebFetch" if search else "", "--strict-mcp-config"]
                if search:
                    args += ["--allowedTools", "WebSearch,WebFetch"]
                if images:   # 이미지는 메시지에 담아 보낸다 (stream-json 입력은 stream-json 출력만 된다)
                    args += ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
                    mime = {v: k for k, v in self.IMG_EXT.items()}
                    content = [{"type": "image", "source": {
                        "type": "base64", "media_type": mime[n.rsplit(".", 1)[1]],
                        "data": base64.b64encode((self.DIR / did / n).read_bytes()).decode()}} for n in images]
                    content.append({"type": "text", "text": prompt})
                    stdin = json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n"
                else:
                    args += ["--output-format", "json"]
                    stdin = prompt
                if model:
                    args += ["--model", model]
                if sid:
                    args += ["--resume", sid]
                r = self._proc(did, args, stdin, cwd)
                try:
                    if images:   # 마지막 result 줄만 쓴다
                        lines = [ln for ln in r.stdout.splitlines() if '"type":"result"' in ln.replace(" ", "")]
                        j = json.loads(lines[-1]) if lines else json.loads("")
                    else:
                        j = json.loads(r.stdout)
                except ValueError:
                    return "", "Claude 응답을 읽지 못했습니다" + (f" ({r.stderr.strip()[:200]})" if r.stderr.strip() else "")
                if j.get("is_error"):
                    return "", "Claude 오류: " + str(j.get("result") or "")[:300]
                new_sid, out = j.get("session_id") or "", str(j.get("result") or "")
            elif agent == "codex":
                img_args = [x for n in images for x in ("-i", str(self.DIR / did / n))]
                if search:
                    img_args = ["-c", 'web_search="live"'] + img_args
                if sid:
                    args = [exe, "exec", "resume", "--json", "--skip-git-repo-check",
                            "-c", 'sandbox_mode="read-only"'] + (["-m", model] if model else []) + img_args + ["--", sid, "-"]
                else:
                    args = [exe, "exec", "--json", "--skip-git-repo-check", "-s", "read-only", "-C", cwd] \
                        + (["-m", model] if model else []) + img_args + ["--", "-"]
                r = self._proc(did, args, prompt, cwd)
                new_sid, texts, err = sid, [], ""
                for line in r.stdout.splitlines():
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    if ev.get("type") == "thread.started":
                        new_sid = ev.get("thread_id") or new_sid
                    elif ev.get("type") == "item.completed" and (ev.get("item") or {}).get("type") == "agent_message":
                        texts.append(str(ev["item"].get("text") or ""))
                    elif ev.get("type") in ("error", "turn.failed"):
                        err = str(ev.get("message") or (ev.get("error") or {}).get("message") or "")
                if not texts:
                    return "", "GPT 오류: " + (err or r.stderr.strip()[:200] or "응답 없음")
                out = texts[-1]
            else:
                args = [exe, "-p", prompt, "--output-format", "json", "--mode", "plan"]
                if model:
                    args += ["--model", model]
                if sid:
                    args += ["--conversation", sid]
                r = self._proc(did, args, None, cwd)
                out_txt = r.stdout
                try:
                    j = json.loads(out_txt[out_txt.index("{"): out_txt.rindex("}") + 1])
                except ValueError:
                    return "", "Gemini 응답을 읽지 못했습니다" + (f" ({r.stderr.strip()[:200]})" if r.stderr.strip() else "")
                if str(j.get("status") or "").upper() != "SUCCESS":
                    return "", "Gemini 오류: " + str(j.get("error") or j.get("status") or "")[:300]
                new_sid, out = j.get("conversation_id") or "", str(j.get("response") or "")
        except subprocess.TimeoutExpired:
            return "", f"{self.NAMES[agent]} 응답이 {self.TIMEOUT // 60}분 넘게 걸려 멈췄습니다"
        except Exception as e:
            return "", f"{self.NAMES[agent]} 실행 실패: {e}"
        if not self._alive(rt):
            return "", "취소됨"
        if new_sid and new_sid != sid:
            self._update(did, lambda x: x.setdefault("sessions", {}).__setitem__(key, new_sid))
        out = out.strip()
        return (out, "") if out else ("", f"{self.NAMES[agent]}의 답이 비어 있습니다")

    # ---- 평가 → 취향 후보 ----
    def feedback(self, did: str, text: str, skip: bool = False) -> dict:
        d = self._load(did)
        if d is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        ev = d.get("eval") or {}
        if not ev.get("open"):
            return {"ok": False, "error": "평가할 결과가 없습니다"}
        if skip or not (text or "").strip():
            self._update(did, lambda x: x.__setitem__("eval", {**ev, "open": False}))
            return {"ok": True}
        if did in self._busy:
            return {"ok": False, "error": "아직 진행 중입니다"}

        def mark(x):
            x["eval"] = {**ev, "open": False}
            x["msgs"].append({"who": "user", "kind": "feedback", "text": text.strip(), "t": time.time()})
        self._update(did, mark)
        self._busy[did] = "평가를 취향 후보로 바꾸는 중"
        threading.Thread(target=self._feedback, args=(did, text.strip(), ev.get("mode") or "plan"), daemon=True).start()
        return {"ok": True}

    def _feedback(self, did: str, text: str, mode: str) -> None:
        try:
            d = self._load(did) or {}
            last = next((m for m in reversed(d.get("msgs", [])) if m.get("kind") in ("final", "design")), {})
            what = (last.get("text") or "")[:6000]
            t = self.taste(mode)
            area_hint = ("영역은 공통 또는 아이콘, 앱, 웹, 포스터 같은 디자인 영역" if mode == "design"
                         else "영역은 공통 또는 앱 기획, 발표 자료 같은 기획서 종류")
            prompt = ("사용자가 " + self.MODES[mode] + " 결과물에 평가를 남겼다. 평가를 취향 후보로 바꾼다.\n\n"
                      "[지금 취향 파일 " + t.get("file", "") + " — 참고 자료]\n" + (t.get("text") or "(없음)")
                      + "\n[끝]\n\n[결과물 요약]\n" + what + "\n[끝]\n\n[사용자 평가]\n" + text + "\n[끝]\n\n"
                      "평가에 실제로 담긴 것만 후보로 만든다(지어내지 않는다). 각 후보는 짧은 한 문장 취향이다. "
                      "이번 결과물에만 해당하는 말이면 scope를 '이번만', 다른 작업에도 적용될 취향이면 '항상'으로 추측한다. "
                      + area_hint + "으로 추측한다. 기존 취향과 비교해 action을 정한다: 새것이면 '추가', 비슷한 줄을 다듬으면 '병합', "
                      "반대되는 줄을 바꾸면 '교체', 기존 줄을 없애야 하면 '삭제'. 병합·교체·삭제면 target에 기존 줄의 취향 문장을 그대로 쓴다.\n"
                      "JSON 배열만 답한다. 각 원소: {\"text\": 취향 문장, \"kind\": \"선호\" 또는 \"피할 것\", "
                      "\"scope\": \"항상\" 또는 \"이번만\", \"area\": 영역, \"action\": \"추가\"|\"병합\"|\"교체\"|\"삭제\", "
                      "\"target\": 기존 문장 또는 \"\", \"why\": 근거 한 줄}. 후보가 없으면 [].")
            exe = shutil.which("claude", path=self._path or None)
            model = (d.get("models") or {}).get("claude") or self.DEFAULT["claude"]
            r = subprocess.run([exe or "claude", "-p", "--output-format", "json", "--tools", "", "--strict-mcp-config",
                                "--no-session-persistence", "--model", model],
                               input=prompt, cwd=str(self.DIR), env=self._env(),
                               capture_output=True, text=True, timeout=180)
            res = str(json.loads(r.stdout).get("result") or "")
            raw = json.loads(res[res.index("["): res.rindex("]") + 1])
            cands = []
            for c in raw if isinstance(raw, list) else []:
                if not isinstance(c, dict):
                    continue
                one = lambda k, dflt="": " ".join(str(c.get(k) or dflt).split())[:200]
                cand = {"id": uuid.uuid4().hex[:8], "mode": mode, "text": one("text"),
                        "kind": "피할 것" if one("kind") == "피할 것" else "선호",
                        "scope": "이번만" if one("scope") == "이번만" else "항상",
                        "area": one("area", "공통").strip("#").strip() or "공통",
                        "action": one("action", "추가") if one("action") in ("추가", "병합", "교체", "삭제") else "추가",
                        "target": one("target"), "why": one("why")}
                if not cand["text"] and cand["action"] != "삭제":
                    continue
                cand["state"] = "note" if cand["scope"] == "이번만" else "open"
                cands.append(cand)
            self._update(did, lambda x: x.__setitem__("cands", cands))
            if not cands:
                self._add(did, {"who": "system", "kind": "note", "text": "평가에서 저장할 취향 후보를 찾지 못했어요."})
        except Exception:
            self._add(did, {"who": "system", "kind": "error", "text": "평가를 취향 후보로 바꾸지 못했습니다. 다시 시도해 주세요."})
        finally:
            self._busy.pop(did, None)

    def decide(self, did: str, cid: str, ok: bool) -> dict:
        d = self._load(did)
        if d is None:
            return {"ok": False, "error": "토론을 찾지 못했습니다"}
        cand = next((c for c in d.get("cands", []) if c.get("id") == cid), None)
        if not cand or cand.get("state") != "open":
            return {"ok": False, "error": "이미 처리한 후보입니다"}
        state, err = "no", ""
        if ok:
            err = self._apply_taste(cand)
            state = "err" if err else "ok"

        def mark(x):
            for c in x.get("cands", []):
                if c.get("id") == cid:
                    c["state"] = state
                    c["error"] = err
        self._update(did, mark)
        return {"ok": not err, "error": err}

    def _apply_taste(self, c: dict) -> str:
        """승인한 후보 하나를 브레인 취향 파일에 반영하고 log.md에 덧붙인 뒤 두 파일만 커밋한다."""
        import re as _re
        name = self.TASTE.get(c.get("mode"))
        if not name:
            return "알 수 없는 취향 종류"
        path = self.BRAIN / "wiki" / "taste" / name
        today = time.strftime("%Y-%m-%d")
        with self._taste_lock:
            try:
                lines = path.read_text(encoding="utf-8").split("\n")   # 고치기 직전에 다시 읽는다
            except OSError:
                return "취향 파일을 읽지 못했습니다"
            count_re = _re.compile(r"\s*\((\d+)회, 마지막 [\d-]+\)\s*$")

            def core(line):  # "- 취향 — 근거 (n회, …)" → "취향 — 근거"
                return count_re.sub("", line[2:]).strip()

            def hist_idx():
                return next((i for i, l in enumerate(lines) if l.strip() == "## 바뀐 기록"), len(lines))

            def find(target):
                t = " ".join(target.split())
                if not t:
                    return -1
                for i, l in enumerate(lines[:hist_idx()]):
                    if l.startswith("- ") and "(아직 없음)" not in l and t in " ".join(l.split()):
                        return i
                return -1

            def remove(i):
                old = lines.pop(i)
                # 칸이 비면 "(아직 없음)"을 다시 둔다
                prev_is_head = i > 0 and lines[i - 1].startswith("### ")
                next_not_item = i >= len(lines) or not lines[i].startswith("- ")
                if prev_is_head and next_not_item:
                    lines.insert(i, "- (아직 없음)")
                return old

            def add(text, why, n=1):
                area = c.get("area") or "공통"
                sec = "## " + area
                h = hist_idx()
                s = next((i for i, l in enumerate(lines[:h]) if l.strip() == sec), -1)
                if s < 0:   # 영역 칸이 없으면 바뀐 기록 바로 위에 만든다
                    block = [sec, "### 선호", "- (아직 없음)", "", "### 피할 것", "- (아직 없음)", ""]
                    lines[h:h] = block
                    s = h
                e = next((i for i in range(s + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
                sub = "### " + ("피할 것" if c.get("kind") == "피할 것" else "선호")
                k = next((i for i in range(s + 1, e) if lines[i].strip() == sub), -1)
                if k < 0:
                    lines[e:e] = [sub, "- (아직 없음)", ""]
                    k = e
                j = k + 1
                while j < len(lines) and lines[j].startswith("- "):
                    j += 1
                entry = f"- {text} — {why or '사용자 평가'} ({n}회, 마지막 {today})"
                if lines[k + 1:j] == ["- (아직 없음)"]:
                    lines[k + 1] = entry
                else:
                    lines.insert(j, entry)

            def history(old, new, why):
                h = hist_idx()
                if h == len(lines):
                    lines.extend(["", "## 바뀐 기록"])
                    h = len(lines) - 1
                j = h + 1
                while j < len(lines) and (lines[j].startswith(">") or lines[j].startswith("- ") or not lines[j].strip()):
                    j += 1
                item = f"- ({today}) {old} → {new} — {why or '사용자 평가'}"
                block = lines[h + 1:j]
                if "- (아직 없음)" in block:
                    lines[h + 1 + block.index("- (아직 없음)")] = item
                else:
                    while j > h + 1 and not lines[j - 1].strip():
                        j -= 1
                    lines.insert(j, item)

            act, text, why = c.get("action"), c.get("text", ""), c.get("why", "")
            i = find(c.get("target", "")) if act != "추가" else -1
            if act == "삭제":
                if i < 0:
                    return "지울 기존 취향을 찾지 못했습니다"
                history(core(remove(i)), "삭제", why)
            elif act == "병합" and i >= 0:
                m = count_re.search(lines[i])
                n = int(m.group(1)) + 1 if m else 2
                remove(i)
                add(text, why, n)
            elif act == "교체" and i >= 0:
                old = core(remove(i))
                add(text, why)
                history(old, text, why)
            else:
                add(text, why)
            path.write_text("\n".join(lines), encoding="utf-8")
            # log.md에 덧붙이고 두 파일만 커밋 (push 안 함)
            kind = "기획서" if c.get("mode") == "plan" else "디자인"
            stem = name[:-3]
            try:
                with open(self.BRAIN / "log.md", "a", encoding="utf-8") as f:
                    f.write(f"\n## [{today}] update | 취향 갱신 — {kind}\n- 출처: 사용자 평가 (Local AX Hub 토론)\n"
                            f"- 바뀐 페이지: [[{stem}]]\n")
                rel = f"wiki/taste/{name}"
                env = dict(os.environ, PATH=self._path or os.environ.get("PATH", ""))
                subprocess.run(["git", "-C", str(self.BRAIN), "add", rel, "log.md"], env=env,
                               capture_output=True, timeout=30)
                subprocess.run(["git", "-C", str(self.BRAIN), "commit", "-qm", f"취향 갱신 — {kind}", "--", rel, "log.md"],
                               env=env, capture_output=True, timeout=30)
            except Exception:
                return ""   # 파일에는 반영됨. 커밋만 실패 (다음에 사용자가 커밋할 수 있다)
        return ""

    # ---- 디자인 결과 링크 (이 맥 안에서만) ----
    def link(self, did: str, name: str) -> str:
        import re as _re
        if not self.ID_OK(did) or not _re.fullmatch(r"design-v\d{1,3}\.html", name or ""):
            return ""
        if not (self.DIR / did / name).is_file():
            return ""
        if not self._server:
            self._start_server()
        return f"http://127.0.0.1:{self._port}/d/{did}/{name}" if self._port else ""

    def _start_server(self) -> None:
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import re as _re
        root = self.DIR
        ok = self.ID_OK

        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                m = _re.fullmatch(r"/d/([0-9a-f]{12})/(design-v\d{1,3}\.html)", self.path.split("?")[0])
                f = root / m.group(1) / m.group(2) if m and ok(m.group(1)) else None
                if not f or not f.is_file():
                    self.send_response(404)
                    self.end_headers()
                    return
                body = f.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                # AI가 만든 HTML: 스크립트·외부 요청을 막는다
                self.send_header("Content-Security-Policy",
                                 "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass
        try:
            self._server = ThreadingHTTPServer(("127.0.0.1", 0), H)
            self._port = self._server.server_address[1]
            threading.Thread(target=self._server.serve_forever, daemon=True).start()
        except OSError:
            self._server, self._port = None, 0

    def stop(self) -> None:
        if self._server:
            try:
                self._server.shutdown()
            except Exception:
                pass


class Api:
    """화면(JavaScript)에서 window.pywebview.api.<이름>()으로 부르는 함수들.
    agent는 "claude" / "codex"(GPT) / "gemini" 중 하나."""

    def __init__(self) -> None:
        self._window = None
        self._path = login_path()
        self._sessions = SessionIndex()
        self._codex_idx = CodexIndex()
        self._gemini_idx = AgyIndex()   # Gemini 탭은 Antigravity CLI(agy)를 실행한다
        self._shown = ShownSessions()
        self._usage = Usage()
        self._news = News(self._path)
        self._transcript = Transcript()
        self._conn = Connectors(self._path)
        self._mail = MailDigest(self._path)
        self._brain = Brain(self._path)
        self._debate = Debate(self._path)
        self._rec = Recorder(APP_DIR, self._path)
        self._plan = Planner(APP_DIR, self._path)
        self._terms = {a: Term(self, a) for a in AGENTS}
        self._tasks = TaskLog(APP_DIR / "work_log.json")
        self._multi = Multi(APP_DIR, self._path, self._env, lambda tag: Term(self, tag), self._transcript.read,
                            lambda sid: bool(self._sessions.find(sid)), use=CardUse, krw=self._tasks.krw)
        self._multi._tab_send = self._send_to_tab
        self._offset = 0  # Claude events.log 읽은 위치
        self._state_lock = threading.Lock()
        self._polled = {a: 0.0 for a in AGENTS}               # 화면이 마지막으로 상태를 물어본 때
        self._pending: dict[str, list] = {a: [] for a in AGENTS}   # 화면 대신 읽어 둔 이벤트
        self._awake = KeepAwake(STATE_DIR, self._any_busy)
        # Codex·Gemini 상태: 대화 ID, 실행 옵션, 기록 파일 꼬리, 화면용 상태
        self._run: dict[str, dict] = {a: {} for a in AGENTS}
        self._gemini_models: list = []
        self._agy_limits: dict = {}      # 마지막으로 받은 Antigravity 한도 사용량
        self._agy_limits_until = 0.0     # 이때까지는 다시 받지 않는다
        self._agy_limits_lock = threading.Lock()
        threading.Thread(target=self._load_gemini_models, daemon=True).start()

    # ---- 공통 ----
    def _env(self) -> dict:
        env = dict(os.environ)
        env.update({
            "PATH": self._path,
            "TERM": "xterm-256color",
            "COLORTERM": "truecolor",
            "LANG": env.get("LANG") or "ko_KR.UTF-8",
            "LC_CTYPE": env.get("LC_CTYPE") or "UTF-8",
        })
        return env

    def start(self, agent: str, cols: int, rows: int, resume_id: str | None = None, opts: dict | None = None) -> dict:
        """새 대화를 시작한다. resume_id를 주면 그 지난 대화를 불러온다.
        opts(Codex·Gemini만): {"model", "mode", "effort"} — 바꾸면 같은 대화를 새 설정으로 다시 연다."""
        if agent not in AGENTS:
            return {"ok": False, "error": "알 수 없는 에이전트"}
        self._tasks.close(agent)
        return getattr(self, "_start_" + agent)(cols, rows, resume_id or None, opts or {})

    def write(self, agent: str, data: str) -> None:
        if agent in self._terms:
            self._terms[agent].write(data)

    def resize(self, agent: str, cols: int, rows: int) -> None:
        if agent in self._terms:
            self._terms[agent].resize(cols, rows)

    def sessions(self, agent: str) -> list:
        only = self._shown.ids(agent)
        if agent == "claude":
            return self._sessions.list(only=only)
        if agent == "codex":
            return self._codex_idx.list(only)
        if agent == "gemini":
            return self._gemini_idx.list(only)
        return []

    def models(self, agent: str) -> dict:
        if agent == "codex":
            return {"models": self._codex_models(), "efforts": list(EFFORTS)}
        if agent == "gemini":
            if not self._gemini_models:
                threading.Thread(target=self._load_gemini_models, daemon=True).start()   # 로그인 뒤 다시 시도
            return {"models": self._gemini_models or GEMINI_FALLBACK, "efforts": list(EFFORTS),
                    "login": getattr(self, "_gemini_login", True)}
        return {"models": [], "efforts": list(EFFORTS)}

    def usage(self, agent: str = "claude") -> dict:
        if agent == "claude":
            return self._usage.get()
        if agent == "codex":
            rl = (self._run["codex"].get("status") or {}).get("_raw_limits") or self._codex_idx.latest_limits()
            if not rl:
                return {"ok": False, "error": "아직 Codex 사용 기록이 없습니다. 한 번 대화하면 표시됩니다."}
            limits = []
            for key in ("primary", "secondary"):
                x = rl.get(key) or {}
                if x.get("used_percent") is None:
                    continue
                mins = x.get("window_minutes") or 0
                label, hours = ("현재 세션", 5) if mins and mins <= 24 * 60 else ("이번 주", 168)
                if mins > 8 * 24 * 60:   # 무료 요금제는 30일 한도다
                    hours = round(mins / 60)
                    label = f"{round(hours / 24)}일 한도"
                if mins and mins <= 24 * 60:
                    hours = round(mins / 60) or 5
                limits.append({"kind": key, "label": label, "percent": x.get("used_percent"),
                               "resets_at": x.get("resets_at"), "hours": hours})
            return {"ok": True, "plan": str(rl.get("plan_type") or ""), "limits": limits,
                    "note": "Codex 마지막 기록 기준"}
        return self._agy_usage_limits()

    def state(self, agent: str = "claude") -> dict:
        if agent not in AGENTS:
            return {"events": [], "status": None}
        with self._state_lock:
            self._polled[agent] = time.time()
            r = getattr(self, "_state_" + agent)()
            r["events"] = self._pending[agent] + r["events"]
            self._pending[agent] = []
        r["task"] = self._tasks.current(agent)      # 지금 하는 작업의 시작 시각·토큰
        r["log_v"] = self._tasks.version(agent)     # 바뀌면 화면이 task_log를 다시 읽는다
        return r

    def _any_busy(self) -> bool:
        """탭 대화창이나 멀티에이전트에 돌아가는(허락을 기다리는 것 포함) 작업이 있는지."""
        for a in AGENTS:
            if self._terms[a].fd < 0:
                continue
            with self._state_lock:
                if time.time() - self._polled[a] > 5:   # 뚜껑을 닫아 화면이 멈췄으면 여기서 대신 읽는다
                    self._pending[a] = (self._pending[a] + getattr(self, "_state_" + a)()["events"])[-20:]
            if self._tasks.current(a) or (a == "claude" and self._tasks.behind):
                return True
        return any(not c.get("stopped") and (self._multi._rt.get(c["n"]) or {}).get("st") in ("run", "ask")
                   for c in list(self._multi.cards))

    def awake(self) -> dict:
        return self._awake.state()

    def awake_set(self, on: bool) -> dict:
        return self._awake.set(bool(on))

    def task_log(self, agent: str = "claude") -> list:
        return self._tasks.list(agent)

    # ---- Claude ----
    def _start_claude(self, cols: int, rows: int, resume_id: str | None, opts: dict) -> dict:
        work_dir = WORK_DIR
        if resume_id:
            info = self._sessions.find(resume_id)
            if not info:
                return {"ok": False, "error": "그 대화를 찾을 수 없습니다."}
            if info["cwd"] and Path(info["cwd"]).is_dir():
                work_dir = Path(info["cwd"])
            extra = ["--resume", resume_id]
            self._shown.add("claude", resume_id)
        else:
            # 새 대화는 ID를 앱이 정해서 넘긴다 → 바로 "앱 목록에 보일 대화"에 넣을 수 있다
            new_id = str(uuid.uuid4())
            extra = ["--session-id", new_id]
            self._shown.add("claude", new_id)
        self._terms["claude"].stop()
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        EVENTS.write_text("")
        STATUS.unlink(missing_ok=True)
        self._offset = 0
        claude = shutil.which("claude", path=self._path)
        if not claude:
            return {"ok": False, "error": "claude 명령을 찾을 수 없습니다. Claude Code가 설치되어 있는지 확인하세요."}
        self._terms["claude"].spawn(claude, [claude, "--settings", app_settings(), *extra], work_dir, self._env(), cols, rows)
        return {"ok": True, "cwd": short_path(str(work_dir))}

    def set_model(self, agent: str, model: str) -> bool:
        """Claude: 대화를 끊지 않고 모델만 바꾼다 (터미널에 /model 명령을 대신 입력)."""
        if agent != "claude" or model not in MODELS:
            return False
        return self._slash("/model " + model)

    def set_effort(self, agent: str, level: str) -> bool:
        """Claude: 생각 깊이(effort)를 바꾼다 (터미널에 /effort 명령을 대신 입력)."""
        if agent != "claude" or level not in EFFORTS:
            return False
        return self._slash("/effort " + level)

    def _slash(self, cmd: str) -> bool:
        t = self._terms["claude"]
        if t.fd < 0:
            return False
        t.write("\x15" + cmd)  # Ctrl+U로 입력칸을 비운 뒤 명령 입력, 잠깐 쉬고 Enter
        time.sleep(0.15)
        t.write("\r")
        return True

    def _state_claude(self) -> dict:
        status = self._status()
        sid = status.get("session_id") if isinstance(status, dict) else None
        if sid:
            self._shown.add("claude", sid)  # 불러온 대화가 새 ID로 이어지는 경우도 목록에 남긴다
        events = self._new_events()
        if self._tasks.claude_poll(time.time()):
            events.append({"hook_event_name": "Stop", "stopped": True, "_t": time.time()})
        return {"events": events, "status": status}

    def _new_events(self) -> list:
        try:
            with open(EVENTS, "rb") as f:
                if f.seek(0, os.SEEK_END) < self._offset:
                    self._offset = 0   # 파일이 비워졌으면 처음부터 다시 읽는다 (안 그러면 기록이 끊긴다)
                f.seek(self._offset)
                chunk = f.read()
        except OSError:
            return []
        text = chunk.decode("utf-8", "replace")
        dec = json.JSONDecoder()
        out, i, used = [], 0, 0
        now = time.time()
        while True:
            while i < len(text) and text[i].isspace():
                i += 1
            if i >= len(text):
                used = len(text)
                break
            try:
                obj, j = dec.raw_decode(text, i)
            except ValueError:
                break  # 아직 다 안 써진 이벤트 → 다음에 다시 읽음
            if isinstance(obj, dict):
                self._tasks.claude_event(obj, now)
                # 화면에 필요한 것만 넘긴다 (파일 내용 같은 큰 값은 버림)
                ti = obj.get("tool_input") if isinstance(obj.get("tool_input"), dict) else {}
                out.append({
                    "hook_event_name": obj.get("hook_event_name"),
                    "tool_name": obj.get("tool_name"),
                    "tool_input": {k: ti[k] for k in ("file_path", "notebook_path", "command", "description", "pattern", "query") if k in ti},
                    "prompt": _short(obj.get("prompt")),
                    "message": _short(obj.get("message")),
                    "waiting": obj.get("notification_type") == "idle_prompt",   # 허락 요청이 아니라 다음 입력을 기다린다는 알림
                    "behind": self._tasks.running_behind(obj),
                    "_t": now,
                })
            i = used = j
        self._offset += len(text[:used].encode("utf-8"))
        return out[-20:]

    def _status(self):
        try:
            return json.loads(STATUS.read_text())
        except Exception:
            return None

    # ---- Codex (GPT) ----
    def _codex_models(self) -> list:
        out, seen = [], set()
        try:
            cfg = (HOME / ".codex" / "config.toml").read_text()
            for line in cfg.splitlines():
                if line.strip().startswith("model ") or line.strip().startswith("model="):
                    m = line.split("=", 1)[1].strip().strip('"')
                    out.append({"id": m, "name": m + " (기본)"})
                    seen.add(m)
                    break
        except OSError:
            pass
        try:
            for m in json.loads((HOME / ".codex" / "models_cache.json").read_text()).get("models", []):
                if m.get("visibility") == "list" and m.get("slug") not in seen:
                    out.append({"id": m["slug"], "name": m.get("display_name") or m["slug"]})
                    seen.add(m["slug"])
        except (OSError, ValueError, KeyError):
            pass
        return out

    def _start_codex(self, cols: int, rows: int, resume_id: str | None, opts: dict) -> dict:
        codex = shutil.which("codex", path=self._path)
        if not codex:
            return {"ok": False, "error": "codex 명령을 찾을 수 없습니다. Codex CLI가 설치되어 있는지 확인하세요."}
        work_dir = WORK_DIR
        args = [codex]
        if resume_id:
            info = self._codex_idx.find(resume_id)
            if not info and self._codex_idx.file(resume_id):
                resume_id = None   # 아직 질문이 없는 빈 대화: 이어 갈 내용이 없으니 새로 연다
            elif not info:
                return {"ok": False, "error": "그 대화를 찾을 수 없습니다."}
        if resume_id:
            if info["cwd"] and Path(info["cwd"]).is_dir():
                work_dir = Path(info["cwd"])
            args += ["resume", resume_id]
            self._shown.add("codex", resume_id)
        if opts.get("model"):
            args += ["-m", str(opts["model"])]
        if opts.get("effort") in EFFORTS:
            args += ["-c", 'model_reasoning_effort="%s"' % opts["effort"]]
        if opts.get("mode") in CODEX_MODES:
            args += CODEX_MODES[opts["mode"]]
        run = self._run["codex"] = {"sid": resume_id, "cwd": str(work_dir), "t0": time.time(),
                                    "opts": dict(opts), "tail": None, "status": {}}
        if resume_id:
            self._codex_attach(run)
        self._terms["codex"].spawn(codex, args, work_dir, self._env(), cols, rows)
        return {"ok": True, "cwd": short_path(str(work_dir))}

    def _codex_attach(self, run: dict) -> None:
        f = self._codex_idx.file(run["sid"])
        if not f:
            return
        run["tail"] = Tail(f, from_end=True)
        for line in run["tail"].read_all_old():  # 지난 기록에서는 상태(모델·모드·사용량)만 얻는다
            self._codex_line(run, line, [], old=True)

    def _codex_line(self, run: dict, line: bytes, out: list, old: bool = False) -> None:
        try:
            o = json.loads(line)
        except ValueError:
            return
        t, p = o.get("type"), o.get("payload") or {}
        pt = p.get("type")
        st = run["status"]
        now = time.time()
        if t == "event_msg":
            self._codex_task(run, pt, p, _iso_ts(o.get("timestamp")) or now, old)
        if t == "turn_context":
            st["model"] = {"id": p.get("model"), "display_name": p.get("model")}
            if p.get("effort"):
                st["effort"] = {"level": p.get("effort")}
            sb = (p.get("sandbox_policy") or {}).get("type")
            st["mode"] = {"read-only": "read-only", "workspace-write": "auto", "danger-full-access": "full"}.get(sb, st.get("mode"))
        elif t == "event_msg" and pt == "token_count":
            info = p.get("info") or {}
            win = info.get("model_context_window")
            last = (info.get("last_token_usage") or {}).get("total_tokens")
            if win and last:
                st["context_window"] = {"used_percentage": 100.0 * last / win}
            rl = p.get("rate_limits")
            if rl:
                st["_raw_limits"] = rl
                st["rate_limits"] = {
                    "five_hour": {"used_percentage": (rl.get("primary") or {}).get("used_percent"),
                                  "resets_at": (rl.get("primary") or {}).get("resets_at")},
                    "seven_day": {"used_percentage": (rl.get("secondary") or {}).get("used_percent"),
                                  "resets_at": (rl.get("secondary") or {}).get("resets_at")},
                }
        elif t == "event_msg" and self._codex_prompt(p):
            out.append({"hook_event_name": "UserPromptSubmit", "prompt": _short(self._codex_prompt(p)), "_t": now})
        elif t == "event_msg" and pt in ("task_complete", "turn_aborted"):
            out.append({"hook_event_name": "Stop", "stopped": pt == "turn_aborted", "_t": now})
        elif t == "event_msg" and str(pt).endswith("approval_request"):
            out.append({"hook_event_name": "Notification", "message": "승인이 필요합니다", "_t": now})
        elif t == "response_item" and pt in ("function_call", "custom_tool_call", "local_shell_call"):
            out.append({"hook_event_name": "PreToolUse", "_t": now, **self._codex_tool(p)})
        elif t == "response_item" and pt in ("function_call_output", "custom_tool_call_output"):
            out.append({"hook_event_name": "PostToolUse", "_t": now})

    @staticmethod
    def _codex_prompt(p: dict) -> str:
        """사용자가 보낸 글. 예전 Codex는 user_message, 요즘은 item_completed의 UserMessage로 남긴다."""
        if p.get("type") == "user_message":
            return str(p.get("message") or "")
        item = p.get("item") or {}
        if p.get("type") == "item_completed" and item.get("type") == "UserMessage":
            return " ".join(str(c.get("text") or "") for c in item.get("content") or [] if isinstance(c, dict)).strip() or "(이미지)"
        return ""

    def _codex_task(self, run: dict, pt: str, p: dict, ts: float, old: bool) -> None:
        """작업 기록: 시작·끝과 호출별 토큰. 지난 기록(old)에서는 누적 토큰 값만 맞춰 둔다."""
        if pt == "token_count":
            info = p.get("info") or {}
            tot, last, prev = info.get("total_token_usage") or {}, info.get("last_token_usage") or {}, run.get("tok") or {}
            if not tot or tot == prev:
                return   # 같은 값이 한 번 더 써진 줄
            run["tok"] = tot
            keys = ("input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens")
            d = [int(tot.get(k) or 0) - int(prev.get(k) or 0) for k in keys]
            if min(d) < 0:   # 누적이 다시 시작된 경우
                d = [int(last.get(k) or 0) for k in keys]
            if old or not any(d):
                return
            run["n"] = run.get("n", 0) + 1
            self._tasks.add("codex", str(run["n"]), (run["status"].get("model") or {}).get("id"),
                            {"in": max(0, d[0] - d[1] - d[2]), "read": d[1], "w5": d[2], "w1h": 0, "out": d[3]})
        elif old:
            return
        elif pt == "task_started":
            self._tasks.begin("codex", "새 요청", ts)
        elif pt in ("task_complete", "turn_aborted"):
            self._tasks.end("codex", ts, stopped=pt == "turn_aborted")
        elif self._codex_prompt(p):
            self._tasks.set_prompt("codex", self._codex_prompt(p))

    @staticmethod
    def _codex_tool(p: dict) -> dict:
        import re
        name = p.get("name") or "shell"
        raw = p.get("arguments") or p.get("input") or ""
        args = {}
        if isinstance(raw, str):
            try:
                args = json.loads(raw)
            except ValueError:
                args = {}
        if p.get("type") == "local_shell_call":
            cmd = (p.get("action") or {}).get("command")
            return {"tool_name": "Bash", "tool_input": {"command": " ".join(cmd) if isinstance(cmd, list) else _short(cmd)}}
        if name in ("exec_command", "shell", "container.exec"):
            cmd = args.get("cmd") or args.get("command")
            return {"tool_name": "Bash", "tool_input": {"command": _short(" ".join(cmd) if isinstance(cmd, list) else cmd)}}
        if name == "apply_patch":
            m = re.search(r"\*\*\* (?:Update|Add|Delete) File: (\S+)", str(raw))
            return {"tool_name": "Edit", "tool_input": {"file_path": m.group(1) if m else ""}}
        if name == "exec" and isinstance(raw, str):  # 자바스크립트로 여러 도구를 묶어 부르는 방식
            m = re.search(r'cmd\s*:\s*"((?:[^"\\]|\\.)*)"', raw)
            if m:
                return {"tool_name": "Bash", "tool_input": {"command": _short(m.group(1).replace('\\"', '"').replace("\\n", " "))}}
        if name in ("web_search", "search"):
            return {"tool_name": "WebSearch", "tool_input": {"query": _short(args.get("query"))}}
        return {"tool_name": name, "tool_input": {}}

    def _state_codex(self) -> dict:
        run = self._run["codex"]
        if not run:
            return {"events": [], "status": None}
        if not run.get("sid"):  # 새 대화: Codex가 기록 파일을 만들면 ID를 알아낸다
            sid = self._codex_idx.newest_since(run["t0"], run["cwd"])
            if sid:
                run["sid"] = sid
                self._shown.add("codex", sid)
                f = self._codex_idx.file(sid)
                if f:
                    run["tail"] = Tail(f, from_end=False)
        out: list = []
        if run.get("tail"):
            for line in run["tail"].new_lines():
                self._codex_line(run, line, out)
        st = dict(run["status"])
        st["session_id"] = run.get("sid")
        o = run.get("opts") or {}
        if o.get("mode") and "mode" not in st:
            st["mode"] = o["mode"]
        if o.get("model") and "model" not in st:
            st["model"] = {"id": o["model"], "display_name": o["model"]}
        return {"events": out[-20:], "status": st}

    def _gemini_task(self, run: dict, info: dict, prev: dict | None, busy: bool, now: float) -> None:
        """작업 기록: 마지막 입력 시각이 바뀌면 시작, 쉬는 상태가 2초 이어지면 끝."""
        sid, sent = run["sid"], self._gemini_idx._ts(info["last_input"])
        changed = info["last_input"] != prev["last_input"] if prev else sent >= run["t0"] - 2
        if changed:
            if self._tasks.current("gemini"):
                self._gemini_tokens(run)
                run["gen"] = run.get("gen_seen", -1)
            self._tasks.begin("gemini", info["title"], sent if now - 60 < sent <= now else now)
            run["idle_at"] = 0
            if prev is None:
                run["gen"] = -1   # 새 대화의 첫 작업은 처음부터 센다
        if self._tasks.current("gemini"):
            self._gemini_tokens(run)
            if busy:
                run["idle_at"] = 0
            else:
                run["idle_at"] = run.get("idle_at") or now
                if now - run["idle_at"] >= 2:
                    self._tasks.end("gemini", run["idle_at"])
                    run["gen"] = run.get("gen_seen", -1)
        elif prev is None:
            run["gen"] = run["gen_seen"] = agy_usage(sid, -1, only_max=True)

    def _gemini_tokens(self, run: dict) -> None:
        # 이미 센 호출은 건너뛰되, 마지막 하나는 값이 늦게 채워질 수 있어 다시 읽는다
        for idx, model, u in agy_usage(run["sid"], max(run.get("gen", -1), run.get("gen_seen", -1) - 1)):
            self._tasks.add("gemini", str(idx), model, u)
            run["gen_seen"] = max(run.get("gen_seen", -1), idx)

    # ---- Gemini 탭: Antigravity CLI(agy) ----
    # 개인 Google 계정은 2026년 6월부터 Gemini CLI 로그인이 막혀, 후속 도구인 agy를 실행한다.
    def _agy(self) -> str | None:
        return shutil.which("agy", path=self._path + os.pathsep + str(HOME / ".local" / "bin"))

    def _agy_usage_limits(self) -> dict:
        """`agy usage`로 한도 사용량을 받는다 (약 5초, AI를 부르지 않아 토큰을 쓰지 않음). 5분, 실패하면 1분 동안 다시 받지 않는다."""
        with self._agy_limits_lock:
            if time.monotonic() >= self._agy_limits_until:
                self._agy_limits = self._read_agy_limits()
                self._agy_limits_until = time.monotonic() + (300 if self._agy_limits["ok"] else 60)
            return self._agy_limits

    def _read_agy_limits(self) -> dict:
        agy = self._agy()
        if not agy:
            return {"ok": False, "error": "agy 명령을 찾을 수 없습니다. Antigravity CLI가 설치되어 있는지 확인하세요."}
        try:
            r = subprocess.run([agy, "usage", "--output-format", "json"], capture_output=True, text=True, timeout=30,
                               env=self._env(), cwd=str(WORK_DIR), stdin=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            return {"ok": False, "error": "Antigravity 사용량을 받지 못했습니다. 1분 뒤 다시 시도합니다."}
        if "sign in" in (r.stdout + r.stderr).lower():
            return {"ok": False, "error": "Antigravity 로그인이 필요합니다. 터미널에서 로그인하면 표시됩니다."}
        limits = []
        try:
            for g in json.loads(r.stdout)["command"]["data"]["groups"]:
                name = "Gemini" if g["name"].startswith("Gemini") else "Claude·GPT" if g["name"].startswith("Claude") else g["name"]
                for b in sorted(g.get("buckets") or [], key=lambda b: b.get("window") != "5h"):
                    left = b.get("remaining_fraction")   # agy는 남은 양을 준다 → 다른 탭처럼 쓴 양으로 바꾼다
                    if left is None:
                        continue
                    short = b.get("window") == "5h"
                    limits.append({"kind": b.get("id") or "", "label": f"{name} · {'5시간' if short else '이번 주'}",
                                   "percent": round((1 - left) * 100, 1), "resets_at": b.get("reset_time"),
                                   "hours": 5 if short else 168})
        except (ValueError, KeyError, TypeError, AttributeError):
            return {"ok": False, "error": "Antigravity 사용량 형식을 읽지 못했습니다."}
        if not limits:
            return {"ok": False, "error": "이 Antigravity 요금제에는 표시할 한도가 없습니다."}
        return {"ok": True, "plan": "", "limits": limits, "note": "5분마다 갱신"}

    def _load_gemini_models(self) -> None:
        import re
        if getattr(self, "_agy_models_busy", False):
            return
        agy = self._agy()
        if not agy:
            return
        self._agy_models_busy = True
        try:
            r = subprocess.run([agy, "models"], capture_output=True, text=True, timeout=60,
                               env=self._env(), cwd=str(WORK_DIR), stdin=subprocess.DEVNULL)
            out = r.stdout
            # 로그인이 풀려 있으면 목록 대신 "Please sign in"이 나온다 → 화면에 '로그인 필요'로 보여 준다
            self._gemini_login = "sign in" not in (r.stdout + r.stderr).lower()
        except Exception:
            return
        finally:
            self._agy_models_busy = False
        models = []
        for line in out.splitlines():
            line = re.sub(r"\x1b\[[0-9;]*m", "", line).strip(" -*•\t")
            if "\t" in line:   # 지금 형식: "gemini-4-neon-high<탭>Gemini 4 Neon (High)"
                mid, name = [x.strip() for x in line.split("\t", 1)]
                if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]*", mid) and re.search(r"\d", mid):
                    models.append({"id": mid, "name": name or mid})
                continue
            m = re.match(r"^([A-Za-z0-9][A-Za-z0-9._:/-]*[0-9A-Za-z])(?:\s+[-—(:]\s*(.+?)\)?)?\s*$", line)
            if not m or not re.search(r"\d", m.group(1)) or line.lower().startswith(("fetching", "error", "available")):
                continue
            models.append({"id": m.group(1), "name": (m.group(2) or m.group(1)).strip()})
        if models:
            self._gemini_models = models

    def _start_gemini(self, cols: int, rows: int, resume_id: str | None, opts: dict) -> dict:
        agy = self._agy()
        if not agy:
            return {"ok": False, "error": "agy 명령을 찾을 수 없습니다. Antigravity CLI가 설치되어 있는지 확인하세요."}
        work_dir = WORK_DIR
        args = [agy]
        sid = None
        if resume_id:
            info = self._gemini_idx.find(resume_id)
            if not info:
                return {"ok": False, "error": "그 대화를 찾을 수 없습니다."}
            if info.get("cwd") and Path(info["cwd"]).is_dir():
                work_dir = Path(info["cwd"])
            args += ["--conversation", resume_id]
            sid = resume_id
            self._shown.add("gemini", sid)
        if opts.get("model"):
            args += ["--model", str(opts["model"])]
        mode = opts.get("mode") if opts.get("mode") in GEMINI_MODES else "accept-edits"
        args += ["--mode", mode]
        if opts.get("effort") in EFFORTS:
            args += ["--effort", str(opts["effort"])]
        run = self._run["gemini"] = {"sid": sid, "cwd": str(work_dir), "opts": dict(opts), "t0": time.time(),
                                     "status": {"mode": mode}, "prev": None}
        if opts.get("model"):
            run["status"]["model"] = {"id": opts["model"], "display_name": opts["model"]}
        if opts.get("effort") in EFFORTS:
            run["status"]["effort"] = {"level": opts["effort"]}
        self._terms["gemini"].spawn(agy, args, work_dir, self._env(), cols, rows)
        return {"ok": True, "cwd": short_path(str(work_dir))}

    def _state_gemini(self) -> dict:
        """agy 요약표의 상태(진행 중/대기)·단계 수·마지막 입력 시각이 바뀌면 화면 알림을 만든다."""
        run = self._run["gemini"]
        if not run:
            return {"events": [], "status": None}
        now = time.time()
        if not run.get("sid"):   # 새 대화: agy가 요약표에 대화를 만들면 ID를 알아낸다
            sid = self._gemini_idx.newest_since(run["t0"], run["cwd"])
            if sid:
                run["sid"] = sid
                self._shown.add("gemini", sid)
        out: list = []
        info = self._gemini_idx.find(run["sid"]) if run.get("sid") else None
        if info:
            prev = run.get("prev")
            busy = info["status"] not in ("", "CASCADE_RUN_STATUS_IDLE")
            if prev is not None:
                if info["last_input"] != prev["last_input"]:
                    out.append({"hook_event_name": "UserPromptSubmit", "prompt": "새 요청", "_t": now})
                if info["steps"] > prev["steps"] and busy:
                    out.append({"hook_event_name": "PreToolUse", "tool_name": "작업", "_t": now,
                                "tool_input": {"description": f"{info['steps']}단계 진행 중"}})
                if prev["busy"] and not busy:
                    out.append({"hook_event_name": "Stop", "_t": now})
            self._gemini_task(run, info, prev, busy, now)
            run["prev"] = {"last_input": info["last_input"], "steps": info["steps"], "busy": busy}
        st = dict(run["status"])
        st["session_id"] = run.get("sid")
        return {"events": out[-20:], "status": st}

    # ---- News ----
    def news(self) -> dict:
        return self._news.get()

    def news_refresh(self) -> dict:
        return self._news.refresh()

    # ---- 업무: Gmail, Notion (읽기만) ----
    def work(self, kind: str) -> dict:
        return self._mail.inbox() if kind == "gmail" else self._conn.get(kind)

    def work_refresh(self, kind: str) -> dict:
        if kind == "gmail":
            self._mail.refresh()
            return self._mail.inbox()
        return self._conn.refresh(kind)

    # ---- 메일 정리 (읽기만) ----
    def mail(self) -> dict:
        return self._mail.get()

    def mail_refresh(self) -> dict:
        return self._mail.refresh()

    def notion_search(self, query: str) -> dict:
        return self._conn.search_notion(query)

    def notion_page(self, url: str, fresh: bool = False) -> dict:
        return self._conn.read_notion(url, bool(fresh))

    # ---- 읽기 모드: Claude 대화 기록 ----
    def transcript(self, sid: str, offset: int = 0) -> dict:
        return self._transcript.read(sid, offset)

    def open_url(self, url: str) -> bool:
        # 앱이 받아 둔 주소(뉴스, 메일, Notion 페이지)만 평소 쓰는 브라우저로 연다
        if isinstance(url, str) and url and (url in self._news.urls() or url in self._conn.urls() or url in self._mail.urls()):
            webbrowser.open(url)
            return True
        return False

    def open_term_link(self, url: str) -> bool:
        # 터미널에서 사용자가 누른 링크. http/https만 평소 쓰는 브라우저로 연다 (확인 창은 화면 쪽에서 띄운다)
        if isinstance(url, str) and url.lower().startswith(("http://", "https://")):
            return webbrowser.open(url)
        return False

    # ---- 브레인 (읽기만) ----
    def brain_graph(self) -> dict:
        return self._brain.graph()

    def brain_stamp(self) -> str:
        return self._brain.stamp()

    def brain_ask(self, question: str) -> dict:
        return self._brain.ask(question)

    def brain_cancel(self) -> dict:
        return self._brain.cancel()

    def brain_history(self) -> list:
        return self._brain.history()[-10:]

    # ---- 녹음 분석 (recorder.py) ----
    def rec(self, op: str, a: dict | None = None) -> dict:
        return self._rec.call(op, a)

    # ---- 기획 (planner.py) ----
    def plan(self, op: str, a: dict | None = None) -> dict:
        return self._plan.call(op, a)

    # ---- 멀티에이전트 (multi.py) ----
    def multi(self, op: str, a: dict | None = None) -> dict:
        return self._multi.call(op, a)

    def _send_to_tab(self, agent: str, text: str) -> None:
        """지휘를 맡은 에이전트가 Claude·GPT·Antigravity 탭의 대화창에 보낸 일을 입력칸에 넣고 Enter를 누른다."""
        t = self._terms[agent]
        t.write("\x1b[200~" + text + "\x1b[201~")
        time.sleep(0.4)
        t.write("\r")

    # ---- 토론 ----
    def debate_list(self) -> list:
        return self._debate.list()

    def debate_new(self, mode: str = "research") -> dict:
        return self._debate.new(mode)

    def debate_get(self, did: str) -> dict:
        return self._debate.get(did)

    def debate_send(self, did: str, text: str, mode: str, models: dict, writer: dict, images=None) -> dict:
        return self._debate.send(did, text, mode, models, writer, images)

    def debate_image(self, did: str, name: str) -> str:
        return self._debate.image(did, name)

    def debate_cancel(self, did: str) -> dict:
        return self._debate.cancel(did)

    def debate_run(self, did: str, text: str) -> dict:
        return self._debate.run_brief(did, text)

    def debate_taste(self, mode: str) -> dict:
        return self._debate.taste(mode)

    def debate_feedback(self, did: str, text: str, skip: bool = False) -> dict:
        return self._debate.feedback(did, text, skip)

    def debate_decide(self, did: str, cid: str, ok: bool) -> dict:
        return self._debate.decide(did, cid, bool(ok))

    def debate_models(self) -> dict:
        """토론에서 고를 모델 목록. 기본값: Claude Sonnet 5.5 / GPT gpt-6-luna / Gemini agy 기본 모델."""
        names = {"claude-fable-5-2": "Fable 5.2", "claude-opus-5-6": "Opus 5.6", "claude-opus-5-5": "Opus 5.5",
                 "claude-sonnet-5-6": "Sonnet 5.6", "claude-sonnet-5-5": "Sonnet 5.5", "claude-haiku-5-5": "Haiku 5.5"}
        # GPT: Codex가 이 계정에 보여 주는 모델(models_cache의 list)만. 설정 파일의 기본값(gpt-6-astra)은
        # ChatGPT 무료 계정에서 "지원 안 함"으로 거절돼서 넣지 않는다.
        codex = []
        try:
            for m in json.loads((HOME / ".codex" / "models_cache.json").read_text()).get("models", []):
                if m.get("visibility") == "list" and m.get("slug"):
                    codex.append({"id": m["slug"], "name": m.get("display_name") or m["slug"]})
        except (OSError, ValueError):
            pass
        codex.sort(key=lambda m: m["id"] != "gpt-6-luna")
        if not codex:
            codex = [{"id": "gpt-6-luna", "name": "gpt-6-luna"}]
        if not self._gemini_models:
            threading.Thread(target=self._load_gemini_models, daemon=True).start()
        return {
            "claude": [{"id": m, "name": names.get(m, m)} for m in MODELS],
            "codex": codex,
            "gemini": [{"id": "", "name": "agy 기본 모델"}] + list(self._gemini_models or []),
            "gemini_login": getattr(self, "_gemini_login", True),
            "default": dict(Debate.DEFAULT),
        }

    def debate_link(self, did: str, url: str) -> bool:
        """토론 답변에 적힌 출처 링크만 평소 쓰는 브라우저로 연다."""
        if not isinstance(url, str) or not url.startswith(("http://", "https://")):
            return False
        if not any(url in str(m.get("text") or "") for m in (self._debate._load(did) or {}).get("msgs", [])):
            return False
        return webbrowser.open(url)

    def debate_open(self, did: str, name: str) -> dict:
        url = self._debate.link(did, name)
        if not url:
            return {"ok": False, "error": "디자인 파일을 찾지 못했습니다"}
        webbrowser.open(url)
        return {"ok": True, "url": url}

    # ---- 내부 ----
    def _js(self, code: str) -> None:
        w = self._window
        if not w:
            return
        try:
            (getattr(w, "run_js", None) or w.evaluate_js)(code)
        except Exception:
            pass

    def _stop_all(self) -> None:
        self._awake.stop()
        for a in AGENTS:
            self._tasks.close(a)
        for t in self._terms.values():
            t.stop()
        self._debate.stop()
        self._brain.cancel()
        self._rec.stop()
        self._plan.stop()
        self._multi.stop()


def only_one():
    """앱이 이미 켜져 있으면 그 창을 앞으로 가져오고 None. 두 개가 켜지면 같은 기록 파일을 서로 비운다."""
    import fcntl
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    f = open(STATE_DIR / "app.lock", "w")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return f
    except OSError:
        f.close()
    try:
        from AppKit import NSRunningApplication
        for a in NSRunningApplication.runningApplicationsWithBundleIdentifier_("local.axhub.app"):
            if a.processIdentifier() != os.getpid():
                a.activateWithOptions_(3)
    except Exception:
        pass
    return None


def main() -> None:
    lock = only_one()   # 앱이 켜져 있는 동안 들고 있어야 한다
    if not lock:
        return
    root = web_root()
    if not (root / "index.html").exists():
        raise SystemExit(f"web/index.html을 찾을 수 없습니다: {root}")

    api = Api()
    window = webview.create_window(
        APP_NAME,
        str(root / "index.html"),
        js_api=api,
        width=1280,
        height=860,
        min_size=(760, 560),
        background_color="#0B0F17",
        text_select=True,
    )
    api._window = window
    api._rec.window = window
    api._plan.window = window
    api._multi.window = window
    window.events.closed += api._stop_all
    webview.start(http_server=False)
    api._stop_all()


if __name__ == "__main__":
    main()
