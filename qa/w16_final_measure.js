const H = require('./lib_harness.js');
const EX = [
  { q:'жим лёжа',       w:'80',  sets:'3', reps:'8'  },
  { q:'приседания со',  w:'100', sets:'3', reps:'6'  },
  { q:'тяга верхнего',  w:'60',  sets:'3', reps:'10' },
  { q:'разгибание ног', w:'45',  sets:'3', reps:'12' },
  { q:'планка',         w:'',    sets:'3', reps:'60' },
];
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  await H.installCounter(page);
  let fields=0, chars=0, extraExpand=0, variationScreens=0;
  const T0=Date.now(); const marks=[];
  const tick=async(l)=>{const c=await H.counters(page);
    marks.push({l,t:+((Date.now()-T0)/1000).toFixed(1),taps:c.taps,fields,chars});
    console.log(`  ⏱ ${l} | t=${((Date.now()-T0)/1000).toFixed(1)}s taps=${c.taps} fields=${fields} chars=${chars}`);};
  const fill=async(sel,v)=>{ await page.locator(sel).fill(v); fields++; chars+=String(v).length; };

  await tick('diary opened');
  for (let i=0;i<EX.length;i++){
    const e=EX[i];
    await page.locator(i===0?'[data-testid="cd-add-exercise-0"]':'[data-testid="cd-add-exercise"]').first().click();
    await page.waitForTimeout(400);
    await fill('[data-testid="ep-search"]', e.q); await page.waitForTimeout(450);
    await page.locator('.ep-item').first().click(); await page.waitForTimeout(450);
    if (await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'))) {
      variationScreens++; await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(450);
    }
    await tick(`ex${i+1} picked`);
    // REAL USER: card is collapsed after pick (if i>0) → must tap to expand
    const isOpen = await page.evaluate((idx)=>document.querySelector(`[data-testid="cd-ex-card-${idx}"] .ex-collapse`)?.getAttribute('data-open')==='true', i);
    if(!isOpen){ extraExpand++; await page.locator(`[data-testid="cd-ex-head-${i}"]`).click(); await page.waitForTimeout(450); }
    await tick(`ex${i+1} card expanded (extra tap=${!isOpen})`);
    if(e.w) await fill(`[data-testid="cd-set-weight-${i}-0"]`, e.w);
    await fill(`[data-testid="cd-set-sets-${i}-0"]`, e.sets);
    await fill(`[data-testid="cd-set-reps-${i}-0"]`, e.reps);
    await tick(`ex${i+1} values entered`);
  }
  await page.waitForTimeout(2000);
  await page.screenshot({path:H.SHOTS+'/19-five-exercises-entered.png'});
  await tick('after autosave settle');
  console.log('STATUS:', await page.evaluate(()=>document.querySelector('[data-testid="cd-save-status"]')?.innerText));
  console.log('ERROR BANNER:', await page.evaluate(()=>document.querySelector('[data-testid="cd-error"]')?.innerText||'none'));
  console.log('FOOTER:', await page.evaluate(()=>document.querySelector('.cd-summary')?.innerText.replace(/\n/g,' ')));
  // finish
  const fin = page.locator('[data-testid="cd-finish-live"]');
  if (await fin.count()) { await fin.scrollIntoViewIfNeeded(); await fin.click(); await page.waitForTimeout(2000); await tick('pressed "Завершить"'); }
  const save = page.locator('[data-testid="cd-save-btn"]');
  await save.scrollIntoViewIfNeeded(); await save.click(); await page.waitForTimeout(2500);
  await tick('pressed "Сохранить"');
  await page.screenshot({path:H.SHOTS+'/20-after-finish.png'});
  const f=marks[marks.length-1];
  console.log(`\n=== FINAL: wall ${f.t}s | taps ${f.taps} | text fields ${f.fields} | chars ${f.chars} | extra expand taps ${extraExpand} | variation screens ${variationScreens}`);
  console.log('WRITES:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('ERRORS:', log.errors.concat(log.pageerrors));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
