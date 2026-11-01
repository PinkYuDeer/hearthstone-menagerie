/* Tournament feature: room-header. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { formatStandingScore } from './standings.js';

// @tournament-source {"order":211,"kind":"declaration","name":"profileNameMarkup"}

export function profileNameMarkup(name,identity){
  if(viewState.room?.demo)return viewActions.escapeHTML(name);
  const contextRoom=viewState.room||{},people=[...(contextRoom.players||[]),...(contextRoom.formerPlayers||[]),...(contextRoom.judges||[]),...(contextRoom.god?[contextRoom.god]:[])];
  const person=identity||people.find(person=>person.name===name)||{};
  const disabled=person.skinDisabled===true||person.accountStatus==='deleted';
  const metadata=`${person.accountId?` data-account-id="${viewActions.escapeHTML(person.accountId)}"`:''}${disabled?' data-account-status="deleted" data-skin-disabled="true"':''}`;
  if(disabled||person.profileUrl===null)return `<span class="profile-name-link"${metadata}>${viewActions.escapeHTML(name)}</span>`;
  if(!viewState.battleTagRules.isValid(name)&&!person.accountId)return viewActions.escapeHTML(name);
  const destination=person.profileUrl||(person.accountId?`/u/${encodeURIComponent(person.accountId)}`:`/p/${encodeURIComponent(name.trim())}`);
  if(!/^\/(?:u|p)\//.test(destination))return viewActions.escapeHTML(name);
  return `<a class="profile-name-link"${metadata} href="${viewActions.escapeHTML(destination)}" target="_blank" rel="noopener" title="查看 ${viewActions.escapeHTML(name)} 的个人主页（新窗口）">${viewActions.escapeHTML(name)}</a>`;
}
// @tournament-end

// @tournament-source {"order":212,"kind":"declaration","name":"leaderboardMarkup"}

export function leaderboardMarkup(){
  const players=viewActions.competitivePeople().filter(person=>person.name).sort(viewActions.competitionOrder);
  const preview=viewActions.standingPreviewActive(),hasScores=viewState.room.rounds.length||preview;
  return `<aside class="panel scoreboard"><div class="panel-heading"><h2>积分榜</h2><span class="tag">${preview?'含本局结算':'累计积分'}</span></div><p class="scoreboard-meta">已完成 ${viewState.room.rounds.length} 局${preview?` · 第 ${viewState.room.roundNumber} 局结算中`:''} · BO${viewState.room.plannedRounds}</p><p class="standing-rule">同分先比单局最高，再从末局逐局向前比较</p><ol class="leaderboard">${players.filter(p=>p.name).map((p,i)=>{const stats=viewActions.standingStats(p.id),place=hasScores?viewActions.competitionPlace(p,players):i+1,tied=!!hasScores&&viewActions.competitionTied(p,players);return `<li class="${p.kind==='god'?'is-god':''} ${viewActions.myPlayer()?.id===p.id||p.kind==='god'&&viewActions.isJudge()&&viewState.session.name===viewState.room.god.name?'is-me':''}"><span class="leader-rank${place<=3?' is-podium':''}" aria-label="${tied?'并列':''}第 ${place} 名">${String(place).padStart(2,'0')}${tied?'<small>并列</small>':''}</span><div><strong>${viewActions.profileNameMarkup(p.name,p)}</strong><small>${p.kind==='god'?'角色：上帝':`${p.number?`序号 ${p.number}`:viewActions.isSeated(p)?`座位 ${p.seat}`:'已离场'} ${!viewActions.isSeated(p)&&p.number?(p.membership==='kicked'?'· 已被移出':'· 已离场'):''}`}</small>${hasScores?`<small class="standing-tiebreak">最高 ${formatStandingScore(stats.highest)} · 末局 ${formatStandingScore(stats.last)}</small>`:''}${viewActions.animalHistoryMarkup(p.id)}</div><b>${formatStandingScore(stats.total)}</b></li>`;}).join('')}</ol>${!players.filter(p=>p.name).length?'<p class="field-help">选手入座后，积分榜会出现在这里。</p>':''}<div class="score-legend">基础积分 <span>${viewState.room.baseScores.map(formatStandingScore).join(' / ')}</span></div>${viewActions.godPanelAvailable()?'<p class="god-score-note">上帝同步共生者的完整结算积分，一同参与总榜与最终评定。</p>':''}</aside>`;
}
// @tournament-end

// @tournament-source {"order":213,"kind":"declaration","name":"roomTitleMarkup"}

export function roomTitleMarkup(){
  if(viewActions.isJudge()&&viewState.roomNameEditor)return `<form id="rename-room-form" class="room-name-form"><input name="title" value="${viewActions.escapeHTML(viewState.room.title)}" maxlength="80" required aria-label="新的房间名称"><div class="room-name-actions"><button class="button outline small" data-submit type="submit">保存</button><button class="button subtle small" data-action="cancel-room-name" type="button">取消</button></div></form>`;
  return `<div class="room-title-row"><h1>${viewActions.escapeHTML(viewState.room.title)}</h1>${viewActions.isJudge()?`<button class="name-edit-button" type="button" data-action="edit-room-name" aria-label="编辑房间名称"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>`:''}</div>`;
}
// @tournament-end

// @tournament-source {"order":214,"kind":"declaration","name":"roomHeaderMarkup"}

export function roomHeaderMarkup(){const joinOrigin=(viewState.serverInfo.joinOrigin||'https://web.pinkyudeer.asia').replace(/^https?:\/\//,'').replace(/\/$/,'');const url=`${joinOrigin}${viewActions.roomURL(viewState.room).replace('/arena','/')}`;const archived=[...(viewState.room.rounds||[]).flatMap(round=>round.referees||[]),...(viewState.room.current?.referees||[])];const auxiliary=[...(viewState.room.judges||[]),...(viewState.room.phase==='finished'?archived.filter(referee=>referee.role==='auxiliary'):[])].filter((judge,index,all)=>judge.name!==(viewState.room.god?.name||viewState.room.judgeName)&&all.findIndex(other=>other.name===judge.name)===index);const historical=archived.filter((referee,index,all)=>referee.name&&referee.name!==(viewState.room.god?.name||viewState.room.judgeName)&&!auxiliary.some(judge=>judge.name===referee.name)&&all.findIndex(other=>other.name===referee.name)===index);const canFinish=viewActions.isJudge()&&viewState.room.roundNumber>=2&&viewState.room.rounds.length>0&&viewState.room.phase!=='finished';return `<div class="page-heading room-heading"><div><p class="eyebrow muted">ROOM ${viewActions.escapeHTML(viewState.room.joinCode||viewState.room.id.slice(0,8).toUpperCase())} <span class="round-label">第 ${viewState.room.roundNumber} 局 / ${viewState.room.plannedRounds} 局</span></p>${viewActions.roomTitleMarkup()}<p class="heading-description">${viewState.room.god?'角色：上帝':'裁判'} ${viewActions.profileNameMarkup(viewState.room.god?.name||viewState.room.judgeName,viewState.room.god||viewState.room.judgeIdentity)}${auxiliary.length?` · 辅助裁判 ${auxiliary.map(judge=>viewActions.profileNameMarkup(judge.name,judge)).join('、')}`:''}${historical.length?` · 已参与裁判 ${historical.map(referee=>viewActions.profileNameMarkup(referee.name,referee)).join('、')}`:''} · ${viewActions.isJudge()?'裁判视角':'选手视角'}</p></div><div class="room-sharing"><div class="room-share-actions">${viewState.room.demo?'':`<button class="button outline small" data-action="copy-room" data-url="${viewActions.escapeHTML(url)}">复制加入链接</button>`}${viewActions.isJudge()?'<button class="button danger small" data-action="confirm-dissolve-room">解散房间</button>':''}${canFinish?'<button class="button danger small" data-action="confirm-finish-match">完赛本局</button>':''}</div><span>${viewState.room.demo?'临时演示 · 不计入真实赛事':viewActions.escapeHTML(url)}</span></div></div>${viewActions.stepperMarkup()}`;}
// @tournament-end

// @tournament-source {"order":215,"kind":"declaration","name":"openDissolveDialog"}

export function openDissolveDialog(){const dialog=document.getElementById('skill-dialog');dialog.innerHTML=`<form id="room-dissolve-form"><div class="dialog-heading"><div><p class="eyebrow muted">ROOM MANAGEMENT</p><h2 id="skill-dialog-title">解散这个房间？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭解散确认">×</button></div><div class="dialog-body"><p class="room-dissolve-warning" role="alert"><strong>除非对局数据作废处理，否则应该选择完赛本局。确认解散？</strong></p><p class="panel-description">${viewActions.escapeHTML(viewState.room.title)} 的选手和裁判都会返回赛事大厅。本场对局将标记为已解散并归档，此操作无法撤销。</p><label class="checkbox-label"><input name="voidMatchConfirmed" type="checkbox" required>我确认作废此次对局</label></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">保留房间</button><button class="button danger" data-submit type="submit">确认解散</button></div></form>`;viewActions.enhancePlayerPickers(dialog);dialog.showModal();}
// @tournament-end

// @tournament-source {"order":216,"kind":"declaration","name":"openFinishMatchDialog"}

export function openFinishMatchDialog(){const dialog=document.getElementById('skill-dialog');const last=viewState.room.rounds.at(-1);const description=viewState.room.phase==='settlement'?`将校验并归档本局（第 ${viewState.room.roundNumber} 局）结算，本局成绩计入累计成绩后完赛房间。名次登记或技能确认尚未完成时，将留在结算阶段。确认后进入历史对局。`:`将按上局（第 ${last.number} 局）结算后的累计成绩直接完赛房间。本局进度与未结算成绩不计入结果，无需完成名次登记或技能确认。确认后进入历史对局。`;dialog.innerHTML=`<form id="room-finish-form"><div class="dialog-heading"><div><p class="eyebrow muted">MATCH MANAGEMENT</p><h2 id="skill-dialog-title">完赛本局并结束房间？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭完赛确认">×</button></div><div class="dialog-body"><p class="panel-description">${description}</p></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">继续对局</button><button class="button danger" data-submit type="submit">确认完赛房间</button></div></form>`;dialog.showModal();}
// @tournament-end
