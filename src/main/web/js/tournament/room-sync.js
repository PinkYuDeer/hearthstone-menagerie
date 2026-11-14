/* Tournament feature: room-sync. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { newPhysicalConflicts, physicalConflictText } from './physical-conflicts.js';

function notifyPhysicalConflicts(before, next) {
  if (!viewActions.isJudge()) return;
  for (const conflict of newPhysicalConflicts(before, next)) viewActions.toast(physicalConflictText(conflict, next.players), true);
}

// @tournament-source {"order":157,"kind":"declaration","name":"api"}

export async function api(path,body,signal){path=viewState.demoClient.route?.(path)||path;const response=await fetch(path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(viewState.session&&!(viewActions.currentAccount()&&path==='/api/session'&&body)?{'Authorization':`Bearer ${viewState.session.token}`}:{})},...(body?{body:JSON.stringify(body)}:{}),...(signal?{signal}:{})});const data=await response.json();if(!response.ok){const err=new Error(data.error||'操作未完成，请重试');err.status=response.status;err.code=data.code;if(err.code==='JUDGE_TUTORIAL_REQUIRED'){viewState.identityNotice=viewActions.judgeTutorialNotice();if(viewActions.currentAccount())viewActions.currentAccount().canJudge=false;viewActions.saveIdentity({name:viewActions.currentAccount()?.name||viewState.session?.name||viewActions.rememberedIdentity()?.name,role:'player'});viewActions.chooseIdentity({force:true});}if(err.code==='ACCOUNT_REQUIRED'){location.assign('/auth?returnTo='+encodeURIComponent(location.pathname+location.search+location.hash));}if(err.code==='BATTLETAG_REQUIRED'||err.status===428){if(viewState.session)viewState.session.requiresBattleTag=true;viewActions.requestBattleTagRepair();}throw err;}if(data.room?.id&&data.streamId)viewState.roomStreamIds.set(data.room.id,data.streamId);return data;}
// @tournament-end

// @tournament-source {"order":158,"kind":"declaration","name":"setBusy"}

export function setBusy(value){if(viewState.busy===value)return;viewState.busy=value;document.querySelectorAll('[data-submit]').forEach(b=>{if(value){b.dataset.busyWasDisabled=b.disabled?'1':'0';b.disabled=true;}else if(b.dataset.busyWasDisabled!==undefined){b.disabled=b.dataset.busyWasDisabled==='1';delete b.dataset.busyWasDisabled;}});if(!value)viewActions.refreshEvidenceDialog();}
// @tournament-end

// @tournament-source {"order":159,"kind":"declaration","name":"act"}

// Deduplicate action responses and live events so a transition can finish.
export function act(type,payload={},message){
  if(type==='refresh_animal'&&viewState.room?.betaTest?.enabled===true&&!viewState.room.demo)return Promise.resolve();
  if(type==='demo_mode'&&!viewActions.demoModeAllowed(payload.mode)){viewActions.toast(payload.mode==='judge'?viewActions.judgeTutorialNotice():'仅管理可使用通用演示房间。',true);return Promise.resolve();}
  if(viewState.room?.demo?.observer&&viewState.room.demo.mode==='auto'&&!type.startsWith('demo_'))return Promise.resolve(viewState.room);
  const targetRoomId=viewState.room?.id, demoActionId=viewState.demoClient.beginAction?.();
  const draftContext=['ban','pick','stage_draft'].includes(type)?{draftRound:viewState.room.roundNumber,draftPhase:viewState.room.phase}:{};
  const pending=viewState.actionQueue.then(async()=>{
    if(!viewState.room||viewState.room.id!==targetRoomId){viewState.demoClient.endAction?.(demoActionId,viewState.room);return;}
    viewActions.setBusy(true);
    try{
      const result=await viewActions.api(`/api/rooms/${encodeURIComponent(viewState.room.id)}/actions`,{type,...payload,...draftContext,revision:viewState.room.revision});
      if(type==='refresh_animal'&&!viewState.room?.demo)viewActions.updateRefreshCoinWallet(result.refreshCoinWallet||result.wallet);
      if(result.deleted){if(viewState.room?.id===targetRoomId){viewActions.exitRoom();viewActions.toast(message||'房间已解散');}return result;}
      if(viewState.room?.id===targetRoomId){viewActions.acceptRoom(result.room,!!result.room.demo);if(message)viewActions.toast(message);}
      return result.room;
    }catch(err){
      if(err.status===403&&err.message==='请先以选手身份加入本房间'&&viewState.session?.role==='player'&&viewActions.myPlayer()){
        viewState.needsOwnershipRecovery=true;viewActions.render();const dialog=document.getElementById('skill-dialog');
        if(dialog.open&&!dialog.querySelector('[data-action=recover-ownership]'))dialog.querySelector('.dialog-actions')?.insertAdjacentHTML('beforeend','<button class="button outline" type="button" data-action="recover-ownership">恢复当前页操作权</button>');
        viewActions.toast('另一个页面已接管此选手。恢复当前页操作权后，请重试刚才的操作。',true);
      }else viewActions.toast(err.message,true);
      if(err.status===409){try{viewActions.acceptRoom((await viewActions.api(`/api/rooms/${encodeURIComponent(viewState.room.id)}`)).room,true);}catch{}}
    }finally{viewActions.setBusy(false);viewState.demoClient.endAction?.(demoActionId,viewState.room);}
  });
  viewState.actionQueue=pending.catch(()=>{});return pending;
}
// @tournament-end

// @tournament-source {"order":160,"kind":"declaration","name":"exitRoom"}

export function exitRoom(){
  viewActions.clearSelectionPreviewMounts(); viewState.selectionPresentationClock?.clear();
  const wasDemo=viewState.demoClient.active;
  viewState.demoGuide?.clear();
  if(wasDemo)viewState.session=viewState.demoClient.leave();
  viewState.hallView=!wasDemo&&viewState.room?.phase==='finished'?'history':'active';
  if(viewState.stream){viewState.stream.cancelRecovery?.();viewState.stream.close();}
  viewState.stream=null; viewState.room=null; viewState.ownedPlayerId=null; viewState.selectedRoomId='';viewState.settlementAdjustmentEditorKey='';
  viewState.seenSkills.clear(); viewState.editingPlayerId=null; viewState.nameEditor=null; viewState.roomNameEditor=false; viewState.needsOwnershipRecovery=false; viewState.selectionKey=''; viewState.lastPhase=''; viewState.membershipExpanded=false;
  const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();
  history.replaceState(null,'',viewState.hallView==='history'?'/arena?view=history':'/arena');
  document.getElementById('connection-status').textContent=viewState.hallView==='history'?'历史对局 · 已连接':'赛事大厅 · 已连接';
  viewActions.render(); window.scrollTo({top:0,behavior:'smooth'}); if(wasDemo&&!viewState.session)void viewActions.initializeIdentity();else void viewActions.refreshRooms();
}
// @tournament-end

// @tournament-source {"order":161,"kind":"declaration","name":"acceptRoom"}

export function acceptRoom(next,force=false){
  if(!next)return;
  // Test observation restores exact earlier room revisions. Demo polling
  // cancels older requests when navigation completes, so accept that rewind.
  if(!(force&&next.demo?.observer)&&viewState.room?.id===next.id&&(viewState.room.revision>next.revision||(!force&&viewState.room.revision===next.revision
    &&(next.demo||JSON.stringify(viewState.room.formalCompanion??null)===JSON.stringify(next.formalCompanion??null)))))return;
  const before=viewState.room;
  const previousPlayer=viewState.session?.role==='player'?before?.players.find(p=>p.id===viewState.ownedPlayerId):null;
  const nextPlayer=previousPlayer?next.players.find(p=>p.id===previousPlayer.id):null;
  const lostSeat=before?.id===next.id&&viewActions.isSeated(previousPlayer)&&!viewActions.isSeated(nextPlayer);
  if(lostSeat){
    const change=next.lastMembershipChange?.playerId===previousPlayer.id?next.lastMembershipChange.type:null;
    const kicked=nextPlayer?.membership==='kicked'||change==='kick';
    if(kicked||change==='leave'){
      viewActions.exitRoom(); viewActions.toast(kicked?'裁判已将你移出房间':'你已离场，座位已释放',kicked); return;
    }
    // A network timeout must not erase the deep link or turn reconnection
    // into a permanent departure, including snapshots from older servers.
    viewState.membershipExpanded=true;
  }
  if(before?.id!==next.id){viewState.ownedPlayerId=null;viewState.nameEditor=null;viewState.roomNameEditor=false;viewState.needsOwnershipRecovery=false;}
  // Old running servers have no shared draw clock. Start a local presentation
  // only when their result changes, never on a refresh of a settled draw.
  if(next.phase==='draw'&&viewActions.drawAssigned(next)&&!next.current.drawStartedAt&&before?.id===next.id&&viewActions.drawResultKey(before)!==viewActions.drawResultKey(next))viewState.drawFallbackStarts.set(viewActions.drawResultKey(next),Date.now());
  viewState.room=next;
  if(typeof viewActions.refreshTutorialAccount==='function')void viewActions.refreshTutorialAccount(next);
  const player=viewActions.myPlayer()||(viewState.session?.role==='player'?viewState.room.players.find(p=>p.id===viewState.ownedPlayerId||(!viewState.ownedPlayerId&&p.name===viewState.session.name)):null);
  if(player&&!viewState.room.demo){viewState.ownedPlayerId=player.id;if(viewState.session.name!==player.name){viewState.session.name=player.name;viewActions.saveIdentitySession(viewState.session);viewActions.saveNameCookie(player.name);}}
  notifyPhysicalConflicts(before,next);viewActions.notifySkills(before,next);viewActions.notifyWorkflowEvents(before,next);viewActions.render();viewActions.animateDraftChanges(before,next);viewActions.refreshEvidenceDialog();
  if(viewActions.animalRefreshState())void viewActions.loadRefreshCoinWallet();
  if(lostSeat)void viewState.stream?.recoverMembership?.();
  if((!before||before.phase!==next.phase||before.roundNumber!==next.roundNumber)&&!next.demo)window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
// @tournament-end

// @tournament-source {"order":175,"kind":"declaration","name":"notifySkills"}

export function notifySkills(before,next){
  if(next?.demo?.mode==='player'&&next.roundNumber>=2)return;
  const mine=viewActions.myPlayer()?.id;
  for(const request of next.current?.skills||[]){
    const priorRequest=before?.current?.skills?.find(item=>item.id===request.id);
    if(request.koiRoll?.id&&!viewState.seenKoiRolls.has(request.koiRoll.id)&&before&& !priorRequest){viewState.seenKoiRolls.add(request.koiRoll.id);viewActions.showKoiRollAnimation(request);}
    const prior=viewState.seenSkills.get(request.id);viewState.seenSkills.set(request.id,request.status);
    if(!before||prior===request.status)continue;
    const own=!viewActions.isGodSkill(request)&&request.playerId===mine;
    if(request.status==='pending'&&viewActions.isJudge())viewActions.toast(`${viewActions.skillActorName(request)} 发起技能申请`);
    if(request.status==='approved'&&own)viewActions.toast(request.automaticReason==='score_only'?'你的结算技能已自动确认':request.automatic?'你的被动技能已自动生效':'你的技能已由裁判确认');
    if(request.status==='rejected'&&own&&!request.withdrawnAt)viewActions.toast(request.judgeNote||'裁判已退回技能申请',true);
  }
  const previous=new Set((before?.current?.notices||[]).map(n=>n.id||n.summary));
  for(const notice of next.current?.notices||[])if(before&&!previous.has(notice.id||notice.summary)&&(viewActions.isJudge()||notice.sourceId===mine))viewActions.toast(notice.summary);
  for(const report of next.current?.battleReports||[]){
    if(!before||report.visibility==='status')continue;
    const prior=(before.current?.battleReports||[]).find(item=>item.id===report.id);
    if(prior?.status===report.status)continue;
    const own=report.actorType==='god'?viewActions.isJudge()&&viewState.session.name===next.god?.name:(report.subjectId||report.playerId)===mine;
    if(report.status==='pending'&&viewActions.isJudge())viewActions.toast('收到一条技能战斗登记，等待核对');
    if(prior&&report.status==='approved'&&own)viewActions.toast('你的技能战斗记录已确认，将参与结算');
    if(report.status==='rejected'&&own)viewActions.toast(report.judgeNote||'技能战斗登记已退回，可重新填写',true);
  }
  if(before?.phase==='pick'&&next.phase==='pick'&&mine&&before.current.picks[mine]&&!next.current.picks[mine])viewActions.toast('优先级更高的选手选择了你的动物，请重新选择',true);
}
// @tournament-end

// @tournament-source {"order":176,"kind":"declaration","name":"enterJudgeMembership"}

export async function enterJudgeMembership(id,result){
  for(let attempt=0;attempt<3;attempt++){
    if(result.room.judges?.some(judge=>judge.name===viewState.session.name))return result;
    try{return await viewActions.api(`/api/rooms/${encodeURIComponent(id)}/actions`,{type:'join_judge',revision:result.room.revision});}
    catch(error){if(error.status!==409||attempt===2)throw error;result=await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`);}
  }
  return result;
}
// @tournament-end

// @tournament-source {"order":177,"kind":"declaration","name":"ownershipRecoveryMarkup"}

export function ownershipRecoveryMarkup(){return viewState.needsOwnershipRecovery&&viewState.session?.role==='player'&&viewActions.myPlayer()?'<div class="ownership-notice"><div><strong>这个选手已在另一个页面接管。</strong><p>恢复当前页操作权后，再重试刚才的操作。名次、动物和历史积分继续保留。</p></div><button class="button outline small" data-action="recover-ownership" data-submit>恢复当前页操作权</button></div>':'';}
// @tournament-end

// @tournament-source {"order":195,"kind":"declaration","name":"recoverOwnership"}

export async function recoverOwnership(){
  if(!viewState.needsOwnershipRecovery||viewState.session?.role!=='player'||!viewState.room||!viewState.ownedPlayerId)return;
  const id=viewState.room.id;const stableId=viewState.ownedPlayerId;
  viewActions.setBusy(true);
  try{
    const latest=(await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`)).room;
    if(viewState.room?.id!==id)return;
    const player=latest.players.find(candidate=>candidate.id===stableId);
    if(!player||player.membership==='kicked'){viewActions.acceptRoom(latest,true);if(viewState.room?.id===id){viewState.needsOwnershipRecovery=false;viewState.membershipExpanded=true;viewActions.render();viewActions.toast(player?.membership==='kicked'?'你已被移出房间，请等待裁判恢复参赛资格':'未找到你的参赛记录，请联系裁判',true);}return;}
    viewState.session=await viewActions.api('/api/session',{name:player.name,role:'player'});viewActions.saveIdentity(viewState.session);
    if(viewState.room?.id!==id)return;
    if(await viewActions.enterRoom(id)){if(viewState.ownedPlayerId!==stableId){viewActions.exitRoom();viewActions.toast('这名选手的入场状态已改变，请重新进入房间',true);return;}viewState.needsOwnershipRecovery=false;viewState.membershipExpanded=!viewActions.myPlayer();document.getElementById('skill-dialog').close();viewActions.render();viewActions.toast(viewActions.myPlayer()?'当前页操作权已恢复，请重试刚才的操作':'参赛记录已恢复，请选择空位重新入座');}
  }catch(error){if(error.status===404&&viewState.room?.id===id){viewActions.exitRoom();viewActions.toast('房间已解散，无法恢复操作权',true);}else viewActions.toast(error.message,true);}
  finally{viewActions.setBusy(false);}
}
// @tournament-end

// @tournament-source {"order":196,"kind":"declaration","name":"connectRoomEvents"}

export function connectRoomEvents(id){
  if(viewState.demoClient.active){viewState.demoClient.watch(viewState.room);document.getElementById('connection-status').textContent='演示房间 · 模拟选手';return;}
  if(viewState.stream){viewState.stream.cancelRecovery?.();viewState.stream.close();}
  const roomStream=new EventSource(`/api/rooms/${encodeURIComponent(id)}/events?viewer=${encodeURIComponent(viewState.roomStreamIds.get(id)||'')}`);
  viewState.stream=roomStream;let existenceCheckPending=false;let lastExistenceCheck=0;let forceRecheckPending=false;let recoveryRequested=false;let retryTimer=null;
  const current=()=>viewState.room?.id===id&&viewState.stream===roomStream;
  const status=message=>{if(current()){const label=document.getElementById('connection-status');if(label)label.textContent=message;}};
  const retry=()=>{
    if(!current()||retryTimer)return;
    retryTimer=setTimeout(()=>{retryTimer=null;if(!current())return;if(roomStream.readyState===EventSource.CLOSED)viewActions.connectRoomEvents(id);else checkExistence(true,true);},2000);
  };
  const clearRetry=()=>{clearTimeout(retryTimer);retryTimer=null;};
  roomStream.cancelRecovery=()=>{clearRetry();clearInterval(calibrationTimer);document.removeEventListener('visibilitychange',resumeSync);};
  roomStream.addEventListener('room_deleted',()=>{if(current()){viewActions.exitRoom();viewActions.toast('房间已由裁判解散');}});
  roomStream.onmessage=event=>{if(!current())return;try{viewActions.acceptRoom(JSON.parse(event.data).room);}catch{}};
  roomStream.onopen=()=>{if(!current())return;clearRetry();status('连接已恢复 · 正在同步');checkExistence(true,true);};
  const checkExistence=(force=false,recover=false)=>{
    if(!current())return;
    if(existenceCheckPending){forceRecheckPending||=force;recoveryRequested||=recover;return;}
    if(!force&&Date.now()-lastExistenceCheck<5000)return;
    existenceCheckPending=true;lastExistenceCheck=Date.now();
    const stableSession=viewState.session;
    void (async()=>{
      try{
        let result=await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`);
        if(!current()||viewState.session!==stableSession)return;
        if(recover&&!viewState.needsOwnershipRecovery){
          if(viewState.session.role==='judge')result=await viewActions.enterJudgeMembership(id,result);
          else result=await viewActions.rejoinPlayerMembership(id,result,()=>current()&&viewState.session===stableSession);
        }
        if(!current()||viewState.session!==stableSession)return;
        viewActions.acceptRoom(result.room,recover);
        if(current()&&roomStream.readyState===EventSource.OPEN)status('房间实时同步');
      }catch(error){
        if(!current())return;
        if(error.status===404){viewActions.exitRoom();viewActions.toast('房间已解散，已返回赛事大厅');}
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
    if(viewState.room.formalCompanion?.selectionPreviews){
      viewState.room.formalCompanion.selectionPreviews.connected=false;
      viewActions.clearSelectionPreviewMounts();viewState.selectionPresentationClock?.clear();viewActions.syncSelectionPreviews();
    }
    status('连接恢复中 · 座位与参赛记录保留');
    checkExistence(roomStream.readyState===EventSource.CLOSED);
    if(roomStream.readyState===EventSource.CLOSED)retry();
  };
  // An open SSE connection can miss its last update without firing onerror.
  // Calibrate live rooms too, including after the local player is eliminated.
  const needsCalibration=()=>current()&&document.visibilityState!=='hidden'&&viewState.room.formalCompanion?.enabled
    &&['pregame','playing','postgame','settlement'].includes(viewState.room.phase);
  const resumeSync=()=>{if(needsCalibration())checkExistence(true);};
  const calibrationTimer=setInterval(()=>{if(needsCalibration())checkExistence(true);},10000);
  document.addEventListener('visibilitychange',resumeSync);
}
// @tournament-end

// @tournament-source {"order":197,"kind":"declaration","name":"rejoinPlayerMembership"}

export async function rejoinPlayerMembership(id,result,stillCurrent=()=>true){
  if(viewState.session.role!=='player')return result;
  const path=`/api/rooms/${encodeURIComponent(id)}`;
  for(let attempt=0;attempt<8;attempt++){
    if(!stillCurrent())return result;
    if(result.room.phase==='finished')return result;
    try{return await viewActions.api(`${path}/actions`,{type:'rejoin',revision:result.room.revision});}
    catch(error){
      if(error.status===409){result=await viewActions.api(path);if(attempt<7)continue;return result;}
      // Preserve entry behavior while an older running server is awaiting a restart.
      if(error.status===400&&error.message==='未知操作'){
        const registered=result.room.players.find(player=>player.name===viewState.session.name);
        return viewActions.isSeated(registered)?viewActions.api(`${path}/actions`,{type:'join',seat:registered.seat,revision:result.room.revision}):result;
      }
      throw error;
    }
  }
}
// @tournament-end

// @tournament-source {"order":198,"kind":"declaration","name":"enterRoom"}

export async function enterRoom(id){const enteringSession=viewState.session;const currentIdentity=()=>viewState.session===enteringSession;try{const match=viewState.roomList.find(r=>r.id.toLowerCase()===id.toLowerCase()||r.joinCode?.toLowerCase()===id.toLowerCase()||(id.length>=8&&r.id.toLowerCase().startsWith(id.toLowerCase())));if(match)id=match.id;let result=await viewActions.api(`/api/rooms/${encodeURIComponent(id)}`);if(!currentIdentity())return false;id=result.room.id;if(viewState.session.role==='judge')result=await viewActions.enterJudgeMembership(id,result);result=await viewActions.rejoinPlayerMembership(id,result,currentIdentity);if(!currentIdentity())return false;viewState.room=null;viewState.seenSkills.clear();viewState.membershipExpanded=viewState.session.role==='player'&&result.room.players.some(p=>p.name===viewState.session.name&&!viewActions.isSeated(p));viewState.hallView=result.room.phase==='finished'?'history':'active';viewState.selectedRoomId=id;history.replaceState(null,'',viewActions.roomURL(result.room));viewActions.acceptRoom(result.room,true);viewActions.connectRoomEvents(id);return true;}catch(err){if(!currentIdentity())return false;viewActions.toast(err.message,true);viewState.selectedRoomId='';viewActions.render();return false;}}
// @tournament-end

// @tournament-source {"order":199,"kind":"declaration","name":"refreshRooms"}

export async function refreshRooms(){if(!viewState.session||viewState.room)return;try{viewState.roomList=(await viewActions.api('/api/rooms')).rooms;const list=document.getElementById('room-list');if(list)list.innerHTML=viewActions.roomListMarkup();}catch{document.getElementById('connection-status').textContent='服务器连接中断';}}
// @tournament-end

// @tournament-source {"order":200,"kind":"declaration","name":"hallURL"}

export function hallURL(){return viewState.hallView==='history'?'/arena?view=history':'/arena';}
// @tournament-end

// @tournament-source {"order":201,"kind":"declaration","name":"roomURL"}

export function roomURL(reference){
  if(viewState.demoClient.active)return `/arena?demo=${encodeURIComponent(viewState.demoClient.context.roomId)}`;
  const entry=typeof reference==='object'?reference:viewState.room?.id===reference?viewState.room:viewState.roomList.find(item=>item.id===reference||item.joinCode?.toLowerCase()===reference.toLowerCase());
  const code=entry?.joinCode||(typeof reference==='string'&&/^[a-z0-9]{6}$/i.test(reference)?reference.toUpperCase():null);
  return code?`/arena?r=${encodeURIComponent(code)}`:`/arena?room=${encodeURIComponent(entry?.id||reference)}`;
}
// @tournament-end

// @tournament-source {"order":202,"kind":"declaration","name":"clearRoomView"}

export function clearRoomView(){
  if(viewState.stream){viewState.stream.cancelRecovery?.();viewState.stream.close();}
  viewState.stream=null;viewState.room=null;viewState.ownedPlayerId=null;viewState.settlementAdjustmentEditorKey='';viewState.seenSkills.clear();viewState.editingPlayerId=null;viewState.nameEditor=null;viewState.roomNameEditor=false;viewState.needsOwnershipRecovery=false;viewState.selectionKey='';viewState.lastPhase='';viewState.membershipExpanded=false;viewState.formDrafts.clear();viewState.formDraftContext='';
  const dialog=document.getElementById('skill-dialog');if(dialog.open)dialog.close();
}
// @tournament-end

// @tournament-source {"order":203,"kind":"declaration","name":"navigateHall"}

export function navigateHall(view){
  if(viewState.demoClient.active){viewActions.exitRoom();return;}
  if(viewState.busy||viewState.replySubmission){viewActions.toast('正在完成当前操作，请稍候');return;}
  viewState.hallView=view==='history'?'history':'active';viewState.selectedRoomId='';viewActions.clearRoomView();history.replaceState(null,'',viewActions.hallURL());
  document.getElementById('connection-status').textContent=viewState.hallView==='history'?'历史对局 · 已连接':'赛事大厅 · 已连接';
  viewActions.render();window.scrollTo({top:0,behavior:'smooth'});void viewActions.refreshRooms();
}
// @tournament-end

// @tournament-source {"order":204,"kind":"declaration","name":"chooseIdentity"}

export function chooseIdentity({force=false}={}){
  if(viewState.demoClient.active){viewActions.exitRoom();return;}
  if(!force&&(viewState.busy||viewState.replySubmission)){viewActions.toast('正在完成当前操作，请稍候');return;}
  const destination=viewState.room||viewState.selectedRoomId?viewActions.roomURL(viewState.room||viewState.selectedRoomId):viewActions.hallURL();
  viewState.identityGeneration++;viewState.sessionRestorePending=false;viewState.selectedRoomId=viewState.room?.id||viewState.selectedRoomId;viewActions.clearRoomView();viewState.session=null;
  const url=new URL(destination,location.origin);url.searchParams.set('identity','choose');history.replaceState(null,'',url.pathname+url.search);
  viewActions.render();window.scrollTo({top:0,behavior:'smooth'});document.getElementById('display-name')?.focus({preventScroll:true});
}
// @tournament-end

// @tournament-source {"order":205,"kind":"declaration","name":"sessionLoadingMarkup"}

export function sessionLoadingMarkup(){return `<section class="session-loading-screen" role="status" aria-live="polite"><span class="session-loading-symbol" aria-hidden="true">✧</span><p class="eyebrow muted">WELCOME BACK</p><h1>正在回到云端。</h1><p>沿用上次的名字与身份。</p></section>`;}
// @tournament-end

// @tournament-source {"order":459,"kind":"declaration","name":"notifyWorkflowEvents"}

export function notifyWorkflowEvents(before,next){
  if(next?.demo?.mode==='player'&&next.roundNumber>=2)return;
  if(!before||before.id!==next.id||before.roundNumber!==next.roundNumber)return;
  const mine=viewActions.myPlayer()?.id, previous=new Map((before.current.skills||[]).map(r=>[r.id,r]));
  const priorReports=new Map((before.current.combatReports||[]).map(report=>[report.id,report]));
  for(const report of next.current.combatReports||[]){
    const old=priorReports.get(report.id);
    if(!old&&report.status==='pending'&&viewActions.isJudge())viewActions.toast(`${report.submittedBy?.name||'选手'} 提交了击杀登记`);
    if(old&&old.status!==report.status&&!viewActions.isJudge())viewActions.toast(report.status==='approved'?'你的击杀登记已确认，将参与结算':report.status==='rejected'?report.judgeNote||'击杀登记已退回，请核对后重填':report.status==='revoked'?'该击杀记录已由裁判撤回':'击杀登记已撤回',report.status==='rejected');
  }
  for(const request of next.current.skills||[]){
    const old=previous.get(request.id)||{};
    const owner=request.visibility==='full'&&!viewActions.isGodSkill(request)&&request.playerId===mine;
    if(request.acknowledgedAt&&!old.acknowledgedAt&&owner)viewActions.toast('裁判已收到你的技能申请，正在安排执行');
    if(request.visibility==='collaboration'&&(old.visibility!=='collaboration'||request.collaboration?.notifiedAt!==old.collaboration?.notifiedAt))viewActions.toast(request.collaboration?.requireEvidence?'裁判通知你完成要求并提交截图':'裁判通知你配合技能，请在协作台确认');
    if(request.collaboration?.completedAt&&!old.collaboration?.completedAt&&(owner||viewActions.isJudge()))viewActions.toast('相关选手已完成本项技能要求');
    if((request.replies?.length||0)>(old.replies?.length||0)&&(viewActions.isJudge()||request.visibility==='full'&&!viewActions.isGodSkill(request)&&request.playerId===mine)){
      const reply=request.replies.at(-1);
      if(reply.playerId!==mine||viewActions.isJudge()&&reply.role!=='judge')viewActions.toast(`${reply.name} 回复了技能申请${reply.attachments?.length?'，已上传截图':''}`);
    }
    if(request.executionStatus==='confirmed'&&old.executionStatus==='awaiting_target'&&request.visibility==='full'&&!viewActions.isGodSkill(request)&&request.playerId===mine)viewActions.toast('裁判已确认毒液本回合对应玩家');
  }
}
// @tournament-end
