const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/notes',{wait:5000});
  await H.installCounter(page);
  const t0=Date.now();
  // user pastes a note; use the built-in sample button to avoid fabricating
  await page.locator('[data-testid="cni-sample"]').click();
  await page.waitForTimeout(600);
  const txt = await page.locator('[data-testid="cni-text"]').inputValue();
  console.log('SAMPLE NOTE (first 500):\n'+txt.slice(0,500));
  await page.screenshot({path:H.SHOTS+'/31-notes-sample.png'});
  console.log('clients in select:', await page.evaluate(()=>document.querySelector('[data-testid="cni-athlete-select"]')?.innerText));
  await page.locator('[data-testid="cni-parse"]').click();
  console.log('parse clicked at', ((Date.now()-t0)/1000).toFixed(1)+'s');
  // wait for draft
  let ok=false;
  for (let i=0;i<60;i++){
    await page.waitForTimeout(1000);
    const s=await page.evaluate(()=>({summary:document.querySelector('[data-testid="cni-summary"]')?.innerText.replace(/\n/g,' '),warn:document.querySelector('[data-testid="cni-warnings"]')?.innerText,prog:document.querySelector('.cni-progress')?.innerText}));
    if(s.summary){ console.log('DRAFT READY at',((Date.now()-t0)/1000).toFixed(1)+'s\nSUMMARY:',JSON.stringify(s.summary),'\nWARN:',JSON.stringify(s.warn)); ok=true; break; }
    if(i%5===0) console.log('  waiting...',((Date.now()-t0)/1000).toFixed(0)+'s', JSON.stringify(s.prog||''));
  }
  if(!ok){ console.log('NO DRAFT after 60s'); console.log('BODY:', (await page.evaluate(()=>document.body.innerText)).slice(0,1200)); }
  await page.screenshot({path:H.SHOTS+'/32-notes-preview.png'});
  console.log('counter:', JSON.stringify(await H.counters(page)));
  console.log('WRITES:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('ERR:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
