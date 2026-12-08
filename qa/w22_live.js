const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/985576204641/live',{wait:6000});
  await page.screenshot({path:H.SHOTS+'/30-live-session.png'});
  console.log((await page.evaluate(()=>document.body.innerText)).slice(0,2200));
  console.log('--- testids ---', await page.evaluate(()=>[...document.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).join(' | ')));
  console.log('ERR:', log.errors.concat(log.pageerrors));
  console.log('API:', JSON.stringify(log.requests.map(r=>r.m+' '+r.u+' '+r.s)));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
