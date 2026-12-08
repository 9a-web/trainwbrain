// Headless QA harness: log in as the coach and walk the coach flows.
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8000';
const SHOTS = '/opt/trainwbrain/qa/shots';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'],
  });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 300)));

  // Seed auth before app boot
  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('twb_token', tok); } catch (e) {}
  }, [TOKEN]);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: SHOTS + '/00-home.png' });
  console.log('URL:', page.url());
  console.log('TITLE:', await page.title());
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 1500));
  console.log('--- BODY ---\n' + bodyText);
  console.log('--- ERRORS ---\n' + errors.slice(0, 20).join('\n'));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
