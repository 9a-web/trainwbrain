/**
 * BorderBeam — анимированный «бегущий луч» по контуру блока.
 *
 * shadcn-обёртка над npm-пакетом `border-beam`: приложение импортирует только
 * `@/components/ui/border-beam`, поэтому замена реализации (свои кейфреймы,
 * другой пакет) не заденет ни одного потребителя.
 *
 * Проект собирается как JSX — в components.json стоит `"tsx": false`, поэтому
 * `export type` из оригинального .tsx невозможен. Типы описаны через JSDoc:
 * редактор читает их так же, как .d.ts, и автодополнение пропсов работает.
 *
 * Пакет уже сам уважает `prefers-reduced-motion` (плавно гасит анимацию) и
 * ставит её на паузу через IntersectionObserver, когда блок ушёл за пределы
 * вьюпорта, — дублировать эту логику в потребителях не нужно.
 *
 * @typedef {"sm" | "md" | "line" | "pulse-outside" | "pulse-inner"} BorderBeamSize
 *   `md` — луч обходит весь контур, `line` — только нижняя грань,
 *   `pulse-*` — дыхание без вращения.
 * @typedef {"colorful" | "mono" | "ocean" | "sunset" | "forest" | "candy" | "ice" | "gold"} BorderBeamColorVariant
 * @typedef {"dark" | "light" | "auto"} BorderBeamTheme
 *
 * @typedef {object} BorderBeamProps
 * @property {React.ReactNode} children Блок, который оборачиваем; его
 *   border-radius пакет определяет сам и следит за изменениями.
 * @property {BorderBeamSize} [size="md"]
 * @property {BorderBeamColorVariant} [colorVariant="colorful"]
 * @property {BorderBeamTheme} [theme="dark"]
 * @property {number} [duration] Секунд на один оборот луча.
 * @property {boolean} [active=true] Выключенный луч плавно гаснет.
 * @property {number} [borderRadius] Явный радиус, если автоопределение врёт.
 * @property {number} [strength=1] Общая сила эффекта, 0–1. Детей не трогает.
 * @property {number} [glowSize=1] Множитель размытия ореола.
 * @property {number} [brightness=1.3]
 * @property {number} [saturation]
 * @property {number} [hueRange=30] Разброс сдвига оттенка, градусы.
 * @property {boolean} [staticColors=false] Отключить перелив оттенка.
 * @property {string} [className]
 * @property {React.CSSProperties} [style]
 * @property {string} [css] Дополнительный CSS после сгенерированного;
 *   `{id}` подставляется на идентификатор конкретного экземпляра.
 * @property {() => void} [onActivate]
 * @property {() => void} [onDeactivate]
 */

import { BorderBeam } from "border-beam";

export { BorderBeam };
export default BorderBeam;
