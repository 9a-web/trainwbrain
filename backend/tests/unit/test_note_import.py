"""Unit-тесты разбора заметок тренера (без БД и без сети).

Покрывают ровно те случаи, которые встречаются в живых заметках:
дата отдельной строкой, имя клиента до/после даты, несколько тренировок в
одном тексте, строки вида «36 — 1x15», несколько групп в одной строке через
«;», комментарии вида «(с помощью в конце)», упражнения без веса.
"""
import json

import pytest

import exercise_names as EN
import note_import as N
import exercise_names as EN

SAMPLE = """02.11.26
Жим лёжа
36 — 1x15
45 — 1x20; 3x15; 1x25; 1x20
Тяга верхнего блока
32 — 1x20 (с помощью в конце)"""


# --- офлайн-парсер ----------------------------------------------------------

def test_fallback_parses_date_exercises_and_groups():
    workouts = N.fallback_parse_notes(SAMPLE)
    assert len(workouts) == 1
    w = workouts[0]
    assert w["date"] == "2026-11-02"
    assert [e["name"] for e in w["exercises"]] == ["Жим лёжа", "Тяга верхнего блока"]


def test_fallback_keeps_all_set_groups_of_one_line():
    bench = N.fallback_parse_notes(SAMPLE)[0]["exercises"][0]
    rows = bench["sets_scheme"]
    # «36 — 1x15» и «45 — 1x20; 3x15; 1x25; 1x20» — пять отдельных групп,
    # объединять их в одну нельзя: веса и количество подходов разные.
    assert len(rows) == 5
    assert [r["weight"] for r in rows] == [36.0, 45.0, 45.0, 45.0, 45.0]
    assert [(r["sets"], r["reps"]) for r in rows] == [(1, 15), (1, 20), (3, 15), (1, 25), (1, 20)]


def test_fallback_keeps_comment_verbatim_on_own_group():
    pull = N.fallback_parse_notes(SAMPLE)[0]["exercises"][1]
    rows = pull["sets_scheme"]
    assert len(rows) == 1
    assert rows[0]["weight"] == 32.0
    assert rows[0]["notes"] == "с помощью в конце"


def test_fallback_parses_client_name_before_date():
    text = """Иван Петров
03.11.2026
Присед
100 — 3x5"""
    workout = N.fallback_parse_notes(text)[0]
    assert workout["client_name"] == "Иван Петров"
    assert workout["date"] == "2026-11-03"


def test_fallback_parses_client_name_after_date():
    text = """03.11.26 Мария
Приседания со штангой
80 — 4x8"""
    workout = N.fallback_parse_notes(text)[0]
    assert workout["client_name"] == "Мария"
    assert workout["date"] == "2026-11-03"


def test_fallback_splits_multiple_workouts():
    text = """Иван Петров
03.11.26
Присед
100 — 3x5

Мария
05.11.26
Становая тяга
60 — 3x8"""
    workouts = N.fallback_parse_notes(text)
    assert len(workouts) == 2
    assert workouts[0]["client_name"] == "Иван Петров"
    assert workouts[1]["client_name"] == "Мария"
    assert workouts[0]["date"] == "2026-11-03"
    assert workouts[1]["date"] == "2026-11-05"


def test_fallback_handles_weightless_exercises():
    text = """02.11.26
Подтягивания
3x10
Отжимания
12/10/8"""
    exs = N.fallback_parse_notes(text)[0]["exercises"]
    assert exs[0]["name"] == "Подтягивания"
    assert exs[0]["sets_scheme"] == [{"weight": None, "sets": 3, "reps": 10, "notes": None}]
    # «12/10/8» — три подхода с разным числом повторов.
    assert len(exs[1]["sets_scheme"]) == 3
    assert [r["reps"] for r in exs[1]["sets_scheme"]] == [12, 10, 8]


def test_fallback_understands_kg_and_words():
    text = """02.11.26
Жим ногами
80 кг 3x8
Разгибания
3 подхода по 12"""
    exs = N.fallback_parse_notes(text)[0]["exercises"]
    assert exs[0]["sets_scheme"][0]["weight"] == 80.0
    assert exs[0]["sets_scheme"][0]["sets"] == 3
    assert exs[1]["sets_scheme"][0]["sets"] == 3
    assert exs[1]["sets_scheme"][0]["reps"] == 12


# --- нормализация ответа ИИ -------------------------------------------------

def test_normalize_ai_note_accepts_workouts_wrapper():
    payload = {"workouts": [{
        "client_name": "Иван",
        "date": "02.11.26",
        "exercises": [{"name": "Жим лёжа", "muscle_group": "chest",
                       "sets": [{"weight": 45, "sets": 3, "reps": 15}]}],
    }]}
    out = N.normalize_ai_note(payload)
    assert len(out) == 1
    assert out[0]["date"] == "2026-11-02"
    assert out[0]["client_name"] == "Иван"
    assert out[0]["source_input"] == "note_ai"
    assert out[0]["exercises"][0]["sets_scheme"][0]["weight"] == 45.0


def test_normalize_ai_note_parses_string_sets():
    payload = [{"date": "2026-11-02", "exercises": [
        {"name": "Жим лёжа", "sets": ["3x15", "1x20 (с помощью в конце)"]}]}]
    rows = N.normalize_ai_note(payload)[0]["exercises"][0]["sets_scheme"]
    assert [(r["sets"], r["reps"]) for r in rows] == [(3, 15), (1, 20)]
    assert rows[1]["notes"] == "с помощью в конце"


def test_normalize_ai_note_rejects_unknown_muscle_group():
    payload = [{"date": "2026-11-02", "exercises": [
        {"name": "Жим лёжа", "muscle_group": "неизвестная группа",
         "sets": [{"weight": 50, "sets": 3, "reps": 10}]}]}]
    assert N.normalize_ai_note(payload)[0]["exercises"][0]["muscle_group"] is None


def test_normalize_ai_note_skips_empty_exercises():
    payload = [{"date": "2026-11-02", "exercises": [{"name": ""}, {"name": "Жим"}]}]
    assert N.normalize_ai_note(payload) == []


# --- склейка ИИ и офлайн-парсера --------------------------------------------

def test_merge_keeps_comment_lost_by_ai():
    ai = [{
        "date": "2026-11-02", "client_name": None, "title": None, "notes": None,
        "exercises": [{"name": "Тяга верхнего блока", "muscle_group": "back",
                       "lift_group": None, "is_accessory": False, "notes": None,
                       "sets_scheme": [{"weight": 32.0, "sets": 1, "reps": 20, "notes": None}]}],
    }]
    fallback = N.fallback_parse_notes(SAMPLE)
    merged = N.merge_ai_with_fallback(ai, fallback)
    row = merged[0]["exercises"][0]["sets_scheme"][0]
    assert row["notes"] == "с помощью в конце"


def test_merge_prefers_ai_values():
    ai = [{
        "date": "2026-11-02", "client_name": "Иван Петров", "title": "День груди",
        "notes": None,
        "exercises": [{"name": "Жим лёжа", "muscle_group": "chest", "lift_group": "bench",
                       "is_accessory": False, "notes": None,
                       "sets_scheme": [{"weight": 45.0, "sets": 4, "reps": 20, "notes": None}]}],
    }]
    merged = N.merge_ai_with_fallback(ai, N.fallback_parse_notes(SAMPLE))
    assert merged[0]["client_name"] == "Иван Петров"
    assert merged[0]["title"] == "День груди"
    assert merged[0]["exercises"][0]["lift_group"] == "bench"


def test_merge_restores_rows_lost_by_ai():
    ai = [{
        "date": "2026-11-02", "client_name": None, "title": None, "notes": None,
        "exercises": [{"name": "Жим лёжа", "muscle_group": "chest", "lift_group": None,
                       "is_accessory": False, "notes": None,
                       "sets_scheme": [{"weight": 36.0, "sets": 1, "reps": 15, "notes": None}]}],
    }]
    merged = N.merge_ai_with_fallback(ai, N.fallback_parse_notes(SAMPLE))
    assert len(merged[0]["exercises"][0]["sets_scheme"]) == 5


# --- предпросмотр и даты ----------------------------------------------------

def test_preview_counts_sets_and_tonnage():
    preview = N.preview_workouts(N.fallback_parse_notes(SAMPLE))
    assert len(preview) == 1
    p = preview[0]
    assert p["sets_count"] == 8  # 1+1+3+1+1 (жим) + 1 (тяга)
    assert p["tonnage"] == pytest.approx(36 * 15 + 45 * 20 + 45 * 15 * 3 + 45 * 25 + 45 * 20 + 32 * 20)
    assert p["exercise_count"] == 2
    assert p["date"] == "2026-11-02"


def test_within_allowed_date_defaults_and_clamps():
    # Весь бэкенд считает «сегодня» по UTC (datetime.now(timezone.utc).date()).
    # Локальные date.today() расходятся с ним вечером по UTC — тест падал
    # в 21:00–24:00 UTC, хотя код работал верно.
    from datetime import date, datetime, timedelta, timezone
    today = datetime.now(timezone.utc).date()
    assert N.within_allowed_date(None) == today.isoformat()
    assert N.within_allowed_date("1999-01-01") == "2000-01-01"
    far = (today + timedelta(days=365)).isoformat()
    assert N.within_allowed_date(far) == (today + timedelta(days=7)).isoformat()


def test_system_prompt_mentions_required_rules():
    prompt = N.NOTE_IMPORT_SYSTEM_PROMPT
    # Правила, без которых разбор «ломается» на живых заметках.
    assert ";" in prompt
    assert "с помощью" in prompt  # комментарий должен сохраняться дословно
    assert "is_accessory" in prompt
    assert "JSON" in prompt
    json.dumps(prompt)  # промпт — обычная строка, без сюрпризов с экранированием


def test_time_based_sets_kept_as_comment():
    """«3 подхода по 40 секунд» — не подходы, но и не потеря текста."""
    text = "07.11.26\nПланка\n3 подхода по 40 секунд"
    workouts = N.fallback_parse_notes(text)
    assert len(workouts) == 1
    ex = workouts[0]["exercises"][0]
    assert ex["name"] == "Планка"
    assert ex["sets_scheme"] == []
    assert "40 секунд" in (ex["notes"] or "")


def test_time_based_sets_do_not_break_other_exercises():
    text = "07.11.26\nСтановая тяга\n60 — 3x8\nПланка\n2 мин"
    workouts = N.fallback_parse_notes(text)
    names = [e["name"] for e in workouts[0]["exercises"]]
    assert names == ["Становая тяга", "Планка"]
    assert workouts[0]["exercises"][0]["sets_scheme"][0]["weight"] == 60.0


# --- дроп-сеты --------------------------------------------------------------

def test_dropset_arrow_splits_steps_and_marks_them():
    rows = N.parse_set_row("16 — 1x15; -> 10 — 1x20")
    assert [(r["weight"], r["sets"], r["reps"]) for r in rows] == [(16.0, 1, 15), (10.0, 1, 20)]
    # Первая ступень — начало сброса, вторая — продолжение без отдыха.
    assert [r.get("drop") for r in rows] == [1, 2]


def test_dropset_arrow_without_semicolon_and_multi_step():
    rows = N.parse_set_row("20 — 1x12 -> 15 — 1x10 -> 10 — 1x8")
    assert [r["weight"] for r in rows] == [20.0, 15.0, 10.0]
    assert [r.get("drop") for r in rows] == [1, 2, 2]


def test_dropset_word_marker():
    rows = N.parse_set_row("16 — 1x15; дроп 10 — 1x20")
    assert [r["weight"] for r in rows] == [16.0, 10.0]
    assert [r.get("drop") for r in rows] == [1, 2]


def test_plain_groups_have_no_drop_marker():
    # Пирамида — не дроп-сет: маркера быть не должно.
    rows = N.parse_set_row("60 — 1x10; 50 — 1x12; 40 — 1x15")
    assert [r["weight"] for r in rows] == [60.0, 50.0, 40.0]
    assert all("drop" not in r for r in rows)


def test_dropset_survives_fallback_parse_of_inline_named_row():
    text = ("05.11.26 Иван\n"
            "подъем гантелей на бицепс: 16 — 1x15; -> 10 — 1x20\n"
            "Тяга верхнего блока\n32 — 1x20")
    w = N.fallback_parse_notes(text)[0]
    assert [e["name"] for e in w["exercises"]] == ["подъем гантелей на бицепс", "Тяга верхнего блока"]
    curls = w["exercises"][0]["sets_scheme"]
    assert [(r["weight"], r["reps"], r.get("drop")) for r in curls] == [(16.0, 15, 1), (10.0, 20, 2)]


def test_ai_sets_keep_explicit_drop_and_drop_orphans():
    data = [{"date": "2026-11-05", "exercises": [
        {"name": "Бицепс", "sets": [
            {"weight": 16, "sets": 1, "reps": 15, "drop": 1},
            {"weight": 10, "sets": 1, "reps": 20, "drop": 2},
        ]},
        {"name": "Тяга", "sets": [{"weight": 30, "sets": 1, "reps": 12, "drop": 2}]},
    ]}]
    exs = N.normalize_ai_note(data)[0]["exercises"]
    assert [r.get("drop") for r in exs[0]["sets_scheme"]] == [1, 2]
    # Одиночная ступень без начала — не дроп-сет.
    assert "drop" not in exs[1]["sets_scheme"][0]


# --- синонимы и вариации в импорте ------------------------------------------

def test_consolidate_merges_synonyms_but_keeps_variations():
    text = ("05.11.26 Иван\n"
            "Отведение голени назад в кроссовере\n10 — 1x15\n"
            "Отведение в кроссовере\n12 — 2x20\n"
            "сгибание голени лёжа\n30 — 3x12\n"
            "сгибание голени лёжа в паузу\n20 — 1x10")
    workouts, merges = N.consolidate_workouts(N.fallback_parse_notes(text))
    exs = workouts[0]["exercises"]
    assert [e["name"] for e in exs] == [
        "Отведение голени назад в кроссовере",
        "сгибание голени лёжа",
        "сгибание голени лёжа в паузу",
    ]
    # Синоним склеен: подходы обеих строк в одном упражнении.
    assert len(exs[0]["sets_scheme"]) == 2
    assert exs[0]["name_aliases"] == ["Отведение в кроссовере"]
    # Вариация осталась отдельной, но привязана к базе.
    assert exs[2]["variation_of"] == "сгибание голени лёжа"
    assert exs[2]["variation_label"] == "в паузу"
    assert merges and merges[0]["merged"] == ["Отведение в кроссовере"]


def test_time_based_inline_row_survives_as_accessory():
    # «Планка: 3 подхода по 40 секунд» — повторов нет, но упражнение терять нельзя.
    w = N.fallback_parse_notes("05.11.26\nПланка: 3 подхода по 40 секунд")[0]
    plank = w["exercises"][0]
    assert plank["name"] == "Планка"
    assert plank["is_accessory"] is True
    assert plank["sets_scheme"] == []
    assert "40 секунд" in plank["notes"]


def test_merge_does_not_invent_drop_chain():
    # Дроп-сет внутри одного упражнения не может «переехать» в другое.
    # После склейки синонимов висячие маркеры по краям записей снимаются,
    # чтобы сброс веса не выглядел одной серией с чужими подходами.
    exs = [
        {"name": "Жим гантелей", "sets_scheme": [{"weight": 16, "sets": 1, "reps": 15, "drop": 1}]},
        {"name": "жим гантелей", "sets_scheme": [{"weight": 10, "sets": 1, "reps": 20, "drop": 2}]},
    ]
    merged, _ = EN.consolidate(exs)
    rows = merged[0]["sets_scheme"]
    assert [(r["weight"], r.get("drop")) for r in rows] == [(16, None), (10, None)]


def test_merge_keeps_dropset_inside_single_record():
    exs = [
        {"name": "Жим гантелей",
         "sets_scheme": [{"weight": 16, "sets": 1, "reps": 15, "drop": 1},
                         {"weight": 10, "sets": 1, "reps": 20, "drop": 2}]},
        {"name": "жим гантелей", "sets_scheme": [{"weight": 12, "sets": 1, "reps": 12}]},
    ]
    merged, _ = EN.consolidate(exs)
    rows = merged[0]["sets_scheme"]
    assert [(r["weight"], r.get("drop")) for r in rows] == [(16, 1), (10, 2), (12, None)]
