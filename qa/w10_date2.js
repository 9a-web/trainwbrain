const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN,BASE='https://trainwbrain.ru';
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
 for (const url of ['/coach/diary?athlete=960755865909','/coach/diary?athlete=985576204641','/coach/diary']) {
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await ctx.newPage();
  await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
  await page.goto(BASE+url,{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(5000);
  const s=await page.evaluate(()=>{
    const m=document.body.innerText.match(/План\n([^\n]+)/);
    const sel=document.querySelector('.day-card-selected');
    return {label:m?m[1]:null, selectedDay: sel?sel.innerText.replace(/\n/g,' '):null};
  });
  console.log(url,'=>',JSON.stringify(s));
  await ctx.close();
 }
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
