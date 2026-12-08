"""Эталонные тесты калибровочного ядра.

Источник ожидаемых чисел:
  * docs/calibration/CALIBRATION_SPEC.md §3, §3.13, §10.1
  * docs/calibration/QA_TEST_MATRIX.md (дефекты D1–D18, кейсы T01–T72)

Запуск:
    cd /opt/trainwbrain
    backend/.venv/bin/python -m pytest docs/calibration/reference/test_calibration_core.py -q

Тесты фиксируют ПОВЕДЕНИЕ, а не реализацию: если поменять формулу так, что
изменится хотя бы одно число из эталонов — тест обязан упасть.
"""
import math
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from calibration_core import (  # noqa: E402
    ACCEPT,
    FLAG_OUTLIER,
    CV_PRIOR,
    CONF_MAX,
    CONF_SOFT_CAP,
    CONF_TRUSTED,
    Equipment,
    ExposureSet,
    Estimate,
    Prescription,
    Profile,
    TrainerOverride,
    aggregate_sessions,
    cap_in_steps,
    classify_point,
    confidence,
    conservative_start_e1rm,
    deload_invariant_ok,
    deload_weight,
    effective_reps,
    e1rm_from_exposure,
    epley_e1rm,
    normalize_load,
    phase_of,
    pick_e1rm,
    progression_allowed,
    resolve_weight,
    round_to_available,
    target_weight,
)

KG = 2.5      # стандартный шаг блинов
LB = 0.45359237


# ═══════════════════════════════════════════════════════════════════════════
# 1. Формула e1RM (T01–T08, D4)
# ═══════════════════════════════════════════════════════════════════════════
@pytest.mark.parametrize("re,expected", [
    (1, 100.0),          # D4: одиночный подход — это и есть 1ПМ, без Эпли
    (2, 106.6666667),
    (5, 116.6666667),
    (7, 123.3333333),    # 5 повторов @ RIR 2
    (8, 126.6666667),
    (10, 133.3333333),   # 8 повторов @ RIR 2
    (12, 140.0),
])
def test_e1rm_from_exposure(re, expected):
    assert e1rm_from_exposure(100, re) == pytest.approx(expected, abs=1e-6)


def test_e1rm_out_of_window_returns_none():
    """§3.4 / Д-1: окно Эпли 1..12, дальше оценка врёт > 10 %."""
    assert e1rm_from_exposure(100, 0) is None
    assert e1rm_from_exposure(100, 13) is None
    assert e1rm_from_exposure(100, None) is None


@pytest.mark.parametrize("bad", [-100, 0, None, 601, float("nan")])
def test_e1rm_domain_guards(bad):
    """D17: отрицательный/нулевой/сверхбольшой вес не должен давать e1RM."""
    assert e1rm_from_exposure(bad, 8) is None


def test_epley_raw_formula_is_naive():
    """D4: чистая формула Эпли завышает одиночный подход на 3.33 %."""
    assert epley_e1rm(100, 1) == pytest.approx(103.3333333, abs=1e-6)
    assert e1rm_from_exposure(100, 1) == 100.0


# ═══════════════════════════════════════════════════════════════════════════
# 2. Целевой вес (T13–T18) — эталоны из QA_TEST_MATRIX §1.2
# ═══════════════════════════════════════════════════════════════════════════
@pytest.mark.parametrize("reps,rir,expected", [
    (1, 0, 96.7741935),
    (3, 0, 90.9090909),
    (5, 0, 85.7142857),
    (5, 2, 81.0810811),
    (8, 2, 75.0),          # самая частая схема
    (12, 1, 69.7674419),
    (10, 4, 68.1818182),   # схема делоада
])
def test_target_weight(reps, rir, expected):
    assert target_weight(100, reps, rir) == pytest.approx(expected, abs=1e-6)


def test_target_weight_roundtrip():
    """Формула обратима: цель по e1RM возвращает исходный вес."""
    for w, re in ((100, 1), (80, 7), (60, 14), (40, 30)):
        e = epley_e1rm(w, re)
        assert target_weight(e, re, 0) == pytest.approx(w, abs=1e-9)


def test_target_weight_is_monotone_decreasing_in_rir():
    """Чем больше RIR, тем меньше вес — иначе план «наоборот»."""
    prev = None
    for rir in range(0, 5):
        w = target_weight(100, 8, rir)
        if prev is not None:
            assert w < prev
        prev = w


@pytest.mark.parametrize("reps,rir", [(-29, 0), (None, 0), (8, -1), (8, 11)])
def test_target_weight_invalid(reps, rir):
    """D17: доменные гварды вместо ZeroDivisionError/отрицательного веса."""
    assert target_weight(100, reps, rir) is None


# ═══════════════════════════════════════════════════════════════════════════
# 3. effective_reps: RIR / RPE / чипы / гварды (T19–T30, D2/D5)
# ═══════════════════════════════════════════════════════════════════════════
def test_effective_reps_explicit_rir():
    assert effective_reps(8, rir=2) == (10.0, "explicit")


def test_effective_reps_from_rpe():
    """RIR = 10 − RPE: RPE 8 при 8 повторах = «осталось 2»."""
    re, src = effective_reps(8, rpe=8)
    assert (re, src) == (10.0, "rpe")


def test_rpe_in_rir_field_is_rejected():
    """D2 (критический): 4 повтора + «осталось 8» физически невозможно."""
    re, src = effective_reps(4, rir=8)
    assert re is None and src == "suspect_rpe_in_rir"


def test_rir_out_of_range_rejected_not_clipped():
    """D2: клип превратил бы RIR 11 в «нормальный», лучше reject."""
    assert effective_reps(8, rir=11)[0] is None
    assert effective_reps(8, rir=-1)[0] is None


def test_missing_rir_is_conservative():
    """D5: RIR=null -> re = reps + 2 и пониженное качество, а не 0."""
    re, src = effective_reps(8)
    assert (re, src) == (10.0, "missing")


@pytest.mark.parametrize("feedback,expected_re,expected_src", [
    ("failed", 8.0, "failed"), ("heavy", 9.0, "chip"),
    ("normal", 10.0, "chip"), ("light", 12.0, "chip"),
])
def test_chips_map_to_reps(feedback, expected_re, expected_src):
    """Чипы §5.2: «легко / нормально / тяжело» -> оценка запаса."""
    assert effective_reps(8, feedback=feedback) == (expected_re, expected_src)


def test_beginner_adjusts_down():
    """Новички завышают RIR: поправка −1 повтор, пока мало данных."""
    re_beginner, _ = effective_reps(8, rir=2, experience="beginner", n_valid=0)
    re_expert, _ = effective_reps(8, rir=2, experience="advanced", n_valid=10)
    assert re_beginner == 9.0
    assert re_expert == 10.0


def test_effective_reps_no_reps():
    assert effective_reps(0, rir=2) == (None, "no_reps")
    assert effective_reps(None) == (None, "no_reps")


def test_effective_reps_out_of_window():
    """Д-1: re > 12 в e1RM не идёт — функция возвращает None и причину."""
    assert effective_reps(8, rir=5) == (None, "out_of_window")   # re = 13
    assert effective_reps(20, rir=0) == (None, "out_of_window")
    assert effective_reps(10, rir=2) == (12.0, "explicit")       # граница окна


# ═══════════════════════════════════════════════════════════════════════════
# 4. Единицы и семантика нагрузки (T31–T38, D1/D15)
# ═══════════════════════════════════════════════════════════════════════════
def test_dumbbell_not_doubled_for_e1rm():
    """D1 (худший дефект): e1RM считается по нагрузке на снаряд."""
    load = normalize_load(20, "kg", "per_hand")
    assert load.kg == 20.0
    assert load.external_per_rep == 20.0, "e1RM по удвоенному весу даст +100 %"
    assert load.volume_per_rep == 40.0, "в тоннаж идёт суммарный вес"


def test_lb_to_kg():
    assert normalize_load(135, "lb").kg == pytest.approx(135 * LB, abs=1e-6)
    assert normalize_load(225, "lb").kg == pytest.approx(102.05828325, abs=1e-6)


def test_kg_is_canonical():
    """Храним кг; конверсия — только на границе ввода/вывода."""
    assert normalize_load(100, "kg").kg == 100.0


@pytest.mark.parametrize("bad", [0, -5, None, "abc"])
def test_normalize_load_guards(bad):
    assert not normalize_load(bad, "kg").valid


# ═══════════════════════════════════════════════════════════════════════════
# 5. Агрегация окна: ДВА уровня (D7–D10)
# ═══════════════════════════════════════════════════════════════════════════
def _set(session, e1rm, q=1.0):
    return ExposureSet(session_id=session, e1rm=e1rm, quality=q)


def test_aggregation_single_session_low_trust():
    """D10: 4 подхода в ОДНОЙ сессии не дают доверия на 4 экспозиции."""
    est = aggregate_sessions([_set("s1", e, q) for e, q in
                              [(106.7, 1.0), (107.0, 0.9), (106.9, 0.8), (107.1, 0.7)]])
    assert est.sessions == 1
    assert est.n_eff <= 1.0 + 1e-9, f"n_eff={est.n_eff} — доверие умножилось на подходы"
    assert confidence(est) <= CONF_SOFT_CAP + 1e-9


def test_aggregation_four_sessions_high_trust():
    est = aggregate_sessions([_set(f"s{i}", 107.0 + i * 0.1) for i in range(4)])
    assert est.sessions == 4
    assert est.n_eff == pytest.approx(4.0, abs=1e-9)
    assert confidence(est) > CONF_SOFT_CAP


def test_aggregation_ignores_outlier_up():
    """D7: один выброс вверх не должен двигать агрегат."""
    clean = aggregate_sessions([_set("s1", 106.7), _set("s2", 107.2),
                                _set("s3", 106.9), _set("s4", 107.1)])
    dirty = aggregate_sessions([_set("s1", 106.7), _set("s2", 107.2),
                                _set("s3", 106.9), _set("s4", 172.7)])
    assert dirty.value == pytest.approx(clean.value, rel=0.01)


def test_aggregation_ignores_outlier_down():
    clean = aggregate_sessions([_set(f"s{i}", 107.0) for i in range(4)])
    dirty = aggregate_sessions([_set("s1", 106.7), _set("s2", 107.2),
                                _set("s3", 106.9), _set("s4", 85.3)])
    assert dirty.value == pytest.approx(clean.value, rel=0.02)


def test_aggregation_two_sessions_uses_median_and_prior_cv():
    """D9: MAD вырожден при n=2 -> медиана + CV_PRIOR."""
    est = aggregate_sessions([_set("s1", 106.7), _set("s2", 107.3)])
    assert est.value == pytest.approx(107.0, abs=1e-6)
    assert est.cv >= CV_PRIOR - 1e-9


def test_aggregation_empty():
    est = aggregate_sessions([])
    assert est.value is None
    assert est.n_eff == 0.0


def test_aggregation_skips_invalid_and_outlier_sets():
    sets = [_set("s1", 107.0),
            ExposureSet(session_id="s1", e1rm=107.0, is_valid=False),
            ExposureSet(session_id="s2", e1rm=170.0, is_outlier=True)]
    est = aggregate_sessions(sets)
    assert est.sessions == 1


# ═══════════════════════════════════════════════════════════════════════════
# 6. Confidence и фаза (T55–T58, И-3)
# ═══════════════════════════════════════════════════════════════════════════
def test_confidence_hard_cap_for_single_exposure():
    """И-3: при n_eff < 2 уверенность не может быть выше 0.6 даже при CV=0."""
    est = Estimate(value=107.0, n_eff=1.0, cv=0.0, center=107.0, scale=1.0)
    c = confidence(est)
    assert c <= CONF_SOFT_CAP + 1e-9
    assert c > 0.0


def test_confidence_never_one():
    est = Estimate(value=107.0, n_eff=100.0, cv=0.0, center=107.0, scale=1.0)
    assert confidence(est) <= CONF_MAX


@pytest.mark.parametrize("n", [1, 2, 3, 4, 5, 6])
def test_confidence_monotone_in_n(n):
    cv = 0.02
    cur = confidence(Estimate(value=100, n_eff=n, cv=cv, center=100, scale=1))
    if n > 1:
        prev = confidence(Estimate(value=100, n_eff=n - 1, cv=cv, center=100, scale=1))
        assert cur > prev


def test_confidence_drops_with_dispersion():
    good = confidence(Estimate(value=100, n_eff=3, cv=0.02, center=100, scale=1))
    bad = confidence(Estimate(value=100, n_eff=3, cv=0.12, center=100, scale=1))
    assert good > bad


def test_confidence_drops_with_staleness():
    fresh = confidence(Estimate(value=100, n_eff=3, cv=0.03, center=100, scale=1), 0)
    stale = confidence(Estimate(value=100, n_eff=3, cv=0.03, center=100, scale=1), 21)
    assert stale < fresh


def test_confidence_penalises_pain():
    est = Estimate(value=100, n_eff=3, cv=0.03, center=100, scale=1)
    assert confidence(est, pain_flag=True) < confidence(est, pain_flag=False)


@pytest.mark.parametrize("n_eff,c,expected", [
    (0.0, 0.0, "ESTIMATE"),
    (1.0, 0.5, "SOFT"),
    (2.0, 0.6, "TRUSTED"),
    (3.0, 0.9, "TRUSTED"),
])
def test_phase_of(n_eff, c, expected):
    assert phase_of(n_eff, c) == expected


def test_phase_requires_both_n_and_confidence():
    """§3.7: TRUSTED только при n_eff >= 2 И c >= 0.55."""
    assert phase_of(2.0, CONF_TRUSTED - 0.01) != "TRUSTED"
    assert phase_of(1.5, 0.99) == "SOFT"


# ═══════════════════════════════════════════════════════════════════════════
# 7. Округление под оборудование (T39–T44, D11–D13)
# ═══════════════════════════════════════════════════════════════════════════
@pytest.mark.parametrize("w,expected", [
    (75.0, 75.0),
    (76.25, 77.5),    # half-up, а не банковское 75.0
    (6.25, 7.5),      # банковское дало бы 5.0
    (11.25, 12.5),    # банковское дало бы 10.0
    (13.75, 15.0),
])
def test_round_half_up(w, expected):
    """D12: `_auto_round_weight` с round() несимметричен — здесь half-up."""
    assert round_to_available(w, KG, "nearest").weight == pytest.approx(expected)


def test_round_down_and_up():
    assert round_to_available(76.4, KG, "down").weight == 75.0
    assert round_to_available(76.4, KG, "up").weight == pytest.approx(77.5)


def test_round_below_min_load():
    """D13: 0.1 кг — это не «вес 0», а None + флаг."""
    res = round_to_available(0.1, KG, "nearest")
    assert res.weight is None
    assert res.flag == "below_min_load"


def test_round_discrete_dumbbell_grid():
    """Дискретный ряд гантелей: нельзя «округлить» до несуществующего веса."""
    grid = (2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5, 30)
    assert round_to_available(21.0, grid, "down").weight == 20.0
    assert round_to_available(21.0, grid, "up").weight == 22.5


def test_round_lb_grid_not_reconverted():
    """D15: шаг задаётся в единицах снаряда, обратной конвертации нет."""
    lb_grid = tuple(i * 5.0 for i in range(1, 9))    # 5..40 lb
    res = round_to_available(21.0, lb_grid, "nearest")
    assert res.weight in lb_grid


def test_low_weight_down_rounding_is_dangerous():
    """§3.10: цель 12.4 — вниз 10 кг (−19 %), поэтому правило 8 % шлёт вверх."""
    res = round_to_available(12.4, KG, "down")
    assert res.weight == pytest.approx(12.5), "вниз потеряло бы 19 %"
    assert res.flag == "down_exceeds_8pct_up"
    assert (res.weight - 12.4) / 12.4 < 0.01      # ошибка < 1 %
    # а на нормальных весах правило «вниз» работает как ожидается
    assert round_to_available(76.4, KG, "down").weight == 75.0


# ═══════════════════════════════════════════════════════════════════════════
# 8. Кап изменения и делоад (T45–T48, T64–T68, D6/D11/D18)
# ═══════════════════════════════════════════════════════════════════════════
def test_cap_up_limited_to_one_step_at_low_weight():
    """D11: 5 % от 52.5 кг = 2.625 кг < шага -> кап равен одному шагу."""
    capped, applied, info = cap_in_steps(70.0, 52.5, KG)
    assert applied
    assert capped == pytest.approx(55.0)


def test_cap_down_allows_more():
    """Д-4: снижение не тормозим так жёстко, как рост."""
    capped, applied, _ = cap_in_steps(40.0, 80.0, KG)
    assert applied
    assert capped > 40.0


def test_cap_within_limits_not_applied():
    capped, applied, _ = cap_in_steps(81.0, 80.0, KG)
    assert not applied
    assert capped == pytest.approx(81.0)


def test_deload_is_lighter_than_normal_week():
    """D6: формула при снижении reps/RIR даёт БОЛЬШИЙ вес — инвариант спасает."""
    normal = target_weight(120, 8, 2)      # 90.0
    deload = deload_weight(120, 0.60, normal)
    assert deload < normal
    assert deload_invariant_ok(normal, deload)


def test_deload_ceiling():
    """§3.8 п.3: делоад не может быть тяжелее 62 % e1RM."""
    assert deload_weight(120, 0.60) <= 120 * 0.62 + 1e-9


def test_naive_deload_paradox_exists():
    """Проверка того, что проблема реальна: 2×5 RIR2 тяжелее 4×10 RIR2."""
    assert target_weight(120, 5, 2) > target_weight(120, 10, 2)


# ═══════════════════════════════════════════════════════════════════════════
# 9. Резолв веса (T59–T63, §3.8)
# ═══════════════════════════════════════════════════════════════════════════
def _prof(e1rm=107.0, conf=0.71, phase="TRUSTED"):
    return Profile(e1rm=e1rm, confidence=conf, phase=phase, n_eff=2.0)


def test_resolve_basic():
    res = resolve_weight(_prof(), Prescription(reps=8, rir=2))
    assert res.weight == pytest.approx(80.0)
    assert res.corridor_applied is False
    assert res.explain


def test_resolve_corridor_clamps():
    """§3.8: коридор %e1RM держит план — вес не выходит за диапазон."""
    res = resolve_weight(_prof(), Prescription(reps=8, rir=2, pct_min=0.55, pct_max=0.60))
    assert res.corridor_applied
    assert res.weight <= 107 * 0.60 + 1e-9


def test_resolve_cap_applied():
    """Прошлый вес 80, e1RM вырос -> не более одного шага вверх."""
    res = resolve_weight(_prof(e1rm=118.0), Prescription(reps=8, rir=2),
                         Equipment(step=KG), last_prescribed=80.0)
    assert res.cap_applied
    assert res.weight <= 85.0 + 1e-9


def test_resolve_override_wins():
    res = resolve_weight(_prof(), Prescription(reps=8, rir=2),
                         override=TrainerOverride(weight=100.0, reason="техника"))
    assert res.weight == 100.0
    assert res.source == "trainer_override"
    assert "техника" in res.explain


def test_resolve_without_data_uses_conservative_start():
    """Д-10: даже без истории вес есть — из антропометрии, а не «нет данных»."""
    res = resolve_weight(Profile(e1rm=None, prior_e1rm=None,
                                 bodyweight_kg=80, experience="beginner"),
                         Prescription())
    assert res.weight is not None
    assert res.source == "conservative_start"
    assert res.phase == "ESTIMATE"
    assert res.confidence <= 0.15
    assert res.range is not None


def test_resolve_low_phase_rounds_down():
    """§3.5 UX: при SOFT округляем вниз — не пугаем клиента."""
    res = resolve_weight(_prof(e1rm=107.0, conf=0.4, phase="SOFT"),
                         Prescription(reps=8, rir=2))
    assert res.weight <= 80.0 + 1e-9


def test_resolve_range_shown_when_not_trusted():
    res = resolve_weight(_prof(e1rm=107.0, conf=0.4, phase="SOFT"),
                         Prescription(reps=8, rir=2))
    assert res.range is not None
    lo, hi = res.range
    assert lo < res.weight < hi


def test_resolve_trusted_shows_point():
    res = resolve_weight(_prof(), Prescription(reps=8, rir=2))
    assert res.range is None


def test_resolve_deload_lower_than_previous_week():
    res = resolve_weight(_prof(e1rm=120.0), Prescription(is_deload=True, deload_pct=0.60),
                         last_non_deload=90.0)
    assert res.weight < 90.0


# ═══════════════════════════════════════════════════════════════════════════
# 10. Иерархия приоров (T69–T72, §3.9)
# ═══════════════════════════════════════════════════════════════════════════
def test_pick_prefers_exercise_profile():
    base = pick_e1rm(_prof())
    assert base.source == "exercise" and base.e1rm == 107.0


def test_pick_variation_from_parent():
    base = pick_e1rm(Profile(e1rm=None, parent_e1rm=107.0, confidence=0.8))
    assert base.source == "variation_parent"
    assert base.e1rm < 107.0            # перенос занижен намеренно
    assert base.confidence <= 0.45


def test_pick_pattern_prior_is_more_conservative_than_parent():
    parent = pick_e1rm(Profile(e1rm=None, parent_e1rm=100.0, confidence=0.7))
    pattern = pick_e1rm(Profile(e1rm=None, pattern_e1rm=100.0, confidence=0.7))
    assert pattern.e1rm <= parent.e1rm


def test_conservative_start_uses_bodyweight():
    """Д-10: приор из антропометрии, а не «20 кг»."""
    e = conservative_start_e1rm(Profile(bodyweight_kg=80, experience="intermediate",
                                        pattern_family="squat"))
    assert e == pytest.approx(72.0)


def test_conservative_start_female_lower():
    male = conservative_start_e1rm(Profile(bodyweight_kg=70, sex="male"))
    female = conservative_start_e1rm(Profile(bodyweight_kg=70, sex="female"))
    assert female < male


def test_conservative_start_older_lower():
    young = conservative_start_e1rm(Profile(bodyweight_kg=80, age=30))
    old = conservative_start_e1rm(Profile(bodyweight_kg=80, age=60))
    assert old < young


def test_conservative_start_needs_working_weight_conversion():
    """Типичная ошибка: приор e1RM использовать как рабочий вес."""
    e1rm_prior = conservative_start_e1rm(
        Profile(bodyweight_kg=80, experience="intermediate", pattern_family="squat"))
    working = target_weight(e1rm_prior, 8, 3)
    assert working < e1rm_prior * 0.75


# ═══════════════════════════════════════════════════════════════════════════
# 11. Выбросы и смена режима (T49–T54)
# ═══════════════════════════════════════════════════════════════════════════
def test_classify_accepts_normal_point():
    est = aggregate_sessions([_set(f"s{i}", 107.0 + i * 0.2) for i in range(5)])
    assert classify_point(107.3, est) == ACCEPT


def test_classify_flags_big_outlier():
    est = aggregate_sessions([_set(f"s{i}", 107.0 + i * 0.2) for i in range(5)])
    assert classify_point(186.7, est) == FLAG_OUTLIER


def test_aggregate_stable_after_outlier_point():
    """И-4: выброс не меняет рекомендацию на следующую тренировку."""
    before = aggregate_sessions([_set(f"s{i}", 107.0) for i in range(4)])
    after = aggregate_sessions([_set(f"s{i}", 107.0) for i in range(4)]
                               + [ExposureSet(session_id="s9", e1rm=186.7, is_outlier=True)])
    assert after.value == pytest.approx(before.value, rel=0.01)


# ═══════════════════════════════════════════════════════════════════════════
# 12. Гейт прогрессии (§3.11, AC-5.3)
# ═══════════════════════════════════════════════════════════════════════════
def test_progression_allowed_when_plan_done():
    ok, reason = progression_allowed(done=4, target=4, median_rir_dev=0.0)
    assert ok and reason == "ok"


@pytest.mark.parametrize("kwargs,reason_part", [
    ({"done": 1, "target": 4}, "plan_not_completed"),
    ({"done": 4, "target": 4, "skipped": True}, "skipped"),
    ({"done": 4, "target": 4, "median_rir_dev": -2.0}, "too_heavy"),
    ({"done": 4, "target": 4, "pain_flag": True}, "pain"),
    ({"done": 4, "target": 4, "deload": True}, "deload"),
    ({"done": 4, "target": 4, "quality_flags": True}, "quality"),
    ({"done": 4, "target": 4, "missed_reps": True}, "missed"),
])
def test_progression_blocked(kwargs, reason_part):
    ok, reason = progression_allowed(**kwargs)
    assert not ok
    assert reason_part in reason


# ═══════════════════════════════════════════════════════════════════════════
# 13. Сквозной сценарий §10.1 (все числа из спеки)
# ═══════════════════════════════════════════════════════════════════════════
def test_end_to_end_first_workout_no_history():
    """Клиент 80 кг, intermediate: старт -> 3 подхода -> TRUSTED -> вес 55."""
    profile = Profile(bodyweight_kg=80, experience="intermediate",
                      pattern_family="squat")
    prior = conservative_start_e1rm(profile)
    assert prior == pytest.approx(72.0)

    first = resolve_weight(profile, Prescription(reps=8, rir=3), Equipment(step=KG))
    assert first.phase == "ESTIMATE"
    assert first.weight == pytest.approx(52.5)

    # три подхода в трёх сессиях
    sets = [
        ExposureSet(session_id="s1", e1rm=e1rm_from_exposure(52.5, 11), quality=0.80),
        ExposureSet(session_id="s2", e1rm=e1rm_from_exposure(55.0, 10), quality=1.00),
        ExposureSet(session_id="s3", e1rm=e1rm_from_exposure(55.0, 10), quality=0.60),
    ]
    est = aggregate_sessions(sets)
    c = confidence(est)
    assert est.n_eff == pytest.approx(2.4, abs=1e-6)
    assert 0.70 <= est.value <= 74.0
    assert c > CONF_SOFT_CAP
    assert phase_of(est.n_eff, c) == "TRUSTED"

    second = resolve_weight(
        Profile(e1rm=est.value, confidence=c, phase="TRUSTED", cv=est.cv),
        Prescription(reps=8, rir=2), Equipment(step=KG), last_prescribed=52.5)
    assert second.weight == pytest.approx(55.0)
