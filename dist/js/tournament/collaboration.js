/* Tournament feature: collaboration. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":178,"kind":"declaration","name":"activeCollaborationRequests"}

export function activeCollaborationRequests(){
  if(viewState.room?.demo?.mode==='player'&&viewState.room.roundNumber>=2)return [];
  const mine=viewActions.myPlayer()?.id;
  if(!mine||viewActions.isJudge())return [];
  return (viewState.room.current.skills||[]).filter(request=>request.status!=='rejected'&&(((!request.collaboration?.receiptWindow||request.collaboration.receiptWindow.receiptRequired===true)&&(request.collaboration?.mode==='two_step'?viewActions.collaborationAcknowledgementMissing(request):viewActions.collaborationMissing(request)).includes(mine))||['pending','approved'].includes(request.status)&&request.evidenceRequired&&request.requiredEvidenceFromIds?.includes(mine)&&viewActions.evidenceMissing(request).includes(mine)));
}
// @tournament-end

// @tournament-source {"order":179,"kind":"declaration","name":"collaborationReminderKey"}

export function collaborationReminderKey(request){return `${viewState.room?.id}:${viewState.room?.roundNumber}:${viewActions.myPlayer()?.id}:${request.id}:${request.collaboration?.notifiedAt||request.createdAt}`;}
// @tournament-end

// @tournament-source {"order":180,"kind":"declaration","name":"collaborationKnown"}

export function collaborationKnown(request){
  const mine=viewActions.myPlayer()?.id,collaboration=request.collaboration;
  if(collaboration?.judgeNotificationConfirmation||collaboration?.acknowledged||collaboration?.acknowledgedPlayerIds?.includes(mine)||viewState.quietCollaborationReminders.has(viewActions.collaborationReminderKey(request)))return true;
  const notifiedAt=Date.parse(collaboration?.notifiedAt||request.createdAt||'')||0;
  return (request.replies||[]).some(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0)&&reply.playerId===mine&&Date.parse(reply.createdAt)>=notifiedAt);
}
// @tournament-end

// @tournament-source {"order":181,"kind":"declaration","name":"collaborationSoundRequests"}

export function collaborationSoundRequests(){
  if(viewState.room?.demo?.observer)return [];
  return viewActions.activeCollaborationRequests().filter(request=>(request.collaboration||viewState.room.phase==='playing'&&request.evidenceRequired)&&!viewActions.collaborationKnown(request));
}
// @tournament-end

// @tournament-source {"order":182,"kind":"declaration","name":"collaborationAcknowledgementRequests"}

export function collaborationAcknowledgementRequests(){
  return viewActions.activeCollaborationRequests().filter(request=>request.collaboration?.mode==='acknowledgement'||!viewActions.collaborationKnown(request));
}
// @tournament-end

// @tournament-source {"order":183,"kind":"declaration","name":"refreshCollaborationSoundControls"}

export function refreshCollaborationSoundControls(){
  const state=viewState.collaborationSound.state;
  viewState.app.dataset.collaborationSound=state;
  viewState.app.querySelectorAll('[data-collaboration-sound-state]').forEach(element=>{element.textContent=state==='playing'?'声音提醒中':state==='blocked'?'声音待开启':'';});
  viewState.app.querySelectorAll('[data-action="enable-collaboration-sound"]').forEach(button=>{button.hidden=state!=='blocked';});
}
// @tournament-end

// @tournament-source {"order":184,"kind":"declaration","name":"collaborationAcknowledgeMarkup"}

export function collaborationAcknowledgeMarkup(request){
  if(viewState.room?.demo?.mode==='player'&&viewState.room.roundNumber>=2)return '';
  if(request.collaboration?.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired)return '';
  if(!request.collaboration||!viewActions.collaborationMissing(request).includes(viewActions.myPlayer()?.id)||viewActions.isJudge())return '';
  if(request.collaboration.judgeNotificationConfirmation)return '<p class="skill-review-meta">已确认相关选手知晓；实际执行仍由裁判核对。</p>';
  if(request.collaboration.mode==='two_step')return viewActions.collaborationAcknowledgementMissing(request).includes(viewActions.myPlayer()?.id)?`<button class="button gold small" data-action="acknowledge-collaboration" data-request="${request.id}">确认收到</button>`:`<p class="skill-review-meta">${request.collaboration.autoCompleteOnAcknowledgement?'已确认收到 · 等待相关选手确认后自动完成。':'已确认收到 · 进入对局后由裁判确认完成。'}</p>`;
  if(request.collaboration.mode==='acknowledgement')return `<button class="button outline small" data-action="acknowledge-collaboration" data-request="${request.id}">已知晓，马上行动</button>`;
  return viewActions.collaborationKnown(request)?'<p class="skill-review-meta">已知晓 · 完成要求后请继续确认。</p>':`<button class="button outline small" data-action="acknowledge-collaboration" data-request="${request.id}">已知晓，马上行动</button>`;
}
// @tournament-end

// @tournament-source {"order":185,"kind":"declaration","name":"acknowledgeCollaborations"}

export async function acknowledgeCollaborations(requests){
  const targetRoom=viewState.room?.id;
  for(const request of requests)viewState.quietCollaborationReminders.add(viewActions.collaborationReminderKey(request));
  try { sessionStorage.setItem('zoo_quiet_collaboration_reminders',JSON.stringify([...viewState.quietCollaborationReminders].slice(-128))); } catch {}
  // Silence immediately, including already scheduled notes; feedback is independent.
  viewState.collaborationSound.update(viewActions.collaborationSoundRequests().length>0);
  viewActions.render();
  let confirmed=true;
  for(const request of requests){
    if(viewState.room?.id!==targetRoom)break;
    if(request.collaboration&&(!request.collaboration.receiptWindow||request.collaboration.receiptWindow.receiptRequired)&&!request.collaboration.acknowledged&&!request.collaboration.acknowledgedPlayerIds?.includes(viewActions.myPlayer()?.id))confirmed=!!(await viewActions.act('acknowledge_skill_collaboration',{requestId:request.id}))&&confirmed;
  }
  if(viewState.room?.id===targetRoom&&confirmed)viewActions.toast(requests.every(request=>['acknowledgement','two_step'].includes(request.collaboration?.mode))?'已确认收到，提醒已停止':'已知晓，声音提醒已停止；完成要求后请继续确认');
}
// @tournament-end

// @tournament-source {"order":186,"kind":"declaration","name":"judgePendingWork"}

export function judgePendingWork(){
  if(!['playing','postgame','settlement'].includes(viewState.room?.phase)||!viewActions.isJudge()||viewState.room.demo?.observer)return null;
  const ingestReviewSource=viewState.room.formalCompanion?.simulated?viewState.room.formalCompanion:viewState.room.current;
  const ingestReviews=['combat','battle','rule','settlement','lion'].flatMap(kind=>(ingestReviewSource[{combat:'ingestCombatReviews',battle:'ingestBattleReviews',rule:'ingestRuleReviews',settlement:'ingestSettlementReviews',lion:'ingestLionReviews'}[kind]]||[]).filter(item=>item?.status==='pending').map(item=>({...item,kind:item.kind==='combat_evidence'?'combat_evidence':kind,...(['lion','combat_evidence'].includes(item.kind||kind)?{digest:item.evidenceDigest}:{} )})));
  // Late evidence can require a decision after play; older work keeps its playing-only window.
  if(viewState.room.phase!=='playing')return ingestReviews.length?{skills:[],collaboration:[],combatReports:[],postgameChecks:[],battleReports:[],ingestReviews,reports:[],waitingEvidence:[],readyEvidence:[],readySkills:[],targets:[],foxes:[],binding:false,eliminations:[],readyFinish:false,total:ingestReviews.length,knownRound:0}:null;
  const actualRounds=[...(viewState.room.current.combatEvents||[]).map(event=>Number(event.gameRound)),...(viewState.room.current.battleReports||[]).filter(report=>report.status==='approved').map(report=>Number(report.gameRound)),...Object.values(viewState.room.current.eliminationRounds||{}).map(Number)].filter(round=>Number.isFinite(round)&&round>=1);
  const knownRound=Math.max(0,viewState.room.formalCompanion?.gameClock?.gameRound||0,...actualRounds);
  const reportIds=new Set((viewState.room.current.damageReports||[]).map(report=>report.id));
  const pending=viewActions.pendingSkills(),reports=pending.filter(request=>reportIds.has(request.id)),skills=pending.filter(request=>!reportIds.has(request.id));
  const collaboration=(viewState.room.current.skills||[]).filter(request=>request.status==='approved'&&viewActions.collaborationMissing(request).length);
  const waitingEvidence=skills.filter(request=>viewActions.evidenceMissing(request).length>0);
  const readyEvidence=skills.filter(request=>request.evidenceRequired&&!viewActions.evidenceMissing(request).length);
  const readySkills=skills.filter(request=>!request.evidenceRequired);
  const combatReports=(viewState.room.current.combatReports||[]).filter(report=>report.status==='pending');
  const postgameChecks=(viewState.room.current.postgamePreparation?.combatChecks||[]).filter(check=>check.required&&check.status==='pending');
  const battleReports=(viewState.room.current.battleReports||[]).filter(report=>report.status==='pending');
  const lions=(viewState.room.current.skills||[]).filter(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy'&&request.lionSelection==='last_survivor_at_recruit_start'&&!['bound','not_applicable'].includes(request.lionTargetState)&&request.effectStatus!=='ineffective');
  const unresolvedTargets=viewActions.awaitingTargets();
  const targets=unresolvedTargets.filter(request=>{
    if(request.effectStatus==='ineffective'||viewActions.isGodSkill(request)&&!viewState.room.current.god?.boundPlayerId)return false;
    const fromRound=viewActions.isGodSkill(request)?request.effectStartRound||viewActions.godEffectStartRound():1;
    const hits=Array.isArray(request.payload?.hits)?request.payload.hits:[request.payload||{}];
    return hits.some(hit=>!hit.targetId&&Number(hit.gameRound)>=fromRound&&Number(hit.gameRound)<=knownRound);
  });
  // A fox notifies only its effect round's opponent; remind the judge from the round before.
  const foxes=(viewState.room.current.notices||[]).filter(notice=>Number(notice.roleId)===viewActions.legacyRoleIdForAnimal('fox')&&notice.awaitingTarget&&!notice.ineffective&&(!knownRound||knownRound>=Number(notice.effectRound)-1));
  const completeResults=viewState.room.current.rankings.filter(Boolean).length===8;
  const unbound=viewState.room.roundNumber===1&&viewState.room.current.god?.borrowedRoleId&&!viewState.room.current.god.boundPlayerId&&!viewState.room.current.god.bindingNotRequired;
  const binding=unbound&&(knownRound>=8||completeResults)&&!(viewState.room.formalCompanion?.enabled&&!viewState.room.formalCompanion.simulated&&viewState.room.formalCompanion.acceptedSources>0);
  const missingTimings=viewActions.missingEliminationPlayers();
  const eliminations=completeResults?missingTimings:[];
  const hawkArmorPending=(viewState.room.current.skills||[]).some(request=>request.status==='approved'&&request.payload?.awaitingArmor&&request.effectStatus!=='ineffective');
  const readyFinish=viewState.room.workflowVersion===2&&completeResults&&!lions.length&&!pending.length&&!unresolvedTargets.length&&!missingTimings.length&&!unbound&&!hawkArmorPending&&!ingestReviews.length;
  const total=skills.length+collaboration.length+combatReports.length+postgameChecks.length+battleReports.length+ingestReviews.length+reports.length+targets.length+lions.length+foxes.length+Number(!!binding)+eliminations.length+Number(readyFinish&&!combatReports.length&&!battleReports.length&&!collaboration.length);
  return total?{skills,collaboration,combatReports,postgameChecks,battleReports,ingestReviews,reports,waitingEvidence,readyEvidence,readySkills,targets,lions,foxes,binding,eliminations,readyFinish:readyFinish&&!collaboration.length&&!combatReports.length&&!battleReports.length,total,knownRound}:null;
}
// @tournament-end

// @tournament-source {"order":187,"kind":"declaration","name":"judgeWorkReminderKeys"}

export function judgeWorkReminderKeys(work){
  if(!work||!viewState.room||!viewState.session?.name||!viewActions.isJudge()||viewState.room.demo?.observer)return [];
  const context=[viewState.room.id,viewState.room.roundNumber,viewState.session.name.trim().normalize('NFC')];
  const keys=[];
  const add=(kind,details)=>keys.push(JSON.stringify([...context,kind,...details]));
  for(const kind of ['skills','collaboration','combatReports','postgameChecks','battleReports','reports','targets','lions'])for(const item of work[kind]||[]){
    const update=item.judgeUpdates?.at(-1);
    const reply=(item.replies||[]).filter(reply=>(reply.evidenceRevision??0)===(item.evidenceRevision??0)).at(-1);
    const details=[item.id||item.skillRequestId,item.createdAt||'',item.evidenceRevision??0,update?.id||update?.createdAt||'',reply?.id||reply?.createdAt||'',item.collaboration?.notifiedAt||'',item.collaboration?.mode==='two_step'&&viewActions.collaborationAcknowledgementMissing(item).length===0];
    if(kind==='targets'){
      const fromRound=viewActions.isGodSkill(item)?item.effectStartRound||viewActions.godEffectStartRound():1;
      for(const hit of item.payload?.hits||[item.payload||{}])if(!hit.targetId&&Number(hit.gameRound)>=fromRound&&Number(hit.gameRound)<=work.knownRound)add(kind,[...details,Number(hit.gameRound)]);
    }else add(kind,kind==='lions'?[...details,item.lionEvidenceDigest||item.lionTargetState||'awaiting_board']:details);
  }
  for(const item of work.ingestReviews||[])add('ingest-review',[item.kind,item.id,item.digest]);
  if(work.binding)add('binding',[viewState.room.current.god?.borrowedRoleId]);
  for(const playerId of work.eliminations||[])add('elimination',[playerId,viewState.room.current.rankings.indexOf(playerId)]);
  if(work.readyFinish)add('finish',[...viewState.room.current.rankings]);
  return keys;
}
// @tournament-end

// @tournament-source {"order":188,"kind":"declaration","name":"judgeWorkKnown"}

export function judgeWorkKnown(work){
  const keys=viewActions.judgeWorkReminderKeys(work);
  return keys.length>0&&keys.every(key=>viewState.quietJudgeWorkReminders.has(key));
}
// @tournament-end

// @tournament-source {"order":189,"kind":"declaration","name":"acknowledgeJudgeWork"}

export function acknowledgeJudgeWork(){
  if(!viewActions.isJudge()||viewState.room?.demo?.observer)return;
  const keys=viewActions.judgeWorkReminderKeys(viewActions.judgePendingWork());
  if(!keys.length)return;
  for(const key of keys){viewState.quietJudgeWorkReminders.delete(key);viewState.quietJudgeWorkReminders.add(key);}
  const retained=[...viewState.quietJudgeWorkReminders].slice(-Math.max(512,keys.length));
  viewState.quietJudgeWorkReminders.clear();
  for(const key of retained)viewState.quietJudgeWorkReminders.add(key);
  try { sessionStorage.setItem('zoo_quiet_judge_work_reminders',JSON.stringify(retained)); } catch {}
  viewActions.syncCollaborationAlert();
  viewActions.render();
  viewActions.toast('当前事项提醒已停止');
}
// @tournament-end

// @tournament-source {"order":190,"kind":"declaration","name":"skillReceiptSourceMarkup"}

export function skillReceiptSourceMarkup(request){
  const original=viewActions.roleById(request.roleId),effective=viewActions.roleById(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId);
  const animal=original?.id===viewActions.legacyRoleIdForAnimal('parrot')&&effective?.id!==viewActions.legacyRoleIdForAnimal('parrot')?`${original.name}（复制${effective?.name||'动物技能'}）`:viewActions.isGodSkill(request)&&effective?.id!=='god'?`上帝（借用${effective?.name||'动物技能'}）`:original?.name||effective?.name||'动物';
  return `<p class="skill-receipt-source">收到来自 <b>${viewActions.escapeHTML(viewActions.skillActorName(request))}</b>${viewActions.isGodSkill(request)?'':' 选手'} · <b>${viewActions.escapeHTML(animal)}</b> 的 <b>「${viewActions.escapeHTML(effective?.skill||'技能')}」</b>技能，需要确认收到！</p>`;
}
// @tournament-end

// @tournament-source {"order":191,"kind":"declaration","name":"collaborationAlertMarkup"}

export function collaborationAlertMarkup(){
  if(viewState.room?.demo?.mode==='player'&&viewState.room.roundNumber>=2)return '';
  const work=viewActions.judgePendingWork();
  if(work){
    const quiet=viewActions.judgeWorkKnown(work);
    const details=[work.ingestReviews?.length?`${work.ingestReviews.length} 项迟到战斗证据待复核`:'',work.postgameChecks?.length?`${work.postgameChecks.length} 项局后击杀结果待核对`:'',work.readySkills.length?`${work.readySkills.length} 项技能待核对`:'',work.readyEvidence.length?`${work.readyEvidence.length} 项截图已齐待核对`:'',work.waitingEvidence.length?`${work.waitingEvidence.length} 项等待截图协作`:'',work.collaboration.some(request=>request.collaboration?.mode==='acknowledgement')?`${work.collaboration.filter(request=>request.collaboration?.mode==='acknowledgement').length} 项等待目标知晓`:'',work.collaboration.some(request=>request.collaboration?.mode!=='acknowledgement')?`${work.collaboration.filter(request=>request.collaboration?.mode!=='acknowledgement').length} 项等待执行确认`:'',work.combatReports.length?`${work.combatReports.length} 条击杀登记待核对`:'',work.battleReports.length?`${work.battleReports.length} 条技能战斗待核对`:'',work.reports.length?`${work.reports.length} 份反甲登记待确认`:'',work.targets.length?`${work.targets.length} 项毒液目标已到确认回合`:'',work.lions?.length?`${work.lions.length} 项狮子生效榜待核对`:'',work.foxes?.length?`狐狸魅惑第 ${[...new Set(work.foxes.map(notice=>notice.effectRound))].join('、')} 回合生效，确认实际对位后只通知该选手`:'',work.binding?'第 8 回合完整八人末位共生待补录':'',work.eliminations.length?`所需淘汰回合待确认：${work.eliminations.map(viewActions.playerName).join('、')}`:'',work.readyFinish?'八人成绩已齐，待确认完赛':''].filter(Boolean);
    const ingestReview=work.ingestReviews?.[0],ingestReviewIdentity=ingestReview?encodeURIComponent(JSON.stringify([ingestReview.kind,ingestReview.id,ingestReview.digest])):null;
    const review=[...work.readySkills,...work.readyEvidence,...work.waitingEvidence,...work.collaboration][0];
    const report=work.reports[0],reportSkill=report?.skillRequestId||(viewState.room.current.skills||[]).find(skill=>skill.status==='approved'&&skill.playerId===report?.playerId&&viewActions.isArmorRequest(skill))?.id;
    const action=ingestReview?`<a class="button small" href="#formal-ingest-review-${viewActions.escapeHTML(ingestReviewIdentity)}">核对迟到战斗证据</a>`:work.postgameChecks?.length?`<a class="button small" href="#postgame-combat-${viewActions.escapeHTML(work.postgameChecks[0].skillRequestId)}">核对局后结果</a>`:review?`<a class="button small" href="#skill-request-${review.id}">${viewActions.collaborationMissing(review).length||viewActions.evidenceMissing(review).length?'查看协作':'前往核对'}</a>`:work.combatReports.length?`<a class="button small" href="#combat-report-${work.combatReports[0].id}">核对击杀登记</a>`:work.battleReports.length?`<a class="button small" href="#skill-battle-report-${work.battleReports[0].id}">核对技能战斗</a>`:work.targets.length?`<button class="button small" data-action="confirm-viper-target" data-request="${work.targets[0].id}">确认毒液目标</button>`:work.lions?.length?`<a class="button small" href="#skill-request-${viewActions.escapeHTML(work.lions[0].id)}">核对狮子生效榜</a>`:work.foxes?.length?`<a class="button small" href="#skill-request-${viewActions.escapeHTML(work.foxes[0].requestId)}">查看狐狸</a>`:reportSkill?`<a class="button small" href="#skunk-damage-${reportSkill}">查看登记</a>`:work.binding?'<a class="button small" href="#god-bind-form">补录共生者</a>':work.eliminations.length?`<a class="button small" href="#rank-${viewState.room.current.rankings.indexOf(work.eliminations[0])+1}">补充淘汰回合</a>`:work.readyFinish?'<button class="button small" data-action="finish_game" data-submit>确认完赛</button>':'';
    return `<div class="collaboration-alert judge-work-alert${quiet?' is-acknowledged':''}" role="${quiet?'status':'alert'}"><span class="collaboration-alert-icon" aria-hidden="true">!</span><div><strong>裁判有待处理事项 · ${work.total} 项${quiet?'':'<span class="collaboration-sound-state" data-collaboration-sound-state></span>'}</strong><p>${viewActions.escapeHTML(details.join('；'))}。</p><p>${quiet?'提醒已停止，仍可继续核对。':work.waitingEvidence.length?'所需截图尚未齐全，请等待选手回复或上传观战截图，齐全后再确认。':'请核对上述事项；点击已知晓可停止闪烁与声音提醒，事项仍待处理。'}</p></div><div class="collaboration-alert-actions">${quiet?'':'<button type="button" class="button small enable-sound" data-action="enable-collaboration-sound" hidden>开启声音提醒</button>'}<button type="button" class="button outline small collaboration-acknowledge" data-action="acknowledge-judge-work" title="仅停止闪烁与声音提醒，事项仍待处理" ${quiet?'disabled':''}>已知晓</button>${action.replace(/class="button small"/g,'class="button gold small judge-work-primary"').replace(/>[^<]+<\/(a|button)>/g,'>前往处理</$1>')}</div></div>`;
  }
  const requests=viewActions.activeCollaborationRequests();if(!requests.length)return viewActions.pregameAttentionMarkup()||viewActions.postgameAttentionMarkup();
  const audible=viewActions.collaborationSoundRequests(),acknowledgements=viewActions.collaborationAcknowledgementRequests(),knowledgeOnly=requests.every(request=>['acknowledgement','two_step'].includes(request.collaboration?.mode)),twoStep=requests.some(request=>request.collaboration?.mode==='two_step');
  const sources=requests.filter(request=>request.collaboration?.mode==='two_step'&&viewActions.collaborationAcknowledgementMissing(request).includes(viewActions.myPlayer()?.id)).map(viewActions.skillReceiptSourceMarkup).join('');
  return `<div class="collaboration-alert" role="alert"><span class="collaboration-alert-icon" aria-hidden="true">!</span><div><strong>${knowledgeOnly?twoStep?'技能通知 · 请确认收到':'魅惑提醒 · 请确认知晓':'需要你的协作确认'}${requests.length>1?` · ${requests.length} 项待完成`:''}<span class="collaboration-sound-state" data-collaboration-sound-state></span></strong>${sources}<p>${knowledgeOnly?twoStep?'请阅读下方的技能要求，并确认收到。确认后声音和视觉提醒停止，实际执行由裁判在对局中确认。':'请阅读下方的对位限制，并确认知晓。确认后声音和视觉提醒停止。':`请按裁判通知完成要求${requests.some(request=>viewActions.evidenceMissing(request).includes(viewActions.myPlayer()?.id))?'并上传所需截图':''}。${audible.length?'点击已知晓可停止声音，完成确认后视觉提醒停止。':'已知晓；完成要求并确认后，视觉提醒停止。'}`}</p></div><div class="collaboration-alert-actions"><a class="button small" href="#skill-request-${requests[0].id}">前往确认</a>${acknowledgements.length?`<button class="button small collaboration-acknowledge" data-action="acknowledge-collaboration">${twoStep?'确认收到':'已知晓，马上行动'}</button>`:''}${audible.length?'<button class="button small enable-sound" data-action="enable-collaboration-sound" hidden>开启声音提醒</button>':''}</div></div>`;
}
// @tournament-end

// @tournament-source {"order":192,"kind":"declaration","name":"pregameAttention"}

export function pregameAttention(){
  if(viewState.room?.phase!=='pregame'||viewState.room.demo?.mode==='player'&&viewState.room.roundNumber>=2)return null;
  const player=viewActions.myPlayer();
  if(player&&viewState.room.formalCompanion?.pregameReady?.confirmedPlayerIds?.includes(player.id))return null;
  if(player){const state=viewActions.lineupSkillState(player.id,viewActions.roleById(viewState.room.current.picks[player.id]));if(['等待发动','待裁判确认','等待目标确认收到'].includes(state.label))return {god:false,role:state.effective,status:state.label==='等待发动'?'waiting':'pending',awaitingReceipt:state.label==='等待目标确认收到'};}
  if(viewActions.isJudge()&&viewActions.pregamePreparationState().pendingCount)return {god:false,role:null,status:'pending',judgeReview:true};
  if(viewActions.isJudge()&&viewActions.godSkillAllowed(viewActions.godEffectiveRole()?.id)){
    const effective=viewActions.godEffectiveRole(),requests=viewActions.godRequests();
    if(!requests.some(r=>r.status==='pending')&&!viewActions.skillUsage(requests,effective?.id).exhausted)return {god:true,role:effective,status:'waiting'};
  }
  return null;
}
// @tournament-end

// @tournament-source {"order":193,"kind":"declaration","name":"pregameAttentionMarkup"}

export function pregameAttentionMarkup(){
  const need=viewActions.pregameAttention();if(!need)return '';const pending=need.status==='pending',state=need.judgeReview?viewActions.pregamePreparationState():null;
  const waitingReceipt=need.awaitingReceipt||state&&!(state.reviewPendingCount??state.pendingCount)&&state.awaitingAcknowledgementCount;
  const heading=need.judgeReview?waitingReceipt?`${state.awaitingAcknowledgementCount} 项赛前通知等待目标确认收到`:`${state.reviewPendingCount??state.pendingCount} 项赛前申请等待裁判确认`:`${need.god?'上帝共生技能':'你的赛前技能'}${waitingReceipt?'等待目标确认收到':pending?'等待裁判确认':'等待发动'} · ${viewActions.escapeHTML(need.role?.name||'')}`;
  const description=waitingReceipt?'裁判已收到声明，相关选手确认收到后即可完成这项赛前准备。':pending?need.judgeReview?'核对下方申请，完成后再确认开局。':'赛前声明已提交，正在等待裁判核对。':'开局前完成声明，交由裁判确认目标与安排。';
  return `<div class="pregame-attention ${pending?'is-pending':''}" role="status"><span aria-hidden="true">${pending?'◷':'✦'}</span><div><strong>${heading}</strong><p>${description}</p></div>${pending?need.judgeReview?'<a class="button small" href="#pregame-review">前往确认台 ↘</a>':'':`<button class="button small" data-action="${need.god?'open-god-skill':'open-skill'}">前往发动技能 ↗</button>`}</div>`;
}
// @tournament-end

// @tournament-source {"order":194,"kind":"declaration","name":"syncCollaborationAlert"}

export function syncCollaborationAlert(){const work=viewActions.judgePendingWork(),judge=!!work&&!viewActions.judgeWorkKnown(work),collaboration=judge||viewActions.activeCollaborationRequests().length>0,pre=viewActions.pregameAttention(),post=viewActions.postgameAttention();viewState.app.classList.toggle('needs-collaboration',collaboration);viewState.app.classList.toggle('needs-judge-action',judge);viewState.app.classList.toggle('needs-pregame-action',!collaboration&&pre?.status==='waiting');viewState.app.classList.toggle('needs-pregame-confirmation',!collaboration&&pre?.status==='pending');viewState.app.classList.toggle('needs-postgame-action',!collaboration&&post?.status==='waiting');viewState.collaborationSound.update(!!viewState.room&&!viewState.room.demo?.observer&&(judge||viewActions.collaborationSoundRequests().length>0));viewActions.refreshCollaborationSoundControls();}
// @tournament-end
