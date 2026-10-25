/* Tournament feature: draft. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":240,"kind":"declaration","name":"stageProgressMarkup"}

export function stageProgressMarkup({label,count,total,help='',state='waiting',className='',ariaLabel='',valueText='',symbol='',action=''}){
  const numeric=count!==undefined&&total!==undefined;
  const maximum=numeric?Math.max(0,Number(total)||0):0,completed=numeric?Math.max(0,Math.min(maximum,Number(count)||0)):0;
  const percent=maximum?completed/maximum*100:100;
  return `<div class="stage-progress ${className} is-${state}" role="status" aria-live="polite" aria-atomic="true"><div class="stage-progress-main"><div class="stage-progress-heading"><span>${viewActions.escapeHTML(label)}</span>${numeric?`<strong>${completed}<small> / ${maximum}</small></strong>`:symbol?`<strong aria-hidden="true">${viewActions.escapeHTML(symbol)}</strong>`:''}</div>${numeric?`<div class="stage-progress-track" role="progressbar" aria-label="${viewActions.escapeHTML(ariaLabel||label)}" aria-valuemin="0" aria-valuemax="${Math.max(1,maximum)}" aria-valuenow="${maximum?completed:1}" aria-valuetext="${viewActions.escapeHTML(valueText||`${completed} / ${maximum}`)}"><i style="width:${percent}%"></i></div>`:''}${help?`<p>${viewActions.escapeHTML(help)}</p>`:''}</div>${action?`<div class="stage-progress-actions">${action}</div>`:''}</div>`;
}
// @tournament-end

// @tournament-source {"order":241,"kind":"declaration","name":"roundReviewProgressState"}

export function roundReviewProgressState(){
  // Other players receive redacted requests. Only judges can derive the full
  // review queue; a public progress hint must never infer readiness from it.
  const blockers=viewActions.isJudge()?viewActions.postgameBlockers():[];
  return {blockers,label:blockers.length?'等待裁判核对':'等待裁判确认',state:'pending',help:viewActions.isJudge()?blockers.length?blockers.join(' · '):viewState.room.phase==='settlement'?'本局积分与技能明细已公开，确认后保存结算。':'登记与协作已完成，由裁判确认下一步。':'由裁判核对登记与协作后确认下一步。'};
}
// @tournament-end

// @tournament-source {"order":242,"kind":"declaration","name":"draftProgressMarkup"}

export function draftProgressMarkup({isBan,order,completeCount,allDone,advanceLabel}){
  const crowd=!isBan&&viewActions.crowdPickState();
  if(crowd){
    const count=crowd.players.length-crowd.waiting.length,ready=allDone&&!crowd.waiting.length;
    const help=ready?'全员已就绪，等待裁判进入赛前准备。':'先选择动物查看技能，再点击准备就绪；确认前可改选或取消就绪。';
    return viewActions.stageProgressMarkup({label:ready?'等待裁判确认':'等待确认',count,total:crowd.players.length,help,state:ready?'ready':'waiting',className:'ban-progress pick-progress crowd-pick-progress',ariaLabel:'众选准备进度',valueText:`${count} / ${crowd.players.length} 名选手已准备就绪`,action:viewActions.isJudge()?`<button class="button gold" data-action="advance" data-submit ${allDone?'':'disabled'}>${advanceLabel}</button>`:viewActions.crowdPickReadyMarkup()});
  }
  const label=isBan?'禁用':'选角',total=order.length;
  const help=allDone?`所有${isBan?'禁用':'身份'}已选齐，由裁判统一确认。`:isBan?viewState.room.roundNumber===1?'每人选 1 位，选择即提交。':'两名选手各选 4 位，选择即提交。':viewState.room.current.draftWorkflowVersion===3?'前三位身份已锁定，其余五人同时选择，低名次优先。':'八人同时选择，低分选手保留优先权。';
  return viewActions.stageProgressMarkup({label:allDone?'等待裁判确认':`等待${label}`,count:completeCount,total,help,state:allDone?'ready':'waiting',className:isBan?'ban-progress':'ban-progress pick-progress',ariaLabel:`${label}选择进度`,valueText:`${completeCount} / ${total} 名选手已${isBan?'选满禁用':'选择身份'}`,action:viewActions.isJudge()?`<button class="button gold" data-action="advance" data-submit ${allDone?'':'disabled'}>${advanceLabel}</button>`:''});
}
// @tournament-end

// @tournament-source {"order":243,"kind":"declaration","name":"sequentialDraft"}

export function sequentialDraft(){return viewState.room?.workflowVersion===2&&Number(viewState.room.current?.draftWorkflowVersion||viewState.room.settings?.draftWorkflowVersion||2)>=3;}
// @tournament-end

// @tournament-source {"order":244,"kind":"declaration","name":"crowdPickState"}

export function crowdPickState(){
  if(!viewState.room||viewState.room.phase!=='pick'||viewState.room.roundNumber<2||!viewActions.sequentialDraft())return null;
  const players=viewState.room.players.filter(player=>!(viewState.room.current.lockedPickIds||[]).includes(player.id));
  const ready=player=>{const value=viewState.room.current.pickReady?.[player.id];return !!viewState.room.current.picks[player.id]&&!!value&&value.roundNumber===viewState.room.roundNumber&&value.roleId===viewState.room.current.picks[player.id];};
  return {players,waiting:players.filter(player=>!ready(player)),ready};
}
// @tournament-end

// @tournament-source {"order":245,"kind":"declaration","name":"crowdPickReadyMarkup"}

export function crowdPickReadyMarkup(){
  const state=viewActions.crowdPickState();if(!state)return '';
  const player=viewActions.myPlayer(),participant=!viewActions.isJudge()&&player&&state.players.some(item=>item.id===player.id),confirmed=participant&&state.ready(player);
  return participant?`<button type="button" class="button ${confirmed?'outline':'gold animal-ready-button'}" data-action="confirm-pick-animal" data-ready="${!confirmed}" data-submit${viewState.busy?` data-busy-was-disabled="${viewState.room.current.picks[player.id]?'0':'1'}"`:''} ${viewState.busy||!viewState.room.current.picks[player.id]?'disabled':''}>${confirmed?'取消就绪':'准备就绪 ✓'}</button>`:'';
}
// @tournament-end

// @tournament-source {"order":246,"kind":"declaration","name":"confirmPickAnimal"}

export async function confirmPickAnimal(ready=true){
  const state=viewActions.crowdPickState(),player=viewActions.myPlayer();
  if(viewState.busy||viewActions.isJudge()||!state||!player||!state.players.some(item=>item.id===player.id)||!viewState.room.current.picks[player.id])return;
  await viewActions.act('confirm_pick_animal',{playerId:player.id,draftRound:viewState.room.roundNumber,expectedRoleId:viewState.room.current.picks[player.id],ready},ready?'已准备就绪，等待裁判进入赛前准备':'已取消就绪，可以继续选择');
}
// @tournament-end

// @tournament-source {"order":247,"kind":"declaration","name":"openCrowdPickAdvanceDialog"}

export async function openCrowdPickAdvanceDialog(){
  const state=viewActions.crowdPickState();if(viewState.busy||!viewActions.isJudge()||!state)return;
  if(!viewState.room.players.every(player=>viewState.room.current.picks[player.id])){viewActions.toast('请完成所有选角后继续',true);return;}
  if(!state.waiting.length){await viewActions.act('advance',{},'本局角色安排已同步');return;}
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="crowd-pick-advance-form" data-room="${viewActions.escapeHTML(viewState.room.id)}" data-round="${viewState.room.roundNumber}" data-waiting="${viewActions.escapeHTML(JSON.stringify(state.waiting.map(player=>player.id)))}"><div class="dialog-heading"><div><p class="eyebrow muted">THE PICK / FINAL CHECK</p><h2 id="skill-dialog-title">仍有选手未准备就绪</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭众选检查">×</button></div><div class="dialog-body"><p>以下 ${state.waiting.length} 位选手尚未就绪：</p><ul>${state.waiting.map(player=>`<li>${viewActions.escapeHTML(player.name)}</li>`).join('')}</ul><p>强制下一步将确认现有动物选择，进入赛前准备。是否继续？</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续等待</button><button type="submit" class="button gold" data-submit>强制下一步</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":248,"kind":"declaration","name":"submitCrowdPickAdvance"}

export async function submitCrowdPickAdvance(form){
  if(viewState.busy||!viewActions.isJudge())return;
  const state=viewActions.crowdPickState();
  if(!state||viewState.room.id!==form.dataset.room||viewState.room.roundNumber!==Number(form.dataset.round)){document.getElementById('skill-dialog').close();viewActions.toast('本局流程已变化，请重新检查众选准备。',true);return;}
  const expected=JSON.parse(form.dataset.waiting),waiting=state.waiting.map(player=>player.id);
  if(expected.length!==waiting.length||expected.some(id=>!waiting.includes(id))){document.getElementById('skill-dialog').close();viewActions.toast('众选准备状态已变化，请重新检查。',true);return;}
  if(await viewActions.act('advance',{skipPickReadyPlayerIds:expected},'已确认当前选择，进入赛前准备'))document.getElementById('skill-dialog').close();
}
// @tournament-end

// @tournament-source {"order":249,"kind":"declaration","name":"stageDraftTurnId"}

export function stageDraftTurnId(){return viewState.room?.phase==='ban'&&viewActions.sequentialDraft()?(viewState.room.current.banOrder||[]).find(id=>!viewState.room.current.banConfirmed?.[id])||null:null;}
// @tournament-end

// @tournament-source {"order":250,"kind":"declaration","name":"draftRosterOrder"}

export function draftRosterOrder(){return [...new Set([...(viewState.room.current.pickOrder||[]),...(viewState.room.current.banOrder||[]),...viewState.room.players.map(player=>player.id)])];}
// @tournament-end

// @tournament-source {"order":251,"kind":"declaration","name":"draftPlayerStatusMarkup"}

export function draftPlayerStatusMarkup(id){
  const player=viewActions.playerById(id);
  return player&&(player.connected===false||['left','kicked'].includes(player.membership))?`<small class="draft-membership-status">${player.membership==='kicked'?'已被移出':'离线'} · 裁判可代选</small>`:'';
}
// @tournament-end

// @tournament-source {"order":252,"kind":"declaration","name":"sortedDraftAnimals"}

export function sortedDraftAnimals(){
  const sequential=viewActions.sequentialDraft(),staged=viewState.room.phase==='ban'&&sequential,locked=viewState.room.current.lockedPickIds||[];
  const picked=new Set(Object.entries(viewState.room.current.picks).filter(([id])=>!sequential||locked.includes(id)).map(([,role])=>Number(role)));
  const banned=new Set(Object.entries(viewState.room.current.bans).filter(([id])=>!staged||viewState.room.current.banConfirmed?.[id]).flatMap(([,values])=>values));
  const bucket=role=>banned.has(role.id)?2:picked.has(role.id)?1:0;
  return [...viewActions.roomAnimalRoles()].sort((a,b)=>bucket(a)-bucket(b));
}
// @tournament-end

// @tournament-source {"order":253,"kind":"declaration","name":"stageDraftAnimalMarkup"}

export function stageDraftAnimalMarkup(role,{activeId,canAct,picked,bans}){
  const ownerId=Object.entries(viewState.room.current.picks).find(([,value])=>Number(value)===role.id)?.[0];
  const banOwner=Object.entries(viewState.room.current.bans).find(([,values])=>values.includes(role.id))?.[0];
  const chosen=picked===role.id,banned=!!banOwner,blocked=!!ownerId&&ownerId!==activeId||!!banOwner&&banOwner!==activeId;
  const label=banOwner?`${viewActions.playerName(banOwner)} · 禁用`:ownerId?`${viewActions.playerName(ownerId)} · 选择`:'';
  const status=chosen?'本局身份':banned?'已禁用':ownerId?'已被选择':'可选择';
  const abilityId=`draft-ability-${viewState.room.roundNumber}-${role.id}`;
  return `<div class="animal-choice animal-platform is-draft-static ${ownerId&&!banned?'is-draft-raised':'is-draft-sunk'} ${banned?'is-draft-banned':''} ${canAct&&!blocked&&!banned?'is-draft-selectable':''}" data-animal="${role.id}" data-arena-flip="draft-${role.id}">${label?`<span class="draft-owner ${ownerId===activeId||banOwner===activeId?'is-own':''}">${viewActions.escapeHTML(label)}</span>`:''}<button class="animal-option ${chosen?'selected':''} ${blocked?'unavailable':''}" type="button" data-role="${role.id}" data-draft="stage" data-player="${activeId||''}" aria-pressed="${chosen}" aria-label="选择 ${role.name}" ${!canAct||blocked?'disabled':''}><span class="arena-card-stage" data-flip-stage><span class="arena-card-turn"><span class="arena-card-face arena-card-front"><span class="animal-index">${String(role.id).padStart(2,'0')}</span><strong>${role.name}</strong><small>${role.skill}</small><span class="draft-skill-intro">${viewActions.escapeHTML(role.effect)}</span><span class="draft-skill-timing">${role.when}</span></span><span id="${abilityId}" class="arena-card-face arena-card-back" aria-hidden="true" inert><span class="arena-card-scroll"><strong>${role.name} · ${role.skill}</strong><span class="draft-skill-rules">${viewActions.escapeHTML(role.rules||role.brief)}</span>${role.note?`<small>${viewActions.escapeHTML(role.note)}</small>`:''}</span></span></span></span><span class="animal-state">${status}</span></button>${canAct&&!blocked?`<button type="button" class="stage-ban-button" data-action="stage-ban-role" data-role="${role.id}" data-player="${activeId}" aria-label="${bans.includes(role.id)?'撤回禁用':'禁用'} ${role.name}">${bans.includes(role.id)?'撤回禁用':'禁用'}</button>`:''}<button class="arena-flip-button draft-flip-button" type="button" data-flip-control data-flip-label="${role.name}的技能" aria-label="查看 ${role.name}的技能" aria-expanded="false" aria-controls="${abilityId}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button></div>`;
}
// @tournament-end

// @tournament-source {"order":254,"kind":"declaration","name":"stageDraftPhaseMarkup"}

export function stageDraftPhaseMarkup(){
  const order=viewState.room.current.banOrder,activeId=viewActions.stageDraftTurnId();
  const step=order.indexOf(activeId),rank=8-step,required=step+1,picked=viewState.room.current.picks[activeId]||null,bans=viewState.room.current.bans[activeId]||[];
  const canAct=!!activeId&&(viewActions.isJudge()||viewActions.myPlayer()?.id===activeId),completed=order.filter(id=>viewState.room.current.banConfirmed?.[id]).length,ready=!!picked&&bans.length===required;
  const confirm=canAct?`<button class="button gold" type="button" data-action="confirm-stage-draft" data-player="${activeId}" data-submit ${ready?'':'disabled'}>确认选择与禁用，${step===2?'进入其余五人选角':'交给第 '+(rank-1)+' 名'}</button>`:'';
  return `<section class="panel phase-panel draft-pick-phase draft-stage-phase ${canAct&&ready?'is-draft-ready':''}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAFT / ROUND ${String(viewState.room.roundNumber).padStart(2,'0')}</p><h2>先选一个，再留下变数。</h2></div></div>${viewActions.stageProgressMarkup({label:`等待第 ${rank} 名选禁`,count:completed,total:3,help:`${viewActions.playerName(activeId)} · 选 1 个动物，禁用 ${required} 个；确认后轮到下一位。`,ariaLabel:'顺序选禁进度',action:confirm})}<ol class="turn-order" aria-label="本局选禁顺序">${order.map((id,i)=>`<li data-draft-player="${id}" class="${viewState.room.current.banConfirmed?.[id]?'completed':id===activeId?'active':''}"><span class="number-chip">${8-i}</span><strong>${viewActions.escapeHTML(viewActions.playerName(id))}</strong>${viewActions.draftPlayerStatusMarkup(id)}<small class="draft-player-choice">${viewState.room.current.picks[id]?`选择 ${viewActions.escapeHTML(viewActions.roleById(viewState.room.current.picks[id])?.name||'')}`:'等待选择'}</small><small class="draft-player-bans">禁用 ${(viewState.room.current.bans[id]||[]).length} / ${i+1}${viewState.room.current.banConfirmed?.[id]?' · 已确认':''}</small></li>`).join('')}<li class="crowd-step"><span class="number-chip">众</span><strong>众选</strong><small>其余五人同时选择</small></li></ol><div class="draft-mouse-guide"><strong><span class="draft-pointer-hint">左键禁用动物 · 右键选择动物</span><span class="draft-touch-hint">点击左下角禁用按钮禁用，点击其他区域选择</span></strong><p><span class="draft-pointer-hint">再次左键可撤回禁用；再次右键可撤回选择。也可点卡片下方“禁用”，键盘用 Shift＋Enter。</span><span class="draft-touch-hint">再次点击已选动物可撤回选择；点击“撤回禁用”可取消禁用。</span></p></div><div class="turn-banner"><div><span class="eyebrow muted">第 ${rank} 名先手</span><strong>${viewActions.escapeHTML(viewActions.playerName(activeId))} · 选 1，禁 ${required}</strong></div><p>${canAct?'完成后点击确认；确认前可以调整。':'等待这名选手完成选择与禁用。'}</p></div><div class="draft-animal-grid">${viewActions.sortedDraftAnimals().map(role=>viewActions.stageDraftAnimalMarkup(role,{activeId,canAct,picked,bans})).join('')}</div><div class="phase-actions"><span class="selection-count">身份 <strong>${picked?1:0}</strong> / 1 · 禁用 <strong>${bans.length}</strong> / ${required}</span>${confirm}</div><p class="field-help">第 8 名选 1 禁 1 → 第 7 名选 1 禁 2 → 第 6 名选 1 禁 3，随后其余五人一起选择。已确认的动物锁定；可选动物排在前面，已选动物其次，已禁用动物最后。</p></section>`;
}
// @tournament-end

// @tournament-source {"order":255,"kind":"declaration","name":"updateStageDraft"}

export async function updateStageDraft(button,ban=false){
  if(viewState.busy||!viewActions.sequentialDraft()||viewState.room.phase!=='ban')return;
  const playerId=button.dataset.player;if(playerId!==viewActions.stageDraftTurnId()||!(viewActions.isJudge()||viewActions.myPlayer()?.id===playerId))return;
  const id=Number(button.dataset.role),required=viewState.room.current.banOrder.indexOf(playerId)+1,selected=viewState.room.current.picks[playerId]||null,selection=new Set(viewState.room.current.bans[playerId]||[]);
  let roleId=selected;
  if(ban){if(selection.has(id))selection.delete(id);else if(selection.size>=required){viewActions.toast(`本阶段最多禁用 ${required} 个，先撤回一个禁用`,true);return;}else selection.add(id);if(roleId===id)roleId=null;}
  else{roleId=selected===id?null:id;selection.delete(id);}
  await viewActions.act('stage_draft',{playerId,roleId,roles:[...selection],confirmed:false});
}
// @tournament-end

// @tournament-source {"order":256,"kind":"declaration","name":"stageDraftClickBans"}

export function stageDraftClickBans(event){
  // Keyboard activation selects; touch and pen use the explicit ban button.
  if(event.detail===0)return false;
  if(event.pointerType)return event.pointerType==='mouse';
  return !matchMedia('(hover: none), (pointer: coarse)').matches;
}
// @tournament-end

// @tournament-source {"order":257,"kind":"declaration","name":"legacyDraftPhaseMarkup"}

export function legacyDraftPhaseMarkup(){
  const isBan=viewState.room.phase==='ban', order=isBan?viewState.room.current.banOrder:viewState.room.current.pickOrder;
  const crowd=!isBan&&viewActions.crowdPickState();
  const required=viewState.room.roundNumber===1?1:4;
  const done=id=>isBan?(viewState.room.current.bans[id]?.length||0)===required:!!viewState.room.current.picks[id];
  const locked=viewState.room.current.lockedPickIds||[],selectionOrder=!isBan&&viewState.room.current.draftWorkflowVersion===3?order.filter(id=>!locked.includes(id)):order;
  const myId=viewActions.myPlayer()?.id,pendingId=selectionOrder.find(id=>!done(id));
  const activeId=viewActions.isJudge()?(viewState.editingPlayerId&&selectionOrder.includes(viewState.editingPlayerId)?viewState.editingPlayerId:pendingId||selectionOrder[0]):myId;
  const displayOrder=viewActions.draftRosterOrder();
  const canAct=!!activeId&&selectionOrder.includes(activeId)&&(viewActions.isJudge()||activeId===myId);
  viewState.selectionKey=`${viewState.room.roundNumber}:${viewState.room.phase}:${activeId}`;
  viewState.banSelection=new Set(viewState.room.current.bans[activeId]||[]);
  const othersBans=Object.entries(viewState.room.current.bans).filter(([id])=>!isBan||id!==activeId).flatMap(([,ids])=>ids);
  const selectedRole=viewState.room.current.picks[activeId], allDone=selectionOrder.length>0&&selectionOrder.every(done);
  const completeCount=selectionOrder.filter(done).length;
  const banAdvanceLabel=viewState.room.roundNumber===1?(viewState.room.workflowVersion===2?'确认禁用，进入抽签':'确认禁用，分配角色'):'确认禁用，进入选角';
  const progress=viewActions.draftProgressMarkup({isBan,order:selectionOrder,completeCount,allDone,advanceLabel:isBan?banAdvanceLabel:'确认选角，准备比赛'});
  return `<section class="panel phase-panel ${isBan?'draft-ban-phase':'draft-pick-phase'}"><div class="panel-heading"><div><p class="eyebrow muted">${isBan?'THE BAN':'THE PICK'} / ROUND ${String(viewState.room.roundNumber).padStart(2,'0')}</p><h2>${isBan?(viewState.room.roundNumber===1?'一起禁用，留下新的变数。':'后两名同时禁用，各选四位。'):'一起选择，低分优先。'}</h2></div></div>${progress}
    <ol class="turn-order" aria-label="本局完整参赛名单">${displayOrder.map((id,i)=>`<li data-draft-player="${id}" class="${done(id)&&(!crowd||locked.includes(id)||crowd.ready(viewActions.playerById(id)))?'completed':id===activeId?'active':''}"><span class="number-chip">${viewActions.playerById(id)?.number||i+1}</span><strong>${viewActions.escapeHTML(viewActions.playerName(id))}</strong>${viewActions.draftPlayerStatusMarkup(id)}<small>${isBan?!selectionOrder.includes(id)?'本阶段无需禁用':(viewState.room.current.bans[id]||[]).map(x=>viewActions.roleById(x)?.name).join(' · ')+(done(id)?' · 已选择':viewState.room.current.bans[id]?.length?` · ${viewState.room.current.bans[id].length} / ${required}`:'等待禁用'):done(id)?(viewActions.roleById(viewState.room.current.picks[id])?.name||'')+(crowd&&!locked.includes(id)?crowd.ready(viewActions.playerById(id))?' · 已就绪':' · 待准备':''):'等待选择'}</small></li>`).join('')}</ol>
    <div class="turn-banner"><div><span class="eyebrow muted">${allDone?crowd&&crowd.waiting.length?'等待选手准备':'选择已完成':isBan?'同时禁用':'按累计积分保留优先权'}</span><strong>${allDone?crowd&&crowd.waiting.length?'选中动物后，请准备就绪':'等待裁判确认下一步':isBan?'先选先占，每个动物只归一人':'所有人均可选择，低分可以抢选'}</strong></div>${viewActions.isJudge()?`<label>操作选手<select data-player-picker id="draft-player" aria-label="操作选手">${selectionOrder.map(id=>`<option value="${id}" ${id===activeId?'selected':''}>${viewActions.escapeHTML(viewActions.playerName(id))}${viewActions.playerById(id)?.connected===false||['left','kicked'].includes(viewActions.playerById(id)?.membership)?'（离线，裁判代选）':''}</option>`).join('')}</select></label>`:`<p>${canAct?(isBan?`选满 ${required} 位即提交，可随时改选`:'优先级更高时，可以选择他人已选动物'):isBan?'本局由累计第 7、8 名禁用':'入座后才能选择'}</p>`}</div>
    <div class="draft-animal-grid">${(viewState.room.current.draftWorkflowVersion===3?viewActions.sortedDraftAnimals():isBan?viewActions.roomAnimalRoles():[...viewActions.roomAnimalRoles()].sort((a,b)=>Number(othersBans.includes(a.id))-Number(othersBans.includes(b.id)))).map(r=>{
      const ownerId=Object.entries(isBan?viewState.room.current.bans:viewState.room.current.picks).find(([_id,value])=>isBan?value.includes(r.id):value===r.id)?.[0];
      const higherPick=ownerId&&ownerId!==activeId&&(locked.includes(ownerId)||order.indexOf(ownerId)<order.indexOf(activeId));
      const unavailable=isBan?!!ownerId&&ownerId!==activeId:othersBans.includes(r.id)||!!higherPick;
      const chosen=isBan?viewState.banSelection.has(r.id):selectedRole===r.id;
      return viewActions.draftAnimalMarkup(r,{chosen,unavailable,canAct,isBan,activeId,othersBans,ownerId});
    }).join('')}</div>
    ${isBan&&canAct?`<div class="phase-actions"><span class="selection-count">已选择 <strong id="ban-count">${viewState.banSelection.size}</strong> / ${required}</span><p class="field-help">${done(activeId)?'已提交，等待裁判统一确认。':'选满后即可等待裁判统一确认。'}</p></div>`:!isBan&&viewActions.isJudge()?`<div class="phase-actions"><button class="button gold" data-action="advance" data-submit ${!allDone?'disabled':''}>确认选角，准备比赛</button></div>`:''}
    <p class="field-help">${isBan?'点击动物即可占用或释放，名字实时同步；其他人不能禁用你已占用的动物。选满即提交，进入下一阶段前均可改选，无需个人确认。':'所有人同时选择。累计积分较低者可挤走较高分者的选择，被挤出的选手需要重新选；同分先比个人最高单局结算分，再从末局逐局向前比较；全部一致时按抽签序号优先。'}</p></section>`;
}
// @tournament-end

// @tournament-source {"order":481,"kind":"declaration","name":"animateDraftChanges"}


export function animateDraftChanges(before,next){
  if(!before||before.id!==next.id||before.phase!==next.phase||before.roundNumber!==next.roundNumber||!['ban','pick'].includes(next.phase)||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const claimed=(state,id)=>Object.values(state.phase==='ban'?state.current.bans:state.current.picks).some(v=>Array.isArray(v)?v.includes(id):v===id);
  viewState.app.querySelectorAll('.animal-choice[data-animal]').forEach(card=>{
    const id=Number(card.dataset.animal),previous=claimed(before,id),current=claimed(next,id);
    const shadow=occupied=>`var(--platform-shadow-${(next.phase==='pick'?occupied:!occupied)?'raised':'rest'})`;
    if(previous!==current)card.animate([{boxShadow:shadow(previous)},{boxShadow:shadow(current)}],{duration:350,easing:'cubic-bezier(.2,.65,.3,1)'});
  });
}
// @tournament-end
