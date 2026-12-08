const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN,BASE='https://trainwbrain.ru',SHOTS='/opt/trainwbrain/qa/shots';
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const page=await ctx.newPage();
 await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
 await page.goto(BASE+'/coach',{waitUntil:'domcontentloaded',timeout:45000});
 await page.waitForTimeout(5000);
 const r=await page.evaluate(()=>{
  const out=[];
  document.querySelectorAll('body *').forEach(el=>{
   const cs=getComputedStyle(el);
   if(cs.position==='fixed' && el.getBoundingClientRect().height>10){
     const b=el.getBoundingClientRect();
     out.push({cls:el.className&&String(el.className).slice(0,80),t:Math.round(b.top),b:Math.round(b.bottom),h:Math.round(b.height),z:cs.zIndex,text:(el.innerText||'').slice(0,40)});
   }});
  return out;
 });
 console.log(JSON.stringify(r,null,1));
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
