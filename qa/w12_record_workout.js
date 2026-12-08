const H = require('./lib_harness.js');
const EX = [
  { q:'жим л', name:'Жим лёжа', w:'80', sets:'3', reps:'8' },
  { q:'присед', name:'Приседания', w:'100', sets:'3', reps:'6' },
  { q:'тяга верт', name:'Тяга верхнего блока', w:'60', sets:'3', reps:'10' },
  { q:'разгиб', name:'Разгибания ног', w:'45', sets:'3', reps:'12' },
  { q:'планка', name:'Планка', w:'', sets:'3', reps:'60' },
];
(async()=>{
  const {browser,page,log} = await H.open('/coach/diary?athlete=985576204641');
  await H.installCounter(page);
  const T_START = Date.now();
  const marks=[];
  const tick = async(label)=>{ const c=await H.counters(page); marks.push({label,t:((Date.now()-T_START)/1000).toFixed(1),taps:c.taps,keys:c.keys}); console.log(`  ⏱ ${label}: t=${((Date.now()-T_START)/1000).toFixed(1)}s taps=${c.taps} keys=${c.keys}`); };

  await tick('open diary');
  for (let i=0;i<EX.length;i++){
    const e=EX[i];
    // add exercise: existing empty card for i=0, else the "Добавить упражнение" button
    const addSel = i===0 ? '[data-testid="cd-add-exercise-0"]' : '[data-testid="cd-add-exercise"]';
    await page.locator(addSel).first().click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="ep-search"]').fill(e.q);
    await page.waitForTimeout(500);
    const n = await page.evaluate(()=>document.querySelectorAll('.ep-item').length);
    if (i===0) await page.screenshot({path:H.SHOTS+'/13-picker-results.png'});
    await tick(`ex${i+1} picker open+search "${e.q}" (${n} results)`);
    // choose first result (may open variations)
    await page.locator('.ep-item').first().click();
    await page.waitForTimeout(600);
    const vars = await page.evaluate(()=>!!document.querySelector('[data-testid="ep-var-original"]'));
    if (vars) { await page.locator('[data-testid="ep-var-original"]').click(); await page.waitForTimeout(600); }
    await tick(`ex${i+1} selected (variations=${vars})`);
    if (!e.name) {}
    // fill weight / sets / reps on row 0
    if (e.w) { await page.locator(`[data-testid="cd-set-weight-${i}-0"]`).fill(e.w); }
    await page.locator(`[data-testid="cd-set-sets-${i}-0"]`).fill(e.sets);
    await page.locator(`[data-testid="cd-set-reps-${i}-0"]`).fill(e.reps);
    await page.waitForTimeout(400);
    await tick(`ex${i+1} weight/sets/reps filled`);
    
  }
  await page.screenshot({path:H.SHOTS+'/14-workout-filled.png'});
  // finish
  const saveBtn = await page.locator('[data-testid="cd-save-btn"]');
  await saveBtn.scrollIntoViewIfNeeded();
  await saveBtn.click();
  await page.waitForTimeout(2000);
  await tick('pressed Сохранить');
  console.log('BODY TAIL:\n'+(await page.evaluate(()=>document.body.innerText)).slice(-1200));
  console.log('API WRITES:', JSON.stringify(log.requests.filter(r=>r.m!=='GET').map(r=>r.m+' '+r.u+' '+r.s)));
  console.log('ERRORS:', log.errors.concat(log.pageerrors));
  console.log('FINAL', JSON.stringify(await H.counters(page)));
  await browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
