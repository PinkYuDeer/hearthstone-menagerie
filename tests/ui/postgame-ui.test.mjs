import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
const start=source.indexOf('function postgamePreparationState(');
const end=source.indexOf('function stepperMarkup(',start);
assert.ok(start>=0&&end>start,'the postgame final check helpers must be present');
const helpers=source.slice(start,end);

function progress(status='waiting'){
  const required=status!=='unnecessary';
  return {participants:[{id:'a',name:'青禾',kind:'player',required,status}],requiredCount:+required,
    submittedCount:+['pending','approved'].includes(status),confirmedCount:+(status==='approved'),
    pendingCount:+(status==='pending'),waitingIds:status==='waiting'?['a']:[],blockers:[],
    ready:['approved','unnecessary'].includes(status)};
}
function fixture(state=progress()){
  const dialog={innerHTML:'',showCount:0,closeCount:0,showModal(){this.showCount++;},close(){this.closeCount++;}};
  const calls=[],reads=[],messages=[];
  const room={id:'room',roundNumber:1,phase:'postgame',revision:1,workflowVersion:2,players:[],
    current:{postgamePreparation:state,skills:[],damageReports:[],combatReports:[],rankings:Array.from({length:8},(_,index)=>`place-${index+1}`),picks:{}}};
  const scope={room,busy:false,isJudge:()=>true,myPlayer:()=>null,session:{role:'judge',name:'裁判青禾'},
    document:{getElementById:()=>dialog},
    escapeHTML:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    acceptRoom:next=>{scope.room=next;},setBusy:value=>{scope.busy=value;},
    toast:(message,error)=>messages.push({message,error}),
    api:async path=>{reads.push(path);if(scope.beforeRead)await scope.beforeRead();return {room:structuredClone(scope.nextRoom||scope.room)};},
    act:async(type,payload)=>{calls.push({type,payload});return scope.room;},
    pendingSkills:()=>[...scope.room.current.skills,...scope.room.current.damageReports].filter(item=>item.status==='pending'),
    collaborationMissing:request=>request.status==='rejected'||request.collaboration?.completedAt?[]:(request.collaboration?.playerIds||[]).filter(id=>!request.collaboration.completedPlayerIds?.includes(id)),
    awaitingTargets:()=>scope.room.current.skills.filter(item=>item.status==='approved'&&item.executionStatus==='awaiting_target'),
    missingEliminationPlayers:()=>scope.room.current.missingEliminationIds||[],
    evidenceMissing:request=>request.automatic||request.status==='rejected'?[]:(request.requiredEvidenceFromIds||[]).filter(id=>!(request.replies||[]).some(reply=>reply.playerId===id&&reply.attachments?.length)),
    skillRequestComplete:request=>request.status==='approved',
    settlementFactsMarkup:()=>'',
    playerName:id=>scope.room.players.find(player=>player.id===id)?.name||id,
  };
  runInContext(helpers,createContext(scope));
  return {scope,calls,reads,messages,dialog};
}
function skipForm(ids=['a'],extra={}){
  return {dataset:{room:'room',round:'1',waiting:JSON.stringify(ids),...extra},elements:{skipConfirmed:{checked:true}}};
}
function plain(value){return JSON.parse(JSON.stringify(value));}

test('server postgame progress takes precedence over older local skill labels',()=>{
  const projection=progress(),f=fixture(projection);
  f.scope.lineupSkillState=()=>{throw new Error('must not rederive another player\'s private status');};
  assert.deepEqual(plain(f.scope.postgamePreparationState()),projection);
});
test('postgame attention follows only the current player waiting in the authoritative projection',()=>{
  const f=fixture(),own={id:'a'};
  f.scope.isJudge=()=>false;f.scope.myPlayer=()=>own;
  f.scope.lineupSkillState=()=>{throw new Error('must use projected postgame requirements');};
  assert.equal(f.scope.postgameAttention()?.id,'a');
  assert.match(f.scope.postgameAttentionMarkup(),/你的局后技能等待发动/);
  assert.match(f.scope.postgameAttentionMarkup(),/data-action="open-skill"/);
  for(const status of ['approved','unnecessary']){
    f.scope.room.current.postgamePreparation=progress(status);
    assert.equal(f.scope.postgameAttention(),null);assert.equal(f.scope.postgameAttentionMarkup(),'');
  }
  f.scope.room.current.postgamePreparation=progress('pending');
  assert.equal(f.scope.postgameAttention()?.status,'pending');
  assert.match(f.scope.postgameAttentionMarkup(),/等待裁判确认/);
  assert.doesNotMatch(f.scope.postgameAttentionMarkup(),/data-action="open-skill"/);
  f.scope.myPlayer=()=>({id:'other'});
  assert.equal(f.scope.postgameAttention(),null);
  f.scope.myPlayer=()=>own;f.scope.room.current.postgamePreparation=progress();
  f.scope.room.current.postgamePreparation.participants[0].required=false;
  assert.equal(f.scope.postgameAttention(),null);
});
test('God postgame attention belongs to the God scorer rather than auxiliary judges',()=>{
  const f=fixture();f.scope.room.god={id:'god',name:'裁判青禾'};
  Object.assign(f.scope.room.current.postgamePreparation.participants[0],{id:'god',kind:'god'});
  assert.equal(f.scope.postgameAttention()?.id,'god');
  assert.match(f.scope.postgameAttentionMarkup(),/上帝共生技能等待发动/);
  assert.match(f.scope.postgameAttentionMarkup(),/data-action="open-god-skill"/);
  f.scope.session.name='辅助裁判';assert.equal(f.scope.postgameAttention(),null);
  assert.equal(f.scope.postgameAttentionMarkup(),'');
  f.scope.session.name='裁判青禾';f.scope.isJudge=()=>false;
  assert.equal(f.scope.postgameAttention(),null);
});
test('postgame panel flashing stops after submission or phase changes and yields to collaboration alerts',()=>{
  const f=fixture(),classes=new Set();
  Object.assign(f.scope,{
    myPlayer:()=>({id:'a'}),isJudge:()=>false,
    app:{classList:{toggle:(name,enabled)=>enabled?classes.add(name):classes.delete(name)}},
    judgePendingWork:()=>null,activeCollaborationRequests:()=>[],pregameAttention:()=>null,
    collaborationSound:{update(){}},collaborationSoundRequests:()=>[],refreshCollaborationSoundControls:()=>{},
  });
  const syncStart=source.indexOf('function syncCollaborationAlert('),syncEnd=source.indexOf('async function recoverOwnership(',syncStart);
  runInContext(source.slice(syncStart,syncEnd),createContext(f.scope));
  f.scope.syncCollaborationAlert();assert.ok(classes.has('needs-postgame-action'));
  f.scope.room.current.postgamePreparation=progress('pending');f.scope.syncCollaborationAlert();
  assert.ok(!classes.has('needs-postgame-action'));
  f.scope.room.current.postgamePreparation=progress();f.scope.activeCollaborationRequests=()=>[{id:'notification'}];
  f.scope.syncCollaborationAlert();assert.ok(classes.has('needs-collaboration'));assert.ok(!classes.has('needs-postgame-action'));
  f.scope.activeCollaborationRequests=()=>[];f.scope.syncCollaborationAlert();assert.ok(classes.has('needs-postgame-action'));
  for(const phase of ['playing','settlement','finished']){
    f.scope.room.phase=phase;f.scope.syncCollaborationAlert();
    assert.equal(f.scope.postgameAttention(),null);assert.ok(!classes.has('needs-postgame-action'));
  }
  f.scope.room=null;f.scope.syncCollaborationAlert();assert.ok(!classes.has('needs-postgame-action'));
});
test('top and bottom postgame confirmations share one action and remain judge-only',()=>{
  const f=fixture();
  for(const location of ['top','bottom'])assert.match(f.scope.postgameStartMarkup(location),/data-action="prepare_settlement"/);
  f.scope.isJudge=()=>false;
  assert.equal(f.scope.postgameStartMarkup('top'),'');assert.equal(f.scope.postgameStartMarkup('bottom'),'');
});
test('postgame final check uses the fresh server projection rather than stale ready state',async()=>{
  const f=fixture(progress('approved'));
  f.scope.nextRoom={...structuredClone(f.scope.room),current:{...f.scope.room.current,postgamePreparation:progress()}};
  await f.scope.openPostgameStartDialog();
  assert.equal(f.calls.length,0);assert.equal(f.reads.length,1);assert.equal(f.dialog.showCount,1);
  assert.match(f.dialog.innerHTML,/青禾/);assert.match(f.dialog.innerHTML,/skipConfirmed/);
});
test('ready and unnecessary postgame abilities enter settlement without another acknowledgement',async()=>{
  for(const status of ['approved','unnecessary']){
    const f=fixture(progress(status));await f.scope.openPostgameStartDialog();
    assert.equal(f.calls.length,1);assert.equal(f.calls[0].type,'prepare_settlement');assert.equal(f.dialog.showCount,0);
  }
});
test('a missing postgame declaration requires an explicit acknowledgement and sends exact missing IDs',async()=>{
  const f=fixture();await f.scope.submitPostgameStart(skipForm());
  assert.equal(f.reads.length,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0].type,'prepare_settlement');
  assert.deepEqual(plain(f.calls[0].payload),{skipPostgamePlayerIds:['a']});assert.equal(f.dialog.closeCount,1);
});
test('postgame pending confirmations cannot be skipped',async()=>{
  const f=fixture(progress('pending'));await f.scope.openPostgameStartDialog();
  assert.equal(f.calls.length,0);assert.match(f.dialog.innerHTML,/等待裁判确认/);
  assert.doesNotMatch(f.dialog.innerHTML,/name="skipConfirmed"|type="submit"/);
});
test('an otherwise ready projection still respects collaboration, combat and score evidence blockers',async()=>{
  const cases=[
    {skills:[{id:'pending-during',status:'pending'}]},
    {damageReports:[{id:'damage',status:'pending'}]},
    {combatReports:[{id:'kill',status:'pending'}]},
    {skills:[{id:'screenshot',status:'approved',collaboration:{playerIds:['a'],completedPlayerIds:[],requireEvidence:true},replies:[]}]},
    {skills:[{id:'help',status:'approved',collaboration:{playerIds:['a'],completedPlayerIds:[]}}]},
    {skills:[{id:'viper',status:'approved',executionStatus:'awaiting_target'}]},
    {missingEliminationIds:['a']},
    {rankings:['a',null,null,null,null,null,null,null]},
    {god:{borrowedRoleId:6,boundPlayerId:null}},
  ];
  for(const current of cases){
    const f=fixture(progress('approved'));Object.assign(f.scope.room.current,current);
    await f.scope.openPostgameStartDialog();assert.equal(f.calls.length,0,JSON.stringify(current));
    assert.doesNotMatch(f.dialog.innerHTML,/name="skipConfirmed"|type="submit"/);
  }
});
test('a newly pending request invalidates an existing skip dialog',async()=>{
  const f=fixture();f.scope.nextRoom={...structuredClone(f.scope.room),current:{...f.scope.room.current,postgamePreparation:progress('pending')}};
  await f.scope.submitPostgameStart(skipForm());
  assert.equal(f.calls.length,0);assert.ok(f.messages.some(message=>message.error));
  assert.match(f.dialog.innerHTML,/等待裁判确认/);assert.doesNotMatch(f.dialog.innerHTML,/name="skipConfirmed"|type="submit"/);
});
test('a changed postgame waiting list requires a new explicit acknowledgement',async()=>{
  const f=fixture(),changed=progress();changed.waitingIds=['b'];changed.participants[0]={id:'b',name:'云川',kind:'player',required:true,status:'waiting'};
  f.scope.nextRoom={...structuredClone(f.scope.room),current:{...f.scope.room.current,postgamePreparation:changed}};
  await f.scope.submitPostgameStart(skipForm());
  assert.equal(f.calls.length,0);assert.ok(f.messages.some(message=>message.error));assert.match(f.dialog.innerHTML,/云川/);
  assert.doesNotMatch(f.dialog.innerHTML,/青禾/);
});
test('busy, a player view, unchecked skip, and a stale room or round cannot write settlement',async()=>{
  const f=fixture();f.scope.busy=true;await f.scope.openPostgameStartDialog();assert.equal(f.reads.length,0);
  f.scope.busy=false;f.scope.isJudge=()=>false;await f.scope.openPostgameStartDialog();await f.scope.submitPostgameStart(skipForm());assert.equal(f.reads.length,0);
  f.scope.isJudge=()=>true;const unchecked=skipForm();unchecked.elements.skipConfirmed.checked=false;await f.scope.submitPostgameStart(unchecked);
  assert.equal(f.reads.length,0);await f.scope.submitPostgameStart(skipForm(['a'],{room:'other'}));
  await f.scope.submitPostgameStart(skipForm(['a'],{round:'2'}));assert.equal(f.calls.length,0);assert.equal(f.reads.length,0);
});
test('a phase or round change during the refresh cannot confirm a different round',async()=>{
  for(const change of [{phase:'settlement'},{roundNumber:2}]){
    const f=fixture();f.scope.nextRoom={...structuredClone(f.scope.room),...change};
    await f.scope.submitPostgameStart(skipForm());assert.equal(f.calls.length,0);assert.ok(f.dialog.closeCount>0);
  }
});
test('double clicking the final check shares a single in-flight refresh',async()=>{
  const f=fixture(progress('approved'));let release;
  const pending=new Promise(resolve=>{release=resolve;});f.scope.beforeRead=()=>pending;
  const first=f.scope.openPostgameStartDialog();await f.scope.openPostgameStartDialog();
  assert.equal(f.reads.length,1);assert.equal(f.calls.length,0);release();await first;
  assert.equal(f.calls.length,1);assert.equal(f.scope.busy,false);
});
test('server read failures keep the phase and do not dispatch a settlement action',async()=>{
  const f=fixture(progress('approved'));f.scope.beforeRead=()=>{throw new Error('读取失败');};
  await f.scope.openPostgameStartDialog();assert.equal(f.calls.length,0);assert.equal(f.scope.room.phase,'postgame');
  assert.ok(f.messages.some(message=>message.error));assert.equal(f.scope.busy,false);
});
test('opening final check cannot cross a round or a revoked judge identity during refresh',async()=>{
  const round=fixture(progress('approved'));round.scope.nextRoom={...structuredClone(round.scope.room),roundNumber:2};
  await round.scope.openPostgameStartDialog();assert.equal(round.calls.length,0);
  const identity=fixture(progress('approved'));identity.scope.beforeRead=()=>{identity.scope.isJudge=()=>false;};
  await identity.scope.openPostgameStartDialog();assert.equal(identity.calls.length,0);assert.equal(identity.scope.busy,false);
});
test('an incomplete action creates a hard blocker after a skip dialog was opened',async()=>{
  const f=fixture();f.scope.nextRoom={...structuredClone(f.scope.room),current:{...f.scope.room.current,combatReports:[{id:'kill',status:'pending'}]}};
  await f.scope.submitPostgameStart(skipForm());assert.equal(f.calls.length,0);
  assert.ok(f.messages.some(message=>message.error));assert.match(f.dialog.innerHTML,/击杀登记/);
  assert.doesNotMatch(f.dialog.innerHTML,/name="skipConfirmed"|type="submit"/);
});

function lineupFixture(){
  const f=fixture(),players=Array.from({length:8},(_,index)=>({id:`p${index+1}`,name:`局后选手${index+1}`,number:index+1,seat:index+1}));
  const statuses=['approved','approved','unnecessary','waiting','pending','approved','unnecessary','unnecessary'];
  const animals=[6,20,3,2,6,6,10,11];
  const participants=players.map((player,index)=>({...player,kind:'player',required:['waiting','pending','approved'].includes(statuses[index])&&index!==1,status:statuses[index]}));
  f.scope.room.players=players;f.scope.room.current.rankings=players.map(player=>player.id);
  f.scope.room.current.picks=Object.fromEntries(players.map((player,index)=>[player.id,animals[index]]));
  f.scope.room.current.postgamePreparation={participants,waitingIds:['p4'],pendingCount:1,ready:false};
  Object.assign(f.scope,{
    myPlayer:()=>null,eliminationRecording:null,arenaPinnedFlips:new Set(),arenaHoveredFlips:new Set(),
    roleById:id=>({id,name:id===20?'熊猫':`动物${id}`,skill:id===20?'团宠':'局后技能',effect:'技能摘要',rules:'完整技能规则'}),
    lineupSkillState:(id,effective)=>{const status=statuses[players.findIndex(player=>player.id===id)];return {status:status==='waiting'?'idle':status==='unnecessary'?'not-required':status,effective,label:id==='p2'?'已生效':({waiting:'等待发动',pending:'待裁判确认',approved:'已经发动',unnecessary:'无需发动'})[status],detail:''};},
    playerNameMarkup:player=>`<strong>${player.name}</strong>`,playerById:id=>players.find(player=>player.id===id),
    skillActorName:request=>request.actorType==='god'?'上帝':f.scope.playerName(request.playerId),
  });
  const lineupStart=source.indexOf('function nextEliminationRank('),lineupEnd=source.indexOf('function draftAnimalMarkup(',lineupStart);
  runInContext(source.slice(lineupStart,lineupEnd),createContext(f.scope));
  return {...f,players,cards:()=>[...f.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)].map(match=>match[0])};
}
test('all postgame cards retain ranks and flip details while only the winner keeps the winner color state',()=>{
  const f=lineupFixture(),cards=f.cards();assert.equal(cards.length,8);
  for(const [index,card] of cards.entries()){
    assert.match(card,/is-postgame-lineup/);assert.match(card,new RegExp(`第 ${index+1} 名`));
    assert.match(card,/data-flip-stage/);assert.match(card,/data-flip-control/);
    assert.doesNotMatch(card,/data-action="(?:record-elimination|edit-elimination)"/);
    if(index===0)assert.match(card,/is-lineup-winner/);else assert.doesNotMatch(card,/is-lineup-winner/);
  }
});
test('unsubmitted postgame skills rise with an amber cue while completed and unnecessary skills sink',()=>{
  const f=lineupFixture(),cards=f.cards();
  assert.match(cards[3],/is-lineup-raised/);assert.match(cards[3],/needs-postgame-skill/);assert.match(cards[3],/is-pregame-waiting/);
  for(const index of [0,1,2,5,6,7]){
    assert.match(cards[index],/is-lineup-sunk/);assert.doesNotMatch(cards[index],/needs-postgame-skill|is-pregame-waiting|is-pregame-pending/);
  }
  assert.match(cards[4],/is-pregame-pending/);assert.doesNotMatch(cards[4],/is-pregame-waiting/);
  f.scope.myPlayer=()=>f.players[3];const own=f.cards();assert.match(own[3],/data-action="open-skill"/);
  for(const [index,card] of own.entries())if(index!==3)assert.doesNotMatch(card,/data-action="open-skill"/);
});
test('panda stays automatically effective and exposes a correct judge-only simultaneous-elimination action',()=>{
  const f=lineupFixture();f.scope.room.current.skills=[
    {id:'panda-passive',playerId:'p2',roleId:20,status:'approved',automatic:true,payload:{simultaneousPlayerIds:['p3']}},
    {id:'parrot-copy',playerId:'p3',roleId:7,kind:'copy',status:'approved',payload:{copiedRoleId:20}},
    {id:'parrot-use',playerId:'p3',roleId:7,kind:'use',status:'approved',payload:{copiedRoleId:20}},
    {id:'pending-panda',playerId:'p4',roleId:20,status:'pending',payload:{}},
  ];
  assert.match(f.cards()[1],/已生效/);assert.doesNotMatch(f.cards()[1],/等待发动|needs-postgame-skill/);
  const markup=f.scope.postgamePandaMarkup();assert.match(markup,/登记同时出局/);
  assert.match(markup,/data-request="panda-passive"/);assert.match(markup,/data-request="parrot-use"/);
  assert.match(markup,/已登记同时出局：局后选手3/);assert.doesNotMatch(markup,/data-request="(?:parrot-copy|pending-panda)"/);
  f.scope.room.current.postgamePreparation.pandaReviews=[{requestId:'panda-passive',status:'pending'}];
  const pending=f.scope.postgamePandaMarkup();assert.match(pending,/同回合淘汰仍按名次/);assert.doesNotMatch(pending,/尚未证明|核对同轮先后/);
  f.scope.room.phase='settlement';assert.match(f.scope.postgamePandaMarkup(),/登记同时出局/);
  f.scope.isJudge=()=>false;assert.equal(f.scope.postgamePandaMarkup(),'');
  f.scope.isJudge=()=>true;f.scope.room.phase='finished';assert.equal(f.scope.postgamePandaMarkup(),'');
  f.scope.isJudge=()=>true;f.scope.room.phase='playing';assert.equal(f.scope.postgamePandaMarkup(),'');
});

test('settlement skill center includes the optional panda action for judges and keeps finished history read-only',()=>{
  const f=lineupFixture();f.scope.room.current.skills=[{id:'panda',playerId:'p2',roleId:20,status:'approved',payload:{}}];
  Object.assign(f.scope,{settlementRevealed:()=>true,publicSkillRecordsMarkup:()=>'<section>公开记录</section>',postgameCombatChecksMarkup:()=>'',skillBattleLedgerMarkup:()=>''});
  const start=source.indexOf('function skillCenterMarkup('),end=source.indexOf('function skunkRoundKey(',start);
  runInContext(source.slice(start,end),createContext(f.scope));
  f.scope.room.phase='settlement';assert.match(f.scope.skillCenterMarkup(),/公开记录.*登记同时出局/s);
  f.scope.isJudge=()=>false;assert.equal(f.scope.skillCenterMarkup(),'<section>公开记录</section>');
  f.scope.isJudge=()=>true;f.scope.room.phase='finished';assert.equal(f.scope.skillCenterMarkup(),'<section>公开记录</section>');
});

test('postgame blockers use the server settlement evidence count before final preparation',()=>{
  const f=fixture({...progress('unnecessary'),settlementPendingCount:2,settlementReady:false,ready:false});
  assert.ok(f.scope.postgameBlockers().includes('2 项结算证据尚待裁判复核'));
});
