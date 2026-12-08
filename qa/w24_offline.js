const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  await page.locator('[data-testid="cd-add-exercise-0"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="ep-search"]').fill('жим лёжа'); await page.waitForTimeout(400);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(400);
  if(await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))){await page.locator('[data-testid="ep-var-original"]').click();await page.waitForTimeout(400);}
  await page.locator('[data-testid="cd-set-weight-0-0"]').fill('80');
  await page.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
  await page.locator('[data-testid="cd-set-reps-0-0"]').fill('8');
  await page.waitForTimeout(1800);
  console.log('saved online:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  // go offline
  await page.context().setOffline(true);
  await page.locator('[data-testid="cd-set-reps-0-0"]').fill('10');
  console.log('offline: typing done, waiting 4s');
  await page.waitForTimeout(4000);
  console.log('status:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  console.log('error banner:', await page.evaluate(()=>document.querySelector('[data-testid="cd-error"]')?.innerText||'none'));
  console.log('footer:', await page.evaluate(()=>document.querySelector('.cd-summary')?.innerText.replace(/\n/g,' ')));
  await page.screenshot({path:H.SHOTS+'/33-offline-edit.png'});
  // back online: does it recover?
  await page.context().setOffline(false);
  await page.waitForTimeout(6000);
  console.log('after back online status:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  console.log('error banner:', await page.evaluate(()=>document.querySelector('[data-testid="cd-error"]')?.innerText||'none'));
  await page.screenshot({path:H.SHOTS+'/34-back-online.png'});
  console.log('WRITES:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('FAILED REQS:', JSON.stringify(log.failed));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
