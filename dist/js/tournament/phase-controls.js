/* Tournament feature: phase-controls. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":220,"kind":"declaration","name":"legacyStepperMarkup"}

export function legacyStepperMarkup(){const index=viewState.stages.indexOf(viewState.room.phase);return `<ol class="stepper" aria-label="赛事进度">${viewState.stages.map((stage,i)=>`<li class="${i===index?'current':i<index?'done':''}" ${i===index?'aria-current="step"':''}><span>${String(i+1).padStart(2,'0')}</span>${viewState.phaseLabels[stage]}</li>`).join('')}</ol>`;}
// @tournament-end

// @tournament-source {"order":395,"kind":"declaration","name":"stepperMarkup"}

export function stepperMarkup(){
  if(viewState.room.workflowVersion!==2)return viewActions.legacyStepperMarkup();
  const order=viewState.room.roundNumber===1?(viewActions.sequentialDraft()?['lobby','draw','pregame','playing','postgame','settlement','finished']:['lobby','ban','draw','pregame','playing','postgame','settlement','finished']):['ban','pick','pregame','playing','postgame','settlement','finished'];
  const index=order.indexOf(viewState.room.phase);
  return `<ol class="stepper" style="--step-count:${order.length}" aria-label="赛事进度">${order.map((stage,i)=>`<li class="${i===index?'current':i<index?'done':''}" ${i===index?'aria-current="step"':''}><span>${String(i+1).padStart(2,'0')}</span>${viewState.phaseLabels[stage]}</li>`).join('')}</ol>`;
}
// @tournament-end

// @tournament-source {"order":396,"kind":"declaration","name":"startBetaTestRoom"}

export async function startBetaTestRoom(){
  const viewer={playerId:viewActions.myPlayer()?.id,name:viewState.session?.name,isJudge:viewActions.isJudge()};
  if(viewState.busy||!globalThis.ZooFormalCompanion?.canStartBetaTestRoom(viewState.room,viewer))return;
  const roomId=viewState.room.id;viewActions.setBusy(true);
  try{
    const result=await viewActions.api(`/api/rooms/${encodeURIComponent(roomId)}/companion`,{type:'start_beta_test',revision:viewState.room.revision});
    if(viewState.room?.id===roomId){viewActions.acceptRoom(result.room,true);viewActions.toast('人机已补齐，请核对本局身份并准备');}
  }catch(error){
    viewActions.toast(error.message,true);
    if(error.status===409&&viewState.room?.id===roomId)try{const result=await viewActions.api(`/api/rooms/${encodeURIComponent(roomId)}`);if(viewState.room?.id===roomId)viewActions.acceptRoom(result.room,true);}catch{}
  }finally{viewActions.setBusy(false);}
}
// @tournament-end

// @tournament-source {"order":397,"kind":"declaration","name":"seatPhaseMarkup"}

export function seatPhaseMarkup(){
  const markup=viewActions.legacySeatPhaseMarkup();
  if(viewActions.sequentialDraft())return markup.replace('随机抽签 1–8 序号','确认入座，随机动物与序号');
  return viewState.room.workflowVersion===2?markup.replace('data-action="draw"','data-action="begin_ban"').replace('随机抽签 1–8 序号','确认入座，开始每人 BAN 1 位').replace('等待裁判抽签','等待裁判开始禁用'):markup;
}
// @tournament-end

// @tournament-source {"order":398,"kind":"declaration","name":"drawProgressMarkup"}

export function drawProgressMarkup({assigned,rolling,revealed,retention=null}){
  const beta=viewState.room.betaTest?.enabled===true&&!viewState.room.demo;
  const ready=assigned&&!rolling;
  if(ready&&retention){
    const {confirmed,open}=retention;
    return viewActions.stageProgressMarkup({label:!open?'等待身份揭晓':confirmed===8?(beta?'等待进入赛前准备':'等待裁判确认'):'等待选手准备就绪',count:open?confirmed:revealed,total:8,help:!open?(beta?'动物已落位，即将开放准备。':'动物已落位，即将开放刷新与准备。'):confirmed===8?(beta?'全员已就绪，即将进入赛前准备。':'全员已就绪，裁判确认后进入赛前准备。'):beta?'本局不使用刷新币，请核对动物后准备就绪。':'可以准备就绪，或使用 1 枚刷新币再抽一次。',state:open&&confirmed===8?'ready':'waiting',className:'draw-progress',ariaLabel:open?'准备就绪进度':'身份揭晓进度'});
  }
  return viewActions.stageProgressMarkup({label:ready?'等待裁判确认':assigned?'等待身份揭晓':'等待抽签',count:assigned?revealed:0,total:8,help:ready?'八人身份已揭晓，确认后进入赛前准备。':assigned?'动物正在随机落位，所有人的身份揭晓后继续。':'抽签准备中，完成后自动揭晓本局身份。',state:ready?'ready':'waiting',className:'draw-progress',ariaLabel:'身份揭晓进度'});
}
// @tournament-end

// @tournament-source {"order":399,"kind":"declaration","name":"drawPhaseMarkup"}

export function drawPhaseMarkup(){
  if(viewState.room.workflowVersion!==2)return viewActions.legacyDrawPhaseMarkup();
  const assigned=viewActions.drawAssigned(),rolling=viewActions.drawIsRolling(),ready=assigned&&!rolling,beta=viewState.room.betaTest?.enabled===true&&!viewState.room.demo;
  const revealed=viewState.room.players.filter(p=>viewActions.drawCardRemaining(p)<=0).length;
  const bans=Object.values(viewState.room.current.bans).flat().map(id=>viewActions.roleById(id)?.name).join(' · ');
  const drawIntro=viewActions.sequentialDraft()?'首局不禁用动物，从全部动物中随机分配身份与序号。':`先前禁用：${viewActions.escapeHTML(bans)}。`;
  if(viewActions.animalRefreshFlow()){
    const windowReady=ready&&viewActions.animalRefreshWindowReady(),confirmed=viewState.room.current.animalDrawConfirmed||{},waiting=viewState.room.players.filter(player=>!confirmed[player.id]);
    const offline=waiting.filter(player=>player.connected===false||['left','kicked'].includes(player.membership));
    const offlineControls=viewActions.isJudge()&&windowReady&&offline.length?`<div class="animal-refresh-offline"><span>离线选手 · 裁判代为准备</span>${offline.map(player=>`<button type="button" class="button outline small" data-action="confirm-draw-animal" data-player="${viewActions.escapeHTML(player.id)}" data-submit ${viewActions.animalRefreshRemaining(player)>0?'disabled':''}>${viewActions.escapeHTML(player.name)} · 就绪</button>`).join('')}</div>`:'';
    const confirmation=windowReady?`<div class="animal-draw-confirmation draw-ready-confirmation"><div class="animal-draw-status" role="status"><strong>已就绪 ${viewState.room.players.length-waiting.length} / 8</strong><span>${waiting.length?`等待 ${viewActions.escapeHTML(waiting.map(player=>globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,player)||player.name).join('、'))} 准备就绪`:(beta?'全员已就绪，即将进入赛前准备':'全员已就绪，等待裁判进入赛前准备')}</span></div>${!viewActions.isJudge()?viewActions.animalRetainMarkup():''}</div>`:'';
    const actions=viewActions.isJudge()?`<div class="phase-actions animal-ready-actions">${windowReady&&!Object.keys(confirmed).length&&!(viewState.room.current.animalRefreshes||[]).length?'<button class="button outline" data-action="draw" data-submit>重新抽签</button>':!assigned?'<button class="button outline" data-action="draw" data-submit>重试抽签</button>':''}<button class="button gold" data-action="advance" data-submit ${windowReady&&!waiting.length?'':'disabled'}>${windowReady?'确认身份，进入赛前准备':'正在抽签…'}</button></div>`:windowReady?'':'<div class="phase-actions animal-ready-actions"><p class="waiting-note">正在随机抽取你的本局身份。</p></div>';
    return `<section class="panel phase-panel draw-phase ${ready?'is-draw-complete':'is-drawing'}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW / ROUND 01</p><h2>${windowReady?(beta?'确认本局身份，准备就绪。':'留住身份，或再试一次。'):'让新的身份落位。'}</h2></div>${windowReady?viewActions.animalRefreshMarkup():''}</div>${viewActions.drawProgressMarkup({assigned,rolling,revealed,retention:{open:windowReady,confirmed:viewState.room.players.length-waiting.length}})}<p class="panel-description">${drawIntro}${beta?(windowReady?'请核对动物并准备就绪，全员准备后自动继续。':'动物正在依次揭晓，全部落位后可以准备就绪。'):windowReady?'准备就绪后，等待裁判进入赛前准备。':'动物正在依次揭晓，全部落位后可以刷新或准备。'}</p>${viewActions.lineupMarkup()}${confirmation}${offlineControls}${actions}</section>`;
  }
  return `<section class="panel phase-panel draw-phase ${ready?'is-draw-complete':'is-drawing'}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW / ROUND 01</p><h2>${ready?'本局身份已揭晓。':'让新的身份落位。'}</h2></div></div>${viewActions.drawProgressMarkup({assigned,rolling,revealed})}<p class="panel-description">${drawIntro}${ready?'本局序号与动物已确定。':'动物由快到慢落位，新的身份即将揭晓。'}</p>${viewActions.lineupMarkup()}<div class="phase-actions">${viewActions.isJudge()?`${ready?'<button class="button outline" data-action="draw" data-submit>重新抽签</button>':!assigned?'<button class="button outline" data-action="draw" data-submit>重试抽签</button>':''}<button class="button gold" data-action="advance" data-submit ${ready?'':'disabled'}>${ready?'确认身份，进入赛前准备':'正在抽签…'}</button>`:`<p class="waiting-note">${ready?'本局身份已揭晓，等待裁判确认进入赛前准备。':'正在随机抽取你的本局身份。'}</p>`}</div></section>`;
}
// @tournament-end

// @tournament-source {"order":400,"kind":"declaration","name":"draftPhaseMarkup"}

export function draftPhaseMarkup(){
  if(viewActions.sequentialDraft()&&viewState.room.phase==='ban')return viewActions.stageDraftPhaseMarkup();
  let markup=viewActions.legacyDraftPhaseMarkup();
  if(viewState.room.workflowVersion!==2)return markup;
  markup=markup.replace('随机分配，准备比赛','确认禁用，进入抽签').replaceAll('确认选角，准备比赛','确认选角，进入赛前准备');
  let index=0;
  markup=markup.replace(/<span class="number-chip">[^<]+<\/span>/g,()=>`<span class="number-chip">${viewState.room.roundNumber===1?++index:8-index++}</span>`);
  if(viewActions.sequentialDraft())markup=markup.replace('一起选择，低分优先。','其余五人，一起选择。').replace('所有人均可选择，低分可以抢选','前三位身份已锁定，其余五人可选择').replace('所有人同时选择。累计积分较低者可挤走较高分者的选择','第 6、7、8 名的身份已锁定。其余五人同时选择，累计积分较低者可挤走较高分者的选择');
  return markup;
}
// @tournament-end
