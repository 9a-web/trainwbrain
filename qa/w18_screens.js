const H = require('./lib_harness.js');
(async()=>{
  const jobs = [
    ['/coach/985576204641/edit','22-plan-editor.png'],
    ['/coach/985576204641/stats','23-client-stats.png'],
    ['/coach/notes','24-notes-import.png'],
  ];
  for (const [p,shot] of jobs) {
    const {browser,page,log} = await H.open(p,{wait:5500});
    await page.screenshot({path:H.SHOTS+'/'+shot});
    console.log('\n========== '+p+' ==========');
    console.log((await page.evaluate(()=>document.body.innerText)).slice(0,2200));
    console.log('-- API --', JSON.stringify(log.requests.map(r=>r.m+' '+r.u+' '+r.s)));
    console.log('-- ERR --', log.errors.concat(log.pageerrors));
    await browser.close();
  }
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
