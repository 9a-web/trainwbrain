const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
  });
  await ctx.addInitScript(([tok]) => { try { localStorage.setItem('twb_token', tok); } catch(e){} }, [TOKEN]);
  const page = await ctx.newPage();
  let taps = 0;
  page.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0,200)));

  // Count every click/tap and key input going forward
  const origClick = async (loc, label) => { taps++; await loc.click(); console.log(`  [tap ${taps}] ${label}`); };

  await page.goto(BASE + '/coach/diary?athlete=960755865909', { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(3000);

  console.log('=== STEP 1: add first exercise ===');
  const addBtn = page.locator('[data-testid^="cd-add-exercise"]').first();
  await origClick(addBtn, 'tap "Добавить упражнение"');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: SHOTS + '/20-picker-open.png' });
  const pickerText = await page.evaluate(() => document.body.innerText.slice(0,800));
  console.log('PICKER:', pickerText.replace(/\n+/g,' | ').slice(0,500));

  // choose first exercise item
  const firstItem = page.locator('[data-testid^="ep-item-"]').first();
  if (await firstItem.count()) {
    const nm = await firstItem.innerText();
    console.log('first item:', nm.replace(/\n/g,' / '));
    await origClick(firstItem, 'tap first exercise');
    await page.waitForTimeout(1200);
    // might open variations panel
    const varPanel = page.locator('[data-testid="ep-variations-head"]');
    if (await varPanel.count()) {
      console.log('  -> VARIATIONS PANEL appeared (extra step!)');
      await page.screenshot({ path: SHOTS + '/21-variations-panel.png' });
      const orig = page.locator('[data-testid="ep-var-original"]');
      await origClick(orig, 'tap "Исходное упражнение"');
      await page.waitForTimeout(1200);
    }
  }
  await page.screenshot({ path: SHOTS + '/22-exercise-added.png' });
  console.log('BODY AFTER ADD:', (await page.evaluate(()=>document.body.innerText)).replace(/\n+/g,' | ').slice(0,700));

  console.log('\n=== STEP 2: fill weight/sets/reps ===');
  const w = page.locator('[data-testid="cd-set-weight-0-0"]');
  const s = page.locator('[data-testid="cd-set-sets-0-0"]');
  const r = page.locator('[data-testid="cd-set-reps-0-0"]');
  if (await w.count()) {
    await origClick(w, 'focus weight'); await w.fill('60'); taps++;
    await origClick(s, 'focus sets');  await s.fill('3'); taps++;
    await origClick(r, 'focus reps');  await r.fill('10'); taps++;
    console.log('filled 60 x 3 x 10');
  } else { console.log('!! SET INPUTS NOT FOUND'); }
  await page.waitForTimeout(2000);
  await page.screenshot({ path: SHOTS + '/23-sets-filled.png' });

  console.log('\nTOTAL TAPS so far:', taps);
  console.log('\n=== BODY FINAL ===');
  console.log((await page.evaluate(()=>document.body.innerText)).replace(/\n+/g,' | ').slice(0,1200));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
