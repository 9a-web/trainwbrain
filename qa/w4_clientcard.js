const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/960755865909');
  await page.screenshot({path:H.SHOTS+'/03-client-card-top.png'});
  const info = await page.evaluate(()=>document.body.innerText);
  console.log('=== BODY ===\n'+info.slice(0,2500));
  console.log('=== TESTIDS ===');
  console.log(await page.evaluate(()=>[...document.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).join('\n')));
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForTimeout(600);
  await page.screenshot({path:H.SHOTS+'/04-client-card-bottom.png'});
  console.log('=== API ===', JSON.stringify(log.requests));
  console.log('=== ERR ===', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
