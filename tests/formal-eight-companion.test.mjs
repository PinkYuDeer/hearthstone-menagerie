import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { formalGameCoverage } from '../lib/formal-game-coverage.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';
import { projectFormalRosterStatus } from '../lib/formal-roster-status.mjs';
import { dogSurvivalEvidence } from '../lib/formal-dog-evidence.mjs';
import { fillBetaTestSeats } from '../lib/beta-test-bots.mjs';
import { visibleRegistrationRequirement, visibleRegistrationRecord } from '../lib/formal-registration-visibility.mjs';
import { formalSkillClock, timedSkillPayload } from '../lib/formal-skill-timing.mjs';
import { validateSkillRequest } from '../lib/skills.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { DatabaseSync } from 'node:sqlite';
import { clearWebsiteRooms } from '../tools/formal-beta/reset-rooms.mjs';

function completeGame() {
  const players=Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`Test${i+1}#1000`,seat:i+1}));
  const room={id:'eight',roundNumber:1,players,current:{formalCompanion:{gameUuid:'same-game'}}};
  const bindings=Object.fromEntries(players.map((p,i)=>[i+1,p.id]));
  const deathRounds={p8:7,p7:7,p6:7,p5:7,p4:8,p3:8,p2:9};
  const battles=[];
  for(let round=1;round<=9;round++) {
    const pairs=round<=7?[[1,8],[2,7],[3,6],[4,5]]:round===8?[[1,4],[2,3]]:[[1,2]];
    for(const [a,b] of pairs) battles.push({gameRound:round,pair:[`p${a}`,`p${b}`].sort(),outcome:round<=6?'tie':'win',
      killerId:round<=6?null:`p${a}`,victimId:round<=6?null:`p${b}`,lethal:round>6,damage:round<=6?0:40,damageComplete:true,
      ownerPlayerIds:[`p${a}`,`p${b}`],evidenceFactIds:[`battle-${round}-${a}-${b}`]});
  }
  const projections=players.map((p,i)=>{
    const sessionId=`session-${i}`,journal=[];
    function event(kind,data,round,phase='combat') {
      const sequence=journal.length+1;
      journal.push({kind,factId:`${sessionId}-${sequence}`,payload:{kind,data,sequence,sessionId,gameRound:round,phase}});
    }
    event('game_started',{gameUuid:'same-game'},0,'hero_selection');
    for(let round=1;round<=(deathRounds[p.id]??9);round++) {
      event('player_snapshot',{boundary:'round_start',players:[{playerId:i+1,health:40}]},round,'recruit');
      const pairs=round<=7?[[1,8],[2,7],[3,6],[4,5]]:round===8?[[1,4],[2,3]]:[[1,2]];
      const pairing=pairs.find(pair=>pair.includes(i+1));
      if(round<=6) event('combat_result',{round,localPlayerId:i+1,opponentPlayerId:pairing.find(id=>id!==i+1),outcome:'tie',
        damageApplied:0,healthLost:0,armorLost:0,quality:'observed',issues:[],source:{kind:'combat_board_clear',evidence:'observed_both_boards_eliminated'}},round);
      event('public_combat_history',{round,mode:'solo',gameUuid:'same-game',evidence:'game_round_history',players:players.map((v,j)=>({
        playerId:j+1,opponentPlayerId:pairs.find(pair=>pair.includes(j+1))?.find(id=>id!==j+1)??null,
        damageTaken:deathRounds[v.id]===round?40:0,dead:(deathRounds[v.id]??100)<=round,diedThisRound:deathRounds[v.id]===round}))},round);
    }
    if(i===0) {
      for(let id=1;id<=8;id++) event('player_outcome',{playerId:id,placement:id,finalPlacement:id,eliminated:id!==1,
        placementStatus:'final',evidence:['stable_outcome_boundary:game_end','complete_eight_player_terminal_leaderboard']},9);
      event('player_snapshot',{boundary:'game_end',players:players.map((v,j)=>({playerId:j+1,placement:j+1,health:j?0:40}))},9);
      event('game_ended',{},9,'complete');
    }
    return {ownerPlayerId:p.id,roomId:room.id,roundNumber:1,gameUuid:'same-game',localGamePlayerId:i+1,boundSessionId:sessionId,
      identity:{status:'verified'},bindings:{...bindings},issues:[],_journal:journal};
  });
  const coverage=()=>formalGameCoverage(room,formalPlayerEvidenceStreams(room,projections),battles);
  return {room,projections,battles,coverage};
}

test('eight own streams and last surviving witness close every living round and exact deaths',()=>{
  const g=completeGame(),c=g.coverage();
  assert.equal(c.complete,true);assert.equal(c.terminalRound,9);assert.equal(c.deaths.length,7);
  assert.equal(c.deaths.find(d=>d.playerId==='p8').gameRound,7);
  assert.equal(c.players.find(p=>p.playerId==='p1').rounds.length,9);
  assert.equal(c.players.find(p=>p.playerId==='p8').rounds.length,7);
  // Replayed deliveries do not add rounds or deaths.
  g.projections[0]._journal.push(structuredClone(g.projections[0]._journal[1]));
  assert.equal(g.coverage().complete,true);
});

test('eight independent own display observations cannot establish shared game coverage or a scoring clock', () => {
  const g = completeGame(); g.room.phase = 'playing';
  const ownObservations = g.projections.map((projection, index) => ({ ...projection, gameUuid: null,
    bindings: { [index + 1]: `p${index + 1}` }, _journal: [{ kind: 'player_snapshot', factId: `own-status-${index}`,
      payload: { kind: 'player_snapshot', sequence: 1, sessionId: projection.boundSessionId,
        gameRound: index + 1, phase: 'recruit', observedAt: '2026-10-22T14:40:00Z',
        data: { players: [{ playerId: index + 1, health: 40 - index, armor: index }] } } }] }));
  const status = projectFormalRosterStatus(g.room, [], { ownObservations });
  assert.equal(status.players.filter(player => Number.isInteger(player.health)).length, 8);
  assert.equal(status.gameRound, undefined);
  assert.equal(formalGameCoverage(g.room, formalPlayerEvidenceStreams(g.room, [])).complete, false);
  assert.equal(formalSkillClock(g.room, []), null);
});

test('missing companion, recruit boundary, unknown lethal, gap and mixed game all keep completeness open',()=>{
  const changes=[
    g=>g.projections.pop(),
    g=>g.projections[2]._journal.splice(1,1),
    g=>{g.battles.find(b=>b.gameRound===7).lethal=null;},
    g=>{const p=g.projections[2];p._journal.push({kind:'coverage_gap',factId:'gap',payload:{kind:'coverage_gap',sequence:99,sessionId:p.boundSessionId,data:{}}});},
    g=>{g.projections[2].gameUuid='another-game';},
    g=>{g.battles.push({...g.battles[0],pair:['p1','p2']});},
  ];
  for(const change of changes){const g=completeGame();change(g);assert.equal(g.coverage().complete,false,change.toString());}
});

test('old corpse observations and malformed history cannot invent death round; conflicts block all-clear',()=>{
  const g=completeGame();
  g.battles=g.battles.filter(b=>b.victimId!=='p8');
  for(const p of g.projections) for(const f of p._journal) if(f.kind==='public_combat_history') {
    const row=f.payload.data.players.find(p=>p.playerId===8);row.diedThisRound=false;
  }
  let c=formalGameCoverage(g.room,formalPlayerEvidenceStreams(g.room,g.projections),g.battles);
  assert.ok(!c.deaths.some(d=>d.playerId==='p8'));assert.equal(c.complete,false);
  const fresh=completeGame();
  const h=fresh.projections[0]._journal.find(f=>f.kind==='public_combat_history'&&f.payload.gameRound===8);
  h.payload.data.players.find(p=>p.playerId===8).diedThisRound=true;
  const conflict=fresh.coverage();assert.equal(conflict.complete,false);assert.ok(conflict.conflicts.length);
  assert.ok(!conflict.deaths.some(d=>d.playerId==='p8'));
});

function dogFixture(){
  const raw=JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json',import.meta.url)));
  const group=raw.groups.find(g=>g.tavernTier===6);
  const entity={entityId:101,cardId:group.cardIds[0],cardType:'MINION',zone:'PLAY',definitionComplete:true,
    metadata:{tavernTier:6,gameBuild:raw.build,catalogBuild:raw.build,catalogVersionStatus:'build_match',catalogSourceSha256:raw.sourceSha256}};
  const source={playerId:'p1',fromRound:1,request:{id:'dog'}};
  const protection={kind:'combat_start_protection',factId:'protection',payload:{gameRound:3,phase:'combat',data:{trigger:'combat_setup_complete',
    quality:'observed_setup_boundary',players:[{playerId:1,health:5,armor:0,immune:false,iceBlock:false,damageCapEnabled:true,damageCap:15,evidence:['observed']} ]}}};
  const board={kind:'board_snapshot',factId:'board',payload:{gameRound:3,phase:'combat',data:{trigger:'combat_setup_complete',localPlayerId:1,
    opponentPlayerId:2,opponentBoardComplete:true,opponentBoard:[entity],players:[{playerId:2,tavernTier:6}]}}};
  const stream={bindings:{1:'p1',2:'p2'},journal:[protection,board]};
  const battle={gameRound:3,pair:['p1','p2'],outcome:'win',killerId:'p1',victimId:'p2',evidenceFactIds:['battle'],ownerPlayerIds:['p1']};
  return {source,stream,battle,protection:protection.payload.data.players[0],board:board.payload.data};
}
test('dog positive requires explicit no Ice Block, no immunity, known cap, known complete board and survival',()=>{
  let f=dogFixture();assert.equal(dogSurvivalEvidence(f.source,[f.stream],[f.battle]).length,1);
  for(const mutate of [
    f=>{f.protection.iceBlock=true;},f=>{delete f.protection.iceBlock;},f=>{f.protection.immune=true;},
    f=>{f.protection.damageCap=4;},f=>{f.protection.health=20;},f=>{delete f.protection.damageCapEnabled;},
    f=>{delete f.board.opponentBoardComplete;},f=>{f.board.opponentBoard[0].metadata.tavernTier=7;},
    f=>{f.board.opponentBoard[0].metadata.catalogVersionStatus='fallback';},
    f=>{Object.assign(f.battle,{outcome:'loss',killerId:'p2',victimId:'p1',lethal:true,damage:10,damageComplete:true});},
    f=>{const other=structuredClone(f.stream);other.journal[0].payload.data.players[0].iceBlock=true;f.stream.journal.push(other.journal[0]);},
  ]){f=dogFixture();mutate(f);assert.equal(dogSurvivalEvidence(f.source,[f.stream],[f.battle]).length,0,mutate.toString());}
});

function judgeRoom(){
  const engine=new TournamentEngine({}, {formalSettlementGuard(){},betaTestRoomsEnabled:true,fullCompanionTestOnly:true,randomInt:()=>0});
  const judge=engine.createSession({name:'Judge#1000',role:'judge'}),player=engine.createSession({name:'Player#1000',role:'player'});
  const roomId=engine.createRoom(judge.token,{title:'Eight-companion'}).id;
  return {engine,judge,player,roomId,get room(){return engine.getPrivateRoom(roomId);}};
}
test('only referee creates the single test type without flags, with optional in-room bot fill',()=>{
  const f=judgeRoom();assert.equal(f.room.betaTest.fullCompanionTest,true);assert.equal(f.room.players.length,0);
  assert.equal(f.engine.isJudge(f.room,f.engine.sessions[f.judge.token]),true);
  assert.throws(()=>f.engine.createRoom(f.player.token,{title:'Other',settings:{betaTest:false}}),e=>e.status===403);
  assert.throws(()=>fillBetaTestSeats(f.engine,f.room,f.judge),e=>e.status===409);
  f.engine.action(f.roomId,f.player.token,{type:'join',seat:1,revision:f.room.revision});
  assert.throws(()=>fillBetaTestSeats(f.engine,f.room,f.player),e=>e.status===403);
  assert.equal(fillBetaTestSeats(f.engine,f.room,f.judge).playerIds.length,7);
  assert.equal(f.room.players.filter(p=>!p.testBot).length,1);assert.equal(f.room.judgeName,'Judge#1000');
});
test('eight real seats remain real and bot fill is idempotent',()=>{
  const f=judgeRoom();
  for(let i=1;i<=8;i++){const p=f.engine.createSession({role:'player',name:`Seat${i}#1000`});f.engine.action(f.roomId,p.token,{type:'join',seat:i,revision:f.room.revision});}
  assert.equal(fillBetaTestSeats(f.engine,f.room,f.judge).playerIds.length,0);
  assert.ok(f.room.players.every(p=>!p.testBot));
});

test('registration projection clips shared tasks and final records to self, judge sees all, observer none',()=>{
  const task={shared:true,missingPlayerIds:['p1','p2'],registrationForms:[{fields:[{name:'playerId',type:'player_id'}]}]};
  assert.deepEqual(visibleRegistrationRequirement(task,{playerId:'p1'}).missingPlayerIds,['p1']);
  assert.equal(visibleRegistrationRequirement(task,{playerId:'p3'}),null);
  assert.equal(visibleRegistrationRequirement({playerId:'p2',secret:'private'},{playerId:'p1'}),null);
  assert.deepEqual(visibleRegistrationRequirement(task,{isJudge:true}).missingPlayerIds,['p1','p2']);
  assert.equal(visibleRegistrationRequirement(task,{}),null);
  const record={type:'final_placements_complete',payload:{placements:[{playerId:'p1',rank:1},{playerId:'p2',rank:2}]}};
  assert.equal(visibleRegistrationRecord(record,{playerId:'p1'}).payload.placements.length,1);
  assert.equal(visibleRegistrationRecord(record,{isJudge:true}).payload.placements.length,2);
  assert.equal(visibleRegistrationRecord(record,{}),null);
});

test('observed round defaults next round, permits later scheduling, and rejects stale/past/wrong phase',()=>{
  const g=completeGame();g.room.settings={scheduledSkillRounds:true};
  // Keep one verified living source at round three; skill choices never advance it.
  const p=g.projections[0];p._journal=p._journal.filter(f=>f.payload.gameRound<=3);
  const proof=p._journal.findLast(f=>f.kind==='player_snapshot');proof.payload.phase='combat';
  const streams=[p];
  assert.equal(formalSkillClock(g.room,streams).gameRound,3);
  for(const role of [8,9,10]) {
    assert.deepEqual(timedSkillPayload(g.room,role,{},streams),{gameRound:3,effectiveRound:4});
    assert.deepEqual(timedSkillPayload(g.room,role,{effectiveRound:6},streams),{gameRound:3,effectiveRound:6});
    for(const payload of [{effectiveRound:3},{effectiveRound:2},{gameRound:2,effectiveRound:4}])
      assert.throws(()=>timedSkillPayload(g.room,role,payload,streams),e=>e.status===409);
  }
  proof.payload.phase='recruit';
  assert.throws(()=>timedSkillPayload(g.room,8,{},streams),e=>e.status===409);
  assert.throws(()=>timedSkillPayload(g.room,1,{},streams),e=>e.status===409);
  assert.throws(()=>timedSkillPayload(g.room,8,{},[]),e=>e.status===409);
  proof.payload.gameRound=10;proof.payload.phase='recruit';
  assert.deepEqual(timedSkillPayload(g.room,1,{},streams),{gameRound:10});
});

test('scheduled request validation preserves actual declaration round rather than pretending it was declared later',()=>{
  for(const roleId of [8,9,10]){
    const room={workflowVersion:2,phase:'playing',roundNumber:1,settings:{scheduledSkillRounds:true},
      players:Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`Seat${i}`,seat:i+1})),
      current:{picks:{p1:roleId,p2:5},skills:[],rankings:Array(8).fill(null),god:{}}};
    const result=validateSkillRequest(room,{playerId:'p1',roleId,payload:{gameRound:3,effectiveRound:6}});
    assert.equal(result.payload.gameRound,3);assert.equal(result.payload.effectiveRound,6);
  }
});

test('execution evidence is authority-only, scoped to the actual recipient, and never creates a receipt',()=>{
  const f=judgeRoom();
  for(let i=1;i<=8;i++){const p=f.engine.createSession({role:'player',name:`Execution${i}#1000`});f.engine.action(f.roomId,p.token,{type:'join',seat:i,revision:f.room.revision});}
  const ids=f.room.players.map(p=>p.id),owner=f.room.players[0];
  f.room.phase='playing';f.room.settings.scheduledSkillRounds=false;
  f.room.current.picks=Object.fromEntries(ids.map((id,i)=>[id,i?5:8]));
  f.engine.action(f.roomId,owner.sessionToken,{type:'request_skill',payload:{gameRound:2,effectiveRound:3},revision:f.room.revision});
  f.engine.acceptFormalDeclarations(f.roomId);
  const request=f.room.current.skills.find(s=>s.playerId===owner.id);
  const payload={type:'record_formal_execution_evidence',requestId:request.id,playerId:ids[0],gameRound:3,
    requirement:'do_not_upgrade_tavern',verdict:'satisfied',details:{windowClosed:true}};
  assert.throws(()=>f.engine.action(f.roomId,owner.sessionToken,{...payload,revision:f.room.revision}),e=>e.status===403);
  f.engine.applyCompanionAction(f.roomId,payload);
  const actual=f.room.current.skills.find(s=>s.id===request.id);
  assert.equal(actual.collaboration.acknowledgedPlayerIds.length,0);
  assert.equal(actual.collaboration.completedAt,null);
  assert.equal(actual.executionConfirmed,undefined);
  assert.equal(f.room.current.formalExecutionEvidence.length,1);
  f.engine.applyCompanionAction(f.roomId,payload);assert.equal(f.room.current.formalExecutionEvidence.length,1);
  for(const bad of [{...payload,gameRound:2},{...payload,playerId:'outsider'},{...payload,verdict:'violation'}])
    assert.throws(()=>f.engine.applyCompanionAction(f.roomId,bad));
});

test('actual animal projection merges eight perspectives through the last witness and closes owl only with all rounds',()=>{
  const g=completeGame();
  Object.assign(g.room,{phase:'postgame',workflowVersion:2});
  Object.assign(g.room.current,{picks:{p1:23},skills:[{id:'owl',roleId:23,playerId:'p1',kind:'use',status:'approved',payload:{gameRound:6}}],
    rankings:g.room.players.map(p=>p.id),battleReports:[],combatEvents:[],damageReports:[],postgameCombatChecks:[],eliminationRounds:{},god:{}});
  const result=projectFormalAnimalAutomation({room:g.room,projections:g.projections});
  assert.equal(result.sharedPlayerFacts.gameCoverage.complete,true);
  assert.equal(result.proposals.filter(p=>p.type==='record_skill_battle').length,8);
  assert.ok(!result.requirements.some(r=>r.roleId===23&&r.kind==='manual_completion'));
  g.projections[0]._journal=g.projections[0]._journal.filter(f=>!(f.kind==='combat_result'&&f.payload.gameRound===3));
  // Another living companion still provides that actual battle.
  assert.equal(projectFormalAnimalAutomation({room:g.room,projections:g.projections}).sharedPlayerFacts.gameCoverage.complete,true);
  for(const p of g.projections) p._journal=p._journal.filter(f=>!(f.kind==='combat_result'&&f.payload.gameRound===3));
  assert.equal(projectFormalAnimalAutomation({room:g.room,projections:g.projections}).sharedPlayerFacts.gameCoverage.complete,false);
});

test('room reset removes live/archive rooms and associated states while preserving accounts, sessions and delivery audit',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`CREATE TABLE rooms(id TEXT,state TEXT);CREATE TABLE account_match_history(room_id TEXT,state TEXT);
      CREATE TABLE formal_companion_sessions(room_id TEXT);CREATE TABLE accounts(id TEXT);CREATE TABLE sessions(token TEXT);
      CREATE TABLE formal_companion_deliveries(id TEXT);INSERT INTO rooms VALUES('old','{}');
      INSERT INTO account_match_history VALUES('archived','{}');INSERT INTO formal_companion_sessions VALUES('old');
      INSERT INTO accounts VALUES('keep');INSERT INTO sessions VALUES('keep');INSERT INTO formal_companion_deliveries VALUES('audit');`);
    const result=clearWebsiteRooms(db);assert.equal(result.counts.rooms,1);
    for(const table of ['rooms','account_match_history','formal_companion_sessions']) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,0);
    for(const table of ['accounts','sessions','formal_companion_deliveries']) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,1);
  }finally{db.close();}
});


test('real player and symbiosis submission both use trusted clock and reject retroactive scheduling', () => {
  for(const god of [false,true]) for(const roleId of [8,9,10]) {
    const f=judgeRoom();
    for(let i=1;i<=8;i++){const p=f.engine.createSession({role:'player',name:`Timing${i}#1000`});f.engine.action(f.roomId,p.token,{type:'join',seat:i,revision:f.room.revision});}
    const owner=f.room.players[0], clock={kind:'round_changed',factId:'clock-fact',payload:{kind:'round_changed',sequence:1,sessionId:'clock',gameRound:8,phase:'combat',data:{round:8}}};
    const projection={ownerPlayerId:owner.id,localGamePlayerId:1,boundSessionId:'clock',identity:{status:'verified'},bindings:{1:owner.id},issues:[],_journal:[clock]};
    f.engine.formalGameProjections=()=>[projection];
    f.room.phase='playing';f.room.current.picks=Object.fromEntries(f.room.players.map((p,i)=>[p.id,god||i?5:roleId]));
    Object.assign(f.room.current.god,{boundPlayerId:owner.id,borrowedRoleId:roleId,effectStartRound:9,boundAtGameRound:8});
    const action=payload=>f.engine.action(f.roomId,god?f.judge.token:owner.sessionToken,{type:god?'request_god_skill':'request_skill',payload,revision:f.room.revision});
    for(const payload of [{effectiveRound:8},{gameRound:7,effectiveRound:9}]) assert.throws(()=>action(payload),e=>e.status===409);
    action({effectiveRound:10});
    const request=f.room.current.skills.at(-1);
    assert.equal(request.payload.gameRound,8);assert.equal(request.payload.effectiveRound,10);
    clock.payload.gameRound=9;clock.payload.data.round=9;clock.payload.phase='recruit';
    assert.throws(()=>action({effectiveRound:10}),e=>e.status===409);
  }
});


test('a capture interruption invalidates old timing without disabling another healthy source', () => {
  const g=completeGame(); g.room.settings={scheduledSkillRounds:true};
  const p=g.projections[0];p._journal=p._journal.filter(f=>f.payload.gameRound<=3);
  const last=p._journal.at(-1), clock=structuredClone(last);
  Object.assign(clock,{kind:'round_changed',factId:'clock'});
  clock.payload={kind:'round_changed',sessionId:p.boundSessionId,sequence:last.payload.sequence+1,gameRound:3,phase:'combat',data:{round:3}};
  const gap=structuredClone(clock);gap.kind='coverage_gap';gap.factId='gap';gap.payload.kind='coverage_gap';gap.payload.sequence++;gap.payload.data={reason:'log_file_truncated'};
  p._journal.push(clock,gap);
  assert.equal(formalSkillClock(g.room,[p]),null);
  assert.throws(()=>timedSkillPayload(g.room,8,{},[p]),e=>e.status===409);
  const other=g.projections[1];other._journal=other._journal.filter(f=>f.payload.gameRound<=4);
  assert.equal(formalSkillClock(g.room,[p,other]).gameRound,4);
  assert.throws(()=>timedSkillPayload(g.room,8,{},[p,other]),e=>e.status===409);
  other._journal.find(f=>f.kind==='player_snapshot'&&f.payload.gameRound===4).payload.phase='combat';
  assert.deepEqual(timedSkillPayload(g.room,8,{},[p,other]),{gameRound:4,effectiveRound:5});
  const recovered=structuredClone(clock);recovered.factId='recovered';recovered.payload.sequence=gap.payload.sequence+1;
  recovered.payload.gameRound=4;recovered.payload.data.round=4;
  p._journal.push(recovered);
  assert.deepEqual(timedSkillPayload(g.room,8,{},[p]),{gameRound:4,effectiveRound:5});
});
