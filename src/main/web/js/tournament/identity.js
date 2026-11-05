/* Tournament feature: identity. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":108,"kind":"declaration","name":"currentAccount"}

export const currentAccount = () => globalThis.ZooAccount?.account || null;
// @tournament-end

// @tournament-source {"order":109,"kind":"declaration","name":"tutorialVersion"}

export const tutorialVersion = mode => viewActions.currentAccount()?.tutorialVersions?.[mode] || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.[mode] || 1;
// @tournament-end

// @tournament-source {"order":110,"kind":"declaration","name":"tutorialVersionLabel"}

export const tutorialVersionLabel = mode => `V${viewActions.tutorialVersion(mode)}`;
// @tournament-end

// @tournament-source {"order":111,"kind":"declaration","name":"judgeCertificateExpired"}

export const judgeCertificateExpired = () => viewActions.currentAccount()?.judgeCertificate?.expired === true;
// @tournament-end

// @tournament-source {"order":112,"kind":"declaration","name":"hasJudgeCertification"}

export const hasJudgeCertification = () => viewActions.currentAccount()?.hasJudgeCertification === true || viewActions.currentAccount()?.judgeCertificate?.certified === true || viewActions.currentAccount()?.achievements?.some(item=>item.id==='judge_tutorial') === true;
// @tournament-end

// @tournament-source {"order":113,"kind":"declaration","name":"judgeIdentityAllowed"}

export const judgeIdentityAllowed = () => !viewActions.currentAccount() || viewActions.currentAccount().canJudge === true;
// @tournament-end

// @tournament-source {"order":114,"kind":"declaration","name":"demoRoomsAllowed"}

export const demoRoomsAllowed = () => {
  const account=viewActions.currentAccount();
  if(typeof account?.canUseDemoRooms==='boolean')return account.canUseDemoRooms;
  return !!account&&(['management','developer'].includes(account.inviteTier)||account.achievements?.some(item=>['management','developer'].includes(item.id))===true);
};
// @tournament-end

// @tournament-source {"order":115,"kind":"declaration","name":"judgeTutorialAllowed"}

export const judgeTutorialAllowed = () => {
  const account=viewActions.currentAccount(),certification=account?.judgeCertification;
  return account?.canJudge===true||viewActions.hasJudgeCertification()||Number(certification?.completedPlayerRounds)>=Math.max(3,Number(certification?.requiredPlayerRounds)||3);
};
// @tournament-end

// @tournament-source {"order":116,"kind":"declaration","name":"demoModeAllowed"}

export const demoModeAllowed = mode => mode==='player'||mode==='judge'&&viewActions.judgeTutorialAllowed()||['auto','test'].includes(mode)&&viewActions.demoRoomsAllowed();
// @tournament-end

// @tournament-source {"order":117,"kind":"declaration","name":"judgeTutorialNotice"}

export const judgeTutorialNotice = () => viewActions.judgeCertificateExpired()?`裁判证已过期：裁判教程已累计更新至少 3 个版本，请完成 ${viewActions.tutorialVersionLabel('judge')} 教程重新认证。`:viewActions.judgeTutorialAllowed()?'完成裁判教程后即可使用裁判身份。':'完成 3 局已确认结算的真实选手比赛后，才能进入裁判教程。';
// @tournament-end

// @tournament-source {"order":118,"kind":"declaration","name":"demoEntryMarkup"}

export function demoEntryMarkup({identity=false}={}){
  if(viewActions.demoRoomsAllowed())return `<div class="demo-entry"><button type="button" class="button outline${identity?' full':''}" data-action="create-demo">体验演示房间</button><p>选手教程 ${viewActions.tutorialVersionLabel('player')} · 裁判教程 ${viewActions.tutorialVersionLabel('judge')}<br>带模拟选手走一遍完整赛事。</p>${viewActions.judgeCertificateExpired()?`<p role="status">${viewActions.escapeHTML(viewActions.judgeTutorialNotice())}</p>`:''}</div>`;
  return `<div class="demo-entry"><a class="button outline${identity?' full':''}" href="/arena?demo=player">进入选手教程 ${viewActions.tutorialVersionLabel('player')}</a>${viewActions.judgeTutorialAllowed()?`<a class="button outline" href="/arena?demo=judge">${viewActions.judgeCertificateExpired()?'重新认证 · ':'进入'}裁判教程 ${viewActions.tutorialVersionLabel('judge')}</a>`:''}${viewActions.judgeCertificateExpired()?`<p role="status">${viewActions.escapeHTML(viewActions.judgeTutorialNotice())}</p>`:''}</div>`;
}
// @tournament-end

// @tournament-source {"order":119,"kind":"declaration","name":"refreshTutorialAccount"}

export async function refreshTutorialAccount(state){
  const account=viewActions.currentAccount();if(!account)return;
  const graduation=state?.demo?.graduation,id=graduation?.id;
  const reward=graduation?.refreshCoinReward;
  const rewardKey=reward?.entryId?`${account.name}:${reward.entryId}`:null;
  if(rewardKey&&viewActions.refreshTutorialAccount.rewardKey!==rewardKey){
    viewActions.updateRefreshCoinWallet({balance:reward.balance});
    viewActions.refreshTutorialAccount.rewardKey=rewardKey;
  }
  const tutorial=['player_tutorial','judge_tutorial'].includes(id);
  const confirmed=!state?.demo&&!account.canJudge?(state?.rounds||[]).filter(round=>round.confirmedAt):[];
  const settlementKey=state?.id&&confirmed.length?`${account.name}:${state.id}:${confirmed.map(round=>`${round.number}:${round.confirmedAt}`).join('|')}`:null;
  const refreshKey=tutorial?`${account.name}:tutorial:${id}:${graduation.version||graduation.tutorialVersion||''}:${graduation.completedAt||graduation.earnedAt||''}:${state.id||''}`:settlementKey;
  if(tutorial?viewActions.refreshTutorialAccount.tutorialKey===refreshKey:!settlementKey||viewActions.refreshTutorialAccount.settlementKey===settlementKey)return;
  if(viewActions.refreshTutorialAccount.pendingKey){
    if(viewActions.refreshTutorialAccount.pendingKey!==refreshKey)viewActions.refreshTutorialAccount.nextState=state;
    return;
  }
  viewActions.refreshTutorialAccount.pendingKey=refreshKey;
  try{
    const response=await fetch('/api/auth/me',{credentials:'same-origin'});
    if(!response.ok)return;
    const data=await response.json();
    if(data.account?.name===account.name&&viewActions.currentAccount()?.name===account.name){
      globalThis.ZooAccount={account:data.account};if(tutorial)viewActions.refreshTutorialAccount.tutorialKey=refreshKey;if(settlementKey)viewActions.refreshTutorialAccount.settlementKey=settlementKey;
      globalThis.ZooAccountNavigation?.refresh();if(!viewState.room?.demo)viewActions.render();
    }
  }catch{}finally{
    viewActions.refreshTutorialAccount.pendingKey=null;
    const next=viewActions.refreshTutorialAccount.nextState;viewActions.refreshTutorialAccount.nextState=null;
    if(next)void viewActions.refreshTutorialAccount(next);
  }
}
// @tournament-end

// @tournament-source {"order":128,"kind":"declaration","name":"readCookie"}

export function readCookie(name){const value=document.cookie.split('; ').find(p=>p.startsWith(name+'='));try{return value?decodeURIComponent(value.slice(name.length+1)):'';}catch{return '';}}
// @tournament-end

// @tournament-source {"order":129,"kind":"declaration","name":"readNameCookie"}

export function readNameCookie(){return viewActions.readCookie(viewState.cookieName);}
// @tournament-end

// @tournament-source {"order":130,"kind":"declaration","name":"saveNameCookie"}

export function saveNameCookie(name){document.cookie=`${viewState.cookieName}=${encodeURIComponent(name)}; Max-Age=31536000; Path=/; SameSite=Lax`;}
// @tournament-end

// @tournament-source {"order":132,"kind":"declaration","name":"identityNeedsBattleTag"}

export const identityNeedsBattleTag=()=>!!viewState.session&&!viewState.room?.demo&&(viewState.session.requiresBattleTag===true||!viewState.battleTagRules.isValid(viewState.session.name));
// @tournament-end

// @tournament-source {"order":133,"kind":"declaration","name":"normalizeIdentity"}

export function normalizeIdentity(identity){const name=String(identity?.name??'').trim(),role=identity?.role;return name&&[...name].length<=24&&!/[\p{Cc}\p{Cf}]/u.test(name)&&['player','judge'].includes(role)?{name,role}:null;}
// @tournament-end

// @tournament-source {"order":134,"kind":"declaration","name":"readTabIdentity"}

export function readTabIdentity(){try{const raw=sessionStorage.getItem(viewState.identityStorageKey),saved=raw?JSON.parse(raw):null,identity=viewActions.normalizeIdentity(saved);return identity?{...identity,...(typeof saved.token==='string'?{token:saved.token}:{})}:null;}catch{return null;}}
// @tournament-end

// @tournament-source {"order":135,"kind":"declaration","name":"saveIdentitySession"}

export function saveIdentitySession(identity){const normalized=viewActions.normalizeIdentity(identity);if(!normalized)return;try{sessionStorage.setItem(viewState.identityStorageKey,JSON.stringify({...normalized,...(identity.token?{token:identity.token}:{})}));}catch{}}
// @tournament-end

// @tournament-source {"order":136,"kind":"declaration","name":"rememberedIdentity"}

export function rememberedIdentity(){const tab=viewActions.readTabIdentity();if(tab)return tab;const identity=viewActions.normalizeIdentity({name:viewActions.readNameCookie(),role:viewActions.readCookie(viewState.roleCookieName)});return identity?{...identity,...(viewActions.readCookie('zoo_discussion_token')?{token:viewActions.readCookie('zoo_discussion_token')}:{})}:null;}
// @tournament-end

// @tournament-source {"order":137,"kind":"declaration","name":"saveIdentityCookies"}

export function saveIdentityCookies(identity){viewActions.saveNameCookie(identity.name);document.cookie=`${viewState.roleCookieName}=${encodeURIComponent(identity.role)}; Max-Age=31536000; Path=/; SameSite=Lax`;if(identity.token)document.cookie=`zoo_discussion_token=${encodeURIComponent(identity.token)}; Max-Age=31536000; Path=/; SameSite=Lax`;}
// @tournament-end

// @tournament-source {"order":138,"kind":"declaration","name":"saveIdentity"}

export function saveIdentity(identity){const normalized=viewActions.normalizeIdentity(identity);if(!normalized)return;viewActions.saveIdentitySession(identity);viewActions.saveIdentityCookies(identity);}
// @tournament-end

// @tournament-source {"order":139,"kind":"declaration","name":"requestBattleTagRepair"}

export function requestBattleTagRepair(){if(!viewState.session||viewState.room?.demo)return;viewState.selectedRoomId=viewState.room?.id||viewState.selectedRoomId;const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();viewActions.render();document.getElementById('display-name')?.focus({preventScroll:true});}
// @tournament-end

// @tournament-source {"order":140,"kind":"declaration","name":"toast"}

export function toast(message, error=false){const region=document.getElementById('toast-region');const item=document.createElement('div');item.className='toast'+(error?' toast-error':'');item.textContent=message;region.append(item);setTimeout(()=>{item.classList.add('leaving');setTimeout(()=>item.remove(),250);},4800);}
// @tournament-end
