/* Tournament feature: standings. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":76,"kind":"declaration","name":"standingStats"}

export function standingStats(playerId,includeCurrent=true){
  const result=round=>viewActions.isGodId(playerId)?round.godResult:round.results?.find(row=>row.playerId===playerId);
  const scores=viewState.room.rounds.map(round=>result(round)?.finalScore??null);
  const confirmed=scores.filter(Number.isFinite);
  const archived=viewState.room.standingStats?.[playerId]?{...viewState.room.standingStats[playerId],scores:viewState.room.standingStats[playerId].scores||scores}:{total:viewState.room.totals[playerId]||0,highest:confirmed.length?Math.max(...confirmed):null,last:scores.at(-1)??null,rounds:confirmed.length,scores};
  if(!includeCurrent||!viewActions.standingPreviewActive())return archived;
  const currentScore=viewActions.currentResults().find(row=>row.playerId===playerId)?.finalScore;
  const previewScores=[...scores,Number.isFinite(currentScore)?currentScore:null],complete=previewScores.filter(Number.isFinite);
  return {total:(viewState.room.totals[playerId]||0)+(Number.isFinite(currentScore)?currentScore:0),highest:complete.length?Math.max(...complete):null,last:previewScores.at(-1),rounds:complete.length,scores:previewScores};
}
// @tournament-end

// @tournament-source {"order":76.5,"kind":"declaration","name":"formatStandingScore"}

export function formatStandingScore(value){return Number.isFinite(value)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2,useGrouping:false,signDisplay:'negative'}).format(value):'—';}
// @tournament-end

// @tournament-source {"order":77,"kind":"declaration","name":"standingPreviewActive"}

export function standingPreviewActive(){return viewState.room.phase==='settlement'&&!!viewState.room.current&&!viewState.room.rounds.some(round=>round.number===viewState.room.roundNumber);}
// @tournament-end

// @tournament-source {"order":78,"kind":"declaration","name":"standingScoreOrder"}

export function standingScoreOrder(a,b,includeCurrent=true){
  const first=viewActions.standingStats(a.id,includeCurrent),second=viewActions.standingStats(b.id,includeCurrent);
  const scoreOrder=(x,y)=>x===y?0:x==null?-1:y==null?1:x-y;
  const primary=scoreOrder(second.total,first.total)||scoreOrder(second.highest,first.highest);
  if(primary)return primary;
  for(let offset=1;offset<=Math.max(first.scores.length,second.scores.length);offset++){
    const order=scoreOrder(second.scores[second.scores.length-offset]??null,first.scores[first.scores.length-offset]??null);
    if(order)return order;
  }
  return 0;
}
// @tournament-end

// @tournament-source {"order":79,"kind":"declaration","name":"competitionOrder"}

export function competitionOrder(a,b,includeCurrent=true){return viewActions.standingScoreOrder(a,b,includeCurrent)||(a.kind==='god'?9:a.number||a.seat||9)-(b.kind==='god'?9:b.number||b.seat||9);}
// @tournament-end

// @tournament-source {"order":80,"kind":"declaration","name":"competitionPlace"}

export function competitionPlace(person,people=null,includeCurrent=true){
  people??=viewActions.competitivePeople().filter(entry=>entry.name);
  return 1+people.filter(entry=>viewActions.standingScoreOrder(entry,person,includeCurrent)<0).length;
}
// @tournament-end

// @tournament-source {"order":81,"kind":"declaration","name":"competitionTied"}

export function competitionTied(person,people=null,includeCurrent=true){
  people??=viewActions.competitivePeople().filter(entry=>entry.name);
  return people.some(entry=>entry.id!==person.id&&viewActions.standingScoreOrder(entry,person,includeCurrent)===0);
}
// @tournament-end

// @tournament-source {"order":82,"kind":"declaration","name":"historyPlaceMarkup"}

export function historyPlaceMarkup(place,tied=false){return `<span class="history-place ${place<=3?'podium-place podium-place-'+place:''}" aria-label="${tied?'并列':''}第 ${place} 名"><span class="history-place-number">${String(place).padStart(2,'0')}</span>${place<=3?'<svg class="history-place-crown" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5 8 12l4-7 4 7 4-3.5L18 18H6L4 8.5Z"/><path d="M7 21h10"/></svg>':''}</span>${tied?'<small class="history-place-tie">并列</small>':''}`;}
// @tournament-end

// @tournament-source {"order":209,"kind":"declaration","name":"roundAnimalInfo"}

export function roundAnimalInfo(round,playerId){
  if(round?.current&&viewState.room.phase==='draw'&&viewState.room.workflowVersion===2&&!viewActions.isGodId(playerId)&&viewActions.drawCardRemaining(viewActions.playerById(playerId))>0)return {label:'抽签中…',title:'本局身份即将揭晓'};
  if(viewActions.isGodId(playerId)){
    if(round?.current&&!viewActions.isJudge()&&!viewActions.settlementRevealed())return {god:true,label:'上帝',title:'上帝共生 · 进入结算后揭晓'};
    const borrowed=viewActions.roleById(round?.god?.borrowedRoleId);
    if(!borrowed&&!round?.god)return null;
    const copy=borrowed?.id===viewActions.legacyRoleIdForAnimal('parrot')?(round.skills||[]).find(s=>viewActions.isGodSkill(s)&&s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
    const copied=copy?viewActions.roleById(copy.payload?.copiedRoleId||round.picks?.[copy.payload?.targetId]):null;
    const animal=copied?`鹦鹉 → ${copied.name}`:borrowed?.id===viewActions.legacyRoleIdForAnimal('parrot')?'鹦鹉 · 未复制':borrowed?.name||'未借用';
    const bound=round.god?.boundPlayerId;
    const judgeName=round.godResult?.judgeName||round.god?.judgeName||viewState.room.god.name;
    return {god:true,parrot:borrowed?.id===viewActions.legacyRoleIdForAnimal('parrot'),label:`上帝 · ${animal}`,title:`${judgeName} · 上帝共生 · ${animal}${bound?` · 共生 ${viewActions.playerName(bound)}`:' · 尚未绑定共生者'}`,boundName:bound?viewActions.playerName(bound):'',judgeName};
  }
  const role=viewActions.roleById(round?.picks?.[playerId]);if(!role)return null;
  const copy=role.id===viewActions.legacyRoleIdForAnimal('parrot')?(round.skills||[]).find(s=>!viewActions.isGodSkill(s)&&s.playerId===playerId&&s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
  const copied=copy?viewActions.roleById(copy.copiedRoleId||copy.payload?.copiedRoleId||round.picks?.[copy.payload?.targetId]):null;
  if(copy&&!copied)return {parrot:true,label:'鹦鹉 · 已复制',title:'鹦鹉 · 等待同步复制动物'};
  return {parrot:role.id===viewActions.legacyRoleIdForAnimal('parrot'),label:copied?`鹦鹉 → ${copied.name}`:role.id===viewActions.legacyRoleIdForAnimal('parrot')?'鹦鹉 · 未复制':role.name,title:copied?`鹦鹉复制 ${copied.name} · ${copied.skill}`:`${role.name} · ${role.skill}${role.id===viewActions.legacyRoleIdForAnimal('parrot')?'（未确认复制）':''}`};
}
// @tournament-end

// @tournament-source {"order":210,"kind":"declaration","name":"animalHistoryMarkup"}

export function animalHistoryMarkup(playerId){
  const rounds=viewState.room.rounds.map(round=>({...round,current:false}));
  if(!rounds.some(round=>round.number===viewState.room.roundNumber)&&(viewActions.isGodId(playerId)?viewActions.godPanelAvailable():viewState.room.current.picks?.[playerId]))rounds.push({...viewState.room.current,number:viewState.room.roundNumber,current:true});
  const entries=rounds.map(round=>({round,animal:viewActions.roundAnimalInfo(round,playerId)})).filter(entry=>entry.animal);
  return entries.length?`<div class="leader-animal-history" aria-label="历局动物身份">${entries.map(({round,animal})=>`<span class="leader-animal ${animal.god?'is-god':''} ${animal.parrot?'is-parrot':''} ${round.current?'current':''}" title="${viewActions.escapeHTML(`第 ${round.number} 局 · ${animal.title}${round.current?' · 本局':''}`)}"><i>R${round.number}</i><span>${viewActions.escapeHTML(animal.label)}${animal.boundName?`<small>共生 ${viewActions.escapeHTML(animal.boundName)}</small>`:''}</span></span>`).join('')}</div>`:'';
}
// @tournament-end
