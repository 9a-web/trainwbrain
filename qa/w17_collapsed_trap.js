const H = require('./lib_harness.js');
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  const ev=[]; page.on('request',r=>{ if(r.url().includes('/api/coach')&&r.method()!=='GET') ev.push(r.method()+' '+r.url().split('/api')[1]); });
  // ex1 normally
  await page.locator('[data-testid="cd-add-exercise-0"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="ep-search"]').fill('жим лёжа'); await page.waitForTimeout(400);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(400);
  if(await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))){await page.locator('[data-testid="ep-var-original"]').click();await page.waitForTimeout(400);}
  for (const [f,v] of [['weight','80'],['sets','3'],['reps','8']]) await page.locator(`[data-testid="cd-set-${f}-0-0"]`).fill(v);
  await page.waitForTimeout(1800);
  // ex2: pick and then TYPE INTO COLLAPSED CARD exactly like a hurried coach
  await page.locator('[data-testid="cd-add-exercise"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="ep-search"]').fill('приседания со'); await page.waitForTimeout(400);
  await page.locator('.ep-item').first().click(); await page.waitForTimeout(400);
  if(await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))){await page.locator('[data-testid="ep-var-original"]').click();await page.waitForTimeout(400);}
  const st1 = await page.evaluate(()=>({open:document.querySelector('[data-testid="cd-ex-card-1"] .ex-collapse')?.getAttribute('data-open'), h:document.querySelector('[data-testid="cd-ex-card-1"] .ex-collapse')?.getBoundingClientRect().height}));
  console.log('ex2 card state after pick:', JSON.stringify(st1));
  // click into the (visually hidden) input, as a user might if it were visible
  await page.locator('[data-testid="cd-set-weight-1-0"]').click({force:true});
  await page.locator('[data-testid="cd-set-weight-1-0"]').fill('100', {force:true});
  await page.locator('[data-testid="cd-set-reps-1-0"]').fill('6', {force:true});
  const st2 = await page.evaluate(()=>({vals:['cd-set-weight-1-0','cd-set-reps-1-0','cd-set-sets-1-0'].map(t=>document.querySelector(`[data-testid="${t}"]`)?.value), footer:document.querySelector('.cd-summary')?.innerText.replace(/\n/g,' '), status:document.querySelector('[data-testid="cd-save-status"]')?.innerText}));
  console.log('after typing into collapsed card:', JSON.stringify(st2));
  await page.waitForTimeout(2500);
  console.log('status now:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  console.log('error:', await page.evaluate(()=>document.querySelector('[data-testid="cd-error"]')?.innerText||'none'));
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.waitForTimeout(300);
  await page.screenshot({path:H.SHOTS+'/21-collapsed-card-trap.png'});
  console.log('WRITES:', JSON.stringify(ev));
  const h = await page.evaluate(async()=>{
    const r = await fetch('/api/coach/953488276686/diary/985576204641/history?limit=1',{headers:{Authorization:'Bearer '+localStorage.getItem('twb_token')}});
    const d = await r.json(); const s=d.sessions[0];
    return {date:s.date,status:s.status,ex:(s.exercises||[]).map(e=>e.exercise_name+':'+JSON.stringify(e.sets_scheme))};
  });
  console.log('SERVER STATE:', JSON.stringify(h));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
