/* Tournament feature: draw-refresh. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":142,"kind":"declaration","name":"refreshCoinAccountKey"}

export function refreshCoinAccountKey(){const account=viewActions.currentAccount();return account?String(account.id||account.name||''):'';}
// @tournament-end

// @tournament-source {"order":143,"kind":"declaration","name":"updateRefreshCoinWallet"}

export function updateRefreshCoinWallet(wallet){
  if(!wallet||!Number.isSafeInteger(wallet.balance)||wallet.balance<0)return;
  // A mutation receipt supersedes every wallet read started before it.
  viewState.refreshCoinWalletPending=null;
  viewState.refreshCoinWallet={...wallet};viewState.refreshCoinWalletKey=viewActions.refreshCoinAccountKey();viewState.refreshCoinWalletLoadedAt=Date.now();
}
// @tournament-end

// @tournament-source {"order":144,"kind":"declaration","name":"loadRefreshCoinWallet"}

export async function loadRefreshCoinWallet({force=false,quiet=true}={}){
  const key=viewActions.refreshCoinAccountKey();if(viewState.serverInfo.refreshCoinsEnabled!==true||!key||viewState.room?.demo||viewState.room?.betaTest?.enabled===true)return null;
  const roomId=viewState.room?.id;
  if(viewState.refreshCoinWalletKey!==key){viewState.refreshCoinWallet=null;viewState.refreshCoinWalletLoadedAt=0;viewState.refreshCoinWalletKey=key;viewState.refreshCoinWalletPending=null;}
  if(!force&&viewState.refreshCoinWallet&&Date.now()-viewState.refreshCoinWalletLoadedAt<30000)return viewState.refreshCoinWallet;
  if(!force&&viewState.refreshCoinWalletPending?.key===key&&viewState.refreshCoinWalletPending.roomId===roomId)return viewState.refreshCoinWalletPending.promise;
  // Identity also prevents an older read's finally handler clearing its replacement.
  const request={key,roomId,promise:null};viewState.refreshCoinWalletPending=request;
  const current=()=>viewState.refreshCoinWalletPending===request&&viewActions.refreshCoinAccountKey()===key&&viewState.room?.id===roomId;
  request.promise=(async()=>{try{const data=await viewActions.api('/api/account/refresh-coins');if(!current())return null;viewActions.updateRefreshCoinWallet(data.wallet);if(viewState.room?.phase==='draw')viewActions.render();return viewState.refreshCoinWallet;}catch(error){if(current()&&!quiet)viewActions.toast(error.message,true);return null;}finally{if(viewState.refreshCoinWalletPending===request)viewState.refreshCoinWalletPending=null;}})();
  return request.promise;
}
// @tournament-end

// @tournament-source {"order":145,"kind":"declaration","name":"simulatedRefreshCoins"}

export function simulatedRefreshCoins(){return viewState.room?.demo?.refreshCoins?.simulated===true?viewState.room.demo.refreshCoins:null;}
// @tournament-end

// @tournament-source {"order":146,"kind":"declaration","name":"animalRefreshClock"}

export function animalRefreshClock(state=viewState.room){const simulation=state?.demo?.refreshCoins;return Date.now()+(simulation?.simulated===true?Number(simulation.clockOffsetMs)||0:0);}
// @tournament-end

// @tournament-source {"order":147,"kind":"declaration","name":"animalRefreshWallet"}

export function animalRefreshWallet(){return viewActions.simulatedRefreshCoins()||(viewState.refreshCoinWalletKey===viewActions.refreshCoinAccountKey()?viewState.refreshCoinWallet:null);}
// @tournament-end

// @tournament-source {"order":148,"kind":"declaration","name":"animalRefreshFlow"}

export function animalRefreshFlow(){return !!viewState.room&&(viewState.room.demo?!!viewActions.simulatedRefreshCoins():viewState.room.betaTest?.enabled===true||viewState.serverInfo.refreshCoinsEnabled===true)&&viewState.room.workflowVersion===2&&viewState.room.roundNumber===1&&viewState.room.phase==='draw';}
// @tournament-end

// @tournament-source {"order":149,"kind":"declaration","name":"animalRefreshWindowReady"}

export function animalRefreshWindowReady(){const opensAt=Date.parse(viewState.room?.current?.animalRefreshOpensAt)||0;return !viewActions.drawIsRolling()&&viewActions.animalRefreshClock()>=opensAt;}
// @tournament-end

// @tournament-source {"order":150,"kind":"declaration","name":"animalRefreshState"}

export function animalRefreshState(){
  const player=viewActions.myPlayer();
  if(!viewActions.animalRefreshFlow()||!player)return null;
  return viewState.room.animalRefresh||{available:false,reason:'正在同步刷新资格',remaining:2,confirmed:!!viewState.room.current.animalDrawConfirmed?.[player.id],expectedRoleId:viewState.room.current.picks[player.id]};
}
// @tournament-end

// @tournament-source {"order":151,"kind":"declaration","name":"animalRefreshCoinIcon"}

export function animalRefreshCoinIcon(size='xs'){return globalThis.ZooRefreshCoin?.markup({size})||'';}
// @tournament-end

// @tournament-source {"order":152,"kind":"declaration","name":"animalRefreshMarkup"}

export function animalRefreshMarkup(){
  if(viewState.room?.betaTest?.enabled===true&&!viewState.room.demo)return '';
  const state=viewActions.animalRefreshState();if(!state||!viewActions.animalRefreshWindowReady())return '';
  const wallet=viewActions.animalRefreshWallet(),simulated=!!viewActions.simulatedRefreshCoins();
  const refreshing=viewActions.animalRefreshRemaining(viewActions.myPlayer())>0;
  const practiceComplete=simulated&&viewState.room.demo.mode==='player'&&(viewState.room.current.animalRefreshes||[]).some(receipt=>receipt.playerId===viewActions.myPlayer()?.id);
  const refreshHelp=practiceComplete?'本次教程仅模拟一次刷新，请前往手动准备教学。':`消耗一枚刷新币重抽动物，每局最多2次${simulated?'；本次模拟不扣除账户刷新币。':''}`;
  const insufficient=wallet&&wallet.balance<1,unavailable=viewState.animalRefreshSubmitting||refreshing||practiceComplete||!state.available||insufficient||!simulated&&!viewActions.currentAccount(),disabled=viewState.busy||unavailable;
  const ownedTag=simulated?'span':'a',ownedLink=simulated?'tabindex="0"':'href="/refresh-coins#coin-ledger-title"';
  return `<div class="animal-refresh-control ${state.confirmed?'is-confirmed':''}"><div class="animal-refresh-action" tabindex="0" aria-describedby="animal-refresh-help">${state.confirmed?'<span class="animal-refresh-retained">已就绪 ✓</span>':`<button class="button outline small animal-refresh-button refresh-coin-trigger" type="button" data-action="open-animal-refresh" data-submit ${viewState.busy?`data-busy-was-disabled="${unavailable?'1':'0'}"`:''} ${disabled?'disabled':''} aria-label="刷新动物，消耗 1 枚刷新币" aria-describedby="animal-refresh-help">${viewActions.animalRefreshCoinIcon('sm')}${refreshing?'刷新中':'刷新动物'}</button>`}<span class="animal-refresh-help" id="animal-refresh-help" role="tooltip">${viewActions.escapeHTML(refreshHelp)}</span></div><span class="animal-refresh-meta"><${ownedTag} class="animal-refresh-owned" ${ownedLink} aria-describedby="animal-refresh-sources">拥有 ${wallet?wallet.balance:'—'} ${simulated?'模拟币':'币'}<span class="animal-refresh-help animal-refresh-sources" id="animal-refresh-sources" role="tooltip">${simulated?'仅供本次模拟使用，不扣除账户刷新币。<br>首次完成选手教程赠送 5 枚刷新币。<br>正式账户破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。':'获取途径：议事厅每日签到领取 1 枚；<br>参与活动获得更多刷新币奖励。<br>破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。'}</span></${ownedTag}><span>本局 ${state.remaining}/2 次</span></span></div>`;
}
// @tournament-end

// @tournament-source {"order":153,"kind":"declaration","name":"animalRetainMarkup"}

export function animalRetainMarkup(){
  const state=viewActions.animalRefreshState();if(!state||!viewActions.animalRefreshWindowReady())return '';
  if(state.confirmed&&viewState.room.current.animalDrawConfirmed?.[viewActions.myPlayer()?.id]?.confirmedBy==='automatic')return '<span class="skill-state approved animal-ready-state">准备就绪 ✓</span>';
  const unavailable=viewState.animalRefreshSubmitting||viewActions.animalRefreshRemaining(viewActions.myPlayer())>0;
  return `<button class="button ${state.confirmed?'outline animal-ready-cancel':'gold animal-ready-button'}" type="button" data-action="confirm-draw-animal" data-ready="${!state.confirmed}" data-submit ${viewState.busy?`data-busy-was-disabled="${unavailable?'1':'0'}"`:''} ${viewState.busy||unavailable?'disabled':''}>${state.confirmed?'取消准备':'准备就绪 <span aria-hidden="true">✓</span>'}</button>`;
}
// @tournament-end

// @tournament-source {"order":154,"kind":"declaration","name":"openAnimalRefreshDialog"}

export async function openAnimalRefreshDialog(){
  if(viewState.room?.betaTest?.enabled===true&&!viewState.room.demo)return;
  if(viewState.busy||viewState.animalRefreshSubmitting||!viewActions.animalRefreshState()||!viewActions.animalRefreshWindowReady())return;
  const roomId=viewState.room.id,playerId=viewActions.myPlayer().id;
  viewActions.setBusy(true);
  try{
    const simulated=!!viewActions.simulatedRefreshCoins();
    const actualWallet=simulated?null:await viewActions.loadRefreshCoinWallet({force:true,quiet:false});
    const snapshot=(await viewActions.api(`/api/rooms/${encodeURIComponent(roomId)}`)).room;
    if(viewState.room?.id!==roomId||viewActions.myPlayer()?.id!==playerId)return;
    viewActions.acceptRoom(snapshot,true);
    const wallet=simulated?viewActions.simulatedRefreshCoins():actualWallet;
    if(simulated!==!!viewActions.simulatedRefreshCoins())return;
    const state=viewActions.animalRefreshState();if(!state?.available||viewActions.animalRefreshRemaining(viewActions.myPlayer())>0){viewActions.toast(state?.reason||'请等待席位上的动物揭晓',true);return;}
    if(!wallet){viewActions.toast('暂未取得刷新币余额，请稍后重试',true);return;}
    if(wallet.balance<1){viewActions.toast('刷新币不足，可通过日常活动获得',true);return;}
    const protection=wallet.bankruptcyProtection,protectionApplies=!simulated&&wallet.balance===1&&protection?.usedToday===false&&protection.weeklyUsed<protection.weeklyLimit;
    const balanceAfter=wallet.balance-1+(protectionApplies?protection.amount:0);
    const role=viewActions.roleById(state.expectedRoleId),dialog=document.getElementById('skill-dialog');
    const operationId=globalThis.crypto.randomUUID();
    dialog.innerHTML=`<form id="animal-refresh-form" data-room="${viewActions.escapeHTML(roomId)}" data-player="${viewActions.escapeHTML(playerId)}" data-role="${state.expectedRoleId}" data-operation="${operationId}"><div class="dialog-heading"><div><p class="eyebrow muted">A NEW POSSIBILITY</p><h2 id="skill-dialog-title">给本局换一个可能。</h2></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="取消刷新动物">×</button></div><div class="dialog-body animal-refresh-dialog"><div class="animal-refresh-preview"><span class="animal-refresh-current">${viewActions.escapeHTML(role?.name||'当前动物')}</span><span class="animal-refresh-orbit" aria-hidden="true">${viewActions.animalRefreshCoinIcon('lg')}</span><span class="animal-refresh-unknown">?</span></div><p>${simulated?'本次模拟使用 <strong>1 枚模拟币</strong>，不扣除账户刷新币。':'消耗 <strong>1 枚刷新币</strong>，随机获得一个不同的可用动物。'}</p><p class="field-help">刷新结果即时生效，不能选择或撤销。本局剩余 ${state.remaining} 次，每局最多两次刷新机会。手动就绪后可取消准备，再继续刷新。</p><div class="animal-refresh-balance"><span>${viewActions.animalRefreshCoinIcon('sm')}${simulated?'拥有模拟币':'拥有刷新币'}</span><strong>${wallet.balance}<span aria-hidden="true"> → </span>${balanceAfter}</strong></div>${protectionApplies?'<p class="field-help">破产保护将自动补给 1 枚（每天最多 1 枚，每周最多 5 枚）。</p>':''}</div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">暂不刷新</button><button class="button gold animal-refresh-confirm" data-submit type="submit">${viewActions.animalRefreshCoinIcon('sm')}${simulated?'免费模拟刷新':'使用 1 币，随机刷新'}</button></div></form>`;
    dialog.showModal();
  }catch(error){viewActions.toast(error.message,true);}finally{viewActions.setBusy(false);}
}
// @tournament-end

// @tournament-source {"order":155,"kind":"declaration","name":"submitAnimalRefresh"}

export async function submitAnimalRefresh(form){
  if(viewState.room?.betaTest?.enabled===true&&!viewState.room.demo)return;
  if(viewState.busy||viewState.animalRefreshSubmitting||viewState.room?.id!==form.dataset.room||viewActions.myPlayer()?.id!==form.dataset.player)return;
  const operationId=form.dataset.operation,previous=(viewState.room.current.animalRefreshes||[]).find(item=>item.operationId===operationId);
  if(previous){document.getElementById('skill-dialog').close();void viewActions.loadRefreshCoinWallet({force:true});return;}
  const state=viewActions.animalRefreshState();
  if(!state?.available||viewActions.animalRefreshRemaining(viewActions.myPlayer())>0||state.expectedRoleId!==Number(form.dataset.role)){viewActions.toast(state?.reason||'当前动物已变化，请重新确认刷新',true);document.getElementById('skill-dialog').close();return;}
  const roomId=viewState.room.id;viewState.animalRefreshSubmitting=true;form.classList.add('is-refreshing');
  document.getElementById('skill-dialog').close();
  viewState.app.querySelector(`[data-arena-flip="lineup-${form.dataset.player}"]`)?.scrollIntoView({block:'nearest',behavior:'instant'});
  try{
    const result=await viewActions.act('refresh_animal',{operationId,expectedRoleId:Number(form.dataset.role)});
    if(result&&viewState.room?.id===roomId&&viewActions.myPlayer()?.id===form.dataset.player)void viewActions.loadRefreshCoinWallet({force:true});
  }finally{viewState.animalRefreshSubmitting=false;form.classList.remove('is-refreshing');if(viewState.room?.id===roomId)viewActions.render();}
}
// @tournament-end

// @tournament-source {"order":156,"kind":"declaration","name":"confirmDrawAnimal"}

export async function confirmDrawAnimal(playerId=viewActions.myPlayer()?.id,ready=true){
  if(viewState.busy||viewState.animalRefreshSubmitting||!viewActions.animalRefreshFlow()||!viewActions.animalRefreshWindowReady()||!playerId||viewActions.animalRefreshRemaining(viewActions.playerById(playerId))>0)return;
  const expectedRoleId=viewState.room.current.picks[playerId];
  if(await viewActions.act('confirm_draw_animal',{playerId,expectedRoleId,...(ready?{}:{ready:false})},ready?'已准备就绪，等待全员就绪':viewState.room.betaTest?.enabled?'已取消准备':'已取消准备，可以继续刷新动物'))document.getElementById('skill-dialog').close();
}
// @tournament-end
