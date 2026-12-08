// FULL CLIENT FLOW WALK — 390x844 mobile, real app via nginx.
// Steps: home -> program day -> start workout -> log 5 exercises x 3 sets ->
// finish -> look for "report to coach" -> own stats.
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const fs = require('fs');

const TOKEN = process.env.QA_TOKEN || 'QA_client_960755865909';
const BASE = process.env.QA_BASE || 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots-client';

const TAPS = [];           // human taps performed by the client
const tap = (what) => { TAPS.push(what); console.log('  TAP#' + TAPS.length, what); };

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage',
           '--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  const errors = [];
  const reqs = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 260)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 260)));
  page.on('request', (r) => {
    const u = r.url();
    if (u.includes('/api/')) reqs.push(r.method() + ' ' + u.replace(BASE, '').slice(0, 150));
  });
  page.on('response', async (r) => {
    const u = r.url();
    if (u.includes('/api/sessions') && r.request().method() !== 'GET') {
      console.log('  >>', r.request().method(), u.replace(BASE, ''), '->', r.status());
    }
  });

  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('twb_token', tok); } catch (e) {}
  }, [TOKEN]);

  // Robust tap: center element then real mouse click (avoids sticky tabbar interception)
  const tapTid = async (tid, what, opts = {}) => {
    const loc = page.locator(`[data-testid="${tid}"]`).first();
    await loc.waitFor({ state: 'visible', timeout: opts.timeout || 8000 });
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await page.waitForTimeout(220);
    const box = await loc.boundingBox();
    if (!box) throw new Error('no box for ' + tid);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    tap(what || tid);
    await page.waitForTimeout(opts.wait || 550);
  };

  const shot = async (name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    console.log(`  [SHOT] ${name}.png`);
  };
  const bodyText = async () => (await page.evaluate(() => document.body.innerText || '')).slice(0, 3000);
  const clickTid = async (tid, what, opts = {}) => {
    const loc = page.locator(`[data-testid="${tid}"]`).first();
    await loc.waitFor({ state: 'visible', timeout: opts.timeout || 8000 });
    if (opts.scroll !== false) await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.click({ timeout: 8000 });
    tap(what || tid);
    await page.waitForTimeout(opts.wait || 700);
  };

  // ---------- 1. HOME ----------
  console.log('=== 1. HOME (client 960755865909) ===');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  await shot('01-home-today');
  console.log('URL:', page.url());
  console.log('BODY:\n' + (await bodyText()));
  console.log('ERRORS:', errors.slice(0, 5));

  // navigate to Monday of this week = training day (today is Thu 3 Dec => back 3 cards)
  const dayCards = page.locator('.day-card');
  const nCards = await dayCards.count();
  console.log('day cards:', nCards);
  // find the card with a workout dot
  let workoutIdx = -1;
  for (let i = 0; i < nCards; i++) {
    const cls = await dayCards.nth(i).getAttribute('class');
    if (cls && cls.includes('day-card-workout')) { workoutIdx = i; break; }
  }
  console.log('workout card idx:', workoutIdx);
  if (workoutIdx >= 0) {
    await dayCards.nth(workoutIdx).scrollIntoViewIfNeeded().catch(() => {});
    await dayCards.nth(workoutIdx).click();
    tap('select workout day card #' + workoutIdx);
    await page.waitForTimeout(2500);
    await shot('02-day-preview');
    console.log('BODY AFTER DAY SELECT:\n' + (await bodyText()));
  }

  // ---------- 2. PROGRAM VIEW / START ----------
  console.log('\n=== 2. START WORKOUT ===');
  const launchVisible = await page.locator('[data-testid="launch-button"]').count();
  console.log('launch-button count:', launchVisible);
  if (launchVisible) {
    await clickTid('launch-button', 'Начать (start workout)', { wait: 1200 });
    // confirm modal if the selected day != today
    if (await page.locator('[data-testid="confirm-start-modal"]').count()) {
      await shot('03-confirm-not-today');
      await clickTid('confirm-start-ok', 'Подтвердить старт (день не сегодня)', { wait: 3000 });
    }
    await page.waitForTimeout(3000);
    await shot('04-workout-started');
    console.log('BODY AFTER START:\n' + (await bodyText()));
    console.log('ERRORS after start:', errors.slice(-5));
  }

  // ---------- 3. LOG SETS ----------
  console.log('\n=== 3. LOG SETS (5 ex x 3 sets attempt) ===');
  const exCards = page.locator('[data-testid^="exercise-card-"]');
  const exCount = await exCards.count();
  console.log('exercise cards:', exCount);
  const perEx = [];
  for (let e = 0; e < Math.min(exCount, 5); e++) {
    // expand card
    const head = page.locator(`[data-testid="exercise-head-${e}"]`);
    if (await head.count()) {
      const expanded = await page.locator(`[data-testid="setlist-${e}"]`).isVisible().catch(() => false);
      if (!expanded) {
        await head.scrollIntoViewIfNeeded().catch(() => {});
        await head.click();
        tap(`развернуть упражнение ${e + 1}`);
        await page.waitForTimeout(700);
      }
    }
    let done = 0;
    for (let s = 0; s < 3; s++) {
      const sel = `[data-testid="set-done-${s}"]`;
      const loc = page.locator(sel).first();
      if (!(await loc.count())) { console.log(`  ex${e} set${s}: no done button`); continue; }
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      const dis = await loc.isDisabled().catch(() => true);
      if (dis) { console.log(`  ex${e} set${s}: disabled`); continue; }
      await loc.click();
      tap(`выполнить подход ${s + 1} упр.${e + 1}`);
      await page.waitForTimeout(450);
      done++;
    }
    perEx.push(done);
    console.log(`  exercise ${e}: ${done} sets marked done`);
  }
  const totalSetTaps = perEx.reduce((a, b) => a + b, 0);
  console.log('TOTAL SET TAPS:', totalSetTaps, perEx);
  await page.waitForTimeout(1200);
  await shot('05-sets-logged');
  console.log('BODY AFTER SETS:\n' + (await bodyText()));

  // ---------- 4. FINISH ----------
  console.log('\n=== 4. FINISH WORKOUT ===');
  const stopBtn = await page.locator('[data-testid="btn-stop"]').count();
  console.log('btn-stop count:', stopBtn);
  if (stopBtn) {
    await clickTid('btn-stop', 'Завершить тренировку (квадрат)', { wait: 3500 });
    await shot('06-after-finish');
    console.log('BODY AFTER FINISH:\n' + (await bodyText()));
    console.log('errors:', errors.slice(-6));
  }

  // ---------- 5. REPORT TO COACH? ----------
  console.log('\n=== 5. REPORT TO COACH — search UI ===');
  const allText = await page.evaluate(() => document.body.innerText);
  const reportWords = ['отчет', 'отчёт', 'сообщить', 'тренеру', 'отправить', 'видео', 'видезапись', 'записать видео'];
  for (const w of reportWords) {
    console.log(`  contains "${w}":`, allText.toLowerCase().includes(w));
  }
  const ids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid]')).map(e => e.getAttribute('data-testid')));
  console.log('testids now:', ids.join(', ').slice(0, 2000));
  await shot('07-post-finish-state');

  // ---------- 6. STATS ----------
  console.log('\n=== 6. STATS ===');
  await page.goto(BASE + '/stats', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  await shot('08-stats');
  console.log('STATS BODY:\n' + (await bodyText()));

  // session detail
  const hist = await page.evaluate(() => Array.from(document.querySelectorAll('a[href*="/stats/session/"]')).map(a => a.getAttribute('href')));
  console.log('session links:', hist.slice(0, 10));

  console.log('\n=== TAP SUMMARY ===');
  console.log('TOTAL TAPS:', TAPS.length);
  TAPS.forEach((t, i) => console.log(i + 1 + '.', t));
  console.log('ERRORS:', errors.slice(0, 10));
  fs.writeFileSync(SHOTS + '/_walk.json', JSON.stringify({ TAPS, errors, reqs, perEx, totalSetTaps }, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
