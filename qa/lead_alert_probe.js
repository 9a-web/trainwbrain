const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN, AID=process.env.AID, BASE='https://trainwbrain.ru';
(async()=>{
  const b=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
  const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await c.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  const p=await c.newPage();
  await p.goto(`${BASE}/coach/diary?athlete=${AID}`,{waitUntil:'networkidle',timeout:45000});
  await p.waitForTimeout(4000);

  const dumpAlerts = async (label) => {
    const info = await p.evaluate(() => {
      const pick = (sel) => Array.from(document.querySelectorAll(sel)).map(e=>({
        cls:e.className, testid:e.getAttribute('data-testid'), text:(e.innerText||'').replace(/\n+/g,' | ').slice(0,200)
      }));
      return { alerts: pick('[class*="cd-alert"]'), hints: pick('[class*="cd-hint"]'), saveState: (document.querySelector('[data-testid="cd-save-state"]')||{}).innerText || null };
    });
    console.log(`\n--- ${label} ---`);
    console.log('alerts:', JSON.stringify(info.alerts,null,1));
    console.log('hints :', JSON.stringify(info.hints,null,1));
  };

  await dumpAlerts('initial');
  // add ex1 via empty card, fill it
  await p.locator('[data-testid^="cd-add-exercise-"]').first().click();
  await p.waitForTimeout(1000);
  await p.locator('[data-testid^="ep-item-"]').first().click();
  await p.waitForTimeout(800);
  const vo=p.locator('[data-testid="ep-var-original"]'); if(await vo.count()){await vo.click(); await p.waitForTimeout(1200);}
  await p.waitForTimeout(1500);
  await dumpAlerts('after picking ex1 (before typing)');
  await p.locator('[data-testid="cd-set-weight-0-0"]').fill('60');
  await p.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
  await p.locator('[data-testid="cd-set-reps-0-0"]').fill('10');
  await p.waitForTimeout(2500);
  await dumpAlerts('after filling ex1');
  // add ex2 via bottom
  const bottom=p.locator('[data-testid="cd-add-exercise"]');
  if(await bottom.count()){
    await bottom.click(); await p.waitForTimeout(1000);
    await p.locator('[data-testid^="ep-item-"]').nth(1).click();
    await p.waitForTimeout(800);
    const vo2=p.locator('[data-testid="ep-var-original"]'); if(await vo2.count()){await vo2.click(); await p.waitForTimeout(1200);}
    await p.waitForTimeout(2000);
    await dumpAlerts('after adding ex2 (empty) via bottom button');
  }
  await b.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
