/* Tournament feature: combat-skills. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { damageRevisionMarkup } from './damage-revision.js';

// @tournament-source {"order":430,"kind":"declaration","name":"syncRoosterCombatForm"}

export function syncRoosterCombatForm(form){
  const target=form.elements.namedItem('combatTargetId')?.value;
  for(const field of form.querySelectorAll('input[name="alivePlayerIds"]')){
    const victim=field.value===target;
    field.disabled=victim;
    if(victim)field.checked=false;
    field.closest('label').hidden=victim;
  }
}
// @tournament-end

// @tournament-source {"order":431,"kind":"declaration","name":"roosterPlayerLabel"}

export function roosterPlayerLabel(player){
  const rank=viewState.room.current.rankings?.indexOf(player.id)+1;
  return player.name+' · '+(rank>0?'第 '+rank+' 名':'名次未登记');
}
// @tournament-end

// @tournament-source {"order":432,"kind":"declaration","name":"roosterCombatFormMarkup"}

export function roosterCombatFormMarkup(skill){
  if((viewState.room.formalCompanion?.registrations||[]).some(item=>item.type==='ingest_domain_registration'&&item.payload?.requestId===skill.id
    &&item.payload.metric==='ren'&&item.payload.windowClosed===true&&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict)))return '<p class="empty-compact">仁 · 首次击杀及存活名单已核对，无需重复填写。</p>';
  return `<form class="player-combat-form combat-form" id="combat-skill-${viewActions.escapeHTML(skill.id)}" data-skill="${viewActions.escapeHTML(skill.id)}" data-effective-role="24" data-combat-subject="${viewActions.escapeHTML(skill.playerId)}"><div class="combat-form-heading"><strong>五德 · 仁 · 首次击杀</strong><span>选手登记 · 裁判核对</span></div><label>被击杀选手<select name="combatTargetId" data-player-picker required>${'<option value="">选择实际被击杀者</option>'+viewState.room.players.filter(player=>player.name&&player.id!==skill.playerId).map(player=>`<option value="${viewActions.escapeHTML(player.id)}">${viewActions.escapeHTML(viewActions.roosterPlayerLabel(player))}</option>`).join('')}</select></label><label>击杀回合<input name="gameRound" type="number" min="1" max="100" step="1" required placeholder="实际游戏回合"></label><p class="field-help">首次淘汰对手的回合结束后，仍存活的所有玩家各 +1 分（含自己）；同回合出局者不计，仍存活的技能主体自动计入。局后登记首次击杀及实际存活名单，再提交裁判确认。</p><details class="rooster-survivor-choices"><summary>同回合多人出局 · 指定存活名单</summary><label class="checkbox-label"><input name="specifyAlivePlayers" type="checkbox">使用下面的实际存活名单</label><fieldset class="judge-evidence"><legend>该回合结束后仍存活（含自己）</legend>${viewState.room.players.map(player=>`<label class="checkbox-label"><input type="checkbox" name="alivePlayerIds" value="${viewActions.escapeHTML(player.id)}" checked>${viewActions.escapeHTML(viewActions.roosterPlayerLabel(player))}</label>`).join('')}</fieldset><p class="field-help">未指定时按最终名次与淘汰回合推算；同回合另有人出局，请去掉已出局者。裁判可在确认后更正。</p></details><button class="button outline" type="submit" data-submit>提交击杀记录</button></form>`;
}
// @tournament-end

// @tournament-source {"order":433,"kind":"declaration","name":"openRoosterSurvivors"}

export function openRoosterSurvivors(eventId){
  if(!viewActions.isJudge()||!['playing','postgame','settlement'].includes(viewState.room.phase))return;
  const event=(viewState.room.current.combatEvents||[]).find(item=>item.id===eventId);
  if(!event||event.lethal===false)return;
  const rank=viewState.room.current.rankings?.indexOf(event.victimId),known=Array.isArray(event.alivePlayerIds)?event.alivePlayerIds:viewState.room.players.filter(player=>player.id!==event.victimId&&(player.id===event.killerId||rank<0||viewState.room.current.rankings.indexOf(player.id)<rank)&&!(Number(viewActions.knownEliminationRound(player.id))>viewActions.legacyRoleIdForAnimal(null)&&Number(viewActions.knownEliminationRound(player.id))<=Number(event.gameRound))).map(player=>player.id);
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="rooster-survivors-form" data-event="${viewActions.escapeHTML(event.id)}"><div class="dialog-heading"><div><p class="eyebrow muted">五德 / 仁</p><h2 id="skill-dialog-title">该回合结束后仍存活的玩家</h2></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></div><div class="dialog-body"><p class="field-help">第 ${event.gameRound} 回合，${viewActions.escapeHTML(viewActions.playerName(event.killerId))} 击杀 ${viewActions.escapeHTML(viewActions.playerName(event.victimId))}，核对该回合结束后的存活名单。同回合出局者不计入，包括击杀者本人。</p><fieldset class="judge-evidence"><legend>核对回合结束后的存活名单</legend>${viewState.room.players.filter(player=>player.id!==event.victimId).map(player=>`<label class="checkbox-label"><input type="checkbox" name="alivePlayerIds" value="${viewActions.escapeHTML(player.id)}" ${known.includes(player.id)?'checked':''}>${viewActions.escapeHTML(viewActions.roosterPlayerLabel(player))}</label>`).join('')}</fieldset></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>保存存活名单</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":434,"kind":"declaration","name":"roosterBattleFormMarkup"}

export function roosterBattleFormMarkup(skill,reports=[]){
  const prefix='skill-battle-form-'+viewActions.escapeHTML(skill.id),submit=viewActions.isJudge()?'确认代记':'提交裁判核对';
  const automatic=(viewState.room.formalCompanion?.registrations||[]).some(item=>item.type==='ingest_domain_registration'&&item.payload?.requestId===skill.id
    &&item.payload.metric==='courage'&&item.payload.windowClosed===true&&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict));
  const round=`<label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" required placeholder="实际回合"></label>`;
  const courage=`<form id="${prefix}-courage" class="skill-battle-form" data-skill="${viewActions.escapeHTML(skill.id)}" data-effective-role="24" data-metric="courage"><strong class="rooster-report-title">勇 · 达标伤害</strong>${round}<label>实际对手<select name="opponentId" data-no-player-random required>${viewActions.playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label><label>战斗开始 · 自己生命<input name="selfHealth" type="number" min="1" max="100" step="1" required></label><label>战斗开始 · 对手生命<input name="opponentHealth" type="number" min="1" max="100" step="1" required></label><label>本次造成伤害<input name="damage" type="number" min="10" max="100" step="1" required></label><p class="field-help skill-battle-count-help">双方生命不含护甲。对手生命须更高，本次造成至少 10 点伤害。可登记多个回合，每局最多 +1 分。</p><button class="button ${viewActions.isJudge()?'gold':'outline'} small" type="submit" data-submit>${submit}</button></form>`;
  const armorCheck=(viewState.room.current.postgamePreparation?.armorChecks||[]).find(check=>check.skillRequestId===skill.id);
  const armorReport=reports.find(report=>report.metric==='armored_win');
  const required=['postgame','settlement'].includes(viewState.room.phase)&&viewState.room.current.rankings?.[0]===skill.playerId;
  const armed=!required?'<p class="empty-compact">武 · 夺冠后在局后登记有甲或无甲。</p>':armorReport?`<p class="empty-compact">${armorCheck?.stale?'完赛回合已调整，请先撤销旧护甲记录后重新登记。':armorReport.status==='pending'?'武 · 夺冠护甲状态等待裁判确认。':Number(armorReport.armor)>0?'武 · 已确认带甲夺冠。':'武 · 已确认无甲夺冠。'}</p>`:`<form id="${prefix}-armored_win" class="skill-battle-form" data-skill="${viewActions.escapeHTML(skill.id)}" data-effective-role="24" data-metric="armored_win"><strong class="rooster-report-title">武 · 夺冠护甲确认</strong><label>完赛回合<input name="gameRound" type="number" min="1" max="100" step="1" required value="${viewActions.escapeHTML(armorCheck?.gameRound??'')}" placeholder="最终游戏回合"></label><label>夺冠时是否带甲<select name="armorStatus" required><option value="">选择护甲状态</option><option value="yes">有护甲</option><option value="no">没有护甲</option></select></label><label data-rooster-armor-amount hidden>夺冠时剩余护甲<input name="armor" type="number" min="1" max="100" step="1" disabled></label><p class="field-help skill-battle-count-help">有甲额外 +1 分，无甲不加分；两种状态都须登记并经裁判确认。</p><button class="button ${viewActions.isJudge()?'gold':'outline'} small" type="submit" data-submit>${submit}</button></form>`;
  return `<div class="rooster-report-forms"><p class="field-help">文 · 第一名 +2 分。信 · 第一名不扣，第 2–8 名分别 −2 至 −8 分；这两项按名次自动结算。仁 · 核对首次击杀和该回合结束后的存活名单后结算。</p>${automatic?'<p class="empty-compact">勇 · 适用范围的实际伤害已核对，无需重复填写。</p>':courage}${armed}</div>`;
}
// @tournament-end

// @tournament-source {"order":435,"kind":"declaration","name":"syncRoosterBattleForm"}

export function syncRoosterBattleForm(form,skill){
  const metric=form.dataset.metric,field=form.elements.namedItem('gameRound');
  const duplicate=(viewState.room.current.battleReports||[]).some(report=>report.skillRequestId===skill.id&&report.metric===metric&&(metric!=='courage'||Number(report.gameRound)===Number(field.value))&&['pending','approved'].includes(report.status));
  field.setCustomValidity(duplicate?metric==='courage'?'这一回合已登记，请先撤回后重填':'本项已登记，请先撤回后重填':metric==='armored_win'&&viewState.room.current.rankings?.[0]!==skill.playerId?'请先登记该选手为第一名':'');
  if(metric==='armored_win'){
    const choice=form.elements.namedItem('armorStatus'),armor=form.elements.namedItem('armor');
    if(choice&&armor){const hasArmor=choice.value==='yes';armor.disabled=!hasArmor;armor.required=hasArmor;if(choice.value==='no')armor.value='0';else if(hasArmor&&armor.value==='0')armor.value='';const amount=form.querySelector('[data-rooster-armor-amount]');if(amount)amount.hidden=!hasArmor;}
  }
  if(metric==='courage'){
    const own=form.elements.namedItem('selfHealth'),opponent=form.elements.namedItem('opponentHealth');
    opponent?.setCustomValidity(own?.value&&opponent.value&&Number(opponent.value)<=Number(own.value)?'对手战斗开始时的生命必须高于自己（不含护甲）':'');
  }
}
// @tournament-end

// @tournament-source {"order":436,"kind":"declaration","name":"roosterBattleDetailsMarkup"}

export function roosterBattleDetailsMarkup(report,skill,{final=false}={}){
  const subjectId=report.subjectId||report.playerId||skill?.playerId,courage=report.metric==='courage';
  const detail=courage?`勇 · ${viewActions.playerName(report.opponentId)} 生命 ${report.opponentHealth} > ${viewActions.playerName(subjectId)} ${report.selfHealth}（均不含护甲），造成 ${report.damage} 点伤害`:Number(report.armor)>0?`武 · 夺冠时仍有 ${report.armor} 点护甲`:'武 · 夺冠时没有护甲';
  const firstGod=viewActions.isGodSkill(skill||report)&&viewState.room.roundNumber===1&&Number(report.gameRound)<9;
  const results=final?(typeof viewActions.currentResults==='function'?viewActions.currentResults():viewState.room.current.results||[]):[];
  const traces=results.filter(result=>result.kind!=='god').flatMap(result=>(result.trace||[]).filter(trace=>trace.battleReportId===report.id).map(trace=>({playerId:result.playerId,...trace})));
  const effects=traces.length?traces.map(trace=>`${viewActions.playerName(trace.playerId)} ${viewActions.signed(trace.delta??0)} 分${trace.immune?' · 巨型免疫':''}${trace.reflected?' · 反弹后':''}`).join('；'):courage&&!final&&!firstGod?'达标 +1 分，每局限一次':`${viewActions.playerName(subjectId)} ${viewActions.signed(firstGod||final||!courage&&Number(report.armor)===0?0:1)} 分`;
  return `<div class="skill-battle-facts"><span>第 ${viewActions.escapeHTML(report.gameRound)} 回合</span><strong>${viewActions.escapeHTML(detail)}</strong></div><p class="skill-battle-effect">${viewActions.escapeHTML((final?'结算积分':'规则积分')+'：'+effects+(firstGod?' · 首局第 9 回合前不生效':!final?' · 最终积分见结算'+(courage?'，勇每局最多 +1 分':''):''))}</p>`;
}
// @tournament-end

// @tournament-source {"order":437,"kind":"declaration","name":"skillBattleDetailsMarkup"}

export function skillBattleDetailsMarkup(report,skill,{final=false}={}){
  const roleId=Number(skill?.payload?.copiedRoleId||skill?.roleId||report.roleId),subjectId=report.subjectId||report.playerId||skill?.playerId;
  const round=Number(report.gameRound),boundary=Number(skill?.payload?.gameRound),day=round<boundary,twilight=round===boundary;
  let detail='',selfDelta=0,opponentDelta=0;
  if(roleId===viewActions.legacyRoleIdForAnimal('rooster'))return viewActions.roosterBattleDetailsMarkup(report,skill,{final});
  if(roleId===viewActions.legacyRoleIdForAnimal('dog')){
    detail='战斗开始时可被击杀，战斗结束后仍存活';selfDelta=report.killable&&report.survived?1:0;
  }else if(roleId===viewActions.legacyRoleIdForAnimal('peacock')){
    const both=Number(report.selfCount)>=2&&Number(report.opponentCount)>=2;
    selfDelta=both?1:Number(report.selfCount)<2?-1:0;opponentDelta=both?1:Number(report.opponentCount)<2?-1:0;
    detail=`${viewActions.peacockTribes(skill?.payload).join('、')||'声明种族'}合计 · ${viewActions.playerName(subjectId)} ${report.selfCount} 个 / ${viewActions.playerName(report.opponentId)} ${report.opponentCount} 个`;
  }else{
    const outcome=({win:'主体战胜对手',loss:'主体被对手战胜',tie:'平局'})[report.outcome]||'待登记结果';
    detail=`${twilight?'黄昏':day?'白昼':'黑夜'} · ${outcome}`;
    selfDelta=opponentDelta=twilight||report.outcome==='tie'?0:day&&report.outcome==='loss'?-.5:!day&&report.outcome==='win'?.5:0;
  }
  const firstGod=viewActions.isGodSkill(skill||report)&&viewState.room.roundNumber===1&&round<9;
  if(firstGod)selfDelta=opponentDelta=0;
  const results=final?(typeof viewActions.currentResults==='function'?viewActions.currentResults():viewState.room.current.results||[]):[];
  const traces=results.filter(result=>result.kind!=='god').flatMap(result=>(result.trace||[]).filter(trace=>trace.battleReportId===report.id).map(trace=>({playerId:result.playerId,...trace})));
  const effects=traces.length?traces.map(trace=>`${viewActions.playerName(trace.playerId)} ${viewActions.signed(trace.delta??trace.score??0)} 分${trace.immune?' · 巨型免疫':''}${trace.reflected?' · 反弹后':''}`).join('；'):`${viewActions.playerName(subjectId)} ${viewActions.signed(selfDelta)} 分${roleId===viewActions.legacyRoleIdForAnimal('dog')?'':`；${viewActions.playerName(report.opponentId)} ${viewActions.signed(opponentDelta)} 分`}`;
  const label=report.status==='suspended'?'原登记已暂停':final&&traces.length?'结算积分':'规则积分';
  const hint=firstGod?' · 首局第 9 回合前不生效':!final?' · 最终积分含免疫与反弹，见结算':'';
  return `<div class="skill-battle-facts"><span>第 ${viewActions.escapeHTML(round)} 回合 · 对手 ${viewActions.escapeHTML(viewActions.playerName(report.opponentId))}</span><strong>${viewActions.escapeHTML(detail)}</strong></div><p class="skill-battle-effect">${viewActions.escapeHTML(report.status==='suspended'?'原登记已暂停：当前不计分，等待裁判复核。':label+'：'+effects+hint)}</p>`;
}
// @tournament-end

// @tournament-source {"order":438,"kind":"declaration","name":"skillBattleFormMarkup"}

export function skillBattleFormMarkup(skill){
  const roleId=Number(skill.payload?.copiedRoleId||skill.roleId),reports=(viewState.room.current.battleReports||[]).filter(report=>report.skillRequestId===skill.id&&['pending','approved'].includes(report.status));
  const metric=roleId===viewActions.legacyRoleIdForAnimal('dog')?'survival':roleId===viewActions.legacyRoleIdForAnimal('owl')?'battles':null;
  const automatic=metric&&(viewState.room.formalCompanion?.registrations||[]).find(item=>item.type==='ingest_domain_registration'
    &&item.payload?.requestId===skill.id&&item.payload.metric===metric&&item.payload.windowClosed===true
    &&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict));
  if(automatic)return '<p class="empty-compact">适用回合的战斗事实已核对，无需重复填写；证据更正请在本局信息登记中复核。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('rooster'))return viewActions.roosterBattleFormMarkup(skill,reports);
  if(roleId===viewActions.legacyRoleIdForAnimal('dog'))return `<form id="skill-battle-form-${viewActions.escapeHTML(skill.id)}" class="skill-battle-form" data-skill="${viewActions.escapeHTML(skill.id)}" data-effective-role="27"><label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际回合" required></label><label>实际对手<select name="opponentId" data-no-player-random required>${viewActions.playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label><label class="checkbox-label"><input name="killable" type="checkbox" required>战斗开始时无寒冰屏障，且处于可被击杀状态</label><label class="checkbox-label"><input name="survived" type="checkbox" required>这场战斗结束后仍然存活</label><p class="field-help">两项事实均成立才计 +1 分；每回合最多登记一次，由裁判核对。</p><button class="button ${viewActions.isJudge()?'gold':'outline'} small" type="submit" data-submit>${viewActions.isJudge()?'确认苟活记录':'提交裁判核对'}</button></form>`;
  const openingAutomatic=(viewState.room.formalCompanion?.registrations||[]).filter(item=>item.payload?.requestId===skill.id
    &&item.payload.requirement==='peacock_opening_counts');
  const rounds=skill.payload?.gameRounds||[],available=rounds.filter(round=>!reports.some(report=>Number(report.gameRound)===Number(round))
    &&!openingAutomatic.some(item=>Number(item.payload.gameRound)===Number(round))
    &&!(viewState.room.current.ingestRuleReviews||[]).some(item=>item.requestId===skill.id&&item.requirement==='peacock_opening_counts'
      &&item.gameRound===round&&item.status==='pending'));
  if(roleId===viewActions.legacyRoleIdForAnimal('peacock')&&!available.length&&openingAutomatic.length)return '<p class="empty-compact">指定回合的开战证据已自动处理，无需重复填写；证据更正请在本局信息登记中复核。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('peacock')&&!available.length)return '<p class="empty-compact">三个指定回合均已登记；待核对记录可撤回后重填。</p>';
  return `<form id="skill-battle-form-${viewActions.escapeHTML(skill.id)}" class="skill-battle-form" data-skill="${viewActions.escapeHTML(skill.id)}" data-effective-role="${roleId}"><label>游戏回合${roleId===viewActions.legacyRoleIdForAnimal('peacock')?`<select name="gameRound" required>${rounds.map(round=>`<option value="${viewActions.escapeHTML(round)}" ${available.includes(round)?'':'disabled'} ${round===available[0]?'selected':''}>第 ${viewActions.escapeHTML(round)} 回合${available.includes(round)?'':' · 已登记'}</option>`).join('')}</select>`:`<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际回合" required>`}</label><label>实际对手<select name="opponentId" data-player-picker required>${viewActions.playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label>${roleId===viewActions.legacyRoleIdForAnimal('peacock')?`<label>主体 · ${viewActions.escapeHTML(viewActions.peacockTribes(skill.payload).join('、'))}合计数<input name="selfCount" type="number" min="0" max="100" step="1" placeholder="主体数量" required></label><label>对手 · ${viewActions.escapeHTML(viewActions.peacockTribes(skill.payload).join('、'))}合计数<input name="opponentCount" type="number" min="0" max="100" step="1" placeholder="对手数量" required></label>`:`<label>主体的战斗结果<select name="outcome" required><option value="win">主体战胜对手</option><option value="loss">主体被对手战胜</option><option value="tie">双方平局</option></select></label><p class="skill-battle-phase" data-battle-phase>第 ${viewActions.escapeHTML(skill.payload.gameRound)} 回合为黄昏，不登记；之前白昼，之后黑夜。</p>`}${roleId===viewActions.legacyRoleIdForAnimal('peacock')?'<p class="field-help skill-battle-count-help">登记所选种族随从的合计数；双种族随从只计一次。</p>':''}<button class="button ${viewActions.isJudge()?'gold':'outline'} small" type="submit" data-submit>${viewActions.isJudge()?'确认代记战斗':'提交裁判核对'}</button></form>`;
}
// @tournament-end

// @tournament-source {"order":439,"kind":"declaration","name":"skillBattleLedgerMarkup"}

export function skillBattleLedgerMarkup(){
  if(!['playing','postgame','settlement'].includes(viewState.room.phase))return '';
  const mine=viewActions.myPlayer()?.id,judge=viewActions.isJudge();
  const skills=(viewState.room.current.skills||[]).filter(skill=>skill.visibility!=='status'&&skill.status==='approved'&&skill.playerId&&(skill.kind||skill.payload?.mode)!=='copy'&&skill.effectStatus!=='ineffective'&&skill.executionStatus!=='missed_window'&&(viewState.room.phase==='settlement'?[viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('dog')]:[viewActions.legacyRoleIdForAnimal('peacock'),viewActions.legacyRoleIdForAnimal('owl'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('dog')]).includes(Number(skill.payload?.copiedRoleId||skill.roleId))&&(judge||!viewActions.isGodSkill(skill)&&skill.playerId===mine));
  if(!skills.length)return '';
  return `<section class="skill-battle-ledger"><div class="panel-heading"><div><p class="eyebrow muted">ABILITY / BATTLE RECORDS</p><h3>技能战斗登记台</h3></div><span class="tag">真实记录 · 裁判核对</span></div><p class="field-help">选手提交后由裁判核对，辅助裁判可以直接代记。熊可登记为真实对手，结算时免疫技能积分。</p>${skills.map(skill=>{
    const roleId=Number(skill.payload?.copiedRoleId||skill.roleId),reports=(viewState.room.current.battleReports||[]).filter(report=>report.visibility!=='status'&&report.skillRequestId===skill.id);
    const title=viewActions.skillActorName(skill)+' · '+(viewActions.roleById(roleId)?.skill||'技能');
    return `<div class="skill-battle-group" data-battle-skill="${viewActions.escapeHTML(skill.id)}"><div class="skill-battle-heading"><strong>${viewActions.escapeHTML(title)}</strong><span>${roleId===viewActions.legacyRoleIdForAnimal('rooster')?'文、信自动结算 · 勇、武登记':roleId===viewActions.legacyRoleIdForAnimal('dog')?'可被击杀却存活 · 每回合 +1':roleId===viewActions.legacyRoleIdForAnimal('peacock')?viewActions.escapeHTML(skill.payload.gameRounds.map(round=>'R'+round).join(' / ')+' · '+viewActions.peacockTribes(skill.payload).join('、')):viewActions.escapeHTML('R'+skill.payload.gameRound+' 黄昏')}</span></div>${viewActions.skillBattleFormMarkup(skill)}<div class="skill-battle-reports">${reports.map(report=>{
      const editable=['pending','approved'].includes(report.status),canRemove=judge&&editable||!judge&&report.status==='pending',retry=['rejected','withdrawn','revoked'].includes(report.status);
      return `<article id="skill-battle-report-${viewActions.escapeHTML(report.id)}" class="skill-battle-report ${report.status==='approved'?'is-complete':report.status==='pending'?'is-waiting':'is-inactive'}"><div class="skill-review-heading"><strong>战斗事实</strong><span class="skill-state ${viewActions.escapeHTML(report.status)}">${({pending:'待裁判核对',approved:'已确认',rejected:'已退回',withdrawn:'已撤回',revoked:'已撤销',suspended:'待证据复核'})[report.status]||viewActions.escapeHTML(report.status)}</span></div>${viewActions.skillBattleDetailsMarkup(report,skill)}${report.judgeNote?`<p class="skill-review-meta">${viewActions.escapeHTML(report.judgeNote)}</p>`:''}<div class="skill-review-actions">${judge&&report.status==='pending'?`<button class="button outline small" type="button" data-action="reject-skill-battle" data-report="${viewActions.escapeHTML(report.id)}">退回重填</button><button class="button gold small" type="button" data-action="approve-skill-battle" data-report="${viewActions.escapeHTML(report.id)}">快速确认</button>`:''}${canRemove?`<button class="button subtle small" type="button" data-action="remove-skill-battle" data-report="${viewActions.escapeHTML(report.id)}">${report.status==='approved'?'撤销记录':'撤回登记'}</button>`:''}${retry?`<button class="button outline small" type="button" data-action="refill-skill-battle" data-report="${viewActions.escapeHTML(report.id)}">重填这次战斗</button>`:''}</div></article>`;
    }).join('')||'<p class="empty-compact">尚无战斗登记。</p>'}</div></div>`;
  }).join('')}</section>`;
}
// @tournament-end

// @tournament-source {"order":440,"kind":"declaration","name":"syncSkillBattleForm"}

export function syncSkillBattleForm(form){
  if(!form)return;const field=form.elements.namedItem('gameRound'),skill=(viewState.room.current.skills||[]).find(item=>item.id===form.dataset.skill);
  if(!field||!skill)return;
  if(Number(skill.payload?.copiedRoleId||skill.roleId)===viewActions.legacyRoleIdForAnimal('rooster')){viewActions.syncRoosterBattleForm(form,skill);return;}
  const round=Number(field.value),occupied=(viewState.room.current.battleReports||[]).some(report=>report.skillRequestId===skill.id&&['pending','approved'].includes(report.status)&&Number(report.gameRound)===round);
  const owl=Number(skill.payload?.copiedRoleId||skill.roleId)===viewActions.legacyRoleIdForAnimal('owl'),boundary=Number(skill.payload.gameRound),twilight=owl&&field.value!==''&&round===boundary;
  field.setCustomValidity(twilight?'分界回合为黄昏，不触发技能，无需登记':occupied?'这一回合已有待核对或已确认记录，请先撤回':'' );
  const phase=form.querySelector('[data-battle-phase]');if(phase)phase.textContent=field.value!==''?twilight?'黄昏 · 不触发，无需登记':round<boundary?'白昼 · 主体被对手战胜时，双方各 −0.5 分':'黑夜 · 主体战胜对手时，双方各 +0.5 分':`第 ${boundary} 回合为黄昏，不登记；之前白昼，之后黑夜。`;
}
// @tournament-end

// @tournament-source {"order":441,"kind":"declaration","name":"submitSkillBattle"}

export async function submitSkillBattle(form,data){
  viewActions.syncSkillBattleForm(form);if(!form.reportValidity())return;
  const roleId=Number(form.dataset.effectiveRole),payload={skillRequestId:form.dataset.skill,opponentId:data.get('opponentId'),gameRound:Number(data.get('gameRound'))};
  if(roleId===viewActions.legacyRoleIdForAnimal('rooster')){payload.metric=form.dataset.metric;delete payload.opponentId;if(payload.metric==='courage'){payload.opponentId=data.get('opponentId');for(const name of ['selfHealth','opponentHealth','damage'])payload[name]=Number(data.get(name));}else payload.armor=data.get('armorStatus')==='no'?0:Number(data.get('armor'));}
  else if(roleId===viewActions.legacyRoleIdForAnimal('dog')){payload.killable=form.elements.killable.checked;payload.survived=form.elements.survived.checked;payload.hasIceBlock=false;}
  else if(roleId===viewActions.legacyRoleIdForAnimal('peacock')){payload.selfCount=Number(data.get('selfCount'));payload.opponentCount=Number(data.get('opponentCount'));}else payload.outcome=data.get('outcome');
  if(await viewActions.act('record_skill_battle',payload,viewActions.isJudge()?'技能战斗已确认，将参与结算':'战斗事实已提交，等待裁判核对'))viewActions.clearFormDraft(form);
}
// @tournament-end

// @tournament-source {"order":442,"kind":"declaration","name":"resolveSkillBattleReport"}

export async function resolveSkillBattleReport(reportId,approved){
  await viewActions.act('resolve_skill_battle',{reportId,approved,note:approved?'已核对实际对阵、回合与战斗事实':'请核对实际对阵、回合与战斗事实后重新登记'},approved?'技能战斗已确认，将参与结算':'技能战斗已退回，可重新填写');
}
// @tournament-end

// @tournament-source {"order":443,"kind":"declaration","name":"refillSkillBattleReport"}

export function refillSkillBattleReport(reportId){
  const report=(viewState.room.current.battleReports||[]).find(item=>item.id===reportId),form=report&&document.getElementById('skill-battle-form-'+report.skillRequestId+(Number(report.roleId)===viewActions.legacyRoleIdForAnimal('rooster')?'-'+report.metric:''));
  if(!form){viewActions.toast('此回合已有有效记录，请先撤回后重填',true);return;}
  for(const name of ['gameRound','opponentId','selfCount','opponentCount','outcome','selfHealth','opponentHealth','damage','armor']){const field=form.elements.namedItem(name);if(field&&report[name]!=null)field.value=String(report[name]);}
  const armorStatus=form.elements.namedItem('armorStatus');if(armorStatus)armorStatus.value=Number(report.armor)>0?'yes':'no';
  viewActions.syncSkillBattleForm(form);viewActions.rememberFormDraft({target:form.elements.namedItem('gameRound')});form.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});form.elements.namedItem('gameRound').focus({preventScroll:true});
}
// @tournament-end

// @tournament-source {"order":444,"kind":"declaration","name":"armorRegistrationStatusMarkup"}

export function armorRegistrationStatusMarkup(){
  if(viewActions.isJudge()||!viewActions.myPlayer())return '';
  const reports=(viewState.room.current.damageReports||[]).filter(report=>report.visibility==='status');
  if(!reports.length)return '';
  const status=report=>report.status==='approved'?'已确认':report.status==='rejected'?'已退回':'待裁判确认';
  return `<section class="armor-status-feed" aria-live="polite"><div class="panel-heading"><div><p class="eyebrow muted">LIVE REGISTRATION</p><h3>追加登记状态</h3></div><span class="tag">${reports.length} 条</span></div>${reports.map(report=>`<article class="notice-card armor-status-card"><strong>反甲登记</strong><span class="skill-state ${viewActions.escapeHTML(report.status||'pending')}">${status(report)}</span></article>`).join('')}</section>`;
}
// @tournament-end

// @tournament-source {"order":445,"kind":"declaration","name":"skunkRoundKey"}

export function skunkRoundKey(requestId){return `${viewState.room.id}:${viewState.room.roundNumber}:${requestId}`;}
// @tournament-end

// @tournament-source {"order":446,"kind":"declaration","name":"skunkDamageMarkup"}

export function skunkDamageMarkup(){
  const mine=viewActions.myPlayer()?.id;
  const declared=(viewState.room.current.skills||[]).filter(s=>s.status==='approved'&&s.playerId&&s.effectStatus!=='ineffective'&&s.executionStatus!=='missed_window'&&s.kind!=='copy'&&s.payload?.mode!=='copy'&&viewActions.isArmorRequest(s)&&(viewActions.isJudge()||!viewActions.isGodSkill(s)&&s.playerId===mine));
  // The hedgehog is passive: a native or God-borrowed one has no declaration row, so its ledger is
  // keyed by the holder (stage 09 task 3). Reports then name the player, and for the God its owner.
  const hedgehog=viewActions.legacyRoleIdForAnimal('hedgehog'),picks=viewState.room.current.picks||{},god=viewState.room.current.god||{};
  const roleOf=pick=>Number(typeof pick==='object'?pick?.roleId:pick);
  // A parrot that copied the hedgehog holds the same passive grant through its approved copy row.
  const copied=id=>(viewState.room.current.skills||[]).some(s=>s.status==='approved'&&!s.withdrawn&&!viewActions.isGodSkill(s)&&s.playerId===id
    &&(s.kind??s.payload?.mode)==='copy'&&Number(s.payload?.copiedRoleId)===hedgehog);
  const passive=[...(viewState.room.players||[]).filter(player=>(roleOf(picks[player.id])===hedgehog||copied(player.id))&&(viewActions.isJudge()||player.id===mine)
      &&!declared.some(s=>!viewActions.isGodSkill(s)&&s.playerId===player.id)).map(player=>({id:`passive:${player.id}:player`,playerId:player.id,passive:true,god:false})),
    ...(viewActions.isJudge()&&Number(god.borrowedRoleId)===hedgehog&&god.boundPlayerId&&!declared.some(s=>viewActions.isGodSkill(s))
      ?[{id:`passive:${god.boundPlayerId}:god`,playerId:god.boundPlayerId,passive:true,god:true}]:[])];
  const skills=[...declared,...passive];
  return skills.map(skill=>{
    const playerId=skill.playerId,key=viewActions.skunkRoundKey(skill.id),count=viewState.skunkRoundCounts.get(key)||1,godLedger=skill.passive?skill.god:viewActions.isGodSkill(skill);
    const rawReports=(viewState.room.current.damageReports||[]).filter(report=>{const requestId=viewActions.armorReportSkillId(report);if(skill.passive)return !requestId&&report.playerId===playerId&&(report.actorType==='god')===skill.god;return requestId?requestId===skill.id:report.playerId===playerId&&report.actorType!=='god'&&!viewActions.isGodSkill(skill);}).filter(report=>report.visibility!=='status'&&Array.isArray(report.entries));
    const reports=viewActions.isJudge()?rawReports:viewActions.mergedArmorReports(rawReports);
    const title=godLedger?'上帝 · 共生反甲':viewActions.escapeHTML(viewActions.playerName(playerId))+' · 反甲';
    const automatic=(viewState.room.formalCompanion?.registrations||[]).some(item=>item.type==='ingest_domain_registration'&&item.payload?.requestId===skill.id
      &&item.payload.metric==='damage'&&item.payload.windowClosed===true&&['satisfied','no_trigger','not_applicable'].includes(item.payload.verdict));
    const enabled=['playing','postgame'].includes(viewState.room.phase)&&!automatic;
    return `<section class="skunk-ledger"><div class="panel-heading"><div><p class="eyebrow muted">HEDGEHOG / SINGLE HIT</p><h3>${title} · 作用人登记</h3></div><span class="tag">单回合 ≥10</span></div><p class="field-help">选择单回合对${godLedger?'共生者':'你'}造成至少 10 点伤害的选手。回合、血量选填；每项反甲对同一人最多扣 1 分。</p>${godLedger&&viewState.room.roundNumber===1?'<p class="field-help">只登记第 9 回合起的有效触发；第 1–8 回合不生效。</p>':''}${enabled?`<form class="skunk-damage-form" id="skunk-damage-${skill.id}" data-player="${playerId}" data-skill="${skill.id}"><label class="checkbox-label"><input type="checkbox" name="noTrigger" data-skunk-no-trigger>本局未触发（无效技能）</label><div class="damage-rounds" data-skunk-slots>${Array.from({length:count},(_,i)=>{const n=i+1;return `<div class="damage-round skunk-trigger-row" data-skunk-slot="${n}"><strong>作用人 ${n}</strong><select name="source${n}" data-skunk-source aria-label="作用人 ${n}" required>${viewActions.playerOptions('',[playerId],'选择作用人',false)}</select><div class="damage-round-details"><input name="round${n}" type="number" min="1" max="100" placeholder="回合 · 选填" aria-label="作用人 ${n} 回合（选填）"><input name="damage${n}" type="number" min="10" max="1000" placeholder="血量 · 选填" aria-label="作用人 ${n} 血量（选填）"></div></div>`;}).join('')}</div><div class="damage-controls"><button type="button" class="button outline small" data-action="skunk-remove-round" data-skill="${skill.id}" ${count<=1?'disabled':''}>减少作用人</button><span>${count} 个槽位</span><button type="button" class="button outline small" data-action="skunk-add-round" data-skill="${skill.id}" ${count>=7?'disabled':''}>增加作用人</button><button class="button gold small" type="submit" data-submit>${viewActions.isJudge()?'确认登记':'提交裁判核对'}</button></div></form>`:''}${reports.length?`<div class="damage-report-list">${reports.map(report=>`<article class="notice-card"><div class="panel-heading"><strong>${report.noTrigger?'本局未触发':'反甲作用人'}</strong><span class="skill-state ${report.status}">${report.status==='approved'?'已确认':report.status==='pending'?'待裁判确认':report.status==='withdrawn'?'已撤回':'已退回'}</span></div><p>${report.noTrigger?'本次没有满足条件的作用人，不扣分。':report.entries.map(entry=>entry.outcome==='win'?'胜利 · 不触发':entry.outcome==='tie'?'平局 · 不触发':viewActions.escapeHTML(viewActions.playerName(entry.killerId))+(entry.gameRound!=null?' · 第 '+entry.gameRound+' 回合':'')+(entry.damage!=null?' · '+entry.damage+' 点伤害':'')+(entry.damage!=null&&entry.damage<10?' · 未达标':'')).join('；')}</p>${report.judgeNote?`<small>${viewActions.escapeHTML(report.judgeNote)}</small>`:''}${viewActions.isJudge()&&report.status==='pending'?`<div class="notice-actions"><button class="button outline small" data-action="reject-skunk-report" data-report="${report.id}">退回登记</button><button class="button gold small" data-action="approve-skunk-report" data-report="${report.id}">快速确认</button></div>`:''}${damageRevisionMarkup(report)}</article>`).join('')}</div>`:''}</section>`;
  }).join('');
}
// @tournament-end

// @tournament-source {"order":447,"kind":"declaration","name":"syncSkunkForm"}

export function syncSkunkForm(form){
  if(!form)return;const noTrigger=!!form.elements.noTrigger?.checked;
  form.querySelector('[data-skunk-slots]').hidden=noTrigger;
  form.querySelectorAll('[data-skunk-slot] input,[data-skunk-slot] select').forEach(field=>{field.disabled=noTrigger;field.required=!noTrigger&&field.matches('[data-skunk-source]');});
  const chosen=[...form.querySelectorAll('[data-skunk-source]')].map(field=>field.value).filter(Boolean);
  form.querySelectorAll('[data-skunk-source]').forEach(field=>{[...field.options].forEach(option=>{option.disabled=!!option.value&&option.value!==field.value&&chosen.includes(option.value);});});
  viewActions.enhancePlayerPickers(form);
}
// @tournament-end
