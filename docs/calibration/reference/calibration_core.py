"""Эталонная реализация ядра автоматической калибровки рабочих весов.

Соответствует docs/calibration/CALIBRATION_SPEC.md §3.1–§3.13 и
docs/calibration/QA_TEST_MATRIX.md (T01–T72).

Жёсткие принципы:
* только stdlib (math, dataclasses, typing);
* чистые функции: нет БД, сети, файлов, часов — время/даты передаются параметром;
* детерминизм: один вход -> один выход, никакого random;
* невалидный ввод -> ``None`` + причина, а НЕ исключение (D17);
* float-сравнения только с EPS = 1e-6.

``РАСХОЖДЕНИЕ-N`` — места, где спецификация и QA-матрица дают разные числа;
выбор и мотивировка — в комментариях рядом с кодом и в test_calibration_core.py.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Sequence

ALGO_VERSION = "calibration_v1"

# ── Константы §10.2 ──────────────────────────────────────────────────────────
EPS = 1e-6
KG_PER_LB = 0.45359237
LB_STEP = 0.25                # «круглый» ввод в lb (5/10/225 lb)
WINDOW_MAX_N = 12             # максимум экспозиций в окне
WINDOW_DAYS = 56              # окно 8 недель
MAX_REPS_FOR_E1RM = 12        # окно Эпли: 1 <= re <= 12
MAX_REPS_INPUT = 100          # доменный предел ввода повторов
K_CONF_N = 1.6                # насыщение confidence по объёму
K_CONF_DISP = 0.08            # CV 8 % — «половина уверенности»
TAU_FRESH_WEEKS = 10.0        # свежесть: 1 / (1 + weeks/10)
CONF_TRUSTED = 0.55           # порог TRUSTED
CONF_MAX = 0.97               # идеальной уверенности не бывает
CONF_SOFT_CAP = 0.6           # жёсткий clamp И-3 при n_eff < 2
CV_PRIOR = 0.08               # prior разброса при n < 3
DELOAD_CEILING = 0.62         # делоад не тяжелее 62 % e1RM
MAD_SCALE = 1.4826            # MAD -> sigma
MAD_FLOOR = 0.02              # пол масштаба: 2 % от центра
HULL_SIGMA = 3.0              # hull-обрезка по 3 sigma
STALE_DAYS = 42               # > 42 дней без валидной экспозиции -> STALE


# ═════════════════════════════════════════════════════════════════════════════
# Общая математика
# ═════════════════════════════════════════════════════════════════════════════
def clamp(x: float, lo: float, hi: float) -> float:
    """Зажать x в [lo, hi]."""
    return lo if x < lo else hi if x > hi else x


def round_half_up(x: float) -> int:
    """Половина ВВЕРХ (не банковское ``round()``, D12)."""
    return int(math.floor(x + 0.5))


def lb_to_kg(lb: float) -> float:
    """Фунты -> кг (полная точность, без квантизации)."""
    return lb * KG_PER_LB


def kg_to_lb(kg: float) -> float:
    """Кг -> фунты (полная точность, без квантизации)."""
    return kg / KG_PER_LB


def quantize_lb(lb: float, step: float = LB_STEP) -> float:
    """Привести ввод в lb к сетке ``step`` lb (в зале пишут 5, а не 2.268)."""
    return round_half_up(lb / step) * step


def weighted_median(pairs: Sequence[tuple[float, float]]) -> float | None:
    """Взвешенная медиана; при равенстве cum == half — середина двух центров."""
    items = sorted(((v, max(w, 0.0)) for v, w in pairs), key=lambda p: p[0])
    if not items:
        return None
    total = sum(w for _, w in items)
    if total <= 0:
        return items[len(items) // 2][0]
    half, cum = total / 2.0, 0.0
    for i, (v, w) in enumerate(items):
        cum += w
        if cum > half + 1e-12:
            return v
        if abs(cum - half) <= 1e-12 and i + 1 < len(items):
            return (v + items[i + 1][0]) / 2.0
    return items[-1][0]


def weighted_mean(pairs: Sequence[tuple[float, float]]) -> float | None:
    """Взвешенное среднее."""
    p = [(v, max(w, 0.0)) for v, w in pairs]
    total = sum(w for _, w in p)
    return sum(v * w for v, w in p) / total if total > 0 else None


def weighted_cv(pairs: Sequence[tuple[float, float]], center: float) -> float:
    """Взвешенный коэффициент вариации относительно center."""
    p = [(v, max(w, 0.0)) for v, w in pairs]
    total = sum(w for _, w in p)
    if total <= 0 or center <= 0:
        return 0.0
    var = sum(w * (v - center) ** 2 for v, w in p) / total
    return math.sqrt(max(var, 0.0)) / center


def drop_extremes(pairs: Sequence[tuple[float, float]], k: int = 1):
    """Усечённое среднее: убрать по k крайних значений с каждой стороны."""
    items = sorted(pairs, key=lambda p: p[0])
    if len(items) <= 2 * k:
        middle = len(items) // 2
        return items[middle: middle + 1] or items
    return items[k: len(items) - k]


# ═════════════════════════════════════════════════════════════════════════════
# §3.1 Нормализация ввода (единицы, семантика нагрузки)
# ═════════════════════════════════════════════════════════════════════════════
SEMANTICS = ("per_hand", "total", "per_side_machine", "assisted_machine",
             "stack", "band_level", "bodyweight", "bodyweight_plus")


@dataclass(frozen=True)
class CanonicalLoad:
    """Каноническая нагрузка в кг + раздельные external/volume (Д-8, Д-9)."""
    kg: float = 0.0
    external_per_rep: float = 0.0   # по ней считается e1RM
    volume_per_rep: float = 0.0     # по ней считается тоннаж
    semantics: str = "total"
    valid: bool = True
    error: str | None = None

    @property
    def invalid(self) -> bool:
        return not self.valid

    @property
    def basis(self) -> str:
        return basis_of(self.semantics)


def basis_of(semantics: str) -> str:
    """Пространство чисел; смешивать разные basis в агрегате запрещено (D1)."""
    if semantics == "per_hand":
        return "per_implement"
    if semantics in ("bodyweight", "bodyweight_plus"):
        return "bodyweight"
    if semantics == "assisted_machine":
        return "assisted"
    return "total_external"


def basis_mismatch(a: str, b: str) -> bool:
    """20 кг «на гантель» и 40 кг «суммарно» — разные величины (D1)."""
    return basis_of(a) != basis_of(b)


def normalize_load(value, unit: str = "kg",
                   load_semantics: str = "total") -> CanonicalLoad:
    """§3.1: привести ввод к кг и разделить нагрузку для e1RM и для тоннажа.

    * ``lb`` -> кг точной константой; lb-ввод квантизуется к 0.25 lb (в зале
      пишут 5 lb, а не 2.268), хранение всегда в кг;
    * ``per_hand`` (гантели: введён вес ОДНОЙ) -> external = w, volume = 2w (D1);
    * ``per_side_machine`` -> external = 2w; ``assisted_machine`` -> external = -w;
    * невалидный ввод -> ``valid=False`` + ``error``, без исключений (D17).
    """
    if unit not in ("kg", "lb"):
        return CanonicalLoad(valid=False, error="unknown_unit")
    if load_semantics not in SEMANTICS:
        return CanonicalLoad(valid=False, error="unknown_semantics")
    if value is None or isinstance(value, bool):
        return CanonicalLoad(valid=False, error="invalid_weight")
    try:
        num = float(value)                      # строки коэрцируются (T27)
    except (TypeError, ValueError):
        return CanonicalLoad(valid=False, error="invalid_weight")
    if not math.isfinite(num):
        return CanonicalLoad(valid=False, error="invalid_weight")

    w_kg = lb_to_kg(quantize_lb(num)) if unit == "lb" else num
    is_bw = load_semantics in ("bodyweight", "bodyweight_plus")
    if abs(num) <= EPS:
        if is_bw:                               # чистое ТВ: 0 кг добавки — валидно
            return CanonicalLoad(kg=0.0, semantics=load_semantics)
        return CanonicalLoad(valid=False, error="zero_load")
    if num < 0:
        return CanonicalLoad(valid=False, error="weight_out_of_range")
    if w_kg > 600:
        return CanonicalLoad(valid=False, error="weight_out_of_range")
    if load_semantics == "band_level":
        return CanonicalLoad(valid=False, error="non_quantitative")

    external = volume = w_kg
    if load_semantics == "per_hand":
        external, volume = w_kg, 2.0 * w_kg      # D1: НЕ 2x в e1RM
    elif load_semantics == "per_side_machine":
        external, volume = 2.0 * w_kg, 2.0 * w_kg
    elif load_semantics == "assisted_machine":
        external, volume = -w_kg, 0.0            # противовес: больше = легче
    return CanonicalLoad(kg=w_kg, external_per_rep=external,
                         volume_per_rep=volume, semantics=load_semantics)


# ═════════════════════════════════════════════════════════════════════════════
# §3.2 RIR/RPE -> эффективные повторы
# ═════════════════════════════════════════════════════════════════════════════
def has_fractional_rir(rir) -> bool:
    """D16: дробный RIR (1.5) — только «оценочный», нужен флаг."""
    if rir is None:
        return False
    try:
        return abs(float(rir) - round(float(rir))) > EPS
    except (TypeError, ValueError):
        return False


def effective_reps(reps, rir=None, rpe=None, feedback=None,
                   experience: str = "intermediate", n_valid: int = 0):
    """§3.2: ``re = reps + RIR``; возвращает ``(re, src)`` либо ``(None, причина)``.

    Гварды (D2/D5/D17): RPE в поле RIR -> ``suspect_rpe_in_rir``; RIR вне 0..10
    -> reject (не клип); reps<=0 -> ``no_reps``; reps>100 -> ``reps_out_of_range``;
    окно Эпли 1..12 иначе ``out_of_window``.
    """
    if rir is not None:
        try:
            rir = float(rir)
        except (TypeError, ValueError):
            return None, "rir_not_a_number"
    if rpe is not None:
        try:
            rpe = float(rpe)
        except (TypeError, ValueError):
            return None, "rpe_not_a_number"
    if reps is None:
        return None, "no_reps"
    try:
        reps = float(reps)
    except (TypeError, ValueError):
        return None, "no_reps"

    # D2: «осталось 8» при 5 повторах физически невозможно -> это RPE
    if rir is not None and rpe is None and rir > 5 and reps <= 5:
        return None, "suspect_rpe_in_rir"
    if rir is not None and not (0 <= rir <= 10):
        return None, "rir_out_of_range"
    if reps <= 0:
        return None, "no_reps"
    if reps > MAX_REPS_INPUT:
        return None, "reps_out_of_range"

    if rir is not None:
        re, src = reps + rir, "explicit"
        if rir > 5:
            src = "explicit_soft"               # RIR 6+ — шум, качество ниже
    elif rpe is not None and 1 <= rpe <= 10:
        re, src = reps + (10.0 - rpe), "rpe"
    elif feedback == "failed":
        re, src = reps, "failed"                # не дожал
    elif feedback == "heavy":
        re, src = reps + 1.0, "chip"
    elif feedback == "normal":
        re, src = reps + 2.0, "chip"
    elif feedback == "light":
        re, src = reps + 4.0, "chip"
    else:
        re, src = reps + 2.0, "missing"         # D5: консервативно + штраф

    if experience == "beginner" and n_valid < 5:  # новичок завышает RIR
        re, src = max(reps, re - 1.0), src + "_beginner_adj"

    if re < 1 or re > MAX_REPS_FOR_E1RM:        # окно валидности Эпли (Д-1)
        return None, "out_of_window"
    return re, src


# ═════════════════════════════════════════════════════════════════════════════
# §3.3 Валидность и качество экспозиции
# ═════════════════════════════════════════════════════════════════════════════
Q_RIR_SRC = {"explicit": 1.00, "rpe": 0.85, "failed": 0.90,
             "chip": 0.60, "missing": 0.50, "explicit_soft": 0.55}
Q_FLAG = {"none": 1.00, "technique": 0.30, "rom_short": 0.60,
          "nonstandard": 0.50, "with_help": 0.20}
Q_CONTEXT = {"same_exercise": 1.00, "same_pattern": 0.85,
             "variation_parent": 0.80, "new_equipment": 0.90}


def base_src(src: str) -> str:
    """Снять суффикс ``_beginner_adj`` для поиска в таблице качества."""
    return src.replace("_beginner_adj", "")


def validate_exposure(reps, is_warmup: bool = False,
                      completed_with_help: bool = False,
                      safety_flag: str = "none") -> tuple[bool, str | None]:
    """§3.3: пригодна ли экспозиция для калибровки."""
    if reps is None or reps <= 0:
        return False, "no_reps"
    if is_warmup:
        return False, "warmup"
    if completed_with_help:
        return False, "assisted"
    if safety_flag == "pain":
        return False, "pain"
    if reps > 30:
        return False, "too_many_reps"
    return True, None


def exposure_quality(re, rir_src: str = "explicit",
                     flags: str = "none", context: str = "same_exercise") -> float:
    """§3.3: вес доверия q in [0.05, 1.0] (таблица «80x8» в §3.3)."""
    if re is None:
        return 0.0
    if 4 <= re <= 10:
        q_rep = 1.00
    elif 2 <= re <= 3:
        q_rep = 0.85
    elif re in (1, 11, 12):
        q_rep = 0.80
    else:
        q_rep = 0.60
    q = (q_rep * Q_RIR_SRC.get(base_src(rir_src), 0.50)
         * Q_FLAG.get(flags, 0.50) * Q_CONTEXT.get(context, 1.00))
    return clamp(q, 0.05, 1.0)


# ═════════════════════════════════════════════════════════════════════════════
# §3.4 e1RM одной экспозиции
# ═════════════════════════════════════════════════════════════════════════════
def epley_e1rm(load_kg: float, re: float) -> float:
    """Чистая формула Эпли (без гвардов) — сверка с эталонами QA-матрицы."""
    return load_kg * (1.0 + re / 30.0)


def e1rm_from_exposure(load_kg_external, re) -> float | None:
    """§3.4: e1RM подхода. ``re == 1`` -> ровно вес (D4), окно 1..12."""
    if load_kg_external is None or re is None:
        return None
    try:
        load, reps = float(load_kg_external), float(re)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(load) or not (0 < load <= 600):
        return None
    if not (1 <= reps <= MAX_REPS_FOR_E1RM):
        return None
    if reps == 1:
        return load                            # Эпли врёт на 1 повторе (D4)
    return load * (1.0 + reps / 30.0)


def domain_flags(e1rm) -> list[str]:
    """Доменные флаги T32/T33: значение валидно, но требует внимания."""
    if e1rm is None:
        return []
    out = []
    if e1rm > 350:
        out.append("beyond_typical_1rm")
    if e1rm > 500:
        out.append("outlier_domain")
    if e1rm < 5:
        out.append("below_typical_1rm")
    return out


# ═════════════════════════════════════════════════════════════════════════════
# §3.5 Двухуровневая робастная агрегация окна (Д-15, D10)
# ═════════════════════════════════════════════════════════════════════════════
@dataclass(frozen=True)
class ExposureSet:
    """Подход в журнале (упражнение x сессия) — вход агрегации."""
    session_id: str
    e1rm: float | None = None
    quality: float = 1.0
    is_valid: bool = True
    is_outlier: bool = False
    at: float | None = None          # отметка времени передаётся извне


@dataclass(frozen=True)
class Point:
    """Уровень 1: несколько подходов одной сессии -> ОДНА точка."""
    value: float
    q: float
    session_id: str = ""
    at: float | None = None
    sets_count: int = 1


@dataclass(frozen=True)
class Estimate:
    """Агрегат окна: e1RM + объём (n_eff) + разброс (cv)."""
    value: float | None = None
    n_eff: float = 0.0
    cv: float = 0.0
    center: float | None = None
    scale: float = 0.0
    sessions: int = 0
    flags: tuple[str, ...] = ()
    points: tuple[Point, ...] = ()


def aggregate_sessions(sets: Iterable[ExposureSet],
                       window_max_n: int = WINDOW_MAX_N) -> Estimate:
    """§3.5: агрегация окна в ДВА уровня (Д-15).

    Уровень 1: подходы одной сессии -> одна точка (weighted median, q = max q).
    Уровень 2: точки сессий -> n_eff = СУММА q ПО СЕССИЯМ; центр = медиана;
    scale = max(1.4826*MAD, 2 % центра); при n >= 3 — hull 3sigma; при n >= 4 —
    усечённое взвешенное среднее; при n < 3 — медиана и CV_PRIOR.

    Ключевое следствие D10: 4 подхода в ОДНОЙ сессии дают n_eff <= 1,
    4 подхода в 4 сессиях — n_eff ~ 4. Подходы не множат доверие.
    """
    grouped: dict[str, list[ExposureSet]] = {}
    for s in sets:
        if s is None or not s.is_valid or s.is_outlier:
            continue
        if s.e1rm is None or not math.isfinite(s.e1rm) or s.e1rm <= 0:
            continue
        if s.quality <= 0:
            continue
        grouped.setdefault(s.session_id, []).append(s)

    points: list[Point] = []
    for sid, group in grouped.items():
        value = weighted_median([(x.e1rm, x.quality) for x in group])
        if value is None:
            continue
        points.append(Point(value=value, q=max(x.quality for x in group),
                            session_id=sid, sets_count=len(group),
                            at=min((x.at for x in group if x.at is not None),
                                   default=None)))
    # детерминированный порядок: по времени, при равенстве — по session_id
    points.sort(key=lambda p: (p.at if p.at is not None else 0.0, p.session_id))
    points = points[-window_max_n:]
    if not points:
        return Estimate(flags=("empty",))

    n = len(points)
    pairs = [(p.value, p.q) for p in points]
    n_eff = round(sum(p.q for p in points), 6)        # Σ ПО СЕССИЯМ, не по подходам
    center = weighted_median(pairs)
    mad_w = weighted_median([(abs(p.value - center), p.q) for p in points]) or 0.0
    flags: list[str] = []
    if n >= 3 and mad_w <= EPS and len({round(p.value, 9) for p in points}) > 1:
        flags.append("mad_degenerate")                # D9: слепая зона MAD = 0
    scale = max(MAD_SCALE * mad_w, MAD_FLOOR * center)

    clamped = [(clamp(p.value, center - HULL_SIGMA * scale,
                      center + HULL_SIGMA * scale), p.q) for p in points]
    if n >= 3:
        est_pairs = clamped if n < 4 else drop_extremes(clamped, k=1)
        est = weighted_mean(est_pairs)
    else:
        est = center                                  # медиана при n = 1..2
    cv = weighted_cv(clamped, est)
    if n < 3:
        cv = max(cv, CV_PRIOR)                        # D9: prior вместо CV=0
    if n_eff < 2:
        flags.append("insufficient_data")
    return Estimate(value=est, n_eff=n_eff, cv=cv, center=center, scale=scale,
                    sessions=n, flags=tuple(flags), points=tuple(points))


# ═════════════════════════════════════════════════════════════════════════════
# §3.6 Фильтр выбросов и «повторяющийся сигнал»
# ═════════════════════════════════════════════════════════════════════════════
ACCEPT = "ACCEPT"
ACCEPT_AS_REGIME_CHANGE = "ACCEPT_AS_REGIME_CHANGE"
HOLD_FOR_CONFIRMATION = "HOLD_FOR_CONFIRMATION"
FLAG_OUTLIER = "FLAG_OUTLIER"


def classify_point(value: float, est: Estimate, quality: float = 1.0,
                   feedback: str = "normal",
                   last_points: Sequence[Point] = ()) -> str:
    """§3.6: выброс или смена режима? Порог зависит от объёма данных."""
    if est.center is None or est.scale <= 0:
        return ACCEPT
    z = (value - est.center) / est.scale
    dev = abs(value / est.center - 1.0)
    z_thr = 3.5 if est.n_eff >= 3 else 4.5
    dev_thr = 0.20 if est.n_eff >= 3 else 0.30
    if abs(z) <= z_thr and dev <= dev_thr:
        return ACCEPT
    direction = 1 if value > est.center else -1
    same_dir = [p for p in last_points[-3:]
                if (p.value - est.center) * direction > 0
                and abs((p.value - est.center) / max(est.scale, 1e-9)) > 2.0]
    if len(same_dir) >= 2:
        return ACCEPT_AS_REGIME_CHANGE               # смена режима, не выброс
    if quality >= 0.8 and feedback == "nonstandard":
        return HOLD_FOR_CONFIRMATION
    return FLAG_OUTLIER                              # факт пишем, калибровку не трогаем


# ═════════════════════════════════════════════════════════════════════════════
# §3.7 Confidence и фаза
# ═════════════════════════════════════════════════════════════════════════════
def confidence(est: Estimate, weeks_since_last: float = 0.0,
               pain_flag: bool = False) -> float:
    """§3.7: уверенность in [0, 0.97] + жёсткий clamp И-3 (n_eff < 2 -> c <= 0.6).

    Время — параметр (детерминизм). Эталоны §3.13: n=1/CV2% -> 0.437,
    n=2/CV2% -> 0.672, n=3/CV5%/2 нед -> 0.507.
    """
    n_eff = max(est.n_eff, 0.0)
    c_n = 1.0 - math.exp(-n_eff / K_CONF_N)
    c_disp = clamp(1.0 / (1.0 + (est.cv / K_CONF_DISP) ** 2), 0.30, 1.0)
    c_fresh = 1.0 / (1.0 + max(weeks_since_last, 0.0) / TAU_FRESH_WEEKS)
    c = clamp(c_n * c_disp * c_fresh * (0.7 if pain_flag else 1.0),
              0.0, CONF_MAX)
    if n_eff < 2:
        c = min(c, CONF_SOFT_CAP)                    # И-3: отдельный clamp в коде
    return round(c, 3)


def phase_of(n_eff: float, c: float, weeks_since_last: float | None = None,
             pain_flag: bool = False) -> str:
    """§1.3: ESTIMATE -> SOFT -> TRUSTED, STALE при перерыве/болезни."""
    if pain_flag or (weeks_since_last is not None
                     and weeks_since_last * 7.0 > STALE_DAYS):
        return "STALE"
    if n_eff <= 0:
        return "ESTIMATE"
    if n_eff >= 2 and c >= CONF_TRUSTED:
        return "TRUSTED"
    return "SOFT"


# ═════════════════════════════════════════════════════════════════════════════
# §3.10 Округление под оборудование
# ═════════════════════════════════════════════════════════════════════════════
@dataclass(frozen=True)
class RoundResult:
    """Результат округления: значение + флаг + относительная ошибка."""
    weight: float | None
    flag: str | None = None
    requested: float | None = None
    rel_error: float = 0.0


def _grid_for(loads_or_step) -> tuple[list[float], float]:
    """Построить ряд доступных весов и шаг."""
    if isinstance(loads_or_step, (list, tuple)):
        loads = sorted({float(x) for x in loads_or_step})
        if not loads:
            return [], 1.0
        diffs = [b - a for a, b in zip(loads, loads[1:]) if b - a > EPS]
        return loads, (min(diffs) if diffs else loads[0])
    step = float(loads_or_step)
    if step <= 0:
        return [], 1.0
    return [round(i * step, 10) for i in range(1, int(600.0 / step) + 2)], step


def _finish_round(res: float, w: float) -> RoundResult:
    rel = (res - w) / w if w else 0.0
    return RoundResult(weight=res, requested=w, rel_error=rel,
                       flag="relative_error_gt_20pct" if abs(rel) > 0.20 else None)


def round_to_available(w, loads_or_step, direction: str = "nearest") -> RoundResult:
    """§3.10: округлить под доступное оборудование.

    * ничьи — ВВЕРХ, half-up, не банковское ``round()`` (D12):
      6.25 при шаге 2.5 -> 7.5; 11.25 -> 12.5; 13.75 -> 15.0;
    * ``w < step/2`` -> ``None`` + ``below_min_load``, а НЕ 0 кг (D13);
    * ``down`` с потерей > 8 % -> округляем вверх (малые веса, §3.10);
    * |отн. ошибка| > 20 % -> флаг ``relative_error_gt_20pct`` (T43/T70).
    """
    cands, step = _grid_for(loads_or_step)
    if not cands:
        return RoundResult(weight=None, flag="no_grid", requested=w)
    try:
        w = float(w)
    except (TypeError, ValueError):
        return RoundResult(weight=None, flag="invalid_weight")
    if not math.isfinite(w) or w <= 0:
        return RoundResult(weight=None, flag="below_min_load", requested=w)

    discrete = isinstance(loads_or_step, (list, tuple))
    floor_load = cands[0] if discrete else step
    if w < floor_load / 2.0 - EPS:
        return RoundResult(weight=None, flag="below_min_load", requested=w)

    if discrete:
        below = [c for c in cands if c <= w + EPS]
        above = [c for c in cands if c >= w - EPS]
        if direction == "down":
            if not below:
                return RoundResult(weight=None, flag="below_min_load", requested=w)
            res = max(below)
            if (w - res) / w > 0.08 and above:
                up = min(above)
                return RoundResult(weight=up, flag="down_exceeds_8pct_up",
                                   requested=w, rel_error=(up - w) / w)
            return _finish_round(res, w)
        if direction == "up":
            if not above:
                top = max(cands)
                return RoundResult(weight=top, flag="above_max_load",
                                   requested=w, rel_error=(top - w) / w)
            return _finish_round(min(above), w)
        return _finish_round(min(cands, key=lambda c: (abs(c - w), -c)), w)

    q = w / step
    if direction == "down":
        n = max(1, int(math.floor(q + 1e-9)))
        res = round(n * step, 10)
        if (w - res) / w > 0.08:                     # потеря > 8 % — вверх
            up = round((n + 1) * step, 10)
            return RoundResult(weight=up, flag="down_exceeds_8pct_up",
                               requested=w, rel_error=(up - w) / w)
        return _finish_round(res, w)
    if direction == "up":
        return _finish_round(round(max(1, int(math.ceil(q - 1e-9))) * step, 10), w)
    return _finish_round(round(max(1, round_half_up(q)) * step, 10), w)  # half-up


def pct_cap_expressible(prev: float, pct: float, step: float) -> bool:
    """D11: выразим ли процентный кап на сетке оборудования."""
    return pct * prev / step >= 1.0 - EPS


# ═════════════════════════════════════════════════════════════════════════════
# §3.8 Резолв веса
# ═════════════════════════════════════════════════════════════════════════════
def target_weight(e1rm, reps, rir) -> float | None:
    """§3.8: вес по reps/RIR из плана — главный драйвер килограммов.

    ``w = e1RM / (1 + (reps + rir)/30)``. Гварды: e1RM in (0, 700], reps 1..100,
    rir 0..10 (D17: ``target_weight(100, -30, 0)`` -> ``None``, не ZeroDivision).
    """
    if e1rm is None or reps is None or rir is None:
        return None
    try:
        e, r, ri = float(e1rm), float(reps), float(rir)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(e) or not (0 < e <= 700):
        return None
    if not math.isfinite(r) or r < 1 or r > MAX_REPS_INPUT:
        return None
    if not math.isfinite(ri) or not (0 <= ri <= 10):
        return None
    re_target = r + ri
    return e / (1.0 + re_target / 30.0) if re_target >= 1 else None


weight_for = target_weight          # имя из QA-матрицы


def deload_weight(e1rm, pct: float = 0.60, last_non_deload: float | None = None,
                  ceiling: float = DELOAD_CEILING) -> float | None:
    """§3.8 п.3: делоад — ОДНО основание (%e1RM) + инвариант «ниже рабочей» (D6/D18).

    ``w = min(pct*e1RM, 0.92*last_non_deload, 0.62*e1RM)``; reps/RIR делоада
    не ужесточаются — иначе формула переворачивает разгрузку в перегрузку.
    """
    if e1rm is None:
        return None
    try:
        e = float(e1rm)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(e) or e <= 0:
        return None
    w = pct * e
    if last_non_deload is not None and last_non_deload > 0:
        w = min(w, 0.92 * float(last_non_deload))
    return min(w, ceiling * e)


def deload_invariant_ok(normal_weight, deload_weight_) -> bool:
    """D6: разгрузка ОБЯЗАНА быть строго легче рабочей недели."""
    if normal_weight is None or deload_weight_ is None:
        return False
    return deload_weight_ < normal_weight - EPS


def deload_config_inverts(e1rm, normal_reps: int, normal_rir: int,
                          deload_reps: int, deload_rir: int,
                          pct: float = 0.60) -> bool:
    """T65/D6: конфигурация делоада, которая через reps/RIR даёт БОЛЬШЕ нормы.

    Инвариант ``deload < normal`` проверяется по обоим основаниям; если хотя бы
    одно его нарушает — конфигурацию нужно отклонить, а не «усреднить».
    """
    normal = target_weight(e1rm, normal_reps, normal_rir)
    by_reps = target_weight(e1rm, deload_reps, deload_rir)
    by_pct = deload_weight(e1rm, pct)
    if None in (normal, by_reps, by_pct):
        return True
    return by_reps >= normal - EPS or by_pct >= normal - EPS


def validate_deload_config(pct: float | None, mult: float | None) -> list[str]:
    """T66/D18: два основания делоада одновременно -> 17 % разброс, запрещено."""
    return ["conflicting_deload_basis"] if (pct is not None and mult is not None) else []


def cap_by_percent(w, prev, up_pct: float = 0.05, down_pct: float = 0.15):
    """Чистый процентный кап (эталоны T45–T48; может дать нецелый шаг, D11)."""
    if w is None or prev is None or prev <= 0:
        return w, False
    capped = clamp(float(w), prev * (1.0 - down_pct), prev * (1.0 + up_pct))
    return capped, abs(capped - float(w)) > EPS


def cap_in_steps(w, prev, step: float, up_pct: float = 0.05,
                 down_pct: float = 0.15, max_up_steps: int = 2,
                 max_down_steps: int = 4):
    """§3.8 п.4: кап В ШАГАХ оборудования, а не только в процентах (D11).

    ``up_steps = max(1, min(2, round(0.05*prev/step)))``,
    ``down_steps = max(2, min(4, round(0.15*prev/step)))``.
    """
    if w is None or prev is None or prev <= 0 or step <= 0:
        return w, False, {}
    up_steps = max(1, min(max_up_steps, round_half_up(up_pct * prev / step)))
    down_steps = max(2, min(max_down_steps, round_half_up(down_pct * prev / step)))
    up_cap, down_cap = up_steps * step, down_steps * step
    capped = clamp(float(w), prev - down_cap, prev + up_cap)
    info = {"up_cap": up_cap, "down_cap": down_cap,
            "up_steps": up_steps, "down_steps": down_steps}
    return capped, abs(capped - float(w)) > EPS, info


TRANSFER_DEFAULT = 0.85
PATTERN_DEFAULT = 0.80

CONSERVATIVE_FACTOR = {
    ("squat", "beginner"): 0.55, ("squat", "intermediate"): 0.90, ("squat", "advanced"): 1.20,
    ("hinge", "beginner"): 0.70, ("hinge", "intermediate"): 1.10, ("hinge", "advanced"): 1.50,
    ("hpush", "beginner"): 0.40, ("hpush", "intermediate"): 0.70, ("hpush", "advanced"): 0.95,
    ("vpush", "beginner"): 0.25, ("vpush", "intermediate"): 0.45, ("vpush", "advanced"): 0.60,
    ("hpull", "beginner"): 0.45, ("hpull", "intermediate"): 0.75, ("hpull", "advanced"): 1.00,
    ("vpull", "beginner"): 0.50, ("vpull", "intermediate"): 0.80, ("vpull", "advanced"): 1.05,
}


@dataclass(frozen=True)
class Equipment:
    """Оборудование: шаг — в единицах снаряда (D15), ряд — списком (D9)."""
    step: float = 2.5
    loads: tuple[float, ...] | None = None
    min_effective_load: float = 0.0
    is_barbell: bool = True
    weight_type: str = "external"


@dataclass(frozen=True)
class Prescription:
    """Предписание плана: reps/RIR + коридор %e1RM. Килограммов в плане нет."""
    reps: int = 8
    rir: int = 2
    pct_min: float | None = None
    pct_max: float | None = None
    is_deload: bool = False
    deload_pct: float = 0.60
    deload_mult: float | None = None


@dataclass(frozen=True)
class Profile:
    """Калибровочный профиль — входы иерархии pick_e1rm."""
    e1rm: float | None = None
    confidence: float = 0.0
    phase: str = "ESTIMATE"
    n_eff: float = 0.0
    cv: float = 0.0
    weeks_since_last: float = 0.0
    parent_e1rm: float | None = None
    pattern_e1rm: float | None = None
    history_e1rm: float | None = None
    prior_e1rm: float | None = None
    bodyweight_kg: float | None = None
    sex: str = "male"
    age: int | None = None
    experience: str = "intermediate"
    pattern_family: str = "squat"


@dataclass(frozen=True)
class TrainerOverride:
    """Оверрайд тренера: высший приоритет, с причиной и сроком."""
    weight: float | None = None
    reason: str = ""
    active: bool = True


@dataclass(frozen=True)
class Base:
    """Выбранная база e1RM после иерархии источников."""
    e1rm: float | None = None
    confidence: float = 0.0
    phase: str = "ESTIMATE"
    source: str = "none"


@dataclass(frozen=True)
class WeightResolution:
    """§3.8: снимок «какой вес на этот подход» + объяснение для UI."""
    weight: float | None = None
    e1rm_used: float | None = None
    confidence: float = 0.0
    phase: str = "ESTIMATE"
    range: tuple[float, float] | None = None
    corridor_applied: bool = False
    cap_applied: bool = False
    source: str = "none"
    flags: tuple[str, ...] = ()
    raw_weight: float | None = None
    explain: str = ""


def conservative_start_e1rm(profile: Profile) -> float:
    """§3.9 (Д-10): приор e1RM из антропометрии — формула, а не «20 кг»."""
    bw = profile.bodyweight_kg or 70.0
    factor = CONSERVATIVE_FACTOR.get(
        (profile.pattern_family, profile.experience), 0.55)
    if profile.sex == "female":
        factor *= 0.65
    if profile.age is not None and profile.age >= 55:
        factor *= 0.85
    return bw * factor


def pick_e1rm(profile: Profile) -> Base:
    """§3.9: exercise > вариация > паттерн > история > группа > старт.

    Коэффициенты переноса намеренно занижены (лучше недобрать, чем перебрать).
    """
    c = profile.confidence
    if profile.e1rm is not None and profile.e1rm > 0:
        return Base(profile.e1rm, c, profile.phase, "exercise")
    if profile.parent_e1rm:
        return Base(profile.parent_e1rm * TRANSFER_DEFAULT,
                    min(0.45, c * 0.7), "SOFT", "variation_parent")
    if profile.pattern_e1rm:
        return Base(profile.pattern_e1rm * PATTERN_DEFAULT,
                    min(0.45, c * 0.6), "SOFT", "pattern_prior")
    if profile.history_e1rm:
        return Base(profile.history_e1rm, 0.30, "SOFT", "history")
    if profile.prior_e1rm:
        return Base(profile.prior_e1rm, 0.15, "ESTIMATE", "group_prior")
    return Base(conservative_start_e1rm(profile), 0.10, "ESTIMATE",
                "conservative_start")


def display_range(weight, phase: str, confidence_: float,
                  cv: float = 0.0) -> tuple[float, float] | None:
    """§1.3/§5.2: вне TRUSTED показываем диапазон (§1.8: max(5 %, 1.5*CV))."""
    if weight is None or phase == "TRUSTED":
        return None
    pct = max(0.12 if phase == "ESTIMATE" else 0.08, 1.5 * cv)
    return (round(weight * (1 - pct), 2), round(weight * (1 + pct), 2))


def resolve_weight(profile: Profile, prescription: Prescription,
                   equipment: Equipment | None = None,
                   override: TrainerOverride | None = None,
                   last_prescribed: float | None = None,
                   last_non_deload: float | None = None,
                   cv: float | None = None) -> WeightResolution:
    """§3.8: полный резолв веса на тренировку.

    Иерархия: override > profile(e1RM) > history > prior > conservative_start.
    Порядок: reps/RIR -> коридор clamp -> делоад -> кап в ШАГАХ -> округление
    -> min_effective_load. Килограммы даёт только e1RM (D14).
    """
    equipment = equipment or Equipment()
    cv_val = cv if cv is not None else profile.cv

    # 0. Оверрайд тренера — высший приоритет (Д-6)
    if override is not None and override.active and override.weight is not None:
        return WeightResolution(
            weight=float(override.weight), e1rm_used=profile.e1rm,
            confidence=0.99, phase=profile.phase, source="trainer_override",
            flags=("override_applied",), raw_weight=float(override.weight),
            explain=f"Тренер назначил {override.weight:g} кг: {override.reason}")

    base = pick_e1rm(profile)
    if base.e1rm is None:
        return WeightResolution(source=base.source, flags=("no_e1rm",),
                                explain="Нет данных — нужен консервативный старт")

    flags: list[str] = []
    corridor_applied = False
    w_by_reps = None
    if prescription.is_deload:
        # 3. Делоад: ОДНО основание + инвариант «ниже рабочей недели» (D6/D18)
        w = deload_weight(base.e1rm, prescription.deload_pct, last_non_deload)
        flags.extend(validate_deload_config(prescription.deload_pct,
                                            prescription.deload_mult))
    else:
        # 1. reps/RIR — главный драйвер; 2. коридор %e1RM — ограничитель (Д-6)
        w = target_weight(base.e1rm, prescription.reps, prescription.rir)
        w_by_reps = w
        if w is None:
            flags.append("invalid_prescription")
        elif prescription.pct_min is not None and prescription.pct_max is not None:
            lo, hi = base.e1rm * prescription.pct_min, base.e1rm * prescription.pct_max
            cw = clamp(w, lo, hi)
            corridor_applied = abs(cw - w) > EPS
            if corridor_applied:
                flags.append("corridor_applied")
            w = cw
    raw_weight = w

    # 4. Кап относительно прошлого назначенного веса (Д-4/D11), не для делоада
    cap_applied = False
    if w is not None and last_prescribed and not prescription.is_deload:
        w, cap_applied, _ = cap_in_steps(w, last_prescribed, equipment.step)
        if cap_applied:
            flags.append("capped")
        if not pct_cap_expressible(last_prescribed, 0.05, equipment.step):
            flags.append("percent_cap_below_step")   # D11: 5 % < одного шага

    # 5. Округление: низкая уверенность/фаза -> вниз (в т.ч. коридором вниз)
    direction = "down" if base.phase in ("ESTIMATE", "SOFT", "STALE") else "nearest"
    if (corridor_applied and w is not None and w_by_reps is not None
            and w < w_by_reps - EPS):
        direction = "down"                           # §3.10: коридор вниз -> вниз
    grid = equipment.loads if equipment.loads else equipment.step
    rr = (round_to_available(w, grid, direction) if w is not None
          else RoundResult(None, "invalid_weight"))
    final = rr.weight
    if final is None:
        flags.append(rr.flag or "below_min_load")
        if equipment.min_effective_load > 0:
            final = equipment.min_effective_load
            flags.append("min_effective_load")
    else:
        if rr.flag:
            flags.append(rr.flag)
        if equipment.min_effective_load > 0 and final < equipment.min_effective_load - EPS:
            final = equipment.min_effective_load
            flags.append("min_effective_load")
    if final is not None and equipment.weight_type == "bodyweight_plus" and final <= 0:
        final = 0.0

    # 6. Диапазон + одна строка объяснения для UI
    rng = display_range(final if final is not None else raw_weight,
                        base.phase, base.confidence, cv_val)
    if raw_weight is not None:
        explain = (f"e1RM {base.e1rm:.1f} кг → {prescription.reps}×RIR"
                   f"{prescription.rir} = {raw_weight:.1f} кг")
    else:
        explain = f"e1RM {base.e1rm:.1f} кг → предписание невалидно"
    if corridor_applied:
        explain += " · коридор %e1RM"
    if cap_applied:
        explain += " · кап шагами"
    if final is not None:
        explain += f" → {final:g} кг"
    explain += f" · {base.source} · {base.phase}"

    return WeightResolution(
        weight=final, e1rm_used=round(base.e1rm, 4),
        confidence=base.confidence, phase=base.phase, range=rng,
        corridor_applied=corridor_applied, cap_applied=cap_applied,
        source=base.source, flags=tuple(dict.fromkeys(flags)),
        raw_weight=raw_weight, explain=explain)


# ═════════════════════════════════════════════════════════════════════════════
# §3.11 Гейт прогрессии (компактно — нужен для сценариев T67/T68)
# ═════════════════════════════════════════════════════════════════════════════
def plan_conflict(target: float | None, plan_weight: float | None,
                  tol: float = 0.02) -> bool:
    """D14: килограммы даёт только e1RM; расхождение с планом — явно в UI."""
    if target is None or plan_weight is None or plan_weight <= 0:
        return False
    return abs(target - plan_weight) / plan_weight > tol


def progression_allowed(*, deload: bool = False, done: int = 0, target: int = 0,
                        skipped: bool = False, median_rir_dev: float = 0.0,
                        quality_flags: bool = False, missed_reps: bool = False,
                        pain_flag: bool = False) -> tuple[bool, str]:
    """§3.11: система имеет право добавить вес только при выполнении условий."""
    if pain_flag:
        return False, "pain_or_injury"
    if deload:
        return False, "deload_week"
    if target <= 0 or done < math.ceil(target * 0.8):
        return False, "plan_not_completed"
    if skipped:
        return False, "sets_skipped"
    if median_rir_dev < -1.0:
        return False, "too_heavy_vs_plan"
    if quality_flags:
        return False, "quality_flags"
    if missed_reps:
        return False, "missed_reps"
    return True, "ok"
