const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=960755865909');
  await page.screenshot({path:H.SHOTS+'/06-diary-initial.png'});
  console.log('=== BODY ===\n'+(await page.evaluate(()=>document.body.innerText)).slice(0,3000));
  console.log('=== TESTIDS ===\n'+await page.evaluate(()=>[...document.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).join('\n')));
  console.log('=== API ===', JSON.stringify(log.requests.map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('=== ERR ===', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
