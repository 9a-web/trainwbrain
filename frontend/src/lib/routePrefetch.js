/**
 * Прогрев чанков экранов, между которыми ходят таб-баром.
 *
 * Раньше переключение раздела = сетевой запрос чанка + Suspense-заглушка,
 * и только потом монтирование. Даже когда SPA-переход перестал быть полной
 * перезагрузкой, первый тап на «непрогретый» раздел всё равно упирался в
 * загрузку JS. Здесь мы один раз кэшируем загрузчик: и роутер, и прогрев
 * используют ОДНУ И ТУ ЖЕ функцию import(), поэтому webpack кладёт страницу
 * в один чанк, а повторный вызов просто достаёт модуль из кэша.
 */

export const ROUTE_LOADERS = {
  "/programs": () => import(/* webpackChunkName: "programs" */ "@/pages/Programs"),
  "/profile": () => import(/* webpackChunkName: "profile" */ "@/pages/Profile"),
  "/stats": () => import(/* webpackChunkName: "stats" */ "@/pages/Stats"),
};

// Загрузчики, которые уже запускали — повторно сеть не дёргаем.
const touched = new Set();

/**
 * Начать (или продолжить) загрузку чанка маршрута. Возвращает promise
 * загрузчика либо null, если для этого пути ничего греть не нужно
 * (например, главный экран уже в основном бандле).
 */
export function prefetchRoute(path) {
  if (typeof path !== "string" || touched.has(path)) return null;
  const loader = ROUTE_LOADERS[path];
  if (!loader) {
    touched.add(path);
    return null;
  }
  touched.add(path);
  try {
    const p = loader();
    if (p && typeof p.catch === "function") p.catch(() => {});
    return p;
  } catch (e) {
    return null;
  }
}

/**
 * Тихо прогреть все разделы таб-бара, когда браузер простаивает.
 * Экономия трафика важнее скорости только при save-data — тогда молчим.
 */
export function prefetchTabRoutes() {
  const conn = typeof navigator !== "undefined" ? navigator.connection : null;
  if (conn && conn.saveData) return;
  const run = () => Object.keys(ROUTE_LOADERS).forEach(prefetchRoute);
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: 3000 });
  } else {
    setTimeout(run, 1500);
  }
}
