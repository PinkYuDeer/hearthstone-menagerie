/* Local tournament UI. Sessions exist only until this page closes or reloads. */
'use strict';
const app = document.getElementById('app');
const demoRenderer = window.ZooDemoRenderer ? new window.ZooDemoRenderer(app) : null;
// The catalog highlights current changes first; gameplay lists retain numeric animal order.
const roles = [...(window.ZOO_ROLES||[])].sort((a,b)=>Number(a.id)-Number(b.id));
const identityButton = document.getElementById('session-identity-label');
let session = null;
let room = null;
const selectionPresentationClock = globalThis.ZooHeroSelectionPreview?.createPresentationClock();
let selectionPreviewHandles = [];
const selectionPreviewDisclosures = new Map();
let selectionPreviewDisclosureScope = '';
let selectionPreviewFocusKey = null;
function captureSelectionPreviewDisclosures() {
  selectionPreviewFocusKey = null;
  for (const node of app.querySelectorAll('[data-hero-selection-key]')) {
    selectionPreviewDisclosures.set(node.getAttribute('data-hero-selection-key'), node.open === true);
    if (node.contains?.(document.activeElement)) selectionPreviewFocusKey = node.getAttribute('data-hero-selection-key');
  }
}
function clearSelectionPreviewMounts() {
  captureSelectionPreviewDisclosures();
  for (const handle of selectionPreviewHandles) handle?.destroy();
  selectionPreviewHandles = [];
}
function initialRosterMarkup() {
  return ['lobby','draw','ban','pick'].includes(room?.phase)
    ? globalThis.ZooFormalCompanion?.rosterStatusMarkup(room,{playerId:myPlayer()?.id,isJudge:isJudge()}) || '' : '';
}
function roomSidebarMarkup() {
  return `<div class="room-selection-sidebar"><div data-selection-preview-sidebar></div><div data-selection-sidebar-original>${leaderboardMarkup()}</div></div>`;
}
function syncSelectionPreviews() {
  const api = globalThis.ZooHeroSelectionPreview;
  if (!api || !selectionPresentationClock) return;
  const viewer = { playerId: myPlayer()?.id, isJudge: isJudge() };
  const scope = JSON.stringify([room?.id,room?.roundNumber,session?.name,viewer.isJudge,viewer.playerId]);
  if (scope !== selectionPreviewDisclosureScope) { selectionPreviewDisclosures.clear(); selectionPreviewFocusKey = null; selectionPreviewDisclosureScope = scope; }
  const model = room?.formalCompanion?.enabled && ['pregame','playing'].includes(room.phase)
    ? room.formalCompanion.selectionPreviews : null;
  if (!session || !model) { clearSelectionPreviewMounts(); selectionPresentationClock.clear(); return; }
  const existing = new Map(selectionPreviewHandles.map(handle => [handle.host, handle]));
  selectionPreviewHandles = [];
  const attach = (host, options) => {
    const previous = existing.get(host);
    if (previous) { existing.delete(host); previous.update(model, options); selectionPreviewHandles.push(previous); }
    else selectionPreviewHandles.push(api.mount(host, model, options));
  };
  for (const host of app.querySelectorAll('[data-selection-preview-player]')) {
    attach(host, { viewer, clock: selectionPresentationClock, ownerPlayerId: host.dataset.selectionPreviewPlayer,
      placement: 'roster', categories: viewer.isJudge ? ['hero_selection','trinket','dark_gift_discover'] : ['hero_selection'],
      onActiveChange(active) { host.parentElement?.classList.toggle('has-selection', active); } });
  }
  const side = app.querySelector('[data-selection-preview-sidebar]');
  const original = app.querySelector('[data-selection-sidebar-original]');
  if (side && !viewer.isJudge && viewer.playerId) attach(side, {
    viewer, clock: selectionPresentationClock, categories: ['trinket','dark_gift_discover'],
    placement: 'right',
    onActiveChange(active) { if (original) original.hidden = active; }
  });
  for (const handle of existing.values()) handle.destroy();
  for (const node of app.querySelectorAll('[data-hero-selection-key]')) {
    node.open = selectionPreviewDisclosures.get(node.getAttribute('data-hero-selection-key')) === true;
    if (node.getAttribute('data-hero-selection-key') === selectionPreviewFocusKey) node.querySelector('summary')?.focus({preventScroll:true});
  }
}
const demoClient = window.ZooDemoClient ? new window.ZooDemoClient({ onRoom: next => acceptRoom(next, true), onError: error => { toast(error.message, true); exitRoom(); } }) : { active: false };
const demoGuide = window.ZooDemoGuide ? new window.ZooDemoGuide({ onNext: guideKey => act('demo_next', { guideKey }), onAuto: automationKey => act('demo_auto', { automationKey }) }) : null;
let creatingDemo = false;
let demoSkillActorId = null;
let demoSkillPreview = null;
let ownedPlayerId = null;
let stream = null;
let roomList = [];
let hallView = new URLSearchParams(location.search).get('view') === 'history' ? 'history' : 'active';
let historyPage = 1;
const historyPageSize = 40;
let serverInfo = {joinOrigin:'https://web.pinkyudeer.asia',urls:[],port:4173};
let refreshCoinWallet = null;
let refreshCoinWalletKey = '';
let refreshCoinWalletLoadedAt = 0;
let refreshCoinWalletPending = null;
let animalRefreshSubmitting = false;
let selectedRoomId = new URLSearchParams(location.search).get('r') || new URLSearchParams(location.search).get('room') || '';
let editingPlayerId = null;
let nameEditor = null;
let roomNameEditor = false;
let needsOwnershipRecovery = false;
let banSelection = new Set();
let selectionKey = '';
let busy = false;
let actionQueue = Promise.resolve();
let lastPhase = '';
let membershipExpanded = false;
let achievementRegistrationExpanded = false;
let seenSkills = new Map();
const seenKoiRolls = new Set();
let completedSkillsExpanded = true;
let completedSkillsContext = '';
const quietCollaborationReminders = new Set();
try { for(const key of JSON.parse(sessionStorage.getItem('zoo_quiet_collaboration_reminders')||'[]'))quietCollaborationReminders.add(key); } catch {}
const quietJudgeWorkReminders = new Set();
try { for(const key of JSON.parse(sessionStorage.getItem('zoo_quiet_judge_work_reminders')||'[]'))if(typeof key==='string')quietJudgeWorkReminders.add(key); } catch {}
const collaborationSound = window.createZooReminderAudio({onState:refreshCollaborationSoundControls});
let replyPreviewUrls = [];
let replySubmission = null;
let formDraftContext = '';
const skunkRoundCounts = new Map();
const formDrafts = new Map();
const godAliveDrafts = new Map();
let renderedScene = '';
let auditRoundNumber = null;
let settlementAdjustmentEditorKey = '';
let eliminationRecording = null;
let eliminationPointer = null;
const arenaPinnedFlips = new Set();
const arenaHoveredFlips = new Set();
const DRAW_DURATION = 5000;
const DRAW_REVEAL_FIRST_GAP = 400;
const DRAW_REVEAL_LAST_GAP = 150;
const ANIMAL_REFRESH_DURATION = 2800;
const drawFallbackStarts = new Map();
const automaticDrawAttempts = new Set();
let drawPresentationTimer = null;
let drawPlanKey = '';
let drawPlan = null;
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleById = id => roles.find(r => r.id === Number(id));
const roomAnimalRoles = () => roles.filter(role=>!room?.settings?.allowedAnimalRoleIds || room.settings.allowedAnimalRoleIds.includes(role.id));
const playerById = id => room?.players.find(p => p.id === id);
const isGodId = id => !!room?.god && id === room.god.id;
const playerName = id => isGodId(id) ? room.god.name : globalThis.ZooFormalCompanion?.playerDisplayName(room,playerById(id)) || playerById(id)?.name || '未指定';
const isGodSkill = request => request.actorType === 'god';
const competitivePeople = () => [...room.players, ...(room.god ? [{...room.god,kind:'god'}] : [])];
function standingStats(playerId,includeCurrent=true){
  const result=round=>isGodId(playerId)?round.godResult:round.results?.find(row=>row.playerId===playerId);
  const scores=room.rounds.map(round=>result(round)?.finalScore??null);
  const confirmed=scores.filter(Number.isFinite);
  const archived=room.standingStats?.[playerId]?{...room.standingStats[playerId],scores:room.standingStats[playerId].scores||scores}:{total:room.totals[playerId]||0,highest:confirmed.length?Math.max(...confirmed):null,last:scores.at(-1)??null,rounds:confirmed.length,scores};
  if(!includeCurrent||!standingPreviewActive())return archived;
  const currentScore=currentResults().find(row=>row.playerId===playerId)?.finalScore;
  const previewScores=[...scores,Number.isFinite(currentScore)?currentScore:null],complete=previewScores.filter(Number.isFinite);
  return {total:(room.totals[playerId]||0)+(Number.isFinite(currentScore)?currentScore:0),highest:complete.length?Math.max(...complete):null,last:previewScores.at(-1),rounds:complete.length,scores:previewScores};
}
function standingPreviewActive(){return room.phase==='settlement'&&!!room.current&&!room.rounds.some(round=>round.number===room.roundNumber);}
function standingScoreOrder(a,b,includeCurrent=true){
  const first=standingStats(a.id,includeCurrent),second=standingStats(b.id,includeCurrent);
  const scoreOrder=(x,y)=>x===y?0:x==null?-1:y==null?1:x-y;
  const primary=scoreOrder(second.total,first.total)||scoreOrder(second.highest,first.highest);
  if(primary)return primary;
  for(let offset=1;offset<=Math.max(first.scores.length,second.scores.length);offset++){
    const order=scoreOrder(second.scores[second.scores.length-offset]??null,first.scores[first.scores.length-offset]??null);
    if(order)return order;
  }
  return 0;
}
function competitionOrder(a,b,includeCurrent=true){return standingScoreOrder(a,b,includeCurrent)||(a.kind==='god'?9:a.number||a.seat||9)-(b.kind==='god'?9:b.number||b.seat||9);}
function competitionPlace(person,people=null,includeCurrent=true){
  people??=competitivePeople().filter(entry=>entry.name);
  return 1+people.filter(entry=>standingScoreOrder(entry,person,includeCurrent)<0).length;
}
function competitionTied(person,people=null,includeCurrent=true){
  people??=competitivePeople().filter(entry=>entry.name);
  return people.some(entry=>entry.id!==person.id&&standingScoreOrder(entry,person,includeCurrent)===0);
}
function historyPlaceMarkup(place,tied=false){return `<span class="history-place ${place<=3?'podium-place podium-place-'+place:''}" aria-label="${tied?'并列':''}第 ${place} 名"><span class="history-place-number">${String(place).padStart(2,'0')}</span>${place<=3?'<svg class="history-place-crown" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5 8 12l4-7 4 7 4-3.5L18 18H6L4 8.5Z"/><path d="M7 21h10"/></svg>':''}</span>${tied?'<small class="history-place-tie">并列</small>':''}`;}
const settlementRevealed = () => !!room&&['settlement','finished'].includes(room.phase);
const skillActorName = request => isGodSkill(request) ? `${room.god?.name||room.judgeName} · 上帝（${request.playerId?'共生 '+playerName(request.playerId):'等待共生绑定'}）` : playerName(request.playerId);
const isSeated = p => !!p && Number.isInteger(p.seat) && p.seat >= 1 && p.seat <= 8 && !['left','kicked'].includes(p.membership);
const myPlayer = () => demoSkillActorId ? playerById(demoSkillActorId) : room?.demo && (room.demo.mode === 'player' || room.demo.observer) ? playerById(room.demo.viewerPlayerId) : session?.role === 'player' ? room?.players.find(p => isSeated(p) && (p.id === ownedPlayerId || (!ownedPlayerId && p.name === session.name))) : undefined;
const isJudge = () => !demoSkillActorId && room?.demo?.mode !== 'player' && (!room?.demo?.observer || room.demo.observer.view === 'judge') && session?.role === 'judge' && !!room && (room.judges?.some(judge=>judge.name===session.name)||!room.judges&&room.judgeName===session.name);
const signed = n => Number(n) > 0 ? `+${n}` : String(n || 0);
const stages = ['lobby','draw','ban','pick','playing','settlement','finished'];
const phaseLabels = {lobby:'入座',draw:'抽签',ban:'禁用',pick:'选角',playing:'对局',pregame:'赛前准备',postgame:'局后技能',settlement:'结算',finished:'完赛'};
const cookieName = 'zoo_display_name';
const roleCookieName = 'zoo_display_role';
const identityStorageKey = 'zoo_tab_identity';
let sessionRestorePending = false;
let identityGeneration = 0;
let identityNotice = '';
const currentAccount = () => globalThis.ZooAccount?.account || null;
const tutorialVersion = mode => currentAccount()?.tutorialVersions?.[mode] || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.[mode] || 1;
const tutorialVersionLabel = mode => `V${tutorialVersion(mode)}`;
const judgeCertificateExpired = () => currentAccount()?.judgeCertificate?.expired === true;
const hasJudgeCertification = () => currentAccount()?.hasJudgeCertification === true || currentAccount()?.judgeCertificate?.certified === true || currentAccount()?.achievements?.some(item=>item.id==='judge_tutorial') === true;
const judgeIdentityAllowed = () => !currentAccount() || currentAccount().canJudge === true;
const demoRoomsAllowed = () => {
  const account=currentAccount();
  if(typeof account?.canUseDemoRooms==='boolean')return account.canUseDemoRooms;
  return !!account&&(['management','developer'].includes(account.inviteTier)||account.achievements?.some(item=>['management','developer'].includes(item.id))===true);
};
const judgeTutorialAllowed = () => {
  const account=currentAccount(),certification=account?.judgeCertification;
  return account?.canJudge===true||hasJudgeCertification()||Number(certification?.completedPlayerRounds)>=Math.max(3,Number(certification?.requiredPlayerRounds)||3);
};
const demoModeAllowed = mode => mode==='player'||mode==='judge'&&judgeTutorialAllowed()||['auto','test'].includes(mode)&&demoRoomsAllowed();
const judgeTutorialNotice = () => judgeCertificateExpired()?`裁判证已过期：裁判教程已累计更新至少 3 个版本，请完成 ${tutorialVersionLabel('judge')} 教程重新认证。`:judgeTutorialAllowed()?'完成裁判教程后即可使用裁判身份。':'完成 3 局已确认结算的真实选手比赛后，才能进入裁判教程。';
function demoEntryMarkup({identity=false}={}){
  if(demoRoomsAllowed())return `<div class="demo-entry"><button type="button" class="button outline${identity?' full':''}" data-action="create-demo">体验演示房间</button><p>选手教程 ${tutorialVersionLabel('player')} · 裁判教程 ${tutorialVersionLabel('judge')}<br>带模拟选手走一遍完整赛事。</p>${judgeCertificateExpired()?`<p role="status">${escapeHTML(judgeTutorialNotice())}</p>`:''}</div>`;
  return `<div class="demo-entry"><a class="button outline${identity?' full':''}" href="/arena?demo=player">进入选手教程 ${tutorialVersionLabel('player')}</a>${judgeTutorialAllowed()?`<a class="button outline" href="/arena?demo=judge">${judgeCertificateExpired()?'重新认证 · ':'进入'}裁判教程 ${tutorialVersionLabel('judge')}</a>`:''}${judgeCertificateExpired()?`<p role="status">${escapeHTML(judgeTutorialNotice())}</p>`:''}</div>`;
}
async function refreshTutorialAccount(state){
  const account=currentAccount();if(!account)return;
  const graduation=state?.demo?.graduation,id=graduation?.id;
  const reward=graduation?.refreshCoinReward;
  const rewardKey=reward?.entryId?`${account.name}:${reward.entryId}`:null;
  if(rewardKey&&refreshTutorialAccount.rewardKey!==rewardKey){
    updateRefreshCoinWallet({balance:reward.balance});
    refreshTutorialAccount.rewardKey=rewardKey;
  }
  const tutorial=['player_tutorial','judge_tutorial'].includes(id);
  const confirmed=!state?.demo&&!account.canJudge?(state?.rounds||[]).filter(round=>round.confirmedAt):[];
  const settlementKey=state?.id&&confirmed.length?`${account.name}:${state.id}:${confirmed.map(round=>`${round.number}:${round.confirmedAt}`).join('|')}`:null;
  const refreshKey=tutorial?`${account.name}:tutorial:${id}:${graduation.version||graduation.tutorialVersion||''}:${graduation.completedAt||graduation.earnedAt||''}:${state.id||''}`:settlementKey;
  if(tutorial?refreshTutorialAccount.tutorialKey===refreshKey:!settlementKey||refreshTutorialAccount.settlementKey===settlementKey)return;
  if(refreshTutorialAccount.pendingKey){
    if(refreshTutorialAccount.pendingKey!==refreshKey)refreshTutorialAccount.nextState=state;
    return;
  }
  refreshTutorialAccount.pendingKey=refreshKey;
  try{
    const response=await fetch('/api/auth/me',{credentials:'same-origin'});
    if(!response.ok)return;
    const data=await response.json();
    if(data.account?.name===account.name&&currentAccount()?.name===account.name){
      globalThis.ZooAccount={account:data.account};if(tutorial)refreshTutorialAccount.tutorialKey=refreshKey;if(settlementKey)refreshTutorialAccount.settlementKey=settlementKey;
      globalThis.ZooAccountNavigation?.refresh();if(!room?.demo)render();
    }
  }catch{}finally{
    refreshTutorialAccount.pendingKey=null;
    const next=refreshTutorialAccount.nextState;refreshTutorialAccount.nextState=null;
    if(next)void refreshTutorialAccount(next);
  }
}
function canRegisterAchievements(){
  return !!room&&['postgame','settlement'].includes(room.phase)&&!room.rounds.some(round=>round.number===room.roundNumber&&round.confirmedAt);
}
function achievementReportCardMarkup(report,editable=false){
  const judge=isJudge(),labels={pending:'等待裁判确认',approved:report.coinCap>=18?'已确认 · 达到条件':'已确认',rejected:'已退回'};
  const actions=editable&&judge?`<div class="achievement-report-actions"><button type="button" class="button outline small" data-action="edit-achievement-report" data-report="${escapeHTML(report.id)}">更正登记</button>${report.status==='pending'?`<button type="button" class="button outline small" data-action="reject-achievement-report" data-report="${escapeHTML(report.id)}" data-report-revision="${report.revision}" data-round="${room.roundNumber}" data-submit>退回</button><button type="button" class="button gold small" data-action="approve-achievement-report" data-report="${escapeHTML(report.id)}" data-report-revision="${report.revision}" data-round="${room.roundNumber}" data-submit>确认铸币上限</button>`:''}</div>`:'';
  return `<article class="achievement-report-card"><div class="achievement-report-fact"><strong>${escapeHTML(report.playerName||playerName(report.playerId))}</strong><span>最终铸币上限 <b>${escapeHTML(report.coinCap)}</b></span><span class="skill-state ${escapeHTML(report.status)}">${labels[report.status]||'等待登记'}</span></div>${report.judgeNote?`<p class="field-help">${escapeHTML(report.judgeNote)}</p>`:''}${actions}</article>`;
}
function achievementRegistrationMarkup(){
  if(!room||!['postgame','settlement'].includes(room.phase))return '';
  const judge=isJudge(),mine=myPlayer(),editable=canRegisterAchievements()&&(judge||!!mine);
  const reports=(room.current.achievementReports||[]).filter(report=>report.status==='approved'||judge||report.playerId===mine?.id),own=reports.find(report=>report.playerId===mine?.id);
  if(!editable&&!reports.length)return '';
  const pending=judge?reports.filter(report=>report.status==='pending').length:own?.status==='pending'?1:0;
  const form=editable?`<form id="achievement-report-form" class="achievement-report-form" data-room="${escapeHTML(room.id)}" data-round="${room.roundNumber}">${judge?`<label>登记选手<select name="playerId" required><option value="">选择选手</option>${room.players.map(player=>`<option value="${escapeHTML(player.id)}">${escapeHTML(player.name)}</option>`).join('')}</select></label>`:`<input type="hidden" name="playerId" value="${escapeHTML(mine.id)}">`}<label>最终铸币上限<input name="coinCap" type="number" min="0" max="1000" step="1" required value="${judge?'':escapeHTML(own?.coinCap??'')}" placeholder="例如 18"></label><button class="button ${judge?'gold':'outline'} small" type="submit" data-submit>${judge?'登记并确认':'提交裁判确认'}</button><p class="field-help">${judge?'裁判代填会直接确认，请核对该选手完赛时的实际铸币上限。':own?.status==='approved'?'修改已确认的数值后，需要裁判重新确认。':'提交后由本房间裁判核对，确认前仅本人和裁判可见。'}</p></form>`:'';
  return `<section class="panel achievement-registration"><details ${pending||achievementRegistrationExpanded?'open':''}><summary><span><strong>黄金矿工 · 完赛登记</strong><small>可选成就登记${pending?` · ${pending} 项待确认`:''}</small></span><span class="tag">可选</span></summary><div class="achievement-registration-body"><p class="panel-description">完赛时铸币上限达到 18，可登记「黄金矿工」成就。未登记也可正常结算，本项不影响积分。</p>${form}${reports.length?`<div class="achievement-report-list">${reports.map(report=>achievementReportCardMarkup(report,editable)).join('')}</div>`:''}</div></details></section>`;
}
async function submitAchievementReport(form,data){
  if(busy||!canRegisterAchievements()||form.dataset.room!==room.id||Number(form.dataset.round)!==room.roundNumber)return;
  const playerId=data.get('playerId'),raw=data.get('coinCap'),coinCap=Number(raw);
  if(raw==null||String(raw).trim()===''||!Number.isInteger(coinCap)||coinCap<0||coinCap>1000){toast('完赛铸币上限须为 0–1000 的整数',true);return;}
  const previous=(room.current.achievementReports||[]).find(report=>report.playerId===playerId);
  if(!isJudge()&&previous?.status==='approved'&&previous.coinCap===coinCap){toast('该铸币上限已确认，无需重复登记');return;}
  if(await act('report_achievement',{playerId,coinCap,roundNumber:room.roundNumber},isJudge()?'完赛铸币上限已确认':'成就登记已提交，等待裁判确认'))clearFormDraft(form);
}
function editAchievementReport(reportId){
  if(busy||!isJudge()||!canRegisterAchievements())return;
  const report=(room.current.achievementReports||[]).find(item=>item.id===reportId),form=document.getElementById('achievement-report-form');
  if(!report||!form)return;
  form.elements.namedItem('playerId').value=report.playerId;
  const field=form.elements.namedItem('coinCap');field.value=String(report.coinCap);
  const details=form.closest('details');if(details)details.open=true;
  rememberFormDraft({target:field});field.focus({preventScroll:true});form.scrollIntoView({block:'center',behavior:'smooth'});
}
async function resolveAchievementReport(button,approved){
  if(busy||!isJudge()||!canRegisterAchievements()||Number(button.dataset.round)!==room.roundNumber)return;
  await act('resolve_achievement_report',{reportId:button.dataset.report,reportRevision:Number(button.dataset.reportRevision),approved,roundNumber:room.roundNumber,note:approved?'已核对完赛时的实际铸币上限':'请核对完赛时的铸币上限后重新登记'},approved?'完赛铸币上限已确认':'成就登记已退回');
}

function render(){
  captureSelectionPreviewDisclosures();
  const scene=sessionRestorePending?'restoring':!session?'identity':!room?`hall:${hallView}`:`${room.id}:${room.roundNumber}:${room.phase}:${room.demo?.observer?.view||''}`;
  const changed=scene!==renderedScene;renderedScene=scene;
  if(changed)clearSelectionPreviewMounts();
  if(changed){arenaPinnedFlips.clear();arenaHoveredFlips.clear();auditRoundNumber=null;achievementRegistrationExpanded=false;}
  renderContents();
  syncSelectionPreviews();
  syncCollaborationAlert();
  restoreArenaFlips();
  syncDrawPresentation();
  demoGuide?.sync(room, { roles, skillStages, drawIsRolling, drawRemaining: () => Math.max(0, ...room.players.map(player => drawCardRemaining(player))), rememberedName: room?.demo ? demoClient.previousSession?.name || rememberedIdentity()?.name || '' : '', fill: () => act('demo_fill'), pause: () => act('demo_pause'), resume: () => act('demo_resume'), observerStep: direction => act('demo_observer_step',{direction}), observerPage: direction => act('demo_observer_page',{direction}), observerView: playerId => act('demo_observer_view',{playerId}), observerPick: (playerId,roleId) => act('demo_observer_pick',{playerId,roleId}), exit: () => exitRoom(), restart: () => enterDemoRoom(null,demoRoomsAllowed()?null:room?.demo?.mode), openPlayer: openDemoPlayerSkill, closePlayer: closeDemoPlayerSkill });
  if(!changed||room?.demo?.observer||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const panels=room?[...app.querySelectorAll('.room-main > .panel,.room-main > .champion-panel')]:[...app.querySelectorAll('.entry-screen,.hall-screen')];
  panels.slice(0,5).forEach((panel,index)=>panel.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'translateY(0)'}],{duration:340,delay:index*35,easing:'cubic-bezier(.2,.65,.3,1)',fill:'backwards'}));
}
function readCookie(name){const value=document.cookie.split('; ').find(p=>p.startsWith(name+'='));try{return value?decodeURIComponent(value.slice(name.length+1)):'';}catch{return '';}}
function readNameCookie(){return readCookie(cookieName);}
function saveNameCookie(name){document.cookie=`${cookieName}=${encodeURIComponent(name)}; Max-Age=31536000; Path=/; SameSite=Lax`;}
const battleTagRules=globalThis.ZooBattleTag||{pattern:'[^#\\s](?:[^#]*[^#\\s])?#[0-9]+',error:'请输入完整战网 ID，例如 小鹿#5210（# 后须为数字，最多 24 个字符）。',isValid(value){const name=String(value??'').trim();return !!name&&[...name].length<=24&&!/[\p{Cc}\p{Cf}]/u.test(name)&&/^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name);}};
const identityNeedsBattleTag=()=>!!session&&!room?.demo&&(session.requiresBattleTag===true||!battleTagRules.isValid(session.name));
function normalizeIdentity(identity){const name=String(identity?.name??'').trim(),role=identity?.role;return name&&[...name].length<=24&&!/[\p{Cc}\p{Cf}]/u.test(name)&&['player','judge'].includes(role)?{name,role}:null;}
function readTabIdentity(){try{const raw=sessionStorage.getItem(identityStorageKey),saved=raw?JSON.parse(raw):null,identity=normalizeIdentity(saved);return identity?{...identity,...(typeof saved.token==='string'?{token:saved.token}:{})}:null;}catch{return null;}}
function saveIdentitySession(identity){const normalized=normalizeIdentity(identity);if(!normalized)return;try{sessionStorage.setItem(identityStorageKey,JSON.stringify({...normalized,...(identity.token?{token:identity.token}:{})}));}catch{}}
function rememberedIdentity(){const tab=readTabIdentity();if(tab)return tab;const identity=normalizeIdentity({name:readNameCookie(),role:readCookie(roleCookieName)});return identity?{...identity,...(readCookie('zoo_discussion_token')?{token:readCookie('zoo_discussion_token')}:{})}:null;}
function saveIdentityCookies(identity){saveNameCookie(identity.name);document.cookie=`${roleCookieName}=${encodeURIComponent(identity.role)}; Max-Age=31536000; Path=/; SameSite=Lax`;if(identity.token)document.cookie=`zoo_discussion_token=${encodeURIComponent(identity.token)}; Max-Age=31536000; Path=/; SameSite=Lax`;}
function saveIdentity(identity){const normalized=normalizeIdentity(identity);if(!normalized)return;saveIdentitySession(identity);saveIdentityCookies(identity);}
function requestBattleTagRepair(){if(!session||room?.demo)return;selectedRoomId=room?.id||selectedRoomId;const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();render();document.getElementById('display-name')?.focus({preventScroll:true});}
function toast(message, error=false){const region=document.getElementById('toast-region');const item=document.createElement('div');item.className='toast'+(error?' toast-error':'');item.textContent=message;region.append(item);setTimeout(()=>{item.classList.add('leaving');setTimeout(()=>item.remove(),250);},4800);}
function showKoiRollAnimation(request){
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
function refreshCoinAccountKey(){const account=currentAccount();return account?String(account.id||account.name||''):'';}
function updateRefreshCoinWallet(wallet){
  if(!wallet||!Number.isSafeInteger(wallet.balance)||wallet.balance<0)return;
  // A mutation receipt supersedes every wallet read started before it.
  refreshCoinWalletPending=null;
  refreshCoinWallet={...wallet};refreshCoinWalletKey=refreshCoinAccountKey();refreshCoinWalletLoadedAt=Date.now();
}
async function loadRefreshCoinWallet({force=false,quiet=true}={}){
  const key=refreshCoinAccountKey();if(serverInfo.refreshCoinsEnabled!==true||!key||room?.demo||room?.betaTest?.enabled===true)return null;
  const roomId=room?.id;
  if(refreshCoinWalletKey!==key){refreshCoinWallet=null;refreshCoinWalletLoadedAt=0;refreshCoinWalletKey=key;refreshCoinWalletPending=null;}
  if(!force&&refreshCoinWallet&&Date.now()-refreshCoinWalletLoadedAt<30000)return refreshCoinWallet;
  if(!force&&refreshCoinWalletPending?.key===key&&refreshCoinWalletPending.roomId===roomId)return refreshCoinWalletPending.promise;
  // Identity also prevents an older read's finally handler clearing its replacement.
  const request={key,roomId,promise:null};refreshCoinWalletPending=request;
  const current=()=>refreshCoinWalletPending===request&&refreshCoinAccountKey()===key&&room?.id===roomId;
  request.promise=(async()=>{try{const data=await api('/api/account/refresh-coins');if(!current())return null;updateRefreshCoinWallet(data.wallet);if(room?.phase==='draw')render();return refreshCoinWallet;}catch(error){if(current()&&!quiet)toast(error.message,true);return null;}finally{if(refreshCoinWalletPending===request)refreshCoinWalletPending=null;}})();
  return request.promise;
}
function simulatedRefreshCoins(){return room?.demo?.refreshCoins?.simulated===true?room.demo.refreshCoins:null;}
function animalRefreshClock(state=room){const simulation=state?.demo?.refreshCoins;return Date.now()+(simulation?.simulated===true?Number(simulation.clockOffsetMs)||0:0);}
function animalRefreshWallet(){return simulatedRefreshCoins()||(refreshCoinWalletKey===refreshCoinAccountKey()?refreshCoinWallet:null);}
function animalRefreshFlow(){return !!room&&(room.demo?!!simulatedRefreshCoins():room.betaTest?.enabled===true||serverInfo.refreshCoinsEnabled===true)&&room.workflowVersion===2&&room.roundNumber===1&&room.phase==='draw';}
function animalRefreshWindowReady(){const opensAt=Date.parse(room?.current?.animalRefreshOpensAt)||0;return !drawIsRolling()&&animalRefreshClock()>=opensAt;}
function animalRefreshState(){
  const player=myPlayer();
  if(!animalRefreshFlow()||!player)return null;
  return room.animalRefresh||{available:false,reason:'正在同步刷新资格',remaining:2,confirmed:!!room.current.animalDrawConfirmed?.[player.id],expectedRoleId:room.current.picks[player.id]};
}
function animalRefreshCoinIcon(size='xs'){return globalThis.ZooRefreshCoin?.markup({size})||'';}
function animalRefreshMarkup(){
  if(room?.betaTest?.enabled===true&&!room.demo)return '';
  const state=animalRefreshState();if(!state||!animalRefreshWindowReady())return '';
  const wallet=animalRefreshWallet(),simulated=!!simulatedRefreshCoins();
  const refreshing=animalRefreshRemaining(myPlayer())>0;
  const practiceComplete=simulated&&room.demo.mode==='player'&&(room.current.animalRefreshes||[]).some(receipt=>receipt.playerId===myPlayer()?.id);
  const refreshHelp=practiceComplete?'本次教程仅模拟一次刷新，请前往手动准备教学。':`消耗一枚刷新币重抽动物，每局最多2次${simulated?'；本次模拟不扣除账户刷新币。':''}`;
  const insufficient=wallet&&wallet.balance<1,unavailable=animalRefreshSubmitting||refreshing||practiceComplete||!state.available||insufficient||!simulated&&!currentAccount(),disabled=busy||unavailable;
  const ownedTag=simulated?'span':'a',ownedLink=simulated?'tabindex="0"':'href="/refresh-coins#coin-ledger-title"';
  return `<div class="animal-refresh-control ${state.confirmed?'is-confirmed':''}"><div class="animal-refresh-action" tabindex="0" aria-describedby="animal-refresh-help">${state.confirmed?'<span class="animal-refresh-retained">已就绪 ✓</span>':`<button class="button outline small animal-refresh-button refresh-coin-trigger" type="button" data-action="open-animal-refresh" data-submit ${busy?`data-busy-was-disabled="${unavailable?'1':'0'}"`:''} ${disabled?'disabled':''} aria-label="刷新动物，消耗 1 枚刷新币" aria-describedby="animal-refresh-help">${animalRefreshCoinIcon('sm')}${refreshing?'刷新中':'刷新动物'}</button>`}<span class="animal-refresh-help" id="animal-refresh-help" role="tooltip">${escapeHTML(refreshHelp)}</span></div><span class="animal-refresh-meta"><${ownedTag} class="animal-refresh-owned" ${ownedLink} aria-describedby="animal-refresh-sources">拥有 ${wallet?wallet.balance:'—'} ${simulated?'模拟币':'币'}<span class="animal-refresh-help animal-refresh-sources" id="animal-refresh-sources" role="tooltip">${simulated?'仅供本次模拟使用，不扣除账户刷新币。<br>首次完成选手教程赠送 5 枚刷新币。<br>正式账户破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。':'获取途径：议事厅每日签到领取 1 枚；<br>参与活动获得更多刷新币奖励。<br>破产保护：刷新币用尽时自动补给 1 枚，每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。'}</span></${ownedTag}><span>本局 ${state.remaining}/2 次</span></span></div>`;
}
function animalRetainMarkup(){
  const state=animalRefreshState();if(!state||!animalRefreshWindowReady())return '';
  if(state.confirmed&&room.current.animalDrawConfirmed?.[myPlayer()?.id]?.confirmedBy==='automatic')return '<span class="skill-state approved animal-ready-state">准备就绪 ✓</span>';
  const unavailable=animalRefreshSubmitting||animalRefreshRemaining(myPlayer())>0;
  return `<button class="button ${state.confirmed?'outline animal-ready-cancel':'gold animal-ready-button'}" type="button" data-action="confirm-draw-animal" data-ready="${!state.confirmed}" data-submit ${busy?`data-busy-was-disabled="${unavailable?'1':'0'}"`:''} ${busy||unavailable?'disabled':''}>${state.confirmed?'取消准备':'准备就绪 <span aria-hidden="true">✓</span>'}</button>`;
}
async function openAnimalRefreshDialog(){
  if(room?.betaTest?.enabled===true&&!room.demo)return;
  if(busy||animalRefreshSubmitting||!animalRefreshState()||!animalRefreshWindowReady())return;
  const roomId=room.id,playerId=myPlayer().id;
  setBusy(true);
  try{
    const simulated=!!simulatedRefreshCoins();
    const actualWallet=simulated?null:await loadRefreshCoinWallet({force:true,quiet:false});
    const snapshot=(await api(`/api/rooms/${encodeURIComponent(roomId)}`)).room;
    if(room?.id!==roomId||myPlayer()?.id!==playerId)return;
    acceptRoom(snapshot,true);
    const wallet=simulated?simulatedRefreshCoins():actualWallet;
    if(simulated!==!!simulatedRefreshCoins())return;
    const state=animalRefreshState();if(!state?.available||animalRefreshRemaining(myPlayer())>0){toast(state?.reason||'请等待席位上的动物揭晓',true);return;}
    if(!wallet){toast('暂未取得刷新币余额，请稍后重试',true);return;}
    if(wallet.balance<1){toast('刷新币不足，可通过日常活动获得',true);return;}
    const protection=wallet.bankruptcyProtection,protectionApplies=!simulated&&wallet.balance===1&&protection?.usedToday===false&&protection.weeklyUsed<protection.weeklyLimit;
    const balanceAfter=wallet.balance-1+(protectionApplies?protection.amount:0);
    const role=roleById(state.expectedRoleId),dialog=document.getElementById('skill-dialog');
    const operationId=globalThis.crypto.randomUUID();
    dialog.innerHTML=`<form id="animal-refresh-form" data-room="${escapeHTML(roomId)}" data-player="${escapeHTML(playerId)}" data-role="${state.expectedRoleId}" data-operation="${operationId}"><div class="dialog-heading"><div><p class="eyebrow muted">A NEW POSSIBILITY</p><h2 id="skill-dialog-title">给本局换一个可能。</h2></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="取消刷新动物">×</button></div><div class="dialog-body animal-refresh-dialog"><div class="animal-refresh-preview"><span class="animal-refresh-current">${escapeHTML(role?.name||'当前动物')}</span><span class="animal-refresh-orbit" aria-hidden="true">${animalRefreshCoinIcon('lg')}</span><span class="animal-refresh-unknown">?</span></div><p>${simulated?'本次模拟使用 <strong>1 枚模拟币</strong>，不扣除账户刷新币。':'消耗 <strong>1 枚刷新币</strong>，随机获得一个不同的可用动物。'}</p><p class="field-help">刷新结果即时生效，不能选择或撤销。本局剩余 ${state.remaining} 次，每局最多两次刷新机会。手动就绪后可取消准备，再继续刷新。</p><div class="animal-refresh-balance"><span>${animalRefreshCoinIcon('sm')}${simulated?'拥有模拟币':'拥有刷新币'}</span><strong>${wallet.balance}<span aria-hidden="true"> → </span>${balanceAfter}</strong></div>${protectionApplies?'<p class="field-help">破产保护将自动补给 1 枚（每天最多 1 枚，每周最多 5 枚）。</p>':''}</div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">暂不刷新</button><button class="button gold animal-refresh-confirm" data-submit type="submit">${animalRefreshCoinIcon('sm')}${simulated?'免费模拟刷新':'使用 1 币，随机刷新'}</button></div></form>`;
    dialog.showModal();
  }catch(error){toast(error.message,true);}finally{setBusy(false);}
}
async function submitAnimalRefresh(form){
  if(room?.betaTest?.enabled===true&&!room.demo)return;
  if(busy||animalRefreshSubmitting||room?.id!==form.dataset.room||myPlayer()?.id!==form.dataset.player)return;
  const operationId=form.dataset.operation,previous=(room.current.animalRefreshes||[]).find(item=>item.operationId===operationId);
  if(previous){document.getElementById('skill-dialog').close();void loadRefreshCoinWallet({force:true});return;}
  const state=animalRefreshState();
  if(!state?.available||animalRefreshRemaining(myPlayer())>0||state.expectedRoleId!==Number(form.dataset.role)){toast(state?.reason||'当前动物已变化，请重新确认刷新',true);document.getElementById('skill-dialog').close();return;}
  const roomId=room.id;animalRefreshSubmitting=true;form.classList.add('is-refreshing');
  document.getElementById('skill-dialog').close();
  app.querySelector(`[data-arena-flip="lineup-${form.dataset.player}"]`)?.scrollIntoView({block:'nearest',behavior:'instant'});
  try{
    const result=await act('refresh_animal',{operationId,expectedRoleId:Number(form.dataset.role)});
    if(result&&room?.id===roomId&&myPlayer()?.id===form.dataset.player)void loadRefreshCoinWallet({force:true});
  }finally{animalRefreshSubmitting=false;form.classList.remove('is-refreshing');if(room?.id===roomId)render();}
}
async function confirmDrawAnimal(playerId=myPlayer()?.id,ready=true){
  if(busy||animalRefreshSubmitting||!animalRefreshFlow()||!animalRefreshWindowReady()||!playerId||animalRefreshRemaining(playerById(playerId))>0)return;
  const expectedRoleId=room.current.picks[playerId];
  if(await act('confirm_draw_animal',{playerId,expectedRoleId,...(ready?{}:{ready:false})},ready?'已准备就绪，等待全员就绪':room.betaTest?.enabled?'已取消准备':'已取消准备，可以继续刷新动物'))document.getElementById('skill-dialog').close();
}
async function api(path,body,signal){path=demoClient.route?.(path)||path;const response=await fetch(path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(session&&!(currentAccount()&&path==='/api/session'&&body)?{'Authorization':`Bearer ${session.token}`}:{})},...(body?{body:JSON.stringify(body)}:{}),...(signal?{signal}:{})});const data=await response.json();if(!response.ok){const err=new Error(data.error||'操作未完成，请重试');err.status=response.status;err.code=data.code;if(err.code==='JUDGE_TUTORIAL_REQUIRED'){identityNotice=judgeTutorialNotice();if(currentAccount())currentAccount().canJudge=false;saveIdentity({name:currentAccount()?.name||session?.name||rememberedIdentity()?.name,role:'player'});chooseIdentity({force:true});}if(err.code==='ACCOUNT_REQUIRED'){location.assign('/auth?returnTo='+encodeURIComponent(location.pathname+location.search+location.hash));}if(err.code==='BATTLETAG_REQUIRED'||err.status===428){if(session)session.requiresBattleTag=true;requestBattleTagRepair();}throw err;}return data;}
function setBusy(value){if(busy===value)return;busy=value;document.querySelectorAll('[data-submit]').forEach(b=>{if(value){b.dataset.busyWasDisabled=b.disabled?'1':'0';b.disabled=true;}else if(b.dataset.busyWasDisabled!==undefined){b.disabled=b.dataset.busyWasDisabled==='1';delete b.dataset.busyWasDisabled;}});if(!value)refreshEvidenceDialog();}
// Deduplicate action responses and live events so a transition can finish.
function act(type,payload={},message){
  if(type==='refresh_animal'&&room?.betaTest?.enabled===true&&!room.demo)return Promise.resolve();
  if(type==='demo_mode'&&!demoModeAllowed(payload.mode)){toast(payload.mode==='judge'?judgeTutorialNotice():'仅管理可使用通用演示房间。',true);return Promise.resolve();}
  if(room?.demo?.observer&&room.demo.mode==='auto'&&!type.startsWith('demo_'))return Promise.resolve(room);
  const targetRoomId=room?.id, demoActionId=demoClient.beginAction?.();
  const draftContext=['ban','pick','stage_draft'].includes(type)?{draftRound:room.roundNumber,draftPhase:room.phase}:{};
  const pending=actionQueue.then(async()=>{
    if(!room||room.id!==targetRoomId){demoClient.endAction?.(demoActionId,room);return;}
    setBusy(true);
    try{
      const result=await api(`/api/rooms/${encodeURIComponent(room.id)}/actions`,{type,...payload,...draftContext,revision:room.revision});
      if(type==='refresh_animal'&&!room?.demo)updateRefreshCoinWallet(result.refreshCoinWallet||result.wallet);
      if(result.deleted){if(room?.id===targetRoomId){exitRoom();toast(message||'房间已解散');}return result;}
      if(room?.id===targetRoomId){acceptRoom(result.room,!!result.room.demo);if(message)toast(message);}
      return result.room;
    }catch(err){
      if(err.status===403&&err.message==='请先以选手身份加入本房间'&&session?.role==='player'&&myPlayer()){
        needsOwnershipRecovery=true;render();const dialog=document.getElementById('skill-dialog');
        if(dialog.open&&!dialog.querySelector('[data-action=recover-ownership]'))dialog.querySelector('.dialog-actions')?.insertAdjacentHTML('beforeend','<button class="button outline" type="button" data-action="recover-ownership">恢复当前页操作权</button>');
        toast('另一个页面已接管此选手。恢复当前页操作权后，请重试刚才的操作。',true);
      }else toast(err.message,true);
      if(err.status===409){try{acceptRoom((await api(`/api/rooms/${encodeURIComponent(room.id)}`)).room,true);}catch{}}
    }finally{setBusy(false);demoClient.endAction?.(demoActionId,room);}
  });
  actionQueue=pending.catch(()=>{});return pending;
}
function exitRoom(){
  clearSelectionPreviewMounts(); selectionPresentationClock?.clear();
  const wasDemo=demoClient.active;
  demoGuide?.clear();
  if(wasDemo)session=demoClient.leave();
  hallView=!wasDemo&&room?.phase==='finished'?'history':'active';
  if(stream){stream.cancelRecovery?.();stream.close();}
  stream=null; room=null; ownedPlayerId=null; selectedRoomId='';settlementAdjustmentEditorKey='';
  seenSkills.clear(); editingPlayerId=null; nameEditor=null; roomNameEditor=false; needsOwnershipRecovery=false; selectionKey=''; lastPhase=''; membershipExpanded=false;
  const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();
  history.replaceState(null,'',hallView==='history'?'/arena?view=history':'/arena');
  document.getElementById('connection-status').textContent=hallView==='history'?'历史对局 · 已连接':'赛事大厅 · 已连接';
  render(); window.scrollTo({top:0,behavior:'smooth'}); if(wasDemo&&!session)void initializeIdentity();else void refreshRooms();
}
function acceptRoom(next,force=false){
  if(!next)return;
  // Test observation restores exact earlier room revisions. Demo polling
  // cancels older requests when navigation completes, so accept that rewind.
  if(!(force&&next.demo?.observer)&&room?.id===next.id&&(room.revision>next.revision||(!force&&room.revision===next.revision
    &&(next.demo||JSON.stringify(room.formalCompanion??null)===JSON.stringify(next.formalCompanion??null)))))return;
  const before=room;
  const previousPlayer=session?.role==='player'?before?.players.find(p=>p.id===ownedPlayerId):null;
  const nextPlayer=previousPlayer?next.players.find(p=>p.id===previousPlayer.id):null;
  const lostSeat=before?.id===next.id&&isSeated(previousPlayer)&&!isSeated(nextPlayer);
  if(lostSeat){
    const change=next.lastMembershipChange?.playerId===previousPlayer.id?next.lastMembershipChange.type:null;
    const kicked=nextPlayer?.membership==='kicked'||change==='kick';
    if(kicked||change==='leave'){
      exitRoom(); toast(kicked?'裁判已将你移出房间':'你已离场，座位已释放',kicked); return;
    }
    // A network timeout must not erase the deep link or turn reconnection
    // into a permanent departure, including snapshots from older servers.
    membershipExpanded=true;
  }
  if(before?.id!==next.id){ownedPlayerId=null;nameEditor=null;roomNameEditor=false;needsOwnershipRecovery=false;}
  // Old running servers have no shared draw clock. Start a local presentation
  // only when their result changes, never on a refresh of a settled draw.
  if(next.phase==='draw'&&drawAssigned(next)&&!next.current.drawStartedAt&&before?.id===next.id&&drawResultKey(before)!==drawResultKey(next))drawFallbackStarts.set(drawResultKey(next),Date.now());
  room=next;
  if(typeof refreshTutorialAccount==='function')void refreshTutorialAccount(next);
  const player=myPlayer()||(session?.role==='player'?room.players.find(p=>p.id===ownedPlayerId||(!ownedPlayerId&&p.name===session.name)):null);
  if(player&&!room.demo){ownedPlayerId=player.id;if(session.name!==player.name){session.name=player.name;saveIdentitySession(session);saveNameCookie(player.name);}}
  notifySkills(before,next);notifyWorkflowEvents(before,next);render();animateDraftChanges(before,next);refreshEvidenceDialog();
  if(animalRefreshState())void loadRefreshCoinWallet();
  if(lostSeat)void stream?.recoverMembership?.();
  if((!before||before.phase!==next.phase||before.roundNumber!==next.roundNumber)&&!next.demo)window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
function drawAssigned(state=room){return state?.players.length===8&&state.players.every(p=>p.number&&state.current?.picks?.[p.id]);}
function drawResultKey(state=room){return state?`${state.id}:${state.current?.drawStartedAt||''}:${state.players.map(p=>`${p.id}:${p.number}:${state.current?.picks?.[p.id]||''}`).sort().join('|')}`:'';}
function drawStartTime(state=room){return Date.parse(state?.current?.drawStartedAt)||drawFallbackStarts.get(drawResultKey(state))||0;}
function drawTimingPlan(state=room){
  const key=drawResultKey(state);if(drawPlan&&drawPlanKey===key)return drawPlan;
  let seed=2166136261;for(const char of key)seed=Math.imul(seed^char.charCodeAt(0),16777619)>>>0;
  const random=()=>{seed=(seed+0x6D2B79F5)>>>0;let value=seed;value=Math.imul(value^value>>>15,value|1);value^=value+Math.imul(value^value>>>7,value|61);return ((value^value>>>14)>>>0)/4294967296;};
  const order=state.players.map(player=>player.id).sort();
  for(let index=order.length-1;index>0;index--){const swap=Math.floor(random()*(index+1));[order[index],order[swap]]=[order[swap],order[index]];}
  const players={};let revealAfter=DRAW_DURATION+Math.floor(random()*180);
  for(const [index,id] of order.entries()){
    if(index){
      const progress=(index-1)/Math.max(1,order.length-2);
      revealAfter+=Math.round(DRAW_REVEAL_FIRST_GAP+(DRAW_REVEAL_LAST_GAP-DRAW_REVEAL_FIRST_GAP)*progress);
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
  drawPlanKey=key;drawPlan={players,order,duration:revealAfter};return drawPlan;
}
function drawRollFrame(player,state=room,clock=animalRefreshClock(state)){
  const start=drawStartTime(state),entry=drawTimingPlan(state).players[player.id],elapsed=Math.max(0,clock-start);
  let step=0;while(step<entry.refreshes.length&&entry.refreshes[step]<=elapsed)step++;
  return {step,salt:entry.salt,progress:Math.min(1,elapsed/entry.revealAfter),nextAt:start+(entry.refreshes[step]??entry.revealAfter)};
}
function drawCardRemaining(player,state=room){
  if(!drawAssigned(state))return Infinity;
  const start=drawStartTime(state);if(!start)return 0;
  const duration=drawTimingPlan(state).players[player.id]?.revealAfter||DRAW_DURATION;
  return Math.max(0,Math.min(duration,start+duration-animalRefreshClock(state)));
}
function drawIsRolling(){return !!room&&room.phase==='draw'&&room.workflowVersion===2&&room.players.some(p=>drawCardRemaining(p)>0);}
function animalRefreshReceipt(player,state=room){
  if(!player||state?.phase!=='draw'||state?.roundNumber!==1)return null;
  return [...(state.current?.animalRefreshes||[])].reverse().find(receipt=>receipt.playerId===player.id&&receipt.toRoleId===state.current.picks[player.id])||null;
}
function animalRefreshRemaining(player,state=room,clock=animalRefreshClock(state)){
  const start=Date.parse(animalRefreshReceipt(player,state)?.createdAt);
  return Number.isFinite(start)?Math.max(0,Math.min(ANIMAL_REFRESH_DURATION,start+ANIMAL_REFRESH_DURATION-clock)):0;
}
function animalRefreshFrame(player,state=room,clock=animalRefreshClock(state)){
  const receipt=animalRefreshReceipt(player,state),start=Date.parse(receipt.createdAt),elapsed=Math.max(0,clock-start);
  // Public receipt fields give every viewer the same cadence, including reconnects.
  let salt=2166136261;for(const char of `${player.id}:${receipt.createdAt}:${receipt.fromRoleId}:${receipt.toRoleId}`)salt=Math.imul(salt^char.charCodeAt(0),16777619)>>>0;
  let step=0,offset=0;
  while(offset<=elapsed&&offset<ANIMAL_REFRESH_DURATION){step++;offset+=Math.round(55+(offset/ANIMAL_REFRESH_DURATION)**2*320+(salt+step*37)%47);}
  return {step,salt,progress:Math.min(1,elapsed/ANIMAL_REFRESH_DURATION),nextAt:start+Math.min(offset,ANIMAL_REFRESH_DURATION)};
}
function drawPresentationRemaining(player,state=room){return Math.max(drawCardRemaining(player,state),animalRefreshRemaining(player,state));}
function setDrawText(node,value){
  // Keep the text node tracked by the retained demo renderer during roulette.
  if(node.firstChild?.nodeType===3)node.firstChild.nodeValue=String(value);
  else node.textContent=value;
}
function syncDrawPresentation(){
  clearTimeout(drawPresentationTimer);drawPresentationTimer=null;
  if(!room||room.phase!=='draw'||room.workflowVersion!==2)return;
  if(!drawAssigned()){
    const key=`${room.id}:${room.roundNumber}`;
    if(isJudge()&&!automaticDrawAttempts.has(key)){
      automaticDrawAttempts.add(key);
      // Compatibility for rooms already waiting on the older manual draw.
      void act('draw');
    }
    return;
  }
  const key=drawResultKey();
  const tick=()=>{
    if(!room||room.phase!=='draw'||drawResultKey()!==key)return;
    const rolling=[...app.querySelectorAll('[data-draw-player]')];
    if(!rolling.length){const wait=(Date.parse(room.current.animalRefreshOpensAt)||0)-animalRefreshClock();if(wait>0)drawPresentationTimer=setTimeout(()=>render(),wait+10);return;}
    if(rolling.some(card=>drawPresentationRemaining(playerById(card.dataset.drawPlayer))<=0)){render();return;}
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const banned=new Set(Object.values(room.current.bans).flat()),pool=roomAnimalRoles().filter(role=>!banned.has(role.id));
    const clock=animalRefreshClock(),nextRefreshes=[];
    if(!reduced)rolling.forEach(card=>{
      const player=playerById(card.dataset.drawPlayer),frame=card.dataset.drawRefresh?animalRefreshFrame(player,room,clock):drawRollFrame(player,room,clock);
      nextRefreshes.push(frame.nextAt-clock);
      if(!frame.step||Number(card.dataset.drawStep)===frame.step)return;
      const animate=card.dataset.drawStep!==undefined;card.dataset.drawStep=String(frame.step);
      const candidate=pool[(frame.step*7+frame.salt)%pool.length];
      const name=card.querySelector('[data-draw-name]'),skill=card.querySelector('[data-draw-skill]'),number=card.querySelector('[data-draw-number]');
      setDrawText(name,candidate.name);setDrawText(skill,candidate.skill);if(number)setDrawText(number,(frame.step*3+frame.salt)%8+1);
      if(animate){name.getAnimations().forEach(animation=>animation.cancel());name.animate([{opacity:.2,transform:'translateY(-12px)'},{opacity:1,transform:'translateY(0)'}],{duration:Math.min(180,55+frame.progress*160),easing:'ease-out'});}
    });
    const remaining=Math.min(...rolling.map(card=>drawPresentationRemaining(playerById(card.dataset.drawPlayer))));
    drawPresentationTimer=setTimeout(tick,Math.max(1,Math.min(remaining,...nextRefreshes)));
  };
  tick();
}
function notifySkills(before,next){
  if(next?.demo?.mode==='player'&&next.roundNumber>=2)return;
  const mine=myPlayer()?.id;
  for(const request of next.current?.skills||[]){
    const priorRequest=before?.current?.skills?.find(item=>item.id===request.id);
    if(request.koiRoll?.id&&!seenKoiRolls.has(request.koiRoll.id)&&before&& !priorRequest){seenKoiRolls.add(request.koiRoll.id);showKoiRollAnimation(request);}
    const prior=seenSkills.get(request.id);seenSkills.set(request.id,request.status);
    if(!before||prior===request.status)continue;
    const own=!isGodSkill(request)&&request.playerId===mine;
    if(request.status==='pending'&&isJudge())toast(`${skillActorName(request)} 发起技能申请`);
    if(request.status==='approved'&&own)toast(request.automaticReason==='score_only'?'你的结算技能已自动确认':request.automatic?'你的被动技能已自动生效':'你的技能已由裁判确认');
    if(request.status==='rejected'&&own&&!request.withdrawnAt)toast(request.judgeNote||'裁判已退回技能申请',true);
  }
  const previous=new Set((before?.current?.notices||[]).map(n=>n.id||n.summary));
  for(const notice of next.current?.notices||[])if(before&&!previous.has(notice.id||notice.summary)&&(isJudge()||notice.sourceId===mine))toast(notice.summary);
  for(const report of next.current?.battleReports||[]){
    if(!before||report.visibility==='status')continue;
    const prior=(before.current?.battleReports||[]).find(item=>item.id===report.id);
    if(prior?.status===report.status)continue;
    const own=report.actorType==='god'?isJudge()&&session.name===next.god?.name:(report.subjectId||report.playerId)===mine;
    if(report.status==='pending'&&isJudge())toast('收到一条技能战斗登记，等待核对');
    if(prior&&report.status==='approved'&&own)toast('你的技能战斗记录已确认，将参与结算');
    if(report.status==='rejected'&&own)toast(report.judgeNote||'技能战斗登记已退回，可重新填写',true);
  }
  if(before?.phase==='pick'&&next.phase==='pick'&&mine&&before.current.picks[mine]&&!next.current.picks[mine])toast('优先级更高的选手选择了你的动物，请重新选择',true);
}
async function enterJudgeMembership(id,result){
  for(let attempt=0;attempt<3;attempt++){
    if(result.room.judges?.some(judge=>judge.name===session.name))return result;
    try{return await api(`/api/rooms/${encodeURIComponent(id)}/actions`,{type:'join_judge',revision:result.room.revision});}
    catch(error){if(error.status!==409||attempt===2)throw error;result=await api(`/api/rooms/${encodeURIComponent(id)}`);}
  }
  return result;
}
function ownershipRecoveryMarkup(){return needsOwnershipRecovery&&session?.role==='player'&&myPlayer()?'<div class="ownership-notice"><div><strong>这个选手已在另一个页面接管。</strong><p>恢复当前页操作权后，再重试刚才的操作。名次、动物和历史积分继续保留。</p></div><button class="button outline small" data-action="recover-ownership" data-submit>恢复当前页操作权</button></div>':'';}
function activeCollaborationRequests(){
  if(room?.demo?.mode==='player'&&room.roundNumber>=2)return [];
  const mine=myPlayer()?.id;
  if(!mine||isJudge())return [];
  return (room.current.skills||[]).filter(request=>request.status!=='rejected'&&(((!request.collaboration?.receiptWindow||request.collaboration.receiptWindow.receiptRequired===true)&&(request.collaboration?.mode==='two_step'?collaborationAcknowledgementMissing(request):collaborationMissing(request)).includes(mine))||['pending','approved'].includes(request.status)&&request.evidenceRequired&&request.requiredEvidenceFromIds?.includes(mine)&&evidenceMissing(request).includes(mine)));
}
function collaborationReminderKey(request){return `${room?.id}:${room?.roundNumber}:${myPlayer()?.id}:${request.id}:${request.collaboration?.notifiedAt||request.createdAt}`;}
function collaborationKnown(request){
  const mine=myPlayer()?.id,collaboration=request.collaboration;
  if(collaboration?.judgeNotificationConfirmation||collaboration?.acknowledged||collaboration?.acknowledgedPlayerIds?.includes(mine)||quietCollaborationReminders.has(collaborationReminderKey(request)))return true;
  const notifiedAt=Date.parse(collaboration?.notifiedAt||request.createdAt||'')||0;
  return (request.replies||[]).some(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0)&&reply.playerId===mine&&Date.parse(reply.createdAt)>=notifiedAt);
}
function collaborationSoundRequests(){
  if(room?.demo?.observer)return [];
  return activeCollaborationRequests().filter(request=>(request.collaboration||room.phase==='playing'&&request.evidenceRequired)&&!collaborationKnown(request));
}
function collaborationAcknowledgementRequests(){
  return activeCollaborationRequests().filter(request=>request.collaboration?.mode==='acknowledgement'||!collaborationKnown(request));
}
function refreshCollaborationSoundControls(){
  const state=collaborationSound.state;
  app.dataset.collaborationSound=state;
  app.querySelectorAll('[data-collaboration-sound-state]').forEach(element=>{element.textContent=state==='playing'?'声音提醒中':state==='blocked'?'声音待开启':'';});
  app.querySelectorAll('[data-action="enable-collaboration-sound"]').forEach(button=>{button.hidden=state!=='blocked';});
}
function collaborationAcknowledgeMarkup(request){
  if(room?.demo?.mode==='player'&&room.roundNumber>=2)return '';
  if(request.collaboration?.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired)return '';
  if(!request.collaboration||!collaborationMissing(request).includes(myPlayer()?.id)||isJudge())return '';
  if(request.collaboration.judgeNotificationConfirmation)return '<p class="skill-review-meta">已确认相关选手知晓；实际执行仍由裁判核对。</p>';
  if(request.collaboration.mode==='two_step')return collaborationAcknowledgementMissing(request).includes(myPlayer()?.id)?`<button class="button gold small" data-action="acknowledge-collaboration" data-request="${request.id}">确认收到</button>`:`<p class="skill-review-meta">${request.collaboration.autoCompleteOnAcknowledgement?'已确认收到 · 等待相关选手确认后自动完成。':'已确认收到 · 进入对局后由裁判确认完成。'}</p>`;
  if(request.collaboration.mode==='acknowledgement')return `<button class="button outline small" data-action="acknowledge-collaboration" data-request="${request.id}">已知晓，马上行动</button>`;
  return collaborationKnown(request)?'<p class="skill-review-meta">已知晓 · 完成要求后请继续确认。</p>':`<button class="button outline small" data-action="acknowledge-collaboration" data-request="${request.id}">已知晓，马上行动</button>`;
}
async function acknowledgeCollaborations(requests){
  const targetRoom=room?.id;
  for(const request of requests)quietCollaborationReminders.add(collaborationReminderKey(request));
  try { sessionStorage.setItem('zoo_quiet_collaboration_reminders',JSON.stringify([...quietCollaborationReminders].slice(-128))); } catch {}
  // Silence immediately, including already scheduled notes; feedback is independent.
  collaborationSound.update(collaborationSoundRequests().length>0);
  render();
  let confirmed=true;
  for(const request of requests){
    if(room?.id!==targetRoom)break;
    if(request.collaboration&&(!request.collaboration.receiptWindow||request.collaboration.receiptWindow.receiptRequired)&&!request.collaboration.acknowledged&&!request.collaboration.acknowledgedPlayerIds?.includes(myPlayer()?.id))confirmed=!!(await act('acknowledge_skill_collaboration',{requestId:request.id}))&&confirmed;
  }
  if(room?.id===targetRoom&&confirmed)toast(requests.every(request=>['acknowledgement','two_step'].includes(request.collaboration?.mode))?'已确认收到，提醒已停止':'已知晓，声音提醒已停止；完成要求后请继续确认');
}
function judgePendingWork(){
  if(room?.phase!=='playing'||!isJudge())return null;
  const actualRounds=[...(room.current.combatEvents||[]).map(event=>Number(event.gameRound)),...(room.current.battleReports||[]).filter(report=>report.status==='approved').map(report=>Number(report.gameRound)),...Object.values(room.current.eliminationRounds||{}).map(Number)].filter(round=>Number.isFinite(round)&&round>=1);
  const knownRound=Math.max(0,room.formalCompanion?.gameClock?.gameRound||0,...actualRounds);
  const reportIds=new Set((room.current.damageReports||[]).map(report=>report.id));
  const pending=pendingSkills(),reports=pending.filter(request=>reportIds.has(request.id)),skills=pending.filter(request=>!reportIds.has(request.id));
  const collaboration=(room.current.skills||[]).filter(request=>request.status==='approved'&&collaborationMissing(request).length);
  const waitingEvidence=skills.filter(request=>evidenceMissing(request).length>0);
  const readyEvidence=skills.filter(request=>request.evidenceRequired&&!evidenceMissing(request).length);
  const readySkills=skills.filter(request=>!request.evidenceRequired);
  const combatReports=(room.current.combatReports||[]).filter(report=>report.status==='pending');
  const postgameChecks=(room.current.postgamePreparation?.combatChecks||[]).filter(check=>check.required&&check.status==='pending');
  const battleReports=(room.current.battleReports||[]).filter(report=>report.status==='pending');
  const unresolvedTargets=awaitingTargets();
  const targets=unresolvedTargets.filter(request=>{
    if(request.effectStatus==='ineffective'||isGodSkill(request)&&!room.current.god?.boundPlayerId)return false;
    const fromRound=isGodSkill(request)?request.effectStartRound||godEffectStartRound():1;
    const hits=Array.isArray(request.payload?.hits)?request.payload.hits:[request.payload||{}];
    return hits.some(hit=>!hit.targetId&&Number(hit.gameRound)>=fromRound&&Number(hit.gameRound)<=knownRound);
  });
  const completeResults=room.current.rankings.filter(Boolean).length===8;
  const unbound=room.roundNumber===1&&room.current.god?.borrowedRoleId&&!room.current.god.boundPlayerId;
  const binding=unbound&&(knownRound>=8||completeResults)&&!(room.formalCompanion?.enabled&&!room.formalCompanion.simulated&&room.formalCompanion.acceptedSources>0);
  const missingTimings=missingEliminationPlayers();
  const eliminations=completeResults?missingTimings:[];
  const hawkArmorPending=(room.current.skills||[]).some(request=>request.status==='approved'&&request.payload?.awaitingArmor&&request.effectStatus!=='ineffective');
  const readyFinish=room.workflowVersion===2&&completeResults&&!pending.length&&!unresolvedTargets.length&&!missingTimings.length&&!unbound&&!hawkArmorPending;
  const total=skills.length+collaboration.length+combatReports.length+postgameChecks.length+battleReports.length+reports.length+targets.length+Number(!!binding)+eliminations.length+Number(readyFinish&&!combatReports.length&&!battleReports.length&&!collaboration.length);
  return total?{skills,collaboration,combatReports,postgameChecks,battleReports,reports,waitingEvidence,readyEvidence,readySkills,targets,binding,eliminations,readyFinish:readyFinish&&!collaboration.length&&!combatReports.length&&!battleReports.length,total,knownRound}:null;
}
function judgeWorkReminderKeys(work){
  if(!work||!room||!session?.name)return [];
  const context=[room.id,room.roundNumber,session.name.trim().normalize('NFC')];
  const keys=[];
  const add=(kind,details)=>keys.push(JSON.stringify([...context,kind,...details]));
  for(const kind of ['skills','collaboration','combatReports','postgameChecks','battleReports','reports','targets'])for(const item of work[kind]||[]){
    const update=item.judgeUpdates?.at(-1);
    const reply=(item.replies||[]).filter(reply=>(reply.evidenceRevision??0)===(item.evidenceRevision??0)).at(-1);
    const details=[item.id||item.skillRequestId,item.createdAt||'',item.evidenceRevision??0,update?.id||update?.createdAt||'',reply?.id||reply?.createdAt||'',item.collaboration?.notifiedAt||'',item.collaboration?.mode==='two_step'&&collaborationAcknowledgementMissing(item).length===0];
    if(kind==='targets'){
      const fromRound=isGodSkill(item)?item.effectStartRound||godEffectStartRound():1;
      for(const hit of item.payload?.hits||[item.payload||{}])if(!hit.targetId&&Number(hit.gameRound)>=fromRound&&Number(hit.gameRound)<=work.knownRound)add(kind,[...details,Number(hit.gameRound)]);
    }else add(kind,details);
  }
  if(work.binding)add('binding',[room.current.god?.borrowedRoleId]);
  for(const playerId of work.eliminations||[])add('elimination',[playerId,room.current.rankings.indexOf(playerId)]);
  if(work.readyFinish)add('finish',[...room.current.rankings]);
  return keys;
}
function judgeWorkKnown(work){
  const keys=judgeWorkReminderKeys(work);
  return keys.length>0&&keys.every(key=>quietJudgeWorkReminders.has(key));
}
function acknowledgeJudgeWork(){
  if(!isJudge()||room?.demo?.observer)return;
  const keys=judgeWorkReminderKeys(judgePendingWork());
  if(!keys.length)return;
  for(const key of keys){quietJudgeWorkReminders.delete(key);quietJudgeWorkReminders.add(key);}
  const retained=[...quietJudgeWorkReminders].slice(-Math.max(512,keys.length));
  quietJudgeWorkReminders.clear();
  for(const key of retained)quietJudgeWorkReminders.add(key);
  try { sessionStorage.setItem('zoo_quiet_judge_work_reminders',JSON.stringify(retained)); } catch {}
  syncCollaborationAlert();
  render();
  toast('当前事项提醒已停止');
}
function skillReceiptSourceMarkup(request){
  const original=roleById(request.roleId),effective=roleById(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId);
  const animal=original?.id===7&&effective?.id!==7?`${original.name}（复制${effective?.name||'动物技能'}）`:isGodSkill(request)&&effective?.id!=='god'?`上帝（借用${effective?.name||'动物技能'}）`:original?.name||effective?.name||'动物';
  return `<p class="skill-receipt-source">收到来自 <b>${escapeHTML(skillActorName(request))}</b>${isGodSkill(request)?'':' 选手'} · <b>${escapeHTML(animal)}</b> 的 <b>「${escapeHTML(effective?.skill||'技能')}」</b>技能，需要确认收到！</p>`;
}
function collaborationAlertMarkup(){
  if(room?.demo?.mode==='player'&&room.roundNumber>=2)return '';
  const work=judgePendingWork();
  if(work){
    const quiet=judgeWorkKnown(work);
    const details=[work.postgameChecks?.length?`${work.postgameChecks.length} 项局后击杀结果待核对`:'',work.readySkills.length?`${work.readySkills.length} 项技能待核对`:'',work.readyEvidence.length?`${work.readyEvidence.length} 项截图已齐待核对`:'',work.waitingEvidence.length?`${work.waitingEvidence.length} 项等待截图协作`:'',work.collaboration.some(request=>request.collaboration?.mode==='acknowledgement')?`${work.collaboration.filter(request=>request.collaboration?.mode==='acknowledgement').length} 项等待目标知晓`:'',work.collaboration.some(request=>request.collaboration?.mode!=='acknowledgement')?`${work.collaboration.filter(request=>request.collaboration?.mode!=='acknowledgement').length} 项等待执行确认`:'',work.combatReports.length?`${work.combatReports.length} 条击杀登记待核对`:'',work.battleReports.length?`${work.battleReports.length} 条技能战斗待核对`:'',work.reports.length?`${work.reports.length} 份反甲登记待确认`:'',work.targets.length?`${work.targets.length} 项毒液目标已到确认回合`:'',work.binding?'第 8 回合完整八人末位共生待补录':'',work.eliminations.length?`所需淘汰回合待确认：${work.eliminations.map(playerName).join('、')}`:'',work.readyFinish?'八人成绩已齐，待确认完赛':''].filter(Boolean);
    const review=[...work.readySkills,...work.readyEvidence,...work.waitingEvidence,...work.collaboration][0];
    const report=work.reports[0],reportSkill=report?.skillRequestId||(room.current.skills||[]).find(skill=>skill.status==='approved'&&skill.playerId===report?.playerId&&isArmorRequest(skill))?.id;
    const action=work.postgameChecks?.length?`<a class="button small" href="#postgame-combat-${escapeHTML(work.postgameChecks[0].skillRequestId)}">核对局后结果</a>`:review?`<a class="button small" href="#skill-request-${review.id}">${collaborationMissing(review).length||evidenceMissing(review).length?'查看协作':'前往核对'}</a>`:work.combatReports.length?`<a class="button small" href="#combat-report-${work.combatReports[0].id}">核对击杀登记</a>`:work.battleReports.length?`<a class="button small" href="#skill-battle-report-${work.battleReports[0].id}">核对技能战斗</a>`:work.targets.length?`<button class="button small" data-action="confirm-viper-target" data-request="${work.targets[0].id}">确认毒液目标</button>`:reportSkill?`<a class="button small" href="#skunk-damage-${reportSkill}">查看登记</a>`:work.binding?'<a class="button small" href="#god-bind-form">补录共生者</a>':work.eliminations.length?`<a class="button small" href="#rank-${room.current.rankings.indexOf(work.eliminations[0])+1}">补充淘汰回合</a>`:work.readyFinish?'<button class="button small" data-action="finish_game" data-submit>确认完赛</button>':'';
    return `<div class="collaboration-alert judge-work-alert${quiet?' is-acknowledged':''}" role="${quiet?'status':'alert'}"><span class="collaboration-alert-icon" aria-hidden="true">!</span><div><strong>裁判有待处理事项 · ${work.total} 项${quiet?'':'<span class="collaboration-sound-state" data-collaboration-sound-state></span>'}</strong><p>${escapeHTML(details.join('；'))}。</p><p>${quiet?'提醒已停止，仍可继续核对。':work.waitingEvidence.length?'所需截图尚未齐全，请等待选手回复或上传观战截图，齐全后再确认。':'请核对上述事项；点击已知晓可停止闪烁与声音提醒，事项仍待处理。'}</p></div><div class="collaboration-alert-actions">${quiet?'':'<button type="button" class="button small enable-sound" data-action="enable-collaboration-sound" hidden>开启声音提醒</button>'}<button type="button" class="button outline small collaboration-acknowledge" data-action="acknowledge-judge-work" title="仅停止闪烁与声音提醒，事项仍待处理" ${quiet?'disabled':''}>已知晓</button>${action.replace(/class="button small"/g,'class="button gold small judge-work-primary"').replace(/>[^<]+<\/(a|button)>/g,'>前往处理</$1>')}</div></div>`;
  }
  const requests=activeCollaborationRequests();if(!requests.length)return pregameAttentionMarkup()||postgameAttentionMarkup();
  const audible=collaborationSoundRequests(),acknowledgements=collaborationAcknowledgementRequests(),knowledgeOnly=requests.every(request=>['acknowledgement','two_step'].includes(request.collaboration?.mode)),twoStep=requests.some(request=>request.collaboration?.mode==='two_step');
  const sources=requests.filter(request=>request.collaboration?.mode==='two_step'&&collaborationAcknowledgementMissing(request).includes(myPlayer()?.id)).map(skillReceiptSourceMarkup).join('');
  return `<div class="collaboration-alert" role="alert"><span class="collaboration-alert-icon" aria-hidden="true">!</span><div><strong>${knowledgeOnly?twoStep?'技能通知 · 请确认收到':'魅惑提醒 · 请确认知晓':'需要你的协作确认'}${requests.length>1?` · ${requests.length} 项待完成`:''}<span class="collaboration-sound-state" data-collaboration-sound-state></span></strong>${sources}<p>${knowledgeOnly?twoStep?'请阅读下方的技能要求，并确认收到。确认后声音和视觉提醒停止，实际执行由裁判在对局中确认。':'请阅读下方的对位限制，并确认知晓。确认后声音和视觉提醒停止。':`请按裁判通知完成要求${requests.some(request=>evidenceMissing(request).includes(myPlayer()?.id))?'并上传所需截图':''}。${audible.length?'点击已知晓可停止声音，完成确认后视觉提醒停止。':'已知晓；完成要求并确认后，视觉提醒停止。'}`}</p></div><div class="collaboration-alert-actions"><a class="button small" href="#skill-request-${requests[0].id}">前往确认</a>${acknowledgements.length?`<button class="button small collaboration-acknowledge" data-action="acknowledge-collaboration">${twoStep?'确认收到':'已知晓，马上行动'}</button>`:''}${audible.length?'<button class="button small enable-sound" data-action="enable-collaboration-sound" hidden>开启声音提醒</button>':''}</div></div>`;
}
function pregameAttention(){
  if(room?.phase!=='pregame'||room.demo?.mode==='player'&&room.roundNumber>=2)return null;
  const player=myPlayer();
  if(player&&room.formalCompanion?.pregameReady?.confirmedPlayerIds?.includes(player.id))return null;
  if(player){const state=lineupSkillState(player.id,roleById(room.current.picks[player.id]));if(['等待发动','待裁判确认','等待目标确认收到'].includes(state.label))return {god:false,role:state.effective,status:state.label==='等待发动'?'waiting':'pending',awaitingReceipt:state.label==='等待目标确认收到'};}
  if(isJudge()&&pregamePreparationState().pendingCount)return {god:false,role:null,status:'pending',judgeReview:true};
  if(isJudge()&&godSkillAllowed(godEffectiveRole()?.id)){
    const effective=godEffectiveRole(),requests=godRequests();
    if(!requests.some(r=>r.status==='pending')&&!skillUsage(requests,effective?.id).exhausted)return {god:true,role:effective,status:'waiting'};
  }
  return null;
}
function pregameAttentionMarkup(){
  const need=pregameAttention();if(!need)return '';const pending=need.status==='pending',state=need.judgeReview?pregamePreparationState():null;
  const waitingReceipt=need.awaitingReceipt||state&&!(state.reviewPendingCount??state.pendingCount)&&state.awaitingAcknowledgementCount;
  const heading=need.judgeReview?waitingReceipt?`${state.awaitingAcknowledgementCount} 项赛前通知等待目标确认收到`:`${state.reviewPendingCount??state.pendingCount} 项赛前申请等待裁判确认`:`${need.god?'上帝共生技能':'你的赛前技能'}${waitingReceipt?'等待目标确认收到':pending?'等待裁判确认':'等待发动'} · ${escapeHTML(need.role?.name||'')}`;
  const description=waitingReceipt?'裁判已收到声明，相关选手确认收到后即可完成这项赛前准备。':pending?need.judgeReview?'核对下方申请，完成后再确认开局。':'赛前声明已提交，正在等待裁判核对。':'开局前完成声明，交由裁判确认目标与安排。';
  return `<div class="pregame-attention ${pending?'is-pending':''}" role="status"><span aria-hidden="true">${pending?'◷':'✦'}</span><div><strong>${heading}</strong><p>${description}</p></div>${pending?need.judgeReview?'<a class="button small" href="#pregame-review">前往确认台 ↘</a>':'':`<button class="button small" data-action="${need.god?'open-god-skill':'open-skill'}">前往发动技能 ↗</button>`}</div>`;
}
function syncCollaborationAlert(){const work=judgePendingWork(),judge=!!work&&!judgeWorkKnown(work),collaboration=judge||activeCollaborationRequests().length>0,pre=pregameAttention(),post=postgameAttention();app.classList.toggle('needs-collaboration',collaboration);app.classList.toggle('needs-judge-action',judge);app.classList.toggle('needs-pregame-action',!collaboration&&pre?.status==='waiting');app.classList.toggle('needs-pregame-confirmation',!collaboration&&pre?.status==='pending');app.classList.toggle('needs-postgame-action',!collaboration&&post?.status==='waiting');collaborationSound.update(!!room&&!room.demo?.observer&&(judge||collaborationSoundRequests().length>0));refreshCollaborationSoundControls();}
async function recoverOwnership(){
  if(!needsOwnershipRecovery||session?.role!=='player'||!room||!ownedPlayerId)return;
  const id=room.id;const stableId=ownedPlayerId;
  setBusy(true);
  try{
    const latest=(await api(`/api/rooms/${encodeURIComponent(id)}`)).room;
    if(room?.id!==id)return;
    const player=latest.players.find(candidate=>candidate.id===stableId);
    if(!player||player.membership==='kicked'){acceptRoom(latest,true);if(room?.id===id){needsOwnershipRecovery=false;membershipExpanded=true;render();toast(player?.membership==='kicked'?'你已被移出房间，请等待裁判恢复参赛资格':'未找到你的参赛记录，请联系裁判',true);}return;}
    session=await api('/api/session',{name:player.name,role:'player'});saveIdentity(session);
    if(room?.id!==id)return;
    if(await enterRoom(id)){if(ownedPlayerId!==stableId){exitRoom();toast('这名选手的入场状态已改变，请重新进入房间',true);return;}needsOwnershipRecovery=false;membershipExpanded=!myPlayer();document.getElementById('skill-dialog').close();render();toast(myPlayer()?'当前页操作权已恢复，请重试刚才的操作':'参赛记录已恢复，请选择空位重新入座');}
  }catch(error){if(error.status===404&&room?.id===id){exitRoom();toast('房间已解散，无法恢复操作权',true);}else toast(error.message,true);}
  finally{setBusy(false);}
}
function connectRoomEvents(id){
  if(demoClient.active){demoClient.watch(room);document.getElementById('connection-status').textContent='演示房间 · 模拟选手';return;}
  if(stream){stream.cancelRecovery?.();stream.close();}
  const roomStream=new EventSource(`/api/rooms/${encodeURIComponent(id)}/events?token=${encodeURIComponent(session.token)}`);
  stream=roomStream;let existenceCheckPending=false;let lastExistenceCheck=0;let forceRecheckPending=false;let recoveryRequested=false;let retryTimer=null;
  const current=()=>room?.id===id&&stream===roomStream;
  const status=message=>{if(current()){const label=document.getElementById('connection-status');if(label)label.textContent=message;}};
  const retry=()=>{
    if(!current()||retryTimer)return;
    retryTimer=setTimeout(()=>{retryTimer=null;if(!current())return;if(roomStream.readyState===EventSource.CLOSED)connectRoomEvents(id);else checkExistence(true,true);},2000);
  };
  const clearRetry=()=>{clearTimeout(retryTimer);retryTimer=null;};
  roomStream.cancelRecovery=()=>{clearRetry();clearInterval(calibrationTimer);document.removeEventListener('visibilitychange',resumeSync);};
  roomStream.addEventListener('room_deleted',()=>{if(current()){exitRoom();toast('房间已由裁判解散');}});
  roomStream.onmessage=event=>{if(!current())return;try{acceptRoom(JSON.parse(event.data).room);}catch{}};
  roomStream.onopen=()=>{if(!current())return;clearRetry();status('连接已恢复 · 正在同步');checkExistence(true,true);};
  const checkExistence=(force=false,recover=false)=>{
    if(!current())return;
    if(existenceCheckPending){forceRecheckPending||=force;recoveryRequested||=recover;return;}
    if(!force&&Date.now()-lastExistenceCheck<5000)return;
    existenceCheckPending=true;lastExistenceCheck=Date.now();
    const stableSession=session;
    void (async()=>{
      try{
        let result=await api(`/api/rooms/${encodeURIComponent(id)}`);
        if(!current()||session!==stableSession)return;
        if(recover&&!needsOwnershipRecovery){
          if(session.role==='judge')result=await enterJudgeMembership(id,result);
          else result=await rejoinPlayerMembership(id,result,()=>current()&&session===stableSession);
        }
        if(!current()||session!==stableSession)return;
        acceptRoom(result.room,recover);
        if(current()&&roomStream.readyState===EventSource.OPEN)status('房间实时同步');
      }catch(error){
        if(!current())return;
        if(error.status===404){exitRoom();toast('房间已解散，已返回赛事大厅');}
        else{status('连接恢复中 · 座位与参赛记录保留');retry();}
      }finally{
        existenceCheckPending=false;
        if(forceRecheckPending&&current()){const recoverAgain=recoveryRequested;forceRecheckPending=false;recoveryRequested=false;checkExistence(true,recoverAgain);}
      }
    })();
  };
  roomStream.recoverMembership=()=>checkExistence(true,true);
  roomStream.onerror=()=>{
    if(!current())return;
    if(room.formalCompanion?.selectionPreviews){
      room.formalCompanion.selectionPreviews.connected=false;
      clearSelectionPreviewMounts();selectionPresentationClock?.clear();syncSelectionPreviews();
    }
    status('连接恢复中 · 座位与参赛记录保留');
    checkExistence(roomStream.readyState===EventSource.CLOSED);
    if(roomStream.readyState===EventSource.CLOSED)retry();
  };
  // An open SSE connection can miss its last update without firing onerror.
  // Calibrate live rooms too, including after the local player is eliminated.
  const needsCalibration=()=>current()&&document.visibilityState!=='hidden'&&room.formalCompanion?.enabled
    &&['pregame','playing','postgame','settlement'].includes(room.phase);
  const resumeSync=()=>{if(needsCalibration())checkExistence(true);};
  const calibrationTimer=setInterval(()=>{if(needsCalibration())checkExistence(true);},10000);
  document.addEventListener('visibilitychange',resumeSync);
}
async function rejoinPlayerMembership(id,result,stillCurrent=()=>true){
  if(session.role!=='player')return result;
  const path=`/api/rooms/${encodeURIComponent(id)}`;
  for(let attempt=0;attempt<8;attempt++){
    if(!stillCurrent())return result;
    if(result.room.phase==='finished')return result;
    try{return await api(`${path}/actions`,{type:'rejoin',revision:result.room.revision});}
    catch(error){
      if(error.status===409){result=await api(path);if(attempt<7)continue;return result;}
      // Preserve entry behavior while an older running server is awaiting a restart.
      if(error.status===400&&error.message==='未知操作'){
        const registered=result.room.players.find(player=>player.name===session.name);
        return isSeated(registered)?api(`${path}/actions`,{type:'join',seat:registered.seat,revision:result.room.revision}):result;
      }
      throw error;
    }
  }
}
async function enterRoom(id){const enteringSession=session;const currentIdentity=()=>session===enteringSession;try{const match=roomList.find(r=>r.id.toLowerCase()===id.toLowerCase()||r.joinCode?.toLowerCase()===id.toLowerCase()||(id.length>=8&&r.id.toLowerCase().startsWith(id.toLowerCase())));if(match)id=match.id;let result=await api(`/api/rooms/${encodeURIComponent(id)}`);if(!currentIdentity())return false;id=result.room.id;if(session.role==='judge')result=await enterJudgeMembership(id,result);result=await rejoinPlayerMembership(id,result,currentIdentity);if(!currentIdentity())return false;room=null;seenSkills.clear();membershipExpanded=session.role==='player'&&result.room.players.some(p=>p.name===session.name&&!isSeated(p));hallView=result.room.phase==='finished'?'history':'active';selectedRoomId=id;history.replaceState(null,'',roomURL(result.room));acceptRoom(result.room,true);connectRoomEvents(id);return true;}catch(err){if(!currentIdentity())return false;toast(err.message,true);selectedRoomId='';render();return false;}}
async function refreshRooms(){if(!session||room)return;try{roomList=(await api('/api/rooms')).rooms;const list=document.getElementById('room-list');if(list)list.innerHTML=roomListMarkup();}catch{document.getElementById('connection-status').textContent='服务器连接中断';}}
function hallURL(){return hallView==='history'?'/arena?view=history':'/arena';}
function roomURL(reference){
  if(demoClient.active)return `/arena?demo=${encodeURIComponent(demoClient.context.roomId)}`;
  const entry=typeof reference==='object'?reference:room?.id===reference?room:roomList.find(item=>item.id===reference||item.joinCode?.toLowerCase()===reference.toLowerCase());
  const code=entry?.joinCode||(typeof reference==='string'&&/^[a-z0-9]{6}$/i.test(reference)?reference.toUpperCase():null);
  return code?`/arena?r=${encodeURIComponent(code)}`:`/arena?room=${encodeURIComponent(entry?.id||reference)}`;
}
function clearRoomView(){
  if(stream){stream.cancelRecovery?.();stream.close();}
  stream=null;room=null;ownedPlayerId=null;settlementAdjustmentEditorKey='';seenSkills.clear();editingPlayerId=null;nameEditor=null;roomNameEditor=false;needsOwnershipRecovery=false;selectionKey='';lastPhase='';membershipExpanded=false;formDrafts.clear();formDraftContext='';
  const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();
}
function navigateHall(view){
  if(demoClient.active){exitRoom();return;}
  if(busy||replySubmission){toast('正在完成当前操作，请稍候');return;}
  hallView=view==='history'?'history':'active';selectedRoomId='';clearRoomView();history.replaceState(null,'',hallURL());
  document.getElementById('connection-status').textContent=hallView==='history'?'历史对局 · 已连接':'赛事大厅 · 已连接';
  render();window.scrollTo({top:0,behavior:'smooth'});void refreshRooms();
}
function chooseIdentity({force=false}={}){
  if(demoClient.active){exitRoom();return;}
  if(!force&&(busy||replySubmission)){toast('正在完成当前操作，请稍候');return;}
  const destination=room||selectedRoomId?roomURL(room||selectedRoomId):hallURL();
  identityGeneration++;sessionRestorePending=false;selectedRoomId=room?.id||selectedRoomId;clearRoomView();session=null;
  const url=new URL(destination,location.origin);url.searchParams.set('identity','choose');history.replaceState(null,'',url.pathname+url.search);
  render();window.scrollTo({top:0,behavior:'smooth'});document.getElementById('display-name')?.focus({preventScroll:true});
}
function sessionLoadingMarkup(){return `<section class="session-loading-screen" role="status" aria-live="polite"><span class="session-loading-symbol" aria-hidden="true">✧</span><p class="eyebrow muted">WELCOME BACK</p><h1>正在回到云端。</h1><p>沿用上次的名字与身份。</p></section>`;}
async function enterDemoRoom(id=null,initialMode=null){
  if(creatingDemo)return;
  if(initialMode?!demoModeAllowed(initialMode):!id&&!demoRoomsAllowed()){
    identityNotice=initialMode==='judge'?judgeTutorialNotice():'仅管理可使用通用演示房间。';
    history.replaceState(null,'','/arena');toast(identityNotice,true);render();return;
  }
  creatingDemo=true;identityGeneration++;sessionRestorePending=false;
  const previous=demoClient.active?demoClient.previousSession:session;
  try{
    const restored=id?await demoClient.restore(id):null;
    if(restored?.room?.demo?.mode&&!demoModeAllowed(restored.room.demo.mode)||restored&&!restored.room.demo?.mode&&!demoRoomsAllowed())throw new Error('当前账户不能进入此演示房间，请返回教程入口。');
    const result=restored||await demoClient.create(previous);
    if(id&&!restored&&!demoRoomsAllowed())initialMode='player';
    if(stream){stream.cancelRecovery?.();stream.close();}stream=null;
    session=result.session;room=null;seenSkills.clear();selectedRoomId=result.room.id;
    history.replaceState(null,'',`/arena?demo=${encodeURIComponent(result.room.id)}`);
    acceptRoom(result.room,true);connectRoomEvents(result.room.id);
    if(initialMode)await act('demo_mode',{mode:initialMode});
    if(!result.room.demo?.guide&&!result.room.demo?.automation)window.scrollTo({top:0,behavior:'smooth'});
  }catch(error){if(demoClient.active)demoClient.leave();session=previous;room=null;selectedRoomId='';history.replaceState(null,'','/arena');toast(error.message,true);render();void refreshRooms();}
  finally{creatingDemo=false;}
}
function demoToolbarDescription(view,{drawRolling=false}={}){
  const demo=view?.demo;
  if(!demo)return '';
  if(demo.observer){
    const phase=({lobby:'选手入座',draw:'随机身份',ban:'先选再禁',pick:'共同选角',pregame:'赛前准备',playing:'游戏进行',postgame:'局后技能',settlement:'积分结算',finished:'完赛'})[view.phase]||view.phase;
    return demo.mode==='auto'?`辅助裁判视角 · 第 ${view.roundNumber} 局 · ${phase}。每局动物随机产生，可在右下角暂停查看。`:`第 ${view.roundNumber} 局 · ${phase}。在右下角切换观察视角，按步骤或页面前后查看；随机结果阶段可手动更换动物。`;
  }
  const guide=demo.guide,action=guide?.actionType||demo.automation?.payload?.type;
  const player=demo.mode==='player',judge=demo.mode==='judge',test=demo.mode==='test';
  const phase=view.phase;
  if(phase==='finished')return '演示已完赛。查看总积分排名，也可以展开每局成绩，回顾技能加减分与裁判修正。';
  if(guide?.kind==='orientation'){
    if(guide.step==='start')return judge?'点击右下角的“开始教程”，体验技能确认、赛程推进与积分结算。裁判无需入座。':'点击右下角的“开始教程”，先认识选手座位，再体验抽签与技能操作。';
    if(guide.step==='seats')return '关注选手座位区域，先选择一个空位并点击“在此入座”，本次教程会使用临时随机战网 ID。';
    if(guide.step==='fill')return demo.filling?'模拟选手正在陆续入座，等八人到齐后停留在这里，等待裁判开始。可以点击角色卡复制战网 ID。':judge?'裁判无需入座。点击右下角教程面板中高亮的“一键上人”，邀请八名模拟选手加入。':'你已入座。点击右下角教程面板中高亮的“一键上人”，邀请其余模拟选手加入。';
    if(guide.step==='draw')return (drawRolling?'正在随机分配首局序号与动物身份。':'首局身份已随机揭晓。')+'本次学习四类动物技能。抽签完成后点击“我已知晓”继续；可以在炉石里拉房间，但不要开始游戏。';
    if(guide.step==='room-setup'&&player)return '八名选手已到齐，等待裁判开始。可以在炉石里拉房间，但不要开始游戏。点击“我已知晓”后，由演示裁判开始抽签。';
    if(guide.step==='room-setup')return '人上齐了，通知选手拉炉石房间，但不要开始游戏。'+(test||judge?'点击页面中的“确认入座，随机动物与序号”开始抽签。':'点击“我已知晓”后，裁判开始抽签。');
    if(guide.step==='identities-confirm')return '核对动物身份与上帝借用选择；有需要时可以重新抽签。点击黄色闪烁的“确认身份，进入赛前准备”。';
    if(guide.step==='crowd-ready')return '引导其余五名选手选择动物并准备就绪；“等待确认”进度条按已就绪人数推进，临时选中动物还不算完成。';
    if(guide.step==='identities')return '第一局的序号与动物身份随机分配。本次学习赛前、局中、被动、局后四类技能，'+(test?'点击页面中的“确认身份，进入赛前准备”继续。':judge?'点击“我已知晓”，再确认身份并进入赛前准备。':'点击“我已知晓”进入赛前准备。');
    if(judge&&guide.step==='pregame-progress')return '先看赛前进度区域，了解正在等待选手发动、裁判确认或相关选手确认收到。准备完成后再确认开局。';
    if(judge&&guide.step==='pregame-players')return '关注选手卡上的“等待发动”和“待裁判确认”，接下来学习小鹿自动确认与穿山甲的全场提醒。';
    if(guide.step==='pregame-ready')return '赛前技能与确认全部完成，进度条已走满。确认炉石房间已拉齐，再点击“我已知晓”，由演示裁判确认开局。';
    if(guide.step==='playing-start')return '炉石开始后，观察“匹配中”“正在连接对局”“等待英雄选择”实时进度；房间首位选手的伴侣提供可信信号后，全房同步看到。对局实时信息从入座起显示房间姓名，英雄候选在所属选手栏位右侧展开，并回炉石完成选择；同步时保留卡片与展开状态。在实时信息区查看每位选手的英雄技能、饰品与场上黑暗之赐词条，效果变化时淡入淡出。请继续留意技能记录与通知。';
    if(guide.step==='rabbit-receipts'){const request=(view.current?.skills||[]).find(item=>item.id===guide.requestId);return '在技能协作台留意本次技能的确认情况。点击“我已知晓”后，其余选手会在 2 秒内陆续随机确认。'+(request?.collaboration?.autoCompleteOnAcknowledgement===false?'实际生效后由裁判确认完成。':'全部确认收到后自动完成。');}
    if(guide.step==='round-three')return '比赛通常采用 BO3，也可以在创建赛事时自定义。第三局仅作流程演示，回到你入座的选手；包括自己的动物选择、技能与确认都会静默完成，无需操作或处理通知。';
  }
  if(guide?.kind==='receipt')return '穿山甲的赛前提醒已由裁判确认。你是 1 号小鹿，也会受到影响。阅读要求并点击“确认收到”，停止声音和视觉提醒。其他选手会静默确认。';
  if(judge&&view.phase==='pregame'&&view.roundNumber===1&&guide?.kind==='review'){
    if(guide.roleId===4&&guide.step==='automatic')return '小鹿已发动技能，系统自动确认。裁判无需批准，仍可查看选手的目标与申报内容。';
    if(guide.roleId===13&&guide.step==='viper-live')return '蝮蛇先登记回合与榜位。真实房间有完整回合开始榜位时自动补全目标；本演示没有真实采集，请根据示例实时名次填写目标。';
    if(guide.roleId===15)return guide.step==='intro'?'穿山甲的开局限制需要全场配合，裁判先提醒大家，再手动确认。':'点击“确认已提醒全场”，通知相关选手确认收到，并留意协作台的确认名单。';
  }
  if(judge&&demo.automation?.payload?.type==='confirm_viper_target')return '留心蝮蛇指定回合开始时的场上名次。点击“确认毒液目标”，按实际情况选择中毒选手并确认。';
  if(judge&&guide?.kind==='god')return guide.step==='intro'?'抽签结束后，上帝选择借用动物。第一局第 8 回合开始时，自动与完整八人排名的末位共生，包含已淘汰选手；之后每局赛前与累计总积分末位共生。点击“我已知晓”继续。':'本次演示借用臭鼬。点击黄色闪烁的“确认借用技能”，提交选单中的选择。';
  if(guide?.kind==='elimination')return view.formalCompanion?.enabled
    ? '来到实时信息区域，查看伴侣自动登记的出局与名次；缺少记录时可在这里补录。出局记录会同步给所有人，并作为本局结算的依据。'
    : '来到角色卡区域，学习登记出局与名次。出局记录会同步给所有人，并作为本局结算的依据。';
  if(guide?.kind==='settlement')return guide.step==='overview'
    ? '第二局结束，先在上方查看本局积分与累计成绩。点击“前往技能详情”，再滚动到下方查看每个动物的技能记录。'
    : guide.step==='skill-details'
    ? '查看下方本局技能公开记录，逐个了解动物的技能发动详情、目标与裁定；点击“我已知晓”后再进入第三局。'
    : guide.step==='adjustment-review'
    ? '修正已保存：核对指定选手的裁判修正、本局积分与总积分榜，再前往确认结算。'
    : guide.step==='adjustment'
    ? '先展开“裁判修正”，在指定选手行填写累计修正 -3 分、说明“违规一次”，点击该行“保存”，再核对本局积分。'
    : '查看本局分数详情：基础名次分、每条技能加减分与裁判修正都有记录，可以逐项核对来源。';
  if(demo.automation?.silent){
    const copy={pregame:'其他选手正在静默完成赛前技能与确认。继续在炉石里拉房，等待进度条走满，暂时不要开局。',playing:'其他选手的技能正在静默完成，保持当前视角。关注本局技能记录与出局登记。',postgame:'其他选手正在静默完成局后技能。完成后进入结算，查看每条加减分记录。'}[phase];
    if(copy)return copy;
  }
  if(guide?.kind==='progress')return phase==='pregame'
    ? '技能已提交并确认。进度条显示仍在等待谁发动或确认；走满后，裁判才能开始游戏，后续操作会静默同步。'
    : '查看进度提示，了解当前还在等待谁操作或确认。完成后再进入下一阶段。';
  if(guide?.kind==='god')return judge
    ? '在上帝共生面板选择并确认借用动物，再查看本局身份与赛前准备进度。'
    : '上帝正在选择借用动物。选手身份全部揭晓后，开始学习本局的四类技能。';
  if(guide?.kind==='draft'){
    if(player&&view.roundNumber>=3)return '第三局保持你入座的选手视角。包括自己的动物选择也会自动静默完成，只需继续观察流程。';
    if(player&&guide.manualPick){
      if(guide.step==='ready')return '临时选择后，请点击“等待确认”进度条右侧的“准备就绪”。确认前可以继续查看技能、改选或取消就绪。';
      if(guide.selectionPractice==='shared-first')return '现在体验累计积分第一名的众选：手动选择一个动物，再看第五名的优先选择权。';
      if(guide.selectionPractice==='shared-priority')return '现在体验累计积分第五名的众选：手动选择第一名刚选择的高亮动物，排名较低者优先获得同一角色。';
      return '从可用动物中手动选择一个，其他选手会自动选择。';
    }
    return action==='stage_draft'
      ? '第二局起按排名先选再禁：第八名选一禁一，第七名选一禁二，第六名选一禁三。本次切换到第八名，左键禁用、右键选择，选齐后手动确认。'
      : '轮到其余选手一起选择动物。从可用角色中选择并确认，然后等待全员进入赛前准备。';
  }
  if(guide?.kind==='review'){const request=(view.current?.skills||[]).find(item=>item.id===guide.requestId);return player
    ? '技能已提交，裁判正在自动确认。相关选手收到通知并确认后，申请状态和进度会同步更新。'
    : judge ? request?.collaboration?.autoCompleteOnAcknowledgement?'在裁判确认区核对技能申请。通知相关选手后可查看确认名单，全部确认收到后自动完成。':'在裁判确认区核对技能申请。先确认收到并通知相关选手，技能实际生效后再确认完成。'
      : '正在演示裁判核对申请与确认技能，相关选手的通知会同步更新。';}
  if(guide?.kind==='player'&&guide.step==='operate'){
    if(player&&view.roundNumber===1&&phase==='playing'&&guide.number===2&&guide.roleId===9&&action==='request_skill')return '现在切换到 2 号选手（兔子）的视角，现在发动技能，裁判会自动确认。随后在技能协作台查看其他选手的确认进度。';
    if(['submit_postgame_combat_check','resolve_postgame_combat_check'].includes(action))return '核对局后击杀结果；有触发确认已登记记录，未触发也需确认，然后进入结算。';
    if(['record_combat','record_skill_battle','report_skunk_damage'].includes(action))return '在技能协作台登记实际回合、作用人和结果。登记会同步显示，裁判核对后计入结算。';
    if(action==='acknowledge_skill_collaboration')return '你已收到技能通知。阅读本次效果并点击“确认收到”，让裁判与其他选手看到确认进度。';
    return player ? '现在发动技能。在技能协作台填写目标或回合并提交，裁判会自动确认；同类操作只教学一次。'
      : '正在演示选手发动技能：填写目标或回合并提交，随后进入裁判确认。';
  }
  const copy={
    lobby:demo.filling?'选手正在由慢到快陆续入座。八人到齐后，先说明炉石拉房，再开始抽签。':view.players?.length===8?'八名选手已到齐。现在可以在炉石里拉房间，但不要开始游戏，接下来由裁判开始抽签。':'先点击“一键上人”，观察八名选手陆续入座，然后体验比赛流程。',
    draw:drawRolling?'正在随机分配首局序号与动物身份。可以在炉石里拉房间，但不要开始游戏。':'首局身份已随机揭晓。认识本次教学的四类动物，确认说明后进入赛前准备。',
    ban:'第二局起先选再禁。关注页面上方的进度和动物卡：第八、第七、第六名依次选择并禁用，其余选手随后一起选。',
    pick:player?'从剩余动物中选择并确认，等待所有选手完成选角，再进入赛前准备。':'其余选手正在选择动物。全员确认后，继续进入赛前准备。',
    pregame:player?'认识赛前、局中、被动、局后四类技能。被动、局中、局后技能及已发动的赛前技能自动完成准备；只有未发动的赛前主动技能需要申报，或确认本局不发动。':judge?'核对赛前技能申报和必要通知。无需让被动、局中或局后技能确认不发动；自动房准备齐全后自动开局。兔子只在禁升前一回合与禁升回合提醒，过期不再等待收件确认。':'正在演示赛前申报与确认。等待准备进度走满后，才可以开始游戏。',
    playing:player?'按技能时机在协作台发动或登记。留意通知，及时确认收到；出局时在角色卡区域查看出局登记。':judge?'核对局中技能的实际生效与战斗登记，在角色卡区域登记选手出局和名次。全员出局后进入局后技能。':'正在演示局中技能、通知确认与角色卡上的出局登记。记录完成后进入局后技能。',
    postgame:player?'有局后技能时，在协作台选择并发动；无需发动的角色等待其他选手完成，再一起查看结算。':judge?'核对局后技能与名次，确认所有需要发动的选手已完成，再进入积分结算。':'正在演示局后技能。所有申报确认后，查看本局积分明细。',
    settlement:judge?'逐项核对基础分、技能明细与裁判修正，再点击确认结算。最后一局确认后公布总排名。':'查看本局分数详情，每条基础分、技能加减分与裁判修正都有记录。裁判确认后进入下一局或公布总排名。',
  }[phase]||'跟随当前阶段提示，了解选手操作、裁判确认与比赛进度。';
  return test?copy+' 选手与裁判会自动操作，阶段确认由你点击。':view.roundNumber===3?'第三局以流程演示为主，已学过的操作静默完成。'+copy:copy;
}
function demoFillButtonMarkup(){
  const demo=room.demo,full=room.players.length===8;
  if(['player','judge'].includes(demo.mode))return '';
  return `<button class="button gold small" data-action="demo_fill" data-submit ${full||demo.filling?'disabled':''}>${demo.filling?'正在上人…':full?'八人已到齐':'一键上人'}</button>`;
}
function demoToolbarMarkup(){
  if(!room?.demo)return '';
  const demo=room.demo;
  if(demo.observer)return `<section class="panel demo-panel"><div class="panel-heading"><div><p class="eyebrow muted">DEMO / 演示房间</p><h2>${demo.mode==='auto'?'自动演示':'测试视角'}${demo.paused?' · 已暂停':''}</h2></div><div class="demo-controls"><button class="button outline small" data-action="demo_exit">结束模拟</button></div></div><p data-demo-stage-description>${escapeHTML(demoToolbarDescription(room))}</p>${demo.error?`<p class="demo-error" role="alert">${escapeHTML(demo.error)}</p>`:''}</section>`;
  const finished=room.phase==='finished',mode=demoModes[demo.mode],label=finished?'演示已完赛':demo.paused?'演示已暂停':demo.filling?'选手陆续入座中':mode?.name?`${mode.name} ${tutorialVersionLabel(demo.mode)}`:'选择视角';
  return `<section class="panel demo-panel"><div class="panel-heading"><div><p class="eyebrow muted">DEMO / 演示房间</p><h2>${label}</h2></div><div class="demo-controls">${room.phase==='lobby'&&demo.mode!=='player'?demoFillButtonMarkup():''}<button class="button outline small" data-action="${finished?'demo_exit':demo.paused?'demo_resume':'demo_pause'}" data-submit>${finished?'结束模拟':demo.paused?'继续模拟':'暂停模拟'}</button><button class="button subtle small" data-action="create-demo">重新选择视角</button></div></div><p data-demo-stage-description>${escapeHTML(demoToolbarDescription(room,{drawRolling:room.phase==='draw'&&drawIsRolling()}))}</p>${demo.error?`<p class="demo-error" role="alert">${escapeHTML(demo.error)} · 可手动处理后继续模拟。</p>`:''}</section>`;
}
const demoModes={judge:{name:'裁判教程',description:'确认技能、推进赛程，体验从开局到积分结算的裁判流程。',symbol:'✓'},player:{name:'选手教程',description:'选择动物、发动技能，亲手体验一场比赛的选手流程。',symbol:'↗'},test:{name:'测试视角',description:'随时切换裁判或选手视角，按步骤或页面前后查看，并手动调整随机动物。',symbol:'⌘'},auto:{name:'自动演示',description:'以辅助裁判视角观察完整比赛，每局动物随机产生，随时暂停查看。',symbol:'▷'}};
function demoModeChooserMarkup(){
  return `<section class="demo-start"><p class="eyebrow muted">WELCOME / 演示房间</p><h1>想从哪个视角开始？</h1><p class="demo-start-description">选一种玩法，轻松认识这场比赛。</p>
    <div class="demo-mode-grid">${['player','judge'].filter(demoModeAllowed).map(key=>{const mode=demoModes[key];const icon=key==='player'?'<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>':'<path d="M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z"/>';return `<button type="button" class="panel demo-mode-card" data-action="demo-mode" data-mode="${key}" data-submit><span class="demo-mode-topline"><span>${key==='player'?'PLAYER':'REFEREE'}</span><svg class="demo-mode-icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span><strong>${mode.name} ${tutorialVersionLabel(key)}</strong><p>${mode.description}</p><span class="demo-mode-enter">开始体验 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span></button>`;}).join('')}</div>
    ${demoRoomsAllowed()?`<button type="button" class="panel demo-mode-auto" data-action="demo-mode" data-mode="auto" data-submit><span class="demo-mode-symbol" aria-hidden="true">${demoModes.auto.symbol}</span><span class="demo-auto-copy"><strong>${demoModes.auto.name}</strong><span>${demoModes.auto.description}</span></span><span class="demo-mode-enter">观看演示 <span aria-hidden="true">↗</span></span></button>`:''}
    ${demoRoomsAllowed()?`<div class="demo-mode-extra"><span>额外</span><button type="button" data-action="demo-mode" data-mode="test" data-submit title="${demoModes.test.description}">${demoModes.test.name} <span aria-hidden="true">↗</span></button><span class="demo-extra-note">切换视角，前后查看步骤与页面</span></div>`:''}
  </section>`;
}
function closeDemoPlayerSkill(){
  const dialog=document.getElementById('skill-dialog');
  if(dialog?.dataset.demoPreview){if(dialog.open)dialog.close();delete dialog.dataset.demoPreview;}
  demoSkillPreview=null;
}
function openDemoPlayerSkill(guide){
  if(room?.demo?.mode!=='auto')return null;
  const dialog=document.getElementById('skill-dialog');
  if(dialog.open&&dialog.dataset.demoPreview===guide.key&&demoSkillPreview)return demoSkillPreview;
  closeDemoPlayerSkill();
  const action=guide.actionType,payload=guide.payload||{};
  const actor=playerById(guide.playerId);
  demoSkillActorId=actor?.id||null;
  try{
    if(['request_skill','request_god_skill'].includes(action))openSkillDialog(null,action==='request_god_skill');
    else if(actor){
      if(action==='report_skunk_damage'&&payload.skillRequestId)skunkRoundCounts.set(skunkRoundKey(payload.skillRequestId),Math.max(1,payload.entries?.length||1));
      dialog.innerHTML=`<div class="dialog-heading"><div><p class="eyebrow muted">PLAYER / 选手操作</p><h2 id="skill-dialog-title">${escapeHTML(actor.name)} · 技能登记</h2></div></div><div class="dialog-body">${skillCenterMarkup()}${action==='record_combat'?combatMarkup():''}</div>`;
      dialog.showModal();
    }
  }finally{demoSkillActorId=null;}
  if(!dialog.open)return null;
  dialog.dataset.demoPreview=guide.key;
  const values={...payload};
  (payload.targetIds||[]).forEach((id,index)=>values['huntTarget'+index]=id);
  (payload.gameRounds||[]).forEach((value,index)=>values['peacockRound'+index]=value);
  (payload.tribes||[payload.tribe].filter(Boolean)).forEach((value,index)=>values['peacockTribe'+index]=value);
  (payload.entries||[]).forEach((entry,index)=>{const n=index+1;values['source'+n]=entry.killerId;values['round'+n]=entry.gameRound??'';values['damage'+n]=entry.damage??'';});
  if(action==='record_combat'){
    values.combatTargetId=payload.killerId===actor?.id?payload.victimId:payload.killerId;
    values.outcome=payload.victimId===actor?.id?'death':'kill';
  }
  const fields=[...dialog.querySelectorAll('input[name],select[name],textarea[name]')].filter(field=>Object.hasOwn(values,field.name)).map(element=>({element,value:values[element.name]}));
  for(const {element} of fields)if(element.type!=='checkbox')element.value='';
  enhancePlayerPickers(dialog);
  const heading=dialog.querySelector('.dialog-heading');
  if(actor)heading?.insertAdjacentHTML('beforeend',`<span class="tag">${actor.number} 号 · ${escapeHTML(actor.name)}</span>`);
  dialog.querySelectorAll('form').forEach(form=>form.dataset.demoPreview=guide.key);
  demoSkillPreview={dialog,fields,fill:({element,value})=>{if(element.type==='checkbox')element.checked=!!value;else element.value=String(value??'');element.classList.add('demo-filled');element.dispatchEvent(new Event('change',{bubbles:true}));enhancePlayerPickers(dialog);}};
  return demoSkillPreview;
}
async function initializeIdentity(){
  const readyAccount=globalThis.ZooAccountReady?await globalThis.ZooAccountReady:null;
  const account=currentAccount()||readyAccount;
  const demoParam=new URLSearchParams(location.search).get('demo');
  const directDemoMode=['player','judge','auto','test'].includes(demoParam)?demoParam:null;
  if(demoParam){await enterDemoRoom(directDemoMode?null:demoParam,directDemoMode);return;}
  let remembered=rememberedIdentity();
  if(account&&remembered?.name!==account.name){remembered={name:account.name,role:'player'};saveIdentity(remembered);try{sessionStorage.removeItem(identityStorageKey);}catch{}}
  if(account&&remembered?.role==='judge'&&!judgeIdentityAllowed()){
    identityNotice=judgeTutorialNotice();
    remembered={name:account.name,role:'player'};saveIdentity(remembered);session=null;render();return;
  }
  if(new URLSearchParams(location.search).get('identity')==='choose'||!remembered){render();return;}
  if(!remembered.token&&!battleTagRules.isValid(remembered.name)){render();return;}
  const generation=++identityGeneration,controller=new AbortController();
  sessionRestorePending=true;render();const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    let restored=null;
    if(remembered.token){
      session=remembered;
      try{const current=await api('/api/session',null,controller.signal);if(current.role===remembered.role&&(String(current.name||'').trim().normalize('NFC')===remembered.name.normalize('NFC')||!battleTagRules.isValid(remembered.name)))restored={...current,token:remembered.token};}catch(error){if(error.name==='AbortError')throw error;}
      if(!restored)session=null;
    }
    if(generation!==identityGeneration)return;
    if(!restored){if(!battleTagRules.isValid(remembered.name)){sessionRestorePending=false;render();return;}restored=await api('/api/session',account?{role:remembered.role}:{name:remembered.name,role:remembered.role},controller.signal);}
    if(generation!==identityGeneration)return;
    session=restored;saveIdentity(session);
    if(identityNeedsBattleTag()){sessionRestorePending=false;requestBattleTagRepair();return;}
    await refreshRooms();
    if(generation!==identityGeneration)return;
    sessionRestorePending=false;
    if(selectedRoomId)await enterRoom(selectedRoomId);else render();
  }catch(error){
    if(generation!==identityGeneration)return;
    session=null;sessionRestorePending=false;render();toast(error.name==='AbortError'?'暂时无法沿用身份，请重新选择后进入。':error.message,true);
  }finally{clearTimeout(timeout);}
}
function identityMarkup(){
  const account=currentAccount(),repair=!account&&identityNeedsBattleTag(),remembered=repair?session:rememberedIdentity();
  const judgeAllowed=judgeIdentityAllowed(),selectedRole=remembered?.role==='judge'&&judgeAllowed?'judge':'player';
  const judgeMarkup=judgeAllowed?`<label class="identity-option"><input type="radio" name="role" value="judge" required${selectedRole==='judge'?' checked':''}><span><strong>裁判</strong><small>创建赛事、确认执行与结算</small></span><i aria-hidden="true"></i></label>`:judgeTutorialAllowed()?`<a class="identity-option identity-option-locked" href="/arena?demo=judge" title="${judgeCertificateExpired()?'重新认证':'开始裁判教程'} ${tutorialVersionLabel('judge')}" aria-label="裁判，${judgeCertificateExpired()?'裁判证过期，重新认证':'开始裁判教程'} ${tutorialVersionLabel('judge')}"><span class="identity-role-indicator" aria-hidden="true"></span><span><strong>裁判</strong><small>${judgeCertificateExpired()?`裁判证已过期 · 完成 ${tutorialVersionLabel('judge')} 教程重新认证`:`完成 3 局选手比赛及裁判教程后解锁 · ${tutorialVersionLabel('judge')}`}</small></span><i aria-hidden="true"></i></a>`:'<div class="identity-option identity-option-locked" aria-disabled="true"><span class="identity-role-indicator" aria-hidden="true"></span><span><strong>裁判</strong><small>完成 3 局选手比赛及裁判教程后解锁</small></span><i aria-hidden="true"></i></div>';
  const accountMarkup=account?`<p class="field-label">当前账户</p><p class="identity-account-name"><strong>${escapeHTML(account.name)}</strong></p><p class="field-help">这里只切换参赛身份。<a href="/auth?switch=1&returnTo=${encodeURIComponent(location.pathname+location.search+location.hash)}">切换账户</a></p>`:`<label class="field-label" for="display-name">你的战网 ID</label><input id="display-name" name="name" autocomplete="nickname" maxlength="24" pattern="${escapeHTML(battleTagRules.pattern)}" title="${escapeHTML(battleTagRules.error)}" aria-describedby="battletag-help" required value="${escapeHTML(remembered?.name||'')}" placeholder="例如：小鹿#5210"><p class="field-help" id="battletag-help">完整 ID 为 名字#数字，选手与裁判都需要填写。</p>`;
  return `<section class="entry-screen"><div class="entry-copy"><p class="eyebrow">ZOO BATTLEGROUNDS / LIVE ARENA</p><h1>每一局，<br>都是新的<span>身份。</span></h1><p class="entry-description">八人同场，自由博弈。<br>从选角到结算，在这里一起完成。</p><img class="entry-art" src="assets/illustrations/zoo-illustration.webp" alt="动物园竞技台上的动物群像" width="1536" height="1024"></div><div class="entry-card"><p class="eyebrow muted">WELCOME TO THE ZOO</p><h2>${repair?'补全战网 ID。':account?'登记本次身份。':'先认识一下。'}</h2><p class="form-intro">${repair?'请输入完整战网 ID，席位和参赛记录会继续保留。':account?'选择选手或裁判，返回当前赛事。':'战网 ID 与身份都会记住，下次直接进入。'}</p>${identityNotice?`<p class="field-help" role="status">${escapeHTML(identityNotice)}</p>`:''}<form id="identity-form">${accountMarkup}<fieldset class="identity-options" ${repair?'disabled':''}><legend>本次以什么身份进入？</legend><label class="identity-option"><input type="radio" name="role" value="player" required${selectedRole==='player'?' checked':''}><span><strong>选手</strong><small>入座、选角、发起技能</small></span><i aria-hidden="true"></i></label>${judgeMarkup}</fieldset>${repair?`<input type="hidden" name="role" value="${session.role}">`:''}<button class="button gold full" data-submit type="submit">登记身份</button></form>${demoEntryMarkup({identity:true})}<p class="privacy-note">${account?'账户保持不变，身份可随时切换。':'当前标签页优先恢复名字与身份；首次打开时使用浏览器记忆。'}</p></div></section>`;
}
function roomListMarkup(){
  const historical=hallView==='history';
  const visibleRooms=roomList.filter(item=>(item.phase==='finished')===historical);
  if(historical){
    const pages=Math.max(1,Math.ceil(visibleRooms.length/historyPageSize));
    historyPage=Math.min(Math.max(1,historyPage),pages);
    if(visibleRooms.length){
      const start=(historyPage-1)*historyPageSize;
      const cards=visibleRooms.slice(start,start+historyPageSize).map(r=>{
        const winners=Array.isArray(r.winners)?r.winners:[];
        const winnerMarkup=winners.length?winners.map(w=>`<span class="history-winner-row"><span class="history-winner-name">${escapeHTML(w.name)}</span><strong class="history-winner-score">${escapeHTML(w.score)}<small> 分</small></strong></span>`).join(''):'<span class="history-winner-pending">获胜者待同步</span>';
        return `<button class="room-list-item historical-room-item" data-room="${escapeHTML(r.id)}"><div class="history-card-heading"><span class="room-number">${escapeHTML(r.joinCode||r.id.slice(0,8).toUpperCase())}</span><h3>${escapeHTML(r.title)}</h3><p>已完赛 · ${r.roundNumber||r.plannedRounds} 局已结算</p></div><div class="history-card-winners"><span class="history-winner-label">${winners.length>1?'并列获胜':'最终获胜者'}</span>${winnerMarkup}</div><div class="history-card-footer"><span class="tag history-complete-tag">完整履历</span><span class="text-link">查看履历 →</span></div></button>`;
      }).join('');
      return `<div class="history-room-grid">${cards}</div><nav class="history-pagination" aria-label="历史对局分页"><span class="history-page-summary" role="status">共 ${visibleRooms.length} 场 · ${start+1}–${Math.min(start+historyPageSize,visibleRooms.length)} 场</span><div class="history-page-controls"><button type="button" class="button outline small" data-action="history-page" data-page="${historyPage-1}"${historyPage===1?' disabled':''} aria-label="上一页历史对局">上一页</button><span class="history-page-number">${historyPage} / ${pages}</span><button type="button" class="button outline small" data-action="history-page" data-page="${historyPage+1}"${historyPage===pages?' disabled':''} aria-label="下一页历史对局">下一页</button></div></nav>`;
    }
  }
  if(!visibleRooms.length)return `<div class="empty-state"><span class="empty-symbol">${historical?'∑':'08'}</span><h3>${historical?'好局的故事，留在这里。':'等一个房间，等一场好局。'}</h3><p>${historical?'赛事完赛后自动收录，可回看历局动物与每一项计分。':session?.role==='judge'?'创建赛事后，八名选手即可加入。':'等待裁判创建赛事，或输入房间号加入。'}</p></div>`;
  return visibleRooms.map(r=>`<button class="room-list-item ${historical?'historical-room-item':''}" data-room="${escapeHTML(r.id)}"><div><span class="room-number">${escapeHTML(r.joinCode||r.id.slice(0,8).toUpperCase())}</span><h3>${escapeHTML(r.title)}</h3><p>${historical?'已完赛 · '+(r.roundNumber||r.plannedRounds)+' 局已结算':(phaseLabels[r.phase]||r.phase)+' · 第 '+(r.roundNumber||1)+' 局 / '+r.plannedRounds+' 局'}</p></div>${historical?'<span class="tag history-complete-tag">完整履历</span>':`<span class="room-occupancy"><strong>${r.occupied}</strong> / 8 入座</span>`}<span class="text-link">${historical?'查看履历':'进入房间'}</span></button>`).join('');
}
function historicalLobbyMarkup(){return `<section class="hall-screen history-hall-screen"><div class="page-heading"><div><p class="eyebrow muted">THE ARCHIVE</p><h1>每一场，都有迹可循。</h1></div><p class="heading-description">${escapeHTML(session.name)} · ${session.role==='judge'?'裁判':'选手'}</p></div><section class="panel hall-rooms"><div class="panel-heading"><div><h2>历史对局</h2><p class="panel-description history-hall-description">回看胜利者、历局动物与计分明细。开启加赛的赛事会回到当前房间。</p></div><div class="history-hall-actions"><a class="button outline small" href="/arena" data-hall-view="active">返回赛事大厅</a><button class="button subtle small" data-action="refresh-rooms">刷新</button></div></div><div id="room-list">${roomListMarkup()}</div>${demoEntryMarkup()}</section></section>`;}
function defaultRoomTitle(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'numeric',hourCycle:'h23'}).formatToParts(now).map(part=>[part.type,part.value]));
  const hour=Number(parts.hour),sessionLabel=hour<6?'凌晨场':hour<9?'早间场':hour<12?'上午场':hour<14?'午间场':hour<18?'下午场':hour<22?'晚间场':'深夜场';
  return `动物园大乱斗 ${Number(parts.month)}月${Number(parts.day)}日 ${sessionLabel}`;
}
function lobbyListMarkup(){if(hallView==='history')return historicalLobbyMarkup();return `<section class="hall-screen"><div class="page-heading"><div><p class="eyebrow muted">THE LOBBY</p><h1>好局，从入座开始。</h1></div><p class="heading-description">${escapeHTML(session.name)} · ${session.role==='judge'?'裁判':'选手'}</p></div><div class="hall-grid"><section class="panel hall-rooms"><div class="panel-heading"><h2>赛事房间</h2><button class="button subtle small" data-action="refresh-rooms">刷新</button></div><form id="join-room-form" class="join-room-form"><input name="roomId" aria-label="房间号" placeholder="输入 6 位房间号" required maxlength="40"><button class="button outline" type="submit">加入</button></form><div id="room-list">${roomListMarkup()}</div>${demoEntryMarkup()}</section>${session.role==='judge'||serverInfo.formalCompanion&&!serverInfo.fullCompanionTestOnly?`<section class="panel create-panel"><div class="panel-heading"><h2>创建本次赛事</h2><span class="tag gold-tag">${serverInfo.fullCompanionTestOnly?'裁判＋八人伴侣':serverInfo.formalCompanion?'自动裁判 · 八人即可':'裁判席'}</span></div><form id="create-room-form"><label class="field-label" for="room-title">赛事名字</label><input id="room-title" name="title" value="${escapeHTML(defaultRoomTitle())}" maxlength="50" required><label class="field-label" for="planned-rounds">计划打几局？</label><div class="round-presets"><button type="button" data-rounds="2" class="preset">BO2</button><button type="button" data-rounds="3" class="preset active">BO3</button><button type="button" data-rounds="5" class="preset">BO5</button><label>自定<input id="planned-rounds" name="plannedRounds" type="number" value="3" min="1" max="99" required aria-label="比赛局数"></label></div><details class="score-config-disclosure"><summary><span>第 1–8 名基础积分</span><small>默认 9 / 7 / 6 / 5 / 4 / 3 / 2 / 1</small></summary><div class="score-config">${[9,7,6,5,4,3,2,1].map((n,i)=>`<label><span>${i+1} 名</span><input name="score${i}" aria-label="第 ${i+1} 名积分" type="number" min="-100" max="100" value="${n}" required></label>`).join('')}</div></details>${serverInfo.fullCompanionTestOnly?'<p class="panel-description">真人裁判主持，选手各自连接伴侣；进入房间后可由裁判补齐人机。不计正式成绩。</p>':''}<button class="button gold full" data-submit type="submit">创建八人房间</button></form></section>`:`<aside class="hall-guide"><p class="eyebrow">YOUR NEXT MOVE</p><h2>找到房间，<br>选择一个座位。</h2><p>八人到齐先开席，动物身份凭手气；选禁技能轮番上，最后积分见高低。</p><a class="button outline" href="/manual.html">翻看规则图鉴</a></aside>`}</div></section>`;}
function legacyStepperMarkup(){const index=stages.indexOf(room.phase);return `<ol class="stepper" aria-label="赛事进度">${stages.map((stage,i)=>`<li class="${i===index?'current':i<index?'done':''}" ${i===index?'aria-current="step"':''}><span>${String(i+1).padStart(2,'0')}</span>${phaseLabels[stage]}</li>`).join('')}</ol>`;}
function roundAnimalInfo(round,playerId){
  if(round?.current&&room.phase==='draw'&&room.workflowVersion===2&&!isGodId(playerId)&&drawCardRemaining(playerById(playerId))>0)return {label:'抽签中…',title:'本局身份即将揭晓'};
  if(isGodId(playerId)){
    if(round?.current&&!isJudge()&&!settlementRevealed())return {god:true,label:'上帝',title:'上帝共生 · 进入结算后揭晓'};
    const borrowed=roleById(round?.god?.borrowedRoleId);
    if(!borrowed&&!round?.god)return null;
    const copy=borrowed?.id===7?(round.skills||[]).find(s=>isGodSkill(s)&&s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
    const copied=copy?roleById(copy.payload?.copiedRoleId||round.picks?.[copy.payload?.targetId]):null;
    const animal=copied?`鹦鹉 → ${copied.name}`:borrowed?.id===7?'鹦鹉 · 未复制':borrowed?.name||'未借用';
    const bound=round.god?.boundPlayerId;
    const judgeName=round.godResult?.judgeName||round.god?.judgeName||room.god.name;
    return {god:true,parrot:borrowed?.id===7,label:`上帝 · ${animal}`,title:`${judgeName} · 上帝共生 · ${animal}${bound?` · 共生 ${playerName(bound)}`:' · 尚未绑定共生者'}`,boundName:bound?playerName(bound):'',judgeName};
  }
  const role=roleById(round?.picks?.[playerId]);if(!role)return null;
  const copy=role.id===7?(round.skills||[]).find(s=>!isGodSkill(s)&&s.playerId===playerId&&s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
  const copied=copy?roleById(copy.copiedRoleId||copy.payload?.copiedRoleId||round.picks?.[copy.payload?.targetId]):null;
  if(copy&&!copied)return {parrot:true,label:'鹦鹉 · 已复制',title:'鹦鹉 · 等待同步复制动物'};
  return {parrot:role.id===7,label:copied?`鹦鹉 → ${copied.name}`:role.id===7?'鹦鹉 · 未复制':role.name,title:copied?`鹦鹉复制 ${copied.name} · ${copied.skill}`:`${role.name} · ${role.skill}${role.id===7?'（未确认复制）':''}`};
}
function animalHistoryMarkup(playerId){
  const rounds=room.rounds.map(round=>({...round,current:false}));
  if(!rounds.some(round=>round.number===room.roundNumber)&&(isGodId(playerId)?godPanelAvailable():room.current.picks?.[playerId]))rounds.push({...room.current,number:room.roundNumber,current:true});
  const entries=rounds.map(round=>({round,animal:roundAnimalInfo(round,playerId)})).filter(entry=>entry.animal);
  return entries.length?`<div class="leader-animal-history" aria-label="历局动物身份">${entries.map(({round,animal})=>`<span class="leader-animal ${animal.god?'is-god':''} ${animal.parrot?'is-parrot':''} ${round.current?'current':''}" title="${escapeHTML(`第 ${round.number} 局 · ${animal.title}${round.current?' · 本局':''}`)}"><i>R${round.number}</i><span>${escapeHTML(animal.label)}${animal.boundName?`<small>共生 ${escapeHTML(animal.boundName)}</small>`:''}</span></span>`).join('')}</div>`:'';
}
function profileNameMarkup(name){
  if(room?.demo||!battleTagRules.isValid(name))return escapeHTML(name);
  return `<a class="profile-name-link" href="/p/${encodeURIComponent(name.trim())}" target="_blank" rel="noopener" title="查看 ${escapeHTML(name)} 的个人主页（新窗口）">${escapeHTML(name)}</a>`;
}
function leaderboardMarkup(){
  const players=competitivePeople().filter(person=>person.name).sort(competitionOrder);
  const preview=standingPreviewActive(),hasScores=room.rounds.length||preview;
  return `<aside class="panel scoreboard"><div class="panel-heading"><h2>积分榜</h2><span class="tag">${preview?'含本局结算':'累计积分'}</span></div><p class="scoreboard-meta">已完成 ${room.rounds.length} 局${preview?` · 第 ${room.roundNumber} 局结算中`:''} · BO${room.plannedRounds}</p><p class="standing-rule">同分先比单局最高，再从末局逐局向前比较</p><ol class="leaderboard">${players.filter(p=>p.name).map((p,i)=>{const stats=standingStats(p.id),place=hasScores?competitionPlace(p,players):i+1,tied=!!hasScores&&competitionTied(p,players);return `<li class="${p.kind==='god'?'is-god':''} ${myPlayer()?.id===p.id||p.kind==='god'&&isJudge()&&session.name===room.god.name?'is-me':''}"><span class="leader-rank${place<=3?' is-podium':''}" aria-label="${tied?'并列':''}第 ${place} 名">${String(place).padStart(2,'0')}${tied?'<small>并列</small>':''}</span><div><strong>${profileNameMarkup(globalThis.ZooFormalCompanion?.playerDisplayName(room,p)||p.name)}</strong>${globalThis.ZooFormalCompanion?.playerConnectionMarkup(room,p)||''}<small>${p.kind==='god'?'角色：上帝':`${p.number?`序号 ${p.number}`:isSeated(p)?`座位 ${p.seat}`:'已离场'} ${!isSeated(p)&&p.number?(p.membership==='kicked'?'· 已被移出':'· 已离场'):''}`}</small>${hasScores?`<small class="standing-tiebreak">最高 ${stats.highest??'—'} · 末局 ${stats.last??'—'}</small>`:''}${animalHistoryMarkup(p.id)}</div><b>${stats.total}</b></li>`;}).join('')}</ol>${!players.filter(p=>p.name).length?'<p class="field-help">选手入座后，积分榜会出现在这里。</p>':''}<div class="score-legend">基础积分 <span>${room.baseScores.join(' / ')}</span></div>${godPanelAvailable()?'<p class="god-score-note">上帝同步共生者的完整结算积分，一同参与总榜与最终评定。</p>':''}</aside>`;
}
function roomTitleMarkup(){
  if(isJudge()&&roomNameEditor)return `<form id="rename-room-form" class="room-name-form"><input name="title" value="${escapeHTML(room.title)}" maxlength="80" required aria-label="新的房间名称"><div class="room-name-actions"><button class="button outline small" data-submit type="submit">保存</button><button class="button subtle small" data-action="cancel-room-name" type="button">取消</button></div></form>`;
  return `<div class="room-title-row"><h1>${escapeHTML(room.title)}</h1>${isJudge()?`<button class="name-edit-button" type="button" data-action="edit-room-name" aria-label="编辑房间名称"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>`:''}</div>`;
}
function roomHeaderMarkup(){const joinOrigin=(serverInfo.joinOrigin||'https://web.pinkyudeer.asia').replace(/\/$/,'');const url=`${joinOrigin}${roomURL(room).replace('/arena','/')}`;const archived=[...(room.rounds||[]).flatMap(round=>round.referees||[]),...(room.current?.referees||[])];const auxiliary=[...(room.judges||[]),...(room.phase==='finished'?archived.filter(referee=>referee.role==='auxiliary'):[])].filter((judge,index,all)=>judge.name!==(room.god?.name||room.judgeName)&&all.findIndex(other=>other.name===judge.name)===index);const historical=archived.filter((referee,index,all)=>referee.name&&referee.name!==(room.god?.name||room.judgeName)&&!auxiliary.some(judge=>judge.name===referee.name)&&all.findIndex(other=>other.name===referee.name)===index);const canFinish=isJudge()&&room.roundNumber>=2&&room.rounds.length>0&&room.phase!=='finished';return `<div class="page-heading room-heading"><div><p class="eyebrow muted">ROOM ${escapeHTML(room.joinCode||room.id.slice(0,8).toUpperCase())} <span class="round-label">第 ${room.roundNumber} 局 / ${room.plannedRounds} 局</span></p>${roomTitleMarkup()}<p class="heading-description">${room.god?'角色：上帝':'裁判'} ${profileNameMarkup(room.god?.name||room.judgeName)}${auxiliary.length?` · 辅助裁判 ${auxiliary.map(judge=>profileNameMarkup(judge.name)).join('、')}`:''}${historical.length?` · 已参与裁判 ${historical.map(referee=>profileNameMarkup(referee.name)).join('、')}`:''} · ${isJudge()?'裁判视角':'选手视角'}</p></div><div class="room-sharing"><div class="room-share-actions">${room.demo?'':`<button class="button outline small" data-action="copy-room" data-url="${escapeHTML(url)}">复制加入链接</button>`}${isJudge()?'<button class="button danger small" data-action="confirm-dissolve-room">解散房间</button>':''}${canFinish?'<button class="button danger small" data-action="confirm-finish-match">完赛本局</button>':''}</div><span>${room.demo?'临时演示 · 不计入真实赛事':escapeHTML(url.replace(/^https?:\/\//,''))}</span></div></div>${stepperMarkup()}`;}
function openDissolveDialog(){const dialog=document.getElementById('skill-dialog');dialog.innerHTML=`<form id="room-dissolve-form"><div class="dialog-heading"><div><p class="eyebrow muted">ROOM MANAGEMENT</p><h2 id="skill-dialog-title">解散这个房间？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭解散确认">×</button></div><div class="dialog-body"><p class="panel-description">${escapeHTML(room.title)} 的选手和裁判都会返回赛事大厅。房间及本场赛事记录会被删除，此操作无法撤销。</p></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">保留房间</button><button class="button danger" data-submit type="submit">确认解散</button></div></form>`;enhancePlayerPickers(dialog);dialog.showModal();}
function openFinishMatchDialog(){const dialog=document.getElementById('skill-dialog');const last=room.rounds.at(-1);dialog.innerHTML=`<form id="room-finish-form"><div class="dialog-heading"><div><p class="eyebrow muted">MATCH MANAGEMENT</p><h2 id="skill-dialog-title">完赛本局并结束房间？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭完赛确认">×</button></div><div class="dialog-body"><p class="panel-description">将按上局（第 ${last.number} 局）结算后的累计成绩直接完赛房间。本局进度与未结算成绩不计入结果，无需完成名次登记或技能确认。确认后进入历史对局。</p></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">继续对局</button><button class="button danger" data-submit type="submit">确认完赛房间</button></div></form>`;dialog.showModal();}
function openRestartBetaGameDialog(){
  if(!isJudge()||room.demo||!room.betaTest?.fullCompanionTest||!['pregame','playing'].includes(room.phase))return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="restart-beta-game-form" data-room="${escapeHTML(room.id)}" data-revision="${room.revision}"><div class="dialog-heading"><div><p class="eyebrow muted">COMPANION TEST</p><h2 id="skill-dialog-title">开始下一场测试？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭测试确认">×</button></div><div class="dialog-body"><p class="panel-description">请在炉石上一场结束后操作。当前测试记录将单独保留，动物、座位和已结算积分沿用；战斗、名次及局中技能重新登记。必要的赛前通知需重新确认，然后再开始匹配。</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续当前测试</button><button type="submit" class="button gold" data-submit>保留记录，准备下一场</button></div></form>`;
  dialog.showModal();
}
function seatActionForm(player,restore=false){
  const destinations=Array.from({length:8},(_,i)=>i+1).filter(seat=>restore?!room.players.some(p=>isSeated(p)&&p.seat===seat):seat!==player.seat);
  if(!destinations.length)return '<small class="seat-state">等待空位后回场</small>';
  return `<form class="seat-action-form" data-player="${player.id}" data-restore="${restore?'1':'0'}"><select name="seat" required aria-label="${escapeHTML(player.name)} 的${restore?'回场':'换座'}位置"><option value="">选择${restore?'空位':'座位'}</option>${destinations.map(seat=>{const occupant=room.players.find(p=>isSeated(p)&&p.seat===seat);return `<option value="${seat}">${seat} 号 · ${occupant?escapeHTML(occupant.name)+'（互换）':'空位'}</option>`;}).join('')}</select><button class="button outline small" data-submit type="submit">${restore?'恢复入场':'换座'}</button></form>`;
}
function playerNameMarkup(player,tag='h3',context='seat'){
  const name=globalThis.ZooFormalCompanion?.playerDisplayName(room,player)||player.name;
  const canEdit=!player.testBot&&(isJudge()||myPlayer()?.id===player.id);
  if(canEdit&&nameEditor?.id===player.id&&nameEditor.context===context)return `<form id="rename-${context}-${player.id}" class="rename-form inline-name-form" data-player="${player.id}"><input name="name" value="${escapeHTML(player.name)}" maxlength="24" pattern="${escapeHTML(battleTagRules.pattern)}" title="${escapeHTML(battleTagRules.error)}" aria-label="${escapeHTML(player.name)} 的新名字" autocomplete="off" required><div class="name-edit-actions"><button class="button subtle small" data-submit type="submit">保存名字</button><button class="button subtle small" type="button" data-action="cancel-name">取消</button></div></form>`;
  return `<div class="player-name-row"><${tag} class="player-name" title="${escapeHTML(name)}">${profileNameMarkup(name)}</${tag}>${canEdit?`<button class="name-edit-button" type="button" data-action="edit-name" data-player="${player.id}" data-context="${context}" aria-label="编辑 ${escapeHTML(player.name)} 的名字"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>`:''}</div>`;
}
function vacantSeatRecord(seat){
  if(room.phase==='lobby')return null;
  const key=String(seat),history=room.seatHistory?.[key]||room.seatHistory?.[seat];
  if(history)return history;
  const previous=room.players.find(player=>!isSeated(player)&&Number(player.lastSeat)===Number(seat));
  return previous?{seat,playerId:previous.id,name:previous.name,total:room.totals?.[previous.id]??0,lastRoundScore:null}:null;
}
function seatScoreSummary(previous){
  if(!previous)return '';
  const last=Number.isFinite(previous.lastRoundScore)?`上一局得分 ${previous.lastRoundScore}`:'';
  const total=Number.isFinite(previous.total)&&previous.total!==0?`累计 ${previous.total} 分`:'';
  return [last,total].filter(Boolean).join(' · ')||'暂无线下积分';
}
function openSeatInheritanceDialog(seat,previous){
  const dialog=document.getElementById('skill-dialog');
  if(!dialog||!previous)return;
  dialog.innerHTML=`<form id="seat-inheritance-form" data-seat="${seat}" data-player="${escapeHTML(previous.playerId||'')}"><div class="dialog-heading"><div><p class="eyebrow muted">SEAT RECOVERY</p><h2 id="skill-dialog-title">继承 ${seat} 号席位？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭入座确认">×</button></div><div class="dialog-body"><p class="panel-description">这里之前是 <strong>${escapeHTML(previous.name||'上一位选手')}</strong> 的位置。${seatScoreSummary(previous)}。</p><p class="field-help">确认后，你会接续这个席位的赛事成绩，帮助完成后续操作；从下一局起按你的战网 ID 记录。</p><label class="checkbox-row"><input type="checkbox" name="confirm" required><span>我确认继承该席位并继续比赛</span></label></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>确认继承并入座</button></div></form>`;
  dialog.showModal();
}
function seatsMarkup(drawn=false){
  const mine=myPlayer(),demoPlayer=room.demo?.mode==='player';
  const registered=demoPlayer?mine:session.role==='player'?room.players.find(p=>p.id===ownedPlayerId||(!ownedPlayerId&&p.name===session.name)):null;
  const canJoin=demoPlayer?room.phase==='lobby'&&room.demo.guide?.step==='seats':session.role==='player'&&(registered?.membership!=='kicked');
  return `<div class="seat-grid ${drawn?'drawn-seats':''}">${Array.from({length:8},(_,i)=>{
    const seat=i+1,p=room.players.find(x=>isSeated(x)&&x.seat===seat),previous=!p?vacantSeatRecord(seat):null,own=!!p&&p.id===mine?.id;
    const returning=!!registered&&canJoin&&room.phase!=='finished';
    const replacementAllowed=!!previous&&canJoin&&(!registered||registered.id===previous.playerId)&&((room.phase==='lobby')||(room.phase==='ban'&&!Object.keys(room.current.bans||{}).length&&!Object.keys(room.current.picks||{}).length));
    let body;
    if(drawn)body=`<strong class="draw-number">${p?.number||'—'}</strong>${p?playerNameMarkup(p):previous?`<h3>${escapeHTML(previous.name)}</h3><p>等待新选手继承</p>`:'<h3>等待入座</h3>'}`;
    else if(!p&&isJudge()&&!room.demo&&room.phase==='lobby')body=`${previous?`<h3>${escapeHTML(previous.name)}</h3><p class="seat-vacancy-note">已离座 · ${escapeHTML(seatScoreSummary(previous))}</p>`:''}<form class="seat-edit-form" data-seat="${seat}"><input name="name" placeholder="选手名字" maxlength="24" aria-label="座位 ${seat} 的选手名字" required><button class="button subtle small" data-submit type="submit">保存</button></form>`;
    else body=p?`${playerNameMarkup(p)}<p>${own?'你已入座':'已有选手登记'}</p>`:previous?`<h3>${escapeHTML(previous.name)}</h3><p class="seat-vacancy-note">已离座 · ${escapeHTML(seatScoreSummary(previous))}</p>`:'<h3>等待入座</h3><p>准备好，一起开局</p>';
    let actions='';
    if(isJudge()&&p&&!room.demo)actions+=seatActionForm(p)+`<button class="button danger small" data-submit data-action="kick-player" data-player="${p.id}" aria-label="踢出 ${escapeHTML(p.name)}">踢出</button>`;
    if(mine&&!own)actions+=`<button class="button outline small" data-submit data-action="move-seat" data-seat="${seat}" aria-label="${p?'与 '+escapeHTML(p.name)+' 互换座位':'换到 '+seat+' 号座位'}">${p?'互换座位':'换到这里'}</button>`;
    if(!mine&&!p&&canJoin&&(returning||replacementAllowed||(!previous&&room.phase==='lobby')))actions+=`<button class="button outline small" data-submit data-action="join-seat" data-seat="${seat}" aria-label="在 ${seat} 号座位${returning?'重新':''}入座">${returning?'返回此席位':previous?'继承并入座':'在此入座'}</button>`;
    if(own)actions+=`<button class="button subtle small" data-submit data-action="leave-player">离场</button>`;
    return `<article class="seat-card ${p?.name?'occupied':'vacant-seat'} ${own?'is-me':''}" style="--i:${i}" ${playerBattleTagCopyMarkup(p)}>${playerBattleTagHintMarkup(p)}<div class="seat-top"><span class="seat-label">SEAT ${String(seat).padStart(2,'0')}</span>${own?'<span class="tag gold-tag">我</span>':p?.number&&!drawn?`<span class="tag">序号 ${p.number}</span>`:''}</div>${body}${actions?`<div class="seat-actions">${actions}</div>`:''}</article>`;
  }).join('')}</div>`;
}
function awayPlayersMarkup(){
  const away=room.players.filter(p=>!isSeated(p)&&!Number.isInteger(p.lastSeat));
  if(!away.length)return '';
  return `<div class="away-list">${away.map(p=>`<article class="away-player"><div>${playerNameMarkup(p,'strong','away')}<small class="membership-status ${p.membership==='kicked'?'kicked':''}">${p.membership==='kicked'?'已被移出':'已离场'} · 参赛记录保留</small></div>${isJudge()?seatActionForm(p,true):''}</article>`).join('')}</div>`;
}
function roomMembershipMarkup(){
  if(room.phase==='lobby')return '';
  const registered=session.role==='player'?room.players.find(p=>p.id===ownedPlayerId||(!ownedPlayerId&&p.name===session.name)):null;
  const returning=!!registered&&!isSeated(registered)&&registered.membership!=='kicked'&&room.phase!=='finished';
  const available=Array.from({length:8},(_,index)=>index+1).filter(seat=>!room.players.some(p=>isSeated(p)&&p.seat===seat));
  const preferred=available.includes(registered?.lastSeat)?registered.lastSeat:available[0];
  const recovery=returning?`<div class="membership-recovery"><p class="membership-note">你的参赛记录已保留，重新入座后继续使用原来的序号、角色和积分。${preferred?'':'目前没有空位，请联系裁判安排。'}</p>${preferred?`<button class="button gold" data-submit data-action="join-seat" data-seat="${preferred}">重新入座</button>`:''}</div>`:'';
  return `<details class="panel seat-manager" ${membershipExpanded||returning?'open':''}><summary><strong>座位与出入</strong><span class="tag">${room.players.filter(isSeated).length} / 8 在座</span></summary><div class="seat-manager-body"><p class="seat-manager-note">换到空位或与他人互换；序号、角色和积分随选手保留。</p>${registered?.membership==='kicked'?'<p class="membership-note">你已被裁判移出，需要裁判恢复入场后再入座。</p>':recovery}${seatsMarkup()}${awayPlayersMarkup()}${room.players.some(p=>!isSeated(p))?'<p class="membership-note">离场选手的比赛记录继续保留，后续操作可由裁判代办。</p>':''}</div></details>`;
}
function legacySeatPhaseMarkup(){const count=room.players.filter(isSeated).length,ready=count===8;return `<section class="panel phase-panel seat-phase ${ready?'is-roster-ready':''}"><div class="panel-heading"><div><p class="eyebrow muted">TAKE YOUR SEAT</p><h2>八个座位，一场好局。</h2></div></div>${stageProgressMarkup({label:ready?'等待裁判开始游戏':'等待选手入座',count,total:8,help:ready?'八名选手已入座，由裁判确认开始本局赛前流程。':'选手到齐后，由裁判确认开始本局流程。',state:ready?'ready':'waiting',className:'seat-progress',ariaLabel:'选手入座进度'})}<p class="panel-description">${isJudge()?'选手可用各自电脑加入，你可以登记名单、安排换座或踢出选手。':'选择空位入座；入座后可换到空位、与他人互换，或主动离场。'}</p>${seatsMarkup()}<div class="phase-actions">${isJudge()?`<button class="button gold" data-action="draw" data-submit ${count!==8?'disabled':''}>随机抽签 1–8 序号</button>`:`<p class="waiting-note">${myPlayer()?'你已准备就绪，等待裁判抽签。':'先入座，才能参与本次赛事。'}</p>`}</div></section>`;}
function legacyDrawPhaseMarkup(){return `<section class="panel phase-panel"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW</p><h2>序号已揭晓。</h2></div></div>${stageProgressMarkup({label:"等待裁判确认",count:room.players.filter(player=>player.number).length,total:8,help:"序号已揭晓，等待裁判确认开始禁用。",state:"pending",className:"draw-progress",ariaLabel:"序号抽签进度"})}<p class="panel-description">按 1–8 号选手依次禁用 1 位动物角色，完成后随机分配本局身份。</p>${seatsMarkup(true)}<div class="phase-actions">${isJudge()?`<button class="button outline" data-action="draw" data-submit>重新抽签</button><button class="button gold" data-action="begin_ban" data-submit>确认序号，开始禁用</button>`:'<p class="waiting-note">等待裁判确认抽签结果。</p>'}</div></section>`;}
function stageProgressMarkup({label,count,total,help='',state='waiting',className='',ariaLabel='',valueText='',symbol='',action=''}){
  const numeric=count!==undefined&&total!==undefined;
  const maximum=numeric?Math.max(0,Number(total)||0):0,completed=numeric?Math.max(0,Math.min(maximum,Number(count)||0)):0;
  const percent=maximum?completed/maximum*100:100;
  return `<div class="stage-progress ${className} is-${state}" role="status" aria-live="polite" aria-atomic="true"><div class="stage-progress-main"><div class="stage-progress-heading"><span>${escapeHTML(label)}</span>${numeric?`<strong>${completed}<small> / ${maximum}</small></strong>`:symbol?`<strong aria-hidden="true">${escapeHTML(symbol)}</strong>`:''}</div>${numeric?`<div class="stage-progress-track" role="progressbar" aria-label="${escapeHTML(ariaLabel||label)}" aria-valuemin="0" aria-valuemax="${Math.max(1,maximum)}" aria-valuenow="${maximum?completed:1}" aria-valuetext="${escapeHTML(valueText||`${completed} / ${maximum}`)}"><i style="width:${percent}%"></i></div>`:''}${help?`<p>${escapeHTML(help)}</p>`:''}</div>${action?`<div class="stage-progress-actions">${action}</div>`:''}</div>`;
}
function roundReviewProgressState(){
  // Other players receive redacted requests. Only judges can derive the full
  // review queue; a public progress hint must never infer readiness from it.
  const blockers=isJudge()?postgameBlockers():[];
  return {blockers,label:blockers.length?'等待裁判核对':'等待裁判确认',state:'pending',help:isJudge()?blockers.length?blockers.join(' · '):room.phase==='settlement'?'本局积分与技能明细已公开，确认后保存结算。':'登记与协作已完成，由裁判确认下一步。':'由裁判核对登记与协作后确认下一步。'};
}
function draftProgressMarkup({isBan,order,completeCount,allDone,advanceLabel}){
  const crowd=!isBan&&crowdPickState();
  if(crowd){
    const count=crowd.players.length-crowd.waiting.length,ready=allDone&&!crowd.waiting.length;
    const help=ready?'全员已就绪，等待裁判进入赛前准备。':'先选择动物查看技能，再点击准备就绪；确认前可改选或取消就绪。';
    return stageProgressMarkup({label:ready?'等待裁判确认':'等待确认',count,total:crowd.players.length,help,state:ready?'ready':'waiting',className:'ban-progress pick-progress crowd-pick-progress',ariaLabel:'众选准备进度',valueText:`${count} / ${crowd.players.length} 名选手已准备就绪`,action:isJudge()?`<button class="button gold" data-action="advance" data-submit ${allDone?'':'disabled'}>${advanceLabel}</button>`:crowdPickReadyMarkup()});
  }
  const label=isBan?'禁用':'选角',total=order.length;
  const help=allDone?`所有${isBan?'禁用':'身份'}已选齐，由裁判统一确认。`:isBan?room.roundNumber===1?'每人选 1 位，选择即提交。':'两名选手各选 4 位，选择即提交。':room.current.draftWorkflowVersion===3?'前三位身份已锁定，其余五人同时选择，低名次优先。':'八人同时选择，低分选手保留优先权。';
  return stageProgressMarkup({label:allDone?'等待裁判确认':`等待${label}`,count:completeCount,total,help,state:allDone?'ready':'waiting',className:isBan?'ban-progress':'ban-progress pick-progress',ariaLabel:`${label}选择进度`,valueText:`${completeCount} / ${total} 名选手已${isBan?'选满禁用':'选择身份'}`,action:isJudge()?`<button class="button gold" data-action="advance" data-submit ${allDone?'':'disabled'}>${advanceLabel}</button>`:''});
}
function sequentialDraft(){return room?.workflowVersion===2&&Number(room.current?.draftWorkflowVersion||room.settings?.draftWorkflowVersion||2)>=3;}
function crowdPickState(){
  if(!room||room.phase!=='pick'||room.roundNumber<2||!sequentialDraft())return null;
  const players=room.players.filter(player=>!(room.current.lockedPickIds||[]).includes(player.id));
  const ready=player=>{const value=room.current.pickReady?.[player.id];return !!room.current.picks[player.id]&&!!value&&value.roundNumber===room.roundNumber&&value.roleId===room.current.picks[player.id];};
  return {players,waiting:players.filter(player=>!ready(player)),ready};
}
function crowdPickReadyMarkup(){
  const state=crowdPickState();if(!state)return '';
  const player=myPlayer(),participant=!isJudge()&&player&&state.players.some(item=>item.id===player.id),confirmed=participant&&state.ready(player);
  return participant?`<button type="button" class="button ${confirmed?'outline':'gold animal-ready-button'}" data-action="confirm-pick-animal" data-ready="${!confirmed}" data-submit${busy?` data-busy-was-disabled="${room.current.picks[player.id]?'0':'1'}"`:''} ${busy||!room.current.picks[player.id]?'disabled':''}>${confirmed?'取消就绪':'准备就绪 ✓'}</button>`:'';
}
async function confirmPickAnimal(ready=true){
  const state=crowdPickState(),player=myPlayer();
  if(busy||isJudge()||!state||!player||!state.players.some(item=>item.id===player.id)||!room.current.picks[player.id])return;
  await act('confirm_pick_animal',{playerId:player.id,draftRound:room.roundNumber,expectedRoleId:room.current.picks[player.id],ready},ready?'已准备就绪，等待裁判进入赛前准备':'已取消就绪，可以继续选择');
}
async function openCrowdPickAdvanceDialog(){
  const state=crowdPickState();if(busy||!isJudge()||!state)return;
  if(!room.players.every(player=>room.current.picks[player.id])){toast('请完成所有选角后继续',true);return;}
  if(!state.waiting.length){await act('advance',{},'本局角色安排已同步');return;}
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="crowd-pick-advance-form" data-room="${escapeHTML(room.id)}" data-round="${room.roundNumber}" data-waiting="${escapeHTML(JSON.stringify(state.waiting.map(player=>player.id)))}"><div class="dialog-heading"><div><p class="eyebrow muted">THE PICK / FINAL CHECK</p><h2 id="skill-dialog-title">仍有选手未准备就绪</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭众选检查">×</button></div><div class="dialog-body"><p>以下 ${state.waiting.length} 位选手尚未就绪：</p><ul>${state.waiting.map(player=>`<li>${escapeHTML(player.name)}</li>`).join('')}</ul><p>强制下一步将确认现有动物选择，进入赛前准备。是否继续？</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续等待</button><button type="submit" class="button gold" data-submit>强制下一步</button></div></form>`;
  dialog.showModal();
}
async function submitCrowdPickAdvance(form){
  if(busy||!isJudge())return;
  const state=crowdPickState();
  if(!state||room.id!==form.dataset.room||room.roundNumber!==Number(form.dataset.round)){document.getElementById('skill-dialog').close();toast('本局流程已变化，请重新检查众选准备。',true);return;}
  const expected=JSON.parse(form.dataset.waiting),waiting=state.waiting.map(player=>player.id);
  if(expected.length!==waiting.length||expected.some(id=>!waiting.includes(id))){document.getElementById('skill-dialog').close();toast('众选准备状态已变化，请重新检查。',true);return;}
  if(await act('advance',{skipPickReadyPlayerIds:expected},'已确认当前选择，进入赛前准备'))document.getElementById('skill-dialog').close();
}
function stageDraftTurnId(){return room?.phase==='ban'&&sequentialDraft()?(room.current.banOrder||[]).find(id=>!room.current.banConfirmed?.[id])||null:null;}
function draftRosterOrder(){return [...new Set([...(room.current.pickOrder||[]),...(room.current.banOrder||[]),...room.players.map(player=>player.id)])];}
function draftPlayerStatusMarkup(id){
  const player=playerById(id);
  return player&&(player.connected===false||['left','kicked'].includes(player.membership))?`<small class="draft-membership-status">${player.membership==='kicked'?'已被移出':'离线'} · 裁判可代选</small>`:'';
}
function sortedDraftAnimals(){
  const sequential=sequentialDraft(),staged=room.phase==='ban'&&sequential,locked=room.current.lockedPickIds||[];
  const picked=new Set(Object.entries(room.current.picks).filter(([id])=>!sequential||locked.includes(id)).map(([,role])=>Number(role)));
  const banned=new Set(Object.entries(room.current.bans).filter(([id])=>!staged||room.current.banConfirmed?.[id]).flatMap(([,values])=>values));
  const bucket=role=>banned.has(role.id)?2:picked.has(role.id)?1:0;
  return [...roomAnimalRoles()].sort((a,b)=>bucket(a)-bucket(b));
}
function stageDraftAnimalMarkup(role,{activeId,canAct,picked,bans}){
  const ownerId=Object.entries(room.current.picks).find(([,value])=>Number(value)===role.id)?.[0];
  const banOwner=Object.entries(room.current.bans).find(([,values])=>values.includes(role.id))?.[0];
  const chosen=picked===role.id,banned=!!banOwner,blocked=!!ownerId&&ownerId!==activeId||!!banOwner&&banOwner!==activeId;
  const label=banOwner?`${playerName(banOwner)} · 禁用`:ownerId?`${playerName(ownerId)} · 选择`:'';
  const status=chosen?'本局身份':banned?'已禁用':ownerId?'已被选择':'可选择';
  const abilityId=`draft-ability-${room.roundNumber}-${role.id}`;
  return `<div class="animal-choice animal-platform is-draft-static ${ownerId&&!banned?'is-draft-raised':'is-draft-sunk'} ${banned?'is-draft-banned':''} ${canAct&&!blocked&&!banned?'is-draft-selectable':''}" data-animal="${role.id}" data-arena-flip="draft-${role.id}">${label?`<span class="draft-owner ${ownerId===activeId||banOwner===activeId?'is-own':''}">${escapeHTML(label)}</span>`:''}<button class="animal-option ${chosen?'selected':''} ${blocked?'unavailable':''}" type="button" data-role="${role.id}" data-draft="stage" data-player="${activeId||''}" aria-pressed="${chosen}" aria-label="选择 ${role.name}" ${!canAct||blocked?'disabled':''}><span class="arena-card-stage" data-flip-stage><span class="arena-card-turn"><span class="arena-card-face arena-card-front"><span class="animal-index">${String(role.id).padStart(2,'0')}</span><strong>${role.name}</strong><small>${role.skill}</small><span class="draft-skill-intro">${escapeHTML(role.effect)}</span><span class="draft-skill-timing">${role.when}</span></span><span id="${abilityId}" class="arena-card-face arena-card-back" aria-hidden="true" inert><span class="arena-card-scroll"><strong>${role.name} · ${role.skill}</strong><span class="draft-skill-rules">${escapeHTML(role.rules||role.brief)}</span>${role.note?`<small>${escapeHTML(role.note)}</small>`:''}</span></span></span></span><span class="animal-state">${status}</span></button>${canAct&&!blocked?`<button type="button" class="stage-ban-button" data-action="stage-ban-role" data-role="${role.id}" data-player="${activeId}" aria-label="${bans.includes(role.id)?'撤回禁用':'禁用'} ${role.name}">${bans.includes(role.id)?'撤回禁用':'禁用'}</button>`:''}<button class="arena-flip-button draft-flip-button" type="button" data-flip-control data-flip-label="${role.name}的技能" aria-label="查看 ${role.name}的技能" aria-expanded="false" aria-controls="${abilityId}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button></div>`;
}
function stageDraftPhaseMarkup(){
  const order=room.current.banOrder,activeId=stageDraftTurnId();
  const step=order.indexOf(activeId),rank=8-step,required=step+1,picked=room.current.picks[activeId]||null,bans=room.current.bans[activeId]||[];
  const canAct=!!activeId&&(isJudge()||myPlayer()?.id===activeId),completed=order.filter(id=>room.current.banConfirmed?.[id]).length,ready=!!picked&&bans.length===required;
  const confirm=canAct?`<button class="button gold" type="button" data-action="confirm-stage-draft" data-player="${activeId}" data-submit ${ready?'':'disabled'}>确认选择与禁用，${step===2?'进入其余五人选角':'交给第 '+(rank-1)+' 名'}</button>`:'';
  return `<section class="panel phase-panel draft-pick-phase draft-stage-phase ${canAct&&ready?'is-draft-ready':''}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAFT / ROUND ${String(room.roundNumber).padStart(2,'0')}</p><h2>先选一个，再留下变数。</h2></div></div>${stageProgressMarkup({label:`等待第 ${rank} 名选禁`,count:completed,total:3,help:`${playerName(activeId)} · 选 1 个动物，禁用 ${required} 个；确认后轮到下一位。`,ariaLabel:'顺序选禁进度',action:confirm})}<ol class="turn-order" aria-label="本局选禁顺序">${order.map((id,i)=>`<li data-draft-player="${id}" class="${room.current.banConfirmed?.[id]?'completed':id===activeId?'active':''}"><span class="number-chip">${8-i}</span><strong>${escapeHTML(playerName(id))}</strong>${draftPlayerStatusMarkup(id)}<small class="draft-player-choice">${room.current.picks[id]?`选择 ${escapeHTML(roleById(room.current.picks[id])?.name||'')}`:'等待选择'}</small><small class="draft-player-bans">禁用 ${(room.current.bans[id]||[]).length} / ${i+1}${room.current.banConfirmed?.[id]?' · 已确认':''}</small></li>`).join('')}<li class="crowd-step"><span class="number-chip">众</span><strong>众选</strong><small>其余五人同时选择</small></li></ol><div class="draft-mouse-guide"><strong><span class="draft-pointer-hint">左键禁用动物 · 右键选择动物</span><span class="draft-touch-hint">点击左下角禁用按钮禁用，点击其他区域选择</span></strong><p><span class="draft-pointer-hint">再次左键可撤回禁用；再次右键可撤回选择。也可点卡片下方“禁用”，键盘用 Shift＋Enter。</span><span class="draft-touch-hint">再次点击已选动物可撤回选择；点击“撤回禁用”可取消禁用。</span></p></div><div class="turn-banner"><div><span class="eyebrow muted">第 ${rank} 名先手</span><strong>${escapeHTML(playerName(activeId))} · 选 1，禁 ${required}</strong></div><p>${canAct?'完成后点击确认；确认前可以调整。':'等待这名选手完成选择与禁用。'}</p></div><div class="draft-animal-grid">${sortedDraftAnimals().map(role=>stageDraftAnimalMarkup(role,{activeId,canAct,picked,bans})).join('')}</div><div class="phase-actions"><span class="selection-count">身份 <strong>${picked?1:0}</strong> / 1 · 禁用 <strong>${bans.length}</strong> / ${required}</span>${confirm}</div><p class="field-help">第 8 名选 1 禁 1 → 第 7 名选 1 禁 2 → 第 6 名选 1 禁 3，随后其余五人一起选择。已确认的动物锁定；可选动物排在前面，已选动物其次，已禁用动物最后。</p></section>`;
}
async function updateStageDraft(button,ban=false){
  if(busy||!sequentialDraft()||room.phase!=='ban')return;
  const playerId=button.dataset.player;if(playerId!==stageDraftTurnId()||!(isJudge()||myPlayer()?.id===playerId))return;
  const id=Number(button.dataset.role),required=room.current.banOrder.indexOf(playerId)+1,selected=room.current.picks[playerId]||null,selection=new Set(room.current.bans[playerId]||[]);
  let roleId=selected;
  if(ban){if(selection.has(id))selection.delete(id);else if(selection.size>=required){toast(`本阶段最多禁用 ${required} 个，先撤回一个禁用`,true);return;}else selection.add(id);if(roleId===id)roleId=null;}
  else{roleId=selected===id?null:id;selection.delete(id);}
  await act('stage_draft',{playerId,roleId,roles:[...selection],confirmed:false});
}
function stageDraftClickBans(event){
  // Keyboard activation selects; touch and pen use the explicit ban button.
  if(event.detail===0)return false;
  if(event.pointerType)return event.pointerType==='mouse';
  return !matchMedia('(hover: none), (pointer: coarse)').matches;
}
function legacyDraftPhaseMarkup(){
  const isBan=room.phase==='ban', order=isBan?room.current.banOrder:room.current.pickOrder;
  const crowd=!isBan&&crowdPickState();
  const required=room.roundNumber===1?1:4;
  const done=id=>isBan?(room.current.bans[id]?.length||0)===required:!!room.current.picks[id];
  const locked=room.current.lockedPickIds||[],selectionOrder=!isBan&&room.current.draftWorkflowVersion===3?order.filter(id=>!locked.includes(id)):order;
  const myId=myPlayer()?.id,pendingId=selectionOrder.find(id=>!done(id));
  const activeId=isJudge()?(editingPlayerId&&selectionOrder.includes(editingPlayerId)?editingPlayerId:pendingId||selectionOrder[0]):myId;
  const displayOrder=draftRosterOrder();
  const canAct=!!activeId&&selectionOrder.includes(activeId)&&(isJudge()||activeId===myId);
  selectionKey=`${room.roundNumber}:${room.phase}:${activeId}`;
  banSelection=new Set(room.current.bans[activeId]||[]);
  const othersBans=Object.entries(room.current.bans).filter(([id])=>!isBan||id!==activeId).flatMap(([,ids])=>ids);
  const selectedRole=room.current.picks[activeId], allDone=selectionOrder.length>0&&selectionOrder.every(done);
  const completeCount=selectionOrder.filter(done).length;
  const banAdvanceLabel=room.roundNumber===1?(room.workflowVersion===2?'确认禁用，进入抽签':'确认禁用，分配角色'):'确认禁用，进入选角';
  const progress=draftProgressMarkup({isBan,order:selectionOrder,completeCount,allDone,advanceLabel:isBan?banAdvanceLabel:'确认选角，准备比赛'});
  return `<section class="panel phase-panel ${isBan?'draft-ban-phase':'draft-pick-phase'}"><div class="panel-heading"><div><p class="eyebrow muted">${isBan?'THE BAN':'THE PICK'} / ROUND ${String(room.roundNumber).padStart(2,'0')}</p><h2>${isBan?(room.roundNumber===1?'一起禁用，留下新的变数。':'后两名同时禁用，各选四位。'):'一起选择，低分优先。'}</h2></div></div>${progress}
    <ol class="turn-order" aria-label="本局完整参赛名单">${displayOrder.map((id,i)=>`<li data-draft-player="${id}" class="${done(id)&&(!crowd||locked.includes(id)||crowd.ready(playerById(id)))?'completed':id===activeId?'active':''}"><span class="number-chip">${playerById(id)?.number||i+1}</span><strong>${escapeHTML(playerName(id))}</strong>${draftPlayerStatusMarkup(id)}<small>${isBan?!selectionOrder.includes(id)?'本阶段无需禁用':(room.current.bans[id]||[]).map(x=>roleById(x)?.name).join(' · ')+(done(id)?' · 已选择':room.current.bans[id]?.length?` · ${room.current.bans[id].length} / ${required}`:'等待禁用'):done(id)?(roleById(room.current.picks[id])?.name||'')+(crowd&&!locked.includes(id)?crowd.ready(playerById(id))?' · 已就绪':' · 待准备':''):'等待选择'}</small></li>`).join('')}</ol>
    <div class="turn-banner"><div><span class="eyebrow muted">${allDone?crowd&&crowd.waiting.length?'等待选手准备':'选择已完成':isBan?'同时禁用':'按累计积分保留优先权'}</span><strong>${allDone?crowd&&crowd.waiting.length?'选中动物后，请准备就绪':'等待裁判确认下一步':isBan?'先选先占，每个动物只归一人':'所有人均可选择，低分可以抢选'}</strong></div>${isJudge()?`<label>操作选手<select data-player-picker id="draft-player" aria-label="操作选手">${selectionOrder.map(id=>`<option value="${id}" ${id===activeId?'selected':''}>${escapeHTML(playerName(id))}${playerById(id)?.connected===false||['left','kicked'].includes(playerById(id)?.membership)?'（离线，裁判代选）':''}</option>`).join('')}</select></label>`:`<p>${canAct?(isBan?`选满 ${required} 位即提交，可随时改选`:'优先级更高时，可以选择他人已选动物'):isBan?'本局由累计第 7、8 名禁用':'入座后才能选择'}</p>`}</div>
    <div class="draft-animal-grid">${(room.current.draftWorkflowVersion===3?sortedDraftAnimals():isBan?roomAnimalRoles():[...roomAnimalRoles()].sort((a,b)=>Number(othersBans.includes(a.id))-Number(othersBans.includes(b.id)))).map(r=>{
      const ownerId=Object.entries(isBan?room.current.bans:room.current.picks).find(([id,value])=>isBan?value.includes(r.id):value===r.id)?.[0];
      const higherPick=ownerId&&ownerId!==activeId&&(locked.includes(ownerId)||order.indexOf(ownerId)<order.indexOf(activeId));
      const unavailable=isBan?!!ownerId&&ownerId!==activeId:othersBans.includes(r.id)||!!higherPick;
      const chosen=isBan?banSelection.has(r.id):selectedRole===r.id;
      return draftAnimalMarkup(r,{chosen,unavailable,canAct,isBan,activeId,othersBans,ownerId});
    }).join('')}</div>
    ${isBan&&canAct?`<div class="phase-actions"><span class="selection-count">已选择 <strong id="ban-count">${banSelection.size}</strong> / ${required}</span><p class="field-help">${done(activeId)?'已提交，等待裁判统一确认。':'选满后即可等待裁判统一确认。'}</p></div>`:!isBan&&isJudge()?`<div class="phase-actions"><button class="button gold" data-action="advance" data-submit ${!allDone?'disabled':''}>确认选角，准备比赛</button></div>`:''}
    <p class="field-help">${isBan?'点击动物即可占用或释放，名字实时同步；其他人不能禁用你已占用的动物。选满即提交，进入下一阶段前均可改选，无需个人确认。':'所有人同时选择。累计积分较低者可挤走较高分者的选择，被挤出的选手需要重新选；同分先比个人最高单局结算分，再从末局逐局向前比较；全部一致时按抽签序号优先。'}</p></section>`;
}
function playerOptions(selected='',exclude=[],emptyLabel='选择选手'){return `<option value="" data-player-option>${escapeHTML(emptyLabel)}</option>`+room.players.filter(p=>p.name&&!exclude.includes(p.id)).map(p=>`<option value="${p.id}" ${p.id===selected?'selected':''}>${escapeHTML(p.name)}</option>`).join('');}
function skillUsage(requests,roleId){const limit=Number(roleId)===10?3:[8,9].includes(Number(roleId))?2:1;const uses=requests.filter(request=>(request.kind||request.payload?.mode)!=='copy'&&request.status!=='rejected');const approved=uses.filter(request=>request.status==='approved').length;return {limit,approved,remaining:Math.max(0,limit-uses.length),exhausted:approved>=limit};}
function skillUsageLabel(usage){return usage.limit>1?`已经发动 ${usage.approved} / ${usage.limit}`:'已经发动';}
function lineupSkillState(playerId,original){
  const requests=(room.current.skills||[]).filter(s=>!isGodSkill(s)&&s.playerId===playerId);
  const pending=requests.find(s=>s.status==='pending'), used=requests.find(s=>s.status==='approved'&&(s.kind||s.payload?.mode)!=='copy');
  const copied=original?.id===7?requests.find(s=>s.status==='approved'&&(s.kind||s.payload?.mode)==='copy'):null;
  const copiedRoleId=copied?.copiedRoleId||copied?.payload?.copiedRoleId;
  const effective=copiedRoleId?roleById(copiedRoleId)||original:original;
  const privateView=isJudge()||myPlayer()?.id===playerId;
  const publicState=room.current.skillStates?.[playerId];
  if(room.phase==='pregame'&&room.formalCompanion?.pregameReady?.declinedPlayerIds?.includes(playerId))return {status:'not-required',label:'本局不发动',effective,detail:'本人已确认不发动尚未申报的赛前技能。'};
  const postState=room.phase==='postgame'?room.current.postgamePreparation?.participants.find(person=>person.id===playerId):null;
  if(postState?.status==='waiting')return {status:'idle',label:'等待发动',effective,detail:privateView?effective?.when||'':'发动详情仅本人和裁判可见。'};
  if(postState?.status==='pending')return {status:'pending',label:'待裁判确认',effective,detail:privateView&&pending?requestSummary(pending):''};
  if(Number(effective?.id)===2){const rank=room.current.rankings.indexOf(playerId)+1;return {status:rank>=4?'approved':'not-required',label:publicState?.label||(!rank?'淘汰时自动生效':rank<=3?'前 3 名不生效':'已生效'),effective,detail:privateView?effective?.brief||'':''};}
  if(isPassiveRole(effective?.id))return {status:['playing','postgame','settlement','finished'].includes(room.phase)?'approved':'not-required',label:['playing','postgame','settlement','finished'].includes(room.phase)?'已生效':'无需发动',effective,detail:'自动被动技能，进入游戏时生效，无需申报。'};
  if(!privateView&&publicState)return {...publicState,effective,detail:'发动详情仅本人和裁判可见。'};
  if(pending)return {status:'pending',label:'待裁判确认',effective,detail:privateView?requestSummary(pending):''};
  if(room.phase==='pregame'&&requests.some(request=>collaborationAcknowledgementMissing(request).length))return {status:'pending',label:'等待目标确认收到',effective,detail:privateView?'裁判已收到申请，等待相关选手确认通知。':''};
  if(used){const usage=skillUsage(requests,effective?.id);return {status:'approved',label:privateView?skillUsageLabel(usage):'已经发动',effective,detail:privateView?requests.filter(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy').map(requestSummary).join('；'):''};}
  if(Number(effective?.id)===15)return {status:'not-required',label:'进入对局自动生效',effective,detail:privateView?'进入对局后由裁判确认已提醒全场，再自动生效。':''};
  const stage=skillPhase(), isStage=skillStages(effective?.id).includes(stage);
  const rank=room.current.rankings.indexOf(playerId)+1;
  const canUse=isStage&&!(effective?.id===2&&rank>0&&rank<4);
  const label=canUse?['pregame','postgame'].includes(room.phase)?'等待发动':'未发动':'无需发动';
  return {status:canUse?'idle':'not-required',label,effective,detail:privateView?requests.at(-1)?.judgeNote||effective?.when||'':''};
}
function nextEliminationRank(rankings=room?.current?.rankings||[]){
  for(let index=7;index>=0;index--)if(!rankings[index])return index+1;
  return 0;
}
function canRecordElimination(){return room?.demo?.mode!=='auto'&&room?.phase==='playing'&&(isJudge()||!!myPlayer());}
async function recordElimination(playerId){
  if(busy||eliminationRecording||!canRecordElimination()||room.current.rankings.includes(playerId)||!playerById(playerId))return;
  const targetRoomId=room.id;
  const demoActionId=demoClient.beginAction?.();
  eliminationRecording=playerId;setBusy(true);render();
  try{
    // Use the refreshed snapshot's revision, so a concurrent result cannot be
    // replaced even if an SSE update arrives between the read and this write.
    const snapshot=(await api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room;
    if(room?.id!==targetRoomId)return;
    acceptRoom(snapshot,true);
    if(snapshot.phase!=='playing'||!canRecordElimination())return;
    if(snapshot.current.rankings.includes(playerId)){toast('这名选手的名次已登记，已同步最新结果。');return;}
    const rank=nextEliminationRank(snapshot.current.rankings);if(rank<2)return;
    const result=await api(`/api/rooms/${encodeURIComponent(targetRoomId)}/actions`,{type:'record_elimination',revision:snapshot.revision,playerId});
    if(room?.id===targetRoomId){acceptRoom(result.room,true);const actualRank=result.room.current.rankings.indexOf(playerId)+1;toast(`${playerName(playerId)} · 第 ${actualRank} 名已登记${result.room.current.autoWinnerId?'，最后一位选手自动登记为第 1 名':''}`);}
  }catch(error){
    if(error.status===409&&room?.id===targetRoomId){
      try{acceptRoom((await api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room,true);}catch{}
      toast('名次刚有变化，已同步最新结果；请核对后重新点击。',true);
    }else if(error.status===403&&error.message==='请先以选手身份加入本房间'&&room?.id===targetRoomId&&myPlayer()){
      needsOwnershipRecovery=true;toast('另一个页面已接管此选手，请恢复当前页操作权后再登记。',true);
    }else toast(error.message,true);
  }finally{eliminationRecording=null;setBusy(false);render();demoClient.endAction?.(demoActionId,room);}
}
function eliminationOrderKey(rankings=room.current.rankings){return rankings.slice(1).map(id=>id||'').join(',');}
function openEliminationDialog(playerId){
  if(busy||eliminationRecording||!canRecordElimination())return;
  const rank=room.current.rankings.indexOf(playerId)+1,player=playerById(playerId);if(rank<2||!player)return;
  const order=room.current.rankings.slice(1).filter(Boolean).reverse(),dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="elimination-edit-form" data-room="${room.id}" data-round="${room.roundNumber}" data-player="${playerId}" data-order="${escapeHTML(eliminationOrderKey())}"><div class="dialog-heading"><div><p class="eyebrow muted">ELIMINATION / CORRECTION</p><h2 id="skill-dialog-title">${escapeHTML(player.name)} · 修正出局</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭出局修正">×</button></div><div class="dialog-body"><p class="panel-description">目前登记为第 ${rank} 名。可撤回本次出局，或调整已登记选手的出局次序。</p><label class="field-label" for="elimination-order">调整出局顺序</label><select id="elimination-order" name="rank" required>${order.map((id,index)=>`<option value="${8-index}" ${id===playerId?'selected':''}>第 ${8-index} 名 · 第 ${index+1} 位出局${id!==playerId?' · '+escapeHTML(playerName(id)):''}</option>`).join('')}</select><p class="field-help">调整顺序时，中间选手的名次会依次顺移。撤回后，其后选手前移，自动登记的胜者重新回到场上。</p></div><div class="dialog-actions"><button type="button" class="button danger" data-action="undo-elimination" data-player="${playerId}" data-submit>撤回出局</button><button type="button" class="button outline" data-action="close-dialog">取消</button><button type="submit" class="button gold" data-submit>保存出局顺序</button></div></form>`;
  dialog.showModal();
}
async function reviseElimination(form,undo=false){
  if(busy||eliminationRecording||!canRecordElimination())return;
  const playerId=form.dataset.player,targetRoomId=form.dataset.room,targetRound=Number(form.dataset.round),order=form.dataset.order,rank=Number(form.elements.rank.value);
  if(room?.id!==targetRoomId||room.roundNumber!==targetRound)return;
  const demoActionId=demoClient.beginAction?.();
  eliminationRecording=playerId;setBusy(true);
  try{
    const snapshot=(await api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room;
    if(room?.id!==targetRoomId)return;
    acceptRoom(snapshot,true);
    if(snapshot.phase!=='playing'||room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();toast('本局已进入下一阶段，出局记录不能在此修改。',true);return;}
    if(eliminationOrderKey(snapshot.current.rankings)!==order){document.getElementById('skill-dialog').close();toast('出局顺序刚有变化，已同步最新结果；请重新选择。',true);return;}
    const result=await api(`/api/rooms/${encodeURIComponent(targetRoomId)}/actions`,{type:undo?'undo_elimination':'move_elimination',revision:snapshot.revision,playerId,...(undo?{}:{rank})});
    if(room?.id===targetRoomId){acceptRoom(result.room,true);document.getElementById('skill-dialog').close();toast(undo?`${playerName(playerId)} 已撤回出局，其后名次同步前移`:'出局顺序已更新，相关名次同步顺移');}
  }catch(error){
    if(error.status===409&&room?.id===targetRoomId){try{acceptRoom((await api(`/api/rooms/${encodeURIComponent(targetRoomId)}`)).room,true);}catch{}document.getElementById('skill-dialog').close();toast('出局记录刚有变化，请核对后重新修改。',true);}
    else toast(error.message,true);
  }finally{eliminationRecording=null;setBusy(false);render();demoClient.endAction?.(demoActionId,room);}
}
function lineupBindingMarkup(playerId){
  const partners=[...new Set((room.current.duckBindings||[]).filter(binding=>Array.isArray(binding.playerIds)&&binding.playerIds.includes(playerId)).flatMap(binding=>binding.playerIds.filter(id=>id!==playerId)))];
  if(!partners.length)return '';
  return `<div class="lineup-binding-list" aria-label="鸳鸯绑定关系">${partners.map(id=>`<span class="lineup-binding" title="已确认的鸳鸯联动 · 其他技能、反弹与裁判修正先结算，最后平分发动局的最终得分"><svg class="binding-heart" viewBox="0 0 20 20" width="13" height="13" aria-hidden="true"><path d="M10 16.4 3.8 10.8C-.8 6.4 5.8.6 10 5.6c4.2-5 10.8.8 6.2 5.2L10 16.4Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>绑定 · <strong>${escapeHTML(playerName(id))}</strong></span></span>`).join('')}</div>`;
}
function skillDescriptionMarkup(role,{className='',includeNote=true}={}){
  const classAttribute=className?` class="${escapeHTML(className)}"`:'';
  if(Number(role?.id)===12){
    return `<p${classAttribute}>赛前给一名玩家赋予本局反弹，可选自己。动物技能加减分反向，指定场内效果反转。给自己时无额外积分；给他人时，分享反转后积分变化的一半（可加可减），每次有效场内反转 +0.5 分。</p><p class="${className?escapeHTML(className)+' ':''}skill-rule-reference">具体以<a class="skill-rules-link" href="/manual.html#reflection-rules" target="_blank" rel="noopener">角色图鉴 · 臭鼬反弹 · 逐动物规则表</a>为准。</p>`;
  }
  return `${String(role?.rules||role?.brief||'本局尚未选择身份。').split('\n').map(line=>`<p${classAttribute}>${escapeHTML(line)}</p>`).join('')}${includeNote&&role?.note?`<small>${escapeHTML(role.note)}</small>`:''}${role?.interactions?.length?`<p class="skill-rule-reference"><a class="animal-interaction-link" href="/manual.html#animal-interaction-${escapeHTML(role.id)}" target="_blank" rel="noopener">${escapeHTML(role.name)} · 动物交互补充说明 ↗</a></p>`:''}`;
}
function playerBattleTagCopyMarkup(player){
  if(!player||!['lobby','draw','pregame'].includes(room?.phase))return '';
  if(player.testBot&&room.betaTest?.enabled===true&&player.betaIdentityRound!==room.roundNumber)return '';
  return `data-copy-player-id="${escapeHTML(player.id)}" tabindex="0" title="点击卡片空白区域复制选手战网ID：${escapeHTML(player.name)}"`;
}
function playerBattleTagHintMarkup(player){return playerBattleTagCopyMarkup(player)?'<span class="player-battletag-hint" aria-hidden="true">点击卡片空白区域复制选手战网ID</span>':'';}
async function copyPlayerBattleTag(playerId){
  const player=playerById(playerId);
  if(!player||!['lobby','draw','pregame'].includes(room?.phase))return;
  if(player.testBot&&room.betaTest?.enabled===true&&player.betaIdentityRound!==room.roundNumber)return;
  if(!battleTagRules.isValid(player.name)){toast('这位选手尚未填写完整战网 ID，请先补全。',true);return;}
  const name=player.name.trim();
  try{
    if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(name);
    else{
      const field=document.createElement('textarea'),active=document.activeElement;
      field.value=name;field.setAttribute('readonly','');field.style.cssText='position:fixed;left:-9999px;top:0;';document.body.append(field);
      try{field.select();if(!document.execCommand('copy'))throw new Error('copy unavailable');}finally{field.remove();active?.focus?.({preventScroll:true});}
    }
    toast(`已复制 ${name}`);
  }catch{toast('无法写入剪贴板，选手战网 ID：'+name,true);}
}
function lineupMarkup(){
  const playing=room.phase==='playing',postgame=room.phase==='postgame',drawing=room.phase==='draw'&&room.workflowVersion===2,nextRank=nextEliminationRank(),canRecord=canRecordElimination();
  const postParticipants=postgame?postgamePreparationState().participants:[];
  const help=playing?`<p class="lineup-elimination-help">${canRecord?nextRank>1?`按出局顺序点击卡片，下一位登记第 ${nextRank} 名。`:'名次已齐，等待裁判确认完赛。':'名次由裁判或已入座选手登记，结果实时同步。'}第 2 名出局后自动登记胜者；再次点击已出局卡片，可撤回或调整顺序。悬停仍可翻面查看技能。</p>`:'';
  return `${help}<div class="playing-lineup">${[...room.players].filter(p=>p.name).sort((a,b)=>drawing?a.seat-b.seat:a.number-b.number).map((p,i)=>{
    const displayName=globalThis.ZooFormalCompanion?.playerDisplayName(room,p)||p.name;
    const original=roleById(room.current.picks[p.id]);const state=lineupSkillState(p.id,original);const effective=state.effective;
    const copied=effective&&effective.id!==original?.id;
    const binding=lineupBindingMarkup(p.id);
    const rank=room.current.rankings.indexOf(p.id)+1,available=playing&&canRecord&&!rank&&nextRank>1,correctable=playing&&canRecord&&rank>1;
    const placed=playing&&rank>0;
    const liveState=playing?rank>1?'is-lineup-eliminated':'is-lineup-alive':'';
    const postState=postParticipants.find(person=>person.id===p.id),needsPost=postgame&&postState?.status==='waiting';
    const statusLabel=postgame&&postState?.required?postState.status==='waiting'?'等待局后申报 / 登记':postState.status==='pending'?'等待裁判确认':'局后已确认':state.label;
    const refreshing=drawing&&animalRefreshRemaining(p)>0,rolling=drawing&&(refreshing||drawCardRemaining(p)>0);
    const needsPre=room.phase==='pregame'&&['等待发动','待裁判确认'].includes(state.label),preCue=needsPre?pregameCueClass(state.label):postgame?postgameCueClass(postState?.status):'';
    const fixedState=playing?'':postgame?needsPost?'is-lineup-raised':'is-lineup-sunk':rolling||needsPre?'is-lineup-sunk':'is-lineup-raised';
    const recordLabel=correctable?'撤回 / 调整出局':`登记出局 · 第 ${nextRank} 名`;
    const flipped=!rolling&&(arenaPinnedFlips.has(`lineup-${p.id}`)||arenaHoveredFlips.has(`lineup-${p.id}`));
    return `<article class="lineup-card animal-platform ${flipped?'is-flipped':''} ${myPlayer()?.id===p.id?'is-me':''} ${binding?'is-duck-bound':''} ${playing?'is-live-lineup':''} ${postgame?'is-postgame-lineup':''} ${rank===1?'is-lineup-winner':''} ${liveState} ${fixedState} ${drawing?rolling?'is-draw-rolling':'is-draw-revealed':''} ${needsPre?'needs-pregame-skill':''} ${needsPost?'needs-postgame-skill':''} ${preCue} ${available?'can-record-elimination':correctable?'can-correct-elimination':''} ${eliminationRecording===p.id?'is-recording-elimination':''}" ${rolling?`data-draw-player="${p.id}" ${refreshing?'data-draw-refresh="true"':''}`:''} ${available||correctable?`data-elimination-player="${p.id}"`:''} ${playing?`aria-busy="${eliminationRecording===p.id}"`:''} data-animal="${rolling?0:original?.id||0}" data-arena-flip="lineup-${p.id}" style="--i:${i}" ${playerBattleTagCopyMarkup(p)} aria-label="${escapeHTML(displayName)} · ${rolling?refreshing?'正在刷新':'正在抽签':(original?.name||'未选身份')+' · '+statusLabel}${playing||postgame?rank?' · 第 '+rank+' 名已登记':' · 未登记名次':''}">
      ${playerBattleTagHintMarkup(p)}
      ${available||correctable?'<span class="elimination-card-cue" aria-hidden="true"></span>':''}
      ${preCue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}
      <header class="lineup-card-heading"><span class="number-chip" ${rolling&&!refreshing?'data-draw-number':''}>${rolling&&!refreshing?'—':p.number}</span><div class="lineup-player">${playerNameMarkup(p,'strong','lineup')}</div></header>
      <div class="arena-card-stage" ${rolling?'':'data-flip-stage'}><div class="arena-card-turn">
        <div class="arena-card-face arena-card-front">${placed?`<div class="lineup-placement"><span class="lineup-placement-label">${rank===1?'本局名次':'出局名次'}</span><strong class="lineup-placement-number" aria-label="第 ${rank} 名">${String(rank).padStart(2,'0')}</strong><span class="lineup-placement-state">${rank===1?'本局胜者':'已出局'}</span><small class="lineup-placement-animal">${escapeHTML(original?.name||'动物身份')}${copied?` · 复制 ${escapeHTML(effective.name)}`:''}</small></div>`:rolling?'<span class="animal-face-label">你的新身份即将落位</span><div class="draw-role-window"><strong class="lineup-animal-name" data-draw-name>正在随机</strong><small class="lineup-animal-skill" data-draw-skill>随机抽取剩余动物</small></div><p class="draw-roulette-note">每一次停下，都是新的可能。</p>':`<span class="animal-face-label">本局身份</span><strong class="lineup-animal-name">${original?.name||'—'}</strong><small class="lineup-animal-skill">${effective?.skill||''}${copied?` · 复制 ${effective.name}`:''}</small><p class="lineup-animal-effect">${escapeHTML(effective?.effect||'等待本局身份')}</p>`}</div>
        <div id="ability-${p.id}" class="arena-card-face arena-card-back" aria-hidden="true" inert>${rolling?'':`<div class="arena-card-scroll" tabindex="0"><strong>${effective?.name||'动物身份'} · ${effective?.skill||'技能'}</strong>${skillDescriptionMarkup(effective)}<small class="arena-skill-detail">${escapeHTML(state.detail)}</small></div>`}</div>
      </div></div>
      ${binding}
      ${playing||postgame?`<div class="lineup-elimination"><span class="lineup-result-state">${rank===1?'第 1 名 · 胜者':rank?`第 ${rank} 名 · 已出局`:'仍在场上'}</span>${available||correctable?`<button type="button" class="lineup-eliminate-button" data-action="${correctable?'edit-elimination':'record-elimination'}" data-player="${p.id}" data-submit aria-label="${escapeHTML(displayName)}：${recordLabel}" ${busy||eliminationRecording?'disabled':''} ${busy?`data-busy-was-disabled="${eliminationRecording?'1':'0'}"`:''}>${eliminationRecording===p.id?'正在登记…':recordLabel}<span aria-hidden="true">${correctable?'↶':'↘'}</span></button>`:needsPost&&myPlayer()?.id===p.id?`<button type="button" class="postgame-skill-button" data-action="${[18,24].includes(effective?.id)?'view-postgame-combat':'open-skill'}">${[18,24].includes(effective?.id)?'登记局后结果':'发动局后技能'} ↗</button>`:''}</div>`:''}
      <footer class="lineup-card-footer"><span class="lineup-skill-status skill-state ${rolling?'drawing':postgame&&postState?.required?postState.status:state.status}">${drawing?rolling?refreshing?'刷新中…':'抽签中…':'身份已揭晓':statusLabel}</span>${rolling?'':`<button type="button" class="arena-flip-button" data-flip-control data-flip-label="${escapeHTML(displayName)}的技能" aria-label="查看 ${escapeHTML(displayName)}的技能" aria-expanded="false" aria-controls="ability-${p.id}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button>`}</footer>
    </article>`;
  }).join('')}</div>`;
}
function draftAnimalMarkup(r,{chosen,unavailable,canAct,isBan,activeId,othersBans,ownerId}){
  const abilityId=`draft-ability-${room.roundNumber}-${r.id}`;
  const status=isBan?ownerId?`已由 ${playerName(ownerId)} 禁用`:'可禁用':chosen?'本局身份':othersBans.includes(r.id)?'已禁用':ownerId?`已由 ${playerName(ownerId)} 选择${unavailable?'':' · 可优先抢选'}`:r.effect;
  const claimed=!!ownerId||!isBan&&othersBans.includes(r.id);
  const banned=isBan&&claimed||!isBan&&othersBans.includes(r.id);
  const raised=isBan?!claimed:!!ownerId&&!banned;
  return `<div class="animal-choice animal-platform is-draft-static ${raised?'is-draft-raised':'is-draft-sunk'} ${banned?'is-draft-banned':''} ${!isBan&&canAct&&!unavailable?'is-draft-selectable':''}" data-animal="${r.id}" data-arena-flip="draft-${r.id}">
    ${ownerId?`<span class="draft-owner ${ownerId===activeId?'is-own':''}">${escapeHTML(playerName(ownerId))}${isBan?' · 禁用':' · 选择'}</span>`:''}
    <button type="button" class="animal-option ${chosen?'selected':''} ${unavailable?'unavailable':''}" data-role="${r.id}" data-draft="${isBan?'ban':'pick'}" data-player="${activeId||''}" aria-pressed="${chosen}" aria-label="${isBan?'禁用':'选择'} ${r.name}" ${!canAct||unavailable?'disabled':''}>
      <span class="arena-card-stage" ${!isBan?'data-flip-stage':''}><span class="arena-card-turn">
        <span class="arena-card-face arena-card-front"><span class="animal-index">${String(r.id).padStart(2,'0')}</span><strong>${r.name}</strong><small>${r.skill}</small><span class="draft-skill-intro">${escapeHTML(r.effect)}</span><span class="draft-skill-timing">${r.when}</span></span>
        <span id="${abilityId}" class="arena-card-face arena-card-back" aria-hidden="true" inert><span class="arena-card-scroll"><strong>${r.name} · ${r.skill}</strong><span class="draft-skill-rules">${escapeHTML(r.rules||r.brief)}</span>${r.note?`<small>${escapeHTML(r.note)}</small>`:''}</span></span>
      </span></span><span class="animal-state">${escapeHTML(status)}</span>
    </button>
    <button class="arena-flip-button draft-flip-button" type="button" data-flip-control data-flip-label="${r.name}的技能" aria-label="查看 ${r.name}的技能" aria-expanded="false" aria-controls="${abilityId}"><span class="flip-button-label">详情</span><span aria-hidden="true">↻</span></button>
  </div>`;
}
function setArenaFlip(card,shown){
  if(card.dataset.drawPlayer)shown=false;
  card.classList.toggle('is-flipped',shown);
  for(const [selector,hidden] of [['.arena-card-front',shown],['.arena-card-back',!shown]]){
    const face=card.querySelector(selector);if(!face)continue;face.inert=hidden;face.setAttribute('aria-hidden',String(hidden));
  }
  const control=card.querySelector('[data-flip-control]');
  if(control){control.setAttribute('aria-expanded',String(shown));control.setAttribute('aria-label',`${shown?'收起':'查看'} ${control.dataset.flipLabel}`);if(shown)control.setAttribute('aria-describedby',control.getAttribute('aria-controls'));else control.removeAttribute('aria-describedby');control.querySelector('.flip-button-label').textContent=shown?'收起':'详情';}
}
function restoreArenaFlips(){app.querySelectorAll('[data-arena-flip]').forEach(card=>setArenaFlip(card,arenaPinnedFlips.has(card.dataset.arenaFlip)||arenaHoveredFlips.has(card.dataset.arenaFlip)));}
function clearArenaHoverOutside(target){
  if(!arenaHoveredFlips.size)return;
  const stage=target?.closest?.('[data-flip-stage]'),hovered=stage?.closest('[data-arena-flip]');
  const key=hovered&&!hovered.querySelector('.inline-name-form')?hovered.dataset.arenaFlip:null;
  // Detached faces can send a late pointerout after a render. Check the next
  // real pointer position instead, without turning transient hover into a pin.
  const exited=new Set();
  for(const previous of arenaHoveredFlips)if(previous!==key){arenaHoveredFlips.delete(previous);exited.add(previous);}
  if(!exited.size)return;
  app.querySelectorAll('[data-arena-flip]').forEach(card=>{
    if(exited.has(card.dataset.arenaFlip))setArenaFlip(card,arenaPinnedFlips.has(card.dataset.arenaFlip));
  });
}
function scrollLineupSkill(event){
  if(!['pregame','playing'].includes(room?.phase)||event.ctrlKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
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
function ownEffectiveRole(){const id=myPlayer()?.id;if(!id)return null;const original=roleById(room.current.picks[id]);if(original?.id!==7)return original;const copied=(room.current.skills||[]).find(x=>!isGodSkill(x)&&x.playerId===id&&x.status==='approved'&&x.kind==='copy');return copied?.payload?.copiedRoleId?roleById(copied.payload.copiedRoleId):original;}
function godRequests(){return (room.current.skills||[]).filter(isGodSkill);}
function godEffectiveRole(){const original=roleById(room.current.god?.borrowedRoleId);if(original?.id!==7)return original;const copy=godRequests().find(request=>request.status==='approved'&&(request.kind||request.payload?.mode)==='copy');return copy?roleById(copy.payload?.copiedRoleId)||original:original;}
function godSkillAllowed(roleId){
  if(isPassiveRole(roleId))return false;
  if(!['pregame','playing','postgame'].includes(room.phase))return false;
  if(!room.current.god?.boundPlayerId&&!(room.roundNumber===1&&room.phase==='pregame'&&skillStages(roleId).includes('pre')))return false;
  if(room.phase==='postgame'&&room.current.postgamePreparation)return !!room.current.postgamePreparation.participants.find(person=>person.id===room.god?.id)?.required;
  return room.workflowVersion!==2?room.phase==='playing':skillStages(roleId).includes(skillPhase());
}
function godEffectStartRound(){return room.current.god?.effectStartRound||(room.roundNumber===1?9:1);}
function godAliveKey(){return `${room.id}:${room.roundNumber}`;}
function godAliveIds(){const key=godAliveKey();if(!godAliveDrafts.has(key))godAliveDrafts.set(key,Array(8).fill(''));return godAliveDrafts.get(key);}
function syncGodAliveChoices(form){const ids=[...form.querySelectorAll('[data-god-alive]')].map(select=>select.value);godAliveDrafts.set(godAliveKey(),ids);for(const [index,select] of [...form.querySelectorAll('[data-god-alive]')].entries())select.innerHTML=playerOptions(ids[index],ids.filter((id,i)=>id&&i!==index),'选择仍在场的选手');}
function godPanelAvailable(){
  if(!room?.god)return false;
  // In the original workflow, draw happens before the first round's BAN.
  if(room.phase==='draw')return room.workflowVersion===2;
  return ['pick','pregame','playing','postgame','settlement','finished'].includes(room.phase);
}
function refereeSeatsMarkup(){
  const scorer=room.god?.name||room.judgeName;
  const auxiliary=[...(room.judges||[]),...(room.rounds||[]).flatMap(round=>round.referees||[]).filter(referee=>referee.role==='auxiliary'),...(room.current?.referees||[]).filter(referee=>referee.role==='auxiliary')].filter((judge,index,all)=>judge.name!==scorer&&all.findIndex(other=>other.name===judge.name)===index);
  const canTransfer=isJudge()&&!!room.god;
  return `<section class="panel referee-seats"><div class="referee-seats-heading"><h2>裁判席</h2><span>不占选手座位</span></div><ul class="referee-seat-list" aria-label="本房间裁判"><li class="referee-seat-primary"><span>角色：上帝</span><strong>${profileNameMarkup(scorer)}</strong></li>${auxiliary.map((judge,index)=>`<li><span>辅助裁判${room.phase!=='finished'&&!(room.judges||[]).some(member=>member.name===judge.name)?' · 已参与':''}</span><div class="referee-name-row"><strong>${profileNameMarkup(judge.name)}</strong>${canTransfer&&(room.judges||[]).some(member=>member.name===judge.name)?`<span class="referee-crown-control"><button class="referee-crown-button" type="button" data-action="transfer-god" data-judge-name="${escapeHTML(judge.name)}" data-submit aria-label="移交上帝身份给 ${escapeHTML(judge.name)}" aria-describedby="referee-transfer-${index}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 4.5 4L12 4l4.5 6L21 6l-2 12H5L3 6Z"/><path d="M5 21h14"/></svg></button><span class="action-tooltip" id="referee-transfer-${index}" role="tooltip">移交上帝身份</span></span>`:''}</div></li>`).join('')}</ul></section>`;
}
function availableGodRoles(){
  const chosen=new Set(Object.values(room.current.picks)),banned=new Set(Object.values(room.current.bans).flat());
  return roomAnimalRoles().filter(role=>!banned.has(role.id)&&(role.id===12||!chosen.has(role.id)));
}
function godPanelMarkup(){
  if(!godPanelAvailable())return '';
  const state=room.current.god||{};
  const postPerson=room.phase==='postgame'?postgamePreparationState().participants.find(person=>person.id===room.god?.id):null;
  if(!isJudge()&&!settlementRevealed()){
    const status={...(room.current.skillStates?.[room.god.id]||{status:'unused',label:'未发动'})};
    if(postPerson?.status==='unnecessary'){status.status='not-required';status.label='无需发动';}
    else if(postPerson?.status==='waiting'){status.status='unused';status.label='等待发动';}
    const cue=pregameCueClass(status.label)||postgameCueClass(postPerson?.status);
    return `<section class="panel god-panel ${cue}">${cue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}<div class="panel-heading"><div><p class="eyebrow muted">GOD / THE NINTH COMPANION</p><h2>上帝 · 共生</h2></div><span class="tag god-tag">${escapeHTML(room.god.name)}</span></div><span class="skill-state ${status.status}">${status.label}</span><p class="panel-description">共生安排与技能详情由裁判保密，进入本局结算后揭晓。</p></section>`;
  }
  const original=roleById(state.borrowedRoleId),effective=godEffectiveRole(),requests=godRequests();
  const pending=requests.some(r=>r.status==='pending'),usage=skillUsage(requests,effective?.id),used=usage.exhausted;
  const ready=room.players.length===8&&room.players.every(p=>room.current.picks[p.id]);
  const locked=requests.some(r=>r.status!=='rejected');
  const canChoose=ready&&(room.phase==='pregame'||room.workflowVersion===2&&room.roundNumber===1&&room.phase==='draw'||room.workflowVersion!==2&&room.phase==='playing')&&!locked;
  const available=availableGodRoles();
  const allowed=!!effective&&godSkillAllowed(effective.id);
  const publicStatus=room.current.skillStates?.[room.god.id];
  const passive=isPassiveRole(effective?.id),awaitingReceipt=room.phase==='pregame'&&requests.some(request=>collaborationAcknowledgementMissing(request).length);
  const status=Number(effective?.id)===2?publicStatus?.label||'淘汰时自动生效':passive?['playing','postgame','settlement','finished'].includes(room.phase)?state.boundPlayerId?'已生效':'等待第 8 回合绑定':'自动被动，无需发动':postPerson?.status==='unnecessary'?'无需发动':pending?'待裁判确认':awaitingReceipt?'等待目标确认收到':usage.approved?skillUsageLabel(usage):publicStatus?.label||(allowed?'等待发动':['pregame','postgame'].includes(room.phase)?'无需发动':'未发动');
  const cue=pregameCueClass(status)||postgameCueClass(postPerson?.status);
  const firstRound=room.roundNumber===1;
  const firstRule=firstRound?`首局第 8 回合开始时自动绑定完整八人排名末位，包含已淘汰选手；第 ${godEffectStartRound()} 回合起生效，前 8 回合的效果不生效。`:'第二局起赛前自动绑定累计总积分末位。';
  const selection=canChoose?`<form id="god-role-form" class="god-role-form"><label><span>本局借用动物</span><select name="roleId" required><option value="">选择动物技能</option>${available.map(r=>`<option value="${r.id}" ${r.id===original?.id?'selected':''}>${escapeHTML(r.name)} · ${escapeHTML(r.skill)}</option>`).join('')}</select></label><button type="submit" class="button outline" data-submit>${original?'更新借用技能':'确认借用技能'}</button></form>`:'';
  const firstBinding=firstRound&&!state.boundPlayerId&&room.phase==='playing';
  const automaticBinding=room.formalCompanion?.enabled&&!room.formalCompanion.simulated&&room.formalCompanion.acceptedSources>0;
  const bindingForm=firstBinding?`<form id="god-bind-form" class="god-bind-form"><div class="god-bind-heading"><h3>第 8 回合 · 补录完整八人末位</h3></div><p class="field-help">仅在缺少可靠采集证据时，补录第 8 回合开始时完整八人排名的最后一名，包含此前已淘汰的选手。</p><label class="god-bind-field" for="god-bound-player">完整八人末位选手</label><div class="god-bind-controls"><select id="god-bound-player" name="playerId" data-no-player-random required>${playerOptions('',[],'选择完整八人排名最后一名')}</select><button class="button gold" type="submit" data-submit>补录共生者</button></div></form>`:'';
  const binding=firstBinding&&automaticBinding?`<p class="notice-card god-binding-automatic">服务器将根据首局第 8 回合开始时的完整八人排名自动绑定共生者，包含已淘汰选手，无需主动确认；技能仍从第 9 回合起生效。</p><details class="god-binding-fallback"><summary>采集证据不足时由裁判补录</summary>${bindingForm}</details>`:bindingForm;
  const ability=original?`<div class="god-ability"><div><span class="skill-state ${pending?'pending':used?'approved':'idle'}">${status}</span><p>${escapeHTML(effective?.brief||original.brief)}</p><small>${firstRule}</small></div>${isJudge()&&!passive?`<button class="button gold" data-action="open-god-skill" ${pending||used||!allowed?'disabled':''}>${pending?'待裁判确认':used?'技能次数已用完':allowed?(usage.approved?'再次发动共生技能':'发动共生技能'):status}</button>`:''}</div><details class="god-skill-rule"><summary>${escapeHTML(effective?.name||original.name)} · 完整技能</summary>${skillDescriptionMarkup(effective||original,{includeNote:false})}</details>`:'';
  return `<section class="panel god-panel ${original?'god-animal-panel':''} ${cue}" ${original?`data-animal="${original.id}"`:''}>${cue?'<span class="pregame-card-cue" aria-hidden="true"></span>':''}<div class="panel-heading"><div><p class="eyebrow muted">GOD / THE NINTH COMPANION</p><h2>上帝 · 共生</h2></div><span class="tag god-tag">${escapeHTML(room.god.name)}</span></div><p class="panel-description">开局前借用未被 BAN 的动物能力；臭鼬可重复借用，其余动物须未被选用。技能主体为共生者，上帝共享其完整结算积分。</p><div class="god-summary"><div><span>借用能力</span>${original?`<span class="god-animal-tag" data-animal="${original.id}">${escapeHTML(effective?.name||original.name)} · ${escapeHTML(effective?.skill||original.skill)}</span>`:'<strong>等待赛前选择</strong>'}</div><div><span>本局共生者</span><strong>${state.boundPlayerId?escapeHTML(playerName(state.boundPlayerId)):firstRound?'第 8 回合完整八人末位（含已淘汰）':'累计总积分末位'}</strong></div></div>${selection}${binding}${ability}<p class="god-footnote">${settlementRevealed()?'本局共生安排与技能已公开。':'共生安排与技能详情在进入结算前只向本房间裁判展示。'} <a href="/manual.html#god-role">查看角色规则 ↗</a></p></section>`;
}
function skillStatusMarkup(status){return `<span class="skill-state ${status}">${({pending:'待裁判确认',approved:'已经发动',rejected:'已退回'})[status]||status}</span>`;}
function requestSummary(r){
  if(Number(r.payload?.copiedRoleId||r.roleId)===13&&r.visibility!=='status'&&r.payload){const hits=r.payload.hits?.length?r.payload.hits:[r.payload];return hits.map(hit=>`第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名 · ${hit.targetId?'毒液目标：'+playerName(hit.targetId):'等待确认毒液目标'}`).join('；');}
  if(Number(r.payload?.copiedRoleId||r.roleId)===14&&(r.kind||r.payload?.mode)!=='copy')return r.payload?.predictions?.length?'火眼金睛：名次竞猜已保存，每猜中一人 +1 分。':'火眼金睛：请登记八名选手各自的不重复最终名次。';
  if(Number(r.payload?.copiedRoleId||r.roleId)===12&&r.payload?.targetId)return `反弹对象：${playerName(r.payload.targetId)} · 本局反转动物技能加减分与指定场内效果。`;
  return r.status!=='rejected'&&r.runtimeEffect?.reflectionCount&&r.runtimeEffect.summary?r.runtimeEffect.summary:r.summary||`${roleById(r.roleId)?.name||'角色'} · ${roleById(r.roleId)?.skill||'技能'}${r.payload?.targetId?` / ${playerName(r.payload.targetId)}`:''}`;
}
function openSkunkTargetDialog(requestId){const request=room.current.skills.find(item=>item.id===requestId),effective=Number(request?.payload?.copiedRoleId||request?.roleId);if(!isJudge()||request?.status!=='approved'||effective!==12||!request.payload?.targetId)return;const options=skillTargetPlayerOptions(12,request.payload,request.payload.targetId,[],'选择反弹对象');const dialog=document.getElementById('skill-dialog');dialog.innerHTML=`<form id="skunk-target-edit-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">SKUNK / REFLECTION TARGET</p><h2 id="skill-dialog-title">更改臭鼬反弹目标</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭目标修改窗口">×</button></div><div class="dialog-body"><p class="panel-description">已确认的臭鼬技能只允许裁判更改反弹对象。更改后，本局反转效果与结算明细会按新目标重新计算。</p><label class="field-label" for="skunk-target-id">反弹对象</label><select id="skunk-target-id" name="targetId" required>${options}</select><p class="field-help">熊受到巨型免疫，不能作为反弹对象。</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存反弹对象</button></div></form>`;enhancePlayerPickers(dialog);dialog.showModal();}
function legacySkillCenterMarkup(){const player=myPlayer();const ownRole=player?roleById(room.current.picks[player.id]):null;const effective=ownEffectiveRole();const ownRequests=(room.current.skills||[]).filter(s=>!isGodSkill(s)&&s.playerId===player?.id&&s.status!=='rejected');const ownPending=ownRequests.some(s=>s.status==='pending');const usage=skillUsage(ownRequests,effective?.id||ownRole?.id),completed=usage.exhausted;const targets=(room.current.skills||[]).filter(s=>s.status!=='rejected'&&(s.targetIds?.includes(player?.id)||s.payload?.targetId===player?.id));const requests=room.current.skills||[];return `<section class="panel skill-center"><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES</p><h2>技能协作台</h2></div><span class="tag">${requests.filter(r=>r.status==='approved').length} 项已确认</span></div>${ownRole?`<div class="role-skill"><div><span class="eyebrow muted">我的本局身份${ownRole.id===7&&effective?.id!==7?' · 已复制 '+effective.name:''}</span><h3>${ownRole.name} <span>「${effective?.skill||ownRole.skill}」</span></h3><p>${effective?.brief||ownRole.brief}</p></div><button class="button gold" data-action="open-skill" ${ownPending||completed||room.phase!=='playing'?'disabled':''}>${ownPending?'等待裁判确认':completed?'技能次数已用完':room.phase!=='playing'?'本局申报已结束':usage.approved?'再次发动技能':ownRole.id===7&&effective?.id!==7?'发动复制技能':'发起技能'}</button></div><p class="field-help">${effective?.rules||ownRole.rules}</p>`:isJudge()?'<p class="panel-description">选手发起技能后，相关玩家会收到提示。请核对目标和游戏内执行情况，再确认完成。</p>':'<p class="panel-description">本次未入座，技能和成绩只读。</p>'}${targets.length?`<div class="target-notices"><h3>与你有关的技能</h3>${targets.map(r=>`<article class="notice-card"><div><strong>${escapeHTML(skillActorName(r))} · ${escapeHTML(roleById(r.roleId)?.name||'技能')}</strong>${skillStatusMarkup(r.status)}</div><p>${escapeHTML(requestSummary(r))}</p>${r.judgeNote?`<small>裁判：${escapeHTML(r.judgeNote)}</small>`:''}</article>`).join('')}</div>`:''}${(room.current.notices||[]).length?`<div class="game-notices">${(room.current.notices||[]).filter(n=>isJudge()||n.targetIds?.includes(player?.id)||n.sourceId===player?.id).map(n=>`<article class="notice-card ${n.immune?'immune-notice':''}"><strong>${n.immune?'技能免疫提示':n.ineffective?'技能失效记录':'游戏内执行提示'}</strong><p>${escapeHTML(n.summary)}</p></article>`).join('')}</div>`:''}<div class="skill-log">${requests.length?requests.map(r=>`<article class="skill-item"><div class="skill-item-main"><strong>${escapeHTML(skillActorName(r))}<span>${escapeHTML(roleById(r.roleId)?.skill||'技能')}</span></strong><p>${escapeHTML(requestSummary(r))}</p>${r.judgeNote?`<small>${escapeHTML(r.judgeNote)}</small>`:''}</div>${skillStatusMarkup(r.status)}${isJudge()&&r.status==='pending'?`<button class="button outline small" data-action="review-skill" data-request="${r.id}">处理申请</button>`:''}${isJudge()&&r.status==='approved'&&Number(r.payload?.copiedRoleId||r.roleId)===12&&r.payload?.targetId?`<button class="button outline small" data-action="edit-skunk-target" data-request="${r.id}">更改反弹目标</button>`:''}</article>`).join(''):'<div class="empty-compact">本局技能申请会显示在这里。</div>'}</div></section>`;}
function knownEliminationRound(playerId){
  const recorded=room.current.eliminationRounds?.[playerId]||(room.current.combatEvents||[]).find(event=>event.victimId===playerId&&event.lethal!==false)?.gameRound;
  if(recorded)return recorded;
  const skills=room.current.skills||[];
  const elephant=skills.find(skill=>{
    if(skill.status!=='approved'||skill.automatic||skill.playerId!==playerId||(skill.kind||skill.payload?.mode)==='copy'||skill.payload?.gameRound==null)return false;
    const role=Number(skill.roleId??room.current.picks[playerId]);
    if(role!==7)return role===2;
    const copy=skills.find(candidate=>candidate.status==='approved'&&(candidate.kind||candidate.payload?.mode)==='copy'&&(isGodSkill(skill)?isGodSkill(candidate)&&candidate.ownerId===skill.ownerId:!isGodSkill(candidate)&&candidate.playerId===playerId));
    return Number(copy?.payload?.copiedRoleId??room.current.picks[copy?.payload?.targetId])===2;
  });
  return elephant?.payload.gameRound||'';
}
function requiredEliminationPlayers(){
  if(Array.isArray(room.current.timingRequiredPlayerIds))return room.current.timingRequiredPlayerIds;
  if(room.roundNumber!==1)return [];
  const skills=(room.current.skills||[]).filter(request=>request.status==='approved'&&request.kind!=='copy'&&request.payload?.mode!=='copy');
  const gods=skills.filter(isGodSkill), required=new Set();
  if(gods.some(request=>[3,4,6,11,14,19,20].includes(Number(request.payload?.copiedRoleId||request.roleId)))&&room.current.rankings[1])required.add(room.current.rankings[1]);
  if(gods.some(request=>Number(request.payload?.copiedRoleId||request.roleId)===20))room.current.rankings.slice(1).filter(Boolean).forEach(id=>required.add(id));
  if(gods.some(request=>Number(request.payload?.copiedRoleId||request.roleId)===11)&&skills.some(request=>!isGodSkill(request)&&Number(request.payload?.copiedRoleId||request.roleId)===20)){
    const host=room.current.god?.boundPlayerId;
    if(host&&room.current.rankings.indexOf(host)>0)required.add(host);
  }
  return [...required];
}
function missingEliminationPlayers(){return room.current.timingMissingPlayerIds||requiredEliminationPlayers().filter(id=>!knownEliminationRound(id));}
function eliminationTimingMarkup(playerId,rank){
  if(!playerId||rank===1||!requiredEliminationPlayers().includes(playerId))return '';
  const gameRound=knownEliminationRound(playerId);
  return '<label class="elimination-timing"><span>'+ (rank===2?'淘汰 / 完赛回合':'淘汰回合')+'</span><input type="number" min="1" max="100" value="'+gameRound+'" data-elimination-player="'+escapeHTML(playerId)+'" aria-label="'+escapeHTML(playerName(playerId))+' 的淘汰回合" placeholder="实际回合" '+(!isJudge()?'disabled':'')+'><small>'+(gameRound?'已登记':'待裁判登记')+'</small></label>';
}
function legacyResultsMarkup(){const allowed=isJudge()||(room.phase==='playing'&&!!myPlayer());const rankings=room.current.rankings;const filled=rankings.filter(Boolean).length;return `<section class="panel result-panel"><div class="panel-heading"><div><p class="eyebrow muted">BATTLEGROUNDS RESULTS</p><h2>这一局，谁走到了最后？</h2></div><span class="tag">${filled} / 8 已登记</span></div><p class="panel-description">炉石对局在游戏内进行。按最终名次登记选手，已选择的人不会在其他名次重复出现。</p>${requiredEliminationPlayers().length?`<p class="timing-notice">首局上帝的技能从第 9 回合生效。请裁判填写下方必要的实际淘汰回合，区分前 8 回合与生效后的结果。${missingEliminationPlayers().length?' 尚待登记：'+escapeHTML(missingEliminationPlayers().map(playerName).join('、')): ' 必要时点已登记。'}</p>`:''}<div class="rank-results">${rankings.map((id,i)=>`<div class="rank-row"><span class="rank-number ${i===0?'first':''}">${String(i+1).padStart(2,'0')}<small>名</small></span><label class="sr-only" for="rank-${i+1}">第 ${i+1} 名选手</label><select id="rank-${i+1}" data-rank="${i+1}" ${!allowed?'disabled':''}>${playerOptions(id||'',rankings.filter((p,k)=>p&&k!==i),'空 · 尚未登记',false)}</select><span class="rank-base">${room.baseScores[i]} 分</span>${eliminationTimingMarkup(id,i+1)}</div>`).join('')}</div><div class="phase-actions">${isJudge()?`<button class="button gold" data-action="prepare_settlement" data-submit ${filled!==8?'disabled':''}>八人成绩确认，进入结算</button>`:`<p class="waiting-note">${filled===8?'八人成绩已登记，等待裁判核对。':'成绩实时共享，登记后等待裁判确认。'}</p>`}</div></section>`;}
function flamingoCombatFormMarkup(skill){
  const targetId=skill.payload?.targetId;
  if(!targetId)return '';
  return `<form class="player-combat-form combat-form" id="combat-skill-${escapeHTML(skill.id)}" data-skill="${skill.id}" data-effective-role="25" data-combat-subject="${escapeHTML(targetId)}"><div class="combat-form-heading"><strong>${escapeHTML(playerName(skill.playerId))} · 操纵击杀记录</strong><span>仅技能主体和裁判可见</span></div><p class="field-help">登记 ${escapeHTML(playerName(targetId))} 的真实击杀；重复登记的同一次击杀不会重复计分。</p><label>被击杀选手<select name="combatTargetId" data-no-player-random required>${playerOptions('',[targetId],'选择被击杀选手')}</select></label><label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际游戏回合" required></label><button class="button outline" data-submit type="submit">${isJudge()?'确认击杀':'提交击杀记录'}</button></form>`;
}
function playerCombatFormMarkup(skill){
  const effective=Number(skill.payload?.copiedRoleId||skill.roleId),mine=myPlayer()?.id;
  if(effective===24)return roosterCombatFormMarkup(skill);if(effective===25)return flamingoCombatFormMarkup(skill);
  const targetIds=effective===17?skill.payload?.targetIds||[skill.payload?.targetId].filter(Boolean):[skill.payload?.targetId].filter(Boolean);
  const targetOptions=targetIds.map(id=>`<option value="${id}">${escapeHTML(playerName(id))}</option>`).join('');
  return `<form class="player-combat-form combat-form" id="combat-skill-${escapeHTML(skill.id)}" data-skill="${skill.id}" data-effective-role="${effective}"><div class="combat-form-heading"><strong>${effective===17?'我的狩猎记录':'我的投毒记录'}</strong><span>选手登记 · 裁判核对</span></div>${effective===17?`<label>本次战斗结果<select name="outcome" aria-label="本次战斗结果" required><option value="kill">我击杀了目标</option><option value="death">我被目标击杀</option></select></label><label>涉及的目标<select data-player-picker name="combatTargetId" aria-label="涉及的目标" required><option value="">选择已声明目标</option>${targetOptions}</select></label>`:`<label>被击杀的投毒目标<select data-player-picker name="combatTargetId" aria-label="被击杀的投毒目标" required>${targetOptions}</select></label><label>本次击杀者<select name="killerId" aria-label="本次击杀者" required>${playerOptions('',targetIds,'选择实际击杀者',false)}</select></label>`}<label>击杀发生的回合<input name="gameRound" aria-label="击杀发生的回合" type="number" min="1" max="100" placeholder="实际游戏回合" required></label><button class="button outline" type="submit" data-submit>提交击杀记录</button></form>`;
}
function combatMarkup(){
  const events=room.current.combatEvents||[],reports=room.current.combatReports||[],judge=isJudge();
  const reviewSources=(room.current.skills||[]).filter(skill=>skill.status==='approved'&&(skill.kind||skill.payload?.mode)!=='copy'&&skill.playerId&&[18,24,25].includes(Number(skill.payload?.copiedRoleId||skill.roleId)));
  const roosterSources=reviewSources.filter(skill=>Number(skill.payload?.copiedRoleId||skill.roleId)===24);
  const editable=judge&&(['playing','postgame'].includes(room.phase)||room.phase==='settlement'&&reviewSources.some(skill=>[24,25].includes(Number(skill.payload?.copiedRoleId||skill.roleId))));
  const canRemove=event=>judge&&(['playing','postgame'].includes(room.phase)||room.phase==='settlement'&&(roosterSources.length||reviewSources.some(skill=>Number(skill.payload?.copiedRoleId||skill.roleId)===25?skill.payload?.targetId===event.killerId:skill.payload?.targetId===event.victimId)));
  const mine=myPlayer()?.id,skills=['playing','postgame','settlement'].includes(room.phase)?(room.current.skills||[]).filter(skill=>skill.visibility!=='status'&&skill.status==='approved'&&skill.kind!=='copy'&&skill.playerId&&skill.effectStatus!=='ineffective'&&(room.phase==='playing'?[17,25]:room.phase==='settlement'?[18,24,25]:[17,18,24,25]).includes(Number(skill.payload?.copiedRoleId||skill.roleId))&&(judge?[18,24,25].includes(Number(skill.payload?.copiedRoleId||skill.roleId)):!isGodSkill(skill)&&skill.playerId===mine)):[];
  const pending=reports.filter(report=>report.status==='pending');
  const reportCards=reports.map(report=>`<article id="combat-report-${report.id}" class="notice-card skill-review-card ${report.status==='approved'?'is-complete':'is-waiting'}"><div class="skill-review-heading"><strong>${escapeHTML(report.submittedBy?.name||playerName(report.playerId))} · 击杀登记</strong><span class="skill-state ${report.status}">${({pending:'待裁判核对',approved:'已确认',rejected:'已退回',withdrawn:'已撤回',revoked:'已撤销'})[report.status]||report.status}</span></div><div class="skill-choices"><div class="skill-choice"><span>实际击杀</span><strong>${escapeHTML(playerName(report.killerId))} → ${escapeHTML(playerName(report.victimId))}</strong></div><div class="skill-choice"><span>游戏回合</span><strong>第 ${report.gameRound} 回合</strong></div></div>${report.judgeNote?`<p class="skill-review-meta">${escapeHTML(report.judgeNote)}</p>`:''}${report.status==='pending'?`<div class="skill-review-actions">${judge?`<button class="button outline small" data-action="reject-combat-report" data-report="${report.id}">退回登记</button><button class="button gold small" data-action="approve-combat-report" data-report="${report.id}">确认击杀</button>`:`<button class="button outline small" data-action="remove-combat-report" data-report="${report.id}">撤回登记</button>`}</div>`:''}</article>`).join('');
  return `<section class="panel combat-panel"><div class="panel-heading"><div><p class="eyebrow muted">COMBAT RECORDS</p><h2>击杀登记与核对</h2></div><span class="tag">${events.length} 条已确认${pending.length?' · '+pending.length+' 条待核对':''}</span></div><p class="panel-description">狩猎登记真实击杀；蜘蛛投毒与雄鸡「仁」在局后登记并核对结果，未触发也需确认。裁判可代记，同一次击杀只计一次。河豚被其他玩家真实击杀后引爆，自杀不触发；裁判确认爆炸前名次，受反弹保护者及熊幸存，多名幸存者继续比赛。反甲作用人使用上方的专属登记区。</p>${skills.map(playerCombatFormMarkup).join('')}${editable?`<details class="judge-combat-helper"><summary>裁判辅助 · 代记击杀</summary><form id="combat-form" class="combat-form"><label>实际击杀者<select name="killerId" required>${playerOptions()}</select></label><label>被击杀选手<select name="victimId" required>${playerOptions()}</select></label><label>游戏回合<input name="gameRound" type="number" min="1" max="100" value="10" required></label><label>造成伤害<input name="damage" type="number" min="0" max="1000" placeholder="可留空"></label><label class="checkbox-label"><input name="lethal" type="checkbox" checked>此战斗造成击杀</label><button class="button outline" data-submit type="submit">确认代记战斗</button></form></details>`:''}${reportCards?`<div class="skill-review-grid" aria-label="击杀记录申请">${reportCards}</div>`:''}<div class="combat-list">${events.map(e=>`<div class="combat-item"><span>R${e.gameRound}</span><p><strong>${escapeHTML(playerName(e.killerId))}</strong> ${e.lethal===false?'对':'击杀'} <strong>${escapeHTML(playerName(e.victimId))}</strong>${e.damage!==null&&e.damage!==undefined?` · ${e.damage} 点伤害`:''}</p>${judge&&['playing','postgame','settlement'].includes(room.phase)&&e.lethal!==false&&roosterSources.some(skill=>skill.playerId===e.killerId)?`<button class="button outline small" data-action="edit-rooster-survivors" data-event="${e.id}">存活名单</button>`:''}${canRemove(e)?`<button class="button subtle small" data-action="remove-combat" data-event="${e.id}">撤回</button>`:''}</div>`).join('')||'<p class="empty-compact">尚无已确认的击杀记录。</p>'}</div></section>`;
}
function matchLineupMarkup(){
  const live=globalThis.ZooFormalCompanion?.rosterStatusMarkup(room,{playerId:myPlayer()?.id,isJudge:isJudge(),eliminationRecording});
  const identities=()=>`<section class="panel phase-panel"><div class="panel-heading"><h2>本局动物身份</h2><span class="tag">翻面查看技能</span></div>${lineupMarkup()}</section>`;
  return live ? live+(room.phase==='pregame'?identities():'') : identities();
}
function settlementPhaseMarkup(){
  return (globalThis.ZooFormalCompanion?.rosterStatusMarkup(room,{playerId:myPlayer()?.id,isJudge:isJudge()})||'')+settlementMarkup();
}
function playingMarkup(){return `<section class="panel phase-panel"><div class="panel-heading"><div><p class="eyebrow muted">ROUND ${String(room.roundNumber).padStart(2,'0')} / THE ARENA</p><h2>身份就位，准备开局。</h2></div></div>${pufferfishOrderMarkup()}${eliminationProgressMarkup()}<p class="field-help">先提交需要赛前指定的技能，再在炉石中进行比赛。网页用于选角、协作与结算，不会操控游戏。</p></section>${matchLineupMarkup()}${godPanelMarkup()}${skillCenterMarkup()}${refereeSeatsMarkup()}${room.phase==='playing'?resultsMarkup():''}${combatMarkup()}`;}
function currentResults(){
  const withPenalties=row=>{const penalties=Array.isArray(row.penalties)?row.penalties:(room.current.formalExecutionPenalties||[]).filter(item=>item.playerId===row.playerId);const penaltyScore=Number(row.penaltyScore??penalties.filter(item=>item.active!==false).reduce((sum,item)=>sum+Number(item.delta||0),0));return {...row,penalties,penaltyScore,finalScore:row.baseScore+row.skillScore+row.adjustment+penaltyScore};};
  const results=room.current.skillResults?.length?room.current.skillResults.map(r=>{const rank=room.current.rankings.indexOf(r.playerId)+1;const baseScore=room.baseScores[rank-1];const adjustment=room.current.adjustments[r.playerId]||0;const skillScore=Number(r.skillScore??r.skillDelta??0);return withPenalties({...r,rank,baseScore,skillScore,adjustment});}):room.current.rankings.filter(Boolean).map((id,i)=>withPenalties({playerId:id,rank:i+1,baseScore:room.baseScores[i],skillScore:0,adjustment:room.current.adjustments[id]||0,trace:[]}));
  if(room.current.godResult)results.push({...room.current.godResult,kind:'god'});
  else if(room.god&&room.current.god?.boundPlayerId){const source=results.find(result=>result.playerId===room.current.god.boundPlayerId);if(source)results.push({...source,kind:'god',playerId:room.god.id,roleId:room.god.roleId||29,judgeName:room.god.name,borrowedRoleId:room.current.god.borrowedRoleId,boundPlayerId:room.current.god.boundPlayerId,trace:[{label:`共生 ${playerName(source.playerId)} · 同步完整结算积分`,delta:source.finalScore}]});}
  return results;
}
function traceMarkup(r,expanded=false,round=null){
  const trace=(r.trace||[]).filter(t=>Number(t.roleId)!==23||Number(t.delta??t.score??0)!==0);
  const penaltyScore=Number(r.penaltyScore||0),penalties=(r.penalties||[]).filter(item=>item.active!==false);
  const penaltyMarkup=penaltyScore||penalties.length?`<details class="score-trace formal-score-penalties" ${expanded?'open':''}><summary>执行违规扣分 · ${signed(penaltyScore)} 分</summary>${penalties.map(item=>`<p><span>${escapeHTML(globalThis.ZooFormalCompanion?.executionPenaltyLabel(item)||'动物技能执行违规')} · 第 ${escapeHTML(item.gameRound)} 回合</span><b class="delta negative">${signed(Number(item.delta||0))}</b></p>`).join('')}</details>`:'';
  return (trace.length?`<details class="score-trace" ${expanded?'open':''}><summary>技能明细 · ${trace.length} 项</summary>${trace.map(t=>{
    const source=t.actorType==='god'?`上帝 · ${round?.god?.judgeName||room.god?.name||room.judgeName}`:t.sourceId?playerName(t.sourceId):'';
    const delta=Number(t.delta??t.score??0);
    return `<p><span>${escapeHTML(t.label||t.reason||t.summary||'技能调整')}${source?`<small>来源：${escapeHTML(source)}</small>`:''}</span><b class="delta ${delta>0?'positive':delta<0?'negative':''}">${signed(delta)}</b></p>`;
  }).join('')}</details>`:'<span class="no-skill">无技能加减分</span>')+penaltyMarkup;
}
function finishedScoreDetailsMarkup(){
  const rounds=room.rounds;if(!rounds.length)return '';
  const selected=rounds.find(round=>round.number===auditRoundNumber)||null;
  const selectedNumber=selected?.number||0;
  const tabs=[{number:0,label:'总计'},...rounds.map(round=>({number:round.number,label:`第 ${round.number} 局`}))];
  const results=selected?[...(selected.results||[]),...(selected.godResult?[{...selected.godResult,kind:'god'}]:[])]:[];
  const people=competitivePeople().filter(person=>person.name).sort((a,b)=>competitionOrder(a,b,false));
  const totals=`<table class="history-table history-totals-table" style="--history-round-count:${rounds.length}"><colgroup><col class="history-col-place"><col class="history-col-player">${rounds.map(()=>'<col class="history-col-round">').join('')}<col class="history-col-peak"><col class="history-col-total"></colgroup><thead><tr><th class="history-place-column" scope="col">名次</th><th scope="col">选手</th>${rounds.map(round=>`<th class="history-round-column" scope="col">第 ${round.number} 局</th>`).join('')}<th>最高单局</th><th>总积分</th></tr></thead><tbody>${people.map(person=>{
    const god=person.kind==='god',stats=standingStats(person.id,false),place=competitionPlace(person,people,false);
    return `<tr class="${god?'god-history-row':''} ${place<=3?'history-podium-row history-podium-'+place:''}"><td class="history-place-column">${historyPlaceMarkup(place,competitionTied(person,people,false))}</td><th scope="row"><div class="history-person"><strong>${profileNameMarkup(person.name)}</strong>${god?'<small class="god-history-label">上帝 · 共生</small>':''}</div></th>${rounds.map(round=>{
      const result=god?round.godResult:(round.results||[]).find(entry=>entry.playerId===person.id),animal=roundAnimalInfo(round,person.id);
      return `<td class="history-round-cell"><div class="history-round-result"><strong class="history-round-score">${result?.finalScore??'—'}</strong>${animal?`<span class="round-animal ${animal.god?'is-god':''} ${animal.parrot?'is-parrot':''}" title="${escapeHTML(animal.title)}">${escapeHTML(animal.label)}</span>`:'<span class="no-skill">无动物记录</span>'}${animal?.boundName?`<small class="god-history-binding">共生 ${escapeHTML(animal.boundName)}</small>`:''}</div></td>`;
    }).join('')}<td>${stats.highest??'—'}</td><td class="score-total">${room.totals[person.id]||0}</td></tr>`;
  }).join('')}</tbody></table>`;
  const refereeHistory=(selected?[selected]:rounds).map(round=>{const referees=[...(round.referees||[]),...((round.godResult?.judgeName||round.god?.judgeName)?[{name:round.godResult?.judgeName||round.god.judgeName,role:'god'}]:[])];return referees.length?`<p class="field-help round-referees" data-round-referees="${round.number}"><strong>第 ${round.number} 局参与裁判</strong> · ${referees.filter((referee,index,all)=>all.findIndex(other=>other.name===referee.name)===index).map(referee=>`${profileNameMarkup(referee.name)}（${referee.name===round.godResult?.judgeName||referee.role==='god'?'上帝':'辅助裁判'}）`).join('、')}</p>`:'';}).join('');
  const roundDetails=selected?`<table class="settlement-table audit-table"><colgroup><col class="history-col-place"><col class="history-col-player"><col class="history-col-base"><col class="history-col-skills"><col class="history-col-adjustment"><col class="history-col-total"></colgroup><thead><tr><th class="history-place-column" scope="col">名次</th><th>选手 / 动物</th><th>初始分</th><th>技能明细</th><th>裁判修正</th><th>本局积分</th></tr></thead><tbody>${results.map(result=>{
    const god=result.kind==='god',animal=roundAnimalInfo(selected,result.playerId);
    const skillScore=Number(result.skillScore??result.skillDelta??0);
    return `<tr class="${god?'god-result-row':''} ${result.rank&&result.rank<=3?'history-podium-row history-podium-'+result.rank:''}"><td class="history-place-column">${result.rank?historyPlaceMarkup(result.rank):'—'}</td><td><span class="result-name history-person"><strong>${profileNameMarkup(god?result.judgeName||playerName(result.playerId):playerName(result.playerId))}</strong>${god?'<small>上帝 · 共生名次</small>':''}</span>${animal?`<span class="round-animal ${god?'is-god':''}" title="${escapeHTML(animal.title)}">${escapeHTML(animal.label)}</span>`:''}${god&&result.boundPlayerId?`<small class="god-result-binding">共生 ${escapeHTML(playerName(result.boundPlayerId))}</small>`:''}</td><td>${result.baseScore??0}</td><td><div class="audit-skill-total delta ${skillScore>0?'positive':skillScore<0?'negative':''}">${signed(skillScore)} 分</div>${traceMarkup(result,true,selected)}</td><td><span class="delta ${result.adjustment>0?'positive':result.adjustment<0?'negative':''}">${signed(result.adjustment)}</span>${result.note?`<small class="audit-adjustment-note">${escapeHTML(result.note)}</small>`:''}${god?'<small class="audit-adjustment-note">同步共生者完整结算</small>':''}</td><td class="score-total">${result.finalScore??0}</td></tr>`;
  }).join('')}</tbody></table>`:'';
  return `<section class="panel history-panel score-audit-panel final-history-panel"><div class="panel-heading"><div><p class="eyebrow muted">THE TOURNAMENT STORIES</p><h2>赛事履历</h2></div><span class="tag">${rounds.length} 局已结算</span></div><p class="panel-description">${selected?'本局动物、初始积分、技能加减分与裁判修正，完整留在这里。':'每局分数下方对应本局动物，从首局到最后一局完整保留。同分先比最高单局，再从末局逐局向前比较；全部相同才并列。'}</p>${refereeHistory}<div class="audit-round-tabs" role="tablist" aria-label="选择赛事总计或分局">${tabs.map(tab=>`<button type="button" role="tab" id="audit-round-${tab.number}" aria-controls="audit-round-panel" aria-selected="${tab.number===selectedNumber}" tabindex="${tab.number===selectedNumber?0:-1}" class="audit-round-tab ${tab.number===selectedNumber?'active':''}" data-action="audit-round" data-round="${tab.number}">${tab.label}</button>`).join('')}</div><div id="audit-round-panel" role="tabpanel" aria-labelledby="audit-round-${selectedNumber}" class="table-scroll">${selected?roundDetails:totals}</div></section>`;
}
function settlementAdjustmentKey(){return `${room?.id||''}:${room?.roundNumber||0}:${session?.name||''}`;}
function settlementAdjustmentsOpen(){return isJudge()&&room?.phase==='settlement'&&settlementAdjustmentEditorKey===settlementAdjustmentKey();}
function toggleSettlementAdjustments(){
  if(!isJudge()||room?.phase!=='settlement')return;
  settlementAdjustmentEditorKey=settlementAdjustmentsOpen()?'':settlementAdjustmentKey();
  render();
  document.querySelector('[data-action="toggle-settlement-adjustments"]')?.focus({preventScroll:true});
}
function legacySettlementMarkup(){
  const judge=isJudge(),editing=settlementAdjustmentsOpen();
  const results=currentResults().sort((a,b)=>Number(a.kind==='god')-Number(b.kind==='god')||a.rank-b.rank);
  const pending=pendingSkills().length+(room.current.battleReports||[]).filter(report=>report.status==='pending').length+(room.current.combatReports||[]).filter(report=>report.status==='pending').length;
  const referees=[...(room.current.referees||[]),...(room.judges||[])].filter((referee,index,all)=>referee.name&&all.findIndex(other=>other.name===referee.name)===index);
  const refereeMarkup=referees.length?`<p class="field-help round-referees" data-round-referees="${room.roundNumber}"><strong>本局参与裁判</strong> · ${referees.map(referee=>`${profileNameMarkup(referee.name)}（${referee.name===(room.current.godResult?.judgeName||room.god?.name||room.judgeName)?'上帝':'辅助裁判'}）`).join('、')}</p>`:'';
  const rows=results.map(r=>{
    const god=r.kind==='god',name=escapeHTML(playerName(r.playerId)),note=room.current.notes[r.playerId]||'';
    const correction=editing&&!god
      ? `<form class="adjust-form" data-player="${r.playerId}"><input name="value" type="number" value="${r.adjustment}" min="-100" max="100" step="any" aria-label="${name} 的裁判修正"><input name="note" value="${escapeHTML(note)}" maxlength="200" placeholder="修正说明" aria-label="${name} 的修正说明"><button type="submit" class="button subtle small" data-submit>保存</button></form>`
      : `<span class="delta ${r.adjustment>0?'positive':r.adjustment<0?'negative':''}">${signed(r.adjustment)}</span>${god||note?`<small class="settlement-adjustment-note">${god?'同步共生者的裁判修正':escapeHTML(note)}</small>`:''}`;
    return `<tr class="${god?'god-result-row':''}"><td data-settlement-player="${r.playerId}"><span class="result-name"><small>${god?(r.rank?`共生第 ${r.rank} 名`:'上帝 · 未绑定'):`${r.rank} 名`}</small><strong>${profileNameMarkup(playerName(r.playerId))}</strong></span>${god?`<span class="god-result-binding">上帝 · ${roleById(r.borrowedRoleId)?.name||'未借用'}${r.boundPlayerId?` · 共生 ${escapeHTML(playerName(r.boundPlayerId))}`:''}</span>`:''}${traceMarkup(r,false,room.current)}</td><td>${r.baseScore}</td><td class="delta ${r.skillScore>0?'positive':r.skillScore<0?'negative':''}">${signed(r.skillScore)}</td><td class="settlement-adjustment-column">${correction}</td><td class="score-total"><span class="score-total-value">${r.finalScore}</span></td></tr>`;
  }).join('');
  return `<section class="panel phase-panel"><div class="panel-heading settlement-heading"><div><p class="eyebrow muted">ROUND ${String(room.roundNumber).padStart(2,'0')} / SETTLEMENT</p><h2>把每一分，算清楚。</h2></div>${judge?`<button type="button" class="button outline small settlement-adjustment-toggle" data-action="toggle-settlement-adjustments" aria-expanded="${editing}" aria-controls="settlement-scores">裁判修正 <span aria-hidden="true">${editing?'▴':'▾'}</span></button>`:''}</div>${settlementProgressMarkup()}${refereeMarkup}<p class="panel-description">动物技能以初始名次积分独立计算。上帝同步共生者的完整结算积分；修改共生者成绩后，上帝积分同步更新。</p><div class="table-scroll"><table id="settlement-scores" class="settlement-table ${editing?'is-adjusting':''}"><thead><tr><th>名次 / 选手</th><th>基础</th><th>技能</th><th class="settlement-adjustment-column">裁判修正</th><th>本局积分</th></tr></thead><tbody>${rows}</tbody></table></div>${pending?`<p class="notice-card">还有 ${pending} 项登记待确认。请先处理下方申请，避免遗漏积分。</p>`:''}<div class="phase-actions">${judge?`<button class="button subtle" data-action="add_overtime" data-submit ${pending?'disabled':''}>重启加赛</button><button class="button gold" data-action="confirm_settlement" data-submit ${pending?'disabled':''}>${room.roundNumber>=room.plannedRounds?'确认结算，揭晓胜利者':'确认结算，进入下一局'}</button>`:'<p class="waiting-note">等待裁判确认本局结算。</p>'}</div><p class="field-help">积分榜已包含本局结算预览，裁判修正会同步更新。确认后保存本局成绩。下一局后两名各 BAN 4 位，之后按累计总积分由低到高选角；同分先比个人最高单局结算分，再从末局逐局向前比较；全部一致时按抽签序号。</p></section>${skillCenterMarkup()}${combatMarkup()}`;
}
function historyMarkup(){
  return finishedScoreDetailsMarkup();
}
function finishedMarkup(){const winnerIds=room.winnerIds||[];return `<section class="champion-panel"><p class="eyebrow">THE FINAL STANDINGS</p><span class="champion-label">${winnerIds.length>1?'并列胜利者':'本次胜利者'}</span><h2 class="champion-name">${winnerIds.map(id=>profileNameMarkup(playerName(id))).join('<span> & </span>')}</h2><p class="champion-score">${winnerIds.length?room.totals[winnerIds[0]]||0:0}<span>总积分</span></p><p>完成 ${room.rounds.length} 局 · 每一分，都是本局的故事。</p>${isJudge()?'<button class="button gold" data-action="add_overtime" data-submit>增加一局加赛</button>':'<p class="waiting-note">裁判可在此增加加赛。</p>'}</section>`;}
function renderContents(){
  const rosterContext=room?`${room.id}:${room.roundNumber}:${room.phase}:${room.demo?.observer?.view||''}`:'';
  const previousRoster=globalThis.ZooRosterEffectsMotion?.capture(app);
  const retainDraft=!!session&&!sessionRestorePending&&!identityNeedsBattleTag()&&!room?.demo&&['ban','pick'].includes(room?.phase);
  const retainCompanion=!!session&&!sessionRestorePending&&!identityNeedsBattleTag()&&!room?.demo&&room?.formalCompanion?.enabled&&['lobby','draw','pregame','playing','postgame','settlement'].includes(room.phase);
  if(!room?.demo?.mode&&!retainDraft&&!retainCompanion)demoRenderer?.clear();
  const active=document.activeElement;let restore=null;
  if(active&&app.contains(active)&&['INPUT','TEXTAREA'].includes(active.tagName)&&active.closest('form')){const form=active.closest('form');restore={id:active.id,formId:form.id,seat:form.dataset.seat,player:form.dataset.player,name:active.name,value:active.value,start:active.selectionStart,end:active.selectionEnd};}
  const displayIdentity=session||(sessionRestorePending?rememberedIdentity():null);
  identityButton.hidden=false;
  identityButton.textContent=room?.demo?'演示房间'+(demoModes[room.demo.mode]?' · '+demoModes[room.demo.mode].name:''):displayIdentity?`${displayIdentity.name} · ${displayIdentity.role==='judge'?'裁判':'选手'}`:'尚未选择身份';
  identityButton.title=demoClient.active?'点击退出演示':displayIdentity?'点击切换身份':'点击选择身份';
  identityButton.setAttribute('aria-label',`${identityButton.textContent}，${identityButton.title}`);
  identityButton.dataset.identityPage=String(!sessionRestorePending&&(!session||identityNeedsBattleTag()));
  globalThis.ZooAccountNavigation?.refresh();
  const hallLink=document.getElementById('hall-link');
  if(hallLink){if(!room&&hallView==='active')hallLink.setAttribute('aria-current','page');else hallLink.removeAttribute('aria-current');}
  const historyLink=document.getElementById('history-link');
  if(historyLink){if(room?.phase==='finished'||!room&&hallView==='history')historyLink.setAttribute('aria-current','page');else historyLink.removeAttribute('aria-current');}
  if(sessionRestorePending)app.innerHTML=sessionLoadingMarkup();
  else if(!session||identityNeedsBattleTag())app.innerHTML=identityMarkup();
  else if(!room)app.innerHTML=lobbyListMarkup();
  else if(room.demo&&!room.demo.mode)app.innerHTML=demoModeChooserMarkup();
  else{
    const finished=room.phase==='finished';
    const seatsInPhase=['lobby','draw'].includes(room.phase);
    const lineupInPhase=['pregame','playing','postgame'].includes(room.phase);
    const full=room.players.filter(isSeated).length===8, membership=finished?'':roomMembershipMarkup();
    const phaseContent=initialRosterMarkup()+(room.phase==='lobby'?seatPhaseMarkup():room.phase==='draw'?drawPhaseMarkup():room.phase==='ban'||room.phase==='pick'?draftPhaseMarkup():lineupInPhase?(room.workflowVersion===2?matchPhaseMarkup():playingMarkup()):room.phase==='settlement'?settlementPhaseMarkup():finishedMarkup())+(globalThis.ZooFormalCompanion?.formalCompanionMarkup(room,{playerId:myPlayer()?.id,isJudge:isJudge()})||'')+achievementRegistrationMarkup();
    const refereeArea=finished||lineupInPhase?'':godPanelMarkup()+refereeSeatsMarkup();
    const key=`${room.roundNumber}:${room.phase}`;const changed=key!==lastPhase;lastPhase=key;
    const mainContent=finished?phaseContent+historyMarkup():['ban','pick'].includes(room.phase)?`${phaseContent}${refereeArea}${historyMarkup()}${membership}`:`${full?'':membership}${seatsInPhase?'':refereeArea}${phaseContent}${seatsInPhase?refereeArea:''}${historyMarkup()}${full?membership:''}`;
    const demo=room.demo,focus=demo?.guide?.kind||(demo?.automation?.kind==='judge'?'review':demo?.automation?.kind==='stage'?'progress':demo?.automation?.payload?.type==='choose_god_role'?'god':'none');
    const demoAction=demo?.automation?.payload?.type||demo?.guide?.actionType||'';
    const markup=`<section class="room-screen ${changed?'phase-entry':''}" ${demo?`data-demo-mode="${demo.mode}" data-demo-focus="${focus}" data-demo-action="${escapeHTML(demoAction)}" data-demo-phase="${room.phase}"`:''}>${roomHeaderMarkup()}${globalThis.ZooFormalCompanion?.betaTestRoomMarkup(room,{playerId:myPlayer()?.id,name:session.name,isJudge:isJudge(),busy})||''}${demoToolbarMarkup()}${finished?'':ownershipRecoveryMarkup()+collaborationAlertMarkup()}<div class="room-layout ${finished?'final-layout':''}"><div class="room-main">${mainContent}</div>${finished?'':roomSidebarMarkup()}</div><div class="room-exit-actions"><button class="button subtle room-back" data-submit data-action="leave-room">${demo?'退出演示':finished?'返回历史对局':myPlayer()?'离场并返回大厅':'返回赛事大厅'}</button></div></section>`;
    if(demo&&demoRenderer)demoRenderer.render(markup,`${room.id}:${demo.mode}:${room.roundNumber}:${room.phase}:${demo.observer?.view||''}`,prepareDemoStageControls,String(!!demo.guide&&demo.guide.kind!=='stage'));
    else if((retainDraft||retainCompanion)&&demoRenderer)demoRenderer.render(markup,`${room.id}:live:${room.roundNumber}:${room.phase}:${session.role}:${session.name}`);
    else app.innerHTML=markup;
  }
  restoreFormDrafts();
  globalThis.ZooRosterEffectsMotion?.restore(app,previousRoster,rosterContext);
  app.querySelectorAll('.skill-battle-form').forEach(syncSkillBattleForm);
  app.querySelectorAll('#pufferfish-order-form').forEach(syncPufferfishOrder);
  app.querySelectorAll('.player-combat-form[data-effective-role="24"]').forEach(syncRoosterCombatForm);
  enhancePlayerPickers(app);
  if(room?.demo&&!demoRenderer)prepareDemoStageControls(app);
  if(restore){let field=restore.id?document.getElementById(restore.id):null;if(!field){const form=restore.formId?document.getElementById(restore.formId):[...app.querySelectorAll('form')].find(f=>(restore.seat&&f.dataset.seat===restore.seat)||(restore.player&&f.dataset.player===restore.player));field=form?.elements.namedItem(restore.name);}if(field){field.value=restore.value;field.focus({preventScroll:true});try{field.setSelectionRange(restore.start,restore.end);}catch{}}}
}
function prepareDemoStageControls(root){
  if(room?.demo?.observer&&room.demo.mode==='auto'){
    root.querySelectorAll('input,select,textarea,button').forEach(control=>{
      if(control.matches('[data-flip-control],[data-action="audit-round"],[data-action="demo_exit"],[data-action="leave-room"],[data-action="copy-room"]'))return;
      control.disabled=true;
      control.title='观察模式：操作由模拟选手与裁判完成';
    });
    return;
  }
  if(!room?.demo?.guide||room.demo.guide.kind==='stage')return;
  root.querySelectorAll('[data-action="advance"],[data-action="start_game"],[data-action="finish_game"],[data-action="prepare_settlement"],[data-action="confirm_settlement"]').forEach(button=>{
    if(room.demo.mode==='test'&&room.demo.guide.kind==='orientation'&&button.dataset.action===room.demo.guide.actionType)return;
    if(room.demo.mode==='judge'&&room.demo.guide.kind==='orientation'&&room.demo.guide.step==='identities-confirm'&&button.dataset.action==='advance')return;
    button.disabled=true;button.title='先完成当前演示引导，再确认进入下一阶段';
  });
}
const playerRandomIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3"/></svg>';
function playerPickerValues(select,includeGroupSelections=false){
  if(select.matches(':disabled'))return [];
  const ids=new Set((room?.players||[]).filter(player=>player.name).map(player=>player.id));
  const group=includeGroupSelections?select.closest('.wolf-targets,[data-skunk-slots]'):null;
  const occupied=new Set([...(group?.querySelectorAll('select')||[])].filter(field=>field!==select).map(field=>field.value));
  return [...select.options].filter(option=>ids.has(option.value)&&(!option.disabled||occupied.has(option.value))&&!option.closest('optgroup')?.disabled).map(option=>option.value);
}
function playerPickerLabel(select){
  if(select.getAttribute('aria-label'))return select.getAttribute('aria-label');
  const label=select.labels?.[0]?.cloneNode(true);
  label?.querySelectorAll('select,input,button').forEach(element=>element.remove());
  return label?.textContent.trim()||'玩家';
}
function makePlayerRandomButton(label,action='random-player'){
  const button=document.createElement('button');button.type='button';button.className='button outline small player-random-button';button.dataset.action=action;
  button.innerHTML=playerRandomIcon+'<span>随机</span>';button.setAttribute('aria-label',label);button.title=label;return button;
}
function enhancePlayerPickers(root){
  if(!room||!root)return;
  for(const select of root.querySelectorAll('select')){
    if(select.hasAttribute('data-no-player-random'))continue;
    if(!select.matches('[data-player-picker]')&&!select.querySelector('[data-player-option]')&&!playerPickerValues(select,true).length)continue;
    let control=select.closest('.player-select-control');
    if(!control){
      const label=playerPickerLabel(select);if(!select.hasAttribute('aria-label'))select.setAttribute('aria-label',label);
      control=document.createElement('div');control.className='player-select-control';select.before(control);control.append(select,makePlayerRandomButton('随机选择'+label));
    }
    control.querySelector('.player-random-button').disabled=!playerPickerValues(select).length;
  }
  for(const group of root.querySelectorAll('.wolf-targets')){
    if(!group.querySelector('[data-action="random-wolf-targets"]')){
      const button=makePlayerRandomButton('一键随机三名狩猎目标','random-wolf-targets');button.querySelector('span').textContent='随机三人';button.classList.add('player-random-batch');group.prepend(button);
    }
    group.querySelector('[data-action="random-wolf-targets"]').disabled=[...group.querySelectorAll('[data-wolf-target]')].some(select=>!playerPickerValues(select,true).length);
  }
  for(const group of root.querySelectorAll('[data-skunk-slots]')){
    const fields=[...group.querySelectorAll('select')];if(fields.length<2)continue;
    const action=group.matches('[data-skunk-slots]')?'random-skunk-targets':'random-predictions';
    if(!group.querySelector(`[data-action="${action}"]`)){
      const button=makePlayerRandomButton(action==='random-predictions'?'一键随机八个竞猜名次':'一键随机所有反甲作用人',action);
      button.querySelector('span').textContent=action==='random-predictions'?'随机八个名次':'随机填满';button.classList.add('player-random-batch');group.prepend(button);
    }
    group.querySelector(`[data-action="${action}"]`).disabled=fields.some(select=>!playerPickerValues(select,true).length);
  }
  for(const group of root.querySelectorAll('.player-predictions')){
    const fields=[...group.querySelectorAll('[data-prediction-rank]')];
    const size=fields.some(field=>field.type==='radio')?new Set(fields.map(field=>field.name)).size:fields.length;
    if(!group.querySelector('[data-action="random-predictions"]')){
      const button=makePlayerRandomButton('一键随机八名选手的唯一竞猜名次','random-predictions');
      button.querySelector('span').textContent='一键随机';button.classList.add('player-random-batch');const toolbar=group.querySelector('.prediction-toolbar');if(toolbar)toolbar.append(button);else group.prepend(button);
    }
    group.querySelector('[data-action="random-predictions"]').disabled=size!==8||fields.every(field=>field.matches(':disabled'));
    syncPredictions(group);
  }
  for(const group of root.querySelectorAll('.judge-evidence')){
    const fields=[...group.querySelectorAll('input[type="checkbox"][name="simultaneousPlayerIds"],input[type="checkbox"][name="evidenceForIds"]')];
    if(!fields.length||group.querySelector('.player-random-choices'))continue;
    const toolbar=document.createElement('div');toolbar.className='player-random-choices';
    const count=document.createElement('select');count.dataset.playerRandomCount='';count.setAttribute('aria-label','随机选择玩家人数');
    count.innerHTML=fields.map((_,i)=>`<option value="${i+1}">${i+1} 人</option>`).join('');count.value=String(Math.max(1,fields.filter(field=>field.checked).length));
    const button=makePlayerRandomButton('随机选择名单中的玩家','random-player-checkboxes');
    toolbar.append(count,button);group.querySelector('legend')?.after(toolbar);button.disabled=fields.every(field=>field.matches(':disabled'));
  }
}
function randomPlayerFeedback(select){
  select.dispatchEvent(new Event('change',{bubbles:true}));
  if(room?.demo?.mode==='player')demoGuide?.playerTargetChosen(select);
  if(select.isConnected&&!matchMedia('(prefers-reduced-motion: reduce)').matches)select.animate([{boxShadow:'0 0 0 3px #a9b5e65c'},{boxShadow:'0 0 0 0px #a9b5e600'}],{duration:480,easing:'ease-out'});
}
function randomizePlayerControl(button){
  if(busy)return;
  if(button.dataset.action==='random-prediction'){
    const row=button.closest('.prediction-row'),fields=[...row.querySelectorAll('[data-prediction-rank]')],value=window.ZooPlayerRandom.pick(fields.filter(field=>!field.matches(':disabled')).map(field=>field.value));
    if(!value)return;
    fields.forEach(field=>field.checked=field.value===value);syncPredictions(row.closest('.player-predictions'));randomPlayerFeedback(fields.find(field=>field.checked));return;
  }
  if(['random-wolf-targets','random-skunk-targets','random-predictions'].includes(button.dataset.action)){
    const group=button.closest('.wolf-targets,[data-skunk-slots],.player-predictions');
    if(button.dataset.action==='random-predictions'){
      const fields=[...group.querySelectorAll('[data-prediction-rank]')],radio=fields.some(field=>field.type==='radio'),names=[...new Set(fields.map(field=>field.name))],values=window.ZooPlayerRandom.distinct(Array.from({length:radio?names.length:fields.length},()=>['1','2','3','4','5','6','7','8']));
      if(!values)return;
      fields.forEach((field,index)=>{if(radio)field.checked=field.value===values[names.indexOf(field.name)];else field.value=values[index];});syncPredictions(group);randomPlayerFeedback(radio?fields.filter(field=>field.checked).at(-1):fields.at(-1));return;
    }
    const fields=[...group.querySelectorAll('select')],values=window.ZooPlayerRandom.distinct(fields.map(select=>playerPickerValues(select,true)));
    if(!values){toast('当前可选玩家不足，无法填满',true);return;}
    fields.forEach((field,i)=>field.value=values[i]);
    if(button.dataset.action==='random-wolf-targets')syncWolfTargets(fields[0].form);
    if(button.dataset.action==='random-skunk-targets')syncSkunkForm(fields[0].form);
    // Notify once, after every field is filled, so a judge's revision stays atomic.
    randomPlayerFeedback(fields.at(-1));enhancePlayerPickers(button.closest('form'));return;
  }
  if(button.dataset.action==='random-player-checkboxes'){
    const group=button.closest('.judge-evidence'),fields=[...group.querySelectorAll('input[type="checkbox"][name="simultaneousPlayerIds"],input[type="checkbox"][name="evidenceForIds"]')].filter(field=>!field.matches(':disabled'));
    const count=Number(group.querySelector('[data-player-random-count]').value),values=window.ZooPlayerRandom.distinct(Array.from({length:count},()=>fields.map(field=>field.value)));
    if(!values){toast('当前可选玩家不足',true);return;}
    for(const field of fields)field.checked=values.includes(field.value);fields[0].dispatchEvent(new Event('change',{bubbles:true}));return;
  }
  const select=button.closest('.player-select-control')?.querySelector('select'),value=select&&window.ZooPlayerRandom.pick(playerPickerValues(select));
  if(!value){toast('当前没有可选玩家',true);return;}
  select.value=value;randomPlayerFeedback(select);
  if(select.isConnected)enhancePlayerPickers(select.closest('form')||select.closest('.panel')||app);
}
function skillTargetEffectRound(roleId,payload={}){
  if(![1,3,4,6,10,12,13,16,17,18,19,25].includes(Number(roleId)))return null;
  return Number(roleId)===1?Number(payload.gameRound??10):[8,9,10].includes(Number(roleId))?Number(payload.effectiveRound??Number(payload.gameRound??1)+1):Number(roleId)===13?Number(payload.gameRound??payload.hits?.[0]?.gameRound??1):[16,17,18,25].includes(Number(roleId))?Number(payload.gameRound??1):100;
}
function skillTargetPlayerOptions(roleId,payload={},selected='',exclude=[],emptyLabel='选择技能目标'){
  const effectRound=skillTargetEffectRound(roleId,payload);
  if(effectRound===null)return playerOptions(selected,exclude,emptyLabel);
  // 毒液由裁判按“指定回合当时的名次”补录真实选手，巨型免疫只让这一击不产生分数变化，
  // 因此候选名单始终包含全部在场选手；否则裁判只能改记别人，名次事实会被记错。
  if(Number(roleId)===13)return playerOptions(selected,exclude,emptyLabel);
  // Use only immunity windows the server has made visible to this viewer.
  const windows=room.current.skillTargetImmunity??room.players.filter(player=>Number(room.current.picks?.[player.id]?.roleId??room.current.picks?.[player.id])===11).map(player=>({playerId:player.id,fromRound:1}));
  const immune=windows.filter(window=>effectRound>=Number(window.fromRound)).map(window=>window.playerId);
  return playerOptions(selected,[...exclude,...immune],emptyLabel);
}
function skillTargetAttributes(roleId,payload={},exclude=[],emptyLabel='选择技能目标'){
  return `data-skill-target-role="${roleId}" data-target-exclude="${escapeHTML(exclude.filter(Boolean).join(','))}" data-target-placeholder="${escapeHTML(emptyLabel)}" data-target-game-round="${payload.gameRound??payload.hits?.[0]?.gameRound??''}" data-target-effective-round="${payload.effectiveRound??''}"`;
}
function syncSkillTargetChoices(form){
  if(!form)return;
  const fields=[...form.querySelectorAll('[data-skill-target-role]')];
  if(!fields.length)return;
  for(const field of fields){
    const payload={gameRound:form.elements.namedItem('gameRound')?.value||field.dataset.targetGameRound||undefined,effectiveRound:form.elements.namedItem('effectiveRound')?.value||field.dataset.targetEffectiveRound||undefined};
    const selected=field.value;
    field.innerHTML=skillTargetPlayerOptions(Number(field.dataset.skillTargetRole),payload,selected,(field.dataset.targetExclude||'').split(',').filter(Boolean),field.dataset.targetPlaceholder);
    field.value=[...field.options].some(option=>option.value===selected)?selected:'';
  }
  syncWolfTargets(form);
  enhancePlayerPickers(form);
}
function targetField(name='targetId',selected='',exclude=[],label='技能目标',required=true,roleId=0,payload={}){const placeholder=required?'选择技能目标':'届时由裁判确认';return `<label class="field-label" for="skill-${name}">${label}</label><select id="skill-${name}" name="${name}" ${required?'required':''} ${roleId?skillTargetAttributes(roleId,payload,exclude,placeholder):''}>${skillTargetPlayerOptions(roleId,payload,selected,exclude,placeholder)}</select>`;}
function peacockTribes(payload={}){return Array.isArray(payload.tribes)?payload.tribes:payload.tribe==null?[]:[['纳迦','娜迦'].includes(payload.tribe)?'畸变怪':payload.tribe];}
function eagleArmorFields(payload={}){
  return `<fieldset class="eagle-armor-fields"><legend>八名选手的英雄初始护甲</legend><p class="field-help">填写所选英雄的初始护甲，不包含局中增减。严格高于技能主体初始护甲的选手，本局最多使用两次黑暗之赐；巨型免疫者不受限制。</p><div class="two-fields">${room.players.map(player=>`<label class="field-label" for="eagle-armor-${escapeHTML(player.id)}">${escapeHTML(player.name)}<input id="eagle-armor-${escapeHTML(player.id)}" name="initialArmor:${escapeHTML(player.id)}" data-eagle-armor type="number" min="0" max="100" step="1" value="${escapeHTML(payload.initialArmorByPlayer?.[player.id]??'')}" required></label>`).join('')}</div></fieldset>`;
}
function hawkArmorTaskMarkup(request){
  if(room.phase!=='playing'||Number(request.payload?.copiedRoleId||request.roleId)!==16||(request.kind||request.payload?.mode)==='copy')return '';
  if(!(request.status==='approved'&&request.payload?.awaitingArmor||request.status==='rejected'&&request.hawkArmorSubmittedAt))return '';
  if(!isJudge()&&(isGodSkill(request)||request.playerId!==myPlayer()?.id))return '';
  return `<div class="notice-card"><p>请第一时间配合裁判登记八名选手的英雄初始护甲，核对后通知实际受限制者。</p><button class="button gold" type="button" data-action="declare-hawk-armor" data-request="${escapeHTML(request.id)}">${request.hawkArmorSubmittedAt?'重新登记初始护甲':'登记全员初始护甲'}</button></div>`;
}
function openHawkArmorDialog(requestId){
  const request=room.current.skills.find(item=>item.id===requestId);
  if(!request||!hawkArmorTaskMarkup(request))return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="hawk-armor-form" data-request="${escapeHTML(request.id)}" data-effective-role="16" data-original-role="${request.roleId}"><div class="dialog-heading"><div><p class="eyebrow muted">EAGLE EYE</p><h2 id="skill-dialog-title">苍鹰 · 登记初始护甲</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${eagleArmorFields(request.payload)}<p class="field-help">提交后等待裁判核对；核对通过才通知受限制者。</p></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">提交护甲登记</button></div></form>`;
  dialog.showModal();
}
function demoRabbitRoundBounds(roleId,actorId,god=false,review=false){
  if(roleId!==9||god||review||room.demo?.mode!=='player'||room.roundNumber!==1||room.phase!=='playing'||room.players.find(player=>player.id===actorId)?.number!==2||room.current.picks[actorId]!==9)return null;
  const uses=(room.current.skills||[]).filter(request=>request.actorType!=='god'&&request.playerId===actorId&&request.roleId===9&&request.status!=='rejected');
  const previous=uses[0]?.payload.effectiveRound;
  return {min:previous?Number(previous)+1:2,max:previous?10:9,previous};
}
function skillFields(roleId,payload={},review=false,actorId=null,god=false){const mine=actorId||myPlayer()?.id;const firstGod=god&&room.roundNumber===1;const rabbitRounds=demoRabbitRoundBounds(roleId,mine,god,review);const clock=room.settings?.scheduledSkillRounds&&!review?room.formalCompanion?.gameClock:null;const nextRound=clock?.gameRound?clock.gameRound+1:9;const targetPayload={...payload,...([8,9,10].includes(roleId)?{effectiveRound:payload.effectiveRound||nextRound}:{}),...(roleId===13?{gameRound:payload.gameRound||10}:{})};let content='';if([3,4,6,12,18,19,25].includes(roleId)||review&&roleId===10||roleId===16&&payload.targetId&&!payload.initialArmorByPlayer){const optionalTarget=roleId===10;content+=targetField('targetId',payload.targetId||'',[1,3,19,25].includes(roleId)?[mine]:[],roleId===10?'生效轮实际对手（自动绑定，缺口时核对）':roleId===19?'绑定哪名玩家？':roleId===12?'赋予谁反弹？（可选择自己）':'技能目标',!optionalTarget,roleId,targetPayload);}
  if(roleId===16&&(!payload.targetId||payload.initialArmorByPlayer))content+=room.phase==='pregame'&&!payload.initialArmorByPlayer?'<p class="notice-card">赛前仅确认发动；进入游戏后第一时间配合裁判登记八人的英雄初始护甲。</p>':eagleArmorFields(payload);if(roleId===25)content+='<p class="field-help">目标在结算前保密，仅你和裁判可见，无需通知目标。目标每次击杀一名玩家，你 +1.5 分；目标整局零击杀，你 −1.5 分；若其击杀你，双方平分本技能整局加分。</p>';if(roleId===17){const selected=payload.targetIds||[payload.targetId].filter(Boolean),exclude=[mine].filter(Boolean);content+=`<div class="wolf-targets">${Array.from({length:3},(_,i)=>`<label class="field-label" for="skill-hunt-${i}">狩猎目标 ${i+1}</label><select id="skill-hunt-${i}" name="huntTarget${i}" data-wolf-target ${skillTargetAttributes(roleId,targetPayload,exclude,'选择目标玩家')} required>${skillTargetPlayerOptions(roleId,targetPayload,selected[i]||'',exclude,'选择目标玩家')}</select>`).join('')}</div><p class="field-help">选择三名不同的其他玩家。每次击杀任一目标 +2 分，被任一目标击杀 −2 分；按真实击杀记录结算。</p>`;}
  if(roleId===19)content+='<p class="notice-card">先结算其他技能、反弹与裁判修正，苦命鸳鸯奖励也先计入；最后双方平分最终得分。平均差值不再反转被臭者得分；臭鼬仍获得该次实际变化取反后的一半，不再重新平均。平均值保留小数。</p>';
  if(roleId===1)content+=`<label class="field-label" for="skill-gameRound">发动时的游戏回合</label><input id="skill-gameRound" name="gameRound" type="number" min="10" max="99" value="${payload.gameRound||clock?.gameRound||10}" ${clock?'readonly':''} required><p class="field-help">只登记本回合。下一回合招募开始时，榜位最低的存活选手成为裁决对象，发动者也可能成为对象；可靠榜位自动绑定，缺失或冲突时由裁判核对；目标须在该轮开战前投降出局，可靠日志自动判定执行，未完成则登记违规扣分。</p>`;
  if([8,9,10].includes(roleId))content+=`${clock?`<input type="hidden" name="gameRound" value="${clock.gameRound}">`:firstGod?`<label class="field-label" for="skill-announcementRound">发动时的游戏回合</label><input id="skill-announcementRound" name="gameRound" type="number" min="8" max="9" value="${payload.gameRound||Number(payload.effectiveRound||9)-1}" data-god-announcement required>`:''}<label class="field-label" for="skill-effectiveRound">技能生效：游戏第几回合？</label><input id="skill-effectiveRound" name="effectiveRound" type="number" min="${rabbitRounds?.min??(clock?clock.gameRound+1:firstGod?9:room.workflowVersion===2?2:1)}" max="${rabbitRounds?.max??(roleId===10?100:10)}" value="${rabbitRounds?Math.min(rabbitRounds.max,Math.max(rabbitRounds.min,Number(payload.effectiveRound)||rabbitRounds.min)):payload.effectiveRound||nextRound}" ${firstGod&&!clock?'data-god-effective':''} required><p class="field-help">${clock?`已采集第 ${clock.gameRound} 回合；默认下一回合，可选择更后面的回合。`:'在生效前一回合的战斗阶段申报；'}${roleId===8?'所选回合全场禁止升级酒馆，包含自己。':roleId===9?'所选回合全场必须升级酒馆，包含自己。招募开始（有饰品时选完后）固定升本能力与反弹者的酒馆本数，同轮开战时核对实际升本或未升本，自动判断通过或违规；无法升本由快照交裁判复核，无需截图。':'生效轮招募开始自动绑定实际对位并通知，开战检查最多 6 个随从，违规一次扣 3 分；再下一招募开始技能结束。缺少可靠对位或阵容时由裁判核对。'}${rabbitRounds?rabbitRounds.previous?` 本次为第二次发动，生效回合须晚于第一次的第 ${Number(rabbitRounds.previous)} 回合。`:' 教程会练习两次发动，第一次请选择第 2–9 回合，留出后续回合。':''}</p>`;
  if(review&&roleId===9&&payload.targetId&&!room.settings?.scheduledSkillRounds)content+=`<label class="checkbox-label"><input name="canUpgrade" type="checkbox" ${payload.canUpgrade===true?'checked':''}>已确认实际作用选手能够凑足升级酒馆所需金币</label><p class="field-help">旧版单目标声明由裁判核对实际条件；新版正式对局使用伴侣固定时点的快照。</p>`;
  else if(review&&roleId===9)content+='<p class="field-help">无法升本请在本局信息登记查看固定时点的阵容、手牌与计算明细，由裁判复核。</p>';
  if(roleId===7)content+=targetField('targetId',payload.targetId||'',room.players.filter(p=>(!god&&p.id===mine)||room.current.picks[p.id]===7).map(p=>p.id),'复制哪名选手的动物技能？');
  if(roleId===11)content+='<p class="notice-card">巨型自动生效，免疫全部技能效果，也无法被其他技能选为效果目标；蝮蛇毒液按名次补录事实时会如实记录熊，本次毒液不产生分数变化。</p>';
  if(roleId===12)content+='<p class="notice-card">仅反转动物技能；基础名次积分与裁判调整保持原值。</p>';
  if(roleId===21)content+='<p class="notice-card">单回合对你造成至少 10 点伤害的选手扣 1 分；每项反甲对同一人最多扣 1 分。登记作用人即可，回合与血量选填，也可确认本局没有触发。</p>';
  if(roleId===22){const rounds=payload.gameRounds||[6,8,10],selected=peacockTribes(payload),tribes=window.ZOO_TRIBES||['野兽','恶魔','龙','元素','机械','鱼人','畸变怪','海盗','野猪人','亡灵','中立'];content+=`<fieldset class="peacock-rounds"><legend>任意选择三个不同的游戏回合</legend><div>${Array.from({length:3},(_,i)=>`<label>回合 ${i+1}<input name="peacockRound${i}" data-peacock-round type="number" min="1" max="100" step="1" value="${escapeHTML(rounds[i]??'')}" required></label>`).join('')}</div></fieldset><fieldset class="peacock-rounds peacock-tribes"><legend>比美种族 · 选择 1–2 个</legend><div>${Array.from({length:2},(_,i)=>`<label>种族 ${i+1}${i?'（可选）':''}<select name="peacockTribe${i}" data-peacock-tribe ${i?'':'required'}><option value="">${i?'不选择第二个种族':'请选择种族'}</option>${tribes.map(tribe=>`<option value="${escapeHTML(tribe)}" ${selected[i]===tribe?'selected':selected.includes(tribe)?'disabled':''}>${escapeHTML(tribe)}</option>`).join('')}</select></label>`).join('')}</div></fieldset><p class="field-help">每个指定回合在开战时自动核对真实对手与双方所选种族的随从合计数；缺少可靠阵容时再补录，双种族随从只计一次。双方均 ≥2：双方各 +1 分；否则不达标方 −1 分，达标方 0 分。中立作为独立种族。</p><p class="field-help">赛前提交即自动确认，可在开局前撤回重新声明。${firstGod?'首局第 1–8 回合的战斗不计分。':''}</p>`;}
  if(roleId===23)content+=`<label class="field-label" for="skill-gameRound">昼夜分界回合 · 黄昏</label><input id="skill-gameRound" name="gameRound" type="number" min="6" max="100" step="1" value="${escapeHTML(payload.gameRound??8)}" required><p class="field-help">分界之前为白昼，分界之后为黑夜；分界回合为黄昏，不触发。白昼被对手战胜：双方各 −0.5 分；黑夜你战胜对手：双方各 +0.5 分。平局不触发。</p><p class="field-help">赛前提交即自动确认，可在开局前撤回重新声明。${firstGod?'首局第 1–8 回合的战斗不计分。':''}</p>`;
  if(roleId===13)content+=`<div class="two-fields"><label class="field-label">触发游戏回合<input name="gameRound" type="number" min="1" max="99" value="${payload.gameRound||10}" required></label><label class="field-label">该回合的第几名<input name="targetRank" type="number" min="1" max="8" value="${payload.targetRank||1}" required></label></div>${room.workflowVersion===2&&room.phase==='pregame'?'':targetField('targetId',payload.targetId||'',[],review?'该回合该名次对应的选手':'触发对象（可稍后由裁判记录）',review,roleId,targetPayload)}<p class="field-help">赛前声明回合与名次。${firstGod?'首局第 1–8 回合的毒液无效。':''}到该回合时，由裁判按当时名次确认对应玩家；通常目标 −2 分，若毒到技能主体本人则反转为 +2 分。目标按真实名次补录，可包含巨型免疫的选手，命中时本次毒液不产生分数变化。</p>`;
  if(roleId===14){
    const predictions=Array.isArray(payload.predictions)?payload.predictions:[];
    const randomIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3"/></svg>';
    content+=`<fieldset class="player-predictions"><legend>火眼金睛 · 预测 8 人最终名次</legend><div class="prediction-toolbar"><p class="field-help">点选名次，已占名次自动交换。每猜中一人 +1 分；开局后锁定。</p><span class="prediction-progress" data-prediction-progress aria-live="polite"></span></div>${room.players.map((player,index)=>{
      const row=predictions.find(item=>item.playerId===player.id)||{};
      return `<div class="prediction-row" data-prediction-player="${escapeHTML(player.id)}"><div class="prediction-player"><strong>${escapeHTML(player.name)}</strong><span data-prediction-selection>${row.rank?'第 '+Number(row.rank)+' 名':'待选名次'}</span><button type="button" class="button outline small player-random-button prediction-random" data-action="random-prediction" aria-label="随机竞猜 ${escapeHTML(player.name)} 的名次" title="随机竞猜名次">${randomIcon}</button></div><input type="hidden" name="predictionPlayer${index}" value="${escapeHTML(player.id)}"><div class="prediction-ranks" role="group" aria-label="${escapeHTML(player.name)} 的竞猜名次">${Array.from({length:8},(_,rank)=>`<label class="prediction-rank"><input type="radio" name="predictionRank${index}" data-prediction-rank value="${rank+1}" aria-label="${escapeHTML(player.name)} · 第 ${rank+1} 名" ${Number(row.rank)===rank+1?'checked':''} required><span>${rank+1}</span></label>`).join('')}</div></div>`;
    }).join('')}</fieldset>`;
  }
  if(roleId===26)content+='<p class="notice-card">被真正击杀时引爆，裁判登记爆炸前名次。反弹作用于河豚才倒序，作用于其他存活者则使其幸存；熊免疫爆炸，多名幸存者继续比赛。</p>';
  if(roleId===27)content+='<p class="notice-card">自动生效：处于可被击杀状态却在战斗中存活，每次确认 +1 分。</p>';
  if(roleId===28)content+=`<div class="notice-card koi-roll-info"><strong>好运来 · 服务器公开掷骰</strong><p>提交发动后，服务器会在赛后安全掷两颗 1–6 点骰子，所有玩家同步看到动画和最终点数。第一颗 1–2 为减分、3–6 为加分；第二颗点数取一半。双六直接 +6 分，臭鼬也可以反转这次 +6。</p></div>`;
  if(roleId===20)content+='<p class="notice-card">名次低于熊猫的选手 +1 分；名次高于熊猫的选手 −1 分；熊猫自己第 1 名额外 +1 分。若与熊猫同回合淘汰，裁判可在局中、局后或结算时补充团宠裁定。</p>';
  if(roleId===2)content+='<p class="notice-card">第 4–8 名淘汰时自动采用上浮 2 位的初始名次积分，无需申请或确认，实际名次不变。名次与必要的淘汰回合在出局记录中更正。</p>';
  if(skillTargetEffectRound(roleId,targetPayload)!==null&&Number(roleId)!==13)content+='<p class="field-help">受到巨型免疫保护的选手不列为技能作用目标。</p>';
  return content;
}
function legacyOpenSkillDialog(requestId,god=false){const dialog=document.getElementById('skill-dialog');const request=requestId?(room.current.skills||[]).find(r=>r.id===requestId):null;const review=!!request;god=review?isGodSkill(request):god;const actorId=request?.playerId||(god?room.current.god?.boundPlayerId:myPlayer()?.id);const originalId=review?request.roleId:god?room.current.god?.borrowedRoleId:room.current.picks[actorId];let roleId=originalId;if(originalId===7){if(review){roleId=request.kind==='copy'?7:request.payload.copiedRoleId||(god?godEffectiveRole():ownEffectiveRole())?.id;}else roleId=(god?godEffectiveRole():ownEffectiveRole())?.id||7;}const r=roleById(roleId);if(!r||!actorId&&!god){toast(god?'请先在赛前选择借用技能':'请先入座并获得本局身份',true);return;}if(god&&!review&&!godSkillAllowed(roleId)){toast('当前阶段无法发动此共生技能',true);return;}dialog.innerHTML=`<form id="${review?'review-skill-form':'skill-form'}" data-request="${request?.id||''}" data-effective-role="${roleId}" data-original-role="${originalId}" data-actor-type="${god?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">${review?'REFEREE CONFIRMATION':'YOUR ANIMAL ABILITY'}</p><h2 id="skill-dialog-title">${god?'上帝 → ':''}${r.name} · ${r.skill}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${god?`<p class="panel-description">${actorId?`共生 ${escapeHTML(playerName(actorId))} · 技能中的“自己”指这名选手。`:'首局先确认赛前声明，第 8 回合绑定共生者后，效果才作用于这名选手。'}</p>`:review?`<p class="panel-description">${escapeHTML(playerName(request.playerId))} 的技能申请</p>`:''}${god&&room.roundNumber===1?'<p class="notice-card">首局前 8 回合的效果不生效，第 9 回合起作用于共生者；开局限定效果本局无效。</p>':''}${skillDescriptionMarkup(r,{className:'skill-rule',includeNote:false})}${skillFields(roleId,request?.payload||{},review,actorId,god)}${review?`<label class="field-label" for="judge-note">裁判记录</label><textarea id="judge-note" name="judgeNote" maxlength="200" placeholder="例如：目标已完成升级酒馆，或已核对阵容"></textarea><label class="checkbox-label"><input name="executionConfirmed" type="checkbox" required>已核对目标、条件与游戏内执行情况</label>`:''}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions">${review?'<button type="button" class="button outline" data-action="reject-skill" data-request="'+request.id+'">退回申请</button><button class="button gold" data-submit type="submit">确认完成</button>':'<button type="button" class="button outline" data-action="close-dialog">稍后再说</button><button class="button gold" data-submit type="submit">提交技能申请</button>'}</div></form>`;enhancePlayerPickers(dialog);dialog.showModal();}
function readSkillPayload(form){const data=new FormData(form);const payload={};for(const [key,value] of data){if(['judgeNote','executionConfirmed','canUpgrade','targetIds'].includes(key)||key.startsWith('huntTarget')||key.startsWith('peacockRound')||key.startsWith('peacockTribe')||key.startsWith('initialArmor:')||key.startsWith('predictionPlayer')||key.startsWith('predictionRank')||value==='')continue;payload[key]=['gameRound','effectiveRound','targetRank','rank'].includes(key)?Number(value):value;}if(Number(form.dataset.effectiveRole)===14){payload.predictions=Array.from({length:room.players.length},(_,i)=>({playerId:data.get('predictionPlayer'+i),rank:Number(data.get('predictionRank'+i))}));}if(Number(form.dataset.effectiveRole)===16&&!form.querySelector('[data-eagle-armor]')&&!payload.targetId){payload.armorBased=true;payload.awaitingArmor=true;}if(Number(form.dataset.effectiveRole)===16&&form.querySelector('[data-eagle-armor]')){payload.armorBased=true;payload.initialArmorByPlayer=Object.fromEntries([...data].filter(([key])=>key.startsWith('initialArmor:')).map(([key,value])=>[key.slice(13),value===''?null:Number(value)]));}if(Number(form.dataset.effectiveRole)===17)payload.targetIds=[0,1,2].map(i=>data.get('huntTarget'+i)).filter(Boolean);if(Number(form.dataset.effectiveRole)===22){payload.gameRounds=[0,1,2].map(i=>Number(data.get('peacockRound'+i)));payload.tribes=[0,1].map(i=>data.get('peacockTribe'+i)).filter(Boolean);}if(Number(form.dataset.effectiveRole)===9&&form.elements.canUpgrade)payload.canUpgrade=form.elements.canUpgrade.checked;if(Number(form.dataset.originalRole)===7){payload.mode=Number(form.dataset.effectiveRole)===7?'copy':'use';if(form.dataset.copiedRole)payload.copiedRoleId=Number(form.dataset.copiedRole);}return payload;}
function readSkillRevisionPayload(form){
  const effectiveRole=Number(form.dataset.effectiveRole),data=new FormData(form);
  if(effectiveRole===13){
    const hits=[...form.querySelectorAll('[data-poison-hit]')].map((group,index)=>{const gameRound=Number(data.get('poisonRound'+index)),targetRank=Number(data.get('poisonRank'+index)),targetId=data.get('poisonTarget'+index);return {gameRound,targetRank,...(targetId?{targetId}: {})};});
    return {hits};
  }
  const payload=readSkillPayload(form);
  // mode/copiedRoleId describe the original parrot request. They are not
  // editable fields; the server keeps the request identity and re-derives a
  // copied role when its target changes.
  delete payload.mode;delete payload.copiedRoleId;
  return payload;
}
function syncPeacockRounds(form){if(!form)return;const fields=[...form.querySelectorAll('[data-peacock-round]')];for(const field of fields){const duplicate=field.value!==''&&fields.some(other=>other!==field&&other.value!==''&&Number(other.value)===Number(field.value));field.setCustomValidity(duplicate?'三个回合必须不同':'');}const tribeFields=[...form.querySelectorAll('[data-peacock-tribe]')];for(const field of tribeFields){const others=tribeFields.filter(other=>other!==field).map(other=>other.value).filter(Boolean);for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&others.includes(option.value);field.setCustomValidity(field.value&&others.includes(field.value)?'两个种族必须不同':'');}}
function syncWolfTargets(form){if(!form)return;const fields=[...form.querySelectorAll('[data-wolf-target]')],selected=fields.map(field=>field.value).filter(Boolean);for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(id=>id===field.value).length>1?'请选择不同的目标玩家':'');}}
function syncPredictions(form){
  if(!form)return;
  const fields=[...form.querySelectorAll('[data-prediction-rank]')];
  if(fields.some(field=>field.type==='radio')){
    const group=form.querySelector?.('.player-predictions')||form,previous=JSON.parse(group.dataset.predictionSelection||'{}');
    const changed=fields.find(field=>field.checked&&previous[field.name]!==field.value);
    const occupied=changed&&fields.find(field=>field.checked&&field.name!==changed.name&&field.value===changed.value);
    if(occupied){const replacement=previous[changed.name]||'';fields.filter(field=>field.name===occupied.name).forEach(field=>field.checked=field.value===replacement);}
    const selected=fields.filter(field=>field.checked),counts=new Map();selected.forEach(field=>counts.set(field.value,(counts.get(field.value)||0)+1));
    fields.forEach(field=>field.setCustomValidity(field.checked&&counts.get(field.value)>1?'8 个名次不能重复':''));
    group.dataset.predictionSelection=JSON.stringify(Object.fromEntries(selected.map(field=>[field.name,field.value])));
    for(const row of group.querySelectorAll('.prediction-row')){const field=row.querySelector('[data-prediction-rank]:checked'),label=row.querySelector('[data-prediction-selection]');if(label)label.textContent=field?'第 '+field.value+' 名':'待选名次';}
    const progress=group.querySelector('[data-prediction-progress]');if(progress)progress.textContent=`已选 ${selected.length} / 8`;
    return;
  }
  const selected=fields.map(field=>field.value).filter(Boolean);
  for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(rank=>rank===field.value).length>1?'8 个名次不能重复':'');}
}
document.addEventListener('submit',async event=>{const form=event.target;if(!(form instanceof HTMLFormElement))return;event.preventDefault();if(room?.demo?.observer&&room.demo.mode==='auto'&&app.contains(form))return;if(form.dataset.demoPreview&&room?.demo?.mode==='auto'){await demoGuide?.auto(room.demo.automation?.key);return;}if(Number(form.dataset.effectiveRole)===22&&['skill-form','review-skill-form'].includes(form.id)){syncPeacockRounds(form);if(!form.reportValidity())return;}const data=new FormData(form);
  if(form.matches('.formal-completion-form,.formal-review-form,.formal-conflict-form,.formal-pregame-form')){
    if(busy||!form.reportValidity())return;
    setBusy(true);
    try{
      const payload=form.matches('.formal-pregame-form')?{type:'pregame_ready',confirmed:form.elements.confirmed.checked}
        :form.matches('.formal-conflict-form')?{type:'review_conflict',issueKey:form.dataset.issue,confirmed:form.elements.confirmed.checked,note:form.elements.note.value}
        :form.matches('.formal-review-form')?{type:'review'}:{type:'complete',...globalThis.ZooFormalCompanion.readFormalCompletion(form)};
      const result=await api(`/api/rooms/${encodeURIComponent(room.id)}/companion`,{...payload,revision:room.revision});
      clearFormDraft(form);acceptRoom(result.room,true);toast(payload.type==='review'?'本局记录已确认':'补录已保存，请继续核对待补信息');
    }catch(error){toast(error.message,true);if(error.status===409)try{acceptRoom((await api(`/api/rooms/${encodeURIComponent(room.id)}`)).room,true);}catch{}}
    finally{setBusy(false);}return;
  }
  if(form.id==='animal-refresh-form'){await submitAnimalRefresh(form);return;}
  if(form.matches('.formal-upgrade-review-form')){if(!isJudge()||!form.reportValidity())return;if(await act('review_formal_upgrade_affordability',{requestId:form.dataset.request,playerId:form.dataset.player,gameRound:Number(form.dataset.round),acceptedCannotUpgrade:data.get('acceptedCannotUpgrade')==='true',note:String(data.get('note')||'')},'升本条件复核已保存'))clearFormDraft(form);return;}
  if(form.matches('.formal-execution-penalty-form')){if(!isJudge()||!form.reportValidity())return;if(await act('review_formal_execution_penalty',{penaltyId:form.dataset.penalty,active:data.get('active')==='true',note:String(data.get('note')||'')},'执行违规扣分核对已保存'))clearFormDraft(form);return;}
  if(form.matches('.formal-execution-evidence-review-form')){if(!isJudge()||!form.reportValidity())return;const requirement=form.dataset.requirement,observedCount=Number(data.get('observedCount')),actualUse=data.get('actualUse'),fox=requirement==='maximum_six_minions';if(!Number.isInteger(observedCount)||observedCount<0||observedCount>7||!fox&&!['play_minion','do_not_play_minion'].includes(requirement)||!fox&&!['true','false','cannot'].includes(actualUse))return;const hadPlayed=actualUse==='true',cannotPlay=actualUse==='cannot';if(!fox&&(observedCount>0&&!hadPlayed||cannotPlay&&requirement!=='play_minion')){toast('请核对实际开战阵容与使用随从记录后重试',true);return;}const details={windowClosed:true,observedCount,...(!fox?{hadPlayed,...(cannotPlay?{cannotPlay:true}:{})}:{})},violation=fox?observedCount>6:requirement==='play_minion'?!hadPlayed&&!cannotPlay:hadPlayed;if(await act('review_formal_execution_evidence',{requestId:form.dataset.request,playerId:form.dataset.player,gameRound:Number(form.dataset.round),requirement,conflictDigest:form.dataset.digest,verdict:violation?'violation':'satisfied',details,note:String(data.get('note')||'')},'开战执行冲突复核已保存'))clearFormDraft(form);return;}
  if(form.matches('.formal-target-conflict-review-form')){if(!isJudge()||!form.reportValidity()||data.get('confirmed')!=='true')return;if(await act('review_formal_target_conflict',{requestId:form.dataset.request,scope:form.dataset.scope,digest:form.dataset.digest,confirmed:true,note:String(data.get('note')||'')},'当前技能登记已核对'))clearFormDraft(form);return;}
  if(form.id==='crowd-pick-advance-form'){await submitCrowdPickAdvance(form);return;}
  if(form.id==='achievement-report-form'){await submitAchievementReport(form,data);return;}
  if(form.id==='god-role-form'){if(await act('choose_god_role',{roleId:Number(data.get('roleId'))},'共生技能已选择'))clearFormDraft(form);return;}
  if(form.id==='god-bind-form'){if(await act('bind_god',{gameRound:8,playerId:data.get('playerId')},'第 8 回合共生者已补录'))clearFormDraft(form);return;}
  if(form.id==='seat-inheritance-form'){if(!form.elements.confirm?.checked)return;if(await act('join',{seat:Number(form.dataset.seat),inheritPlayerId:form.dataset.player,confirmInheritance:true},'已确认继承席位并入座'))document.getElementById('skill-dialog').close();return;}
  if(form.id==='rename-room-form'){const result=await act('rename_room',{title:String(data.get('title')||'').trim()},'房间名称已更新');if(result){formDrafts.delete(formDraftKey(form));roomNameEditor=false;render();}return;}
  if(form.id==='room-dissolve-form'){await act('dissolve_room',{},'房间已解散，已返回赛事大厅');return;}
  if(form.id==='room-finish-form'){const result=await act('finish_match',{},'房间已按上局结果完赛');if(result)navigateHall('history');return;}
  if(form.id==='restart-beta-game-form'){
    if(room.id!==form.dataset.room||room.revision!==Number(form.dataset.revision)){document.getElementById('skill-dialog').close();toast('房间状态已变化，请重新确认本次测试。',true);return;}
    const result=await act('restart_beta_game',{},'旧记录已保留，正在准备下一场测试');
    if(result)document.getElementById('skill-dialog').close();return;
  }
  if(form.id==='skunk-target-edit-form'){const result=await act('revise_skill',{requestId:form.dataset.request,payload:{targetId:data.get('targetId')},note:'裁判更改臭鼬反弹目标'},'臭鼬反弹目标已更新');if(result)document.getElementById('skill-dialog').close();return;}
  if(form.id==='skill-notification-confirmation-form'){await submitSkillNotificationConfirmation(form,data);return;}
  if(form.id==='skill-notification-form'){
    const requestId=form.dataset.request,request=room.current.skills.find(item=>item.id===requestId);
    const targetId=data.get('notificationTarget');
    if(targetId&&!await act('revise_skill',{requestId,payload:{...request.payload,targetId}}))return;
    if(await act(form.dataset.receipt==='true'?'acknowledge_skill':'notify_skill',{requestId,requireEvidence:data.get('requireEvidence')==='on'},'已确认收到并通知相关选手'))document.getElementById('skill-dialog').close();
    return;
  }
  if(form.id==='skill-reply-form'){
    if(busy)return;
    const submittedRoomId=room?.id;const submittedRequestId=form.dataset.request;
    replySubmission=form;
    const files=[...form.elements.screenshots.files];const note=String(data.get('note')||'').trim();const error=document.getElementById('reply-error');
    if(error)error.textContent='';
    setBusy(true);
    try{
      if(files.length>4)throw new Error('每次回复最多上传 4 张截图');
      if(!files.length&&!note)throw new Error('请填写回复说明，或选择截图');
      for(const file of files)if(!['image/png','image/jpeg','image/webp'].includes(screenshotType(file))||file.size>6*1024*1024||!file.size)throw new Error('截图须为 PNG / JPG / WebP，单张不超过 6 MB');
      form.uploadedScreenshots??=new Map();const attachments=[];
      for(const file of files){const key=`${file.name}:${file.size}:${file.lastModified}`;let attachment=form.uploadedScreenshots.get(key);if(!attachment){attachment=await uploadSkillScreenshot(form.dataset.request,file);form.uploadedScreenshots.set(key,attachment);}attachments.push(attachment.id);}
      const evidenceForIds=isJudge()?data.getAll('evidenceForIds'):[];
      if(evidenceForIds.length&&!attachments.length)throw new Error('代选手提供观战证据时，请同时选择截图');
      if(room?.id!==submittedRoomId||!room.current.skills.some(r=>r.id===submittedRequestId))throw new Error('该项技能已结束，请查看当前局');
      const result=await act('reply_skill',{requestId:submittedRequestId,note,attachments,...(isJudge()?{evidenceForIds}:{})});
      if(result){if(form.isConnected)document.getElementById('skill-dialog').close();toast('回复已发送给裁判');}
    }catch(err){if(error?.isConnected)error.textContent=err.message;toast(err.message,true);}finally{replySubmission=null;setBusy(false);}return;
  }
  if(form.id==='viper-target-form'){
    const request=room.current.skills.find(r=>r.id===form.dataset.request);if(!request)return;
    const hits=(request.payload.hits||[request.payload]).map((hit,i)=>({gameRound:hit.gameRound,targetRank:hit.targetRank,targetId:data.get(`target${i}`)}));
    const result=await act('confirm_viper_target',{requestId:request.id,payload:{hits}});
    if(result){document.getElementById('skill-dialog').close();toast('毒液对应玩家已确认，结算将自动计分');}return;
  }
  if(form.id==='panda-adjudication-form'){
    const overrides=room.players.flatMap(player=>{const value=data.get(`delta-${player.id}`);return value==null||value===''?[]:[{playerId:player.id,delta:Number(value),reason:String(data.get('note')||'裁判确认淘汰时点')}];});
    const result=await act('adjudicate_panda',{requestId:form.dataset.request,payload:{simultaneousPlayerIds:data.getAll('simultaneousPlayerIds'),overrides},note:String(data.get('note')||'')});
    if(result){document.getElementById('skill-dialog').close();toast('团宠裁定已保存，积分已重新计算');}return;
  }
  if(form.classList.contains('skunk-damage-form')){
    const noTrigger=form.elements.noTrigger.checked;
    const entries=noTrigger?[]:[...form.querySelectorAll('[data-skunk-slot]')].map(row=>{const n=row.dataset.skunkSlot;return {outcome:'loss',killerId:data.get('source'+n),gameRound:data.get('round'+n)===''?null:Number(data.get('round'+n)),damage:data.get('damage'+n)===''?null:Number(data.get('damage'+n))};});
    if(!noTrigger&&entries.some(entry=>!entry.killerId)){toast('请选择作用人，或勾选本局未触发',true);return;}
    if(await act('report_skunk_damage',{skillRequestId:form.dataset.skill,...(isJudge()?{playerId:form.dataset.player}:{}),entries,noTrigger},isJudge()?'反甲登记已确认':'已提交裁判核对，仅你和裁判可见')){clearFormDraft(form);skunkRoundCounts.delete(skunkRoundKey(form.dataset.skill));render();}return;
  }
  if(form.id==='elimination-edit-form'){await reviseElimination(form);return;}
  if(form.id==='pregame-start-form'){await submitPregameStart(form);return;}
  if(form.id==='postgame-start-form'){await submitPostgameStart(form);return;}
  if(form.id==='identity-form'){
    const account=currentAccount(),name=account?.name||String(data.get('name')||'').trim(),role=data.get('role');
    if(!account){const field=form.elements.name;field.setCustomValidity(battleTagRules.isValid(name)?'':battleTagRules.error);}
    if(role==='judge'&&!judgeIdentityAllowed()){identityNotice=judgeTutorialNotice();render();return;}
    if(!form.reportValidity())return;
    setBusy(true);
    try{const repair=!account&&identityNeedsBattleTag();session=await api(repair?'/api/session/identity':'/api/session',repair?{name}:account?{role}:{name,role});saveIdentity(session);identityNotice='';history.replaceState(null,'',selectedRoomId?roomURL(selectedRoomId):hallURL());if(selectedRoomId)await enterRoom(selectedRoomId);else{await refreshRooms();render();}}
    catch(err){render();toast(err.message,true);}finally{setBusy(false);}return;
  }
  if(form.id==='join-room-form'){await enterRoom(String(data.get('roomId')).trim());return;}
  if(form.id==='create-room-form'){setBusy(true);try{const result=await api('/api/rooms',{title:data.get('title'),plannedRounds:Number(data.get('plannedRounds')),baseScores:Array.from({length:8},(_,i)=>Number(data.get('score'+i))),orderBasis:'total',settings:{skunkDamageMode:'single',pregameConfirmationVersion:1,postgameConfirmationVersion:1,...(serverInfo.fullCompanionTestOnly?{betaTest:true}:{})}});await enterRoom(result.room.id);toast(result.room.betaTest?.fullCompanionTest?'八人伴侣测试房已创建，等待八名真人入座':result.room.betaTest?.enabled?'测试房已创建，请先入座，再补齐人机开始':'房间已创建，等待八名选手入座');}catch(err){toast(err.message,true);}finally{setBusy(false);}return;}
  if(form.classList.contains('seat-edit-form')){if(await act('set_seat',{seat:Number(form.dataset.seat),name:String(data.get('name')).trim()},'座位名字已保存'))clearFormDraft(form);return;}
  if(form.classList.contains('seat-action-form')){if(await act(form.dataset.restore==='1'?'restore_player':'move_seat',{playerId:form.dataset.player,seat:Number(data.get('seat'))},form.dataset.restore==='1'?'已恢复入场，等待选手重新连接':'座位已更新'))clearFormDraft(form);return;}
  if(form.classList.contains('rename-form')){const name=String(data.get('name')).trim();const result=await act('rename',{playerId:form.dataset.player,name});if(result){formDrafts.delete(formDraftKey(form));nameEditor=null;render();toast('名字已更新');}return;}
  if(form.classList.contains('adjust-form')){if(await act('adjust',{playerId:form.dataset.player,value:Number(data.get('value')),note:data.get('note')},'裁判修正已保存'))clearFormDraft(form);return;}
  if(form.id==='rooster-survivors-form'){const event=(room.current.combatEvents||[]).find(item=>item.id===form.dataset.event);if(!event||!isJudge())return;if(await act('record_combat',{killerId:event.killerId,victimId:event.victimId,gameRound:event.gameRound,damage:event.damage??null,lethal:true,alivePlayerIds:data.getAll('alivePlayerIds')},'回合结束后的存活名单已更新，请重新核对局后结果'))document.getElementById('skill-dialog').close();return;}
  if(form.id==='pufferfish-order-form'){syncPufferfishOrder(form);if(!form.reportValidity())return;const rankings=[...form.querySelectorAll('[data-pufferfish-rank]')].map(field=>field.value);if(await act('record_pufferfish_order',{rankings},'爆炸前名次已确认，幸存者继续比赛，其余出局顺序已登记'))clearFormDraft(form);return;}
  if(form.id==='combat-form'){if(await act('record_combat',{killerId:data.get('killerId'),victimId:data.get('victimId'),gameRound:Number(data.get('gameRound')),damage:data.get('damage')===''?null:Number(data.get('damage')),lethal:form.elements.lethal.checked},'关键战斗已记录'))clearFormDraft(form);return;}
  if(form.id==='hawk-armor-form'){if(!form.reportValidity())return;if(await act('declare_hawk_armor',{requestId:form.dataset.request,payload:readSkillPayload(form)},'初始护甲已登记，等待裁判核对'))document.getElementById('skill-dialog').close();return;}
  if(form.classList.contains('player-combat-form')){
    const targetId=data.get('combatTargetId'),mine=myPlayer()?.id,effective=Number(form.dataset.effectiveRole),death=data.get('outcome')==='death';
    const killerId=[24,25].includes(effective)?form.dataset.combatSubject||mine:effective===17?death?targetId:mine:data.get('killerId'),victimId=effective===17?death?mine:targetId:targetId;
    if(await act('record_combat',{skillRequestId:form.dataset.skill,killerId,victimId,gameRound:Number(data.get('gameRound')),lethal:true,damage:null,...(effective===24&&data.get('specifyAlivePlayers')?{alivePlayerIds:data.getAll('alivePlayerIds')}: {})},'击杀记录已提交，等待裁判核对'))clearFormDraft(form);
    return;
  }
  if(form.classList.contains('quick-skill-review')){await submitQuickReview(form,data);return;}
  if(form.classList.contains('skill-battle-form')){await submitSkillBattle(form,data);return;}
  if(form.id==='judge-skill-edit-form'){if(Number(form.dataset.effectiveRole)===14)syncPredictions(form);if(!form.reportValidity())return;const payload=readSkillRevisionPayload(form);const result=await act('revise_skill',{requestId:form.dataset.request,payload,note:'裁判修改本局技能申报'},'技能申报已修改并同步');if(result)document.getElementById('skill-dialog').close();return;}
  if(form.id==='skill-form'||form.id==='review-skill-form'){if(Number(form.dataset.effectiveRole)===14)syncPredictions(form);if(!form.reportValidity())return;const review=form.id==='review-skill-form';const god=form.dataset.actorType==='god';const result=review?await confirmSkillRequest(form.dataset.request,readSkillPayload(form),data.get('judgeNote')||''):await act(god?'request_god_skill':'request_skill',{payload:readSkillPayload(form)});if(result&&!review){document.getElementById('skill-dialog').close();const latest=(room.current.skills||[]).filter(request=>god?isGodSkill(request):!isGodSkill(request)&&request.playerId===myPlayer()?.id).at(-1);toast(latest?.automaticReason==='score_only'?'技能已自动确认，将在结算时计算':'已通知裁判，技能详情仅你和裁判可见');}return;}
});
document.addEventListener('toggle',event=>{if(event.target.matches?.('.seat-manager'))membershipExpanded=event.target.open;if(event.target.matches?.('.completed-skills'))completedSkillsExpanded=event.target.open;if(event.target.matches?.('.achievement-registration > details')&&app.contains(event.target))achievementRegistrationExpanded=event.target.open;},true);
document.addEventListener('change',async event=>{const target=event.target;if(target.matches('[data-god-alive]')){syncGodAliveChoices(target.closest('form'));return;}if(target.matches('[data-god-announcement]')){target.form.elements.effectiveRound.value=Number(target.value)+1;syncSkillTargetChoices(target.form);return;}if(target.matches('[data-god-effective]')){target.form.elements.gameRound.value=Number(target.value)-1;syncSkillTargetChoices(target.form);return;}if(target.matches('[data-skunk-no-trigger],[data-skunk-source]'))syncSkunkForm(target.closest('form'));if(target.matches('[data-wolf-target]'))syncWolfTargets(target.closest('form'));if(target.matches('[data-prediction-rank]'))syncPredictions(target.closest('form'));const review=target.closest('form');if((review?.id==='review-skill-form'||review?.classList.contains('quick-skill-review'))&&(target.name==='targetId'||target.matches('[data-wolf-target],[data-prediction-rank]'))&&target.value){const payload=readSkillPayload(review);if(target.matches('[data-wolf-target]')&&(payload.targetIds.length!==3||new Set(payload.targetIds).size!==3))return;if(target.matches('[data-prediction-rank]')&&(payload.predictions.length!==8||payload.predictions.some(item=>!item.playerId||item.rank<1||item.rank>8)||new Set(payload.predictions.map(item=>item.rank)).size!==8))return;delete payload.canUpgrade;delete payload.rank;await act('revise_skill',{requestId:review.dataset.request,payload},'实际目标已更新，仅裁判和申请人可见');return;}if(target.matches('[data-elimination-player]')){if(target.value!==''&&!target.validity.valid){toast('淘汰回合须为 1–100 的整数',true);return;}await act('set_elimination_round',{playerId:target.dataset.eliminationPlayer,gameRound:target.value===''?null:Number(target.value)},'淘汰回合已登记');return;}if(target.matches('[data-rank]')){await act('rank',{rank:Number(target.dataset.rank),playerId:target.value||null});return;}if(target.id==='draft-player'){editingPlayerId=target.value;selectionKey='';render();}if(target.id==='planned-rounds'){document.querySelectorAll('[data-rounds]').forEach(b=>b.classList.toggle('active',Number(b.dataset.rounds)===Number(target.value)));}});
document.addEventListener('click',async event=>{const button=event.target.closest('button');if(!button||button.disabled)return;
  if(room?.demo?.observer&&room.demo.mode==='auto'&&app.contains(button)&&!button.matches('[data-flip-control],[data-action="audit-round"],[data-action="demo_exit"],[data-action="leave-room"],[data-action="copy-room"]'))return;
  if(button.hasAttribute('data-flip-control')){const card=button.closest('[data-arena-flip]');const key=card.dataset.arenaFlip;const pinned=!arenaPinnedFlips.has(key);if(pinned)arenaPinnedFlips.add(key);else arenaPinnedFlips.delete(key);setArenaFlip(card,pinned);return;}
  if(button.dataset.room){editingPlayerId=null;await enterRoom(button.dataset.room);return;}
  if(button.dataset.rounds){document.getElementById('planned-rounds').value=button.dataset.rounds;document.querySelectorAll('[data-rounds]').forEach(b=>b.classList.toggle('active',b===button));return;}
  if(button.dataset.draft==='stage'){await updateStageDraft(button,stageDraftClickBans(event));return;}
  if(button.dataset.draft==='ban'){if(busy)return;const id=Number(button.dataset.role),playerId=button.dataset.player;const selection=new Set(room.current.bans[playerId]||[]),required=room.roundNumber===1?1:4;if(selection.has(id))selection.delete(id);else if(required===1){selection.clear();selection.add(id);}else if(selection.size<required)selection.add(id);else{toast('先释放一位动物，再选择新的禁用',true);return;}await act('ban',{playerId,roles:[...selection],confirmed:selection.size===required});return;}
  if(button.dataset.draft==='pick'){await act('pick',{playerId:button.dataset.player,roleId:Number(button.dataset.role)},'本局身份已选择');return;}
  if(button.dataset.editSkill){openJudgeSkillEditDialog(button.dataset.request);return;}
  const action=button.dataset.action;if(!action)return;
  if(action==='start-beta-test'){await startBetaTestRoom();return;}
  if(action==='restart-beta-game'){openRestartBetaGameDialog();return;}
  if(action==='edit-achievement-report'){editAchievementReport(button.dataset.report);return;}
  if(action==='approve-achievement-report'||action==='reject-achievement-report'){await resolveAchievementReport(button,action==='approve-achievement-report');return;}
  if(action==='declare-hawk-armor'){openHawkArmorDialog(button.dataset.request);return;}
  if(['view-postgame-combat','view-combat-registration','view-postgame-armor'].includes(action)){
    document.getElementById('skill-dialog').close();
    const mine=myPlayer()?.id,preparation=room.current.postgamePreparation;
    const waitingCombat=(preparation?.combatChecks||[]).some(check=>check.required&&check.status!=='approved'&&(isJudge()||check.kind!=='god'&&check.playerId===mine));
    const armor=(preparation?.armorChecks||[]).find(check=>check.required&&check.status!=='approved'&&(isJudge()||check.kind!=='god'&&check.playerId===mine));
    const armorTarget=armor&&(document.getElementById('skill-battle-form-'+armor.skillRequestId+'-armored_win')||document.querySelector('[data-battle-skill="'+CSS.escape(armor.skillRequestId)+'"]'));
    const target=action==='view-combat-registration'?document.getElementById('combat-skill-'+button.dataset.request):action==='view-postgame-armor'||!waitingCombat&&armor?armorTarget:document.getElementById('postgame-combat-checks');
    target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
    (target?.querySelector('select,input,button')||target)?.focus({preventScroll:true});
    return;
  }
  if(action==='submit-postgame-combat-check'){
    await act('submit_postgame_combat_check',{skillRequestId:button.dataset.request,noTrigger:button.dataset.noTrigger==='true'},isJudge()?'局后结果已确认':'局后结果已提交，等待裁判确认');
    return;
  }
  if(action==='approve-postgame-combat-check'||action==='reject-postgame-combat-check'){
    const approved=action==='approve-postgame-combat-check';
    await act('resolve_postgame_combat_check',{skillRequestId:button.dataset.request,approved,note:approved?'已核对本局实际击杀结果':'请核对实际击杀与回合结束后的存活名单后重新登记'},approved?'局后结果已确认':'局后登记已退回');
    return;
  }
  if(action==='demo_exit'){exitRoom();return;}
  if(action==='create-demo'){await enterDemoRoom(null,demoRoomsAllowed()?null:room?.demo?.mode);return;}
  if(action==='demo-mode'){await act('demo_mode',{mode:button.dataset.mode});return;}
  if(['demo_fill','demo_pause','demo_resume'].includes(action)){await act(action);return;}
  if(action==='stage-ban-role'){await updateStageDraft(button,true);return;}
  if(action==='confirm-stage-draft'){const playerId=button.dataset.player;if(!busy&&playerId===stageDraftTurnId()&&(isJudge()||myPlayer()?.id===playerId))await act('stage_draft',{playerId,roleId:room.current.picks[playerId]||null,roles:room.current.bans[playerId]||[],confirmed:true},'选择与禁用已锁定');return;}
  if(['random-player','random-wolf-targets','random-skunk-targets','random-predictions','random-prediction','random-player-checkboxes'].includes(action)){randomizePlayerControl(button);return;}
  if(action==='enable-collaboration-sound'){collaborationSound.unlock();return;}
  if(action==='acknowledge-judge-work'){acknowledgeJudgeWork();return;}
  if(action==='acknowledge-collaboration'){const requests=button.dataset.request?activeCollaborationRequests().filter(request=>request.id===button.dataset.request):collaborationAcknowledgementRequests();await acknowledgeCollaborations(requests);return;}
  if(action==='record-elimination'){await recordElimination(button.dataset.player);return;}
  if(action==='edit-elimination'){openEliminationDialog(button.dataset.player);return;}
  if(action==='undo-elimination'){const form=button.closest('#elimination-edit-form');if(form)await reviseElimination(form,true);return;}
  if(action==='audit-round'){auditRoundNumber=Number(button.dataset.round);render();document.getElementById(`audit-round-${auditRoundNumber}`)?.focus({preventScroll:true});return;}
  if(action==='toggle-settlement-adjustments'){toggleSettlementAdjustments();return;}
  if(action==='recover-ownership'){await recoverOwnership();return;}
  if(action==='edit-room-name'){roomNameEditor=true;render();const field=document.getElementById('rename-room-form')?.elements.title;if(field){field.focus({preventScroll:true});field.select();}return;}
  if(action==='cancel-room-name'){formDrafts.delete('rename-room-form');roomNameEditor=false;render();return;}
  if(action==='confirm-dissolve-room'){openDissolveDialog();return;}
  if(action==='confirm-finish-match'){openFinishMatchDialog();return;}
  if(action==='transfer-god'){const judgeName=button.dataset.judgeName;if(isJudge()&&room.god&&judgeName!==room.god.name&&room.judges?.some(judge=>judge.name===judgeName))await act('transfer_god',{judgeName},'上帝身份已移交，积分继续保留');return;}
  if(action==='open-god-skill'){openSkillDialog(undefined,true);return;}
  if(['god-alive-add','god-alive-remove','god-alive-up','god-alive-down'].includes(action)){const ids=[...godAliveIds()];if(action==='god-alive-add'&&ids.length<8)ids.push('');else if(action==='god-alive-remove'&&ids.length>1)ids.pop();else if(action==='god-alive-up'||action==='god-alive-down'){const index=Number(button.dataset.index);const target=index+(action==='god-alive-up'?-1:1);if(target>=0&&target<ids.length)[ids[index],ids[target]]=[ids[target],ids[index]];}godAliveDrafts.set(godAliveKey(),ids);formDrafts.delete('god-bind-form');render();return;}
  if(action==='edit-name'){nameEditor={id:button.dataset.player,context:button.dataset.context};render();const field=document.getElementById(`rename-${nameEditor.context}-${nameEditor.id}`)?.elements.name;if(field){field.focus({preventScroll:true});field.select();}return;}
  if(action==='cancel-name'){const nameForm=document.getElementById(`rename-${nameEditor?.context}-${nameEditor?.id}`);if(nameForm)formDrafts.delete(formDraftKey(nameForm));nameEditor=null;render();return;}
  if(action==='close-dialog'){if(replySubmission){toast('截图正在发送，请稍候');return;}document.getElementById('skill-dialog').close();return;}
  if(action==='refresh-rooms'){await refreshRooms();return;}
  if(action==='history-page'){
    const page=Number(button.dataset.page);
    if(room||hallView!=='history'||button.disabled||!Number.isInteger(page))return;
    historyPage=page;
    const list=document.getElementById('room-list');
    if(list){list.innerHTML=roomListMarkup();list.scrollIntoView({behavior:'instant',block:'start'});list.querySelector(`[data-page="${historyPage+(page>1?-1:1)}"]:not(:disabled)`)?.focus({preventScroll:true});}
    return;
  }
  if(action==='join-seat'){const seat=Number(button.dataset.seat),previous=vacantSeatRecord(seat),registered=session?.role==='player'?room.players.find(p=>p.id===ownedPlayerId||(!ownedPlayerId&&p.name===session.name)):null;if(previous&&!registered){openSeatInheritanceDialog(seat,previous);return;}await act('join',{seat},registered?'已重新入座，序号、角色和积分已保留':'入座成功');return;}
  if(action==='record-roster-elimination'){if(!canRecordElimination())return;if(room.current.rankings.indexOf(button.dataset.player)>0)openEliminationDialog(button.dataset.player);else void recordElimination(button.dataset.player);return;}
  if(action==='open-skill'){openSkillDialog();return;}
  if(action==='open-animal-refresh'){await openAnimalRefreshDialog();return;}
  if(action==='confirm-draw-animal'){await confirmDrawAnimal(button.dataset.player||myPlayer()?.id,button.dataset.ready!=='false');return;}
  if(action==='confirm-pick-animal'){await confirmPickAnimal(button.dataset.ready!=='false');return;}
  if(action==='advance'&&room?.phase==='pick'&&sequentialDraft()&&!room.demo&&room.roundNumber>1){await openCrowdPickAdvanceDialog();return;}
  if(action==='withdraw-skill'){await withdrawSkillRequest(button.dataset.request);return;}
  if(action==='start_game'){await openPregameStartDialog();return;}
  if(action==='prepare_settlement'&&room.workflowVersion===2){await openPostgameStartDialog();return;}
  if(action==='finish_game'){const result=await act('finish_game');if(result)toast(result.phase==='settlement'?'本局无需处理局后技能，已进入积分结算':'本局已完赛，进入局后技能');return;}
  if(action==='view-postgame-review'){document.getElementById('skill-dialog').close();const panel=document.getElementById('postgame-review');panel?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});panel?.focus({preventScroll:true});return;}
  if(action==='view-pregame-review'){document.getElementById('skill-dialog').close();const panel=document.getElementById('pregame-review');panel?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});panel?.focus({preventScroll:true});return;}
  if(action==='review-skill'){openSkillDialog(button.dataset.request);return;}
  if(action==='edit-skill-declaration'){openJudgeSkillEditDialog(button.dataset.request);return;}
  if(action==='edit-skunk-target'){openSkunkTargetDialog(button.dataset.request);return;}
  if(action==='reply-skill'){openReplyDialog(button.dataset.request);return;}
  if(action==='acknowledge-skill'){await receiveSkillRequest(button.dataset.request);return;}
  if(action==='notify-skill'){openSkillNotificationDialog(button.dataset.request);return;}
  if(action==='confirm-skill'){await confirmSkillRequest(button.dataset.request);return;}
  if(action==='confirm-skill-notification'){openSkillNotificationConfirmationDialog(button.dataset.request);return;}
  if(action==='complete-skill-collaboration'){const cannotUpgrade=button.dataset.cannotUpgrade==='1';await act('complete_skill_collaboration',{requestId:button.dataset.request,playerId:button.dataset.player,...(cannotUpgrade?{cannotUpgrade:true}:{})},cannotUpgrade?'已确认该选手确实无法升级酒馆':'执行要求已确认完成');return;}
  if(action==='require-evidence'){await act('require_skill_evidence',{requestId:button.dataset.request,required:button.dataset.required==='1'},button.dataset.required==='1'?'已通知相关选手回复截图':'截图协作要求已取消');return;}
  if(action==='confirm-viper-target'){openViperTargetDialog(button.dataset.request);return;}
  if(action==='adjudicate-panda'){openPandaAdjudicationDialog(button.dataset.request);return;}
  if(action==='skunk-add-round'||action==='skunk-remove-round'){const key=skunkRoundKey(button.dataset.skill);const count=skunkRoundCounts.get(key)||1;const next=Math.max(1,Math.min(7,count+(action==='skunk-add-round'?1:-1)));skunkRoundCounts.set(key,next);if(next<count){const form=button.closest('form');formDrafts.set(formDraftKey(form),(formDrafts.get(formDraftKey(form))||[]).filter(entry=>!['round','source','damage'].some(name=>entry.name===name+count)));}render();return;}
  if(action==='approve-skill-battle'||action==='reject-skill-battle'){await resolveSkillBattleReport(button.dataset.report,action==='approve-skill-battle');return;}
  if(action==='remove-skill-battle'){await act('remove_skill_battle',{reportId:button.dataset.report},'技能战斗记录已撤回');return;}
  if(action==='refill-skill-battle'){refillSkillBattleReport(button.dataset.report);return;}
  if(action==='approve-skunk-report'||action==='reject-skunk-report'){await act('resolve_skunk_damage',{reportId:button.dataset.report,approved:action==='approve-skunk-report',note:action==='reject-skunk-report'?'请核对单回合达标来源后重新提交':'已核对单回合达标来源'},action==='approve-skunk-report'?'反甲作用人已确认':'登记已退回，可重新填写');return;}
  if(action==='reject-skill'){const form=button.closest('.quick-skill-review')||document.getElementById('review-skill-form');const result=await act('resolve_skill',{requestId:button.dataset.request,approved:false,note:form?.elements.judgeNote?.value||'请核对条件后重新申请'});if(result){document.getElementById('skill-dialog').close();toast('技能申请已退回');}return;}
  if(action==='edit-rooster-survivors'){openRoosterSurvivors(button.dataset.event);return;}
  if(action==='remove-combat'){await act('remove_combat',{eventId:button.dataset.event},'战斗记录已撤回');return;}
  if(action==='approve-combat-report'||action==='reject-combat-report'){await act('resolve_combat_report',{reportId:button.dataset.report,approved:action==='approve-combat-report',note:action==='reject-combat-report'?'请核对真实击杀与发生回合后重新登记':'已核对实际击杀'},action==='approve-combat-report'?'击杀已确认，将参与结算':'击杀登记已退回');return;}
  if(action==='remove-combat-report'){await act('remove_combat_report',{reportId:button.dataset.report},'击杀登记已撤回');return;}
  if(action==='copy-room'){try{await navigator.clipboard.writeText(button.dataset.url);toast('加入链接已复制');}catch{toast('加入链接：'+button.dataset.url);}return;}
  if(action==='leave-room'||action==='leave-player'){if(room?.phase==='finished'){exitRoom();return;}if(myPlayer()){const result=await act('leave');if(result&&room)exitRoom();}else exitRoom();return;}
  if(action==='move-seat'){await act('move_seat',{seat:Number(button.dataset.seat)},'座位已更新');return;}
  if(action==='kick-player'){await act('kick',{playerId:button.dataset.player},'选手已移出房间');return;}
  if(['draw','begin_ban','advance','start_game','finish_game','settle_match','prepare_settlement','back_to_results','confirm_settlement','add_overtime'].includes(action)){editingPlayerId=null;selectionKey='';await act(action,{},({draw:'抽签结果已同步',begin_ban:'开始本局禁用',advance:'本局角色安排已同步',start_game:'赛前准备已确认，正式开始游戏',finish_game:'本局已完赛，进入局后技能',settle_match:'本局已结束，进入积分结算',prepare_settlement:'正在核对技能与积分',confirm_settlement:'本局积分已计入总分',add_overtime:'加赛已开启'})[action]);}
});
let battleTagCopyPointer=null;
document.addEventListener('pointerdown',event=>{
  const card=event.target.closest?.('[data-copy-player-id]');
  battleTagCopyPointer=card?{pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false}:null;
});
document.addEventListener('pointermove',event=>{if(battleTagCopyPointer&&battleTagCopyPointer.pointerId===event.pointerId&&Math.hypot(event.clientX-battleTagCopyPointer.x,event.clientY-battleTagCopyPointer.y)>6)battleTagCopyPointer.moved=true;});
document.addEventListener('pointercancel',()=>{if(battleTagCopyPointer)battleTagCopyPointer.moved=true;});
document.addEventListener('click',event=>{
  const moved=battleTagCopyPointer?.moved;battleTagCopyPointer=null;
  if(moved||event.defaultPrevented||event.button!==0||event.target.closest?.('button,a,input,select,textarea,label,form,[contenteditable]'))return;
  const card=event.target.closest?.('[data-copy-player-id]');if(!card)return;
  const selection=window.getSelection?.();if(selection&&!selection.isCollapsed&&String(selection))return;
  void copyPlayerBattleTag(card.dataset.copyPlayerId);
});
document.addEventListener('keydown',event=>{
  if(!['Enter',' '].includes(event.key)||!event.target.matches?.('[data-copy-player-id]'))return;
  event.preventDefault();void copyPlayerBattleTag(event.target.dataset.copyPlayerId);
});
document.addEventListener('pointerdown',event=>{
  const card=event.target.closest?.('[data-elimination-player]');
  eliminationPointer=card?{pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false,active:true}:null;
});
document.addEventListener('pointermove',event=>{
  if(eliminationPointer?.active&&eliminationPointer.pointerId===event.pointerId&&Math.hypot(event.clientX-eliminationPointer.x,event.clientY-eliminationPointer.y)>6)eliminationPointer.moved=true;
  clearArenaHoverOutside(event.target);
});
document.addEventListener('pointerup',event=>{if(eliminationPointer?.pointerId===event.pointerId)eliminationPointer.active=false;});
document.addEventListener('pointercancel',()=>{eliminationPointer=null;});
document.addEventListener('click',event=>{
  const moved=eliminationPointer?.moved;eliminationPointer=null;
  if(moved||event.target.closest?.('button,a,input,select,textarea,label,form,[contenteditable],.lineup-card-heading,.lineup-binding-list'))return;
  const card=event.target.closest?.('[data-elimination-player]');if(!card)return;
  const selection=window.getSelection();if(selection&&!selection.isCollapsed&&String(selection))return;
  if(room.current.rankings.indexOf(card.dataset.eliminationPlayer)>0)openEliminationDialog(card.dataset.eliminationPlayer);
  else void recordElimination(card.dataset.eliminationPlayer);
});
// Only the animal face responds to hover; name editors remain on the fixed top.
document.addEventListener('wheel',scrollLineupSkill,{passive:false});
document.addEventListener('pointerover',event=>{
  if(!matchMedia('(hover:hover) and (pointer:fine)').matches)return;
  clearArenaHoverOutside(event.target);
  const stage=event.target.closest?.('[data-flip-stage]');if(!stage||stage.contains(event.relatedTarget))return;
  const card=stage.closest('[data-arena-flip]');if(card&&!card.querySelector('.inline-name-form')){arenaHoveredFlips.add(card.dataset.arenaFlip);setArenaFlip(card,true);}
});
document.addEventListener('pointerout',event=>{
  const stage=event.target.closest?.('[data-flip-stage]');if(!stage||stage.contains(event.relatedTarget))return;
  if(!stage.isConnected)return;
  const card=stage.closest('[data-arena-flip]');if(card){arenaHoveredFlips.delete(card.dataset.arenaFlip);setArenaFlip(card,arenaPinnedFlips.has(card.dataset.arenaFlip));}
});
document.addEventListener('keydown',event=>{
  if(event.target.matches?.('.audit-round-tab')&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
    const tabs=[...app.querySelectorAll('.audit-round-tab')],index=tabs.indexOf(event.target);
    const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    event.preventDefault();auditRoundNumber=Number(tabs[next].dataset.round);render();document.getElementById(`audit-round-${auditRoundNumber}`)?.focus({preventScroll:true});return;
  }
  if(event.key!=='Escape')return;
  const card=event.target.closest?.('[data-arena-flip]');if(!card)return;
  arenaPinnedFlips.delete(card.dataset.arenaFlip);arenaHoveredFlips.delete(card.dataset.arenaFlip);setArenaFlip(card,false);card.querySelector('[data-flip-control]')?.focus({preventScroll:true});
});
identityButton.addEventListener('click',chooseIdentity);
globalThis.ZooChooseIdentity=chooseIdentity;
document.addEventListener('click',event=>{const link=event.target.closest?.('[data-hall-view]');if(!link||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;event.preventDefault();navigateHall(link.dataset.hallView);});
document.getElementById('skill-dialog').addEventListener('click',event=>{if(event.target===event.currentTarget&&!replySubmission)event.currentTarget.close();});
document.getElementById('skill-dialog').addEventListener('cancel',event=>{if(replySubmission)event.preventDefault();});
document.getElementById('skill-dialog').addEventListener('close',clearReplyPreviews);
document.addEventListener('change',event=>{
  if(event.target.name!=='screenshots')return;
  clearReplyPreviews();const preview=document.getElementById('reply-preview');if(!preview)return;
  preview.innerHTML=[...event.target.files].slice(0,4).map(file=>{if(!['image/png','image/jpeg','image/webp'].includes(screenshotType(file)))return '';const url=URL.createObjectURL(file);replyPreviewUrls.push(url);return `<div><img class="evidence-thumb" src="${url}" alt="${escapeHTML(file.name)}"><span>${escapeHTML(file.name)}</span></div>`;}).join('');
});
window.ZOO_ARENA_BOOTSTRAP=initializeIdentity();
api('/api/info').then(info=>{serverInfo={...serverInfo,...info};render();if(animalRefreshState())void loadRefreshCoinWallet();}).catch(()=>{});
setInterval(refreshRooms,5000);

// The staged workflow applies to new tournaments; running legacy games keep their flow.
function isArmorRequest(request){return Number(request.payload?.copiedRoleId||request.roleId)===21;}
function isPassiveRole(roleId){return [2,5,11,20,21,24,26,27].includes(Number(roleId));}
function skillStages(roleId){return [15].includes(Number(roleId))?[]:isPassiveRole(roleId)?[]:serverInfo.skillStages?.[roleId]||({1:['during'],2:['during','post'],8:['during'],9:['during'],10:['during']})[roleId]||['pre'];}
function skillPhase(){return {pregame:'pre',playing:'during',postgame:'post'}[room.phase]||'';}
function pendingSkills(){return [...(room.current.skills||[]),...(room.current.damageReports||[])].filter(r=>r.status==='pending');}
function awaitingTargets(){return (room.current.skills||[]).filter(r=>r.status==='approved'&&r.executionStatus==='awaiting_target');}
function pregameCueClass(label){return room?.phase==='pregame'?(label==='等待发动'?'is-pregame-waiting':['待裁判确认','等待目标确认收到'].includes(label)?'is-pregame-pending':''):'';}
function pregamePreparationState(){
  if(room?.current?.preparation){
    const state=room.current.preparation,declined=new Set(room.formalCompanion?.pregameReady?.declinedPlayerIds||[]);
    if(!declined.size)return state;
    const skipped=state.participants.filter(person=>declined.has(person.id)&&person.status==='waiting');
    const waitingIds=state.waitingIds.filter(id=>!declined.has(id));
    return {...state,participants:state.participants.map(person=>skipped.includes(person)?{...person,status:'approved',declined:true}:person),waitingIds,submittedCount:state.submittedCount+skipped.length,confirmedCount:state.confirmedCount+skipped.length,ready:!state.godMissing&&!waitingIds.length&&!state.pendingCount&&!state.awaitingAcknowledgementCount};
  }
  // Older services expose only public status labels. Keep their preparation
  // checks intact without inspecting another player's private skill targets.
  const participants=(room?.players||[]).filter(player=>player.name).map(player=>{
    const original=roleById(room.current.picks[player.id]),state=lineupSkillState(player.id,original);
    const required=original?.id===7||skillStages(state.effective?.id).includes('pre');
    const status=state.label==='待裁判确认'?'pending':state.label==='等待发动'?'waiting':required?'approved':'unnecessary';
    return {id:player.id,name:player.name,kind:'player',status,required};
  });
  const godMissing=!!room?.god&&room.settings?.godWorkflowVersion===2&&!room.current.god?.borrowedRoleId&&isJudge();
  if(room?.god){
    const state=room.current.skillStates?.[room.god.id],effective=godEffectiveRole(),requests=godRequests();
    const required=isJudge()?Number(room.current.god?.borrowedRoleId)===7||skillStages(effective?.id).includes('pre'):['等待发动','待裁判确认','已经发动'].includes(state?.label);
    const pending=requests.some(request=>request.status==='pending')||state?.label==='待裁判确认';
    const used=requests.some(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy');
    const status=pending?'pending':!required?'unnecessary':used||state?.label==='已经发动'||effective?.id!==7&&!skillStages(effective?.id).includes('pre')?'approved':'waiting';
    participants.push({id:room.god.id,name:room.god.name,kind:'god',status,required});
  }
  const required=participants.filter(person=>person.required),waitingIds=participants.filter(person=>person.status==='waiting').map(person=>person.id);
  const pendingCount=participants.filter(person=>person.status==='pending').length;
  return {participants,requiredCount:required.length,submittedCount:required.filter(person=>['pending','approved'].includes(person.status)).length,confirmedCount:required.filter(person=>person.status==='approved').length,pendingCount,waitingIds,godMissing,ready:!godMissing&&!pendingCount&&!waitingIds.length};
}
function pregameProgressMarkup(){
  const state=pregamePreparationState(),final=state.godMissing?'等待上帝选角':state.waitingIds.length?'等待技能发动':state.reviewPendingCount??state.pendingCount?'等待裁判核对':state.awaitingAcknowledgementCount?'等待目标确认收到':'等待最终确认';
  const pending=[(state.reviewPendingCount??state.pendingCount)?`${state.reviewPendingCount??state.pendingCount} 人等待裁判确认`:'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项等待目标确认收到`:''].filter(Boolean).join(' · ');
  return `<div class="stage-progress-group pregame-progress">${stageProgressMarkup({label:'技能发动',count:state.submittedCount,total:state.requiredCount,help:state.waitingIds.length?`${state.waitingIds.length} 人等待发动`:'赛前声明已齐',state:state.submittedCount===state.requiredCount?'ready':'waiting',className:'pregame-progress-item',ariaLabel:'赛前技能发动进度',valueText:`${state.submittedCount} / ${state.requiredCount} 已发动，无需发动者不计入`})}${stageProgressMarkup({label:'裁判确认',count:state.confirmedCount,total:state.requiredCount,help:pending||'暂无待确认申请',state:state.confirmedCount===state.requiredCount?'ready':'pending',className:'pregame-progress-item',ariaLabel:'赛前裁判确认进度',valueText:`${state.confirmedCount} / ${state.requiredCount} 已确认`})}${stageProgressMarkup({label:'最终确认',symbol:state.ready?'✓':'◷',help:final,state:state.ready?'ready':state.godMissing||state.waitingIds.length?'waiting':'pending',className:'pregame-progress-item pregame-final-check'})}</div>`;
}
function pregameStartMarkup(location){
  if(!isJudge())return '';
  const state=pregamePreparationState();
  const review=state.reviewPendingCount??state.pendingCount;
  const label=state.godMissing?'请先为上帝选择本局借用动物':state.waitingIds.length||state.pendingCount?[state.waitingIds.length?`${state.waitingIds.length} 人等待发动`:'',review?`${review} 人等待裁判确认`:'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项等待目标确认收到`:''].filter(Boolean).join(' · '):'赛前准备已齐，等待最终确认';
  return `<div class="phase-actions pregame-start-actions" data-pregame-start="${location}"><p class="phase-status ${state.ready?'ready':''}">${label}</p><button type="button" class="button gold" data-action="start_game" data-submit>确认赛前准备，进入游戏</button></div>`;
}
async function refreshPregamePreparation(){
  const id=room?.id;
  if(!id||busy||!isJudge()||room.phase!=='pregame')return false;
  setBusy(true);
  try{const result=await api(`/api/rooms/${encodeURIComponent(id)}`);if(room?.id!==id)return false;acceptRoom(result.room,true);if(room.phase!=='pregame'){document.getElementById('skill-dialog').close();toast('本局已进入下一阶段。');return false;}return true;}
  catch(error){toast(error.message,true);return false;}
  finally{setBusy(false);}
}
async function openPregameStartDialog(){
  if(!await refreshPregamePreparation())return;
  const state=pregamePreparationState();
  if(state.ready){await act('start_game',{},'赛前准备已确认，正式开始游戏');return;}
  const dialog=document.getElementById('skill-dialog'),waiting=state.participants.filter(person=>person.status==='waiting'),pending=state.participants.filter(person=>person.status==='pending');
  const canSkip=waiting.length>0&&!pending.length&&!state.awaitingAcknowledgementCount&&!state.godMissing;
  const review=state.reviewPendingCount??state.pendingCount,confirmationLabel=review?'等待裁判确认':'等待目标确认收到';
  const confirmationHelp=[review?'请先核对并处理申请。':'',state.awaitingAcknowledgementCount?`${state.awaitingAcknowledgementCount} 项通知尚未确认收到，请等待相关选手确认后再开局。`:''].filter(Boolean).join(' ')||'请先完成确认，再开局。';
  dialog.innerHTML=`<form id="pregame-start-form" data-room="${room.id}" data-round="${room.roundNumber}" data-waiting="${escapeHTML(JSON.stringify(state.waitingIds))}"><div class="dialog-heading"><div><p class="eyebrow muted">PREGAME / FINAL CHECK</p><h2 id="skill-dialog-title">赛前准备尚未完成</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭赛前检查">×</button></div><div class="dialog-body">${state.godMissing?'<p class="pregame-check-note">上帝尚未选择借用能力，请先完成赛前选角。</p>':''}${waiting.length?`<div class="pregame-check-group is-waiting"><strong>等待申报 / 登记 · ${waiting.length} 人</strong><ul>${waiting.map(person=>`<li>${escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>进入游戏后，本局赛前技能将无法补报。</p></div>`:''}${pending.length||state.awaitingAcknowledgementCount?`<div class="pregame-check-group is-pending"><strong>${confirmationLabel} · ${pending.length||state.awaitingAcknowledgementCount} 项</strong><ul>${pending.map(person=>`<li>${escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>${confirmationHelp}</p></div>`:''}${canSkip?'<label class="checkbox-label pregame-skip-confirm"><input type="checkbox" name="skipConfirmed" required>已确认以上人员本局不发动赛前技能</label>':''}</div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续准备</button>${canSkip?'<button type="submit" class="button gold" data-submit>确认跳过未发动技能，进入游戏</button>':`<button type="button" class="button gold" data-action="view-pregame-review">${state.godMissing?'返回赛前准备':'返回裁判确认台'}</button>`}</div></form>`;
  dialog.showModal();
}
async function submitPregameStart(form){
  if(!form.elements.skipConfirmed?.checked||busy)return;
  const expected=JSON.parse(form.dataset.waiting),targetRoom=form.dataset.room,targetRound=Number(form.dataset.round);
  if(room?.id!==targetRoom||room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();toast('本局流程已变化，请重新检查赛前准备。',true);return;}
  if(!await refreshPregamePreparation())return;
  const state=pregamePreparationState(),unchanged=JSON.stringify([...expected].sort())===JSON.stringify([...state.waitingIds].sort());
  if(room.id!==targetRoom||room.roundNumber!==targetRound||!unchanged||state.pendingCount||state.awaitingAcknowledgementCount||state.godMissing){document.getElementById('skill-dialog').close();toast('赛前申请刚有变化，请核对最新状态后再确认。',true);await openPregameStartDialog();return;}
  const result=await act('start_game',{skipPregamePlayerIds:expected},'赛前准备已确认，正式开始游戏');
  if(result)document.getElementById('skill-dialog').close();
}
function postgamePreparationState(){
  if(room?.current?.postgamePreparation)return room.current.postgamePreparation;
  const participants=(room?.players||[]).filter(player=>player.name).map(player=>{
    const original=roleById(room.current.picks[player.id]),state=lineupSkillState(player.id,original);
    const rank=room.current.rankings.indexOf(player.id)+1;
    const required=skillStages(state.effective?.id).includes('post')&&!(state.effective?.id===2&&rank<4);
    const status=!required?'unnecessary':state.label==='待裁判确认'?'pending':state.label==='等待发动'?'waiting':'approved';
    return {id:player.id,name:player.name,kind:'player',required,status};
  });
  if(room?.god){
    const effective=godEffectiveRole(),requests=godRequests(),publicState=room.current.skillStates?.[room.god.id];
    const rank=room.current.rankings.indexOf(room.current.god?.boundPlayerId)+1;
    const required=isJudge()?skillStages(effective?.id).includes('post')&&!(effective?.id===2&&rank<4):publicState?.label==='等待发动'||publicState?.label==='待裁判确认';
    const status=!required?'unnecessary':requests.some(request=>request.status==='pending')||publicState?.label==='待裁判确认'?'pending':skillUsage(requests,effective?.id).exhausted||publicState?.label==='已经发动'?'approved':'waiting';
    participants.push({id:room.god.id,name:room.god.name,kind:'god',required,status});
  }
  const required=participants.filter(person=>person.required),waitingIds=required.filter(person=>person.status==='waiting').map(person=>person.id);
  const pendingCount=required.filter(person=>person.status==='pending').length;
  return {participants,requiredCount:required.length,submittedCount:required.filter(person=>['pending','approved'].includes(person.status)).length,confirmedCount:required.filter(person=>person.status==='approved').length,pendingCount,waitingIds,ready:!waitingIds.length&&!pendingCount};
}
function postgameCueClass(status){return room?.phase==='postgame'?(status==='waiting'?'is-pregame-waiting':status==='pending'?'is-pregame-pending':''):'';}
function postgameAttention(){
  if(room?.phase!=='postgame'||room.demo?.mode==='player'&&room.roundNumber>=2)return null;
  const id=myPlayer()?.id||(isJudge()&&session?.name===room.god?.name?room.god.id:null);
  const person=postgamePreparationState().participants.find(entry=>entry.id===id);
  return person?.required&&['waiting','pending'].includes(person.status)?person:null;
}
function postgameAttentionMarkup(){
  const person=postgameAttention();if(!person)return '';
  const pending=person.status==='pending',preparation=room.current.postgamePreparation;
  const combat=(preparation?.combatChecks||[]).some(check=>check.required&&check.participantId===person.id&&check.status!=='approved');
  const armor=(preparation?.armorChecks||[]).some(check=>check.required&&check.participantId===person.id&&check.status!=='approved'),registration=combat||armor;
  return `<div class="pregame-attention ${pending?'is-pending':''}" role="status"><span aria-hidden="true">${pending?'◷':'✦'}</span><div><strong>${registration?'你的局后登记':person.kind==='god'?'上帝共生技能':'你的局后技能'}${pending?'等待裁判确认':registration?'等待登记':'等待发动'}</strong><p>${pending?'申请已提交，等待核对完成后进入结算。':armor&&!combat?'登记夺冠时有甲或无甲；两种状态都需裁判确认。':registration?'核对真实击杀结果；没有触发也需提交确认。':'在本局积分结算前完成最后一次技能声明。'}</p></div>${pending?'':`<button type="button" class="button small" data-action="${armor&&!combat?'view-postgame-armor':registration?'view-postgame-combat':person.kind==='god'?'open-god-skill':'open-skill'}">${registration?'前往登记结果':'前往发动技能'} ↗</button>`}</div>`;
}
function postgameBlockers(){
  const blockers=[],pending=pendingSkills().length,combat=(room.current.combatReports||[]).filter(report=>report.status==='pending').length;
  const checks=room.current.postgamePreparation?.combatChecks||[];
  const waitingChecks=checks.filter(check=>check.required&&check.status==='waiting').length,pendingChecks=checks.filter(check=>check.required&&check.status==='pending').length;
  if(waitingChecks)blockers.push(`${waitingChecks} 项局后击杀结果尚未登记`);
  if(pendingChecks)blockers.push(`${pendingChecks} 项局后击杀结果等待裁判确认`);
  const armorWaiting=(room.current.postgamePreparation?.armorChecks||[]).filter(check=>check.required&&check.status==='waiting').length;
  if(armorWaiting)blockers.push(`${armorWaiting} 项夺冠护甲状态尚未登记`);
  const battles=(room.current.battleReports||[]).filter(report=>report.status==='pending').length;
  const collaboration=(room.current.skills||[]).filter(request=>collaborationMissing(request).length).length,targets=awaitingTargets().length,timings=missingEliminationPlayers().length;
  if(pending)blockers.push(`${pending} 项技能或反甲登记等待裁判确认`);
  if(combat)blockers.push(`${combat} 条击杀登记等待裁判确认`);
  if(battles)blockers.push(`${battles} 条技能战斗登记等待裁判确认`);
  if(collaboration)blockers.push(`${collaboration} 项协作尚未完成`);
  if(targets)blockers.push(`${targets} 项毒液目标尚未确认`);
  if((room.current.skills||[]).some(request=>request.status==='approved'&&request.payload?.awaitingArmor&&request.effectStatus!=='ineffective'))blockers.push('苍鹰的全员初始护甲尚未登记');
  if(timings)blockers.push(`${timings} 位选手的必要淘汰回合尚未登记`);
  if(room.current.rankings.filter(Boolean).length!==8)blockers.push('请先登记完整的八人名次');
  if(room.roundNumber===1&&room.current.god?.borrowedRoleId&&!room.current.god.boundPlayerId)blockers.push(room.formalCompanion?.enabled&&!room.formalCompanion.simulated&&room.formalCompanion.acceptedSources>0?'等待服务器按首局第 8 回合的完整八人排名自动绑定共生者；证据不足时可由裁判补录':'请补录首局第 8 回合的共生者（完整八人末位，含已淘汰选手）');
  return blockers;
}
function postgameStartMarkup(location){
  if(!isJudge())return '';
  const state=postgamePreparationState(),blockers=postgameBlockers();
  const label=blockers.length?'仍有登记或协作待确认':state.waitingIds.length?`${state.waitingIds.length} 人等待局后申报或登记`:'局后准备已齐，等待最终确认';
  return `<div class="phase-actions postgame-start-actions" data-postgame-start="${location}"><p class="phase-status ${!state.waitingIds.length&&!blockers.length?'ready':''}">${label}</p><button type="button" class="button gold" data-action="prepare_settlement" data-submit>确认局后技能，进入积分结算</button></div>`;
}
function postgameProgressMarkup(){
  const state=postgamePreparationState(),review=roundReviewProgressState();
  const final=state.waitingIds.length?'等待局后申报或登记':state.pendingCount?'等待裁判核对':review.label;
  return `<div class="stage-progress-group postgame-progress">${stageProgressMarkup({label:'局后技能',count:state.submittedCount,total:state.requiredCount,help:state.waitingIds.length?`${state.waitingIds.length} 人等待申报或登记`:'局后声明与结果已齐，无需申报者不计入',state:state.submittedCount===state.requiredCount?'ready':'waiting',ariaLabel:'局后技能发动进度'})}${stageProgressMarkup({label:'裁判确认',count:state.confirmedCount,total:state.requiredCount,help:state.pendingCount?`${state.pendingCount} 人等待裁判确认`:'暂无待确认申请',state:state.confirmedCount===state.requiredCount?'ready':'pending',ariaLabel:'局后裁判确认进度'})}${stageProgressMarkup({label:final,symbol:'◷',help:state.waitingIds.length?'完成局后声明与结果登记，再确认进入结算。':review.help,state:state.waitingIds.length?'waiting':'pending'})}</div>`;
}
async function refreshPostgamePreparation(){
  const id=room?.id,round=room?.roundNumber;
  if(!id||busy||!isJudge()||room.phase!=='postgame')return false;
  setBusy(true);
  try{const result=await api(`/api/rooms/${encodeURIComponent(id)}`);if(room?.id!==id)return false;acceptRoom(result.room,true);if(room.phase!=='postgame'||room.roundNumber!==round||!isJudge()){document.getElementById('skill-dialog').close();toast('本局流程或操作身份已变化，请重新检查。');return false;}return true;}
  catch(error){toast(error.message,true);return false;}
  finally{setBusy(false);}
}
async function openPostgameStartDialog(){
  if(!await refreshPostgamePreparation())return;
  const state=postgamePreparationState(),blockers=postgameBlockers();
  if(!state.waitingIds.length&&!state.pendingCount&&!blockers.length){await act('prepare_settlement',{},'局后准备已确认，进入积分结算');return;}
  const dialog=document.getElementById('skill-dialog'),waiting=state.participants.filter(person=>person.status==='waiting'),pending=state.participants.filter(person=>person.status==='pending');
  const canSkip=waiting.length>0&&!state.pendingCount&&!blockers.length;
  dialog.innerHTML=`<form id="postgame-start-form" data-room="${room.id}" data-round="${room.roundNumber}" data-waiting="${escapeHTML(JSON.stringify(state.waitingIds))}"><div class="dialog-heading"><div><p class="eyebrow muted">POSTGAME / FINAL CHECK</p><h2 id="skill-dialog-title">局后准备尚未完成</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭局后检查">×</button></div><div class="dialog-body">${waiting.length?`<div class="pregame-check-group is-waiting"><strong>等待申报 / 登记 · ${waiting.length} 人</strong><ul>${waiting.map(person=>`<li>${escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul><p>进入结算后，这些局后技能不会再补报。</p></div>`:''}${pending.length?`<div class="pregame-check-group is-pending"><strong>等待裁判确认 · ${pending.length} 人</strong><ul>${pending.map(person=>`<li>${escapeHTML(person.name)}${person.kind==='god'?' · 上帝':''}</li>`).join('')}</ul></div>`:''}${blockers.length?`<div class="pregame-check-group is-pending"><strong>先完成登记与协作</strong><ul>${blockers.map(label=>`<li>${escapeHTML(label)}</li>`).join('')}</ul><p>上述事项不能跳过，请先核对完成。</p></div>`:''}${canSkip?'<label class="checkbox-label pregame-skip-confirm"><input type="checkbox" name="skipConfirmed" required>已确认以上人员本局不发动局后技能</label>':''}</div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续处理局后技能</button>${canSkip?'<button type="submit" class="button gold" data-submit>确认跳过未发动技能，进入结算</button>':'<button type="button" class="button gold" data-action="view-postgame-review">返回裁判确认台</button>'}</div></form>`;
  dialog.showModal();
}
async function submitPostgameStart(form){
  if(!form.elements.skipConfirmed?.checked||busy)return;
  const expected=JSON.parse(form.dataset.waiting),targetRoom=form.dataset.room,targetRound=Number(form.dataset.round);
  if(room?.id!==targetRoom||room.roundNumber!==targetRound){document.getElementById('skill-dialog').close();toast('本局流程已变化，请重新检查局后准备。',true);return;}
  if(!await refreshPostgamePreparation())return;
  const state=postgamePreparationState(),unchanged=JSON.stringify([...expected].sort())===JSON.stringify([...state.waitingIds].sort());
  if(room.id!==targetRoom||room.roundNumber!==targetRound||!unchanged||state.pendingCount||postgameBlockers().length){document.getElementById('skill-dialog').close();toast('局后申请刚有变化，请核对最新状态后再确认。',true);await openPostgameStartDialog();return;}
  const result=await act('prepare_settlement',{skipPostgamePlayerIds:expected},'局后准备已确认，进入积分结算');
  if(result)document.getElementById('skill-dialog').close();
}
function postgameCombatChecksMarkup(){
  if(!['postgame','settlement'].includes(room.phase))return '';
  const judge=isJudge(),mine=myPlayer()?.id;
  const checks=(room.current.postgamePreparation?.combatChecks||[]).filter(check=>check.required&&(judge||check.kind!=='god'&&check.playerId===mine));
  if(!checks.length)return '';
  return `<section id="postgame-combat-checks" class="postgame-combat-checks"><div class="panel-heading"><div><h3>局后击杀结果核对</h3><p class="field-help">雄鸡「仁」与蜘蛛「投毒」须在结算前核对；未触发也需确认。</p></div></div><div class="skill-review-grid">${checks.map(check=>{
    const skill=(room.current.skills||[]).find(request=>request.id===check.skillRequestId),rooster=Number(check.roleId)===24;
    const title=(skill?skillActorName(skill):playerName(check.playerId))+' · '+(rooster?'五德 · 仁':'蜘蛛 · 投毒');
    const trigger=check.trigger;
    const status=check.status,labels={waiting:'等待登记',pending:'待裁判确认',approved:'已确认'},pendingCombat=check.hasPendingCombat||(room.current.combatReports||[]).some(report=>report.skillRequestId===check.skillRequestId&&report.status==='pending');
    const detail=trigger?`第 ${trigger.gameRound} 回合 · ${playerName(trigger.killerId)} 击杀 ${playerName(trigger.victimId)}`:check.ineffectiveReason||(check.noTrigger&&['pending','approved'].includes(status)?'本局未触发。':'尚无有效击杀记录；若未触发，请明确确认。');
    return `<article id="postgame-combat-${escapeHTML(check.skillRequestId)}" class="notice-card skill-review-card ${status==='approved'?'is-complete':'is-waiting'}"><div class="skill-review-heading"><strong>${escapeHTML(title)}</strong><span class="skill-state ${status==='approved'?'approved':status==='pending'?'pending':'waiting'}">${labels[status]||'等待登记'}</span></div><p>${escapeHTML(detail)}</p>${trigger&&rooster?`<p class="field-help">该回合结束后仍存活：${escapeHTML((trigger.alivePlayerIds||[]).map(playerName).join('、')||'无')}。各 +1 分，免疫与反弹按规则结算。</p>`:''}${pendingCombat?'<p class="field-help">击杀登记等待裁判确认，完成后再核对局后结果。</p>':''}${check.stale?'<p class="field-help">登记或目标已修改，请重新核对。</p>':''}${check.judgeNote?`<p class="skill-review-meta">${escapeHTML(check.judgeNote)}</p>`:''}<div class="skill-review-actions">${status==='waiting'?`<button type="button" class="button outline small" data-action="view-combat-registration" data-request="${escapeHTML(check.skillRequestId)}">${check.hasTrigger?'核对 / 更正击杀':'登记实际击杀'}</button><button type="button" class="button ${judge?'gold':'outline'} small" data-action="submit-postgame-combat-check" data-request="${escapeHTML(check.skillRequestId)}" data-no-trigger="${!check.hasTrigger}" data-submit ${pendingCombat?'disabled':''}>${judge?check.hasTrigger?'确认已登记结果':'确认本局未触发':check.hasTrigger?'提交局后结果核对':'本局未触发，提交确认'}</button>`:status==='pending'&&judge?`<button type="button" class="button outline small" data-action="reject-postgame-combat-check" data-request="${escapeHTML(check.skillRequestId)}" data-submit>退回重填</button><button type="button" class="button gold small" data-action="approve-postgame-combat-check" data-request="${escapeHTML(check.skillRequestId)}" data-submit>确认${check.noTrigger?'未触发':'局后结果'}</button>`:''}</div></article>`;
  }).join('')}</div></section>`;
}
function postgamePandaMarkup(){
  if(room.phase!=='postgame'||!isJudge())return '';
  const pandas=(room.current.skills||[]).filter(request=>request.status==='approved'&&(request.kind||request.payload?.mode)!=='copy'&&Number(request.payload?.copiedRoleId||request.roleId)===20);
  if(!pandas.length)return '';
  return `<div class="postgame-panda-reviews"><h3>熊猫 · 同时出局裁定</h3><p class="field-help">团宠已自动生效。若有人与技能主体同时出局，可在此登记；没有同时出局则无需补充。</p><div class="skill-review-grid">${pandas.map(request=>`<article class="notice-card"><strong>${escapeHTML(skillActorName(request))} · 团宠</strong><p>${request.payload?.simultaneousPlayerIds?.length?'已登记同时出局：'+escapeHTML(request.payload.simultaneousPlayerIds.map(playerName).join('、')):'按名次自动计算，可补充同时出局的选手。'}</p><button type="button" class="button outline small" data-action="adjudicate-panda" data-request="${request.id}">登记同时出局</button></article>`).join('')}</div></div>`;
}
function stepperMarkup(){
  if(room.workflowVersion!==2)return legacyStepperMarkup();
  const order=room.roundNumber===1?(sequentialDraft()?['lobby','draw','pregame','playing','postgame','settlement','finished']:['lobby','ban','draw','pregame','playing','postgame','settlement','finished']):['ban','pick','pregame','playing','postgame','settlement','finished'];
  const index=order.indexOf(room.phase);
  return `<ol class="stepper" style="--step-count:${order.length}" aria-label="赛事进度">${order.map((stage,i)=>`<li class="${i===index?'current':i<index?'done':''}" ${i===index?'aria-current="step"':''}><span>${String(i+1).padStart(2,'0')}</span>${phaseLabels[stage]}</li>`).join('')}</ol>`;
}
async function startBetaTestRoom(){
  const viewer={playerId:myPlayer()?.id,name:session?.name,isJudge:isJudge()};
  if(busy||!globalThis.ZooFormalCompanion?.canStartBetaTestRoom(room,viewer))return;
  const roomId=room.id;setBusy(true);
  try{
    const result=await api(`/api/rooms/${encodeURIComponent(roomId)}/companion`,{type:'start_beta_test',revision:room.revision});
    if(room?.id===roomId){acceptRoom(result.room,true);toast('人机已补齐，请核对本局身份并准备');}
  }catch(error){
    toast(error.message,true);
    if(error.status===409&&room?.id===roomId)try{const result=await api(`/api/rooms/${encodeURIComponent(roomId)}`);if(room?.id===roomId)acceptRoom(result.room,true);}catch{}
  }finally{setBusy(false);}
}
function seatPhaseMarkup(){
  const markup=legacySeatPhaseMarkup();
  if(sequentialDraft())return markup.replace('随机抽签 1–8 序号','确认入座，随机动物与序号');
  return room.workflowVersion===2?markup.replace('data-action="draw"','data-action="begin_ban"').replace('随机抽签 1–8 序号','确认入座，开始每人 BAN 1 位').replace('等待裁判抽签','等待裁判开始禁用'):markup;
}
function drawProgressMarkup({assigned,rolling,revealed,retention=null}){
  const beta=room.betaTest?.enabled===true&&!room.demo;
  const ready=assigned&&!rolling;
  if(ready&&retention){
    const {confirmed,open}=retention;
    return stageProgressMarkup({label:!open?'等待身份揭晓':confirmed===8?(beta?'等待进入赛前准备':'等待裁判确认'):'等待选手准备就绪',count:open?confirmed:revealed,total:8,help:!open?(beta?'动物已落位，即将开放准备。':'动物已落位，即将开放刷新与准备。'):confirmed===8?(beta?'全员已就绪，即将进入赛前准备。':'全员已就绪，裁判确认后进入赛前准备。'):beta?'本局不使用刷新币，请核对动物后准备就绪。':'可以准备就绪，或使用 1 枚刷新币再抽一次。',state:open&&confirmed===8?'ready':'waiting',className:'draw-progress',ariaLabel:open?'准备就绪进度':'身份揭晓进度'});
  }
  return stageProgressMarkup({label:ready?'等待裁判确认':assigned?'等待身份揭晓':'等待抽签',count:assigned?revealed:0,total:8,help:ready?'八人身份已揭晓，确认后进入赛前准备。':assigned?'动物正在随机落位，所有人的身份揭晓后继续。':'抽签准备中，完成后自动揭晓本局身份。',state:ready?'ready':'waiting',className:'draw-progress',ariaLabel:'身份揭晓进度'});
}
function drawPhaseMarkup(){
  if(room.workflowVersion!==2)return legacyDrawPhaseMarkup();
  const assigned=drawAssigned(),rolling=drawIsRolling(),ready=assigned&&!rolling,beta=room.betaTest?.enabled===true&&!room.demo;
  const revealed=room.players.filter(p=>drawCardRemaining(p)<=0).length;
  const bans=Object.values(room.current.bans).flat().map(id=>roleById(id)?.name).join(' · ');
  const drawIntro=sequentialDraft()?'首局不禁用动物，从全部动物中随机分配身份与序号。':`先前禁用：${escapeHTML(bans)}。`;
  if(animalRefreshFlow()){
    const windowReady=ready&&animalRefreshWindowReady(),confirmed=room.current.animalDrawConfirmed||{},waiting=room.players.filter(player=>!confirmed[player.id]);
    const offline=waiting.filter(player=>player.connected===false||['left','kicked'].includes(player.membership));
    const offlineControls=isJudge()&&windowReady&&offline.length?`<div class="animal-refresh-offline"><span>离线选手 · 裁判代为准备</span>${offline.map(player=>`<button type="button" class="button outline small" data-action="confirm-draw-animal" data-player="${escapeHTML(player.id)}" data-submit ${animalRefreshRemaining(player)>0?'disabled':''}>${escapeHTML(player.name)} · 就绪</button>`).join('')}</div>`:'';
    const confirmation=windowReady?`<div class="animal-draw-confirmation draw-ready-confirmation"><div class="animal-draw-status" role="status"><strong>已就绪 ${room.players.length-waiting.length} / 8</strong><span>${waiting.length?`等待 ${escapeHTML(waiting.map(player=>globalThis.ZooFormalCompanion?.playerDisplayName(room,player)||player.name).join('、'))} 准备就绪`:(beta?'全员已就绪，即将进入赛前准备':'全员已就绪，等待裁判进入赛前准备')}</span></div>${!isJudge()?animalRetainMarkup():''}</div>`:'';
    const actions=isJudge()?`<div class="phase-actions animal-ready-actions">${windowReady&&!Object.keys(confirmed).length&&!(room.current.animalRefreshes||[]).length?'<button class="button outline" data-action="draw" data-submit>重新抽签</button>':!assigned?'<button class="button outline" data-action="draw" data-submit>重试抽签</button>':''}<button class="button gold" data-action="advance" data-submit ${windowReady&&!waiting.length?'':'disabled'}>${windowReady?'确认身份，进入赛前准备':'正在抽签…'}</button></div>`:windowReady?'':'<div class="phase-actions animal-ready-actions"><p class="waiting-note">正在随机抽取你的本局身份。</p></div>';
    return `<section class="panel phase-panel draw-phase ${ready?'is-draw-complete':'is-drawing'}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW / ROUND 01</p><h2>${windowReady?(beta?'确认本局身份，准备就绪。':'留住身份，或再试一次。'):'让新的身份落位。'}</h2></div>${windowReady?animalRefreshMarkup():''}</div>${drawProgressMarkup({assigned,rolling,revealed,retention:{open:windowReady,confirmed:room.players.length-waiting.length}})}<p class="panel-description">${drawIntro}${beta?(windowReady?'请核对动物并准备就绪，全员准备后自动继续。':'动物正在依次揭晓，全部落位后可以准备就绪。'):windowReady?'准备就绪后，等待裁判进入赛前准备。':'动物正在依次揭晓，全部落位后可以刷新或准备。'}</p>${lineupMarkup()}${confirmation}${offlineControls}${actions}</section>`;
  }
  return `<section class="panel phase-panel draw-phase ${ready?'is-draw-complete':'is-drawing'}"><div class="panel-heading"><div><p class="eyebrow muted">THE DRAW / ROUND 01</p><h2>${ready?'本局身份已揭晓。':'让新的身份落位。'}</h2></div></div>${drawProgressMarkup({assigned,rolling,revealed})}<p class="panel-description">${drawIntro}${ready?'本局序号与动物已确定。':'动物由快到慢落位，新的身份即将揭晓。'}</p>${lineupMarkup()}<div class="phase-actions">${isJudge()?`${ready?'<button class="button outline" data-action="draw" data-submit>重新抽签</button>':!assigned?'<button class="button outline" data-action="draw" data-submit>重试抽签</button>':''}<button class="button gold" data-action="advance" data-submit ${ready?'':'disabled'}>${ready?'确认身份，进入赛前准备':'正在抽签…'}</button>`:`<p class="waiting-note">${ready?'本局身份已揭晓，等待裁判确认进入赛前准备。':'正在随机抽取你的本局身份。'}</p>`}</div></section>`;
}
function draftPhaseMarkup(){
  if(sequentialDraft()&&room.phase==='ban')return stageDraftPhaseMarkup();
  let markup=legacyDraftPhaseMarkup();
  if(room.workflowVersion!==2)return markup;
  markup=markup.replace('随机分配，准备比赛','确认禁用，进入抽签').replaceAll('确认选角，准备比赛','确认选角，进入赛前准备');
  let index=0;
  markup=markup.replace(/<span class="number-chip">[^<]+<\/span>/g,()=>`<span class="number-chip">${room.roundNumber===1?++index:8-index++}</span>`);
  if(sequentialDraft())markup=markup.replace('一起选择，低分优先。','其余五人，一起选择。').replace('所有人均可选择，低分可以抢选','前三位身份已锁定，其余五人可选择').replace('所有人同时选择。累计积分较低者可挤走较高分者的选择','第 6、7、8 名的身份已锁定。其余五人同时选择，累计积分较低者可挤走较高分者的选择');
  return markup;
}
function resultsMarkup(){
  let markup=legacyResultsMarkup();
  if(room.workflowVersion!==2)return markup;
  if(room.phase==='playing')markup=markup.replace('data-action="prepare_settlement"','data-action="finish_game"').replace('八人成绩确认，进入结算','裁判确认完赛，继续结算');
  else markup=markup.replace(/<div class="phase-actions">[\s\S]*?<\/div>/,isJudge()?postgameStartMarkup('bottom'):'<p class="waiting-note">等待裁判确认局后技能并进入积分结算。</p>');
  if(room.phase==='playing'&&(pendingSkills().length||(room.current.combatReports||[]).some(report=>report.status==='pending')||(room.current.battleReports||[]).some(report=>report.status==='pending')||(room.current.skills||[]).some(request=>collaborationMissing(request).length)||awaitingTargets().length||missingEliminationPlayers().length||room.roundNumber===1&&room.current.god?.borrowedRoleId&&!room.current.god.boundPlayerId))markup=markup.replace(/(<button[^>]*data-action="finish_game"[^>]*)(>)/,(all,start,end)=>start.includes('disabled')?all:`${start} disabled${end}`);
  return markup;
}
function eliminationProgressMarkup(){
  const matchmaking=globalThis.ZooFormalCompanion?.matchmakingProgress(room);
  if(matchmaking)return stageProgressMarkup(matchmaking);
  const registered=room.current.rankings.filter(Boolean).length,eliminated=room.current.rankings.slice(1).filter(Boolean).length,complete=registered===8;
  const review=complete?roundReviewProgressState():null;
  const action=isJudge()&&complete?`<button type="button" class="button gold" data-action="${room.workflowVersion===2?'finish_game':'prepare_settlement'}" data-submit ${review.blockers.length?'disabled':''}>确认完赛</button>`:'';
  return stageProgressMarkup({label:complete?review.blockers.length?'等待裁判核对':'等待裁判确认完赛':eliminated===7?'等待登记胜者':'等待出局登记',count:registered,total:8,help:complete?'名次已齐 · '+review.help:eliminated===7?'七位选手已出局，请补齐最后一名胜者。':`比赛进行中 · ${8-registered} 人尚未登记名次`,state:complete?'pending':'waiting',className:'elimination-progress',ariaLabel:'本局名次登记进度',action});
}
function syncPufferfishOrder(form){
  if(!form)return;const fields=[...form.querySelectorAll('[data-pufferfish-rank]')],selected=fields.map(field=>field.value).filter(Boolean);
  for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(id=>id===field.value).length>1?'发动前八人名次不能重复':'');}
}
function pufferfishOrderMarkup(){
  if(!room.current.pufferfishPlayerId||!['playing','postgame','settlement'].includes(room.phase))return '';
  const mine=myPlayer()?.id,previous=room.current.pufferfishPreviousRankings||[],blastNotice=(room.current.notices||[]).find(notice=>Number(notice.roleId)===26);
  if(!isJudge()&&(!mine||!blastNotice?.targetIds?.includes(mine)))return '';
  const confirmed=room.current.pufferfishPreRankings?.length===8;
  const notice=`<p class="notice-card"><strong>河豚已引爆。</strong><br>${escapeHTML(blastNotice?.summary||'请暂停操作，配合裁判确认爆炸前即时名次。受反弹保护者及熊幸存，多名幸存者继续比赛。')}</p>`;
  if(!isJudge()||!['playing','postgame'].includes(room.phase))return notice;
  if(confirmed)return notice;
  const order=confirmed?[...room.current.pufferfishPreRankings]:Array.from({length:8},(_,index)=>previous[index]||'');
  const remaining=room.players.filter(player=>!order.includes(player.id)).map(player=>player.id);for(let index=0;index<8;index++)if(!order[index])order[index]=remaining.shift();
  return `<section class="panel pufferfish-order-panel"><div class="panel-heading"><div><p class="eyebrow muted">PUFFERFISH / FINAL ORDER</p><h3>确认河豚发动前名次</h3></div></div>${notice}<form id="pufferfish-order-form"><p class="field-help">从高到低登记爆炸前八人即时名次。已出局者保留既有名次；确认后登记爆炸出局者。受反弹保护者及熊幸存，多人幸存时继续比赛。</p><div class="rank-results">${order.map((id,index)=>`<label class="rank-row"><span class="rank-number">${String(index+1).padStart(2,'0')}<small>名</small></span><select name="preRank${index}" data-pufferfish-rank data-no-player-random aria-label="发动前第 ${index+1} 名" required>${playerOptions(id,[],'选择选手',false)}</select></label>`).join('')}</div><button class="button gold" type="submit" data-submit>确认爆炸前名次，登记爆炸出局</button></form></section>`;
}
function matchPhaseMarkup(){
  const stage=room.phase;
  const info={pregame:{title:'先准备，再开局。',label:'赛前准备',description:'选手先发起赛前技能；裁判确认目标与执行安排，再开始炉石游戏。'},playing:{title:'身份就位，比赛进行中。',label:'游戏进行',description:'申报局中技能，回复必要的截图，并登记本局名次。全部完成后，由裁判确认完赛。'},postgame:{title:'这一局，还有最后一手。',label:'局后技能',description:'游戏已经完赛。现在发动局后技能；裁判确认后，进入本局积分结算。'}}[stage];
  const pending=pendingSkills().length+(room.current.battleReports||[]).filter(report=>report.status==='pending').length+(room.current.combatReports||[]).filter(report=>report.status==='pending').length;const awaiting=awaitingTargets().length;
  const flow=['pregame','playing','postgame','settlement'];const current=flow.indexOf(stage);
  return `<section class="panel round-flow ${stage==='pregame'?'pregame-flow':stage==='playing'?'playing-flow':'postgame-flow'}"><div class="panel-heading"><div><p class="eyebrow muted">ROUND ${String(room.roundNumber).padStart(2,'0')} / ${info.label}</p><h2>${info.title}</h2></div></div><p class="panel-description">${info.description}</p><ol class="match-substeps" aria-label="本局比赛流程">${flow.map((key,i)=>`<li class="${i===current?'current':i<current?'done':''}"><span>${String(i+1).padStart(2,'0')}</span>${['赛前技能','游戏进行','局后技能','积分结算'][i]}</li>`).join('')}</ol>${pufferfishOrderMarkup()}${stage==='pregame'?pregameProgressMarkup():stage==='playing'?eliminationProgressMarkup():postgameProgressMarkup()}${stage==='pregame'?pregameStartMarkup('top'):stage==='postgame'?postgameStartMarkup('top'):`<p class="field-help">${pending?`${pending} 项申请待确认。`:''}${awaiting?`${awaiting} 项毒液声明待裁判确认当时目标。`:''}</p>`}</section>${matchLineupMarkup()}${godPanelMarkup()}${skillCenterMarkup()}${refereeSeatsMarkup()}${['playing','postgame'].includes(stage)?resultsMarkup():''}${stage==='pregame'?'':combatMarkup()}`;
}
function skillEvidencePlayers(request){
  return request.collaboration?.evidencePlayerIds??request.collaboration?.playerIds??(request.requiredEvidenceFromIds?.length?request.requiredEvidenceFromIds:request.runtimeEffect?.targetIds?.length?request.runtimeEffect.targetIds:request.targetIds?.length?request.targetIds:[request.playerId].filter(Boolean));
}
function evidenceMissing(request){
  if(request.automatic||request.status==='rejected')return [];
  if(request.visibility==='collaboration'&&request.evidenceSubmitted)return [];
  const required=request.collaboration?.requireEvidence?skillEvidencePlayers(request):request.evidenceRequired?request.requiredEvidenceFromIds:[];
  return (required||[]).filter(id=>!(request.replies||[]).some(r=>(r.evidenceRevision??0)===(request.evidenceRevision??0)&&(r.playerId===id||r.role==='judge'&&r.evidenceForIds?.includes(id))&&(r.attachments||[]).length));
}
function collaborationMissing(request){return request.status==='rejected'||request.collaboration?.completedAt||request.collaboration?.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired&&!request.evidenceRequired&&!request.collaboration.requireEvidence?[]:(request.collaboration?.playerIds||[]).filter(id=>!request.collaboration.completedPlayerIds?.includes(id));}
function collaborationAcknowledgementMissing(request){return request.status==='rejected'||request.collaboration?.mode!=='two_step'||request.collaboration.completedAt||request.collaboration.judgeNotificationConfirmation||request.collaboration.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired?[]:(request.collaboration.playerIds||[]).filter(id=>!request.collaboration.acknowledgedPlayerIds?.includes(id));}
function executionSkillRequest(request){const entryNotice=request.automaticReason==='entry_execution'&&Number(request.payload?.copiedRoleId||request.roleId)===15;return (entryNotice||!request.automatic)&&(request.kind||request.payload?.mode)!=='copy'&&[1,5,8,9,15,16].includes(Number(request.payload?.copiedRoleId||request.roleId));}
function skillRequestComplete(request){return !(room.phase==='playing'&&request.payload?.awaitingArmor)&&request.status==='approved'&&!collaborationMissing(request).length&&!evidenceMissing(request).length&&!(request.executionStatus==='awaiting_target'&&request.effectStatus!=='ineffective')&&request.effectStatus!=='awaiting_binding';}
function canWithdrawSkill(request){
  if(room?.phase!=='pregame'||!['pending','approved'].includes(request.status)||request.automatic&&request.automaticReason!=='score_only'&&request.kind!=='copy')return false;
  if(isGodSkill(request))return isJudge()&&!!room.god&&session.name===room.god.name;
  const mine=myPlayer();return !!mine&&request.playerId===mine.id;
}
function skillWithdrawalMarkup(request){const monkey=Number(request.payload?.copiedRoleId||request.roleId)===14&&(request.kind||request.payload?.mode)!=='copy';return canWithdrawSkill(request)?`<button class="button outline small" data-action="withdraw-skill" data-request="${request.id}" data-submit>${monkey?'修改名次竞猜':'撤回并重新选择'}</button>`:'';}
function canEditSkillDeclaration(request){const automaticScoreOnly=request?.automatic&&request.automaticReason==='score_only';return isJudge()&&['pregame','playing','postgame','settlement'].includes(room.phase)&&request&&request.status!=='rejected'&&(!request.automatic||automaticScoreOnly);}
function judgeSkillFields(request,roleId,review=false){
  if(Number(roleId)!==13)return skillFields(roleId,request.payload||{},review,request.playerId,isGodSkill(request));
  const payload=request.payload||{},rawHits=Array.isArray(payload.hits)&&payload.hits.length?payload.hits:[{gameRound:payload.gameRound,targetRank:payload.targetRank,targetId:payload.targetId}],
    targetRequired=request.status==='approved'&&room.phase!=='pregame',
    god=isGodSkill(request);
  return `<fieldset class="judge-poison-hits"><legend>毒液数字与实际目标</legend><p class="field-help">可逐组修改回合、当时名次和实际作用选手。目标按该回合名次核对，熊可以作为事实目标，但命中熊不产生分数。</p>${rawHits.map((hit,index)=>`<div class="judge-poison-hit" data-poison-hit="${index}"><strong>第 ${index+1} 组</strong><div class="two-fields"><label class="field-label">触发回合<input name="poisonRound${index}" type="number" min="1" max="99" value="${escapeHTML(hit.gameRound??'')}" required></label><label class="field-label">当时名次<input name="poisonRank${index}" type="number" min="1" max="8" value="${escapeHTML(hit.targetRank??'')}" required></label></div><label class="field-label">实际作用选手<select name="poisonTarget${index}" ${targetRequired?'required':''} data-poison-target>${skillTargetPlayerOptions(13,{gameRound:hit.gameRound},hit.targetId||'',[],targetRequired?'选择实际目标（可包含熊）':'指定回合后再由裁判确认')}</select></label></div>`).join('')}</fieldset><p class="field-help">${god?'共生技能的目标仍按上帝借用的技能规则校验。':''}保存后会重新计算这项技能的状态与结算明细。</p>`;
}
function openJudgeSkillEditDialog(requestId){
  if(!isJudge())return;
  const request=(room.current.skills||[]).find(item=>item.id===requestId);
  if(!request||!canEditSkillDeclaration(request)){toast('当前技能已锁定，无法修改',true);return;}
  const originalId=Number(request.roleId), copied=Number(request.payload?.copiedRoleId||0);
  const roleId=originalId===7&&request.kind==='use'&&copied?copied:originalId;
  const role=roleById(roleId);
  if(!role){toast('无法识别这项技能的编辑字段',true);return;}
  const dialog=document.getElementById('skill-dialog');
  const reviewFields=request.status==='approved'&&roleId===9;
  dialog.innerHTML=`<form id="judge-skill-edit-form" data-request="${request.id}" data-effective-role="${roleId}" data-original-role="${originalId}" data-copied-role="${copied||''}" data-actor-type="${isGodSkill(request)?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">JUDGE EDIT</p><h2 id="skill-dialog-title">编辑 ${escapeHTML(role.name)} · ${escapeHTML(role.skill)}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能编辑">×</button></div><div class="dialog-body"><p class="panel-description">修改本局技能的目标、申报回合或其他声明参数。保存后会立即同步相关页面；需要重新确认的协作会自动回到待确认状态。</p>${judgeSkillFields(request,roleId,reviewFields)}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存修改</button></div></form>`;
  enhancePlayerPickers(dialog);syncWolfTargets(dialog.querySelector('form'));if(roleId===22)syncPeacockRounds(dialog.querySelector('form'));if(roleId===14)syncPredictions(dialog.querySelector('form'));dialog.showModal();
}

async function withdrawSkillRequest(requestId){
  const request=room?.current.skills.find(item=>item.id===requestId);
  if(!request||!canWithdrawSkill(request)){toast('只有本人可以在最终开局前撤回赛前声明',true);return;}
  const predictions=Number(request.payload?.copiedRoleId||request.roleId)===14&&(request.kind||request.payload?.mode)!=='copy'?request.payload?.predictions:null;
  const id=room.id,round=room.roundNumber,god=isGodSkill(request);
  const result=await act('withdraw_skill',{requestId});
  if(!result||room?.id!==id||room.roundNumber!==round||room.phase!=='pregame')return;
  document.getElementById('skill-dialog').close();
  toast('赛前声明已撤回，请重新选择');
  openSkillDialog(undefined,god);
  if(predictions){
    const form=document.getElementById('skill-dialog').querySelector('form');
    for(const row of form?.querySelectorAll('.prediction-row')||[]){const prediction=predictions.find(item=>item.playerId===row.dataset.predictionPlayer);row.querySelectorAll('[data-prediction-rank]').forEach(field=>field.checked=Number(field.value)===Number(prediction?.rank));}
    syncPredictions(form);
  }
}
function skillReviewStatus(request){
  if(request.status==='rejected')return `<span class="skill-state rejected">${request.withdrawnAt?'已撤回':'已退回'}</span>`;
  if(request.status==='approved'&&request.payload?.awaitingArmor)return '<span class="skill-state waiting">'+(room.phase==='pregame'?'赛前已确认 · 开局后登记护甲':'等待登记全员初始护甲')+'</span>';if(skillRequestComplete(request))return '<span class="skill-state approved">发动完成</span>';
  const entryNotice=request.automaticReason==='entry_execution'&&Number(request.payload?.copiedRoleId||request.roleId)===15;
  const label=request.conditionReviewRequired?'等待重新核对金币条件':request.collaboration?.mode==='two_step'?collaborationAcknowledgementMissing(request).length?'等待目标确认收到':request.collaboration.autoCompleteOnAcknowledgement?'通知已确认':room.phase==='pregame'?'赛前准备已完成':'等待裁判确认完成':collaborationMissing(request).length?request.collaboration?.mode==='acknowledgement'?'等待目标知晓':'等待完成要求':request.status==='pending'?entryNotice?'待裁判确认已提醒全场':request.acknowledgedAt?'裁判已收到':'待裁判确认':request.executionStatus==='awaiting_target'?'等待确认目标':request.effectStatus==='awaiting_binding'?'等待共生绑定':'待裁判确认';
  return `<span class="skill-state pending">${label}</span>`;
}
function skillChoiceMarkup(request,{final=false}={}){
  const p=request.payload||{},items=[],runtime=request.runtimeEffect;
  const reflected=request.kind!=='copy'&&p.mode!=='copy'&&request.status!=='rejected'&&!!(runtime?.reflectionCount||runtime?.reflectionRequestIds?.length);
  const monkey=Number(p.copiedRoleId||request.roleId)===14&&(request.kind||p.mode)!=='copy';
  const editable=canEditSkillDeclaration(request);
  const add=(label,value,reflection=false)=>{if(value!==undefined&&value!==null&&value!==''){const edit=editable&&!reflection?`<button type="button" class="skill-choice-edit" data-edit-skill="1" data-request="${request.id}" aria-label="编辑${escapeHTML(label)}" title="编辑${escapeHTML(label)}">编辑</button>`:'';items.push(`<div class="skill-choice${reflection?' reflection-choice':''}"><span>${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong>${edit}</div>`);}};
  if(p.targetIds?.length)add('选择目标',p.targetIds.map(playerName).join('、'));
  else if(p.targetId)add(request.kind==='copy'?'复制对象':reflected?'原始选择':Number(p.copiedRoleId||request.roleId)===19?'绑定选手':'选择目标',playerName(p.targetId));
  if(Array.isArray(p.predictions)){
    const own=typeof myPlayer==='function'&&!isGodSkill(request)&&request.playerId===myPlayer()?.id;
    const edit=editable?`<button type="button" class="skill-choice-edit" data-edit-skill="1" data-request="${request.id}" aria-label="编辑名次竞猜" title="编辑名次竞猜">编辑</button>`:'';
    items.push(`<div class="skill-choice monkey-prediction-summary"><span>${own?'我的名次竞猜':'火眼金睛 · 名次竞猜'}</span><ol>${[...p.predictions].sort((a,b)=>Number(a.rank)-Number(b.rank)).map(item=>`<li><strong>${escapeHTML(playerName(item.playerId))}→第 ${escapeHTML(item.rank)} 名</strong></li>`).join('')}</ol>${edit}<small>${editable?'当局结算确认前，裁判可修正竞猜':room.phase==='pregame'?'开局前可重新选择':'赛前竞猜已锁定'}</small></div>`);
  }
  else if(monkey&&!p.winnerId&&!p.lastId)add('火眼金睛','请登记八名选手各自的不重复最终名次');
  if(!Array.isArray(p.predictions)&&p.winnerId)add('猜吃鸡',playerName(p.winnerId));
  if(!Array.isArray(p.predictions)&&p.lastId)add('猜第八',playerName(p.lastId));
  if(p.initialArmorByPlayer){add('英雄初始护甲',room.players.map(player=>`${player.name} ${p.initialArmorByPlayer[player.id]??'未登记'}`).join('、'));add('实际限制选手',runtime?.targetIds?.length?runtime.targetIds.map(playerName).join('、'):'无');}if(p.copiedRoleId)add('复制能力',roleById(p.copiedRoleId)?.name);
  if(p.gameRounds?.length)add('比美回合',p.gameRounds.map(round=>`第 ${round} 回合`).join('、'));
  if(p.tribes?.length||p.tribe)add('比美种族',peacockTribes(p).join('、'));
  if(p.hits?.length)p.hits.forEach(hit=>add('数字声明',`第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名${hit.targetId?' · '+playerName(hit.targetId):''}`));
  else{if(p.gameRound!=null)add(Number(p.copiedRoleId||request.roleId)===23?'昼夜分界 · 黄昏':'申报回合',`第 ${p.gameRound} 回合`);if(p.targetRank!=null)add('当时名次',`第 ${p.targetRank} 名`);}
  if(p.effectiveRound!=null)add('生效回合',`第 ${p.effectiveRound} 回合`);
  if(p.rank!=null)add('淘汰名次',`第 ${p.rank} 名`);
  if(p.canUpgrade===false)add('上本条件','默认无法升本 · 查看采集快照与裁判复核');
  if(p.simultaneousPlayerIds?.length)add('同时淘汰',p.simultaneousPlayerIds.map(playerName).join('、'));
  if(p.overrides?.length)add('团宠裁定',p.overrides.map(item=>`${playerName(item.playerId)} ${signed(item.delta)}`).join('、'));
  const effective=Number(p.copiedRoleId||request.roleId);
  if(effective===10)add('技能周期',request.foxWindow?.closedAt?'技能已结束 · 历史判定与扣分保留':'生效轮招募绑定对位 → 开战检查阵容 → 再下一招募结束');
  if(!p.targetId&&!p.targetIds?.length&&[1,3,4,6,10,12,18,19,25].includes(effective))add('选择目标',final?'未指定':'等待裁判确认');
  if(reflected){
    if(runtime.targetIds?.length)add(effective===5?'实际选英雄者':'实际作用选手',runtime.targetIds.map(playerName).join('、'),true);
    if([8,9].includes(effective)&&runtime.restrictionReversals?.length){const flipped=effective===8?'必须升级酒馆':'不得升级酒馆';add('反转限制',runtime.restrictionReversals.map(item=>`${playerName(item.targetId)}：${item.reversed?flipped:'恢复原限制'}`).join('；'),true);}
    if(effective===5&&runtime.commandingPlayerId)add('实际指挥者',playerName(runtime.commandingPlayerId),true);
    if((isJudge()||final)&&runtime.reflectionLayers?.length)add('反弹顺序',runtime.reflectionLayers.map(layer=>layer.actorType==='god'?'上帝':Number(layer.roleId)===7?'鹦鹉':'臭鼬').join(' → '),true);
    if(runtime.immune)add('实际结果','巨型免疫 · 不生效',true);
    else if(runtime.ineffective)add('实际结果',runtime.summary||'本次未满足生效条件',true);
    else if(runtime.summary)add('执行要求',runtime.summary,true);
  }
  return items.length?`<div class="skill-choices">${items.join('')}</div>`:'';
}
function canNotifySkill(request){
  const effective=Number(request.payload?.copiedRoleId||request.roleId);
  const entryNotice=request.automaticReason==='entry_execution'&&effective===15;
  return isJudge()&&(entryNotice||!request.automatic)&&request.kind!=='copy'&&!request.collaboration&&['pending','approved'].includes(request.status)&&request.effectStatus!=='ineffective'&&(!isGodSkill(request)||!!room.current.god?.boundPlayerId)&&[1,5,8,9,10,15,16].includes(effective);
}
function skillCollaborationMarkup(request){
  if(room?.demo?.mode==='player'&&room.roundNumber>=2)return '';
  const missing=collaborationMissing(request),evidence=evidenceMissing(request);
  const judge=isJudge(),mine=myPlayer()?.id,ids=judge?missing:missing.filter(id=>id===mine);
  const effectiveRole=Number(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId);
  const rabbit=effectiveRole===9;
  const collaboration=request.collaboration,notified=!!collaboration&&request.status!=='rejected';
  if(!notified&&!missing.length&&!evidence.length)return '';
  const requirements=request.collaboration?.prompt||request.collaborationPrompt||'按裁判要求完成执行并确认。';
  const verifiedRabbit=request.collaboration?.verifiedCannotUpgradePlayerIds||[];
  const upload=!rabbit&&(judge?evidence.length>0:evidence.includes(mine));
  const twoStep=collaboration?.mode==='two_step',autoComplete=!!collaboration?.autoCompleteOnAcknowledgement,receiptMissing=collaborationAcknowledgementMissing(request),waiting=twoStep?receiptMissing:missing;
  const notifiedIds=[...new Set(collaboration?.playerIds||[])],confirmation=collaboration?.judgeNotificationConfirmation;
  const unclicked=notifiedIds.filter(id=>!collaboration.acknowledgedPlayerIds?.includes(id)),confirmed=confirmation?notifiedIds.filter(id=>!unclicked.includes(id)):notifiedIds.filter(id=>!waiting.includes(id));
  const confirmationProgress=notified&&(!collaboration.receiptWindow||collaboration.receiptWindow.receiptRequired)?`<div class="collaboration-confirmation-progress"><p class="skill-review-meta">已通知相关选手，等待确认：<strong>${waiting.length?escapeHTML(waiting.map(playerName).join('、')):'无'}</strong></p><p class="skill-review-meta">已确认${confirmation?'点击收到':''}：<strong>${confirmed.length?escapeHTML(confirmed.map(playerName).join('、')):'无'}</strong></p>${confirmation?`<p class="skill-review-meta">${confirmation.confirmedBy?.role==='player'?'发动者':'裁判'} ${escapeHTML(confirmation.confirmedBy?.name||'')} 已确认全部知晓${unclicked.length?'；尚未点击：'+escapeHTML(unclicked.map(playerName).join('、')):''}。</p>`:''}</div>`:'';
  const judgeNotificationAction=(!collaboration?.receiptWindow||collaboration.receiptWindow.receiptRequired)&&(judge||!isGodSkill(request)&&request.playerId===mine)&&notified&&['pregame','playing','postgame','settlement'].includes(room.phase)&&['pending','approved'].includes(request.status)&&unclicked.length&&!collaboration.completedAt&&!confirmation?`<button type="button" class="button gold small" data-action="confirm-skill-notification" data-request="${request.id}">确认全部已知晓</button>`:'';
  const receiptHelp=collaboration?.receiptWindow&&!collaboration.receiptWindow.receiptRequired?(collaboration.receiptWindow.state==='expired'||collaboration.receiptWindow.state==='closed'?`本次${rabbit?'必升':'禁升'}提醒已结束，无需确认收到。`:`第 ${collaboration.receiptWindow.firstRound}–${collaboration.receiptWindow.lastRound} 回合提醒，当前无需确认收到。`):twoStep?autoComplete?receiptMissing.length?'相关选手全部确认收到后，通知自动完成。':confirmation?'已确认全部知晓，通知已完成。':'相关选手已全部确认收到，通知已自动完成。':!receiptMissing.length?skillRequestComplete(request)?'通知已确认，执行已完成。':room.phase==='pregame'?'通知已确认，赛前准备已完成；进入对局后由裁判确认实际执行。':'通知已确认，等待裁判确认实际执行。':'':'';
  return `<div class="collaboration-requirement"><p class="skill-review-meta">${escapeHTML(requirements)}</p>${rabbit?'<p class="skill-review-meta">升本条件在生效轮招募开始固定，有饰品选择时等待选完；同轮开战核对实际执行。无法升本请在本局信息登记查看快照与裁判复核，无需截图。</p>':''}${confirmationProgress}${receiptHelp?`<p class="skill-review-meta">${receiptHelp}</p>`:''}${!rabbit&&evidence.length?`<p class="skill-review-meta">${judge?'尚需截图：'+escapeHTML(evidence.map(playerName).join('、')):'请先提交所需截图。'}</p>`:''}${judge&&rabbit&&verifiedRabbit.length?`<p class="skill-review-meta">已核验无法升级酒馆：<strong>${escapeHTML(verifiedRabbit.map(playerName).join('、'))}</strong></p>`:''}<div class="collaboration-actions">${collaborationAcknowledgeMarkup(request)}${judgeNotificationAction}${upload?`<button class="button outline small" data-action="reply-skill" data-request="${request.id}">${judge?'上传观战截图':'上传所需截图'}</button>`:''}${(['acknowledgement','two_step'].includes(collaboration?.mode)?[]:ids).map(id=>`<button class="button ${judge?'gold':'outline'} small" data-action="complete-skill-collaboration" data-request="${request.id}" data-player="${id}" ${evidence.includes(id)?'disabled':''}>${judge?'确认 '+escapeHTML(playerName(id))+' 已完成':'我已完成要求'}</button>`).join('')}</div></div>`;
}
function compactSkillRequestMarkup(request){
  const effective=roleById(request.kind==='use'&&Number(request.roleId)===7?request.payload?.copiedRoleId:request.roleId);
  const complete=skillRequestComplete(request),awaiting=request.executionStatus==='awaiting_target'&&request.effectStatus!=='ineffective';
  const label=Number(request.roleId)===7&&request.kind==='use'?`鹦鹉 → ${effective?.name} · ${effective?.skill}`:effective?.skill||'技能';
  const pending=request.status==='pending',waiting=collaborationMissing(request).length||evidenceMissing(request).length;
  const execution=executionSkillRequest(request),twoStep=request.collaboration?.mode==='two_step';
  const notification=!execution&&canNotifySkill(request)?`<button class="button outline small" data-action="notify-skill" data-request="${request.id}">通知选手</button>`:'';
  const entryNotice=request.automaticReason==='entry_execution'&&Number(request.payload?.copiedRoleId||request.roleId)===15;
  const receipt=pending&&(execution||!request.acknowledgedAt&&(canNotifySkill(request)||waiting))?`<button class="button ${execution?'gold':'outline'} small" data-action="acknowledge-skill" data-request="${request.id}">${entryNotice?'确认已提醒全场':'确认收到'}</button>`:'';
  const completion=twoStep&&!request.collaboration.autoCompleteOnAcknowledgement&&request.status==='approved'&&['playing','postgame'].includes(room.phase)&&collaborationMissing(request).length&&!collaborationAcknowledgementMissing(request).length?`<button class="button gold small" data-action="complete-skill-collaboration" data-request="${request.id}" ${evidenceMissing(request).length?'disabled':''}>确认完成</button>`:'';
  const actions=pending?`${execution?'':receipt+notification}<button class="button outline small" data-action="reject-skill" data-request="${request.id}">退回申请</button>${execution?receipt:`<button class="button gold small" data-action="confirm-skill" data-request="${request.id}" ${request.evidenceRequired&&evidenceMissing(request).length?'disabled':''}>确认发动</button>`}`:!complete?`${notification}${completion}${awaiting&&['playing','postgame'].includes(room.phase)?`<button class="button gold small" data-action="confirm-viper-target" data-request="${request.id}">确认毒液目标</button>`:''}`:'';
  const panda=complete&&Number(effective?.id)===20&&['playing','settlement'].includes(room.phase)?`<button class="button outline small" data-action="adjudicate-panda" data-request="${request.id}">补充团宠裁定</button>`:'';
  const screenshotReplies=(request.replies||[]).some(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0)&&reply.attachments?.length);
  const reviewRabbitProof=Number(effective?.id)===9&&request.collaboration?.autoCompleteOnAcknowledgement&&['pregame','playing','postgame'].includes(room.phase);
  return `<article id="skill-request-${request.id}" class="notice-card skill-review-card ${complete?'is-complete':'is-waiting'} ${isGodSkill(request)?'god-skill-request':''}" data-skill-request="${request.id}"><div class="skill-review-heading"><strong>${escapeHTML(skillActorName(request))} · ${escapeHTML(label)}</strong>${skillReviewStatus(request)}</div><p class="skill-review-brief">${escapeHTML(effective?.brief||requestSummary(request))}</p>${skillChoiceMarkup(request)}${Number(effective?.id)===16&&(request.payload?.awaitingArmor||request.hawkArmorSubmittedAt)?hawkArmorTaskMarkup(request):''}${request.effectStatus==='ineffective'?`<p class="skill-review-meta">本局无效：${escapeHTML(request.ineffectiveReason||'不满足生效条件')}</p>`:''}${request.automatic?`<p class="skill-review-meta">${request.automaticReason==='score_only'?'结算技能 · 自动确认':request.automaticReason==='entry_execution'?request.status==='approved'?'进入对局自动生效 · 裁判已提醒全场':'进入对局自动生效 · 待裁判确认已提醒全场':'被动自动生效'}</p>`:''}${request.judgeNote?`<p class="skill-review-meta">${escapeHTML(request.judgeNote)}</p>`:''}${skillCollaborationMarkup(request)}${(!complete||reviewRabbitProof)&&screenshotReplies?`<details class="skill-review-evidence"><summary>查看已提交截图</summary>${repliesMarkup(request)}</details>`:''}${actions||panda||canWithdrawSkill(request)?`<div class="skill-review-actions">${actions}${panda}${skillWithdrawalMarkup(request)}</div>`:''}</article>`;
}
function repliesMarkup(request){
  const missing=evidenceMissing(request);
  const requirement=(request.collaboration?request.collaboration.requireEvidence:request.evidenceRequired)&&!request.automatic?`<p class="membership-note">${missing.length?'等待截图：'+escapeHTML(missing.map(playerName).join('、')):'所需截图已收到，可由裁判核对'}</p>`:'';
  const replies=(request.replies||[]).filter(reply=>(reply.evidenceRevision??0)===(request.evidenceRevision??0));
  return requirement+(replies.length?`<div class="evidence-replies">${replies.map(reply=>`<article class="reply-card"><div class="reply-heading"><span class="reply-avatar">${escapeHTML(Array.from(reply.name||'')[0]||'Z')}</span><strong>${escapeHTML(reply.name)}${reply.role==='judge'?' · 裁判':''}</strong><time datetime="${escapeHTML(reply.createdAt)}">${escapeHTML(new Date(reply.createdAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}))}</time></div>${reply.evidenceForIds?.length?`<p class="field-help">观战代传 · ${escapeHTML(reply.evidenceForIds.map(playerName).join('、'))}</p>`:''}${reply.note?`<p>${escapeHTML(reply.note)}</p>`:''}${(reply.attachments||[]).length?`<div class="reply-attachments">${reply.attachments.map(a=>`<a href="${escapeHTML(a.url)}" target="_blank" rel="noopener"><img class="evidence-thumb" src="${escapeHTML(a.url)}" alt="${escapeHTML(a.name)}" loading="lazy"><span>${escapeHTML(a.name)}</span></a>`).join('')}</div>`:''}</article>`).join('')}</div>`:'');
}
function skillRequestMarkup(request){
  if(request.visibility==='status')return '';
  if(request.visibility==='collaboration'&&room?.demo?.mode==='player'&&room.roundNumber>=2)return '';
  if(isJudge())return compactSkillRequestMarkup(request);
  const collaboration=request.visibility==='collaboration', mine=myPlayer()?.id;
  if(collaboration){
    const missing=collaborationMissing(request),legacy=!request.collaboration,evidence=evidenceMissing(request),twoStep=request.collaboration?.mode==='two_step';
    const active=missing.length||legacy&&request.status==='pending',receiptPending=collaborationAcknowledgementMissing(request).includes(mine);
    const heading=twoStep?receiptPending?'技能通知 · 请确认收到':active?request.collaboration.autoCompleteOnAcknowledgement?'通知已收到 · 等待相关选手确认':'通知已收到 · 等待裁判确认执行':'协作要求已完成':request.collaboration?.mode==='acknowledgement'?active?'魅惑提醒 · 请确认知晓':'魅惑限制已知晓':active?'裁判通知 · 需要你的配合':'协作要求已完成';
    return `<article id="skill-request-${request.id}" class="notice-card collaboration-card"><div class="panel-heading"><strong>${heading}</strong>${skillReviewStatus(request)}</div>${twoStep&&receiptPending?skillReceiptSourceMarkup(request):''}${request.collaboration?skillCollaborationMarkup(request):`<p>${escapeHTML(request.collaborationPrompt||'请提交裁判需要的截图或执行确认。')}</p>`}${legacy&&active?`${!evidence.length?'<p class="membership-note">截图已提交，等待裁判核对。</p>':`<div class="notice-actions"><button class="button outline small" data-action="reply-skill" data-request="${request.id}">上传所需截图</button></div>`}`:''}</article>`;
  }
  const canReply=request.status==='pending'&&request.evidenceRequired&&!isGodSkill(request)&&request.playerId===mine;
  const awaiting=request.executionStatus==='awaiting_target'&&request.effectStatus!=='ineffective';
  const effective=roleById(request.kind==='use'&&request.roleId===7?request.payload?.copiedRoleId:request.roleId);
  const label=request.kind==='use'&&request.roleId===7?`鹦鹉 → ${effective?.name} · ${effective?.skill}`:effective?.skill||'技能';
  const panda=request.status==='approved'&&request.playerId&&request.effectStatus!=='ineffective'&&request.kind!=='copy'&&request.payload?.mode!=='copy'&&effective?.id===20;
  const effectNote=isGodSkill(request)&&request.effectStatus==='ineffective'?`<p class="membership-note">本局不生效：${escapeHTML(request.ineffectiveReason||'首局早期效果已被跳过')}</p>`:'';
  const updates=(request.judgeUpdates||[]).map(update=>`<p class="membership-note">${escapeHTML(update.kind==='automatic_passive'?'被动自动生效，无需申报或审批。':update.kind==='automatic_confirmation'?'结算技能已自动确认。':update.kind==='withdrawal'?'赛前声明已撤回，可重新选择。':update.note||'裁判已更新申报参数')}</p>`).join('');
  return `<article id="skill-request-${request.id}" class="notice-card ${isGodSkill(request)?'god-skill-request':''}"><div class="panel-heading"><strong>${escapeHTML(skillActorName(request))} · ${escapeHTML(label)}</strong>${skillReviewStatus(request)}</div><p>${escapeHTML(requestSummary(request))}</p>${skillChoiceMarkup(request)}${Number(effective?.id)===16&&(request.payload?.awaitingArmor||request.hawkArmorSubmittedAt)?hawkArmorTaskMarkup(request):''}${request.judgeNote?`<small>裁判：${escapeHTML(request.judgeNote)}</small>`:''}${effectNote}${request.acknowledgedAt&&request.status==='pending'?'<p class="membership-note">裁判已收到申请，正在安排执行。</p>':''}${updates}${!skillRequestComplete(request)?repliesMarkup(request):''}${skillCollaborationMarkup(request)}<div class="notice-actions">${canReply?`<button class="button outline small" data-action="reply-skill" data-request="${request.id}">上传所需截图</button>`:''}${skillWithdrawalMarkup(request)}</div></article>`;
}
function skillLogMarkup(requests){
  if(!isJudge())requests=requests.filter(request=>!(request.status==='rejected'&&request.withdrawnAt&&Number(request.payload?.copiedRoleId||request.roleId)===14&&(request.kind||request.payload?.mode)!=='copy'));
  if(!requests.length)return `<div class="empty-compact">${settlementRevealed()?'本局没有技能申请。':'本人的技能申请与必要协作会显示在这里。'}</div>`;
  if(!isJudge())return `<div class="skill-log">${requests.map(skillRequestMarkup).join('')}</div>`;
  const context=`${room.id}:${room.roundNumber}`;if(completedSkillsContext!==context){completedSkillsContext=context;completedSkillsExpanded=true;}
  const active=requests.filter(request=>!skillRequestComplete(request)),completed=requests.filter(skillRequestComplete);
  return `${active.length?`<div class="skill-review-grid" aria-label="待处理技能">${active.map(skillRequestMarkup).join('')}</div>`:''}${completed.length?`<details class="completed-skills" ${completedSkillsExpanded?'open':''}><summary>发动完成 · ${completed.length} 项<span>展开 / 折叠</span></summary><div class="skill-review-grid" aria-label="已完成技能">${completed.map(skillRequestMarkup).join('')}</div></details>`:''}`;
}
function armorReportSkillId(report){
  if(report.skillRequestId)return report.skillRequestId;
  const skills=(room.current.skills||[]).filter(skill=>skill.status==='approved'&&skill.playerId===report.playerId&&skill.kind!=='copy'&&skill.payload?.mode!=='copy'&&isArmorRequest(skill)&&(report.actorType==='god'?isGodSkill(skill)&&(!report.ownerId||skill.ownerId===report.ownerId):!isGodSkill(skill)));
  return skills.length===1?skills[0].id:null;
}
function mergedArmorReports(reports){
  const result=[],groups=new Map();
  for(const report of reports){
    if(report.status!=='approved'){result.push(report);continue;}
    const skillId=armorReportSkillId(report),key=skillId?`skill:${skillId}`:`legacy:${report.actorType||'player'}:${report.ownerId||report.playerId}`;
    let group=groups.get(key);
    if(!group){group={report:{...report,entries:[],noTrigger:true},entries:new Set(),notes:new Set()};groups.set(key,group);result.push(group.report);}
    group.report.noTrigger=group.report.noTrigger&&!!report.noTrigger;
    if(report.judgeNote)group.notes.add(report.judgeNote);
    group.report.judgeNote=[...group.notes].join('；');
    for(const entry of report.entries||[]){
      const optionalNumber=value=>value==null||value===''?null:Number(value);
      const identity=JSON.stringify([entry.killerId||null,optionalNumber(entry.gameRound),optionalNumber(entry.damage),entry.outcome||'loss']);
      if(group.entries.has(identity))continue;
      group.entries.add(identity);group.report.entries.push({...entry});
    }
    if(group.report.entries.length)group.report.noTrigger=false;
  }
  return result;
}
function publicSkillRecordsMarkup(){
  if(!settlementRevealed())return '';
  const people=competitivePeople().filter(person=>person.name);
  const records=people.map(person=>{
    const god=person.kind==='god',own=god?isJudge()&&session.name===room.god?.name:myPlayer()?.id===person.id;
    const requests=(room.current.skills||[]).filter(request=>request.visibility!=='status'&&request.status!=='rejected'&&(god?isGodSkill(request)&&(!request.ownerId||request.ownerId===person.id):!isGodSkill(request)&&request.playerId===person.id));
    const original=roleById(god?room.current.god?.borrowedRoleId:room.current.picks[person.id]);
    const copied=requests.find(request=>request.status==='approved'&&(request.kind||request.payload?.mode)==='copy');
    const effective=original?.id===7&&copied?roleById(copied.payload?.copiedRoleId||room.current.picks[copied.payload?.targetId])||original:original;
    if(effective?.id===23&&Array.isArray(room.current.skillResults)){
      const sourceResult=room.current.skillResults.find(result=>result.playerId===(god?room.current.god?.boundPlayerId:person.id));
      if(!(sourceResult?.trace||[]).some(entry=>Number(entry.roleId)===23&&Number(entry.delta)!==0))return '';
    }
    const uses=requests.filter(request=>(request.kind||request.payload?.mode)!=='copy');
    const approved=uses.filter(request=>request.status==='approved'),active=approved.filter(request=>request.effectStatus!=='ineffective'&&request.executionStatus!=='missed_window');
    const elephantRank=effective?.id===2?(room.current.rankings||[]).indexOf(god?room.current.god?.boundPlayerId:person.id)+1:0;
    const status=effective?.id===2?elephantRank>=4&&active.length?'已生效':'本局未生效':uses.some(request=>request.status==='pending')?'待裁判确认':active.length?isPassiveRole(effective?.id)?'已生效':`已经发动${active.length>1?' · '+active.length+' 次':''}`:approved.length?'本局未生效':copied?'已复制 · 未发动':'未发动';
    const animal=original?.id===7&&effective?.id!==7?`鹦鹉 → ${effective.name}`:original?.name||'未选身份';
    const body=requests.map(request=>{
      const copy=(request.kind||request.payload?.mode)==='copy',index=uses.indexOf(request)+1;
      const choices=skillChoiceMarkup(request,{final:true});
      const label=copy?'复制选择':uses.length>1?`第 ${index} 次发动`:'';
      const outcome=request.effectStatus==='ineffective'||request.executionStatus==='missed_window'?request.ineffectiveReason||'本次未满足生效条件':effective?.id===2&&!copy?elephantRank>=4?'淘汰时自动生效':'前 3 名不生效':request.status==='pending'?'尚待裁判核对':request.automatic?(request.automaticReason==='score_only'?'结算技能自动确认':'被动自动生效'):'';
      return `<div class="public-skill-use">${label?`<span class="public-skill-use-label">${escapeHTML(label)}</span>`:''}${choices}${outcome?`<p class="skill-review-meta">${escapeHTML(outcome)}</p>`:''}${request.judgeNote?`<p class="skill-review-meta">裁定：${escapeHTML(request.judgeNote)}</p>`:''}</div>`;
    }).join('');
  const requestIds=new Set(requests.map(request=>request.id));
    const damage=mergedArmorReports((room.current.damageReports||[]).filter(report=>{const requestId=armorReportSkillId(report);return report.status==='approved'&&report.visibility!=='status'&&(requestId?requestIds.has(requestId):!god&&report.actorType!=='god'&&report.playerId===person.id);}));
    const damageChoices=damage.map(report=>`<div class="skill-choice"><span>反甲作用人</span><strong>${report.noTrigger?'本局未触发':escapeHTML((report.entries||[]).map(entry=>entry.outcome==='win'?'胜利 · 不触发':entry.outcome==='tie'?'平局 · 不触发':playerName(entry.killerId)+(entry.gameRound!=null?' · 第 '+entry.gameRound+' 回合':'')+(entry.damage!=null?' · '+entry.damage+' 点伤害':'')).join('；'))}</strong></div>`).join('');
    const combat=(room.current.combatEvents||[]).filter(event=>event.lethal!==false&&active.some(request=>{const role=Number(request.payload?.copiedRoleId||request.roleId),targets=request.payload?.targetIds||[request.payload?.targetId].filter(Boolean);return role===17&&(event.killerId===request.playerId&&targets.includes(event.victimId)||event.victimId===request.playerId&&targets.includes(event.killerId))||role===18&&targets.includes(event.victimId)||role===24&&event.killerId===request.playerId||role===25&&event.killerId===request.payload?.targetId;}));
    const combatChoices=combat.map(event=>`<div class="skill-choice"><span>确认击杀${event.gameRound!=null?' · R'+escapeHTML(event.gameRound):''}</span><strong>${escapeHTML(playerName(event.killerId))} → ${escapeHTML(playerName(event.victimId))}</strong></div>`).join('');
    const battles=(room.current.battleReports||[]).filter(report=>report.status==='approved'&&report.visibility!=='status'&&requestIds.has(report.skillRequestId));
    const battleChoices=battles.length?`<div class="public-skill-battles"><span class="public-skill-use-label">已确认的技能战斗 · ${battles.length} 条</span>${battles.map(report=>`<div class="public-skill-battle">${skillBattleDetailsMarkup(report,requests.find(request=>request.id===report.skillRequestId),{final:true})}</div>`).join('')}</div>`:'';
    return `<article class="notice-card skill-review-card public-skill-record ${own?'is-own':''} ${god?'god-skill-request':''}" data-public-skill-player="${escapeHTML(person.id)}"><div class="skill-review-heading"><div class="public-skill-name"><strong>${profileNameMarkup(person.name)}</strong>${own?'<span class="tag public-skill-own">自己</span>':''}</div><span class="skill-state ${active.length?'approved':uses.some(request=>request.status==='pending')?'pending':'idle'}">${escapeHTML(status)}</span></div><p class="public-skill-animal">${god?'上帝 · ':''}${escapeHTML(animal)}${effective?' · '+escapeHTML(effective.skill):''}</p>${effective?`<p class="skill-review-brief">${escapeHTML(effective.brief)}</p>`:''}${god&&room.current.god?.boundPlayerId?`<div class="skill-choice"><span>共生选手</span><strong>${escapeHTML(playerName(room.current.god.boundPlayerId))}</strong></div>`:''}${body||'<p class="skill-review-meta">本局未提交通过的技能申请。</p>'}${damageChoices||combatChoices?`<div class="skill-choices">${damageChoices}${combatChoices}</div>`:''}${battleChoices}</article>`;
  }).join('');
  return `<section class="panel skill-center public-skill-center"><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES / REVEALED</p><h2>本局技能公开记录</h2></div><span class="tag">${people.length} 位参赛者</span></div><p class="panel-description">每人一条记录，公开本局的选择与裁定。加减分明细见上方结算表。</p><div class="skill-review-grid" aria-label="本局每人技能记录">${records}</div></section>`;
}
function skillCenterMarkup(){
  if(settlementRevealed())return publicSkillRecordsMarkup()+(room.phase==='settlement'?postgameCombatChecksMarkup()+skillBattleLedgerMarkup():'');
  const player=myPlayer(), original=player?roleById(room.current.picks[player.id]):null, effective=ownEffectiveRole();
  const state=original?lineupSkillState(player.id,original):null;
  const clock=room.formalCompanion?.gameClock, timed=room.settings?.scheduledSkillRounds&&[1,8,9,10].includes(effective?.id);
  const timingAllowed=!timed||clock&&(effective.id===1?clock.phase==='recruit'&&clock.gameRound>=10&&clock.gameRound<=99:clock.phase==='combat'&&clock.gameRound<(effective.id===10?100:10));
  const allowed=timingAllowed&&original&&skillStages(effective?.id||original.id).includes(skillPhase())&&['pregame','playing','postgame'].includes(room.phase)&&!(effective?.id===2&&room.current.rankings.indexOf(player.id)>=0&&room.current.rankings.indexOf(player.id)<3);
  const mine=(room.current.skills||[]).filter(s=>!isGodSkill(s)&&s.playerId===player?.id);
  const pending=mine.some(s=>s.status==='pending'),usage=skillUsage(mine,effective?.id||original?.id),used=usage.exhausted;
  const hawkArmor=room.phase==='playing'&&Number(effective?.id)===16?mine.find(request=>request.status==='approved'&&request.payload?.awaitingArmor||request.status==='rejected'&&request.hawkArmorSubmittedAt):null;
  const requests=(room.current.skills||[]).filter(s=>isJudge()||s.visibility==='collaboration'||s.visibility==='full'&&(settlementRevealed()||!isGodSkill(s)&&s.playerId===player?.id));
  const postPerson=room.phase==='postgame'?room.current.postgamePreparation?.participants?.find(person=>person.id===player?.id):null;
  const combatCheck=room.phase==='postgame'?[...(room.current.postgamePreparation?.combatChecks||[]),...(room.current.postgamePreparation?.armorChecks||[])].find(check=>check.required&&check.kind!=='god'&&check.playerId===player?.id):null;
  const postStatus=postPerson?.status||combatCheck?.status;
  const statusLabel=timed&&!timingAllowed?(clock?'等待技能发动窗口':'等待采集当前回合'):hawkArmor?'等待登记全员初始护甲':combatCheck?postStatus==='waiting'?'等待局后结果登记':postStatus==='pending'?'等待裁判确认':'局后结果已确认':state?.label;
  return `<section class="panel skill-center" ${room.phase==='pregame'?'id="pregame-review" tabindex="-1"':room.phase==='postgame'?'id="postgame-review" tabindex="-1"':''}><div class="panel-heading"><div><p class="eyebrow muted">ANIMAL ABILITIES</p><h2>${settlementRevealed()?'本局技能公开记录':isJudge()?'裁判确认台':'我的技能与截图协作'}</h2></div><span class="tag">${(room.current.skills||[]).filter(s=>s.status==='approved').length} 项已发动</span></div>${original?`<div class="role-skill"><div><span class="eyebrow muted">我的本局身份</span><h3>${original.name} <span>「${effective?.skill||original.skill}」</span></h3><p>${effective?.brief||original.brief}</p><span class="skill-state ${combatCheck?postStatus:state.status}">${statusLabel}</span></div><button class="button gold" data-action="${hawkArmor?'declare-hawk-armor':combatCheck?'view-postgame-combat':'open-skill'}" ${hawkArmor?'data-request="'+hawkArmor.id+'"':''} ${!hawkArmor&&!combatCheck&&(pending||used||!allowed)?'disabled':''}>${hawkArmor?'登记全员初始护甲':combatCheck?'查看局后结果核对':Number(effective?.id)===2?state.label:isPassiveRole(effective?.id)?state.label==='已生效'?'自动被动 · 已生效':'进入游戏自动生效':pending?'待裁判确认':used?'技能次数已用完':allowed?(usage.approved?'再次发动技能':'发起技能'):state.label}</button></div>`:`<p class="panel-description">${settlementRevealed()?'本局所有技能、目标及裁判记录已公开，计分来源显示在上方结算表中。':isJudge()?'核对选手提交的目标与选择后确认。需要局中配合时，先确认收到并通知目标，执行完成后归入已完成。':'其他人的技能详情由裁判保密，进入结算后揭晓。'}</p>`}${original&&room.phase==='pregame'?'<p class="field-help">最终确认开局前，可以撤回自己的赛前声明并重新选择。</p>':''}${postgameCombatChecksMarkup()}${postgamePandaMarkup()}${skillLogMarkup(requests)}${armorRegistrationStatusMarkup()}${skunkDamageMarkup()}${skillBattleLedgerMarkup()}${room.phase==='pregame'?pregameStartMarkup('bottom'):''}</section>`;
}
function syncRoosterCombatForm(form){
  const target=form.elements.namedItem('combatTargetId')?.value;
  for(const field of form.querySelectorAll('input[name="alivePlayerIds"]')){
    const victim=field.value===target;
    field.disabled=victim;
    if(victim)field.checked=false;
    field.closest('label').hidden=victim;
  }
}
function roosterPlayerLabel(player){
  const rank=room.current.rankings?.indexOf(player.id)+1;
  return player.name+' · '+(rank>0?'第 '+rank+' 名':'名次未登记');
}
function roosterCombatFormMarkup(skill){
  return `<form class="player-combat-form combat-form" id="combat-skill-${escapeHTML(skill.id)}" data-skill="${escapeHTML(skill.id)}" data-effective-role="24" data-combat-subject="${escapeHTML(skill.playerId)}"><div class="combat-form-heading"><strong>五德 · 仁 · 首次击杀</strong><span>选手登记 · 裁判核对</span></div><label>被击杀选手<select name="combatTargetId" data-player-picker required>${'<option value="">选择实际被击杀者</option>'+room.players.filter(player=>player.name&&player.id!==skill.playerId).map(player=>`<option value="${escapeHTML(player.id)}">${escapeHTML(roosterPlayerLabel(player))}</option>`).join('')}</select></label><label>击杀回合<input name="gameRound" type="number" min="1" max="100" step="1" required placeholder="实际游戏回合"></label><p class="field-help">首次淘汰对手的回合结束后，仍存活的所有玩家各 +1 分（含自己）；同回合出局者不计，仍存活的技能主体自动计入。局后登记首次击杀及实际存活名单，再提交裁判确认。</p><details class="rooster-survivor-choices"><summary>同回合多人出局 · 指定存活名单</summary><label class="checkbox-label"><input name="specifyAlivePlayers" type="checkbox">使用下面的实际存活名单</label><fieldset class="judge-evidence"><legend>该回合结束后仍存活（含自己）</legend>${room.players.map(player=>`<label class="checkbox-label"><input type="checkbox" name="alivePlayerIds" value="${escapeHTML(player.id)}" checked>${escapeHTML(roosterPlayerLabel(player))}</label>`).join('')}</fieldset><p class="field-help">未指定时按最终名次与淘汰回合推算；同回合另有人出局，请去掉已出局者。裁判可在确认后更正。</p></details><button class="button outline" type="submit" data-submit>提交击杀记录</button></form>`;
}
function openRoosterSurvivors(eventId){
  if(!isJudge()||!['playing','postgame','settlement'].includes(room.phase))return;
  const event=(room.current.combatEvents||[]).find(item=>item.id===eventId);
  if(!event||event.lethal===false)return;
  const rank=room.current.rankings?.indexOf(event.victimId),known=Array.isArray(event.alivePlayerIds)?event.alivePlayerIds:room.players.filter(player=>player.id!==event.victimId&&(player.id===event.killerId||rank<0||room.current.rankings.indexOf(player.id)<rank)&&!(Number(knownEliminationRound(player.id))>0&&Number(knownEliminationRound(player.id))<=Number(event.gameRound))).map(player=>player.id);
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="rooster-survivors-form" data-event="${escapeHTML(event.id)}"><div class="dialog-heading"><div><p class="eyebrow muted">五德 / 仁</p><h2 id="skill-dialog-title">该回合结束后仍存活的玩家</h2></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></div><div class="dialog-body"><p class="field-help">第 ${event.gameRound} 回合，${escapeHTML(playerName(event.killerId))} 击杀 ${escapeHTML(playerName(event.victimId))}，核对该回合结束后的存活名单。同回合出局者不计入，包括击杀者本人。</p><fieldset class="judge-evidence"><legend>核对回合结束后的存活名单</legend>${room.players.filter(player=>player.id!==event.victimId).map(player=>`<label class="checkbox-label"><input type="checkbox" name="alivePlayerIds" value="${escapeHTML(player.id)}" ${known.includes(player.id)?'checked':''}>${escapeHTML(roosterPlayerLabel(player))}</label>`).join('')}</fieldset></div><div class="dialog-actions"><button class="button outline" type="button" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>保存存活名单</button></div></form>`;
  dialog.showModal();
}
function roosterBattleFormMarkup(skill,reports=[]){
  const prefix='skill-battle-form-'+escapeHTML(skill.id),submit=isJudge()?'确认代记':'提交裁判核对';
  const round=`<label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" required placeholder="实际回合"></label>`;
  const courage=`<form id="${prefix}-courage" class="skill-battle-form" data-skill="${escapeHTML(skill.id)}" data-effective-role="24" data-metric="courage"><strong class="rooster-report-title">勇 · 达标伤害</strong>${round}<label>实际对手<select name="opponentId" data-no-player-random required>${playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label><label>战斗开始 · 自己生命<input name="selfHealth" type="number" min="1" max="100" step="1" required></label><label>战斗开始 · 对手生命<input name="opponentHealth" type="number" min="1" max="100" step="1" required></label><label>本次造成伤害<input name="damage" type="number" min="10" max="100" step="1" required></label><p class="field-help skill-battle-count-help">双方生命不含护甲。对手生命须更高，本次造成至少 10 点伤害。可登记多个回合，每局最多 +1 分。</p><button class="button ${isJudge()?'gold':'outline'} small" type="submit" data-submit>${submit}</button></form>`;
  const armorCheck=(room.current.postgamePreparation?.armorChecks||[]).find(check=>check.skillRequestId===skill.id);
  const armorReport=reports.find(report=>report.metric==='armored_win');
  const required=['postgame','settlement'].includes(room.phase)&&room.current.rankings?.[0]===skill.playerId;
  const armed=!required?'<p class="empty-compact">武 · 夺冠后在局后登记有甲或无甲。</p>':armorReport?`<p class="empty-compact">${armorCheck?.stale?'完赛回合已调整，请先撤销旧护甲记录后重新登记。':armorReport.status==='pending'?'武 · 夺冠护甲状态等待裁判确认。':Number(armorReport.armor)>0?'武 · 已确认带甲夺冠。':'武 · 已确认无甲夺冠。'}</p>`:`<form id="${prefix}-armored_win" class="skill-battle-form" data-skill="${escapeHTML(skill.id)}" data-effective-role="24" data-metric="armored_win"><strong class="rooster-report-title">武 · 夺冠护甲确认</strong><label>完赛回合<input name="gameRound" type="number" min="1" max="100" step="1" required value="${escapeHTML(armorCheck?.gameRound??'')}" placeholder="最终游戏回合"></label><label>夺冠时是否带甲<select name="armorStatus" required><option value="">选择护甲状态</option><option value="yes">有护甲</option><option value="no">没有护甲</option></select></label><label data-rooster-armor-amount hidden>夺冠时剩余护甲<input name="armor" type="number" min="1" max="100" step="1" disabled></label><p class="field-help skill-battle-count-help">有甲额外 +1 分，无甲不加分；两种状态都须登记并经裁判确认。</p><button class="button ${isJudge()?'gold':'outline'} small" type="submit" data-submit>${submit}</button></form>`;
  return `<div class="rooster-report-forms"><p class="field-help">文 · 第一名 +2 分。信 · 第一名不扣，第 2–8 名分别 −2 至 −8 分；这两项按名次自动结算。仁 · 局后登记首次击杀和该回合结束后的存活名单，确认后结算。</p>${courage}${armed}</div>`;
}
function syncRoosterBattleForm(form,skill){
  const metric=form.dataset.metric,field=form.elements.namedItem('gameRound');
  const duplicate=(room.current.battleReports||[]).some(report=>report.skillRequestId===skill.id&&report.metric===metric&&(metric!=='courage'||Number(report.gameRound)===Number(field.value))&&['pending','approved'].includes(report.status));
  field.setCustomValidity(duplicate?metric==='courage'?'这一回合已登记，请先撤回后重填':'本项已登记，请先撤回后重填':metric==='armored_win'&&room.current.rankings?.[0]!==skill.playerId?'请先登记该选手为第一名':'');
  if(metric==='armored_win'){
    const choice=form.elements.namedItem('armorStatus'),armor=form.elements.namedItem('armor');
    if(choice&&armor){const hasArmor=choice.value==='yes';armor.disabled=!hasArmor;armor.required=hasArmor;if(choice.value==='no')armor.value='0';else if(hasArmor&&armor.value==='0')armor.value='';const amount=form.querySelector('[data-rooster-armor-amount]');if(amount)amount.hidden=!hasArmor;}
  }
  if(metric==='courage'){
    const own=form.elements.namedItem('selfHealth'),opponent=form.elements.namedItem('opponentHealth');
    opponent?.setCustomValidity(own?.value&&opponent.value&&Number(opponent.value)<=Number(own.value)?'对手战斗开始时的生命必须高于自己（不含护甲）':'');
  }
}
function roosterBattleDetailsMarkup(report,skill,{final=false}={}){
  const subjectId=report.subjectId||report.playerId||skill?.playerId,courage=report.metric==='courage';
  const detail=courage?`勇 · ${playerName(report.opponentId)} 生命 ${report.opponentHealth} > ${playerName(subjectId)} ${report.selfHealth}（均不含护甲），造成 ${report.damage} 点伤害`:Number(report.armor)>0?`武 · 夺冠时仍有 ${report.armor} 点护甲`:'武 · 夺冠时没有护甲';
  const firstGod=isGodSkill(skill||report)&&room.roundNumber===1&&Number(report.gameRound)<9;
  const results=final?(typeof currentResults==='function'?currentResults():room.current.results||[]):[];
  const traces=results.filter(result=>result.kind!=='god').flatMap(result=>(result.trace||[]).filter(trace=>trace.battleReportId===report.id).map(trace=>({playerId:result.playerId,...trace})));
  const effects=traces.length?traces.map(trace=>`${playerName(trace.playerId)} ${signed(trace.delta??0)} 分${trace.immune?' · 巨型免疫':''}${trace.reflected?' · 反弹后':''}`).join('；'):courage&&!final&&!firstGod?'达标 +1 分，每局限一次':`${playerName(subjectId)} ${signed(firstGod||final||!courage&&Number(report.armor)===0?0:1)} 分`;
  return `<div class="skill-battle-facts"><span>第 ${escapeHTML(report.gameRound)} 回合</span><strong>${escapeHTML(detail)}</strong></div><p class="skill-battle-effect">${escapeHTML((final?'结算积分':'规则积分')+'：'+effects+(firstGod?' · 首局第 9 回合前不生效':!final?' · 最终积分见结算'+(courage?'，勇每局最多 +1 分':''):''))}</p>`;
}
function skillBattleDetailsMarkup(report,skill,{final=false}={}){
  const roleId=Number(skill?.payload?.copiedRoleId||skill?.roleId||report.roleId),subjectId=report.subjectId||report.playerId||skill?.playerId;
  const round=Number(report.gameRound),boundary=Number(skill?.payload?.gameRound),day=round<boundary,twilight=round===boundary;
  let detail='',selfDelta=0,opponentDelta=0;
  if(roleId===24)return roosterBattleDetailsMarkup(report,skill,{final});
  if(roleId===27){
    detail='战斗开始时可被击杀，战斗结束后仍存活';selfDelta=report.killable&&report.survived?1:0;
  }else if(roleId===22){
    const both=Number(report.selfCount)>=2&&Number(report.opponentCount)>=2;
    selfDelta=both?1:Number(report.selfCount)<2?-1:0;opponentDelta=both?1:Number(report.opponentCount)<2?-1:0;
    detail=`${peacockTribes(skill?.payload).join('、')||'声明种族'}合计 · ${playerName(subjectId)} ${report.selfCount} 个 / ${playerName(report.opponentId)} ${report.opponentCount} 个`;
  }else{
    const outcome=({win:'主体战胜对手',loss:'主体被对手战胜',tie:'平局'})[report.outcome]||'待登记结果';
    detail=`${twilight?'黄昏':day?'白昼':'黑夜'} · ${outcome}`;
    selfDelta=opponentDelta=twilight||report.outcome==='tie'?0:day&&report.outcome==='loss'?-.5:!day&&report.outcome==='win'?.5:0;
  }
  const firstGod=isGodSkill(skill||report)&&room.roundNumber===1&&round<9;
  if(firstGod)selfDelta=opponentDelta=0;
  const results=final?(typeof currentResults==='function'?currentResults():room.current.results||[]):[];
  const traces=results.filter(result=>result.kind!=='god').flatMap(result=>(result.trace||[]).filter(trace=>trace.battleReportId===report.id).map(trace=>({playerId:result.playerId,...trace})));
  const effects=traces.length?traces.map(trace=>`${playerName(trace.playerId)} ${signed(trace.delta??trace.score??0)} 分${trace.immune?' · 巨型免疫':''}${trace.reflected?' · 反弹后':''}`).join('；'):`${playerName(subjectId)} ${signed(selfDelta)} 分${roleId===27?'':`；${playerName(report.opponentId)} ${signed(opponentDelta)} 分`}`;
  const label=final&&traces.length?'结算积分':'规则积分';
  const hint=firstGod?' · 首局第 9 回合前不生效':!final?' · 最终积分含免疫与反弹，见结算':'';
  return `<div class="skill-battle-facts"><span>第 ${escapeHTML(round)} 回合 · 对手 ${escapeHTML(playerName(report.opponentId))}</span><strong>${escapeHTML(detail)}</strong></div><p class="skill-battle-effect">${escapeHTML(label+'：'+effects+hint)}</p>`;
}
function skillBattleFormMarkup(skill){
  const roleId=Number(skill.payload?.copiedRoleId||skill.roleId),reports=(room.current.battleReports||[]).filter(report=>report.skillRequestId===skill.id&&['pending','approved'].includes(report.status));
  if(roleId===24)return roosterBattleFormMarkup(skill,reports);
  if(roleId===27)return `<form id="skill-battle-form-${escapeHTML(skill.id)}" class="skill-battle-form" data-skill="${escapeHTML(skill.id)}" data-effective-role="27"><label>游戏回合<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际回合" required></label><label>实际对手<select name="opponentId" data-no-player-random required>${playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label><label class="checkbox-label"><input name="killable" type="checkbox" required>战斗开始时无寒冰屏障，且处于可被击杀状态</label><label class="checkbox-label"><input name="survived" type="checkbox" required>这场战斗结束后仍然存活</label><p class="field-help">两项事实均成立才计 +1 分；每回合最多登记一次，由裁判核对。</p><button class="button ${isJudge()?'gold':'outline'} small" type="submit" data-submit>${isJudge()?'确认苟活记录':'提交裁判核对'}</button></form>`;
  const rounds=skill.payload?.gameRounds||[],available=rounds.filter(round=>!reports.some(report=>Number(report.gameRound)===Number(round)));
  if(roleId===22&&!available.length)return '<p class="empty-compact">三个指定回合均已登记；待核对记录可撤回后重填。</p>';
  return `<form id="skill-battle-form-${escapeHTML(skill.id)}" class="skill-battle-form" data-skill="${escapeHTML(skill.id)}" data-effective-role="${roleId}"><label>游戏回合${roleId===22?`<select name="gameRound" required>${rounds.map(round=>`<option value="${escapeHTML(round)}" ${available.includes(round)?'':'disabled'} ${round===available[0]?'selected':''}>第 ${escapeHTML(round)} 回合${available.includes(round)?'':' · 已登记'}</option>`).join('')}</select>`:`<input name="gameRound" type="number" min="1" max="100" step="1" placeholder="实际回合" required>`}</label><label>实际对手<select name="opponentId" data-player-picker required>${playerOptions('',[skill.playerId],'选择实际对手',false)}</select></label>${roleId===22?`<label>主体 · ${escapeHTML(peacockTribes(skill.payload).join('、'))}合计数<input name="selfCount" type="number" min="0" max="100" step="1" placeholder="主体数量" required></label><label>对手 · ${escapeHTML(peacockTribes(skill.payload).join('、'))}合计数<input name="opponentCount" type="number" min="0" max="100" step="1" placeholder="对手数量" required></label>`:`<label>主体的战斗结果<select name="outcome" required><option value="win">主体战胜对手</option><option value="loss">主体被对手战胜</option><option value="tie">双方平局</option></select></label><p class="skill-battle-phase" data-battle-phase>第 ${escapeHTML(skill.payload.gameRound)} 回合为黄昏，不登记；之前白昼，之后黑夜。</p>`}${roleId===22?'<p class="field-help skill-battle-count-help">登记所选种族随从的合计数；双种族随从只计一次。</p>':''}<button class="button ${isJudge()?'gold':'outline'} small" type="submit" data-submit>${isJudge()?'确认代记战斗':'提交裁判核对'}</button></form>`;
}
function skillBattleLedgerMarkup(){
  if(!['playing','postgame','settlement'].includes(room.phase))return '';
  const mine=myPlayer()?.id,judge=isJudge();
  const skills=(room.current.skills||[]).filter(skill=>skill.visibility!=='status'&&skill.status==='approved'&&skill.playerId&&(skill.kind||skill.payload?.mode)!=='copy'&&skill.effectStatus!=='ineffective'&&skill.executionStatus!=='missed_window'&&(room.phase==='settlement'?[24,27]:[22,23,24,27]).includes(Number(skill.payload?.copiedRoleId||skill.roleId))&&(judge||!isGodSkill(skill)&&skill.playerId===mine));
  if(!skills.length)return '';
  return `<section class="skill-battle-ledger"><div class="panel-heading"><div><p class="eyebrow muted">ABILITY / BATTLE RECORDS</p><h3>技能战斗登记台</h3></div><span class="tag">真实记录 · 裁判核对</span></div><p class="field-help">选手提交后由裁判核对，辅助裁判可以直接代记。熊可登记为真实对手，结算时免疫技能积分。</p>${skills.map(skill=>{
    const roleId=Number(skill.payload?.copiedRoleId||skill.roleId),reports=(room.current.battleReports||[]).filter(report=>report.visibility!=='status'&&report.skillRequestId===skill.id);
    const title=skillActorName(skill)+' · '+(roleById(roleId)?.skill||'技能');
    return `<div class="skill-battle-group" data-battle-skill="${escapeHTML(skill.id)}"><div class="skill-battle-heading"><strong>${escapeHTML(title)}</strong><span>${roleId===24?'文、信自动结算 · 勇、武登记':roleId===27?'可被击杀却存活 · 每回合 +1':roleId===22?escapeHTML(skill.payload.gameRounds.map(round=>'R'+round).join(' / ')+' · '+peacockTribes(skill.payload).join('、')):escapeHTML('R'+skill.payload.gameRound+' 黄昏')}</span></div>${skillBattleFormMarkup(skill)}<div class="skill-battle-reports">${reports.map(report=>{
      const editable=['pending','approved'].includes(report.status),canRemove=judge&&editable||!judge&&report.status==='pending',retry=['rejected','withdrawn','revoked'].includes(report.status);
      return `<article id="skill-battle-report-${escapeHTML(report.id)}" class="skill-battle-report ${report.status==='approved'?'is-complete':report.status==='pending'?'is-waiting':'is-inactive'}"><div class="skill-review-heading"><strong>战斗事实</strong><span class="skill-state ${escapeHTML(report.status)}">${({pending:'待裁判核对',approved:'已确认',rejected:'已退回',withdrawn:'已撤回',revoked:'已撤销'})[report.status]||escapeHTML(report.status)}</span></div>${skillBattleDetailsMarkup(report,skill)}${report.judgeNote?`<p class="skill-review-meta">${escapeHTML(report.judgeNote)}</p>`:''}<div class="skill-review-actions">${judge&&report.status==='pending'?`<button class="button outline small" type="button" data-action="reject-skill-battle" data-report="${escapeHTML(report.id)}">退回重填</button><button class="button gold small" type="button" data-action="approve-skill-battle" data-report="${escapeHTML(report.id)}">快速确认</button>`:''}${canRemove?`<button class="button subtle small" type="button" data-action="remove-skill-battle" data-report="${escapeHTML(report.id)}">${report.status==='approved'?'撤销记录':'撤回登记'}</button>`:''}${retry?`<button class="button outline small" type="button" data-action="refill-skill-battle" data-report="${escapeHTML(report.id)}">重填这次战斗</button>`:''}</div></article>`;
    }).join('')||'<p class="empty-compact">尚无战斗登记。</p>'}</div></div>`;
  }).join('')}</section>`;
}
function syncSkillBattleForm(form){
  if(!form)return;const field=form.elements.namedItem('gameRound'),skill=(room.current.skills||[]).find(item=>item.id===form.dataset.skill);
  if(!field||!skill)return;
  if(Number(skill.payload?.copiedRoleId||skill.roleId)===24){syncRoosterBattleForm(form,skill);return;}
  const round=Number(field.value),occupied=(room.current.battleReports||[]).some(report=>report.skillRequestId===skill.id&&['pending','approved'].includes(report.status)&&Number(report.gameRound)===round);
  const owl=Number(skill.payload?.copiedRoleId||skill.roleId)===23,boundary=Number(skill.payload.gameRound),twilight=owl&&field.value!==''&&round===boundary;
  field.setCustomValidity(twilight?'分界回合为黄昏，不触发技能，无需登记':occupied?'这一回合已有待核对或已确认记录，请先撤回':'' );
  const phase=form.querySelector('[data-battle-phase]');if(phase)phase.textContent=field.value!==''?twilight?'黄昏 · 不触发，无需登记':round<boundary?'白昼 · 主体被对手战胜时，双方各 −0.5 分':'黑夜 · 主体战胜对手时，双方各 +0.5 分':`第 ${boundary} 回合为黄昏，不登记；之前白昼，之后黑夜。`;
}
async function submitSkillBattle(form,data){
  syncSkillBattleForm(form);if(!form.reportValidity())return;
  const roleId=Number(form.dataset.effectiveRole),payload={skillRequestId:form.dataset.skill,opponentId:data.get('opponentId'),gameRound:Number(data.get('gameRound'))};
  if(roleId===24){payload.metric=form.dataset.metric;delete payload.opponentId;if(payload.metric==='courage'){payload.opponentId=data.get('opponentId');for(const name of ['selfHealth','opponentHealth','damage'])payload[name]=Number(data.get(name));}else payload.armor=data.get('armorStatus')==='no'?0:Number(data.get('armor'));}
  else if(roleId===27){payload.killable=form.elements.killable.checked;payload.survived=form.elements.survived.checked;payload.hasIceBlock=false;}
  else if(roleId===22){payload.selfCount=Number(data.get('selfCount'));payload.opponentCount=Number(data.get('opponentCount'));}else payload.outcome=data.get('outcome');
  if(await act('record_skill_battle',payload,isJudge()?'技能战斗已确认，将参与结算':'战斗事实已提交，等待裁判核对'))clearFormDraft(form);
}
async function resolveSkillBattleReport(reportId,approved){
  await act('resolve_skill_battle',{reportId,approved,note:approved?'已核对实际对阵、回合与战斗事实':'请核对实际对阵、回合与战斗事实后重新登记'},approved?'技能战斗已确认，将参与结算':'技能战斗已退回，可重新填写');
}
function refillSkillBattleReport(reportId){
  const report=(room.current.battleReports||[]).find(item=>item.id===reportId),form=report&&document.getElementById('skill-battle-form-'+report.skillRequestId+(Number(report.roleId)===24?'-'+report.metric:''));
  if(!form){toast('此回合已有有效记录，请先撤回后重填',true);return;}
  for(const name of ['gameRound','opponentId','selfCount','opponentCount','outcome','selfHealth','opponentHealth','damage','armor']){const field=form.elements.namedItem(name);if(field&&report[name]!=null)field.value=String(report[name]);}
  const armorStatus=form.elements.namedItem('armorStatus');if(armorStatus)armorStatus.value=Number(report.armor)>0?'yes':'no';
  syncSkillBattleForm(form);rememberFormDraft({target:form.elements.namedItem('gameRound')});form.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});form.elements.namedItem('gameRound').focus({preventScroll:true});
}
function armorRegistrationStatusMarkup(){
  if(isJudge()||!myPlayer())return '';
  const reports=(room.current.damageReports||[]).filter(report=>report.visibility==='status');
  if(!reports.length)return '';
  const status=report=>report.status==='approved'?'已确认':report.status==='rejected'?'已退回':'待裁判确认';
  return `<section class="armor-status-feed" aria-live="polite"><div class="panel-heading"><div><p class="eyebrow muted">LIVE REGISTRATION</p><h3>追加登记状态</h3></div><span class="tag">${reports.length} 条</span></div>${reports.map(report=>`<article class="notice-card armor-status-card"><strong>反甲登记</strong><span class="skill-state ${escapeHTML(report.status||'pending')}">${status(report)}</span></article>`).join('')}</section>`;
}
function skunkRoundKey(requestId){return `${room.id}:${room.roundNumber}:${requestId}`;}
function skunkDamageMarkup(){
  const mine=myPlayer()?.id;
  const skills=(room.current.skills||[]).filter(s=>s.status==='approved'&&s.playerId&&s.effectStatus!=='ineffective'&&s.executionStatus!=='missed_window'&&s.kind!=='copy'&&s.payload?.mode!=='copy'&&isArmorRequest(s)&&(isJudge()||!isGodSkill(s)&&s.playerId===mine));
  return skills.map(skill=>{
    const playerId=skill.playerId,key=skunkRoundKey(skill.id),count=skunkRoundCounts.get(key)||1;
    const reports=mergedArmorReports((room.current.damageReports||[]).filter(report=>{const requestId=armorReportSkillId(report);return requestId?requestId===skill.id:report.playerId===playerId&&report.actorType!=='god'&&!isGodSkill(skill);}).filter(report=>report.visibility!=='status'&&Array.isArray(report.entries)));
    const title=isGodSkill(skill)?'上帝 · 共生反甲':escapeHTML(playerName(playerId))+' · 反甲';
    const enabled=['playing','postgame'].includes(room.phase);
    return `<section class="skunk-ledger"><div class="panel-heading"><div><p class="eyebrow muted">HEDGEHOG / SINGLE HIT</p><h3>${title} · 作用人登记</h3></div><span class="tag">单回合 ≥10</span></div><p class="field-help">选择单回合对${isGodSkill(skill)?'共生者':'你'}造成至少 10 点伤害的选手。回合、血量选填；每项反甲对同一人最多扣 1 分。</p>${isGodSkill(skill)&&room.roundNumber===1?'<p class="field-help">只登记第 9 回合起的有效触发；第 1–8 回合不生效。</p>':''}${enabled?`<form class="skunk-damage-form" id="skunk-damage-${skill.id}" data-player="${playerId}" data-skill="${skill.id}"><label class="checkbox-label"><input type="checkbox" name="noTrigger" data-skunk-no-trigger>本局未触发（无效技能）</label><div class="damage-rounds" data-skunk-slots>${Array.from({length:count},(_,i)=>{const n=i+1;return `<div class="damage-round skunk-trigger-row" data-skunk-slot="${n}"><strong>作用人 ${n}</strong><select name="source${n}" data-skunk-source aria-label="作用人 ${n}" required>${playerOptions('',[playerId],'选择作用人',false)}</select><div class="damage-round-details"><input name="round${n}" type="number" min="1" max="100" placeholder="回合 · 选填" aria-label="作用人 ${n} 回合（选填）"><input name="damage${n}" type="number" min="10" max="1000" placeholder="血量 · 选填" aria-label="作用人 ${n} 血量（选填）"></div></div>`;}).join('')}</div><div class="damage-controls"><button type="button" class="button outline small" data-action="skunk-remove-round" data-skill="${skill.id}" ${count<=1?'disabled':''}>减少作用人</button><span>${count} 个槽位</span><button type="button" class="button outline small" data-action="skunk-add-round" data-skill="${skill.id}" ${count>=7?'disabled':''}>增加作用人</button><button class="button gold small" type="submit" data-submit>${isJudge()?'确认登记':'提交裁判核对'}</button></div></form>`:''}${reports.length?`<div class="damage-report-list">${reports.map(report=>`<article class="notice-card"><div class="panel-heading"><strong>${report.noTrigger?'本局未触发':'反甲作用人'}</strong><span class="skill-state ${report.status}">${report.status==='approved'?'已确认':report.status==='pending'?'待裁判确认':'已退回'}</span></div><p>${report.noTrigger?'本次没有满足条件的作用人，不扣分。':report.entries.map(entry=>entry.outcome==='win'?'胜利 · 不触发':entry.outcome==='tie'?'平局 · 不触发':escapeHTML(playerName(entry.killerId))+(entry.gameRound!=null?' · 第 '+entry.gameRound+' 回合':'')+(entry.damage!=null?' · '+entry.damage+' 点伤害':'')+(entry.damage!=null&&entry.damage<10?' · 未达标':'')).join('；')}</p>${report.judgeNote?`<small>${escapeHTML(report.judgeNote)}</small>`:''}${isJudge()&&report.status==='pending'?`<div class="notice-actions"><button class="button outline small" data-action="reject-skunk-report" data-report="${report.id}">退回登记</button><button class="button gold small" data-action="approve-skunk-report" data-report="${report.id}">快速确认</button></div>`:''}</article>`).join('')}</div>`:''}</section>`;
  }).join('');
}
function syncSkunkForm(form){
  if(!form)return;const noTrigger=!!form.elements.noTrigger?.checked;
  form.querySelector('[data-skunk-slots]').hidden=noTrigger;
  form.querySelectorAll('[data-skunk-slot] input,[data-skunk-slot] select').forEach(field=>{field.disabled=noTrigger;field.required=!noTrigger&&field.matches('[data-skunk-source]');});
  const chosen=[...form.querySelectorAll('[data-skunk-source]')].map(field=>field.value).filter(Boolean);
  form.querySelectorAll('[data-skunk-source]').forEach(field=>{[...field.options].forEach(option=>{option.disabled=!!option.value&&option.value!==field.value&&chosen.includes(option.value);});});
  enhancePlayerPickers(form);
}
function focusGodBorrowing(){
  if(!isJudge())return false;
  const form=document.getElementById('god-role-form'),field=form?.querySelector('select[name="roleId"]');
  if(!field||field.disabled)return false;
  form.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
  field.focus({preventScroll:true});
  return true;
}
function openSkillDialog(requestId,god=false){
  if(god&&!requestId&&!room?.current.god?.borrowedRoleId&&focusGodBorrowing())return;
  legacyOpenSkillDialog(requestId,god);
  syncWolfTargets(document.getElementById('skill-dialog').querySelector('form'));
  const birdForm=document.getElementById('skill-dialog').querySelector('form');if(Number(birdForm?.dataset?.effectiveRole)===22)syncPeacockRounds(birdForm);
  enhancePlayerPickers(document.getElementById('skill-dialog'));
  if(room?.demo?.mode==='player')demoGuide?.playerSkillOpened(birdForm);
  if(requestId&&room.workflowVersion===2&&room.phase==='pregame'){const form=document.getElementById('review-skill-form');if(form){form.querySelector('input[name="executionConfirmed"]').closest('label').innerHTML='<input name="executionConfirmed" type="checkbox" required>已核对赛前声明、目标与执行安排';form.querySelector('button[type="submit"]').textContent='确认赛前声明';}}
  if(!requestId)return;
  const request=room.current.skills.find(r=>r.id===requestId);const dialog=document.getElementById('skill-dialog');
  if(request.runtimeEffect?.reflectionCount)dialog.querySelector('.skill-rule').insertAdjacentHTML('afterend',`${skillChoiceMarkup(request)}${request.conditionReviewRequired?'<p class="notice-card">实际作用人已变化，请重新核对该选手的上本金币条件。</p>':''}`);
  if(executionSkillRequest(request)){
    const form=document.getElementById('review-skill-form');
    form.querySelector('input[name="executionConfirmed"]')?.closest('label').remove();
    form.querySelector('button[type="submit"]').textContent='确认收到并通知';
  }
  dialog.querySelector('.dialog-body').insertAdjacentHTML('beforeend',`<div id="skill-evidence-state" data-request="${requestId}">${repliesMarkup(request)}</div>`);
  refreshEvidenceDialog();
}
function refreshEvidenceDialog(){
  const dialog=document.getElementById('skill-dialog');if(!dialog.open)return;
  // The guide owns the preview's lifecycle; it uses another player's view.
  if(room?.demo&&dialog.dataset.demoPreview)return;
  const form=dialog.querySelector('form');const requestId=form?.dataset.request;
  if(requestId&&!room?.current.skills.some(r=>r.id===requestId)){dialog.close();toast('本项技能已结束，请查看当前局');return;}
  if(requestId&&room.current.skills.find(r=>r.id===requestId)?.status==='rejected'){dialog.close();toast('本项声明已撤回或退回，请查看当前准备状态');return;}
  if(form?.id==='viper-target-form'&&room.current.skills.find(r=>r.id===requestId)?.executionStatus==='confirmed'){dialog.close();return;}
  if(form?.id==='skill-form'&&(form.dataset.actorType==='god'?!godSkillAllowed(Number(form.dataset.effectiveRole)):room?.workflowVersion===2&&!skillStages(Number(form.dataset.effectiveRole)).includes(skillPhase()))){dialog.close();toast('比赛已进入下一阶段，请查看当前技能时机');return;}
  const panel=document.getElementById('skill-evidence-state');if(!panel)return;
  const request=room?.current.skills.find(r=>r.id===panel.dataset.request);if(!request||request.visibility==='status'){document.getElementById('skill-dialog').close();toast('本项技能已结束，请查看当前局');return;}
  panel.innerHTML=repliesMarkup(request);
  const confirm=document.querySelector('#review-skill-form button[type="submit"]');if(confirm)confirm.disabled=!!request.evidenceRequired&&evidenceMissing(request).length>0;
  const review=document.getElementById('review-skill-form');if(review&&request.status!=='pending'){document.getElementById('skill-dialog').close();return;}
  const group=dialog.querySelector('.evidence-for-fields');if(group){const ids=skillEvidencePlayers(request);if(group.dataset.recipients!==ids.join(',')){const checked=new Set([...group.querySelectorAll('input:checked')].map(input=>input.value));group.dataset.recipients=ids.join(',');group.innerHTML=judgeEvidenceMarkup(ids,checked);}}
  enhancePlayerPickers(dialog);
}
function openReplyDialog(requestId){
  const request=room.current.skills.find(r=>r.id===requestId),mine=myPlayer()?.id;
  const allowed=request&&(isJudge()||request.visibility==='collaboration'||request.visibility==='full'&&!isGodSkill(request)&&request.playerId===mine);
  if(!allowed){toast('本项技能详情仅本人、裁判和指定截图协作者可见',true);return;}
  const dialog=document.getElementById('skill-dialog'),collaborating=request.visibility==='collaboration';
  const recipients=skillEvidencePlayers(request);
  const judgeEvidence=isJudge()?`<fieldset class="evidence-for-fields">${judgeEvidenceMarkup(recipients,new Set(recipients))}</fieldset>`:'';
  dialog.innerHTML=`<form id="skill-reply-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">SKILL REPLY</p><h2 id="skill-dialog-title">回复与截图</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭回复窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${escapeHTML(collaborating?request.collaborationPrompt||'请向裁判提交所需截图':skillActorName(request)+' · '+requestSummary(request))}</p><div id="skill-evidence-state" data-request="${requestId}">${repliesMarkup(request)}</div><div class="reply-form"><label>回复说明<textarea name="note" maxlength="1000" placeholder="请描述截图中的阵容或执行结果"></textarea></label><label>上传截图<input type="file" name="screenshots" accept="image/png,image/jpeg,image/webp" multiple></label>${judgeEvidence}<p class="field-help">最多 4 张，每张不超过 6 MB。回复只向本人、裁判及必要协作者展示。</p><div id="reply-preview" class="reply-attachments"></div><p id="reply-error" class="form-error" role="alert"></p></div></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">稍后回复</button><button class="button gold" data-submit type="submit">发送回复与截图</button></div></form>`;
  if(request.collaboration){
    dialog.querySelector('#skill-dialog-title').textContent=isJudge()?'上传观战截图':'提交协作截图';
    dialog.querySelector('textarea[name="note"]')?.closest('label').remove();
    dialog.querySelector('input[name="screenshots"]').required=true;
    dialog.querySelector('button[type="submit"]').textContent='提交截图';
  }
  enhancePlayerPickers(dialog);dialog.showModal();
}
function openSkillNotificationDialog(requestId){
  const request=room.current.skills.find(item=>item.id===requestId);if(!request||!canNotifySkill(request))return;
  const effective=Number(request.payload?.copiedRoleId||request.roleId);
  const globalNotice=[8,9,15].includes(effective)&&!request.payload?.targetId;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="skill-notification-form" data-request="${requestId}" data-receipt="${executionSkillRequest(request)}"><div class="dialog-heading"><div><p class="eyebrow muted">PLAYER COOPERATION</p><h2 id="skill-dialog-title">通知选手完成要求</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭通知窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${escapeHTML(skillActorName(request))} · ${escapeHTML(roleById(effective)?.brief||'')}</p>${skillChoiceMarkup(request)}<label class="checkbox-label"><input name="requireEvidence" type="checkbox">需要选手截图或裁判观战截图</label><p class="field-help">${globalNotice?'通知后可在协作台查看等待确认和已确认的选手。相关选手全部确认收到后自动完成；若要求截图，则另行核验。':'通知仅发给相关选手；发起者会立即收到“裁判已收到”的反馈。目标确认收到后，进入对局再由裁判确认实际执行。'}</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" type="submit" data-submit>确认收到并通知</button></div></form>`;
  enhancePlayerPickers(dialog);dialog.showModal();
}
function openSkillNotificationConfirmationDialog(requestId){
  const request=room?.current.skills.find(item=>item.id===requestId),collaboration=request?.collaboration;
  if(!(isJudge()||request&&!isGodSkill(request)&&request.playerId===myPlayer()?.id)||!['pregame','playing','postgame','settlement'].includes(room?.phase)||!['pending','approved'].includes(request?.status)||!collaboration?.playerIds?.length||collaboration.completedAt||collaboration.judgeNotificationConfirmation)return;
  const missing=collaboration.playerIds.filter(id=>!collaboration.acknowledgedPlayerIds?.includes(id));
  if(!missing.length)return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="skill-notification-confirmation-form" data-request="${escapeHTML(requestId)}" data-room="${escapeHTML(room.id)}" data-round="${room.roundNumber}" data-notified="${escapeHTML(collaboration.notifiedAt||'')}" data-evidence-revision="${request.evidenceRevision??0}"><div class="dialog-heading"><div><p class="eyebrow muted">SKILL / NOTIFICATION</p><h2 id="skill-dialog-title">确认全部选手已知晓</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭确认窗口">×</button></div><div class="dialog-body"><p class="skill-rule">${escapeHTML(skillActorName(request))} · ${escapeHTML(roleById(request.notificationRoleId||request.payload?.copiedRoleId||request.roleId)?.skill||'技能通知')}</p><p class="panel-description">尚未点击收到：${escapeHTML(missing.map(playerName).join('、'))}。</p><p class="field-help">请先向所有相关选手说明技能要求。确认后可继续比赛；需要核验截图或实际执行的技能，仍须完成相应核对。</p><label class="checkbox-label"><input type="checkbox" name="allPlayersInformed" required>我已确认所有相关选手均已知晓本次技能要求</label></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button type="submit" class="button gold" data-submit>确认全部已知晓</button></div></form>`;
  dialog.showModal();
}
async function submitSkillNotificationConfirmation(form,data){
  const request=room?.current.skills.find(item=>item.id===form.dataset.request);
  if(!(isJudge()||request&&!isGodSkill(request)&&request.playerId===myPlayer()?.id)||data.get('allPlayersInformed')!=='on')return;
  if(room?.id!==form.dataset.room||room?.roundNumber!==Number(form.dataset.round)||!request||request.status==='rejected'||(request.collaboration?.notifiedAt||'')!==form.dataset.notified||(request.evidenceRevision??0)!==Number(form.dataset.evidenceRevision)){
    toast('技能通知已变更，请重新查看后确认',true);return;
  }
  if(await act('confirm_skill_notification',{requestId:request.id,allPlayersInformed:true},'已确认所有相关选手知晓'))document.getElementById('skill-dialog').close();
}
async function receiveSkillRequest(requestId,payload){
  const request=room.current.skills.find(item=>item.id===requestId);if(!isJudge()||request?.status!=='pending')return;
  const effective=Number(request.payload?.copiedRoleId||request.roleId),legacyRabbit=effective===9&&!!(payload?.targetId??request.payload?.targetId);
  if(legacyRabbit&&typeof payload?.canUpgrade!=='boolean'&&typeof request.payload?.canUpgrade!=='boolean'){openSkillDialog(requestId);return;}
  const result=await act('acknowledge_skill',{requestId,...(payload?{payload}:{})});
  if(result){document.getElementById('skill-dialog').close();const updated=room.current.skills.find(item=>item.id===requestId);toast(updated?.collaboration?.playerIds?.length?'已确认收到，已自动通知相关选手':'已确认收到，选手会即时看到反馈');}
  return result;
}
async function confirmSkillRequest(requestId,payload,note=''){
  let request=room.current.skills.find(item=>item.id===requestId);if(!isJudge()||request?.status!=='pending')return;
  if(executionSkillRequest(request))return receiveSkillRequest(requestId,payload);
  const effective=Number(request.payload?.copiedRoleId||request.roleId),rank=room.current.rankings.indexOf(request.playerId)+1,copy=(request.kind??request.payload?.mode)==='copy';
  // Approving the copy itself must not be treated as approving the copied
  // ability. A copied rabbit gets its own later global declaration; only
  // saved single-target declarations still need a gold-condition review.
  if(!copy&&(effective===9&&(payload?.targetId??request.payload?.targetId)&&typeof payload?.canUpgrade!=='boolean'&&typeof request.payload?.canUpgrade!=='boolean'||!payload&&effective===2&&!request.payload?.rank&&rank<4)){openSkillDialog(requestId);return;}
  if(canNotifySkill(request)){
    if(payload){const revised={...payload};delete revised.canUpgrade;if(!await act('revise_skill',{requestId,payload:revised}))return;request=room.current.skills.find(item=>item.id===requestId);}
    if(!await act('notify_skill',{requestId,requireEvidence:false}))return;
  }
  const result=await act('resolve_skill',{requestId,approved:true,note,...(payload?{payload}:{})});
  if(result){document.getElementById('skill-dialog').close();toast(collaborationMissing(room.current.skills.find(item=>item.id===requestId)||{}).length?'已确认发动，等待相关选手完成要求':'技能发动完成');}
  return result;
}
function openViperTargetDialog(requestId){
  const request=room.current.skills.find(r=>r.id===requestId);if(!request)return;
  const hits=request.payload.hits||[request.payload];const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="viper-target-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">VIPER / TARGET CONFIRMATION</p><h2 id="skill-dialog-title">确认毒液对应玩家</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭目标确认窗口">×</button></div><div class="dialog-body"><p class="panel-description">按指定回合当时的名次确认，赛前已经确认的数字保持不变。候选名单包含全部在场选手：巨型免疫的选手也可以如实补录，命中时本次毒液不产生分数变化。</p>${hits.map((hit,i)=>`<label class="field-label" for="viper-hit-${i}">第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名</label><select id="viper-hit-${i}" name="target${i}" required>${skillTargetPlayerOptions(13,hit,hit.targetId||'',[],'选择当时对应的玩家')}</select>`).join('')}<label class="checkbox-label"><input name="checked" type="checkbox" required>已核对该回合的实际排名</label></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">确认玩家，完成毒液记录</button></div></form>`;
  enhancePlayerPickers(dialog);dialog.showModal();
}
function openPandaAdjudicationDialog(requestId){
  const request=room.current.skills.find(r=>r.id===requestId);if(!request||!isJudge())return;
  const payload=request.payload||{};const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="panda-adjudication-form" data-request="${requestId}"><div class="dialog-heading"><div><p class="eyebrow muted">PANDA / REFEREE RULING</p><h2 id="skill-dialog-title">补充团宠裁定</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭团宠裁定窗口">×</button></div><div class="dialog-body"><p class="panel-description">按实际淘汰时点核对。常规积分自动计算，仅在同时淘汰或需要明确裁定时补充。</p><fieldset class="judge-evidence"><legend>与 ${escapeHTML(playerName(request.playerId))} 同时淘汰的其他选手</legend>${room.players.filter(p=>p.id!==request.playerId).map(p=>`<label class="checkbox-label"><input type="checkbox" name="simultaneousPlayerIds" value="${p.id}" ${payload.simultaneousPlayerIds?.includes(p.id)?'checked':''}>${escapeHTML(p.name)}</label>`).join('')}</fieldset><p class="field-help">勾选的选手不推定淘汰先后，可在下方明确本次团宠加减分。</p><p class="field-help">团宠发动者自身仅在吃鸡时额外 +1 分，无需时点修正。</p><div class="panda-rulings">${room.players.filter(p=>p.id!==request.playerId).map(p=>{const override=payload.overrides?.find(item=>item.playerId===p.id);return `<label>${escapeHTML(p.name)}<select name="delta-${p.id}"><option value="" ${!override?'selected':''}>自动计算</option>${[-1,0,1].map(delta=>`<option value="${delta}" ${override?.delta===delta?'selected':''}>${signed(delta)} 分</option>`).join('')}</select></label>`;}).join('')}</div><label class="field-label" for="panda-note">裁定说明</label><textarea id="panda-note" name="note" maxlength="300" placeholder="例如：两名选手与熊猫同时出局，本次团宠计 0 分"></textarea><label class="checkbox-label"><input type="checkbox" required>已核对实际淘汰时点与计分归属</label></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">取消</button><button class="button gold" data-submit type="submit">保存团宠裁定</button></div></form>`;
  enhancePlayerPickers(dialog);dialog.showModal();
}
function notifyWorkflowEvents(before,next){
  if(next?.demo?.mode==='player'&&next.roundNumber>=2)return;
  if(!before||before.id!==next.id||before.roundNumber!==next.roundNumber)return;
  const mine=myPlayer()?.id, previous=new Map((before.current.skills||[]).map(r=>[r.id,r]));
  const priorReports=new Map((before.current.combatReports||[]).map(report=>[report.id,report]));
  for(const report of next.current.combatReports||[]){
    const old=priorReports.get(report.id);
    if(!old&&report.status==='pending'&&isJudge())toast(`${report.submittedBy?.name||'选手'} 提交了击杀登记`);
    if(old&&old.status!==report.status&&!isJudge())toast(report.status==='approved'?'你的击杀登记已确认，将参与结算':report.status==='rejected'?report.judgeNote||'击杀登记已退回，请核对后重填':report.status==='revoked'?'该击杀记录已由裁判撤回':'击杀登记已撤回',report.status==='rejected');
  }
  for(const request of next.current.skills||[]){
    const old=previous.get(request.id)||{};
    const owner=request.visibility==='full'&&!isGodSkill(request)&&request.playerId===mine;
    if(request.acknowledgedAt&&!old.acknowledgedAt&&owner)toast('裁判已收到你的技能申请，正在安排执行');
    if(request.visibility==='collaboration'&&(old.visibility!=='collaboration'||request.collaboration?.notifiedAt!==old.collaboration?.notifiedAt))toast(request.collaboration?.requireEvidence?'裁判通知你完成要求并提交截图':'裁判通知你配合技能，请在协作台确认');
    if(request.collaboration?.completedAt&&!old.collaboration?.completedAt&&(owner||isJudge()))toast('相关选手已完成本项技能要求');
    if((request.replies?.length||0)>(old.replies?.length||0)&&(isJudge()||request.visibility==='full'&&!isGodSkill(request)&&request.playerId===mine)){
      const reply=request.replies.at(-1);
      if(reply.playerId!==mine||isJudge()&&reply.role!=='judge')toast(`${reply.name} 回复了技能申请${reply.attachments?.length?'，已上传截图':''}`);
    }
    if(request.executionStatus==='confirmed'&&old.executionStatus==='awaiting_target'&&request.visibility==='full'&&!isGodSkill(request)&&request.playerId===mine)toast('裁判已确认毒液本回合对应玩家');
  }
}
async function uploadSkillScreenshot(requestId,file){
  const type=screenshotType(file);
  if(!['image/png','image/jpeg','image/webp'].includes(type)||file.size>6*1024*1024)throw new Error('截图须为 PNG / JPG / WebP，单张不超过 6 MB');
  const response=await fetch(demoClient.route(`/api/rooms/${encodeURIComponent(room.id)}/attachments`),{method:'POST',headers:{Authorization:`Bearer ${session.token}`,'Content-Type':type,'X-File-Name':encodeURIComponent(file.name),'X-Skill-Request':requestId},body:file});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'截图上传失败');return result.attachment;
}
function screenshotType(file){return file.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'})[file.name.split('.').at(-1).toLowerCase()];}
function clearReplyPreviews(){replyPreviewUrls.forEach(url=>URL.revokeObjectURL(url));replyPreviewUrls=[];}
function judgeEvidenceMarkup(ids,checked=new Set()){return `<legend>观战截图对应选手</legend>${ids.map(id=>`<label class="checkbox-label"><input type="checkbox" name="evidenceForIds" value="${id}" ${checked.has(id)?'checked':''}>${escapeHTML(playerName(id))}</label>`).join('')}<p class="field-help">上传观战截图时勾选对应选手，代传证据也可满足裁判确认要求。</p>`;}
function formDraftKey(form){if(form.matches('.formal-upgrade-review-form'))return `upgrade-review:${form.dataset.request}:${form.dataset.player}:${form.dataset.round}`;if(form.matches('.formal-execution-penalty-form'))return `execution-penalty:${form.dataset.penalty}`;return form.id||`${form.className}:${form.dataset.player||''}:${form.dataset.seat||''}:${form.dataset.restore||''}:${form.dataset.skill||''}`;}
function rememberFormDraft(event){const form=event.target.closest?.('form');if(!form||!app.contains(form))return;formDrafts.set(formDraftKey(form),[...form.elements].filter(el=>el.name&&['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&!['file','password'].includes(el.type)).map(el=>({name:el.name,value:el.value,type:el.type,checked:el.checked})));}
function restoreFormDrafts(){const context=`${room?.id||'hall'}:${room?.roundNumber||0}:${room?.phase||''}:${session?.role||'entry'}:${room?.demo?.observer?.view||''}`;if(context!==formDraftContext){formDrafts.clear();formDraftContext=context;return;}for(const form of app.querySelectorAll('form')){for(const entry of formDrafts.get(formDraftKey(form))||[]){const choice=['checkbox','radio'].includes(entry.type),field=choice?[...form.elements].find(field=>field.name===entry.name&&field.type===entry.type&&field.value===entry.value):form.elements.namedItem(entry.name);if(!field||!['INPUT','TEXTAREA','SELECT'].includes(field.tagName))continue;if(choice)field.checked=entry.checked;else field.value=entry.value;}}app.querySelectorAll('.skunk-damage-form').forEach(syncSkunkForm);app.querySelectorAll('form[data-effective-role="17"]').forEach(syncWolfTargets);}
function clearFormDraft(form){const key=formDraftKey(form);formDrafts.delete(key);if(room?.demo)for(const live of app.querySelectorAll('form'))if(formDraftKey(live)===key)live.reset();render();}
document.addEventListener('input',event=>{if(event.target.id==='display-name')event.target.setCustomValidity('');if(['gameRound','effectiveRound'].includes(event.target.name))syncSkillTargetChoices(event.target.closest('form'));});
function syncBirdFields(event){const form=event.target.closest?.('form');if(form?.id==='pufferfish-order-form')syncPufferfishOrder(form);if(form?.classList.contains('player-combat-form')&&Number(form.dataset.effectiveRole)===24)syncRoosterCombatForm(form);if(event.target.matches?.('[data-peacock-round],[data-peacock-tribe]'))syncPeacockRounds(form);if(form?.classList.contains('skill-battle-form'))syncSkillBattleForm(form);}
document.addEventListener('input',syncBirdFields);
document.addEventListener('change',syncBirdFields);
document.addEventListener('input',rememberFormDraft);
document.addEventListener('contextmenu',event=>{const button=event.target.closest?.('button[data-draft="stage"]');if(!button)return;event.preventDefault();const mouse=event.pointerType?event.pointerType==='mouse':!matchMedia('(hover: none), (pointer: coarse)').matches;if(!button.disabled&&mouse)updateStageDraft(button);});
document.addEventListener('keydown',event=>{const button=event.target.closest?.('button[data-draft="stage"]');if(!button||!event.shiftKey||!['Enter',' '].includes(event.key))return;event.preventDefault();if(!button.disabled)updateStageDraft(button,true);});
document.addEventListener('change',rememberFormDraft);
document.addEventListener('pointerdown',()=>collaborationSound.unlock(),{capture:true});
document.addEventListener('keydown',event=>{if(!event.repeat)collaborationSound.unlock();},{capture:true});
window.addEventListener('pagehide',()=>collaborationSound.update(false));
window.addEventListener('pageshow',event=>{if(event.persisted){syncCollaborationAlert();if(room)connectRoomEvents(room.id);}});
window.addEventListener('online',()=>{if(!room)return;if(!stream||stream.readyState===EventSource.CLOSED)connectRoomEvents(room.id);else void stream.recoverMembership?.();});

function animateDraftChanges(before,next){
  if(!before||before.id!==next.id||before.phase!==next.phase||before.roundNumber!==next.roundNumber||!['ban','pick'].includes(next.phase)||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const claimed=(state,id)=>Object.values(state.phase==='ban'?state.current.bans:state.current.picks).some(v=>Array.isArray(v)?v.includes(id):v===id);
  app.querySelectorAll('.animal-choice[data-animal]').forEach(card=>{
    const id=Number(card.dataset.animal),previous=claimed(before,id),current=claimed(next,id);
    const shadow=occupied=>`var(--platform-shadow-${(next.phase==='pick'?occupied:!occupied)?'raised':'rest'})`;
    if(previous!==current)card.animate([{boxShadow:shadow(previous)},{boxShadow:shadow(current)}],{duration:350,easing:'cubic-bezier(.2,.65,.3,1)'});
  });
}

async function submitQuickReview(form,data){
  const request=room.current.skills.find(r=>r.id===form.dataset.request);
  if(!request||!isJudge()||request.status!=='pending')return;
  const edited=readSkillPayload(form),payload={...request.payload,...edited};
  if(Number(form.dataset.effectiveRole)===13&&request.payload?.hits){
    delete payload.gameRound;delete payload.targetRank;delete payload.targetId;
    payload.hits=request.payload.hits.map(hit=>({...hit,...(edited.targetId?{targetId:edited.targetId}:{})}));
  }
  const result=await act('resolve_skill',{requestId:request.id,approved:true,note:data.get('judgeNote')||'',payload});
  if(result){clearFormDraft(form);toast('技能已快速确认');}
}

function settlementProgressMarkup(){
  const review=roundReviewProgressState(),completed=room.current.rankings.filter(Boolean).length;
  return stageProgressMarkup({label:review.blockers.length?review.label:'等待裁判确认结算',count:completed,total:8,help:review.help,state:'pending',className:'settlement-progress',ariaLabel:'本局名次结算进度'});
}
function settlementMarkup(){
  const markup=sequentialDraft()?legacySettlementMarkup().replace('下一局后两名各 BAN 4 位，之后按累计总积分由低到高选角','下一局第 8 名选 1 禁 1、第 7 名选 1 禁 2、第 6 名选 1 禁 3；确认后其余五人选择剩余动物'):legacySettlementMarkup();
  return isJudge()&&room.roundNumber<room.plannedRounds&&!roundReviewProgressState().blockers.length?markup.replace('class="panel phase-panel"','class="panel phase-panel settlement-next-ready"'):markup;
}
