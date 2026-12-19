const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const errors=[];
 async function create(i){
  const p=await browser.newPage({viewport:{width:390,height:844}});
  p.setDefaultTimeout(9000);
  p.on('pageerror',err=>errors.push(err.message));
  await p.goto(process.env.EATTODAY_TEST_URL||'http://127.0.0.1:18765/');
  await p.click('#account');await p.fill('#name','同学'+i+Date.now().toString().slice(-6));await p.fill('#pass','demoonly');await p.click('#register');
  await p.waitForSelector('#account:has-text("退出")');return p
 }
 const a=await create(1),b=await create(2);
 // 首屏只有三个入口
 await a.waitForSelector('#suggest');await a.waitForSelector('#shuffle');await a.waitForSelector('#openRecord');
 // 为我推荐：偏好弹窗 -> 结果弹窗 -> 填写份量 -> 记入当天
 await a.click('#suggest');await a.waitForSelector('#prefDlg[open]');
 await a.fill('#taste','偏辣');await a.fill('#avoid','花生');await a.click('#save');await a.waitForSelector('#toast:has-text("偏好已保存")');
 await a.click('#goSuggest');await a.waitForSelector('#resultDlg[open] #resultList article');
 if(await a.locator('#resultList').textContent().then(t=>t.includes('￥')))throw Error('菜品卡片不应显示价格');
 await a.screenshot({path:'docs/personal.png'});
 await a.click('#resultList article:first-child button.primary');await a.waitForSelector('#portionDlg[open]');
 await a.fill('#portion','150');await a.click('#confirmPortion');await a.waitForFunction(()=>!document.getElementById('portionDlg').open);
 await a.waitForSelector('#today:has-text("已记录")');
 await a.click('[data-page=health]');await a.waitForSelector('#records article');await a.waitForSelector('#analysis svg');await a.waitForSelector('#analysis .finding');
 await a.screenshot({path:'docs/health.png',fullPage:true});
 // 随机来一道：忌口弹窗 -> 转盘 -> 结果
 await a.click('[data-page=personal]');await a.click('#shuffle');await a.waitForSelector('#avoidDlg[open]');
 await a.fill('#shuffleAvoid','花生');await a.click('#goShuffle');await a.waitForSelector('#wheelDlg[open]');
 await a.waitForSelector('#wheel path');await a.click('#spin');await a.waitForSelector('#wheelResult article',{timeout:12000});
 await a.screenshot({path:'docs/wheel.png'});
 await a.click('#wheelDlg .dlg-head [data-close]');
 // 文字记录
 await a.click('#openRecord');await a.waitForSelector('#recordDlg[open]');await a.fill('#meal','米饭');await a.fill('#grams','200');await a.click('#record');
 await a.waitForFunction(()=>!document.getElementById('recordDlg').open);await a.waitForSelector('#toast:has-text("已记录")');
 // 拍照记录里的文字核对
 await a.click('#openRecord');await a.click('.tab[data-tab=ocr]');await a.fill('#manual','宫保鸡丁');await a.click('#check');
 await a.waitForSelector('#resultDlg[open] #resultList article');await a.click('#resultDlg .dlg-head [data-close]');await a.click('#recordDlg .dlg-head [data-close]');
 // 多人选餐
 for(const p of [a,b])await p.click('[data-page=group]');
 await a.click('#create');await a.waitForSelector('#sync:has-text("已同步")');await b.fill('#code',await a.inputValue('#code'));await b.click('#join');await b.waitForSelector('#sync:has-text("已同步")');
 await a.waitForSelector('#room article');await a.fill('#limit','50');await a.click('#submit');await b.waitForSelector('#roomFacts:has-text("100.00")');
 await a.getByRole('button',{name:'发起投票',exact:true}).click();await b.waitForSelector('text=投给这套');await b.locator('text=投给这套').first().click();await a.waitForSelector('text=1 票');await a.screenshot({path:'docs/room.png'});await a.getByRole('button',{name:'结束投票',exact:true}).click();await a.getByRole('button',{name:'确认并保存',exact:true}).click();await b.waitForSelector('text=已保存清单');
 if(errors.length)throw Error(errors.join(','));
 console.log('PASS Edge x2: signup, preferences dialog, recommendation dialog, portion, health charts, wheel, text/ocr record, join, cap, vote, save')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
