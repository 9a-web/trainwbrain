const { chromium } = require('/tmp/qa/node_modules/playwright-core');
const TOKEN=process.env.QA_TOKEN,BASE='https://trainwbrain.ru',SHOTS='/opt/trainwbrain/qa/shots';
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP trainwbrain.ru 127.0.0.1']});
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const page=await ctx.newPage();
 await ctx.addInitScript(([t])=>{try{localStorage.setItem('twb_token',t)}catch(e){}},[TOKEN]);
 // poll the "План <date>" label + selected card during boot
 await page.goto(BASE+'/coach/diary?athlete=960755865909',{waitUntil:'domcontentloaded',timeout:45000});
 const seen=[];
 for (let i=0;i<40;i++){
   const s = await page.evaluate(()=>{
     const t=document.body.innerText;
     const m=t.match(/План\n([^\n]+)/);
     const sel=document.querySelector('.day-card-selected .day-card-name');
     const selNum=document.querySelector('.day-card-selected .day-card-number');
     const today=new Date().toString().slice(0,15);
     return {label:m?m[1]:null, selDay:sel?sel.textContent+selNum.textContent:null, today,
       tz:Intl.DateTimeFormat().resolvedOptions().timeZone};
   }).catch(()=>null);
   if(s) seen.push({i,...s});
   await page.waitForTimeout(250);
 }
 const uniq=[]; let last=null;
 seen.forEach(s=>{const k=s.label+'|'+s.selDay; if(k!==last){uniq.push(s);last=k;}});
 console.log(JSON.stringify(uniq,null,1));
 console.log('TODAY:', JSON.stringify(seen[seen.length-1]));
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
