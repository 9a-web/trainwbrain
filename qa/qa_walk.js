const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots';

const log = (...a) => console.log(...a);

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('twb_token', tok); } catch (e) {}
  }, [TOKEN]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0,200)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0,250)));

  const shot = async (name) => { await page.screenshot({ path: `${SHOTS}/${name}.png` }); log('  shot', name); };
  const txt = async () => (await page.evaluate(() => document.body.innerText)).slice(0, 900);

  log('=== /coach ===');
  await page.goto(BASE + '/coach', { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(2500);
  await shot('10-coach-cabinet');
  log(await txt());

  log('\n=== open client card ===');
  const card = page.locator('[data-testid^="client-card-"]').first();
  if (await card.count()) {
    await card.click();
    await page.waitForTimeout(2500);
    await shot('11-coach-client');
    log(await txt());
    log('URL:', page.url());
  } else { log('NO CLIENT CARDS FOUND'); }

  log('\n=== coach diary ===');
  await page.goto(BASE + '/coach/diary?athlete=960755865909', { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(3000);
  await shot('12-coach-diary');
  log(await txt());

  log('\n=== errors ===');
  log(errors.slice(0,25).join('\n'));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
