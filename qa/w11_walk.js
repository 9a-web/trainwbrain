const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  await page.screenshot({path:H.SHOTS+'/12-diary-vitaliy-empty.png'});
  const t = await page.evaluate(()=>document.body.innerText);
  console.log('=== BODY ===\n'+t.slice(0,2000));
  // Does the diary prefill from the plan? check plan day content for today
  const planDay = await page.evaluate(async()=>null);
  console.log('=== testids ===', await page.evaluate(()=>[...document.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).join(' | ')));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
