/**
 * ИИ-Оракул — общие форматтеры и константы.
 *
 * Вынесены из страницы, чтобы чат, кабинет и карточки ответа считали числа
 * ОДИНАКОВО. Раньше каждая копия форматтера могла «поехать» отдельно —
 * в чате «9 330», в кабинете «9330».
 */

export const LETTER_COLOR = {
  Н: "#7ED957", Г: "#FF8A24", С: "#4FC3F7", П: "#C77DFF", Р: "#FF6B9D", К: "#FFC83F",
};

/* Русская плюрализация: 1 подход, 2 подхода, 5 подходов */
export function plural(n, one, few, many) {
  const v = Math.abs(Math.trunc(Number(n) || 0));
  if (v % 10 === 1 && v % 100 !== 11) return one;
  if (v % 10 >= 2 && v % 10 <= 4 && !(v % 100 >= 12 && v % 100 <= 14)) return few;
  return many;
}

export function fmtNum(v) {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  const str = Number.isInteger(n) ? String(n) : String(n).replace(".", ",");
  // Разряды пробелом: «9 330», а не «9330»
  return str.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function fmtWeight(w) {
  const s = fmtNum(w);
  return s === "—" ? s : `${s} кг`;
}

export function fmtDay(iso) {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : String(iso);
}

export function fmtShort(iso) {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}` : String(iso);
}

export function agoText(days) {
  if (days === null || days === undefined) return "нет данных";
  if (days === 0) return "сегодня";
  if (days === 1) return "вчера";
  return `${days} дн. назад`;
}

export function fmtTonnage(t) {
  const n = Number(t) || 0;
  if (n >= 10000) return `${fmtNum(Math.round(n / 100) / 10)} т`;
  return `${fmtNum(Math.round(n))} кг`;
}

/* ---------- ответ Оракула: текст с привязкой фактов ---------- */

export function pluralN(n, one, few, many) {
  return `${fmtNum(n)} ${plural(n, one, few, many)}`;
}
