const {chromium}=require('playwright')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const path=require('node:path')
const base=process.env.EATTODAY_TEST_URL,out=process.env.EATTODAY_TEST_OUTPUT
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try {
  async function member(name){
   const p=await browser.newPage({viewport:{width:1440,height:1050},reducedMotion:'reduce'})
   p.setDefaultTimeout(11000)
   await p.goto(base)
   await p.click('#account');await p.click('#register')
   const pass=randomUUID()
   for(const [id,s] of Object.entries({name:randomUUID().slice(0,12),nickname:name,pass,confirmPass:pass,}))await p.fill('#'+id,s)
   await p.click('#finishRegister');await p.fill('#question','临时测试');await p.fill('#answer',randomUUID());await p.click('#finishRegister');await p.waitForSelector('#today .todayMore')
   await p.click('nav [data-page=group]');await p.waitForSelector('#guide')
   return p
  }
  const a=await member('小林'),b=await member('小周')
  const synced=p=>p.waitForFunction(()=>room && !roomBusy && roomOnline)
  const button=name=>a.getByRole('button',{name,exact:true}).click()
  async function capture(name){
   await synced(a);await a.waitForSelector('#toast',{state:'hidden'})
   await a.mouse.move(1,1);await a.evaluate(()=>scrollTo(0,0))
   assert(await a.evaluate(()=>!document.querySelector('.room-main').innerText.includes(room.invite_code)))
   await a.locator('.room-main').screenshot({path:path.join(out,'1440-'+name+'.png')})
   console.log('captured',name)
  }
  await a.fill('#roomName','周末聚餐');await a.click('#create');await synced(a)
  await b.fill('#code',await a.evaluate(()=>room.invite_code));await b.click('#join');await synced(b)
  await a.waitForFunction(()=>Object.keys(room.members).length===2)
  assert.equal(await a.evaluate(()=>room.candidates.length),312)
  await a.click('[data-quick-decision]');await a.waitForSelector('#quickRoomDlg[open]')
  await a.locator('#quickRoomDlg').screenshot({path:path.join(out,'1440-quick.png')})
  await a.click('#quickRoomDlg [data-close]');assert.equal(await a.evaluate(()=>room.history.length),0)
  for(const [p,taste] of [[a,'清淡'],[b,'偏辣']]){
   await p.fill('#rtaste',taste)
   await p.click('#submit');await p.waitForFunction(()=>!roomBusy&&room.members[user.id].submitted)
  }
  await a.waitForFunction(()=>Object.values(room.members).every(m=>m.submitted))
  await button('确定并生成方案')
  if(await a.locator('#decision[open]').count())await a.click('#decisionOK')
  await b.waitForFunction(()=>room.phase==='投票中')
  for(const [p,n] of [[b,1],[b,2],[a,2]]){
   await p.locator('[data-vote-plan="'+n+'"]').click()
   await p.waitForFunction(n=>!roomBusy&&room.votes[user.id]===n,n)
  }
  await a.waitForFunction(()=>Object.values(room.votes).filter(v=>v===2).length===2)
  await capture('voting')
  await button('结束投票');await b.waitForFunction(()=>room.phase==='已确认')
  assert.equal(await b.getByRole('button',{name:'确认并保存',exact:true}).count(),0)
  await button('确认并保存');await b.waitForFunction(()=>room.phase==='已保存')
  await a.waitForSelector('#historySection');await a.locator('#historySection').screenshot({path:path.join(out,'1440-saved.png')})
  assert.deepEqual(await a.evaluate(()=>room.history),await b.evaluate(()=>room.history))
  console.log('PASS: two sessions, quick cancel, changed vote, two votes for plan 2, owner saved, matching history')
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
