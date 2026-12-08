"""
TrainWithBrain — импорт программы/истории тренировок из заметок тренера.

Модуль отделён от server.py по трём причинам:
  1. системный промпт и контракт JSON живут в одном месте и тестируются без БД;
  2. нормализация ответа ИИ — детерминированная, не зависит от FastAPI/Mongo;
  3. при сбое ИИ есть офлайн-парсер `fallback_parse_notes`, который понимает
     оба формата заметок (дата отдельной строкой / дата + имя клиента) и
     сохраняет комментарии «(с помощью в конце)».

Контракт ИИ (см. NOTE_IMPORT_SYSTEM_PROMPT):
    {"client_name": ..., "date": "YYYY-MM-DD", "title": ..., "notes": ...,
     "exercises": [{"name": ..., "muscle_group": ..., "lift_group": ...,
                    "is_accessory": false, "notes": ...,
                    "sets": [{"weight": 36, "sets": 1, "reps": 15, "notes": null}]}]}

Выход `normalize_ai_note` — системный вид приложения (DiaryExerciseIn):
    {"date", "title", "notes", "raw_input", "source_input": "note_ai",
     "client_name", "exercises": [{"name", "notes", "sets_scheme": [...]}]}
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

MAX_NOTE_CHARS = 12000
MAX_EXERCISES = 40
MAX_SET_ROWS = 20
MAX_SETS_PER_ROW = 30
MAX_REPS = 500
MAX_WEIGHT = 2000.0
MAX_COMMENT = 500

# Канонические ключи групп мышц ("дикие" значения ИИ отбрасываем — сервер
# всё равно резолвит группу по каталогу упражнений).
MUSCLE_GROUPS = (
    "legs", "quads", "hamstrings", "glutes", "calves", "chest", "back",
    "lats", "upper_back", "traps", "lower_back", "shoulders", "front_delts",
    "side_delts", "rear_delts", "biceps", "triceps", "forearms", "core",
    "abs", "obliques", "adductors", "abductors",
)
LIFT_GROUPS = ("squat", "bench", "deadlift")

NOTE_IMPORT_SYSTEM_PROMPT = (
    "Ты — аккуратный парсер тренировочных заметок тренера в приложении TrainWithBrain. "
    "На входе ОДНА ИЛИ НЕСКОЛЬКО уже проведённых тренировок в свободном виде "
    "(бумажный дневник, заметки телефона, переписка). Твоя задача — перевести каждую "
    "тренировку в системный вид, ничего не выдумывая и не теряя.\n"
    "Отвечай ТОЛЬКО валидным JSON без markdown и комментариев, строго по схеме:\n"
    '{"workouts":[{"client_name":null,"date":"YYYY-MM-DD","title":null,"notes":null,'
    '"exercises":[{"name":"Отведение бедра сидя с наклоном назад",'
    '"muscle_group":"glutes","lift_group":null,"is_accessory":false,"notes":null,'
    '"sets":[{"weight":36,"sets":1,"reps":15,"notes":null}]}]}]}\n'
    "\nПРАВИЛА РАЗБОРА:\n"
    "1. Дата: отдельная строка вида '02.11.26', '02.11.2026', '2026-11-02' или "
    "'02.11.26 Иван' / 'Иван 02.11.26' / 'Иван, 02.11.26'. Если в строке есть имя — "
    "верни его в client_name. Двузначный год 26 = 2026. Формат даты в ответе — строго "
    "YYYY-MM-DD. Дата может также идти после имени или в скобках; если даты нет — null.\n"
    "2. Каждая дата (или заголовок с датой) начинает НОВУЮ тренировку. Верни их все в "
    "массиве workouts в порядке появления. Не склеивай разные даты в одну.\n"
    "3. Строка с названием упражнения — это строка БЕЗ чисел формата 'вес — подходы'. "
    "Следующие за ней строки относятся к этому упражнению, пока не начнётся новое "
    "упражнение или новая дата.\n"
    "4. Формат подходов: '<вес> — <N>x<повторы>[; <N>x<повторы>...]'. "
    "Разделитель ';' (или ',' между группами) — ЭТО ОТДЕЛЬНЫЕ ГРУППЫ ПОДХОДОВ: "
    "сохраняй КАЖДУЮ как отдельный элемент sets, НЕ суммируй и не объединяй. "
    "Например '45 — 1x20; 3x15; 1x25; 1x20' = 4 элемента: "
    "[{weight:45,sets:1,reps:20},{weight:45,sets:3,reps:15},"
    "{weight:45,sets:1,reps:25},{weight:45,sets:1,reps:20}].\n"
    "5. Вес — десятичное число с точкой или запятой ('6.8', '36', '45,5'); он ОДИН "
    "на всю строку и наследуется всеми группами после '—'. Разделителями могут быть "
    "'—', '-', '–', ':'. 'x', 'х', '×', '*' означают «подходы × повторы».\n"
    "6. Комментарии в скобках, например '32 — 1x20 (с помощью в конце)', "
    "ОБЯЗАТЕЛЬНО сохрани дословно (без самих скобок) в поле notes ТОЙ ГРУППЫ "
    "подходов, после которой они стоят. Если комментарий относится ко всему "
    "упражнению (стоит в строке названия) — в notes упражнения. Никогда не "
    "выбрасывай и не пересказывай комментарий.\n"
    "7. Если комментарий стоит после одной группы в строке из нескольких — он "
    "принадлежит ТОЛЬКО этой группе. Пример: '45 — 1x20; 3x15 (с помощью)' → "
    "notes='с помощью' только у второй группы.\n"
    "8. is_accessory=true ТОЛЬКО для явно безвесовых упражнений (планка, растяжка, "
    "ходьба). Для всего с весом — false. lift_group: squat/bench/deadlift только для "
    "базовых соревновательных движений, иначе null. muscle_group — один канонический "
    "ключ из: legs, quads, hamstrings, glutes, calves, chest, back, lats, shoulders, "
    "biceps, triceps, core; если не уверен — null.\n"
    "9. Не исправляй и не нормализуй названия упражнений: сохраняй так, как написал "
    "тренер (включая уточнения 'в тренажере', 'в кроссовере', 'сидя с наклоном назад'). "
    "Не подставляй упражнения из справочника и не выдумывай подходы, веса, даты, имена.\n"
    "10. title — краткое название тренировки, если оно явно задано; иначе null. "
    "notes тренировки — общие заметки (самочувствие, зал), если есть, иначе null.\n"
    "11. Дроп-сет — сброс веса ВНУТРИ подхода без отдыха. В заметках он пишется "
    "стрелкой или словом: 'подъем гантелей на бицепс: 16 — 1x15; -> 10 — 1x20', "
    "'16 → 10 — 1x15', '20 — 1x10, дроп 15 — 1x8'. Каждую ступень верни отдельным "
    "элементом sets в том же порядке с полем drop: 1 у ступени, С КОТОРОЙ начался "
    "сброс, и 2 у КАЖДОЙ следующей ступени этой же серии. Вес ступени — тот, что "
    "стоит перед ней. Если ступень не указала вес, оставь предыдущий (не выдумывай). "
    "Обычные подходы (без стрелки и без слова 'дроп') поля drop НЕ получают, даже "
    "если вес между ними уменьшается — это пирамида, а не дроп-сет.\n"
    "12. Название упражнения и подходы могут стоять в ОДНОЙ строке через двоеточие: "
    "'Подъём гантелей на бицепс: 16 — 1x15; -> 10 — 1x20'. Это ОДНО упражнение с "
    "названием до двоеточия и группой(ами) подходов после него. Не сливай такую "
    "строку с предыдущим упражнением и не считай название частью комментария.\n"
    "13. Пустой ввод или текст без упражнений → {\"workouts\":[]}."
)


def _str(value: Any, limit: int = 500) -> str:
    if value is None:
        return ""
    return str(value).strip()[:limit]


def _num(value: Any, *, integer: bool = False,
         lo: float = 0, hi: float = MAX_WEIGHT) -> Optional[float]:
    """Безопасно приводит число ИИ к числу в допустимом диапазоне."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        v = value.strip().replace(",", ".").replace(" ", "")
        if not v:
            return None
        try:
            value = float(v)
        except ValueError:
            # «8-12 повторов», «12 повт.» — берём первое число (нижнюю границу).
            m = re.search(r"\d+(?:\.\d+)?", v)
            if not m:
                return None
            try:
                value = float(m.group(0))
            except ValueError:
                return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    if not (f == f) or f in (float("inf"), float("-inf")) or f < lo or f > hi:
        return None
    if integer:
        return int(f)
    return round(f, 2)


def _coerce_date(raw: Any) -> Optional[str]:
    """Приводит дату ответа ИИ к YYYY-MM-DD. Понимает DD.MM.YY, DD.MM, ISO."""
    s = _str(raw, 64).lower()
    if not s:
        return None
    # ISO / ISO datetime
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            return None
    m = re.search(r"(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", s)
    if m:
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if y < 100:
            y += 2000
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None
    # «2 ноября» / «2 ноября 2026» — встречается в заметках
    months = ("январ", "феврал", "март", "апрел", "май", "июн", "июл",
              "август", "сентябр", "октябр", "ноябр", "декабр")
    m = re.search(r"(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?", s)
    if m:
        mi = next((i + 1 for i, x in enumerate(months) if m.group(2).startswith(x)), None)
        if mi:
            try:
                return date(int(m.group(3) or datetime.now(timezone.utc).year), mi, int(m.group(1))).isoformat()
            except ValueError:
                return None
    return None


def _normalize_sets(raw_sets: Any) -> list:
    out = []
    for raw in list(raw_sets or [])[:MAX_SET_ROWS]:
        if not isinstance(raw, dict):
            # ИИ иногда возвращает строку «3x15» вместо объекта — разбираем.
            clean, comment = _extract_comment(str(raw))
            for row in _parse_group(clean, None):
                if comment and not row.get("notes"):
                    row["notes"] = comment
                out.append(row)
            continue
        n = _num(raw.get("sets"), integer=True, lo=1, hi=MAX_SETS_PER_ROW)
        r = _num(raw.get("reps"), integer=True, lo=0, hi=MAX_REPS)
        w = _num(raw.get("weight"))
        if n is None or r is None:
            continue
        notes = _str(raw.get("notes") or raw.get("comment"), MAX_COMMENT)
        row = {
            "weight": w,
            "sets": int(n),
            "reps": int(r),
            "notes": notes or None,
        }
        # Дроп-сет: берём ТОЛЬКО явный флаг от ИИ. По падению веса цепочку не
        # догадываемся — пирамида 60 → 50 → 40 не дроп-сет, — поэтому без
        # поля drop/dropset строки остаются обычными подходами.
        drop = _drop_flag(raw)
        if drop:
            row["drop"] = drop
        out.append(row)
    return _normalize_drop_chain(out)


def _drop_flag(raw: dict) -> int:
    """Явный маркер дроп-сета из ответа ИИ: drop/dropset/drop_set/is_drop.

    ``drop: 1`` — ступень, на которой начался сброс веса; ``drop: 2`` —
    продолжение той же серии без отдыха. Булево ``true`` модель обычно ставит
    «это ступень дроп-сета» без уточнения роли — трактуем как продолжение
    (2), и если начала в цепочке нет, ``_normalize_drop_chain`` снимет маркер:
    лучше показать обычный подход, чем выдумать сброс веса.
    """
    for key in ("drop", "dropset", "drop_set", "is_drop"):
        if key not in raw:
            continue
        val = raw.get(key)
        if isinstance(val, bool):
            return 2 if val else 0
        try:
            n = int(val)
        except (TypeError, ValueError):
            continue
        if n in (1, 2):
            return n
    return 0


def _normalize_drop_chain(rows: list) -> list:
    """Дроп-сет без пары — не дроп-сет.

    Уменьшение веса между группами — обычная практика (пирамида 60 → 50 → 40),
    поэтому по весам цепочку НЕ догадываемся: маркер должен прийти явно
    (стрелка в заметке → ``drop`` от парсера, либо поле drop/dropset от ИИ).
    Единственное, что здесь делаем, — снимаем одиночные маркеры-сироты: ступень
    drop=1 без продолжения и drop=2 без начала не значат ничего.
    """
    for i, row in enumerate(rows):
        prev = rows[i - 1] if i else None
        if row.get("drop") == 1 and not (i + 1 < len(rows) and rows[i + 1].get("drop") == 2):
            row.pop("drop", None)
        elif row.get("drop") == 2 and not (prev and prev.get("drop") in (1, 2)):
            row.pop("drop", None)
    return rows


def _normalize_exercise(raw: Any) -> Optional[dict]:
    if not isinstance(raw, dict):
        return None
    name = _str(raw.get("name") or raw.get("exercise_name"), 120)
    if not name:
        return None
    scheme = _normalize_sets(raw.get("sets") or raw.get("sets_scheme"))
    mg = _str(raw.get("muscle_group"), 32).lower()
    lg = _str(raw.get("lift_group"), 32).lower()
    notes = _str(raw.get("notes") or raw.get("comment"), MAX_COMMENT)
    item = {
        "name": name,
        "muscle_group": mg if mg in MUSCLE_GROUPS else None,
        "lift_group": lg if lg in LIFT_GROUPS else None,
        "is_accessory": bool(raw.get("is_accessory")) and not any(s["weight"] for s in scheme),
        "notes": notes or None,
        "sets_scheme": scheme,
    }
    return item


def normalize_ai_note(data: Any, *, raw_text: str = "") -> list:
    """Ответ ИИ → список системных тренировок (DiarySessionCreate-совместимые).

    Ничего не пишет в БД. Устойчив к типичным «вольностям» модели: обёртка
    `workouts`/`sessions`/`data`, одиночный объект вместо списка, лишние поля.
    """
    if isinstance(data, list):
        blocks = data
    elif isinstance(data, dict):
        blocks = None
        for key in ("workouts", "sessions", "trainings", "data", "items", "result"):
            if isinstance(data.get(key), list):
                blocks = data[key]
                break
        if blocks is None:
            blocks = [data]
    else:
        blocks = []

    out = []
    for block in blocks[:50]:
        if not isinstance(block, dict):
            continue
        exercises = []
        for e in list(block.get("exercises") or block.get("items") or [])[:MAX_EXERCISES]:
            card = _normalize_exercise(e)
            if card and (card["sets_scheme"] or card["is_accessory"]):
                exercises.append(card)
        if not exercises:
            continue
        out.append({
            "client_name": _str(block.get("client_name") or block.get("client"), 120) or None,
            "date": _coerce_date(block.get("date") or block.get("workout_date")),
            "title": _str(block.get("title"), 80) or None,
            "notes": _str(block.get("notes") or block.get("comment"), 2000) or None,
            "raw_input": (raw_text or "")[:4000] or None,
            "source_input": "note_ai",
            "exercises": exercises,
        })
    return out


# ---------------------------------------------------------------------------
# Офлайн-парсер (fallback на недоступность ИИ + baseline для unit-тестов)
# ---------------------------------------------------------------------------
_DATE_LINE = re.compile(
    r"^\s*(?:клиент\s*[:—-]?\s*)?"
    r"(?P<date>\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})"
    r"(?P<tail>.*)$", re.I)
_DATE_IN_LINE = re.compile(
    r"(?P<date>\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})")
# «3x15», «3х15 (легко)», «3x8-12», «3 подходa по 12»
_SET_PART = re.compile(
    r"^\s*(?P<sets>\d{1,3})\s*(?:подход\w*\s*)?[xх×*]\s*"
    r"(?P<reps>\d{1,3})(?:\s*[-–]\s*\d{1,3})?\s*$", re.I)
_SET_WORDS = re.compile(
    r"^\s*(?P<sets>\d{1,3})\s*подход\w*\s*(?:по\s*)?(?P<reps>\d{1,3})\s*(?:повтор\w*)?\s*$", re.I)
# «100х5х3» = вес × повторы × подходы (гимназическая скоропись).
_SET_TRIPLE = re.compile(
    r"^\s*(?P<w>\d+(?:[.,]\d+)?)\s*[xх×*]\s*(?P<reps>\d{1,3})\s*[xх×*]\s*(?P<sets>\d{1,3})\s*$", re.I)
# «12/10/8» — три подхода с разным числом повторов.
_REPS_LIST = re.compile(r"^\s*\d{1,3}(?:\s*/\s*\d{1,3})+\s*$")
# Время вместо повторов: «3 подхода по 40 секунд», «40 сек», «2 мин».
# Такие строки не превращаются в подходы (в схеме нет времени), но и не
# теряются: текст уходит в комментарий упражнения.
_TIME_SET = re.compile(
    r"^\s*(?:\d{1,3}\s*(?:подход\w*\s*)?(?:по\s*)?)?"
    r"\d{1,3}(?:[.,]\d+)?\s*(?:сек\w*|с|мин\w*|min|sec)\s*$", re.I)
# «36 — …», «36кг — …», «36: …»
_WEIGHT_ROW = re.compile(
    r"^\s*(?P<weight>\d+(?:[.,]\d+)?)\s*(?:кг|kg)?\s*[—–\-:]\s*(?P<body>.+)$", re.I)
# «36 кг 1х15» (без тире)
_WEIGHT_KG_ROW = re.compile(
    r"^\s*(?P<weight>\d+(?:[.,]\d+)?)\s*(?:кг|kg)\s*[—–\-:]?\s*(?P<body>.+)$", re.I)
# Дроп-сет: «16 — 1x15 -> 10 — 1x20», «16 → 10 — 1x15», «1x15; -> 1x20».
# Стрелка — единственный надёжный маркер сброса веса внутри упражнения.
_DROP_ARROW = re.compile(r"(?:-{1,2}>|={1,2}>|→|⇒|➔|➜|⟶|↘|>>|›)")
# Словесный маркер: «дроп», «дропсет», «дроп-сет», «drop».
_DROP_WORD = re.compile(r"^\s*(?:дроп[-\s]?сет\w*|дроп\w*|drop[-\s]?set\w*|drop\w*)"
                        r"\s*(?:на\s*)?[:—–-]?\s*", re.I)
# «Подъём гантелей на бицепс: 16 — 1x15» — название и подходы в одной строке.
_NAMED_ROW = re.compile(r"^\s*(?P<name>[^:]{2,120}?)\s*:\s*(?P<body>\S.*)$")


def _extract_comment(text: str) -> tuple:
    """«1x20 (с помощью в конце)» → ('1x20', 'с помощью в конце')."""
    s = (text or "").strip()
    comment = ""
    # Берём последнюю скобочную группу в конце строки.
    m = re.search(r"\(([^()]*)\)\s*$", s)
    if m:
        comment = m.group(1).strip()
        s = s[:m.start()].strip()
    return s, comment[:MAX_COMMENT]


def _weight_of(raw: str) -> Optional[float]:
    try:
        w = float(str(raw).replace(",", "."))
    except (TypeError, ValueError):
        return None
    return w if 0 <= w <= MAX_WEIGHT else None


def parse_set_row(line: str, weight: Optional[float] = None) -> list:
    """Одна строка «45 — 1x20; 3x15; 1x25 (с помощью)» → группы подходов.

    Возвращает [{'weight','sets','reps','notes'}] и, для дроп-сетов, поле
    ``drop``: 1 — ступень, с которой начался сброс веса, 2 — следующая ступень
    той же серии (тот же подход без отдыха, но легче). Комментарий привязан к
    конкретной группе, а не ко всей строке.
    """
    text = (line or "").strip()
    if not text:
        return []
    # Стрелка (-> → ⇒ ↘ …) — единственный надёжный маркер дроп-сета: внутри
    # упражнения сбросили вес и продолжили подход. Разбираем такую строку
    # по звеньям, а не как обычный список групп.
    if _DROP_ARROW.search(text) or _DROP_WORD.match(text):
        return _parse_body(text, weight)
    m = _WEIGHT_ROW.match(text) or _WEIGHT_KG_ROW.match(text)
    if not m:
        if weight is not None:
            return _parse_body(text, weight)
        # Без веса: «3x15» — подходы без отягощения (подтягивания, пресс).
        triple = _SET_TRIPLE.match(text)
        if triple:
            w = _weight_of(triple.group("w"))
            return [{
                "weight": w,
                "sets": int(triple.group("sets")),
                "reps": int(triple.group("reps")),
                "notes": _extract_comment(text)[1] or None,
            }] if w is not None else []
        return _parse_weightless(text)
    own = _weight_of(m.group("weight"))
    if own is None:
        return []
    return _parse_body(m.group("body"), own)


def _parse_body(body: str, weight: Optional[float]) -> list:
    """Тело строки подходов: группы через ';' и звенья дроп-сета через стрелку.

    «1x15; -> 10 — 1x20» → 2 группы, вторая помечена drop=2: это один подход,
    внутри которого тренер сбросил вес. Вес, указанный внутри звена, главнее
    унаследованного, но не «протекает» в соседние группы без стрелки.
    """
    pieces: list = []          # [{"rows": [...], "linked": bool}]
    pending_weight = weight
    link_next = False          # стрелка стояла непосредственно перед этим куском
    parts = re.split(r"\s*[;|]\s*|\s*,\s*(?=\d+\s*[xх×*])", body)
    for part in parts:
        for idx, chunk in enumerate(_DROP_ARROW.split(part)):
            if idx > 0:
                # Между предыдущим и этим куском была стрелка — звено цепочки.
                link_next = True
            chunk = chunk.strip()
            if not chunk:
                continue
            word = _DROP_WORD.match(chunk)
            if word:
                link_next = True
                chunk = chunk[word.end():].strip()
                if not chunk:
                    continue
            # «16 → 10 — 1x15»: звено из одного числа — это вес, а не повторы.
            if re.fullmatch(r"\d{1,4}(?:[.,]\d+)?", chunk):
                bare = _weight_of(chunk)
                if bare is not None:
                    pending_weight = bare
                continue
            m = _WEIGHT_ROW.match(chunk) or _WEIGHT_KG_ROW.match(chunk)
            if m:
                own = _weight_of(m.group("weight"))
                if own is not None:
                    pending_weight = own
                    chunk = m.group("body")
            rows = _parse_group(chunk, pending_weight)
            if not rows:
                continue
            pieces.append({"rows": rows, "linked": link_next})
            link_next = False
            if len(pieces) >= MAX_SET_ROWS:
                break
        if len(pieces) >= MAX_SET_ROWS:
            break

    return _mark_drop_chain(pieces)


def _mark_drop_chain(pieces: list) -> list:
    """Помечает ступени дроп-сета: предыдущая группа — drop=1, новая — drop=2.

    Если у предыдущего звена подходов нет (тренер написал только вес), цепочка
    не помечается: дроп-сета без записанных повторов в данных нет, а
    придумывать строки нельзя.
    """
    for i, piece in enumerate(pieces):
        if not piece["linked"] or i == 0:
            continue
        prev = pieces[i - 1]
        if not prev["rows"] or not piece["rows"]:
            continue
        for row in prev["rows"]:
            row.setdefault("drop", 1)
        for row in piece["rows"]:
            row["drop"] = 2
    out = []
    for piece in pieces:
        out.extend(piece["rows"])
    return out[:MAX_SET_ROWS]


def _parse_group(part: str, weight: Optional[float]) -> list:
    clean, comment = _extract_comment(part)
    clean = clean.strip()
    if not clean:
        return []
    # «12/10/8» — каждый элемент отдельный подход (sets=1).
    if _REPS_LIST.match(clean):
        rows = []
        for r in re.split(r"\s*/\s*", clean)[:MAX_SET_ROWS]:
            if r.isdigit() and 0 <= int(r) <= MAX_REPS:
                rows.append({"weight": weight, "sets": 1, "reps": int(r),
                             "notes": comment or None})
        return rows
    m = _SET_PART.match(clean) or _SET_WORDS.match(clean)
    if not m:
        # «15 повторов» без подходов — трактуем как 1 подход.
        only_reps = re.match(r"^\s*(\d{1,3})\s*(?:повтор\w*)?\s*$", clean, re.I)
        if only_reps and 0 <= int(only_reps.group(1)) <= MAX_REPS:
            return [{"weight": weight, "sets": 1, "reps": int(only_reps.group(1)),
                     "notes": comment or None}]
        return []
    n, r = int(m.group("sets")), int(m.group("reps"))
    if not (1 <= n <= MAX_SETS_PER_ROW and 0 <= r <= MAX_REPS):
        return []
    return [{"weight": weight, "sets": n, "reps": r, "notes": comment or None}]


def _parse_weightless(line: str) -> list:
    """Строка подходов без веса: «3x15», «3 подхода по 15», «15/12/10»."""
    clean, comment = _extract_comment(line)
    clean = clean.strip()
    if _REPS_LIST.match(clean):
        rows = []
        for r in re.split(r"\s*/\s*", clean)[:MAX_SET_ROWS]:
            if r.isdigit() and 0 <= int(r) <= MAX_REPS:
                rows.append({"weight": None, "sets": 1, "reps": int(r),
                             "notes": comment or None})
        return rows
    m = _SET_PART.match(clean) or _SET_WORDS.match(clean)
    if not m:
        return []
    n, r = int(m.group("sets")), int(m.group("reps"))
    if not (1 <= n <= MAX_SETS_PER_ROW and 0 <= r <= MAX_REPS):
        return []
    return [{"weight": None, "sets": n, "reps": r, "notes": comment or None}]


def _clean_client_name(tail: str) -> Optional[str]:
    s = (tail or "").strip(" \t,:;—–-–")
    s = re.sub(r"^\s*(клиент|подопечный|спортсмен)\s*[:—-]?\s*", "", s, flags=re.I)
    s = re.sub(r"^[,:;—–-]+|[,:;—–-]+$", "", s).strip()
    # «Иван Иванов, тренировка ног» — имя до первой запятой, но не обрезаем
    # нормальные ФИО с дефисом.
    return s[:120] or None


def fallback_parse_notes(text: str) -> list:
    """Детерминированный разбор заметок без ИИ (оба варианта записи).

    Вариант A: дата в отдельной строке.
    Вариант B: «Имя клиента, 02.11.26» / «02.11.26 Имя клиента».
    Несколько тренировок в одном тексте → несколько записей.
    """
    lines = (text or "").splitlines()
    workouts: list = []
    cur: Optional[dict] = None
    last_ex: Optional[dict] = None
    # Имя клиента может идти отдельной строкой ПЕРЕД датой:
    # «Иван Петров\n03.11.2026\nПрисед...». Запоминаем «похожую на ФИО» строку
    # и привязываем её к следующей начатой тренировке.
    pending_name: Optional[str] = None

    def push():
        nonlocal cur
        if cur and cur["exercises"]:
            # Пустые группы подходов не сохраняем: в статистику попадают только
            # реально распознанные выполненные подходы. Исключение — упражнение
            # с комментарием (например, планка «3 подхода по 40 секунд»): текст
            # важнее, чем отсутствие схемы.
            cur["exercises"] = [e for e in cur["exercises"]
                                if e["sets_scheme"] or e["is_accessory"] or e.get("notes")]
            if cur["exercises"]:
                workouts.append(cur)
        cur = None

    for i, raw_line in enumerate(lines):
        line = raw_line.rstrip()
        if not line.strip():
            continue
        stripped = line.strip()
        # --- Строка-подсказка имени клиента перед датой ----------------------
        # «Иван Петров» отдельной строкой: это имя, если за ней (следующая
        # непустая строка) идёт дата. Иначе это название упражнения.
        if pending_name is None and stripped and len(stripped) <= 60 and (
                cur is None or cur.get("exercises")):
            nxt = None
            for nx in lines[i + 1:]:
                if nx.strip():
                    nxt = nx.strip()
                    break
            looks_like_name = (
                len(stripped.split()) <= 4
                and not re.search(r"[xх×*]|—|–|,|;|:", stripped)
                and not _DATE_LINE.match(stripped)
                and bool(re.match(r"^[А-ЯЁA-Z][а-яёa-z]+(?:\s+[А-ЯЁA-Z][а-яёa-z]+)*$", stripped))
                and nxt and bool(_DATE_LINE.match(nxt))
            )
            if looks_like_name:
                pending_name = _clean_client_name(stripped)
                continue
        # --- Новая дата / заголовок с датой ---------------------------------
        m = _DATE_LINE.match(stripped)
        is_date_line = bool(m) and len(stripped) <= 120
        # Строка подходов не может быть заголовком: в ней есть '—' и NxR.
        if is_date_line and _WEIGHT_ROW.match(stripped):
            is_date_line = False
        if is_date_line:
            push()
            tail = m.group("tail").strip(" \t,:;—–-")
            client = _clean_client_name(tail)
            # «Иван 02.11.26»: дата не в начале строки — имя перед ней.
            prefix = stripped[:m.start("date")].strip(" \t,:;—–-")
            if prefix and not client:
                client = _clean_client_name(prefix)
            if not client and pending_name:
                client = _clean_client_name(pending_name)
            pending_name = None
            cur = {
                "client_name": client,
                "date": _coerce_date(m.group("date")),
                "title": None,
                "notes": None,
                "raw_input": (text or "")[:4000] or None,
                "source_input": "note_fallback",
                "exercises": [],
            }
            last_ex = None
            continue
        # Дата в середине строки («Тренировка Ивана 02.11.26») — тоже заголовок,
        # если в строке нет формата подходов.
        m2 = _DATE_IN_LINE.search(stripped)
        if m2 and not _WEIGHT_ROW.match(stripped) and len(stripped) <= 120:
            before = stripped[:m2.start()].strip(" \t,:;—–-")
            after = stripped[m2.end():].strip(" \t,:;—–-")
            if not re.search(r"\d+\s*[xх×*]\s*\d+", stripped):
                push()
                name = (_clean_client_name(before) or _clean_client_name(after)
                        or _clean_client_name(pending_name))
                pending_name = None
                cur = {
                    "client_name": name,
                    "date": _coerce_date(m2.group("date")),
                    "title": None, "notes": None,
                    "raw_input": (text or "")[:4000] or None,
                    "source_input": "note_fallback",
                    "exercises": [],
                }
                last_ex = None
                continue
        if cur is None:
            cur = {
                "client_name": None, "date": None, "title": None, "notes": None,
                "raw_input": (text or "")[:4000] or None,
                "source_input": "note_fallback", "exercises": [],
            }
        # --- Название и подходы в одной строке --------------------------------
        # «Подъём гантелей на бицепс: 16 — 1x15; -> 10 — 1x20» — тренер пишет
        # так, когда экономит место. Разделяем по первому двоеточию: слева
        # название, справа строка подходов. Двоеточие внутри подхода
        # («16: 1x15») не считается — там после него сразу цифры.
        named = _NAMED_ROW.match(stripped)
        if named and not _WEIGHT_ROW.match(stripped):
            ex_name = named.group("name").strip().lstrip("•-*—– ").strip()
            ex_body = named.group("body").strip()
            if (ex_name and len(ex_name) >= 3 and re.search(r"[а-яёa-z]", ex_name, re.I)
                    and not re.match(r"^\d", ex_name)):
                named_rows = parse_set_row(ex_body)
                if named_rows:
                    last_ex = {
                        "name": ex_name[:120],
                        "muscle_group": None,
                        "lift_group": None,
                        "is_accessory": False,
                        "notes": _extract_comment(stripped)[1] or None,
                        "sets_scheme": named_rows[:MAX_SET_ROWS],
                    }
                    cur["exercises"].append(last_ex)
                    continue
                # «Планка: 3 подхода по 40 секунд» — подходам в схеме нечего
                # хранить (нет повторов), но факт упражнения терять нельзя:
                # пишем строку целиком в комментарий упражнения.
                if _TIME_SET.match(ex_body):
                    last_ex = {
                        "name": ex_name[:120],
                        "muscle_group": None,
                        "lift_group": None,
                        "is_accessory": True,
                        "notes": ex_body.strip()[:MAX_COMMENT],
                        "sets_scheme": [],
                    }
                    cur["exercises"].append(last_ex)
                    continue
        # --- Строка подходов --------------------------------------------------
        rows = parse_set_row(stripped)
        if rows:
            if last_ex is None:
                # Подходы without упражнения: создаём карточку «Упражнение»,
                # чтобы не потерять факт (тренер поправит в предпросмотре).
                last_ex = {"name": "Упражнение", "muscle_group": None,
                           "lift_group": None, "is_accessory": False,
                           "notes": None, "sets_scheme": []}
                cur["exercises"].append(last_ex)
            last_ex["sets_scheme"].extend(rows[:max(0, MAX_SET_ROWS - len(last_ex["sets_scheme"]))])
            continue
        # --- Время вместо повторов («Планка: 3 подхода по 40 секунд») ---------
        # В схеме подходов нет поля времени, поэтому строку не выбрасываем, а
        # сохраняем как комментарий упражнения — тренер увидит её в истории.
        if _TIME_SET.match(stripped) and last_ex is not None:
            note = stripped.strip()[:MAX_COMMENT]
            last_ex["notes"] = f"{last_ex['notes']}; {note}" if last_ex.get("notes") else note
            continue
        # --- Строка упражнения ------------------------------------------------
        name, comment = _extract_comment(stripped)
        name = name.strip().lstrip("•-*—– ").strip()
        if not name:
            continue
        # Строка с одними цифрами/служебный мусор не считаем упражнением.
        if not re.search(r"[а-яёa-z]", name, re.I):
            continue
        last_ex = {
            "name": name[:120],
            "muscle_group": None,
            "lift_group": None,
            "is_accessory": False,
            "notes": comment or None,
            "sets_scheme": [],
        }
        cur["exercises"].append(last_ex)
    push()
    return workouts[:50]


# ---------------------------------------------------------------------------
# Склейка синонимов и вариаций (после ИИ и после офлайн-разбора)
# ---------------------------------------------------------------------------
def consolidate_workouts(workouts: list, catalog: Optional[Iterable[dict]] = None) -> tuple:
    """Нормализует названия упражнений внутри каждой тренировки.

    Возвращает ``(workouts, merges)``, где ``merges`` — список
    ``{"date", "name", "merged": [другие написания]}``: тренер видит в
    предпросмотре, что импорт склеил «отведение голени назад в кроссовере» и
    «отведение в кроссовере» в одно упражнение.

    Вариации НЕ склеиваются: у «сгибание голени лёжа в паузу» появляется
    ``variation_of`` = «сгибание голени лёжа». Это разные упражнения, но
    связанные — статистика и подбор весов работают по базе.
    """
    try:
        import exercise_names as en
    except Exception:                                  # модуль всегда рядом
        return workouts, []
    index = en.build_alias_index(catalog or [])
    out = []
    merges = []
    for w in workouts or []:
        item = dict(w)
        item["exercises"], found = en.consolidate(item.get("exercises") or [], index)
        out.append(item)
        for merge in found:
            merges.append({"date": item.get("date"), **merge})
    return out, merges


def preview_workouts(workouts: list) -> list:
    """Компактный предпросмотр для UI: считает подходы/тоннаж по записи."""
    out = []
    for w in workouts or []:
        exs = []
        for e in w.get("exercises") or []:
            rows = e.get("sets_scheme") or []
            exs.append({
                "name": e.get("name"),
                "notes": e.get("notes"),
                "sets_scheme": rows,
                "sets_count": sum(int(r.get("sets") or 0) for r in rows),
                "tonnage": round(sum(float(r.get("weight") or 0) * float(r.get("reps") or 0)
                                     * int(r.get("sets") or 0) for r in rows)),
            })
        out.append({
            "client_name": w.get("client_name"),
            "date": w.get("date"),
            "title": w.get("title"),
            "notes": w.get("notes"),
            "source_input": w.get("source_input"),
            "exercises": exs,
            "exercise_count": len(exs),
            "sets_count": sum(x["sets_count"] for x in exs),
            "tonnage": round(sum(x["tonnage"] for x in exs)),
        })
    return out


def merge_ai_with_fallback(ai_workouts: list, fallback: list) -> list:
    """Если ИИ потерял дату/комментарии/группы — аккуратно дополняем офлайном.

    Приоритет всегда у ИИ (он понимает смысл), но для каждой тренировки:
      - пустая date берётся из fallback;
      - потерянный client_name берётся из fallback;
      - если ИИ слил несколько групп в одну, а fallback нашёл больше групп —
        берём разбор fallback для ЭТОГО упражнения (сохраняя имя ИИ);
      - комментарии из fallback дописываются, если ИИ их не вернул.
    """
    if not ai_workouts:
        return fallback
    out = [dict(w) for w in ai_workouts]
    for idx, w in enumerate(out):
        fb = fallback[idx] if idx < len(fallback) else {}
        if not w.get("date") and fb.get("date"):
            w["date"] = fb["date"]
        if not w.get("client_name") and fb.get("client_name"):
            w["client_name"] = fb["client_name"]
        if not w.get("title") and fb.get("title"):
            w["title"] = fb["title"]
        fb_by_name = {}
        for e in fb.get("exercises") or []:
            fb_by_name[(e.get("name") or "").strip().lower()] = e
        exs = []
        for e in w.get("exercises") or []:
            ee = dict(e)
            fbe = fb_by_name.get((ee.get("name") or "").strip().lower())
            if fbe:
                ai_rows = ee.get("sets_scheme") or []
                fb_rows = fbe.get("sets_scheme") or []
                if len(fb_rows) > len(ai_rows):
                    ee["sets_scheme"] = [dict(r) for r in fb_rows]
                else:
                    for i, row in enumerate(ai_rows):
                        if i < len(fb_rows) and not row.get("notes") and fb_rows[i].get("notes"):
                            row = dict(row)
                            row["notes"] = fb_rows[i]["notes"]
                            ai_rows[i] = row
                    ee["sets_scheme"] = ai_rows
                if not ee.get("notes") and fbe.get("notes"):
                    ee["notes"] = fbe["notes"]
            exs.append(ee)
        w["exercises"] = exs
    return out


def within_allowed_date(iso: Optional[str]) -> Optional[str]:
    """Серверная проверка даты импорта: не старше 2000 г., не будущее > +7 дн.

    Невалидная/отсутствующая дата → сегодня; слишком старая → 2000-01-01
    (граница, а не «сегодня» — иначе дата тихо подменялась бы); далёкое
    будущее → сегодня + 7 дней.
    """
    if not iso:
        return datetime.now(timezone.utc).date().isoformat()
    try:
        d = date.fromisoformat(iso)
    except (TypeError, ValueError):
        return datetime.now(timezone.utc).date().isoformat()
    today = datetime.now(timezone.utc).date()
    if d < date(2000, 1, 1):
        return date(2000, 1, 1).isoformat()
    if d > today + timedelta(days=7):
        return (today + timedelta(days=7)).isoformat()
    return d.isoformat()
