// Local experience layer. All menu totals, lifecycle and account changes are server-authoritative.
let tableEdit=null,tableReceipt=null,guideIndex=0,profileVersion=0,workflowMode="table",roomListVersion=0;
const dateTime=t=>new Date(t*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function currentFoods(){return [...catalog,...(room?.custom_menu||[])]}
function signOutLocal(){sessionStorage.clear();if(ws){ws.onclose=null;ws.close()}location.reload()}
const originalPage=page;
page=function(id){originalPage(id);if(id==='me')run(loadMy)();if(id==='group'&&user)run(loadRoomList)()};
$('account').onclick=()=>user?page('me'):$('auth').showModal();
const originalLoad=load;
load=async function(){await originalLoad();if(user)$('account').textContent=(user.nickname||user.username)+' · 我的'};
// Original startup began before this script loaded; make the header consistent when it resolves.
setTimeout(()=>{if(user)$('account').textContent=(user.nickname||user.username)+' · 我的'},1200);
async function loadMy(){
 $('meGuest').hidden=!!user;$('meContent').hidden=!user;if(!user)return;
 const seq=++profileVersion;$('profileNickname').disabled=$('saveNickname').disabled=true;
 let p,s;try{[p,s]=await Promise.all([api('users/me/profile'),api('users/me/room-stats')])}finally{if(seq===profileVersion)$('profileNickname').disabled=$('saveNickname').disabled=false}
 if(seq!==profileVersion||!user)return;
 $('profileAccount').textContent='登录账号：'+p.username+'（账号不变，仅修改显示昵称）';$('profileNickname').value=p.nickname;
 fillBodyProfile(p.body||{});
 $('securityStatus').textContent=p.recovery_set?'已设置密保：'+p.recovery_question:'尚未设置密保，可先设置以便找回密码';
 const box=reset('roomStats');for(const [label,value] of [['进行中',s.active],['已清理聚餐',s.archived],['成功完成',s.completed],['已确认菜种',s.confirmed_dish_kinds]]){const a=el(box,'div');el(a,'strong',String(value));el(a,'small',label)}
}
click('meLogin',()=>$('auth').showModal());
click('saveNickname',async()=>{const p=await api('users/me/profile',{nickname:val('profileNickname')},'PUT');user.nickname=p.nickname;sessionStorage.setItem('user',JSON.stringify(user));$('account').textContent=p.nickname+' · 我的';note('昵称已保存，房间会同步更新')});
click('openPassword',()=>{$('currentPassword').value=$('newPassword').value=$('confirmNewPassword').value='';$('passwordDlg').showModal()});
click('savePassword',async()=>{if($('newPassword').value!==$('confirmNewPassword').value)throw Error('两次新密码不一致');await api('users/me/password',{current_password:$('currentPassword').value,new_password:$('newPassword').value,confirm:$('confirmNewPassword').value},'PUT');signOutLocal()});
click('mySecurity',()=>{$('securityPassword').value=$('securityAnswer').value='';$('securityDlg').showModal()});
click('logoutEverywhere',async()=>{if(await confirmRoom('退出所有设备？','所有旧会话及房间连接将失效，需要重新登录。')){await api('users/me/logout-all',{});signOutLocal()}});
click('logoutCurrent',signOutLocal);
click('myPreferences',async()=>{if(requireLogin()){fillPref(await api('users/me/preferences'));$('prefDlg').showModal()}});
async function loadRoomList(){
 const seq=++roomListVersion,box=document.createElement('div');const publish=()=>{if(seq===roomListVersion)$('myRooms').replaceChildren(...box.childNodes)};if(!user){el(box,'p','登录后查看进行中的房间和清理规则。','hint');publish();return}
 const list=await api('rooms');if(seq!==roomListVersion)return;if(!list.length){el(box,'p','还没有房间，可以创建一桌或输入邀请码加入。','hint');publish();return}
 for(const r of list){
  const card=el(box,'article','','room-list-item');card.dataset.roomId=r.id;const copy=el(card,'div');
  el(copy,'strong',r.name+(r.deleted?' · 已删除':r.closed?' · 已结束':''));el(copy,'small',r.members+' 人 · '+r.phase+' · '+dateTime(r.expires_at)+' 到期');
  const actions=el(card,'div','','room-list-actions');button(actions,r.deleted?'查看 / 恢复':'进入房间',async()=>{enter(await api('rooms/'+r.id+'/snapshot'));page('group')},'ghost');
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
 $('expiryInfo').textContent=(r.deleted_at?'已删除，24小时内可恢复。':r.closed_at?'已结束，明细保留7天。':'有效选菜操作会延长有效期，单纯刷新不会。')+' 到期：'+dateTime(r.expires_at);
 const total=t.items.reduce((n,x)=>n+x.quantity*x.unit_price,0),summary=reset('tableSummary');
 el(summary,'strong',price(total));el(summary,'span',t.items.length+' 种 · '+t.items.reduce((n,x)=>n+x.quantity,0)+' 份/计价单位 · 上限 '+price(r.limit));
 el(summary,'small','余额 '+price(r.limit-total)+' · 人均参考 '+price(Math.round(total/Object.keys(r.members).length))+' · 菜单版本 '+t.revision+(t.finalized?' · 已保存':''));
 const entries=reset('tableEntries');if(!t.items.length)el(entries,'p','还没选菜。房主可直接加菜，成员可提名；也可以将候选方案放进本桌。','table-empty');
 for(const x of t.items){
  const row=el(entries,'article','','table-entry'),copy=el(row,'div');row.dataset.entryId=x.id;
  el(copy,'strong',x.name+(x.locked?' · 已锁定':''));el(copy,'small',price(x.unit_price)+' / '+x.unit+' × '+x.quantity+' = '+price(x.unit_price*x.quantity)+(x.assigned_to?' · '+(r.members[x.assigned_to]?.name||'成员'):''));
  const actions=el(row,'div','','table-entry-actions');if(!readonly){
   tableButton(actions,owner?'改份数 / 替换':'建议替换',()=>openTableEditor(x));
   tableButton(actions,owner?'删除':'建议删除',async()=>{if(!await confirmRoom(owner?'移除这道菜？':'建议移除这道菜？',owner?'只影响本桌草稿，可撤销；不会删除菜品库。':'提交给房主处理，当前菜单不会立即变化。'))return;await tableWrite({operation:owner?'remove':'propose',kind:'remove',entry_id:x.id,text:owner?'从本桌移除':'建议移除这道菜'})});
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
  el(actions,'p',(r.dining_mode==='individual'?'各选一份：每条菜指定用餐成员。':'共享一桌：份数按商家计价单位。')+' '+(r.decision==='owner'?'当前为房主快捷确认。':'当前为全员确认；修改菜单后所有人需确认新版本。'),'hint');
 }else if(t.finalized&&!closed){el(actions,'p','已保存菜单不可直接修改。复制为新一轮将保留历史，然后可以继续编辑。','hint');if(owner)tableButton(actions,'复制为新一轮',()=>tableWrite({operation:'new-round'}),'primary')}
 else el(actions,'p','房间已结束或删除，停止编辑。房主可在房间管理中查看恢复与到期规则。','hint');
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
 $('tableEditHint').textContent=(owner?'提交后直接更新本桌菜单。':'提交后由房主处理建议，不会直接改菜单。')+'数量按计价单位，不是克数。价格修改须以商家为准。';
 const select=reset('tableDish');for(const d of currentFoods())select.add(new Option(d.name+' · '+price(d.price)+'/'+(d.unit||'份'),d.id));
 if(item)select.value=item.dish_id;
 $('tableQuantity').value=item?.quantity||1;$('tablePrice').value=(item?.unit_price||currentFoods().find(d=>d.id===+select.value)?.price||0)/100;
 $('tableLocked').checked=!!item?.locked;$('tableReason').value='';
 const assigned=reset('tableAssigned');for(const [id,m] of Object.entries(room.members))assigned.add(new Option(m.name,id));assigned.value=item?.assigned_to||String(user.id);$('tableAssignLabel').hidden=room.dining_mode!=='individual';
 select.disabled=!!item?.locked;
 select.onchange=()=>{$('tablePrice').value=(currentFoods().find(d=>d.id===+select.value)?.price||0)/100;updateEditPreview()};
 updateEditPreview();$('tableEditDlg').showModal();
}
function updateEditPreview(){const q=num('tableQuantity'),p=num('tablePrice'),food=currentFoods().find(d=>d.id===+val('tableDish'));$('tablePricePreview').textContent='本项预估 '+price(Math.round(p*100*q))+' · 单位 '+(food?.unit||'份')+(tableEdit?'；替换与改份数后会重算整桌预算。':'；加一道会增加本桌条目。')}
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
 $('manageExpiry').textContent='到期 '+dateTime(room.expires_at)+'。到期后房间及菜单明细清理，只保留参与与完成计数；个人饮食记录不受影响。';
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
    tableButton(box,'结束聚餐',async()=>{if(await confirmRoom('结束这次聚餐？','停止编辑，清单明细保留7天，再清理并保存计数。')){await manageWrite({type:'close'});$('roomManageDlg').close()}});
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
 ['start','开始使用','先选一份，或邀请朋友一起点餐。','个人选餐适合决定自己吃什么；多人选餐提供原有方案投票与新的本桌菜单；健康管理只记自己实际吃过的食物；“我的”管理资料、密码、密保、身体资料和长期偏好。','注册账号后，每人用自己的账号进入同一个服务地址。游客可以浏览菜单和阅读说明。'],
 ['personal','推荐与随机','偏好影响排序，忌口先于评分过滤。','浏览菜品按类别和口味筛选。早餐、饭面、轻食、火锅、烧烤、饮品和水果也在菜单中。推荐可以设置单菜预算；随机从符合预算和忌口的候选中抽取。价格是模拟参考价。','食材不明时，不能据此认定安全。新增食物没有可靠营养资料时会显示未知，而不是补造数值。'],
 ['rooms','创建与加入','所有人进入同一个地址，再凭邀请码加入。','房主先设置预算、人数上限、菜品数。候选反馈与整套投票沿用原流程；“本桌菜单”可以直接编辑这一餐。我的聚餐列表可返回已有房间。','切换房间只切换当前查看，不等于退出。房间列表和房间顶部都有退出入口；房主退出时选择接任者，独自一人时退出会结束房间。'],
 ['table','本桌菜单：增删改','分清加一道、改份数、替换和清空。','房主“加一道菜”增加菜单条目。改份数改变计价数量；替换明确换掉某一条。删除只移除当前草稿，不删除菜品库。清空草稿保留成员和历史；撤销上一步可恢复最近菜单编辑。','成员的加菜、替换、删除是建议，由房主采纳后才修改本桌。同一次提交失败后重试不会重复加菜。'],
 ['fill','锁定后补齐','保留大家已经商量好的，再让系统补剩余菜。','先将认可的菜锁定，点击“锁定后帮我补齐”，按房间目标菜品数、剩余预算与成员忌口补充。补齐同样遵守房间的均衡/自由搭配规则。','菜数与份数分别计算：一盘菜点两份是一个条目、两个计价单位。锁定不能绕过预算或忌口，预算不够应先解锁、减少菜数或协商。'],
 ['confirm','确认与保存','每次确认对应具体菜单版本。','默认所有成员确认当前版本后，由房主保存。房间管理可切换房主快捷确认。改变菜品、份数、价格或参与成员后，确认会失效；不能把旧确认套到新菜单上。','已保存清单保持原样。要修改请复制为新一轮。调整本桌时原方案投票失效；也可以先走完整套投票，再保存原有方案。'],
 ['mode','共享一桌／各选一份','炒菜看整桌，饭面看每个人的选择。','共享一桌按菜和份数汇总。每人选一份模式要为每条菜指定成员，适合盖饭、面条、汉堡等，仍按房间总上限检查。菜单为空时可在房间管理切换。','人均显示是总额的参考均分，不是支付结算，也不估算谁吃了多少。'],
 ['expiry','房间删除、过期与计数','自动清理明细，个人饮食记录保留。','无人操作的新房间24小时后过期；进行中7天无有效操作后过期；已结束保留7天。有效选菜操作会延期，刷新不会。房主可主动延期7天。删除后立即停止编辑，24小时内可恢复。','到期检查在服务启动、房间列表读取和每分钟执行。房间及菜单明细删除前，按参与成员保留聚餐次数、完成次数与确认菜种计数，不保留完整讨论。不把未完成聚餐算作成功，也不自动计入个人摄入。'],
 ['restaurant','本次餐厅菜单','参考菜库没有的，可以手动录入。','房主填写餐厅、菜名、实际价格、计价单位与核对过的配料，只用于本房间。随后在加菜列表选择。复制/导出清单包含单价、份数、小计与合计，可用于实际点餐。','配料未知可先录入，自动选入仍会拒绝；需要询问商家后重新核对。当前未接真实商家库存、下单或支付。'],
 ['health','健康记录与统计','点过一桌，不等于每个人都吃完了。','保存的清单可“记入饮食”，只勾选自己实际吃过的菜，并填写自己的克数。日/周汇总、营养趋势和收藏继续保留。房间过期不会清空这些个人记录。健康管理可选维持、减脂或增肌，使用身体资料估算参考，也可填写自定义值；自定义优先，不会被自动估算覆盖。','菜单份数不是克数；营养估算依赖数据来源与用户确认份量，部分未知记录只计类别，不算入营养总量。'],
 ['account','昵称、密码与密保','在“我的”统一管理账号。','昵称修改同步到进行中的房间，登录账号不变。修改密码需填写当前密码和两次新密码；成功后所有旧会话失效并重新登录。注册必填密保问题和答案；之后修改密保也验证当前密码，不回显原答案。','忘记密码从登录页进入密保找回；错误次数有限制。退出所有设备会立即断开该账号的实时连接。'],
 ['network','联网与出错怎么办','同一房间必须使用同一个后端地址。','网页和设备都使用当前电脑的局域网IP与同一端口，不能给朋友127.0.0.1。离线期间写操作会锁定，重连重新读取快照；并发修改提示刷新，避免悄悄覆盖别人。','切换Wi-Fi后IP可能变化。当前本地体验版没有自动开启公网或新建局域网服务，需要按运行说明启动。']
];
function showManual(topic='start'){
 const nav=reset('manualTopics');for(const [id,title] of manualTopics){const b=button(nav,title,()=>renderManual(id),'ghost');b.dataset.topic=id;}
 renderManual(topic);$('manualDlg').showModal();$('manualDlg').scrollTop=0;
}
function renderManual(topic){
 const row=manualTopics.find(x=>x[0]===topic)||manualTopics[0],box=reset('manualContent');
 for(const b of document.querySelectorAll('[data-topic]'))b.setAttribute('aria-pressed',String(b.dataset.topic===row[0]));
 el(box,'span','功能说明','eyebrow');el(box,'h2',row[1]);el(box,'h3',row[2]);el(box,'p',row[3]);el(box,'p',row[4],'manual-note');
}
click('globalHelp',()=>showManual());
const tourSteps=[
 ['先认识四个板块','个人选餐决定自己吃什么；多人选餐和朋友协作；健康管理记录实际摄入；“我的”管理资料与设置。','personal'],
 ['不只有家常菜','浏览菜品里有早餐、饭面、西式、轻食、火锅烧烤和饮品水果。优先检查配料、计价单位与参考价格。','personal'],
 ['一起点一桌','创建/加入后，可对候选反馈、投票，也可编辑本桌菜单。成员提建议，房主确认修改。所有人看到同一版金额和菜单。','group'],
 ['锁定、确认，再保存','保留喜欢的菜并锁定，再补齐其余。默认全员确认这版菜单后保存；菜单修改会让旧确认失效。','group'],
 ['记下你真正吃过的','房间清单不会自动变成个人摄入。导入时选择吃过的菜和克数；过期房间只留聚餐计数。','health'],
 ['你的设置与随时可看的说明','“我的”可改昵称、密码、密保与偏好；右上角“使用说明”可以随时重看，也可以在里面启动新手指引。','me']
];
function renderTour(){const [title,text,target]=tourSteps[guideIndex];page(target);$('tourTitle').textContent=(guideIndex+1)+' / '+tourSteps.length+' · '+title;$('tourBody').textContent=text;$('tourPrevious').disabled=guideIndex===0;$('tourNext').textContent=guideIndex===tourSteps.length-1?'开始使用':'下一步'}
click('startTour',()=>{$('manualDlg').close();guideIndex=0;renderTour();$('tourDlg').showModal()});
click('tourPrevious',()=>{guideIndex=Math.max(0,guideIndex-1);renderTour()});
click('tourNext',()=>{if(guideIndex===tourSteps.length-1){$('tourDlg').close();localStorage.setItem('eatTodayGuideSeen','1');page('personal')}else{guideIndex++;renderTour()}});
const previousRefresh=refresh;
refresh=async function(){const beforeId=room?.id,beforeClosed=!!room?.closed_at;try{await previousRefresh();if(beforeId&&room?.id===beforeId&&!beforeClosed&&room.closed_at){detachRoom(beforeId);note('聚餐已结束，已返回房间首页');await loadRoomList()}}catch(e){if(e.status===410||e.status===404||e.status===403){const expiredId=room?.id;if(expiredId)detachRoom(expiredId);note(e.status===403?'已退出房间或不再拥有访问权限':'房间已过期或被清理，聚餐计数会保留');await loadRoomList()}else throw e}};

function showWorkflow(mode){workflowMode=mode;$('roomSteps').hidden=mode!=='vote';$('requestComposer').hidden=mode!=='vote'||!!room?.closed_at||!!room?.deleted_at;$('sharedTable').hidden=mode!=='table';$('proposalWorkflow').hidden=mode!=='vote';$('tableWorkflowTab').setAttribute('aria-selected',String(mode==='table'));$('voteWorkflowTab').setAttribute('aria-selected',String(mode==='vote'))}
click('tableWorkflowTab',()=>showWorkflow('table'));click('voteWorkflowTab',()=>showWorkflow('vote'));
const workflowRender=render;
render=function(r){const phaseBefore=room?.phase;workflowRender(r);if(!room||r.id!==room.id)return;if((room.phase==='投票中'||room.phase==='已确认')&&phaseBefore!==room.phase)workflowMode='vote';showWorkflow(workflowMode)};
const previousEnter=enter;
enter=function(r){previousEnter(r);workflowMode=(r.phase==='投票中'||r.phase==='已确认')?'vote':'table';showWorkflow(workflowMode);run(loadRoomList)()};

const roomListBusy=new Set();let leaveTarget=null;
function detachRoom(id){roomListVersion++;document.querySelector('.room-list-item[data-room-id="'+id+'"]')?.remove();if(room?.id!==id)return;if(ws){ws.onclose=null;ws.close();ws=null}room=null;roomOnline=false;roomDisplay='lobby';sessionStorage.removeItem('room');$('roomWorkspace').hidden=true;$('roomLobby').hidden=false;$('returnRoom').hidden=true}
async function listManage(snapshot,data){
 const id=snapshot.id;if(roomListBusy.has(id))throw Error('这间房间正在更新，请稍候');roomListBusy.add(id);
 try{const result=await api('rooms/'+id+'/manage',{snapshot_version:snapshot.snapshot_version,...data});if(result.left||data.type==='delete')detachRoom(id);else if(room?.id===id)render(result);return result}
 finally{roomListBusy.delete(id);await loadRoomList()}
}
async function deleteRoomById(id){
 const snapshot=await api('rooms/'+id+'/snapshot');if(snapshot.owner_id!==user.id)throw Error('只有房主可以删除房间');
 if(await confirmRoom('删除“'+snapshot.name+'”？','全体成员立即停止编辑；24小时内可恢复，之后清理房间明细。')){await listManage(snapshot,{type:'delete'});note('房间已删除，24小时内可在列表恢复')}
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
click('saveBodyProfile',async()=>{const number=id=>val(id)?Number(val(id)):null;const b={sex:val('bodySex')||null,age:number('bodyAge'),weight_kg:number('bodyWeight'),height_cm:number('bodyHeight'),activity:val('bodyActivity')||null,general_adult:$('bodyGeneral').checked};await api('users/me/body',b,'PUT');note('身体资料已保存，健康管理将使用最新参考');await todayCard()});
click('editBodyFromHealth',()=>{page('me');setTimeout(()=>$('bodySex').scrollIntoView({behavior:'smooth',block:'center'}),100)});
$('healthMode').onchange=()=>{$('customTargetRow').hidden=val('healthMode')!=='custom'};

let refreshPending=null,refreshAgain=false;
const unbatchedRefresh=refresh;refresh=function(){if(refreshPending){refreshAgain=true;return refreshPending}refreshPending=(async()=>{do{refreshAgain=false;await unbatchedRefresh()}while(refreshAgain)})().finally(()=>refreshPending=null);return refreshPending};
