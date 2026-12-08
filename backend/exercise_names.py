"""
TrainWithBrain — нормализация названий упражнений (синонимы и вариации).

Зачем модуль нужен
------------------
Тренер пишет заметки свободным текстом, и одно упражнение попадает в историю
под разными именами::

    «отведение голени назад в кроссовере»  ~  «отведение в кроссовере»

При этом реальные вариации одного движения склеивать НЕЛЬЗЯ::

    «сгибание голени лёжа»  ≠  «сгибание голени лёжа в паузу»

Поэтому здесь две принципиально разные операции:

* ``compare_names(a, b)`` → ``same`` (одно и то же упражнение) /
  ``variation`` (одно — вариация другого) / ``different`` (разные);
* ``variation_base(name)`` → («сгибание голени лёжа», «в паузу») — отделяет
  модификатор, чтобы вариация осталась ОТДЕЛЬНЫМ упражнением, но была
  привязана к родителю;
* ``consolidate(exercises)`` — склейка одинаковых названий внутри тренировки.

Модуль намеренно чистый: без БД, без сети, без импортов из server.py. На нём
строятся и импорт заметок, и подсказки в конструкторе упражнения, и unit-тесты.

Правила сравнения (по возрастанию строгости)
--------------------------------------------
1. Совпали нормализованные названия → ``same``.
2. Оба названия — известные синонимы одного упражнения (таблица алиасов или
   поле ``aliases`` в каталоге) → ``same``.
3. Совпали значимые слова → ``same``.
4. Одно название — «подпоследовательность» другого (тот же порядок слов, но
   короче) → смотрим на лишние слова:

   - есть маркер вариации (пауза, темп, хват, угол, сумо, дроп-сет…) →
     ``variation``;
   - лишних слов слишком много (> 3) → ``different`` (осторожность);
   - иначе → ``same`` (уточнение снаряда/анатомии не создаёт новое
     упражнение: «отведение голени назад в кроссовере» = «отведение в
     кроссовере»).

Всё, что не подошло под правила, — ``different``. Лучше показать тренеру две
строки, чем молча слить два разных упражнения в статистике.
"""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher
from typing import Iterable, Optional

MAX_NAME = 120

# ---------------------------------------------------------------------------
# Нормализация
# ---------------------------------------------------------------------------
# Предлоги и служебные слова: на сравнение не влияют.
NOISE_TOKENS = frozenset({
    "в", "во", "на", "с", "со", "к", "ко", "по", "за", "из", "для", "и",
    "от", "до", "у", "о", "об", "под", "над", "при", "же", "the", "of",
})

_TOKEN_RE = re.compile(r"[a-zа-я0-9]+(?:[.,][0-9]+)?", re.I)


def normalize_name(raw: Optional[str]) -> str:
    """Название → сравнимый ключ: нижний регистр, ё=е, без пунктуации."""
    s = unicodedata.normalize("NFKC", str(raw or "")).lower().replace("ё", "е")
    s = re.sub(r"[‐-‒–—―]", " ", s)
    s = re.sub(r"[^0-9a-zа-я]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def name_tokens(raw: Optional[str]) -> tuple:
    """Значимые слова названия (без предлогов), в исходном порядке."""
    tokens = [t for t in _TOKEN_RE.findall(normalize_name(raw))]
    return tuple(t for t in tokens if t not in NOISE_TOKENS)


def _is_subsequence(short: tuple, long_: tuple) -> bool:
    """Все слова ``short`` встречаются в ``long_`` в том же порядке."""
    if not short:
        return False
    it = iter(long_)
    return all(tok in it for tok in short)


# ---------------------------------------------------------------------------
# Маркеры вариаций
# ---------------------------------------------------------------------------
# Если лишние слова названия попадают под эти шаблоны — это ДРУГОЕ упражнение
# (вариация), а не опечатка в названии.
_VARIATION_MARKERS = tuple(re.compile(p) for p in (
    r"\bпауз\w*",
    r"\bтемп\w*",
    r"\bмедленн\w*",
    r"\bбыстр\w*",
    r"\bнегатив\w*",
    r"\bчастичн\w*",
    r"\bполовин\w*",
    r"\bамплитуд\w*",
    r"\bостановк\w*",
    r"\bдроп\w*",
    r"\bчитинг\w*",
    r"\bпиков\w*",
    r"\bсокращен\w*",
    r"\bхват\w*",
    r"\bузк\w*",
    r"\bширок\w*",
    r"\bобратн\w*",
    r"\bнейтральн\w*",
    r"\bразнохват\w*",
    r"\bнаклон\w*",
    r"\bугол\w*",
    r"\bскамь\w*",
    r"\bсумо\b",
    r"\bклассическ\w*",
    r"\bгакк\w*",
    r"\bсмит\w*",
    r"\bболгарск\w*",
    r"\bпоочередн\w*",
    r"\bпопеременн\w*",
    r"\bодной\s+рукой\b",
    r"\bодной\s+ногой\b",
    r"\bдвумя\s+руками\b",
    r"\bголов\w*",
    # положение тела: «сгибание ног сидя» и «сгибание ног лёжа» — разные тренажёры
    r"^\s*(?:сидя|стоя|лежа)\b",
    r"\b(?:сидя|стоя|лежа)\s*$",
    r"\b1[.,]5\b",
))

# Хвостовые модификаторы: «сгибание голени лёжа **в паузу**».
# Список намеренно узкий и привязан к концу названия, чтобы не разрезать
# «жим лёжа» на «жим» + «лёжа».
_TRAILING_VARIATION = tuple(re.compile(p) for p in (
    r"\s+в\s+паузу$",
    r"\s+с\s+пауз\w*$",
    r"\s+пауза$",
    r"\s+в\s+темпе$",
    r"\s+с\s+темп\w*$",
    r"\s+медленн\w*$",
    r"\s+негатив\w*$",
    r"\s+с\s+остановк\w*$",
    r"\s+с\s+задержк\w*$",
    r"\s+дроп\s*сет\w*$",
    r"\s+дропсет\w*$",
    r"\s+читинг\w*$",
    r"\s+пиков\w+\s+сокращен\w*$",
    r"\s+частичн\w+\s+амплитуд\w*$",
    r"\s+в\s+пол\s*амплитуд\w*$",
    # Хват и угол наклона — тоже модификатор, а не отдельное движение:
    # «жим лёжа узким хватом» — вариация «жим лёжа».
    r"\s+(?:\S+\s+)?\S*хват\w*$",
    r"\s+на\s+наклонн\w*(?:\s+скамь\w*)?$",
    r"\s+на\s+обратн\w+\s+наклон\w*$",
))


def _has_variation_marker(tokens: Iterable[str]) -> bool:
    text = " ".join(tokens)
    return any(p.search(text) for p in _VARIATION_MARKERS)


def variation_base(raw: Optional[str]) -> tuple:
    """«Сгибание голени лёжа в паузу» → («Сгибание голени лёжа», «в паузу»).

    Возвращает (base, label). Если хвостового модификатора нет или база
    получается слишком короткой («жим лёжа» → «жим») — (None, None).
    """
    name = str(raw or "").strip()
    if len(name) < 6:
        return None, None
    low = name.lower().replace("ё", "е")
    for pat in _TRAILING_VARIATION:
        m = pat.search(low)
        if not m:
            continue
        base = name[:m.start()].strip(" ,;:-–—")
        label = name[m.start():].strip(" ,;:-–—")
        # База должна остаться осмысленной: минимум два слова и 4+ символа.
        if len(base) < 4 or len(name_tokens(base)) < 2:
            continue
        if not label:
            continue
        return base[:MAX_NAME], label[:40]
    return None, None


# ---------------------------------------------------------------------------
# Таблица синонимов встроенного справочника
# ---------------------------------------------------------------------------
# Ключ — slug упражнения, значения — как это же упражнение пишут в заметках.
# Синонимы попадают в документ каталога (поле aliases) при сидировании, поэтому
# резолвинг названий остаётся data-driven: тренер может добавить свои алиасы
# через конструктор упражнения.
BUILTIN_ALIASES = {
    "back-squat": [
        "приседания", "присед", "приседания со штангой на спине", "спина присед",
        "классические приседания", "приседания со штангой",
    ],
    "front-squat": ["фронтальные приседания", "фронт присед", "присед на груди"],
    "bench-press": [
        "жим лёжа", "жим лежа", "жим штанги лёжа", "жим штанги лежа",
        "жим", "классический жим", "жим на горизонтальной скамье",
    ],
    "incline-bench-press": [
        "жим лёжа на наклонной", "жим на наклонной", "жим на наклонной скамье",
        "жим штанги на наклонной", "наклонный жим",
    ],
    "deadlift": ["становая", "становая тяга", "становая тяга классическая",
                 "тяга с пола", "становка"],
    "romanian-deadlift": ["румынская тяга", "румынка", "рдл", "rdl"],
    "overhead-press": [
        "жим стоя", "армейский жим", "жим штанги стоя", "жим с груди стоя",
        "жим стоя (армейский)", "жим стоя армейский",
    ],
    "barbell-row": [
        "тяга штанги в наклоне", "тяга штанги к поясу", "тяга в наклоне",
    ],
    "pull-up": ["подтягивания", "подтягивания на перекладине", "подтягивания широким хватом"],
    "lat-pulldown": [
        "тяга верхнего блока", "верхний блок", "тяга блока сверху",
        "тяга верхнего блока к груди",
    ],
    "dumbbell-press": ["жим гантелей лёжа", "жим гантелей", "жим гантелей на горизонтальной скамье"],
    "dumbbell-row": ["тяга гантели одной рукой", "тяга гантели в наклоне", "тяга гантели"],
    "leg-press": ["жим ногами", "жим в тренажере ногами", "жим платформы"],
    "lunges": ["выпады", "выпады с гантелями", "выпады на месте"],
    "leg-curl": [
        "сгибание ног", "сгибание ног лёжа", "сгибание голени лёжа",
        "сгибание голени", "сгибание ног в тренажере",
    ],
    "leg-extension": ["разгибание ног", "разгибание голени", "разгибание ног сидя"],
    "calf-raise": ["подъёмы на носки", "подъемы на носки", "подъем на носки", "носки"],
    "biceps-curl": [
        "подъём на бицепс", "подъем на бицепс", "сгибание рук на бицепс",
        "подъем гантелей на бицепс", "подъём гантелей на бицепс", "бицепс",
        "подъем штанги на бицепс",
    ],
    "triceps-pushdown": [
        "разгибание на трицепс", "трицепс на блоке", "разгибание рук на блоке",
        "тяга блока на трицепс", " pushdown".strip(),
    ],
    "lateral-raise": ["махи в стороны", "махи гантелями в стороны", "разведения гантелей"],
    "face-pull": ["тяга к лицу", "фейс пул", "face pull"],
    "plank": ["планка", "планка на локтях"],
    "hanging-leg-raise": ["подъём ног в висе", "подъем ног в висе", "подъем ног"],
    "dips": ["отжимания на брусьях", "брусья", "отжимания на брусьях с весом"],
    "squat-competition": ["присед соревновательный", "соревновательный присед"],
    "squat-paused": ["присед с паузой", "приседания с паузой", "паузный присед"],
    "bench-no-legs": ["жим лёжа без ног", "жим без ног"],
    "close-grip-bench": ["жим узким хватом", "жим лежа узким хватом", "узкий жим"],
    "deadlift-competition": ["становая тяга соревновательная", "соревновательная тяга"],
}

# Нормализованный алиас → slug. Строится один раз при импорте модуля.
_ALIAS_INDEX = {
    normalize_name(alias): slug
    for slug, aliases in BUILTIN_ALIASES.items()
    for alias in aliases
    if normalize_name(alias)
}


def build_alias_index(exercises: Iterable[dict]) -> dict:
    """Индекс «нормализованное название/алиас → slug» по документам каталога.

    Учитываются и основные названия, и поле ``aliases`` — поэтому тренер,
    добавивший синоним в конструкторе, сразу получает склейку в импорте.
    """
    index: dict = dict(_ALIAS_INDEX)
    for ex in exercises or []:
        slug = ex.get("slug")
        name = ex.get("name")
        if not slug:
            continue
        key = normalize_name(name)
        if key:
            index.setdefault(key, slug)
        for alias in ex.get("aliases") or []:
            akey = normalize_name(alias)
            if akey:
                index.setdefault(akey, slug)
    return index


def alias_slug(raw: Optional[str], index: Optional[dict] = None) -> Optional[str]:
    """Slug упражнения, если название — известный синоним. Иначе None."""
    key = normalize_name(raw)
    if not key:
        return None
    return (index or _ALIAS_INDEX).get(key)


# ---------------------------------------------------------------------------
# Сравнение названий
# ---------------------------------------------------------------------------
SAME = "same"
VARIATION = "variation"
DIFFERENT = "different"


def compare_names(a: Optional[str], b: Optional[str], index: Optional[dict] = None) -> str:
    """Одно упражнение / вариация / разные. См. правила в docstring модуля."""
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return DIFFERENT
    if na == nb:
        return SAME

    slug_a, slug_b = alias_slug(a, index), alias_slug(b, index)
    if slug_a and slug_a == slug_b:
        return SAME
    # Оба названия — известные, но РАЗНЫЕ упражнения справочника: токены могут
    # пересекаться («приседания» ⊂ «фронтальные приседания»), но склеивать их
    # нельзя. Синонимы важнее эвристики по словам.
    if slug_a and slug_b and slug_a != slug_b:
        ta, tb = name_tokens(a), name_tokens(b)
        short, long_ = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
        if short and long_ and _is_subsequence(short, long_):
            extra = _extra_tokens(short, long_)
            if extra and _has_variation_marker(extra):
                return VARIATION
        return DIFFERENT

    ta, tb = name_tokens(a), name_tokens(b)
    if not ta or not tb:
        return DIFFERENT
    if ta == tb:
        return SAME

    forward = _is_subsequence(ta, tb)
    backward = _is_subsequence(tb, ta)
    if not (forward or backward):
        return DIFFERENT

    long_, short = (ta, tb) if len(ta) >= len(tb) else (tb, ta)
    extra = _extra_tokens(short, long_)
    if not extra:
        return SAME
    if _has_variation_marker(extra):
        return VARIATION
    # Уточнение из одного-трёх слов (снаряд, анатомия) не создаёт новое
    # упражнение. Длинный «хвост» — уже другое движение, не склеиваем.
    if len(extra) > 3:
        return DIFFERENT
    return SAME


def _extra_tokens(short: tuple, long_: tuple) -> tuple:
    """Слова ``long_``, которых нет в ``short`` (с учётом порядка и повторов)."""
    rest = list(long_)
    for tok in short:
        try:
            rest.remove(tok)
        except ValueError:
            pass
    return tuple(rest)


def similarity(a: Optional[str], b: Optional[str], index: Optional[dict] = None) -> float:
    """Похожесть названий 0..1 — для подсказок в конструкторе упражнения."""
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    verdict = compare_names(a, b, index)
    if verdict == SAME:
        return 0.97
    if verdict == VARIATION:
        return 0.9
    ta, tb = set(name_tokens(a)), set(name_tokens(b))
    jaccard = 0.0
    if ta or tb:
        jaccard = len(ta & tb) / len(ta | tb)
    ratio = SequenceMatcher(None, na, nb).ratio()
    # Основной вес — по словам: перестановка слов не должна «ломать» похожесть.
    return round(max(jaccard * 0.95, ratio * 0.85), 4)


def find_similar(raw: Optional[str], candidates: Iterable[dict],
                 limit: int = 5, index: Optional[dict] = None) -> list:
    """Кандидаты «возможно, это то же упражнение» для конструктора.

    ``candidates`` — документы каталога (name/slug/aliases). ``index`` —
    заранее построенный индекс синонимов (если он уже есть под рукой, не
    перестраиваем его на каждый вызов). Возвращает
    [{"id", "slug", "name", "score", "verdict", "reason"}] по убыванию похожести.
    """
    name = str(raw or "").strip()
    if len(name) < 2:
        return []
    candidates = list(candidates or [])
    if index is None:
        index = build_alias_index(candidates)
    out = []
    for ex in candidates or []:
        cand_name = ex.get("name") or ""
        if not cand_name:
            continue
        verdict = compare_names(name, cand_name, index)
        score = similarity(name, cand_name, index)
        if verdict == SAME:
            score = 1.0
        elif verdict == DIFFERENT and score < 0.62:
            continue
        out.append({
            "id": ex.get("id"),
            "slug": ex.get("slug"),
            "name": cand_name,
            "score": round(score, 4),
            "verdict": verdict,
            "reason": _reason(verdict, name, cand_name),
        })
        if len(out) >= 400:
            break
    out.sort(key=lambda x: (-x["score"], x["name"]))
    return out[:limit]


def _reason(verdict: str, a: str, b: str) -> str:
    if verdict == SAME:
        return "одно и то же упражнение"
    if verdict == VARIATION:
        return "вариация упражнения"
    return "похожее название"


# ---------------------------------------------------------------------------
# Склейка упражнений внутри одной тренировки
# ---------------------------------------------------------------------------
def _fix_drop_chain(rows: list) -> list:
    """Склейка двух записей не должна рождать фальшивый дроп-сет.

    Дроп-сет — это сброс веса внутри подхода. Если у первой записи серия
    оборвалась на «начале» (drop=1), а вторая запись начинается с «продолжения»
    (drop=2), после конкатенации они выглядели бы одной серией. Снимаем такие
    висячие маркеры: лучше показать два обычных подхода, чем выдумать дроп.
    """
    for i, row in enumerate(rows):
        prev = rows[i - 1] if i else None
        nxt = rows[i + 1] if i + 1 < len(rows) else None
        if row.get("drop") == 1 and not (nxt and nxt.get("drop") == 2):
            row.pop("drop", None)
        elif row.get("drop") == 2 and not (prev and prev.get("drop") in (1, 2)):
            row.pop("drop", None)
    return rows


def consolidate(exercises: list, index: Optional[dict] = None,
                limit: int = 40) -> tuple:
    """Склеивает одинаковые упражнения одной тренировки.

    Возвращает (exercises, merges). ``merges`` — список
    ``{"name", "merged": [другие написания]}`` для предупреждений в UI.

    Вариации НЕ склеиваются: «сгибание голени лёжа» и «сгибание голени лёжа
    в паузу» остаются двумя карточками, у второй проставляется
    ``variation_of`` = название базы.
    """
    merged: list = []
    merges: list = []
    for ex in exercises or []:
        name = (ex.get("name") or "").strip()
        if not name:
            continue
        target = None
        for kept in merged:
            if compare_names(name, kept.get("name"), index) == SAME:
                target = kept
                break
        if target is None:
            item = dict(ex)
            item["name"] = name[:MAX_NAME]
            merged.append(item)
            continue
        # Одно упражнение под другим именем: подходы дописываем в конец,
        # чтобы порядок выполнения в тренировке сохранился.
        # Чистим каждую запись ПООТДЕЛЬНОСТИ, до склейки: дроп-сет не может
        # переходить из одной записи в другую, иначе висячий маркер первой
        # записи «закроется» маркером второй и родится фальшивая серия.
        target["sets_scheme"] = (
            _fix_drop_chain(list(target.get("sets_scheme") or [])) +
            _fix_drop_chain([dict(r) for r in (ex.get("sets_scheme") or [])]))
        if not target.get("notes") and ex.get("notes"):
            target["notes"] = ex.get("notes")
        if not target.get("muscle_group") and ex.get("muscle_group"):
            target["muscle_group"] = ex.get("muscle_group")
        aliases = target.setdefault("name_aliases", [])
        if name.lower() != (target.get("name") or "").lower():
            for alias in [name] + list(ex.get("name_aliases") or []):
                if alias and alias.lower() not in [a.lower() for a in aliases] \
                        and alias.lower() != (target.get("name") or "").lower():
                    aliases.append(alias[:MAX_NAME])
        entry = next((m for m in merges if m["name"] == target["name"]), None)
        if entry is None:
            merges.append({"name": target["name"], "merged": list(aliases)})
        elif name not in entry["merged"] and name.lower() != target["name"].lower():
            entry["merged"].append(name)

    # Привязка вариаций к базе: «… в паузу» → «…».
    kept_names = [e.get("name") or "" for e in merged]
    for ex in merged:
        base, label = variation_base(ex.get("name"))
        if not base:
            continue
        ex["variation_label"] = label
        for other in kept_names:
            if other and other != ex.get("name") and compare_names(base, other, index) == SAME:
                ex["variation_of"] = other[:MAX_NAME]
                break
    return merged[:limit], merges


# ---------------------------------------------------------------------------
# Slug
# ---------------------------------------------------------------------------
_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def slugify(raw: Optional[str], fallback: str = "exercise") -> str:
    """«Отведение голени назад» → «otvedenie-goleni-nazad».

    Латиница сохраняется как есть (латинские названия не транслитерируются).
    """
    text = unicodedata.normalize("NFKC", str(raw or "")).lower().replace("ё", "е")
    out = []
    for ch in text:
        if ch in _TRANSLIT:
            out.append(_TRANSLIT[ch])
        elif ch.isascii() and (ch.isalnum()):
            out.append(ch)
        else:
            out.append("-")
    slug = re.sub(r"-{2,}", "-", "".join(out)).strip("-")
    slug = slug[:60].strip("-")
    return slug or fallback
