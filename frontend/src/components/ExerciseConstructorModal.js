import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  X, Plus, AlertTriangle, Check, Search, Dumbbell, ChevronRight,
} from "@/lib/tabler-icons";
import { createExercise, updateExercise, findSimilarExercises } from "@/api";
import { useNavOverlay } from "@/context/NavChromeContext";
import "./ExerciseConstructorModal.css";

// Канонические ключи карты мышц (совпадают с backend/seed.py MUSCLE_CANON).
// Показываем тренировочные названия: тренеру важнее «ягодицы», чем «glutes».
const MUSCLES = [
  ["chest", "Грудь"],
  ["upper_back", "Верх спины"],
  ["lats", "Широчайшие"],
  ["traps", "Трапеция"],
  ["front_delts", "Передние дельты"],
  ["side_delts", "Средние дельты"],
  ["rear_delts", "Задние дельты"],
  ["biceps", "Бицепс"],
  ["triceps", "Трицепс"],
  ["forearms", "Предплечья"],
  ["abs", "Пресс"],
  ["obliques", "Косые"],
  ["lower_back", "Поясница"],
  ["glutes", "Ягодицы"],
  ["quads", "Квадрицепс"],
  ["hamstrings", "Бицепс бедра"],
  ["adductors", "Приводящие"],
  ["abductors", "Отводящие"],
  ["calves", "Голени"],
  ["neck", "Шея"],
];

const MUSCLE_LABEL = Object.fromEntries(MUSCLES);

const EQUIPMENT = [
  ["barbell", "Штанга"],
  ["dumbbell", "Гантели"],
  ["kettlebell", "Гиря"],
  ["cable", "Кроссовер / блок"],
  ["machine", "Тренажёр"],
  ["smith", "Смит"],
  ["bodyweight", "Свой вес"],
  ["band", "Резина"],
  ["other", "Другое"],
];

const CATEGORIES = [
  ["compound", "Многосуставное"],
  ["isolation", "Односуставное"],
  ["cardio", "Кардио"],
  ["mobility", "Мобильность"],
];

const WEIGHT_TYPES = [
  ["kg", "Килограммы"],
  ["bodyweight", "Свой вес"],
  ["band", "Резина"],
  ["machine_stack", "Стек тренажёра"],
  ["assisted", "С помощью"],
];

const VERDICT_META = {
  same: { label: "Похоже, это оно", tone: "warn" },
  variation: { label: "Вариация", tone: "info" },
  different: { label: "Похожее", tone: "muted" },
};

const emptyForm = (preset) => ({
  name: preset?.name || "",
  muscle_groups: preset?.muscle_groups || [],
  secondary_groups: preset?.secondary_groups || [],
  equipment: preset?.equipment || "",
  category: preset?.category || "",
  weight_type: preset?.weight_type || "",
  description: preset?.description || "",
  parent_slug: preset?.parent_slug || null,
  variation_label: preset?.variation_label || "",
  aliases: preset?.aliases || [],
});

/**
 * Конструктор упражнения.
 *
 * Тренер создаёт упражнение не «на глаз», а с подсказками:
 *  - пока вводит название, видит уже существующие похожие упражнения;
 *  - если это дубль — система просит подтверждение (или выбрать из справочника);
 *  - если это вариация — можно сразу привязать её к базовому движению;
 *  - синонимы («становка», «верхний блок») сохраняются в карточке и потом
 *    склеивают разные записи одного упражнения в истории.
 */
const ExerciseConstructorModal = ({
  preset = null,
  exercise = null,           // режим редактирования
  defaultMuscle = null,
  onSaved,
  onClose,
}) => {
  // Конструктор монтируется только открытым — нижняя панель ему мешает,
  // пока он на экране (перекрывает липкий футер с «Сохранить»).
  useNavOverlay(true);
  const isEdit = !!exercise;
  const [form, setForm] = useState(() => {
    const base = emptyForm(preset || exercise);
    if (preset?.name && !exercise) return base;
    if (!base.muscle_groups.length && defaultMuscle) {
      base.muscle_groups = [defaultMuscle];
    }
    return base;
  });
  const [aliasDraft, setAliasDraft] = useState("");
  const [similar, setSimilar] = useState([]);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [needForce, setNeedForce] = useState(false);
  const [advanced, setAdvanced] = useState(isEdit);
  const reqId = useRef(0);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  // Живой поиск похожих упражнений: дебаунс, чтобы не бить API на каждую букву.
  useEffect(() => {
    const name = (form.name || "").trim();
    if (name.length < 3) {
      setSimilar([]);
      setNeedForce(false);
      return undefined;
    }
    const id = ++reqId.current;
    setChecking(true);
    const t = setTimeout(() => {
      findSimilarExercises(name, exercise?.id)
        .then((res) => {
          if (id !== reqId.current) return;
          const matches = res?.matches || [];
          setSimilar(matches);
          setNeedForce(matches.some((m) => m.verdict === "same" && m.score >= 0.97));
        })
        .catch(() => {
          if (id === reqId.current) setSimilar([]);
        })
        .finally(() => {
          if (id === reqId.current) setChecking(false);
        });
    }, 420);
    return () => clearTimeout(t);
  }, [form.name, exercise?.id]);

  const toggleMuscle = (key, field) => {
    setForm((f) => {
      const list = f[field] || [];
      const next = list.includes(key) ? list.filter((m) => m !== key) : [...list, key];
      // Одна и та же мышца не может быть и основной, и вспомогательной.
      const other = field === "muscle_groups" ? "secondary_groups" : "muscle_groups";
      const cleared = (f[other] || []).filter((m) => !next.includes(m));
      return { ...f, [field]: next, [other]: cleared };
    });
  };

  const addAlias = () => {
    const value = aliasDraft.trim();
    if (!value) return;
    if (value.toLowerCase() === (form.name || "").trim().toLowerCase()) {
      setAliasDraft("");
      return;
    }
    if ((form.aliases || []).some((a) => a.toLowerCase() === value.toLowerCase())) {
      setAliasDraft("");
      return;
    }
    set({ aliases: [...(form.aliases || []), value].slice(0, 12) });
    setAliasDraft("");
  };

  const removeAlias = (alias) =>
    set({ aliases: (form.aliases || []).filter((a) => a !== alias) });

  const canSave = useMemo(
    () => (form.name || "").trim().length >= 3 && form.muscle_groups.length > 0 && !saving,
    [form.name, form.muscle_groups.length, saving],
  );

  const handleSave = async (force = false) => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name.trim(),
      muscle_groups: form.muscle_groups,
      secondary_groups: form.secondary_groups,
      equipment: form.equipment || null,
      category: form.category || null,
      weight_type: form.weight_type || null,
      description: (form.description || "").trim() || null,
      aliases: form.aliases,
      parent_slug: form.parent_slug || null,
      variation_label: (form.variation_label || "").trim() || null,
    };
    try {
      let saved;
      if (isEdit) {
        saved = await updateExercise(exercise.id, payload);
      } else {
        saved = await createExercise(payload, force ? { force: true } : undefined);
      }
      setSaving(false);
      if (onSaved) onSaved(saved || payload);
    } catch (e) {
      const detail = e?.response?.data?.detail;
      setSaving(false);
      if (e?.response?.status === 409) {
        setNeedForce(true);
      }
      setError(typeof detail === "string" ? detail : "Не удалось сохранить упражнение");
    }
  };

  const pickExisting = (match) => {
    if (!onSaved) return onClose && onClose();
    onSaved({
      id: match.id || null,
      name: match.name,
      slug: match.slug,
      muscle_group: null,
      from_catalog: true,
    });
  };

  return (
    <div className="ec-overlay" onClick={onClose} data-testid="ec-overlay">
      <div
        className="ec-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Конструктор упражнения"
        data-testid="ec-modal"
      >
        <div className="ec-grabber" aria-hidden="true" />

        <div className="ec-head">
          <h3>{isEdit ? "Редактировать упражнение" : "Новое упражнение"}</h3>
          <button className="ec-close" onClick={onClose} aria-label="Закрыть" data-testid="ec-close">
            <X size={18} />
          </button>
        </div>

        <div className="ec-body">
          {/* --- Название + подсказки --- */}
          <label className="ec-label" htmlFor="ec-name">Название</label>
          <div className="ec-input-wrap">
            <Dumbbell size={16} className="ec-input-icon" aria-hidden="true" />
            <input
              id="ec-name"
              className="ec-input"
              value={form.name}
              maxLength={120}
              placeholder="Например: Отведение голени назад в кроссовере"
              onChange={(e) => set({ name: e.target.value })}
              autoFocus
              data-testid="ec-name"
            />
          </div>

          {checking ? (
            <div className="ec-hint" data-testid="ec-checking">Проверяем справочник…</div>
          ) : null}

          {similar.length > 0 ? (
            <div className="ec-similar" data-testid="ec-similar">
              <div className="ec-similar-head">
                <Search size={13} /> Похожие в справочнике
              </div>
              {similar.map((m) => {
                const meta = VERDICT_META[m.verdict] || VERDICT_META.different;
                return (
                  <button
                    type="button"
                    key={m.id || m.slug || m.name}
                    className={`ec-similar-row ${meta.tone}`}
                    onClick={() => pickExisting(m)}
                    data-testid={`ec-similar-${m.slug || m.id}`}
                  >
                    <span className="ec-similar-name">{m.name}</span>
                    <span className={`ec-badge ${meta.tone}`}>{meta.label}</span>
                    <ChevronRight size={14} className="ec-similar-chevron" />
                  </button>
                );
              })}
              {needForce ? (
                <div className="ec-warn" data-testid="ec-duplicate-warn">
                  <AlertTriangle size={13} />
                  Такое упражнение уже есть. Выберите его выше или сохраните как
                  отдельное, если это другое движение.
                </div>
              ) : null}
            </div>
          ) : null}

          {/* --- Основные мышцы --- */}
          <label className="ec-label">
            Основные мышцы <span className="ec-req">*</span>
          </label>
          <div className="ec-chips" data-testid="ec-muscles">
            {MUSCLES.map(([key, label]) => (
              <button
                type="button"
                key={key}
                className={`ec-chip ${form.muscle_groups.includes(key) ? "active" : ""}`}
                onClick={() => toggleMuscle(key, "muscle_groups")}
                data-testid={`ec-muscle-${key}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* --- Вспомогательные мышцы --- */}
          <label className="ec-label">Вспомогательные мышцы</label>
          <div className="ec-chips" data-testid="ec-muscles-secondary">
            {MUSCLES.filter(([key]) => !form.muscle_groups.includes(key)).map(([key, label]) => (
              <button
                type="button"
                key={key}
                className={`ec-chip subtle ${form.secondary_groups.includes(key) ? "active" : ""}`}
                onClick={() => toggleMuscle(key, "secondary_groups")}
                data-testid={`ec-muscle2-${key}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* --- Синонимы --- */}
          <label className="ec-label" htmlFor="ec-alias">
            Синонимы названия
            <span className="ec-label-hint">
              — как вы и клиенты пишете это упражнение иначе
            </span>
          </label>
          <div className="ec-alias-row">
            <input
              id="ec-alias"
              className="ec-input"
              value={aliasDraft}
              maxLength={120}
              placeholder="отведение в кроссовере"
              onChange={(e) => setAliasDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addAlias();
                }
              }}
              data-testid="ec-alias-input"
            />
            <button
              type="button"
              className="ec-alias-add"
              onClick={addAlias}
              disabled={!aliasDraft.trim()}
              data-testid="ec-alias-add"
            >
              <Plus size={16} />
            </button>
          </div>
          {(form.aliases || []).length > 0 ? (
            <div className="ec-aliases" data-testid="ec-aliases">
              {form.aliases.map((a) => (
                <span className="ec-alias" key={a}>
                  {a}
                  <button type="button" onClick={() => removeAlias(a)} aria-label={`Удалить ${a}`}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          {/* --- Дополнительно --- */}
          <button
            type="button"
            className="ec-advanced-toggle"
            onClick={() => setAdvanced((v) => !v)}
            data-testid="ec-advanced-toggle"
          >
            {advanced ? "Скрыть детали" : "Снаряжение и детали"}
          </button>

          {advanced ? (
            <div className="ec-advanced" data-testid="ec-advanced">
              <div className="ec-field">
                <label className="ec-label" htmlFor="ec-equipment">Снаряжение</label>
                <select
                  id="ec-equipment"
                  className="ec-select"
                  value={form.equipment}
                  onChange={(e) => set({ equipment: e.target.value })}
                  data-testid="ec-equipment"
                >
                  <option value="">Не указано</option>
                  {EQUIPMENT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>

              <div className="ec-field">
                <label className="ec-label" htmlFor="ec-category">Тип</label>
                <select
                  id="ec-category"
                  className="ec-select"
                  value={form.category}
                  onChange={(e) => set({ category: e.target.value })}
                  data-testid="ec-category"
                >
                  <option value="">Не указано</option>
                  {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>

              <div className="ec-field">
                <label className="ec-label" htmlFor="ec-weight">Вес</label>
                <select
                  id="ec-weight"
                  className="ec-select"
                  value={form.weight_type}
                  onChange={(e) => set({ weight_type: e.target.value })}
                  data-testid="ec-weight-type"
                >
                  <option value="">Как у снаряжения</option>
                  {WEIGHT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>

              <div className="ec-field ec-field-full">
                <label className="ec-label" htmlFor="ec-parent">Вариация упражнения</label>
                <input
                  id="ec-parent"
                  className="ec-input"
                  value={form.parent_slug || ""}
                  placeholder="slug базового упражнения (например, leg-curl)"
                  onChange={(e) => set({ parent_slug: e.target.value.trim() || null })}
                  data-testid="ec-parent-slug"
                />
                <div className="ec-hint">
                  Заполните, если это модификация существующего движения
                  («в паузу», «узким хватом»). Вариация останется отдельным
                  упражнением, но будет связана с базой.
                </div>
              </div>

              {form.parent_slug ? (
                <div className="ec-field ec-field-full">
                  <label className="ec-label" htmlFor="ec-var-label">Модификатор</label>
                  <input
                    id="ec-var-label"
                    className="ec-input"
                    value={form.variation_label}
                    maxLength={40}
                    placeholder="в паузу"
                    onChange={(e) => set({ variation_label: e.target.value })}
                    data-testid="ec-variation-label"
                  />
                </div>
              ) : null}

              <div className="ec-field ec-field-full">
                <label className="ec-label" htmlFor="ec-desc">Описание / техника</label>
                <textarea
                  id="ec-desc"
                  className="ec-textarea"
                  value={form.description}
                  maxLength={600}
                  rows={3}
                  placeholder="Коротко: исходное положение, амплитуда, на что смотреть"
                  onChange={(e) => set({ description: e.target.value })}
                  data-testid="ec-description"
                />
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="ec-error" data-testid="ec-error">{error}</div>
          ) : null}
        </div>

        <div className="ec-foot">
          <button
            type="button"
            className="ec-btn ghost"
            onClick={onClose}
            data-testid="ec-cancel"
          >
            Отмена
          </button>
          {needForce ? (
            <button
              type="button"
              className="ec-btn warn"
              onClick={() => handleSave(true)}
              disabled={saving}
              data-testid="ec-save-force"
            >
              Всё равно создать
            </button>
          ) : null}
          <button
            type="button"
            className="ec-btn primary"
            onClick={() => handleSave(false)}
            disabled={!canSave}
            data-testid="ec-save"
          >
            {saving ? "Сохраняем…" : isEdit ? "Сохранить" : (<><Check size={15} /> Создать</>)}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ExerciseConstructorModal;
export { MUSCLES as CONSTRUCTOR_MUSCLES, MUSCLE_LABEL as CONSTRUCTOR_MUSCLE_LABEL };
