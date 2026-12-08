const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const AID = process.env.AID;
const BASE = 'https://trainwbrain.ru';
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors:true, viewport:{width:390,height:844},
    deviceScaleFactor:2, isMobile:true, hasTouch:true });
  await ctx.addInitScript(([t]) => { try{localStorage.setItem('twb_token',t);}catch(e){} }, [TOKEN]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/coach/diary?athlete=${AID}`, { waitUntil:'networkidle', timeout:45000 });
  await page.waitForTimeout(1200);
  const snap = async (label) => {
    const dateTitle = await page.locator('.selected-date-title').first().innerText().catch(()=>'(n/a)');
    const sel = await page.locator('.day-card-selected').first().innerText().catch(()=>'(none)');
    console.log(`${label}: selected-date-title = "${dateTitle.replace(/\n/g,' ')}" | selected day-card = "${sel.replace(/\n/g,' ')}"`);
  };
  await snap('t=1.2s');
  await page.waitForTimeout(2500);
  await snap('t=3.7s');
  await page.waitForTimeout(3000);
  await snap('t=6.7s');
  await page.screenshot({ path:'/opt/trainwbrain/qa/shots/lead-date-hijack.png' });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
