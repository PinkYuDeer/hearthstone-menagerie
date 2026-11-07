/* Tournament feature: skill-records. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":402,"kind":"declaration","name":"skillReviewStatus"}

export function skillReviewStatus(request){
  if(request.status==='rejected')return `<span class="skill-state rejected">${request.withdrawnAt?'已撤回':'已退回'}</span>`;
  if(request.eelInterruption)return '<span class="skill-state rejected">被电鳗麻痹打断 · 次数不返还</span>';
  if(request.status==='approved'&&request.payload?.awaitingArmor)return '<span class="skill-state waiting">'+(viewState.room.phase==='pregame'?'赛前已确认 · 开局后登记护甲':'等待登记全员初始护甲')+'</span>';if(viewActions.skillRequestComplete(request))return '<span class="skill-state approved">发动完成</span>';
  const entryNotice=request.automaticReason==='entry_execution'&&[viewActions.legacyRoleIdForAnimal('pangolin'),viewActions.legacyRoleIdForAnimal('rhino')].includes(Number(request.payload?.copiedRoleId||request.roleId));
  const label=request.executionStatus==='awaiting_announcement'?'沉睡回合保密中 · 待通知全场':request.executionStatus==='conflict'?'等待裁判核对事实':request.executionStatus==='pending_evidence'?'等待完整执行事实':request.conditionReviewRequired?'等待重新核对金币条件':request.collaboration?.mode==='two_step'?viewActions.collaborationAcknowledgementMissing(request).length?'等待目标确认收到':request.collaboration.autoCompleteOnAcknowledgement?'通知已确认':viewState.room.phase==='pregame'?'赛前准备已完成':'等待裁判确认完成':viewActions.collaborationMissing(request).length?request.collaboration?.mode==='acknowledgement'?'等待目标知晓':'等待完成要求':request.status==='pending'?entryNotice?'待裁判确认已提醒全场':request.acknowledgedAt?'裁判已收到':'待裁判确认':request.executionStatus==='awaiting_target'?'等待确认目标':request.effectStatus==='awaiting_binding'?'等待共生绑定':'待裁判确认';
  return `<span class="skill-state pending">${label}</span>`;
}
// @tournament-end

// @tournament-source {"order":403,"kind":"declaration","name":"skillChoiceMarkup"}

export function skillChoiceMarkup(request,{final=false}={}){
  const p=request.payload||{},items=[],runtime=request.runtimeEffect;
  const reflected=request.kind!=='copy'&&p.mode!=='copy'&&request.status!=='rejected'&&!!(runtime?.reflectionCount||runtime?.reflectionRequestIds?.length);
  const monkey=Number(p.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('monkey')&&(request.kind||p.mode)!=='copy';
  const editable=viewActions.canEditSkillDeclaration(request);
  const add=(label,value,reflection=false,editChoice=true)=>{if(value!==undefined&&value!==null&&value!==''){const edit=editable&&!reflection&&editChoice?`<button type="button" class="skill-choice-edit" data-edit-skill="1" data-request="${request.id}" aria-label="编辑${viewActions.escapeHTML(label)}" title="编辑${viewActions.escapeHTML(label)}">编辑</button>`:'';items.push(`<div class="skill-choice${reflection?' reflection-choice':''}"><span>${viewActions.escapeHTML(label)}</span><strong>${viewActions.escapeHTML(value)}</strong>${edit}</div>`);}};
  if(request.eelInterruption&&request.status!=='rejected')add('麻痹打断',request.eelInterruption.summary,true);
  if(p.targetIds?.length)add('选择目标',p.targetIds.map(viewActions.playerName).join('、'));
  else if(p.targetId)add(request.kind==='copy'?'复制对象':reflected?'原始选择':Number(p.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('mandarin-duck')?'绑定选手':'选择目标',viewActions.playerName(p.targetId));
  if(Array.isArray(p.predictions)){
    const own=typeof viewActions.myPlayer==='function'&&!viewActions.isGodSkill(request)&&request.playerId===viewActions.myPlayer()?.id;
    const edit=editable?`<button type="button" class="skill-choice-edit" data-edit-skill="1" data-request="${request.id}" aria-label="编辑名次竞猜" title="编辑名次竞猜">编辑</button>`:'';
    items.push(`<div class="skill-choice monkey-prediction-summary"><span>${own?'我的名次竞猜':'火眼金睛 · 名次竞猜'}</span><ol>${[...p.predictions].sort((a,b)=>Number(a.rank)-Number(b.rank)).map(item=>`<li><strong>${viewActions.escapeHTML(viewActions.playerName(item.playerId))}→第 ${viewActions.escapeHTML(item.rank)} 名</strong></li>`).join('')}</ol>${edit}<small>${editable?'当局结算确认前，裁判可修正竞猜':viewState.room.phase==='pregame'?'开局前可重新选择':'赛前竞猜已锁定'}</small></div>`);
  }
  else if(monkey&&!p.winnerId&&!p.lastId)add('火眼金睛','请登记八名选手各自的不重复最终名次');
  if(!Array.isArray(p.predictions)&&p.winnerId)add('猜吃鸡',viewActions.playerName(p.winnerId));
  if(!Array.isArray(p.predictions)&&p.lastId)add('猜第八',viewActions.playerName(p.lastId));
  if(p.armorBased)add('鹰眼方向',p.armorDirection==='lower'?'限制初始护甲低于发动者的玩家':'限制初始护甲高于发动者的玩家');
  if(p.initialArmorByPlayer){add('英雄初始护甲',viewState.room.players.map(player=>`${player.name} ${p.initialArmorByPlayer[player.id]??'未登记'}`).join('、'));add('实际限制选手',runtime?.targetIds?.length?runtime.targetIds.map(viewActions.playerName).join('、'):'无');}if(p.copiedRoleId)add('复制能力',viewActions.roleById(p.copiedRoleId)?.name);
  if(p.gameRounds?.length)add('比美回合',p.gameRounds.map(round=>`第 ${round} 回合`).join('、'));
  if(p.tribes?.length||p.tribe)add('比美种族',viewActions.peacockTribes(p).join('、'));
  if(p.hits?.length)p.hits.forEach(hit=>add('数字声明',`第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名${hit.targetId?' · '+viewActions.playerName(hit.targetId):''}`));
  else{if(p.gameRound!=null)add(Number(p.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('owl')?'昼夜分界 · 黄昏':'申报回合',`第 ${p.gameRound} 回合`);if(p.targetRank!=null)add('当时名次',`第 ${p.targetRank} 名`);}
  if(p.effectiveRound!=null)add('生效回合',`第 ${p.effectiveRound} 回合`);
  if(p.rank!=null)add('淘汰名次',`第 ${p.rank} 名`);
  if(p.tavernTier!=null)add('出局或夺冠瞬间酒馆等级',`${p.tavernTier} 本`);
  if(p.canUpgrade===false)add('上本条件','无法凑足金币 · 本次失效');
  if(p.simultaneousPlayerIds?.length)add('同时淘汰',p.simultaneousPlayerIds.map(viewActions.playerName).join('、'));
  if(p.overrides?.length)add('团宠裁定',p.overrides.map(item=>`${viewActions.playerName(item.playerId)} ${viewActions.signed(item.delta)}`).join('、'));
  const effective=Number(p.copiedRoleId||request.roleId);
  if(effective===viewActions.legacyRoleIdForAnimal('lion')&&request.lionSelection==='last_survivor_at_recruit_start')add('榜单裁决对象',request.lionTargetId?viewActions.playerName(request.lionTargetId):request.lionTargetState==='not_applicable'?'本局未到生效回合':'等待完整真实榜',false,false);
  if(!p.targetId&&!p.targetIds?.length&&!(effective===viewActions.legacyRoleIdForAnimal('lion')&&request.lionSelection==='last_survivor_at_recruit_start')&&[viewActions.legacyRoleIdForAnimal('lion'),viewActions.legacyRoleIdForAnimal('mouse'),viewActions.legacyRoleIdForAnimal('deer'),viewActions.legacyRoleIdForAnimal('weasel'),viewActions.legacyRoleIdForAnimal('fox'),viewActions.legacyRoleIdForAnimal('skunk'),viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('mandarin-duck'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(effective))add('选择目标',final?'未指定':'等待裁判确认');
  if(reflected){
    if(runtime.targetIds?.length)add(effective===viewActions.legacyRoleIdForAnimal('turtle')?'实际选英雄者':'实际作用选手',runtime.targetIds.map(viewActions.playerName).join('、'),true);
    if([viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit')].includes(effective)&&runtime.restrictionReversals?.length){const flipped=effective===viewActions.legacyRoleIdForAnimal('cat')?'必须升级酒馆':'不得升级酒馆';add('反转限制',runtime.restrictionReversals.map(item=>`${viewActions.playerName(item.targetId)}：${item.reversed?flipped:'恢复原限制'}`).join('；'),true);}
    if(effective===viewActions.legacyRoleIdForAnimal('turtle')&&runtime.commandingPlayerId)add('实际指挥者',viewActions.playerName(runtime.commandingPlayerId),true);
    if((viewActions.isJudge()||final)&&runtime.reflectionLayers?.length)add('反弹顺序',runtime.reflectionLayers.map(layer=>layer.actorType==='god'?'上帝':Number(layer.roleId)===viewActions.legacyRoleIdForAnimal('parrot')?'鹦鹉':'臭鼬').join(' → '),true);
    if(runtime.immune)add('实际结果','巨型免疫 · 不生效',true);
    else if(runtime.ineffective)add('实际结果',runtime.summary||'本次未满足生效条件',true);
    else if(runtime.summary)add('执行要求',runtime.summary,true);
  }
  return items.length?`<div class="skill-choices">${items.join('')}</div>`:'';
}
// @tournament-end

// @tournament-source {"order":404,"kind":"declaration","name":"canNotifySkill"}

export function canNotifySkill(request){
  const effective=Number(request.payload?.copiedRoleId||request.roleId);
  const entryNotice=request.automaticReason==='entry_execution'&&[viewActions.legacyRoleIdForAnimal('pangolin'),viewActions.legacyRoleIdForAnimal('rhino')].includes(effective);
  return viewActions.isJudge()&&(entryNotice||!request.automatic)&&request.kind!=='copy'&&!request.collaboration&&['pending','approved'].includes(request.status)&&request.effectStatus!=='ineffective'&&(!viewActions.isGodSkill(request)||!!viewState.room.current.god?.boundPlayerId)&&[viewActions.legacyRoleIdForAnimal('lion'),viewActions.legacyRoleIdForAnimal('turtle'),viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('fox'),viewActions.legacyRoleIdForAnimal('pangolin'),viewActions.legacyRoleIdForAnimal('rhino'),viewActions.legacyRoleIdForAnimal('goshawk')].includes(effective);
}
// @tournament-end

// @tournament-source {"order":405,"kind":"declaration","name":"skillCollaborationMarkup"}

export function skillCollaborationMarkup(request){
  if(viewState.room?.demo?.mode==='player'&&viewState.room.roundNumber>=2)return '';
  const missing=viewActions.collaborationMissing(request),evidence=viewActions.evidenceMissing(request);
  const judge=viewActions.isJudge(),mine=viewActions.myPlayer()?.id,ids=judge?missing:missing.filter(id=>id===mine);
  const effectiveRole=Number(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId);
  const rabbit=effectiveRole===viewActions.legacyRoleIdForAnimal('rabbit');
  const collaboration=request.collaboration,notified=!!collaboration&&request.status!=='rejected';
  const rabbitProofAllowed=rabbit&&request.status==='approved'&&['pregame','playing','postgame'].includes(viewState.room.phase);
  const optionalRabbitProof=!judge&&rabbitProofAllowed&&(missing.includes(mine)||collaboration?.autoCompleteOnAcknowledgement&&collaboration.playerIds?.includes(mine));
  if(!notified&&!missing.length&&!evidence.length&&!optionalRabbitProof)return '';
  const requirements=request.collaboration?.prompt||request.collaborationPrompt||'按裁判要求完成执行并确认。';
  const proofFor=id=>(request.replies||[]).some(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0)&&reply.attachments?.length&&(reply.playerId===id||(reply.role==='judge'&&reply.evidenceForIds?.includes(id))));
  const verifiedRabbit=request.collaboration?.verifiedCannotUpgradePlayerIds||[];
  const upload=judge?evidence.length>0:evidence.includes(mine)||optionalRabbitProof;
  const twoStep=collaboration?.mode==='two_step',autoComplete=!!collaboration?.autoCompleteOnAcknowledgement,receiptMissing=viewActions.collaborationAcknowledgementMissing(request),waiting=twoStep?receiptMissing:missing;
  const notifiedIds=[...new Set(collaboration?.playerIds||[])],confirmation=collaboration?.judgeNotificationConfirmation;
  const unclicked=notifiedIds.filter(id=>!collaboration.acknowledgedPlayerIds?.includes(id)),confirmed=confirmation?notifiedIds.filter(id=>!unclicked.includes(id)):notifiedIds.filter(id=>!waiting.includes(id));
  const confirmationProgress=notified?`<div class="collaboration-confirmation-progress"><p class="skill-review-meta">已通知相关选手，等待确认：<strong>${waiting.length?viewActions.escapeHTML(waiting.map(viewActions.playerName).join('、')):'无'}</strong></p><p class="skill-review-meta">已确认${confirmation?'点击收到':''}：<strong>${confirmed.length?viewActions.escapeHTML(confirmed.map(viewActions.playerName).join('、')):'无'}</strong></p>${confirmation?`<p class="skill-review-meta">${confirmation.confirmedBy?.role==='player'?'发动者':'裁判'} ${viewActions.escapeHTML(confirmation.confirmedBy?.name||'')} 已确认全部知晓${unclicked.length?'；尚未点击：'+viewActions.escapeHTML(unclicked.map(viewActions.playerName).join('、')):''}。</p>`:''}</div>`:'';
  const judgeNotificationAction=(judge||!viewActions.isGodSkill(request)&&request.playerId===mine)&&notified&&['pregame','playing','postgame','settlement'].includes(viewState.room.phase)&&['pending','approved'].includes(request.status)&&unclicked.length&&!collaboration.completedAt&&!confirmation?`<button type="button" class="button gold small" data-action="confirm-skill-notification" data-request="${request.id}">确认全部已知晓</button>`:'';
  const rabbitExceptionIds=rabbitProofAllowed&&autoComplete?notifiedIds:missing;
  const rabbitExceptionActions=judge&&rabbit?rabbitExceptionIds.filter(id=>!verifiedRabbit.includes(id)&&proofFor(id)).map(id=>`<button class="button outline small" data-action="complete-skill-collaboration" data-request="${request.id}" data-player="${id}" data-cannot-upgrade="1">确认 ${viewActions.escapeHTML(viewActions.playerName(id))} 无法升级酒馆</button>`).join(''):'';
  const receiptHelp=twoStep?autoComplete?receiptMissing.length?'相关选手全部确认收到后，通知自动完成。':confirmation?'已确认全部知晓，通知已完成。':'相关选手已全部确认收到，通知已自动完成。':!receiptMissing.length?viewActions.skillRequestComplete(request)?'通知已确认，执行已完成。':viewState.room.phase==='pregame'?'通知已确认，赛前准备已完成；进入对局后由裁判确认实际执行。':'通知已确认，等待裁判确认实际执行。':'':'';
  return `<div class="collaboration-requirement"><p class="skill-review-meta">${viewActions.escapeHTML(requirements)}</p>${optionalRabbitProof?'<p class="skill-review-meta">若本回合确实无法升级酒馆，可上传截图供裁判核验。</p>':''}${confirmationProgress}${receiptHelp?`<p class="skill-review-meta">${receiptHelp}</p>`:''}${evidence.length?`<p class="skill-review-meta">${judge?'尚需截图：'+viewActions.escapeHTML(evidence.map(viewActions.playerName).join('、')):'请先提交所需截图。'}</p>`:''}${judge&&rabbit&&verifiedRabbit.length?`<p class="skill-review-meta">已核验无法升级酒馆：<strong>${viewActions.escapeHTML(verifiedRabbit.map(viewActions.playerName).join('、'))}</strong></p>`:''}<div class="collaboration-actions">${viewActions.collaborationAcknowledgeMarkup(request)}${judgeNotificationAction}${upload?`<button class="button outline small" data-action="reply-skill" data-request="${request.id}">${judge?'上传观战截图':rabbit?'上传无法升级酒馆截图':'上传所需截图'}</button>`:''}${rabbitExceptionActions}${(['acknowledgement','two_step'].includes(collaboration?.mode)?[]:ids).map(id=>`<button class="button ${judge?'gold':'outline'} small" data-action="complete-skill-collaboration" data-request="${request.id}" data-player="${id}" ${evidence.includes(id)?'disabled':''}>${judge?'确认 '+viewActions.escapeHTML(viewActions.playerName(id))+' 已完成':'我已完成要求'}</button>`).join('')}</div></div>`;
}
// @tournament-end

// @tournament-source {"order":406,"kind":"declaration","name":"compactSkillRequestMarkup"}

export function compactSkillRequestMarkup(request){
  const effective=viewActions.roleById(request.kind==='use'&&Number(request.roleId)===viewActions.legacyRoleIdForAnimal('parrot')?request.payload?.copiedRoleId:request.roleId);
  const complete=viewActions.skillRequestComplete(request),awaiting=request.executionStatus==='awaiting_target'&&request.effectStatus!=='ineffective'&&request.lionSelection!=='last_survivor_at_recruit_start';
  // A fox waiting for its actual opponent: the judge registers it here.
  const awaitingOpponent=request.lionSelection!=='last_survivor_at_recruit_start'&&(viewState.room.current?.notices||[]).some(notice=>notice.requestId===request.id&&notice.awaitingTarget&&!notice.ineffective)&&!awaiting&&viewActions.canEditSkillDeclaration(request);
  const label=Number(request.roleId)===viewActions.legacyRoleIdForAnimal('parrot')&&request.kind==='use'?`鹦鹉 → ${effective?.name} · ${effective?.skill}`:effective?.skill||'技能';
  const pending=request.status==='pending',waiting=viewActions.collaborationMissing(request).length||viewActions.evidenceMissing(request).length;
  const execution=viewActions.executionSkillRequest(request),twoStep=request.collaboration?.mode==='two_step';
  const announcement=request.executionStatus==='awaiting_announcement'&&request.status==='approved'&&['pregame','playing'].includes(viewState.room.phase)?`<button class="button gold small" data-action="announce-skill" data-request="${request.id}">通知全场沉睡</button>`:'';
  const notification=!execution&&viewActions.canNotifySkill(request)?`<button class="button outline small" data-action="notify-skill" data-request="${request.id}">通知选手</button>`:'';
  const entryNotice=request.automaticReason==='entry_execution'&&[viewActions.legacyRoleIdForAnimal('pangolin'),viewActions.legacyRoleIdForAnimal('rhino')].includes(Number(request.payload?.copiedRoleId||request.roleId));
  const receipt=pending&&(execution||!request.acknowledgedAt&&(viewActions.canNotifySkill(request)||waiting))?`<button class="button ${execution?'gold':'outline'} small" data-action="acknowledge-skill" data-request="${request.id}">${entryNotice?'确认已提醒全场':'确认收到'}</button>`:'';
  const completion=twoStep&&!request.collaboration.autoCompleteOnAcknowledgement&&request.status==='approved'&&['playing','postgame'].includes(viewState.room.phase)&&viewActions.collaborationMissing(request).length&&!viewActions.collaborationAcknowledgementMissing(request).length?`<button class="button gold small" data-action="complete-skill-collaboration" data-request="${request.id}" ${viewActions.evidenceMissing(request).length?'disabled':''}>确认完成</button>`:'';
  const actions=pending?`${execution?'':receipt+notification}<button class="button outline small" data-action="reject-skill" data-request="${request.id}">退回申请</button>${execution?receipt:`<button class="button gold small" data-action="confirm-skill" data-request="${request.id}" ${request.evidenceRequired&&viewActions.evidenceMissing(request).length?'disabled':''}>确认发动</button>`}`:!complete?`${announcement}${notification}${completion}${awaitingOpponent?`<button class="button gold small" data-action="edit-skill-declaration" data-request="${request.id}">登记目标</button>`:''}${awaiting&&['playing','postgame'].includes(viewState.room.phase)?`<button class="button gold small" data-action="confirm-viper-target" data-request="${request.id}">确认毒液目标</button>`:''}`:'';
  const panda=complete&&Number(effective?.id)===viewActions.legacyRoleIdForAnimal('panda')&&['playing','settlement'].includes(viewState.room.phase)?`<button class="button outline small" data-action="adjudicate-panda" data-request="${request.id}">补充团宠裁定</button>`:'';
  const screenshotReplies=(request.replies||[]).some(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0)&&reply.attachments?.length);
  const reviewRabbitProof=Number(effective?.id)===viewActions.legacyRoleIdForAnimal('rabbit')&&request.collaboration?.autoCompleteOnAcknowledgement&&['pregame','playing','postgame'].includes(viewState.room.phase);
  return `<article id="skill-request-${request.id}" class="notice-card skill-review-card ${complete?'is-complete':'is-waiting'} ${viewActions.isGodSkill(request)?'god-skill-request':''}" data-skill-request="${request.id}"><div class="skill-review-heading"><strong>${viewActions.escapeHTML(viewActions.skillActorName(request))} · ${viewActions.escapeHTML(label)}</strong>${viewActions.skillReviewStatus(request)}</div><p class="skill-review-brief">${viewActions.escapeHTML(Number(effective?.id)===viewActions.legacyRoleIdForAnimal('lion')&&request.lionSelection!=='last_survivor_at_recruit_start'?viewActions.requestSummary(request):effective?.brief||viewActions.requestSummary(request))}</p>${viewActions.skillChoiceMarkup(request)}${viewActions.lionSurvivorTargetMarkup?.(request)||''}${Number(effective?.id)===viewActions.legacyRoleIdForAnimal('goshawk')&&(request.payload?.awaitingArmor||request.hawkArmorSubmittedAt)?viewActions.hawkArmorTaskMarkup(request):''}${request.effectStatus==='ineffective'?`<p class="skill-review-meta">本局无效：${viewActions.escapeHTML(request.ineffectiveReason||'不满足生效条件')}</p>`:''}${request.automatic?`<p class="skill-review-meta">${request.automaticReason==='score_only'?'结算技能 · 自动确认':request.automaticReason==='entry_execution'?request.status==='approved'?'进入对局自动生效 · 裁判已提醒全场':'进入对局自动生效 · 待裁判确认已提醒全场':'被动自动生效'}</p>`:''}${request.judgeNote?`<p class="skill-review-meta">${viewActions.escapeHTML(request.judgeNote)}</p>`:''}${viewActions.skillCollaborationMarkup(request)}${(!complete||reviewRabbitProof)&&screenshotReplies?`<details class="skill-review-evidence"><summary>查看已提交截图</summary>${viewActions.repliesMarkup(request)}</details>`:''}${actions||panda||viewActions.canWithdrawSkill(request)?`<div class="skill-review-actions">${actions}${panda}${viewActions.skillWithdrawalMarkup(request)}</div>`:''}</article>`;
}
// @tournament-end

// @tournament-source {"order":407,"kind":"declaration","name":"repliesMarkup"}

export function repliesMarkup(request){
  const missing=viewActions.evidenceMissing(request);
  const requirement=(request.collaboration?request.collaboration.requireEvidence:request.evidenceRequired)&&!request.automatic?`<p class="membership-note">${missing.length?'等待截图：'+viewActions.escapeHTML(missing.map(viewActions.playerName).join('、')):'所需截图已收到，可由裁判核对'}</p>`:'';
  const replies=(request.replies||[]).filter(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0));
  return requirement+(replies.length?`<div class="evidence-replies">${replies.map(reply=>`<article class="reply-card"><div class="reply-heading"><span class="reply-avatar">${viewActions.escapeHTML(Array.from(reply.name||'')[0]||'Z')}</span><strong>${viewActions.escapeHTML(reply.name)}${reply.role==='judge'?' · 裁判':''}</strong><time datetime="${viewActions.escapeHTML(reply.createdAt)}">${viewActions.escapeHTML(new Date(reply.createdAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}))}</time></div>${reply.evidenceForIds?.length?`<p class="field-help">观战代传 · ${viewActions.escapeHTML(reply.evidenceForIds.map(viewActions.playerName).join('、'))}</p>`:''}${reply.note?`<p>${viewActions.escapeHTML(reply.note)}</p>`:''}${(reply.attachments||[]).length?`<div class="reply-attachments">${reply.attachments.map(a=>`<a href="${viewActions.escapeHTML(a.url)}" target="_blank" rel="noopener"><img class="evidence-thumb" src="${viewActions.escapeHTML(a.url)}" alt="${viewActions.escapeHTML(a.name)}" loading="lazy"><span>${viewActions.escapeHTML(a.name)}</span></a>`).join('')}</div>`:''}</article>`).join('')}</div>`:'');
}
// @tournament-end

// @tournament-source {"order":408,"kind":"declaration","name":"skillRequestMarkup"}

export function skillRequestMarkup(request){
  if(request.visibility==='status')return '';
  if(request.visibility==='collaboration'&&viewState.room?.demo?.mode==='player'&&viewState.room.roundNumber>=2)return '';
  if(viewActions.isJudge())return viewActions.compactSkillRequestMarkup(request);
  const collaboration=request.visibility==='collaboration', mine=viewActions.myPlayer()?.id;
  if(collaboration){
    const missing=viewActions.collaborationMissing(request),legacy=!request.collaboration,evidence=viewActions.evidenceMissing(request),twoStep=request.collaboration?.mode==='two_step';
    const active=missing.length||legacy&&request.status==='pending',receiptPending=viewActions.collaborationAcknowledgementMissing(request).includes(mine);
    const heading=twoStep?receiptPending?'技能通知 · 请确认收到':active?request.collaboration.autoCompleteOnAcknowledgement?'通知已收到 · 等待相关选手确认':'通知已收到 · 等待裁判确认执行':'协作要求已完成':request.collaboration?.mode==='acknowledgement'?active?'魅惑提醒 · 请确认知晓':'魅惑限制已知晓':active?'裁判通知 · 需要你的配合':'协作要求已完成';
    return `<article id="skill-request-${request.id}" class="notice-card collaboration-card"><div class="panel-heading"><strong>${heading}</strong>${viewActions.skillReviewStatus(request)}</div>${twoStep&&receiptPending?viewActions.skillReceiptSourceMarkup(request):''}${request.collaboration?viewActions.skillCollaborationMarkup(request):`<p>${viewActions.escapeHTML(request.collaborationPrompt||'请提交裁判需要的截图或执行确认。')}</p>`}${legacy&&active?`${!evidence.length?'<p class="membership-note">截图已提交，等待裁判核对。</p>':`<div class="notice-actions"><button class="button outline small" data-action="reply-skill" data-request="${request.id}">上传所需截图</button></div>`}`:''}</article>`;
  }
  const canReply=request.status==='pending'&&request.evidenceRequired&&!viewActions.isGodSkill(request)&&request.playerId===mine;
  const canAnnounce=request.executionStatus==='awaiting_announcement'&&request.status==='approved'&&['pregame','playing'].includes(viewState.room.phase)&&!viewActions.isGodSkill(request)&&request.playerId===mine;
  const effective=viewActions.roleById(request.kind==='use'&&request.roleId===viewActions.legacyRoleIdForAnimal('parrot')?request.payload?.copiedRoleId:request.roleId);
  const label=request.kind==='use'&&request.roleId===viewActions.legacyRoleIdForAnimal('parrot')?`鹦鹉 → ${effective?.name} · ${effective?.skill}`:effective?.skill||'技能';
  const effectNote=viewActions.isGodSkill(request)&&request.effectStatus==='ineffective'?`<p class="membership-note">本局不生效：${viewActions.escapeHTML(request.ineffectiveReason||'首局早期效果已被跳过')}</p>`:'';
  const updates=(request.judgeUpdates||[]).map(update=>`<p class="membership-note">${viewActions.escapeHTML(update.kind==='automatic_passive'?'被动自动生效，无需申报或审批。':update.kind==='automatic_confirmation'?'结算技能已自动确认。':update.kind==='withdrawal'?'赛前声明已撤回，可重新选择。':update.note||'裁判已更新申报参数')}</p>`).join('');
  return `<article id="skill-request-${request.id}" class="notice-card ${viewActions.isGodSkill(request)?'god-skill-request':''}"><div class="panel-heading"><strong>${viewActions.escapeHTML(viewActions.skillActorName(request))} · ${viewActions.escapeHTML(label)}</strong>${viewActions.skillReviewStatus(request)}</div><p>${viewActions.escapeHTML(viewActions.requestSummary(request))}</p>${viewActions.skillChoiceMarkup(request)}${viewActions.lionSurvivorTargetMarkup?.(request)||''}${Number(effective?.id)===viewActions.legacyRoleIdForAnimal('goshawk')&&(request.payload?.awaitingArmor||request.hawkArmorSubmittedAt)?viewActions.hawkArmorTaskMarkup(request):''}${request.judgeNote?`<small>裁判：${viewActions.escapeHTML(request.judgeNote)}</small>`:''}${effectNote}${request.acknowledgedAt&&request.status==='pending'?'<p class="membership-note">裁判已收到申请，正在安排执行。</p>':''}${updates}${!viewActions.skillRequestComplete(request)?viewActions.repliesMarkup(request):''}${viewActions.skillCollaborationMarkup(request)}${canAnnounce?'<p class="membership-note">沉睡回合仍保密，其他选手尚未收到通知；到公布时点由你或裁判通知全场。</p>':''}<div class="notice-actions">${canAnnounce?`<button class="button gold small" data-action="announce-skill" data-request="${request.id}">通知全场沉睡</button>`:''}${canReply?`<button class="button outline small" data-action="reply-skill" data-request="${request.id}">上传所需截图</button>`:''}${viewActions.skillWithdrawalMarkup(request)}</div></article>`;
}
// @tournament-end

// @tournament-source {"order":409,"kind":"declaration","name":"skillLogMarkup"}

export function skillLogMarkup(requests){
  if(!viewActions.isJudge())requests=requests.filter(request=>!(request.status==='rejected'&&request.withdrawnAt&&Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('monkey')&&(request.kind||request.payload?.mode)!=='copy'));
  if(!requests.length)return `<div class="empty-compact">${viewActions.settlementRevealed()?'本局没有技能申请。':'本人的技能申请与必要协作会显示在这里。'}</div>`;
  if(!viewActions.isJudge())return `<div class="skill-log">${requests.map(viewActions.skillRequestMarkup).join('')}</div>`;
  const context=`${viewState.room.id}:${viewState.room.roundNumber}`;if(viewState.completedSkillsContext!==context){viewState.completedSkillsContext=context;viewState.completedSkillsExpanded=true;}
  const active=requests.filter(request=>!viewActions.skillRequestComplete(request)),completed=requests.filter(viewActions.skillRequestComplete);
  return `${active.length?`<div class="skill-review-grid" aria-label="待处理技能">${active.map(viewActions.skillRequestMarkup).join('')}</div>`:''}${completed.length?`<details class="completed-skills" ${viewState.completedSkillsExpanded?'open':''}><summary>发动完成 · ${completed.length} 项<span>展开 / 折叠</span></summary><div class="skill-review-grid" aria-label="已完成技能">${completed.map(viewActions.skillRequestMarkup).join('')}</div></details>`:''}`;
}
// @tournament-end

// @tournament-source {"order":410,"kind":"declaration","name":"armorReportSkillId"}

export function armorReportSkillId(report){
  if(report.skillRequestId)return report.skillRequestId;
  const skills=(viewState.room.current.skills||[]).filter(skill=>skill.status==='approved'&&skill.playerId===report.playerId&&skill.kind!=='copy'&&skill.payload?.mode!=='copy'&&viewActions.isArmorRequest(skill)&&(report.actorType==='god'?viewActions.isGodSkill(skill)&&(!report.ownerId||skill.ownerId===report.ownerId):!viewActions.isGodSkill(skill)));
  return skills.length===1?skills[0].id:null;
}
// @tournament-end

// @tournament-source {"order":411,"kind":"declaration","name":"mergedArmorReports"}

export function mergedArmorReports(reports){
  const result=[],groups=new Map();
  for(const report of reports){
    if(report.status!=='approved'){result.push(report);continue;}
    const skillId=viewActions.armorReportSkillId(report),key=skillId?`skill:${skillId}`:`legacy:${report.actorType||'player'}:${report.ownerId||report.playerId}`;
    let group=groups.get(key);
    if(!group){group={report:{...report,entries:[],noTrigger:true},entries:new Set(),notes:new Set()};groups.set(key,group);result.push(group.report);}
    group.report.noTrigger=group.report.noTrigger&&!!report.noTrigger;
    if(report.judgeNote)group.notes.add(report.judgeNote);
    group.report.judgeNote=[...group.notes].join('；');
    for(const entry of report.entries||[]){
      const optionalNumber=value=>value==null||value===''?null:Number(value);
      const identity=JSON.stringify([entry.killerId||null,optionalNumber(entry.gameRound),optionalNumber(entry.damage),entry.outcome||'loss']);
      if(group.entries.has(identity))continue;
      group.entries.add(identity);group.report.entries.push({...entry});
    }
    if(group.report.entries.length)group.report.noTrigger=false;
  }
  return result;
}
// @tournament-end

// @tournament-source {"order":412,"kind":"declaration","name":"publicSkillRecordsMarkup"}

export function publicSkillRecordsMarkup(){
  if(!viewActions.settlementRevealed())return '';
  const people=viewActions.competitivePeople().filter(person=>person.name);
  const records=people.map(person=>{
    const god=person.kind==='god',own=god?viewActions.isJudge()&&viewState.session.name===viewState.room.god?.name:viewActions.myPlayer()?.id===person.id;
    const requests=(viewState.room.current.skills||[]).filter(request=>request.visibility!=='status'&&request.status!=='rejected'&&(god?viewActions.isGodSkill(request)&&(!request.ownerId||request.ownerId===person.id):!viewActions.isGodSkill(request)&&request.playerId===person.id));
    const selected=viewActions.roleById(god?viewState.room.current.god?.borrowedRoleId:viewState.room.current.picks[person.id]);
    // A revealed chameleon is listed as its disguise, keeping the 变色龙 label.
    const original=!viewState.room.current.chameleon?selected:god?viewActions.roleById(viewActions.godAbilityRoleId())||selected:viewActions.disguisedRole(person.id,selected);
    const copied=requests.find(request=>request.status==='approved'&&(request.kind||request.payload?.mode)==='copy');
    const effective=original?.id===viewActions.legacyRoleIdForAnimal('parrot')&&copied?viewActions.roleById(copied.payload?.copiedRoleId||viewState.room.current.picks[copied.payload?.targetId])||original:original;
    if(effective?.id===viewActions.legacyRoleIdForAnimal('owl')&&Array.isArray(viewState.room.current.skillResults)){
      const sourceResult=viewState.room.current.skillResults.find(result=>result.playerId===(god?viewState.room.current.god?.boundPlayerId:person.id));
      if(!(sourceResult?.trace||[]).some(entry=>Number(entry.roleId)===viewActions.legacyRoleIdForAnimal('owl')&&Number(entry.delta)!==0))return '';
    }
    const uses=requests.filter(request=>(request.kind||request.payload?.mode)!=='copy');
    const approved=uses.filter(request=>request.status==='approved'),active=approved.filter(request=>request.effectStatus!=='ineffective'&&request.executionStatus!=='missed_window');
    const elephantRank=effective?.id===viewActions.legacyRoleIdForAnimal('elephant')?(viewState.room.current.rankings||[]).indexOf(god?viewState.room.current.god?.boundPlayerId:person.id)+1:0;
    const status=effective?.id===viewActions.legacyRoleIdForAnimal('elephant')?elephantRank>=4&&active.length?'已生效':'本局未生效':uses.some(request=>request.status==='pending')?'待裁判确认':active.length?viewActions.isPassiveRole(effective?.id)?'已生效':`已经发动${active.length>1?' · '+active.length+' 次':''}`:approved.length?'本局未生效':copied?'已复制 · 未发动':'未发动';
    const copiedAnimal=original?.id===viewActions.legacyRoleIdForAnimal('parrot')&&effective?.id!==viewActions.legacyRoleIdForAnimal('parrot')?`鹦鹉 → ${effective.name}`:original?.name||'未选身份';
    const animal=selected&&original&&selected.id!==original.id?`${selected.name} → ${copiedAnimal}`:copiedAnimal;
    const body=requests.map(request=>{
      const copy=(request.kind||request.payload?.mode)==='copy',index=uses.indexOf(request)+1;
      const choices=viewActions.skillChoiceMarkup(request,{final:true});
      const label=copy?'复制选择':uses.length>1?`第 ${index} 次发动`:'';
      const outcome=request.effectStatus==='ineffective'||request.executionStatus==='missed_window'?request.ineffectiveReason||'本次未满足生效条件':effective?.id===viewActions.legacyRoleIdForAnimal('elephant')&&!copy?elephantRank>=4?'淘汰时自动生效':'前 3 名不生效':request.status==='pending'?'尚待裁判核对':request.automatic?(request.automaticReason==='score_only'?'结算技能自动确认':'被动自动生效'):'';
      return `<div class="public-skill-use">${label?`<span class="public-skill-use-label">${viewActions.escapeHTML(label)}</span>`:''}${choices}${outcome?`<p class="skill-review-meta">${viewActions.escapeHTML(outcome)}</p>`:''}${request.judgeNote?`<p class="skill-review-meta">裁定：${viewActions.escapeHTML(request.judgeNote)}</p>`:''}</div>`;
    }).join('');
  const requestIds=new Set(requests.map(request=>request.id));
    const damage=viewActions.mergedArmorReports((viewState.room.current.damageReports||[]).filter(report=>{const requestId=viewActions.armorReportSkillId(report);return report.status==='approved'&&report.visibility!=='status'&&(requestId?requestIds.has(requestId):!god&&report.actorType!=='god'&&report.playerId===person.id);}));
    const damageChoices=damage.map(report=>`<div class="skill-choice"><span>反甲作用人</span><strong>${report.noTrigger?'本局未触发':viewActions.escapeHTML((report.entries||[]).map(entry=>entry.outcome==='win'?'胜利 · 不触发':entry.outcome==='tie'?'平局 · 不触发':viewActions.playerName(entry.killerId)+(entry.gameRound!=null?' · 第 '+entry.gameRound+' 回合':'')+(entry.damage!=null?' · '+entry.damage+' 点伤害':'')).join('；'))}</strong></div>`).join('');
    const combat=(viewState.room.current.combatEvents||[]).filter(event=>event.lethal!==false&&active.some(request=>{const role=Number(request.payload?.copiedRoleId||request.roleId),targets=request.payload?.targetIds||[request.payload?.targetId].filter(Boolean);return role===viewActions.legacyRoleIdForAnimal('white-wolf')&&(event.killerId===request.playerId&&targets.includes(event.victimId)||event.victimId===request.playerId&&targets.includes(event.killerId))||role===viewActions.legacyRoleIdForAnimal('spider')&&targets.includes(event.victimId)||role===viewActions.legacyRoleIdForAnimal('rooster')&&event.killerId===request.playerId||role===viewActions.legacyRoleIdForAnimal('flamingo')&&event.killerId===request.payload?.targetId;}));
    const combatChoices=combat.map(event=>`<div class="skill-choice"><span>确认击杀${event.gameRound!=null?' · R'+viewActions.escapeHTML(event.gameRound):''}</span><strong>${viewActions.escapeHTML(viewActions.playerName(event.killerId))} → ${viewActions.escapeHTML(viewActions.playerName(event.victimId))}</strong></div>`).join('');
    const battles=(viewState.room.current.battleReports||[]).filter(report=>report.status==='approved'&&report.visibility!=='status'&&requestIds.has(report.skillRequestId));
    const battleChoices=battles.length?`<div class="public-skill-battles"><span class="public-skill-use-label">已确认的技能战斗 · ${battles.length} 条</span>${battles.map(report=>`<div class="public-skill-battle">${viewActions.skillBattleDetailsMarkup(report,requests.find(request=>request.id===report.skillRequestId),{final:true})}</div>`).join('')}</div>`:'';
    return `<article class="notice-card skill-review-card public-skill-record ${own?'is-own':''} ${god?'god-skill-request':''}" data-public-skill-player="${viewActions.escapeHTML(person.id)}"><div class="skill-review-heading"><div class="public-skill-name"><strong>${viewActions.profileNameMarkup(person.name,person)}</strong>${own?'<span class="tag public-skill-own">自己</span>':''}</div><span class="skill-state ${active.length?'approved':uses.some(request=>request.status==='pending')?'pending':'idle'}">${viewActions.escapeHTML(status)}</span></div><p class="public-skill-animal">${god?'上帝 · ':''}${viewActions.escapeHTML(animal)}${effective?' · '+viewActions.escapeHTML(effective.skill):''}</p>${effective?`<p class="skill-review-brief">${viewActions.escapeHTML(effective.brief)}</p>`:''}${god&&viewState.room.current.god?.boundPlayerId?`<div class="skill-choice"><span>共生选手</span><strong>${viewActions.escapeHTML(viewActions.playerName(viewState.room.current.god.boundPlayerId))}</strong></div>`:''}${body||'<p class="skill-review-meta">本局未提交通过的技能申请。</p>'}${damageChoices||combatChoices?`<div class="skill-choices">${damageChoices}${combatChoices}</div>`:''}${battleChoices}</article>`;
  }).join('');
  return `<section class="panel skill-center public-skill-center"><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES / REVEALED</p><h2>本局技能公开记录</h2></div><span class="tag">${people.length} 位参赛者</span></div><p class="panel-description">每人一条记录，公开本局的选择与裁定。加减分明细见上方结算表。</p><div class="skill-review-grid" aria-label="本局每人技能记录">${records}</div></section>`;
}
// @tournament-end

// @tournament-source {"order":413,"kind":"declaration","name":"skillCenterMarkup"}

export function skillCenterMarkup(){
  if(viewActions.settlementRevealed())return viewActions.publicSkillRecordsMarkup()+(viewState.room.phase==='settlement'?viewActions.postgamePandaMarkup()+viewActions.postgameCombatChecksMarkup()+viewActions.dungBeetleBallotsMarkup()+viewActions.skillBattleLedgerMarkup():'');
  const player=viewActions.myPlayer(), original=player?viewActions.roleById(viewState.room.current.picks[player.id]):null, effective=viewActions.ownEffectiveRole();
  const state=original?viewActions.lineupSkillState(player.id,original):null;
  const allowed=original&&viewActions.skillStages(effective?.id||original.id).includes(viewActions.skillPhase())&&['pregame','playing','postgame'].includes(viewState.room.phase)&&!(effective?.id===viewActions.legacyRoleIdForAnimal('elephant')&&viewState.room.current.rankings.indexOf(player.id)>=viewActions.legacyRoleIdForAnimal(null)&&viewState.room.current.rankings.indexOf(player.id)<viewActions.legacyRoleIdForAnimal('mouse'));
  const mine=(viewState.room.current.skills||[]).filter(s=>!viewActions.isGodSkill(s)&&s.playerId===player?.id);
  const pending=mine.some(s=>s.status==='pending'),usage=viewActions.skillUsage(mine,effective?.id||original?.id),used=usage.exhausted;
  const hawkArmor=viewState.room.phase==='playing'&&Number(effective?.id)===viewActions.legacyRoleIdForAnimal('goshawk')?mine.find(request=>request.status==='approved'&&request.payload?.awaitingArmor||request.status==='rejected'&&request.hawkArmorSubmittedAt):null;
  const requests=(viewState.room.current.skills||[]).filter(s=>viewActions.isJudge()||s.visibility==='collaboration'||s.visibility==='full'&&(viewActions.settlementRevealed()||!viewActions.isGodSkill(s)&&s.playerId===player?.id));
  const postPerson=viewState.room.phase==='postgame'?viewState.room.current.postgamePreparation?.participants?.find(person=>person.id===player?.id):null;
  const combatCheck=viewState.room.phase==='postgame'?[...(viewState.room.current.postgamePreparation?.combatChecks||[]),...(viewState.room.current.postgamePreparation?.armorChecks||[])].find(check=>check.required&&check.kind!=='god'&&check.playerId===player?.id):null;
  const postStatus=postPerson?.status||combatCheck?.status;
  const statusLabel=hawkArmor?'等待登记全员初始护甲':combatCheck?postStatus==='waiting'?'等待局后结果登记':postStatus==='pending'?'等待裁判确认':'局后结果已确认':state?.label;
  return `<section class="panel skill-center" ${viewState.room.phase==='pregame'?'id="pregame-review" tabindex="-1"':viewState.room.phase==='postgame'?'id="postgame-review" tabindex="-1"':''}><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES</p><h2>${viewActions.settlementRevealed()?'本局技能公开记录':viewActions.isJudge()?'裁判确认台':'我的技能与截图协作'}</h2></div><span class="tag">${(viewState.room.current.skills||[]).filter(s=>s.status==='approved').length} 项已发动</span></div>${original?`<div class="role-skill"><div><span class="eyebrow muted">我的本局身份</span><h3>${original.name} <span>「${effective?.skill||original.skill}」</span></h3><p>${effective?.brief||original.brief}</p><span class="skill-state ${combatCheck?postStatus:state.status}">${statusLabel}</span></div><button class="button gold" data-action="${hawkArmor?'declare-hawk-armor':combatCheck?'view-postgame-combat':'open-skill'}" ${hawkArmor?'data-request="'+hawkArmor.id+'"':''} ${!hawkArmor&&!combatCheck&&(pending||used||!allowed)?'disabled':''}>${hawkArmor?'登记全员初始护甲':combatCheck?'查看局后结果核对':Number(effective?.id)===viewActions.legacyRoleIdForAnimal('elephant')?state.label:viewActions.isPassiveRole(effective?.id)?state.label==='已生效'?'自动被动 · 已生效':'进入游戏自动生效':pending?'待裁判确认':used?'技能次数已用完':allowed?(usage.approved?'再次发动技能':'发起技能'):state.label}</button></div>`:`<p class="panel-description">${viewActions.settlementRevealed()?'本局所有技能、目标及裁判记录已公开，计分来源显示在上方结算表中。':viewActions.isJudge()?'核对选手提交的目标与选择后确认。需要局中配合时，先确认收到并通知目标，执行完成后归入已完成。':'其他人的技能详情由裁判保密，进入结算后揭晓。'}</p>`}${original&&viewState.room.phase==='pregame'?'<p class="field-help">最终确认开局前，可以撤回自己的赛前声明并重新选择。</p>':''}${viewState.room.current.chameleon?viewActions.chameleonPanelMarkup():''}${viewActions.postgameCombatChecksMarkup()}${viewActions.dungBeetleBallotsMarkup()}${viewActions.postgamePandaMarkup()}${viewActions.skillLogMarkup(requests)}${viewActions.armorRegistrationStatusMarkup()}${viewActions.skunkDamageMarkup()}${viewActions.skillBattleLedgerMarkup()}${viewState.room.phase==='pregame'?viewActions.pregameStartMarkup('bottom'):''}</section>`;
}
// @tournament-end
