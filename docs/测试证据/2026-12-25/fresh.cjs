const {chromium}=require('playwright')
const assert=require('node:assert/strict'),path=require('path')
const base=process.env.EATTODAY_TEST_URL,out=process.env.EATTODAY_TEST_OUTPUT
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 const errors=[]
 try{
 for(const width of [390,1440]){
  const height=width===390?844:900
  const p=await browser.newPage({hasTouch:true,viewport:{width,height},reducedMotion:'reduce'})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('response',r=>{if(r.status()>=500)errors.push(r.url())})
  p.setDefaultTimeout(5500)
  const click=s=>p.locator(s).first().click(),fill=(id,t)=>p.fill('#'+id,t),nav=id=>click('nav [data-page='+id+']')
  async function check(name,save=true){
   await p.waitForTimeout(150)
   const bad=await p.evaluate(()=>{
    const els=[document.documentElement,...document.querySelectorAll('dialog[open],#personal .summary,#personal .cmd,.ribbon,#board,.setup,.accountList,.room-layout,.spreadHealth, .app-header, .main-nav')]
    return els.filter(x=>x.clientWidth&&x.scrollWidth>x.clientWidth+2).map(x=>[x.className,x.id,x.scrollWidth-x.clientWidth])
   })
   if(bad.length)errors.push([name,width,await p.evaluate(()=>innerWidth),bad])
   if(!save)return
   await p.waitForSelector('#toast',{state:'hidden'})
   await p.evaluate(()=>scrollTo(0,0))
   const f=path.join(out,width+'-'+name)
   await p.screenshot({path:f+'.png'})
   if(!await p.locator('dialog[open]').count()){
    const css=await p.addStyleTag({content:'@media(max-width:767px){body[data-page] .main-nav{position:absolute;top:'+(await p.evaluate(()=>document.documentElement.scrollHeight-68))+'px;bottom:auto}}'})
    await p.screenshot({path:f+'-full.png',fullPage:true});await css.evaluate(x=>x.remove())
   }
  }
  await p.goto(base);await p.waitForSelector('#quickMenu button')
  const ids=await p.evaluate(()=>Array.from(document.querySelectorAll('[id]'),x=>x.id));assert.equal(ids.length,new Set(ids).size)
  await check('guest')
  await nav('health');await p.waitForSelector('#healthGuest');await nav('personal')
  await click('#account');await click('#register')
  const testPassword=require('node:crypto').randomUUID();await fill('name','验收'+width+Date.now().toString().slice(-6));await fill('nickname','小林')
  await fill('pass',testPassword);await fill('confirmPass',testPassword)
  await click('#finishRegister');await fill('question','临时测试');await fill('answer',testPassword)
  await click('#finishRegister');await p.waitForSelector('#today .todayMore')
  await click('#openRecord');await fill('meal','米饭');await fill('grams','150');await click('#record')
  await p.waitForSelector('#today:has-text("已记录")')
  await p.mouse.move(1,1);await check('home')
  await click('#combo');await click('#generate');await p.waitForSelector('#sets .personal-plan');await check('combo');await p.keyboard.press('Escape')
  await click('#openRecord');await click('.tab[data-tab=ocr]');await fill('manual','保留这行')
  await p.setInputFiles('#photo',{name:'over.png',mimeType:'image/png',buffer:Buffer.alloc(5000001)})
  await p.waitForSelector('#low:has-text("超过")');assert.equal(await p.inputValue('#manual'),'保留这行');await check('ocr');await p.keyboard.press('Escape')
  await click('#all');await p.waitForSelector('#menuList article');await check('menu');await p.keyboard.press('Escape')
  await click('#suggest');await p.waitForSelector('#recList .choice');await check('recommend')
  await p.selectOption('#flavour','清淡');await p.selectOption('#amount','25');await click('#findDish')
  await p.waitForSelector('#recList .choice');await click('#details');assert.equal(await p.inputValue('#budget'),'25')
  await p.keyboard.press('Escape');await click('#backHome')
  await click('#today button');await p.waitForSelector('#analysis .macro-table');await check('health')
  await p.evaluate(async()=>{
    for(const name of ['紫菜蛋汤','冬瓜排骨汤','香菇青菜','宫保鸡丁','米饭']){
     const dish=catalog.find(d=>d.name===name);await api('favorites?dish_id='+dish.id,{},'POST')
    }
    await health(1)
  })
  await click('#stars summary:has-text("汤羹")')
  await p.locator('#stars').screenshot({path:path.join(out,width+'-stars.png')})
  await p.fill('#stars input','紫菜');assert.equal(await p.locator('#stars article').count(),1)
  await p.fill('#stars input','');await click('#stars details[open] .dish-actions button:has-text("取消收藏")')
  await p.waitForFunction(()=>document.querySelectorAll('#stars details[open] article').length===1)
  if(width===1440){
   await p.evaluate(async()=>{
    for(const [name,portion] of [['冬瓜排骨汤',200],['香菇青菜',50]]){
     const d=catalog.find(x=>x.name===name);
     await api('records',{dish_id:d.id,dish_name:name,category:d.category,portion,record_date:today()})
    }
    await health(1)
   })
   await p.locator('#records').screenshot({path:path.join(out,'1440-records.png')})
   const shares=await p.locator('#records progress').evaluateAll(els=>els.map(e=>e.value))
   assert.equal(shares.length,3);assert(Math.abs(shares.reduce((a,b)=>a+b,0)-1)<0.001)
   console.log('shares',shares)
   await click('#weekly');await p.waitForSelector('#records .record-day');assert.equal(await p.locator('#records .record-day').count(),1)
   await click('#daily');await p.waitForSelector('#records .record-day',{state:'detached'})
  }
  await click('.goalbox summary');await p.selectOption('#healthMode','custom');await fill('healthTarget','1950');await click('#saveHealthTarget')
  await p.waitForSelector('#summary:has-text("1950")')
  await nav('me');await p.waitForSelector('#openAccountDlg');await check('me')
  for(const [btn,dlg] of [['openProfileDlg','profileDlg'],['openBodyDlg','bodyDlg'],['openRoomStatsDlg','roomStatsDlg'],['myPreferences','prefDlg'],['openAccountDlg','accountDlg']]){
   await click('#'+btn);await p.waitForSelector('#'+dlg+'[open]');await check(dlg,false);await p.keyboard.press('Escape')
  }
  
  await p.waitForSelector('#tourOverlay',{state:'hidden'})
  await nav('group');await p.waitForSelector('#guide');await check('lobby')
 const active=p.locator('#myRooms article:has(#returnRoom)')
 const other=p.getByRole('button',{name:'进入房间',exact:true})
 for(const name of ['周末聚餐','午饭小组']){
  await fill('roomName',name);await click('#create');await p.waitForSelector('#sync:has-text("已同步")')
  await click('#switchRoom');await p.waitForSelector('#myRooms article:has(#returnRoom):has-text("'+name+'")')
  assert.equal(await active.count(),1)
  assert.equal(await p.locator('#meet button').count(),0)
  await p.fill('#code','');await check(name==='周末聚餐'?'one':'two')
 }
 assert.equal(await other.count(),1)
 await other.tap();await p.waitForSelector('#activeRoomName:has-text("周末聚餐")')
 await click('#switchRoom');await p.waitForSelector('#myRooms article:has(#returnRoom):has-text("周末聚餐")')
 for(const w of [320,360,375,390,430,767,768,1024,1440]){
  await p.setViewportSize({width:w,height:844});await check('width',false)
  const ok=await p.evaluate(()=>{
   const h=document.querySelector('#meet h1')
   return h.offsetHeight<=parseFloat(getComputedStyle(h).lineHeight)+1
  })
  assert(ok)
 }
 await p.tap('#returnRoom');await p.waitForSelector('#activeRoomName:visible:has-text("周末聚餐")')
 await p.close();console.log('two rooms OK',width)
 }
 console.log(errors);assert.equal(errors.length,0)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
