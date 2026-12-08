"""Unit-тесты нормализации дневниковой записи тренера (без БД).

Покрывают «края», из-за которых раньше данные тихо терялись или подменялись:
fuzzy-совпадение названия, некорректный вес, границы подходов/повторов,
датa записи, статус, RPE, упражнения без подходов (accessory).
"""
import asyncio
import math

import pytest
from fastapi import HTTPException

import server as S

CAT = {
    "by_name": {"жим лёжа": {"id": "ex-bench", "slug": "bench-press", "name": "Жим лёжа",
                             "muscle_groups": ["chest"]}},
    "by_slug": {"bench-press": {"id": "ex-bench", "slug": "bench-press", "name": "Жим лёжа",
                                "muscle_groups": ["chest"]}},
    "by_id": {"ex-bench": {"id": "ex-bench", "slug": "bench-press", "name": "Жим лёжа",
                           "muscle_groups": ["chest"]}},
    "names": ["жим лёжа"],
}


# --- _norm_scheme -----------------------------------------------------------

def test_norm_scheme_keeps_valid_rows():
    rows = S._norm_scheme([{"weight": 102.345, "sets": 3, "reps": 5}], strict=True)
    assert rows == [{"weight": 102.34, "sets": 3, "reps": 5}]


def test_norm_scheme_allows_missing_weight():
    rows = S._norm_scheme([{"weight": None, "sets": 4, "reps": 12}], strict=True)
    assert rows[0]["weight"] is None
    assert rows[0]["sets"] == 4 and rows[0]["reps"] == 12


def test_norm_scheme_strict_rejects_bad_values():
    with pytest.raises(HTTPException) as e1:
        S._norm_scheme([{"weight": "тяжёлый", "sets": 3, "reps": 5}], strict=True)
    assert e1.value.status_code == 400
    with pytest.raises(HTTPException):
        S._norm_scheme([{"weight": 50, "sets": 0, "reps": 5}], strict=True)
    with pytest.raises(HTTPException):
        S._norm_scheme([{"weight": 50, "sets": 3, "reps": -1}], strict=True)
    with pytest.raises(HTTPException):
        S._norm_scheme([{"weight": -10, "sets": 3, "reps": 5}], strict=True)


def test_norm_scheme_non_strict_clamps_instead_of_raising():
    rows = S._norm_scheme([{"weight": 10 ** 9, "sets": 10 ** 6, "reps": -5}])
    assert rows[0]["sets"] == S.DIARY_MAX_SETS_PER_ROW
    assert rows[0]["reps"] == 0
    assert rows[0]["weight"] is None  # вне диапазона — вес отброшен


def test_norm_scheme_drops_non_finite_weight():
    rows = S._norm_scheme([{"weight": float("inf"), "sets": 3, "reps": 5}])
    assert rows[0]["weight"] is None
    assert not any(
        isinstance(r["weight"], float) and not math.isfinite(r["weight"]) for r in rows
    )


def test_norm_scheme_limits_row_count():
    rows = S._norm_scheme([{"weight": 50, "sets": 1, "reps": 1}] * 100)
    assert len(rows) == S.DIARY_MAX_SET_ROWS


# --- дата / статус / RPE ----------------------------------------------------

def test_diary_date_fills_today_and_keeps_valid():
    today = S._diary_date_or_400(None)
    assert len(today) == 10 and today[4] == "-" and today[7] == "-"
    assert S._diary_date_or_400("2024-02-29") == "2024-02-29"
    assert S._diary_date_or_400(" 2024-03-01 ") == "2024-03-01"


@pytest.mark.parametrize("bad", ["2024-02-30", "01.03.2024", "abc", "1999-12-31"])
def test_diary_date_rejects_invalid(bad):
    with pytest.raises(HTTPException) as e:
        S._diary_date_or_400(bad)
    assert e.value.status_code == 400


def test_diary_date_rejects_far_future():
    with pytest.raises(HTTPException):
        S._diary_date_or_400("2999-01-01")


def test_diary_status_default_and_validation():
    assert S._diary_status_or_400(None) == "finished"
    assert S._diary_status_or_400("in_progress") == "in_progress"
    assert S._diary_status_or_400("FINISHED") == "finished"
    with pytest.raises(HTTPException):
        S._diary_status_or_400("cancelled")


def test_diary_rpe_bounds():
    assert S._diary_rpe(None) is None
    assert S._diary_rpe("") is None
    assert S._diary_rpe(7.55) == 7.5
    for bad in (0, 11, -2, "много"):
        with pytest.raises(HTTPException):
            S._diary_rpe(bad)


# --- _diary_exercise_card ---------------------------------------------------

def test_card_links_catalog_only_on_exact_name():
    exact = S._diary_exercise_card(
        {"name": "Жим лёжа", "sets_scheme": [{"weight": 100, "sets": 3, "reps": 5}]}, 0, CAT)
    assert exact["exercise_slug"] == "bench-press"
    assert exact["exercise_id"] == "ex-bench"
    assert exact["muscle_group"] == "chest"

    # Похожее, но другое упражнение не должно «превращаться» в жим лёжа.
    other = S._diary_exercise_card(
        {"name": "Жим лёжа узким хватом", "sets_scheme": [{"weight": 70, "sets": 3, "reps": 8}]},
        0, CAT)
    assert other["exercise_name"] == "Жим лёжа узким хватом"
    assert other["exercise_slug"] is None


def test_card_uses_explicit_exercise_id():
    card = S._diary_exercise_card(
        {"name": "Мой жим", "exercise_id": "ex-bench",
         "sets_scheme": [{"weight": 90, "sets": 2, "reps": 5}]}, 0, CAT)
    assert card["exercise_slug"] == "bench-press"
    assert card["exercise_name"] == "Мой жим"


def test_card_marks_all_sets_done():
    card = S._diary_exercise_card(
        {"name": "Приседания", "sets_scheme": [{"weight": 100, "sets": 3, "reps": 5},
                                               {"weight": 110, "sets": 2, "reps": 3}]}, 0, CAT)
    logs = card["set_logs"]
    assert len(logs) == 5
    assert all(log["done"] and not log.get("skipped") for log in logs)
    assert card["status"] == "done"
    assert card["filled_by"] == "athlete"


def test_card_accessory_has_no_scheme():
    card = S._diary_exercise_card({"name": "Планка", "is_accessory": True}, 0, CAT)
    assert card["is_accessory"] is True
    assert card["sets_scheme"] == []
    assert card["set_logs"] == []


def test_card_accessory_with_weight_becomes_normal():
    card = S._diary_exercise_card(
        {"name": "Выпады", "is_accessory": True,
         "sets_scheme": [{"weight": 20, "sets": 3, "reps": 10}]}, 0, CAT)
    assert card["is_accessory"] is False
    assert card["sets_scheme"][0]["weight"] == 20.0


def test_card_requires_sets():
    with pytest.raises(HTTPException) as e:
        S._diary_exercise_card({"name": "Тяга", "sets_scheme": []}, 0, CAT)
    assert "подходы" in e.value.detail.lower()


def test_card_rejects_negative_weight():
    with pytest.raises(HTTPException):
        S._diary_exercise_card(
            {"name": "Тяга", "sets_scheme": [{"weight": -1, "sets": 3, "reps": 5}]}, 0, CAT)


def test_card_clamps_rest_and_validates_lift_group():
    card = S._diary_exercise_card(
        {"name": "Тяга", "lift_group": "stretch", "rest_seconds": 5000,
         "sets_scheme": [{"weight": 60, "sets": 3, "reps": 5}]}, 0, CAT)
    assert card["lift_group"] is None
    assert card["rest_seconds"] == 900


def test_card_keeps_note_as_comment():
    card = S._diary_exercise_card(
        {"name": "Тяга", "notes": "  локти ближе  ",
         "sets_scheme": [{"weight": 60, "sets": 3, "reps": 5}]}, 0, CAT)
    assert card["comment"] == "локти ближе"


# --- _diary_cards_or_400 ---------------------------------------------------

def test_cards_prefix_error_with_exercise_name():
    with pytest.raises(HTTPException) as e:
        S._diary_cards_or_400([{"name": "Тяга", "sets_scheme": [{"weight": -5, "sets": 3, "reps": 5}]}],
                              CAT, "coach")
    assert "Тяга" in e.value.detail


def test_cards_require_name():
    with pytest.raises(HTTPException) as e:
        S._diary_cards_or_400([{"sets_scheme": [{"weight": 50, "sets": 3, "reps": 5}]}], CAT)
    assert "название" in e.value.detail.lower()


def test_cards_require_at_least_one_exercise():
    with pytest.raises(HTTPException):
        S._diary_cards_or_400([], CAT)


def test_cards_skip_blank_rows_and_mark_actor():
    cards = S._diary_cards_or_400(
        [{"name": "", "sets_scheme": []},
         {"name": "Жим лёжа", "sets_scheme": [{"weight": 100, "sets": 3, "reps": 5}]}],
        CAT, "coach")
    assert len(cards) == 1
    assert cards[0]["filled_by"] == "coach"


# --- _diary_map_exercises --------------------------------------------------

def test_map_exercises_keeps_ai_name_and_links_exact_match():
    mapped = S._diary_map_exercises(
        [{"name": "Жим лёжа", "sets": [{"weight": 80, "sets": 3, "reps": 8}]},
         {"name": "Жим лёжа узким хватом", "sets": [{"weight": 60, "sets": 3, "reps": 10}]}],
        CAT)
    assert mapped[0]["exercise_slug"] == "bench-press"
    assert mapped[1]["name"] == "Жим лёжа узким хватом"
    assert mapped[1]["exercise_slug"] is None


def test_map_exercises_drops_invalid_muscle_group_and_lift_group():
    mapped = S._diary_map_exercises(
        [{"name": "Тяга", "muscle_group": "неизвестная", "lift_group": "махи",
          "sets": [{"weight": None, "sets": 3, "reps": 12}], "rest_seconds": -5}], CAT)
    assert mapped[0]["muscle_group"] is None
    assert mapped[0]["lift_group"] is None
    assert mapped[0]["rest_seconds"] == 0


def test_map_exercises_returns_empty_for_garbage():
    assert S._diary_map_exercises(None, CAT) == []
    assert S._diary_map_exercises([{"sets": []}, {"name": "   "}], CAT) == []


# --- ИИ-оценка сложности по истории весов -----------------------------------

def test_diary_category_by_score_boundaries():
    assert S._diary_category_by_score(0) == "Легко"
    assert S._diary_category_by_score(35) == "Легко"
    assert S._diary_category_by_score(36) == "Средне"
    assert S._diary_category_by_score(60) == "Средне"
    assert S._diary_category_by_score(61) == "Тяжело"
    assert S._diary_category_by_score(80) == "Тяжело"
    assert S._diary_category_by_score(81) == "Очень тяжело"
    assert S._diary_category_by_score(100) == "Очень тяжело"


def test_diary_difficulty_out_roundtrip():
    out = S._diary_difficulty_out({"difficulty_score": 42, "difficulty_category": "Средне",
                                   "difficulty_reason": "вес выше обычного", "difficulty_ai": True})
    assert out == {"score": 42, "category": "Средне", "reason": "вес выше обычного", "ai": True}


def test_diary_difficulty_out_falls_back_category():
    out = S._diary_difficulty_out({"difficulty_score": 90})
    assert out["category"] == "Очень тяжело"
    assert "ai" not in out


def test_diary_difficulty_out_no_score():
    assert S._diary_difficulty_out({}) == {"score": None}


def test_session_weights_text_formats_rows():
    txt = S._session_weights_text({
        "exercises": [
            {"exercise_name": "Приседания",
             "sets_scheme": [{"weight": 100, "sets": 3, "reps": 5},
                             {"weight": 110, "sets": 1, "reps": 3}]},
            {"exercise_name": "Планка",
             "sets_scheme": []},
        ]
    })
    assert "Приседания" in txt and "100кг" in txt and "3 × 5" in txt
    assert "Планка" in txt and "без подходов" in txt


def test_session_weights_text_empty():
    assert S._session_weights_text({}) == "нет упражнений"


def test_ai_estimate_difficulty_falls_back_to_none_on_ai_error(monkeypatch):
    # Ошибка ИИ (недоступен/некорректный ответ) -> фолбэк None, без исключений.
    session = {"id": "s1", "exercises": [
        {"exercise_name": "Жим", "sets_scheme": [{"weight": 80, "sets": 3, "reps": 8}]}]}

    async def fake_history(athlete_id, exclude=None, limit=8):
        return "нет данных"

    def raise_ai(*args, **kwargs):
        raise HTTPException(status_code=503, detail="ИИ не настроен")

    monkeypatch.setattr(S, "_weight_history_context", fake_history)
    monkeypatch.setattr(S, "_ai_chat", raise_ai)
    res = asyncio.run(S._ai_estimate_difficulty(1, session, {}))
    assert res is None


def test_ai_estimate_difficulty_validates_output(monkeypatch):
    # Некорректный JSON/диапазон от ИИ -> нормализация (clamp, валидная категория).
    session = {"id": "s1", "exercises": [
        {"exercise_name": "Жим", "sets_scheme": [{"weight": 80, "sets": 3, "reps": 8}]}]}

    async def fake_history(athlete_id, exclude=None, limit=8):
        return "нет данных"

    async def fake_chat(messages, temperature=0.3, json_mode=True, extra=None):
        return '{"score": 250, "category": "небывалое", "reason": "тест"}'

    monkeypatch.setattr(S, "_weight_history_context", fake_history)
    monkeypatch.setattr(S, "_ai_chat", fake_chat)
    res = asyncio.run(S._ai_estimate_difficulty(1, session, {}))
    assert res["score"] == 100          # clamp сверху
    assert res["category"] in S._DIARY_DIFFICULTY_LEVELS
    assert res["reason"] == "тест"
