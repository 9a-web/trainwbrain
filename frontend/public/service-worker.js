/* TrainWithBrain PWA service worker.
   Strategy: network-first (so online users always get fresh content and
   dev HMR keeps working). HTML не кэшируется вообще: после деплоя старый
   index.html может ссылаться на уже удалённый main.<oldhash>.js — это и даёт
   «белый экран». Поэтому документ всегда идёт в сеть, а без сети показываем
   понятное офлайн-сообщение вместо устаревшего shell. */

const CACHE = "twb-cache-v5";
const SHELL = [
  "/manifest.json",
  "/TWBlogo.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

const OFFLINE_HTML = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TrainWithBrain — нет соединения</title>
<style>html,body{margin:0;min-height:100%;background:#1C1C1C;color:#fff;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
.card{max-width:340px;text-align:center}.t{font-size:19px;font-weight:700;margin:0 0 8px}
.p{font-size:14px;line-height:1.5;color:rgba(255,255,255,.6);margin:0 0 18px}
button{border:0;border-radius:12px;padding:12px 18px;font-size:15px;font-weight:700;
background:linear-gradient(-20deg,#FF8A24,#FFD24A);color:#1c1c1c}</style></head>
<body><div class="wrap"><div class="card"><p class="t">Нет соединения</p>
<p class="p">Проверьте интернет и попробуйте ещё раз. Данные тренировок не потеряны.</p>
<button onclick="location.reload()">Повторить</button></div></div></body></html>`;

/** Навигация и HTML — «точка входа» в приложение. */
const isDocument = (req, url) =>
  req.mode === "navigate" ||
  url.pathname === "/" ||
  url.pathname.endsWith(".html");

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => {}))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Only handle same-origin GET; never touch API, cross-origin, or dev sockets.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api")) return;
  if (
    url.pathname.includes("hot-update") ||
    url.pathname.startsWith("/ws") ||
    url.pathname.startsWith("/sockjs-node")
  ) {
    return;
  }

  // Документ — только сеть. Никаких закэшированных index.html.
  if (isDocument(req, url)) {
    event.respondWith(
      fetch(req, { cache: "no-store" }).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          })
      )
    );
    return;
  }

  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(req);
        // Хэшированные ассеты (/static/, /fonts/) неизменяемы — кэшируем.
        const cache = await caches.open(CACHE);
        cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        const cached = await caches.match(req);
        if (cached) return cached;
        throw err;
      }
    })()
  );
});
