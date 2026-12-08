const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN, BASE='https://trainwbrain.ru';
const routes = [
  ['/coach',                'кабинет тренера', ['client-card-','coach-']],
  ['/coach/960755865909',   'карточка клиента', ['client-log-strength-toggle']],
  ['/coach/diary?athlete=960755865909','дневник тренера', ['coach-diary-page','cd-save-btn']],
  ['/coach/960755865909/stats','статистика клиента', ['stats-']],
  ['/coach/960755865909/edit','редактор плана', ['plan-editor-page','editor-weeks']],
];
(async()=>{
  const b=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
  const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await c.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  const p=await c.newPage();
  const errs=[];
  p.on('console', m=>{ if(m.type()==='error') errs.push(m.text().slice(0,160)); });
  p.on('pageerror', e=>errs.push('PAGEERROR: '+String(e).slice(0,160)));
  let bad=0;
  for (const [route,name,markers] of routes) {
    errs.length=0;
    await p.goto(BASE+route,{waitUntil:'networkidle',timeout:45000}).catch(()=>{});
    await p.waitForTimeout(2500);
    const ids = await p.evaluate(()=>Array.from(document.querySelectorAll('[data-testid]')).map(e=>e.getAttribute('data-testid')));
    const found = markers.filter(m=>ids.some(i=>i && i.startsWith(m)));
    const body = await p.evaluate(()=>document.body.innerText);
    const crashed = /Something went wrong|Uncaught|is not a function|Cannot read prop/i.test(body);
    const ok = found.length>0 && !crashed && errs.length===0;
    if(!ok) bad++;
    console.log(`${ok?'OK  ':'BAD '} ${route.padEnd(34)} ${name.padEnd(20)} markers=[${found.join(',')}] consoleErr=${errs.length} crashed=${crashed}`);
    if(errs.length) console.log('      errors:', errs.slice(0,2).join(' | '));
  }
  await b.close();
  console.log(`\n${routes.length-bad}/${routes.length} coach screens OK`);
  process.exit(bad?1:0);
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
