"""
ИИ-Оракул 2.0 — многоходовой чат и ИИ-агенты с инструментами.

Зачем модуль
------------
Старый Оракул умел ровно один шаг: «вопрос → улики → ответ». Для чата этого
мало: человек задаёт уточнения («а в приседе?», «а если без рекорда?»), а
агентам нужны дополнительные проверки данных, о которых заранее неизвестно.

Здесь живёт слой «агентного» поведения:

* ``AGENTS`` — роли (Оракул, Тренер, Аналитик, Конструктор). Роль меняет
  промпт и акценты, но НЕ ослабляет правила заземления: любой ответ всё равно
  проверяется по уликам и числам.
* ``TOOLS`` — читающие инструменты поверх уже посчитанной аналитики
  (рекорды, объём, прогресс, восстановление, план, живая тренировка).
  Инструменты детерминированные и не делают мутаций — всё, что меняет данные,
  по-прежнему проходит через белый список действий и ``/oracle/apply``.
* ``build_planner_messages`` / ``parse_plan`` / ``run_plan`` — «план → действие
  → ответ»: модель выбирает до трёх инструментов, мы их исполняем, результаты
  добавляются к уликам, и только потом модель формулирует ответ.
* ``normalize_history`` / ``build_answer_messages`` — многоходовость: история
  диалога попадает в промпт отдельным блоком, поэтому уточняющие вопросы
  работают так же, как в обычном чате.

Модуль намеренно не зависит от FastAPI и Mongo: его можно тестировать на
словарях, как ``oracle.py``.
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import oracle

# ---------------------------------------------------------------------------
# Ограничения
# ---------------------------------------------------------------------------
MAX_HISTORY_MESSAGES = 12          # сколько прошлых реплик видит модель
MAX_HISTORY_CHARS = 8000           # общий бюджет истории в символах
MAX_TOOL_CALLS = 3                 # инструментов на один вопрос
MAX_QUESTION_CHARS = 2000
MAX_ANSWER_CHARS = 4000

# ---------------------------------------------------------------------------
# Роли-агенты
# ---------------------------------------------------------------------------
AGENTS: dict = {
    "oracle": {
        "id": "oracle",
        "name": "Оракул",
        "tagline": "Точные факты по твоим тренировкам",
        "icon": "sparkles",
        "accent": "#FF8A24",
        "tools": False,
        "greeting": ("Спроси про рекорд, историю упражнения, объём или восстановление — "
                     "отвечу только цифрами из приложения."),
        "persona": (
            "Ты — Оракул: справочник по данным атлета. Отвечай коротко и точно, "
            "одним-двумя предложениями, без советов «в общем»."
        ),
        "presets": [
            "Какой рекорд в румынской тяге и когда он был?",
            "Что я делал на последней тренировке?",
            "Сколько подходов на ноги вышло за неделю?",
        ],
    },
    "coach": {
        "id": "coach",
        "name": "Тренер",
        "tagline": "Решения: идти на рекорд, что делать сегодня",
        "icon": "target",
        "accent": "#6CCB96",
        "tools": True,
        "greeting": ("Скажи, что происходит — разберу восстановление, рекорды и предложу, "
                     "что делать на тренировке сегодня."),
        "persona": (
            "Ты — тренер-агент. Сначала вывод (можно/нельзя, что делать), потом 2–3 цифры "
            "обоснования. Если данных хватает — предлагай конкретное действие кнопкой. "
            "Если нет — задай один уточняющий вопрос."
        ),
        "presets": [
            "Стоит ли сегодня идти на рекорд в жиме лёжа?",
            "Что делать на тренировке сегодня?",
            "Я не восстановился? Что поменять на этой неделе?",
        ],
    },
    "analyst": {
        "id": "analyst",
        "name": "Аналитик",
        "tagline": "Перекосы, застой, динамика объёма",
        "icon": "chart",
        "accent": "#4FC3F7",
        "tools": True,
        "greeting": ("Разберу объём по группам, динамику тоннажа и что перестало расти. "
                     "Можно спросить про любую группу мышц."),
        "persona": (
            "Ты — аналитик нагрузок. Ищи перекос по группам мышц, застой, провалы в "
            "посещаемости. Говори числами: подходы в неделю, ориентир, дельта тоннажа. "
            "Не давай общих советов без цифры рядом."
        ),
        "presets": [
            "Есть ли перекос по группам мышц за неделю?",
            "Что не растёт и почему?",
            "Как менялся тоннаж за месяц?",
        ],
    },
    "builder": {
        "id": "builder",
        "name": "Конструктор",
        "tagline": "Собирает тренировку из твоей истории",
        "icon": "layers",
        "accent": "#C77DFF",
        "tools": True,
        "greeting": ("Соберу тренировку из твоей истории: упражнения, веса по двойной "
                     "прогрессии, порядок. Потом можно записать в дневник или план."),
        "persona": (
            "Ты — конструктор тренировок. Собираешь день из упражнений, которые атлет уже "
            "делал, с весами по правилу двойной прогрессии. Перечисляй упражнение — вес — "
            "подходы × повторы и объясняй причину одной фразой. Не выдумывай упражнений, "
            "которых нет в истории, и не меняй веса из улики suggest."
        ),
        "presets": [
            "Собери тренировку на ноги из моей истории",
            "Собери день на грудь и плечи",
            "Что добавить в план на эту неделю?",
        ],
    },
}

DEFAULT_AGENT = "oracle"

# Быстрые задачи для пустого состояния чата: пользователь не должен придумывать
# формулировку, чтобы попробовать возможности агентов.
TASK_PRESETS = [
    {"id": "week_review", "agent": "analyst", "title": "Разбор недели",
     "subtitle": "объём, перекосы, что просело",
     "prompt": "Разбери мою неделю: объём по группам мышц, перекосы и что просело."},
    {"id": "record_ready", "agent": "coach", "title": "Готов ли к рекорду",
     "subtitle": "восстановление и раскладка",
     "prompt": "Стоит ли сегодня идти на рекорд в жиме лёжа? Если да — какая раскладка?"},
    {"id": "build_legs", "agent": "builder", "title": "Тренировка на ноги",
     "subtitle": "из истории, с весами",
     "prompt": "Собери тренировку на ноги из моей истории."},
    {"id": "stalls", "agent": "analyst", "title": "Что не растёт",
     "subtitle": "застой и причина",
     "prompt": "Что не растёт и что с этим делать?"},
    {"id": "today", "agent": "coach", "title": "План на сегодня",
     "subtitle": "что делать в зале",
     "prompt": "Что мне делать на тренировке сегодня?"},
    {"id": "history", "agent": "oracle", "title": "Последние тренировки",
     "subtitle": "факты по датам",
     "prompt": "Покажи последние тренировки: дата, название, подходы, тоннаж."},
]


def agent_meta(agent_id: Optional[str]) -> dict:
    """Метаданные роли. Неизвестный id не роняет запрос — отдаём Оракула."""
    key = (agent_id or DEFAULT_AGENT).strip().lower()
    return AGENTS.get(key) or AGENTS[DEFAULT_AGENT]


def agent_id_of(agent_id: Optional[str]) -> str:
    return agent_meta(agent_id)["id"]


def list_agents() -> dict:
    """Публичное описание ролей и быстрых задач для фронтенда."""
    return {
        "agents": [
            {k: v for k, v in a.items() if k not in ("persona", "presets")}
            for a in AGENTS.values()
        ],
        "tasks": TASK_PRESETS,
        "default_agent": DEFAULT_AGENT,
    }


# ---------------------------------------------------------------------------
# История диалога
# ---------------------------------------------------------------------------
_WS_RE = re.compile(r"[ \t]+")
_NL_RE = re.compile(r"\n{3,}")


def _clean_text(value, limit: Optional[int] = MAX_QUESTION_CHARS) -> str:
    """Нормализует пользовательский текст.

    ``limit=None`` — не обрезать: для самого вопроса длину проверяет API и
    отвечает понятной 400-й ошибкой. Иначе хвост вопроса молча отрезался, и
    человек не понимал, почему Оракул ответил не на то (M12).
    """
    text = str(value or "").replace("\r\n", "\n").replace("\r", "\n")
    text = _WS_RE.sub(" ", text)
    text = _NL_RE.sub("\n\n", text).strip()
    return text if limit is None else text[:limit]


def normalize_history(raw, limit: int = MAX_HISTORY_MESSAGES) -> list:
    """Оставляет только user/assistant, режет длину и общий бюджет.

    Модели нельзя отдавать произвольные роли (system) из клиента — это была бы
    прямая подмена инструкций. Всё, что не user/assistant, отбрасываем.
    """
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw[-limit * 2:]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "").strip().lower()
        if role not in ("user", "assistant"):
            continue
        text = _clean_text(item.get("content"))
        if not text:
            continue
        out.append({"role": role, "content": text})
    # Хвост важнее начала: обрезаем с головы, пока не влезем в бюджет.
    budget = MAX_HISTORY_CHARS
    keep = []
    for msg in reversed(out):
        cost = len(msg["content"]) + 16
        if cost > budget and keep:
            break
        budget -= cost
        keep.append(msg)
    keep.reverse()
    # Диалог должен начинаться с реплики пользователя.
    while keep and keep[0]["role"] != "user":
        keep.pop(0)
    return keep[-limit:]


def last_user_question(messages) -> str:
    """Текущий вопрос как есть (без обрезки) — длину проверяет API."""
    for msg in reversed(messages or []):
        if isinstance(msg, dict) and msg.get("role") == "user":
            return _clean_text(msg.get("content"), None)
    return ""


def previous_user_question(messages) -> Optional[str]:
    """Последняя реплика пользователя в истории (история уже без текущего вопроса)."""
    for msg in reversed(messages or []):
        if isinstance(msg, dict) and msg.get("role") == "user":
            text = _clean_text(msg.get("content"))
            if text:
                return text
    return None


_WORD_RE = re.compile(r"[\w\-]+", re.UNICODE)


def followup_context_question(question: str, history: list) -> str:
    """Склеивает короткий уточняющий вопрос с предыдущим — для поиска упражнения.

    «А в приседе?» само по себе не содержит ни упражнения, ни смысла, поэтому
    без этой склейки фокус терялся и Оракул отвечал «нет данных».
    """
    words = _WORD_RE.findall(question or "")
    if len(words) >= 5:
        return question
    prev = previous_user_question(history)
    if not prev:
        return question
    return f"{prev}\n{question}"


def history_block(history: list, limit: int = MAX_HISTORY_MESSAGES) -> str:
    """Текстовая история диалога для промпта (без служебных полей)."""
    rows = []
    for msg in (history or [])[-limit:]:
        role = "Пользователь" if msg["role"] == "user" else "Оракул"
        text = msg["content"].strip()
        if not text:
            continue
        rows.append(f"{role}: {text}")
    if not rows:
        return ""
    return ("\n\nИСТОРИЯ ДИАЛОГА (контекст уточнений, НЕ источник цифр — "
            "цифры только из данных приложения):\n" + "\n".join(rows))


# ---------------------------------------------------------------------------
# Инструменты агентов
# ---------------------------------------------------------------------------
def _today(ctx: dict) -> date:
    return oracle.parse_date(ctx.get("today")) or datetime.now(timezone.utc).date()


def _sessions(ctx: dict) -> list:
    return oracle._dicts(ctx.get("sessions"))


def _index(ctx: dict) -> dict:
    return oracle.exercise_index(_sessions(ctx), _today(ctx))


# «жим», «тяга», «присед» входят в стоп-слова oracle и выпадают из токенов —
# для поиска инструментами это недопустимо, поэтому здесь свой матчер:
# сначала прямое вхождение строки, потом пересечение основ без стоп-слов.
_EX_WORD_RE = re.compile(r"[\w\-]+", re.UNICODE)


def _match_names(query: str, names: list) -> list:
    q = oracle.norm_name(query or "")
    if not q:
        return []
    scored = []
    for name in names or []:
        n = oracle.norm_name(name)
        if not n:
            continue
        if n == q:
            score = 1000
        elif n.startswith(q) or q.startswith(n):
            score = 700 - abs(len(n) - len(q))
        elif q in n:
            score = 500 - (len(n) - len(q))
        else:
            q_tokens = {t for t in _EX_WORD_RE.findall(q) if len(t) >= 3}
            n_tokens = {t for t in _EX_WORD_RE.findall(n) if len(t) >= 3}
            hits = 0
            for qt in q_tokens:
                for nt in n_tokens:
                    if qt == nt or (len(qt) >= 4 and (nt.startswith(qt) or qt.startswith(nt))):
                        hits += 1
                        break
            # Многозначный запрос («жим стоя на мизинцах») не должен цепляться
            # за упражнение по одному общему слову: иначе агент покажет историю
            # совсем другого движения. Требуем минимум два совпадения основ.
            if len(q_tokens) >= 2 and hits < 2:
                score = 0
            else:
                score = hits * 100 - len(n_tokens)
        if score > 0:
            scored.append((score, name))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [n for _, n in scored[:8]]


def _find_slot(index: dict, name: str) -> Optional[dict]:
    if not name:
        return None
    slot = index.get(oracle.norm_name(name))
    if slot:
        return slot
    matches = _match_names(name, [s["name"] for s in index.values()])
    if matches:
        return index.get(oracle.norm_name(matches[0]))
    return None


def _slot_line(slot: dict) -> str:
    last = slot.get("last") or {}
    top = last.get("top") or {}
    best = slot.get("best") or {}
    trend = slot.get("trend") or {}
    parts = [f"{slot['name']}"]
    if top.get("weight") or top.get("reps"):
        parts.append(f"последний раз {oracle._num(top.get('weight'))} кг × {top.get('reps')}"
                     f"{' (' + oracle.fmt_date(last.get('date')) + ')' if last.get('date') else ''}")
    if best.get("weight"):
        parts.append(f"рекорд {oracle._num(best.get('weight'))} кг × {best.get('reps')}"
                     f"{' (' + oracle.fmt_date(best.get('date')) + ')' if best.get('date') else ''}")
    if trend.get("direction") in ("up", "down", "flat"):
        # Направление переводим в слово: «тренд up 11,7 кг» — это служебный
        # код, который попадал прямо в ответ пользователю.
        word = oracle._TREND_WORD.get(trend.get("direction"), "без изменений")
        parts.append(f"тренд: {word}"
                     + (f", {oracle._num(trend.get('delta_kg'))} кг" if trend.get("delta_kg") else ""))
    if slot.get("days_since") is not None:
        parts.append(f"{slot['days_since']} дн. назад")
    parts.append(oracle.plural_n(slot.get("count") or 0,
                                 "выполнение", "выполнения", "выполнений"))
    return "; ".join(parts)


def _tool_search_exercises(ctx, args):
    query = _clean_text(args.get("query"), 80)
    index = _index(ctx)
    matches = _match_names(query, [s["name"] for s in index.values()])
    slots = [index[oracle.norm_name(n)] for n in matches if oracle.norm_name(n) in index]
    if not slots:
        return [], "упражнений не найдено"
    slots = slots[:6]
    text = "НАЙДЕННЫЕ УПРАЖНЕНИЯ (по запросу «%s»): " % (query or "—") + " | ".join(
        _slot_line(s) for s in slots)
    return [{"kind": "search", "text": text, "data": {"exercises": [s["name"] for s in slots]}}], \
        f"{len(slots)} упражн."


def _tool_exercise_history(ctx, args):
    name = _clean_text(args.get("exercise"), 120)
    limit = max(3, min(12, oracle._to_int(args.get("limit")) or 6))
    index = _index(ctx)
    slot = _find_slot(index, name)
    if not slot:
        return [], "упражнение не найдено"
    entries = (slot.get("entries") or [])[-limit:]
    rows = []
    for e in entries:
        top = e.get("top") or {}
        rows.append(f"{oracle.fmt_date(e.get('date'))} «{e.get('session')}» "
                    f"{oracle._num(top.get('weight'))} кг × {top.get('reps')} "
                    f"({oracle.plural_n(e.get('sets'), 'подход', 'подхода', 'подходов')}, "
                    f"1ПМ ≈ {oracle._num((e.get('best_1rm') or {}).get('one_rm'))} кг)")
    text = (f"ИСТОРИЯ УПРАЖНЕНИЯ «{slot['name']}» (последние {len(rows)}): "
            + " | ".join(rows))
    return [{"kind": "history", "text": text,
             "data": {"exercise": slot["name"], "entries": len(rows)}}], f"{len(rows)} записей"


def _tool_records(ctx, args):
    days = oracle._to_int(args.get("days")) or 0
    limit = max(3, min(12, oracle._to_int(args.get("limit")) or 8))
    sessions = _sessions(ctx)
    query = _clean_text(args.get("query"), 80)
    if query:
        # «жим» — не точное название: сначала находим реальное упражнение,
        # иначе records_for честно вернёт пусто и агент соврёт про «нет рекордов».
        slot = _find_slot(_index(ctx), query)
        rows = oracle.records_for(sessions, slot["name"])[:limit] if slot else []
    else:
        rows = oracle.pr_board(sessions, limit, days=days or None, today=_today(ctx))
    if not rows:
        return [], "рекордов нет"
    text = "РЕКОРДЫ: " + " | ".join(
        f"{r.get('exercise')} — {oracle._num(r.get('weight'))} кг × {r.get('reps')}"
        f"{' (1ПМ ≈ ' + oracle._num(r.get('one_rm')) + ' кг)' if r.get('one_rm') else ''}"
        f", {oracle.fmt_date(r.get('date'))}"
        for r in rows[:limit])
    return [{"kind": "records", "text": text, "data": {"records": len(rows)}}], \
        f"{len(rows)} рекордов"


def _tool_volume(ctx, args):
    days = oracle._to_int(args.get("days")) or 7
    days = max(7, min(28, days))
    sessions = _sessions(ctx)
    today = _today(ctx)
    balance = oracle.muscle_balance(sessions, days, today)
    since = today - timedelta(days=days - 1)
    total_sets, tonnage = 0, 0.0
    for s in sessions:
        day = oracle.session_day(s)
        if not day or day < since or day > today:
            continue
        total_sets += oracle.session_sets_done(s, (ctx.get("session_stats") or {}).get(s.get("id")))
        tonnage += oracle.session_tonnage(s, (ctx.get("session_stats") or {}).get(s.get("id")))
    rows = []
    for b in balance:
        rows.append(f"{b['name']} ({b['letter']}): {oracle._num(b['per_week'])} в неделю при "
                    f"ориентире {b['target']} — "
                    + {"low": "недобор", "high": "перебор", "ok": "в норме"}.get(b["status"], b["status"]))
    text = (f"ОБЪЁМ ЗА {days} ДН.: всего "
            f"{oracle.plural_n(total_sets, 'подход', 'подхода', 'подходов')}, "
            f"тоннаж {oracle._num(round(tonnage))} кг. " + " | ".join(rows))
    return [{"kind": "volume", "text": text,
             "data": {"balance": balance, "sets": total_sets}}], f"{len(rows)} групп"


def _tool_progress(ctx, args):
    name = _clean_text(args.get("exercise"), 120)
    slot = _find_slot(_index(ctx), name)
    if not slot:
        return [], "упражнение не найдено"
    points = oracle.progress_chart_data(_sessions(ctx), slot["name"])
    if not points:
        return [], "нет точек прогресса"
    first, last = points[0], points[-1]
    delta = (last.get("weight") or 0) - (first.get("weight") or 0)
    points_n = oracle.plural_n(len(points), "точка", "точки", "точек")
    text = (f"ПРОГРЕСС «{slot['name']}»: {points_n}, от "
            f"{oracle._num(first.get('weight'))} кг ({oracle.fmt_date(first.get('date'))}) до "
            f"{oracle._num(last.get('weight'))} кг ({oracle.fmt_date(last.get('date'))}), "
            f"дельта {'+' if delta >= 0 else ''}{oracle._num(delta)} кг; "
            f"1ПМ ≈ {oracle._num(last.get('one_rm'))} кг")
    return [{"kind": "trend", "text": text,
             "data": {"exercise": slot["name"], "points": len(points)}}], points_n


def _tool_stagnation(ctx, args):
    rows = oracle.stagnation_list(_sessions(ctx), _today(ctx), 6)
    if not rows:
        return [{"kind": "stalls", "text": "БЕЗ РОСТА: застойных упражнений не найдено "
                                            "(мало истории или всё растёт).",
                 "data": {"stagnation": []}}], "застоя нет"
    text = "БЕЗ РОСТА: " + " | ".join(
        f"{r['exercise']} — {oracle.plural_n(r['count'], 'выполнение', 'выполнения', 'выполнений')}"
        f"{', последний ' + oracle._num(r['last_weight']) + ' кг × ' + str(r['last_reps']) if r.get('last_weight') else ''}"
        f"{', ' + str(r['days_since']) + ' дн. назад' if r.get('days_since') is not None else ''}"
        for r in rows)
    return [{"kind": "stalls", "text": text, "data": {"stagnation": rows}}], f"{len(rows)} упражн."


def _tool_recovery(ctx, args):
    name = _clean_text(args.get("exercise"), 120)
    slot = _find_slot(_index(ctx), name) if name else None
    profile = oracle._profile(ctx)
    sessions = _sessions(ctx)
    summary = oracle.build_summary(ctx)
    rec = oracle.recovery_assessment(
        sessions, slot["name"] if slot else None,
        (slot or {}).get("group"), _today(ctx),
        profile.get("weekly_target_days") or 3,
        summary.get("avg_difficulty_28d"))
    text = (f"ВОССТАНОВЛЕНИЕ{' «' + slot['name'] + '»' if slot else ''}: {rec['label']} "
            f"({rec['verdict']}), прошло "
            f"{rec.get('days_since_exercise') if rec.get('days_since_exercise') is not None else '—'} дн. "
            f"с последней работы этим упражнением, "
            f"{rec.get('days_since_last_workout') if rec.get('days_since_last_workout') is not None else '—'} дн. "
            f"с тренировки, тренировок за 7 дней {rec.get('sessions_last_7d')} "
            f"при цели {rec.get('weekly_target_days')}, подходов на группу {rec.get('group_sets_last_7d')}. "
            f"{rec.get('hint') or ''}")
    return [{"kind": "recovery", "text": text, "data": rec}], rec["label"]


def _tool_summary(ctx, args):
    days = max(7, min(90, oracle._to_int(args.get("days")) or 28))
    summary = oracle.build_summary(ctx)
    text = (f"ИТОГИ за {days} дней: тренировок всего {summary['total_workouts']}, "
            f"за 7 дней {summary['sessions_7d']} при цели {summary['weekly_target_days']}, "
            f"за 28 дней {summary['sessions_28d']}, недель подряд {summary['streak_weeks']}, "
            f"последняя "
            + (f"{summary['days_since_last']} дн. назад" if summary.get("days_since_last") is not None
               else "нет данных") + ".")
    return [{"kind": "summary", "text": text, "data": summary}], "сводка"


def _tool_sessions(ctx, args):
    limit = max(2, min(10, oracle._to_int(args.get("limit")) or 5))
    sessions = [s for s in _sessions(ctx) if oracle.session_is_done(s)]
    sessions.sort(key=lambda s: oracle.session_day(s) or date.min, reverse=True)
    rows = [oracle._session_line(s, (ctx.get("session_stats") or {}).get(s.get("id")))
            for s in sessions[:limit]]
    if not rows:
        return [], "тренировок нет"
    return [{"kind": "session", "text": "ПОСЛЕДНИЕ ТРЕНИРОВКИ: " + " | ".join(rows),
             "data": {"sessions": len(rows)}}], f"{len(rows)} тренировок"


def _tool_suggest(ctx, args):
    letter = str(args.get("letter") or "").strip().upper()[:1] or None
    if letter and letter not in oracle.LETTER_ORDER:
        letter = None
    sug = oracle.suggest_workout(ctx, target_letter=letter, today=_today(ctx))
    if not sug.get("exercises"):
        return [], "истории не хватает"
    rows = [f"{c['exercise_name']} {oracle.fmt_scheme(c['sets_scheme'])} "
            f"(было {oracle._num((c.get('prev') or {}).get('weight'))} кг × "
            f"{(c.get('prev') or {}).get('reps')}, {oracle.fmt_date((c.get('prev') or {}).get('date'))})"
            for c in sug["exercises"]]
    text = (f"СОБРАННАЯ ТРЕНИРОВКА «{sug.get('title')}» ({sug.get('sets_total')} подходов, "
            f"≈{sug.get('duration_estimate_min')} мин): " + " | ".join(rows))
    return [{"kind": "suggest", "text": text, "data": sug}], f"{len(rows)} упражн."


def _tool_plan(ctx, args):
    plan = ctx.get("plan")
    if not plan:
        return [], "плана нет"
    week = plan.get("current_week") or 1
    weeks = oracle._dicts(plan.get("weeks"))
    wk = next((w for w in weeks if w.get("week_index") == week), weeks[0] if weeks else None)
    days = []
    for day in oracle._dicts((wk or {}).get("days")):
        if day.get("is_rest"):
            continue
        exs = "; ".join(
            f"{oracle._text(e.get('exercise_name'))} {oracle.fmt_scheme(e.get('sets_scheme')) or '—'}"
            for e in oracle._dicts(day.get("exercises")))
        days.append(f"день {day.get('day_index')} «{day.get('title') or ''}»: {exs or '—'}")
    if not days:
        return [], "в плане нет дней"
    text = (f"ПЛАН «{plan.get('name') or 'План'}» (неделя {week} из {len(weeks)}): "
            + " | ".join(days))
    return [{"kind": "plan", "text": text, "data": {"week": week, "days": len(days)}}], \
        f"неделя {week}"


def _tool_live(ctx, args):
    live = ctx.get("live_session")
    if not live:
        return [{"kind": "live", "text": "ЖИВАЯ ТРЕНИРОВКА: сейчас активной тренировки нет.",
                 "data": {}}], "нет активной"
    assist = oracle.live_assist(ctx) or {}
    nxt = assist.get("next") or {}
    text = (f"ЖИВАЯ ТРЕНИРОВКА «{live.get('title')}» (режим {live.get('mode') or 'plan'}): "
            f"выполнено {assist.get('sets_done', 0)} из {assist.get('sets_planned', 0)} подходов "
            f"({assist.get('progress', 0)}%), тоннаж {oracle._num(assist.get('tonnage', 0))} кг. "
            + (f"Следующий подход: {nxt.get('name')} — {oracle._num(nxt.get('weight'))} кг"
               f"{' × ' + str(nxt.get('reps')) if nxt.get('reps') else ''} "
               f"(источник: {nxt.get('source')})." if nxt else ""))
    return [{"kind": "live", "text": text, "data": assist}], "есть активная"


TOOLS: dict = {
    "search_exercises": {
        "run": _tool_search_exercises,
        "label": "Поиск упражнений",
        "description": "найти упражнения по названию: последний вес, рекорд, тренд",
        "args": {"query": "название или часть названия"},
        "required": ("query",),
    },
    "exercise_history": {
        "run": _tool_exercise_history,
        "label": "История упражнения",
        "description": "последние тренировки упражнения: даты, веса, повторы, 1ПМ",
        "args": {"exercise": "точное упражнение", "limit": "сколько записей (3–12)"},
        "required": ("exercise",),
    },
    "records": {
        "run": _tool_records,
        "label": "Рекорды",
        "description": "рекорды по весу/1ПМ; можно ограничить упражнением и периодом",
        "args": {"query": "упражнение (необязательно)", "days": "за сколько дней",
                 "limit": "сколько показать"},
        "required": (),
    },
    "volume": {
        "run": _tool_volume,
        "label": "Объём по группам",
        "description": "подходы в неделю по группам мышц и ориентир",
        "args": {"days": "окно 7–28 дней"},
        "required": (),
    },
    "progress": {
        "run": _tool_progress,
        "label": "Динамика упражнения",
        "description": "точки прогресса упражнения и дельта веса",
        "args": {"exercise": "упражнение"},
        "required": ("exercise",),
    },
    "stagnation": {
        "run": _tool_stagnation,
        "label": "Застой",
        "description": "упражнения, которые давно не растут",
        "args": {},
        "required": (),
    },
    "recovery": {
        "run": _tool_recovery,
        "label": "Восстановление",
        "description": "готовность к нагрузке: давность работы, объём, сложность",
        "args": {"exercise": "упражнение (необязательно)"},
        "required": (),
    },
    "summary": {
        "run": _tool_summary,
        "label": "Сводка",
        "description": "KPI: тренировки, серия недель, последняя тренировка",
        "args": {"days": "окно в днях"},
        "required": (),
    },
    "sessions": {
        "run": _tool_sessions,
        "label": "История тренировок",
        "description": "последние завершённые тренировки: дата, названиe, подходы, тоннаж",
        "args": {"limit": "сколько тренировок"},
        "required": (),
    },
    "suggest_workout": {
        "run": _tool_suggest,
        "label": "Собрать тренировку",
        "description": "готовая тренировка из истории с весами по прогрессии",
        "args": {"letter": "группа мышц: Н/Г/С/П/Р/К"},
        "required": (),
    },
    "plan": {
        "run": _tool_plan,
        "label": "План",
        "description": "действующий план: неделя и дни с упражнениями",
        "args": {},
        "required": (),
    },
    "live": {
        "run": _tool_live,
        "label": "Живая тренировка",
        "description": "что происходит в активной тренировке и следующий подход",
        "args": {},
        "required": (),
    },
}


def tools_prompt_block() -> str:
    lines = []
    for name, spec in TOOLS.items():
        args = ", ".join(f"{k} — {v}" for k, v in spec["args"].items()) or "без параметров"
        lines.append(f"- {name}: {spec['description']}. args: {args}")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Планировщик инструментов
# ---------------------------------------------------------------------------
PLANNER_SCHEMA = """{
  "plan": [
    {"tool": "имя инструмента", "args": {"параметр": "значение"}}
  ],
  "reason": "почему этих инструментов достаточно (одна фраза)"
}"""


def build_planner_messages(ctx: dict, evidence: list, question: str, history: list,
                           agent_id: str) -> list:
    """Промпт «каких данных не хватает» — модель выбирает до трёх инструментов."""
    agent = agent_meta(agent_id)
    # Показываем начало каждой улики: планировщику важно видеть, ЧТО уже есть,
    # иначе он либо дублирует вызов, либо отказывается от полезного.
    useful = [e["id"] + " · " + (e["text"][:220]) for e in evidence[:12]]
    system = (
        "Ты — планировщик ИИ-агента в приложении тренировок. Твоя работа: решить, какие "
        "инструменты вызвать, чтобы ответить на вопрос пользователя по данным приложения. "
        "Никаких ответов и советов — только JSON по схеме. Максимум 3 вызова.\n"
        "Краткие улики ниже — срез, а не глубина. Инструменты дают то, чего в срезе нет:\n"
        "• история упражнения и точки прогресса за всё время (exercise_history, progress);\n"
        "• точная оценка восстановления по конкретному движению (recovery);\n"
        "• полная сводка рекордов и период (records);\n"
        "• что в плане на неделю и что идёт в живой тренировке (plan, live);\n"
        "• собранная тренировка с весами (suggest_workout);\n"
        "• упражнение, которое упомянул пользователь и которого нет в срезе (search_exercises).\n"
        "Вызывай инструмент, если он добавляет факт, без которого ответ будет неполным. "
        "Если вопрос простой и всё есть в срезе — верни пустой план (\"plan\": []).\n\n"
        "ИНСТРУМЕНТЫ:\n" + tools_prompt_block() + "\n\nСХЕМА ОТВЕТА (только JSON):\n" + PLANNER_SCHEMA
    )
    user = (
        f"РОЛЬ АГЕНТА: {agent['name']} — {agent['tagline']}.\n"
        f"ВОПРОС ПОЛЬЗОВАТЕЛЯ:\n{question[:1500]}\n"
        + (history_block(history) or "")
        + "\n\nЧТО УЖЕ ИЗВЕСТНО (кратко):\n" + ("\n".join(useful) or "нет данных")
        + "\n\nВерни JSON с планом вызовов."
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse_plan(content) -> list:
    """Достаёт из ответа модели безопасный список вызовов инструментов."""
    data = content
    if isinstance(content, str):
        text = content.strip()
        text = re.sub(r"```(?:json)?", "", text).strip()
        start, end = text.find("{"), text.rfind("}")
        if start == -1:
            return []
        try:
            data = json.loads(text[start:end + 1] if end > start else text[start:])
        except Exception:
            return []
    if not isinstance(data, dict):
        return []
    raw = data.get("plan") or data.get("tools") or data.get("calls") or []
    if not isinstance(raw, list):
        return []
    out, seen = [], set()
    for item in raw:
        if len(out) >= MAX_TOOL_CALLS:
            break
        if not isinstance(item, dict):
            continue
        name = str(item.get("tool") or item.get("name") or "").strip()
        if name not in TOOLS:
            continue
        args = item.get("args") if isinstance(item.get("args"), dict) else {}
        args = {k: v for k, v in args.items() if k in TOOLS[name]["args"]}
        missing = [k for k in TOOLS[name]["required"] if not str(args.get(k) or "").strip()]
        if missing:
            continue
        key = (name, json.dumps(args, sort_keys=True, ensure_ascii=False))
        if key in seen:
            continue
        seen.add(key)
        out.append({"tool": name, "args": args})
    return out


def run_plan(ctx: dict, calls: list, evidence: list) -> tuple:
    """Исполняет план. Возвращает (новые улики, шаги для UI).

    Инструменты читающие и не бросают наружу исключения: сбой одного вызова
    не должен ломать ответ — он просто не добавит улику и будет виден в шагах.
    """
    extra, steps = [], []
    idx = len(evidence or []) + 1
    for call in calls or []:
        name = call.get("tool")
        spec = TOOLS.get(name)
        if not spec:
            continue
        step = {"tool": name, "label": spec["label"], "args": call.get("args") or {},
                "ok": False, "detail": ""}
        try:
            produced, detail = spec["run"](ctx, call.get("args") or {})
        except Exception as exc:  # инструмент не должен ронять чат
            step["detail"] = f"ошибка: {exc.__class__.__name__}"
            steps.append(step)
            continue
        step["detail"] = detail or ""
        if produced:
            step["ok"] = True
            for item in produced:
                extra.append(oracle._ev(idx, item.get("kind") or name,
                                        item.get("text") or "", item.get("data") or {}))
                idx += 1
        steps.append(step)
    return extra, steps


# ---------------------------------------------------------------------------
# Финальный ответ
# ---------------------------------------------------------------------------
def build_answer_messages(ctx: dict, evidence: list, question: str, kinds: list,
                          history: list, agent_id: str,
                          steps: Optional[list] = None) -> list:
    """Сообщения для финального ответа: роль агента + история + все улики."""
    agent = agent_meta(agent_id)
    base = oracle.build_messages(ctx, evidence, question, kinds,
                                 intent=(ctx.get("intent") or None))
    system = base[0]["content"]
    system += (
        "\n\nРОЛЬ В ЧАТЕ: " + agent["persona"] +
        "\nЭто многоходовой диалог: учитывай предыдущие реплики, но цифры бери только "
        "из данных приложения. Если пользователь уточняет («а в приседе?»), отвечай про "
        "уточнённый объект, используя те же правила."
        "\nНе используй markdown-разметку и списки — пиши связным текстом 2–4 предложения."
    )
    user = base[1]["content"]
    extra_hist = history_block(history)
    if extra_hist:
        user += extra_hist
    if steps:
        done = ", ".join(f"{s['label']} ({s['detail']})" for s in steps if s.get("ok"))
        if done:
            user += ("\n\nАГЕНТ УЖЕ ПРОВЕРИЛ: " + done +
                     ". Эти данные — в уликах выше, используй их в ответе.")
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


# ---------------------------------------------------------------------------
# Подсказки следующего шага (follow-ups)
# ---------------------------------------------------------------------------
def follow_ups(focus: dict, answer: dict, agent_id: str, ctx: dict) -> list:
    """Кликабельные уточнения под ответом — чтобы не придумывать вопрос самому."""
    out: list = []
    ex = (focus or {}).get("exercise")
    intent = (focus or {}).get("intent") or answer.get("intent")
    rec = (focus or {}).get("recovery") or {}
    suggest = (focus or {}).get("suggest") or {}
    if ex:
        # Не предлагаем повторить только что заданный вопрос и не уводим в
        # «а как с …», если ответ уже был про прогресс/рекорд — иначе чипсы
        # выглядят как заглушка.
        if intent != "progress":
            out.append(f"А какой прогресс в {ex.lower()} за 3 месяца?")
        if intent != "record":
            out.append(f"Стоит ли идти на рекорд в {ex.lower()} сегодня?")
        out.append(f"Что мешает прогрессу в {ex.lower()}?")
        out.append(f"Сколько подходов на {ex.lower()} делать в неделю?")
    if intent in ("record", "progress") and rec.get("verdict") in ("rest", "borderline"):
        out.append("Что тогда сделать сегодня вместо тяжёлого?")
    if suggest.get("exercises"):
        out.append("Запиши эту тренировку в дневник")
        out.append("Почему именно эти упражнения?")
    if intent == "volume" or agent_id == "analyst":
        out.append("Какие упражнения добавить в отстающие группы?")
        out.append("Покажи динамику тоннажа за месяц")
    if intent in ("live", "suggest") and (ctx.get("live_session") or {}):
        out.append("Какой следующий подход и какой вес?")
    if not out:
        out = ["Что растёт лучше всего за месяц?",
               "Что не растёт и что с этим делать?",
               "Собери тренировку на эту неделю"]
    seen, unique = set(), []
    for item in out:
        key = item.strip().lower()
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique[:4]


def title_from_question(question: str) -> str:
    """Заголовок треда: первая фраза, без служебного мусора."""
    text = _clean_text(question, 80).strip(" .!?")
    if not text:
        return "Новый чат"
    text = text[0].upper() + text[1:]
    return text[:60] + ("…" if len(text) > 60 else "")


# ---------------------------------------------------------------------------
# Разбор шага «что ответила модель»
# ---------------------------------------------------------------------------
def split_answer_payload(data: dict) -> tuple:
    """Делит JSON модели на ответ и служебные поля.

    У агентов модель может вернуть ``steps``/``checked`` — это не факты, а
    описание работы; в текст ответа они не попадают.
    """
    if not isinstance(data, dict):
        return {}, []
    checked = data.get("checked") or []
    if not isinstance(checked, list):
        checked = []
    return data, [str(c)[:120] for c in checked[:4]]


__all__ = [
    "AGENTS", "DEFAULT_AGENT", "TASK_PRESETS", "TOOLS", "PLANNER_SCHEMA",
    "MAX_HISTORY_MESSAGES", "MAX_TOOL_CALLS",
    "agent_meta", "agent_id_of", "list_agents", "normalize_history",
    "last_user_question", "previous_user_question", "followup_context_question",
    "history_block", "tools_prompt_block", "build_planner_messages", "parse_plan",
    "run_plan", "build_answer_messages", "follow_ups", "title_from_question",
    "split_answer_payload",
]
