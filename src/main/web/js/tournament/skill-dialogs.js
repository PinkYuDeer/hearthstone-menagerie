/* Tournament feature: skill-dialogs. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

export function openJudgeSkillEditDialog(requestId){
  if(!viewActions.isJudge())return;
  const request=(viewState.room.current.skills||[]).find(item=>item.id===requestId);
  if(!request||!viewActions.canEditSkillDeclaration(request)){viewActions.toast('当前技能已锁定，无法修改',true);return;}
  const originalId=Number(request.roleId),copied=request.kind!=='copy'&&request.payload?.copiedRoleId?viewActions.requestEffectiveRoleId(request):'';
  const roleId=viewActions.requestEffectiveRoleId(request),role=viewActions.roleById(roleId);
  if(!role){viewActions.toast('无法识别这项技能的编辑字段',true);return;}
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="judge-skill-edit-form" data-request="${request.id}" data-version="${request.revision??0}" data-effective-role="${roleId}" data-original-role="${originalId}" data-copied-role="${copied}" data-actor-type="${viewActions.isGodSkill(request)?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">JUDGE EDIT</p><h2 id="skill-dialog-title">编辑 ${viewActions.escapeHTML(role.name)} · ${viewActions.escapeHTML(role.skill)}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能编辑">×</button></div><div class="dialog-body"><p class="panel-description">修改本局技能的目标、申报回合或其他声明参数。保存后会立即同步相关页面；需要重新确认的协作会自动回到待确认状态。</p>${viewActions.skillFields(roleId,request.payload||{},{actorId:request.playerId})}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存修改</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);viewActions.syncSkillForm(dialog.querySelector('form'));dialog.showModal();
}

// The judge revokes an accepted declaration (resolve_skill approved:false) with a stated reason;
// the server withdraws a copy's dependents with it. A God declaration belongs to the current God.
export function canRevokeSkill(request){
  const automaticScoreOnly=request?.automatic&&request.automaticReason==='score_only';
  return viewActions.isJudge()&&!!request&&['pregame','playing','postgame'].includes(viewState.room?.phase)&&['approved','pending'].includes(request.status)&&!request.withdrawnAt&&(!request.automatic||automaticScoreOnly)&&(!viewActions.isGodSkill(request)||viewActions.isCurrentGod());
}
export function openRevokeSkillDialog(requestId){
  const request=(viewState.room.current.skills||[]).find(item=>item.id===requestId);
  if(!viewActions.canRevokeSkill(request)){viewActions.toast('这项声明当前无法撤销',true);return;}
  const role=viewActions.roleById(viewActions.requestEffectiveRoleId(request));
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="revoke-skill-form" data-request="${viewActions.escapeHTML(request.id)}"><div class="dialog-heading"><div><p class="eyebrow muted">JUDGE REVOKE</p><h2 id="skill-dialog-title">撤销 ${viewActions.escapeHTML(viewActions.skillActorName(request))} · ${viewActions.escapeHTML(role?.skill||'技能')}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭撤销窗口">×</button></div><div class="dialog-body"><p class="panel-description">撤销后这项声明不再生效，结算重新推导；复制这项声明的连带声明由服务器一并撤回。</p><label class="field-label" for="revoke-note">撤销说明</label><textarea id="revoke-note" name="note" maxlength="500" required placeholder="例如：目标不符合规则，已与选手核对"></textarea></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button danger" data-submit type="submit">撤销声明</button></div></form>`;
  dialog.showModal();
}

export async function withdrawSkillRequest(requestId){
  const request=viewState.room?.current.skills.find(item=>item.id===requestId);
  if(!request||!viewActions.canWithdrawSkill(request)){viewActions.toast('只有本人可以在最终开局前撤回赛前声明',true);return;}
  const id=viewState.room.id,round=viewState.room.roundNumber,god=viewActions.isGodSkill(request),previous={...(request.payload||{})};
  const result=await viewActions.act('withdraw_skill',{requestId});
  if(!result||viewState.room?.id!==id||viewState.room.roundNumber!==round||viewState.room.phase!=='pregame')return;
  document.getElementById('skill-dialog').close();
  viewActions.toast('赛前声明已撤回，请重新选择');
  // The new form starts from the withdrawn choice, so a change is one edit away.
  delete previous.mode;delete previous.copiedRoleId;
  viewActions.openSkillDialog(god,request.kind==='copy'?{}:previous);
}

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

export function openSkillDialog(god=false,payload={}){
  if(god&&!viewState.room?.current.god?.borrowedRoleId&&viewActions.focusGodBorrowing())return;
  viewActions.openDeclarationDialog(god,payload);
  const dialog=document.getElementById('skill-dialog'),form=dialog.querySelector('#skill-form');
  viewActions.syncSkillForm(form);
  viewActions.enhancePlayerPickers(dialog);
  if(viewState.room?.demo?.mode==='player')viewState.demoGuide?.playerSkillOpened(form);
}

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
  const effective=viewActions.requestEffectiveRoleId(request);
  const globalNotice=viewActions.declarationForm(effective)?.execution?.notice==='global'&&!request.payload?.targetId;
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

export function openViperTargetDialog(requestId){
  const request=viewState.room.current.skills.find(r=>r.id===requestId);if(!request)return;
  const fields=viewActions.viperTargetMarkup(request);if(!fields)return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="viper-target-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">VIPER / TARGET CONFIRMATION</p><h2 id="skill-dialog-title">确认毒液对应玩家</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭目标确认窗口">×</button></div><div class="dialog-body"><p class="panel-description">按指定回合当时的名次确认，赛前已经确认的数字保持不变。候选名单包含全部在场选手：巨型免疫的选手也可以如实补录，命中时本次毒液不产生分数变化。</p>${fields}<label class="checkbox-label"><input name="checked" type="checkbox" required>已核对该回合的实际排名</label></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">确认玩家，完成毒液记录</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}

// @tournament-source {"order":458,"kind":"declaration","name":"openPandaAdjudicationDialog"}

export function openPandaAdjudicationDialog(requestId){
  const request=viewState.room.current.skills.find(r=>r.id===requestId);if(!request||!viewActions.isJudge())return;
  const payload=request.payload||{};const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="panda-adjudication-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">PANDA / REFEREE RULING</p><h2 id="skill-dialog-title">补充团宠裁定</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭团宠裁定窗口">×</button></div><div class="dialog-body"><p class="panel-description">默认按最终名次自动计分，同回合淘汰也按名次判断先后。仅在裁判确认同时出局或需要明确裁定时补充。</p><fieldset class="judge-evidence"><legend>与 ${viewActions.escapeHTML(viewActions.playerName(request.playerId))} 同时淘汰的其他选手</legend>${viewState.room.players.filter(p=>p.id!==request.playerId).map(p=>`<label class="checkbox-label"><input type="checkbox" name="simultaneousPlayerIds" value="${p.id}" ${payload.simultaneousPlayerIds?.includes(p.id)?'checked':''}>${viewActions.escapeHTML(p.name)}</label>`).join('')}</fieldset><p class="field-help">勾选的选手本次团宠默认计 0 分，可在下方明确加减分；未勾选者按名次自动计算。</p><p class="field-help">团宠发动者自身仅在吃鸡时额外 +1 分，无需时点修正。</p><div class="panda-rulings">${viewState.room.players.filter(p=>p.id!==request.playerId).map(p=>{const override=payload.overrides?.find(item=>item.playerId===p.id);return `<label>${viewActions.escapeHTML(p.name)}<select name="delta-${p.id}"><option value="" ${!override?'selected':''}>自动计算</option>${[-1,0,1].map(delta=>`<option value="${delta}" ${override?.delta===delta?'selected':''}>${viewActions.signed(delta)} 分</option>`).join('')}</select></label>`;}).join('')}</div><label class="field-label" for="panda-note">裁定说明</label><textarea id="panda-note" name="note" maxlength="300" placeholder="例如：两名选手与熊猫同时出局，本次团宠计 0 分"></textarea><label class="checkbox-label"><input type="checkbox" required>已核对实际淘汰时点与计分归属</label></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存团宠裁定</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);dialog.showModal();
}
// @tournament-end

