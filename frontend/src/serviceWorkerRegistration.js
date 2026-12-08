/* Minimal service worker registration for PWA installability.
   Registers over HTTPS (or localhost). The SW is network-first and never
   serves cached HTML, so a deploy can't leave the app on a stale bundle. */

export function register() {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;

  const host = window.location.hostname;
  const isLocalhost = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const isSecure = window.location.protocol === "https:" || isLocalhost;
  if (!isSecure) return;

  // Был ли SW до этого запуска. На первом визите controllerchange от
  // clients.claim() не должен вызывать лишнюю перезагрузку.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    window.location.reload();
  });

  const register = () => {
    navigator.serviceWorker
      .register("/service-worker.js", { updateViaCache: "none" })
      .then((reg) => {
        // Проверяем обновление при возврате в приложение, а не раз в сутки.
        reg.update().catch(() => {});
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}

export function unregister() {
  if ("serviceWorker" in navigator && navigator.serviceWorker.getRegistrations) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
  }
}
