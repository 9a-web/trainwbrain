/* ==========================================================================
   Уведомления на движке Ding (@yusufceng1z/ding-react).
   Тонкая обёртка над библиотекой: во всём приложении остаётся привычный
   API toast.success/error/info/warning/loading (+ message), поэтому менять
   сотни мест вызова не нужно — отличается только реализация и вид.

   Зачем обёртка, а не прямой импорт:
   1. ding по умолчанию делает ЛЮБУЮ ошибку «липкой» (duration: 0) — на
      мобильном они копятся и требуют ручного закрытия. Приложению нужен
      автозакрывающийся тост, поэтому подставляем duration по умолчанию.
   2. В ding нет нейтрального типа message (есть только success/error/
      warning/info/loading). Исторические вызовы toast.message(...) из
      sonner показываем как info.
   3. Опции sonner ({ description, action }) приводим к типам ding —
      включая строковые label у кнопок.
   ========================================================================== */

import { toast as ding } from "@yusufceng1z/ding-react";

/** Совпадает с прежним поведением sonner (duration по умолчанию 4200 мс). */
const DEFAULT_DURATION = 4200;

/** sonner-опции → опции ding. Лишние ключи отбрасываем. */
function toOptions(opts) {
  if (!opts) return { duration: DEFAULT_DURATION };
  const out = {
    duration: opts.duration != null ? opts.duration : DEFAULT_DURATION,
    description: opts.description != null ? String(opts.description) : undefined,
    id: opts.id,
    className: opts.className,
    meta: opts.meta,
    progress: opts.progress,
    image: opts.image,
  };
  // ding ждёт { label: string, onClick: () => void | patch }
  if (opts.action) {
    out.action = {
      label: String(opts.action.label),
      onClick: () => {
        const r = opts.action.onClick && opts.action.onClick();
        return r && typeof r === "object" ? r : undefined;
      },
    };
  }
  if (opts.secondary) {
    out.secondary = {
      label: String(opts.secondary.label),
      onClick: () => {
        const r = opts.secondary.onClick && opts.secondary.onClick();
        return r && typeof r === "object" ? r : undefined;
      },
    };
  }
  return out;
}

/** Заголовок всегда строка: ding не рендерит React-узлы. */
const title = (msg) => (typeof msg === "string" ? msg : String(msg ?? ""));
const loading = (msg, opts) =>
  // loading живёт до dismiss — duration 0, как в sonner
  ding.loading(title(msg), { ...toOptions(opts), duration: 0 });

export const toast = {
  success: (msg, opts) => ding.success(title(msg), toOptions(opts)),
  error: (msg, opts) => ding.error(title(msg), toOptions(opts)),
  info: (msg, opts) => ding.info(title(msg), toOptions(opts)),
  warning: (msg, opts) => ding.warning(title(msg), toOptions(opts)),
  loading,
  /** Нейтрального типа в ding нет — показываем как info. */
  message: (msg, opts) => ding.info(title(msg), toOptions(opts)),
  /** Обновление существующего тоста по id (морф на месте). */
  update: (id, patch) => ding.update(id, patch || {}),
  dismiss: (id) => ding.dismiss(id),
  promise: (p, messages) => ding.promise(p, messages),
  pause: (id) => ding.pause(id),
  resume: (id) => ding.resume(id),
};

export default toast;
