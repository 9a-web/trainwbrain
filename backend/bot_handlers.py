"""
Приём сообщений Telegram-ботом: команды, кнопки, привязка чата.

ДО ЭТОГО МОДУЛЯ бот умел ТОЛЬКО отправлять сообщения (telegram_bot.py) и не
имел ни приёма апдейтов, ни webhook, ни polling. Последствия были фатальные:

  * Telegram не разрешает боту писать первым: пока пользователь сам не нажал
    «Запустить», чат не создан, и sendMessage возвращает
    `400 Bad Request: chat not found`. Проверено вживую на токене владельца —
    ни одно уведомление не могло дойти ни до тренера, ни до клиента;
  * у бота не было ни одной команды (getMyCommands → []), ни кнопки запуска,
    поэтому нажать «Запустить» пользователю было просто негде;
  * ссылки-приглашения вели в Mini App, но не в бота, поэтому чат не заводился.

Здесь реализованы команды, inline-кнопки и кнопка Mini App, а также
long-polling, который эти апдейты принимает.
"""

import asyncio
import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_ROOT = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(_ROOT, ".env"))
load_dotenv(os.path.join(_ROOT, ".env.local"), override=True)

TOKEN = (os.getenv("TELEGRAM_BOT_TOKEN") or "").strip() or None
API = f"https://api.telegram.org/bot{TOKEN}"

# httpx логирует полный URL запроса на уровне INFO — а в URL зашит токен.
# Без этого секрет попадал в journalctl в открытом виде (проверено: в логе
# был виден полный адрес вызова setMyCommands вместе с токеном). Гасим
# INFO у httpx, оставляя предупреждения и ошибки.
logging.getLogger("httpx").setLevel(logging.WARNING)
# Публичный адрес Mini App. Нужен для кнопки «Открыть приложение».
APP_URL = (os.getenv("APP_PUBLIC_URL") or "https://trainwbrain.ru").rstrip("/")

_POLL_TIMEOUT = 25           # long polling: держим соединение до 25 с
_BOT_COMMANDS = [
    {"command": "start", "description": "Начать работу с ботом"},
    {"command": "today", "description": "Тренировка на сегодня"},
    {"command": "plan", "description": "Текущий план и неделя"},
    {"command": "stop", "description": "Отключить напоминания"},
    {"command": "help", "description": "Что умеет бот"},
]

WEBAPP_BUTTON = {
    "inline_keyboard": [[
        {"text": "🏋️ Открыть TrainWithBrain", "web_app": {"url": APP_URL}}
    ]]
}


async def api_call(method: str, payload: Optional[Dict[str, Any]] = None,
                   timeout: float = 30.0) -> Dict[str, Any]:
    """Вызов метода Telegram Bot API с единообразной обработкой ошибок."""
    if not TOKEN:
        return {"ok": False, "description": "TELEGRAM_BOT_TOKEN не задан"}
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.post(f"{API}/{method}", json=payload or {})
            return r.json()
    except Exception as e:  # сеть/таймаут — не роняем процесс
        logger.warning(f"telegram {method} failed: {e}")
        return {"ok": False, "description": str(e)}


async def send_text(chat_id: int, text: str,
                    reply_markup: Optional[Dict[str, Any]] = None) -> bool:
    payload: Dict[str, Any] = {
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    if reply_markup:
        payload["reply_markup"] = reply_markup
    res = await api_call("sendMessage", payload)
    if not res.get("ok"):
        desc = res.get("description", "")
        if "chat not found" in desc:
            logger.warning(
                "Чат %s не найден: пользователь ещё не нажал «Запустить» у бота",
                chat_id)
        else:
            logger.warning("sendMessage -> %s: %s", chat_id, desc)
    return bool(res.get("ok"))


# ---------------------------------------------------------------------------
# Тексты
# ---------------------------------------------------------------------------

HELP_TEXT = """<b>TrainWithBrain — бот</b>

Что я умею:
/today — тренировка на сегодня из вашего плана
/plan — текущая неделя плана
/stop — отключить напоминания
/help — эта справка

Напоминания приходят сами: о тренировке, о пропущенной тренировке
(тренеру) и о завершении тренировки клиентом (тренеру).

Полное приложение — по кнопке ниже: там план, дневник, статистика и чат с тренером."""


def _today_name() -> str:
    days = ["понедельник", "вторник", "среда", "четверг",
            "пятница", "суббота", "воскресенье"]
    return days[datetime.now(timezone.utc).weekday()]


# ---------------------------------------------------------------------------
# Работа с данными (импорт db — ленивый, чтобы не плодить циклы)
# ---------------------------------------------------------------------------

async def _get_db():
    from server import db  # noqa: PLC0415 — цикл импортов разрывается здесь
    return db


async def _user(tgid: int) -> Optional[dict]:
    db = await _get_db()
    return await db.users.find_one({"telegram_id": tgid}, {"_id": 0})


async def _active_plan(tgid: int) -> Optional[dict]:
    db = await _get_db()
    return await db.plans.find_one(
        {"athlete_telegram_id": tgid, "status": "active"}, {"_id": 0})


async def _effective_week(plan: dict) -> int:
    """Текущая неделя по календарю (та же логика, что в API)."""
    from server import _effective_plan_week  # noqa: PLC0415
    return _effective_plan_week(plan)


async def _describe_today(tgid: int) -> str:
    """Текст про тренировку на сегодня. Проверяет план, неделю и день."""
    plan = await _active_plan(tgid)
    if not plan:
        return ("<b>Активного плана нет.</b>\n\n"
                "Тренер ещё не опубликовал план, либо вы занимаетесь без плана. "
                "Открыть приложение — кнопка ниже.")

    if plan.get("visibility") == "draft":
        return "⏳ <b>Тренер готовит ваш план.</b>\n\nОн появится здесь, как только его опубликуют."

    week_no = await _effective_week(plan)
    weeks = plan.get("weeks") or []
    week = next((w for w in weeks if w.get("week_index") == week_no), None)
    if not week:
        return f"<b>{plan.get('name') or 'План'}</b>\n\nНеделя {week_no} не найдена в плане."

    # День недели: 1=Пн … 7=Вс (в плане day_index 1..7)
    wd = datetime.now(timezone.utc).isoweekday()
    day = next((d for d in (week.get("days") or [])
                if d.get("day_index") == wd), None)

    if not day:
        return (f"<b>{plan.get('name') or 'План'}</b> · неделя {week_no}\n\n"
                f"Сегодня ({_today_name()}) — день отдыха. Восстановление тоже тренировка.")

    if day.get("rest"):
        return (f"<b>{plan.get('name') or 'План'}</b> · неделя {week_no}\n\n"
                f"Сегодня ({_today_name()}) — день отдыха.")

    exercises = day.get("exercises") or []
    if not exercises:
        return (f"<b>{plan.get('name') or 'План'}</b> · неделя {week_no}\n\n"
                f"{day.get('title') or 'Тренировка'} — упражнения не заданы.")

    lines = [f"<b>{plan.get('name') or 'План'}</b> · неделя {week_no}",
             f"<b>{day.get('title') or 'Тренировка'}</b>", ""]
    for e in exercises[:12]:
        name = e.get("exercise_name") or e.get("name") or "упражнение"
        sets = e.get("sets")
        reps = e.get("reps")
        detail = ""
        if sets and reps:
            detail = f" — {sets}×{reps}"
        elif reps:
            detail = f" — {reps}"
        lines.append(f"• {name}{detail}")
    if len(exercises) > 12:
        lines.append(f"… и ещё {len(exercises) - 12}")
    lines.append("")
    lines.append("Отметить подходы и завершить — в приложении (кнопка ниже).")
    return "\n".join(lines)


async def _describe_plan(tgid: int) -> str:
    plan = await _active_plan(tgid)
    if not plan:
        return ("<b>Активного плана нет.</b>\n\n"
                "Когда тренер опубликует план, он появится здесь.")
    if plan.get("visibility") == "draft":
        return "⏳ <b>Тренер готовит ваш план.</b>"
    week_no = await _effective_week(plan)
    weeks = plan.get("weeks") or []
    total = len(weeks)
    days = [d for d in (next((w for w in weeks if w.get("week_index") == week_no),
                             {}) or {}).get("days") or [] if not d.get("rest")]
    start = plan.get("start_date")
    lines = [f"<b>{plan.get('name') or 'План'}</b>", ""]
    lines.append(f"Неделя <b>{week_no}</b> из {total}")
    if start:
        lines.append(f"Старт: {start}")
    lines.append(f"Тренировочных дней на этой неделе: {len(days)}")
    for d in days[:7]:
        lines.append(f"• {d.get('title') or 'Тренировка'}")
    lines.append("")
    lines.append(f"Всего планов в истории: {await _count_plans(tgid)}")
    return "\n".join(lines)


async def _count_plans(tgid: int) -> int:
    db = await _get_db()
    return await db.plans.count_documents({"athlete_telegram_id": tgid})


# ---------------------------------------------------------------------------
# Обработчик команд
# ---------------------------------------------------------------------------

async def handle_start(chat_id: int, tgid: int) -> None:
    """Первое касание: создаёт чат, поэтому после него доставка возможна."""
    user = await _user(tgid)
    name = (user or {}).get("first_name") or "друг"

    if not user:
        await send_text(
            chat_id,
            f"Привет, <b>{name}</b>!\n\n"
            "Я бот TrainWithBrain. Пока вы не зарегистрированы в приложении, "
            "напоминания присылать некуда — откройте приложение и войдите, "
            "после этого вернитесь сюда.\n\n"
            "Что умею — /help",
            WEBAPP_BUTTON)
        return

    db = await _get_db()
    await db.users.update_one(
        {"telegram_id": tgid},
        {"$set": {"telegram_chat_started_at": datetime.now(timezone.utc).isoformat()}},
    )
    await send_text(
        chat_id,
        f"Привет, <b>{name}</b>! 👋\n\n"
        "Теперь напоминания будут приходить сюда.\n\n"
        "/today — тренировка на сегодня\n"
        "/plan — текущий план\n"
        "/stop — отключить напоминания\n"
        "/help — справка",
        WEBAPP_BUTTON)


async def handle_stop(chat_id: int, tgid: int) -> None:
    db = await _get_db()
    await db.notification_settings.update_one(
        {"user_telegram_id": tgid},
        {"$set": {"user_telegram_id": tgid,
                  "workout_reminders": False,
                  "report_reminders": False,
                  "achievement_notifications": False,
                  "coach_notifications": False,
                  "updated_at": datetime.now(timezone.utc).isoformat()},
         "$setOnInsert": {"created_at": datetime.now(timezone.utc).isoformat()}},
        upsert=True,
    )
    await send_text(chat_id,
                    "🔕 Напоминания отключены.\n\n"
                    "Снова включить — /start. "
                    "Важные сообщения от тренера продолжат приходить в приложение.")


async def handle_help(chat_id: int) -> None:
    await send_text(chat_id, HELP_TEXT, WEBAPP_BUTTON)


async def handle_update(update: dict) -> None:
    """Единая точка обработки апдейта Telegram."""
    msg = update.get("message") or update.get("edited_message") or {}
    chat = msg.get("chat") or {}
    chat_id = chat.get("id")
    frm = msg.get("from") or {}
    tgid = frm.get("id")
    text = (msg.get("text") or "").strip()
    if not chat_id or not tgid:
        return

    # Команда в виде «/start@BotName arg» — отбрасываем упоминание и аргумент
    cmd = text.split()[0].split("@")[0].lower() if text.startswith("/") else ""

    try:
        if cmd == "/start":
            await handle_start(chat_id, tgid)
        elif cmd == "/today":
            await send_text(chat_id, await _describe_today(tgid), WEBAPP_BUTTON)
        elif cmd == "/plan":
            await send_text(chat_id, await _describe_plan(tgid), WEBAPP_BUTTON)
        elif cmd == "/stop":
            await handle_stop(chat_id, tgid)
        elif cmd in ("/help", ""):
            await handle_help(chat_id)
        else:
            await send_text(chat_id,
                            "Не знаю такую команду. Что я умею — /help",
                            WEBAPP_BUTTON)
    except Exception:
        # Команда не должна «съедать» поллинг: ошибка логируется, цикл живёт.
        logger.exception("Ошибка обработки команды %r от %s", cmd or text[:40], tgid)
        await send_text(chat_id, "Что-то пошло не так. Попробуйте ещё раз или /help")


# ---------------------------------------------------------------------------
# Регистрация бота и long polling
# ---------------------------------------------------------------------------

async def setup_bot() -> bool:
    """Команды в меню + кнопка Mini App. Делает бота обнаружимым для людей."""
    if not TOKEN:
        return False
    ok_cmd = await api_call("setMyCommands", {"commands": _BOT_COMMANDS})
    ok_menu = await api_call("setChatMenuButton", {
        "menu_button": {"type": "web_app", "text": "Открыть",
                        "web_app": {"url": APP_URL}},
    })
    if ok_cmd.get("ok"):
        logger.info("Telegram: команды бота зарегистрированы")
    else:
        logger.warning("Telegram: setMyCommands -> %s", ok_cmd.get("description"))
    if ok_menu.get("ok"):
        logger.info("Telegram: кнопка Mini App установлена (%s)", APP_URL)
    else:
        logger.warning("Telegram: setChatMenuButton -> %s", ok_menu.get("description"))
    return bool(ok_cmd.get("ok"))


async def polling_loop(stop_event: asyncio.Event) -> None:
    """Long polling getUpdates. Единственный экземпляр на процесс (--workers 1)."""
    if not TOKEN:
        logger.warning("Telegram polling не запущен: TELEGRAM_BOT_TOKEN не задан")
        return

    me = await api_call("getMe", timeout=10)
    if not me.get("ok"):
        logger.error("Telegram: getMe не удался (%s) — бот не будет отвечать",
                     me.get("description"))
        return
    logger.info("Telegram polling запущен: @%s",
                me.get("result", {}).get("username"))

    # Снимаем webhook: getUpdates с ним не работает (409 Conflict).
    wh = await api_call("getWebhookInfo", timeout=10)
    if wh.get("ok") and (wh.get("result") or {}).get("url"):
        await api_call("deleteWebhook", {"drop_pending_updates": False}, timeout=10)
        logger.info("Telegram: webhook снят, переходим на polling")

    offset = None
    while not stop_event.is_set():
        payload: Dict[str, Any] = {"timeout": _POLL_TIMEOUT}
        if offset is not None:
            payload["offset"] = offset
        res = await api_call("getUpdates", payload, timeout=_POLL_TIMEOUT + 10)

        if not res.get("ok"):
            desc = str(res.get("description") or "")
            if res.get("error_code") == 409:
                logger.warning("Telegram: конфликт (409) — вероятно, два процесса "
                               "опрашивают бота. Пауза 15 с.")
                await asyncio.sleep(15)
            elif res.get("error_code") == 401:
                logger.error("Telegram: токен недействителен (401). Polling остановлен.")
                return
            else:
                logger.warning("Telegram getUpdates: %s. Пауза 5 с.", desc)
                await asyncio.sleep(5)
            continue

        for upd in res.get("result") or []:
            offset = upd.get("update_id", 0) + 1
            await handle_update(upd)

    logger.info("Telegram polling остановлен")
