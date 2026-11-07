/* Tournament feature: postgame. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":368,"kind":"declaration","name":"postgamePreparationState"}

export function postgamePreparationState(){
  if(viewState.room?.current?.postgamePreparation)return viewState.room.current.postgamePreparation;
  const participants=(viewState.room?.players||[]).filter(player=>player.name).map(player=>{
    const original=viewActions.roleById(viewState.room.current.picks[player.id]),state=viewActions.lineupSkillState(player.id,original);
    const rank=viewState.room.current.rankings.indexOf(player.id)+1;
    const required=viewActions.skillStages(state.effective?.id).includes('post')&&!(state.effective?.id===viewActions.legacyRoleIdForAnimal('elephant')&&rank<4);
    const status=!required?'unnecessary':state.label==='待裁判确认'?'pending':state.label==='等待发动'?'waiting':'approved';
    return {id:player.id,name:player.name,kind:'player',required,status};
  });
  if(viewState.room?.god){
    const effective=viewActions.godEffectiveRole(),requests=viewActions.godRequests(),publicState=viewState.room.current.skillStates?.[viewState.room.god.id];
    const rank=viewState.room.current.rankings.indexOf(viewState.room.current.god?.boundPlayerId)+1;
    const required=viewActions.isJudge()?viewActions.skillStages(effective?.id).includes('post')&&!(effective?.id===viewActions.legacyRoleIdForAnimal('elephant')&&rank<4):publicState?.label==='等待发动'||publicState?.label==='待裁判确认';
    const status=!required?'unnecessary':requests.some(request=>request.status==='pending')||publicState?.label==='待裁判确认'?'pending':viewActions.skillUsage(requests,effective?.id).exhausted||publicState?.label==='已经发动'?'approved':'waiting';
    participants.push({id:viewState.room.god.id,name:viewState.room.god.name,kind:'god',required,status});
  }
  const required=participants.filter(person=>person.required),waitingIds=required.filter(person=>person.status==='waiting').map(person=>person.id);
  const pendingCount=required.filter(person=>person.status==='pending').length;
  return {participants,requiredCount:required.length,submittedCount:required.filter(person=>['pending','approved'].includes(person.status)).length,confirmedCount:required.filter(person=>person.status==='approved').length,pendingCount,waitingIds,ready:!waitingIds.length&&!pendingCount};
}
// @tournament-end

// @tournament-source {"order":369,"kind":"declaration","name":"postgameCueClass"}

export function postgameCueClass(status){return viewState.room?.phase==='postgame'?(status==='waiting'?'is-pregame-waiting':status==='pending'?'is-pregame-pending':''):'';}
// @tournament-end

// @tournament-source {"order":370,"kind":"declaration","name":"postgameAttention"}

export function postgameAttention(){
  if(viewState.room?.phase!=='postgame'||viewState.room.demo?.mode==='player'&&viewState.room.roundNumber>=2)return null;
  const id=viewActions.myPlayer()?.id||(viewActions.isJudge()&&viewState.session?.name===viewState.room.god?.name?viewState.room.god.id:null);
  const person=viewActions.postgamePreparationState().participants.find(entry=>entry.id===id);
  return person?.required&&['waiting','pending'].includes(person.status)?person:null;
}
// @tournament-end

// @tournament-source {"order":371,"kind":"declaration","name":"postgameAttentionMarkup"}

export function postgameAttentionMarkup(){
  const person=viewActions.postgameAttention();if(!person)return '';
  const pending=person.status==='pending',preparation=viewState.room.current.postgamePreparation;
  const combat=(preparation?.combatChecks||[]).some(check=>check.required&&check.participantId===person.id&&check.status!=='approved');
  const armor=(preparation?.armorChecks||[]).some(check=>check.required&&check.participantId===person.id&&check.status!=='approved'),registration=combat||armor;
  return `<div class="pregame-attention ${pending?'is-pending':''}" role="status"><span aria-hidden="true">${pending?'◷':'✦'}</span><div><strong>${registration?'你的局后登记':person.kind==='god'?'上帝共生技能':'你的局后技能'}${pending?'等待裁判确认':registration?'等待登记':'等待发动'}</strong><p>${pending?'申请已提交，等待核对完成后进入结算。':armor&&!combat?'登记夺冠时有甲或无甲；两种状态都需裁判确认。':registration?'核对真实击杀结果；没有触发也需提交确认。':'在本局积分结算前完成最后一次技能声明。'}</p></div>${pending?'':`<button type="button" class="button small" data-action="${armor&&!combat?'view-postgame-armor':registration?'view-postgame-combat':person.kind==='god'?'open-god-skill':'open-skill'}">${registration?'前往登记结果':'前往发动技能'} ↗</button>`}</div>`;
}
// @tournament-end

// @tournament-source {"order":372,"kind":"declaration","name":"postgameBlockers"}

export function postgameBlockers(){
  const blockers=[],pending=viewActions.pendingSkills().length,combat=(viewState.room.current.combatReports||[]).filter(report=>report.status==='pending').length;
  const settlementPending=viewState.room.current.postgamePreparation?.settlementPendingCount||0;
  if(settlementPending)blockers.push(`${settlementPending} 项结算证据尚待裁判复核`);
  const checks=viewState.room.current.postgamePreparation?.combatChecks||[];
  const waitingChecks=checks.filter(check=>check.required&&check.status==='waiting').length,pendingChecks=checks.filter(check=>check.required&&check.status==='pending').length;
  if(waitingChecks)blockers.push(`${waitingChecks} 项局后击杀结果尚未登记`);
  if(pendingChecks)blockers.push(`${pendingChecks} 项局后击杀结果等待裁判确认`);
  const armorWaiting=(viewState.room.current.postgamePreparation?.armorChecks||[]).filter(check=>check.required&&check.status==='waiting').length;
  if(armorWaiting)blockers.push(`${armorWaiting} 项夺冠护甲状态尚未登记`);
  const battles=(viewState.room.current.battleReports||[]).filter(report=>report.status==='pending').length;
  const collaboration=(viewState.room.current.skills||[]).filter(request=>viewActions.collaborationMissing(request).length).length,targets=viewActions.awaitingTargets().length,timings=viewActions.missingEliminationPlayers().length;
  if(pending)blockers.push(`${pending} 项技能或反甲登记等待裁判确认`);
  if(combat)blockers.push(`${combat} 条击杀登记等待裁判确认`);
  if(battles)blockers.push(`${battles} 条技能战斗登记等待裁判确认`);
  if(collaboration)blockers.push(`${collaboration} 项协作尚未完成`);
  if(targets)blockers.push(`${targets} 项毒液目标尚未确认`);
  if((viewState.room.current.skills||[]).some(request=>request.status==='approved'&&request.payload?.awaitingArmor&&request.effectStatus!=='ineffective'))blockers.push('苍鹰的全员初始护甲尚未登记');
  if(timings)blockers.push(`${timings} 位选手的必要淘汰回合尚未登记`);
  if(viewState.room.current.rankings.filter(Boolean).length!==8)blockers.push('请先登记完整的八人名次');
  if(viewState.room.roundNumber===1&&viewState.room.current.god?.borrowedRoleId&&!viewState.room.current.god.boundPlayerId)blockers.push('请先确认首局第 8 回合的共生者');
  const beetleVotes=(viewState.room.current.postgamePreparation?.beetleChecks||[]).filter(check=>check.required&&check.status==='waiting').length;
  if(beetleVotes)blockers.push(`${beetleVotes} 项蜣螂记名投票尚未投完`);
  return blockers;
}
// @tournament-end

// @tournament-source {"order":373,"kind":"declaration","name":"postgameStartMarkup"}

export function postgameStartMarkup(location){
  if(!viewActions.isJudge())return '';
  const state=viewActions.postgamePreparationState(),blockers=viewActions.postgameBlockers();
  const label=blockers.length?'仍有登记或协作待确认':state.waitingIds.length?`${state.waitingIds.length} 人等待局后申报或登记`:'局后准备已齐，等待最终确认';
  return `<div class="phase-actions postgame-start-actions" data-postgame-start="${location}"><p class="phase-status ${!state.waitingIds.length&&!blockers.length?'ready':''}">${label}</p><button type="button" class="button gold" data-action="prepare_settlement" data-submit>确认局后技能，进入积分结算</button></div>`;
}
// @tournament-end

// @tournament-source {"order":374,"kind":"declaration","name":"postgameProgressMarkup"}

export function postgameProgressMarkup(){
  const state=viewActions.postgamePreparationState(),review=viewActions.roundReviewProgressState();
  const final=state.waitingIds.length?'等待局后申报或登记':state.pendingCount?'等待裁判核对':review.label;
  return `<div class="stage-progress-group postgame-progress">${viewActions.stageProgressMarkup({label:'局后技能',count:state.submittedCount,total:state.requiredCount,help:state.waitingIds.length?`${state.waitingIds.length} 人等待申报或登记`:'局后声明与结果已齐，无需申报者不计入',state:state.submittedCount===state.requiredCount?'ready':'waiting',ariaLabel:'局后技能发动进度'})}${viewActions.stageProgressMarkup({label:'裁判确认',count:state.confirmedCount,total:state.requiredCount,help:state.pendingCount?`${state.pendingCount} 人等待裁判确认`:'暂无待确认申请',state:state.confirmedCount===state.requiredCount?'ready':'pending',ariaLabel:'局后裁判确认进度'})}${viewActions.stageProgressMarkup({label:final,symbol:'◷',help:state.waitingIds.length?'完成局后声明与结果登记，再确认进入结算。':review.help,state:state.waitingIds.length?'waiting':'pending'})}</div>`;
}
// @tournament-end

// @tournament-source {"order":375,"kind":"declaration","name":"refreshPostgamePreparation"}

export async function refreshPostgamePreparation(){
  const id=viewState.room?.id,round=viewState.room?.roundNumber;
  if(!id||viewState.busy||!viewActions.isJudge()||viewState.room.phase!=='postgame')return false;
  viewActions.setBusy(true);
  try{const result=await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`);if(viewState.room?.id!==id)return false;viewActions.acceptRoom(result.room,true);if(viewState.room.phase!=='postgame'||viewState.room.roundNumber!==round||!viewActions.isJudge()){document.getElementById('skill-dialog').close();viewActions.toast('本局流程或操作身份已变化，请重新检查。');return false;}return true;}
  catch(error){viewActions.toast(error.message,true);return false;}
  finally{viewActions.setBusy(false);}
}
// @tournament-end

// @tournament-source {"order":376,"kind":"declaration","name":"openPostgameStartDialog"}

export async function openPostgameStartDialog(){
  if(!await viewActions.refreshPostgamePreparation())return;
  const state=viewActions.postgamePreparationState(),blockers=viewActions.postgameBlockers();
  if(!state.waitingIds.length&&!state.pendingCount&&!blockers.length){await viewActions.act('prepare_settlement',{},'局后准备已确认，进入积分结算');return;}
  const dialog=document.getElementById('skill-dialog'),waiting=state.participants.filter(person=>person.status==='waiting'),pending=state.participants.filter(person=>person.status==='pending');
  const canSkip=waiting.length>0&&!state.pendingCount&&!blockers.length;
  dialog.innerHTML=`<form id="postgame-start-form" data-room="${viewState.room.id}" data-round="${viewState.room.roundNumber}" data-waiting="${viewActions.escapeHTML(JSON.stringify(state.waitingIds))}"><div class="dialog-heading"><div><p class="eyebrow muted">POSTGAME / FINAL CHECK</p><h2 id="skill-dialog-title">局后准备尚未完成</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭局后检查">×</button></div><div class="dialog-body">${waiting.length?`<div class="pregame-check-group is-waiting"><strong>等待申报 / 登记 · ${waiting.length} 人</strong><ul>${waiting.map(person=>`<li>${viewActions.escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>进入结算后，这些局后技能不会再补报。</p></div>`:''}${pending.length?`<div class="pregame-check-group is-pending"><strong>等待裁判确认 · ${pending.length} 人</strong><ul>${pending.map(person=>`<li>${viewActions.escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul></div>`:''}${blockers.length?`<div class="pregame-check-group is-pending"><strong>先完成登记与协作</strong><ul>${blockers.map(label=>`<li>${viewActions.escapeHTML(label)}</li>`).join('')}</ul><p>上述事项不能跳过，请先核对完成。</p></div>`:''}${canSkip?'<label class="checkbox-label pregame-skip-confirm"><input type="checkbox" name="skipConfirmed" required>已确认以上人员本局不发动局后技能</label>':''}</div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续处理局后技能</button>${canSkip?'<button type="submit" class="button gold" data-submit>确认跳过未发动技能，进入结算</button>':'<button type="button" class="button gold" data-action="view-postgame-review">返回裁判确认台</button>'}</div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":377,"kind":"declaration","name":"submitPostgameStart"}

export async function submitPostgameStart(form){
  if(!form.elements.skipConfirmed?.checked||viewState.busy)return;
  const expected=JSON.parse(form.dataset.waiting),targetRoom=form.dataset.room,targetRound=Number(form.dataset.round);
  if(viewState.room?.id!==targetRoom||viewState.room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();viewActions.toast('本局流程已变化，请重新检查局后准备。',true);return;}
  if(!await viewActions.refreshPostgamePreparation())return;
  const state=viewActions.postgamePreparationState(),unchanged=JSON.stringify([...expected].sort())===JSON.stringify([...state.waitingIds].sort());
  if(viewState.room.id!==targetRoom||viewState.room.roundNumber!==targetRound||!unchanged||state.pendingCount||viewActions.postgameBlockers().length){document.getElementById('skill-dialog').close();viewActions.toast('局后申请刚有变化，请核对最新状态后再确认。',true);await viewActions.openPostgameStartDialog();return;}
  const result=await viewActions.act('prepare_settlement',{skipPostgamePlayerIds:expected},'局后准备已确认，进入积分结算');
  if(result)document.getElementById('skill-dialog').close();
}
// @tournament-end

// @tournament-source {"order":378,"kind":"declaration","name":"postgameCombatChecksMarkup"}

export function postgameCombatChecksMarkup(){
  if(!['postgame','settlement'].includes(viewState.room.phase))return '';
  const judge=viewActions.isJudge(),mine=viewActions.myPlayer()?.id;
  const checks=(viewState.room.current.postgamePreparation?.combatChecks||[]).filter(check=>check.required&&(judge||check.kind!=='god'&&check.playerId===mine));
  if(!checks.length)return '';
  return `<section id="postgame-combat-checks" class="postgame-combat-checks"><div class="panel-heading"><div><h3>局后击杀结果核对</h3><p class="field-help">雄鸡「仁」与蜘蛛「投毒」须在结算前核对；未触发也需确认。</p></div></div><div class="skill-review-grid">${checks.map(check=>{
    const skill=(viewState.room.current.skills||[]).find(request=>request.id===check.skillRequestId),rooster=Number(check.roleId)===viewActions.legacyRoleIdForAnimal('rooster');
    const title=(skill?viewActions.skillActorName(skill):viewActions.playerName(check.playerId))+' · '+(rooster?'五德 · 仁':'蜘蛛 · 投毒');
    const trigger=check.trigger;
    const status=check.status,labels={waiting:'等待登记',pending:'待裁判确认',approved:'已确认'},pendingCombat=check.hasPendingCombat||(viewState.room.current.combatReports||[]).some(report=>report.skillRequestId===check.skillRequestId&&report.status==='pending');
    const detail=trigger?`第 ${trigger.gameRound} 回合 · ${viewActions.playerName(trigger.killerId)} 击杀 ${viewActions.playerName(trigger.victimId)}`:check.ineffectiveReason||(check.noTrigger&&['pending','approved'].includes(status)?'本局未触发。':'尚无有效击杀记录；若未触发，请明确确认。');
    return `<article id="postgame-combat-${viewActions.escapeHTML(check.skillRequestId)}" class="notice-card skill-review-card ${status==='approved'?'is-complete':'is-waiting'}"><div class="skill-review-heading"><strong>${viewActions.escapeHTML(title)}</strong><span class="skill-state ${status==='approved'?'approved':status==='pending'?'pending':'waiting'}">${labels[status]||'等待登记'}</span></div><p>${viewActions.escapeHTML(detail)}</p>${trigger&&rooster?`<p class="field-help">该回合结束后仍存活：${viewActions.escapeHTML((trigger.alivePlayerIds||[]).map(viewActions.playerName).join('、')||'无')}。各 +1 分，免疫与反弹按规则结算。</p>`:''}${pendingCombat?'<p class="field-help">击杀登记等待裁判确认，完成后再核对局后结果。</p>':''}${check.stale?'<p class="field-help">登记或目标已修改，请重新核对。</p>':''}${check.judgeNote?`<p class="skill-review-meta">${viewActions.escapeHTML(check.judgeNote)}</p>`:''}<div class="skill-review-actions">${status==='waiting'?`<button type="button" class="button outline small" data-action="view-combat-registration" data-request="${viewActions.escapeHTML(check.skillRequestId)}">${check.hasTrigger?'核对 / 更正击杀':'登记实际击杀'}</button><button type="button" class="button ${judge?'gold':'outline'} small" data-action="submit-postgame-combat-check" data-request="${viewActions.escapeHTML(check.skillRequestId)}" data-no-trigger="${!check.hasTrigger}" data-submit ${pendingCombat?'disabled':''}>${judge?check.hasTrigger?'确认已登记结果':'确认本局未触发':check.hasTrigger?'提交局后结果核对':'本局未触发，提交确认'}</button>`:status==='pending'&&judge?`<button type="button" class="button outline small" data-action="reject-postgame-combat-check" data-request="${viewActions.escapeHTML(check.skillRequestId)}" data-submit>退回重填</button><button type="button" class="button gold small" data-action="approve-postgame-combat-check" data-request="${viewActions.escapeHTML(check.skillRequestId)}" data-submit>确认${check.noTrigger?'未触发':'局后结果'}</button>`:''}</div></article>`;
  }).join('')}</div></section>`;
}
// @tournament-end

// @tournament-source {"order":379,"kind":"declaration","name":"postgamePandaMarkup"}

export function postgamePandaMarkup(){
  if(!['postgame','settlement'].includes(viewState.room.phase)||!viewActions.isJudge())return '';
  const pandas=(viewState.room.current.skills||[]).filter(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy'&&Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('panda'));
  if(!pandas.length)return '';
  return `<div class="postgame-panda-reviews"><h3>熊猫 · 同时出局裁定</h3><p class="field-help">团宠已按名次自动计分。同回合淘汰仍按名次判断先后；只有裁判确认同时出局时才需登记。</p><div class="skill-review-grid">${pandas.map(request=>`<article class="notice-card"><strong>${viewActions.escapeHTML(viewActions.skillActorName(request))} · 团宠</strong><p>${request.payload?.simultaneousPlayerIds?.length?'已登记同时出局：'+viewActions.escapeHTML(request.payload.simultaneousPlayerIds.map(viewActions.playerName).join('、')):'按名次自动计算，可补充同时出局的选手。'}</p><button type="button" class="button outline small" data-action="adjudicate-panda" data-request="${request.id}">登记同时出局</button></article>`).join('')}</div></div>`;
}
// @tournament-end

// @tournament-source {"order":379.1,"kind":"declaration","name":"dungBeetleBallotsMarkup"}

export function dungBeetleBallotsMarkup(){
  if(!['postgame','settlement'].includes(viewState.room?.phase))return '';
  const checks=viewState.room.current.postgamePreparation?.beetleChecks||[];
  if(!checks.length)return '';
  const judge=viewActions.isJudge(),mine=viewActions.myPlayer()?.id,open=viewState.room.phase==='postgame',esc=viewActions.escapeHTML;
  const own=voter=>voter.kind==='player'&&voter.voterId===mine;
  const waitingMine=open&&checks.some(check=>check.required&&check.voters.some(voter=>own(voter)&&voter.vote==null));
  return `<section id="dung-beetle-ballots" class="postgame-combat-checks dung-beetle-ballots"><div class="panel-heading"><div><h3>蜣螂 · 酒馆清道夫记名投票</h3><p class="field-help">上帝与最终第 1–4 名各 1 票，记名公开，全部投完才能结算。判定本局是否在推粪球（包括但不限于非主流阵容、上限极低阵容）：≥3 票 +2，2 票 0，≤1 票 −1.5。上帝的票由裁判登记，缺席者可由裁判代登记。</p></div></div>${waitingMine?'<div class="pregame-attention" role="status"><span aria-hidden="true">✦</span><div><strong>请投出你的一票</strong><p>你位列最终前四，需要为蜣螂的阵容投票。</p></div></div>':''}<div class="skill-review-grid">${checks.map(check=>{
    const cast=check.voters.filter(voter=>voter.vote!=null).length,done=!check.required||check.status==='approved';
    const title=`${check.kind==='god'?'上帝共生 · ':''}${viewActions.playerName(check.subjectId)} 的阵容`;
    const state=!check.required?'无需投票':done?`投票完成 · ${check.yesCount}/5 票认定推粪球`:`已投 ${cast}/5`;
    const rows=check.voters.map(voter=>{
      const canVote=open&&check.required&&(judge||own(voter));
      const ballot=voter.vote==null?'<span class="skill-state waiting">未投</span>':`<span class="skill-state ${voter.vote?'approved':'idle'}">${voter.vote?'在推粪球':'不是'}</span>`;
      const buttons=canVote?`<span class="skill-review-actions">${[[true,'是，在推粪球'],[false,'不是']].map(([value,label])=>`<button type="button" class="button ${voter.vote===value?'gold':'outline'} small" data-action="dung-beetle-vote" data-request="${esc(check.skillRequestId)}" data-voter="${esc(voter.voterId)}" data-vote="${value}" data-submit>${judge&&!own(voter)?(voter.kind==='god'?'上帝：':'代登记：'):''}${label}</button>`).join('')}</span>`:'';
      return `<li class="dung-beetle-voter${own(voter)?' is-own':''}" data-beetle-voter="${esc(voter.voterId)}"><span>${voter.kind==='god'?'上帝':`第 ${voter.rank} 名`} · ${esc(voter.name)}${own(voter)?'（你）':''}</span>${ballot}${voter.onBehalf?'<span class="field-help">裁判代登记</span>':''}${buttons}</li>`;
    }).join('');
    const tier=check.tavernTier!=null?`<p class="field-help">已确认出局或夺冠瞬间的酒馆等级：${esc(check.tavernTier)} 本</p>`:check.declarationStatus==='pending'?'<p class="field-help">酒馆等级等待裁判确认，投票可以先进行。</p>':'';
    return `<article id="dung-beetle-ballot-${esc(check.skillRequestId)}" class="notice-card skill-review-card ${done?'is-complete':'is-waiting'}"><div class="skill-review-heading"><strong>${esc(title)}</strong><span class="skill-state ${done?'approved':'waiting'}">${state}</span></div>${check.inactiveReason?`<p>${esc(check.inactiveReason)}</p>`:''}${tier}${check.required?`<ul class="dung-beetle-voters">${rows}</ul>`:''}</article>`;
  }).join('')}</div></section>`;
}
// @tournament-end

// @tournament-source {"order":379.2,"kind":"declaration","name":"castDungBeetleVote"}

export async function castDungBeetleVote(button){
  if(viewState.busy||viewState.room?.phase!=='postgame')return false;
  const vote=button.dataset.vote==='true';
  return viewActions.act('cast_dung_beetle_vote',{skillRequestId:button.dataset.request,voterId:button.dataset.voter,vote},vote?'已投票：在推粪球':'已投票：不是在推粪球');
}
// @tournament-end
