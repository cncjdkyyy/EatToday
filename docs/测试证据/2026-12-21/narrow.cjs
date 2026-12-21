const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:320,height:640}});
 p.setDefaultTimeout(5500);
 await p.goto(process.env.EATTODAY_TEST_URL);
 async function check(id){
 const box=p.locator('#'+id);
 await box.waitFor();
 const overflow=await box.evaluate(el=>el.scrollWidth-el.clientWidth);
 console.log(id,overflow);assert.ok(overflow<3)
 }
 await p.click('#account');await p.click('#register');await check('auth');
 await p.fill('#name','foodtester');await p.fill('#nickname','小禾');await p.fill('#pass','onlytest');await p.fill('#confirmPass','onlytest');await p.click('#finishRegister');
 await p.waitForSelector('#account:has-text("小禾")');
 await p.click('#suggest');await check('prefDlg');await p.fill('#avoid','牛乳,花生');await p.click('#save');await p.waitForSelector('#toast:has-text("已保存")');await p.click('#prefDlg [data-close]');
 await p.click('#combo');await p.click('#generate');await p.locator('.swap').first().click();await check('comboDlg');await p.click('#comboDlg [data-close]');
 await p.click('#openRecord');await p.click('[data-tab=ocr]');
 await p.selectOption('#kind','ingredients');await p.fill('#manual','配料：落花生、牛乳');await p.click('#check');
 await p.waitForSelector('#resultAdvice:has-text("牛乳 → 牛奶")');await check('resultDlg');await p.click('#resultDlg [data-close]');
 await p.selectOption('#kind','menu');await p.fill('#manual','自制蛋饼 19');await p.click('#check');await p.click('text=手动补录');assert.equal(await p.inputValue('#meal'),'自制蛋饼');await check('recordDlg');console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
