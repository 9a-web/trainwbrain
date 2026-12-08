const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN, AID=process.env.AID, BASE='https://trainwbrain.ru';
(async()=>{
  const b=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
  const c=await b.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await c.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  const p=await c.newPage();
  await p.goto(`${BASE}/coach/diary?athlete=${AID}`,{waitUntil:'networkidle',timeout:45000});
  await p.waitForTimeout(4000);
  const ids=await p.evaluate(()=>Array.from(document.querySelectorAll('[data-testid]')).map(e=>e.getAttribute('data-testid')));
  console.log('TESTIDS:', JSON.stringify(ids));
  console.log('BODY:', (await p.evaluate(()=>document.body.innerText)).replace(/\n+/g,' | ').slice(0,900));
  console.log('URL:', p.url());
  await b.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
