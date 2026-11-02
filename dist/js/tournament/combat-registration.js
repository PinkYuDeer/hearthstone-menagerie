/* Tournament feature: combat-registration. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":295,"kind":"declaration","name":"knownEliminationRound"}

export function knownEliminationRound(playerId){
  const recorded=viewState.room.current.eliminationRounds?.[playerId]||(viewState.room.current.combatEvents||[]).find(event=>event.victimId===playerId&&event.lethal!==false)?.gameRound;
  if(recorded)return recorded;
  const skills=viewState.room.current.skills||[];
  const elephant=skills.find(skill=>{
    if(skill.status!=='approved'||skill.automatic||skill.playerId!==playerId||(skill.kind||skill.payload?.mode)==='copy'||skill.payload?.gameRound==null)return false;
    const role=Number(skill.roleId??viewState.room.current.picks[playerId]);
    if(role!==viewActions.legacyRoleIdForAnimal('parrot'))return role===viewActions.legacyRoleIdForAnimal('elephant');
    const copy=skills.find(candidate=>candidate.status==='approved'&&(candidate.kind||candidate.payload?.mode)==='copy'&&(viewActions.isGodSkill(skill)?viewActions.isGodSkill(candidate)&&candidate.ownerId===skill.ownerId:!viewActions.isGodSkill(candidate)&&candidate.playerId===playerId));
    return Number(copy?.payload?.copiedRoleId??viewState.room.current.picks[copy?.payload?.targetId])===viewActions.legacyRoleIdForAnimal('elephant');
  });
  return elephant?.payload.gameRound||'';
}
// @tournament-end

// @tournament-source {"order":296,"kind":"declaration","name":"requiredEliminationPlayers"}

export function requiredEliminationPlayers(){
  if(Array.isArray(viewState.room.current.timingRequiredPlayerIds))return viewState.room.current.timingRequiredPlayerIds;
  if(viewState.room.roundNumber!==1)return [];
  const skills=(viewState.room.current.skills||[]).filter(request=>request.status==='approved'&&request.kind!=='copy'&&request.payload?.mode!=='copy');
  const gods=skills.filter(viewActions.isGodSkill), required=new Set();
  if(gods.some(request=>[viewActions.legacyRoleIdForAnimal('mouse'),viewActions.legacyRoleIdForAnimal('deer'),viewActions.legacyRoleIdForAnimal('weasel'),viewActions.legacyRoleIdForAnimal('bear'),viewActions.legacyRoleIdForAnimal('monkey'),viewActions.legacyRoleIdForAnimal('mandarin-duck'),viewActions.legacyRoleIdForAnimal('panda')].includes(Number(request.payload?.copiedRoleId||request.roleId)))&&viewState.room.current.rankings[1])required.add(viewState.room.current.rankings[1]);
  if(gods.some(request=>Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('panda')))viewState.room.current.rankings.slice(1).filter(Boolean).forEach(id=>required.add(id));
  if(gods.some(request=>Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('bear'))&&skills.some(request=>!viewActions.isGodSkill(request)&&Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('panda'))){
    const host=viewState.room.current.god?.boundPlayerId;
    if(host&&viewState.room.current.rankings.indexOf(host)>0)required.add(host);
  }
  return [...required];
}
// @tournament-end

// @tournament-source {"order":297,"kind":"declaration","name":"missingEliminationPlayers"}

export function missingEliminationPlayers(){return viewState.room.current.timingMissingPlayerIds||viewActions.requiredEliminationPlayers().filter(id=>!viewActions.knownEliminationRound(id));}
// @tournament-end

// @tournament-source {"order":298,"kind":"declaration","name":"eliminationTimingMarkup"}

export function eliminationTimingMarkup(playerId,rank){
  if(!playerId||rank===1||!viewActions.requiredEliminationPlayers().includes(playerId))return '';
  const gameRound=viewActions.knownEliminationRound(playerId);
  return '<label class="elimination-timing"><span>'+ (rank===2?'淘汰 / 完赛回合':'淘汰回合')+'</span><input type="number" min="1" max="100" value="'+gameRound+'" data-elimination-player="'+viewActions.escapeHTML(playerId)+'" aria-label="'+viewActions.escapeHTML(viewActions.playerName(playerId))+' 的淘汰回合" placeholder="实际回合" '+(!viewActions.isJudge()?'disabled':'')+'><small>'+(gameRound?'已登记':'待裁判登记')+'</small></label>';
}
// @tournament-end

// @tournament-source {"order":299,"kind":"declaration","name":"legacyResultsMarkup"}

export function legacyResultsMarkup(){const allowed=viewActions.isJudge()||(viewState.room.phase==='playing'&&!!viewActions.myPlayer());const rankings=viewState.room.current.rankings;const filled=rankings.filter(Boolean).length;return `<section class="panel result-panel"><div class="panel-heading"><div><p class="eyebrow muted">BATTLEGROUNDS RESULTS</p><h2>这一局，谁走到了最后？</h2></div><span class="tag">${filled} / 8 已登记</span></div><p class="panel-description">炉石对局在游戏内进行。按最终名次登记选手，已选择的人不会在其他名次重复出现。</p>${viewActions.requiredEliminationPlayers().length?`<p class="timing-notice">首局上帝的技能从第 9 回合生效。请裁判填写下方必要的实际淘汰回合，区分前 8 回合与生效后的结果。${viewActions.missingEliminationPlayers().length?' 尚待登记：'+viewActions.escapeHTML(viewActions.missingEliminationPlayers().map(viewActions.playerName).join('、')): ' 必要时点已登记。'}</p>`:''}<div class="rank-results">${rankings.map((id,i)=>`<div class="rank-row"><span class="rank-number ${i===0?'first':''}">${String(i+1).padStart(2,'0')}<small>名</small></span><label class="sr-only" for="rank-${i+1}">第 ${i+1} 名选手</label><select id="rank-${i+1}" data-rank="${i+1}" ${!allowed?'disabled':''}>${viewActions.playerOptions(id||'',rankings.filter((p,k)=>p&&k!==i),'空 · 尚未登记',false)}</select><span class="rank-base">${viewState.room.baseScores[i]} 分</span>${viewActions.eliminationTimingMarkup(id,i+1)}</div>`).join('')}</div><div class="phase-actions">${viewActions.isJudge()?`<button class="button gold" data-action="prepare_settlement" data-submit ${filled!==8?'disabled':''}>八人成绩确认，进入结算</button>`:`<p class="waiting-note">${filled===8?'八人成绩已登记，等待裁判核对。':'成绩实时共享，登记后等待裁判确认。'}</p>`}</div></section>`;}
// @tournament-end

// @tournament-source {"order":300,"kind":"declaration","name":"flamingoCombatFormMarkup"}

export function flamingoCombatFormMarkup(skill){
  const targetId=skill.payload?.targetId;
  if(!targetId)return '';
  if((viewState.room.formalCompanion?.registrations||[]).some(item=>item.type==='ingest_domain_registration'&&item.payload?.requestId===skill.id
    &&item.payload.metric==='kills'&&item.payload.windowClosed===true&&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict)))return '<p class="empty-compact">操纵目标的真实击杀已核对，无需重复填写；证据更正请在本局信息登记中复核。</p>';
  return `<form class="player-combat-form combat-form" id="combat-skill-${viewActions.escapeHTML(skill.id)}" data-skill="${skill.id}" data-effective-role="25" data-combat-subject="${viewActions.escapeHTML(targetId)}"><div class="combat-form-heading"><strong>${viewActions.escapeHTML(viewActions.playerName(skill.playerId))} · 操纵击杀记录</strong><span>仅技能主体和裁判可见</span></div><p class="field-help">登记 ${viewActions.escapeHTML(viewActions.playerName(targetId))} 的真实击杀；重复登记的同一次击杀不会重复计分。</p><label>被击杀选手<select name="combatTargetId" data-no-player-random required>${viewActions.playerOptions('',[targetId],'选择被击杀选手')}</select></label><label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际游戏回合" required></label><button class="button outline" data-submit type="submit">${viewActions.isJudge()?'确认击杀':'提交击杀记录'}</button></form>`;
}
// @tournament-end

// @tournament-source {"order":301,"kind":"declaration","name":"playerCombatFormMarkup"}

export function playerCombatFormMarkup(skill){
  const effective=Number(skill.payload?.copiedRoleId||skill.roleId);
  if((viewState.room.formalCompanion?.registrations||[]).some(item=>item.type==='ingest_domain_registration'&&item.payload?.requestId===skill.id
    &&item.payload.metric===(effective===viewActions.legacyRoleIdForAnimal('rooster')?'ren':'kills')&&item.payload.windowClosed===true
    &&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict)))return '<p class="empty-compact">适用范围内的真实击杀已核对，无需重复填写；证据更正请在本局信息登记中复核。</p>';
  if(effective===viewActions.legacyRoleIdForAnimal('rooster'))return viewActions.roosterCombatFormMarkup(skill);if(effective===viewActions.legacyRoleIdForAnimal('flamingo'))return viewActions.flamingoCombatFormMarkup(skill);
  const targetIds=effective===viewActions.legacyRoleIdForAnimal('white-wolf')?skill.payload?.targetIds||[skill.payload?.targetId].filter(Boolean):[skill.payload?.targetId].filter(Boolean);
  const targetOptions=targetIds.map(id=>`<option value="${id}">${viewActions.escapeHTML(viewActions.playerName(id))}</option>`).join('');
  return `<form class="player-combat-form combat-form" id="combat-skill-${viewActions.escapeHTML(skill.id)}" data-skill="${skill.id}" data-effective-role="${effective}"><div class="combat-form-heading"><strong>${effective===viewActions.legacyRoleIdForAnimal('white-wolf')?'我的狩猎记录':'我的投毒记录'}</strong><span>选手登记 · 裁判核对</span></div>${effective===viewActions.legacyRoleIdForAnimal('white-wolf')?`<label>本次战斗结果<select name="outcome" aria-label="本次战斗结果" required><option value="kill">我击杀了目标</option><option value="death">我被目标击杀</option></select></label><label>涉及的目标<select data-player-picker name="combatTargetId" aria-label="涉及的目标" required><option value="">选择已声明目标</option>${targetOptions}</select></label>`:`<label>被击杀的投毒目标<select data-player-picker name="combatTargetId" aria-label="被击杀的投毒目标" required>${targetOptions}</select></label><label>本次击杀者<select name="killerId" aria-label="本次击杀者" required>${viewActions.playerOptions('',targetIds,'选择实际击杀者',false)}</select></label>`}<label>击杀发生的回合<input name="gameRound" aria-label="击杀发生的回合" type="number" min="1" max="100" placeholder="实际游戏回合" required></label><button class="button outline" type="submit" data-submit>提交击杀记录</button></form>`;
}
// @tournament-end

// @tournament-source {"order":302,"kind":"declaration","name":"combatMarkup"}

export function combatMarkup(){
  const events=viewState.room.current.combatEvents||[],reports=viewState.room.current.combatReports||[],judge=viewActions.isJudge();
  const reviewSources=(viewState.room.current.skills||[]).filter(skill=>skill.status==='approved'&&(skill.kind||skill.payload?.mode)!=='copy'&&skill.playerId&&[viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(Number(skill.payload?.copiedRoleId||skill.roleId)));
  const roosterSources=reviewSources.filter(skill=>Number(skill.payload?.copiedRoleId||skill.roleId)===viewActions.legacyRoleIdForAnimal('rooster'));
  const editable=judge&&(['playing','postgame'].includes(viewState.room.phase)||viewState.room.phase==='settlement'&&reviewSources.some(skill=>[viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(Number(skill.payload?.copiedRoleId||skill.roleId))));
  const canRemove=event=>judge&&(['playing','postgame'].includes(viewState.room.phase)||viewState.room.phase==='settlement'&&(roosterSources.length||reviewSources.some(skill=>Number(skill.payload?.copiedRoleId||skill.roleId)===viewActions.legacyRoleIdForAnimal('flamingo')?skill.payload?.targetId===event.killerId:skill.payload?.targetId===event.victimId)));
  const mine=viewActions.myPlayer()?.id,skills=['playing','postgame','settlement'].includes(viewState.room.phase)?(viewState.room.current.skills||[]).filter(skill=>skill.visibility!=='status'&&skill.status==='approved'&&skill.kind!=='copy'&&skill.playerId&&skill.effectStatus!=='ineffective'&&(viewState.room.phase==='playing'?[viewActions.legacyRoleIdForAnimal('white-wolf'),viewActions.legacyRoleIdForAnimal('flamingo')]:viewState.room.phase==='settlement'?[viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')]:[viewActions.legacyRoleIdForAnimal('white-wolf'),viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')]).includes(Number(skill.payload?.copiedRoleId||skill.roleId))&&(judge?[viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(Number(skill.payload?.copiedRoleId||skill.roleId)):!viewActions.isGodSkill(skill)&&skill.playerId===mine)):[];
  const pending=reports.filter(report=>report.status==='pending');
  const reportCards=reports.map(report=>`<article id="combat-report-${report.id}" class="notice-card skill-review-card ${report.status==='approved'?'is-complete':'is-waiting'}"><div class="skill-review-heading"><strong>${viewActions.escapeHTML(report.submittedBy?.name||viewActions.playerName(report.playerId))} · 击杀登记</strong><span class="skill-state ${report.status}">${({pending:'待裁判核对',approved:'已确认',rejected:'已退回',withdrawn:'已撤回',revoked:'已撤销'})[report.status]||report.status}</span></div><div class="skill-choices"><div class="skill-choice"><span>实际击杀</span><strong>${viewActions.escapeHTML(viewActions.playerName(report.killerId))} → ${viewActions.escapeHTML(viewActions.playerName(report.victimId))}</strong></div><div class="skill-choice"><span>游戏回合</span><strong>第 ${report.gameRound} 回合</strong></div></div>${report.judgeNote?`<p class="skill-review-meta">${viewActions.escapeHTML(report.judgeNote)}</p>`:''}${report.status==='pending'?`<div class="skill-review-actions">${judge?`<button class="button outline small" data-action="reject-combat-report" data-report="${report.id}">退回登记</button><button class="button gold small" data-action="approve-combat-report" data-report="${report.id}">确认击杀</button>`:`<button class="button outline small" data-action="remove-combat-report" data-report="${report.id}">撤回登记</button>`}</div>`:''}</article>`).join('');
  return `<section class="panel combat-panel"><div class="panel-heading"><div><p class="eyebrow muted">COMBAT RECORDS</p><h2>击杀登记与核对</h2></div><span class="tag">${events.length} 条已确认${pending.length?' · '+pending.length+' 条待核对':''}</span></div><p class="panel-description">狩猎登记真实击杀；蜘蛛投毒与雄鸡「仁」在局后登记并核对结果，未触发也需确认。裁判可代记，同一次击杀只计一次。河豚被其他玩家真实击杀后引爆，自杀不触发；裁判确认爆炸前名次，受反弹保护者及熊幸存，多名幸存者继续比赛。反甲作用人使用上方的专属登记区。</p>${skills.map(viewActions.playerCombatFormMarkup).join('')}${editable?`<details class="judge-combat-helper"><summary>裁判辅助 · 代记击杀</summary><form id="combat-form" class="combat-form"><label>实际击杀者<select name="killerId" required>${viewActions.playerOptions()}</select></label><label>被击杀选手<select name="victimId" required>${viewActions.playerOptions()}</select></label><label>游戏回合<input name="gameRound" type="number" min="1" max="100" value="10" required></label><label>造成伤害<input name="damage" type="number" min="0" max="1000" placeholder="可留空"></label><label class="checkbox-label"><input name="lethal" type="checkbox" checked>此战斗造成击杀</label><button class="button outline" data-submit type="submit">确认代记战斗</button></form></details>`:''}${reportCards?`<div class="skill-review-grid" aria-label="击杀记录申请">${reportCards}</div>`:''}<div class="combat-list">${events.map(e=>`<div class="combat-item"><span>R${e.gameRound}</span><p><strong>${viewActions.escapeHTML(viewActions.playerName(e.killerId))}</strong> ${e.lethal===false?'对':'击杀'} <strong>${viewActions.escapeHTML(viewActions.playerName(e.victimId))}</strong>${e.damage!==null&&e.damage!==undefined?` · ${e.damage} 点伤害`:''}</p>${judge&&['playing','postgame','settlement'].includes(viewState.room.phase)&&e.lethal!==false&&roosterSources.some(skill=>skill.playerId===e.killerId)?`<button class="button outline small" data-action="edit-rooster-survivors" data-event="${e.id}">存活名单</button>`:''}${canRemove(e)?`<button class="button subtle small" data-action="remove-combat" data-event="${e.id}">撤回</button>`:''}</div>`).join('')||'<p class="empty-compact">尚无已确认的击杀记录。</p>'}</div></section>`;
}
// @tournament-end

// @tournament-source {"order":303,"kind":"declaration","name":"matchLineupMarkup"}

export function matchLineupMarkup(){
  const live=globalThis.ZooFormalCompanion?.rosterStatusMarkup(viewState.room,{playerId:viewActions.myPlayer()?.id,isJudge:viewActions.isJudge(),eliminationRecording: viewState.eliminationRecording});
  const identities=()=>`<section class="panel phase-panel"><div class="panel-heading"><h2>本局动物身份</h2><span class="tag">翻面查看技能</span></div>${viewActions.lineupMarkup()}</section>`;
  return live ? live+(viewState.room.phase==='pregame'?identities():'') : identities();
}
// @tournament-end

// @tournament-source {"order":304,"kind":"declaration","name":"settlementPhaseMarkup"}

// The game's roster becomes the final board below the public skill record.
export function settlementPhaseMarkup(){
  return viewActions.settlementMarkup();
}
// @tournament-end

// @tournament-source {"order":305,"kind":"declaration","name":"playingMarkup"}

export function playingMarkup(){return `<section class="panel phase-panel"><div class="panel-heading"><div><p class="eyebrow muted">ROUND ${String(viewState.room.roundNumber).padStart(2,'0')} / THE ARENA</p><h2>身份就位，准备开局。</h2></div></div>${viewActions.pufferfishOrderMarkup()}${viewActions.eliminationProgressMarkup()}<p class="field-help">先提交需要赛前指定的技能，再在炉石中进行比赛。网页用于选角、协作与结算，不会操控游戏。</p></section>${viewActions.matchLineupMarkup()}${viewActions.godPanelMarkup()}${viewActions.skillCenterMarkup()}${viewActions.refereeSeatsMarkup()}${viewState.room.phase==='playing'?viewActions.resultsMarkup():''}${viewActions.combatMarkup()}`;}
// @tournament-end

// @tournament-source {"order":401,"kind":"declaration","name":"resultsMarkup"}

export function resultsMarkup(){
  let markup=viewActions.legacyResultsMarkup();
  if(viewState.room.workflowVersion!==2)return markup;
  if(viewState.room.phase==='playing')markup=markup.replace('data-action="prepare_settlement"','data-action="finish_game"').replace('八人成绩确认，进入结算','裁判确认完赛，继续结算');
  else markup=markup.replace(/<div class="phase-actions">[\s\S]*?<\/div>/,viewActions.isJudge()?viewActions.postgameStartMarkup('bottom'):'<p class="waiting-note">等待裁判确认局后技能并进入积分结算。</p>');
  if(viewState.room.phase==='playing'&&(viewActions.pendingSkills().length||(viewState.room.current.combatReports||[]).some(report=>report.status==='pending')||(viewState.room.current.battleReports||[]).some(report=>report.status==='pending')||(viewState.room.current.skills||[]).some(request=>viewActions.collaborationMissing(request).length)||viewActions.awaitingTargets().length||viewActions.missingEliminationPlayers().length||viewState.room.roundNumber===1&&viewState.room.current.god?.borrowedRoleId&&!viewState.room.current.god.boundPlayerId&&!viewState.room.current.god.bindingNotRequired))markup=markup.replace(/(<button[^>]*data-action="finish_game"[^>]*)(>)/,(all,start,end)=>start.includes('disabled')?all:`${start} disabled${end}`);
  return (typeof viewActions.earlyGameEndMarkup==='function'?viewActions.earlyGameEndMarkup():'')+markup;
}
// @tournament-end

// @tournament-source {"order":401.1,"kind":"declaration","name":"earlyGameEndDocuments"}
const earlyGameEndDocuments = new WeakSet();
// @tournament-end

/** Shared formal, tutorial and demo control, installed only when rendered. */
// @tournament-source {"order":401.2,"kind":"declaration","name":"registerEarlyGameEnd"}
export function registerEarlyGameEnd(){
  if(typeof document==='undefined'||earlyGameEndDocuments.has(document))return;
  earlyGameEndDocuments.add(document);
  document.addEventListener('submit',async event=>{
    const form=event.target;
    if(!(form instanceof HTMLFormElement)||!form.matches('.early-game-end-form'))return;
    event.preventDefault();
    if(viewState.busy||!viewActions.isJudge()||viewState.room?.demo?.mode==='auto'||!form.reportValidity())return;
    const data=new FormData(form),decision=String(data.get('decision')||'confirm');
    if(await viewActions.act('review_early_game_end',{decision,gameRound:Number(form.dataset.round),
      evidenceDigest:form.dataset.digest,confirmedComplete:data.get('confirmedComplete')==='on',
      note:String(data.get('note')||'').trim()},decision==='withdraw'?'已撤回人工提前终局确认':'已确认真实提前终局，本局不需要共生绑定'))viewActions.clearFormDraft(form);
  });
}
// @tournament-end

// @tournament-source {"order":401.3,"kind":"declaration","name":"earlyGameEndMarkup"}
export function earlyGameEndMarkup(){
  const state=viewState.room?.current?.earlyGameEndConfirmation||viewState.room?.formalCompanion?.earlyGameEndConfirmation;
  if(!viewActions.isJudge()||!state)return '';
  registerEarlyGameEnd();
  const esc=viewActions.escapeHTML,readOnly=viewState.room.demo?.mode==='auto';
  return `<details class="early-game-end-panel"${state.confirmed?'':' open'}><summary>${state.simulated?'模拟 · ':''}${state.confirmed?'已核对提前终局（人工）':'裁判核对真实提前终局'}</summary><form class="early-game-end-form" id="early-game-end-${esc(state.evidenceDigest)}" data-round="${state.gameRound}" data-digest="${esc(state.evidenceDigest)}"><p>已登记八人完整真实名次及七位选手淘汰回合。请核对本局确实在第 ${state.gameRound} 回合结束、未到第9回合的共生生效时间；确认后本局无需绑定上帝共生者，不补造任何自动终局证据。</p><fieldset${readOnly?' disabled':''}><label>核对动作<select name="decision"><option value="confirm">确认提前终局</option><option value="withdraw">撤回人工确认</option></select></label><label>核对说明<input name="note" maxlength="500" required></label><label><input name="confirmedComplete" type="checkbox" required>已完整核对真实终局和全部淘汰回合</label><button class="button gold" type="submit" data-submit>保存提前终局核对</button></fieldset></form></details>`;
}
// @tournament-end

// @tournament-source {"order":402,"kind":"declaration","name":"eliminationProgressMarkup"}

export function eliminationProgressMarkup(){
  const matchmaking=globalThis.ZooFormalCompanion?.matchmakingProgress(viewState.room);
  if(matchmaking)return viewActions.stageProgressMarkup(matchmaking);
  const registered=viewState.room.current.rankings.filter(Boolean).length,eliminated=viewState.room.current.rankings.slice(1).filter(Boolean).length,complete=registered===8;
  const review=complete?viewActions.roundReviewProgressState():null;
  const action=viewActions.isJudge()&&complete?`<button type="button" class="button gold" data-action="${viewState.room.workflowVersion===2?'finish_game':'prepare_settlement'}" data-submit ${review.blockers.length?'disabled':''}>确认完赛</button>`:'';
  return viewActions.stageProgressMarkup({label:complete?review.blockers.length?'等待裁判核对':'等待裁判确认完赛':eliminated===7?'等待登记胜者':'等待出局登记',count:registered,total:8,help:complete?'名次已齐 · '+review.help:eliminated===7?'七位选手已出局，请补齐最后一名胜者。':`比赛进行中 · ${8-registered} 人尚未登记名次`,state:complete?'pending':'waiting',className:'elimination-progress',ariaLabel:'本局名次登记进度',action});
}
// @tournament-end

// @tournament-source {"order":403,"kind":"declaration","name":"syncPufferfishOrder"}

export function syncPufferfishOrder(form){
  if(!form)return;const fields=[...form.querySelectorAll('[data-pufferfish-rank]')],selected=fields.map(field=>field.value).filter(Boolean);
  for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(id=>id===field.value).length>1?'发动前八人名次不能重复':'');}
}
// @tournament-end

// @tournament-source {"order":404,"kind":"declaration","name":"pufferfishOrderMarkup"}

export function pufferfishOrderMarkup(){
  if(!viewState.room.current.pufferfishPlayerId||!['playing','postgame','settlement'].includes(viewState.room.phase))return '';
  const mine=viewActions.myPlayer()?.id,previous=viewState.room.current.pufferfishPreviousRankings||[],blastNotice=(viewState.room.current.notices||[]).find(notice=>Number(notice.roleId)===viewActions.legacyRoleIdForAnimal('pufferfish'));
  if(!viewActions.isJudge()&&(!mine||!blastNotice?.targetIds?.includes(mine)))return '';
  const confirmed=viewState.room.current.pufferfishPreRankings?.length===8;
  const notice=`<p class="notice-card"><strong>河豚已引爆。</strong><br>${viewActions.escapeHTML(blastNotice?.summary||'请暂停操作，配合裁判确认爆炸前即时名次。受反弹保护者及熊幸存，多名幸存者继续比赛。')}</p>`;
  if(!viewActions.isJudge()||!['playing','postgame'].includes(viewState.room.phase))return notice;
  if(confirmed)return notice;
  const order=confirmed?[...viewState.room.current.pufferfishPreRankings]:Array.from({length:8},(_,index)=>previous[index]||'');
  const remaining=viewState.room.players.filter(player=>!order.includes(player.id)).map(player=>player.id);for(let index=0;index<8;index++)if(!order[index])order[index]=remaining.shift();
  return `<section class="panel pufferfish-order-panel"><div class="panel-heading"><div><p class="eyebrow muted">PUFFERFISH / FINAL ORDER</p><h3>确认河豚发动前名次</h3></div></div>${notice}<form id="pufferfish-order-form"><p class="field-help">从高到低登记爆炸前八人即时名次。已出局者保留既有名次；确认后登记爆炸出局者。受反弹保护者及熊幸存，多人幸存时继续比赛。</p><div class="rank-results">${order.map((id,index)=>`<label class="rank-row"><span class="rank-number">${String(index+1).padStart(2,'0')}<small>名</small></span><select name="preRank${index}" data-pufferfish-rank data-no-player-random aria-label="发动前第 ${index+1} 名" required>${viewActions.playerOptions(id,[],'选择选手',false)}</select></label>`).join('')}</div><button class="button gold" type="submit" data-submit>确认爆炸前名次，登记爆炸出局</button></form></section>`;
}
// @tournament-end

// @tournament-source {"order":405,"kind":"declaration","name":"matchPhaseMarkup"}

export function matchPhaseMarkup(){
  const stage=viewState.room.phase;
  const info={pregame:{title:'先准备，再开局。',label:'赛前准备',description:'选手先发起赛前技能；裁判确认目标与执行安排，再开始炉石游戏。'},playing:{title:'身份就位，比赛进行中。',label:'游戏进行',description:'申报局中技能，回复必要的截图，并登记本局名次。全部完成后，由裁判确认完赛。'},postgame:{title:'这一局，还有最后一手。',label:'局后技能',description:'游戏已经完赛。现在发动局后技能；裁判确认后，进入本局积分结算。'}}[stage];
  const pending=viewActions.pendingSkills().length+(viewState.room.current.battleReports||[]).filter(report=>report.status==='pending').length+(viewState.room.current.combatReports||[]).filter(report=>report.status==='pending').length;const awaiting=viewActions.awaitingTargets().length;
  const flow=['pregame','playing','postgame','settlement'];const current=flow.indexOf(stage);
  return `<section class="panel round-flow ${stage==='pregame'?'pregame-flow':stage==='playing'?'playing-flow':'postgame-flow'}"><div class="panel-heading"><div><p class="eyebrow muted">ROUND ${String(viewState.room.roundNumber).padStart(2,'0')} / ${info.label}</p><h2>${info.title}</h2></div></div><p class="panel-description">${info.description}</p><ol class="match-substeps" aria-label="本局比赛流程">${flow.map((key,i)=>`<li class="${i===current?'current':i<current?'done':''}"><span>${String(i+1).padStart(2,'0')}</span>${['赛前技能','游戏进行','局后技能','积分结算'][i]}</li>`).join('')}</ol>${viewActions.pufferfishOrderMarkup()}${stage==='pregame'?viewActions.pregameProgressMarkup():stage==='playing'?viewActions.eliminationProgressMarkup():viewActions.postgameProgressMarkup()}${stage==='pregame'?viewActions.pregameStartMarkup('top'):stage==='postgame'?viewActions.postgameStartMarkup('top'):`<p class="field-help">${pending?`${pending} 项申请待确认。`:''}${awaiting?`${awaiting} 项毒液声明待裁判确认当时目标。`:''}</p>`}</section>${viewActions.matchLineupMarkup()}${viewActions.godPanelMarkup()}${viewActions.skillCenterMarkup()}${viewActions.refereeSeatsMarkup()}${['playing','postgame'].includes(stage)?viewActions.resultsMarkup():''}${stage==='pregame'?'':viewActions.combatMarkup()}`;
}
// @tournament-end
