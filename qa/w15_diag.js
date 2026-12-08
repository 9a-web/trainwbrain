const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  const ev=[];
  page.on('request', r=>{ if(r.url().includes('/api/coach') && r.method()!=='GET') ev.push({t:Date.now(),m:r.method(),u:r.url().split('/api')[1],body:(r.postData()||'').slice(0,220)}); });
  const T0=Date.now();
  const mark=(l)=>console.log(`[${((Date.now()-T0)/1000).toFixed(1)}s] ${l}`);
  const state=async()=>await page.evaluate(()=>({
    status:document.querySelector('[data-testid="cd-save-status"]')?.innerText,
    footer:document.querySelector('.cd-summary')?.innerText.replace(/\n/g,' '),
    cards:[...document.querySelectorAll('[data-testid^="cd-ex-card-"]')].map(c=>({
      t:c.getAttribute('data-testid'),
      name:c.querySelector('.ex-name')?.innerText.replace(/\n/g,' ').slice(0,30),
      open:c.querySelector('.ex-collapse')?.getAttribute('data-open'),
      inert:!!c.querySelector('.ex-collapse-inner[inert]')
    }))
  }));

  await page.locator('[data-testid="cd-add-exercise-0"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="ep-search"]').fill('жим лёжа'); await page.waitForTimeout(400);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(400);
  if (await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))) { await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(400); }
  await page.locator('[data-testid="cd-set-weight-0-0"]').fill('80');
  await page.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
  await page.locator('[data-testid="cd-set-reps-0-0"]').fill('8');
  mark('ex1 filled'); console.log(JSON.stringify(await state()));
  await page.waitForTimeout(1800);
  mark('after autosave wait'); console.log(JSON.stringify(await state()));

  await page.locator('[data-testid="cd-add-exercise"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="ep-search"]').fill('приседания со'); await page.waitForTimeout(400);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(400);
  if (await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))) { await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(400); }
  mark('ex2 picked'); console.log(JSON.stringify(await state()));
  const vis = await page.evaluate(()=>{
    const el=document.querySelector('[data-testid="cd-set-sets-1-0"]');
    if(!el) return 'NOT IN DOM';
    const b=el.getBoundingClientRect(); const cs=getComputedStyle(el);
    return {w:Math.round(b.width),h:Math.round(b.height),top:Math.round(b.top),display:cs.display,vis:cs.visibility,
            collapseH:document.querySelector('[data-testid="cd-ex-card-1"] .ex-collapse')?.getBoundingClientRect().height};
  });
  mark('ex2 row geometry: '+JSON.stringify(vis));
  await page.locator('[data-testid="cd-set-weight-1-0"]').fill('100');
  await page.locator('[data-testid="cd-set-sets-1-0"]').fill('3');
  await page.locator('[data-testid="cd-set-reps-1-0"]').fill('6');
  mark('ex2 filled'); console.log(JSON.stringify(await state()));
  console.log('VALUES:', JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('[data-testid^="cd-set-weight-"],[data-testid^="cd-set-sets-"],[data-testid^="cd-set-reps-"]')].map(e=>e.getAttribute('data-testid')+'='+e.value))));
  await page.waitForTimeout(2500);
  mark('after wait'); console.log(JSON.stringify(await state()));
  console.log('WRITES:', JSON.stringify(ev.map(e=>({...e,t:((e.t-T0)/1000).toFixed(1)})),null,1));
  console.log('ERRORS:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
