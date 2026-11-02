/* Tournament feature: achievements. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":109,"kind":"declaration","name":"canRegisterAchievements"}

export function canRegisterAchievements(){
  return !!viewState.room&&['postgame','settlement'].includes(viewState.room.phase)&&!viewState.room.rounds.some(round=>round.number===viewState.room.roundNumber&&round.confirmedAt);
}
// @tournament-end

// @tournament-source {"order":110,"kind":"declaration","name":"achievementReportCardMarkup"}

export function achievementReportCardMarkup(report,editable=false){
  const judge=viewActions.isJudge(),known=Number.isSafeInteger(report.coinCap)&&report.coinCap>=0&&report.coinCap<=1000;
  const labels={pending:known?'等待裁判确认':'需补齐上限',approved:(report.authority==='ingest_auto'||report.source==='ingest')?(report.coinCap>=18?'伴侣已核验 · 达到条件':'伴侣已核验'):(report.coinCap>=18?'已确认 · 达到条件':'已确认'),rejected:'已退回'};
  const approve=known?`<button type="button" class="button gold small" data-action="approve-achievement-report" data-report="${viewActions.escapeHTML(report.id)}" data-report-revision="${report.revision}" data-round="${viewState.room.roundNumber}" data-submit>确认铸币上限</button>`:'';
  const actions=editable&&judge?`<div class="achievement-report-actions"><button type="button" class="button outline small" data-action="edit-achievement-report" data-report="${viewActions.escapeHTML(report.id)}">更正登记</button>${report.status==='pending'?`<button type="button" class="button outline small" data-action="reject-achievement-report" data-report="${viewActions.escapeHTML(report.id)}" data-report-revision="${report.revision}" data-round="${viewState.room.roundNumber}" data-submit>退回</button>${approve}`:''}</div>`:'';
  const value=known?report.coinCap:report.evidenceState==='conflict'?'待核对':'待补齐';
  return `<article class="achievement-report-card"><div class="achievement-report-fact"><strong>${viewActions.escapeHTML(report.playerName||viewActions.playerName(report.playerId))}</strong><span>最终铸币上限 <b>${viewActions.escapeHTML(value)}</b></span><span class="skill-state ${viewActions.escapeHTML(report.status)}">${labels[report.status]||'等待登记'}</span></div>${report.judgeNote?`<p class="field-help">${viewActions.escapeHTML(report.judgeNote)}</p>`:''}${actions}</article>`;
}
// @tournament-end

// @tournament-source {"order":111,"kind":"declaration","name":"achievementRegistrationMarkup"}

export function achievementRegistrationMarkup(){
  if(!viewState.room||!['postgame','settlement'].includes(viewState.room.phase))return '';
  const judge=viewActions.isJudge(),mine=viewActions.myPlayer(),editable=viewActions.canRegisterAchievements()&&(judge||!!mine);
  const reports=(viewState.room.current.achievementReports||[]).filter(report=>judge||!!mine&&report.playerId===mine.id),own=reports.find(report=>report.playerId===mine?.id);
  if(!editable&&!reports.length)return '';
  const pending=judge?reports.filter(report=>report.status==='pending').length:own?.status==='pending'?1:0;
  const form=editable?`<form id="achievement-report-form" class="achievement-report-form" data-room="${viewActions.escapeHTML(viewState.room.id)}" data-round="${viewState.room.roundNumber}">${judge?`<label>登记选手<select name="playerId" required><option value="">选择选手</option>${viewState.room.players.map(player=>`<option value="${viewActions.escapeHTML(player.id)}">${viewActions.escapeHTML(player.name)}</option>`).join('')}</select></label>`:`<input type="hidden" name="playerId" value="${viewActions.escapeHTML(mine.id)}">`}<label>最终铸币上限<input name="coinCap" type="number" min="0" max="1000" step="1" required value="${judge?'':viewActions.escapeHTML(own?.coinCap??'')}" placeholder="例如 18"></label><button class="button ${judge?'gold':'outline'} small" type="submit" data-submit>${judge?'登记并确认':'提交裁判确认'}</button><p class="field-help">${judge?'裁判代填会直接确认，请核对该选手完赛时的实际铸币上限。':own?.status==='approved'?'修改已确认的数值后，需要裁判重新确认。':'提交后由本房间裁判核对，铸币上限始终仅本人和裁判可见。'}</p></form>`:'';
  return `<section class="panel achievement-registration"><details ${pending||viewState.achievementRegistrationExpanded?'open':''}><summary><span><strong>黄金矿工 · 完赛登记</strong><small>可选成就登记${pending?` · ${pending} 项待确认`:''}</small></span><span class="tag">可选</span></summary><div class="achievement-registration-body"><p class="panel-description">完赛时铸币上限达到 18，可获得「黄金矿工」成就。可靠的伴侣终局事实会自动登记；缺证时可补录由裁判核对。铸币上限仅本人和裁判可见，未登记也可正常结算，本项不影响积分。</p>${form}${reports.length?`<div class="achievement-report-list">${reports.map(report=>viewActions.achievementReportCardMarkup(report,editable)).join('')}</div>`:''}</div></details></section>`;
}
// @tournament-end

// @tournament-source {"order":112,"kind":"declaration","name":"submitAchievementReport"}

export async function submitAchievementReport(form,data){
  if(viewState.busy||!viewActions.canRegisterAchievements()||form.dataset.room!==viewState.room.id||Number(form.dataset.round)!==viewState.room.roundNumber)return;
  const playerId=data.get('playerId'),raw=data.get('coinCap'),coinCap=Number(raw);
  if(raw==null||String(raw).trim()===''||!Number.isInteger(coinCap)||coinCap<0||coinCap>1000){viewActions.toast('完赛铸币上限须为 0–1000 的整数',true);return;}
  const previous=(viewState.room.current.achievementReports||[]).find(report=>report.playerId===playerId);
  if(!viewActions.isJudge()&&previous?.status==='approved'&&previous.coinCap===coinCap){viewActions.toast('该铸币上限已确认，无需重复登记');return;}
  if(await viewActions.act('report_achievement',{playerId,coinCap,roundNumber:viewState.room.roundNumber},viewActions.isJudge()?'完赛铸币上限已确认':'成就登记已提交，等待裁判确认'))viewActions.clearFormDraft(form);
}
// @tournament-end

// @tournament-source {"order":113,"kind":"declaration","name":"editAchievementReport"}

export function editAchievementReport(reportId){
  if(viewState.busy||!viewActions.isJudge()||!viewActions.canRegisterAchievements())return;
  const report=(viewState.room.current.achievementReports||[]).find(item=>item.id===reportId),form=document.getElementById('achievement-report-form');
  if(!report||!form)return;
  form.elements.namedItem('playerId').value=report.playerId;
  const field=form.elements.namedItem('coinCap');field.value=String(report.coinCap);
  const details=form.closest('details');if(details)details.open=true;
  viewActions.rememberFormDraft({target:field});field.focus({preventScroll:true});form.scrollIntoView({block:'center',behavior:'smooth'});
}
// @tournament-end

// @tournament-source {"order":114,"kind":"declaration","name":"resolveAchievementReport"}

export async function resolveAchievementReport(button,approved){
  if(viewState.busy||!viewActions.isJudge()||!viewActions.canRegisterAchievements()||Number(button.dataset.round)!==viewState.room.roundNumber)return;
  await viewActions.act('resolve_achievement_report',{reportId:button.dataset.report,reportRevision:Number(button.dataset.reportRevision),approved,roundNumber:viewState.room.roundNumber,note:approved?'已核对完赛时的实际铸币上限':'请核对完赛时的铸币上限后重新登记'},approved?'完赛铸币上限已确认':'成就登记已退回');
}
// @tournament-end
