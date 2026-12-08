const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const BASE='https://trainwbrain.ru';
(async()=>{
  const b=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
  for (const [name,tok,expect] of [['Настя (coach_managed, log_strength=false)', process.env.NASTYA,'read-only'],['Клиент (standalone, log_strength=true)', process.env.CLIENT,'can train']]) {
    const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
    await c.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[tok]);
    const p=await c.newPage();
    await p.goto(BASE+'/',{waitUntil:'networkidle',timeout:45000});
    await p.waitForTimeout(3000);
    const info=await p.evaluate(()=>{
      const btns=Array.from(document.querySelectorAll('button')).map(e=>({t:(e.innerText||'').trim().slice(0,40),d:e.disabled}));
      return { startBtns: btns.filter(x=>/Начать|Продолжить|Тренировк/i.test(x.t)), text:(document.body.innerText||'').replace(/\n+/g,' | ').slice(0,300) };
    });
    console.log(`\n### ${name} (expected: ${expect})`);
    console.log('   start-related buttons:', JSON.stringify(info.startBtns));
    console.log('   text:', info.text);
    await c.close();
  }
  await b.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
