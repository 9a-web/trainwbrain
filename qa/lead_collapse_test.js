const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = 'https://trainwbrain.ru';
const AID = process.env.AID;
(async () => {
  const browser = await chromium.launch({ executablePath:'/usr/bin/chromium-browser',
    args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors:true, viewport:{width:390,height:844},
    deviceScaleFactor:2, isMobile:true, hasTouch:true });
  await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t);}catch(e){}},[TOKEN]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/coach/diary?athlete=${AID}`, { waitUntil:'networkidle', timeout:45000 });
  await page.waitForTimeout(3500);

  // PATH 2: the bottom sticky "Добавить упражнение" (data-testid exactly cd-add-exercise)
  console.log('--- PATH 2: bottom sticky button (addExercise -> pickerTarget "new") ---');
  await page.locator('[data-testid="cd-add-exercise"]').click();
  await page.waitForTimeout(1200);
  const item = page.locator('[data-testid^="ep-item-"]').first();
  console.log('picking:', (await item.innerText()).replace(/\n/g,' / '));
  await item.click();
  await page.waitForTimeout(900);
  const varOrig = page.locator('[data-testid="ep-var-original"]');
  if (await varOrig.count()) { await varOrig.click(); await page.waitForTimeout(1200); }
  await page.waitForTimeout(1200);

  // Inspect collapse state of every rendered ex-collapse
  const state = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('.ex-collapse')).map((el, i) => ({
      i, dataOpen: el.getAttribute('data-open'),
      height: Math.round(el.getBoundingClientRect().height),
      innerInert: el.querySelector('.ex-collapse-inner')?.hasAttribute('inert'),
    }));
  });
  console.log('collapse state:', JSON.stringify(state));
  const inputs = await page.evaluate(() => document.querySelectorAll('[data-testid^="cd-set-weight-"]').length);
  console.log('weight inputs in DOM:', inputs);

  // Try to fill the (possibly inert) input
  const w = page.locator('[data-testid="cd-set-weight-0-0"]');
  if (await w.count()) { await w.fill('77'); console.log('fill() wrote 77 into weight input (bypasses inert)'); }
  const s = page.locator('[data-testid="cd-set-sets-0-0"]'); if (await s.count()) await s.fill('3');
  const r = page.locator('[data-testid="cd-set-reps-0-0"]'); if (await r.count()) await r.fill('8');
  await page.waitForTimeout(2500);

  const body = await page.evaluate(()=>document.body.innerText);
  console.log('SAVED-INDICATOR:', /Сохранено/.test(body) ? 'Сохранено' : '(нет)');
  console.log('has red error:', /укажите подходы|Не сохранено/.test(body));
  console.log('sets counter line:', (body.match(/ПОДХ\.[\s\S]{0,20}/)||[''])[0].replace(/\n/g,' '));
  await page.screenshot({ path:'/opt/trainwbrain/qa/shots/lead-collapse.png', fullPage:true });
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1);});
