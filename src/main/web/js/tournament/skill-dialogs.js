/* Tournament feature: skill-dialogs. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":415,"kind":"declaration","name":"judgeSkillFields"}

export function judgeSkillFields(request,roleId,review=false){
  if(Number(roleId)!==viewActions.legacyRoleIdForAnimal('viper'))return viewActions.skillFields(roleId,request.payload||{},review,request.playerId,viewActions.isGodSkill(request));
  const payload=request.payload||{},rawHits=Array.isArray(payload.hits)&&payload.hits.length?payload.hits:[{gameRound:payload.gameRound,targetRank:payload.targetRank,targetId:payload.targetId}],
    targetRequired=request.status==='approved'&&viewState.room.phase!=='pregame',
    god=viewActions.isGodSkill(request);
  return `<fieldset class="judge-poison-hits"><legend>毒液数字与实际目标</legend><p class="field-help">可逐组修改回合、当时名次和实际作用选手。目标按该回合名次核对，熊可以作为事实目标，但命中熊不产生分数。</p>${rawHits.map((hit,index)=>`<div class="judge-poison-hit" data-poison-hit="${index}"><strong>第 ${index+1} 组</strong><div class="two-fields"><label class="field-label">触发回合<input name="poisonRound${index}" type="number" min="1" max="99" value="${viewActions.escapeHTML(hit.gameRound??'')}" required></label><label class="field-label">当时名次<input name="poisonRank${index}" type="number" min="1" max="8" value="${viewActions.escapeHTML(hit.targetRank??'')}" required></label></div><label class="field-label">实际作用选手<select name="poisonTarget${index}" ${targetRequired?'required':''} data-poison-target>${viewActions.skillTargetPlayerOptions(13,{gameRound:hit.gameRound},hit.targetId||'',[],targetRequired?'选择实际目标（可包含熊）':'指定回合后再由裁判确认')}</select></label></div>`).join('')}</fieldset><p class="field-help">${god?'共生技能的目标仍按上帝借用的技能规则校验。':''}保存后会重新计算这项技能的状态与结算明细。</p>`;
}
// @tournament-end

// @tournament-source {"order":416,"kind":"declaration","name":"openJudgeSkillEditDialog"}

export function openJudgeSkillEditDialog(requestId){
  if(!viewActions.isJudge())return;
  const request=(viewState.room.current.skills||[]).find(item=>item.id===requestId);
  if(!request||!viewActions.canEditSkillDeclaration(request)){viewActions.toast('当前技能已锁定，无法修改',true);return;}
  const originalId=Number(request.roleId), copied=Number(request.payload?.copiedRoleId||0);
  const roleId=originalId===viewActions.legacyRoleIdForAnimal('parrot')&&request.kind==='use'&&copied?copied:originalId;
  const role=viewActions.roleById(roleId);
  if(!role){viewActions.toast('无法识别这项技能的编辑字段',true);return;}
  const dialog=document.getElementById('skill-dialog');
  const reviewFields=roleId===viewActions.legacyRoleIdForAnimal('fox')||request.status==='approved'&&roleId===viewActions.legacyRoleIdForAnimal('rabbit');
  dialog.innerHTML=`<form id="judge-skill-edit-form" data-request="${request.id}" data-version="${request.revision??0}" data-effective-role="${roleId}" data-original-role="${originalId}" data-copied-role="${copied||''}" data-actor-type="${viewActions.isGodSkill(request)?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">JUDGE EDIT</p><h2 id="skill-dialog-title">编辑 ${viewActions.escapeHTML(role.name)} · ${viewActions.escapeHTML(role.skill)}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能编辑">×</button></div><div class="dialog-body"><p class="panel-description">修改本局技能的目标、申报回合或其他声明参数。保存后会立即同步相关页面；需要重新确认的协作会自动回到待确认状态。</p>${viewActions.judgeSkillFields(request,roleId,reviewFields)}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存修改</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);viewActions.syncWolfTargets(dialog.querySelector('form'));if(roleId===viewActions.legacyRoleIdForAnimal('peacock'))viewActions.syncPeacockRounds(dialog.querySelector('form'));if(roleId===viewActions.legacyRoleIdForAnimal('monkey'))viewActions.syncPredictions(dialog.querySelector('form'));dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":417,"kind":"declaration","name":"withdrawSkillRequest"}


export async function withdrawSkillRequest(requestId){
  const request=viewState.room?.current.skills.find(item=>item.id===requestId);
  if(!request||!viewActions.canWithdrawSkill(request)){viewActions.toast('只有本人可以在最终开局前撤回赛前声明',true);return;}
  const predictions=Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('monkey')&&(request.kind||request.payload?.mode)!=='copy'?request.payload?.predictions:null;
  const id=viewState.room.id,round=viewState.room.roundNumber,god=viewActions.isGodSkill(request);
  const result=await viewActions.act('withdraw_skill',{requestId});
  if(!result||viewState.room?.id!==id||viewState.room.roundNumber!==round||viewState.room.phase!=='pregame')return;
  document.getElementById('skill-dialog').close();
  viewActions.toast('赛前声明已撤回，请重新选择');
  viewActions.openSkillDialog(undefined,god);
  if(predictions){
    const form=document.getElementById('skill-dialog').querySelector('form');
    for(const row of form?.querySelectorAll('.prediction-row')||[]){const prediction=predictions.find(item=>item.playerId===row.dataset.predictionPlayer);row.querySelectorAll('[data-prediction-rank]').forEach(field=>field.checked=Number(field.value)===Number(prediction?.rank));}
    viewActions.syncPredictions(form);
  }
}
// @tournament-end

// @tournament-source {"order":448,"kind":"declaration","name":"focusGodBorrowing"}

export function focusGodBorrowing(){
  if(!viewActions.isJudge())return false;
  const form=document.getElementById('god-role-form'),field=form?.querySelector('select[name="roleId"]');
  if(!field||field.disabled)return false;
  form.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
  field.focus({preventScroll:true});
  return true;
}
// @tournament-end

// @tournament-source {"order":449,"kind":"declaration","name":"openSkillDialog"}

export function openSkillDialog(requestId,god=false){
  if(god&&!requestId&&!viewState.room?.current.god?.borrowedRoleId&&viewActions.focusGodBorrowing())return;
  viewActions.legacyOpenSkillDialog(requestId,god);
  viewActions.syncWolfTargets(document.getElementById('skill-dialog').querySelector('form'));
  const birdForm=document.getElementById('skill-dialog').querySelector('form');if(Number(birdForm?.dataset?.effectiveRole)===viewActions.legacyRoleIdForAnimal('peacock'))viewActions.syncPeacockRounds(birdForm);
  viewActions.enhancePlayerPickers(document.getElementById('skill-dialog'));
  if(viewState.room?.demo?.mode==='player')viewState.demoGuide?.playerSkillOpened(birdForm);
  if(requestId&&viewState.room.workflowVersion===2&&viewState.room.phase==='pregame'){const form=document.getElementById('review-skill-form');if(form){form.querySelector('input[name="executionConfirmed"]').closest('label').innerHTML='<input name="executionConfirmed" type="checkbox" required>已核对赛前声明、目标与执行安排';form.querySelector('button[type="submit"]').textContent='确认赛前声明';}}
  if(!requestId)return;
  const request=viewState.room.current.skills.find(r=>r.id===requestId);const dialog=document.getElementById('skill-dialog');
  if(request.runtimeEffect?.reflectionCount)dialog.querySelector('.skill-rule').insertAdjacentHTML('afterend',`${viewActions.skillChoiceMarkup(request)}${request.conditionReviewRequired?'<p class="notice-card">实际作用人已变化，请重新核对该选手的上本金币条件。</p>':''}`);
  if(viewActions.executionSkillRequest(request)){
    const form=document.getElementById('review-skill-form');
    form.querySelector('input[name="executionConfirmed"]')?.closest('label').remove();
    form.querySelector('button[type="submit"]').textContent='确认收到并通知';
  }
  dialog.querySelector('.dialog-body').insertAdjacentHTML('beforeend',`<div id="skill-evidence-state" data-request="${requestId}">${viewActions.repliesMarkup(request)}</div>`);
  viewActions.refreshEvidenceDialog();
}
// @tournament-end

// @tournament-source {"order":450,"kind":"declaration","name":"refreshEvidenceDialog"}

export function refreshEvidenceDialog(){
  const dialog=document.getElementById('skill-dialog');if(!dialog.open)return;
  // The guide owns the preview's lifecycle; it uses another player's view.
  if(viewState.room?.demo&&dialog.dataset.demoPreview)return;
  const form=dialog.querySelector('form');const requestId=form?.dataset.request;
  if(requestId&&!viewState.room?.current.skills.some(r=>r.id===requestId)){dialog.close();viewActions.toast('本项技能已结束，请查看当前局');return;}
  if(requestId&&viewState.room.current.skills.find(r=>r.id===requestId)?.status==='rejected'){dialog.close();viewActions.toast('本项声明已撤回或退回，请查看当前准备状态');return;}
  if(form?.id==='viper-target-form'&&viewState.room.current.skills.find(r=>r.id===requestId)?.executionStatus==='confirmed'){dialog.close();return;}
  if(form?.id==='skill-form'&&(form.dataset.actorType==='god'?!viewActions.godSkillAllowed(Number(form.dataset.effectiveRole)):viewState.room?.workflowVersion===2&&!viewActions.skillStages(Number(form.dataset.effectiveRole)).includes(viewActions.skillPhase()))){dialog.close();viewActions.toast('比赛已进入下一阶段，请查看当前技能时机');return;}
  const panel=document.getElementById('skill-evidence-state');if(!panel)return;
  const request=viewState.room?.current.skills.find(r=>r.id===panel.dataset.request);if(!request||request.visibility==='status'){document.getElementById('skill-dialog').close();viewActions.toast('本项技能已结束，请查看当前局');return;}
  panel.innerHTML=viewActions.repliesMarkup(request);
  const confirm=document.querySelector('#review-skill-form button[type="submit"]');if(confirm)confirm.disabled=!!request.evidenceRequired&&viewActions.evidenceMissing(request).length>0;
  const review=document.getElementById('review-skill-form');if(review&&request.status!=='pending'){document.getElementById('skill-dialog').close();return;}
  const group=dialog.querySelector('.evidence-for-fields');if(group){const ids=viewActions.skillEvidencePlayers(request);if(group.dataset.recipients!==ids.join(',')){const checked=new Set([...group.querySelectorAll('input:checked')].map(input=>input.value));group.dataset.recipients=ids.join(',');group.innerHTML=viewActions.judgeEvidenceMarkup(ids,checked);}}
  viewActions.enhancePlayerPickers(dialog);
}
// @tournament-end

// @tournament-source {"order":451,"kind":"declaration","name":"openReplyDialog"}

export function openReplyDialog(requestId){
  const request=viewState.room.current.skills.find(r=>r.id===requestId),mine=viewActions.myPlayer()?.id;
  const allowed=request&&(viewActions.isJudge()||request.visibility==='collaboration'||request.visibility==='full'&&!viewActions.isGodSkill(request)&&request.playerId===mine);
  if(!allowed){viewActions.toast('本项技能详情仅本人、裁判和指定截图协作者可见',true);return;}
  const dialog=document.getElementById('skill-dialog'),collaborating=request.visibility==='collaboration';
  const recipients=viewActions.skillEvidencePlayers(request);
  const judgeEvidence=viewActions.isJudge()?`<fieldset class="evidence-for-fields">${viewActions.judgeEvidenceMarkup(recipients,new Set(recipients))}</fieldset>`:'';
  dialog.innerHTML=`<form id="skill-reply-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">SKILL REPLY</p><h2 id="skill-dialog-title">回复与截图</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭回复窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${viewActions.escapeHTML(collaborating?request.collaborationPrompt||'请向裁判提交所需截图':viewActions.skillActorName(request)+' · '+viewActions.requestSummary(request))}</p><div id="skill-evidence-state" data-request="${requestId}">${viewActions.repliesMarkup(request)}</div><div class="reply-form"><label>回复说明<textarea name="note" maxlength="1000" placeholder="请描述截图中的阵容或执行结果"></textarea></label><label>上传截图<input type="file" name="screenshots" accept="image/png,image/jpeg,image/webp" multiple></label>${judgeEvidence}<p class="field-help">最多 4 张，每张不超过 6 MB。回复只向本人、裁判及必要协作者展示。</p><div id="reply-preview" class="reply-attachments"></div><p id="reply-error" class="form-error" role="alert"></p></div></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">稍后回复</button><button class="button gold" data-submit type="submit">发送回复与截图</button></div></form>`;
  if(request.collaboration){
    dialog.querySelector('#skill-dialog-title').textContent=viewActions.isJudge()?'上传观战截图':'提交协作截图';
    dialog.querySelector('textarea[name="note"]')?.closest('label').remove();
    dialog.querySelector('input[name="screenshots"]').required=true;
    dialog.querySelector('button[type="submit"]').textContent='提交截图';
  }
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":452,"kind":"declaration","name":"openSkillNotificationDialog"}

export function openSkillNotificationDialog(requestId){
  const request=viewState.room.current.skills.find(item=>item.id===requestId);if(!request||!viewActions.canNotifySkill(request))return;
  const effective=Number(request.payload?.copiedRoleId||request.roleId);
  const globalNotice=[viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('pangolin')].includes(effective)&&!request.payload?.targetId;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="skill-notification-form" data-request="${requestId}" data-version="${request.revision??0}" data-receipt="${viewActions.executionSkillRequest(request)}"><div class="dialog-heading"><div><p class="eyebrow muted">PLAYER COOPERATION</p><h2 id="skill-dialog-title">通知选手完成要求</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭通知窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${viewActions.escapeHTML(viewActions.skillActorName(request))} · ${viewActions.escapeHTML(viewActions.roleById(effective)?.brief||'')}</p>${viewActions.skillChoiceMarkup(request)}<label class="checkbox-label"><input name="requireEvidence" type="checkbox">需要选手截图或裁判观战截图</label><p class="field-help">${globalNotice?'通知后可在协作台查看等待确认和已确认的选手。相关选手全部确认收到后自动完成；若要求截图，则另行核验。':'通知仅发给相关选手；发起者会立即收到“裁判已收到”的反馈。目标确认收到后，进入对局再由裁判确认实际执行。'}</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>确认收到并通知</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":453,"kind":"declaration","name":"openSkillNotificationConfirmationDialog"}

export function openSkillNotificationConfirmationDialog(requestId){
  const request=viewState.room?.current.skills.find(item=>item.id===requestId),collaboration=request?.collaboration;
  if(!(viewActions.isJudge()||request&&!viewActions.isGodSkill(request)&&request.playerId===viewActions.myPlayer()?.id)||!['pregame','playing','postgame','settlement'].includes(viewState.room?.phase)||!['pending','approved'].includes(request?.status)||!collaboration?.playerIds?.length||collaboration.completedAt||collaboration.judgeNotificationConfirmation)return;
  const missing=collaboration.playerIds.filter(id=>!collaboration.acknowledgedPlayerIds?.includes(id));
  if(!missing.length)return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="skill-notification-confirmation-form" data-request="${viewActions.escapeHTML(requestId)}" data-room="${viewActions.escapeHTML(viewState.room.id)}" data-round="${viewState.room.roundNumber}" data-notified="${viewActions.escapeHTML(collaboration.notifiedAt||'')}" data-evidence-revision="${request.evidenceRevision??0}"><div class="dialog-heading"><div><p class="eyebrow muted">SKILL / NOTIFICATION</p><h2 id="skill-dialog-title">确认全部选手已知晓</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭确认窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${viewActions.escapeHTML(viewActions.skillActorName(request))} · ${viewActions.escapeHTML(viewActions.roleById(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId)?.skill||'技能通知')}</p><p class="panel-description">尚未点击收到：${viewActions.escapeHTML(missing.map(viewActions.playerName).join('、'))}。</p><p class="field-help">请先向所有相关选手说明技能要求。确认后可继续比赛；需要核验截图或实际执行的技能，仍须完成相应核对。</p><label class="checkbox-label"><input type="checkbox" name="allPlayersInformed" required>我已确认所有相关选手均已知晓本次技能要求</label></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button type="submit" class="button gold" data-submit>确认全部已知晓</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":454,"kind":"declaration","name":"submitSkillNotificationConfirmation"}

export async function submitSkillNotificationConfirmation(form,data){
  const request=viewState.room?.current.skills.find(item=>item.id===form.dataset.request);
  if(!(viewActions.isJudge()||request&&!viewActions.isGodSkill(request)&&request.playerId===viewActions.myPlayer()?.id)||data.get('allPlayersInformed')!=='on')return;
  if(viewState.room?.id!==form.dataset.room||viewState.room?.roundNumber!==Number(form.dataset.round)||!request||request.status==='rejected'||(request.collaboration?.notifiedAt||'')!==form.dataset.notified||(request.evidenceRevision??0)!==Number(form.dataset.evidenceRevision)){
    viewActions.toast('技能通知已变更，请重新查看后确认',true);return;
  }
  if(await viewActions.act('confirm_skill_notification',{requestId:request.id,allPlayersInformed:true},'已确认所有相关选手知晓'))document.getElementById('skill-dialog').close();
}
// @tournament-end

// @tournament-source {"order":455,"kind":"declaration","name":"receiveSkillRequest"}

export async function receiveSkillRequest(requestId,payload){
  const request=viewState.room.current.skills.find(item=>item.id===requestId);if(!viewActions.isJudge()||request?.status!=='pending')return;
  const effective=Number(request.payload?.copiedRoleId||request.roleId),legacyRabbit=effective===viewActions.legacyRoleIdForAnimal('rabbit')&&!!(payload?.targetId??request.payload?.targetId);
  if(legacyRabbit&&typeof payload?.canUpgrade!=='boolean'&&typeof request.payload?.canUpgrade!=='boolean'){viewActions.openSkillDialog(requestId);return;}
  const result=await viewActions.act('acknowledge_skill',{requestId,...(payload?{payload}:{})});
  if(result){document.getElementById('skill-dialog').close();const updated=viewState.room.current.skills.find(item=>item.id===requestId);viewActions.toast(updated?.collaboration?.playerIds?.length?'已确认收到，已自动通知相关选手':'已确认收到，选手会即时看到反馈');}
  return result;
}
// @tournament-end

// @tournament-source {"order":456,"kind":"declaration","name":"confirmSkillRequest"}

export async function confirmSkillRequest(requestId,payload,note=''){
  let request=viewState.room.current.skills.find(item=>item.id===requestId);if(!viewActions.isJudge()||request?.status!=='pending')return;
  if(viewActions.executionSkillRequest(request))return viewActions.receiveSkillRequest(requestId,payload);
  const effective=Number(request.payload?.copiedRoleId||request.roleId),rank=viewState.room.current.rankings.indexOf(request.playerId)+1,copy=(request.kind??request.payload?.mode)==='copy';
  // Approving the copy itself must not be treated as approving the copied
  // ability. A copied rabbit gets its own later global declaration; only
  // saved single-target declarations still need a gold-condition review.
  if(!copy&&(effective===viewActions.legacyRoleIdForAnimal('rabbit')&&(payload?.targetId??request.payload?.targetId)&&typeof payload?.canUpgrade!=='boolean'&&typeof request.payload?.canUpgrade!=='boolean'||!payload&&effective===viewActions.legacyRoleIdForAnimal('elephant')&&!request.payload?.rank&&rank<4)){viewActions.openSkillDialog(requestId);return;}
  if(viewActions.canNotifySkill(request)){
    if(payload){const revised={...payload};delete revised.canUpgrade;if(!await viewActions.act('revise_skill',{requestId,payload:revised,...viewActions.skillRevisionFields(null,requestId)}))return;request=viewState.room.current.skills.find(item=>item.id===requestId);}
    if(!await viewActions.act('notify_skill',{requestId,requireEvidence:false}))return;
  }
  const result=await viewActions.act('resolve_skill',{requestId,approved:true,note,...(payload?{payload}:{})});
  if(result){document.getElementById('skill-dialog').close();viewActions.toast(viewActions.collaborationMissing(viewState.room.current.skills.find(item=>item.id===requestId)||{}).length?'已确认发动，等待相关选手完成要求':'技能发动完成');}
  return result;
}
// @tournament-end

// @tournament-source {"order":457,"kind":"declaration","name":"openViperTargetDialog"}

export function openViperTargetDialog(requestId){
  const request=viewState.room.current.skills.find(r=>r.id===requestId);if(!request)return;
  const hits=request.payload.hits||[request.payload];const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="viper-target-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">VIPER / TARGET CONFIRMATION</p><h2 id="skill-dialog-title">确认毒液对应玩家</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭目标确认窗口">×</button></div><div class="dialog-body"><p class="panel-description">按指定回合当时的名次确认，赛前已经确认的数字保持不变。候选名单包含全部在场选手：巨型免疫的选手也可以如实补录，命中时本次毒液不产生分数变化。</p>${hits.map((hit,i)=>`<label class="field-label" for="viper-hit-${i}">第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名</label><select id="viper-hit-${i}" name="target${i}" required>${viewActions.skillTargetPlayerOptions(13,hit,hit.targetId||'',[],'选择当时对应的玩家')}</select>`).join('')}<label class="checkbox-label"><input name="checked" type="checkbox" required>已核对该回合的实际排名</label></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">确认玩家，完成毒液记录</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":458,"kind":"declaration","name":"openPandaAdjudicationDialog"}

export function openPandaAdjudicationDialog(requestId){
  const request=viewState.room.current.skills.find(r=>r.id===requestId);if(!request||!viewActions.isJudge())return;
  const payload=request.payload||{};const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="panda-adjudication-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">PANDA / REFEREE RULING</p><h2 id="skill-dialog-title">补充团宠裁定</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭团宠裁定窗口">×</button></div><div class="dialog-body"><p class="panel-description">默认按最终名次自动计分，同回合淘汰也按名次判断先后。仅在裁判确认同时出局或需要明确裁定时补充。</p><fieldset class="judge-evidence"><legend>与 ${viewActions.escapeHTML(viewActions.playerName(request.playerId))} 同时淘汰的其他选手</legend>${viewState.room.players.filter(p=>p.id!==request.playerId).map(p=>`<label class="checkbox-label"><input type="checkbox" name="simultaneousPlayerIds" value="${p.id}" ${payload.simultaneousPlayerIds?.includes(p.id)?'checked':''}>${viewActions.escapeHTML(p.name)}</label>`).join('')}</fieldset><p class="field-help">勾选的选手本次团宠默认计 0 分，可在下方明确加减分；未勾选者按名次自动计算。</p><p class="field-help">团宠发动者自身仅在吃鸡时额外 +1 分，无需时点修正。</p><div class="panda-rulings">${viewState.room.players.filter(p=>p.id!==request.playerId).map(p=>{const override=payload.overrides?.find(item=>item.playerId===p.id);return `<label>${viewActions.escapeHTML(p.name)}<select name="delta-${p.id}"><option value="" ${!override?'selected':''}>自动计算</option>${[-1,0,1].map(delta=>`<option value="${delta}" ${override?.delta===delta?'selected':''}>${viewActions.signed(delta)} 分</option>`).join('')}</select></label>`;}).join('')}</div><label class="field-label" for="panda-note">裁定说明</label><textarea id="panda-note" name="note" maxlength="300" placeholder="例如：两名选手与熊猫同时出局，本次团宠计 0 分"></textarea><label class="checkbox-label"><input type="checkbox" required>已核对实际淘汰时点与计分归属</label></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存团宠裁定</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":482,"kind":"declaration","name":"submitQuickReview"}


export async function submitQuickReview(form,data){
  const request=viewState.room.current.skills.find(r=>r.id===form.dataset.request);
  if(!request||!viewActions.isJudge()||request.status!=='pending')return;
  const edited=viewActions.readSkillPayload(form),payload={...request.payload,...edited};
  if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('viper')&&request.payload?.hits){
    delete payload.gameRound;delete payload.targetRank;delete payload.targetId;
    payload.hits=request.payload.hits.map(hit=>({...hit,...(edited.targetId?{targetId:edited.targetId}:{})}));
  }
  const result=await viewActions.act('resolve_skill',{requestId:request.id,approved:true,note:data.get('judgeNote')||'',payload});
  if(result){viewActions.clearFormDraft(form);viewActions.toast('技能已快速确认');}
}
// @tournament-end
