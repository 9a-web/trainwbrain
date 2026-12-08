// FULL CLIENT FLOW WALK v2 — 390x844 mobile, real app via nginx.
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const fs = require('fs');

const TOKEN = process.env.QA_TOKEN || 'QA_client_960755865909';
const BASE = process.env.QA_BASE || 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots-client';

const TAPS = [];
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
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 260)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 260)));
  page.on('response', (r) => {
    const u = r.url();
    if (/\/api\/sessions/.test(u) && r.request().method() !== 'GET') {
      console.log('  >>', r.request().method(), u.replace(BASE, ''), '->', r.status());
    }
  });

  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('twb_token', tok); } catch (e) {}
  }, [TOKEN]);

  const shot = async (name) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    console.log(`  [SHOT] ${name}.png`);
  };
  const bodyText = async () => (await page.evaluate(() => document.body.innerText || '')).slice(0, 3500);
  const tapSel = async (sel, what, opts = {}) => {
    const loc = page.locator(sel).first();
    await loc.waitFor({ state: 'attached', timeout: opts.timeout || 8000 });
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => {});
    await page.waitForTimeout(200);
    const box = await loc.boundingBox();
    if (!box) throw new Error('no box: ' + sel);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    tap(what || sel);
    await page.waitForTimeout(opts.wait || 500);
  };

  console.log('=== 1. HOME ===');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  await shot('01-home-today');
  console.log('BODY:\n' + (await bodyText()));

  const dayCards = page.locator('.day-card');
  let workoutIdx = -1;
  const n = await dayCards.count();
  for (let i = 0; i < n; i++) {
    const cls = (await dayCards.nth(i).getAttribute('class')) || '';
    if (cls.includes('day-card-workout')) { workoutIdx = i; break; }
  }
  console.log('workout card idx:', workoutIdx, '/', n);
  await dayCards.nth(workoutIdx).evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await page.waitForTimeout(300);
  await dayCards.nth(workoutIdx).click();
  tap('выбрать тренировочный день в календаре');
  await page.waitForTimeout(2600);
  await shot('02-day-preview');
  console.log('BODY AFTER DAY SELECT:\n' + (await bodyText()));

  console.log('\n=== 2. START WORKOUT ===');
  await tapSel('[data-testid="launch-button"]', 'Начать (старт тренировки)', { wait: 1400 });
  if (await page.locator('[data-testid="confirm-start-modal"]').count()) {
    await shot('03-confirm-not-today');
    await tapSel('[data-testid="confirm-start-ok"]', 'подтвердить старт не-сегодня', { wait: 3200 });
  }
  await page.waitForTimeout(3000);
  await shot('04-workout-started');
  console.log('BODY AFTER START:\n' + (await bodyText()));

  console.log('\n=== 3. LOG SETS ===');
  const exCount = await page.locator('[data-testid^="exercise-card-"]').count();
  console.log('exercise cards:', exCount);
  const perEx = [];
  for (let e = 0; e < Math.min(exCount, 5); e++) {
    const card = `[data-testid="exercise-card-${e}"]`;
    const head = `${card} [data-testid="exercise-head-${e}"]`;
    const listVisible = await page.locator(`${card} [data-testid="setlist-${e}"]`).isVisible().catch(() => false);
    if (!listVisible) {
      await tapSel(head, `раскрыть карточку упражнения ${e + 1}`, { wait: 900 });
    }
    let done = 0;
    for (let s = 0; s < 3; s++) {
      const sel = `${card} [data-testid="set-done-${s}"]`;
      if (!(await page.locator(sel).count())) { console.log(`  ex${e} set${s}: absent`); continue; }
      const vis = await page.locator(sel).first().isVisible().catch(() => false);
      if (!vis) { console.log(`  ex${e} set${s}: hidden`); continue; }
      try {
        await tapSel(sel, `подход ${s + 1} × упр.${e + 1}`, { wait: 650, timeout: 4000 });
        done++;
      } catch (err) {
        console.log(`  ex${e} set${s}: FAILED ${String(err).slice(0, 90)}`);
      }
    }
    perEx.push(done);
    console.log(`  exercise ${e}: ${done} sets logged`);
  }
  const totalSetTaps = perEx.reduce((a, b) => a + b, 0);
  console.log('TOTAL SET TAPS:', totalSetTaps, perEx);
  await page.waitForTimeout(1200);
  await shot('05-sets-logged');
  console.log('BODY AFTER SETS:\n' + (await bodyText()));

  console.log('\n=== 4. FINISH ===');
  const stopN = await page.locator('[data-testid="btn-stop"]').count();
  console.log('btn-stop:', stopN);
  if (stopN) {
    await tapSel('[data-testid="btn-stop"]', 'Завершить тренировку', { wait: 3500 });
    await shot('06-after-finish');
    console.log('BODY AFTER FINISH:\n' + (await bodyText()));
  }
  console.log('ERRORS:', errors.slice(0, 8));

  console.log('\n=== 5. REPORT/VIDEO SEARCH ===');
  const allText = (await page.evaluate(() => document.body.innerText || '')).toLowerCase();
  for (const w of ['отчет', 'отчёт', 'сообщить', 'тренеру', 'видео', 'камер', 'фото', 'прикрепить']) {
    console.log(`  text has "${w}":`, allText.includes(w));
  }
  const tids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid]')).map(e => e.getAttribute('data-testid')));
  console.log('testids:', tids.join(', ').slice(0, 2500));
  await shot('07-post-finish-state');

  console.log('\n=== 6. STATS ===');
  await page.goto(BASE + '/stats', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4500);
  await shot('08-stats');
  console.log('STATS BODY:\n' + (await bodyText()));

  const links = await page.evaluate(() => Array.from(document.querySelectorAll('a[href*="/stats/session/"]')).map(a => a.getAttribute('href')));
  console.log('session links:', links.slice(0, 8));
  if (links.length) {
    await page.goto(BASE + links[0], { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    await shot('09-session-detail');
    console.log('SESSION DETAIL BODY:\n' + (await bodyText()));
  }

  console.log('\n=== TAPS ===', TAPS.length);
  TAPS.forEach((t, i) => console.log(i + 1 + '.', t));
  fs.writeFileSync(SHOTS + '/_walk.json', JSON.stringify({ TAPS, errors, perEx, totalSetTaps }, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
