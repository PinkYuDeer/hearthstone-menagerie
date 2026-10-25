/* Tournament feature: pregame. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":377,"kind":"declaration","name":"pregamePreparationState"}

export function pregamePreparationState(){
  if(viewState.room?.current?.preparation){
    const state=viewState.room.current.preparation,declined=new Set(viewState.room.formalCompanion?.pregameReady?.declinedPlayerIds||[]);
    if(!declined.size)return state;
    const skipped=state.participants.filter(person=>declined.has(person.id)&&person.status==='waiting');
    const waitingIds=state.waitingIds.filter(id=>!declined.has(id));
    return {...state,participants:state.participants.map(person=>skipped.includes(person)?{...person,status:'approved',declined:true}:person),waitingIds,submittedCount:state.submittedCount+skipped.length,confirmedCount:state.confirmedCount+skipped.length,ready:!state.godMissing&&!waitingIds.length&&!state.pendingCount&&!state.awaitingAcknowledgementCount};
  }
  // Older services expose only public status labels. Keep their preparation
  // checks intact without inspecting another player's private skill targets.
  const participants=(viewState.room?.players||[]).filter(player=>player.name).map(player=>{
    const original=viewActions.roleById(viewState.room.current.picks[player.id]),state=viewActions.lineupSkillState(player.id,original);
    const required=original?.id===viewActions.legacyRoleIdForAnimal('parrot')||viewActions.skillStages(state.effective?.id).includes('pre');
    const status=state.label==='待裁判确认'?'pending':state.label==='等待发动'?'waiting':required?'approved':'unnecessary';
    return {id:player.id,name:player.name,kind:'player',status,required};
  });
  const godMissing=!!viewState.room?.god&&viewState.room.settings?.godWorkflowVersion===2&&!viewState.room.current.god?.borrowedRoleId&&viewActions.isJudge();
  if(viewState.room?.god){
    const state=viewState.room.current.skillStates?.[viewState.room.god.id],effective=viewActions.godEffectiveRole(),requests=viewActions.godRequests();
    const required=viewActions.isJudge()?Number(viewState.room.current.god?.borrowedRoleId)===viewActions.legacyRoleIdForAnimal('parrot')||viewActions.skillStages(effective?.id).includes('pre'):['等待发动','待裁判确认','已经发动'].includes(state?.label);
    const pending=requests.some(request=>request.status==='pending')||state?.label==='待裁判确认';
    const used=requests.some(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy');
    const status=pending?'pending':!required?'unnecessary':used||state?.label==='已经发动'||effective?.id!==viewActions.legacyRoleIdForAnimal('parrot')&&!viewActions.skillStages(effective?.id).includes('pre')?'approved':'waiting';
    participants.push({id:viewState.room.god.id,name:viewState.room.god.name,kind:'god',status,required});
  }
  const required=participants.filter(person=>person.required),waitingIds=participants.filter(person=>person.status==='waiting').map(person=>person.id);
  const pendingCount=participants.filter(person=>person.status==='pending').length;
  return {participants,requiredCount:required.length,submittedCount:required.filter(person=>['pending','approved'].includes(person.status)).length,confirmedCount:required.filter(person=>person.status==='approved').length,pendingCount,waitingIds,godMissing,ready:!godMissing&&!pendingCount&&!waitingIds.length};
}
// @tournament-end

// @tournament-source {"order":378,"kind":"declaration","name":"pregameProgressMarkup"}

export function pregameProgressMarkup(){
  const state=viewActions.pregamePreparationState(),final=state.godMissing?'等待上帝选角':state.waitingIds.length?'等待技能发动':state.reviewPendingCount??state.pendingCount?'等待裁判核对':state.awaitingAcknowledgementCount?'等待目标确认收到':'等待最终确认';
  const pending=[(state.reviewPendingCount??state.pendingCount)?`${state.reviewPendingCount??state.pendingCount} 人等待裁判确认`:'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项等待目标确认收到`:''].filter(Boolean).join(' · ');
  return `<div class="stage-progress-group pregame-progress">${viewActions.stageProgressMarkup({label:'技能发动',count:state.submittedCount,total:state.requiredCount,help:state.waitingIds.length?`${state.waitingIds.length} 人等待发动`:'赛前声明已齐',state:state.submittedCount===state.requiredCount?'ready':'waiting',className:'pregame-progress-item',ariaLabel:'赛前技能发动进度',valueText:`${state.submittedCount} / ${state.requiredCount} 已发动，无需发动者不计入`})}${viewActions.stageProgressMarkup({label:'裁判确认',count:state.confirmedCount,total:state.requiredCount,help:pending||'暂无待确认申请',state:state.confirmedCount===state.requiredCount?'ready':'pending',className:'pregame-progress-item',ariaLabel:'赛前裁判确认进度',valueText:`${state.confirmedCount} / ${state.requiredCount} 已确认`})}${viewActions.stageProgressMarkup({label:'最终确认',symbol:state.ready?'✓':'◷',help:final,state:state.ready?'ready':state.godMissing||state.waitingIds.length?'waiting':'pending',className:'pregame-progress-item pregame-final-check'})}</div>`;
}
// @tournament-end

// @tournament-source {"order":379,"kind":"declaration","name":"pregameStartMarkup"}

export function pregameStartMarkup(location){
  if(!viewActions.isJudge())return '';
  const state=viewActions.pregamePreparationState();
  const review=state.reviewPendingCount??state.pendingCount;
  const label=state.godMissing?'请先为上帝选择本局借用动物':state.waitingIds.length||state.pendingCount?[state.waitingIds.length?`${state.waitingIds.length} 人等待发动`:'',review?`${review} 人等待裁判确认`:'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项等待目标确认收到`:''].filter(Boolean).join(' · '):'赛前准备已齐，等待最终确认';
  return `<div class="phase-actions pregame-start-actions" data-pregame-start="${location}"><p class="phase-status ${state.ready?'ready':''}">${label}</p><button type="button" class="button gold" data-action="start_game" data-submit>确认赛前准备，进入游戏</button></div>`;
}
// @tournament-end

// @tournament-source {"order":380,"kind":"declaration","name":"refreshPregamePreparation"}

export async function refreshPregamePreparation(){
  const id=viewState.room?.id;
  if(!id||viewState.busy||!viewActions.isJudge()||viewState.room.phase!=='pregame')return false;
  viewActions.setBusy(true);
  try{const result=await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`);if(viewState.room?.id!==id)return false;viewActions.acceptRoom(result.room,true);if(viewState.room.phase!=='pregame'){document.getElementById('skill-dialog').close();viewActions.toast('本局已进入下一阶段。');return false;}return true;}
  catch(error){viewActions.toast(error.message,true);return false;}
  finally{viewActions.setBusy(false);}
}
// @tournament-end

// @tournament-source {"order":381,"kind":"declaration","name":"openPregameStartDialog"}

export async function openPregameStartDialog(){
  if(!await viewActions.refreshPregamePreparation())return;
  const state=viewActions.pregamePreparationState();
  if(state.ready){await viewActions.act('start_game',{},'赛前准备已确认，正式开始游戏');return;}
  const dialog=document.getElementById('skill-dialog'),waiting=state.participants.filter(person=>person.status==='waiting'),pending=state.participants.filter(person=>person.status==='pending');
  const canSkip=waiting.length>0&&!pending.length&&!state.awaitingAcknowledgementCount&&!state.godMissing;
  const review=state.reviewPendingCount??state.pendingCount,confirmationLabel=review?'等待裁判确认':'等待目标确认收到';
  const confirmationHelp=[review?'请先核对并处理申请。':'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项通知尚未确认收到，请等待相关选手确认后再开局。`:''].filter(Boolean).join(' ')||'请先完成确认，再开局。';
  dialog.innerHTML=`<form id="pregame-start-form" data-room="${viewState.room.id}" data-round="${viewState.room.roundNumber}" data-waiting="${viewActions.escapeHTML(JSON.stringify(state.waitingIds))}"><div class="dialog-heading"><div><p class="eyebrow muted">PREGAME / FINAL CHECK</p><h2 id="skill-dialog-title">赛前准备尚未完成</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭赛前检查">×</button></div><div class="dialog-body">${state.godMissing?'<p class="pregame-check-note">上帝尚未选择借用能力，请先完成赛前选角。</p>':''}${waiting.length?`<div class="pregame-check-group is-waiting"><strong>等待申报 / 登记 · ${waiting.length} 人</strong><ul>${waiting.map(person=>`<li>${viewActions.escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>进入游戏后，本局赛前技能将无法补报。</p></div>`:''}${pending.length||state.awaitingAcknowledgementCount?`<div class="pregame-check-group is-pending"><strong>${confirmationLabel} · ${pending.length||state.awaitingAcknowledgementCount} 项</strong><ul>${pending.map(person=>`<li>${viewActions.escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>${confirmationHelp}</p></div>`:''}${canSkip?'<label class="checkbox-label pregame-skip-confirm"><input type="checkbox" name="skipConfirmed" required>已确认以上人员本局不发动赛前技能</label>':''}</div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续准备</button>${canSkip?'<button type="submit" class="button gold" data-submit>确认跳过未发动技能，进入游戏</button>':`<button type="button" class="button gold" data-action="view-pregame-review">${state.godMissing?'返回赛前准备':'返回裁判确认台'}</button>`}</div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":382,"kind":"declaration","name":"submitPregameStart"}

export async function submitPregameStart(form){
  if(!form.elements.skipConfirmed?.checked||viewState.busy)return;
  const expected=JSON.parse(form.dataset.waiting),targetRoom=form.dataset.room,targetRound=Number(form.dataset.round);
  if(viewState.room?.id!==targetRoom||viewState.room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();viewActions.toast('本局流程已变化，请重新检查赛前准备。',true);return;}
  if(!await viewActions.refreshPregamePreparation())return;
  const state=viewActions.pregamePreparationState(),unchanged=JSON.stringify([...expected].sort())===JSON.stringify([...state.waitingIds].sort());
  if(viewState.room.id!==targetRoom||viewState.room.roundNumber!==targetRound||!unchanged||state.pendingCount||state.awaitingAcknowledgementCount||state.godMissing){document.getElementById('skill-dialog').close();viewActions.toast('赛前申请刚有变化，请核对最新状态后再确认。',true);await viewActions.openPregameStartDialog();return;}
  const result=await viewActions.act('start_game',{skipPregamePlayerIds:expected},'赛前准备已确认，正式开始游戏');
  if(result)document.getElementById('skill-dialog').close();
}
// @tournament-end
