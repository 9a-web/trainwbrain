const H = require('./lib_harness.js');
(async()=>{
  // A: header for a client with a real name
  let o = await H.open('/coach/985576204641');
  console.log('HEADER for Виталий:', await o.page.evaluate(()=>document.querySelector('.coach-title')?.textContent));
  await o.browser.close();

  // B: tabbar overlap at each scroll step for the client card page
  o = await H.open('/coach/960755869909'.replace('869909','865909'));
  const res = await o.page.evaluate(()=>{
    const tab=document.querySelector('.twb-tabbar'); const tb=tab.getBoundingClientRect();
    const page=document.querySelector('.coach-page');
    const out={tabTop:Math.round(tb.top), padBottom:getComputedStyle(page).paddingBottom, offenders:[]};
    document.querySelectorAll('.coach-page button, .coach-page .coach-block, .coach-page .cl-live-entry').forEach(el=>{
      const b=el.getBoundingClientRect();
      if(b.bottom>tb.top+2 && b.top<tb.bottom-2){ out.offenders.push({cls:String(el.className).slice(0,40),text:(el.innerText||'').replace(/\n/g,' ').slice(0,40),top:Math.round(b.top),bottom:Math.round(b.bottom)}); }
    });
    out.scrollH=document.documentElement.scrollHeight; out.clientH=document.documentElement.clientHeight;
    return out;
  });
  console.log('TABBAR OVERLAP @top:', JSON.stringify(res,null,1));
  // scroll to very bottom, check again
  await o.page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await o.page.waitForTimeout(700);
  const res2 = await o.page.evaluate(()=>{
    const tab=document.querySelector('.twb-tabbar'); const tb=tab.getBoundingClientRect();
    const offenders=[];
    document.querySelectorAll('.coach-page button, .coach-page .coach-block, .coach-page .cl-live-entry').forEach(el=>{
      const b=el.getBoundingClientRect();
      if(b.bottom>tb.top+2 && b.top<tb.bottom-2) offenders.push({text:(el.innerText||'').replace(/\n/g,' ').slice(0,40),top:Math.round(b.top),bottom:Math.round(b.bottom)});
    });
    return {tabTop:Math.round(tb.top),offenders,scrollY};
  });
  console.log('TABBAR OVERLAP @bottom:', JSON.stringify(res2,null,1));
  await o.page.screenshot({path:H.SHOTS+'/05-client-card-verybottom.png'});
  await o.browser.close();
})().catch(e=>{console.error('FATAL',e);process.exit(1)});
