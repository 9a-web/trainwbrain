const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  // add ex1
  await page.locator('[data-testid="cd-add-exercise-0"]').click(); await page.waitForTimeout(500);
  await page.locator('[data-testid="ep-search"]').fill('жим лёжа'); await page.waitForTimeout(500);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(500);
  if (await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))) { await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(500); }
  await page.locator('[data-testid="cd-set-weight-0-0"]').fill('80');
  await page.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
  await page.locator('[data-testid="cd-set-reps-0-0"]').fill('8');
  console.log('ex1 values:', await page.evaluate(()=>['cd-set-weight-0-0','cd-set-sets-0-0','cd-set-reps-0-0'].map(t=>document.querySelector(`[data-testid="${t}"]`)?.value)));
  // add ex2
  await page.locator('[data-testid="cd-add-exercise"]').click(); await page.waitForTimeout(500);
  await page.locator('[data-testid="ep-search"]').fill('приседания со'); await page.waitForTimeout(500);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(500);
  if (await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))) { await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(500); }
  console.log('AFTER adding ex2, testids present:', await page.evaluate(()=>[...document.querySelectorAll('[data-testid^="cd-set-"]')].map(e=>e.getAttribute('data-testid')).join(' | ')));
  const exists = await page.evaluate(()=>!!document.querySelector('[data-testid="cd-set-sets-1-0"]'));
  console.log('ex2 row exists in DOM?', exists);
  if (exists) {
    const vis = await page.evaluate(()=>{const el=document.querySelector('[data-testid="cd-set-sets-1-0"]'); const b=el.getBoundingClientRect(); const cs=getComputedStyle(el); return {w:b.width,h:b.height,display:cs.display,vis:cs.visibility,off:el.closest('.collapse, [class*=collapse]')?.className};});
    console.log('ex2 row visibility:', JSON.stringify(vis));
    await page.locator('[data-testid="cd-set-weight-1-0"]').fill('100');
    await page.locator('[data-testid="cd-set-sets-1-0"]').fill('3');
    await page.locator('[data-testid="cd-set-reps-1-0"]').fill('6');
    console.log('ex2 values readback:', await page.evaluate(()=>['cd-set-weight-1-0','cd-set-sets-1-0','cd-set-reps-1-0'].map(t=>document.querySelector(`[data-testid="${t}"]`)?.value)));
  }
  console.log('ex1 values after:', await page.evaluate(()=>['cd-set-weight-0-0','cd-set-sets-0-0','cd-set-reps-0-0'].map(t=>document.querySelector(`[data-testid="${t}"]`)?.value)));
  await page.waitForTimeout(1500);
  console.log('SAVE STATUS:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  console.log('FOOTER:', await page.evaluate(()=>document.querySelector('.cd-summary')?.innerText.replace(/\n/g,' ')));
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForTimeout(500);
  await page.screenshot({path:H.SHOTS+'/18-two-exercises.png'});
  console.log('API writes:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
