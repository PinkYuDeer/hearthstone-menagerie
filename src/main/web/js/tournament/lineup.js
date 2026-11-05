/* Tournament feature: lineup. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":258,"kind":"declaration","name":"playerOptions"}

export function playerOptions(selected='',exclude=[],emptyLabel='选择选手'){return `<option value="" data-player-option>${viewActions.escapeHTML(emptyLabel)}</option>`+viewState.room.players.filter(p=>p.name&&!exclude.includes(p.id)).map(p=>`<option value="${p.id}" ${p.id===selected?'selected':''}>${viewActions.escapeHTML(globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,p)||p.name)}</option>`).join('');}
// @tournament-end

// @tournament-source {"order":259,"kind":"declaration","name":"skillUsage"}

export function skillUsage(requests,roleId){const limit=Number(roleId)===viewActions.legacyRoleIdForAnimal('fox')?3:[viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit')].includes(Number(roleId))?2:1;const uses=requests.filter(request=>(request.kind||request.payload?.mode)!=='copy'&&request.status!=='rejected');const approved=uses.filter(request=>request.status==='approved').length;return {limit,approved,remaining:Math.max(0,limit-uses.length),exhausted:approved>=limit};}
// @tournament-end

// @tournament-source {"order":260,"kind":"declaration","name":"skillUsageLabel"}

export function skillUsageLabel(usage){return usage.limit>1?`已经发动 ${usage.approved} / ${usage.limit}`:'已经发动';}
// @tournament-end

// @tournament-source {"order":261,"kind":"declaration","name":"lineupSkillState"}

export function lineupSkillState(playerId,original){
  const requests=(viewState.room.current.skills||[]).filter(s=>!viewActions.isGodSkill(s)&&s.playerId===playerId);
  const pending=requests.find(s=>s.status==='pending'), used=requests.find(s=>s.status==='approved'&&(s.kind||s.payload?.mode)!=='copy');
  const copied=original?.id===viewActions.legacyRoleIdForAnimal('parrot')?requests.find(s=>s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
  const copiedRoleId=copied?.copiedRoleId||copied?.payload?.copiedRoleId;
  const effective=copiedRoleId?viewActions.roleById(copiedRoleId)||original:original;
  const privateView=viewActions.isJudge()||viewActions.myPlayer()?.id===playerId;
  const publicState=viewState.room.current.skillStates?.[playerId];
  if(viewState.room.phase==='pregame'&&viewState.room.formalCompanion?.pregameReady?.declinedPlayerIds?.includes(playerId))return {status:'not-required',label:'本局不发动',effective,detail:'本人已确认不发动尚未申报的赛前技能。'};
  const postState=viewState.room.phase==='postgame'?viewState.room.current.postgamePreparation?.participants.find(person=>person.id===playerId):null;
  if(postState?.status==='waiting')return {status:'idle',label:'等待发动',effective,detail:privateView?effective?.when||'':'发动详情仅本人和裁判可见。'};
  if(postState?.status==='pending')return {status:'pending',label:'待裁判确认',effective,detail:privateView&&pending?viewActions.requestSummary(pending):''};
  if(Number(effective?.id)===viewActions.legacyRoleIdForAnimal('elephant')){const rank=viewState.room.current.rankings.indexOf(playerId)+1;return {status:rank>=4?'approved':'not-required',label:publicState?.label||(!rank?'淘汰时自动生效':rank<=3?'前 3 名不生效':'已生效'),effective,detail:privateView?effective?.brief||'':''};}
  if(viewActions.isPassiveRole(effective?.id))return {status:['playing','postgame','settlement','finished'].includes(viewState.room.phase)?'approved':'not-required',label:['playing','postgame','settlement','finished'].includes(viewState.room.phase)?'已生效':'无需发动',effective,detail:'自动被动技能，进入游戏时生效，无需申报。'};
  if(!privateView&&publicState)return {...publicState,effective,detail:'发动详情仅本人和裁判可见。'};
  if(pending)return {status:'pending',label:'待裁判确认',effective,detail:privateView?viewActions.requestSummary(pending):''};
  if(viewState.room.phase==='pregame'&&requests.some(request=>viewActions.collaborationAcknowledgementMissing(request).length))return {status:'pending',label:'等待目标确认收到',effective,detail:privateView?'裁判已收到申请，等待相关选手确认通知。':''};
  if(used){const usage=viewActions.skillUsage(requests,effective?.id);return {status:'approved',label:privateView?viewActions.skillUsageLabel(usage):'已经发动',effective,detail:privateView?requests.filter(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy').map(viewActions.requestSummary).join('；'):''};}
  if(Number(effective?.id)===viewActions.legacyRoleIdForAnimal('pangolin'))return {status:'not-required',label:'进入对局自动生效',effective,detail:privateView?'进入对局后由裁判确认已提醒全场，再自动生效。':''};
  const stage=viewActions.skillPhase(), isStage=viewActions.skillStages(effective?.id).includes(stage);
  const rank=viewState.room.current.rankings.indexOf(playerId)+1;
  const canUse=isStage&&!(effective?.id===viewActions.legacyRoleIdForAnimal('elephant')&&rank>0&&rank<4);
  const label=canUse?['pregame','postgame'].includes(viewState.room.phase)?'等待发动':'未发动':'无需发动';
  return {status:canUse?'idle':'not-required',label,effective,detail:privateView?requests.at(-1)?.judgeNote||effective?.when||'':''};
}
// @tournament-end

// @tournament-source {"order":268,"kind":"declaration","name":"lineupBindingMarkup"}

export function lineupBindingMarkup(playerId){
  const partners=[...new Set((viewState.room.current.duckBindings||[]).filter(binding=>Array.isArray(binding.playerIds)&&binding.playerIds.includes(playerId)).flatMap(binding=>binding.playerIds.filter(id=>id!==playerId)))];
  if(!partners.length)return '';
  return `<div class="lineup-binding-list" aria-label="鸳鸯绑定关系">${partners.map(id=>`<span class="lineup-binding" title="已确认的鸳鸯联动 · 其他技能、反弹与裁判修正先结算，最后平分发动局的最终得分"><svg class="binding-heart" viewBox="0 0 20 20" width="13" height="13" aria-hidden="true"><path d="M10 16.4 3.8 10.8C-.8 6.4 5.8.6 10 5.6c4.2-5 10.8.8 6.2 5.2L10 16.4Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>绑定 · <strong>${viewActions.escapeHTML(viewActions.playerName(id))}</strong></span></span>`).join('')}</div>`;
}
// @tournament-end

// @tournament-source {"order":269,"kind":"declaration","name":"skillDescriptionMarkup"}

export function skillDescriptionMarkup(role,{className='',includeNote=true}={}){
  const classAttribute=className?` class="${viewActions.escapeHTML(className)}"`:'';
  if(Number(role?.id)===viewActions.legacyRoleIdForAnimal('skunk')){
    return `<p${classAttribute}>赛前给一名玩家赋予本局反弹，可选自己。动物技能加减分反向，指定场内效果反转。给自己时无额外积分；给他人时，分享反转后积分变化的一半（可加可减），每次有效场内反转 +0.5 分。</p><p class="${className?viewActions.escapeHTML(className)+' ':''}skill-rule-reference">具体以<a class="skill-rules-link" href="/manual.html#reflection-rules" target="_blank" rel="noopener">角色图鉴 · 臭鼬反弹 · 逐动物规则表</a>为准。</p>`;
  }
  return `${String(role?.rules||role?.brief||'本局尚未选择身份。').split('\n').map(line=>`<p${classAttribute}>${viewActions.escapeHTML(line)}</p>`).join('')}${includeNote&&role?.note?`<small>${viewActions.escapeHTML(role.note)}</small>`:''}${role?.interactions?.length?`<p class="skill-rule-reference"><a class="animal-interaction-link" href="/manual.html#animal-interaction-${viewActions.escapeHTML(role.id)}" target="_blank" rel="noopener">${viewActions.escapeHTML(role.name)} · 动物交互补充说明 ↗</a></p>`:''}`;
}
// @tournament-end

// @tournament-source {"order":270,"kind":"declaration","name":"playerBattleTagCopyMarkup"}

export function playerBattleTagCopyMarkup(player){
  if(!player||!['lobby','draw','pregame'].includes(viewState.room?.phase))return '';
  if(player.testBot&&viewState.room.betaTest?.enabled===true&&player.betaIdentityRound!==viewState.room.roundNumber)return '';
  return `data-copy-player-id="${viewActions.escapeHTML(player.id)}" tabindex="0" title="点击卡片空白区域复制选手战网ID：${viewActions.escapeHTML(player.displayName||player.name)}"`;
}
// @tournament-end

// @tournament-source {"order":271,"kind":"declaration","name":"playerBattleTagHintMarkup"}

export function playerBattleTagHintMarkup(player){return viewActions.playerBattleTagCopyMarkup(player)?'<span class="player-battletag-hint" aria-hidden="true">点击卡片空白区域复制选手战网ID</span>':'';}
// @tournament-end

// @tournament-source {"order":272,"kind":"declaration","name":"copyPlayerBattleTag"}

export async function copyPlayerBattleTag(playerId){
  const player=viewActions.playerById(playerId);
  if(!player||!['lobby','draw','pregame'].includes(viewState.room?.phase))return;
  if(player.testBot&&viewState.room.betaTest?.enabled===true&&player.betaIdentityRound!==viewState.room.roundNumber)return;
  const displayName=player.displayName||player.name;
  if(!viewState.battleTagRules.isValid(displayName)){viewActions.toast('这位选手尚未填写完整战网 ID，请先补全。',true);return;}
  const name=displayName.trim();
  try{
    if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(name);
    else{
      const field=document.createElement('textarea'),active=document.activeElement;
      field.value=name;field.setAttribute('readonly','');field.style.cssText='position:fixed;left:-9999px;top:0;';document.body.append(field);
      try{field.select();if(!document.execCommand('copy'))throw new Error('copy unavailable');}finally{field.remove();active?.focus?.({preventScroll:true});}
    }
    viewActions.toast(`已复制 ${name}`);
  }catch{viewActions.toast('无法写入剪贴板，选手战网 ID：'+name,true);}
}
// @tournament-end

// @tournament-source {"order":273,"kind":"declaration","name":"lineupMarkup"}

export function lineupMarkup(){
  const playing=viewState.room.phase==='playing',postgame=viewState.room.phase==='postgame',drawing=viewState.room.phase==='draw'&&viewState.room.workflowVersion===2,nextRank=viewActions.nextEliminationRank(),canRecord=viewActions.canRecordElimination();
  const postParticipants=postgame?viewActions.postgamePreparationState().participants:[];
  const help=playing?`<p class="lineup-elimination-help">${canRecord?nextRank>1?`按出局顺序点击卡片，下一位登记第 ${nextRank} 名。`:'名次已齐，等待裁判确认完赛。':'名次由裁判或已入座选手登记，结果实时同步。'}第 2 名出局后自动登记胜者；再次点击已出局卡片，可撤回或调整顺序。悬停仍可翻面查看技能。</p>`:'';
  return `${help}<div class="playing-lineup">${[...viewState.room.players].filter(p=>p.name).sort((a,b)=>drawing?a.seat-b.seat:a.number-b.number).map((p,i)=>{
    const displayName=globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,p)||p.name;
    const original=viewActions.roleById(viewState.room.current.picks[p.id]);const state=viewActions.lineupSkillState(p.id,original);const effective=state.effective;
    const copied=effective&&effective.id!==original?.id;
    const binding=viewActions.lineupBindingMarkup(p.id);
    const rank=viewState.room.current.rankings.indexOf(p.id)+1,available=playing&&canRecord&&!rank&&nextRank>1,correctable=playing&&canRecord&&rank>1;
    const placed=playing&&rank>0;
    const liveState=playing?rank>1?'is-lineup-eliminated':'is-lineup-alive':'';
    const postState=postParticipants.find(person=>person.id===p.id),needsPost=postgame&&postState?.status==='waiting';
    const statusLabel=postgame&&postState?.required?postState.status==='waiting'?'等待局后申报 / 登记':postState.status==='pending'?'等待裁判确认':'局后已确认':state.label;
    const refreshing=drawing&&viewActions.animalRefreshRemaining(p)>0,rolling=drawing&&(refreshing||viewActions.drawCardRemaining(p)>0);
    const needsPre=viewState.room.phase==='pregame'&&['等待发动','待裁判确认'].includes(state.label),preCue=needsPre?viewActions.pregameCueClass(state.label):postgame?viewActions.postgameCueClass(postState?.status):'';
    const fixedState=playing?'':postgame?needsPost?'is-lineup-raised':'is-lineup-sunk':rolling||needsPre?'is-lineup-sunk':'is-lineup-raised';
    const recordLabel=correctable?'撤回 / 调整出局':`登记出局 · 第 ${nextRank} 名`;
    const flipped=!rolling&&(viewState.arenaPinnedFlips.has(`lineup-${p.id}`)||viewState.arenaHoveredFlips.has(`lineup-${p.id}`));
    return `<article class="lineup-card animal-platform ${flipped?'is-flipped':''} ${viewActions.myPlayer()?.id===p.id?'is-me':''} ${binding?'is-duck-bound':''} ${playing?'is-live-lineup':''} ${postgame?'is-postgame-lineup':''} ${rank===1?'is-lineup-winner':''} ${liveState} ${fixedState} ${drawing?rolling?'is-draw-rolling':'is-draw-revealed':''} ${needsPre?'needs-pregame-skill':''} ${needsPost?'needs-postgame-skill':''} ${preCue} ${available?'can-record-elimination':correctable?'can-correct-elimination':''} ${viewState.eliminationRecording===p.id?'is-recording-elimination':''}" ${rolling?`data-draw-player="${p.id}" ${refreshing?'data-draw-refresh="true"':''}`:''} ${available||correctable?`data-elimination-player="${p.id}"`:''} ${playing?`aria-busy="${viewState.eliminationRecording===p.id}"`:''} data-animal="${rolling?0:original?.id||0}" data-arena-flip="lineup-${p.id}" style="--i:${i}" ${viewActions.playerBattleTagCopyMarkup(p)} aria-label="${viewActions.escapeHTML(displayName)} · ${rolling?refreshing?'正在刷新':'正在抽签':(original?.name||'未选身份')+' · '+statusLabel}${playing||postgame?rank?' · 第 '+rank+' 名已登记':' · 未登记名次':''}">
      ${viewActions.playerBattleTagHintMarkup(p)}
      ${available||correctable?'<span class="elimination-card-cue" aria-hidden="true"></span>':''}
      ${preCue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}
      <header class="lineup-card-heading"><span class="number-chip" ${rolling&&!refreshing?'data-draw-number':''}>${rolling&&!refreshing?'—':p.number}</span><div class="lineup-player">${viewActions.playerNameMarkup(p,'strong','lineup')}</div></header>
      <div class="arena-card-stage" ${rolling?'':'data-flip-stage'}><div class="arena-card-turn">
        <div class="arena-card-face arena-card-front">${placed?`<div class="lineup-placement"><span class="lineup-placement-label">${rank===1?'本局名次':'出局名次'}</span><strong class="lineup-placement-number" aria-label="第 ${rank} 名">${String(rank).padStart(2,'0')}</strong><span class="lineup-placement-state">${rank===1?'本局胜者':'已出局'}</span><small class="lineup-placement-animal">${viewActions.escapeHTML(original?.name||'动物身份')}${copied?` · 复制 ${viewActions.escapeHTML(effective.name)}`:''}</small></div>`:rolling?'<span class="animal-face-label">你的新身份即将落位</span><div class="draw-role-window"><strong class="lineup-animal-name" data-draw-name>正在随机</strong><small class="lineup-animal-skill" data-draw-skill>随机抽取剩余动物</small></div><p class="draw-roulette-note">每一次停下，都是新的可能。</p>':`<span class="animal-face-label">本局身份</span><strong class="lineup-animal-name">${original?.name||'—'}</strong><small class="lineup-animal-skill">${effective?.skill||''}${copied?` · 复制 ${effective.name}`:''}</small><p class="lineup-animal-effect">${viewActions.escapeHTML(effective?.effect||'等待本局身份')}</p>`}</div>
        <div id="ability-${p.id}" class="arena-card-face arena-card-back" aria-hidden="true" inert>${rolling?'':`<div class="arena-card-scroll" tabindex="0"><strong>${effective?.name||'动物身份'} · ${effective?.skill||'技能'}</strong>${viewActions.skillDescriptionMarkup(effective)}<small class="arena-skill-detail">${viewActions.escapeHTML(state.detail)}</small></div>`}</div>
      </div></div>
      ${binding}
      ${playing||postgame?`<div class="lineup-elimination"><span class="lineup-result-state">${rank===1?'第 1 名 · 胜者':rank?`第 ${rank} 名 · 已出局`:'仍在场上'}</span>${available||correctable?`<button type="button" class="lineup-eliminate-button" data-action="${correctable?'edit-elimination':'record-elimination'}" data-player="${p.id}" data-submit aria-label="${viewActions.escapeHTML(displayName)}：${recordLabel}" ${viewState.busy||viewState.eliminationRecording?'disabled':''} ${viewState.busy?`data-busy-was-disabled="${viewState.eliminationRecording?'1':'0'}"`:''}>${viewState.eliminationRecording===p.id?'正在登记…':recordLabel}<span aria-hidden="true">${correctable?'↶':'↘'}</span></button>`:needsPost&&viewActions.myPlayer()?.id===p.id?`<button type="button" class="postgame-skill-button" data-action="${[viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster')].includes(effective?.id)?'view-postgame-combat':'open-skill'}">${[viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('rooster')].includes(effective?.id)?'登记局后结果':'发动局后技能'} ↗</button>`:''}</div>`:''}
      <footer class="lineup-card-footer"><span class="lineup-skill-status skill-state ${rolling?'drawing':postgame&&postState?.required?postState.status:state.status}">${drawing?rolling?refreshing?'刷新中…':'抽签中…':'身份已揭晓':statusLabel}</span>${rolling?'':`<button type="button" class="arena-flip-button" data-flip-control data-flip-label="${viewActions.escapeHTML(displayName)}的技能" aria-label="查看 ${viewActions.escapeHTML(displayName)}的技能" aria-expanded="false" aria-controls="ability-${p.id}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button>`}</footer>
    </article>`;
  }).join('')}</div>`;
}
// @tournament-end

// @tournament-source {"order":274,"kind":"declaration","name":"draftAnimalMarkup"}

export function draftAnimalMarkup(r,{chosen,unavailable,canAct,isBan,activeId,othersBans,ownerId}){
  const abilityId=`draft-ability-${viewState.room.roundNumber}-${r.id}`;
  const status=isBan?ownerId?`已由 ${viewActions.playerName(ownerId)} 禁用`:'可禁用':chosen?'本局身份':othersBans.includes(r.id)?'已禁用':ownerId?`已由 ${viewActions.playerName(ownerId)} 选择${unavailable?'':' · 可优先抢选'}`:r.effect;
  const claimed=!!ownerId||!isBan&&othersBans.includes(r.id);
  const banned=isBan&&claimed||!isBan&&othersBans.includes(r.id);
  const raised=isBan?!claimed:!!ownerId&&!banned;
  return `<div class="animal-choice animal-platform is-draft-static ${raised?'is-draft-raised':'is-draft-sunk'} ${banned?'is-draft-banned':''} ${!isBan&&canAct&&!unavailable?'is-draft-selectable':''}" data-animal="${r.id}" data-arena-flip="draft-${r.id}">
    ${ownerId?`<span class="draft-owner ${ownerId===activeId?'is-own':''}">${viewActions.escapeHTML(viewActions.playerName(ownerId))}${isBan?' · 禁用':' · 选择'}</span>`:''}
    <button type="button" class="animal-option ${chosen?'selected':''} ${unavailable?'unavailable':''}" data-role="${r.id}" data-draft="${isBan?'ban':'pick'}" data-player="${activeId||''}" aria-pressed="${chosen}" aria-label="${isBan?'禁用':'选择'} ${r.name}" ${!canAct||unavailable?'disabled':''}>
      <span class="arena-card-stage" ${!isBan?'data-flip-stage':''}><span class="arena-card-turn">
        <span class="arena-card-face arena-card-front"><span class="animal-index">${String(r.id).padStart(2,'0')}</span><strong>${r.name}</strong><small>${r.skill}</small><span class="draft-skill-intro">${viewActions.escapeHTML(r.effect)}</span><span class="draft-skill-timing">${r.when}</span></span>
        <span id="${abilityId}" class="arena-card-face arena-card-back" aria-hidden="true" inert><span class="arena-card-scroll"><strong>${r.name} · ${r.skill}</strong><span class="draft-skill-rules">${viewActions.escapeHTML(r.rules||r.brief)}</span>${r.note?`<small>${viewActions.escapeHTML(r.note)}</small>`:''}</span></span>
      </span></span><span class="animal-state">${viewActions.escapeHTML(status)}</span>
    </button>
    <button class="arena-flip-button draft-flip-button" type="button" data-flip-control data-flip-label="${r.name}的技能" aria-label="查看 ${r.name}的技能" aria-expanded="false" aria-controls="${abilityId}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button>
  </div>`;
}
// @tournament-end

// @tournament-source {"order":275,"kind":"declaration","name":"setArenaFlip"}

export function setArenaFlip(card,shown){
  if(card.dataset.drawPlayer)shown=false;
  card.classList.toggle('is-flipped',shown);
  for(const [selector,hidden] of [['.arena-card-front',shown],['.arena-card-back',!shown]]){
    const face=card.querySelector(selector);if(!face)continue;face.inert=hidden;face.setAttribute('aria-hidden',String(hidden));
  }
  const control=card.querySelector('[data-flip-control]');
  if(control){control.setAttribute('aria-expanded',String(shown));control.setAttribute('aria-label',`${shown?'收起':'查看'} ${control.dataset.flipLabel}`);if(shown)control.setAttribute('aria-describedby',control.getAttribute('aria-controls'));else control.removeAttribute('aria-describedby');control.querySelector('.flip-button-label').textContent=shown?'收起':'详情';}
}
// @tournament-end

// @tournament-source {"order":276,"kind":"declaration","name":"restoreArenaFlips"}

export function restoreArenaFlips(){viewState.app.querySelectorAll('[data-arena-flip]').forEach(card=>viewActions.setArenaFlip(card,viewState.arenaPinnedFlips.has(card.dataset.arenaFlip)||viewState.arenaHoveredFlips.has(card.dataset.arenaFlip)));}
// @tournament-end

// @tournament-source {"order":277,"kind":"declaration","name":"clearArenaHoverOutside"}

export function clearArenaHoverOutside(target){
  if(!viewState.arenaHoveredFlips.size)return;
  const stage=target?.closest?.('[data-flip-stage]'),hovered=stage?.closest('[data-arena-flip]');
  const key=hovered&&!hovered.querySelector('.inline-name-form')?hovered.dataset.arenaFlip:null;
  // Detached faces can send a late pointerout after a render. Check the next
  // real pointer position instead, without turning transient hover into a pin.
  const exited=new Set();
  for(const previous of viewState.arenaHoveredFlips)if(previous!==key){viewState.arenaHoveredFlips.delete(previous);exited.add(previous);}
  if(!exited.size)return;
  viewState.app.querySelectorAll('[data-arena-flip]').forEach(card=>{
    if(exited.has(card.dataset.arenaFlip))viewActions.setArenaFlip(card,viewState.arenaPinnedFlips.has(card.dataset.arenaFlip));
  });
}
// @tournament-end

// @tournament-source {"order":278,"kind":"declaration","name":"scrollLineupSkill"}

export function scrollLineupSkill(event){
  if(!['pregame','playing'].includes(viewState.room?.phase)||event.ctrlKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
  const stage=event.target.closest?.('[data-flip-stage]'),card=stage?.closest('.lineup-card.is-flipped');
  if(!card)return;
  const face=card.querySelector('.arena-card-back'),area=face?.querySelector('.arena-card-scroll');
  if(!area||face.inert||area.scrollHeight<=area.clientHeight+1)return;
  // Route wheels over the turning face (including its padding) to its text.
  // Native hit testing of overlapping 3D faces can otherwise scroll the page.
  const unit=event.deltaMode===1?parseFloat(getComputedStyle(area).lineHeight)||16:event.deltaMode===2?area.clientHeight:1;
  event.preventDefault();
  area.scrollTop=Math.max(0,Math.min(area.scrollHeight-area.clientHeight,area.scrollTop+event.deltaY*unit));
}
// @tournament-end
