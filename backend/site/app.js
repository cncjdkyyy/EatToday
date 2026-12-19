'use strict';
const $=id=>document.getElementById(id),val=id=>$(id).value.trim(),num=id=>Number(val(id)),tags=id=>val(id).split(/[,，、]/).map(s=>s.trim()).filter(Boolean);
let roomFormRoom;
let user=JSON.parse(sessionStorage.getItem('user')||'null'),catalog=[],stars=[],room,ws,editId,ocrId,timer,receipt,pendingDish,matchedDish,lastResults;
const wheel={items:[],pick:null,rot:0,busy:false,spun:false,avoid:[]};
const COLORS=['#f6c67a','#9fd3b4','#f2a39b','#a9c7ec','#e6d08b','#c9b3e0','#8fc9c9','#f3b7d3'];
const price=x=>'￥'+(x/100).toFixed(2);
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const newKey=()=>Date.now()+'-'+Math.random().toString(36).slice(2);
function note(msg){$('toast').hidden=false;$('toast').textContent=msg;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,3500)}
function showError(msg){
 const dlg=[...document.querySelectorAll('dialog[open]')].pop();
 if(dlg){let p=dlg.querySelector('.dlg-error');if(!p){p=el(dlg,'p','','dlg-error');dlg.appendChild(p);}p.textContent=msg;clearTimeout(p._t);p._t=setTimeout(()=>p.remove(),4000);}
 else note(msg);
}
function run(fn){return async e=>{const btn=e?.currentTarget;if(btn&&'disabled' in btn)btn.disabled=true;try{await fn(e)}catch(err){showError(err.message);$('authMsg').textContent=err.message}finally{if(btn&&'disabled' in btn)btn.disabled=false}}}
function click(id,fn){$(id).onclick=run(fn)}
function el(parent,tag,text,cls){const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;parent.append(x);return x}
function button(parent,label,fn,cls){const b=el(parent,'button',label,cls);b.onclick=run(fn);return b}
function reset(id){$(id).replaceChildren();return $(id)}
function closeDialogs(){document.querySelectorAll('dialog[open]').forEach(d=>{if(d.id!=='auth')d.close()})}
function requireLogin(){if(user)return true;$('authMsg').textContent='请先登录或注册';$('auth').showModal();return false}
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
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
window.openTab=page;

// ---------- 登录 / 注册 ----------
click('account',()=>{if(user){sessionStorage.clear();location.reload()}else $('auth').showModal()});
click('close',()=>$('auth').close());
for(const op of ['login','register'])click(op,async()=>{
 user=await api('auth/'+op,{username:val('name'),password:$('pass').value});sessionStorage.setItem('user',JSON.stringify(user));$('pass').value='';$('auth').close();await load()
});

// ---------- 偏好、忌口 ----------
function prefBody(){return {taste:tags('taste'),cuisine:tags('cuisine'),goal:tags('goal'),target:num('target')||null}}
async function syncRestrictions(next){
 const old=await api('users/me/restrictions');
 for(const x of new Set([...old,...next]))if(old.includes(x)!==next.includes(x))await api('users/me/restrictions?ingredient='+encodeURIComponent(x),{},next.includes(x)?'POST':'DELETE');
}
function fillPref(p){
 for(const id of ['taste','cuisine','goal'])$(id).value=(p[id]||[]).join(',');
 $('target').value=p.target??'';$('avoid').value=(p.avoid||[]).join(',');
}
click('suggest',async()=>{
 if(!requireLogin())return;
 fillPref(await api('users/me/preferences'));
 $('prefDlg').showModal()
});
click('save',async()=>{
 await api('users/me/preferences',prefBody(),'PUT');
 await syncRestrictions(tags('avoid'));
 note('偏好已保存')
});
click('goSuggest',async()=>{
 const r=await api('recommendations',{...prefBody(),avoid:tags('avoid'),no_budget:true});
 $('prefDlg').close();showResults('为你推荐',r.items,r.advice)
});

// ---------- 菜品卡片与结果弹层（不显示价格） ----------
function dishCard(root,d,opts={}){
 const a=el(root,'article');
 el(a,'b',d.name);
 el(a,'small',[d.category,d.cuisine,d.taste].filter(Boolean).join(' · '));
 el(a,'p',(d.ingredients&&d.ingredients.length)?d.ingredients.join('、'):'食材不完整，请线下核对');
 if(d.reason)el(a,'p',d.reason,'reason');
 if(d.tags&&d.tags.length){const t=el(a,'div','','tags');d.tags.forEach(x=>el(t,'span',x,'tag'))}
 const bar=el(a,'div');
 button(bar,'就选它了',()=>askPortion(d),'primary');
 const saved=stars.some(x=>x.id===d.id);
 button(bar,saved?'取消收藏':'收藏',async()=>{
  stars=await api('favorites?dish_id='+d.id,{},saved?'DELETE':'POST');note(saved?'已取消收藏':'已收藏');
  if(opts.redraw)opts.redraw();
 });
 if(room)button(bar,'聚餐加菜',()=>act('add-requests',{dish_id:d.id}));
 return a;
}
function showResults(title,items,advice=[]){
 lastResults={title,items:items||[],advice:advice||[]};renderResults();$('resultDlg').showModal()
}
function renderResults(){
 if(!lastResults)return;
 $('resultTitle').textContent=lastResults.title;
 const adv=reset('resultAdvice');lastResults.advice.forEach(t=>el(adv,'p',t));
 const root=reset('resultList');
 if(!lastResults.items.length)el(root,'p',lastResults.title==='为你推荐'?'没有符合条件的菜品，请调整口味或忌口。':'没有匹配到菜品，可在文字记录里直接填写菜名。');
 lastResults.items.forEach(d=>dishCard(root,d,{redraw:renderResults}));
}

// ---------- 选择份量并记入当天 ----------
function askPortion(d){
 pendingDish=d;$('portionDish').textContent=d.name+' · '+[d.category,d.taste].filter(Boolean).join(' · ');
 $('portion').value='';$('portionDlg').showModal();setTimeout(()=>$('portion').focus(),50)
}
click('confirmPortion',async()=>{
 const d=pendingDish;if(!d)return;
 const portion=num('portion');
 if(!(portion>0&&portion<=10000)){showError('请填写 1–10000 之间的份量（克）');return}
 await api('records',{record_date:today(),dish_id:d.id,dish_name:d.name,category:d.category||'未分类',portion},'POST',{'Idempotency-Key':newKey()});
 pendingDish=null;closeDialogs();note('已记录：'+d.name+' '+portion+' 克');
 if(user)await health()
});

// ---------- 随机来一道（忌口弹窗 + 转盘） ----------
click('shuffle',async()=>{
 if(!requireLogin())return;
 $('shuffleAvoid').value=(await api('users/me/restrictions')).join(',');
 $('avoidDlg').showModal()
});
click('saveAvoid',async()=>{await syncRestrictions(tags('shuffleAvoid'));note('忌口已保存')});
click('goShuffle',async()=>{
 wheel.avoid=tags('shuffleAvoid');$('avoidDlg').close();
 wheel.items=[];wheel.pick=null;wheel.rot=0;wheel.busy=false;wheel.spun=false;
 $('wheelTitle').textContent='今天随机吃…';$('wheel').style.transform='rotate(0deg)';
 $('spin').textContent='加载中…';$('spin').disabled=true;
 reset('wheelResult');reset('wheelAdvice');reset('wheel');
 $('wheelDlg').showModal();
 const r=await api('recommendations/random',{avoid:wheel.avoid,no_budget:true,slices:8});
 wheel.items=r.candidates;wheel.pick=r.pick;
 drawWheel(wheel.items);renderWheelAdvice(r.advice);
 $('spin').textContent='转一下';$('spin').disabled=false
});
function polar(ang,rad){const a=(ang-90)*Math.PI/180;return [100+rad*Math.cos(a),100+rad*Math.sin(a)]}
function drawWheel(items){
 const svg=$('wheel');const n=items.length||1;const seg=360/n;let html='';
 for(let i=0;i<items.length;i++){
  const a0=i*seg,a1=(i+1)*seg,[x0,y0]=polar(a0,95),[x1,y1]=polar(a1,95),large=seg>180?1:0;
  html+='<path d="M100 100 L'+x0.toFixed(1)+' '+y0.toFixed(1)+' A95 95 0 '+large+' 1 '+x1.toFixed(1)+' '+y1.toFixed(1)+' Z" fill="'+COLORS[i%COLORS.length]+'" stroke="#fff" stroke-width="1.5"/>';
  const [tx,ty]=polar((a0+a1)/2,60),mid=(a0+a1)/2,name=items[i].name,fs=name.length>5?7:8.5;
  html+='<text x="'+tx.toFixed(1)+'" y="'+ty.toFixed(1)+'" text-anchor="middle" dominant-baseline="middle" font-size="'+fs+'" font-weight="600" fill="#243b32" transform="rotate('+mid.toFixed(1)+' '+tx.toFixed(1)+' '+ty.toFixed(1)+')">'+name+'</text>';
 }
 svg.innerHTML=html;svg.style.transition='none';svg.style.transform='rotate(0deg)';void svg.getBoundingClientRect();svg.style.transition='';
}
function renderWheelAdvice(list){
 const adv=reset('wheelAdvice');(list||[]).forEach(t=>el(adv,'p',t));
}
function showWheelResult(d){
 const root=reset('wheelResult');dishCard(root,d,{redraw:()=>showWheelResult(wheel.pick)});
}
click('spin',async()=>{
 if(wheel.busy||!wheel.items.length||!wheel.pick)return;wheel.busy=true;$('spin').disabled=true;
 try{
  if(wheel.spun){
   $('spin').textContent='加载中…';
   const r=await api('recommendations/random',{avoid:wheel.avoid,no_budget:true,slices:8});
   wheel.items=r.candidates;wheel.pick=r.pick;wheel.rot=0;
   $('wheel').style.transform='rotate(0deg)';drawWheel(wheel.items);renderWheelAdvice(r.advice);
  }
  reset('wheelResult');
  await new Promise(res=>requestAnimationFrame(()=>requestAnimationFrame(res)));
  const n=wheel.items.length,seg=360/n;
  let idx=wheel.items.findIndex(d=>d.id===wheel.pick.id);if(idx<0)idx=0;
  const target=360-(idx*seg+seg/2),cur=((wheel.rot%360)+360)%360,delta=((target-cur)%360+360)%360;
  wheel.rot+=4*360+delta;$('wheel').style.transform='rotate('+wheel.rot+'deg)';
  setTimeout(()=>{wheel.busy=false;wheel.spun=true;$('spin').disabled=false;$('spin').textContent='再转一次';showWheelResult(wheel.pick)},3800);
 }catch(e){wheel.busy=false;$('spin').disabled=false;$('spin').textContent=wheel.spun?'再转一次':'转一下';throw e}
});

// ---------- 记录今天吃了什么（文字 / 拍照） ----------
function showTab(t){
 document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===t));
 $('tab-text').hidden=t!=='text';$('tab-ocr').hidden=t!=='ocr';
}
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
click('openRecord',async()=>{if(!requireLogin())return;openRecordDlg()});
function openRecordDlg(rec){
 editId=rec?rec.id:null;ocrId=null;matchedDish=null;
 $('editTitle').textContent=rec?'修改记录':'记录今天吃了什么';
 $('meal').value=rec?rec.dish_name:'';$('rcategory').value=rec?rec.category:'';$('grams').value=rec?rec.portion:'';
 $('rdate').value=rec?rec.record_date:today();
 $('cancelEdit').hidden=!rec;$('matchHint').textContent='';
 $('preview').hidden=true;$('manual').value='';$('low').textContent='';
 if(rec){const d=catalog.find(x=>x.id===rec.dish_id);if(d){matchedDish=d;$('matchHint').textContent='已匹配菜品库：'+d.category+'，按每 100 克估算营养。'}}
 showTab('text');$('recordDlg').showModal()
}
$('meal').oninput=()=>{
 matchedDish=catalog.find(x=>x.name===val('meal'))||null;
 if(matchedDish){$('rcategory').value=matchedDish.category;$('matchHint').textContent='已匹配菜品库：'+matchedDish.category+'，将按每 100 克估算营养。'}
 else $('matchHint').textContent='未匹配到菜品库：按自由文本记录，不估算营养。';
};
click('cancelEdit',()=>openRecordDlg());
click('record',async()=>{
 const name=val('meal'),portion=num('grams');
 if(!name){showError('请填写菜名');return}
 if(!(portion>0&&portion<=10000)){showError('请填写 1–10000 之间的份量（克）');return}
 const d=matchedDish||catalog.find(x=>x.name===name)||null;
 const body={dish_name:name,dish_id:d?d.id:null,category:val('rcategory')||(d?d.category:'未分类'),portion,record_date:val('rdate')||today()};
 if(editId||receipt?.body!==JSON.stringify(body))receipt={body:JSON.stringify(body),key:newKey()};
 await api('records'+(editId?'/'+editId:''),body,editId?'PUT':'POST',{'Idempotency-Key':receipt.key});
 receipt=null;editId=null;$('recordDlg').close();closeDialogs();
 note('已记录：'+name+' '+portion+' 克');
 await health()
});
$('photo').onchange=run(async()=>{
 const f=$('photo').files[0];if(!f)return;
 $('preview').src=URL.createObjectURL(f);$('preview').hidden=false;ocrId=null;
 const body=new FormData();body.append('file',f);$('low').textContent='正在读取图片…';
 const r=await api('ocr/'+val('kind'),body);ocrId=r.id;$('manual').value=r.lines.map(x=>x.text).join('\n');
 $('low').textContent=r.lines.length?r.lines.filter(x=>x.review).map(x=>'请核对 '+x.text).join(' '):r.message;
});
click('check',async()=>{
 const r=await api('ocr/results/confirm',{id:ocrId,text:val('manual')});
 $('low').textContent=r.conflicts.length?'命中忌口 '+r.conflicts.join('、'):r.warning;
 const advice=[];
 if(r.conflicts.length)advice.push('注意：识别文本命中忌口 '+r.conflicts.join('、'));
 advice.push(r.warning);
 showResults(r.items.length?'匹配到的菜品':'未匹配到菜品',r.items,advice)
});

// ---------- 健康管理 ----------
const CAT_NAMES=['荤菜','素菜','主食','汤羹','凉菜','甜品'];
const catColor=name=>{const i=CAT_NAMES.indexOf(name);return COLORS[(i<0?CAT_NAMES.length:i)%COLORS.length]};
function chartTrend(a){
 const t=a.trend||[],ref=a.reference.energy_kcal,max=Math.max(ref*1.15,...t.map(x=>x.energy_kcal||0),1);
 const L=34,R=8,T=14,B=24,W=340-L-R,H=130-T-B;
 const y=v=>T+H-v/max*H,slot=W/Math.max(t.length,1),bw=slot*.55;
 let s='<line x1="'+L+'" y1="'+(T+H)+'" x2="'+(L+W)+'" y2="'+(T+H)+'" stroke="#cfd9d2"/>';
 s+='<line x1="'+L+'" y1="'+y(ref).toFixed(1)+'" x2="'+(L+W)+'" y2="'+y(ref).toFixed(1)+'" stroke="#8a9c93" stroke-dasharray="4 3"/>';
 s+='<text x="'+(L+W)+'" y="'+(y(ref)-3).toFixed(1)+'" text-anchor="end" font-size="8" fill="#6d8579">参考 '+ref+' kcal</text>';
 t.forEach((d,i)=>{
  const cx=L+slot*i+slot/2,x=cx-bw/2,label=d.date.slice(5);
  if(d.energy_kcal!=null){
   const top=y(d.energy_kcal),hgt=Math.max(T+H-top,1);
   const fill=d.energy_kcal>ref*1.2?'#e08a5a':d.energy_kcal<ref*0.8?'#8fb6a6':'#3f8b6b';
   s+='<rect x="'+x.toFixed(1)+'" y="'+top.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+hgt.toFixed(1)+'" rx="3" fill="'+fill+'"/>';
   s+='<text x="'+cx.toFixed(1)+'" y="'+(top-3).toFixed(1)+'" text-anchor="middle" font-size="7.5" fill="#2f5547">'+Math.round(d.energy_kcal)+'</text>';
  }else{
   s+='<text x="'+cx.toFixed(1)+'" y="'+(T+H-4)+'" text-anchor="middle" font-size="8" fill="#9aa8a2">—</text>';
  }
  s+='<text x="'+cx.toFixed(1)+'" y="'+(T+H+13)+'" text-anchor="middle" font-size="7.5" fill="#567365">'+label+'</text>';
 });
 return '<div class="chart"><h3>近七日能量摄入（kcal）</h3><svg viewBox="0 0 340 130">'+s+'</svg></div>';
}
function chartMacros(a){
 const t=a.totals,r=a.reference,rows=[
  ['蛋白质',t.protein_g,r.protein_g,'g',null],
  ['脂肪',t.fat_g,r.fat_g,'g',a.ratios.fat],
  ['碳水',t.carbs_g,r.carbs_g,'g',a.ratios.carb]
 ];
 let s='';
 rows.forEach((row,i)=>{
  const [name,v,ref,unit,ratio]=row,ratioRef=name==='脂肪'?r.fat_ratio:name==='碳水'?r.carb_ratio:null;
  const pct=ref>0?v/ref:0,w=Math.min(pct,1.5)/1.5*130;
  let fill='#3f8b6b';if(ratioRef&&ratio!=null){if(ratio<ratioRef[0])fill='#8fb6a6';else if(ratio>ratioRef[1])fill='#e08a5a'}
  else if(pct<0.8)fill='#8fb6a6';else if(pct>1.2)fill='#e08a5a';
  const y=16+i*30;
  s+='<text x="0" y="'+(y+10)+'" font-size="10" fill="#2c5245">'+name+'</text>';
  s+='<rect x="44" y="'+y+'" width="130" height="12" rx="6" fill="#e8ede8"/>';
  s+='<rect x="44" y="'+y+'" width="'+Math.max(w,0).toFixed(1)+'" height="12" rx="6" fill="'+fill+'"/>';
  let txt=(v||0).toFixed(1)+' / '+ref+' '+unit;
  if(ratioRef&&ratio!=null)txt+=' · 供能比 '+(ratio*100).toFixed(0)+'%';
  s+='<text x="338" y="'+(y+10)+'" text-anchor="end" font-size="9" fill="#567365">'+txt+'</text>';
 });
 return '<div class="chart"><h3>三大营养素（摄入 / 参考）</h3><svg viewBox="0 0 340 100">'+s+'</svg><div class="legend">绿色在参考范围附近，蓝灰偏低，橙色偏高</div></div>';
}
function chartCategories(a){
 const entries=Object.entries(a.categories||{}).sort((x,y)=>y[1]-x[1]),total=entries.reduce((s,x)=>s+x[1],0);
 let s='';
 if(total){
  const C=2*Math.PI*36;let off=0;
  s+='<circle cx="52" cy="56" r="36" fill="none" stroke="#e8ede8" stroke-width="20"/>';
  entries.forEach(([name,n],i)=>{
   const len=C*n/total,col=catColor(name);
   s+='<circle cx="52" cy="56" r="36" fill="none" stroke="'+col+'" stroke-width="20" stroke-dasharray="'+len.toFixed(1)+' '+(C-len).toFixed(1)+'" stroke-dashoffset="'+(-off).toFixed(1)+'" transform="rotate(-90 52 56)"/>';
   off+=len;
  });
  s+='<text x="52" y="53" text-anchor="middle" font-size="14" font-weight="700" fill="#2c5245">'+total+'</text>';
  s+='<text x="52" y="67" text-anchor="middle" font-size="8" fill="#567365">条记录</text>';
  entries.forEach(([name,n],i)=>{
   const y=20+i*16,col=catColor(name);
   s+='<rect x="108" y="'+(y-9)+'" width="10" height="10" rx="3" fill="'+col+'"/>';
   s+='<text x="124" y="'+y+'" font-size="10" fill="#2c5245">'+name+' '+n+' 条（'+Math.round(n/total*100)+'%）</text>';
  });
 }else s='<text x="8" y="30" font-size="10" fill="#6d8579">当天暂无记录</text>';
 return '<div class="chart"><h3>类别分布</h3><svg viewBox="0 0 340 112">'+s+'</svg></div>';
}
function renderAnalysis(a){
 const root=reset('analysis');
 const fbox=el(root,'div','','findings');
 if(a.findings.length)a.findings.forEach(f=>el(fbox,'span',f.text,'finding level-'+f.level));
 else el(fbox,'span','当天暂无分析','finding level-warn');
 const ul=el(root,'ul','','suggestions');a.suggestions.forEach(x=>el(ul,'li',x));
 const charts=el(root,'div','','charts');
 charts.innerHTML=chartTrend(a)+chartMacros(a)+chartCategories(a);
}
function greet(){const h=new Date().getHours();return h<5?'夜深了':h<11?'早上好':h<14?'中午好':h<18?'下午好':'晚上好'}
async function todayCard(){
 const box=$('today');if(!box)return;
 const d=new Date(),label=(d.getMonth()+1)+'月'+d.getDate()+'日 · '+greet();
 if(!user){
  const c=reset('today');el(c,'b','今日速览 · '+label);el(c,'p','登录后查看今天吃了什么、营养够不够。');
  const b=button(c,'登录 / 注册',()=>$('auth').showModal(),'ghost');b.style.marginTop='4px';return;
 }
 try{
  const [s,a]=await Promise.all([api('records/summary?day='+today()+'&days=1'),api('records/analysis?day='+today())]);
  const c=reset('today');el(c,'b','今日速览 · '+label);
  let line;
  if(!s.count)line='今天还没有饮食记录，点上面“记录今天吃了什么”记一笔吧。';
  else line='已记录 '+s.count+' 条'+(s.estimated_kcal==null?'':' · 估算 '+Math.round(s.estimated_kcal)+' kcal')+'（参考 '+a.reference.energy_kcal+' kcal）';
  el(c,'p',line);
  if(s.count&&a.suggestions&&a.suggestions.length)el(c,'small',a.suggestions[0]);
  if(s.count){const b=button(c,'查看营养分析',()=>page('health'),'ghost');b.style.marginTop='4px'}
 }catch(e){
  const c=reset('today');el(c,'b','今日速览 · '+label);el(c,'p','暂时无法加载今日饮食。');
 }
}
async function health(days=1){
 if(!user)return;
 const day=val('day')||today();
 const [s,a,rows]=await Promise.all([api('records/summary?day='+day+'&days='+days),api('records/analysis?day='+day),api('records?day='+day)]);
 const cats=Object.entries(s.categories||{}).map(x=>x.join(' × ')).join('　');
 $('summary').textContent=(days===1?'当天':'近七日')+' · '+s.count+' 条 '+(cats||'')+(s.estimated_kcal==null?'':' '+(days===7?'合计估算 ':'估算 ')+s.estimated_kcal+' kcal '+(s.sources||[]).join('、')+(s.target?' / 目标 '+s.target:''));
 renderAnalysis(a);
 const root=reset('records');
 rows.forEach(r=>{
  const art=el(root,'article');el(art,'b',r.dish_name+' '+r.portion+' 克');
  el(art,'small',[r.category,r.estimated_kcal==null?'无营养估算':Math.round(r.estimated_kcal)+' kcal'+(r.protein_g!=null?' · 蛋白质 '+r.protein_g+' g':'')].join(' · '));
  button(art,'修改',()=>openRecordDlg(r));
  button(art,'删除',async()=>{await api('records/'+r.id,null,'DELETE');await health(days)});
 });
 if(!rows.length)el(root,'p','当天还没有饮食记录。');
 stars=await api('favorites');const box=reset('stars');stars.forEach(d=>dishCard(box,d,{redraw:()=>health(days)}));
 await todayCard();
}
click('daily',()=>health());click('weekly',()=>health(7));$('day').onchange=run(()=>health());

// ---------- 多人选餐（房间协同） ----------
function settings(){return {budget:num('cost'),max_members:num('size'),count:num('num')}}
click('create',async()=>enter(await api('rooms',{...settings(),name:val('roomName')})));
click('join',async()=>enter(await api('rooms/join',{invite_code:val('code')})));
click('change',()=>act('',settings(),'PATCH'));
click('submit',()=>act('conditions',{taste:tags('rtaste'),avoid:tags('ravoid'),per_person_budget:val('limit')?num('limit'):null},'PUT'));
click('reqAdd',()=>act('add-requests',{dish_id:+val('reqDish')}));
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
function combo(parent,p){
 let a=el(parent,'article');el(a,'b','方案 '+p.id+'　'+price(p.total));el(a,'p',p.items.map(d=>d.name).join('、'));el(a,'small',p.categories.join(' · ')+'　余额 '+price(p.balance));
 if(p.review.length)el(a,'p','需线下核对：'+p.review.join('、'));return a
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

// ---------- 启动 ----------
async function load(){
 catalog=await api('dishes');reset('catalog');for(const d of catalog)el($('catalog'),'option').value=d.name;
 const sel=reset('reqDish');catalog.forEach(d=>sel.add(new Option(d.name,d.id)));
 if(user){
  $('account').textContent=user.username+' · 退出';
  if(!$('day').value)$('day').value=today();
  await health()
 }else{$('day').value=today();await todayCard()}
 if(user&&sessionStorage.room){try{enter(await api('rooms/'+sessionStorage.room+'/snapshot'))}catch(e){sessionStorage.removeItem('room')}}
}
run(load)();
