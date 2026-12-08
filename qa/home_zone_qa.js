/**
 * QA: главный экран — зона под приветствием ПУСТАЯ, фоновые задачи — в нижнем
 * рыжем кружке.
 *
 * Проверяем ровно то, что требуется от экрана сейчас:
 *   1) под «Доброе утро, …!» нет ни ленты ответов Оракула, ни плейсхолдера
 *      «Спроси Оракула — ответ появится здесь», ни чипов задач;
 *   2) блоком ниже приветствия идёт тренировочная серия (порядок не поехал);
 *   3) задачи видны только в кружке, включая завершённый ответ Оракула —
 *      это единственный путь назад к ответу, поэтому строка обязана быть;
 *   4) старый ключ ленты в localStorage ничего не воскрешает.
 *
 *   QA_TOKEN=<токен> node qa/home_zone_qa.js
 *   Скриншоты: qa/shots/zone-*.png
 */
const { chromium } = require("/tmp/qa/node_modules/playwright-core");

const TOKEN = process.env.QA_TOKEN;
const BASE = process.env.QA_BASE || "https://trainwbrain.ru";
const SHOTS = "/opt/trainwbrain/qa/shots";

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();

// Мусор, который раньше рисовала лента: если код оживёт, тест это поймает.
const STALE_FEED = [
  {
    id: "a-1", answer_id: "ans-1",
    question: "Стоит ли сегодня идти на рекорд в жиме лёжа?",
    answer: "Жим лёжа не тренировался 4 дня, восстановление достаточное.",
    agent: { id: "coach", name: "Тренер", accent: "#6CCB96" },
    decision: "yes",
    highlights: [{ label: "Последний жим", value: "4 дн. назад" }],
    facts_count: 6, follow_ups: ["А в приседе?"], grounded: true,
    created_at: iso(3 * 60 * 1000), read: false,
  },
];

const JOBS = [
  { id: "job-running", kind: "generate", preview: "Программа на массу 4 дня в неделю",
    local: true, status: "running", progress: "Строим недели и дни…", pct: 64,
    createdAt: iso(42 * 1000), updatedAt: iso(1000) },
  { id: "job-live", kind: "diary_analyze", preview: "Разбор тренировки",
    local: true, status: "running", progress: "Сравниваю объём последних трёх недель",
    createdAt: iso(14 * 1000), updatedAt: iso(1000) },
  { id: "job-oracle-done", kind: "oracle", preview: "Стоит ли идти на рекорд?",
    local: true, status: "done", pct: 100, progress: "Ответ готов",
    result: { answer: "Да, можно", decision: "yes" },
    createdAt: iso(4 * 60 * 1000), updatedAt: iso(4 * 60 * 1000) },
  { id: "job-error", kind: "cardio_parse", preview: "Разбор фото кардио",
    local: true, status: "error", error: "ИИ-сервис недоступен — попробуйте ещё раз",
    createdAt: iso(8 * 60 * 1000), updatedAt: iso(7 * 60 * 1000) },
];

async function boot(browser, seed, { reducedMotion = "no-preference" } = {}) {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion,
  });
  await ctx.addInitScript(
    ([tok, feed, jobs]) => {
      try {
        if (tok) localStorage.setItem("twb_token", tok);
        // Ключ ленты подсеваем намеренно: он мог остаться у пользователей
        // после прежней версии. Экран обязан его игнорировать.
        if (feed) localStorage.setItem("twb_oracle_feed", JSON.stringify(feed));
        if (jobs) localStorage.setItem("twb_bg_jobs", JSON.stringify(jobs));
      } catch (e) {}
    },
    [TOKEN, seed.feed || null, seed.jobs || null],
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 240)); });
  page.on("pageerror", (e) => errors.push("PAGEERROR: " + String(e).slice(0, 240)));
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 45000 });
  // Главный может монтироваться не с первой попытки (сплэш + гейт
  // capabilities + догрузка чанка). Один перезаход дешевле, чем ложный «нет
  // приветствия» и упавший прогон на ровном месте — сеть к VPS бывает рваной.
  try {
    await page.waitForSelector('[data-testid="greeting-row"]', { timeout: 25000 });
  } catch (e) {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="greeting-row"]', { timeout: 40000 });
  }
  await page.waitForTimeout(2200);
  return { ctx, page, errors };
}

const text = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 400) : null;
  }, sel);

const box = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x), y: Math.round(r.y),
      w: Math.round(r.width), h: Math.round(r.height),
    };
  }, sel);

(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium-browser",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1"],
  });
  const report = {};

  // --- 1. Зона под приветствием: ничего лишнего ---------------------------
  {
    const { ctx, page, errors } = await boot(browser, { feed: STALE_FEED, jobs: JOBS });
    report.zone = await page.evaluate(() => {
      const g = document.querySelector('[data-testid="greeting-row"]');
      const next = g?.nextElementSibling || null;
      // Всё, что стоит между приветствием и серией — должно быть пусто.
      const streak = document.querySelector('[data-testid="streak-row"]');
      const between = [];
      let n = g?.nextElementSibling;
      while (n && n !== streak) {
        between.push((n.className || n.tagName) + " :: " + (n.innerText || "").replace(/\s+/g, " ").slice(0, 60));
        n = n.nextElementSibling;
      }
      return {
        greeting: document.querySelector('[data-testid="greeting-text"]')?.innerText || null,
        nextAfterGreeting: next ? (next.className || next.tagName) : null,
        nextIsStreak: next === streak || next?.contains(streak) === true,
        between,
        // Ни одного следа прежней ленты.
        feedNodes: document.querySelectorAll(
          '[data-testid="oracle-home-feed"], [data-testid="oracle-home-answer"], [data-testid="oracle-home-feed-empty"], .ohf, .ohf-card',
        ).length,
        // Текст ответа не должен встречаться на экране вообще.
        answerLeaked: /4 дн\\. назад|Тренер|ответ появится здесь/i.test(document.body.innerText),
        bgBarGone: document.querySelectorAll('[data-testid="bg-jobs-bar"], .bg-jobs-bar').length === 0,
      };
    });
    report.zone.orb = {
      box: await box(page, '[data-testid="bg-floater"]'),
      label: await page.evaluate(() => {
        const el = document.querySelector('[data-testid="bg-floater"] .twb-job-toggle');
        return el ? el.getAttribute("aria-label") : null;
      }),
    };
    report.zone.errors = errors;
    await page.screenshot({ path: SHOTS + "/zone-01-home-empty-zone.png" });

    // --- 2. Кружок: готовый ответ Оракула на месте -----------------------
    await page.locator('[data-testid="bg-floater"] .twb-job-toggle').click();
    await page.waitForTimeout(600);
    report.orb = {
      open: await page.getAttribute('[data-testid="bg-floater"]', "data-open"),
      rows: await page.evaluate(() =>
        [...document.querySelectorAll("[data-job-row]")].map((r) => ({
          kind: r.getAttribute("data-job-kind"),
          phase: r.getAttribute("data-job-phase"),
          text: r.innerText.replace(/\s+/g, " ").trim().slice(0, 120),
          action: r.querySelector("button")?.innerText.trim() || null,
        })),
      ),
      card: await box(page, ".twb-job-card"),
      navTop: await page.evaluate(() => {
        const nav = document.querySelector('[data-testid="bottom-nav-panel"]');
        return nav ? Math.round(nav.getBoundingClientRect().y) : null;
      }),
    };
    await page.screenshot({ path: SHOTS + "/zone-02-orb-rows.png" });

    // --- 3. Переход из строки Оракула в чат ------------------------------
    const row = page.locator("[data-job-row][data-job-kind='oracle']");
    const rowBox = await row.boundingBox();
    const cardBox = await page.locator(".twb-job-card").boundingBox();
    // Строка Оракула может оказаться ниже видимой части списка — доводим её.
    await page.evaluate(() => {
      const r = document.querySelector("[data-job-row][data-job-kind='oracle']");
      if (r) r.scrollIntoView({ block: "nearest" });
    });
    await page.waitForTimeout(200);
    report.oracleRow = {
      inViewport: rowBox ? rowBox.y + rowBox.height <= cardBox.y + cardBox.height + 1 : null,
      visible: await row.isVisible(),
    };
    if (report.oracleRow.visible) {
      await row.locator("button").click();
      await page.waitForSelector('[data-testid="oracle-chat"], textarea', { timeout: 20000 });
      await page.waitForTimeout(1200);
      report.oracleRow.landedOn = page.url().replace(BASE, "");
      report.oracleRow.chatMounted = await page.locator('[data-testid="oracle-chat"]').count();
    }
    await page.screenshot({ path: SHOTS + "/zone-03-oracle-row-opened.png" });
    await ctx.close();
  }

  // --- 4. Ничего не происходит → кружка нет ------------------------------
  {
    const { ctx, page } = await boot(browser, { feed: STALE_FEED, jobs: [] });
    report.silent = {
      orbCount: await page.locator('[data-testid="bg-floater"]').count(),
      feedNodes: await page.locator(".ohf, [data-testid^='oracle-home-']").count(),
    };
    await page.screenshot({ path: SHOTS + "/zone-04-silent.png" });
    await ctx.close();
  }

  // --- 4b. Чат: карточка не раскрывается сама, кружок не накрывает текст --
  {
    // jobs: null, а не [] — пустой массив тоже пишется в localStorage на
    // каждой загрузке документа и стирал бы задачу, которую мы подкладываем
    // между перезагрузками.
    const { ctx, page } = await boot(browser, { jobs: null });
    await page.goto(BASE + "/ai/oracle?tab=chat", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="oracle-chat"] textarea', { timeout: 40000 });
    await page.waitForTimeout(800);
    // Ставим «только что завершённый» ответ Оракула и смотрим, что кружок
    // появился, но карточка поверх ленты не выехала.
    await page.evaluate(() => {
      const now = Date.now();
      localStorage.setItem(
        "twb_bg_jobs",
        JSON.stringify([
          {
            id: "qa-oracle-done", kind: "oracle", preview: "Стоит ли идти на рекорд?",
            local: true, status: "done", pct: 100, result: { answer: "Да" },
            createdAt: new Date(now - 60000).toISOString(),
            updatedAt: new Date(now - 55000).toISOString(),
          },
        ]),
      );
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="oracle-chat"] textarea', { timeout: 40000 });
    await page.waitForTimeout(2600);
    report.chat = await page.evaluate(() => {
      const r = (e) => (e ? e.getBoundingClientRect() : null);
      const orb = r(document.querySelector('[data-testid="bg-floater"]'));
      const card = document.querySelector(".twb-job-card");
      const scroll = document.querySelector(".ochat-scroll");
      const rows = [...document.querySelectorAll(".ochat-row")];
      const last = rows.length ? r(rows[rows.length - 1]) : null;
      return {
        orbShown: !!orb,
        cardAutoOpened: !!card,
        orbTop: orb ? Math.round(orb.top) : null,
        lastRowBottom: last ? Math.round(last.bottom) : null,
        // Низ ленты: в пустом треде строк ещё нет, и тогда ориентируемся на
        // сам скролл-контейнер (margin-bottom отодвигает именно его низ).
        scrollBottom: scroll ? Math.round(scroll.getBoundingClientRect().bottom) : null,
        // Кружок обязан стоять НИЖЕ ленты, а не поверх неё.
        orbClearsText:
          orb && scroll
            ? Math.round(orb.top - scroll.getBoundingClientRect().bottom) >= 0
            : null,
        lastRowAboveOrb: last && orb ? Math.round(orb.top - last.bottom) >= 0 : null,
        textareaBelowOrb: (() => {
          const ta = r(document.querySelector('[data-testid="oracle-chat"] textarea'));
          return ta && orb ? Math.round(ta.top) >= Math.round(orb.bottom) : null;
        })(),
        scrollMarginBottom: scroll ? getComputedStyle(scroll).marginBottom : null,
      };
    });
    await page.screenshot({ path: SHOTS + "/zone-09-chat-after-answer.png" });
    await ctx.close();
  }

  // --- 4c. Чат без задач: кружка нет и отступ не применяется --------------
  {
    const { ctx, page } = await boot(browser, { jobs: null });
    await page.evaluate(() => localStorage.removeItem("twb_bg_jobs"));
    await page.goto(BASE + "/ai/oracle?tab=chat", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="oracle-chat"] textarea', { timeout: 40000 });
    await page.waitForTimeout(1200);
    report.chatNoOrb = await page.evaluate(() => ({
      orbCount: document.querySelectorAll('[data-testid="bg-floater"]').length,
      attr: document.documentElement.getAttribute("data-jobs-orb"),
      scrollMarginBottom: getComputedStyle(document.querySelector(".ochat-scroll")).marginBottom,
    }));
    await page.screenshot({ path: SHOTS + "/zone-10-chat-no-orb.png" });
    await ctx.close();
  }

  // --- 5. Reduced motion -------------------------------------------------
  {
    const { ctx, page } = await boot(browser, { feed: null, jobs: JOBS }, { reducedMotion: "reduce" });
    report.reduced = { orb: (await page.locator('[data-testid="bg-floater"]').count()) === 1 };
    await page.screenshot({ path: SHOTS + "/zone-05-reduced.png" });
    await ctx.close();
  }

  await browser.close();
  console.log(JSON.stringify(report, null, 1));
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
