const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const errors=[];
 async function create(i){
  const p=await browser.newPage({viewport:{width:390,height:844}});
  p.setDefaultTimeout(6500);
  p.on('pageerror',err=>errors.push(err.message));
  await p.goto('http://127.0.0.1:18765/');
  await p.click('#account');await p.fill('#name','同学'+i+Date.now().toString().slice(-6));await p.fill('#pass','demoonly');await p.click('#register');
  await p.waitForSelector('#account:has-text("退出")');return p
 }
 const a=await create(1),b=await create(2);
 await a.fill('#avoid','花生');await a.fill('#taste','偏辣');await a.click('#save');await a.waitForSelector('#toast:has-text("保存")');await a.click('#suggest');await a.waitForSelector('#title:has-text("推荐")');
 await a.waitForSelector('#toast',{state:'hidden'});await a.locator('#title').evaluate(x=>x.scrollIntoView());
 await a.screenshot({path:'docs/personal.png'});
 await a.click('#list article:first-child button:last-child');await a.fill('#grams','150');await a.click('#record');await a.waitForSelector('#records article');await a.screenshot({path:'docs/health.png'});
 for(const p of [a,b])await p.click('[data-page=group]');
 await a.click('#create');await a.waitForSelector('#sync:has-text("已同步")');await b.fill('#code',await a.inputValue('#code'));await b.click('#join');await b.waitForSelector('#sync:has-text("已同步")');
 await a.waitForSelector('#room article');await a.fill('#limit','50');await a.click('#submit');await b.waitForSelector('#info:has-text("100.00")');
 await a.click('text=发起投票');await b.waitForSelector('text=投给这套');await b.locator('text=投给这套').first().click();await a.waitForSelector('text=1 票');await a.screenshot({path:'docs/room.png'});await a.click('text=结束投票');await a.click('text=确认并保存');await b.waitForSelector('text=已保存清单');
 if(errors.length)throw Error(errors.join(','));
 console.log('PASS Edge x2: signup, preferences, recommendation, record, join, cap, vote, save')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
