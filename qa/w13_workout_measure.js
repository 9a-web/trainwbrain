const H = require('./lib_harness.js');
const EX = [
  { q:'жим лёжа',      w:'80',  sets:'3', reps:'8'  },
  { q:'приседания со', w:'100', sets:'3', reps:'6'  },
  { q:'тяга верхнего', w:'60',  sets:'3', reps:'10' },
  { q:'разгибание ног',w:'45',  sets:'3', reps:'12' },
  { q:'планка',        w:'',    sets:'3', reps:'60' },
];
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  await H.installCounter(page);
  let fields=0, chars=0;
  const T0=Date.now(); const marks=[];
  const tick=async(l)=>{const c=await H.counters(page);
    marks.push({l,t:+((Date.now()-T0)/1000).toFixed(1),taps:c.taps,fields,chars});
    console.log(`  ⏱ ${l} | t=${((Date.now()-T0)/1000).toFixed(1)}s taps=${c.taps} fields=${fields} chars=${chars}`);};
  const fill=async(sel,v)=>{ await page.locator(sel).fill(v); fields++; chars+=String(v).length; };

  await tick('diary opened (empty)');
  await page.screenshot({path:H.SHOTS+'/17-diary-before-measure.png'});
  console.log('testids:', await page.evaluate(()=>[...document.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).join(' | ')));
  console.log('BODYTEXT:', (await page.evaluate(()=>document.body.innerText)).slice(0,600));
  for (let i=0;i<EX.length;i++){
    const e=EX[i];
    const addSel = i===0 ? '[data-testid="cd-add-exercise-0"]' : '[data-testid="cd-add-exercise"]';
    await page.locator(addSel).first().click(); await page.waitForTimeout(450);
    await fill('[data-testid="ep-search"]', e.q);
    await page.waitForTimeout(500);
    const n=await page.evaluate(()=>document.querySelectorAll('.ep-item').length);
    await tick(`ex${i+1}: picker+search "${e.q}" → ${n} results`);
    if(n===0){ console.log('NO RESULTS for',e.q); break; }
    await page.locator('.ep-item').first().click(); await page.waitForTimeout(550);
    const vars=await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'));
    if(vars){ await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(550); }
    await tick(`ex${i+1}: picked (extra variations screen=${vars})`);
    if(e.w) await fill(`[data-testid="cd-set-weight-${i}-0"]`, e.w);
    await fill(`[data-testid="cd-set-sets-${i}-0"]`, e.sets);
    await fill(`[data-testid="cd-set-reps-${i}-0"]`, e.reps);
    await page.waitForTimeout(250);
    await tick(`ex${i+1}: w/sets/reps entered`);
  }
  await page.screenshot({path:H.SHOTS+'/15-workout-5ex-filled.png'});
  const btn=page.locator('[data-testid="cd-save-btn"]');
  await btn.scrollIntoViewIfNeeded(); await btn.click(); await page.waitForTimeout(2500);
  await tick('pressed "Сохранить"');
  await page.screenshot({path:H.SHOTS+'/16-workout-saved.png'});
  console.log('--- SUMMARY ---');
  const fin = marks[marks.length-1];
  console.log(`TOTAL wall time: ${fin.t}s | taps: ${fin.taps} | text fields: ${fin.fields} | chars typed: ${fin.chars}`);
  console.log('BODY TAIL:\n'+(await page.evaluate(()=>document.body.innerText)).slice(-900));
  console.log('WRITE CALLS:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' → '+r.s)));
  console.log('ERRORS:', log.errors.concat(log.pageerrors));
  console.log('FAILED:', log.failed);
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
