const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN = process.env.QA_TOKEN, BASE='https://trainwbrain.ru', SHOTS='/opt/trainwbrain/qa/shots';
(async () => {
  const browser = await chromium.launch({ executablePath:'/usr/bin/chromium-browser',
    args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors:true, viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true });
  const page = await ctx.newPage();
  await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t);}catch(e){}}, [TOKEN]);
  await page.goto(BASE+'/coach',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(5000);
  const m = await page.evaluate(() => {
    const r = (el) => { if(!el) return null; const b=el.getBoundingClientRect(); return {t:Math.round(b.top),b:Math.round(b.bottom),l:Math.round(b.left),r:Math.round(b.right),w:Math.round(b.width),h:Math.round(b.height)}; };
    const q = (s) => document.querySelector(s);
    const nav = q('.bottom-nav, nav, [class*="bottom"]');
    const pageEl = q('.coach-page');
    const cards = [...document.querySelectorAll('.client-card')];
    return {
      viewport:{w:innerWidth,h:innerHeight},
      docScrollHeight: document.documentElement.scrollHeight,
      bodyScrollHeight: document.body.scrollHeight,
      pageRect: r(pageEl),
      pageScrollH: pageEl ? pageEl.scrollHeight : null,
      pagePadBottom: pageEl ? getComputedStyle(pageEl).paddingBottom : null,
      navClass: nav ? nav.className : null,
      navRect: r(nav),
      clientCards: cards.map(c=>({name:c.querySelector('.client-name')?.textContent, rect:r(c)})),
      inviteCards: [...document.querySelectorAll('.coach-invite-card')].map(r),
      // check overlap: any client card bottom below nav top
      navTop: nav ? Math.round(nav.getBoundingClientRect().top) : null,
      lastCardBottom: cards.length ? Math.round(cards[cards.length-1].getBoundingClientRect().bottom) : null,
      scrollY: scrollY,
    };
  });
  console.log(JSON.stringify(m,null,1));
  // scroll to bottom and re-measure
  await page.evaluate(()=>window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(800);
  await page.screenshot({path:SHOTS+'/02-cabinet-scrolled-bottom.png'});
  const m2 = await page.evaluate(()=>{
    const nav=document.querySelector('.bottom-nav, nav, [class*="bottom"]');
    const cards=[...document.querySelectorAll('.client-card')];
    const rr=e=>{const b=e.getBoundingClientRect();return {t:Math.round(b.top),b:Math.round(b.bottom)}};
    return {navTop: nav?Math.round(nav.getBoundingClientRect().top):null, navRect:nav?rr(nav):null,
      lastCard: cards.length?rr(cards[cards.length-1]):null, scrollY, docH:document.documentElement.scrollHeight};
  });
  console.log('AFTER SCROLL', JSON.stringify(m2));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
