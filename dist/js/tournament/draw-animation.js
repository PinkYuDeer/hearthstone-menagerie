/* Tournament feature: draw-animation. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":141,"kind":"declaration","name":"showKoiRollAnimation"}

export function showKoiRollAnimation(request){
  const roll=request?.koiRoll, dice=Array.isArray(roll?.dice)?roll.dice.map(Number):[];
  if(dice.length!==2||!document.body)return;
  document.querySelector('.koi-roll-overlay')?.remove();
  const overlay=document.createElement('div');overlay.className='koi-roll-overlay';overlay.setAttribute('role','status');overlay.setAttribute('aria-live','polite');
  overlay.innerHTML=`<div class="koi-roll-card"><p class="eyebrow muted">SERVER ROLL · 好运来</p><h2>锦鲤掷骰</h2><p class="koi-roll-caption">赛后服务器公开投掷，所有玩家同步观看</p><div class="koi-roll-dice"><span class="koi-die" data-koi-die="0">?</span><span class="koi-die" data-koi-die="1">?</span></div><p class="koi-roll-result" data-koi-result>骰子滚动中…</p></div>`;
  document.body.append(overlay);
  const faces=[...overlay.querySelectorAll('[data-koi-die]')],result=overlay.querySelector('[data-koi-result]');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish=()=>{faces.forEach((face,index)=>{face.textContent=String(dice[index]);face.classList.add('is-final');});const [sign,magnitude]=dice;const delta=sign===6&&magnitude===6?6:(sign<=2?-1:1)*magnitude/2;result.textContent=sign===6&&magnitude===6?'双六彩蛋 · +6 分':`第一颗${sign<=2?'判定减分':'判定加分'}，第二颗${magnitude}取一半 · ${delta>0?'+':'−'}${Math.abs(delta)} 分`;overlay.classList.add('is-complete');setTimeout(()=>overlay.remove(),2200);};
  if(reduced){finish();return;}
  let tick=0;const timer=setInterval(()=>{tick++;faces.forEach((face,index)=>{const seed=String(roll.id||'koi').charCodeAt((tick+index)%String(roll.id||'koi').length)||tick;face.textContent=String((tick*(index+3)+seed)%6+1);face.classList.remove('is-final');});if(tick>=12){clearInterval(timer);finish();}},90);
}
// @tournament-end

// @tournament-source {"order":162,"kind":"declaration","name":"drawAssigned"}

export function drawAssigned(state=viewState.room){return state?.players.length===8&&state.players.every(p=>p.number&&state.current?.picks?.[p.id]);}
// @tournament-end

// @tournament-source {"order":163,"kind":"declaration","name":"drawResultKey"}

export function drawResultKey(state=viewState.room){return state?`${state.id}:${state.current?.drawStartedAt||''}:${state.players.map(p=>`${p.id}:${p.number}:${state.current?.picks?.[p.id]||''}`).sort().join('|')}`:'';}
// @tournament-end

// @tournament-source {"order":164,"kind":"declaration","name":"drawStartTime"}

export function drawStartTime(state=viewState.room){return Date.parse(state?.current?.drawStartedAt)||viewState.drawFallbackStarts.get(viewActions.drawResultKey(state))||0;}
// @tournament-end

// @tournament-source {"order":165,"kind":"declaration","name":"drawTimingPlan"}

export function drawTimingPlan(state=viewState.room){
  const key=viewActions.drawResultKey(state);if(viewState.drawPlan&&viewState.drawPlanKey===key)return viewState.drawPlan;
  let seed=2166136261;for(const char of key)seed=Math.imul(seed^char.charCodeAt(0),16777619)>>>0;
  const random=()=>{seed=(seed+0x6D2B79F5)>>>0;let value=seed;value=Math.imul(value^value>>>15,value|1);value^=value+Math.imul(value^value>>>7,value|61);return ((value^value>>>14)>>>0)/4294967296;};
  const order=state.players.map(player=>player.id).sort();
  for(let index=order.length-1;index>0;index--){const swap=Math.floor(random()*(index+1));[order[index],order[swap]]=[order[swap],order[index]];}
  const players={};let revealAfter=viewState.DRAW_DURATION+Math.floor(random()*180);
  for(const [index,id] of order.entries()){
    if(index){
      const progress=(index-1)/Math.max(1,order.length-2);
      revealAfter+=Math.round(viewState.DRAW_REVEAL_FIRST_GAP+(viewState.DRAW_REVEAL_LAST_GAP-viewState.DRAW_REVEAL_FIRST_GAP)*progress);
    }
    const salt=Math.floor(random()*1000),pace=.8+random()*.4,refreshes=[];
    let offset=25+Math.floor(random()*120);
    while(offset<revealAfter){
      refreshes.push(offset);
      const progress=offset/revealAfter;
      offset+=Math.round((35+random()*40+progress*progress*(400+random()*240))*pace);
    }
    players[id]={revealAfter,salt,refreshes};
  }
  viewState.drawPlanKey=key;viewState.drawPlan={players,order,duration:revealAfter};return viewState.drawPlan;
}
// @tournament-end

// @tournament-source {"order":166,"kind":"declaration","name":"drawRollFrame"}

export function drawRollFrame(player,state=viewState.room,clock=viewActions.animalRefreshClock(state)){
  const start=viewActions.drawStartTime(state),entry=viewActions.drawTimingPlan(state).players[player.id],elapsed=Math.max(0,clock-start);
  let step=0;while(step<entry.refreshes.length&&entry.refreshes[step]<=elapsed)step++;
  return {step,salt:entry.salt,progress:Math.min(1,elapsed/entry.revealAfter),nextAt:start+(entry.refreshes[step]??entry.revealAfter)};
}
// @tournament-end

// @tournament-source {"order":167,"kind":"declaration","name":"drawCardRemaining"}

export function drawCardRemaining(player,state=viewState.room){
  if(!viewActions.drawAssigned(state))return Infinity;
  const start=viewActions.drawStartTime(state);if(!start)return 0;
  const duration=viewActions.drawTimingPlan(state).players[player.id]?.revealAfter||viewState.DRAW_DURATION;
  return Math.max(0,Math.min(duration,start+duration-viewActions.animalRefreshClock(state)));
}
// @tournament-end

// @tournament-source {"order":168,"kind":"declaration","name":"drawIsRolling"}

export function drawIsRolling(){return !!viewState.room&&viewState.room.phase==='draw'&&viewState.room.workflowVersion===2&&viewState.room.players.some(p=>viewActions.drawCardRemaining(p)>0);}
// @tournament-end

// @tournament-source {"order":169,"kind":"declaration","name":"animalRefreshReceipt"}

export function animalRefreshReceipt(player,state=viewState.room){
  if(!player||state?.phase!=='draw'||state?.roundNumber!==1)return null;
  return [...(state.current?.animalRefreshes||[])].reverse().find(receipt=>receipt.playerId===player.id&&receipt.toRoleId===state.current.picks[player.id])||null;
}
// @tournament-end

// @tournament-source {"order":170,"kind":"declaration","name":"animalRefreshRemaining"}

export function animalRefreshRemaining(player,state=viewState.room,clock=viewActions.animalRefreshClock(state)){
  const start=Date.parse(viewActions.animalRefreshReceipt(player,state)?.createdAt);
  return Number.isFinite(start)?Math.max(0,Math.min(viewState.ANIMAL_REFRESH_DURATION,start+viewState.ANIMAL_REFRESH_DURATION-clock)):0;
}
// @tournament-end

// @tournament-source {"order":171,"kind":"declaration","name":"animalRefreshFrame"}

export function animalRefreshFrame(player,state=viewState.room,clock=viewActions.animalRefreshClock(state)){
  const receipt=viewActions.animalRefreshReceipt(player,state),start=Date.parse(receipt.createdAt),elapsed=Math.max(0,clock-start);
  // Public receipt fields give every viewer the same cadence, including reconnects.
  let salt=2166136261;for(const char of `${player.id}:${receipt.createdAt}:${receipt.fromRoleId}:${receipt.toRoleId}`)salt=Math.imul(salt^char.charCodeAt(0),16777619)>>>0;
  let step=0,offset=0;
  while(offset<=elapsed&&offset<viewState.ANIMAL_REFRESH_DURATION){step++;offset+=Math.round(55+(offset/viewState.ANIMAL_REFRESH_DURATION)**2*320+(salt+step*37)%47);}
  return {step,salt,progress:Math.min(1,elapsed/viewState.ANIMAL_REFRESH_DURATION),nextAt:start+Math.min(offset,viewState.ANIMAL_REFRESH_DURATION)};
}
// @tournament-end

// @tournament-source {"order":172,"kind":"declaration","name":"drawPresentationRemaining"}

export function drawPresentationRemaining(player,state=viewState.room){return Math.max(viewActions.drawCardRemaining(player,state),viewActions.animalRefreshRemaining(player,state));}
// @tournament-end

// @tournament-source {"order":173,"kind":"declaration","name":"setDrawText"}

export function setDrawText(node,value){
  // Keep the text node tracked by the retained demo renderer during roulette.
  if(node.firstChild?.nodeType===3)node.firstChild.nodeValue=String(value);
  else node.textContent=value;
}
// @tournament-end

// @tournament-source {"order":174,"kind":"declaration","name":"syncDrawPresentation"}

export function syncDrawPresentation(){
  clearTimeout(viewState.drawPresentationTimer);viewState.drawPresentationTimer=null;
  if(!viewState.room||viewState.room.phase!=='draw'||viewState.room.workflowVersion!==2)return;
  if(!viewActions.drawAssigned()){
    const key=`${viewState.room.id}:${viewState.room.roundNumber}`;
    if(viewActions.isJudge()&&!viewState.automaticDrawAttempts.has(key)){
      viewState.automaticDrawAttempts.add(key);
      // Compatibility for rooms already waiting on the older manual draw.
      void viewActions.act('draw');
    }
    return;
  }
  const key=viewActions.drawResultKey();
  const tick=()=>{
    if(!viewState.room||viewState.room.phase!=='draw'||viewActions.drawResultKey()!==key)return;
    const rolling=[...viewState.app.querySelectorAll('[data-draw-player]')];
    if(!rolling.length){const wait=(Date.parse(viewState.room.current.animalRefreshOpensAt)||0)-viewActions.animalRefreshClock();if(wait>0)viewState.drawPresentationTimer=setTimeout(()=>viewActions.render(),wait+10);return;}
    if(rolling.some(card=>viewActions.drawPresentationRemaining(viewActions.playerById(card.dataset.drawPlayer))<=0)){viewActions.render();return;}
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const banned=new Set(Object.values(viewState.room.current.bans).flat()),pool=viewActions.roomAnimalRoles().filter(role=>!banned.has(role.id));
    const clock=viewActions.animalRefreshClock(),nextRefreshes=[];
    if(!reduced)rolling.forEach(card=>{
      const player=viewActions.playerById(card.dataset.drawPlayer),frame=card.dataset.drawRefresh?viewActions.animalRefreshFrame(player,viewState.room,clock):viewActions.drawRollFrame(player,viewState.room,clock);
      nextRefreshes.push(frame.nextAt-clock);
      if(!frame.step||Number(card.dataset.drawStep)===frame.step)return;
      const animate=card.dataset.drawStep!==undefined;card.dataset.drawStep=String(frame.step);
      const candidate=pool[(frame.step*7+frame.salt)%pool.length];
      const name=card.querySelector('[data-draw-name]'),skill=card.querySelector('[data-draw-skill]'),number=card.querySelector('[data-draw-number]');
      viewActions.setDrawText(name,candidate.name);viewActions.setDrawText(skill,candidate.skill);if(number)viewActions.setDrawText(number,(frame.step*3+frame.salt)%8+1);
      if(animate){name.getAnimations().forEach(animation=>animation.cancel());name.animate([{opacity:.2,transform:'translateY(-12px)'},{opacity:1,transform:'translateY(0)'}],{duration:Math.min(180,55+frame.progress*160),easing:'ease-out'});}
    });
    const remaining=Math.min(...rolling.map(card=>viewActions.drawPresentationRemaining(viewActions.playerById(card.dataset.drawPlayer))));
    viewState.drawPresentationTimer=setTimeout(tick,Math.max(1,Math.min(remaining,...nextRefreshes)));
  };
  tick();
}
// @tournament-end
