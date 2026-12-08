const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=960755865909');
  const snap = async(lbl) => {
    const d = await page.evaluate(()=>{
      const sel = document.querySelector('[data-testid="date-selector"]');
      const btn = [...document.querySelectorAll('.date-actions, .ds-selected, [class*="selected-day"]')].map(e=>e.innerText.slice(0,40));
      const all = [...document.querySelectorAll('[data-testid^="day-"],[class*="date-card"],[class*="day-card"]')].map(e=>({cls:String(e.className).slice(0,30),active:/active|selected/.test(e.className),txt:e.innerText.replace(/\n/g,' ').slice(0,20)}));
      return { selText: sel? sel.innerText.replace(/\n/g,' | ').slice(0,200):null, btn, all:all.slice(0,14) };
    });
    console.log('--- '+lbl+' ---\n'+JSON.stringify(d,null,1));
  };
  await snap('INITIAL');
  const saveStatus = async()=>await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText||'none');
  console.log('saveStatus:', await saveStatus());
  await page.locator('[data-testid="cd-add-exercise-0"]').click();
  await page.waitForTimeout(700);
  await page.locator('[data-testid="ep-search"]').fill('жим лежа');
  await page.waitForTimeout(500);
  await page.screenshot({path:H.SHOTS+'/11-picker-zhim.png'});
  await page.locator('.ep-item').first().click();
  await page.waitForTimeout(1200);
  await snap('AFTER PICK');
  console.log('saveStatus:', await saveStatus());
  console.log('ERROR TEXT:', await page.evaluate(()=>document.querySelector('[data-testid="cd-error"]')?.innerText||'none'));
  console.log('API:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
