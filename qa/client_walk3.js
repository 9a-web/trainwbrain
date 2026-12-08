// MEASURED CLIENT WALK — v3. One tap per set via the visible active card.
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const fs = require('fs');
const TOKEN = process.env.QA_TOKEN || 'QA_client_960755865909';
const BASE = process.env.QA_BASE || 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots-client';
const TAPS = [];
const tap = (w) => { TAPS.push(w); console.log('  TAP#' + TAPS.length, w); };

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 200)));
  page.on('response', (r) => {
    const u = r.url();
    if (/\/api\/sessions/.test(u) && r.request().method() !== 'GET') console.log('  >>', r.request().method(), u.replace(BASE, ''), '->', r.status());
  });
  await ctx.addInitScript(([tok]) => { try { localStorage.setItem('twb_token', tok); } catch (e) {} }, [TOKEN]);

  const shot = async (name) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled', timeout: 20000 }).catch((e) => console.log('  shot fail', name, String(e).slice(0, 80)));
    console.log('  [SHOT]', name);
  };
  const body = async () => (await page.evaluate(() => document.body.innerText || '')).slice(0, 3000);
  // tap the first VISIBLE element matching selector
  const tapVisible = async (sel, what, wait = 550) => {
    const all = page.locator(sel);
    const n = await all.count();
    for (let i = 0; i < n; i++) {
      const loc = all.nth(i);
      if (!(await loc.isVisible().catch(() => false))) continue;
      await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => {});
      await page.waitForTimeout(180);
      const b = await loc.boundingBox().catch(() => null);
      if (!b) continue;
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      tap(what);
      await page.waitForTimeout(wait);
      return true;
    }
    return false;
  };

  console.log('=== 1. HOME ===');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  await shot('01-home-today');
  console.log(await body());

  const cards = page.locator('.day-card');
  const n = await cards.count();
  let wi = -1;
  for (let i = 0; i < n; i++) {
    const c = (await cards.nth(i).getAttribute('class')) || '';
    if (c.includes('day-card-workout')) { wi = i; break; }
  }
  console.log('workout day card idx:', wi);
  await cards.nth(wi).evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await page.waitForTimeout(250);
  await cards.nth(wi).click();
  tap('выбрать тренировочный день');
  await page.waitForTimeout(2600);
  await shot('02-day-preview');
  console.log(await body());

  console.log('=== 2. START ===');
  await tapVisible('[data-testid="launch-button"]', 'Начать тренировку', 1500);
  if (await page.locator('[data-testid="confirm-start-modal"]').count()) {
    await shot('03-confirm-not-today');
    await tapVisible('[data-testid="confirm-start-ok"]', 'подтвердить старт', 3200);
  }
  await page.waitForTimeout(3000);
  await shot('04-workout-started');
  console.log(await body());

  console.log('=== 3. SETS ===');
  const exN = await page.locator('[data-testid^="exercise-card-"]').count();
  console.log('exercise cards:', exN);
  let expanded = 0;
  for (let round = 0; round < 26; round++) {
    // make sure an exercise is open: if no visible set-done-0, expand the first collapsed head
    const openOk = await page.locator('[data-testid="set-done-0"]').first().isVisible().catch(() => false);
    if (!openOk) {
      const heads = page.locator('[data-testid^="exercise-head-"]');
      const hn = await heads.count();
      let did = false;
      for (let i = 0; i < hn; i++) {
        const h = heads.nth(i);
        if (!(await h.isVisible().catch(() => false))) continue;
        const aria = await h.getAttribute('aria-expanded');
        if (aria === 'true') continue;
        await h.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
        await page.waitForTimeout(250);
        const b = await h.boundingBox(); if (!b) continue;
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        tap('раскрыть карточку упражнения');
        expanded++;
        await page.waitForTimeout(800);
        did = true; break;
      }
      if (!did) { console.log('  no more collapsed exercises'); break; }
    }
    const ok = await tapVisible('[data-testid="set-done-0"]', 'отметить подход выполненным', 700);
    if (!ok) { console.log('  no visible set-done-0, stopping'); break; }
  }
  const totalSets = TAPS.filter((t) => t.startsWith('отметить подход')).length;
  console.log('SETS LOGGED:', totalSets, '| CARDS EXPANDED MANUALLY:', expanded);
  await page.waitForTimeout(1200);
  await shot('05-sets-logged');
  console.log(await body());

  console.log('=== 4. FINISH ===');
  await shot('06a-before-finish');
  const stop = await tapVisible('[data-testid="btn-stop"]', 'Завершить тренировку', 3800);
  console.log('stop tapped:', stop);
  await shot('06-after-finish');
  console.log(await body());
  console.log('ERRORS:', errors.slice(0, 8));

  console.log('=== 5. REPORT/VIDEO SEARCH ===');
  const t = (await page.evaluate(() => document.body.innerText || '')).toLowerCase();
  for (const w of ['отчет', 'отчёт', 'сообщить', 'тренер', 'видео', 'камер', 'фото', 'прикрепить', 'записать']) console.log(`  "${w}":`, t.includes(w));
  const ids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid]')).map((e) => e.getAttribute('data-testid')));
  console.log('testids:', ids.join(', ').slice(0, 2200));
  await shot('07-post-finish-state');

  console.log('=== 6. STATS ===');
  await page.goto(BASE + '/stats', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4500);
  await shot('08-stats');
  console.log(await body());
  const links = await page.evaluate(() => Array.from(document.querySelectorAll('a[href*="/stats/session/"]')).map((a) => a.getAttribute('href')));
  console.log('session links:', links.slice(0, 6));
  if (links.length) {
    await page.goto(BASE + links[0], { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    await shot('09-session-detail');
    console.log(await body());
  }

  console.log('\n=== TAP TOTAL ===', TAPS.length, '| sets:', totalSets, '| expand:', expanded);
  TAPS.forEach((x, i) => console.log(' ', i + 1, x));
  fs.writeFileSync(SHOTS + '/_walk3.json', JSON.stringify({ TAPS, errors, totalSets, expanded }, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', String(e).slice(0, 500)); process.exit(1); });
