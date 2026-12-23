// Local experience layer. All menu totals, lifecycle and account changes are server-authoritative.
let tableEdit=null,tableReceipt=null,guideIndex=0,profileVersion=0,workflowMode="table",roomListVersion=0;
const dateTime=t=>new Date(t*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function currentFoods(){return [...catalog,...(room?.custom_menu||[])]}
function signOutLocal(){sessionStorage.clear();if(ws){ws.onclose=null;ws.close()}location.reload()}
function syncHealthGuest(){const guest=!user;$('healthGuest').hidden=!guest;$('health').classList.toggle('guest-mode',guest)}
const originalPage=page;
page=function(id){originalPage(id);syncHealthGuest();if(id==='me')run(loadMy)();if(id==='group'&&user)run(loadRoomList)()};
window.openTab=page;
const originalLoad=load;
load=async function(){await originalLoad();syncHealthGuest()};

function bodySummary(b){if(!b||(!b.sex&&!b.weight_kg&&!b.age))return '尚未填写';const parts=[];if(b.sex==='male')parts.push('男');else if(b.sex==='female')parts.push('女');else if(b.sex==='unspecified')parts.push('暂不提供性别');if(b.age)parts.push(b.age+' 岁');if(b.weight_kg)parts.push(b.weight_kg+' kg');if(b.height_cm)parts.push(b.height_cm+' cm');return (parts.join(' · ')||'已保存')+(b.general_adult?'':' · 未确认适用')}
async function loadMy(){
 $('meGuest').hidden=!!user;$('meContent').hidden=!user;if(!user)return;
 const seq=++profileVersion;$('profileNickname').disabled=$('saveNickname').disabled=true;
 let p,s;try{[p,s]=await Promise.all([api('users/me/profile'),api('users/me/room-stats')])}finally{if(seq===profileVersion)$('profileNickname').disabled=$('saveNickname').disabled=false}
 if(seq!==profileVersion||!user)return;
 updateGreeting();
 $('profileAccount').textContent='登录账号：'+p.username;$('profileNickname').value=p.nickname;
 fillBodyProfile(p.body||{});$('bodyDialogSummary').textContent='当前资料：'+bodySummary(p.body||{});
 $('securityStatus').textContent=p.recovery_set?'已设置密保：'+p.recovery_question:'尚未设置密保，可先设置以便找回密码';
 $('roomStatsSummary').textContent=s.active||s.archived?`${s.active} 间进行中 · ${s.archived} 次已清理`:'还没有聚餐记录';
 const box=reset('roomStats');for(const [label,value] of [['进行中',s.active],['已清理聚餐',s.archived],['成功完成',s.completed],['已确认菜种',s.confirmed_dish_kinds]]){const a=el(box,'div');el(a,'strong',String(value));el(a,'small',label)}
}
click('meLogin',()=>$('auth').showModal());
click('healthLogin',()=>$('auth').showModal());
click('openProfileDlg',()=>$('profileDlg').showModal());
click('openBodyDlg',()=>$('bodyDlg').showModal());
click('openAccountDlg',()=>$('accountDlg').showModal());
click('openRoomStatsDlg',()=>$('roomStatsDlg').showModal());
click('meGuide',()=>showManual('start'));
click('saveNickname',async()=>{const p=await api('users/me/profile',{nickname:val('profileNickname')},'PUT');user.nickname=p.nickname;updateGreeting();sessionStorage.setItem('user',JSON.stringify(user));$('account').textContent=p.nickname+' · 我的';note('昵称已保存');$('profileDlg').close()});
click('openPassword',()=>{$('accountDlg').close();$('currentPassword').value=$('newPassword').value=$('confirmNewPassword').value='';$('passwordDlg').showModal()});
click('savePassword',async()=>{if($('newPassword').value!==$('confirmNewPassword').value)throw Error('两次新密码不一致');await api('users/me/password',{current_password:$('currentPassword').value,new_password:$('newPassword').value,confirm:$('confirmNewPassword').value},'PUT');signOutLocal()});
click('mySecurity',()=>{$('accountDlg').close();$('securityPassword').value=$('securityAnswer').value='';$('securityDlg').showModal()});
click('logoutEverywhere',async()=>{if(await confirmRoom('退出所有设备？','所有旧会话及房间连接将失效，需要重新登录。')){await api('users/me/logout-all',{});signOutLocal()}});
click('logoutCurrent',signOutLocal);
click('myPreferences',async()=>{if(requireLogin()){fillPref(await api('users/me/preferences'));$('prefDlg').showModal()}});
async function loadRoomList(){
 const seq=++roomListVersion,box=document.createElement('div');
 const publish=()=>{
  if(seq!==roomListVersion)return;
  const empty=!box.childElementCount;
  $('myRooms').replaceChildren(...box.childNodes);
  $('myRooms').hidden=empty;
  $('guide').hidden=!empty;
  $('roomListTitle').textContent=empty?'怎样一起投票选菜？':'我的聚餐';
  $('reloadRooms').textContent=empty?'刷新我的聚餐':'刷新列表';
 };
 if(!user){el(box,'p','登录后查看我的聚餐。','hint');publish();return}
 const list=await api('rooms');
 if(seq!==roomListVersion)return;
 for(const r of list){
  const card=el(box,'article','','room-list-item');card.dataset.roomId=r.id;const copy=el(card,'div');
  el(copy,'strong',r.name+(r.deleted?' · 已删除':r.closed?' · 已结束':''));el(copy,'small',r.members+' 人 · '+r.phase+' · '+dateTime(r.expires_at)+' 到期');
  const actions=el(card,'div','','room-list-actions');
  if(!r.deleted&&room?.id===r.id){
   button(actions,'返回房间',returnToRoom,'ghost').id='returnRoom';
  }else{
   button(actions,r.deleted?'查看 / 恢复':'进入房间',async()=>{
    enter(await api('rooms/'+r.id+'/snapshot'));page('group')
   },'ghost');
  }
  if(r.owner_id===user.id&&!r.deleted)button(actions,'删除',()=>deleteRoomById(r.id),'ghost danger-action');
  button(actions,'退出',()=>openLeaveRoom(r.id),'ghost');
 }
 publish();

}
click('reloadRooms',loadRoomList);
async function tableWrite(data){
 if(!roomOnline||roomBusy)throw Error('房间尚未同步，请稍候');const id=room.id;roomBusy=true;roomAvailability();
 try{const r=await api('rooms/'+id+'/table',{snapshot_version:room.snapshot_version,key:data.key||newKey(),...data});if(room?.id===id)render(r);return r}
 catch(e){try{await refresh()}catch(ignore){}throw e}finally{roomBusy=false;roomAvailability()}
}
async function manageWrite(data){
 if(!room||!roomOnline||roomBusy)throw Error('请等待房间同步');roomBusy=true;roomAvailability();
 try{const s=await api('rooms/'+room.id+'/manage',{snapshot_version:room.snapshot_version,...data});if(s.left){detachRoom(id);await loadRoomList()}else if(data.type==='close'){detachRoom(id);await loadRoomList()}else render(s);return s}
 catch(e){try{await refresh()}catch(ignore){}throw e}finally{roomBusy=false;roomAvailability()}
}
function tableButton(root,label,fn,cls='ghost'){const b=button(root,label,fn,cls);b.dataset.tableAction='true';return b}
function renderTable(r){
 const t=r.table;if(!t)return;const owner=r.owner_id===user.id,closed=!!r.closed_at||!!r.deleted_at,readonly=closed||t.finalized;
 $('expiryInfo').textContent=(r.deleted_at?'已删除，24小时内可恢复。':r.closed_at?'已结束，明细保留7天。':'到期：'+dateTime(r.expires_at));
 const total=t.items.reduce((n,x)=>n+x.quantity*x.unit_price,0),summary=reset('tableSummary');
 el(summary,'strong',price(total));el(summary,'span',t.items.length+' 种 · '+t.items.reduce((n,x)=>n+x.quantity,0)+' 份/计价单位 · 上限 '+price(r.limit));
 el(summary,'small','余额 '+price(r.limit-total)+' · 人均参考 '+price(Math.round(total/Object.keys(r.members).length))+(t.finalized?' · 已保存':''));
 const entries=reset('tableEntries');if(!t.items.length)el(entries,'p','还没选菜。房主可直接加菜，成员可提名；也可以将候选方案放进本桌。','table-empty');
 for(const x of t.items){
  const row=el(entries,'article','','table-entry'),copy=el(row,'div');row.dataset.entryId=x.id;
  el(copy,'strong',x.name+(x.locked?' · 已锁定':''));el(copy,'small',price(x.unit_price)+' / '+x.unit+' × '+x.quantity+' = '+price(x.unit_price*x.quantity)+(x.assigned_to?' · '+(r.members[x.assigned_to]?.name||'成员'):''));
  const actions=el(row,'div','','table-entry-actions');if(!readonly){
   tableButton(actions,owner?'改份数 / 替换':'建议替换',()=>openTableEditor(x));
   tableButton(actions,owner?'删除':'建议删除',async()=>{if(!await confirmRoom(owner?'移除这道菜？':'建议移除这道菜？',owner?'只影响本桌菜单，可撤销。':'提交给房主处理。'))return;await tableWrite({operation:owner?'remove':'propose',kind:'remove',entry_id:x.id,text:owner?'从本桌移除':'建议移除这道菜'})});
   if(owner)tableButton(actions,x.locked?'解锁':'锁定',()=>tableWrite({operation:'update',entry_id:x.id,quantity:x.quantity,locked:!x.locked}));
  }
 }
 const actions=reset('tableActions');
 if(!readonly){
  tableButton(actions,owner?'＋ 加一道菜':'＋ 提名一道菜',()=>openTableEditor(), 'primary');
  if(owner){tableButton(actions,'锁定后帮我补齐',()=>tableWrite({operation:'fill'}));tableButton(actions,'撤销上一步',()=>tableWrite({operation:'undo'}));tableButton(actions,'清空草稿',async()=>{if(await confirmRoom('清空本桌草稿？','清空后仍保留房间、成员条件及历史。可以撤销上一步。'))await tableWrite({operation:'clear'})});tableButton(actions,'录入餐厅菜单',()=>$('customFoodDlg').showModal());}
  const confirmed=t.confirmations[String(user.id)]===t.revision;
  const b=tableButton(actions,confirmed?'已确认这一版':'我确认这一版',()=>tableWrite({operation:'confirm'}),'primary');b.disabled=confirmed;b.dataset.unavailable=String(confirmed);
  if(owner)tableButton(actions,r.decision==='owner'?'房主确认并保存':'全员确认后保存',()=>tableWrite({operation:'save'}),'primary');
  el(actions,'p',r.dining_mode==='individual'?'各选一份：每条菜指定用餐成员。':'共享一桌：份数按商家计价单位。','hint');
 }else if(t.finalized&&!closed){el(actions,'p','已保存菜单不可直接修改，可复制为新一轮继续编辑。','hint');if(owner)tableButton(actions,'复制为新一轮',()=>tableWrite({operation:'new-round'}),'primary')}
 else el(actions,'p','房间已结束或删除，无法继续编辑。','hint');
 if(t.items.length){tableButton(actions,'复制点餐清单',()=>exportTable(false));tableButton(actions,'导出清单',()=>exportTable(true));}
 renderTableDiscussion(r);roomAvailability();
}
function exportTable(download){
 const t=room.table,total=t.items.reduce((n,x)=>n+x.unit_price*x.quantity,0);
 const text=room.name+'\n'+t.items.map(x=>x.name+' '+x.quantity+x.unit+' × '+price(x.unit_price)+' = '+price(x.quantity*x.unit_price)).join('\n')+'\n参考合计：'+price(total)+'\n价格与配料以实际商家为准；下单前核对忌口。';
 if(download){const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='本次点餐清单.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 else if(navigator.clipboard)navigator.clipboard.writeText(text).then(()=>note('点餐清单已复制')).catch(()=>note('复制不可用，请使用导出清单'));
 else note('当前浏览器不支持复制，请使用导出清单');
}
function renderTableDiscussion(r){
 const t=r.table,box=reset('tableProposals'),owner=r.owner_id===user.id,closed=!!r.closed_at||!!r.deleted_at||t.finalized;
 $('tableProposalCount').textContent=t.proposals.filter(x=>x.status==='pending').length+' 条待处理';
 for(const p of [...t.proposals].reverse()){
  const d=p.details,name=currentFoods().find(x=>x.id===(d.replacement_id||d.dish_id))?.name||t.items.find(x=>x.id===d.entry_id)?.name||'已移除的菜';
  const card=el(box,'article','','proposal-card');el(card,'strong',(r.members[p.member]?.name||'成员')+'：'+({add:'加菜',remove:'移除',update:'替换/改份数'}[d.kind]||'建议')+' '+name);el(card,'p',(d.text||'未填说明')+' · '+({pending:'待处理',accept:'已采纳',reject:'已拒绝',withdraw:'已撤回'}[p.status]||p.status),'hint');
  if(p.status==='pending'&&!closed){if(owner){tableButton(card,'采纳',()=>tableWrite({operation:'accept',proposal_id:p.id}));tableButton(card,'拒绝',()=>tableWrite({operation:'reject',proposal_id:p.id,text:'本轮暂不采用'}))}if(p.member===String(user.id))tableButton(card,'撤回',()=>tableWrite({operation:'withdraw',proposal_id:p.id}));}
 }
 const events=reset('tableEvents');for(const e of t.events.slice(-8).reverse())el(events,'p',(r.members[e.member]?.name||'成员')+' · '+({add:'加菜',update:'调整/锁定',remove:'移除菜品',clear:'清空草稿',undo:'撤销修改',fill:'补齐菜单',confirm:'确认当前版本',save:'保存清单',comment:'讨论',propose:'提出建议',accept:'采纳建议',reject:'拒绝建议',withdraw:'撤回建议','new-round':'复制新一轮','from-plan':'采用候选方案'}[e.action]||e.action)+(e.text?'：'+e.text:'')+' · '+dateTime(e.at),'hint');
 $('sendTableComment').disabled=closed;
}
click('sendTableComment',async()=>{await tableWrite({operation:'comment',text:val('tableComment')});$('tableComment').value=''});
function openTableEditor(item){
 tableEdit=item||null;tableReceipt=newKey();const owner=room.owner_id===user.id;
 $('tableEditTitle').textContent=item?(owner?'调整这道菜':'建议调整这道菜'):(owner?'加一道菜':'提名一道菜');
 const select=reset('tableDish');for(const d of currentFoods())select.add(new Option(d.name+' · '+price(d.price)+'/'+(d.unit||'份'),d.id));
 if(item)select.value=item.dish_id;
 $('tableQuantity').value=item?.quantity||1;$('tablePrice').value=(item?.unit_price||currentFoods().find(d=>d.id===+select.value)?.price||0)/100;
 $('tableLocked').checked=!!item?.locked;$('tableReason').value='';
 const assigned=reset('tableAssigned');for(const [id,m] of Object.entries(room.members))assigned.add(new Option(m.name,id));assigned.value=item?.assigned_to||String(user.id);$('tableAssignLabel').hidden=room.dining_mode!=='individual';
 select.disabled=!!item?.locked;
 select.onchange=()=>{$('tablePrice').value=(currentFoods().find(d=>d.id===+select.value)?.price||0)/100;updateEditPreview()};
 updateEditPreview();$('tableEditDlg').showModal();
}
function updateEditPreview(){const q=num('tableQuantity'),p=num('tablePrice'),food=currentFoods().find(d=>d.id===+val('tableDish'));$('tablePricePreview').textContent='本项预估 '+price(Math.round(p*100*q))+' · 单位 '+(food?.unit||'份')}
$('tableQuantity').oninput=$('tablePrice').oninput=updateEditPreview;
click('saveTableEdit',async()=>{
 const d=+val('tableDish'),owner=room.owner_id===user.id,data={key:tableReceipt,quantity:num('tableQuantity'),price:num('tablePrice'),locked:$('tableLocked').checked,assigned_to:val('tableAssigned'),text:val('tableReason')};
 if(tableEdit){data.entry_id=tableEdit.id;data.operation=owner?'update':'propose';data.kind='update';if(d!==tableEdit.dish_id)data.replacement_id=d;}
 else{data.operation=owner?'add':'propose';data.kind='add';data.dish_id=d;}
 await tableWrite(data);$('tableEditDlg').close();note(owner?'本桌菜单已更新，金额与确认状态已同步':'建议已提交给房主');
});
click('saveCustomFood',async()=>{const r=await api('rooms/'+room.id+'/custom-food',{snapshot_version:room.snapshot_version,name:val('customFoodName'),price:num('customPrice'),unit:val('customUnit'),ingredients:tags('customIngredients'),restaurant:val('customRestaurant')});render(r);$('customFoodDlg').close();note('已加入本次餐厅菜单，可从本桌加菜选择')});
click('manageRoom',()=>{
 const box=reset('roomManageActions'),owner=room.owner_id===user.id;
 $('manageExpiry').textContent='到期时间：'+dateTime(room.expires_at)+'。到期后房间将被清理，个人饮食记录不受影响。';
 if(owner){
  if(room.deleted_at)tableButton(box,'恢复已删除房间',async()=>{await manageWrite({type:'restore'});$('roomManageDlg').close()});
  else{
   tableButton(box,'延期7天',async()=>{await manageWrite({type:'extend',days:7});$('roomManageDlg').close();note('已延长到期时间')});
   if(!room.closed_at){
    const decision=el(box,'select');decision.setAttribute('aria-label','菜单确认方式');for(const [v,label] of [['all','全员确认当前菜单'],['owner','房主快捷确认']])decision.add(new Option(label,v));decision.value=room.decision;
    const mode=el(box,'select');mode.setAttribute('aria-label','用餐方式');for(const [v,label] of [['shared','共享一桌'],['individual','每人选一份']])mode.add(new Option(label,v));mode.value=room.dining_mode;
    tableButton(box,'保存确认 / 用餐方式',async()=>{await manageWrite({type:'settings',decision:decision.value,dining_mode:mode.value});$('roomManageDlg').close()});
    const target=el(box,'select');target.setAttribute('aria-label','新房主');for(const [id,m] of Object.entries(room.members))if(+id!==user.id)target.add(new Option(m.name,id));
    if(target.options.length)tableButton(box,'转移房主',async()=>{if(await confirmRoom('转移房主？','转移后对方拥有菜单编辑与房间管理权限。')){await manageWrite({type:'transfer',member_id:+target.value});$('roomManageDlg').close()}});
    tableButton(box,'结束聚餐',async()=>{if(await confirmRoom('结束这次聚餐？','结束后停止编辑，个人饮食记录不受影响。')){await manageWrite({type:'close'});$('roomManageDlg').close()}});
   }
  }
 }
 $('roomManageDlg').showModal();
});
const originalRender=render;
render=function(r){originalRender(r);if(!room||r.id!==room.id)return;renderTable(room);const closed=!!room.closed_at||!!room.deleted_at;$('roomNext').hidden=closed;$('requestComposer').hidden=closed;$('conditionFields').disabled=closed||roomBusy||!roomOnline||room.phase==='已保存';if(closed){$('openRoomSettings').hidden=true;$('regenerateRoom').hidden=true} };
const originalAvailability=roomAvailability;
roomAvailability=function(){originalAvailability();if(!room)return;const closed=!!room.closed_at||!!room.deleted_at;for(const b of document.querySelectorAll('[data-table-action]'))b.disabled=roomBusy||!roomOnline||b.dataset.unavailable==='true';if(closed){$('conditionFields').disabled=true;$('reqAdd').disabled=true;$('openRoomSettings').hidden=true;$('regenerateRoom').hidden=true}};
const originalRenderPlan=renderPlan;
renderPlan=function(parent,p,r){originalRenderPlan(parent,p,r);if(r.owner_id===user.id&&!r.closed_at&&!r.deleted_at&&!r.table?.finalized){const card=parent.lastElementChild;tableButton(card,'采用到本桌，再自由调整',async()=>{if(await confirmRoom('采用这套方案到本桌？','替换本桌未保存草稿，可撤销。若已投票，本次调整会使旧轮次失效。'))await tableWrite({operation:'from-plan',plan_id:p.id})})}};

const manualTopics=[
 ['start','开始使用','先选一份，或邀请朋友一起点餐。','个人选餐：决定自己吃什么；多人选餐：和朋友一起点餐；健康管理：记录实际吃过的食物；“我的”：管理资料、密码、身体资料和长期偏好。',''],
 ['personal','推荐与随机','按偏好推荐，自动避开忌口。','浏览菜品可按菜名、食材、类别、口味和价格筛选。推荐可设置单菜预算；随机从符合预算和忌口的菜品中抽取。',''],
 ['rooms','创建与加入','邀请朋友加入同一间聚餐房。','房主设置预算、人数和菜品数后创建房间，成员通过邀请码加入。已加入的房间可在“我的聚餐”中返回，切换房间不会退出原房间。',''],
 ['table','本桌菜单','加菜、改份数、替换和删除。','房主可直接编辑本桌菜单；成员的操作会作为建议提交给房主。清空草稿不会移除成员和历史，撤销可恢复最近一次编辑。',''],
 ['fill','锁定后补齐','保留已选好的菜，再补齐剩余菜品。','先锁定认可的菜，再点“锁定后帮我补齐”，系统会按剩余预算、菜品数和忌口补齐。菜数与份数分别计算，锁定后仍需满足预算和忌口。',''],
 ['confirm','确认与保存','全员确认后保存本桌菜单。','默认所有成员确认当前菜单后由房主保存。修改菜品、份数、价格或成员后需要重新确认。已保存菜单不可直接修改，可复制为新一轮。',''],
 ['mode','共享一桌／各选一份','按用餐方式选择适合的点法。','共享一桌适合炒菜，按菜和份数汇总；每人选一份适合盖饭、面条等，需要为每条菜指定成员。',''],
 ['expiry','房间删除与过期','及时保存清单，避免房间过期。','新房间24小时未操作会过期；进行中房间7天无有效操作会过期；已结束房间保留7天。删除后24小时内可恢复。',''],
 ['restaurant','本次餐厅菜单','参考菜库没有的菜可以手动录入。','房主可录入本次餐厅的菜名、价格、计价单位和配料，录入后可在加菜时选择，也可复制或导出点餐清单。',''],
 ['health','健康记录与统计','记录自己实际吃过的食物。','多人清单可“记入饮食”，只勾选自己实际吃过的菜并填写克数。健康管理支持维持、减脂、增肌目标，可填写身体资料估算参考，也可自定义每日能量参考。',''],
 ['account','昵称、密码与密保','在“我的”中管理账号。','可以修改昵称、密码、密保和身体资料。修改密码后需重新登录；忘记密码可通过密保找回。',''],
 ['network','联网与出错','同一房间使用同一个服务地址。','同一房间的网页和设备需连接同一个服务地址。离线时操作会暂停，重连后可继续。','']
];
const manualTourStep={start:0,personal:2,rooms:5,table:6,fill:6,confirm:6,mode:6,expiry:5,restaurant:6,health:7,account:9,network:0};
function showManual(topic='start'){
 const nav=reset('manualTopics');for(const [id,title] of manualTopics){const b=button(nav,title,()=>renderManual(id),'ghost');b.dataset.topic=id;}
 renderManual(topic);$('manualDlg').showModal();$('manualDlg').scrollTop=0;
}
function renderManual(topic){
 const row=manualTopics.find(x=>x[0]===topic)||manualTopics[0],box=reset('manualContent');
 for(const b of document.querySelectorAll('[data-topic]'))b.setAttribute('aria-pressed',String(b.dataset.topic===row[0]));
 el(box,'span','功能说明','eyebrow');el(box,'h2',row[1]);el(box,'h3',row[2]);el(box,'p',row[3]);if(row[4])el(box,'p',row[4],'manual-note');
 const step=manualTourStep[row[0]];
 if(step!=null){const b=button(box,'定位到对应界面',()=>startTour(step),'ghost wide');b.classList.add('manual-tour-btn')}
}
click('globalHelp',()=>showManual());
const tourSteps=[
 {title:'顶部栏：账号与使用说明',text:'右上角的“使用说明”随时可以打开本指引；未登录时这里是登录／注册，登录后会变成“昵称 · 我的”，点它进入个人设置。',page:'personal',target:'.app-header',scroll:false},
 {title:'四个主板块',text:'左侧／底部导航依次是个人选餐、多人选餐、健康管理和“我的”。每次点选都会切到对应页面。',page:'personal',target:'.main-nav',scroll:false},
 {title:'个人选餐：先决定这一顿',text:'这里可以“为我推荐”“随机来一道”，或者直接“记一笔”。推荐会参考你的长期偏好，并先过滤忌口。',page:'personal',target:'#personal .hero'},
 {title:'浏览菜品和搭配套餐',text:'“浏览菜品”可以按菜名、食材、类别、口味和价格筛选；“搭配套餐”按用餐人数、总预算和菜品数生成组合。价格都是参考价。',page:'personal',target:'#personal .tools'},
 {title:'今日速览',text:'今日速览汇总今天已经记录了几条、估算热量和收藏数；登录后点“今日饮食”可直接跳到健康管理。',page:'personal',target:'#today'},
 {title:'多人选餐：创建或加入',text:'多人选餐顶部可以设定预算、人数和菜品数来创建一桌，或输入邀请码加入朋友；已经加入的房间会列在“我的聚餐”里。',page:'group',target:()=>document.querySelector('#roomLobby:not([hidden])')||document.querySelector('#myRoomsPanel')},
 {title:'房间里怎么协作',text:'进入房间后，顶部是房主、同步状态和房间工具；左侧填写自己的条件，中间可以在“本桌菜单”和“候选反馈与整套投票”之间切换。现在还没有房间的话，创建或加入后就能看到这些区域。',page:'group',target:()=>document.querySelector('#roomWorkspace:not([hidden]) .room-topbar')||document.querySelector('#roomLobby:not([hidden]) .lobby-card')||document.querySelector('#group .page-heading')},
 {title:'健康管理：记录与汇总',text:()=>user?'点右上角“＋ 新增记录”记下实际吃过的菜和克数；用日期和“当日汇总／近七日”查看已记录内容。':'登录后可以在这里记录饮食，查看当日与近七日汇总和营养分析。',page:'health',target:()=>user?document.querySelector('#health .hero'):document.querySelector('#healthGuest')},
 {title:'目标、参考与营养分析',text:()=>user?'在“我的目标”里选择维持、减脂或增肌；填写身体资料后可自动估算参考，也可以填写自定义每日能量参考。分析只针对已记录份量，不代表全天摄入。':'登录并填写身体资料后，这里可以选择目标、自定义每日参考，并查看营养分析。',page:'health',target:()=>user?document.querySelector('#health .goalbox'):document.querySelector('#healthGuest')},
 {title:'“我的”：资料与设置',text:'个人资料、身体资料、账号安全、偏好与忌口、聚餐足迹都在这里，点击卡片即可设置；右上角“使用说明”可再次打开本导览。',page:'me',target:()=>user?document.querySelector('#meContent'):document.querySelector('#meGuest')}
];
let tourTimer=null;
function visibleTourTarget(step){
 const target=typeof step.target==='function'?step.target():document.querySelector(step.target);
 if(target&&target.getClientRects().length&&!target.hidden)return target;
 const fallback=document.querySelector('#'+step.page)||document.body;
 return fallback.getClientRects().length?fallback:null;
}
function paintTour(){
 const overlay=$('tourOverlay');if(!overlay||overlay.hidden)return;
 const step=tourSteps[guideIndex],target=visibleTourTarget(step);if(!target)return;
 const r=target.getBoundingClientRect(),pad=8,vw=innerWidth,vh=innerHeight;
 const left=Math.max(6,r.left-pad),top=Math.max(6,r.top-pad),right=Math.min(vw-6,r.right+pad),bottom=Math.min(vh-6,r.bottom+pad);
 const spot=$('tourSpot');
 spot.style.left=left+'px';spot.style.top=top+'px';spot.style.width=Math.max(1,right-left)+'px';spot.style.height=Math.max(1,bottom-top)+'px';
 const card=$('tourCard'),cw=Math.min(390,vw-24),ch=card.offsetHeight||200;
 let cx=Math.min(Math.max(12,left+(right-left)/2-cw/2),vw-cw-12);
 let cy=bottom+16;if(cy+ch>vh-12)cy=Math.max(12,top-ch-16);if(cy<12)cy=Math.max(12,(vh-ch)/2);
 card.style.width=cw+'px';card.style.left=cx+'px';card.style.top=cy+'px';
}
function renderTour(){
 const step=tourSteps[guideIndex];page(step.page);
 const body=typeof step.text==='function'?step.text():step.text;
 $('tourTitle').textContent=step.title;$('tourBody').textContent=body;
 $('tourProgress').textContent='第 '+(guideIndex+1)+' / '+tourSteps.length+' 步';
 $('tourPrevious').disabled=guideIndex===0;
 $('tourNext').textContent=guideIndex===tourSteps.length-1?'完成指引':'下一步';
 const dots=reset('tourDots');tourSteps.forEach((_,i)=>{const d=el(dots,'i');d.className=i===guideIndex?'active':i<guideIndex?'done':''});
 clearTimeout(tourTimer);
 requestAnimationFrame(()=>{
  const target=visibleTourTarget(step);
  if(target&&step.scroll!==false){const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;target.scrollIntoView({behavior:reduce?'auto':'smooth',block:'center',inline:'nearest'})}
  paintTour();tourTimer=setTimeout(paintTour,420);
 });
 $('tourCard').focus({preventScroll:true});
}
function startTour(step=0){
 leaveRecommendations();
 if($('manualDlg').open)$('manualDlg').close();
 guideIndex=Math.max(0,Math.min(tourSteps.length-1,Number(step)||0));
 $('tourOverlay').hidden=false;renderTour();
}
function endTour(done){
 if($('tourOverlay').hidden)return;
 $('tourOverlay').hidden=true;clearTimeout(tourTimer);
 if(done)localStorage.setItem('eatTodayGuideSeen','1');
}
click('startTour',()=>startTour(0));
click('tourPrevious',()=>{guideIndex=Math.max(0,guideIndex-1);renderTour()});
click('tourNext',()=>{if(guideIndex===tourSteps.length-1){endTour(true);note('界面导览已完成')}else{guideIndex++;renderTour()}});
click('tourSkip',()=>endTour(true));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('tourOverlay').hidden){e.preventDefault();endTour(false)}});
window.addEventListener('scroll',()=>{if(!$('tourOverlay').hidden)paintTour()},{passive:true});
window.addEventListener('resize',()=>{if(!$('tourOverlay').hidden)paintTour()});
const previousRefresh=refresh;
refresh=async function(){const beforeId=room?.id,beforeClosed=!!room?.closed_at;try{await previousRefresh();if(beforeId&&room?.id===beforeId&&!beforeClosed&&room.closed_at){detachRoom(beforeId);note('聚餐已结束，已返回房间首页');await loadRoomList()}}catch(e){if(e.status===410||e.status===404||e.status===403){const expiredId=room?.id;if(expiredId)detachRoom(expiredId);note(e.status===403?'已退出房间或不再拥有访问权限':'房间已过期或被清理，聚餐计数会保留');await loadRoomList()}else throw e}};

function showWorkflow(mode){workflowMode=mode;$('roomSteps').hidden=mode!=='vote';$('requestComposer').hidden=mode!=='vote'||!!room?.closed_at||!!room?.deleted_at;$('sharedTable').hidden=mode!=='table';$('proposalWorkflow').hidden=mode!=='vote';$('tableWorkflowTab').setAttribute('aria-selected',String(mode==='table'));$('voteWorkflowTab').setAttribute('aria-selected',String(mode==='vote'))}
click('tableWorkflowTab',()=>showWorkflow('table'));click('voteWorkflowTab',()=>showWorkflow('vote'));
const workflowRender=render;
render=function(r){const phaseBefore=room?.phase;workflowRender(r);if(!room||r.id!==room.id)return;if((room.phase==='投票中'||room.phase==='已确认')&&phaseBefore!==room.phase)workflowMode='vote';showWorkflow(workflowMode)};
const previousEnter=enter;
enter=function(r){previousEnter(r);workflowMode=(r.phase==='投票中'||r.phase==='已确认')?'vote':'table';showWorkflow(workflowMode);run(loadRoomList)()};

const roomListBusy=new Set();let leaveTarget=null;
function detachRoom(id){roomListVersion++;document.querySelector('.room-list-item[data-room-id="'+id+'"]')?.remove();if(room?.id!==id)return;if(ws){ws.onclose=null;ws.close();ws=null}room=null;roomOnline=false;roomDisplay='lobby';sessionStorage.removeItem('room');$('roomWorkspace').hidden=true;$('roomLobby').hidden=false;}
async function listManage(snapshot,data){
 const id=snapshot.id;if(roomListBusy.has(id))throw Error('这间房间正在更新，请稍候');roomListBusy.add(id);
 try{const result=await api('rooms/'+id+'/manage',{snapshot_version:snapshot.snapshot_version,...data});if(result.left||data.type==='delete')detachRoom(id);else if(room?.id===id)render(result);return result}
 finally{roomListBusy.delete(id);await loadRoomList()}
}
async function deleteRoomById(id){
 const snapshot=await api('rooms/'+id+'/snapshot');if(snapshot.owner_id!==user.id)throw Error('只有房主可以删除房间');
 if(await confirmRoom('删除“'+snapshot.name+'”？','删除后立即停止编辑，24小时内可恢复。')){await listManage(snapshot,{type:'delete'});note('房间已删除，24小时内可在列表恢复')}
}
async function openLeaveRoom(id){
 leaveTarget=await api('rooms/'+id+'/snapshot');const owner=leaveTarget.owner_id===user.id,closed=!!leaveTarget.closed_at,others=Object.entries(leaveTarget.members).filter(([uid])=>+uid!==user.id);
 const select=reset('leaveSuccessor');select.add(new Option('请选择接任房主',''));for(const [uid,m] of others)select.add(new Option(m.name,uid));
 $('leaveSuccessorLabel').hidden=!(owner&&others.length&&!closed);$('leaveRoomText').textContent=closed?'聚餐已经结束，退出后返回房间首页。历史清单和个人饮食记录保留。':owner?(others.length?'选择接任房主后退出。其他人可以继续选餐，已保存清单保留。':'房间只剩你一人，退出会结束房间。个人饮食记录保留。'):'退出后不再参与此房间，其他成员可以继续。已保存清单与个人饮食记录保留。';
 $('confirmLeaveRoom').textContent=owner&&others.length&&!closed?'转交房主并退出':'确认退出';$('leaveRoomDlg').showModal();
}
click('confirmLeaveRoom',async()=>{const snapshot=leaveTarget;if(!snapshot)return;const data={type:'leave'};if(snapshot.owner_id===user.id&&!snapshot.closed_at&&Object.keys(snapshot.members).length>1){if(!val('leaveSuccessor'))throw Error('请选择接任房主');data.member_id=+val('leaveSuccessor')}await listManage(snapshot,data);$('leaveRoomDlg').close();leaveTarget=null;note('已退出房间')});
click('deleteRoomDirect',()=>deleteRoomById(room.id));click('leaveRoomDirect',()=>{if(room?.closed_at||room?.deleted_at){const id=room.id;detachRoom(id);loadRoomList()}else openLeaveRoom(room.id)});
const directRender=render;render=function(r){if(r.deleted_at){const id=r.id;detachRoom(id);note('房间已删除，已返回创建／加入页');run(loadRoomList)();return}directRender(r);if(!room||r.id!==room.id)return;const closed=!!room.closed_at;$('deleteRoomDirect').hidden=closed||room.owner_id!==user.id||!!room.deleted_at;$('manageRoom').hidden=closed||room.owner_id!==user.id;$('leaveRoomDirect').textContent=closed?'返回房间首页':'退出房间';for(const id of ['regenerateRoom','jumpConditions','copyInvite','refreshRoom'])$(id).hidden=closed;$('deleteRoomDirect').disabled=$('leaveRoomDirect').disabled=roomBusy;};
click('saveHealthTarget',async()=>{const custom=val('healthMode')==='custom',raw=val('healthTarget'),target=raw?Number(raw):null;if(custom&&(!Number.isInteger(target)||target<=0))throw Error('自定义参考请填写正整数');await api('users/me/health-plan',{goal:val('healthGoal'),mode:val('healthMode'),target:custom?target:null},'PUT');note('目标与能量参考已保存');await health(rangeDays);await todayCard()});

function fillBodyProfile(b){for(const [id,key] of [['bodySex','sex'],['bodyAge','age'],['bodyWeight','weight_kg'],['bodyHeight','height_cm'],['bodyActivity','activity']])$(id).value=b[key]??'';$('bodyGeneral').checked=!!b.general_adult}
click('saveBodyProfile',async()=>{const number=id=>val(id)?Number(val(id)):null;const b={sex:val('bodySex')||null,age:number('bodyAge'),weight_kg:number('bodyWeight'),height_cm:number('bodyHeight'),activity:val('bodyActivity')||null,general_adult:$('bodyGeneral').checked};await api('users/me/body',b,'PUT');$('bodyDialogSummary').textContent='当前资料：'+bodySummary(b);$('bodyDlg').close();note('身体资料已保存');if(!$('health').hidden)await health(rangeDays);await todayCard()});
click('editBodyFromHealth',async()=>{if(!requireLogin())return;page('me');await loadMy();$('bodyDlg').showModal()});
$('healthMode').onchange=()=>{$('customTargetRow').hidden=val('healthMode')!=='custom'};

let refreshPending=null,refreshAgain=false;
const unbatchedRefresh=refresh;refresh=function(){if(refreshPending){refreshAgain=true;return refreshPending}refreshPending=(async()=>{do{refreshAgain=false;await unbatchedRefresh()}while(refreshAgain)})().finally(()=>refreshPending=null);return refreshPending};

for(const dialog of document.querySelectorAll('dialog')){
 const heading=dialog.querySelector('h2');
 if(heading){if(!heading.id)heading.id=dialog.id+'Title';dialog.setAttribute('aria-labelledby',heading.id)}
}
installPasswordEyes();
page('personal');
run(load)();
