/* Tournament feature: settlement. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { formatStandingScore } from './standings.js';

// @tournament-source {"order":306,"kind":"declaration","name":"currentResults"}

export function currentResults(){
  const withPenalties=row=>{const penalties=Array.isArray(row.penalties)?row.penalties:(viewState.room.current.formalExecutionPenalties||[]).filter(item=>item.playerId===row.playerId);const penaltyScore=Number(row.penaltyScore??penalties.filter(item=>item.active!==false).reduce((sum,item)=>sum+Number(item.delta||0),0));return {...row,penalties,penaltyScore,finalScore:row.baseScore+row.skillScore+row.adjustment+penaltyScore};};
  const results=viewState.room.current.skillResults?.length?viewState.room.current.skillResults.map(r=>{const rank=viewState.room.current.rankings.indexOf(r.playerId)+1;const baseScore=viewState.room.baseScores[rank-1];const adjustment=viewState.room.current.adjustments[r.playerId]||0;const skillScore=Number(r.skillScore??r.skillDelta??0);return withPenalties({...r,rank,baseScore,skillScore,adjustment});}):viewState.room.current.rankings.filter(Boolean).map((id,i)=>withPenalties({playerId:id,rank:i+1,baseScore:viewState.room.baseScores[i],skillScore:0,adjustment:viewState.room.current.adjustments[id]||0,trace:[]}));
  if(viewState.room.current.godResult)results.push({...viewState.room.current.godResult,kind:'god'});
  else if(viewState.room.god&&viewState.room.current.god?.boundPlayerId){const source=results.find(result=>result.playerId===viewState.room.current.god.boundPlayerId);if(source)results.push({...source,kind:'god',playerId:viewState.room.god.id,roleId:viewState.room.god.roleId||29,judgeName:viewState.room.god.name,borrowedRoleId:viewState.room.current.god.borrowedRoleId,boundPlayerId:viewState.room.current.god.boundPlayerId,trace:[{label:`共生 ${viewActions.playerName(source.playerId)} · 同步完整结算积分`,delta:source.finalScore}]});}
  return results;
}
// @tournament-end

// @tournament-source {"order":307,"kind":"declaration","name":"traceMarkup"}

export function traceMarkup(r,expanded=false,round=null){
  const trace=(r.trace||[]).filter(t=>Number(t.roleId)!==viewActions.legacyRoleIdForAnimal('owl')||Number(t.delta??t.score??0)!==0);
  const penaltyScore=Number(r.penaltyScore||0),penalties=(r.penalties||[]).filter(item=>item.active!==false);
  const penaltyMarkup=penaltyScore||penalties.length?`<details class="score-trace formal-score-penalties" ${expanded?'open':''}><summary>执行违规扣分 · ${viewActions.signed(penaltyScore)} 分</summary>${penalties.map(item=>`<p><span>${viewActions.escapeHTML(globalThis.ZooFormalCompanion?.executionPenaltyLabel(item)||'动物技能执行违规')} · 第 ${viewActions.escapeHTML(item.gameRound)} 回合</span><b class="delta negative">${viewActions.signed(Number(item.delta||0))}</b></p>`).join('')}</details>`:'';
  return (trace.length?`<details class="score-trace" ${expanded?'open':''}><summary>技能明细 · ${trace.length} 项</summary>${trace.map(t=>{
    const source=t.actorType==='god'?`上帝 · ${round?.god?.judgeName||viewState.room.god?.name||viewState.room.judgeName}`:t.sourceId?viewActions.playerName(t.sourceId):'';
    const delta=Number(t.delta??t.score??0);
    return `<p><span>${viewActions.escapeHTML(t.label||t.reason||t.summary||'技能调整')}${source?`<small>来源：${viewActions.escapeHTML(source)}</small>`:''}</span><b class="delta ${delta>0?'positive':delta<0?'negative':''}">${viewActions.signed(delta)}</b></p>`;
  }).join('')}</details>`:'<span class="no-skill">无技能加减分</span>')+penaltyMarkup;
}
// @tournament-end

// @tournament-source {"order":308,"kind":"declaration","name":"finishedScoreDetailsMarkup"}

export function finishedScoreDetailsMarkup(){
  const rounds=viewState.room.rounds;if(!rounds.length)return '';
  const selected=rounds.find(round=>round.number===viewState.auditRoundNumber)||null;
  const selectedNumber=selected?.number||0;
  const tabs=[{number:0,label:'总计'},...rounds.map(round=>({number:round.number,label:`第 ${round.number} 局`}))];
  const results=selected?[...(selected.results||[]),...(selected.godResult?[{...selected.godResult,kind:'god'}]:[])]:[];
  const people=viewActions.competitivePeople().filter(person=>person.name).sort((a,b)=>viewActions.competitionOrder(a,b,false));
  const totals=`<table class="history-table history-totals-table" style="--history-round-count:${rounds.length}"><colgroup><col class="history-col-place"><col class="history-col-player">${rounds.map(()=>'<col class="history-col-round">').join('')}<col class="history-col-peak"><col class="history-col-total"></colgroup><thead><tr><th class="history-place-column" scope="col">名次</th><th scope="col">选手</th>${rounds.map(round=>`<th class="history-round-column" scope="col">第 ${round.number} 局</th>`).join('')}<th>最高单局</th><th>总积分</th></tr></thead><tbody>${people.map(person=>{
    const god=person.kind==='god',stats=viewActions.standingStats(person.id,false),place=viewActions.competitionPlace(person,people,false);
    return `<tr class="${god?'god-history-row':''} ${place<=3?'history-podium-row history-podium-'+place:''}"><td class="history-place-column">${viewActions.historyPlaceMarkup(place,viewActions.competitionTied(person,people,false))}</td><th scope="row"><div class="history-person"><strong>${viewActions.profileNameMarkup(globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,person)||person.name,person.name)}</strong>${god?'<small class="god-history-label">上帝 · 共生</small>':''}</div></th>${rounds.map(round=>{
      const result=god?round.godResult:(round.results||[]).find(entry=>entry.playerId===person.id),animal=viewActions.roundAnimalInfo(round,person.id);
      return `<td class="history-round-cell"><div class="history-round-result"><strong class="history-round-score">${formatStandingScore(result?.finalScore)}</strong>${animal?`<span class="round-animal ${animal.god?'is-god':''} ${animal.parrot?'is-parrot':''}" title="${viewActions.escapeHTML(animal.title)}">${viewActions.escapeHTML(animal.label)}</span>`:'<span class="no-skill">无动物记录</span>'}${animal?.boundName?`<small class="god-history-binding">共生 ${viewActions.escapeHTML(animal.boundName)}</small>`:''}</div></td>`;
    }).join('')}<td>${formatStandingScore(stats.highest)}</td><td class="score-total">${formatStandingScore(viewState.room.totals[person.id]||0)}</td></tr>`;
  }).join('')}</tbody></table>`;
  const refereeHistory=(selected?[selected]:rounds).map(round=>{const referees=[...(round.referees||[]),...((round.godResult?.judgeName||round.god?.judgeName)?[{name:round.godResult?.judgeName||round.god.judgeName,role:'god'}]:[])];return referees.length?`<p class="field-help round-referees" data-round-referees="${round.number}"><strong>第 ${round.number} 局参与裁判</strong> · ${referees.filter((referee,index,all)=>all.findIndex(other=>other.name===referee.name)===index).map(referee=>`${viewActions.profileNameMarkup(referee.name)}（${referee.name===round.godResult?.judgeName||referee.role==='god'?'上帝':'辅助裁判'}）`).join('、')}</p>`:'';}).join('');
  const roundDetails=selected?`<table class="settlement-table audit-table"><colgroup><col class="history-col-place"><col class="history-col-player"><col class="history-col-base"><col class="history-col-skills"><col class="history-col-adjustment"><col class="history-col-total"></colgroup><thead><tr><th class="history-place-column" scope="col">名次</th><th>选手 / 动物</th><th>初始分</th><th>技能明细</th><th>裁判修正</th><th>本局积分</th></tr></thead><tbody>${results.map(result=>{
    const god=result.kind==='god',animal=viewActions.roundAnimalInfo(selected,result.playerId);
    const skillScore=Number(result.skillScore??result.skillDelta??0);
    return `<tr class="${god?'god-result-row':''} ${result.rank&&result.rank<=3?'history-podium-row history-podium-'+result.rank:''}"><td class="history-place-column">${result.rank?viewActions.historyPlaceMarkup(result.rank):'—'}</td><td><span class="result-name history-person"><strong>${viewActions.profileNameMarkup(god?result.judgeName||viewActions.playerName(result.playerId):viewActions.playerName(result.playerId))}</strong>${god?'<small>上帝 · 共生名次</small>':''}</span>${animal?`<span class="round-animal ${god?'is-god':''}" title="${viewActions.escapeHTML(animal.title)}">${viewActions.escapeHTML(animal.label)}</span>`:''}${god&&result.boundPlayerId?`<small class="god-result-binding">共生 ${viewActions.escapeHTML(viewActions.playerName(result.boundPlayerId))}</small>`:''}</td><td>${result.baseScore??0}</td><td><div class="audit-skill-total delta ${skillScore>0?'positive':skillScore<0?'negative':''}">${viewActions.signed(skillScore)} 分</div>${viewActions.traceMarkup(result,true,selected)}</td><td><span class="delta ${result.adjustment>0?'positive':result.adjustment<0?'negative':''}">${viewActions.signed(result.adjustment)}</span>${result.note?`<small class="audit-adjustment-note">${viewActions.escapeHTML(result.note)}</small>`:''}${god?'<small class="audit-adjustment-note">同步共生者完整结算</small>':''}</td><td class="score-total">${formatStandingScore(result.finalScore??0)}</td></tr>`;
  }).join('')}</tbody></table>`:'';
  return `<section class="panel history-panel score-audit-panel final-history-panel"><div class="panel-heading"><div><p class="eyebrow muted">THE TOURNAMENT STORIES</p><h2>赛事履历</h2></div><span class="tag">${rounds.length} 局已结算</span></div><p class="panel-description">${selected?'本局动物、初始积分、技能加减分与裁判修正，完整留在这里。':'每局分数下方对应本局动物，从首局到最后一局完整保留。同分先比最高单局，再从末局逐局向前比较；全部相同才并列。'}</p>${refereeHistory}<div class="audit-round-tabs" role="tablist" aria-label="选择赛事总计或分局">${tabs.map(tab=>`<button type="button" role="tab" id="audit-round-${tab.number}" aria-controls="audit-round-panel" aria-selected="${tab.number===selectedNumber}" tabindex="${tab.number===selectedNumber?0:-1}" class="audit-round-tab ${tab.number===selectedNumber?'active':''}" data-action="audit-round" data-round="${tab.number}">${tab.label}</button>`).join('')}</div><div id="audit-round-panel" role="tabpanel" aria-labelledby="audit-round-${selectedNumber}" class="table-scroll">${selected?roundDetails:totals}</div></section>${selected?(viewActions.settlementFactsMarkup?.(selected,{history:true,roundNumber:selected.number})||''):rounds.map(round=>viewActions.settlementFactsMarkup?.(round,{history:true,roundNumber:round.number})||'').join('')}`;
}
// @tournament-end

// @tournament-source {"order":309,"kind":"declaration","name":"settlementAdjustmentKey"}

export function settlementAdjustmentKey(){return `${viewState.room?.id||''}:${viewState.room?.roundNumber||0}:${viewState.session?.name||''}`;}
// @tournament-end

// @tournament-source {"order":310,"kind":"declaration","name":"settlementAdjustmentsOpen"}

export function settlementAdjustmentsOpen(){return viewActions.isJudge()&&viewState.room?.phase==='settlement'&&viewState.settlementAdjustmentEditorKey===viewActions.settlementAdjustmentKey();}
// @tournament-end

// @tournament-source {"order":311,"kind":"declaration","name":"toggleSettlementAdjustments"}

export function toggleSettlementAdjustments(){
  if(!viewActions.isJudge()||viewState.room?.phase!=='settlement')return;
  viewState.settlementAdjustmentEditorKey=viewActions.settlementAdjustmentsOpen()?'':viewActions.settlementAdjustmentKey();
  viewActions.render();
  document.querySelector('[data-action="toggle-settlement-adjustments"]')?.focus({preventScroll:true});
}
// @tournament-end

// @tournament-source {"order":312,"kind":"declaration","name":"legacySettlementMarkup"}

export function legacySettlementMarkup(){
  const judge=viewActions.isJudge(),editing=viewActions.settlementAdjustmentsOpen();
  const results=viewActions.currentResults().sort((a,b)=>Number(a.kind==='god')-Number(b.kind==='god')||a.rank-b.rank);
  const pending=viewActions.pendingSkills().length+(viewState.room.current.battleReports||[]).filter(report=>report.status==='pending').length+(viewState.room.current.combatReports||[]).filter(report=>report.status==='pending').length;
  const referees=[...(viewState.room.current.referees||[]),...(viewState.room.judges||[])].filter((referee,index,all)=>referee.name&&all.findIndex(other=>other.name===referee.name)===index);
  const refereeMarkup=referees.length?`<p class="field-help round-referees" data-round-referees="${viewState.room.roundNumber}"><strong>本局参与裁判</strong> · ${referees.map(referee=>`${viewActions.profileNameMarkup(referee.name)}（${referee.name===(viewState.room.current.godResult?.judgeName||viewState.room.god?.name||viewState.room.judgeName)?'上帝':'辅助裁判'}）`).join('、')}</p>`:'';
  const rows=results.map(r=>{
    const god=r.kind==='god',name=viewActions.escapeHTML(viewActions.playerName(r.playerId)),note=viewState.room.current.notes[r.playerId]||'';
    const correction=editing&&!god
      ? `<form class="adjust-form" data-player="${r.playerId}"><input name="value" type="number" value="${r.adjustment}" min="-100" max="100" step="any" aria-label="${name} 的裁判修正"><input name="note" value="${viewActions.escapeHTML(note)}" maxlength="200" placeholder="修正说明" aria-label="${name} 的修正说明"><button type="submit" class="button subtle small" data-submit>保存</button></form>`
      : `<span class="delta ${r.adjustment>0?'positive':r.adjustment<0?'negative':''}">${viewActions.signed(r.adjustment)}</span>${god||note?`<small class="settlement-adjustment-note">${god?'同步共生者的裁判修正':viewActions.escapeHTML(note)}</small>`:''}`;
    return `<tr class="${god?'god-result-row':''}"><td data-settlement-player="${r.playerId}"><span class="result-name"><small>${god?(r.rank?`共生第 ${r.rank} 名`:'上帝 · 未绑定'):`${r.rank} 名`}</small><strong>${viewActions.profileNameMarkup(viewActions.playerName(r.playerId))}</strong></span>${god?`<span class="god-result-binding">上帝 · ${viewActions.roleById(r.borrowedRoleId)?.name||'未借用'}${r.boundPlayerId?` · 共生 ${viewActions.escapeHTML(viewActions.playerName(r.boundPlayerId))}`:''}</span>`:''}${viewActions.traceMarkup(r,false,viewState.room.current)}</td><td>${r.baseScore}</td><td class="delta ${r.skillScore>0?'positive':r.skillScore<0?'negative':''}">${viewActions.signed(r.skillScore)}</td><td class="settlement-adjustment-column">${correction}</td><td class="score-total"><span class="score-total-value">${formatStandingScore(r.finalScore)}</span></td></tr>`;
  }).join('');
  return `<section class="panel phase-panel"><div class="panel-heading settlement-heading"><div><p class="eyebrow muted">ROUND ${String(viewState.room.roundNumber).padStart(2,'0')} / SETTLEMENT</p><h2>把每一分，算清楚。</h2></div>${judge?`<button type="button" class="button outline small settlement-adjustment-toggle" data-action="toggle-settlement-adjustments" aria-expanded="${editing}" aria-controls="settlement-scores">裁判修正 <span aria-hidden="true">${editing?'▴':'▾'}</span></button>`:''}</div>${viewActions.settlementProgressMarkup()}${refereeMarkup}<p class="panel-description">动物技能以初始名次积分独立计算。上帝同步共生者的完整结算积分；修改共生者成绩后，上帝积分同步更新。</p><div class="table-scroll"><table id="settlement-scores" class="settlement-table ${editing?'is-adjusting':''}"><thead><tr><th>名次 / 选手</th><th>基础</th><th>技能</th><th class="settlement-adjustment-column">裁判修正</th><th>本局积分</th></tr></thead><tbody>${rows}</tbody></table></div>${pending?`<p class="notice-card">还有 ${pending} 项登记待确认。请先处理下方申请，避免遗漏积分。</p>`:''}<div class="phase-actions">${judge?`<button class="button subtle" data-action="add_overtime" data-submit ${pending?'disabled':''}>重启加赛</button><button class="button gold" data-action="confirm_settlement" data-submit ${pending?'disabled':''}>${viewState.room.roundNumber>=viewState.room.plannedRounds?'确认结算，揭晓胜利者':'确认结算，进入下一局'}</button>`:'<p class="waiting-note">等待裁判确认本局结算。</p>'}</div><p class="field-help">积分榜已包含本局结算预览，裁判修正会同步更新。确认后保存本局成绩。下一局后两名各 BAN 4 位，之后按累计总积分由低到高选角；同分先比个人最高单局结算分，再从末局逐局向前比较；全部一致时按抽签序号。</p></section>${viewActions.skillCenterMarkup()}${viewActions.combatMarkup()}`;
}
// @tournament-end

// @tournament-source {"order":313,"kind":"declaration","name":"historyMarkup"}

export function historyMarkup(){
  return viewActions.finishedScoreDetailsMarkup();
}
// @tournament-end

// @tournament-source {"order":314,"kind":"declaration","name":"finishedMarkup"}

export function finishedMarkup(){const winnerIds=viewState.room.winnerIds||[];return `<section class="champion-panel"><p class="eyebrow">THE FINAL STANDINGS</p><span class="champion-label">${winnerIds.length>1?'并列胜利者':'本次胜利者'}</span><h2 class="champion-name">${winnerIds.map(id=>viewActions.profileNameMarkup(viewActions.playerName(id))).join('<span> & </span>')}</h2><p class="champion-score">${formatStandingScore(winnerIds.length?viewState.room.totals[winnerIds[0]]||0:0)}<span>总积分</span></p><p>完成 ${viewState.room.rounds.length} 局 · 每一分，都是本局的故事。</p>${viewActions.isJudge()?'<button class="button gold" data-action="add_overtime" data-submit>增加一局加赛</button>':'<p class="waiting-note">裁判可在此增加加赛。</p>'}</section>`;}
// @tournament-end

// @tournament-source {"order":483,"kind":"declaration","name":"settlementProgressMarkup"}


export function settlementProgressMarkup(){
  const review=viewActions.roundReviewProgressState(),completed=viewState.room.current.rankings.filter(Boolean).length;
  return viewActions.stageProgressMarkup({label:review.blockers.length?review.label:'等待裁判确认结算',count:completed,total:8,help:review.help,state:'pending',className:'settlement-progress',ariaLabel:'本局名次结算进度'});
}
// @tournament-end

// @tournament-source {"order":484,"kind":"declaration","name":"settlementMarkup"}

export function settlementMarkup(){
  const markup=viewActions.sequentialDraft()?viewActions.legacySettlementMarkup().replace('下一局后两名各 BAN 4 位，之后按累计总积分由低到高选角','下一局第 8 名选 1 禁 1、第 7 名选 1 禁 2、第 6 名选 1 禁 3；确认后其余五人选择剩余动物'):viewActions.legacySettlementMarkup();
  return viewActions.isJudge()&&viewState.room.roundNumber<viewState.room.plannedRounds&&!viewActions.roundReviewProgressState().blockers.length?markup.replace('class="panel phase-panel"','class="panel phase-panel settlement-next-ready"'):markup;
}

// @tournament-end
