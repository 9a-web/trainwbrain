const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/960755865909/stats',{wait:6000});
  await page.screenshot({path:H.SHOTS+'/25-stats-with-data.png'});
  console.log((await page.evaluate(()=>document.body.innerText)).slice(0,2500));
  await page.evaluate(()=>window.scrollTo(0,1200)); await page.waitForTimeout(800);
  await page.screenshot({path:H.SHOTS+'/26-stats-scrolled.png'});
  console.log('--- AFTER SCROLL ---\n'+(await page.evaluate(()=>document.body.innerText)).slice(0,1800));
  console.log('ERR:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
