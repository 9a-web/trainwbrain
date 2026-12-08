const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/960755865909/stats',{wait:6000});
  const periods=['По плану','Всё время','Неделя','Месяц','Квартал','Год'];
  for (const p of periods){
    const btn = page.getByText(p,{exact:true}).first();
    try { await btn.click({timeout:5000}); } catch(e){ console.log('cannot click',p); continue; }
    await page.waitForTimeout(2200);
    const t = await page.evaluate(()=>document.body.innerText.replace(/\n+/g,' | ').slice(0,700));
    console.log('--- '+p+' ---\n'+t+'\n');
    await page.screenshot({path:H.SHOTS+'/27-stats-'+(periods.indexOf(p)+1)+'.png'});
  }
  console.log('API:', JSON.stringify(log.requests.filter(r=>r.u.includes('stats')).map(r=>r.u+' '+r.s)));
  await page.evaluate(()=>window.scrollTo(0,900)); await page.waitForTimeout(600);
  await page.screenshot({path:H.SHOTS+'/28-stats-full-page.png'});
  console.log('after scroll:', (await page.evaluate(()=>document.body.innerText.replace(/\n+/g,' | '))).slice(0,1500));
  console.log('ERR:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
