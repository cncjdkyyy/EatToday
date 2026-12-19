'use strict';
const $=id=>document.getElementById(id),val=id=>$(id).value.trim(),num=id=>Number(val(id)),tags=id=>val(id).split(/[,，、]/).map(s=>s.trim()).filter(Boolean);
let roomFormRoom;
let user=JSON.parse(sessionStorage.getItem('user')||'null'),catalog=[],stars=[],room,ws,editId,ocrId,timer,receipt;
const price=x=>'￥'+(x/100).toFixed(2);
function note(msg){$('toast').hidden=false;$('toast').textContent=msg;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,3500)}
function run(fn){return async e=>{const btn=e?.currentTarget;if(btn)btn.disabled=true;try{await fn()}catch(err){note(err.message);$('authMsg').textContent=err.message}finally{if(btn)btn.disabled=false}}}
function click(id,fn){$(id).onclick=run(fn)}
function el(parent,tag,text){const x=document.createElement(tag);if(text!=null)x.textContent=text;parent.append(x);return x}
function button(parent,label,fn){el(parent,'button',label).onclick=run(fn)}
function reset(id){$(id).replaceChildren();return $(id)}
async function api(path,body,method,extra={}){
 const headers={...extra};if(user)headers.Authorization='Bearer '+user.token;
 if(body && !(body instanceof FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body)}
 const res=await fetch('/api/v1/'+path,{method:method||(body?'POST':'GET'),body,headers,signal:AbortSignal.timeout(20000)});
 const json=await res.json();
 if(res.status===401&&!$('auth').open)$('auth').showModal();
 if(!res.ok)throw Error(json.message||'请求失败，请重试');return json.data
}
function page(id){
 document.querySelectorAll('section').forEach(s=>s.hidden=s.id!==id);
 document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));
 window.scrollTo(0,0);if(id==='health'&&user)run(health)()
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>page(b.dataset.page));
window.openTab=page;
click('account',()=>{if(user){sessionStorage.clear();location.reload()}else $('auth').showModal()});
click('close',()=>$('auth').close());
for(const op of ['login','register'])click(op,async()=>{
 user=await api('auth/'+op,{username:val('name'),password:$('pass').value});sessionStorage.setItem('user',JSON.stringify(user));$('pass').value='';$('auth').close();await load()
});
function preference(){return {taste:tags('taste'),cuisine:tags('cuisine'),goal:tags('goal'),budget:num('budget'),minimum:num('minimum'),target:num('target')||null}}
function choice(){return {...preference(),avoid:tags('avoid')}}
click('save',async()=>{
 let old=await api('users/me/restrictions'),next=tags('avoid');
 await api('users/me/preferences',preference(),'PUT');
 for(const x of new Set([...old,...next]))if(old.includes(x)!==next.includes(x))await api('users/me/restrictions?ingredient='+encodeURIComponent(x),{},next.includes(x)?'POST':'DELETE');
 note('偏好已保存')
});
function dishCard(root,d){
 const a=el(root,'article');el(a,'b',d.name+'　'+price(d.price));el(a,'small',[d.category,d.cuisine,d.taste].join(' · '));el(a,'p',d.ingredients.join('、')||'食材不完整，请线下核对');
 if(d.reason)el(a,'p',d.reason);
 const saved=stars.some(x=>x.id===d.id);
 button(a,saved?'取消收藏':'收藏',async()=>{stars=await api('favorites?dish_id='+d.id,{},saved?'DELETE':'POST');a.remove();dishCard(root,d);await health()});
 button(a,'记录一餐',()=>{editId=null;$('meal').value=d.name;$('category').value=d.category;$('editTitle').textContent='记录一餐';page('health');$('grams').focus()});
 if(room)button(a,'申请加入聚餐',()=>act('add-requests',{dish_id:d.id}))
}
function list(items,title){$('title').textContent=title;const root=reset('list');items.forEach(d=>dishCard(root,d));if(!items.length)el(root,'p','没有符合条件的菜品，请检查预算和忌口')}
click('search',async()=>list(await api('dishes?q='+encodeURIComponent(val('query'))+'&max_price='+(num('cap')||99999)),'搜索结果'));
click('suggest',async()=>list((await api('recommendations',choice())).items,'为你推荐'));
click('shuffle',async()=>list([await api('recommendations/random',choice())],'就吃这道'));
function planspec(){return {...choice(),budget:num('total'),people:num('people'),count:num('count')}}
function combo(parent,p){
 let a=el(parent,'article');el(a,'b','方案 '+p.id+'　'+price(p.total));el(a,'p',p.items.map(d=>d.name).join('、'));el(a,'small',p.categories.join(' · ')+'　余额 '+price(p.balance));
 if(p.review.length)el(a,'p','需线下核对：'+p.review.join('、'));return a
}
function showSets(plans,spec){
 const root=reset('sets');
 plans.forEach((p,i)=>{
  const a=combo(root,p);
  const old=el(a,'select'),next=el(a,'select');
  for(const d of p.items)old.add(new Option(d.name,d.id));
  for(const d of catalog)if(!p.items.some(x=>x.id===d.id))next.add(new Option(d.name+' '+price(d.price),d.id));
  button(a,'替换菜品',async()=>{plans[i]={...await api('meal-plans/replace',{...spec,ids:p.items.map(x=>x.id),old:+old.value,new:+next.value}),id:p.id};showSets(plans,spec)})
 })
}
click('generate',async()=>{let spec=planspec(),r=await api('meal-plans',spec);showSets(r.plans,spec);if(r.message)note(r.message);if(r.truncated)el($('sets'),'small','已限制搜索范围，展示当前最佳结果')});
$('photo').onchange=run(async()=>{
 const f=$('photo').files[0];if(!f)return;
 $('preview').src=URL.createObjectURL(f);$('preview').hidden=false;ocrId=null;
 const body=new FormData();body.append('file',f);note('正在读取图片…');
 let r=await api('ocr/'+val('kind'),body);ocrId=r.id;$('manual').value=r.lines.map(x=>x.text).join('\n');$('low').textContent=r.lines.filter(x=>x.review).map(x=>'请核对 '+x.text).join(' ');note(r.message)
});
click('check',async()=>{let r=await api('ocr/results/confirm',{id:ocrId,text:val('manual')});$('low').textContent=(r.conflicts.length?'命中忌口 '+r.conflicts.join('、'):r.warning)+' '+r.prices.map(x=>x.join(' ￥')).join(' ');list(r.items,'匹配结果')});
function settings(){return {budget:num('cost'),max_members:num('size'),count:num('num')}}
click('create',async()=>enter(await api('rooms',{...settings(),name:val('roomName')})));
click('join',async()=>enter(await api('rooms/join',{invite_code:val('code')})));
click('change',()=>act('',settings(),'PATCH'));
click('submit',()=>act('conditions',{taste:tags('rtaste'),avoid:tags('ravoid'),per_person_budget:val('limit')?num('limit'):null},'PUT'));
async function act(op,data={},method='POST'){
 if(!room)throw Error('请先加入房间');
 if(ws?.readyState!==1)throw Error('房间离线，请等待重连');
 const r=room;
 try{render(await api('rooms/'+r.id+(op?'/'+op:''),{snapshot_version:r.snapshot_version,plan_version:r.plan_version,round_id:r.round_id,...data},method))}
 catch(e){await refresh();throw e}
}
async function refresh(){
 let r=await api('rooms/'+room.id+'/snapshot');render(r);if(ws?.readyState===1)$('sync').textContent='已同步'
}
function enter(r){
 room=r;sessionStorage.setItem('room',r.id);$('code').value=r.invite_code;$('cost').value=r.budget/100;$('num').value=r.count;$('size').value=r.max_members;
 render(r);connect()
}
function connect(){
 if(ws){ws.onclose=null;ws.close()}
 $('sync').textContent='同步中';
 const socket=ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/api/v1/ws/rooms/'+room.id);
 socket.onopen=()=>socket.send(user.token);
 socket.onmessage=()=>{if(ws===socket)run(refresh)()};
 socket.onclose=()=>{if(ws!==socket)return;$('sync').textContent='离线 · 正在重连';setTimeout(()=>{if(ws===socket)connect()},1500)}
}
function render(r){
 if(r.id!==room.id||r.snapshot_version<room.snapshot_version)return;
 const previous=room,force=roomFormRoom!==r.id;
 room=r;
 const mine=r.members[user.id],old=previous?.members[user.id];
 for(const [id,value,before] of [
  ['cost',r.budget/100,previous?.budget/100],['num',r.count,previous?.count],['size',r.max_members,previous?.max_members],
  ['rtaste',(mine.taste||[]).join(','),(old?.taste||[]).join(',')],
  ['ravoid',(mine.avoid||[]).join(','),(old?.avoid||[]).join(',')],
  ['limit',mine.cap==null?'':mine.cap/100,old?.cap==null?'':old.cap/100]
 ])if(force||value!==before)$(id).value=value;
 roomFormRoom=r.id;
 const owner=r.owner_id===user.id,root=reset('room'),info=reset('info');
 el(info,'h2',r.name+' · '+r.invite_code);el(info,'p',r.phase+'　版本 '+r.plan_version+'　实际上限 '+price(r.limit));el(info,'p',Object.values(r.members).map(x=>x.name+(x.online?' 在线':' 离线')+(x.submitted?' ✓':'')).join('　'));
 button(info,'刷新',refresh);
 if(owner){button(info,'重新生成',()=>act('plans/generate'));if(r.phase==='反馈中')button(info,'发起投票',()=>act('vote-rounds'));if(r.phase==='投票中')button(info,'结束投票',()=>act('vote-rounds/'+r.round_id+'/close'))}
 if(r.message)el(root,'p',r.message);
 for(const req of r.requests){
  const a=el(root,'article');el(a,'p','加菜申请 · '+catalog.find(x=>x.id===req.dish_id)?.name+' '+req.status+' '+(req.reason||''));
  if(owner&&req.status==='待处理'){button(a,'批准',()=>act('add-requests/'+req.id,{type:'approve'},'PUT'));button(a,'拒绝',()=>act('add-requests/'+req.id,{type:'reject',reason:'本轮不添加'},'PUT'))}
 }
 for(const p of r.plans){
  const a=combo(root,p);
  if(r.phase==='反馈中')for(const d of p.items){
   const line=el(a,'div',d.name+' ');
   for(const type of ['like','oppose']){
    const n=Object.entries(r.feedback).filter(([key,v])=>key.endsWith(':'+d.id)&&v===type).length;
    button(line,(type==='like'?'赞 ':'反对 ')+n,()=>act('feedback',{dish_id:d.id,type},'PUT'))
   }
  }
  if(r.phase==='投票中')button(a,'投给这套',()=>act('votes/me',{plan_id:p.id},'PUT'));
  if(owner&&r.winners.includes(p.id)&&r.phase==='已确认')button(a,'确认并保存',()=>act('confirm',{plan_id:p.id}));
  el(a,'small',Object.values(r.votes).filter(x=>x===p.id).length+' 票')
 }
 if(r.history.length)el(root,'h2','已保存清单');for(const p of r.history.slice().reverse())combo(root,p)
}
async function health(days=1){
 const day=val('day'),s=await api('records/summary?day='+day+'&days='+days);
 $('summary').textContent=(days===1?'当天':'近七日')+' · '+s.count+' 条 '+Object.entries(s.categories).map(x=>x.join(' × ')).join('　')+(s.estimated_kcal==null?'':' 估算 '+s.estimated_kcal+' kcal '+s.sources.join('、')+(s.target?' / 目标 '+s.target:''));
 const rows=await api('records?day='+day),root=reset('records');
 for(const r of rows){
  const a=el(root,'article');el(a,'b',r.dish_name+' '+r.portion+' 克');el(a,'small',r.category);
  button(a,'修改',()=>{editId=r.id;$('meal').value=r.dish_name;$('grams').value=r.portion;$('category').value=r.category;$('editTitle').textContent='修改记录';$('grams').focus()});
  button(a,'删除',async()=>{await api('records/'+r.id,null,'DELETE');await health()})
 }
 stars=await api('favorites');const box=reset('stars');stars.forEach(d=>dishCard(box,d))
}
click('daily',()=>health());click('weekly',()=>health(7));$('day').onchange=run(()=>health());
click('record',async()=>{
 const body={dish_name:val('meal'),dish_id:catalog.find(x=>x.name===val('meal'))?.id,record_date:val('day'),portion:num('grams'),category:val('category')};
 if(receipt?.body!==JSON.stringify(body))receipt={body:JSON.stringify(body),key:Date.now()+'-'+Math.random()};
 await api('records'+(editId?'/'+editId:''),body,editId?'PUT':'POST',{'Idempotency-Key':receipt.key});
 receipt=editId=null;$('meal').value=$('grams').value=$('category').value='';$('editTitle').textContent='记录一餐';await health()
});
async function load(){
 catalog=await api('dishes');reset('catalog');for(const d of catalog)el($('catalog'),'option').value=d.name;
 if(user){
 $('account').textContent=user.username+' · 退出';const p=await api('users/me/preferences');
 for(const id of Object.keys(p))$(id).value=p[id]??'';
 await health()
 }
 list(catalog,'浏览菜品');
 if(user&&sessionStorage.room)enter(await api('rooms/'+sessionStorage.room+'/snapshot'))
}
$('day').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
run(load)()
