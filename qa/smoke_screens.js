/**
 * Дым по экранам, которые запускают фоновые задачи: проверяем, что правки
 * кружка и ленты не сломали запуск задач и что на экранах нет ошибок React.
 */
const { chromium } = require("/tmp/qa/node_modules/playwright-core");
const TOKEN = process.env.QA_TOKEN;
const BASE = process.env.QA_BASE || "https://trainwbrain.ru";
const ROUTES = ["/", "/ai/oracle", "/ai/oracle?tab=chat", "/programs", "/programs/ai",
  "/cardio", "/stats", "/profile", "/diary", "/streak"];
(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium-browser",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1"],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  await ctx.addInitScript(([t]) => { try { localStorage.setItem("twb_token", t); } catch (e) {} }, [TOKEN]);
  const page = await ctx.newPage();
  const out = [];
  for (const route of ROUTES) {
    const errs = [];
    const onErr = (e) => errs.push(String(e).slice(0, 160));
    const onConsole = (m) => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 160)); };
    page.on("pageerror", onErr);
    page.on("console", onConsole);
    let status = "ok";
    try {
      await page.goto(BASE + route, { waitUntil: "domcontentloaded", timeout: 40000 });
      await page.waitForTimeout(2200);
    } catch (e) { status = "TIMEOUT: " + e.message.slice(0, 80); }
    const info = await page.evaluate(() => ({
      url: location.pathname + location.search,
      text: document.body.innerText.replace(/\s+/g, " ").slice(0, 90),
      orbs: document.querySelectorAll('[data-testid="bg-floater"]').length,
      navMode: document.documentElement.getAttribute("data-nav-mode"),
      // Нижний кружок не должен вылезать за экран и накрывать навбар.
    }));
    const geo = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="bg-floater"]');
      if (!el) return null;
      const b = el.getBoundingClientRect();
      const nav = document.querySelector('[data-testid="bottom-nav-panel"]');
      return {
        bottom: Math.round(b.y + b.height), top: Math.round(b.y),
        w: Math.round(b.width), h: Math.round(b.height),
        navTop: nav ? Math.round(nav.getBoundingClientRect().y) : null,
        offscreen: b.y < 0 || b.y + b.height > window.innerHeight + 1,
      };
    });
    out.push({ route, status, ...info, geo, errors: errs.slice(0, 4) });
    page.off("pageerror", onErr);
    page.off("console", onConsole);
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
