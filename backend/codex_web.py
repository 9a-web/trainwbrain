"""Веб-интерфейс Codex для trainwbrain.ru/gpt.

Устроен так:
  * браузер -> POST /api/gpt/chat (SSE)
  * этот модуль -> chatgpt.com/backend-api/codex/responses через прокси NodeMaven
    (сам хост в РФ, поэтому ChatGPT напрямую недоступен);
  * авторизация ChatGPT берётся из ~/.codex/auth.json (ключ ChatGPT Plus),
    доступ к самому интерфейсу — по общему паролю из codex_web.json.

Модуль ничего не пишет в БД и не зависит от остального приложения: только
роуты с префиксом /gpt. Подключается в server.py одной строкой.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import time
from base64 import urlsafe_b64decode
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse

# ---------------------------------------------------------------------------
# Конфигурация
# ---------------------------------------------------------------------------

_HERE = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("CODEX_WEB_CONFIG") or (_HERE / "codex_web.json"))
# У сервиса twb-backend ProtectHome=yes, поэтому /home/deploy недоступен.
# Ключ лежит рядом с приложением (копия ~/.codex/auth.json), путь можно
# переопределить в конфиге или переменной окружения.
DEFAULT_AUTH_PATH = _HERE / ".codex" / "auth.json"

DEFAULT_INSTRUCTIONS = (
    "Ты — Codex, ассистент для программирования и рабочих задач. "
    "Отвечай на языке пользователя, кратко и по делу. "
    "Код оформляй в блоках ``` с указанием языка. "
    "Не выдумывай факты; если чего-то не знаешь — скажи прямо."
)


def _load_config() -> Dict[str, Any]:
    try:
        with CONFIG_PATH.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        raise RuntimeError(f"codex_web: нет файла конфигурации {CONFIG_PATH}")
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"codex_web: битый JSON в {CONFIG_PATH}: {exc}")


CFG = _load_config()

AUTH_PATH = Path(
    os.environ.get("CODEX_AUTH_JSON") or CFG.get("auth_path") or DEFAULT_AUTH_PATH
)

MODEL = CFG.get("model") or "gpt-6.2-sol"
INSTRUCTIONS = CFG.get("instructions") or DEFAULT_INSTRUCTIONS
UPSTREAM_URL = CFG.get("upstream_url") or "https://chatgpt.com/backend-api/codex/responses"
REFRESH_URL = CFG.get("refresh_url") or "https://auth.openai.com/oauth/token"
CLIENT_ID = CFG.get("client_id") or "app_EMoamEEZ73f0CkXaXp7hrann"
PROXY_URL = CFG.get("proxy") or os.environ.get("CODEX_PROXY") or None
WEB_PASSWORD = CFG.get("web_password") or os.environ.get("CODEX_WEB_PASSWORD") or ""
REQUEST_TIMEOUT = float(CFG.get("request_timeout_s") or 300)
RATE_LIMIT_PER_MIN = int(CFG.get("rate_limit_per_min") or 20)

router = APIRouter(prefix="/gpt", tags=["codex-web"])


# ---------------------------------------------------------------------------
# Токены ChatGPT
# ---------------------------------------------------------------------------

class TokenState:
    """Лениво читает auth.json и обновляет access_token, если тот истёк."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = asyncio.Lock()
        self._access: Optional[str] = None
        self._refresh: Optional[str] = None
        self._account: Optional[str] = None
        self._expires_at: float = 0.0
        self._refresh_failed: Optional[str] = None
        self._mtime: float = 0.0

    def _read_sync(self) -> None:
        try:
            st = self.path.stat()
        except FileNotFoundError:
            raise RuntimeError(f"codex_web: нет файла ключа {self.path}")
        if st.st_mtime == self._mtime and self._access:
            return
        with self.path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        tokens = data.get("tokens") or {}
        self._access = tokens.get("access_token")
        self._refresh = tokens.get("refresh_token")
        self._account = tokens.get("account_id")
        self._expires_at = _token_exp(self._access) or 0.0
        self._mtime = st.st_mtime

    async def get(self) -> str:
        async with self._lock:
            await asyncio.to_thread(self._read_sync)
            if not self._access:
                raise RuntimeError("codex_web: в auth.json нет access_token")
            # 60 секунд запаса, чтобы не отправить запрос ровно на истечении
            if self._expires_at and self._expires_at - 60 < time.time():
                await self._refresh_locked()
            return self._access

    async def _refresh_locked(self) -> None:
        if not self._refresh:
            self._refresh_failed = "нет refresh_token"
            return
        payload = {
            "grant_type": "refresh_token",
            "client_id": CLIENT_ID,
            "refresh_token": self._refresh,
            "scope": "openid profile email",
        }
        try:
            async with httpx.AsyncClient(proxy=PROXY_URL, timeout=30) as client:
                resp = await client.post(
                    REFRESH_URL,
                    json=payload,
                    headers={"Content-Type": "application/json"},
                )
            if resp.status_code != 200:
                self._refresh_failed = f"HTTP {resp.status_code}: {resp.text[:200]}"
                return
            data = resp.json()
        except Exception as exc:  # сеть/прокси
            self._refresh_failed = f"{type(exc).__name__}: {exc}"
            return

        self._access = data.get("access_token") or self._access
        self._refresh = data.get("refresh_token") or self._refresh
        self._expires_at = _token_exp(self._access) or 0.0
        self._refresh_failed = None
        await asyncio.to_thread(self._persist_sync, data)

    def _persist_sync(self, fresh: Dict[str, Any]) -> None:
        try:
            with self.path.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            return
        tokens = data.setdefault("tokens", {})
        if fresh.get("access_token"):
            tokens["access_token"] = fresh["access_token"]
        if fresh.get("id_token"):
            tokens["id_token"] = fresh["id_token"]
        if fresh.get("refresh_token"):
            tokens["refresh_token"] = fresh["refresh_token"]
        if self._expires_at:
            tokens["expires_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self._expires_at))
        data["last_refresh"] = time.strftime("%Y-%m-%dT%H:%M:%S.%fZ", time.gmtime())
        try:
            tmp = self.path.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as fh:
                json.dump(data, fh, indent=2)
            os.chmod(tmp, 0o600)
            tmp.replace(self.path)
            self._mtime = self.path.stat().st_mtime
        except Exception:
            pass

    @property
    def account_id(self) -> Optional[str]:
        return self._account

    @property
    def expires_at(self) -> float:
        return self._expires_at

    @property
    def refresh_error(self) -> Optional[str]:
        return self._refresh_failed


def _token_exp(token: Optional[str]) -> Optional[float]:
    """exp из JWT без проверки подписи — только для отображения срока."""
    if not token or token.count(".") < 2:
        return None
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        data = json.loads(urlsafe_b64decode(payload))
        exp = data.get("exp")
        return float(exp) if exp else None
    except Exception:
        return None


TOKENS = TokenState(AUTH_PATH)

# Последний ответ апстрима — чтобы health показывал реальное состояние ключа,
# а не только формальный срок из JWT (ключ могут отозвать раньше).
_LAST: Dict[str, Any] = {"status": None, "message": None, "at": None}


def _remember(status: int, message: Optional[str] = None) -> None:
    _LAST["status"] = status
    _LAST["message"] = message
    _LAST["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


# ---------------------------------------------------------------------------
# Авторизация и лимиты
# ---------------------------------------------------------------------------

def _check_auth(token: Optional[str]) -> None:
    if not WEB_PASSWORD:
        return
    if not token or not hmac.compare_digest(str(token), WEB_PASSWORD):
        raise HTTPException(status_code=401, detail="Требуется пароль доступа")


_rate: Dict[str, List[float]] = {}


def _rate_ok(ip: str) -> bool:
    if RATE_LIMIT_PER_MIN <= 0:
        return True
    now = time.time()
    bucket = [t for t in _rate.get(ip, []) if now - t < 60]
    if len(bucket) >= RATE_LIMIT_PER_MIN:
        _rate[ip] = bucket
        return False
    bucket.append(now)
    _rate[ip] = bucket
    if len(_rate) > 512:  # не даём словарю расти бесконечно
        for key in [k for k, v in _rate.items() if not v or now - v[-1] > 300]:
            _rate.pop(key, None)
    return True


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# ---------------------------------------------------------------------------
# Роуты
# ---------------------------------------------------------------------------

@router.get("/health")
async def health(token: Optional[str] = Query(None), x_gpt_token: Optional[str] = Header(None)):
    """Публичная проверка: жив ли модуль и не истёк ли ключ."""
    _check_auth(x_gpt_token or token)
    try:
        await TOKENS.get()  # подтягивает auth.json: срок ключа, при необходимости refresh
    except Exception:
        pass
    expires = TOKENS.expires_at
    days_left = round((expires - time.time()) / 86400, 1) if expires else None
    last_status = _LAST.get("status")
    return {
        "ok": True,
        "model": MODEL,
        "expires_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(expires)) if expires else None,
        "days_left": days_left,
        "key_expired": bool(expires and expires < time.time()),
        # Реальное состояние по последнему запросу: 200 — ключ работает,
        # 401 — отозван/просрочен, None — запросов ещё не было.
        "key_state": ("revoked" if last_status == 401 else
                      "ok" if last_status == 200 else
                      "unknown"),
        "key_message": _LAST.get("message"),
        "last_check_at": _LAST.get("at"),
    }


@router.post("/chat")
async def chat(request: Request, x_gpt_token: Optional[str] = Header(None)):
    """Основной ход: сообщения -> поток SSE с текстом ответа."""
    _check_auth(x_gpt_token)
    ip = _client_ip(request)
    if not _rate_ok(ip):
        raise HTTPException(status_code=429, detail="Слишком много запросов, подождите минуту")

    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Ожидается JSON")

    messages = body.get("messages") or []
    if not isinstance(messages, list) or not messages:
        raise HTTPException(status_code=400, detail="Пустой список messages")

    model = (body.get("model") or MODEL).strip() or MODEL
    instructions = body.get("instructions") or INSTRUCTIONS

    payload = {
        "model": model,
        "instructions": instructions,
        "input": _to_input(messages),
        "stream": True,
        "store": False,
    }

    try:
        access = await TOKENS.get()
    except Exception as exc:
        return JSONResponse(status_code=503, content={"error": str(exc)})

    headers = {
        "Authorization": f"Bearer {access}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
        "OpenAI-Beta": "responses=experimental",
        "originator": "codex_cli_rs",
        "User-Agent": "codex_cli_rs/0.173.0",
    }
    if TOKENS.account_id:
        headers["chatgpt-account-id"] = TOKENS.account_id

    async def event_stream():
        started = time.time()
        text_len = 0
        try:
            async with httpx.AsyncClient(proxy=PROXY_URL, timeout=REQUEST_TIMEOUT) as client:
                async with client.stream("POST", UPSTREAM_URL, json=payload, headers=headers) as resp:
                    if resp.status_code != 200:
                        raw = (await resp.aread()).decode("utf-8", "replace")
                        _remember(resp.status_code, _explain(resp.status_code, raw))
                        yield _sse({"type": "error", "message": _explain(resp.status_code, raw),
                                    "status": resp.status_code})
                        return
                    _remember(200)
                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        chunk = line[5:].strip()
                        if chunk == "[DONE]":
                            break
                        try:
                            evt = json.loads(chunk)
                        except json.JSONDecodeError:
                            continue
                        etype = evt.get("type")
                        if etype == "response.output_text.delta":
                            delta = evt.get("delta") or ""
                            if delta:
                                text_len += len(delta)
                                yield _sse({"type": "delta", "text": delta})
                        elif etype == "response.completed":
                            usage = (evt.get("response") or {}).get("usage") or {}
                            yield _sse({"type": "done", "usage": usage,
                                        "elapsed_ms": int((time.time() - started) * 1000),
                                        "chars": text_len})
                        elif etype == "response.failed":
                            err = (evt.get("response") or {}).get("error") or {}
                            yield _sse({"type": "error", "message": err.get("message") or "Модель вернула ошибку"})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            yield _sse({"type": "error", "message": f"{type(exc).__name__}: {exc}"})
        finally:
            yield _sse({"type": "end"})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",  # nginx: не буферизовать поток
            "Connection": "keep-alive",
        },
    )


def _sse(obj: Dict[str, Any]) -> bytes:
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode("utf-8")


def _explain(status: int, raw: str) -> str:
    if status == 401:
        if "token_revoked" in raw:
            return ("Ключ отозван (token_revoked). Нужен новый auth.json: положите его в "
                    "backend/.codex/auth.json — перезапуск не требуется.")
        return ("Ключ ChatGPT не принят (401). Вероятно, истёк access_token, "
                "а refresh_token не работает — нужен новый ключ.")
    if status == 403:
        return "Доступ запрещён (403). Проверьте прокси: запрос должен идти из США."
    if status == 429:
        return "Лимит запросов аккаунта исчерпан (429). Попробуйте позже."
    try:
        data = json.loads(raw)
        msg = (data.get("detail") or data.get("error", {}).get("message")
               or data.get("error"))
        if msg:
            return f"{status}: {msg}"
    except Exception:
        pass
    return f"HTTP {status}: {raw[:300]}"


def _to_input(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """История чата -> формат Responses API."""
    out: List[Dict[str, Any]] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        role = (msg.get("role") or "user").lower()
        content = msg.get("content") or ""
        if isinstance(content, list):
            content = "\n".join(
                str(part.get("text", "")) for part in content if isinstance(part, dict)
            )
        content = str(content)
        if not content.strip():
            continue
        if role == "system":
            role = "user"
        if role not in ("user", "assistant"):
            role = "user"
        part_type = "input_text" if role == "user" else "output_text"
        out.append({
            "type": "message",
            "role": role,
            "content": [{"type": part_type, "text": content}],
        })
    return out
