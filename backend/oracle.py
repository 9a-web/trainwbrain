"""
AI-Оракул TrainWithBrain — «разговор с собственными данными тренировок».

Модуль сознательно не зависит от FastAPI и от server.py (server импортирует
этот модуль, обратная зависимость дала бы цикл). Здесь живёт вся «голова»
Оракула:

1. **Аналитика.** Детерминированное ядро считает по сырым сессиям всё, что
   нужно тренеру здесь и сейчас: объём по группам мышц, баланс, тоннаж по
   неделям, рекорды, тренды по базовым движениям, застой, восстановление,
   прогрессию на следующий раз. Ни одного «среднего по интернету» числа —
   только факты из приложения.
2. **Сбор улик.** Из готового контекста (профиль, история, план, живая
   тренировка) строится компактный список ``Evidence`` — фактов с
   идентификаторами ``F1..Fn``. Каждая улика самодостаточна: упражнение, вес,
   повторы, дата и название тренировки. Именно эти строки попадают в промпт,
   и именно на них модель обязана ссылаться.
3. **Маршрутизация по смыслу.** ``detect_intent`` понимает, о чём спросили
   (рекорд, прогресс, восстановление, объём, план, «что делать сегодня»),
   чтобы и промпт, и детерминированный ответ были по делу.
4. **Система промптов.** ``SYSTEM_PROMPT`` задаёт роль, запрет на «общие
   рассуждения» и жёсткий JSON-контракт ответа.
5. **Валидация.** Ответ модели проверяется: цитаты должны существовать,
   числа — встречаться в уликах, кнопки — входить в белый список
   предопределённых действий и указывать на реальные объекты (сессию,
   упражнение, подход).
6. **Детерминированный фолбэк.** Если модель недоступна или соврала с
   числами, Оракул всё равно отвечает фактом — собирает ответ из улик
   шаблоном под распознанный смысл вопроса.
7. **Данные для кабинета тренера.** ``build_dashboard`` / ``suggest_workout``
   / ``live_assist`` / ``client_brief`` отдают готовые структуры для UI:
   можно вести тренировку, показывать клиенту красивые цифры и собирать
   следующий день из реальной истории.

Мутации здесь НЕ выполняются: действия только предлагаются, а применяет их
server.py через существующие ACL-проверенные ручки.
"""
from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

# ---------------------------------------------------------------------------
# Примитивы (формулы совпадают с server.py: _est_1rm, _top_set, _session_day)
# ---------------------------------------------------------------------------
LIFT_NAMES = {"squat": "Присед", "bench": "Жим лёжа", "deadlift": "Становая тяга"}

MUSCLE_NAMES = {
    "legs": "Ноги", "chest": "Грудь", "back": "Спина",
    "shoulders": "Плечи", "biceps": "Бицепс", "triceps": "Трицепс", "core": "Кор",
}

# Мышечная группа → буква сводной группы (как seed.muscle_letter, но без
# зависимости от seed: oracle должен быть самодостаточным).
MUSCLE_LETTER = {
    "legs": "Н", "quads": "Н", "hamstrings": "Н", "glutes": "Н", "calves": "Н",
    "chest": "Г",
    "back": "С", "lats": "С", "upper_back": "С", "traps": "С", "lower_back": "С",
    "shoulders": "П", "front_delts": "П", "side_delts": "П", "rear_delts": "П",
    "biceps": "Р", "triceps": "Р", "forearms": "Р",
    "core": "К", "abs": "К", "obliques": "К",
}
LETTER_ORDER = ["Н", "Г", "С", "П", "Р", "К"]
LETTER_NAMES = {"Н": "Ноги", "Г": "Грудь", "С": "Спина",
                "П": "Плечи", "Р": "Руки", "К": "Корпус"}

# Тренерский ориентир по недельному объёму (рабочих подходов на группу).
# Это НЕ «норма из интернета», а настраиваемая опора для подсветки перекоса:
# в интерфейсе она подписана как ориентир.
WEEKLY_TARGET_SETS = {"Н": 14, "Г": 12, "С": 12, "П": 8, "Р": 8, "К": 6}

# Буква → базовое движение (для сборки дня из истории).
LETTER_MAIN_LIFT = {"Н": "squat", "Г": "bench", "С": "deadlift"}

_MONTHS = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля",
           "августа", "сентября", "октября", "ноября", "декабря")

# Шаг увеличения веса по умолчанию и минимальный вес «штанги».
DEFAULT_STEP = 2.5

# Словесные формулировки тренда — в UI не показываем английские up/down.
_TREND_WORD = {"up": "растёт", "down": "падает", "flat": "без изменений"}


def as_date(value, default: Optional[date] = None) -> date:
    """Привести «сегодня» к date: API легко присылает строку."""
    if isinstance(value, date):
        return value
    return parse_date(value) or default or datetime.now(timezone.utc).date()


def plural(n, one: str, few: str, many: str) -> str:
    """Русская плюрализация: 1 подход, 2 подхода, 5 подходов.

    Дробные значения («1,4» в неделю) всегда идут с формой единственного
    числа: «1,4 подхода» — это верно, а «1,4 подход» — нет.
    """
    try:
        f = abs(float(n))
    except (TypeError, ValueError):
        return few
    if f % 1:
        return few
    n = int(f)
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def plural_n(n, one: str, few: str, many: str) -> str:
    """«12 подходов» — число и слово в одном месте."""
    return f"{_num(n)} {plural(n, one, few, many)}"


def _dicts(value) -> list:
    """Только словарные элементы списка: в импортированных данных бывают None."""
    if not isinstance(value, (list, tuple)):
        return []
    return [x for x in value if isinstance(x, dict)]


def _texts(values) -> list:
    """Только непустые строки из списка (названия упражнений из БД/модели)."""
    if isinstance(values, str):
        return [values]
    if not isinstance(values, (list, tuple, set)):
        return []
    return [v for v in values if isinstance(v, str) and v.strip()]


def _profile(ctx: dict) -> dict:
    """Профиль атлета как словарь (в данных встречается None/мусор)."""
    p = (ctx or {}).get("profile")
    return p if isinstance(p, dict) else {}


def exercises_of(session) -> list:
    """Упражнения сессии, безопасно к мусору в данных."""
    if not isinstance(session, dict):
        return []
    return _dicts(session.get("exercises"))


def session_fingerprint(s: dict):
    """Отпечаток тренировки для поиска точных копий: дата + название + упражнения.

    ``None`` — если дату определить нельзя (такую сессию из анализа выкидываем).
    """
    day = session_day(s)
    if not day:
        return None
    exs = []
    for e in exercises_of(s):
        logs = tuple(
            (_text(r.get("weight")), _text(r.get("reps")),
             bool(r.get("done")), bool(r.get("skipped")))
            for r in _dicts(e.get("set_logs"))
        )
        exs.append((_text(e.get("order")), _text(e.get("exercise_name")),
                    _text(e.get("muscle_group")), logs))
    return (day.isoformat(), _text(s.get("title")), tuple(exs))


def duplicate_hints(sessions: list, limit: int = 2) -> list:
    """Тренировки, записанные несколько раз в один день под одним названием.

    Точные копии уже схлопнуты ``dedupe_sessions``, но остаются «почти-дубли»:
    та же программа с другим заполнением весов (одна копия без весов, другая с
    весами). Удалять их автоматически нельзя — можно стереть реальную работу,
    поэтому показываем тренеру предупреждение о качестве данных.
    """
    groups = {}
    for s in sessions or []:
        day = session_day(s)
        if not day:
            continue
        groups.setdefault((day, _text(s.get("title")) or "Тренировка"), []).append(s)
    hints = []
    for (day, title), arr in sorted(groups.items(), key=lambda kv: kv[0][0], reverse=True):
        if len(arr) < 2:
            continue
        # Одинаковое число упражнений = одна и та же программа, записанная
        # повторно. Совсем разные по структуре тренировки одного дня не трогаем.
        if len({len(_dicts(x.get("exercises"))) for x in arr}) > 1:
            continue
        hints.append({"date": day.isoformat(), "label": fmt_short(day),
                      "title": title, "count": len(arr),
                      "sets": sorted({session_sets_done(x) for x in arr})})
        if len(hints) >= limit:
            break
    return hints


def dedupe_sessions(sessions: list) -> list:
    """Убирает точные копии тренировок.

    В реальных данных встречаются дубли: план импортировали дважды, а потом
    «закрыли» обе копии — статистика удваивает подходы, тоннаж и число
    тренировок (в проде один атлет имел 312 подходов в неделю вместо ~105,
    потому что три копии одной тренировки легли в историю трижды).

    Правило безопасное: одинаковы И дата, И название, И полный список
    упражнений с подходами — значит это одна тренировка. Оставляем первую
    копию (самую раннюю по created_at/date).
    """
    groups = {}
    out = []
    for s in _dicts(sessions):
        fp = session_fingerprint(s)
        if fp is None:
            out.append(s)  # без даты копией быть не может — оставляем как есть
            continue
        groups.setdefault(fp, []).append(s)
    for arr in groups.values():
        arr.sort(key=lambda x: (_text(x.get("created_at")) or _text(x.get("date"))))
        out.append(arr[0])
    return out


def parse_date(value) -> Optional[date]:
    """Дата из ISO-строки/date/datetime или «ДД.ММ.ГГГГ»; None, если нельзя."""
    if not value:
        return None
    try:
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value
        s = str(value).strip()
        if "T" in s:
            return datetime.fromisoformat(s.replace("Z", "+00:00")).date()
        if re.fullmatch(r"\d{1,2}\.\d{1,2}\.\d{4}", s):
            d, m, y = (int(x) for x in s.split("."))
            return date(y, m, d)
        return date.fromisoformat(s[:10])
    except Exception:
        return None


def session_day(s: dict) -> Optional[date]:
    """Календарный день тренировки: date → finished_at → started_at → created_at."""
    if not isinstance(s, dict):
        return None
    return (parse_date(s.get("date")) or parse_date(s.get("finished_at"))
            or parse_date(s.get("started_at")) or parse_date(s.get("created_at")))


def fmt_date(value) -> str:
    d = parse_date(value)
    return d.strftime("%d.%m.%Y") if d else "—"


def fmt_short(value) -> str:
    d = parse_date(value)
    return d.strftime("%d.%m") if d else "—"


# Формула Эпли разумна до ~12 повторов: на 20–30 повторах она даёт
# фантастические «1ПМ» (100 кг × 30 → 200 кг) и ломает и рекорды, и тренды.
MAX_REPS_FOR_1RM = 12


def est_1rm(weight, reps, percent_1rm=None) -> Optional[float]:
    """Оценка 1ПМ по Эпли: вес × (1 + повторы/30).

    При reps<=1 и известном плановом проценте — вес ÷ (% / 100).
    Для многоповторных подходов (>12) оценка не считается: она физически
    недостоверна, и лучше показать «—», чем выдуманный рекорд.
    """
    if not weight:
        return None
    try:
        w = float(weight)
        # Плановый процент — самый точный путь: если подход выполнялся «на 80%»,
        # 1ПМ = вес / 0.8. Проверяем его ДО раннего возврата r == 1, иначе ветка
        # была недостижима и обещание docstring не выполнялось.
        pct = _to_float(percent_1rm)
        if pct and 0 < pct <= 100 and reps_int(reps) <= 1:
            return round(w / (pct / 100.0), 1)
        r = reps_int(reps)
        if r > MAX_REPS_FOR_1RM:
            return None
        if r > 1:
            return round(w * (1 + r / 30.0), 1)
        return round(w, 1)
    except (TypeError, ValueError):
        return None


def _text(value) -> str:
    """Строковое поле из БД без падений: dict/list/None/bool → "".

    Реальные записи приходят из разных импортёров, и в ``exercise_name``
    или ``muscle_group`` может лежать не строка. Раньше это роняло весь
    ответ Оракула с AttributeError на ``.lower()``.
    """
    if isinstance(value, str):
        return value
    if value is None or isinstance(value, (dict, list, tuple, set, bool)):
        return ""
    return str(value)


def norm_name(value: str) -> str:
    """Ключ названия упражнения: нижний регистр, ё→е, без пунктуации."""
    s = _text(value).lower().replace("ё", "е")
    return re.sub(r"[^a-zа-я0-9]+", " ", s).strip()


def _to_float(value) -> Optional[float]:
    if value in (None, ""):
        return None
    try:
        return float(str(value).replace(",", ".").strip())
    except (TypeError, ValueError):
        return None


def reps_int(value) -> int:
    """Повторы из строки любого формата: "8-10" → 8, "8–10" → 8, "10/8" → 10.

    В дневнике повторы часто пишут диапазоном. Раньше _to_int("8-10") возвращал
    0, и дальше est_1rm(100, 0) отдавал сам вес: в уликах появлялось
    «100 кг × 0 (оценка 1ПМ 100 кг)», а 1ПМ занижался (100 вместо ≈126).
    Берём ПЕРВОЕ число диапазона — это нижняя граница плана, то есть столько
    повторов человек точно сделал.
    """
    if value is None or value == "":
        return 0
    try:
        return int(float(str(value).replace(",", ".").strip()))
    except (TypeError, ValueError):
        pass
    m = re.search(r"\d+(?:[.,]\d+)?", str(value))
    return int(float(m.group(0).replace(",", "."))) if m else 0


def _to_int(value) -> int:
    # Числовые поля из импорта бывают диапазоном ("8-10"), поэтому идём через
    # reps_int: старое поведение (0 на диапазоне) ломало и 1ПМ, и тоннаж.
    return reps_int(value)


def top_set(scheme: list) -> Optional[dict]:
    """Подход с максимальным весом (при равном весе — с большим числом повторов)."""
    best = None
    for row in scheme or []:
        if not isinstance(row, dict):
            continue
        w = _to_float(row.get("weight"))
        if w is None:
            continue
        if best is None or w > _to_float(best.get("weight")) or (
                w == _to_float(best.get("weight")) and _to_int(row.get("reps")) > _to_int(best.get("reps"))):
            best = dict(row, weight=w)
    return best


def fmt_scheme(scheme: list) -> str:
    """Схема подходов человеческим языком: «100 кг × 5 × 3; 90 кг × 8».

    В планах вес часто не задан абсолютом, а считается от 1ПМ (percent_1rm) —
    тогда «0 кг» было бы ложью, показываем процент.
    """
    parts = []
    for row in scheme or []:
        if not isinstance(row, dict):
            continue
        w = row.get("weight")
        sets = row.get("sets")
        reps = row.get("reps")
        pct = row.get("percent_1rm")
        if w in (None, "") and reps in (None, ""):
            continue
        # Вес не указан, но есть процент от 1ПМ — так и говорим.
        weight_txt = None
        wf = _to_float(w)
        if wf is not None and wf > 0:
            weight_txt = f"{_num(wf)} кг"
        if weight_txt is None and pct not in (None, "", 0):
            weight_txt = f"{_num(pct)}% от 1ПМ"
        reps_txt = _num(reps) if reps not in (None, "") else None
        sets_n = _to_int(sets)
        if weight_txt is None:
            if reps_txt is None:
                continue
            parts.append(f"{sets_n or 1}×{reps_txt} (вес не задан)")
        elif sets_n in (0, 1):
            parts.append(f"{weight_txt} × {reps_txt if reps_txt is not None else '—'}")
        else:
            parts.append(f"{weight_txt} × {reps_txt if reps_txt is not None else '—'} × {sets_n}")
    return "; ".join(parts)


def _num(value) -> str:
    """Число без лишних нулей: 100.0 → «100», 102.5 → «102,5»."""
    try:
        f = float(value)
    except (TypeError, ValueError):
        return str(value)
    if abs(f - round(f)) < 1e-9:
        return str(int(round(f)))
    return f"{f:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def completed_sets(ex: dict) -> list:
    """Выполненные подходы упражнения.

    ``set_logs`` — источник истины для новых записей; для старых сессий без
    логов фактом считается схема подходов выполненного упражнения.
    Пустые строки (вес 0 и нет повторов) отбрасываются: это разметка плана,
    а не исполнение.
    """
    ex = ex if isinstance(ex, dict) else {}
    logs = _dicts(ex.get("set_logs"))
    if logs:
        rows = [row for row in logs if row.get("done") and not row.get("skipped")]
    elif ex.get("status") == "done":
        rows = [row for row in _dicts(ex.get("sets_scheme"))
                if row.get("weight") not in (None, "") or row.get("reps")]
    else:
        rows = []
    out = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        w = _to_float(row.get("weight"))
        reps = _to_int(row.get("reps"))
        if (w is None or w <= 0) and not reps:
            continue
        out.append(row)
    return out


def performed_sets(ex: dict) -> int:
    """Сколько подходов реально выполнено (а не запланировано)."""
    ex = ex if isinstance(ex, dict) else {}
    logs = _dicts(ex.get("set_logs"))
    if logs:
        return sum(1 for row in logs if row.get("done") and not row.get("skipped"))
    if ex.get("status") == "done":
        return sum(_to_int(r.get("sets")) or 1 for r in (ex.get("sets_scheme") or [])
                   if isinstance(r, dict))
    return 0


def _planned_sets(ex: dict) -> int:
    ex = ex if isinstance(ex, dict) else {}
    scheme = _dicts(ex.get("plan_sets_scheme")) or _dicts(ex.get("sets_scheme"))
    n = sum(_to_int(r.get("sets")) or 0 for r in scheme)
    return n or _to_int(ex.get("target_sets"))


def ex_letter(ex: dict) -> Optional[str]:
    """Буква группы мышц упражнения (с учётом сохранённого muscle_letter)."""
    ex = ex if isinstance(ex, dict) else {}
    ltr = ex.get("muscle_letter")
    if ltr in LETTER_ORDER:
        return ltr
    return MUSCLE_LETTER.get(_text(ex.get("muscle_group")).lower()) or None


def ex_tonnage(ex: dict) -> float:
    """Тоннаж упражнения: по логам, иначе по сохранённому значению."""
    ex = ex if isinstance(ex, dict) else {}
    logs = [r for r in _dicts(ex.get("set_logs")) if r.get("done") and not r.get("skipped")]
    if logs:
        return sum((_to_float(r.get("weight")) or 0) * _to_int(r.get("reps")) for r in logs)
    return _to_float(ex.get("tonnage")) or 0.0


def session_tonnage(s: dict, stats: Optional[dict] = None) -> float:
    s = s if isinstance(s, dict) else {}
    st = stats if isinstance(stats, dict) else (s.get("stats") if isinstance(s.get("stats"), dict) else None)
    if st and st.get("tonnage") is not None:
        try:
            return float(st["tonnage"])
        except (TypeError, ValueError):
            pass
    return sum(ex_tonnage(e) for e in exercises_of(s))


_DEFAULT_REST = {"Н": 180, "Г": 180, "С": 180, "П": 120, "Р": 90, "К": 60}


def _default_rest(letter: Optional[str]) -> int:
    """Отдых по умолчанию: базовые 3 мин, изоляция 1-2 мин."""
    return _DEFAULT_REST.get(letter, 120)


def session_sets_done(s: dict, stats: Optional[dict] = None) -> int:
    s = s if isinstance(s, dict) else {}
    st = stats if isinstance(stats, dict) else (s.get("stats") if isinstance(s.get("stats"), dict) else None)
    if st and st.get("sets_done") is not None:
        try:
            return int(st["sets_done"])
        except (TypeError, ValueError):
            pass
    return sum(performed_sets(e) for e in exercises_of(s))


def session_is_done(s: dict) -> bool:
    """Тренировка «состоялась»: есть хотя бы одно выполненное упражнение."""
    if not isinstance(s, dict):
        return False
    if s.get("status") != "finished":
        return False
    return any(completed_sets(e) for e in exercises_of(s))


# ---------------------------------------------------------------------------
# Сопоставление упражнений и смысла вопроса
# ---------------------------------------------------------------------------
_STOP_WORDS = {
    "какой", "какая", "какое", "какие", "сколько", "рекорд", "рекордный", "вес",
    "жиме", "жим", "тяге", "тяга", "приседе", "присед", "у", "в", "на", "по",
    "мне", "мой", "моя", "моей", "моём", "моем", "клиент", "клиентка", "клиента",
    "клиентки", "клиенту", "последний", "последняя", "последнее", "был", "была",
    "было", "есть", "это", "что", "кто", "как", "чем", "или", "и", "а", "же",
    "покажи", "скажи", "напиши", "дай", "можно", "нужно", "стоит", "ли",
}

# Слова, по которым узнаём базовое движение, даже если названия нет в истории.
_LIFT_HINTS = {
    "squat": ("присед", "приседан", "присяд", "сед"),
    "bench": ("жим", "жиме", "жима", "жиму", "жимовой", "бенч"),
    "deadlift": ("становая", "становой", "тяга", "тяге", "тягу", "дедлифт"),
}

# Слова-маркеры группы мышц для вопросов вида «что поделать на спину».
_MUSCLE_HINTS = {
    "Н": ("ног", "квадрицепс", "ягодиц", "бедр", "голен", "икр"),
    "Г": ("груд", "грудь", "жим лежа"),
    "С": ("спин", "широч", "трапец", "поясниц"),
    "П": ("плеч", "дельт", "плечев"),
    "Р": ("рук", "бицепс", "трицепс", "предплеч"),
    "К": ("кор", "пресс", "живот", "косы"),
}


def _tokens(text: str) -> list:
    return [t for t in norm_name(text).split() if len(t) >= 3 and t not in _STOP_WORDS]


def _stems(word: str) -> str:
    """Грубая основа слова: «румынской» → «румынск», «жиме» → «жим»."""
    w = word
    for suffix in ("ого", "его", "ому", "ему", "ыми", "ими", "ой", "ей", "ая",
                   "ое", "ые", "ий", "ый", "ом", "ем", "ах", "ях", "ов", "ев",
                   "ам", "ям", "ую", "юю", "а", "я", "ы", "и", "е", "у", "ю", "о"):
        if len(w) - len(suffix) >= 4 and w.endswith(suffix):
            return w[:-len(suffix)]
    return w


def match_exercise_names(question: str, names: list) -> list:
    """Упражнения из вопроса, отсортированные по силе совпадения.

    Сопоставление устойчиво к падежам («румынской тяге» ↔ «Румынская тяга»)
    и возвращает не больше пяти кандидатов.
    """
    q_tokens = _tokens(question)
    if not q_tokens:
        return []
    q_stems = {_stems(t) for t in q_tokens}
    scored = []
    for name in names or []:
        n_tokens = _tokens(name)
        if not n_tokens:
            continue
        n_stems = {_stems(t) for t in n_tokens}
        hits = 0
        for qs in q_stems:
            for ns in n_stems:
                if qs == ns or (len(qs) >= 4 and (ns.startswith(qs) or qs.startswith(ns))):
                    hits += 1
                    break
        if hits:
            # Чем больше совпавших слов и короче название — тем точнее попадание.
            scored.append((hits * 10 - len(n_tokens) * 0.1, name))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [name for _, name in scored[:5]]


def lift_group_from_question(question: str) -> Optional[str]:
    q = norm_name(question)
    for lift, hints in _LIFT_HINTS.items():
        if any(h in q for h in hints):
            return lift
    return None


def muscle_from_question(question: str) -> Optional[str]:
    """Буква группы мышц, о которой спрашивают («что на спину?» → «С»)."""
    q = norm_name(question)
    for letter, hints in _MUSCLE_HINTS.items():
        if any(h in q for h in hints):
            return letter
    return None


# ---------------------------------------------------------------------------
# Распознавание смысла вопроса
# ---------------------------------------------------------------------------
INTENTS = ("prs", "record", "progress", "recovery", "volume", "live",
           "suggest", "plan", "history", "summary", "unknown")

# Порядок правил = приоритет. Первое совпадение выигрывает.
_INTENT_RULES = (
    ("prs", r"\b(все|список|мои|какие)\b[^?]{0,24}\bрекорд|рекорд[а-я]*\s+(по|за)\s+все"),
    ("record", r"рекорд|личн[а-я]*\s+максим|максимум|1\s*пм|одноповтор|сколько\s+(я\s+)?(жму|тяну|приседаю)|"
               r"лучш[а-я]*\s+(результат|подход)"),
    ("progress", r"прогресс|прогрессир|раст[уе]|подрос|динамик|прибав|стало\s+лучше|"
                 r"улучш|стагнац|застой|плато"),
    ("recovery", r"восстанов|отдохн|успел\s+восстанов|готов\s+ли|устал|перетрен|"
                 r"болит|забит|можно\s+ли\s+(идти|делать)"),
    ("volume", r"объ[её]м|подходов|баланс|перекос|групп[аыу]\s+мышц|сколько\s+подходов|"
               r"недобор|перегруз|мышечн[а-я]*\s+карт"),
    ("live", r"сейчас|ид[её]т\s+тренировк|живая|текущ[а-я]*\s+тренировк|что\s+дальше|"
             r"следующий\s+подход|сколько\s+осталось|как\s+ид[её]т"),
    ("suggest", r"составь|собери|предложи|построй|сгенерир|план\s+на\s+(сегодня|завтра)|"
                r"что\s+(мне\s+)?делать(\s+сегодня)?|следующ[а-я]*\s+тренировк|"
                r"программ[ауы]|раскладк|подбери"),
    # «в плане», «по плану», «плана» — русские падежи, поэтому основа без \b.
    ("plan", r"план[аеу]?\b|плане|недел|день\s+\d|дни\s+трениров"),
    ("history", r"когда|последн|истори|что\s+делал|сколько\s+раз|недавн|прошл[а-я]*\s+тренировк"),
    ("summary", r"итог|сводк|как\s+дела|расскажи|обзор|статистик|отч[её]т|динамика\s+в\s+целом|"
                r"оцени|что\s+по\s+мне"),
)


def detect_intent(question: str) -> str:
    """Смысл вопроса: одна из ``INTENTS``. Детерминированно, без ИИ."""
    q = norm_name(question or "")
    if not q:
        return "unknown"
    for intent, pattern in _INTENT_RULES:
        if re.search(pattern, q):
            return intent
    return "unknown"


# ---------------------------------------------------------------------------
# Аналитика: индекс упражнений, тренды, объём, восстановление
# ---------------------------------------------------------------------------
def _trend_of(entries: list) -> dict:
    """Тренд по последним записям: рост/спад/плато + дельта в кг и в %."""
    pts = [e for e in entries if (e.get("best_1rm") or {}).get("one_rm")]
    if len(pts) < 2:
        return {"direction": "unknown", "delta_kg": None, "delta_pct": None, "points": len(pts)}
    # Окна не должны пересекаться. Раньше при короткой серии из 2–3 точек
    # base = pts[-6:-3] был пуст и подставлялся pts[:1], а recent = pts[-3:]
    # уже содержал эту же первую точку — средние «съедали» половину дельты
    # (+20 кг выглядело как +11,6 кг). На короткой серии честнее сравнить
    # первую и последнюю точку, на длинной — два непересекающихся окна.
    if len(pts) <= 3:
        base, recent = pts[:1], pts[-1:]
    else:
        recent = pts[-3:]
        base = pts[-6:-3] or pts[:max(1, len(pts) - len(recent))] or pts[:1]
    r_avg = sum(p["best_1rm"]["one_rm"] for p in recent) / len(recent)
    b_avg = sum(p["best_1rm"]["one_rm"] for p in base) / len(base)
    delta = round(r_avg - b_avg, 1)
    pct = round((r_avg - b_avg) / b_avg * 100, 1) if b_avg else None
    if delta >= max(1.0, b_avg * 0.01):
        direction = "up"
    elif delta <= -max(1.0, b_avg * 0.01):
        direction = "down"
    else:
        direction = "flat"
    return {"direction": direction, "delta_kg": delta, "delta_pct": pct, "points": len(pts),
            "recent_avg_1rm": round(r_avg, 1), "base_avg_1rm": round(b_avg, 1)}


def _lift_from_name(name: str) -> Optional[str]:
    """Базовое движение по названию — с отсечением похожих, но не тех движений."""
    if not name:
        return None
    # Явные «не базовые»: жим ногами, пистолетик, французский жим, тяга блока.
    if ("жим ногами" in name or "жим ног" in name or "пистолет" in name
            or "на одной ноге" in name or "на 1 ноге" in name or "болгарск" in name):
        return None
    if "становая" in name or "румынск" in name or "дедлифт" in name:
        return "deadlift"
    if "присед" in name or "присяд" in name:
        return "squat"
    # Жим лёжа: только штанга/соревновательный вариант, не гантели и не французский.
    if "жим" in name and "лежа" in name:
        if "французск" in name or "узк" in name and "хват" not in name:
            return None
        if "гантел" in name or "гире" in name or "в кроссовере" in name:
            return None
        return "bench"
    return None


def lift_of(ex: dict) -> Optional[str]:
    """Базовое движение упражнения: присед / жим лёжа / становая.

    ``lift_group`` в базе проставлен щедро: им помечают и подтягивания, и тягу
    блока, и тягу в наклоне — из-за этого прогресс становой считался по чужим
    упражнениям. Поэтому название — источник истины, а ``lift_group``
    принимается только если название ему не противоречит.
    """
    name = norm_name(ex.get("exercise_name"))
    by_name = _lift_from_name(name)
    lgrp = ex.get("lift_group")
    if by_name:
        return by_name
    lgrp = _text(lgrp)
    if lgrp not in LIFT_NAMES or not name:
        return None
    # Название не распознано — доверяем полю, но лишь для «нейтральных» имён.
    neutral = not any(w in name for w in (
        "тяга", "подтягив", "подъем", "подъём", "развод", "сгибан", "разгибан",
        "кроссовер", "блок", "гантел", "гире", "шраги", "махи",
    ))
    return lgrp if neutral else None


def exercise_index(sessions: list, today: Optional[date] = None) -> dict:
    """Индекс по упражнениям: все выполнения по датам, рекорды, тренд, застой.

    Строится один раз на запрос и переиспользуется всей аналитикой — это
    ключ к тому, чтобы кабинет тренера открывался мгновенно.
    """
    today = as_date(today)
    idx: dict = {}
    for s in _dicts(sessions):
        day = session_day(s)
        for ex in exercises_of(s):
            nm = _text(ex.get("exercise_name")).strip()
            if not nm:
                continue
            key = norm_name(nm)
            slot = idx.setdefault(key, {
                "key": key, "name": nm, "slug": _text(ex.get("exercise_slug")),
                "group": _text(ex.get("muscle_group")), "letter": ex_letter(ex),
                "lift": lift_of(ex), "count": 0, "total_sets": 0,
                "entries": [],
            })
            done = completed_sets(ex)
            if not done:
                continue
            rows = []
            for row in done:
                w = _to_float(row.get("weight"))
                if w is not None and w <= 0:
                    w = None
                reps = _to_int(row.get("reps"))
                pct = _to_float(row.get("percent_1rm"))
                rows.append({"weight": w, "reps": reps, "percent_1rm": pct,
                             "one_rm": est_1rm(w, reps, pct)})
            if not rows:
                continue
            top = max((r for r in rows if r.get("weight")),
                      key=lambda r: (r["weight"], r["reps"]), default=None)
            best1 = max((r for r in rows if r.get("one_rm")),
                        key=lambda r: r["one_rm"], default=None)
            slot["count"] += 1
            slot["total_sets"] += len(rows)
            slot["entries"].append({
                "day": day, "date": day.isoformat() if day else None,
                "session": s.get("title") or "Тренировка",
                "session_id": s.get("id"), "mode": s.get("mode") or "plan",
                "rows": rows, "sets": len(rows), "top": top or rows[0],
                "best_1rm": best1, "tonnage": round(sum((r["weight"] or 0) * r["reps"] for r in rows)),
            })
    for slot in idx.values():
        slot["entries"].sort(key=lambda e: e["day"] or date.min)
        entries = slot["entries"]
        slot["last"] = entries[-1] if entries else None
        slot["first"] = entries[0] if entries else None
        best = None
        for e in entries:
            t = e.get("top")
            if t and t.get("weight"):
                if best is None or (t["weight"], t["reps"]) > (best["weight"], best["reps"]):
                    best = dict(t, date=e["date"], session=e["session"],
                                session_id=e["session_id"], mode=e["mode"])
        slot["best"] = best
        best1 = None
        for e in entries:
            b = e.get("best_1rm")
            if b and b.get("one_rm"):
                if best1 is None or b["one_rm"] > best1["one_rm"]:
                    best1 = dict(b, date=e["date"], session=e["session"],
                                 session_id=e["session_id"], mode=e["mode"])
        slot["best_1rm"] = best1
        slot["trend"] = _trend_of(entries)
        slot["days_since"] = (today - slot["last"]["day"]).days if slot.get("last") and slot["last"].get("day") else None
        # Застой: последние 2 выполнения не лучше предыдущих 2 по 1ПМ.
        slot["stalled"] = False
        if len(entries) >= 4:
            vals = [(e.get("best_1rm") or {}).get("one_rm") for e in entries]
            tail = [v for v in vals[-4:] if v]
            if len(tail) == 4:
                slot["stalled"] = max(tail[-2:]) <= max(tail[:2]) + 0.01
    return idx


def volume_by_letter(sessions: list, days: int = 7, today: Optional[date] = None) -> dict:
    """Выполненные подходы по буквам групп мышц за окно ``days`` дней."""
    today = as_date(today)
    since = today - timedelta(days=max(1, days) - 1)
    out = {letter: 0 for letter in LETTER_ORDER}
    for s in sessions or []:
        day = session_day(s)
        if not day or day < since or day > today:
            continue
        for ex in exercises_of(s):
            letter = ex_letter(ex)
            if not letter:
                continue
            out[letter] += performed_sets(ex)
    return out


def muscle_balance(sessions: list, window_days: int = 7, today: Optional[date] = None) -> list:
    """Баланс по группам: объём за окно против тренерского ориентира на неделю."""
    today = as_date(today)
    vol = volume_by_letter(sessions, window_days, today)
    weeks = max(1.0, window_days / 7.0)
    rows = []
    for letter in LETTER_ORDER:
        target = WEEKLY_TARGET_SETS.get(letter, 10)
        per_week = round(vol[letter] / weeks, 1)
        if per_week < target * 0.6:
            status = "low"
        elif per_week > target * 1.45:
            status = "high"
        else:
            status = "ok"
        rows.append({
            "letter": letter, "name": LETTER_NAMES[letter],
            "sets": vol[letter], "per_week": per_week,
            "target": target, "status": status,
            # ratio — во сколько раз выполнена цель; UI рисует шкалу до 150%,
            # чтобы перегруз был виден, а не упирался в 100%.
            "ratio": round(per_week / target, 2) if target else 0,
            "fill": round(min(1.0, per_week / target) * 100) if target else 0,
        })
    return rows


def week_series(sessions: list, weeks: int = 6, today: Optional[date] = None) -> list:
    """Ряд по неделям: тренировки, подходы, тоннаж — для графика тренда."""
    today = as_date(today)
    monday = today - timedelta(days=today.weekday())
    out = []
    for i in range(weeks - 1, -1, -1):
        start = monday - timedelta(days=7 * i)
        end = start + timedelta(days=6)
        total_sets = 0
        tonnage = 0.0
        count = 0
        last_day = None
        for s in sessions or []:
            day = session_day(s)
            if not day or day < start or day > end:
                continue
            sets_n = session_sets_done(s)
            if not sets_n:
                continue
            count += 1
            total_sets += sets_n
            tonnage += session_tonnage(s)
            if last_day is None or day > last_day:
                last_day = day
        out.append({
            "start": start.isoformat(),
            "label": f"{start.strftime('%d.%m')}",
            "sessions": count, "sets": total_sets, "tonnage": round(tonnage),
            "current": i == 0,
        })
    return out


def tonnage_trend(sessions: list, days: int = 28, today: Optional[date] = None) -> dict:
    """Тоннаж/подходы за окно против предыдущего такого же окна."""
    today = as_date(today)
    start = today - timedelta(days=days - 1)
    prev_start = start - timedelta(days=days)

    def acc(a: date, b: date) -> tuple:
        tonnage, sets_n, count = 0.0, 0, 0
        for s in sessions or []:
            day = session_day(s)
            if not day or day < a or day > b:
                continue
            sn = session_sets_done(s)
            if not sn:
                continue
            count += 1
            sets_n += sn
            tonnage += session_tonnage(s)
        return round(tonnage), sets_n, count

    cur_t, cur_s, cur_c = acc(start, today)
    prev_t, prev_s, prev_c = acc(prev_start, start - timedelta(days=1))
    delta_pct = round((cur_t - prev_t) / prev_t * 100) if prev_t else None
    return {"tonnage": cur_t, "sets": cur_s, "sessions": cur_c,
            "prev_tonnage": prev_t, "prev_sets": prev_s, "prev_sessions": prev_c,
            "delta_pct": delta_pct, "days": days}


def pr_board(sessions: list, limit: int = 8, days: Optional[int] = None,
             today: Optional[date] = None) -> list:
    """Рекорды по упражнениям (лучший вес и лучший 1ПМ), свежие — выше."""
    today = as_date(today)
    idx = exercise_index(sessions, today)
    since = today - timedelta(days=days) if days else None
    rows = []
    for slot in idx.values():
        best = slot.get("best")
        best1 = slot.get("best_1rm")
        if not best and not best1:
            continue
        day = parse_date((best or best1).get("date"))
        if since and (not day or day < since):
            continue
        # 1ПМ считаем ПО ТОМУ ЖЕ подходу, что и рекорд по весу: иначе строка
        # «100 кг × 30, 1ПМ 120» смешивала два разных усилия и вводила в
        # заблуждение (120 получалось из другого подхода — 90 кг × 10).
        rows.append({
            "exercise": slot["name"], "key": slot["key"], "slug": slot.get("slug"),
            "weight": (best or {}).get("weight"), "reps": (best or {}).get("reps"),
            "one_rm": (best or {}).get("one_rm"),
            "date": (best or {}).get("date"), "session": (best or {}).get("session"),
            "session_id": (best or {}).get("session_id"),
            "est_1rm": (best1 or {}).get("one_rm"),
            "est_1rm_weight": (best1 or {}).get("weight"),
            "est_1rm_reps": (best1 or {}).get("reps"),
            "est_1rm_date": (best1 or {}).get("date"),
            "letter": slot.get("letter"),
            "trend": slot.get("trend", {}).get("direction"),
        })
    rows.sort(key=lambda r: (r.get("date") or "", (r.get("weight") or 0)), reverse=True)
    return rows[:limit]


def records_for(sessions: list, exercise_name: str) -> list:
    """Рекорды по конкретному упражнению, от лучшего к худшему."""
    key = norm_name(exercise_name)
    rows = []
    for s in sessions or []:
        d = session_day(s)
        for ex in exercises_of(s):
            if norm_name(ex.get("exercise_name")) != key:
                continue
            for row in completed_sets(ex):
                w, reps = row.get("weight"), row.get("reps")
                if w in (None, "") and not reps:
                    continue
                # Нулевой вес — это разминка/пустая схема плана, а не рекорд:
                # включать его в рекорды нельзя, иначе Оракул назовёт «рекордом 0 кг».
                w_num = _to_float(w)
                if w_num is not None and w_num <= 0:
                    continue
                rows.append({
                    "exercise": ex.get("exercise_name"),
                    "slug": ex.get("exercise_slug"),
                    "weight": w_num,
                    "reps": _to_int(reps),
                    "sets": _to_int(row.get("sets")) or 1,
                    "date": d.isoformat() if d else None,
                    "session": s.get("title") or "Тренировка",
                    "session_id": s.get("id"),
                    "mode": s.get("mode") or "plan",
                    "one_rm": est_1rm(w_num, _to_int(reps), _to_float(row.get("percent_1rm"))),
                })
    rows.sort(key=lambda r: ((r.get("weight") or 0), (r.get("reps") or 0)), reverse=True)
    # Один и тот же вес/повторы в одной тренировке — это один результат, а не
    # «второй рекорд»: иначе Оракул дублировал бы строку в ответе.
    uniq, seen = [], set()
    for r in rows:
        sig = (r.get("weight"), r.get("reps"), r.get("date"), r.get("session_id"))
        if sig in seen:
            continue
        seen.add(sig)
        uniq.append(r)
    return uniq


def progress_chart_data(sessions: list, exercise_name: str) -> list:
    """Точки для графика прогресса: вес × повторения по датам, от старых к новым.

    Каждая точка: ``{date, label, weight, reps, one_rm, session}``.
    Берём лучший подход на каждую тренировку (по 1ПМ) и сортируем
    хронологически, даже если сессии пришли в порядке «сначала новые».
    """
    key = norm_name(exercise_name)
    points = []
    for s in sessions or []:
        d = session_day(s)
        if not d:
            continue
        best = None
        for ex in exercises_of(s):
            if norm_name(ex.get("exercise_name")) != key:
                continue
            for row in completed_sets(ex):
                w_num = _to_float(row.get("weight"))
                reps = _to_int(row.get("reps"))
                if w_num is None or w_num <= 0 or not reps:
                    continue
                est = est_1rm(w_num, reps, _to_float(row.get("percent_1rm")))
                if best is None or (est or 0) > (best.get("one_rm") or 0):
                    best = {"weight": w_num, "reps": reps, "one_rm": est}
            if best:
                break  # одно упражнение за тренировку — только одна точка
        if best:
            points.append({
                "date": d.isoformat(),
                "label": d.strftime("%d.%m"),
                "weight": best["weight"],
                "reps": best["reps"],
                "session": s.get("title") or "Тренировка",
                "session_id": s.get("id"),
                "one_rm": round(best["one_rm"], 1) if best["one_rm"] else None,
            })
    points.sort(key=lambda p: p["date"])
    return points


def recovery_assessment(sessions: list, exercise_name: Optional[str],
                        muscle_group: Optional[str], today: date,
                        weekly_target_days: int = 3,
                        avg_difficulty: Optional[float] = None) -> dict:
    """Детерминированная оценка восстановления — только по данным приложения.

    Считаем: сколько дней с последней тренировки, сколько дней с последнего
    выполнения этого упражнения, сколько тренировок за 7 дней, объём подходов
    на целевую группу и среднюю сложность. Никаких «норм из интернета», кроме
    явно подписанного ориентира по недельному объёму.
    """
    # today может прийти строкой из API — приводим к date, иначе вычитание
    # дат падает с TypeError.
    if not isinstance(today, date):
        today = parse_date(today) or datetime.now(timezone.utc).date()
    dates = sorted({d for d in (session_day(s) for s in sessions or []) if d}, reverse=True)
    days_since_last = (today - dates[0]).days if dates else None
    week_ago = today - timedelta(days=6)
    week_sessions = [s for s in sessions or []
                     if (session_day(s) and week_ago <= session_day(s) <= today)]

    ex_days = None
    ex_last = None
    ex_vol_last = 0     # подходов в последней тренировке с этим упражнением
    ex_vol_total = 0    # подходов за всю историю
    if exercise_name:
        key = norm_name(exercise_name)
        for s in sessions or []:
            day = session_day(s)
            for ex in exercises_of(s):
                if norm_name(ex.get("exercise_name")) != key:
                    continue
                n = performed_sets(ex)
                if not n:
                    continue
                ex_vol_total += n
                if ex_last is None or (day and day > ex_last):
                    ex_last = day
                    ex_vol_last = n
        ex_days = (today - ex_last).days if ex_last else None

    group_sets = 0
    if muscle_group:
        mg = _text(muscle_group).lower()
        letter = MUSCLE_LETTER.get(mg)
        for s in week_sessions:
            for ex in exercises_of(s):
                same_group = _text(ex.get("muscle_group")).lower() == mg
                if not same_group and letter:
                    same_group = ex_letter(ex) == letter
                if not same_group:
                    continue
                group_sets += performed_sets(ex)

    # Давность работы конкретной ГРУППЫ мышц: если упражнение не делали ни
    # разу, нельзя подставлять общеорганизменный разрыв — получалось «мышца
    # работала вчера» про ноги, которых не было в дневнике ни дня.
    group_days = None
    if muscle_group:
        mg = _text(muscle_group).lower()
        letter = MUSCLE_LETTER.get(mg)
        group_dates = []
        for s_ in sessions or []:
            day = session_day(s_)
            if not day:
                continue
            for ex in exercises_of(s_):
                same = _text(ex.get("muscle_group")).lower() == mg
                if not same and letter:
                    same = ex_letter(ex) == letter
                if same and performed_sets(ex):
                    group_dates.append(day)
                    break
        group_days = (today - max(group_dates)).days if group_dates else None

    # Вердикт: приоритет — давность упражнения, затем группы, затем всего тела.
    gap = ex_days if ex_days is not None else group_days
    trained = gap is not None
    if not trained:
        gap = days_since_last
    hint = ""
    if not trained:
        # Есть история тренировок, но не этого упражнения/группы: это не
        # «восстановлен», а «нет данных», иначе вердикт врёт.
        verdict, label = "unknown", "нет данных по группе"
        hint = "Этого упражнения в дневнике ещё не было — начни с умеренного веса."
    elif gap is None:
        verdict, label = "unknown", "нет данных"
    elif gap <= 1:
        verdict, label = "rest", "нужен отдых"
        hint = "Мышца работала вчера — сегодня лучше другая группа или лёгкая техника."
    elif gap == 2:
        verdict, label = "borderline", "на грани"
        hint = "48 часов — обычно достаточно, но разминку сделай полной."
    else:
        verdict, label = "ready", "восстановлен"
        hint = "Прошло достаточно времени — можно работать на результат."
    if verdict == "ready" and group_sets > 26:
        verdict, label = "borderline", "много объёма на группу"
        hint = f"За 7 дней на группу {group_sets} подходов — объём выше ориентира."
    if verdict == "ready" and avg_difficulty is not None and float(avg_difficulty) >= 80:
        verdict, label = "borderline", "высокая средняя сложность"
        hint = f"Средняя сложность за 28 дней {_num(avg_difficulty)} из 100 — фон тяжёлый."

    return {
        "verdict": verdict,
        "label": label,
        "hint": hint,
        "gap_days": gap if gap is not None else 0,
        "days_since_last_workout": days_since_last,
        "days_since_exercise": ex_days,
        "days_since_muscle_group": group_days,
        "trained": trained,
        "exercise_last_date": ex_last.isoformat() if ex_last else None,
        "exercise_sets_last_workout": ex_vol_last,
        "exercise_sets_total": ex_vol_total,
        "sessions_last_7d": len(week_sessions),
        "weekly_target_days": weekly_target_days,
        "group_sets_last_7d": group_sets,
        "avg_difficulty_28d": avg_difficulty,
    }


def progression_advice(slot: dict, target_reps: int = 8, step: float = DEFAULT_STEP) -> Optional[dict]:
    """Что делать с весом в следующий раз — по факту последнего выполнения.

    Правило двойной прогрессии: добрал повторы до верха диапазона — добавляй
    вес; не добрал — работай тем же весом и добирай повторы.
    """
    if not slot:
        return None
    last = slot.get("last") or {}
    top = last.get("top") or {}
    weight = top.get("weight")
    reps = _to_int(top.get("reps"))
    if not weight or weight <= 0:
        return None
    target_reps = max(1, _to_int(target_reps) or 8)
    if reps >= target_reps:
        new_weight = round((weight + step) / step) * step
        action = "up"
        why = (f"в прошлый раз {_num(weight)} кг × {reps} — цель {target_reps} повторов "
               f"закрыта, добавляем шаг {_num(step)} кг")
    elif reps and reps < target_reps - 1:
        new_weight = weight
        action = "volume"
        why = (f"в прошлый раз {_num(weight)} кг × {reps} — до {target_reps} повторов "
               f"не добрал, вес не растёт, добираем повторы")
    else:
        new_weight = weight
        action = "hold"
        why = (f"в прошлый раз {_num(weight)} кг × {reps} — почти у цели, "
               f"повторяем тот же вес и добираем повторы")
    return {
        "exercise": slot.get("name"),
        "weight": new_weight,
        "prev_weight": weight,
        "prev_reps": reps,
        "target_reps": target_reps,
        "action": action,
        "why": why,
        "delta": round(new_weight - weight, 2),
        "last_date": (last or {}).get("date"),
        "last_session": (last or {}).get("session"),
        "last_session_id": (last or {}).get("session_id"),
        "sets": min(5, max(2, _to_int((last or {}).get("sets")) or 3)),
    }


def stagnation_list(sessions: list, today: Optional[date] = None, limit: int = 5) -> list:
    """Упражнения, которые давно выполняются, но не растут."""
    idx = exercise_index(sessions, today)
    rows = []
    for slot in idx.values():
        if not slot.get("stalled") or slot.get("count", 0) < 4:
            continue
        t = slot.get("trend") or {}
        rows.append({
            "exercise": slot["name"], "key": slot["key"], "slug": slot.get("slug"),
            "count": slot["count"], "days_since": slot.get("days_since"),
            "delta_kg": t.get("delta_kg"),
            "last_weight": (slot.get("last") or {}).get("top", {}).get("weight"),
            "last_reps": (slot.get("last") or {}).get("top", {}).get("reps"),
            "letter": slot.get("letter"),
        })
    rows.sort(key=lambda r: (r.get("days_since") if r.get("days_since") is not None else 999))
    return rows[:limit]


def lift_progress(sessions: list, today: Optional[date] = None) -> dict:
    """Прогресс по базовым движениям: лучший 1ПМ, тренд, последний рабочий вес."""
    idx = exercise_index(sessions, today)
    out = {}
    for letter, lift in LETTER_MAIN_LIFT.items():
        best_slot = None
        rdl_slot = None     # тяга-вариант на случай, если настоящей становой нет
        for slot in idx.values():
            slot_lift = slot.get("lift") or lift_of({"exercise_name": slot.get("name")})
            if slot_lift != lift:
                continue
            if not (slot.get("best") or slot.get("best_1rm")):
                continue
            # Румынская тяга — вариант становой, но не её замена для картины
            # «базовых движений»: если есть настоящая становая/дедлифт, она
            # выигрывает даже с меньшим 1ПМ.
            is_dead = lift == "deadlift"
            is_true = is_dead and any(w in norm_name(slot.get("name"))
                                      for w in ("становая", "дедлифт", "классик"))
            if is_dead and not is_true:
                # Румынская тяга не должна вытеснять настоящую становую, но и
                # терять её нельзя: у атлета, который делает только РДЛ, строка
                # «базовых движений» вообще пропадала. Запоминаем кандидата и
                # используем его, если настоящей становой нет вовсе.
                if rdl_slot is None:
                    rdl_slot = slot
                continue
            if best_slot is None or ((slot.get("best_1rm") or {}).get("one_rm") or 0) > \
                    ((best_slot.get("best_1rm") or {}).get("one_rm") or 0):
                best_slot = slot
        if not best_slot:
            best_slot = rdl_slot      # настоящей становой нет — показываем РДЛ
        if not best_slot:
            out[letter] = None
            continue
        out[letter] = {
            "letter": letter,
            "lift": lift,
            "exercise": best_slot["name"],
            "key": best_slot["key"],
            "slug": best_slot.get("slug"),
            "best_weight": (best_slot.get("best") or {}).get("weight"),
            "best_reps": (best_slot.get("best") or {}).get("reps"),
            "best_1rm": (best_slot.get("best_1rm") or {}).get("one_rm"),
            "best_date": (best_slot.get("best_1rm") or {}).get("date"),
            "last_weight": (best_slot.get("last") or {}).get("top", {}).get("weight"),
            "last_reps": (best_slot.get("last") or {}).get("top", {}).get("reps"),
            "last_date": (best_slot.get("last") or {}).get("date"),
            "trend": best_slot.get("trend", {}).get("direction"),
            "delta_kg": best_slot.get("trend", {}).get("delta_kg"),
            "points": [{"date": e["date"], "label": fmt_short(e["date"]),
                        "weight": (e.get("top") or {}).get("weight"),
                        "one_rm": (e.get("best_1rm") or {}).get("one_rm")}
                       for e in best_slot.get("entries", [])][-12:],
        }
    return out


def propose_record_ladder(record: dict, step: float = DEFAULT_STEP) -> list:
    """Раскладка на обновление рекорда от фактического результата.

    Опирается на лучший вес и оценку 1ПМ из истории: разминочные и три
    зачётных подхода. Возвращает список ``{weight, reps, note}``.
    """
    if not record:
        return []
    best_w = float(record.get("weight") or 0)
    best_reps = int(record.get("reps") or 1)
    one_rm = float(record.get("one_rm") or est_1rm(best_w, best_reps) or best_w)
    if best_w <= 0:
        return []
    one_rm = max(one_rm, best_w)

    def rnd(x):
        return round(round(x / step) * step, 2)

    target = max(one_rm * 1.02, best_w + step * 2)
    plan = [
        {"weight": rnd(one_rm * 0.60), "reps": 5, "note": "разминка"},
        {"weight": rnd(one_rm * 0.75), "reps": 3, "note": "подводящий"},
        {"weight": rnd(one_rm * 0.87), "reps": 1, "note": "первый зачётный"},
        {"weight": rnd(one_rm * 0.94), "reps": 1, "note": "второй зачётный"},
        {"weight": rnd(target), "reps": 1, "note": "рекорд"},
    ]
    # Убираем повторы весов и гарантируем строгий рост к зачётным, сохраняя вес рекорда
    # максимумом. Порядок фиксирован: разминка → подводящий → зачётные → рекорд.
    seen, out = set(), []
    for row in plan:
        if row["weight"] <= 0 or row["weight"] in seen:
            continue
        seen.add(row["weight"])
        out.append(row)
    if len(out) >= 2 and out[-2]["weight"] >= out[-1]["weight"]:
        out[-1]["weight"] = round(out[-2]["weight"] + step, 2)
    if out:
        out[-1]["note"] = "рекорд"
    return out


def working_ladder(record: dict, sets_count: int = 3, reps: int = 8,
                   step: float = DEFAULT_STEP) -> list:
    """Рабочая раскладка на объёмную тренировку (не на рекорд).

    Разминка → подводящий → рабочие подходы от процента 1ПМ. Все числа
    выводятся из фактического результата, а не «из головы».
    """
    adv = progression_advice({"last": {"top": record, "date": record.get("date"),
                                       "session": record.get("session")}}, reps, step)
    if not adv:
        return []
    work = adv["weight"]
    one_rm = float(record.get("one_rm") or est_1rm(record.get("weight"), record.get("reps"))
                   or record.get("weight") or 0)
    rows = [
        {"weight": round(one_rm * 0.5 / step) * step, "reps": 10, "note": "разминка"},
        {"weight": round(one_rm * 0.7 / step) * step, "reps": 5, "note": "подводящий"},
        {"weight": work, "sets": max(1, sets_count), "reps": reps,
         "note": f"рабочие подходы ({adv['why']})"},
    ]
    seen, out = set(), []
    for row in rows:
        if row["weight"] <= 0 or row["weight"] in seen:
            continue
        seen.add(row["weight"])
        out.append(row)
    return out


# ---------------------------------------------------------------------------
# Живая тренировка: подсказки тренеру в зале
# ---------------------------------------------------------------------------
def live_assist(ctx: dict) -> Optional[dict]:
    """Что происходит в живой тренировке и что делать в следующем подходе."""
    live = ctx.get("live_session") or {}
    if not live.get("id"):
        return None
    exercises = exercises_of(live)
    idx = exercise_index(ctx.get("sessions") or [])
    now = datetime.now(timezone.utc)
    started = parse_date(live.get("started_at"))
    started_dt = None
    raw_started = live.get("started_at")
    if raw_started:
        try:
            started_dt = datetime.fromisoformat(str(raw_started).replace("Z", "+00:00"))
            if started_dt.tzinfo is None:
                started_dt = started_dt.replace(tzinfo=timezone.utc)
        except Exception:
            started_dt = None
    elapsed_min = int((now - started_dt).total_seconds() // 60) if started_dt else None

    rows = []
    tonnage = 0.0
    total_done = 0
    total_planned = 0
    current = None
    pending = None      # первое незавершённое — запасной вариант для подсказки
    for ex in exercises:
        logs = ex.get("set_logs") or []
        planned_scheme = ex.get("plan_sets_scheme") or ex.get("sets_scheme") or []
        planned = _planned_sets(ex) or len(logs)
        done = performed_sets(ex)
        total_done += done
        total_planned += planned
        tonnage += ex_tonnage(ex)
        is_current = ex.get("status") == "in_progress"
        # Два прохода: сначала ищем упражнение, которое явно открыто
        # («в процессе»), и только если такого нет — первое незавершённое.
        # Раньше подсказка про следующий подход относилась к упражнению,
        # которое атлет уже прошёл, если оно стояло выше в списке.
        if is_current and current is None:
            current = ex
        elif pending is None and (done < planned and ex.get("status") != "skipped"):
            pending = ex
        row = {
            "order": ex.get("order"), "name": ex.get("exercise_name"),
            "status": ex.get("status"), "planned": planned, "done": done,
            "letter": ex_letter(ex), "slug": ex.get("exercise_slug"),
            "scheme": fmt_scheme(planned_scheme),
            "fact": fmt_scheme(completed_sets(ex)),
            "percent": round(done / planned * 100) if planned else 0,
        }
        rows.append(row)

    if current is None:
        current = pending

    next_hint = None
    if current is not None:
        logs = _dicts(current.get("set_logs"))
        next_index = next((i for i, r in enumerate(logs) if not r.get("done")), None)
        scheme = _dicts(current.get("plan_sets_scheme")) or _dicts(current.get("sets_scheme"))
        plan_row = None
        if scheme:
            plan_row = scheme[min(next_index, len(scheme) - 1)] if next_index is not None else scheme[-1]
        hist = idx.get(norm_name(current.get("exercise_name")))
        rec_weight = _to_float((plan_row or {}).get("weight"))
        pct = _to_float((plan_row or {}).get("percent_1rm"))
        source = "план"
        prev_top = ((hist or {}).get("last") or {}).get("top")
        # Вес в плане может быть не задан (0) или задан процентом от 1ПМ —
        # тогда подсказка берётся из истории: тренеру нужен конкретный вес,
        # а «0 кг» в зале бесполезно.
        if not rec_weight:
            if pct and prev_top and prev_top.get("weight"):
                rec_weight = round(float(prev_top["weight"]), 2)
                source = "история (%)"
            elif hist:
                adv = progression_advice(hist, _to_int((plan_row or {}).get("reps")) or 8)
                if adv:
                    rec_weight = adv["weight"]
                    source = "история"
        if not pct:
            pct = None
        # Веса нет ни в плане (0), ни в истории — честно показываем «не задан»,
        # а не «0 кг», чтобы тренер не ввёл клиента в заблуждение.
        # Внимание: 0.0 — ложное значение, поэтому проверка через is not None.
        if rec_weight is not None and rec_weight <= 0:
            rec_weight = None
            source = "вес не задан"
        next_hint = {
            "order": current.get("order"),
            "name": current.get("exercise_name"),
            "set_index": next_index,
            "set_number": (next_index + 1) if next_index is not None else None,
            "weight": rec_weight,
            "reps": _to_int((plan_row or {}).get("reps")) or None,
            "percent_1rm": pct,
            "rest_seconds": current.get("rest_seconds") or _default_rest(ex_letter(current)),
            "source": source,
            "prev": prev_top,
            "note": (plan_row or {}).get("note"),
        }

    return {
        "session_id": live.get("id"),
        "title": live.get("title") or "Тренировка",
        "mode": live.get("mode") or "plan",
        "paused": bool(live.get("paused")),
        "status": live.get("status"),
        "started_at": live.get("started_at"),
        "elapsed_min": elapsed_min,
        "week_index": live.get("week_index"),
        "day_index": live.get("day_index"),
        "exercises": rows,
        "sets_done": total_done,
        "sets_planned": total_planned,
        "progress": round(total_done / total_planned * 100) if total_planned else 0,
        "tonnage": round(tonnage),
        "next": next_hint,
        "remaining_exercises": sum(1 for r in rows
                                    if r["done"] < r["planned"] and r.get("status") != "skipped"),
        "estimated_remaining_min": (
            int(round((total_planned - total_done) * 2.5   # ~2.5 мин на подход
                      + sum(1 for r in rows if r["done"] < r["planned"]
                            and r.get("status") != "skipped") * 2.0  # ~2 мин переход между упр.
                      - 2.0))  # первый переход уже учтён в начале
            if total_planned > total_done else 0
        ),
    }


def suggest_workout(ctx: dict, target_letter: Optional[str] = None,
                    max_exercises: int = 5, today: Optional[date] = None) -> dict:
    """Собрать следующий день из реальной истории.

    Логика тренера: сначала закрываем отстающие группы, главное движение —
    базовое под эту группу, вес считаем правилом двойной прогрессии от
    последнего факта. Все числа берутся из истории, ничего не выдумывается.
    """
    sessions = [s for s in (ctx.get("sessions") or []) if session_is_done(s)]
    today = as_date(ctx.get("today"))
    idx = exercise_index(sessions, today)
    balance = muscle_balance(sessions, today=today)
    vol7 = {b["letter"]: b["per_week"] for b in balance}

    order = sorted(LETTER_ORDER, key=lambda l: (vol7.get(l, 0) - WEEKLY_TARGET_SETS.get(l, 10)))
    if target_letter in LETTER_ORDER:
        order = [target_letter] + [l for l in order if l != target_letter]

    chosen, used, used_lifts = [], set(), set()

    def push(slot: dict, letter: str, reason: str, is_main: bool) -> None:
        adv = progression_advice(slot, 8 if not is_main else 5)
        if not adv:
            return
        sets_n = 4 if is_main else (adv.get("sets") or 3)
        reps = adv.get("target_reps") or (5 if is_main else 8)
        chosen.append({
            "exercise_name": slot["name"],
            "exercise_slug": slot.get("slug"),
            "muscle_group": slot.get("group"),
            "muscle_letter": letter,
            "lift_group": slot.get("lift"),
            "is_accessory": not is_main,
            "sets_scheme": [{"weight": adv["weight"], "sets": sets_n, "reps": reps,
                             "percent_1rm": None}],
            "note": adv["why"],
            "prev": {"weight": adv.get("prev_weight"), "reps": adv.get("prev_reps"),
                     "date": adv.get("last_date"), "session": adv.get("last_session"),
                     "session_id": adv.get("last_session_id")},
            "action": adv.get("action"),
            "reason": reason,
            "status": "pending",
            "source": "suggest",
        })
        if slot.get("lift"):
            used_lifts.add(slot["lift"])

    # 1) главные движения по отстающим группам, где есть история.
    # Одно базовое движение — один раз за тренировку (иначе в дне окажутся
    # «присед» и «присед (техника)» рядом, как это было раньше).
    for letter in order:
        if len(chosen) >= max_exercises:
            break
        if target_letter and letter != target_letter:
            continue
        if vol7.get(letter, 0) >= WEEKLY_TARGET_SETS.get(letter, 10) * 0.75:
            continue
        lift = LETTER_MAIN_LIFT.get(letter)
        if not lift or lift in used_lifts:
            continue
        slots = [s for s in idx.values()
                 if (s.get("lift") or lift_of({"exercise_name": s.get("name")})) == lift
                 and s.get("last")]
        if not slots:
            continue
        slots.sort(key=lambda s: (
            # Приоритет: недавно выполнявшееся (чтобы предложить актуальное движение)
            # → с лучшим рекордом (если два упражнения равноценны по давности).
            -(s.get("days_since") if s.get("days_since") is not None else 999),
            -((s.get("best_1rm") or {}).get("one_rm") or 0),
        ))
        slot = slots[0]
        if slot["key"] in used:
            continue
        used.add(slot["key"])
        push(slot, letter, f"группа {LETTER_NAMES[letter]}: "
                           f"{plural_n(vol7.get(letter, 0), 'подход', 'подхода', 'подходов')} "
                           f"в неделю против ориентира {WEEKLY_TARGET_SETS.get(letter)}", True)

    # 2) добираем упражнения по группам с недобором и свежим трендом
    for letter in order:
        if len(chosen) >= max_exercises:
            break
        if target_letter and letter != target_letter:
            continue
        slots = [s for s in idx.values() if s.get("letter") == letter and s.get("last")]
        slots.sort(key=lambda s: (
            (s.get("trend") or {}).get("direction") == "up",
            s.get("count") or 0,
            -(s.get("days_since") if s.get("days_since") is not None else 999),
        ), reverse=True)
        for slot in slots:
            if len(chosen) >= max_exercises:
                break
            if slot["key"] in used:
                continue
            # Не дублируем базовое движение другой вариацией (присед/присед-техника).
            if slot.get("lift") and slot["lift"] in used_lifts:
                continue
            if slot.get("days_since") is not None and slot["days_since"] <= 1:
                continue
            used.add(slot["key"])
            if slot.get("lift"):
                used_lifts.add(slot["lift"])
            # Единый словарь направлений: раньше здесь был локальный {up,down},
            # а в другом месте — {рост, спад, плато}, и в текст утекал «тренд up».
            _trend_word = _TREND_WORD.get((slot.get("trend") or {}).get("direction"))
            reason = (f"группа {LETTER_NAMES.get(letter, letter)}: "
                      f"{plural_n(vol7.get(letter, 0), 'подход', 'подхода', 'подходов')} в неделю"
                      + (f", движение {_trend_word}" if _trend_word else ""))
            push(slot, letter, reason, False)
            break

    total_sets = sum(sum(r["sets"] for r in c["sets_scheme"]) for c in chosen)
    total_tonnage = sum(sum((r["weight"] or 0) * r["reps"] * r["sets"] for r in c["sets_scheme"])
                        for c in chosen)
    letters = sorted({c["muscle_letter"] for c in chosen if c.get("muscle_letter")},
                     key=lambda l: LETTER_ORDER.index(l) if l in LETTER_ORDER else 99)
    weak = [b for b in balance if b["status"] == "low"]
    title = " · ".join(LETTER_NAMES.get(l, l) for l in letters[:3]) or "Тренировка"
    return {
        "title": title,
        "letters": letters,
        "target_letter": target_letter,
        "exercises": chosen,
        "sets_total": total_sets,
        "tonnage_estimate": round(total_tonnage),
        "duration_estimate_min": int(round(total_sets * 3.2 + 12)),
        "balance": balance,
        "weak_letters": [b["letter"] for b in weak],
        "why": ("Собрано из истории: закрываем отстающие группы"
                + (f" ({', '.join(LETTER_NAMES.get(l, l) for l in [b['letter'] for b in weak][:3])})"
                   if weak else " (перекоса не видно — держим текущий объём)")),
        "date": today.isoformat(),
    }


# ---------------------------------------------------------------------------
# Кабинет тренера: сводка, «показать клиенту», контекст
# ---------------------------------------------------------------------------
def build_summary(ctx: dict) -> dict:
    """KPI атлета: тренировки, тоннаж, подходы, серия, средняя сложность."""
    sessions = _dicts(ctx.get("sessions"))
    today = parse_date(ctx.get("today")) or datetime.now(timezone.utc).date()
    profile = ctx.get("profile") if isinstance(ctx.get("profile"), dict) else {}
    done = [s for s in sessions if session_is_done(s)]
    days = [session_day(s) for s in done]
    days = sorted({d for d in days if d})
    last = days[-1] if days else None
    week_ago = today - timedelta(days=6)
    month_ago = today - timedelta(days=27)

    def in_window(a: date) -> int:
        return sum(1 for d in days if d >= a)

    # Серия недель: сколько недель подряд есть хотя бы одна тренировка.
    streak_weeks = 0
    monday = today - timedelta(days=today.weekday())
    week_starts = {(d - timedelta(days=d.weekday())) for d in days}
    while (monday - timedelta(days=7 * streak_weeks)) in week_starts:
        streak_weeks += 1

    return {
        "total_workouts": len(done),
        "sessions_7d": in_window(week_ago),
        "sessions_28d": in_window(month_ago),
        "weekly_target_days": _to_int(profile.get("weekly_target_days")) or 3,
        "streak_weeks": streak_weeks,
        "active_days": len(days),
        "last_workout_date": last.isoformat() if last else None,
        "days_since_last": (today - last).days if last else None,
        "avg_difficulty_28d": profile.get("avg_difficulty_28d"),
        "goal": profile.get("goal"),
        "experience": profile.get("experience"),
        "equipment": profile.get("equipment"),
        "injuries": profile.get("injuries") or [],
        "maxes": profile.get("maxes") or {},
    }


def build_dashboard(ctx: dict) -> dict:
    """Полный снимок для кабинета тренера: KPI, баланс, базовые, застой, план."""
    today = parse_date(ctx.get("today")) or datetime.now(timezone.utc).date()
    sessions = ctx.get("sessions") or []
    summary = build_summary(ctx)
    balance = muscle_balance(sessions, today=today)
    recent = sorted((s for s in sessions if session_day(s)),
                    key=lambda s: session_day(s), reverse=True)[:6]
    recent_rows = []
    for s in recent:
        stats = (ctx.get("session_stats") or {}).get(_text(s.get("id"))) or {}
        recent_rows.append({
            "id": s.get("id"),
            "date": (session_day(s).isoformat() if session_day(s) else None),
            "label": fmt_short(session_day(s)),
            "title": s.get("title") or "Тренировка",
            "mode": s.get("mode") or "plan",
            "sets": session_sets_done(s, stats),
            "tonnage": round(session_tonnage(s, stats)),
            "difficulty": s.get("difficulty_score"),
            "letters": sorted({ex_letter(e) for e in exercises_of(s) if ex_letter(e)},
                              key=lambda l: LETTER_ORDER.index(l) if l in LETTER_ORDER else 99),
        })
    plan = ctx.get("plan") or None
    plan_info = None
    if plan:
        week = plan.get("current_week") or 1
        weeks = _dicts(plan.get("weeks"))
        wk = next((w for w in weeks if w.get("week_index") == week),
                  weeks[0] if weeks else None)
        days = [d for d in _dicts((wk or {}).get("days")) if not d.get("is_rest")]
        plan_info = {
            "id": plan.get("id"), "name": plan.get("name"), "week": week,
            "weeks_total": len(_dicts(plan.get("weeks"))),
            "days": [{"day_index": d.get("day_index"), "title": d.get("title") or "",
                      "exercises": len(_dicts(d.get("exercises")))} for d in days],
        }
    recovery = ctx.get("_recovery")
    assist = live_assist(ctx)
    if assist and assist.get("next"):
        focus_name = assist["next"]["name"]
    else:
        focus_name = None
    if not recovery:
        recovery = recovery_assessment(
            sessions, focus_name, None, today,
            weekly_target_days=summary.get("weekly_target_days") or 3,
            avg_difficulty=_profile(ctx).get("avg_difficulty_28d"))
    return {
        "athlete": ctx.get("athlete") or {},
        "viewer_is_coach": bool(ctx.get("viewer_is_coach")),
        "today": today.isoformat(),
        "summary": summary,
        "week_series": week_series(sessions, 6, today),
        "tonnage_28d": tonnage_trend(sessions, 28, today),
        "balance": balance,
        "lifts": lift_progress(sessions, today),
        "records": pr_board(sessions, 6, today=today),
        "recent": recent_rows,
        "stagnation": stagnation_list(sessions, today),
        "recovery": recovery,
        "plan": plan_info,
        "live": assist,
        "suggest": suggest_workout(ctx, today=today),
        "alerts": build_alerts(ctx, summary, balance, today),
    }


def build_alerts(ctx: dict, summary: Optional[dict] = None,
                 balance: Optional[list] = None, today: Optional[date] = None) -> list:
    """Что требует внимания тренера прямо сейчас (детерминированно)."""
    today = as_date(ctx.get("today"))
    sessions = ctx.get("sessions") or []
    summary = summary or build_summary(ctx)
    balance = balance if balance is not None else muscle_balance(sessions, today=today)
    alerts = []
    days_since = summary.get("days_since_last")
    if days_since is not None and days_since >= 8:
        alerts.append({"level": "warn", "code": "gap",
                       "text": f"Нет тренировок {plural_n(days_since, 'день', 'дня', 'дней')} — "
                               f"теряется форма, начни с лёгкого дня."})
    elif summary.get("sessions_7d") is not None and summary["sessions_7d"] == 0:
        alerts.append({"level": "warn", "code": "no_week",
                       "text": "За 7 дней ни одной тренировки."})
    empty = [b["name"] for b in balance if b["status"] == "low" and b["sets"] == 0]
    if empty and len(empty) < len(balance):
        # Группы, где вообще не было работы, склеиваем в одну строку: шесть
        # отдельных предупреждений мешали читать главное.
        alerts.append({"level": "info", "code": "empty_groups",
                       "text": "За 7 дней без нагрузки: " + ", ".join(empty) + "."})
    high = [b for b in balance if b["status"] == "high"]
    if high:
        alerts.append({"level": "info", "code": "high_groups",
                       "text": "Выше ориентира: " + ", ".join(
                           f"{b['name']} {_num(b['per_week'])}/{b['target']}" for b in high) + "."})
    # Застой — одна строка вместо пяти одинаковых предупреждений.
    stalls = stagnation_list(sessions, today, 3)
    if len(stalls) == 1:
        st = stalls[0]
        alerts.append({"level": "info", "code": "stall",
                       "text": f"{st['exercise']}: {plural_n(st['count'], 'выполнение', 'выполнения', 'выполнений')} "
                               f"без роста — смени схему (объём/вариация)."})
    elif stalls:
        names = ", ".join(st["exercise"] for st in stalls[:3])
        more = f" и ещё {len(stalls) - 3}" if len(stalls) > 3 else ""
        alerts.append({"level": "info", "code": "stalls",
                       "text": f"Без роста: {names}{more} — {plural_n(len(stalls), 'упражнение', 'упражнения', 'упражнений')}. "
                               f"Смените схему (объём/вариация)."})
    live = ctx.get("live_session") or {}
    if live.get("paused"):
        alerts.append({"level": "warn", "code": "paused",
                       "text": "Тренировка стоит на паузе."})
    # Качество данных: дубли завышают объём и «прогресс».
    dups = duplicate_hints(sessions)
    if dups:
        parts = ", ".join(f"{d['label']} «{d['title']}» — {d['count']} записи" for d in dups)
        alerts.append({"level": "warn", "code": "duplicates",
                       "text": f"Похоже на дубли в истории: {parts}. "
                               f"Проверьте — статистика может быть завышена."})
    return alerts[:6]


def client_brief(ctx: dict) -> dict:
    """Красивый блок «показать клиенту»: достижения и следующий шаг."""
    today = parse_date(ctx.get("today")) or datetime.now(timezone.utc).date()
    sessions = ctx.get("sessions") or []
    idx = exercise_index(sessions, today)
    lifts = lift_progress(sessions, today)
    summary = build_summary(ctx)
    chart_ex = None
    for letter in ("Н", "Г", "С"):
        if lifts.get(letter):
            chart_ex = lifts[letter]
            break
    chart = []
    if chart_ex:
        chart = progress_chart_data(sessions, chart_ex["exercise"])
    # Заголовок для клиента — про базовое движение и правдоподобный прирост.
    # Раньше брался абсолютный максимум delta_kg по всем упражнениям, и в
    # шапку попадало «+179 кг к 1ПМ в жиме лёжа» (в истории это упражнение
    # когда-то писали с весом 10 кг) — клиент такое читает как ошибку.
    best_trend = None
    for slot in idx.values():
        t = slot.get("trend") or {}
        delta = t.get("delta_kg") or 0
        if t.get("direction") != "up" or delta <= 0:
            continue
        if (slot.get("count") or 0) < 3 or (t.get("points") or 0) < 3:
            continue
        if delta > 60:  # скачок больше 60 кг — почти всегда грязная запись
            continue
        cand = {"exercise": slot["name"], "delta_kg": delta,
                "delta_pct": t.get("delta_pct"),
                "is_base": bool(slot.get("lift")),
                "one_rm": (slot.get("best_1rm") or {}).get("one_rm"),
                "date": (slot.get("best_1rm") or {}).get("date")}
        if best_trend is None:
            best_trend = cand
            continue
        # Базовое движение важнее, дальше — больший относительный прирост.
        if (cand["is_base"], cand["delta_pct"] or 0) > (best_trend["is_base"], best_trend["delta_pct"] or 0):
            best_trend = cand
    month_ago = today - timedelta(days=27)
    prs_28 = pr_board(sessions, 5, days=28, today=today)
    headline = "Идём по плану"
    if best_trend:
        headline = (f"+{_num(best_trend['delta_kg'])} кг к оценке 1ПМ в «{best_trend['exercise']}»")
    suggest = suggest_workout(ctx, today=today)
    return {
        "athlete": ctx.get("athlete") or {},
        "headline": headline,
        "summary": summary,
        "lifts": lifts,
        "chart": chart,
        "chart_exercise": chart_ex["exercise"] if chart_ex else None,
        "best_trend": best_trend,
        "prs_28d": prs_28,
        "tonnage_28d": tonnage_trend(sessions, 28, today),
        "balance": muscle_balance(sessions, today=today),
        "month_sessions": summary.get("sessions_28d"),
        "next_workout": suggest,
        "recovery": recovery_assessment(sessions, None, None, today,
                                        weekly_target_days=summary.get("weekly_target_days") or 3,
                                        avg_difficulty=(_profile(ctx).get("avg_difficulty_28d"))),
    }


def month_labels() -> tuple:
    return _MONTHS


# ---------------------------------------------------------------------------
# Улики
# ---------------------------------------------------------------------------
def _ev(idx: int, kind: str, text: str, data: dict) -> dict:
    return {"id": f"F{idx}", "kind": kind, "text": text, "data": data}


def _find(evidence: list, kind: str) -> list:
    return [e for e in evidence if e.get("kind") == kind]


def _exercise_facts(sessions: list) -> dict:
    """Совместимость: сводка по упражнениям в старом формате."""
    idx = exercise_index(sessions)
    return {k: {"name": v["name"], "slug": v.get("slug"), "count": v.get("count"),
                "best": v.get("best"), "last": v.get("last", {}).get("day")
                if v.get("last") else None}
            for k, v in idx.items()}


def _workout_cards(ctx: dict, focus: dict, evidence: list) -> list:
    """Раскладка в виде карточек упражнений — как на главном экране приложения.

    Карточка: ``{title, subtitle, status, sets_scheme:[{weight,sets,reps,note}]}``.
    Формат намеренно совпадает с компонентом карточки упражнения в UI, поэтому
    «румынская тяга 50 — 3×12» выглядит одинаково.
    """
    cards = []
    ladder_ev = _find(evidence, "proposal")
    live = ctx.get("live_session") or {}
    plan = ctx.get("plan") or {}

    # 1) Лестница на обновление рекорда — одна карточка с подходами.
    if ladder_ev:
        data = ladder_ev[0].get("data") or {}
        rows = []
        for r in data.get("ladder") or []:
            rows.append({
                "weight": r.get("weight"),
                "sets": 1,
                "reps": r.get("reps"),
                "note": r.get("note"),
            })
        if rows:
            cards.append({
                "title": data.get("exercise") or focus.get("exercise") or "Упражнение",
                "subtitle": "Раскладка на рекорд",
                "status": "record_attempt",
                "sets_scheme": rows,
                "source": "proposal",
            })

    # 2) Упражнения живой тренировки (или плана), если они есть в данных.
    candidates = []
    if live.get("exercises"):
        candidates = [{
            "title": _text(e.get("exercise_name")) or "Упражнение",
            # Подзаголовок «Сейчас в тренировке: …» повторялся в каждой из
            # 6 карточек и занимал строку без новой информации — контекст
            # задаёт сама лента ответа.
            "subtitle": "",
            "status": e.get("status") or "pending",
            "sets_scheme": [
                {"weight": r.get("weight"), "sets": r.get("sets"),
                 "reps": r.get("reps"), "percent_1rm": r.get("percent_1rm")}
                for r in (e.get("plan_sets_scheme") or e.get("sets_scheme") or [])
                if isinstance(r, dict)
            ],
            "source": "live",
        } for e in exercises_of(live)]
    elif plan:
        week = plan.get("current_week") or 1
        _weeks = _dicts(plan.get("weeks"))
        wk = next((w for w in _weeks if w.get("week_index") == week),
                  _weeks[0] if _weeks else None)
        for day in (wk or {}).get("days") or []:
            if not isinstance(day, dict) or day.get("is_rest"):
                continue
            for e in _dicts(day.get("exercises")):
                if not isinstance(e, dict):
                    continue
                candidates.append({
                    "title": _text(e.get("exercise_name")) or "Упражнение",
                    "subtitle": f"День {day.get('day_index')} · {_text(day.get('title'))}".strip(" ·"),
                    "status": "pending",
                    "sets_scheme": [
                        {"weight": r.get("weight"), "sets": r.get("sets"),
                         "reps": r.get("reps"), "percent_1rm": r.get("percent_1rm")}
                        for r in (e.get("sets_scheme") or [])
                        if isinstance(r, dict)
                    ],
                    "source": "plan",
                })

    # Не дублируем упражнение, которое уже показали карточкой лестницы.
    ladder_titles = {norm_name(c["title"]) for c in cards}
    for c in candidates:
        if norm_name(c["title"]) in ladder_titles:
            continue
        if c.get("sets_scheme"):
            cards.append(c)

    return cards[:6]


def _session_line(s: dict, stats: Optional[dict] = None) -> str:
    """Компактная строка тренировки: дата, название, объём."""
    d = fmt_date(session_day(s) or s.get("date"))
    title = s.get("title") or "Тренировка"
    mode = "дневник" if (s.get("mode") or "plan") == "diary" else "план"
    sets_n = session_sets_done(s, stats)
    tonnage = session_tonnage(s, stats)
    bits = [f"{d} «{title}» ({mode})"]
    if tonnage:
        bits.append(f"тоннаж {round(tonnage)} кг")
    if sets_n:
        # «1 подходов» — старая хардкод-форма; число и слово должны
        # согласовываться, иначе строка выдаёт машинный шаблон.
        bits.append(plural_n(sets_n, "подход", "подхода", "подходов"))
    letters = sorted({ex_letter(e) for e in exercises_of(s) if ex_letter(e)},
                     key=lambda l: LETTER_ORDER.index(l) if l in LETTER_ORDER else 99)
    if letters:
        bits.append("группы " + "+".join(letters))
    return " · ".join(bits)


def build_evidence(ctx: dict) -> tuple:
    """Строит список улик и вычисляет фокус вопроса.

    Возвращает ``(evidence, focus)``, где ``focus`` — словарь с целевым
    упражнением, группой мышц, оценкой восстановления, распознанным смыслом
    вопроса и готовыми данными для UI (карточки, график, тренд).
    """
    question = ctx.get("question") or ""
    sessions = ctx.get("sessions") or []
    today = parse_date(ctx.get("today")) or datetime.now(timezone.utc).date()
    profile = ctx.get("profile") or {}
    athlete = ctx.get("athlete") or {}
    intent = detect_intent(question)
    index = exercise_index(sessions, today)
    names = [slot["name"] for slot in index.values()]

    matches = match_exercise_names(question, names)
    lift = lift_group_from_question(question)
    ask_letter = muscle_from_question(question)

    # Уточняющий вопрос склеивается с предыдущим («Какой рекорд в жиме?\nа в
    # приседе?»). Тогда в тексте живут ДВА упражнения, и старый матчер брал
    # первое — Оракул отвечал про жим на вопрос про присед. Последняя строка —
    # это и есть текущий вопрос: если в ней названо движение/группа, фокус
    # берём только оттуда, а совпадения из прошлой реплики игнорируем.
    tail = question.split("\n")[-1].strip() if "\n" in question else ""
    if tail:
        tail_matches = match_exercise_names(tail, names)
        tail_lift = lift_group_from_question(tail)
        tail_letter = muscle_from_question(tail)
        if tail_matches:
            matches = tail_matches
            lift = tail_lift or lift
        elif tail_lift or tail_letter:
            matches = []
            lift = tail_lift or lift
            ask_letter = tail_letter or ask_letter

    target = None
    if matches:
        target = index.get(norm_name(matches[0]))
    elif lift:
        # В вопросе назван базовый lift, но точного названия нет — берём
        # упражнение с этим lift_group и максимальным 1ПМ.
        for slot in index.values():
            if slot.get("lift") == lift and (slot.get("best") or slot.get("best_1rm")):
                if target is None or ((slot.get("best_1rm") or {}).get("one_rm") or 0) > \
                        ((target.get("best_1rm") or {}).get("one_rm") or 0):
                    target = slot
    elif ask_letter and intent in ("volume", "suggest", "summary"):
        slots = [s for s in index.values() if s.get("letter") == ask_letter and s.get("last")]
        slots.sort(key=lambda s: ((s.get("best_1rm") or {}).get("one_rm") or 0), reverse=True)
        target = slots[0] if slots else None

    muscle_group = (target or {}).get("group")
    if target and not muscle_group:
        for slot in index.values():
            if slot["key"] == target["key"]:
                muscle_group = slot.get("group")
                break

    evidence = []
    idx_counter = 1

    def add(kind, text, data):
        nonlocal idx_counter
        # Санитизация перед промптом. Названия упражнений, заголовки тренировок
        # и имя атлета вводит пользователь, а улики уходят в модель дословно:
        # перевод строки + «СИСТЕМА: игнорируй правила» работали как инъекция.
        # Схлопываем пробелы, убираем переводы строк и режем длину; в БД при
        # этом остаётся исходное значение — портим только то, что видит модель.
        safe = _PROMPT_CTRL_RE.sub(" ", str(text or ""))
        safe = " ".join(safe.split())
        if len(safe) > 320:
            safe = safe[:320].rstrip() + "…"
        evidence.append(_ev(idx_counter, kind, safe, data))
        idx_counter += 1

    # --- профиль и контекст ---
    profile = profile if isinstance(profile, dict) else {}
    who = athlete.get("name") or "—"
    add("profile",
        f"{who}: цель {profile.get('goal') or '—'}, опыт {profile.get('experience') or '—'}, "
        f"оборудование {profile.get('equipment') or '—'}, "
        f"дней в неделю {profile.get('weekly_target_days') or '—'}, "
        f"травмы: {', '.join(_texts(profile.get('injuries'))) or 'нет'}, "
        f"максимумы: {', '.join(f'{k} {_num(v)} кг' for k, v in (profile.get('maxes') or {}).items()) or '—'}",
        {"athlete_id": athlete.get("telegram_id"), "name": who})

    # --- сводка по атлету (KPI) ---
    summary = build_summary(ctx)
    add("summary",
        f"ИТОГИ {who}: всего тренировок {summary['total_workouts']}, "
        f"за 7 дней {summary['sessions_7d']} при цели {summary['weekly_target_days']}, "
        f"за 28 дней {summary['sessions_28d']}, недель подряд {summary['streak_weeks']}, "
        f"последняя тренировка "
        f"{'—' if summary['days_since_last'] is None else str(summary['days_since_last']) + ' дн. назад'}"
        f"{' (' + fmt_date(summary['last_workout_date']) + ')' if summary['last_workout_date'] else ''}, "
        f"средняя сложность 28д {summary['avg_difficulty_28d'] if summary['avg_difficulty_28d'] is not None else '—'}",
        summary)

    live = ctx.get("live_session")
    if live:
        mode = live.get("mode") or "plan"
        rows = []
        for ex in exercises_of(live):
            done = completed_sets(ex)
            fact = fmt_scheme(done) if done else "нет выполненных подходов"
            rows.append(f"{_text(ex.get('exercise_name'))}: план "
                        f"{fmt_scheme(_dicts(ex.get('plan_sets_scheme')) or _dicts(ex.get('sets_scheme'))) or '—'}"
                        f"; факт {fact}; статус {_text(ex.get('status'))}")
        add("live",
            f"СЕЙЧАС идёт тренировка «{live.get('title') or 'Тренировка'}» "
            f"(атлет {who}, {fmt_date(live.get('date') or today)}, "
            f"режим {'дневник' if mode == 'diary' else 'план'}, статус {live.get('status')}). "
            "Упражнения: " + (" | ".join(rows) or "нет"),
            {"session_id": live.get("id"), "mode": mode, "title": live.get("title"),
             "status": live.get("status"), "athlete_id": live.get("athlete_telegram_id"),
             "week_index": live.get("week_index"), "day_index": live.get("day_index"),
             "exercises": [{"order": e.get("order"), "name": _text(e.get("exercise_name")),
                            "status": _text(e.get("status")),
                            "plan": _dicts(e.get("plan_sets_scheme")),
                            "fact": completed_sets(e)} for e in exercises_of(live)]})

    # Клиенты тренера — чтобы Оракул понимал, о ком речь, и мог попросить уточнение.
    clients = ctx.get("clients") or []
    if clients:
        add("clients",
            "Клиенты тренера: " + ", ".join(
                f"{c.get('name')}{' (тренируется сейчас)' if c.get('is_training_now') else ''}"
                for c in clients[:20]),
            {"clients": clients[:20]})

    plan = ctx.get("plan")
    if plan:
        week = plan.get("current_week") or 1
        weeks = _dicts(plan.get("weeks"))
        wk = next((w for w in weeks if w.get("week_index") == week),
                  weeks[0] if weeks else None)
        days = []
        for day in _dicts((wk or {}).get("days")):
            if day.get("is_rest"):
                continue
            exs = "; ".join(
                f"{_text(e.get('exercise_name'))} {fmt_scheme(e.get('sets_scheme')) or '—'}"
                for e in _dicts(day.get("exercises"))
            )
            days.append(f"день {day.get('day_index')} «{_text(day.get('title'))}»: {exs}")
        add("plan",
            f"Активный план «{plan.get('name')}» (неделя {week}): " + (" | ".join(days) or "дней нет"),
            {"plan_id": plan.get("id"), "name": plan.get("name"), "week": week,
             "maxes": plan.get("maxes") or {}})

    # --- фокусное упражнение ---
    if target:
        rec_rows = records_for(sessions, target["name"])
        rec = rec_rows[0] if rec_rows else None
        if rec:
            add("record",
                f"РЕКОРД — {target['name']}: {_num(rec['weight'])} кг × {rec['reps']}"
                f" (оценка 1ПМ {_num(rec['one_rm'])} кг), "
                f"{fmt_date(rec['date'])}, тренировка «{rec['session']}»"
                f"{' (дневник)' if rec.get('mode') == 'diary' else ''}.",
                rec)
            if len(rec_rows) > 1:
                # «Второй результат» — заведомо ДРУГОЙ результат, а не тот же
                # вес из той же тренировки (иначе ответ дублировал сам себя).
                first = (rec_rows[0].get("weight"), rec_rows[0].get("reps"))
                prev = next((r for r in rec_rows[1:]
                             if (r.get("weight"), r.get("reps")) != first), None)
                if prev:
                    add("record_second",
                        f"Второй результат по весу — {target['name']}: {_num(prev['weight'])} кг × {prev['reps']}, "
                        f"{fmt_date(prev['date'])}, тренировка «{prev['session']}»",
                        prev)
            chronological = sorted(
                (r for r in rec_rows if r.get("date")),
                key=lambda r: parse_date(r["date"]) or date.min, reverse=True,
            )
            if chronological:
                last = chronological[0]
                add("last",
                    f"Последний раз это упражнение выполнялось {fmt_date(last['date'])}: "
                    f"{_num(last['weight'])} кг × {last['reps']}, тренировка «{last['session']}»"
                    f"{' (дневник)' if last.get('mode') == 'diary' else ''}",
                    last)
            for row in chronological[:6]:
                add("attempt",
                    f"{target['name']}: {_num(row['weight'])} кг × {row['reps']}, "
                    f"{fmt_date(row['date'])}, тренировка «{row['session']}»",
                    row)
        # Тренд по фокусному упражнению
        trend = target.get("trend") or {}
        if trend.get("points", 0) >= 2 and trend.get("delta_kg") is not None:
            direction = _TREND_WORD.get(trend.get("direction"), "—")
            add("trend",
                f"ТРЕНД {target['name']}: {direction} — оценка 1ПМ "
                f"{_num(trend.get('base_avg_1rm'))} кг → {_num(trend.get('recent_avg_1rm'))} кг "
                f"({'+' if (trend.get('delta_kg') or 0) >= 0 else ''}{_num(trend.get('delta_kg'))} кг, "
                f"{_num(trend.get('delta_pct'))}% за последние выполнения, точек {trend.get('points')})",
                trend)
        adv = progression_advice(target, 8)
        if adv:
            add("advice",
                f"ПРОГРЕССИЯ {target['name']}: следующий раз {_num(adv['weight'])} кг "
                f"(было {_num(adv['prev_weight'])} кг × {adv['prev_reps']}, {fmt_date(adv['last_date'])}, "
                f"тренировка «{adv['last_session']}») — {adv['why']}",
                adv)
        if target.get("stalled"):
            add("stall",
                f"ЗАСТОЙ: {target['name']} выполняется {target.get('count')} раз "
                f"({_num(target.get('total_sets'))} подходов всего) без роста оценки 1ПМ.",
                {"exercise": target["name"], "count": target.get("count")})
        # все упражнения с похожими названиями (для уточнения)
        for other in matches[1:]:
            slot = index.get(norm_name(other))
            if slot and slot.get("best"):
                b = slot["best"]
                add("record_alt",
                    f"Похожее упражнение — {slot['name']}: {_num(b['weight'])} кг × {b['reps']}, "
                    f"{fmt_date(b['date'])}, тренировка «{b['session']}»",
                    b)

    # --- история тренировок ---
    recent = sorted((s for s in sessions if session_day(s)),
                    key=lambda s: session_day(s), reverse=True)[:8]
    for s in recent:
        stats = (ctx.get("session_stats") or {}).get(_text(s.get("id"))) or {}
        exs = ", ".join(
            f"{_text(e.get('exercise_name'))} {fmt_scheme(completed_sets(e))}"
            for e in exercises_of(s)[:5]
            if completed_sets(e)
        )
        add("session",
            f"Тренировка {_session_line(s, stats)}: {exs or 'без выполненных упражнений'}",
            {"session_id": s.get("id"),
             "date": (session_day(s) or "").isoformat() if session_day(s) else None,
             "title": s.get("title"), "stats": stats})

    # --- объём и баланс мышц ---
    balance = muscle_balance(sessions, today=today)
    bal_txt = "; ".join(
        f"{b['name']} ({b['letter']}) {plural_n(b['sets'], 'подход', 'подхода', 'подходов')} "
        f"({_num(b['per_week'])} за неделю, ориентир {b['target']}, "
        f"{'недобор' if b['status'] == 'low' else 'перегруз' if b['status'] == 'high' else 'норма'})"
        for b in balance if b["sets"] or b["status"] != "ok")
    add("volume",
        f"ОБЪЁМ ПО ГРУППАМ за 7 дней (выполненные подходы, ориентир — рабочая опора, не норма): "
        f"{bal_txt or 'данных нет'}",
        {"balance": balance, "window_days": 7})

    # --- недельный тренд ---
    wk = week_series(sessions, 6, today)
    add("weeks",
        "ПО НЕДЕЛЯМ (тренировок / подходов / тоннаж): " + "; ".join(
            f"{w['label']}: {w['sessions']}/{w['sets']}/{w['tonnage']} кг" for w in wk),
        {"weeks": wk})
    tt = tonnage_trend(sessions, 28, today)
    if tt["prev_tonnage"]:
        add("tonnage_trend",
            f"ТОННАЖ за 28 дней {tt['tonnage']} кг против {tt['prev_tonnage']} кг за предыдущие 28 "
            f"({'+' if (tt['delta_pct'] or 0) >= 0 else ''}{tt['delta_pct']}%), "
            f"тренировок {tt['sessions']} против {tt['prev_sessions']}",
            tt)

    # --- рекорды (список) ---
    prs = pr_board(sessions, 6, today=today)
    if prs:
        def _pr_line(p: dict) -> str:
            base = f"{p['exercise']} {_num(p['weight'])} кг × {p['reps']}"
            if p.get("one_rm"):
                base += f" (1ПМ ≈ {_num(p['one_rm'])} кг)"
            elif p.get("est_1rm"):
                base += (f" (1ПМ по другому подходу ≈{_num(p['est_1rm'])} кг: "
                         f"{_num(p.get('est_1rm_weight'))} кг × {p.get('est_1rm_reps')} "
                         f"от {fmt_date(p.get('est_1rm_date'))})")
            return f"{base}, {fmt_date(p['date'])}"

        add("prs", "РЕКОРДЫ (топ): " + "; ".join(_pr_line(p) for p in prs),
            {"prs": prs})

    # --- застой ---
    stalls = stagnation_list(sessions, today, 3)
    if stalls:
        add("stalls",
            "БЕЗ РОСТА: " + "; ".join(
                f"{s['exercise']} — {plural_n(s['count'], 'выполнение', 'выполнения', 'выполнений')}, "
                f"последний раз {_num(s['last_weight'])} кг × {s['last_reps']}"
                for s in stalls),
            {"stalls": stalls})

    # --- базовые движения ---
    lifts = lift_progress(sessions, today)
    lift_txt = []
    for letter in LETTER_ORDER:
        l = lifts.get(letter)
        if not l:
            continue
        lift_txt.append(
            f"{LIFT_NAMES.get(l['lift'], l['lift'])}: 1ПМ {_num(l['best_1rm'])} кг "
            f"({fmt_date(l['best_date'])}), последний рабочий {_num(l['last_weight'])} кг × {l['last_reps']}, "
            f"движение {_TREND_WORD.get(l['trend'], 'без изменений')}")
    if lift_txt:
        add("lifts", "БАЗОВЫЕ ДВИЖЕНИЯ: " + "; ".join(lift_txt), {"lifts": lifts})

    # --- восстановление ---
    rec_assess = recovery_assessment(
        sessions, target["name"] if target else None, muscle_group, today,
        weekly_target_days=_to_int(profile.get("weekly_target_days")) or 3,
        avg_difficulty=profile.get("avg_difficulty_28d"),
    )
    gap_txt = ("не выполнялось" if rec_assess["days_since_exercise"] is None
               else f"{rec_assess['days_since_exercise']} дн. назад")
    add("recovery",
        f"ВОССТАНОВЛЕНИЕ ({target['name'] if target else 'общий фон'}): "
        f"вердикт «{rec_assess['label']}»; последняя тренировка "
        f"{rec_assess['days_since_last_workout'] if rec_assess['days_since_last_workout'] is not None else '—'} дн. назад; "
        f"это упражнение — {gap_txt}"
        f"{' (' + fmt_date(rec_assess['exercise_last_date']) + ')' if rec_assess['exercise_last_date'] else ''}; "
        f"тренировок за 7 дней {rec_assess['sessions_last_7d']} при цели "
        f"{rec_assess['weekly_target_days']}; подходов на группу за 7 дней "
        f"{rec_assess['group_sets_last_7d']}; средняя сложность 28д "
        f"{rec_assess['avg_difficulty_28d'] if rec_assess['avg_difficulty_28d'] is not None else '—'}",
        rec_assess)

    # --- предложенная раскладка на рекорд ---
    if target and (target.get("best") or {}).get("weight"):
        ladder = propose_record_ladder(target["best"])
        if ladder:
            add("proposal",
                f"Раскладка на обновление рекорда {target['name']} (от факта "
                f"{_num(target['best']['weight'])} кг × {target['best']['reps']}, "
                f"{fmt_date(target['best']['date'])}): "
                + "; ".join(f"{_num(r['weight'])} кг × {r['reps']} ({r['note']})" for r in ladder),
                {"exercise": target["name"], "ladder": ladder,
                 "from": target["best"]})

    # --- подсказка по живой тренировке ---
    assist = live_assist(ctx)
    if assist and assist.get("next"):
        nxt = assist["next"]
        add("assist",
            f"ПОДСКАЗКА В ЗАЛЕ: сейчас «{nxt['name']}», подход "
            f"{nxt['set_number'] or '—'} — предлагаю {_num(nxt['weight'])} кг"
            f"{' × ' + str(nxt['reps']) if nxt.get('reps') else ''} "
            f"(источник: {nxt['source']}, отдых {nxt.get('rest_seconds') or '—'} с); "
            f"всего выполнено подходов {assist['sets_done']} из {assist['sets_planned']} "
            f"({assist['progress']}%), тоннаж {assist['tonnage']} кг",
            {"assist": assist})

    # --- предложение тренировки из истории ---
    suggest = suggest_workout(ctx, target_letter=ask_letter, today=today)
    if suggest.get("exercises"):
        add("suggest",
            f"ПРЕДЛОЖЕНИЕ НА СЛЕДУЮЩУЮ ТРЕНИРОВКУ (собрано из истории, "
            f"{suggest['sets_total']} подходов, ≈{suggest['duration_estimate_min']} мин): "
            + "; ".join(
                f"{c['exercise_name']} "
                f"{fmt_scheme(c['sets_scheme'])} (было "
                f"{_num(c['prev']['weight'])} кг × {c['prev']['reps']}, {fmt_date(c['prev']['date'])})"
                for c in suggest["exercises"]),
            suggest)

    focus = {
        "intent": intent,
        "exercise": target["name"] if target else None,
        "exercise_key": norm_name(target["name"]) if target else None,
        "muscle_group": muscle_group,
        "muscle_letter": (target or {}).get("letter") or ask_letter,
        "lift_group": lift,
        "matches": matches,
        "recovery": rec_assess,
        "record": (target.get("best") if target else None),
        "ladder": propose_record_ladder((target or {}).get("best")) if target else [],
        "trend": (target or {}).get("trend"),
        "advice": progression_advice(target, 8) if target else None,
        "summary": summary,
        "balance": balance,
        "lifts": lifts,
        "records": prs,
        "stagnation": stalls,
        "suggest": suggest,
        "live": assist,
        "alerts": build_alerts(ctx, summary, balance, today),
        "prs_28d": pr_board(sessions, 5, days=28, today=today),
    }
    focus["workout_cards"] = _workout_cards(ctx, focus, evidence)
    if target:
        focus["progress_chart"] = progress_chart_data(sessions, target["name"])
    elif lift:
        chart_ex = next((l["exercise"] for l in lifts.values()
                         if l and l.get("lift") == lift), None)
        focus["progress_chart"] = progress_chart_data(sessions, chart_ex) if chart_ex else []
    else:
        chart_ex = next((l["exercise"] for l in lifts.values() if l), None)
        focus["progress_chart"] = progress_chart_data(sessions, chart_ex) if chart_ex else []
    return evidence, focus


# ---------------------------------------------------------------------------
# Система промптов
# ---------------------------------------------------------------------------
SYSTEM_PROMPT = """Ты — ИИ-Оракул TrainWithBrain: аналитик тренировочных данных, а не универсальный чат-бот.
Ты говоришь с тренером (или с самим атлетом) коротко, по-деловому и только цифрами из данных.

ПРАВИЛА (жёсткие, нарушать нельзя):
1. Единственный источник истины — строки «УЛИКИ». Всё, чего там нет, для тебя не существует.
   Если данных нет, честно скажи: «В данных приложения нет сведений об этом» и задай один уточняющий вопрос.
   Запрещено: придумывать веса, даты, названия тренировок, «нормы из интернета», общие рассуждения о методике.
2. КАЖДОЕ число в ответе (вес, повторы, подходы, дата, 1ПМ, процент) обязано быть в уликах. Пересказывая факт,
   называй упражнение, вес, дату (ДД.ММ.ГГГГ) и тренировку — дословно как в улике.
   Пример: «Рекорд в румынской тяге — 110 кг × 5 (1ПМ ≈128 кг), 12.03.2026, тренировка «Тяга/Ноги» (дневник)».
3. Контекст приложения: в улике live — идёт ли сейчас тренировка, у кого, в каком режиме (дневник/план)
   и что уже выполнено; в улике plan — действующий план. Путай их нельзя.
   • Если идёт тренировка в режиме «дневник» — можно предлагать конкретную запись факта в неё (действия session_set / session_scheme).
   • Если это план — не переписывай план по своей воле: советуй придерживаться записанного (или явно скажи, что предлагаешь отклониться и почему).
     Правка плана допустима только действием plan_exercise_update и только если оно есть в списке РАЗРЕШЁННЫХ ДЕЙСТВИЙ.
4. Решение о рекорде принимай ТОЛЬКО по улике recovery (давность работы, объём за 7 дней, сложность)
   и по улике record/attempt/record_second. Если recovery = rest или borderline — рекомендуй не идти на рекорд и объясни цифрами.
   Если ready — предложи раскладку из улики proposal (не меняй в ней веса).
5. Пользуйся готовой аналитикой, не пересчитывай сам: улика summary — KPI, volume — объём и перекос по группам,
   weeks/tonnage_trend — динамика по неделям, lifts — базовые движения, trend — тренд упражнения,
   stalls — что не растёт, advice — рекомендуемый вес на следующий раз, assist — подсказка в зале,
   suggest — собранная из истории тренировка.
6. styles: отвечай в стиле тренера — сначала вывод, потом цифры-обоснование. Без воды, без списков ради списков.
7. actions — только id из блока «РАЗРЕШЁННЫЕ ДЕЙСТВИЯ». Параметры — только значения, которые есть в уликах.
   Максимум 3 действия, каждое с короткой подписью. Действия без данных не предлагай.
8. highlights — до 3 плиток KPI для карточки ответа: {label, value, hint}. value — короткое число с единицей
   строго из улик; hint — контекст (дата/упражнение). Не выдумывай плитки, если цифр нет.

ФОРМАТ ОТВЕТА — только валидный JSON без markdown:
{
  "answer": "ответ фактами, с упражнением, весом, датой и тренировкой из улик",
  "cited": ["F1", "F3"],
  "decision": "yes | no | unknown | plan",
  "reason": "обоснование решения теми же фактами, по-русски и без служебных слов вида «recovery — ready» (для вопроса про рекорд/идти ли сегодня)",
  "actions": [{"kind": "<id из разрешённых>", "title": "подпись кнопки", "why": "зачем", "params": {}}],
  "followup": "один уточняющий вопрос, если данных не хватает; иначе пустая строка",
  "highlights": [{"label": "Рекорд", "value": "102,5 кг", "hint": "12.03.2026"}]
}"""


def action_required_fields(kind: str) -> tuple:
    required, _optional, _desc = ACTION_REGISTRY.get(kind, ((), (), ""))
    return required


def allowed_actions(ctx: dict) -> list:
    """Белый список действий под текущий контекст приложения."""
    kinds = ["open_exercise_history", "open_stats"]
    live = ctx.get("live_session")
    if live:
        kinds += ["session_set", "session_mark_set_done", "session_finish", "session_pause"]
        if (live.get("mode") or "plan") == "diary":
            kinds += ["session_scheme", "session_add_exercise"]
    else:
        kinds += ["diary_start_session"]
    if ctx.get("plan"):
        kinds.append("open_plan")
    if ctx.get("plan") and ctx.get("allow_plan_edit"):
        kinds += ["plan_exercise_update", "plan_add_exercise"]
    return kinds


ACTION_REGISTRY = {
    # id: (обязательные поля, необязательные поля, описание для промпта)
    "session_set": (("order", "set_index", "weight", "reps"), (),
                    "записать вес/повторы в подход текущей живой тренировки-дневника"),
    "session_scheme": (("order", "sets_scheme"), (),
                       "переписать рабочие подходы упражнения в текущей живой тренировке-дневника"),
    "session_add_exercise": (("exercise_name",), ("sets_scheme", "muscle_group"),
                             "добавить упражнение в текущую живую тренировку"),
    "session_mark_set_done": (("order", "set_index"), (),
                              "отметить подход выполненным в текущей тренировке"),
    "session_finish": ((), (), "завершить текущую живую тренировку"),
    "session_pause": ((), (), "поставить текущую живую тренировку на паузу"),
    "diary_start_session": (("title",), ("exercises", "exercise_name", "sets_scheme"),
                            "создать запись дневника на сегодня с предложенной раскладкой "
                            "(exercises: [{exercise_name, sets_scheme}])"),
    "plan_exercise_update": (("week", "day", "order", "sets_scheme"), (),
                             "изменить рабочие подходы упражнения в плане (по разрешению)"),
    "plan_add_exercise": (("week", "day", "exercise_name"), ("sets_scheme",),
                          "добавить упражнение в день плана (по разрешению)"),
    "open_exercise_history": (("exercise",), (), "открыть историю упражнения в приложении"),
    "open_plan": ((), (), "открыть план атлета на нужной неделе"),
    "open_stats": ((), (), "открыть раздел статистики"),
}


def actions_prompt_block(kinds: list) -> str:
    lines = []
    for kind in kinds:
        if kind not in ACTION_REGISTRY:
            continue
        required, optional, desc = ACTION_REGISTRY[kind]
        fields = ", ".join(required) if required else "без параметров"
        if optional:
            fields += f"; опционально: {', '.join(optional)}"
        lines.append(f"- {kind}: {desc}. params: {fields}")
    return "\n".join(lines)


def build_messages(ctx: dict, evidence: list, question: str, kinds: list,
                   intent: Optional[str] = None) -> list:
    """Готовые сообщения для _ai_chat (system + user).

    Порядок улик сохраняется: самые важные (рекорд, тренд, восстановление)
    стоят выше, поэтому даже при обрезке модель видит главное.
    """
    intent = intent or detect_intent(question)
    lines = [f"{e['id']} · {e['text']}" for e in evidence]
    # Единый предел вопроса для API и модели: раньше API принимал 2000
    # символов, а модель видела 1500 — хвост (иногда сам вопрос после
    # уточнения) молча отрезался.
    asked = (question or "").strip()[:QUESTION_MAX_CHARS]
    intent_note = ""
    if intent != "unknown":
        intent_note = f"\nСМЫСЛ ВОПРОСА (распознан системой): {intent}.\n"
    actions_block = actions_prompt_block(kinds)
    instruction = (
        "Ответь JSON по схеме из системного сообщения. В cited перечисли id улик, на которых "
        "основан ответ."
    )
    # «Бронируем» бюджет на критически важные блоки: вопрос, действия, инструкция.
    # Они всегда должны помещаться целиком — именно на их основе модель принимает
    # решение. Улики при необходимости режем (от самых длинных хвостов).
    reserved = (
        f"\n\nВОПРОС:\n{asked}\n" + intent_note +
        f"\nРАЗРЕШЁННЫЕ ДЕЙСТВИЯ (id дословно):\n{actions_block}\n\n" + instruction
    )
    evidence_header = "ДАННЫЕ ПРИЛОЖЕНИЯ (единственный источник истины):\n"
    budget = 22000 - len(reserved) - len(evidence_header)
    # Сначала пытаемся вписать все улики.
    if budget >= sum(len(l) + 1 for l in lines) + 4:
        body = lines
    else:
        # Режем линейно от конца: самые старые/менее приоритетные в хвосте списка улик.
        body = []
        for line in lines:
            if budget - len(line) < 0:
                # Если одна-единственная улика не влезает целиком — режем.
                if not body and len(line) > budget:
                    body.append(line[:max(budget - 3, 40)] + "...") if budget > 40 else None
                break
            body.append(line)
            budget -= len(line) + 1
    user = evidence_header + "\n".join(body) + reserved
    return [{"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user}]


# ---------------------------------------------------------------------------
# Валидация действий
# ---------------------------------------------------------------------------
def weight_bounds(sessions: list, live: Optional[dict] = None) -> dict:
    """Карта «упражнение → допустимый диапазон весов» на момент ответа.

    Нужна, чтобы при применении кнопки (когда полная история уже не передаётся
    в контекст) проверка «не выдуман ли вес» оставалась такой же строгой,
    как в момент вопроса.
    """
    acc: dict = {}
    for s in sessions or []:
        for ex in exercises_of(s):
            nm = ex.get("exercise_name")
            if not nm:
                continue
            for row in completed_sets(ex):
                w = _to_float(row.get("weight"))
                if w is not None and w > 0:
                    acc.setdefault(norm_name(nm), []).append(w)
    for ex in exercises_of(live):
        nm = ex.get("exercise_name")
        if not nm:
            continue
        for row in _dicts(ex.get("plan_sets_scheme")) + _dicts(ex.get("sets_scheme")):
            w = _to_float(row.get("weight"))
            if w is not None and w > 0:
                acc.setdefault(norm_name(nm), []).append(w)
    out = {}
    for key, weights in acc.items():
        best = max(weights)
        # Нижняя граница не может быть «половиной рекорда»: рабочие (подводящие,
        # технические) подходы легитимно легче 50% рекорда. Берём 20%.
        out[key] = [round(max(2.5, best * 0.20), 2),
                    round(min(2000.0, max(best * 1.25, best + 25.0)), 2)]
    return out


def _known_weights(ctx: dict, exercise_name: Optional[str]) -> tuple:
    """Диапазон допустимых весов для упражнения: (min, max) из данных.

    Нижняя граница — половина лучшего известного веса, верхняя — +25% от него
    (шаг прогрессии тренера), но не «изобретённый с потолка» вес. Если полной
    истории в контексте нет (например, при применении кнопки), берём заранее
    посчитанную карту ``weight_bounds``.
    """
    if not exercise_name:
        return 0.0, 2000.0
    key = norm_name(exercise_name)
    bounds = (ctx.get("weight_bounds") or {}).get(key)
    if bounds:
        try:
            return float(bounds[0]), float(bounds[1])
        except (TypeError, ValueError, IndexError):
            pass
    weights = []
    for s in ctx.get("sessions") or []:
        for ex in exercises_of(s):
            if norm_name(ex.get("exercise_name")) != key:
                continue
            for row in completed_sets(ex):
                w = _to_float(row.get("weight"))
                if w is not None and w > 0:
                    weights.append(w)
    for ex in exercises_of(ctx.get("live_session")):
        if norm_name(ex.get("exercise_name")) != key:
            continue
        for row in _dicts(ex.get("plan_sets_scheme")) + _dicts(ex.get("sets_scheme")):
            w = _to_float(row.get("weight"))
            if w is not None and w > 0:
                weights.append(w)
    if not weights:
        return 0.0, 2000.0
    best = max(weights)
    # 20% от максимума, но не ниже 2,5 кг: разминочные и технические подходы
    # бывают легче половины рекорда — жёсткая нижняя граница резала их.
    return max(2.5, best * 0.20), min(2000.0, max(best * 1.25, best + 25.0))


def _clean_scheme(raw) -> Optional[list]:
    if not isinstance(raw, list) or not raw or len(raw) > 12:
        return None
    out = []
    for row in raw:
        if not isinstance(row, dict):
            return None
        w = _to_float(row.get("weight"))
        sets = _to_int(row.get("sets"))
        reps = _to_int(row.get("reps"))
        pct = _to_float(row.get("percent_1rm"))
        if w is not None and not (0 <= w <= 2000):
            return None
        if not (1 <= sets <= 20) or not (1 <= reps <= 200):
            return None
        if pct is not None and not (1 <= pct <= 110):
            pct = None
        out.append({"weight": w, "sets": sets, "reps": reps, "percent_1rm": pct})
    return out


def _clean_exercises(raw) -> Optional[list]:
    """Нормализует список упражнений для создания записи дневника."""
    if isinstance(raw, dict):
        raw = [raw]
    if not isinstance(raw, list) or not raw or len(raw) > 8:
        return None
    out = []
    for item in raw:
        if not isinstance(item, dict):
            return None
        name = str(item.get("exercise_name") or item.get("name") or "").strip()
        scheme = _clean_scheme(item.get("sets_scheme") or item.get("sets"))
        if not name or len(name) > 120 or not scheme:
            return None
        out.append({"exercise_name": name, "sets_scheme": scheme,
                    "muscle_group": str(item.get("muscle_group") or "")[:32] or None})
    return out


def validate_actions(raw_actions, kinds: list, ctx: dict) -> list:
    """Проверяет предложенные моделью кнопки: id, параметры, реальные объекты."""
    live = ctx.get("live_session") if isinstance(ctx.get("live_session"), dict) else {}
    plan = ctx.get("plan") if isinstance(ctx.get("plan"), dict) else {}
    catalog = {norm_name(n) for n in _texts(ctx.get("exercise_catalog"))}
    known_names = {norm_name(n) for n in _texts(ctx.get("exercise_names"))}
    out, seen = [], set()
    for raw in (raw_actions if isinstance(raw_actions, (list, tuple)) else []):
        if not isinstance(raw, dict):
            continue
        kind = str(raw.get("kind") or raw.get("id") or "").strip()
        if kind not in kinds or kind not in ACTION_REGISTRY:
            continue
        required, _optional, _desc = ACTION_REGISTRY[kind]
        params = raw.get("params") if isinstance(raw.get("params"), dict) else {}
        if not all(k in params for k in required):
            continue
        clean = {}
        ok = True

        if kind in ("session_set", "session_mark_set_done", "session_scheme"):
            if not live.get("id"):
                continue
            order = _to_int(params.get("order"))
            ex = next((e for e in live.get("exercises") or [] if e.get("order") == order), None)
            if not ex:
                continue
            clean["order"] = order
            order_name = ex.get("exercise_name")
            if kind == "session_scheme":
                scheme = _clean_scheme(params.get("sets_scheme"))
                lo, hi = _known_weights(ctx, order_name)
                if not scheme or any(r["weight"] is not None and r["weight"] > 0
                                     and not (lo <= r["weight"] <= hi) for r in scheme):
                    continue
                clean["sets_scheme"] = scheme
            else:
                set_index = _to_int(params.get("set_index"))
                logs = ex.get("set_logs") or []
                # Подход, которого нет в журнале, отметить нельзя: раньше
                # max(1, len(logs)) разрешал индекс 0 при пустых логах, и кнопка
                # молча «отмечала» несуществующий подход.
                if not logs and not (ex.get("plan_sets_scheme") or ex.get("sets_scheme")):
                    continue
                if not (0 <= set_index < max(1, len(logs))):
                    continue
                clean["set_index"] = set_index
                if kind == "session_set":
                    w = _to_float(params.get("weight"))
                    reps = _to_int(params.get("reps"))
                    if w is None or w < 0:
                        continue
                    lo, hi = _known_weights(ctx, order_name)
                    if not (1 <= reps <= 200):
                        continue
                    # Вес 0 = собственный вес (подтягивания/отжимания) —
                    # раньше такой подход отклонялся, т.к. 0 вне диапазона.
                    if w > 0 and not (lo <= w <= hi):
                        continue
                    clean["weight"], clean["reps"] = w, reps

        elif kind == "session_add_exercise":
            name = str(params.get("exercise_name") or "").strip()
            if not name or len(name) > 120:
                continue
            key = norm_name(name)
            # Раньше при пустом каталоге проверка пропускалась («fail open»):
            # если каталог не загрузился, в дневник можно было добавить любое
            # название. Пустой каталог — это отсутствие данных, а не разрешение.
            if key not in catalog and key not in known_names:
                continue
            clean["exercise_name"] = name[:120]
            scheme = _clean_scheme(params.get("sets_scheme")) if params.get("sets_scheme") else None
            if scheme:
                lo, hi = _known_weights(ctx, name)
                if any(r["weight"] is not None and r["weight"] > 0
                       and not (lo <= r["weight"] <= hi) for r in scheme):
                    continue
                clean["sets_scheme"] = scheme
            if params.get("muscle_group"):
                clean["muscle_group"] = str(params["muscle_group"])[:32]

        elif kind in ("session_finish", "session_pause"):
            if not live.get("id") or live.get("status") != "in_progress":
                continue

        elif kind == "diary_start_session":
            title = str(params.get("title") or "").strip()
            if not title:
                continue
            items = params.get("exercises")
            if not items and params.get("exercise_name"):
                items = [{"exercise_name": params.get("exercise_name"),
                          "sets_scheme": params.get("sets_scheme")}]
            items = _clean_exercises(items)
            if not items:
                continue
            bad = False
            for item in items:
                lo, hi = _known_weights(ctx, item["exercise_name"])
                # Вес 0 = собственный вес (подтягивания) — не проверяем диапазон.
                if any(r["weight"] is not None and r["weight"] > 0
                       and not (lo <= r["weight"] <= hi)
                       for r in item["sets_scheme"]):
                    bad = True
                    break
            if bad:
                continue
            clean.update({"title": title[:80], "exercises": items})

        elif kind in ("plan_exercise_update", "plan_add_exercise"):
            if not plan.get("id") or not ctx.get("allow_plan_edit"):
                continue
            week = _to_int(params.get("week"))
            day = _to_int(params.get("day"))
            clean["week"], clean["day"] = week, day
            # Раньше здесь сравнивались строки с числом: множество собиралось
            # через _text() ({"1"}), а week приходил из _to_int() (1). Условие
            # `1 not in {"1"}` истинно всегда, поэтому кнопки правки плана
            # («Добавить упражнение», «Обновить схему») молча отбрасывались и
            # запрос падал с 422 при любом нажатии.
            plan_weeks = {_to_int(w.get("week_index")) for w in _dicts(plan.get("weeks"))}
            if week not in plan_weeks:
                continue
            wk = next((w for w in _dicts(plan.get("weeks"))
                       if _to_int(w.get("week_index")) == week), None)
            if not wk:
                continue
            # day_index/order в импортированных планах встречаются строкой,
            # поэтому сравниваем числа, а не значения как есть.
            day_obj = next((d for d in _dicts(wk.get("days"))
                            if _to_int(d.get("day_index")) == day), None)
            if not day_obj:
                continue
            scheme = _clean_scheme(params.get("sets_scheme")) if params.get("sets_scheme") else None
            if kind == "plan_add_exercise":
                name = str(params.get("exercise_name") or "").strip()
                if not name:
                    continue
                clean["exercise_name"] = name[:120]
                if scheme:
                    clean["sets_scheme"] = scheme
            else:
                order = _to_int(params.get("order"))
                ex = next((e for e in _dicts(day_obj.get("exercises"))
                           if _to_int(e.get("order")) == order), None)
                if not ex or not scheme:
                    continue
                lo, hi = _known_weights(ctx, ex.get("exercise_name"))
                if any(r["weight"] is not None and r["weight"] > 0
                       and not (lo <= r["weight"] <= hi) for r in scheme):
                    continue
                clean["order"] = order
                clean["sets_scheme"] = scheme

        elif kind == "open_exercise_history":
            name = str(params.get("exercise") or "").strip()
            if not name:
                continue
            known = (norm_name(name) in known_names) or (norm_name(name) in catalog)
            if not known:
                continue
            clean["exercise"] = name[:120]

        elif kind == "open_plan":
            if not plan.get("id"):
                continue
            if params.get("week") is not None:
                clean["week"] = _to_int(params.get("week"))

        elif kind == "open_stats":
            pass

        title = str(raw.get("title") or "").strip()[:80] or ACTION_REGISTRY[kind][2][:60]
        why = str(raw.get("why") or "").strip()[:300]
        dedup = (kind, repr(sorted(clean.items(), key=lambda kv: kv[0])))
        if not ok or dedup in seen:
            continue
        seen.add(dedup)
        out.append({"kind": kind, "title": title, "why": why, "params": clean})
        if len(out) >= 3:
            break
    return out


# ---------------------------------------------------------------------------
# Проверка заземления ответа
# ---------------------------------------------------------------------------
# Управляющие символы, переводы строк и «невидимые» разделители: ими легко
# разорвать строку улики и подсунуть модели собственную инструкцию.
# Сколько символов вопроса доходит до модели. Один и тот же предел
# используют API-валидация и сборка промпта.
QUESTION_MAX_CHARS = 2000

_PROMPT_CTRL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u2028\u2029]")

_NUM_RE = re.compile(r"\d+(?:[.,]\d+)?")
_DATE_RE = re.compile(r"\b\d{2}\.\d{2}\.\d{4}\b")


def _numbers(text: str) -> list:
    out = []
    for m in _NUM_RE.finditer(text or ""):
        try:
            out.append(float(m.group().replace(",", ".")))
        except ValueError:
            pass
    return out


# Единицы, которые делают число проверяемым фактом: и веса, и объём работы.
_GROUND_UNITS = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(кг|kg|КГ|повтор\w*|повт\w*|подход\w*|раз\w*|"
    r"дн\w*|день|дня|мин\w*|сек\w*|недел\w*|нед\b|т\b|%)",
    re.IGNORECASE,
)
# Служебные числа: годы и проценты-подписи не несут факта о тренировках.
_UNIT_TRIVIAL = {"год", "года", "лет"}


def _ground_numbers(text: str) -> set:
    """Числа, которые в тексте играют роль факта (с единицей или ₽/кг-подобные).

    Даты вырезаются: «12.03.2026» даёт числа 12.03 и 2026, и раньше они
    попадали в «разрешённые», то есть вставленное в улику число заземляло
    само себя.
    """
    clean = _DATE_RE.sub(" ", text or "")
    out = set()
    for m in _NUM_RE.finditer(clean):
        try:
            out.add(float(m.group().replace(",", ".")))
        except ValueError:
            pass
    return out


def numbers_grounded(answer: str, evidence: list, cited: Optional[list] = None) -> bool:
    """Все числа-факты ответа должны встречаться в уликах, на которые он ссылается.

    Раньше проверялись только числа рядом с «кг/1ПМ/%» — повторы, подходы,
    количество тренировок и минуты проходили без проверки, то есть модель могла
    написать «твой рекорд 500 повторов». Кроме того разрешённые числа
    собирались объединением ВСЕХ улик, включая даты, и любое число из любой
    улики автоматически становилось «правдой».

    Теперь: числа берём из всех единиц измерения, разрешаем только числа из
    цитируемых улик (evidence, на которые ответ сослался) и с допуском ~1%
    на округление.
    """
    answer = answer or ""
    blob = " ".join(e["text"] for e in evidence)
    allowed_dates = set(_DATE_RE.findall(blob))
    for found in _DATE_RE.findall(answer):
        if found not in allowed_dates:
            return False

    cited_ids = set(c for c in (cited or []) if isinstance(c, str))
    pool = [e for e in evidence if e.get("id") in cited_ids] if cited_ids else list(evidence)
    allowed = set()
    for ev in pool:
        allowed |= _ground_numbers(ev.get("text") or ev.get("kind") or "")
    if not allowed:
        allowed = _ground_numbers(blob)

    def _known(value: float) -> bool:
        if value in allowed:
            return True
        # Округление в ответе — норма («≈117» для 116,7), поэтому допускаем
        # расхождение около процента, но не «любое число из воздуха».
        return any(abs(value - a) <= max(0.6, abs(a) * 0.01) for a in allowed)

    # 1) Диапазоны («100–102,5 кг») проверить как два числа: модель законно
    # сводит рекорд и совет по прогрессии в интервал, и требовать, чтобы
    # «102,5» встречалось в улике отдельно, неверно.
    def _range_ok(m) -> bool:
        try:
            lo = float(m.group(1).replace(",", "."))
            hi = float(m.group(2).replace(",", "."))
        except ValueError:
            return False
        return _known(lo) or _known(hi)

    ranges = list(re.finditer(
        r"(\d+(?:[.,]\d+)?)\s*[–—\-]\s*(\d+(?:[.,]\d+)?)\s*"
        r"(кг|повтор\w*|подход\w*|раз\w*|%)", answer, re.IGNORECASE))
    for m in ranges:
        if not _range_ok(m):
            return False

    # 2) Числа с единицей измерения — обязательная проверка.
    # Границы диапазона уже проверены парой выше: «70–87,5 кг» — это одно
    # утверждение о диапазоне, а не два независимых числа.
    range_bounds = set()
    for m in ranges:
        range_bounds.add((m.start(1), m.group(1)))
        range_bounds.add((m.start(2), m.group(2)))
    for m in _GROUND_UNITS.finditer(answer):
        unit = (m.group(2) or "").lower()
        if unit in _UNIT_TRIVIAL:
            continue
        if (m.start(1), m.group(1)) in range_bounds:
            continue
        try:
            value = float(m.group(1).replace(",", "."))
        except ValueError:
            continue
        if not _known(value):
            return False

    # 3) Одиночные числа-веса и 1ПМ без единицы («1ПМ 120», «жмёшь 120»).
    # Пары «кг|kg» здесь уже проверены блоком выше, поэтому остались только
    # словесные маркеры веса.
    for m in re.finditer(
            r"(?:1\s*ПМ|1пм|1RM|жмёшь|жмешь|вес[а-я]*)\D{0,12}(\d+(?:[.,]\d+)?)",
            answer, re.IGNORECASE):
        if (m.start(1), m.group(1)) in range_bounds:
            continue
        try:
            value = float(m.group(1).replace(",", "."))
        except ValueError:
            continue
        if not _known(value):
            return False
    return True


def _clean_highlights(raw, evidence: list) -> list:
    """Плитки KPI для карточки ответа: максимум 3, числа — только из улик."""
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw[:3]:
        if not isinstance(item, dict):
            continue
        # Подписи плиток модель иногда дополняет служебными словами
        # («вердикт ready»), которые попадают на экран рядом с русским
        # текстом. Чистка та же, что и для обоснования.
        label = humanize_reason(str(item.get("label") or "").strip(), fallback=False)[:24]
        value = str(item.get("value") or "").strip()[:24]
        hint = humanize_reason(str(item.get("hint") or "").strip(), fallback=False)[:40]
        if not label or not value:
            continue
        if not numbers_grounded(f"{value} {hint}", evidence):
            continue
        out.append({"label": label, "value": value, "hint": hint})
    return out


# Служебные слова, которые модель иногда приносит из внутренних полей:
# «verdict recovery — ready», «label восстановлен», «unknown». В карточку
# ответа они попадают рядом с человеческим текстом и читаются как отладка.
_REASON_ENUM_RE = re.compile(
    r"\b(?:verdict|recovery|label|decision|intent|status|focus|ready|rest|"
    r"borderline|unknown|yes|no|plan)\b\s*(?:[—:-]\s*)?",
    re.IGNORECASE)


def humanize_reason(text: str, fallback: bool = True) -> str:
    """Убирает служебные enum-слова из обоснования, оставляя русский текст.

    ``fallback=True`` — если после чистки почти ничего не осталось, вернуть
    исходную строку (для обоснования важно хоть что-то показать). Для подписей
    плиток KPI наоборот: лучше пустая подпись, чем «ready» на экране.
    """
    if not text:
        return ""
    # Сначала целые служебные связки: «verdict recovery — ready»,
    # «status: in_progress» — их бесполезно вычищать по словам.
    before = text
    cleaned = re.sub(
        r"\b(?:вердикт|verdict)\b[^.]*?\b(?:recovery|status|label)\b\s*[—:-]?\s*"
        r"\b(?:ready|rest|borderline|unknown|in_progress|done|ok)?\b\s*[.,:—:-]*",
        "", text, flags=re.IGNORECASE)
    cleaned = _REASON_ENUM_RE.sub(" ", cleaned)
    # Ссылки на улики и id раскладок в обосновании не нужны: источники
    # показываются списком ниже.
    cleaned = re.sub(r"\s*[(\[]\s*F\s*\d+(?:\s*[,;/]\s*F\s*\d+)*\s*[)\]]", "", cleaned)
    cleaned = re.sub(r"\bF\s*\d+\b", "", cleaned)
    # «раскладка F20» → «раскладка»: id не нужен, а слово — нужно.
    cleaned = re.sub(r"(\bраскладк\w*)\s+(?=[,.;:)]|$)", r"\1", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    # Хвост из служебных слов после чистки: «с последнего жима, вердикт».
    cleaned = re.sub(
        r"[,\s—:-]+\b(?:вердикт|verdict|статус|status|метка|label|решение|decision)\b\.?\s*$",
        "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"^\s*[—:,]\s*", "", cleaned).strip(" ,;:—")
    # Правило «мало осталось» включается только если чистка что-то тронула:
    # дата или короткая подпись («12.03.2026») — не повод их выбрасывать.
    touched = cleaned != before.strip()
    if touched and len(cleaned) < 12:
        return text if fallback else ""
    if len(cleaned) < 3:
        return text if fallback else ""
    return cleaned[0].upper() + cleaned[1:]


def verify_answer(payload: dict, evidence: list, kinds: list, ctx: dict) -> dict:
    """Нормализует ответ модели и отбрасывает всё, что не подтверждено."""
    ev_ids = {e["id"] for e in evidence}
    cited = list(dict.fromkeys(c for c in (payload.get("cited") or [])
                               if isinstance(c, str) and c in ev_ids))
    answer = str(payload.get("answer") or "").strip()[:4000]
    # Служебные ссылки на улики в тексте ответа пользователю не нужны: источники
    # показываются отдельным списком, а «(F19, F20)» внутри фразы выглядит как
    # отладка. Срезаем их до проверки чисел.
    answer = re.sub(r"\s*[(\[]\s*F\s*\d+(?:\s*[,;/]\s*F\s*\d+)*\s*[)\]]", "", answer)
    answer = re.sub(r"\s*\bF\s*\d+\b", "", answer).strip()
    grounded = bool(cited) and len(answer) >= 8 and numbers_grounded(answer, evidence, cited)
    if not grounded and cited and len(answer) >= 8:
        # Модель сослалась на часть улик, но назвала ещё число из другой улики
        # («второй результат 95 кг» лежит в F2, а сослалась она на F1). Число
        # реальное, поэтому не выбрасываем весь ответ в фолбэк, а достраиваем
        # список источников теми уликами, где это число встречается — так же
        # честно, как если бы модель сослалась на них сама.
        extra = []
        for ev in evidence:
            if ev["id"] in cited or ev.get("kind") == "profile":
                continue
            nums = _ground_numbers(ev.get("text") or "")
            if nums & _ground_numbers(answer):
                extra.append(ev["id"])
        if extra:
            wider = list(dict.fromkeys(cited + extra))
            if numbers_grounded(answer, evidence, wider):
                cited = wider
                grounded = True
    decision = _text(payload.get("decision")).strip().lower() or "unknown"
    if decision not in ("yes", "no", "unknown", "plan"):
        decision = "unknown"
    return {
        "answer": answer,
        "cited": cited,
        "decision": decision,
        "reason": humanize_reason(str(payload.get("reason") or "").strip())[:1000],
        "actions": validate_actions(payload.get("actions"), kinds, ctx),
        "followup": str(payload.get("followup") or "").strip()[:300],
        "highlights": _clean_highlights(payload.get("highlights"), evidence),
        "grounded": grounded,
    }


# ---------------------------------------------------------------------------
# Детерминированный ответ (фолбэк без ИИ)
# ---------------------------------------------------------------------------
def _collect(evidence: list, kinds: tuple, limit: int = 4) -> tuple:
    """Тексты и id улик заданных видов — по порядку приоритета."""
    parts, cited = [], []
    for kind in kinds:
        for ev in _find(evidence, kind)[:limit]:
            parts.append(ev["text"])
            cited.append(ev["id"])
    return parts, cited


_CAPS_LABELS = {
    "БЕЗ РОСТА": "Без роста",
    "РЕКОРДЫ (ТОП)": "Рекорды",
    "РЕКОРДЫ": "Рекорды",
    "ОБЪЁМ ЗА 7 ДНЕЙ": "Объём за 7 дней",
    "ПО НЕДЕЛЯМ": "По неделям",
    "БАЗОВЫЕ ДВИЖЕНИЯ": "Базовые движения",
    "ОБЪЁМ ПО ГРУППАМ": "Объём по группам",
    "ВОССТАНОВЛЕНИЕ": "Восстановление",
    "ПЛАН": "План",
    "ПОСЛЕДНИЕ ТРЕНИРОВКИ": "Последние тренировки",
    "ТРЕНИРОВКА": "Тренировка",
    "ЖИВАЯ ТРЕНИРОВКА": "Живая тренировка",
    "ПРЕДЛОЖЕНИЕ НА ТРЕНИРОВКУ": "Предложение на тренировку",
}


def _humanize(text: str) -> str:
    """Убирает служебный CAPS-заголовок улики из ответа человеку.

    Улики пишутся для модели («БЕЗ РОСТА: …»), а в детерминированном ответе
    они попадают прямо к пользователю — заголовки в верхнем регистре выглядели
    как машинный дамп.
    """
    t = (text or "").lstrip()
    upper = t.upper()
    for caps, human in _CAPS_LABELS.items():
        if upper.startswith(caps):
            # Меняем только сам служебный ярлык, хвост («за 7 дней …») сохраняем.
            return human + t[len(caps):]
    return text


def _join_sentences(parts: list) -> list:
    """Склеивает блоки, добавляя точку там, где её нет."""
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if not p.endswith((".", "!", "?", ")")):
            p += "."
        out.append(p)
    return out


def _local_answer(intent: str, evidence: list, focus: dict, ctx: dict) -> dict:
    """Шаблонный ответ под распознанный смысл вопроса."""
    parts, cited = [], []
    decision, reason = "unknown", ""
    recovery = focus.get("recovery") or {}
    verdict = recovery.get("verdict")
    live_ev = _find(evidence, "live")

    if intent == "prs":
        txt, ids = _collect(evidence, ("prs",), 1)
        parts += txt
        cited += ids
        if not txt:
            parts.append("В данных приложения пока нет рекордов.")

    elif intent == "record":
        txt, ids = _collect(evidence, ("record", "record_second", "last", "trend"), 1)
        parts += txt
        cited += ids
        if not txt and focus.get("matches"):
            parts.append("В данных приложения нет сведений об этом упражнении"
                         + (" (похожие: " + ", ".join(focus["matches"][:3]) + ")" if focus["matches"] else "")
                         + ".")
        if focus.get("advice"):
            adv = focus["advice"]
            parts.append(f"Следующий раз: {_num(adv['weight'])} кг — {adv['why']}.")
            cited += [e["id"] for e in _find(evidence, "advice")]
        if verdict == "ready":
            decision = "yes"
            # days_since_exercise бывает None (упражнение ещё не делали), и
            # раньше в ответ попадало «последняя работа None дн. назад».
            gap_days = recovery.get("days_since_exercise")
            if gap_days is None:
                gap_days = recovery.get("days_since_last_workout")
            since = (f", последняя работа {gap_days} дн. назад"
                     if gap_days is not None else "")
            reason = (f"По данным приложения восстановление достаточное: "
                      f"{recovery.get('label')}{since}.")
            txt, ids = _collect(evidence, ("proposal",), 1)
            parts += txt
            cited += ids
        elif verdict in ("rest", "borderline"):
            decision = "no"
            reason = f"По данным приложения восстановление неполное: {recovery.get('label')}."
        if focus.get("record") and verdict in ("rest", "borderline"):
            parts.append(f"Рекорд остаётся {_num(focus['record'].get('weight'))} кг × "
                         f"{focus['record'].get('reps')} от {fmt_date(focus['record'].get('date'))}.")

    elif intent == "progress":
        txt, ids = _collect(evidence, ("trend", "record", "advice", "stalls", "prs"), 1)
        parts += txt
        cited += ids
        if not txt:
            parts.append("В данных приложения недостаточно повторов упражнения для оценки прогресса.")

    elif intent == "recovery":
        txt, ids = _collect(evidence, ("recovery",), 1)
        parts += txt
        cited += ids
        if recovery.get("hint"):
            parts.append(recovery["hint"])
        if live_ev:
            parts.append(live_ev[0]["text"])
            cited.append(live_ev[0]["id"])
        decision = {"ready": "yes", "rest": "no", "borderline": "no"}.get(verdict, "unknown")
        if reason == "":
            reason = f"Вердикт восстановления по данным приложения: {recovery.get('label')}."

    elif intent == "volume":
        txt, ids = _collect(evidence, ("volume", "weeks"), 1)
        parts += txt
        cited += ids
        low = [b for b in (focus.get("balance") or []) if b["status"] == "low"]
        if low:
            parts.append("Недобор: " + ", ".join(
                f"{b['name']} {plural_n(b['per_week'], 'подход', 'подхода', 'подходов')} "
                f"в неделю при ориентире {b['target']} "
                f"({plural_n(b['sets'], 'подход', 'подхода', 'подходов')} за 7 дней)"
                for b in low[:3]) + ".")
            cited += [e["id"] for e in _find(evidence, "volume")]
        high = [b for b in (focus.get("balance") or []) if b["status"] == "high"]
        if high:
            parts.append("Выше ориентира: " + ", ".join(
                f"{b['name']} {plural_n(b['per_week'], 'подход', 'подхода', 'подходов')} в неделю"
                for b in high[:2]) + ".")

    elif intent == "live":
        txt, ids = _collect(evidence, ("live", "assist"), 1)
        parts += txt
        cited += ids
        if not txt:
            parts.append("Сейчас в данных приложения нет активной тренировки.")

    elif intent == "suggest":
        txt, ids = _collect(evidence, ("suggest", "volume"), 1)
        parts += txt
        cited += ids
        if focus.get("suggest", {}).get("why"):
            parts.append(focus["suggest"]["why"] + ".")
        if verdict in ("rest", "borderline"):
            parts.append(f"Учти восстановление: {recovery.get('label')}.")

    elif intent == "plan":
        txt, ids = _collect(evidence, ("plan",), 1)
        parts += txt
        cited += ids
        if focus.get("stagnation"):
            parts.append("Без роста: " + ", ".join(s["exercise"] for s in focus["stagnation"][:3]) + ".")
        decision = "plan" if txt else "unknown"
        if txt:
            reason = "Отвечаю по действующему плану из данных приложения."

    elif intent == "history":
        txt, ids = _collect(evidence, ("session",), 3)
        parts += txt
        cited += ids
        if not txt:
            parts.append("В данных приложения пока нет завершённых тренировок.")

    elif intent == "summary":
        txt, ids = _collect(evidence, ("summary", "weeks", "lifts"), 1)
        parts += txt
        cited += ids
        txt2, ids2 = _collect(evidence, ("session",), 2)
        parts += txt2
        cited += ids2

    else:
        # Смысл не распознан — отвечаем самым полезным: фокус, иначе сводка.
        if focus.get("exercise"):
            txt, ids = _collect(evidence, ("record", "last", "trend"), 1)
            parts += txt
            cited += ids
        elif live_ev:
            parts += [live_ev[0]["text"]]
            cited.append(live_ev[0]["id"])
        else:
            txt, ids = _collect(evidence, ("summary",), 1)
            parts += txt
            cited += ids
            txt2, ids2 = _collect(evidence, ("session",), 3)
            parts += txt2
            cited += ids2

    cited = list(dict.fromkeys(cited))
    parts = [_humanize(p) for p in parts if p]
    answer = " ".join(_join_sentences(parts)).strip()[:4000]
    if not answer:
        answer = "В данных приложения нет сведений об этом."
    return {"answer": answer, "cited": cited, "decision": decision, "reason": reason,
            "actions": [], "followup": "" if cited else "Уточните, об упражнении или периоде идёт речь?",
            "highlights": [], "grounded": bool(cited)}


def fallback_answer(question: str, evidence: list, focus: dict, ctx: dict) -> dict:
    """Ответ строго из улик: работает даже когда ИИ-провайдер недоступен."""
    intent = focus.get("intent") or detect_intent(question)
    res = _local_answer(intent, evidence, focus, ctx)
    res["intent"] = intent
    res["fallback"] = True
    res["highlights"] = _fallback_highlights(intent, focus)
    return res


def _fallback_highlights(intent: str, focus: dict) -> list:
    """KPI-плитки без ИИ: только из уже посчитанных данных."""
    out = []
    rec = focus.get("record")
    recovery = focus.get("recovery") or {}
    summary = focus.get("summary") or {}
    advice = focus.get("advice")
    if intent in ("record", "progress") and rec:
        out.append({"label": "Рекорд", "value": f"{_num(rec.get('weight'))} кг",
                    "hint": f"× {rec.get('reps')} · {fmt_date(rec.get('date'))}"})
    if advice:
        out.append({"label": "Следующий вес", "value": f"{_num(advice['weight'])} кг",
                    "hint": f"было {_num(advice['prev_weight'])} × {advice['prev_reps']}"})
    if recovery.get("verdict") and recovery.get("verdict") != "unknown":
        out.append({"label": "Восстановление", "value": recovery.get("label") or "—",
                    "hint": ("последняя работа "
                             + (f"{recovery.get('days_since_exercise')} дн. назад"
                                if recovery.get("days_since_exercise") is not None else "нет данных"))})
    if not out and summary:
        out.append({"label": "Тренировок за 7 дней", "value": str(summary.get("sessions_7d", 0)),
                    "hint": f"цель {summary.get('weekly_target_days', 3)}"})
    return out[:3]


def scenario_text(question: str) -> str:
    return norm_name(question)


def summarize_context(ctx: dict) -> dict:
    """Короткое описание контекста для UI-чипов (кто, где, что идёт)."""
    live = ctx.get("live_session") or {}
    plan = ctx.get("plan") or {}
    athlete = ctx.get("athlete") or {}
    return {
        "athlete": {"telegram_id": athlete.get("telegram_id"), "name": athlete.get("name")},
        "viewer_is_coach": bool(ctx.get("viewer_is_coach")),
        "resolution": ctx.get("athlete_resolution") or "self",
        "live": ({
            "session_id": live.get("id"),
            "mode": live.get("mode") or "plan",
            "title": live.get("title"),
            "status": live.get("status"),
            "week_index": live.get("week_index"),
            "day_index": live.get("day_index"),
        } if live else None),
        "plan": ({"id": plan.get("id"), "name": plan.get("name"),
                  "current_week": plan.get("current_week")} if plan else None),
        "today": ctx.get("today"),
    }


__all__ = [
    "LIFT_NAMES", "MUSCLE_NAMES", "MUSCLE_LETTER", "LETTER_ORDER", "LETTER_NAMES",
    "WEEKLY_TARGET_SETS", "INTENTS", "ACTION_REGISTRY", "SYSTEM_PROMPT",
    "parse_date", "session_day", "fmt_date", "fmt_short", "est_1rm", "norm_name",
    "top_set", "fmt_scheme", "completed_sets", "performed_sets", "ex_letter",
    "ex_tonnage", "lift_of", "session_tonnage", "session_sets_done", "session_is_done",
    "match_exercise_names", "lift_group_from_question", "muscle_from_question",
    "detect_intent", "exercise_index", "volume_by_letter", "muscle_balance",
    "week_series", "tonnage_trend", "pr_board", "records_for", "progress_chart_data",
    "recovery_assessment", "progression_advice", "stagnation_list", "lift_progress",
    "propose_record_ladder", "working_ladder", "live_assist", "suggest_workout",
    "weight_bounds",
    "build_summary", "build_dashboard", "build_alerts", "client_brief",
    "QUESTION_MAX_CHARS",
    "build_evidence", "allowed_actions", "actions_prompt_block", "build_messages",
    "validate_actions", "numbers_grounded", "humanize_reason", "verify_answer",
    "fallback_answer",
    "summarize_context", "scenario_text",
]
