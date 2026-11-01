/* Tournament feature: elimination. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":249,"kind":"declaration","name":"nextEliminationRank"}

export function nextEliminationRank(rankings=viewState.room?.current?.rankings||[]){
  for(let index=7;index>=0;index--)if(!rankings[index])return index+1;
  return 0;
}
// @tournament-end

// @tournament-source {"order":250,"kind":"declaration","name":"canRecordElimination"}

export function canRecordElimination(){return viewState.room?.demo?.mode!=='auto'&&viewState.room?.phase==='playing'&&(viewActions.isJudge()||!!viewActions.myPlayer());}
// @tournament-end

// @tournament-source {"order":251,"kind":"declaration","name":"recordElimination"}

export async function recordElimination(playerId){
  if(viewState.busy||viewState.eliminationRecording||!viewActions.canRecordElimination()||viewState.room.current.rankings.includes(playerId)||!viewActions.playerById(playerId))return;
  const targetRoomId=viewState.room.id;
  const demoActionId=viewState.demoClient.beginAction?.();
  viewState.eliminationRecording=playerId;viewActions.setBusy(true);viewActions.render();
  try{
    // Write at once against the live room's revision. The server rejects a
    // stale revision, so a concurrent result is never replaced. When only
    // unrelated facts moved the revision (the registered order is unchanged)
    // the shortcut retries once against the latest snapshot.
    const write=room=>viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}/actions`,{type:'record_elimination',revision:room.revision,playerId});
    if(viewActions.nextEliminationRank()<2)return;
    const seenOrder=viewActions.eliminationOrderKey();
    let result;
    try{result=await write(viewState.room);}
    catch(error){
      if(error.status!==409)throw error;
      const snapshot=(await viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room;
      if(viewState.room?.id!==targetRoomId)return;
      viewActions.acceptRoom(snapshot,true);
      if(snapshot.phase!=='playing'||!viewActions.canRecordElimination())return;
      if(snapshot.current.rankings.includes(playerId)){viewActions.toast('这名选手的名次已登记，已同步最新结果。');return;}
      if(viewActions.eliminationOrderKey(snapshot.current.rankings)!==seenOrder||viewActions.nextEliminationRank(snapshot.current.rankings)<2)throw error;
      result=await write(snapshot);
    }
    if(viewState.room?.id===targetRoomId){viewActions.acceptRoom(result.room,true);const actualRank=result.room.current.rankings.indexOf(playerId)+1;viewActions.toast(`${viewActions.playerName(playerId)} · 第 ${actualRank} 名已登记${result.room.current.autoWinnerId?'，最后一位选手自动登记为第 1 名':''}`);}
  }catch(error){
    if(error.status===409&&viewState.room?.id===targetRoomId){
      try{viewActions.acceptRoom((await viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room,true);}catch{}
      viewActions.toast('名次刚有变化，已同步最新结果；请核对后重新点击。',true);
    }else if(error.status===403&&error.message==='请先以选手身份加入本房间'&&viewState.room?.id===targetRoomId&&viewActions.myPlayer()){
      viewState.needsOwnershipRecovery=true;viewActions.toast('另一个页面已接管此选手，请恢复当前页操作权后再登记。',true);
    }else viewActions.toast(error.message,true);
  }finally{viewState.eliminationRecording=null;viewActions.setBusy(false);viewActions.render();viewState.demoClient.endAction?.(demoActionId,viewState.room);}
}
// @tournament-end

// @tournament-source {"order":252,"kind":"declaration","name":"eliminationOrderKey"}

export function eliminationOrderKey(rankings=viewState.room.current.rankings){return rankings.slice(1).map(id=>id||'').join(',');}
// @tournament-end

// @tournament-source {"order":253,"kind":"declaration","name":"openEliminationDialog"}

export function openEliminationDialog(playerId){
  if(viewState.busy||viewState.eliminationRecording||!viewActions.canRecordElimination())return;
  const rank=viewState.room.current.rankings.indexOf(playerId)+1,player=viewActions.playerById(playerId);if(rank<2||!player)return;
  const order=viewState.room.current.rankings.slice(1).filter(Boolean).reverse(),dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="elimination-edit-form" data-room="${viewState.room.id}" data-round="${viewState.room.roundNumber}" data-player="${playerId}" data-order="${viewActions.escapeHTML(viewActions.eliminationOrderKey())}"><div class="dialog-heading"><div><p class="eyebrow muted">ELIMINATION / CORRECTION</p><h2 id="skill-dialog-title">${viewActions.escapeHTML(player.name)} · 修正出局</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭出局修正">×</button></div><div class="dialog-body"><p class="panel-description">目前登记为第 ${rank} 名。可撤回本次出局，或调整已登记选手的出局次序。</p><label class="field-label" for="elimination-order">调整出局顺序</label><select id="elimination-order" name="rank" required>${order.map((id,index)=>`<option value="${8-index}" ${id===playerId?'selected':''}>第 ${8-index} 名 · 第 ${index+1} 位出局${id!==playerId?' · '+viewActions.escapeHTML(viewActions.playerName(id)):''}</option>`).join('')}</select><p class="field-help">调整顺序时，中间选手的名次会依次顺移。撤回后，其后选手前移，自动登记的胜者重新回到场上。</p></div><div class="dialog-actions"><button type="button" class="button danger" data-action="undo-elimination" data-player="${playerId}" data-submit>撤回出局</button><button type="button" class="button outline" data-action="close-dialog">取消</button><button type="submit" class="button gold" data-submit>保存出局顺序</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":254,"kind":"declaration","name":"reviseElimination"}

export async function reviseElimination(form,undo=false){
  if(viewState.busy||viewState.eliminationRecording||!viewActions.canRecordElimination())return;
  const playerId=form.dataset.player,targetRoomId=form.dataset.room,targetRound=Number(form.dataset.round),order=form.dataset.order,rank=Number(form.elements.rank.value);
  if(viewState.room?.id!==targetRoomId||viewState.room.roundNumber!==targetRound)return;
  const demoActionId=viewState.demoClient.beginAction?.();
  viewState.eliminationRecording=playerId;viewActions.setBusy(true);
  try{
    const snapshot=(await viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room;
    if(viewState.room?.id!==targetRoomId)return;
    viewActions.acceptRoom(snapshot,true);
    if(snapshot.phase!=='playing'||viewState.room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();viewActions.toast('本局已进入下一阶段，出局记录不能在此修改。',true);return;}
    if(viewActions.eliminationOrderKey(snapshot.current.rankings)!==order){document.getElementById('skill-dialog').close();viewActions.toast('出局顺序刚有变化，已同步最新结果；请重新选择。',true);return;}
    const result=await viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}/actions`,{type:undo?'undo_elimination':'move_elimination',revision:snapshot.revision,playerId,...(undo?{}:{rank})});
    if(viewState.room?.id===targetRoomId){viewActions.acceptRoom(result.room,true);document.getElementById('skill-dialog').close();viewActions.toast(undo?`${viewActions.playerName(playerId)} 已撤回出局，其后名次同步前移`:'出局顺序已更新，相关名次同步顺移');}
  }catch(error){
    if(error.status===409&&viewState.room?.id===targetRoomId){try{viewActions.acceptRoom((await viewActions.api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room,true);}catch{}document.getElementById('skill-dialog').close();viewActions.toast('出局记录刚有变化，请核对后重新修改。',true);}
    else viewActions.toast(error.message,true);
  }finally{viewState.eliminationRecording=null;viewActions.setBusy(false);viewActions.render();viewState.demoClient.endAction?.(demoActionId,viewState.room);}
}
// @tournament-end
