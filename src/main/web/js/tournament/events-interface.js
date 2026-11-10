/* Tournament feature: events-interface. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":127,"kind":"event","name":"register1"}
export function register1(){

globalThis.ZooCardVisuals?.onReady?.(() => { if (viewState.room) viewActions.render(); }, () => { if (viewState.room) viewActions.render(); });
}
// @tournament-end

// @tournament-source {"order":342,"kind":"event","name":"register3"}
export function register3(){

document.addEventListener('toggle',event=>{if(event.target.matches?.('.lion-survivor-registration')&&viewState.app.contains(event.target)){viewState.lionBoardExpanded??=new Set();const key=event.target.dataset.lionBoardKey;if(event.target.open)viewState.lionBoardExpanded.add(key);else viewState.lionBoardExpanded.delete(key);}if(event.target.matches?.('.seat-manager'))viewState.membershipExpanded=event.target.open;if(event.target.matches?.('.completed-skills'))viewState.completedSkillsExpanded=event.target.open;if(event.target.matches?.('.achievement-registration > details')&&viewState.app.contains(event.target))viewState.achievementRegistrationExpanded=event.target.open;},true);
}
// @tournament-end

// @tournament-source {"order":343,"kind":"event","name":"register4"}
export function register4(){

document.addEventListener('change',async event=>{const target=event.target;if(target.matches('[data-god-alive]')){viewActions.syncGodAliveChoices(target.closest('form'));return;}if(target.matches('[data-god-announcement]')){target.form.elements.effectiveRound.value=Number(target.value)+1;viewActions.syncSkillTargetChoices(target.form);return;}if(target.matches('[data-god-effective]')){target.form.elements.gameRound.value=Number(target.value)-1;viewActions.syncSkillTargetChoices(target.form);return;}if(target.matches('[data-skunk-no-trigger],[data-skunk-source]'))viewActions.syncSkunkForm(target.closest('form'));if(target.matches('[data-wolf-target]'))viewActions.syncWolfTargets(target.closest('form'));if(target.matches('[data-prediction-rank]'))viewActions.syncPredictions(target.closest('form'));const review=target.closest('form');if((review?.id==='review-skill-form'||review?.classList.contains('quick-skill-review'))&&(target.name==='targetId'||target.matches('[data-wolf-target],[data-prediction-rank]'))&&target.value){const payload=viewActions.readSkillPayload(review);if(target.matches('[data-wolf-target]')&&(payload.targetIds.length!==3||new Set(payload.targetIds).size!==3))return;if(target.matches('[data-prediction-rank]')&&(payload.predictions.length!==8||payload.predictions.some(item=>!item.playerId||item.rank<1||item.rank>8)||new Set(payload.predictions.map(item=>item.rank)).size!==8))return;delete payload.canUpgrade;delete payload.rank;await viewActions.act('revise_skill',{requestId:review.dataset.request,payload,...viewActions.skillRevisionFields(review)},'实际目标已更新，仅裁判和申请人可见');return;}if(target.matches('[data-elimination-player]')){if(target.value!==''&&!target.validity.valid){viewActions.toast('淘汰回合须为 1–100 的整数',true);return;}await viewActions.act('set_elimination_round',{playerId:target.dataset.eliminationPlayer,gameRound:target.value===''?null:Number(target.value)},'淘汰回合已登记');return;}if(target.matches('[data-rank]')){await viewActions.act('rank',{rank:Number(target.dataset.rank),playerId:target.value||null});return;}if(target.id==='draft-player'){viewState.editingPlayerId=target.value;viewState.selectionKey='';viewActions.render();}if(target.id==='planned-rounds'){document.querySelectorAll('[data-rounds]').forEach(b=>b.classList.toggle('active',Number(b.dataset.rounds)===Number(target.value)));}});
}
// @tournament-end

// @tournament-source {"order":346,"kind":"event","name":"register6"}
export function register6(){

document.addEventListener('pointerdown',event=>{
  const card=event.target.closest?.('[data-copy-player-id]');
  viewState.battleTagCopyPointer=card?{pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false}:null;
});
}
// @tournament-end

// @tournament-source {"order":347,"kind":"event","name":"register7"}
export function register7(){

document.addEventListener('pointermove',event=>{if(viewState.battleTagCopyPointer&&viewState.battleTagCopyPointer.pointerId===event.pointerId&&Math.hypot(event.clientX-viewState.battleTagCopyPointer.x,event.clientY-viewState.battleTagCopyPointer.y)>6)viewState.battleTagCopyPointer.moved=true;});
}
// @tournament-end

// @tournament-source {"order":348,"kind":"event","name":"register8"}
export function register8(){

document.addEventListener('pointercancel',()=>{if(viewState.battleTagCopyPointer)viewState.battleTagCopyPointer.moved=true;});
}
// @tournament-end

// @tournament-source {"order":349,"kind":"event","name":"register9"}
export function register9(){

document.addEventListener('click',event=>{
  const moved=viewState.battleTagCopyPointer?.moved;viewState.battleTagCopyPointer=null;
  if(moved||event.defaultPrevented||event.button!==0||event.target.closest?.('button,a,input,select,textarea,label,form,[contenteditable]'))return;
  const card=event.target.closest?.('[data-copy-player-id]');if(!card)return;
  const selection=window.getSelection?.();if(selection&&!selection.isCollapsed&&String(selection))return;
  void viewActions.copyPlayerBattleTag(card.dataset.copyPlayerId);
});
}
// @tournament-end

// @tournament-source {"order":350,"kind":"event","name":"register10"}
export function register10(){

document.addEventListener('keydown',event=>{
  if(!['Enter',' '].includes(event.key)||!event.target.matches?.('[data-copy-player-id]'))return;
  event.preventDefault();void viewActions.copyPlayerBattleTag(event.target.dataset.copyPlayerId);
});
}
// @tournament-end

// @tournament-source {"order":351,"kind":"event","name":"register11"}
export function register11(){

document.addEventListener('pointerdown',event=>{
  const card=event.target.closest?.('[data-elimination-player]');
  viewState.eliminationPointer=card?{pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false,active:true}:null;
});
}
// @tournament-end

// @tournament-source {"order":352,"kind":"event","name":"register12"}
export function register12(){

document.addEventListener('pointermove',event=>{
  if(viewState.eliminationPointer?.active&&viewState.eliminationPointer.pointerId===event.pointerId&&Math.hypot(event.clientX-viewState.eliminationPointer.x,event.clientY-viewState.eliminationPointer.y)>6)viewState.eliminationPointer.moved=true;
  viewActions.clearArenaHoverOutside(event.target);
});
}
// @tournament-end

// @tournament-source {"order":353,"kind":"event","name":"register13"}
export function register13(){

document.addEventListener('pointerup',event=>{if(viewState.eliminationPointer?.pointerId===event.pointerId)viewState.eliminationPointer.active=false;});
}
// @tournament-end

// @tournament-source {"order":354,"kind":"event","name":"register14"}
export function register14(){

document.addEventListener('pointercancel',()=>{viewState.eliminationPointer=null;});
}
// @tournament-end

// @tournament-source {"order":355,"kind":"event","name":"register15"}
export function register15(){

document.addEventListener('click',event=>{
  const moved=viewState.eliminationPointer?.moved;viewState.eliminationPointer=null;
  if(moved||event.target.closest?.('button,a,input,select,textarea,label,form,[contenteditable],.lineup-card-heading,.lineup-binding-list'))return;
  const card=event.target.closest?.('[data-elimination-player]');if(!card)return;
  const selection=window.getSelection();if(selection&&!selection.isCollapsed&&String(selection))return;
  if(viewState.room.current.rankings.indexOf(card.dataset.eliminationPlayer)>0)viewActions.openEliminationDialog(card.dataset.eliminationPlayer);
  else void viewActions.recordElimination(card.dataset.eliminationPlayer);
});
}
// @tournament-end

// @tournament-source {"order":356,"kind":"event","name":"register16"}
export function register16(){

// Only the animal face responds to hover; name editors remain on the fixed top.
document.addEventListener('wheel',viewActions.scrollLineupSkill,{passive:false});
}
// @tournament-end

// @tournament-source {"order":357,"kind":"event","name":"register17"}
export function register17(){

document.addEventListener('pointerover',event=>{
  if(!matchMedia('(hover:hover) and (pointer:fine)').matches)return;
  viewActions.clearArenaHoverOutside(event.target);
  const stage=event.target.closest?.('[data-flip-stage]');if(!stage||stage.contains(event.relatedTarget))return;
  const card=stage.closest('[data-arena-flip]');if(card&&!card.querySelector('.inline-name-form')){viewState.arenaHoveredFlips.add(card.dataset.arenaFlip);viewActions.setArenaFlip(card,true);}
});
}
// @tournament-end

// @tournament-source {"order":358,"kind":"event","name":"register18"}
export function register18(){

document.addEventListener('pointerout',event=>{
  const stage=event.target.closest?.('[data-flip-stage]');if(!stage||stage.contains(event.relatedTarget))return;
  if(!stage.isConnected)return;
  const card=stage.closest('[data-arena-flip]');if(card){viewState.arenaHoveredFlips.delete(card.dataset.arenaFlip);viewActions.setArenaFlip(card,viewState.arenaPinnedFlips.has(card.dataset.arenaFlip));}
});
}
// @tournament-end

// @tournament-source {"order":359,"kind":"event","name":"register19"}
export function register19(){

document.addEventListener('keydown',event=>{
  if(event.target.matches?.('.audit-round-tab')&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
    const tabs=[...viewState.app.querySelectorAll('.audit-round-tab')],index=tabs.indexOf(event.target);
    const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    event.preventDefault();viewState.auditRoundNumber=Number(tabs[next].dataset.round);viewActions.render();document.getElementById(`audit-round-${viewState.auditRoundNumber}`)?.focus({preventScroll:true});return;
  }
  if(event.key!=='Escape')return;
  const card=event.target.closest?.('[data-arena-flip]');if(!card)return;
  viewState.arenaPinnedFlips.delete(card.dataset.arenaFlip);viewState.arenaHoveredFlips.delete(card.dataset.arenaFlip);viewActions.setArenaFlip(card,false);card.querySelector('[data-flip-control]')?.focus({preventScroll:true});
});
}
// @tournament-end

// @tournament-source {"order":360,"kind":"event","name":"register20"}
export function register20(){

viewState.identityButton.addEventListener('click',viewActions.chooseIdentity);
}
// @tournament-end

// @tournament-source {"order":361,"kind":"event","name":"register21"}
export function register21(){

globalThis.ZooChooseIdentity=viewActions.chooseIdentity;
}
// @tournament-end

// @tournament-source {"order":362,"kind":"event","name":"register22"}
export function register22(){

document.addEventListener('click',event=>{const link=event.target.closest?.('[data-hall-view]');if(!link||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;event.preventDefault();viewActions.navigateHall(link.dataset.hallView);});
}
// @tournament-end

// @tournament-source {"order":363,"kind":"event","name":"register23"}
export function register23(){

document.getElementById('skill-dialog').addEventListener('click',event=>{if(event.target===event.currentTarget&&!viewState.replySubmission)event.currentTarget.close();});
}
// @tournament-end

// @tournament-source {"order":364,"kind":"event","name":"register24"}
export function register24(){

document.getElementById('skill-dialog').addEventListener('cancel',event=>{if(viewState.replySubmission)event.preventDefault();});
}
// @tournament-end

// @tournament-source {"order":365,"kind":"event","name":"register25"}
export function register25(){

document.getElementById('skill-dialog').addEventListener('close',viewActions.clearReplyPreviews);
}
// @tournament-end

// @tournament-source {"order":366,"kind":"event","name":"register26"}
export function register26(){

document.addEventListener('change',event=>{
  if(event.target.name!=='screenshots')return;
  viewActions.clearReplyPreviews();const preview=document.getElementById('reply-preview');if(!preview)return;
  preview.innerHTML=[...event.target.files].slice(0,4).map(file=>{if(!['image/png','image/jpeg','image/webp'].includes(viewActions.screenshotType(file)))return '';const url=URL.createObjectURL(file);viewState.replyPreviewUrls.push(url);return `<div><img class="evidence-thumb" src="${url}" alt="${viewActions.escapeHTML(file.name)}"><span>${viewActions.escapeHTML(file.name)}</span></div>`;}).join('');
});
}
// @tournament-end

// @tournament-source {"order":367,"kind":"event","name":"register27"}
export function register27(){

window.ZOO_ARENA_BOOTSTRAP=viewActions.initializeIdentity();
}
// @tournament-end

// @tournament-source {"order":368,"kind":"event","name":"register28"}
export function register28(){

viewActions.api('/api/info').then(info=>{viewState.serverInfo={...viewState.serverInfo,...info};viewActions.render();if(viewActions.animalRefreshState())void viewActions.loadRefreshCoinWallet();}).catch(()=>{});
}
// @tournament-end

// @tournament-source {"order":369,"kind":"event","name":"register29"}
export function register29(){

setInterval(viewActions.refreshRooms,5000);
}
// @tournament-end
