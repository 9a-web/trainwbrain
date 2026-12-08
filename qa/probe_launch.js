const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN;
const BASE = 'https://trainwbrain.ru';
(async () => {
  const b = await chromium.launch({ executablePath:'/usr/bin/chromium-browser',
    args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'] });
  const ctx = await b.newContext({ ignoreHTTPSErrors:true, viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true });
  const page = await ctx.newPage();
  await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  await page.goto(BASE+'/', {waitUntil:'domcontentloaded', timeout:60000});
  await page.waitForTimeout(5000);
  const caps = await page.evaluate(async () => {
    const t = localStorage.getItem('twb_token');
    const r = await fetch('/api/me/capabilities', { headers: { Authorization: 'Bearer ' + t } });
    return await r.json();
  });
  console.log('TOKEN:', TOKEN);
  console.log('caps.access_tier:', caps.access_tier, '| log_strength:', caps.permissions.log_strength);
  const cards = page.locator('.day-card'); const n = await cards.count();
  let wi = -1;
  for (let i=0;i<n;i++){ const c=(await cards.nth(i).getAttribute('class'))||''; if(c.includes('day-card-workout')){wi=i;break;} }
  await cards.nth(wi).click(); await page.waitForTimeout(2500);
  console.log('launch-button count:', await page.locator('[data-testid="launch-button"]').count());
  console.log('resume-button count:', await page.locator('[data-testid="resume-button"]').count());
  console.log('session-info count:', await page.locator('[data-testid="session-info-button"]').count());
  console.log('date-actions HTML:', (await page.locator('[data-testid="date-actions"]').innerHTML().catch(()=>'N/A')).slice(0,400));
  console.log('day preview text:\n' + (await page.evaluate(()=>document.body.innerText)).slice(0,900));
  await b.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
