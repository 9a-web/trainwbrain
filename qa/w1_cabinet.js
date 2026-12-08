const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots';
(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type()==='error') errors.push(m.text().slice(0,200)); });
  page.on('pageerror', e => errors.push('PAGEERROR: '+String(e).slice(0,200)));
  const reqfail = [];
  page.on('requestfailed', r => reqfail.push(r.url().slice(0,120)+' :: '+(r.failure()||{}).errorText));
  await ctx.addInitScript(([tok]) => { try { localStorage.setItem('twb_token', tok); } catch(e){} }, [TOKEN]);
  await page.goto(BASE + '/coach', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: SHOTS + '/01-coach-cabinet.png' });
  console.log('URL:', page.url());
  console.log('--- BODY ---');
  console.log((await page.evaluate(() => document.body.innerText)).slice(0, 3000));
  console.log('--- ERRORS ---', errors.slice(0,10));
  console.log('--- REQFAIL ---', reqfail.slice(0,10));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
