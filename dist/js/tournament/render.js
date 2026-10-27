/* Tournament feature: render. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":126,"kind":"declaration","name":"render"}


export function render(){
  viewActions.captureSelectionPreviewDisclosures();
  const scene=viewState.sessionRestorePending?'restoring':!viewState.session?'identity':!viewState.room?`hall:${viewState.hallView}`:`${viewState.room.id}:${viewState.room.roundNumber}:${viewState.room.phase}:${viewState.room.demo?.observer?.view||''}`;
  const changed=scene!==viewState.renderedScene;viewState.renderedScene=scene;
  if(changed)viewActions.clearSelectionPreviewMounts();
  if(changed){viewState.arenaPinnedFlips.clear();viewState.arenaHoveredFlips.clear();viewState.auditRoundNumber=null;viewState.achievementRegistrationExpanded=false;}
  viewActions.renderContents();
  viewActions.syncSelectionPreviews();
  viewActions.syncCollaborationAlert();
  viewActions.restoreArenaFlips();
  viewActions.syncDrawPresentation();
  viewState.demoGuide?.sync(viewState.room, { roles: viewState.roles, skillStages: viewActions.skillStages, drawIsRolling: viewActions.drawIsRolling, drawRemaining: () => Math.max(0, ...viewState.room.players.map(player => viewActions.drawCardRemaining(player))), rememberedName: viewState.room?.demo ? viewState.demoClient.previousSession?.name || viewActions.rememberedIdentity()?.name || '' : '', fill: () => viewActions.act('demo_fill'), pause: () => viewActions.act('demo_pause'), resume: () => viewActions.act('demo_resume'), observerStep: direction => viewActions.act('demo_observer_step',{direction}), observerPage: direction => viewActions.act('demo_observer_page',{direction}), observerView: playerId => viewActions.act('demo_observer_view',{playerId}), observerPick: (playerId,roleId) => viewActions.act('demo_observer_pick',{playerId,roleId}), exit: () => viewActions.exitRoom(), restart: () => viewActions.enterDemoRoom(null,viewActions.demoRoomsAllowed()?null:viewState.room?.demo?.mode), openPlayer: viewActions.openDemoPlayerSkill, closePlayer: viewActions.closeDemoPlayerSkill });
  if(!changed||viewState.room?.demo?.observer||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const panels=viewState.room?[...viewState.app.querySelectorAll('.room-main > .panel,.room-main > .champion-panel')]:[...viewState.app.querySelectorAll('.entry-screen,.hall-screen')];
  panels.slice(0,5).forEach((panel,index)=>panel.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'translateY(0)'}],{duration:340,delay:index*35,easing:'cubic-bezier(.2,.65,.3,1)',fill:'backwards'}));
}
// @tournament-end

// @tournament-source {"order":315,"kind":"declaration","name":"renderContents"}

export function renderContents(){
  const rosterContext=viewState.room?`${viewState.room.id}:${viewState.room.roundNumber}:${viewState.room.phase}:${viewState.room.demo?.observer?.view||''}`:'';
  const previousRoster=globalThis.ZooRosterEffectsMotion?.capture(viewState.app);
  const retainDraft=!!viewState.session&&!viewState.sessionRestorePending&&!viewActions.identityNeedsBattleTag()&&!viewState.room?.demo&&['ban','pick'].includes(viewState.room?.phase);
  const retainCompanion=!!viewState.session&&!viewState.sessionRestorePending&&!viewActions.identityNeedsBattleTag()&&!viewState.room?.demo&&viewState.room?.formalCompanion?.enabled&&['lobby','draw','pregame','playing','postgame','settlement'].includes(viewState.room.phase);
  if(!viewState.room?.demo?.mode&&!retainDraft&&!retainCompanion)viewState.demoRenderer?.clear();
  const active=document.activeElement;let restore=null;
  if(active&&viewState.app.contains(active)&&['INPUT','TEXTAREA'].includes(active.tagName)&&active.closest('form')){const form=active.closest('form');restore={id:active.id,formId:form.id,seat:form.dataset.seat,player:form.dataset.player,name:active.name,value:active.value,start:active.selectionStart,end:active.selectionEnd};}
  const displayIdentity=viewState.session||(viewState.sessionRestorePending?viewActions.rememberedIdentity():null);
  viewState.identityButton.hidden=false;
  viewState.identityButton.textContent=viewState.room?.demo?'演示房间'+(viewState.demoModes[viewState.room.demo.mode]?' · '+viewState.demoModes[viewState.room.demo.mode].name:''):displayIdentity?`${displayIdentity.name} · ${displayIdentity.role==='judge'?'裁判':'选手'}`:'尚未选择身份';
  viewState.identityButton.title=viewState.demoClient.active?'点击退出演示':displayIdentity?'点击切换身份':'点击选择身份';
  viewState.identityButton.setAttribute('aria-label',`${viewState.identityButton.textContent}，${viewState.identityButton.title}`);
  viewState.identityButton.dataset.identityPage=String(!viewState.sessionRestorePending&&(!viewState.session||viewActions.identityNeedsBattleTag()));
  globalThis.ZooAccountNavigation?.refresh();
  const hallLink=document.getElementById('hall-link');
  if(hallLink){if(!viewState.room&&viewState.hallView==='active')hallLink.setAttribute('aria-current','page');else hallLink.removeAttribute('aria-current');}
  const historyLink=document.getElementById('history-link');
  if(historyLink){if(viewState.room?.phase==='finished'||!viewState.room&&viewState.hallView==='history')historyLink.setAttribute('aria-current','page');else historyLink.removeAttribute('aria-current');}
  if(viewState.sessionRestorePending)viewState.app.innerHTML=viewActions.sessionLoadingMarkup();
  else if(!viewState.session||viewActions.identityNeedsBattleTag())viewState.app.innerHTML=viewActions.identityMarkup();
  else if(!viewState.room)viewState.app.innerHTML=viewActions.lobbyListMarkup();
  else if(viewState.room.demo&&!viewState.room.demo.mode)viewState.app.innerHTML=viewActions.demoModeChooserMarkup();
  else{
    const finished=viewState.room.phase==='finished';
    const seatsInPhase=['lobby','draw'].includes(viewState.room.phase);
    const lineupInPhase=['pregame','playing','postgame'].includes(viewState.room.phase);
    const full=viewState.room.players.filter(viewActions.isSeated).length===8, membership=finished?'':viewActions.roomMembershipMarkup();
    const phaseContent=(viewState.room.phase==='lobby'?viewActions.seatPhaseMarkup():viewState.room.phase==='draw'?viewActions.drawPhaseMarkup():viewState.room.phase==='ban'||viewState.room.phase==='pick'?viewActions.draftPhaseMarkup():lineupInPhase?(viewState.room.workflowVersion===2?viewActions.matchPhaseMarkup():viewActions.playingMarkup()):viewState.room.phase==='settlement'?viewActions.settlementPhaseMarkup():viewActions.finishedMarkup())+viewActions.initialRosterMarkup()+(globalThis.ZooFormalCompanion?.formalCompanionMarkup(viewState.room,{playerId:viewActions.myPlayer()?.id,isJudge:viewActions.isJudge()})||'')+viewActions.achievementRegistrationMarkup();
    const refereeArea=finished||lineupInPhase?'':viewActions.godPanelMarkup()+viewActions.refereeSeatsMarkup();
    const key=`${viewState.room.roundNumber}:${viewState.room.phase}`;const changed=key!==viewState.lastPhase;viewState.lastPhase=key;
    const mainContent=finished?phaseContent+viewActions.historyMarkup():['ban','pick'].includes(viewState.room.phase)?`${phaseContent}${refereeArea}${viewActions.historyMarkup()}${membership}`:`${full?'':membership}${seatsInPhase?'':refereeArea}${phaseContent}${seatsInPhase?refereeArea:''}${viewActions.historyMarkup()}${full?membership:''}`;
    const demo=viewState.room.demo,focus=demo?.guide?.kind||(demo?.automation?.kind==='judge'?'review':demo?.automation?.kind==='stage'?'progress':demo?.automation?.payload?.type==='choose_god_role'?'god':'none');
    const demoAction=demo?.automation?.payload?.type||demo?.guide?.actionType||'';
    const markup=`<section class="room-screen ${changed?'phase-entry':''}" ${demo?`data-demo-mode="${demo.mode}" data-demo-focus="${focus}" data-demo-action="${viewActions.escapeHTML(demoAction)}" data-demo-phase="${viewState.room.phase}"`:''}>${viewActions.roomHeaderMarkup()}${globalThis.ZooFormalCompanion?.ingestContextMarkup(viewState.room,{playerId:viewActions.myPlayer()?.id,isJudge:viewActions.isJudge()})||''}${globalThis.ZooFormalCompanion?.betaTestRoomMarkup(viewState.room,{playerId:viewActions.myPlayer()?.id,name:viewState.session.name,isJudge:viewActions.isJudge(),busy: viewState.busy})||''}${viewActions.demoToolbarMarkup()}${finished?'':viewActions.ownershipRecoveryMarkup()+viewActions.collaborationAlertMarkup()}<div class="room-layout ${finished?'final-layout':''}"><div class="room-main">${mainContent}</div>${finished?'':viewActions.roomSidebarMarkup()}</div><div class="room-exit-actions"><button class="button subtle room-back" data-submit data-action="leave-room">${demo?'退出演示':finished?'返回历史对局':viewActions.myPlayer()?'离场并返回大厅':'返回赛事大厅'}</button></div></section>`;
    if(demo&&viewState.demoRenderer)viewState.demoRenderer.render(markup,`${viewState.room.id}:${demo.mode}:${viewState.room.roundNumber}:${viewState.room.phase}:${demo.observer?.view||''}`,viewActions.prepareDemoStageControls,String(!!demo.guide&&demo.guide.kind!=='stage'));
    else if((retainDraft||retainCompanion)&&viewState.demoRenderer)viewState.demoRenderer.render(markup,`${viewState.room.id}:live:${viewState.room.roundNumber}:${viewState.room.phase}:${viewState.session.role}:${viewState.session.name}`);
    else viewState.app.innerHTML=markup;
  }
  viewActions.restoreFormDrafts();
  globalThis.ZooRosterEffectsMotion?.restore(viewState.app,previousRoster,rosterContext);
  viewState.app.querySelectorAll('.skill-battle-form').forEach(viewActions.syncSkillBattleForm);
  viewState.app.querySelectorAll('#pufferfish-order-form').forEach(viewActions.syncPufferfishOrder);
  viewState.app.querySelectorAll('.player-combat-form[data-effective-role="24"]').forEach(viewActions.syncRoosterCombatForm);
  viewActions.enhancePlayerPickers(viewState.app);
  if(viewState.room?.demo&&!viewState.demoRenderer)viewActions.prepareDemoStageControls(viewState.app);
  if(restore){let field=restore.id?document.getElementById(restore.id):null;if(!field){const form=restore.formId?document.getElementById(restore.formId):[...viewState.app.querySelectorAll('form')].find(f=>(restore.seat&&f.dataset.seat===restore.seat)||(restore.player&&f.dataset.player===restore.player));field=form?.elements.namedItem(restore.name);}if(field){field.value=restore.value;field.focus({preventScroll:true});try{field.setSelectionRange(restore.start,restore.end);}catch{}}}
}
// @tournament-end
