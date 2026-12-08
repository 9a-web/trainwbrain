// Shared harness: coach session + interaction counter.
const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN, BASE='https://trainwbrain.ru', SHOTS='/opt/trainwbrain/qa/shots';

async function open(path, opts={}) {
  const browser = await chromium.launch({ executablePath:'/usr/bin/chromium-browser',
    args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors:true, viewport:{width:390,height:844},
    deviceScaleFactor:2, isMobile:true, hasTouch:true });
  const page = await ctx.newPage();
  const log = { errors:[], pageerrors:[], requests:[], failed:[] };
  page.on('console', m=>{ if(m.type()==='error') log.errors.push(m.text().slice(0,300)); });
  page.on('pageerror', e=>log.pageerrors.push(String(e).slice(0,300)));
  page.on('response', async r=>{ const u=r.url(); if(u.includes('/api/')) log.requests.push({m:r.request().method(), u:u.replace('https://trainwbrain.ru',''), s:r.status()}); });
  page.on('requestfailed', r=>log.failed.push(r.url().slice(0,140)+' :: '+(r.failure()||{}).errorText));
  await ctx.addInitScript(([t])=>{ try{localStorage.setItem('twb_token',t)}catch(e){} }, [TOKEN]);
  await page.goto(BASE+path, {waitUntil:'domcontentloaded', timeout:45000});
  await page.waitForTimeout(opts.wait||4500);
  return {browser, ctx, page, log};
}

// Count real user interactions: pointer taps + keystrokes + scroll gestures.
async function installCounter(page){
  await page.evaluate(()=>{
    window.__qa = { taps:0, keys:0, fills:0, scrolls:0, targets:[] };
    const desc = (el)=>{
      if(!el) return '?';
      const t = (el.getAttribute&&el.getAttribute('data-testid'))||'';
      const lb = (el.getAttribute&&(el.getAttribute('aria-label')||el.getAttribute('placeholder')))||'';
      const tx = (el.innerText||el.value||'').trim().slice(0,24);
      return [el.tagName.toLowerCase(), t&&('['+t+']'), lb&&('"'+lb+'"'), tx].filter(Boolean).join(' ');
    };
    document.addEventListener('pointerdown', e=>{ window.__qa.taps++; window.__qa.targets.push(desc(e.target)); }, true);
    document.addEventListener('keydown', e=>{ if(e.key.length===1 || e.key==='Backspace' || e.key==='Tab' || e.key==='Enter') window.__qa.keys++; }, true);
    document.addEventListener('wheel', ()=>{window.__qa.scrolls++;}, {capture:true, passive:true});
  });
}
const counters = (page)=>page.evaluate(()=>({taps:window.__qa.taps,keys:window.__qa.keys,scrolls:window.__qa.scrolls,targets:window.__qa.targets.length}));
module.exports = { open, installCounter, counters, SHOTS, BASE, TOKEN };
