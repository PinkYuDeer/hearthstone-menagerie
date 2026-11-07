/* Tournament feature: god-panel. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":266,"kind":"declaration","name":"ownEffectiveRole"}

export function ownEffectiveRole(){const id=viewActions.myPlayer()?.id;if(!id)return null;const original=viewActions.roleById(viewState.room.current.chameleon?viewActions.abilityRoleId(id):viewState.room.current.picks[id]);if(original?.id!==viewActions.legacyRoleIdForAnimal('parrot'))return original;const copied=(viewState.room.current.skills||[]).find(x=>!viewActions.isGodSkill(x)&&x.playerId===id&&x.status==='approved'&&x.kind==='copy');return copied?.payload?.copiedRoleId?viewActions.roleById(copied.payload.copiedRoleId):original;}
// @tournament-end

// @tournament-source {"order":267,"kind":"declaration","name":"godRequests"}

export function godRequests(){return (viewState.room.current.skills||[]).filter(viewActions.isGodSkill);}
// @tournament-end

// @tournament-source {"order":268,"kind":"declaration","name":"godEffectiveRole"}

export function godEffectiveRole(){const original=viewActions.roleById(viewState.room.current.chameleon?viewActions.godAbilityRoleId():viewState.room.current.god?.borrowedRoleId);if(original?.id!==viewActions.legacyRoleIdForAnimal('parrot'))return original;const copy=viewActions.godRequests().find(request=>request.status==='approved'&&(request.kind||request.payload?.mode)==='copy');return copy?viewActions.roleById(copy.payload?.copiedRoleId)||original:original;}
// @tournament-end

// @tournament-source {"order":269,"kind":"declaration","name":"godSkillAllowed"}

export function godSkillAllowed(roleId){
  if(viewActions.isPassiveRole(roleId))return false;
  if(!['pregame','playing','postgame'].includes(viewState.room.phase))return false;
  if(!viewState.room.current.god?.boundPlayerId&&!(viewState.room.roundNumber===1&&viewState.room.phase==='pregame'&&viewActions.skillStages(roleId).includes('pre')))return false;
  if(viewState.room.phase==='postgame'&&viewState.room.current.postgamePreparation)return !!viewState.room.current.postgamePreparation.participants.find(person=>person.id===viewState.room.god?.id)?.required;
  return viewState.room.workflowVersion!==2?viewState.room.phase==='playing':viewActions.skillStages(roleId).includes(viewActions.skillPhase());
}
// @tournament-end

// @tournament-source {"order":270,"kind":"declaration","name":"godEffectStartRound"}

export function godEffectStartRound(){return viewState.room.current.god?.effectStartRound||(viewState.room.roundNumber===1?9:1);}
// @tournament-end

// @tournament-source {"order":271,"kind":"declaration","name":"godAliveKey"}

export function godAliveKey(){return `${viewState.room.id}:${viewState.room.roundNumber}`;}
// @tournament-end

// @tournament-source {"order":272,"kind":"declaration","name":"godAliveIds"}

export function godAliveIds(){const key=viewActions.godAliveKey();if(!viewState.godAliveDrafts.has(key))viewState.godAliveDrafts.set(key,Array(8).fill(''));return viewState.godAliveDrafts.get(key);}
// @tournament-end

// @tournament-source {"order":273,"kind":"declaration","name":"syncGodAliveChoices"}

export function syncGodAliveChoices(form){const ids=[...form.querySelectorAll('[data-god-alive]')].map(select=>select.value);viewState.godAliveDrafts.set(viewActions.godAliveKey(),ids);for(const [index,select] of [...form.querySelectorAll('[data-god-alive]')].entries())select.innerHTML=viewActions.playerOptions(ids[index],ids.filter((id,i)=>id&&i!==index),'选择仍在场的选手');}
// @tournament-end

// @tournament-source {"order":274,"kind":"declaration","name":"godPanelAvailable"}

export function godPanelAvailable(){
  if(!viewState.room?.god)return false;
  // In the original workflow, draw happens before the first round's BAN.
  if(viewState.room.phase==='draw')return viewState.room.workflowVersion===2;
  return ['pick','pregame','playing','postgame','settlement','finished'].includes(viewState.room.phase);
}
// @tournament-end

// @tournament-source {"order":275,"kind":"declaration","name":"refereeSeatsMarkup"}

export function refereeSeatsMarkup(){
  const scorer=viewState.room.god?.name||viewState.room.judgeName;
  const auxiliary=[...(viewState.room.judges||[]),...(viewState.room.rounds||[]).flatMap(round=>round.referees||[]).filter(referee=>referee.role==='auxiliary'),...(viewState.room.current?.referees||[]).filter(referee=>referee.role==='auxiliary')].filter((judge,index,all)=>judge.name!==scorer&&all.findIndex(other=>other.name===judge.name)===index);
  const canTransfer=viewActions.isJudge()&&!!viewState.room.god;
  return `<section class="panel referee-seats"><div class="referee-seats-heading"><h2>裁判席</h2><span>不占选手座位</span></div><ul class="referee-seat-list" aria-label="本房间裁判"><li class="referee-seat-primary"><span>角色：上帝</span><strong>${viewActions.profileNameMarkup(scorer,viewState.room.god||viewState.room.judgeIdentity)}</strong></li>${auxiliary.map((judge,index)=>`<li><span>辅助裁判${viewState.room.phase!=='finished'&&!(viewState.room.judges||[]).some(member=>member.name===judge.name)?' · 已参与':''}</span><div class="referee-name-row"><strong>${viewActions.profileNameMarkup(judge.name,judge)}</strong>${canTransfer&&(viewState.room.judges||[]).some(member=>member.name===judge.name)?`<span class="referee-crown-control"><button class="referee-crown-button" type="button" data-action="transfer-god" data-judge-name="${viewActions.escapeHTML(judge.name)}" data-submit aria-label="移交上帝身份给 ${viewActions.escapeHTML(judge.name)}" aria-describedby="referee-transfer-${index}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 4.5 4L12 4l4.5 6L21 6l-2 12H5L3 6Z"/><path d="M5 21h14"/></svg></button><span class="action-tooltip" id="referee-transfer-${index}" role="tooltip">移交上帝身份</span></span>`:''}</div></li>`).join('')}</ul></section>`;
}
// @tournament-end

// @tournament-source {"order":276,"kind":"declaration","name":"availableGodRoles"}

export function availableGodRoles(){
  const chosen=new Set(Object.values(viewState.room.current.picks)),banned=new Set(Object.values(viewState.room.current.bans).flat());
  return viewState.roles.filter(role=>!banned.has(role.id)&&(role.id===viewActions.legacyRoleIdForAnimal('skunk')||!chosen.has(role.id)));
}
// @tournament-end

// @tournament-source {"order":277,"kind":"declaration","name":"godPanelMarkup"}

export function godPanelMarkup(){
  if(!viewActions.godPanelAvailable())return '';
  const state=viewState.room.current.god||{};
  const postPerson=viewState.room.phase==='postgame'?viewActions.postgamePreparationState().participants.find(person=>person.id===viewState.room.god?.id):null;
  if(!viewActions.isJudge()&&!viewActions.settlementRevealed()){
    const status={...(viewState.room.current.skillStates?.[viewState.room.god.id]||{status:'unused',label:'未发动'})};
    if(postPerson?.status==='unnecessary'){status.status='not-required';status.label='无需发动';}
    else if(postPerson?.status==='waiting'){status.status='unused';status.label='等待发动';}
    const cue=viewActions.pregameCueClass(status.label)||viewActions.postgameCueClass(postPerson?.status);
    return `<section class="panel god-panel ${cue}">${cue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}<div class="panel-heading"><div><p class="eyebrow muted">GOD / THE NINTH COMPANION</p><h2>上帝 · 共生</h2></div><span class="tag god-tag">${viewActions.escapeHTML(viewState.room.god.name)}</span></div><span class="skill-state ${status.status}">${status.label}</span><p class="panel-description">共生安排与技能详情由裁判保密，进入本局结算后揭晓。</p></section>`;
  }
  const original=viewActions.roleById(state.borrowedRoleId),effective=viewActions.godEffectiveRole(),requests=viewActions.godRequests();
  const pending=requests.some(r=>r.status==='pending'),usage=viewActions.skillUsage(requests,effective?.id),used=usage.exhausted;
  const ready=viewState.room.players.length===8&&viewState.room.players.every(p=>viewState.room.current.picks[p.id]);
  const locked=requests.some(r=>r.status!=='rejected');
  const canChoose=ready&&(viewState.room.phase==='pregame'||viewState.room.workflowVersion===2&&viewState.room.roundNumber===1&&viewState.room.phase==='draw'||viewState.room.workflowVersion!==2&&viewState.room.phase==='playing')&&!locked;
  const available=viewActions.availableGodRoles();
  const allowed=!!effective&&viewActions.godSkillAllowed(effective.id);
  const publicStatus=viewState.room.current.skillStates?.[viewState.room.god.id];
  const passive=viewActions.isPassiveRole(effective?.id),awaitingReceipt=viewState.room.phase==='pregame'&&requests.some(request=>viewActions.collaborationAcknowledgementMissing(request).length);
  const status=Number(effective?.id)===viewActions.legacyRoleIdForAnimal('elephant')?publicStatus?.label||'淘汰时自动生效':passive?['playing','postgame','settlement','finished'].includes(viewState.room.phase)?state.boundPlayerId?'已生效':'等待第 8 回合绑定':'自动被动，无需发动':postPerson?.status==='unnecessary'?'无需发动':pending?'待裁判确认':awaitingReceipt?'等待目标确认收到':usage.approved?viewActions.skillUsageLabel(usage):publicStatus?.label||(allowed?'等待发动':['pregame','postgame'].includes(viewState.room.phase)?'无需发动':'未发动');
  const cue=viewActions.pregameCueClass(status)||viewActions.postgameCueClass(postPerson?.status);
  const firstRound=viewState.room.roundNumber===1;
  const firstRule=firstRound?`首局第 8 回合确认共生者，第 ${viewActions.godEffectStartRound()} 回合起生效；前 8 回合的效果不生效。`:'第二局起赛前自动绑定累计总积分末位。';
  const selection=canChoose?`<form id="god-role-form" class="god-role-form"><label><span>本局借用动物</span><select name="roleId" required><option value="">选择动物技能</option>${available.map(r=>`<option value="${r.id}" ${r.id===original?.id?'selected':''}>${viewActions.escapeHTML(r.name)} · ${viewActions.escapeHTML(r.skill)}</option>`).join('')}</select></label><button type="submit" class="button outline" data-submit>${original?'更新借用技能':'确认借用技能'}</button></form>`:'';
  const firstBinding=firstRound&&!state.boundPlayerId&&viewState.room.phase==='playing';
  const eliminatedBeforeEight=id=>{
    const recorded=viewState.room.current.eliminationRounds?.[id];
    if(recorded!=null)return recorded<8;
    const event=(viewState.room.current.combatEvents||[]).find(e=>e.victimId===id&&e.lethal!==false&&e.gameRound<8);
    return !!event||viewState.room.current.rankings.includes(id);
  };
  const binding=firstBinding?`<form id="god-bind-form" class="god-bind-form"><div class="god-bind-heading"><h3>第 8 回合 · 确认场上末位</h3></div><p class="field-help">只登记第 8 回合开始时仍在场的最后一名。</p><label class="god-bind-field" for="god-bound-player">场上末位选手</label><div class="god-bind-controls"><select id="god-bound-player" name="playerId" data-no-player-random required>${viewActions.playerOptions('',viewState.room.players.filter(p=>eliminatedBeforeEight(p.id)).map(p=>p.id),'选择场上最后一名')}</select><button class="button gold" type="submit" data-submit>确认共生者</button></div></form>`:'';
  const ability=original?`<div class="god-ability"><div><span class="skill-state ${pending?'pending':used?'approved':'idle'}">${status}</span><p>${viewActions.escapeHTML(effective?.brief||original.brief)}</p><small>${firstRule}</small></div>${viewActions.isJudge()&&!passive?`<button class="button gold" data-action="open-god-skill" ${pending||used||!allowed?'disabled':''}>${pending?'待裁判确认':used?'技能次数已用完':allowed?(usage.approved?'再次发动共生技能':'发动共生技能'):status}</button>`:''}</div><details class="god-skill-rule"><summary>${viewActions.escapeHTML(effective?.name||original.name)} · 完整技能</summary>${viewActions.skillDescriptionMarkup(effective||original,{includeNote:false})}</details>`:'';
  return `<section class="panel god-panel ${original?'god-animal-panel':''} ${cue}" ${original?`data-animal="${original.id}"`:''}>${cue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}<div class="panel-heading"><div><p class="eyebrow muted">GOD / THE NINTH COMPANION</p><h2>上帝 · 共生</h2></div><span class="tag god-tag">${viewActions.escapeHTML(viewState.room.god.name)}</span></div><p class="panel-description">开局前借用未被 BAN 的动物能力；臭鼬可重复借用，其余动物须未被选用。技能主体为共生者，上帝共享其完整结算积分。</p><div class="god-summary"><div><span>借用能力</span>${original?`<span class="god-animal-tag" data-animal="${original.id}">${viewActions.escapeHTML(effective?.name||original.name)} · ${viewActions.escapeHTML(effective?.skill||original.skill)}</span>`:'<strong>等待赛前选择</strong>'}</div><div><span>本局共生者</span><strong>${state.boundPlayerId?viewActions.escapeHTML(viewActions.playerName(state.boundPlayerId)):firstRound?'第 8 回合场上末位':'累计总积分末位'}</strong></div></div>${selection}${binding}${ability}<p class="god-footnote">${viewActions.settlementRevealed()?'本局共生安排与技能已公开。':'共生安排与技能详情在进入结算前只向本房间裁判展示。'} <a href="/manual.html#god-role">查看角色规则 ↗</a></p></section>`;
}
// @tournament-end

// @tournament-source {"order":278,"kind":"declaration","name":"skillStatusMarkup"}

export function skillStatusMarkup(status){return `<span class="skill-state ${status}">${({pending:'待裁判确认',approved:'已经发动',rejected:'已退回'})[status]||status}</span>`;}
// @tournament-end

// @tournament-source {"order":279,"kind":"declaration","name":"requestSummary"}

export function requestSummary(r){
  if(Number(r.payload?.copiedRoleId||r.roleId)===viewActions.legacyRoleIdForAnimal('monkey')&&(r.kind||r.payload?.mode)!=='copy')return r.payload?.predictions?.length?'火眼金睛：名次竞猜已保存，每猜中一人 +1 分。':'火眼金睛：请登记八名选手各自的不重复最终名次。';
  if(Number(r.payload?.copiedRoleId||r.roleId)===viewActions.legacyRoleIdForAnimal('skunk')&&r.payload?.targetId)return `反弹对象：${viewActions.playerName(r.payload.targetId)} · 本局反转动物技能加减分与指定场内效果。`;
  return r.status!=='rejected'&&r.runtimeEffect?.reflectionCount&&r.runtimeEffect.summary?r.runtimeEffect.summary:r.summary||`${viewActions.roleById(r.roleId)?.name||'角色'} · ${viewActions.roleById(r.roleId)?.skill||'技能'}${r.payload?.targetId?` / ${viewActions.playerName(r.payload.targetId)}`:''}`;
}
// @tournament-end

// @tournament-source {"order":280,"kind":"declaration","name":"openSkunkTargetDialog"}

export function openSkunkTargetDialog(requestId){const request=viewState.room.current.skills.find(item=>item.id===requestId),effective=Number(request?.payload?.copiedRoleId||request?.roleId);if(!viewActions.isJudge()||request?.status!=='approved'||effective!==viewActions.legacyRoleIdForAnimal('skunk')||!request.payload?.targetId)return;const options=viewActions.skillTargetPlayerOptions(12,request.payload,request.payload.targetId,[],'选择反弹对象');const dialog=document.getElementById('skill-dialog');dialog.innerHTML=`<form id="skunk-target-edit-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">SKUNK / REFLECTION TARGET</p><h2 id="skill-dialog-title">更改臭鼬反弹目标</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭目标修改窗口">×</button></div><div class="dialog-body"><p class="panel-description">已确认的臭鼬技能只允许裁判更改反弹对象。更改后，本局反转效果与结算明细会按新目标重新计算。</p><label class="field-label" for="skunk-target-id">反弹对象</label><select id="skunk-target-id" name="targetId" required>${options}</select><p class="field-help">熊受到巨型免疫，不能作为反弹对象。</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存反弹对象</button></div></form>`;viewActions.enhancePlayerPickers(dialog);dialog.showModal();}
// @tournament-end

// @tournament-source {"order":281,"kind":"declaration","name":"legacySkillCenterMarkup"}

export function legacySkillCenterMarkup(){const player=viewActions.myPlayer();const ownRole=player?viewActions.roleById(viewState.room.current.picks[player.id]):null;const effective=viewActions.ownEffectiveRole();const ownRequests=(viewState.room.current.skills||[]).filter(s=>!viewActions.isGodSkill(s)&&s.playerId===player?.id&&s.status!=='rejected');const ownPending=ownRequests.some(s=>s.status==='pending');const usage=viewActions.skillUsage(ownRequests,effective?.id||ownRole?.id),completed=usage.exhausted;const targets=(viewState.room.current.skills||[]).filter(s=>s.status!=='rejected'&&(s.targetIds?.includes(player?.id)||s.payload?.targetId===player?.id));const requests=viewState.room.current.skills||[];return `<section class="panel skill-center"><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES</p><h2>技能协作台</h2></div><span class="tag">${requests.filter(r=>r.status==='approved').length} 项已确认</span></div>${ownRole?`<div class="role-skill"><div><span class="eyebrow muted">我的本局身份${ownRole.id===viewActions.legacyRoleIdForAnimal('parrot')&&effective?.id!==viewActions.legacyRoleIdForAnimal('parrot')?' · 已复制 '+effective.name:''}</span><h3>${ownRole.name} <span>「${effective?.skill||ownRole.skill}」</span></h3><p>${effective?.brief||ownRole.brief}</p></div><button class="button gold" data-action="open-skill" ${ownPending||completed||viewState.room.phase!=='playing'?'disabled':''}>${ownPending?'等待裁判确认':completed?'技能次数已用完':viewState.room.phase!=='playing'?'本局申报已结束':usage.approved?'再次发动技能':ownRole.id===viewActions.legacyRoleIdForAnimal('parrot')&&effective?.id!==viewActions.legacyRoleIdForAnimal('parrot')?'发动复制技能':'发起技能'}</button></div><p class="field-help">${effective?.rules||ownRole.rules}</p>`:viewActions.isJudge()?'<p class="panel-description">选手发起技能后，相关玩家会收到提示。请核对目标和游戏内执行情况，再确认完成。</p>':'<p class="panel-description">本次未入座，技能和成绩只读。</p>'}${targets.length?`<div class="target-notices"><h3>与你有关的技能</h3>${targets.map(r=>`<article class="notice-card"><div><strong>${viewActions.escapeHTML(viewActions.skillActorName(r))} · ${viewActions.escapeHTML(viewActions.roleById(r.roleId)?.name||'技能')}</strong>${viewActions.skillStatusMarkup(r.status)}</div><p>${viewActions.escapeHTML(viewActions.requestSummary(r))}</p>${r.judgeNote?`<small>裁判：${viewActions.escapeHTML(r.judgeNote)}</small>`:''}</article>`).join('')}</div>`:''}${(viewState.room.current.notices||[]).length?`<div class="game-notices">${(viewState.room.current.notices||[]).filter(n=>viewActions.isJudge()||n.targetIds?.includes(player?.id)||n.sourceId===player?.id).map(n=>`<article class="notice-card ${n.immune?'immune-notice':''}"><strong>${n.immune?'技能免疫提示':n.ineffective?'技能失效记录':'游戏内执行提示'}</strong><p>${viewActions.escapeHTML(n.summary)}</p></article>`).join('')}</div>`:''}<div class="skill-log">${requests.length?requests.map(r=>`<article class="skill-item"><div class="skill-item-main"><strong>${viewActions.escapeHTML(viewActions.skillActorName(r))}<span>${viewActions.escapeHTML(viewActions.roleById(r.roleId)?.skill||'技能')}</span></strong><p>${viewActions.escapeHTML(viewActions.requestSummary(r))}</p>${r.judgeNote?`<small>${viewActions.escapeHTML(r.judgeNote)}</small>`:''}</div>${viewActions.skillStatusMarkup(r.status)}${viewActions.isJudge()&&r.status==='pending'?`<button class="button outline small" data-action="review-skill" data-request="${r.id}">处理申请</button>`:''}${viewActions.isJudge()&&r.status==='approved'&&Number(r.payload?.copiedRoleId||r.roleId)===viewActions.legacyRoleIdForAnimal('skunk')&&r.payload?.targetId?`<button class="button outline small" data-action="edit-skunk-target" data-request="${r.id}">更改反弹目标</button>`:''}</article>`).join(''):'<div class="empty-compact">本局技能申请会显示在这里。</div>'}</div></section>`;}
// @tournament-end

// @tournament-source {"order":470,"kind":"declaration","name":"chameleonForm"}

export function chameleonForm(ownerId){const draw=viewState.room?.current?.chameleon?.[ownerId];const id=Number(draw?.chosenRoleId);return draw?.status==='confirmed'&&id&&viewActions.animalKeyForRole(id)!=='chameleon'?id:null;}
// @tournament-end

// @tournament-source {"order":471,"kind":"declaration","name":"abilityRoleId"}

export function abilityRoleId(playerId){const pick=Number(viewState.room.current.picks?.[playerId]?.roleId??viewState.room.current.picks?.[playerId]);return viewActions.animalKeyForRole(pick)==='chameleon'?viewActions.chameleonForm(playerId)||pick:pick;}
// @tournament-end

// @tournament-source {"order":472,"kind":"declaration","name":"godAbilityRoleId"}

export function godAbilityRoleId(){const borrowed=Number(viewState.room.current.god?.borrowedRoleId)||null;return viewActions.animalKeyForRole(borrowed)==='chameleon'?viewActions.chameleonForm(viewState.room.god?.id)||borrowed:borrowed;}
// @tournament-end

// @tournament-source {"order":473,"kind":"declaration","name":"disguisedRole"}

export function disguisedRole(playerId,original){if(viewActions.animalKeyForRole(original?.id)!=='chameleon')return original;const form=viewActions.chameleonForm(playerId);return form?viewActions.roleById(form)||original:original;}
// @tournament-end

// @tournament-source {"order":474,"kind":"declaration","name":"chameleonPanelMarkup"}

export function chameleonPanelMarkup(){
  const draws=Object.values(viewState.room?.current?.chameleon||{}).filter(draw=>Array.isArray(draw?.options)&&(draw.actorType==='god'?viewActions.isJudge():viewActions.isJudge()||draw.ownerId===viewActions.myPlayer()?.id));
  const open=viewState.room?.phase==='pregame'||viewState.room?.phase==='draw'&&viewState.room.roundNumber===1;
  if(!draws.length||!open)return '';
  const cards=draws.map(draw=>{
    const god=draw.actorType==='god',judge=viewActions.isJudge(),chosen=Number(draw.chosenRoleId)||null,confirmed=draw.status==='confirmed';
    const owner=god?`上帝 · ${viewActions.escapeHTML(viewState.room.god?.name||'')}`:viewActions.escapeHTML(viewActions.playerName(draw.ownerId));
    const state=confirmed?`已确认伪装为 ${viewActions.escapeHTML(viewActions.roleById(chosen)?.name||'')}`:chosen?`已选择 ${viewActions.escapeHTML(viewActions.roleById(chosen)?.name||'')}，等待裁判确认`:'请从三只候选动物中选择一只';
    const options=draw.options.map(id=>{const role=viewActions.roleById(id);const selected=id===chosen;const disabled=viewState.busy||!judge&&confirmed||judge&&confirmed&&selected;
      const label=judge?confirmed?selected?'当前伪装':'改为此伪装':selected?'确认此选择':'代为选择并确认':selected?'已选择':'变身为它';
      return `<li class="chameleon-option ${selected?'is-selected':''}"><strong>${viewActions.escapeHTML(role?.name||'动物 '+id)} · ${viewActions.escapeHTML(role?.skill||'')}</strong><small>${viewActions.escapeHTML(role?.brief||'')}</small><button type="button" class="button ${selected?'gold':'outline'} small" data-action="choose-chameleon" data-owner="${viewActions.escapeHTML(draw.ownerId)}" data-role="${id}" ${god?'data-god="true"':''} data-submit ${disabled?'disabled':''}>${label}</button></li>`;}).join('');
    return `<article class="notice-card chameleon-choice" data-chameleon-owner="${viewActions.escapeHTML(draw.ownerId)}"><div><strong>${owner} · 变色龙「伪装」</strong><span class="skill-state ${confirmed?'approved':chosen?'pending':'idle'}">${state}</span></div><ol class="chameleon-options" aria-label="伪装候选动物">${options}</ol><p class="field-help">候选由服务器抽出并锁定，刷新、重连不会重投。变身后完全取得所选动物的技能，按其时机申报；伪装仅你和裁判可见，结算时公开。</p></article>`;
  }).join('');
  return `<div class="chameleon-panel" aria-label="变色龙伪装三选一">${cards}</div>`;
}
// @tournament-end

// @tournament-source {"order":475,"kind":"declaration","name":"chooseChameleonForm"}

export async function chooseChameleonForm(button){
  const god=button.dataset.god==='true',roleId=Number(button.dataset.role),ownerId=button.dataset.owner;
  if(!roleId||!ownerId)return false;
  const payload=god?{god:true,roleId}:viewActions.isJudge()?{playerId:ownerId,roleId}:{roleId};
  return viewActions.act('choose_chameleon_form',payload,viewActions.isJudge()?'伪装已确认':'已提交伪装选择，等待裁判确认');
}
// @tournament-end
