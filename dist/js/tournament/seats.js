/* Tournament feature: seats. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":230,"kind":"declaration","name":"seatActionForm"}

export function seatActionForm(player,restore=false){
  const destinations=Array.from({length:8},(_,i)=>i+1).filter(seat=>restore?!viewState.room.players.some(p=>viewActions.isSeated(p)&&p.seat===seat):seat!==player.seat);
  if(!destinations.length)return '<small class="seat-state">等待空位后回场</small>';
  return `<form class="seat-action-form" data-player="${player.id}" data-restore="${restore?'1':'0'}"><select name="seat" required aria-label="${viewActions.escapeHTML(player.name)} 的${restore?'回场':'换座'}位置"><option value="">选择${restore?'空位':'座位'}</option>${destinations.map(seat=>{const occupant=viewState.room.players.find(p=>viewActions.isSeated(p)&&p.seat===seat);return `<option value="${seat}">${seat} 号 · ${occupant?viewActions.escapeHTML(occupant.name)+'（互换）':'空位'}</option>`;}).join('')}</select><button class="button outline small" data-submit type="submit">${restore?'恢复入场':'换座'}</button></form>`;
}
// @tournament-end

// @tournament-source {"order":231,"kind":"declaration","name":"playerNameMarkup"}

export function playerNameMarkup(player,tag='h3',context='seat'){
  const name=globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,player)||player.name;
  const canEdit=!player.testBot&&(viewActions.isJudge()||viewActions.myPlayer()?.id===player.id);
  if(canEdit&&viewState.nameEditor?.id===player.id&&viewState.nameEditor.context===context)return `<form id="rename-${context}-${player.id}" class="rename-form inline-name-form" data-player="${player.id}"><input name="name" value="${viewActions.escapeHTML(player.name)}" maxlength="24" pattern="${viewActions.escapeHTML(viewState.battleTagRules.pattern)}" title="${viewActions.escapeHTML(viewState.battleTagRules.error)}" aria-label="${viewActions.escapeHTML(player.name)} 的新名字" autocomplete="off" required><div class="name-edit-actions"><button class="button subtle small" data-submit type="submit">保存名字</button><button class="button subtle small" type="button" data-action="cancel-name">取消</button></div></form>`;
  return `<div class="player-name-row"><${tag} class="player-name" title="${viewActions.escapeHTML(name)}">${viewActions.profileNameMarkup(name)}</${tag}>${canEdit?`<button class="name-edit-button" type="button" data-action="edit-name" data-player="${player.id}" data-context="${context}" aria-label="编辑 ${viewActions.escapeHTML(player.name)} 的名字"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>`:''}</div>`;
}
// @tournament-end

// @tournament-source {"order":232,"kind":"declaration","name":"vacantSeatRecord"}

export function vacantSeatRecord(seat){
  if(viewState.room.phase==='lobby')return null;
  const key=String(seat),history=viewState.room.seatHistory?.[key]||viewState.room.seatHistory?.[seat];
  if(history)return history;
  const previous=viewState.room.players.find(player=>!viewActions.isSeated(player)&&Number(player.lastSeat)===Number(seat));
  return previous?{seat,playerId:previous.id,name:previous.name,total:viewState.room.totals?.[previous.id]??0,lastRoundScore:null}:null;
}
// @tournament-end

// @tournament-source {"order":233,"kind":"declaration","name":"seatScoreSummary"}

export function seatScoreSummary(previous){
  if(!previous)return '';
  const last=Number.isFinite(previous.lastRoundScore)?`上一局得分 ${previous.lastRoundScore}`:'';
  const total=Number.isFinite(previous.total)&&previous.total!==0?`累计 ${previous.total} 分`:'';
  return [last,total].filter(Boolean).join(' · ')||'暂无线下积分';
}
// @tournament-end

// @tournament-source {"order":234,"kind":"declaration","name":"openSeatInheritanceDialog"}

export function openSeatInheritanceDialog(seat,previous){
  const dialog=document.getElementById('skill-dialog');
  if(!dialog||!previous)return;
  dialog.innerHTML=`<form id="seat-inheritance-form" data-seat="${seat}" data-player="${viewActions.escapeHTML(previous.playerId||'')}"><div class="dialog-heading"><div><p class="eyebrow muted">SEAT RECOVERY</p><h2 id="skill-dialog-title">继承 ${seat} 号席位？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭入座确认">×</button></div><div class="dialog-body"><p class="panel-description">这里之前是 <strong>${viewActions.escapeHTML(previous.name||'上一位选手')}</strong> 的位置。${viewActions.seatScoreSummary(previous)}。</p><p class="field-help">确认后，你会接续这个席位的赛事成绩，帮助完成后续操作；从下一局起按你的战网 ID 记录。</p><label class="checkbox-row"><input type="checkbox" name="confirm" required><span>我确认继承该席位并继续比赛</span></label></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>确认继承并入座</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":235,"kind":"declaration","name":"seatsMarkup"}

export function seatsMarkup(drawn=false){
  const mine=viewActions.myPlayer(),demoPlayer=viewState.room.demo?.mode==='player';
  const registered=demoPlayer?mine:viewState.session.role==='player'?viewState.room.players.find(p=>p.id===viewState.ownedPlayerId||(!viewState.ownedPlayerId&&p.name===viewState.session.name)):null;
  const canJoin=demoPlayer?viewState.room.phase==='lobby'&&viewState.room.demo.guide?.step==='seats':viewState.session.role==='player'&&(registered?.membership!=='kicked');
  return `<div class="seat-grid ${drawn?'drawn-seats':''}">${Array.from({length:8},(_,i)=>{
    const seat=i+1,p=viewState.room.players.find(x=>viewActions.isSeated(x)&&x.seat===seat),previous=!p?viewActions.vacantSeatRecord(seat):null,own=!!p&&p.id===mine?.id;
    const returning=!!registered&&canJoin&&viewState.room.phase!=='finished';
    const replacementAllowed=!!previous&&canJoin&&(!registered||registered.id===previous.playerId)&&((viewState.room.phase==='lobby')||(viewState.room.phase==='ban'&&!Object.keys(viewState.room.current.bans||{}).length&&!Object.keys(viewState.room.current.picks||{}).length));
    let body;
    if(drawn)body=`<strong class="draw-number">${p?.number||'—'}</strong>${p?viewActions.playerNameMarkup(p):previous?`<h3>${viewActions.escapeHTML(previous.name)}</h3><p>等待新选手继承</p>`:'<h3>等待入座</h3>'}`;
    else if(!p&&viewActions.isJudge()&&!viewState.room.demo&&viewState.room.phase==='lobby')body=`${previous?`<h3>${viewActions.escapeHTML(previous.name)}</h3><p class="seat-vacancy-note">已离座 · ${viewActions.escapeHTML(viewActions.seatScoreSummary(previous))}</p>`:''}<form class="seat-edit-form" data-seat="${seat}"><input name="name" placeholder="选手名字" maxlength="24" aria-label="座位 ${seat} 的选手名字" required><button class="button subtle small" data-submit type="submit">保存</button></form>`;
    else body=p?`${viewActions.playerNameMarkup(p)}<p>${own?'你已入座':'已有选手登记'}</p>`:previous?`<h3>${viewActions.escapeHTML(previous.name)}</h3><p class="seat-vacancy-note">已离座 · ${viewActions.escapeHTML(viewActions.seatScoreSummary(previous))}</p>`:'<h3>等待入座</h3><p>准备好，一起开局</p>';
    let actions='';
    if(viewActions.isJudge()&&p&&!viewState.room.demo)actions+=viewActions.seatActionForm(p)+`<button class="button danger small" data-submit data-action="kick-player" data-player="${p.id}" aria-label="踢出 ${viewActions.escapeHTML(p.name)}">踢出</button>`;
    if(mine&&!own)actions+=`<button class="button outline small" data-submit data-action="move-seat" data-seat="${seat}" aria-label="${p?'与 '+viewActions.escapeHTML(p.name)+' 互换座位':'换到 '+seat+' 号座位'}">${p?'互换座位':'换到这里'}</button>`;
    if(!mine&&!p&&canJoin&&(returning||replacementAllowed||(!previous&&viewState.room.phase==='lobby')))actions+=`<button class="button outline small" data-submit data-action="join-seat" data-seat="${seat}" aria-label="在 ${seat} 号座位${returning?'重新':''}入座">${returning?'返回此席位':previous?'继承并入座':'在此入座'}</button>`;
    if(own)actions+=`<button class="button subtle small" data-submit data-action="leave-player">离场</button>`;
    return `<article class="seat-card ${p?.name?'occupied':'vacant-seat'} ${own?'is-me':''}" style="--i:${i}" ${viewActions.playerBattleTagCopyMarkup(p)}>${viewActions.playerBattleTagHintMarkup(p)}<div class="seat-top"><span class="seat-label">SEAT ${String(seat).padStart(2,'0')}</span>${own?'<span class="tag gold-tag">我</span>':p?.number&&!drawn?`<span class="tag">序号 ${p.number}</span>`:''}</div>${body}${actions?`<div class="seat-actions">${actions}</div>`:''}</article>`;
  }).join('')}</div>`;
}
// @tournament-end

// @tournament-source {"order":236,"kind":"declaration","name":"awayPlayersMarkup"}

export function awayPlayersMarkup(){
  const away=viewState.room.players.filter(p=>!viewActions.isSeated(p)&&!Number.isInteger(p.lastSeat));
  if(!away.length)return '';
  return `<div class="away-list">${away.map(p=>`<article class="away-player"><div>${viewActions.playerNameMarkup(p,'strong','away')}<small class="membership-status ${p.membership==='kicked'?'kicked':''}">${p.membership==='kicked'?'已被移出':'已离场'} · 参赛记录保留</small></div>${viewActions.isJudge()?viewActions.seatActionForm(p,true):''}</article>`).join('')}</div>`;
}
// @tournament-end

// @tournament-source {"order":237,"kind":"declaration","name":"roomMembershipMarkup"}

export function roomMembershipMarkup(){
  if(viewState.room.phase==='lobby')return '';
  const registered=viewState.session.role==='player'?viewState.room.players.find(p=>p.id===viewState.ownedPlayerId||(!viewState.ownedPlayerId&&p.name===viewState.session.name)):null;
  const returning=!!registered&&!viewActions.isSeated(registered)&&registered.membership!=='kicked'&&viewState.room.phase!=='finished';
  const available=Array.from({length:8},(_,index)=>index+1).filter(seat=>!viewState.room.players.some(p=>viewActions.isSeated(p)&&p.seat===seat));
  const preferred=available.includes(registered?.lastSeat)?registered.lastSeat:available[0];
  const recovery=returning?`<div class="membership-recovery"><p class="membership-note">你的参赛记录已保留，重新入座后继续使用原来的序号、角色和积分。${preferred?'':'目前没有空位，请联系裁判安排。'}</p>${preferred?`<button class="button gold" data-submit data-action="join-seat" data-seat="${preferred}">重新入座</button>`:''}</div>`:'';
  return `<details class="panel seat-manager" ${viewState.membershipExpanded||returning?'open':''}><summary><strong>座位与出入</strong><span class="tag">${viewState.room.players.filter(viewActions.isSeated).length} / 8 在座</span></summary><div class="seat-manager-body"><p class="seat-manager-note">换到空位或与他人互换；序号、角色和积分随选手保留。</p>${registered?.membership==='kicked'?'<p class="membership-note">你已被裁判移出，需要裁判恢复入场后再入座。</p>':recovery}${viewActions.seatsMarkup()}${viewActions.awayPlayersMarkup()}${viewState.room.players.some(p=>!viewActions.isSeated(p))?'<p class="membership-note">离场选手的比赛记录继续保留，后续操作可由裁判代办。</p>':''}</div></details>`;
}
// @tournament-end

// @tournament-source {"order":238,"kind":"declaration","name":"legacySeatPhaseMarkup"}

export function legacySeatPhaseMarkup(){const count=viewState.room.players.filter(viewActions.isSeated).length,ready=count===8;return `<section class="panel phase-panel seat-phase ${ready?'is-roster-ready':''}"><div class="panel-heading"><div><p class="eyebrow muted">TAKE YOUR SEAT</p><h2>八个座位，一场好局。</h2></div></div>${viewActions.stageProgressMarkup({label:ready?'等待裁判开始游戏':'等待选手入座',count,total:8,help:ready?'八名选手已入座，由裁判确认开始本局赛前流程。':'选手到齐后，由裁判确认开始本局流程。',state:ready?'ready':'waiting',className:'seat-progress',ariaLabel:'选手入座进度'})}<p class="panel-description">${viewActions.isJudge()?'选手可用各自电脑加入，你可以登记名单、安排换座或踢出选手。':'选择空位入座；入座后可换到空位、与他人互换，或主动离场。'}</p>${viewActions.seatsMarkup()}<div class="phase-actions">${viewActions.isJudge()?`<button class="button gold" data-action="draw" data-submit ${count!==8?'disabled':''}>随机抽签 1–8 序号</button>`:`<p class="waiting-note">${viewActions.myPlayer()?'你已准备就绪，等待裁判抽签。':'先入座，才能参与本次赛事。'}</p>`}</div></section>`;}
// @tournament-end

// @tournament-source {"order":239,"kind":"declaration","name":"legacyDrawPhaseMarkup"}

export function legacyDrawPhaseMarkup(){return `<section class="panel phase-panel"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW</p><h2>序号已揭晓。</h2></div></div>${viewActions.stageProgressMarkup({label:"等待裁判确认",count:viewState.room.players.filter(player=>player.number).length,total:8,help:"序号已揭晓，等待裁判确认开始禁用。",state:"pending",className:"draw-progress",ariaLabel:"序号抽签进度"})}<p class="panel-description">按 1–8 号选手依次禁用 1 位动物角色，完成后随机分配本局身份。</p>${viewActions.seatsMarkup(true)}<div class="phase-actions">${viewActions.isJudge()?`<button class="button outline" data-action="draw" data-submit>重新抽签</button><button class="button gold" data-action="begin_ban" data-submit>确认序号，开始禁用</button>`:'<p class="waiting-note">等待裁判确认抽签结果。</p>'}</div></section>`;}
// @tournament-end
