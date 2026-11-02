/* Tournament feature: events-submit. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { readDamageRevision } from './damage-revision.js';

// @tournament-source {"order":341,"kind":"event","name":"register2"}
export function register2(){

document.addEventListener('submit',async event=>{const form=event.target;if(!(form instanceof HTMLFormElement))return;event.preventDefault();if(viewState.room?.demo?.observer&&viewState.room.demo.mode==='auto'&&viewState.app.contains(form))return;if(form.dataset.demoPreview&&viewState.room?.demo?.mode==='auto'){await viewState.demoGuide?.auto(viewState.room.demo.automation?.key);return;}if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('peacock')&&['skill-form','review-skill-form'].includes(form.id)){viewActions.syncPeacockRounds(form);if(!form.reportValidity())return;}const data=new FormData(form);
  if(form.matches('.formal-completion-form,.formal-review-form,.formal-conflict-form,.formal-pregame-form')){
    if(viewState.busy||!form.reportValidity())return;
    viewActions.setBusy(true);
    try{
      const payload=form.matches('.formal-pregame-form')?{type:'pregame_ready',confirmed:form.elements.confirmed.checked}
        :form.matches('.formal-conflict-form')?{type:'review_conflict',issueKey:form.dataset.issue,confirmed:form.elements.confirmed.checked,note:form.elements.note.value}
        :form.matches('.formal-review-form')?{type:'review'}:{type:'complete',...globalThis.ZooFormalCompanion.readFormalCompletion(form)};
      const result=await viewActions.api(`/api/rooms/${encodeURIComponent(viewState.room.id)}/companion`,{...payload,revision:viewState.room.revision});
      viewActions.clearFormDraft(form);viewActions.acceptRoom(result.room,true);viewActions.toast(payload.type==='review'?'本局记录已确认':'补录已保存，请继续核对待补信息');
    }catch(error){viewActions.toast(error.message,true);if(error.status===409)try{viewActions.acceptRoom((await viewActions.api(`/api/rooms/${encodeURIComponent(viewState.room.id)}`)).room,true);}catch{}}
    finally{viewActions.setBusy(false);}return;
  }
  if(form.matches('.lion-survivor-board-form')){await viewActions.submitLionSurvivorBoard(form,data);return;}
  if(form.id==='animal-refresh-form'){await viewActions.submitAnimalRefresh(form);return;}
  if(form.matches('.formal-upgrade-review-form')){if(!viewActions.isJudge()||!form.reportValidity())return;if(await viewActions.act('review_formal_upgrade_affordability',{requestId:form.dataset.request,playerId:form.dataset.player,gameRound:Number(form.dataset.round),...(form.dataset.digest?{evidenceDigest:form.dataset.digest}:{}),acceptedCannotUpgrade:data.get('acceptedCannotUpgrade')==='true',note:String(data.get('note')||'')},'升本条件复核已保存'))viewActions.clearFormDraft(form);return;}
  if(form.matches('.formal-execution-penalty-form')){if(!viewActions.isJudge()||!form.reportValidity())return;if(await viewActions.act('review_formal_execution_penalty',{penaltyId:form.dataset.penalty,active:data.get('active')==='true',note:String(data.get('note')||'')},'执行违规扣分核对已保存'))viewActions.clearFormDraft(form);return;}
  if(form.matches('.formal-execution-evidence-review-form')){if(!viewActions.isJudge()||!form.reportValidity())return;const requirement=form.dataset.requirement,observedCount=Number(data.get('observedCount')),actualUse=data.get('actualUse'),fox=requirement==='maximum_six_minions';if(!Number.isInteger(observedCount)||observedCount<0||observedCount>7||!fox&&!['play_minion','do_not_play_minion'].includes(requirement)||!fox&&!['false','cannot'].includes(actualUse))return;const cannotPlay=actualUse==='cannot';if(!fox&&cannotPlay&&(requirement!=='play_minion'||observedCount!==0)){viewActions.toast('无法上怪例外仅适用于反射后要求上怪且开战空场的选手',true);return;}const details={windowClosed:true,observedCount,...(!fox?{boardComplete:true,...(cannotPlay?{cannotPlay:true}:{})}:{})},violation=fox?observedCount>6:requirement==='play_minion'?observedCount===0&&!cannotPlay:observedCount>0;if(await viewActions.act('review_formal_execution_evidence',{requestId:form.dataset.request,playerId:form.dataset.player,gameRound:Number(form.dataset.round),requirement,conflictDigest:form.dataset.digest,verdict:violation?'violation':'satisfied',details,note:String(data.get('note')||'')},'开战执行冲突复核已保存'))viewActions.clearFormDraft(form);return;}
  if(form.matches('.formal-target-conflict-review-form')){if(!viewActions.isJudge()||!form.reportValidity()||data.get('confirmed')!=='true')return;if(await viewActions.act('review_formal_target_conflict',{requestId:form.dataset.request,scope:form.dataset.scope,digest:form.dataset.digest,confirmed:true,note:String(data.get('note')||'')},'当前技能登记已核对'))viewActions.clearFormDraft(form);return;}
  if(form.matches('.formal-ingest-review-form')){if(!viewActions.isJudge()||!form.reportValidity()||!['combat','battle','rule','settlement','lion','combat_evidence'].includes(form.dataset.kind)||!form.dataset.review||!form.dataset.digest)return;const structured=['rule','settlement','lion','combat_evidence'].includes(form.dataset.kind),approved=data.get('approved'),note=String(data.get('note')||'').trim();if(!['true','false',...(structured?['use_current']:[])].includes(approved)||!note)return;const decision=structured?{decision:approved==='use_current'?'use_current':approved==='true'?'keep':'withdraw'}:{approved:approved==='true'},digest=['lion','combat_evidence'].includes(form.dataset.kind)?{evidenceDigest:form.dataset.digest}:{digest:form.dataset.digest};if(await viewActions.act(`review_ingest_${form.dataset.kind}`,{reviewId:form.dataset.review,...digest,...decision,note},'对局证据复核已保存'))viewActions.clearFormDraft(form);return;}
  if(form.matches('.formal-pangolin-exception-form')){if(!viewActions.isJudge()||!form.reportValidity())return;const cannotPlay=data.get('cannotPlay'),note=String(data.get('note')||'').trim();if(!['true','false'].includes(cannotPlay)||!note||!form.dataset.digest)return;if(await viewActions.act('record_ingest_pangolin_exception',{requestId:form.dataset.request,playerId:form.dataset.player,gameRound:Number(form.dataset.round),evidenceDigest:form.dataset.digest,cannotPlay:cannotPlay==='true',note},'无法上怪例外核对已保存'))viewActions.clearFormDraft(form);return;}
  if(form.id==='crowd-pick-advance-form'){await viewActions.submitCrowdPickAdvance(form);return;}
  if(form.id==='achievement-report-form'){await viewActions.submitAchievementReport(form,data);return;}
  if(form.id==='god-role-form'){if(await viewActions.act('choose_god_role',{roleId:Number(data.get('roleId'))},'共生技能已选择'))viewActions.clearFormDraft(form);return;}
  if(form.id==='god-bind-form'){if(await viewActions.act('bind_god',{gameRound:8,playerId:data.get('playerId')},'第 8 回合共生者已补录'))viewActions.clearFormDraft(form);return;}
  if(form.id==='seat-inheritance-form'){if(!form.elements.confirm?.checked)return;if(await viewActions.act('join',{seat:Number(form.dataset.seat),inheritPlayerId:form.dataset.player,confirmInheritance:true},'已确认继承席位并入座'))document.getElementById('skill-dialog').close();return;}
  if(form.id==='rename-room-form'){const result=await viewActions.act('rename_room',{title:String(data.get('title')||'').trim()},'房间名称已更新');if(result){viewState.formDrafts.delete(viewActions.formDraftKey(form));viewState.roomNameEditor=false;viewActions.render();}return;}
  if(form.id==='room-dissolve-form'){await viewActions.act('dissolve_room',{},'房间已解散，已返回赛事大厅');return;}
  if(form.id==='room-finish-form'){const result=await viewActions.act('finish_match',{},'房间已按上局结果完赛');if(result)viewActions.navigateHall('history');return;}
  if(form.id==='restart-beta-game-form'){
    if(viewState.room.id!==form.dataset.room||viewState.room.revision!==Number(form.dataset.revision)){document.getElementById('skill-dialog').close();viewActions.toast('房间状态已变化，请重新确认本次测试。',true);return;}
    const result=await viewActions.act('restart_beta_game',{},'旧记录已保留，正在准备下一场测试');
    if(result)document.getElementById('skill-dialog').close();return;
  }
  if(form.id==='skunk-target-edit-form'){const result=await viewActions.act('revise_skill',{requestId:form.dataset.request,payload:{targetId:data.get('targetId')},note:'裁判更改臭鼬反弹目标'},'臭鼬反弹目标已更新');if(result)document.getElementById('skill-dialog').close();return;}
  if(form.id==='skill-notification-confirmation-form'){await viewActions.submitSkillNotificationConfirmation(form,data);return;}
  if(form.id==='skill-notification-form'){
    const requestId=form.dataset.request,request=viewState.room.current.skills.find(item=>item.id===requestId);
    const targetId=data.get('notificationTarget');
    if(targetId&&!await viewActions.act('revise_skill',{requestId,payload:{...request.payload,targetId}}))return;
    if(await viewActions.act(form.dataset.receipt==='true'?'acknowledge_skill':'notify_skill',{requestId,requireEvidence:data.get('requireEvidence')==='on'},'已确认收到并通知相关选手'))document.getElementById('skill-dialog').close();
    return;
  }
  if(form.id==='skill-reply-form'){
    if(viewState.busy)return;
    const submittedRoomId=viewState.room?.id;const submittedRequestId=form.dataset.request;
    viewState.replySubmission=form;
    const files=[...form.elements.screenshots.files];const note=String(data.get('note')||'').trim();const error=document.getElementById('reply-error');
    if(error)error.textContent='';
    viewActions.setBusy(true);
    try{
      if(files.length>4)throw new Error('每次回复最多上传 4 张截图');
      if(!files.length&&!note)throw new Error('请填写回复说明，或选择截图');
      for(const file of files)if(!['image/png','image/jpeg','image/webp'].includes(viewActions.screenshotType(file))||file.size>6*1024*1024||!file.size)throw new Error('截图须为 PNG / JPG / WebP，单张不超过 6 MB');
      form.uploadedScreenshots??=new Map();const attachments=[];
      for(const file of files){const key=`${file.name}:${file.size}:${file.lastModified}`;let attachment=form.uploadedScreenshots.get(key);if(!attachment){attachment=await viewActions.uploadSkillScreenshot(form.dataset.request,file);form.uploadedScreenshots.set(key,attachment);}attachments.push(attachment.id);}
      const evidenceForIds=viewActions.isJudge()?data.getAll('evidenceForIds'):[];
      if(evidenceForIds.length&&!attachments.length)throw new Error('代选手提供观战证据时，请同时选择截图');
      if(viewState.room?.id!==submittedRoomId||!viewState.room.current.skills.some(r=>r.id===submittedRequestId))throw new Error('该项技能已结束，请查看当前局');
      const result=await viewActions.act('reply_skill',{requestId:submittedRequestId,note,attachments,...(viewActions.isJudge()?{evidenceForIds}:{})});
      if(result){if(form.isConnected)document.getElementById('skill-dialog').close();viewActions.toast('回复已发送给裁判');}
    }catch(err){if(error?.isConnected)error.textContent=err.message;viewActions.toast(err.message,true);}finally{viewState.replySubmission=null;viewActions.setBusy(false);}return;
  }
  if(form.id==='viper-target-form'){
    const request=viewState.room.current.skills.find(r=>r.id===form.dataset.request);if(!request)return;
    const hits=(request.payload.hits||[request.payload]).map((hit,i)=>({gameRound:hit.gameRound,targetRank:hit.targetRank,targetId:data.get(`target${i}`)}));
    const result=await viewActions.act('confirm_viper_target',{requestId:request.id,payload:{hits}});
    if(result){document.getElementById('skill-dialog').close();viewActions.toast('毒液对应玩家已确认，结算将自动计分');}return;
  }
  if(form.id==='panda-adjudication-form'){
    const overrides=viewState.room.players.flatMap(player=>{const value=data.get(`delta-${player.id}`);return value==null||value===''?[]:[{playerId:player.id,delta:Number(value),reason:String(data.get('note')||'裁判确认淘汰时点')}];});
    const result=await viewActions.act('adjudicate_panda',{requestId:form.dataset.request,payload:{simultaneousPlayerIds:data.getAll('simultaneousPlayerIds'),overrides},note:String(data.get('note')||'')});
    if(result){document.getElementById('skill-dialog').close();viewActions.toast('团宠裁定已保存，积分已重新计算');}return;
  }
  if(form.classList.contains('damage-revision-form')){
    if(!viewActions.isJudge()||viewState.busy||!form.reportValidity())return;
    if(await viewActions.act('revise_skunk_damage',readDamageRevision(form,data),'反甲登记更正已保存'))viewActions.clearFormDraft(form);
    return;
  }
  if(form.classList.contains('skunk-damage-form')){
    const noTrigger=form.elements.noTrigger.checked;
    const entries=noTrigger?[]:[...form.querySelectorAll('[data-skunk-slot]')].map(row=>{const n=row.dataset.skunkSlot;return {outcome:'loss',killerId:data.get('source'+n),gameRound:data.get('round'+n)===''?null:Number(data.get('round'+n)),damage:data.get('damage'+n)===''?null:Number(data.get('damage'+n))};});
    if(!noTrigger&&entries.some(entry=>!entry.killerId)){viewActions.toast('请选择作用人，或勾选本局未触发',true);return;}
    if(await viewActions.act('report_skunk_damage',{skillRequestId:form.dataset.skill,...(viewActions.isJudge()?{playerId:form.dataset.player}:{}),entries,noTrigger},viewActions.isJudge()?'反甲登记已确认':'已提交裁判核对，仅你和裁判可见')){viewActions.clearFormDraft(form);viewState.skunkRoundCounts.delete(viewActions.skunkRoundKey(form.dataset.skill));viewActions.render();}return;
  }
  if(form.id==='elimination-edit-form'){await viewActions.reviseElimination(form);return;}
  if(form.id==='pregame-start-form'){await viewActions.submitPregameStart(form);return;}
  if(form.id==='postgame-start-form'){await viewActions.submitPostgameStart(form);return;}
  if(form.id==='identity-form'){
    const account=viewActions.currentAccount(),name=account?.name||String(data.get('name')||'').trim(),role=data.get('role');
    if(!account){const field=form.elements.name;field.setCustomValidity(viewState.battleTagRules.isValid(name)?'':viewState.battleTagRules.error);}
    if(role==='judge'&&!viewActions.judgeIdentityAllowed()){viewState.identityNotice=viewActions.judgeTutorialNotice();viewActions.render();return;}
    if(!form.reportValidity())return;
    viewActions.setBusy(true);
    try{const repair=!account&&viewActions.identityNeedsBattleTag();viewState.session=await viewActions.api(repair?'/api/session/identity':'/api/session',repair?{name}:account?{role}:{name,role});viewActions.saveIdentity(viewState.session);viewState.identityNotice='';history.replaceState(null,'',viewState.selectedRoomId?viewActions.roomURL(viewState.selectedRoomId):viewActions.hallURL());if(viewState.selectedRoomId)await viewActions.enterRoom(viewState.selectedRoomId);else{await viewActions.refreshRooms();viewActions.render();}}
    catch(err){viewActions.render();viewActions.toast(err.message,true);}finally{viewActions.setBusy(false);}return;
  }
  if(form.id==='join-room-form'){await viewActions.enterRoom(String(data.get('roomId')).trim());return;}
  if(form.id==='create-room-form'){viewActions.setBusy(true);try{const result=await viewActions.api('/api/rooms',{title:data.get('title'),plannedRounds:Number(data.get('plannedRounds')),baseScores:Array.from({length:8},(_,i)=>Number(data.get('score'+i))),orderBasis:'total',settings:{skunkDamageMode:'single',pregameConfirmationVersion:1,postgameConfirmationVersion:1,...(viewState.serverInfo.fullCompanionTestOnly?{betaTest:true}:{})}});await viewActions.enterRoom(result.room.id);viewActions.toast(result.room.betaTest?.fullCompanionTest?'八人伴侣测试房已创建，等待八名真人入座':result.room.betaTest?.enabled?'测试房已创建，请先入座，再补齐人机开始':'房间已创建，等待八名选手入座');}catch(err){viewActions.toast(err.message,true);}finally{viewActions.setBusy(false);}return;}
  if(form.classList.contains('seat-edit-form')){if(await viewActions.act('set_seat',{seat:Number(form.dataset.seat),name:String(data.get('name')).trim()},'座位名字已保存'))viewActions.clearFormDraft(form);return;}
  if(form.classList.contains('seat-action-form')){if(await viewActions.act(form.dataset.restore==='1'?'restore_player':'move_seat',{playerId:form.dataset.player,seat:Number(data.get('seat'))},form.dataset.restore==='1'?'已恢复入场，等待选手重新连接':'座位已更新'))viewActions.clearFormDraft(form);return;}
  if(form.classList.contains('rename-form')){const name=String(data.get('name')).trim();const result=await viewActions.act('rename',{playerId:form.dataset.player,name});if(result){viewState.formDrafts.delete(viewActions.formDraftKey(form));viewState.nameEditor=null;viewActions.render();viewActions.toast('名字已更新');}return;}
  if(form.classList.contains('adjust-form')){if(await viewActions.act('adjust',{playerId:form.dataset.player,value:Number(data.get('value')),note:data.get('note')},'裁判修正已保存'))viewActions.clearFormDraft(form);return;}
  if(form.id==='rooster-survivors-form'){const event=(viewState.room.current.combatEvents||[]).find(item=>item.id===form.dataset.event);if(!event||!viewActions.isJudge())return;if(await viewActions.act('record_combat',{killerId:event.killerId,victimId:event.victimId,gameRound:event.gameRound,damage:event.damage??null,lethal:true,alivePlayerIds:data.getAll('alivePlayerIds')},'回合结束后的存活名单已更新，请重新核对局后结果'))document.getElementById('skill-dialog').close();return;}
  if(form.id==='pufferfish-order-form'){viewActions.syncPufferfishOrder(form);if(!form.reportValidity())return;const rankings=[...form.querySelectorAll('[data-pufferfish-rank]')].map(field=>field.value);if(await viewActions.act('record_pufferfish_order',{rankings},'爆炸前名次已确认，幸存者继续比赛，其余出局顺序已登记'))viewActions.clearFormDraft(form);return;}
  if(form.id==='combat-form'){if(await viewActions.act('record_combat',{killerId:data.get('killerId'),victimId:data.get('victimId'),gameRound:Number(data.get('gameRound')),damage:data.get('damage')===''?null:Number(data.get('damage')),lethal:form.elements.lethal.checked},'关键战斗已记录'))viewActions.clearFormDraft(form);return;}
  if(form.id==='hawk-armor-form'){if(!form.reportValidity())return;if(await viewActions.act('declare_hawk_armor',{requestId:form.dataset.request,payload:viewActions.readSkillPayload(form)},'初始护甲已登记，等待裁判核对'))document.getElementById('skill-dialog').close();return;}
  if(form.classList.contains('player-combat-form')){
    const targetId=data.get('combatTargetId'),mine=viewActions.myPlayer()?.id,effective=Number(form.dataset.effectiveRole),death=data.get('outcome')==='death';
    const killerId=[viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(effective)?form.dataset.combatSubject||mine:effective===viewActions.legacyRoleIdForAnimal('white-wolf')?death?targetId:mine:data.get('killerId'),victimId=effective===viewActions.legacyRoleIdForAnimal('white-wolf')?death?mine:targetId:targetId;
    if(await viewActions.act('record_combat',{skillRequestId:form.dataset.skill,killerId,victimId,gameRound:Number(data.get('gameRound')),lethal:true,damage:null,...(effective===viewActions.legacyRoleIdForAnimal('rooster')&&data.get('specifyAlivePlayers')?{alivePlayerIds:data.getAll('alivePlayerIds')}: {})},'击杀记录已提交，等待裁判核对'))viewActions.clearFormDraft(form);
    return;
  }
  if(form.classList.contains('quick-skill-review')){await viewActions.submitQuickReview(form,data);return;}
  if(form.classList.contains('skill-battle-form')){await viewActions.submitSkillBattle(form,data);return;}
  if(form.id==='judge-skill-edit-form'){if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('monkey'))viewActions.syncPredictions(form);if(!form.reportValidity())return;const payload=viewActions.readSkillRevisionPayload(form);const result=await viewActions.act('revise_skill',{requestId:form.dataset.request,payload,note:'裁判修改本局技能申报'},'技能申报已修改并同步');if(result)document.getElementById('skill-dialog').close();return;}
  if(form.id==='skill-form'||form.id==='review-skill-form'){if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('monkey'))viewActions.syncPredictions(form);if(!form.reportValidity())return;const review=form.id==='review-skill-form';const god=form.dataset.actorType==='god';const result=review?await viewActions.confirmSkillRequest(form.dataset.request,viewActions.readSkillPayload(form),data.get('judgeNote')||''):await viewActions.act(god?'request_god_skill':'request_skill',{payload:viewActions.readSkillPayload(form)});if(result&&!review){document.getElementById('skill-dialog').close();const latest=(viewState.room.current.skills||[]).filter(request=>god?viewActions.isGodSkill(request):!viewActions.isGodSkill(request)&&request.playerId===viewActions.myPlayer()?.id).at(-1);viewActions.toast(latest?.automaticReason==='score_only'?'技能已自动确认，将在结算时计算':'已通知裁判，技能详情仅你和裁判可见');}return;}
});
}
// @tournament-end
