const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=960755865909');
  await H.installCounter(page);
  const T0=Date.now();
  const step = async (label, fn) => { const before=await H.counters(page); const t=Date.now(); await fn(); const after=await H.counters(page); console.log(`[${label}] taps+${after.taps-before.taps} keys+${after.keys-before.keys} ${Date.now()-t}ms`); return after; };

  // 1. tap "Добавить упражнение" (empty card head)
  await page.locator('[data-testid="cd-add-exercise-0"]').click();
  await page.waitForTimeout(900);
  await page.screenshot({path:H.SHOTS+'/07-picker-open.png'});
  console.log('PICKER BODY:\n'+(await page.evaluate(()=>document.querySelector('.ep-modal')?.innerText||'NO MODAL')).slice(0,1200));
  console.log('PICKER TESTIDS:', await page.evaluate(()=>[...document.querySelectorAll('.ep-modal [data-testid]')].map(e=>e.getAttribute('data-testid')).slice(0,25).join(' | ')));
  console.log('LIST LEN:', await page.evaluate(()=>document.querySelectorAll('.ep-item').length));

  // 2. search
  await page.locator('[data-testid="ep-search"]').fill('присед');
  await page.waitForTimeout(600);
  await page.screenshot({path:H.SHOTS+'/08-picker-search.png'});
  console.log('AFTER SEARCH ITEMS:', await page.evaluate(()=>[...document.querySelectorAll('.ep-item')].map(e=>e.innerText.replace(/\n/g,' / ').slice(0,60))));

  // 3. tap first result
  await page.locator('.ep-item').first().click();
  await page.waitForTimeout(800);
  await page.screenshot({path:H.SHOTS+'/09-picker-variations.png'});
  const variationVisible = await page.evaluate(()=>!!document.querySelector('.ep-modal') && !!document.querySelector('[data-testid="ep-var-original"]'));
  console.log('VARIATIONS SHOWN:', variationVisible);
  if (variationVisible) {
    console.log('VARS:\n'+await page.evaluate(()=>[...document.querySelectorAll('.ep-item')].map(e=>e.innerText.replace(/\n/g,' / ').slice(0,70)).join('\n')));
    await page.locator('[data-testid="ep-var-original"]').click();
    await page.waitForTimeout(1000);
  }
  console.log('AFTER PICK BODY:\n'+(await page.evaluate(()=>document.body.innerText)).slice(0,1500));
  await page.screenshot({path:H.SHOTS+'/10-exercise-added.png'});
  console.log('TOTAL taps/keys so far:', JSON.stringify(await H.counters(page)));
  console.log('API:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('ERR:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
