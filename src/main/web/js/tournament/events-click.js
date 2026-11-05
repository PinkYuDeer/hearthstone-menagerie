/* Tournament feature: events-click. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":344,"kind":"event","name":"register5"}
export function register5(){

document.addEventListener('click',async event=>{const button=event.target.closest('button');if(!button||button.disabled)return;
  if(viewState.room?.demo?.observer&&viewState.room.demo.mode==='auto'&&viewState.app.contains(button)&&!button.matches('[data-flip-control],[data-action="audit-round"],[data-action="demo_exit"],[data-action="leave-room"],[data-action="copy-room"]'))return;
  if(button.hasAttribute('data-flip-control')){const card=button.closest('[data-arena-flip]');const key=card.dataset.arenaFlip;const pinned=!viewState.arenaPinnedFlips.has(key);if(pinned)viewState.arenaPinnedFlips.add(key);else viewState.arenaPinnedFlips.delete(key);viewActions.setArenaFlip(card,pinned);return;}
  if(button.dataset.room){viewState.editingPlayerId=null;await viewActions.enterRoom(button.dataset.room);return;}
  if(button.dataset.rounds){document.getElementById('planned-rounds').value=button.dataset.rounds;document.querySelectorAll('[data-rounds]').forEach(b=>b.classList.toggle('active',b===button));return;}
  if(button.dataset.draft==='stage'){await viewActions.updateStageDraft(button,viewActions.stageDraftClickBans(event));return;}
  if(button.dataset.draft==='ban'){if(viewState.busy)return;const id=Number(button.dataset.role),playerId=button.dataset.player;const selection=new Set(viewState.room.current.bans[playerId]||[]),required=viewState.room.roundNumber===1?1:4;if(selection.has(id))selection.delete(id);else if(required===1){selection.clear();selection.add(id);}else if(selection.size<required)selection.add(id);else{viewActions.toast('先释放一位动物，再选择新的禁用',true);return;}await viewActions.act('ban',{playerId,roles:[...selection],confirmed:selection.size===required});return;}
  if(button.dataset.draft==='pick'){await viewActions.act('pick',{playerId:button.dataset.player,roleId:Number(button.dataset.role)},'本局身份已选择');return;}
  if(button.dataset.editSkill){viewActions.openJudgeSkillEditDialog(button.dataset.request);return;}
  const action=button.dataset.action;if(!action)return;
  if(action==='start-beta-test'){await viewActions.startBetaTestRoom();return;}
  if(action==='restart-beta-game'){viewActions.openRestartBetaGameDialog();return;}
  if(action==='edit-achievement-report'){viewActions.editAchievementReport(button.dataset.report);return;}
  if(action==='approve-achievement-report'||action==='reject-achievement-report'){await viewActions.resolveAchievementReport(button,action==='approve-achievement-report');return;}
  if(action==='declare-hawk-armor'){viewActions.openHawkArmorDialog(button.dataset.request);return;}
  if(['view-postgame-combat','view-combat-registration','view-postgame-armor'].includes(action)){
    document.getElementById('skill-dialog').close();
    const mine=viewActions.myPlayer()?.id,preparation=viewState.room.current.postgamePreparation;
    const waitingCombat=(preparation?.combatChecks||[]).some(check=>check.required&&check.status!=='approved'&&(viewActions.isJudge()||check.kind!=='god'&&check.playerId===mine));
    const armor=(preparation?.armorChecks||[]).find(check=>check.required&&check.status!=='approved'&&(viewActions.isJudge()||check.kind!=='god'&&check.playerId===mine));
    const armorTarget=armor&&(document.getElementById('skill-battle-form-'+armor.skillRequestId+'-armored_win')||document.querySelector('[data-battle-skill="'+CSS.escape(armor.skillRequestId)+'"]'));
    const target=action==='view-combat-registration'?document.getElementById('combat-skill-'+button.dataset.request):action==='view-postgame-armor'||!waitingCombat&&armor?armorTarget:document.getElementById('postgame-combat-checks');
    target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
    (target?.querySelector('select,input,button')||target)?.focus({preventScroll:true});
    return;
  }
  if(action==='submit-postgame-combat-check'){
    await viewActions.act('submit_postgame_combat_check',{skillRequestId:button.dataset.request,noTrigger:button.dataset.noTrigger==='true'},viewActions.isJudge()?'局后结果已确认':'局后结果已提交，等待裁判确认');
    return;
  }
  if(action==='approve-postgame-combat-check'||action==='reject-postgame-combat-check'){
    const approved=action==='approve-postgame-combat-check';
    await viewActions.act('resolve_postgame_combat_check',{skillRequestId:button.dataset.request,approved,note:approved?'已核对本局实际击杀结果':'请核对实际击杀与回合结束后的存活名单后重新登记'},approved?'局后结果已确认':'局后登记已退回');
    return;
  }
  if(action==='demo_exit'){viewActions.exitRoom();return;}
  if(action==='create-demo'){await viewActions.enterDemoRoom(null,viewActions.demoRoomsAllowed()?null:viewState.room?.demo?.mode);return;}
  if(action==='demo-mode'){await viewActions.act('demo_mode',{mode:button.dataset.mode});return;}
  if(['demo_fill','demo_pause','demo_resume'].includes(action)){await viewActions.act(action);return;}
  if(action==='stage-ban-role'){await viewActions.updateStageDraft(button,true);return;}
  if(action==='confirm-stage-draft'){const playerId=button.dataset.player;if(!viewState.busy&&playerId===viewActions.stageDraftTurnId()&&(viewActions.isJudge()||viewActions.myPlayer()?.id===playerId))await viewActions.act('stage_draft',{playerId,roleId:viewState.room.current.picks[playerId]||null,roles:viewState.room.current.bans[playerId]||[],confirmed:true},'选择与禁用已锁定');return;}
  if(['random-player','random-wolf-targets','random-skunk-targets','random-predictions','random-prediction','random-player-checkboxes'].includes(action)){viewActions.randomizePlayerControl(button);return;}
  if(action==='enable-collaboration-sound'){viewState.collaborationSound.unlock();return;}
  if(action==='acknowledge-judge-work'){viewActions.acknowledgeJudgeWork();return;}
  if(action==='acknowledge-collaboration'){const requests=button.dataset.request?viewActions.activeCollaborationRequests().filter(request=>request.id===button.dataset.request):viewActions.collaborationAcknowledgementRequests();await viewActions.acknowledgeCollaborations(requests);return;}
  if(action==='record-elimination'){await viewActions.recordElimination(button.dataset.player);return;}
  if(action==='edit-elimination'){viewActions.openEliminationDialog(button.dataset.player);return;}
  if(action==='undo-elimination'){const form=button.closest('#elimination-edit-form');if(form)await viewActions.reviseElimination(form,true);return;}
  if(action==='audit-round'){viewState.auditRoundNumber=Number(button.dataset.round);viewActions.render();document.getElementById(`audit-round-${viewState.auditRoundNumber}`)?.focus({preventScroll:true});return;}
  if(action==='toggle-settlement-adjustments'){viewActions.toggleSettlementAdjustments();return;}
  if(action==='recover-ownership'){await viewActions.recoverOwnership();return;}
  if(action==='edit-room-name'){viewState.roomNameEditor=true;viewActions.render();const field=document.getElementById('rename-room-form')?.elements.title;if(field){field.focus({preventScroll:true});field.select();}return;}
  if(action==='cancel-room-name'){viewState.formDrafts.delete('rename-room-form');viewState.roomNameEditor=false;viewActions.render();return;}
  if(action==='confirm-dissolve-room'){viewActions.openDissolveDialog();return;}
  if(action==='confirm-finish-match'){viewActions.openFinishMatchDialog();return;}
  if(action==='transfer-god'){const judgeName=button.dataset.judgeName;if(viewActions.isJudge()&&viewState.room.god&&judgeName!==viewState.room.god.name&&viewState.room.judges?.some(judge=>judge.name===judgeName))await viewActions.act('transfer_god',{judgeName},'上帝身份已移交，积分继续保留');return;}
  if(action==='open-god-skill'){viewActions.openSkillDialog(undefined,true);return;}
  if(['god-alive-add','god-alive-remove','god-alive-up','god-alive-down'].includes(action)){const ids=[...viewActions.godAliveIds()];if(action==='god-alive-add'&&ids.length<8)ids.push('');else if(action==='god-alive-remove'&&ids.length>1)ids.pop();else if(action==='god-alive-up'||action==='god-alive-down'){const index=Number(button.dataset.index);const target=index+(action==='god-alive-up'?-1:1);if(target>=0&&target<ids.length)[ids[index],ids[target]]=[ids[target],ids[index]];}viewState.godAliveDrafts.set(viewActions.godAliveKey(),ids);viewState.formDrafts.delete('god-bind-form');viewActions.render();return;}
  if(action==='edit-name'){viewState.nameEditor={id:button.dataset.player,context:button.dataset.context};viewActions.render();const field=document.getElementById(`rename-${viewState.nameEditor.context}-${viewState.nameEditor.id}`)?.elements.name;if(field){field.focus({preventScroll:true});field.select();}return;}
  if(action==='cancel-name'){const nameForm=document.getElementById(`rename-${viewState.nameEditor?.context}-${viewState.nameEditor?.id}`);if(nameForm)viewState.formDrafts.delete(viewActions.formDraftKey(nameForm));viewState.nameEditor=null;viewActions.render();return;}
  if(action==='close-dialog'){if(viewState.replySubmission){viewActions.toast('截图正在发送，请稍候');return;}document.getElementById('skill-dialog').close();return;}
  if(action==='refresh-rooms'){await viewActions.refreshRooms();return;}
  if(action==='history-page'){
    const page=Number(button.dataset.page);
    if(viewState.room||viewState.hallView!=='history'||button.disabled||!Number.isInteger(page))return;
    viewState.historyPage=page;
    const list=document.getElementById('room-list');
    if(list){list.innerHTML=viewActions.roomListMarkup();list.scrollIntoView({behavior:'instant',block:'start'});list.querySelector(`[data-page="${viewState.historyPage+(page>1?-1:1)}"]:not(:disabled)`)?.focus({preventScroll:true});}
    return;
  }
  if(action==='join-seat'){const seat=Number(button.dataset.seat),previous=viewActions.vacantSeatRecord(seat),registered=viewState.session?.role==='player'?viewState.room.players.find(p=>p.id===viewState.ownedPlayerId||(!viewState.ownedPlayerId&&p.name===viewState.session.name)):null;if(previous&&!registered){viewActions.openSeatInheritanceDialog(seat,previous);return;}await viewActions.act('join',{seat},registered?'已重新入座，序号、角色和积分已保留':'入座成功');return;}
  if(action==='record-roster-elimination'){if(!viewActions.canRecordElimination())return;if(viewState.room.current.rankings.indexOf(button.dataset.player)>0)viewActions.openEliminationDialog(button.dataset.player);else void viewActions.recordElimination(button.dataset.player);return;}
  if(action==='open-skill'){viewActions.openSkillDialog();return;}
  if(action==='open-animal-refresh'){await viewActions.openAnimalRefreshDialog();return;}
  if(action==='confirm-draw-animal'){await viewActions.confirmDrawAnimal(button.dataset.player||viewActions.myPlayer()?.id,button.dataset.ready!=='false');return;}
  if(action==='confirm-pick-animal'){await viewActions.confirmPickAnimal(button.dataset.ready!=='false');return;}
  if(action==='advance'&&viewState.room?.phase==='pick'&&viewActions.sequentialDraft()&&!viewState.room.demo&&viewState.room.roundNumber>1){await viewActions.openCrowdPickAdvanceDialog();return;}
  if(action==='withdraw-skill'){await viewActions.withdrawSkillRequest(button.dataset.request);return;}
  if(action==='start_game'){await viewActions.openPregameStartDialog();return;}
  if(action==='prepare_settlement'&&viewState.room.workflowVersion===2){await viewActions.openPostgameStartDialog();return;}
  if(action==='finish_game'){const result=await viewActions.act('finish_game');if(result)viewActions.toast(result.phase==='settlement'?'本局无需处理局后技能，已进入积分结算':'本局已完赛，进入局后技能');return;}
  if(action==='view-postgame-review'){document.getElementById('skill-dialog').close();const panel=document.getElementById('postgame-review');panel?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});panel?.focus({preventScroll:true});return;}
  if(action==='view-pregame-review'){document.getElementById('skill-dialog').close();const panel=document.getElementById('pregame-review');panel?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});panel?.focus({preventScroll:true});return;}
  if(action==='review-skill'){viewActions.openSkillDialog(button.dataset.request);return;}
  if(action==='edit-skill-declaration'){viewActions.openJudgeSkillEditDialog(button.dataset.request);return;}
  if(action==='edit-skunk-target'){viewActions.openSkunkTargetDialog(button.dataset.request);return;}
  if(action==='reply-skill'){viewActions.openReplyDialog(button.dataset.request);return;}
  if(action==='acknowledge-skill'){await viewActions.receiveSkillRequest(button.dataset.request);return;}
  if(action==='notify-skill'){viewActions.openSkillNotificationDialog(button.dataset.request);return;}
  if(action==='confirm-skill'){await viewActions.confirmSkillRequest(button.dataset.request);return;}
  if(action==='confirm-skill-notification'){viewActions.openSkillNotificationConfirmationDialog(button.dataset.request);return;}
  if(action==='complete-skill-collaboration'){const cannotUpgrade=button.dataset.cannotUpgrade==='1';await viewActions.act('complete_skill_collaboration',{requestId:button.dataset.request,playerId:button.dataset.player,...(cannotUpgrade?{cannotUpgrade:true}:{})},cannotUpgrade?'已确认该选手确实无法升级酒馆':'执行要求已确认完成');return;}
  if(action==='require-evidence'){await viewActions.act('require_skill_evidence',{requestId:button.dataset.request,required:button.dataset.required==='1'},button.dataset.required==='1'?'已通知相关选手回复截图':'截图协作要求已取消');return;}
  if(action==='confirm-viper-target'){viewActions.openViperTargetDialog(button.dataset.request);return;}
  if(action==='adjudicate-panda'){viewActions.openPandaAdjudicationDialog(button.dataset.request);return;}
  if(action==='skunk-add-round'||action==='skunk-remove-round'){const key=viewActions.skunkRoundKey(button.dataset.skill);const count=viewState.skunkRoundCounts.get(key)||1;const next=Math.max(1,Math.min(7,count+(action==='skunk-add-round'?1:-1)));viewState.skunkRoundCounts.set(key,next);if(next<count){const form=button.closest('form');viewState.formDrafts.set(viewActions.formDraftKey(form),(viewState.formDrafts.get(viewActions.formDraftKey(form))||[]).filter(entry=>!['round','source','damage'].some(name=>entry.name===name+count)));}viewActions.render();return;}
  if(action==='approve-skill-battle'||action==='reject-skill-battle'){await viewActions.resolveSkillBattleReport(button.dataset.report,action==='approve-skill-battle');return;}
  if(action==='remove-skill-battle'){await viewActions.act('remove_skill_battle',{reportId:button.dataset.report},'技能战斗记录已撤回');return;}
  if(action==='refill-skill-battle'){viewActions.refillSkillBattleReport(button.dataset.report);return;}
  if(action==='approve-skunk-report'||action==='reject-skunk-report'){await viewActions.act('resolve_skunk_damage',{reportId:button.dataset.report,approved:action==='approve-skunk-report',note:action==='reject-skunk-report'?'请核对单回合达标来源后重新提交':'已核对单回合达标来源'},action==='approve-skunk-report'?'反甲作用人已确认':'登记已退回，可重新填写');return;}
  if(action==='reject-skill'){const form=button.closest('.quick-skill-review')||document.getElementById('review-skill-form');const result=await viewActions.act('resolve_skill',{requestId:button.dataset.request,approved:false,note:form?.elements.judgeNote?.value||'请核对条件后重新申请'});if(result){document.getElementById('skill-dialog').close();viewActions.toast('技能申请已退回');}return;}
  if(action==='edit-rooster-survivors'){viewActions.openRoosterSurvivors(button.dataset.event);return;}
  if(action==='remove-combat'){await viewActions.act('remove_combat',{eventId:button.dataset.event},'战斗记录已撤回');return;}
  if(action==='approve-combat-report'||action==='reject-combat-report'){await viewActions.act('resolve_combat_report',{reportId:button.dataset.report,approved:action==='approve-combat-report',note:action==='reject-combat-report'?'请核对真实击杀与发生回合后重新登记':'已核对实际击杀'},action==='approve-combat-report'?'击杀已确认，将参与结算':'击杀登记已退回');return;}
  if(action==='remove-combat-report'){await viewActions.act('remove_combat_report',{reportId:button.dataset.report},'击杀登记已撤回');return;}
  if(action==='copy-room'){try{await navigator.clipboard.writeText(button.dataset.url);viewActions.toast('加入链接已复制');}catch{viewActions.toast('加入链接：'+button.dataset.url);}return;}
  if(action==='leave-room'||action==='leave-player'){if(viewState.room?.phase==='finished'){viewActions.exitRoom();return;}if(viewActions.myPlayer()){const result=await viewActions.act('leave');if(result&&viewState.room)viewActions.exitRoom();}else viewActions.exitRoom();return;}
  if(action==='move-seat'){await viewActions.act('move_seat',{seat:Number(button.dataset.seat)},'座位已更新');return;}
  if(action==='kick-player'){await viewActions.act('kick',{playerId:button.dataset.player},'选手已移出房间');return;}
  if(['draw','begin_ban','advance','start_game','finish_game','settle_match','prepare_settlement','back_to_results','confirm_settlement','add_overtime'].includes(action)){viewState.editingPlayerId=null;viewState.selectionKey='';await viewActions.act(action,{},({draw:'抽签结果已同步',begin_ban:'开始本局禁用',advance:'本局角色安排已同步',start_game:'赛前准备已确认，正式开始游戏',finish_game:'本局已完赛，进入局后技能',settle_match:'本局已结束，进入积分结算',prepare_settlement:'正在核对技能与积分',confirm_settlement:'本局积分已计入总分',add_overtime:'加赛已开启'})[action]);}
});
}
// @tournament-end
