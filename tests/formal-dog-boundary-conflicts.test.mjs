import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dogSurvivalEvidence, dogExecutionCoverage } from '../lib/formal-dog-evidence.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';

const catalog=JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json',import.meta.url),'utf8'));
const card=(tier,entityId=101)=>({entityId,cardId:catalog.groups.find(group=>group.tavernTier===tier).cardIds[0],
  cardType:'MINION',zone:'PLAY',definitionComplete:true,metadata:{tavernTier:tier,gameBuild:catalog.build,
    catalogBuild:catalog.build,catalogVersionStatus:'build_match',catalogSourceSha256:catalog.sourceSha256}});

function fixture() {
  const protection={kind:'combat_start_protection',factId:'protection',payload:{gameRound:3,phase:'combat',data:{
    trigger:'combat_setup_complete',quality:'observed_setup_boundary',players:[{playerId:1,health:5,armor:0,
      immune:false,iceBlock:false,damageCapEnabled:true,damageCap:15,evidence:['observed']}]}}};
  const board={kind:'board_snapshot',factId:'board',payload:{gameRound:3,phase:'combat',data:{
    trigger:'combat_setup_complete',localPlayerId:1,opponentPlayerId:2,opponentBoardComplete:true,
    opponentBoard:[card(6)],players:[{playerId:2,tavernTier:1}]}}};
  const stream={projection:{ownerPlayerId:'p1'},bindings:{1:'p1',2:'p2'},journal:[protection,board]};
  const battle={gameRound:3,pair:['p1','p2'],outcome:'win',killerId:'p1',victimId:'p2',lethal:false,
    damage:3,damageComplete:true,evidenceFactIds:['battle'],ownerPlayerIds:['p1']};
  const source={playerId:'p1',fromRound:1,request:{id:'dog'}};
  return {source,stream,streams:[stream],battle,battles:[battle],protection,board,
    positive(){return dogSurvivalEvidence(source,this.streams,this.battles);},
    coverage(){return dogExecutionCoverage(source,this.streams,this.battles);}};
}

function otherView(f,{tier=6,mirrored=false,protection=true}={}) {
  const stream=structuredClone(f.stream);
  stream.projection.ownerPlayerId='p2';
  stream.journal.forEach(fact=>{fact.factId=`other-${fact.factId}`;});
  if (!protection) stream.journal=stream.journal.filter(fact=>fact.kind!=='combat_start_protection');
  const data=stream.journal.find(fact=>fact.kind==='board_snapshot').payload.data;
  data.opponentBoard=[card(tier,901)];
  if (mirrored) {
    data.localPlayerId=2;data.opponentPlayerId=1;
    data.friendlyBoard=data.opponentBoard;data.friendlyBoardComplete=data.opponentBoardComplete;
    delete data.opponentBoard;delete data.opponentBoardComplete;
  }
  return stream;
}

for (const reversed of [false,true]) for (const sameStream of [false,true]) {
  test(`dog leaves contradictory complete opening boards unresolved (${sameStream?'one stream':'two streams'}, ${reversed?'weak first':'strong first'})`,()=>{
    const f=fixture(),other=otherView(f,{tier:1,mirrored:!sameStream});
    if (sameStream) {
      const weaker=other.journal.find(fact=>fact.kind==='board_snapshot');
      f.stream.journal=reversed?[weaker,...f.stream.journal]:[...f.stream.journal,weaker];
    } else f.streams=reversed?[other,f.stream]:[f.stream,other];
    const before=structuredClone(f.streams);
    assert.deepEqual(f.positive(),[]);
    assert.deepEqual(f.coverage(),{complete:false,assessedRounds:[]});
    assert.deepEqual(f.streams,before,'reconciliation must not mutate captured evidence');
  });
}

test('dog reconciles equivalent mirrored multisets and retains all proof witnesses',()=>{
  const f=fixture();
  f.board.payload.data.opponentBoard=[card(6,101),card(1,102)];
  const other=otherView(f,{mirrored:true});
  other.journal[1].payload.data.friendlyBoard=[card(1,902),card(6,901)];
  f.streams.push(other);
  const [proof]=f.positive();
  assert.equal(f.positive().length,1);
  assert.deepEqual(proof.evidenceFactIds,['battle','board','other-board','other-protection','protection']);
  assert.deepEqual(proof.ownerPlayerIds,['p1','p2']);
  assert.deepEqual(f.coverage(),{complete:true,assessedRounds:[3]});
  f.streams.reverse();
  assert.deepEqual(f.positive(),[proof]);
});

test('dog combines protection and complete board from independent trusted streams',()=>{
  const f=fixture(),other=otherView(f,{protection:false,mirrored:true});
  f.stream.journal=[f.protection];f.streams.push(other);
  assert.equal(f.positive().length,1);
  assert.deepEqual(f.positive()[0].evidenceFactIds,['battle','other-board','protection']);
});

test('a preceding incomplete board does not hide the complete opening view',()=>{
  const f=fixture(),partial=structuredClone(f.board);
  partial.factId='partial';partial.payload.data.opponentBoardComplete=false;
  partial.payload.data.opponentBoard=[card(1)];
  f.stream.journal.unshift(partial);
  assert.equal(f.positive().length,1);
  f.stream.journal=f.stream.journal.filter(fact=>fact!==f.board);
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
});

test('same-damage but different complete card multisets remain conflicting evidence',()=>{
  const f=fixture(),other=otherView(f);
  f.board.payload.data.opponentBoard=[card(6)];
  other.journal[1].payload.data.opponentBoard=[card(1),card(5,902)];
  f.streams.push(other);
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
});

for (const field of ['immune','iceBlock','health','armor','damageCap','damageCapEnabled']) {
  test(`conflicting opening ${field} blocks both dog success and no-trigger coverage`,()=>{
    const f=fixture(),other=otherView(f),p=other.journal[0].payload.data.players[0];
    p[field]=({immune:true,iceBlock:true,health:20,armor:4,damageCap:4,damageCapEnabled:false})[field];
    f.streams.push(other);
    for (const streams of [f.streams,f.streams.toReversed()]) {
      assert.deepEqual(dogSurvivalEvidence(f.source,streams,f.battles),[]);
      assert.equal(dogExecutionCoverage(f.source,streams,f.battles).complete,false);
    }
  });
}

test('a ghost round closes coverage without earning survival credit against a real opponent',()=>{
  const f=fixture();f.battle.ghostPlayerIds=['p2'];
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,true);
  f.stream.journal=[];
  assert.equal(f.coverage().complete,true);
});

test('only the combat setup boundary may prove an opening board or protection',()=>{
  for (const change of [
    f=>{f.board.payload.phase='recruit';},
    f=>{f.board.payload.data.trigger='combat_phase_start';},
    f=>{f.board.payload.gameRound=2;},
    f=>{f.protection.payload.data.quality='observed_phase_boundary';},
    f=>{f.protection.payload.data.trigger='combat_phase_start';},
    f=>{f.protection.payload.phase='recruit';},
    f=>{f.board.payload.data.opponentPlayerId=3;},
  ]) {
    const f=fixture();change(f);
    assert.deepEqual(f.positive(),[],change.toString());assert.equal(f.coverage().complete,false,change.toString());
  }
});

test('dog keeps card metadata, catalog version and complete board validation strict',()=>{
  for (const change of [
    e=>{e.metadata.catalogVersionStatus='fallback';},e=>{e.metadata.gameBuild='unknown';},
    e=>{e.metadata.catalogBuild='253932';},e=>{e.metadata.catalogSourceSha256='wrong';},
    e=>{e.metadata.tavernTier=7;},e=>{delete e.metadata.tavernTier;},
    e=>{e.cardId='not-in-catalog';},e=>{e.definitionComplete=false;},
    e=>{e.cardType='SPELL';},e=>{e.zone='HAND';},
  ]) {
    const f=fixture();change(f.board.payload.data.opponentBoard[0]);
    assert.deepEqual(f.positive(),[],change.toString());assert.equal(f.coverage().complete,false,change.toString());
  }
  for (const entities of [Array.from({length:8},(_,i)=>card(6,i+1)),[card(6),card(6)]]) {
    const f=fixture();f.board.payload.data.opponentBoard=entities;
    assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
  }
});

test('protection tavern tier fills the real clone-board omission with matching boundary evidence',()=>{
  const f=fixture();delete f.board.payload.data.players[0].tavernTier;
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
  f.protection.payload.data.players.push({playerId:2,tavernTier:1,evidence:['persistent_hero_life_observation']});
  assert.equal(f.positive().length,1);assert.equal(f.coverage().complete,true);
  f.board.payload.data.players[0].tavernTier=2;
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
});

test('all explicit opponent tavern tiers must agree and remain integers from one through seven',()=>{
  for (const tier of [0,8,'1',1.5]) {
    const f=fixture();f.board.payload.data.players[0].tavernTier=tier;
    assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
    f.protection.payload.data.players.push({playerId:2,tavernTier:1,evidence:['observed']});
    assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false,'a valid fallback cannot mask an invalid explicit tier');
  }
  const f=fixture();
  f.protection.payload.data.players.push({playerId:2,tavernTier:2,evidence:['observed']});
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
});

test('unknown protection is never treated as false and negative coverage needs observed evidence',()=>{
  for (const field of ['immune','iceBlock','health','armor','damageCapEnabled','evidence']) {
    const f=fixture();delete f.protection.payload.data.players[0][field];
    assert.deepEqual(f.positive(),[],field);assert.equal(f.coverage().complete,false,field);
  }
  for (const field of ['immune','iceBlock']) {
    const f=fixture();f.protection.payload.data.players[0][field]=true;
    assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,true);
  }
});

test('explicit lower cap, weak board and complete empty board provide real negative coverage',()=>{
  for (const change of [
    f=>{f.protection.payload.data.players[0].damageCap=4;f.stream.journal=[f.protection];},
    f=>{f.board.payload.data.opponentBoard=[card(1)];},
    f=>{f.board.payload.data.opponentBoard=[];},
  ]) {
    const f=fixture();change(f);
    assert.deepEqual(f.positive(),[]);assert.deepEqual(f.coverage(),{complete:true,assessedRounds:[3]});
  }
});

test('nonlethal loss needs complete, nonnegative damage strictly below the opening life',()=>{
  const f=fixture();Object.assign(f.battle,{outcome:'loss',killerId:'p2',victimId:'p1',damage:4});
  assert.equal(f.positive().length,1);
  for (const patch of [{lethal:null},{damageComplete:false},{damage:-1},{damage:5}]) {
    const original=structuredClone(f.battle);Object.assign(f.battle,patch);
    assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,false);
    Object.assign(f.battle,original);
  }
  f.battle.lethal=true;
  assert.deepEqual(f.positive(),[]);assert.equal(f.coverage().complete,true);
});

test('dog coverage assesses every relevant round rather than treating one success as a whole game',()=>{
  const f=fixture(),second=structuredClone(f.battle);second.gameRound=4;
  f.battles.push(second);
  assert.equal(f.positive().length,1);
  assert.deepEqual(f.coverage(),{complete:false,assessedRounds:[3]});
  f.source.fromRound=4;
  assert.deepEqual(f.positive(),[]);assert.deepEqual(f.coverage(),{complete:false,assessedRounds:[]});
  f.battles=[];
  assert.equal(f.coverage().complete,false,'absence of a battle is not a complete no-trigger game');
});

function completeGame() {
  const players=Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`DogSeat${i+1}#1000`,seat:i+1}));
  const room={id:'dog-complete',phase:'postgame',roundNumber:1,workflowVersion:2,players,current:{
    formalCompanion:{gameUuid:'dog-complete-game'},picks:{p1:27},
    skills:[{id:'dog',roleId:27,playerId:'p1',kind:'use',status:'approved',payload:{}}],
    rankings:players.map(p=>p.id),battleReports:[],combatEvents:[],damageReports:[],postgameCombatChecks:[],eliminationRounds:{},god:{}}};
  const bindings=Object.fromEntries(players.map((p,i)=>[i+1,p.id]));
  const deathRounds={p8:1,p7:1,p6:1,p5:1,p4:2,p3:2,p2:3};
  const pairs={1:[[1,8],[2,7],[3,6],[4,5]],2:[[1,4],[2,3]],3:[[1,2]]};
  const projections=players.map((p,i)=>{
    const sessionId=`dog-session-${i+1}`,journal=[];
    const event=(kind,data,gameRound,phase='combat')=>{
      const sequence=journal.length+1;
      journal.push({kind,factId:`${sessionId}-${sequence}`,payload:{kind,data,sequence,sessionId,gameRound,phase}});
    };
    event('game_started',{gameUuid:'dog-complete-game'},0,'hero_selection');
    for (let round=1;round<=(deathRounds[p.id]??3);round++) {
      event('player_snapshot',{boundary:'round_start',players:[{playerId:i+1,health:40,armor:0}]},round,'recruit');
      const opponent=pairs[round].find(pair=>pair.includes(i+1))?.find(id=>id!==i+1);
      if (i===0) {
        event('combat_start_protection',{trigger:'combat_setup_complete',quality:'observed_setup_boundary',players:[
          {playerId:1,health:40,armor:0,immune:false,iceBlock:false,damageCapEnabled:false,evidence:['observed']},
          {playerId:opponent,tavernTier:2,evidence:['persistent_hero_life_observation']},
        ]},round);
        event('board_snapshot',{trigger:'combat_setup_complete',localPlayerId:1,opponentPlayerId:opponent,
          opponentBoardComplete:true,opponentBoard:[card(1)],players:[{playerId:opponent,health:40}]},round);
      }
      event('public_combat_history',{round,mode:'solo',gameUuid:'dog-complete-game',evidence:'game_round_history',
        players:players.map((v,j)=>({playerId:j+1,opponentPlayerId:pairs[round].find(pair=>pair.includes(j+1))?.find(id=>id!==j+1)??null,
          damageTaken:deathRounds[v.id]===round?40:0,dead:(deathRounds[v.id]??100)<=round,diedThisRound:deathRounds[v.id]===round}))},round);
    }
    if (i===0) {
      for (let id=1;id<=8;id++) event('player_outcome',{playerId:id,placement:id,finalPlacement:id,eliminated:id!==1,
        placementStatus:'final',evidence:['stable_outcome_boundary:game_end','complete_eight_player_terminal_leaderboard']},3);
      event('player_snapshot',{boundary:'game_end',players:players.map((v,j)=>({playerId:j+1,placement:j+1,health:j?0:40}))},3);
      event('game_ended',{},3,'complete');
    }
    return {ownerPlayerId:p.id,roomId:room.id,roundNumber:1,gameUuid:'dog-complete-game',localGamePlayerId:i+1,
      boundSessionId:sessionId,identity:{status:'verified'},bindings:{...bindings},issues:[],_journal:journal};
  });
  return {room,projections,project(){return projectFormalAnimalAutomation({room,projections});}};
}

test('eight complete own logs close an actual no-trigger dog game, including protection-tier fallback',()=>{
  const g=completeGame(),output=g.project();
  assert.equal(output.sharedPlayerFacts.gameCoverage.complete,true);
  assert.ok(!output.requirements.some(item=>item.skillRequestId==='dog' && item.kind==='manual_completion'));
  assert.ok(!output.proposals.some(item=>item.type==='record_skill_battle' && item.payload.skillRequestId==='dog'));
});

test('the real animal projector records a proven dog survival without manufacturing a no-trigger fact',()=>{
  const g=completeGame(),journal=g.projections[0]._journal;
  const protection=journal.find(f=>f.kind==='combat_start_protection' && f.payload.gameRound===1);
  const board=journal.find(f=>f.kind==='board_snapshot' && f.payload.gameRound===1);
  protection.payload.data.players[0].health=5;
  board.payload.data.opponentBoard=[card(6)];
  const output=g.project(),reports=output.proposals.filter(item=>item.type==='record_skill_battle' && item.payload.skillRequestId==='dog');
  assert.equal(output.sharedPlayerFacts.gameCoverage.complete,true);
  assert.equal(reports.length,1);
  assert.deepEqual(reports[0].payload,{skillRequestId:'dog',gameRound:1,opponentId:'p8',killable:true,hasIceBlock:false,survived:true});
  assert.ok(reports[0].evidenceFactIds.includes(protection.factId));
  assert.ok(reports[0].evidenceFactIds.includes(board.factId));
  assert.ok(!output.requirements.some(item=>item.skillRequestId==='dog' && item.kind==='manual_completion'));
});

test('a complete game still needs every dog opening assessed and refuses contrary complete board evidence',()=>{
  for (const mutate of [
    g=>{g.projections[0]._journal=g.projections[0]._journal.filter(f=>!(f.kind==='combat_start_protection' && f.payload.gameRound===2));},
    g=>{
      const source=g.projections[0],other=structuredClone(source._journal.find(f=>f.kind==='board_snapshot' && f.payload.gameRound===2));
      other.factId='contradictory-complete-board';other.payload.sequence=99;
      other.payload.data.opponentBoard=Array.from({length:7},(_,i)=>card(6,i+1));
      source._journal.push(other);
    },
  ]) {
    const g=completeGame();mutate(g);const output=g.project();
    assert.equal(output.sharedPlayerFacts.gameCoverage.complete,true);
    assert.ok(output.requirements.some(item=>item.skillRequestId==='dog' && item.kind==='manual_completion'));
    assert.ok(!output.proposals.some(item=>item.type==='record_skill_battle' && item.payload.skillRequestId==='dog'));
  }
});

test('dog no-trigger completion remains gated by whole-game coverage independently of complete openings',()=>{
  const g=completeGame();
  g.projections[2]._journal=g.projections[2]._journal.filter(f=>f.kind!=='player_snapshot');
  const output=g.project();
  assert.equal(output.sharedPlayerFacts.gameCoverage.complete,false);
  assert.ok(output.requirements.some(item=>item.skillRequestId==='dog' && item.kind==='manual_completion'));
});
