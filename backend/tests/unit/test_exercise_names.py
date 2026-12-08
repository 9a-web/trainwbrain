"""Unit-тесты сравнения названий упражнений (без БД и без сети).

Тренер пишет одно упражнение по-разному, и это не должно плодить дубли в
истории. Но настоящие вариации («в паузу», «узким хватом») склеивать нельзя —
это разные упражнения с разными весами. Тесты фиксируют обе границы.
"""
import pytest

import exercise_names as EN


# --- нормализация -----------------------------------------------------------

def test_normalize_name_collapses_noise_and_yo():
    assert EN.normalize_name("Сгибание голени лёжа") == EN.normalize_name("сгибание ГОЛЕНИ лежа")
    assert EN.normalize_name("Отведение  голени — назад") == "отведение голени назад"


def test_noise_tokens_dropped():
    assert EN.name_tokens("жим лёжа в тренажёре") == ("жим", "лежа", "тренажере")


# --- синонимы ---------------------------------------------------------------

def test_same_exercise_different_wording_is_same():
    # Именно этот случай тренер назвал проблемным.
    assert EN.compare_names("отведение голени назад в кроссовере",
                            "отведение в кроссовере") == EN.SAME


def test_same_exercise_via_builtin_alias():
    assert EN.compare_names("присед", "приседания со штангой") == EN.SAME
    assert EN.compare_names("становка", "становая тяга") == EN.SAME


def test_planche_support_variant_is_same():
    assert EN.compare_names("планка", "планка на локтях") == EN.SAME


# --- вариации ---------------------------------------------------------------

def test_pause_variation_stays_separate():
    assert EN.compare_names("сгибание голени лёжа",
                            "сгибание голени лёжа в паузу") == EN.VARIATION


def test_variation_base_extracts_modifier():
    assert EN.variation_base("сгибание голени лёжа в паузу") == ("сгибание голени лёжа", "в паузу")
    assert EN.variation_base("жим лёжа узким хватом") == ("жим лёжа", "узким хватом")
    # «жим лёжа» — не база с модификатором «жим».
    assert EN.variation_base("жим лёжа") == (None, None)


def test_incline_is_variation_not_duplicate():
    assert EN.compare_names("жим лёжа", "жим лёжа на наклонной") == EN.VARIATION


# --- разные упражнения ------------------------------------------------------

def test_different_exercises_are_not_merged():
    assert EN.compare_names("приседания", "фронтальные приседания") == EN.DIFFERENT
    assert EN.compare_names("разгибание ног", "сгибание ног") == EN.DIFFERENT
    assert EN.compare_names("жим лёжа", "становая тяга") == EN.DIFFERENT


# --- подсказки конструктора -------------------------------------------------

def test_find_similar_ranks_variation_near_top():
    candidates = [
        {"id": "1", "slug": "leg-curl", "name": "Сгибание ног лёжа"},
        {"id": "2", "slug": "leg-extension", "name": "Разгибание ног"},
        {"id": "3", "slug": "bench-press", "name": "Жим лёжа"},
    ]
    found = EN.find_similar("сгибание ног лежа в паузу", candidates)
    assert found
    assert found[0]["slug"] == "leg-curl"
    assert found[0]["verdict"] == EN.VARIATION


def test_find_similar_returns_nothing_for_garbage():
    assert EN.find_similar("", [{"id": "1", "slug": "x", "name": "Жим лёжа"}]) == []


# --- склейка внутри тренировки ---------------------------------------------

def test_consolidate_merges_sets_and_keeps_first_name():
    exercises = [
        {"name": "Отведение голени назад в кроссовере",
         "sets_scheme": [{"weight": 10.0, "sets": 1, "reps": 15}]},
        {"name": "Отведение в кроссовере",
         "sets_scheme": [{"weight": 12.0, "sets": 2, "reps": 20}]},
    ]
    merged, merges = EN.consolidate(exercises)
    assert len(merged) == 1
    assert merged[0]["name"] == "Отведение голени назад в кроссовере"
    assert len(merged[0]["sets_scheme"]) == 2
    assert merged[0]["name_aliases"] == ["Отведение в кроссовере"]
    assert merges == [{"name": "Отведение голени назад в кроссовере",
                       "merged": ["Отведение в кроссовере"]}]


def test_consolidate_does_not_merge_variations():
    exercises = [
        {"name": "сгибание голени лёжа", "sets_scheme": [{"weight": 30.0, "sets": 3, "reps": 12}]},
        {"name": "сгибание голени лёжа в паузу",
         "sets_scheme": [{"weight": 20.0, "sets": 1, "reps": 10}]},
    ]
    merged, merges = EN.consolidate(exercises)
    assert [e["name"] for e in merged] == ["сгибание голени лёжа", "сгибание голени лёжа в паузу"]
    assert merges == []
    assert merged[1]["variation_of"] == "сгибание голени лёжа"


def test_consolidate_respects_catalog_aliases():
    catalog = [{"slug": "hip-abduction", "name": "Отведение бедра",
                "aliases": ["отведение ноги в сторону", "махи ногой в сторону"]}]
    index = EN.build_alias_index(catalog)
    exercises = [
        {"name": "Отведение бедра", "sets_scheme": [{"weight": 20.0, "sets": 3, "reps": 15}]},
        {"name": "махи ногой в сторону", "sets_scheme": [{"weight": 15.0, "sets": 1, "reps": 20}]},
    ]
    merged, merges = EN.consolidate(exercises, index)
    assert len(merged) == 1
    assert len(merged[0]["sets_scheme"]) == 2
    assert merges[0]["merged"] == ["махи ногой в сторону"]


# --- slug -------------------------------------------------------------------

def test_slugify_transliterates_russian():
    assert EN.slugify("Отведение голени назад в кроссовере") == \
        "otvedenie-goleni-nazad-v-krossovere"
    assert EN.slugify("Жим лёжа") == "zhim-lezha"
    assert EN.slugify("") == "exercise"
    assert EN.slugify("!!!", fallback="custom") == "custom"


def test_slugify_keeps_latin_and_limits_length():
    assert EN.slugify("Bulgarian Split Squat") == "bulgarian-split-squat"
    assert len(EN.slugify("а" * 200)) <= 60
