/* Tournament feature: lobby. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":214,"kind":"declaration","name":"initializeIdentity"}

export async function initializeIdentity(){
  const readyAccount=globalThis.ZooAccountReady?await globalThis.ZooAccountReady:null;
  const account=viewActions.currentAccount()||readyAccount;
  const demoParam=new URLSearchParams(location.search).get('demo');
  const directDemoMode=['player','judge','auto','test'].includes(demoParam)?demoParam:null;
  if(demoParam){await viewActions.enterDemoRoom(directDemoMode?null:demoParam,directDemoMode);return;}
  let remembered=viewActions.rememberedIdentity();
  if(account&&remembered?.name!==account.name){remembered={name:account.name,role:'player'};viewActions.saveIdentity(remembered);try{sessionStorage.removeItem(viewState.identityStorageKey);}catch{}}
  if(account&&remembered?.role==='judge'&&!viewActions.judgeIdentityAllowed()){
    viewState.identityNotice=viewActions.judgeTutorialNotice();
    remembered={name:account.name,role:'player'};viewActions.saveIdentity(remembered);viewState.session=null;viewActions.render();return;
  }
  if(new URLSearchParams(location.search).get('identity')==='choose'||!remembered){viewActions.render();return;}
  if(!remembered.token&&!viewState.battleTagRules.isValid(remembered.name)){viewActions.render();return;}
  const generation=++viewState.identityGeneration,controller=new AbortController();
  viewState.sessionRestorePending=true;viewActions.render();const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    let restored=null;
    if(remembered.token){
      viewState.session=remembered;
      try{const current=await viewActions.api('/api/session',null,controller.signal);if(current.role===remembered.role&&(String(current.name||'').trim().normalize('NFC')===remembered.name.normalize('NFC')||!viewState.battleTagRules.isValid(remembered.name)))restored={...current,token:remembered.token};}catch(error){if(error.name==='AbortError')throw error;}
      if(!restored)viewState.session=null;
    }
    if(generation!==viewState.identityGeneration)return;
    if(!restored){if(!viewState.battleTagRules.isValid(remembered.name)){viewState.sessionRestorePending=false;viewActions.render();return;}restored=await viewActions.api('/api/session',account?{role:remembered.role}:{name:remembered.name,role:remembered.role},controller.signal);}
    if(generation!==viewState.identityGeneration)return;
    viewState.session=restored;viewActions.saveIdentity(viewState.session);
    if(viewActions.identityNeedsBattleTag()){viewState.sessionRestorePending=false;viewActions.requestBattleTagRepair();return;}
    await viewActions.refreshRooms();
    if(generation!==viewState.identityGeneration)return;
    viewState.sessionRestorePending=false;
    if(viewState.selectedRoomId)await viewActions.enterRoom(viewState.selectedRoomId);else viewActions.render();
  }catch(error){
    if(generation!==viewState.identityGeneration)return;
    viewState.session=null;viewState.sessionRestorePending=false;viewActions.render();viewActions.toast(error.name==='AbortError'?'暂时无法沿用身份，请重新选择后进入。':error.message,true);
  }finally{clearTimeout(timeout);}
}
// @tournament-end

// @tournament-source {"order":215,"kind":"declaration","name":"identityMarkup"}

export function identityMarkup(){
  const account=viewActions.currentAccount(),repair=!account&&viewActions.identityNeedsBattleTag(),remembered=repair?viewState.session:viewActions.rememberedIdentity();
  const judgeAllowed=viewActions.judgeIdentityAllowed(),selectedRole=remembered?.role==='judge'&&judgeAllowed?'judge':'player';
  const judgeMarkup=judgeAllowed?`<label class="identity-option"><input type="radio" name="role" value="judge" required${selectedRole==='judge'?' checked':''}><span><strong>裁判</strong><small>创建赛事、确认执行与结算</small></span><i aria-hidden="true"></i></label>`:viewActions.judgeTutorialAllowed()?`<a class="identity-option identity-option-locked" href="/arena?demo=judge" title="${viewActions.judgeCertificateExpired()?'重新认证':'开始裁判教程'} ${viewActions.tutorialVersionLabel('judge')}" aria-label="裁判，${viewActions.judgeCertificateExpired()?'裁判证过期，重新认证':'开始裁判教程'} ${viewActions.tutorialVersionLabel('judge')}"><span class="identity-role-indicator" aria-hidden="true"></span><span><strong>裁判</strong><small>${viewActions.judgeCertificateExpired()?`裁判证已过期 · 完成 ${viewActions.tutorialVersionLabel('judge')} 教程重新认证`:`完成 3 局选手比赛及裁判教程后解锁 · ${viewActions.tutorialVersionLabel('judge')}`}</small></span><i aria-hidden="true"></i></a>`:'<div class="identity-option identity-option-locked" aria-disabled="true"><span class="identity-role-indicator" aria-hidden="true"></span><span><strong>裁判</strong><small>完成 3 局选手比赛及裁判教程后解锁</small></span><i aria-hidden="true"></i></div>';
  const accountMarkup=account?`<p class="field-label">当前账户</p><p class="identity-account-name"><strong>${viewActions.escapeHTML(account.name)}</strong></p><p class="field-help">这里只切换参赛身份。<a href="/auth?switch=1&returnTo=${encodeURIComponent(location.pathname+location.search+location.hash)}">切换账户</a></p>`:`<label class="field-label" for="display-name">你的战网 ID</label><input id="display-name" name="name" autocomplete="nickname" maxlength="24" pattern="${viewActions.escapeHTML(viewState.battleTagRules.pattern)}" title="${viewActions.escapeHTML(viewState.battleTagRules.error)}" aria-describedby="battletag-help" required value="${viewActions.escapeHTML(remembered?.name||'')}" placeholder="例如：小鹿#5210"><p class="field-help" id="battletag-help">完整 ID 为 名字#数字，选手与裁判都需要填写。</p>`;
  return `<section class="entry-screen"><div class="entry-copy"><p class="eyebrow">ZOO BATTLEGROUNDS / LIVE ARENA</p><h1>每一局，<br>都是新的<span>身份。</span></h1><p class="entry-description">八人同场，自由博弈。<br>从选角到结算，在这里一起完成。</p><img class="entry-art" src="assets/illustrations/zoo-illustration.webp" alt="动物园竞技台上的动物群像" width="1536" height="1024"></div><div class="entry-card"><p class="eyebrow muted">WELCOME TO THE ZOO</p><h2>${repair?'补全战网 ID。':account?'登记本次身份。':'先认识一下。'}</h2><p class="form-intro">${repair?'请输入完整战网 ID，席位和参赛记录会继续保留。':account?'选择选手或裁判，返回当前赛事。':'战网 ID 与身份都会记住，下次直接进入。'}</p>${viewState.identityNotice?`<p class="field-help" role="status">${viewActions.escapeHTML(viewState.identityNotice)}</p>`:''}<form id="identity-form">${accountMarkup}<fieldset class="identity-options" ${repair?'disabled':''}><legend>本次以什么身份进入？</legend><label class="identity-option"><input type="radio" name="role" value="player" required${selectedRole==='player'?' checked':''}><span><strong>选手</strong><small>入座、选角、发起技能</small></span><i aria-hidden="true"></i></label>${judgeMarkup}</fieldset>${repair?`<input type="hidden" name="role" value="${viewState.session.role}">`:''}<button class="button gold full" data-submit type="submit">登记身份</button></form>${viewActions.demoEntryMarkup({identity:true})}<p class="privacy-note">${account?'账户保持不变，身份可随时切换。':'当前标签页优先恢复名字与身份；首次打开时使用浏览器记忆。'}</p></div></section>`;
}
// @tournament-end

// @tournament-source {"order":216,"kind":"declaration","name":"roomListMarkup"}

export function roomListMarkup(){
  const historical=viewState.hallView==='history';
  const visibleRooms=viewState.roomList.filter(item=>(item.phase==='finished')===historical);
  if(historical){
    const pages=Math.max(1,Math.ceil(visibleRooms.length/viewState.historyPageSize));
    viewState.historyPage=Math.min(Math.max(1,viewState.historyPage),pages);
    if(visibleRooms.length){
      const start=(viewState.historyPage-1)*viewState.historyPageSize;
      const cards=visibleRooms.slice(start,start+viewState.historyPageSize).map(r=>{
        const winners=Array.isArray(r.winners)?r.winners:[];
        const winnerMarkup=winners.length?winners.map(w=>`<span class="history-winner-row"><span class="history-winner-name">${viewActions.escapeHTML(w.name)}</span><strong class="history-winner-score">${viewActions.escapeHTML(viewActions.formatStandingScore(w.score))}<small> 分</small></strong></span>`).join(''):'<span class="history-winner-pending">获胜者待同步</span>';
        return `<button class="room-list-item historical-room-item" data-room="${viewActions.escapeHTML(r.id)}"><div class="history-card-heading"><span class="room-number">${viewActions.escapeHTML(r.joinCode||r.id.slice(0,8).toUpperCase())}</span><h3>${viewActions.escapeHTML(r.title)}</h3><p>已完赛 · ${r.roundNumber||r.plannedRounds} 局已结算</p></div><div class="history-card-winners"><span class="history-winner-label">${winners.length>1?'并列获胜':'最终获胜者'}</span>${winnerMarkup}</div><div class="history-card-footer"><span class="tag history-complete-tag">完整履历</span><span class="text-link">查看履历 →</span></div></button>`;
      }).join('');
      return `<div class="history-room-grid">${cards}</div><nav class="history-pagination" aria-label="历史对局分页"><span class="history-page-summary" role="status">共 ${visibleRooms.length} 场 · ${start+1}–${Math.min(start+viewState.historyPageSize,visibleRooms.length)} 场</span><div class="history-page-controls"><button type="button" class="button outline small" data-action="history-page" data-page="${viewState.historyPage-1}"${viewState.historyPage===1?' disabled':''} aria-label="上一页历史对局">上一页</button><span class="history-page-number">${viewState.historyPage} / ${pages}</span><button type="button" class="button outline small" data-action="history-page" data-page="${viewState.historyPage+1}"${viewState.historyPage===pages?' disabled':''} aria-label="下一页历史对局">下一页</button></div></nav>`;
    }
  }
  if(!visibleRooms.length)return `<div class="empty-state"><span class="empty-symbol">${historical?'∑':'08'}</span><h3>${historical?'好局的故事，留在这里。':'等一个房间，等一场好局。'}</h3><p>${historical?'赛事完赛后自动收录，可回看历局动物与每一项计分。':viewState.session?.role==='judge'?'创建赛事后，八名选手即可加入。':'等待裁判创建赛事，或输入房间号加入。'}</p></div>`;
  return visibleRooms.map(r=>`<button class="room-list-item ${historical?'historical-room-item':''}" data-room="${viewActions.escapeHTML(r.id)}"><div><span class="room-number">${viewActions.escapeHTML(r.joinCode||r.id.slice(0,8).toUpperCase())}</span><h3>${viewActions.escapeHTML(r.title)}</h3><p>${historical?'已完赛 · '+(r.roundNumber||r.plannedRounds)+' 局已结算':(viewState.phaseLabels[r.phase]||r.phase)+' · 第 '+(r.roundNumber||1)+' 局 / '+r.plannedRounds+' 局'}</p></div>${historical?'<span class="tag history-complete-tag">完整履历</span>':`<span class="room-occupancy"><strong>${r.occupied}</strong> / 8 入座</span>`}<span class="text-link">${historical?'查看履历':'进入房间'}</span></button>`).join('');
}
// @tournament-end

// @tournament-source {"order":217,"kind":"declaration","name":"historicalLobbyMarkup"}

export function historicalLobbyMarkup(){return `<section class="hall-screen history-hall-screen"><div class="page-heading"><div><p class="eyebrow muted">THE ARCHIVE</p><h1>每一场，都有迹可循。</h1></div><p class="heading-description">${viewActions.escapeHTML(viewState.session.name)} · ${viewState.session.role==='judge'?'裁判':'选手'}</p></div><section class="panel hall-rooms"><div class="panel-heading"><div><h2>历史对局</h2><p class="panel-description history-hall-description">回看胜利者、历局动物与计分明细。开启加赛的赛事会回到当前房间。</p></div><div class="history-hall-actions"><a class="button outline small" href="/arena" data-hall-view="active">返回赛事大厅</a><button class="button subtle small" data-action="refresh-rooms">刷新</button></div></div><div id="room-list">${viewActions.roomListMarkup()}</div>${viewActions.demoEntryMarkup()}</section></section>`;}
// @tournament-end

// @tournament-source {"order":218,"kind":"declaration","name":"defaultRoomTitle"}

export function defaultRoomTitle(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'numeric',hourCycle:'h23'}).formatToParts(now).map(part=>[part.type,part.value]));
  const hour=Number(parts.hour),sessionLabel=hour<6?'凌晨场':hour<9?'早间场':hour<12?'上午场':hour<14?'午间场':hour<18?'下午场':hour<22?'晚间场':'深夜场';
  return `动物园大乱斗 ${Number(parts.month)}月${Number(parts.day)}日 ${sessionLabel}`;
}
// @tournament-end

// @tournament-source {"order":219,"kind":"declaration","name":"lobbyListMarkup"}

export function lobbyListMarkup(){if(viewState.hallView==='history')return viewActions.historicalLobbyMarkup();return `<section class="hall-screen"><div class="page-heading"><div><p class="eyebrow muted">THE LOBBY</p><h1>好局，从入座开始。</h1></div><p class="heading-description">${viewActions.escapeHTML(viewState.session.name)} · ${viewState.session.role==='judge'?'裁判':'选手'}</p></div><div class="hall-grid"><section class="panel hall-rooms"><div class="panel-heading"><h2>赛事房间</h2><button class="button subtle small" data-action="refresh-rooms">刷新</button></div><form id="join-room-form" class="join-room-form"><input name="roomId" aria-label="房间号" placeholder="输入 6 位房间号" required maxlength="40"><button class="button outline" type="submit">加入</button></form><div id="room-list">${viewActions.roomListMarkup()}</div>${viewActions.demoEntryMarkup()}</section>${viewState.session.role==='judge'||viewState.serverInfo.formalCompanion&&!viewState.serverInfo.fullCompanionTestOnly?`<section class="panel create-panel"><div class="panel-heading"><h2>创建本次赛事</h2><span class="tag gold-tag">${viewState.serverInfo.fullCompanionTestOnly?'裁判＋八人伴侣':viewState.serverInfo.formalCompanion?'自动裁判 · 八人即可':'裁判席'}</span></div><form id="create-room-form"><label class="field-label" for="room-title">赛事名字</label><input id="room-title" name="title" value="${viewActions.escapeHTML(viewActions.defaultRoomTitle())}" maxlength="50" required><label class="field-label" for="planned-rounds">计划打几局？</label><div class="round-presets"><button type="button" data-rounds="2" class="preset">BO2</button><button type="button" data-rounds="3" class="preset active">BO3</button><button type="button" data-rounds="5" class="preset">BO5</button><label>自定<input id="planned-rounds" name="plannedRounds" type="number" value="3" min="1" max="99" required aria-label="比赛局数"></label></div><details class="score-config-disclosure"><summary><span>第 1–8 名基础积分</span><small>默认 9 / 7 / 6 / 5 / 4 / 3 / 2 / 1</small></summary><div class="score-config">${[9,7,6,5,4,3,2,1].map((n,i)=>`<label><span>${i+1} 名</span><input name="score${i}" aria-label="第 ${i+1} 名积分" type="number" min="-100" max="100" value="${n}" required></label>`).join('')}</div></details>${viewState.serverInfo.fullCompanionTestOnly?'<p class="panel-description">真人裁判主持，选手各自连接伴侣；进入房间后可由裁判补齐人机。不计正式成绩。</p>':''}<button class="button gold full" data-submit type="submit">创建八人房间</button></form></section>`:`<aside class="hall-guide"><p class="eyebrow">YOUR NEXT MOVE</p><h2>找到房间，<br>选择一个座位。</h2><p>八人到齐先开席，动物身份凭手气；选禁技能轮番上，最后积分见高低。</p><a class="button outline" href="/manual.html">翻看规则图鉴</a></aside>`}</div></section>`;}
// @tournament-end
