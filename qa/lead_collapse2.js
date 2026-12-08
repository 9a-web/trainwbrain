const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN, AID=process.env.AID, BASE='https://trainwbrain.ru';
(async()=>{
  const b=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
  const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await c.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  const p=await c.newPage();
  await p.goto(`${BASE}/coach/diary?athlete=${AID}`,{waitUntil:'networkidle',timeout:45000});
  await p.waitForTimeout(4000);

  const state = async (label) => {
    const st = await p.evaluate(()=>Array.from(document.querySelectorAll('.ex-collapse')).map((el,i)=>({
      i, open: el.getAttribute('data-open'), h: Math.round(el.getBoundingClientRect().height),
      inert: el.querySelector('.ex-collapse-inner')?.hasAttribute('inert')})));
    console.log(`${label}: ${JSON.stringify(st)}`);
  };

  // Step 1: expand the empty card (card header path) and pick exercise 1
  await p.locator('[data-testid="cd-add-exercise-0"]').click();
  await p.waitForTimeout(1000);
  await p.locator('[data-testid^="ep-item-"]').first().click();
  await p.waitForTimeout(800);
  const vo=p.locator('[data-testid="ep-var-original"]'); if(await vo.count()){await vo.click(); await p.waitForTimeout(1200);}
  await p.waitForTimeout(1000);
  await state('after ex1 picked (header path)');

  // fill ex1 fully
  await p.locator('[data-testid="cd-set-weight-0-0"]').fill('60');
  await p.locator('[data-testid="cd-set-sets-0-0"]').fill('3');
  await p.locator('[data-testid="cd-set-reps-0-0"]').fill('10');
  await p.waitForTimeout(2200);
  await state('after ex1 filled');

  // Step 2: bottom sticky button -> addExercise() -> pickerTarget "new"
  const bottom = p.locator('[data-testid="cd-add-exercise"]');
  console.log('bottom sticky button present:', await bottom.count());
  if (await bottom.count()) {
    await bottom.click();
    await p.waitForTimeout(1000);
    await p.locator('[data-testid^="ep-item-"]').nth(1).click();
    await p.waitForTimeout(800);
    const vo2=p.locator('[data-testid="ep-var-original"]'); if(await vo2.count()){await vo2.click(); await p.waitForTimeout(1200);}
    await p.waitForTimeout(1500);
    await state('after ex2 picked (bottom button path)');
    const body=await p.evaluate(()=>document.body.innerText);
    console.log('red error visible:', /укажите подходы и повторы|Не сохранено/.test(body));
    await p.screenshot({path:'/opt/trainwbrain/qa/shots/lead-collapse2.png',fullPage:true});
  }
  await b.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
