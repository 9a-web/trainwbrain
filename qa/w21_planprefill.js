const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  // any affordance to take today's planned workout into the diary?
  const hits = await page.evaluate(()=>{
    const txt=document.body.innerText;
    return {buttons:[...document.querySelectorAll('button')].map(b=>b.innerText.replace(/\n/g,' ').trim()).filter(Boolean),
      hasPlanWord:/план/i.test(txt)};
  });
  console.log('BUTTONS:', JSON.stringify(hits.buttons,null,1));
  console.log('\n--- plan day for TODAY (Чт=4) ---');
  await page.locator('.day-card').nth(3).click();
  await page.waitForTimeout(2500);
  await page.screenshot({path:H.SHOTS+'/29-diary-day4-plan.png'});
  console.log((await page.evaluate(()=>document.body.innerText)).slice(0,1800));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
