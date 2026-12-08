// Client-side E2E walk: home -> program -> workout -> finish -> report -> stats
// 390x844 mobile viewport, real app on https://trainwbrain.ru
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const fs = require('fs');

const TOKEN = process.env.QA_TOKEN || 'QA_client_960755865909';
const BASE = process.env.QA_BASE || 'https://trainwbrain.ru';
const SHOTS = '/opt/trainwbrain/qa/shots-client';
const TAPS = [];
const notes = [];

function log(...a) { console.log(...a); }
function tap(what) { TAPS.push(what); log('  [TAP]', what); }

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
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 240)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 240)));
  const reqs = [];
  page.on('request', (r) => {
    const u = r.url();
    if (u.includes('/api/')) reqs.push(r.method() + ' ' + u.replace(BASE, '') + ' ' + (r.postData() ? String(r.postData()).slice(0, 160) : ''));
  });

  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('twb_token', tok); } catch (e) {}
  }, [TOKEN]);

  const shot = async (name) => {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    log(`  [SHOT] ${name}.png`);
  };
  const txt = async () => (await page.evaluate(() => document.body.innerText || '')).slice(0, 2500);

  log('=== STEP 1: boot home ===');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  await shot('01-home');
  log('URL:', page.url());
  log('BODY:\n' + (await txt()));
  log('--- errors so far:', errors.slice(0, 5));
  log('--- api calls:', reqs.slice(0, 15));
  log('TAPS so far:', TAPS.length);

  // dump key testids present
  const ids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid]')).map(e => e.getAttribute('data-testid')).slice(0, 80));
  log('TESTIDS:', ids.join(', '));

  await browser.close();
  fs.writeFileSync(SHOTS + '/_step1.json', JSON.stringify({ TAPS, notes, errors, reqs }, null, 1));
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
