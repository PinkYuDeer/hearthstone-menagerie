import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { formalUpgradeAssessments } from '../lib/formal-upgrade-affordability.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { projectRoom } from '../lib/visibility.mjs';

function fixture() {
  const engine=new TournamentEngine({}, {formalSettlementGuard:()=>{}});
  const judge=engine.createSession({name:'升本裁判',role:'judge'});
  const actors=Array.from({length:8},(_,i)=>engine.createSession({name:`Upgrade${i+1}#1000`,role:'player'}));
  const roomId=engine.createRoom(judge.token,{title:'升本能力'}).id;
  const room=()=>engine.getPrivateRoom(roomId);
  const act=(who,type,payload={})=>engine.action(roomId,who.token,{type,...payload,revision:room().revision});
  actors.forEach((who,i)=>act(who,'join',{seat:i+1}));
  const ids=room().players.map(p=>p.id);
  room().settings.automaticReferee=true;room().phase='playing';room().current.picks=Object.fromEntries(ids.map((id,i)=>[id,i?3:9]));
  act(actors[0],'request_skill',{payload:{gameRound:5,effectiveRound:6}});
  engine.acceptFormalDeclarations(roomId);
  const requestId=room().current.skills.find(s=>s.roleId===9).id;
  const hand=[{entityId:60,cardId:'BG36_303',controller:1,zone:'HAND',cardType:'BATTLEGROUND_SPELL',definitionComplete:true,tags:{}},
    {entityId:61,cardId:'BGS_004',controller:1,zone:'HAND',cardType:'MINION',definitionComplete:true,tags:{}}];
  const data={round:6,playerId:1,trigger:'trinket_selection_completed',quality:'observed_complete',canUpgrade:false,upgradeCost:7,availableCoins:1,
    boardMinionCount:0,handMinionCount:1,coinSpellCount:0,bloodCoinSpellCount:0,corruptedCoinSpellCount:1,shortfall:3,
    board:[],hand,boardComplete:true,handComplete:true,evidence:['estimate:upgrade_cost-available_coins-board_minions-hand_minions-coin_spells-blood_coin_spells-2*corrupted_coin_spells']};
  const assessment={factId:'affordability',kind:'tavern_upgrade_affordability',payload:{sequence:1,kind:'tavern_upgrade_affordability',sessionId:'session',gameRound:6,phase:'recruit',historical:false,data}};
  const projection={roomId,roundNumber:1,ownerPlayerId:ids[0],boundSessionId:'session',localGamePlayerId:1,identity:{status:'verified'},
    bindings:Object.fromEntries(ids.map((id,i)=>[i+1,id])),_journal:[assessment]};
  engine.formalGameProjections=id=>id===roomId?[projection]:[];
  return {engine,judge,actors,ids,roomId,room,act,requestId,assessment,data,projection,
    record(){return engine.applyCompanionAction(roomId,{type:'record_formal_upgrade_affordability',requestId,playerId:ids[0],gameRound:6,evidenceFactIds:['affordability']});}};
}

test('the companion conclusion includes current and temporary usable coins, and exact spell yields',()=>{
  const f=fixture(); const rows=formalUpgradeAssessments(f.room(),[f.projection]);
  assert.equal(rows.length,1);assert.equal(rows[0].shortfall,3);assert.equal(rows[0].canUpgrade,false);
  f.data.availableCoins=4;f.data.shortfall=0;f.data.canUpgrade=true;delete f.data.hand;delete f.data.board;
  assert.equal(formalUpgradeAssessments(f.room(),[f.projection])[0].canUpgrade,true);
});

test('partial boundaries, wrong arithmetic, foreign identities and forged snapshots never exempt a player',()=>{
  for(const change of [d=>{d.quality='partial';},d=>{d.shortfall=1;},d=>{d.playerId=2;},d=>{d.hand[0].cardId='unknown';},
    d=>{d.handComplete=false;},d=>{d.trigger='intra_round_change';},d=>{d.perspective={isSpectating:true};}]) {
    const f=fixture();change(f.data);assert.equal(formalUpgradeAssessments(f.room(),[f.projection]).length,0,change.toString());
    assert.throws(()=>f.record(),/可靠升本能力证据/);
  }
});

test('a completed trinket boundary replaces an earlier round-start estimate and conflicting boundaries stay pending',()=>{
  const f=fixture(),earlier=structuredClone(f.assessment);earlier.factId='earlier';earlier.payload.sequence=0;earlier.payload.data.trigger='round_start';
  earlier.payload.data.availableCoins=8;earlier.payload.data.shortfall=-4;earlier.payload.data.canUpgrade=true;
  f.projection._journal.unshift(earlier);
  assert.equal(formalUpgradeAssessments(f.room(),[f.projection])[0].shortfall,3);
  const conflicting=structuredClone(f.assessment);conflicting.factId='conflicting';conflicting.payload.sequence=2;conflicting.payload.data.availableCoins=0;conflicting.payload.data.shortfall=4;
  f.projection._journal.push(conflicting);assert.deepEqual(formalUpgradeAssessments(f.room(),[f.projection]),[]);
});

test('the server saves the automatic exception and snapshots without inventing receipts; judge can reject and restore it',()=>{
  const f=fixture();const beforeReceipts=structuredClone(f.room().current.skills.find(s=>s.id===f.requestId).collaboration.acknowledgedPlayerIds);f.record();const current=f.room().current;
  assert.equal(current.formalUpgradeAssessments[0].acceptedCannotUpgrade,true);
  assert.deepEqual(current.formalUpgradeAssessments[0].hand,f.data.hand);
  assert.equal(current.formalExecutionEvidence[0].details.cannotUpgrade,true);
  assert.equal(current.formalExecutionEvidence[0].details.windowClosed,false,'recruit assessment is not a completed combat window');
  assert.deepEqual(current.skills.find(s=>s.id===f.requestId).collaboration.acknowledgedPlayerIds,beforeReceipts);
  assert.throws(()=>f.act(f.actors[0],'record_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,evidenceFactIds:['affordability']}),/仅供/);
  assert.throws(()=>f.act(f.actors[1],'review_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,acceptedCannotUpgrade:false,note:'wrong'}),/裁判/);
  f.act(f.judge,'review_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,acceptedCannotUpgrade:false,note:'实际还有可售随从，复核不予豁免'});
  assert.equal(f.room().current.formalExecutionEvidence.length,0);
  assert.equal(f.room().current.formalUpgradeAssessments[0].acceptedCannotUpgrade,false);
  f.act(f.judge,'review_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,acceptedCannotUpgrade:true,note:'核对快照后恢复默认结论'});
  assert.equal(f.room().current.formalExecutionEvidence[0].details.cannotUpgrade,true);
  const own=projectRoom(f.room(),{playerId:f.ids[0]}),other=projectRoom(f.room(),{playerId:f.ids[1]});
  assert.equal(own.current.formalUpgradeAssessments.length,1);assert.equal(other.current.formalUpgradeAssessments.length,0);
});

test('the planner submits affordability before an unupgraded window could be treated as a violation',()=>{
  const f=fixture(),start={factId:'start',kind:'player_snapshot',payload:{kind:'player_snapshot',sequence:2,sessionId:'session',gameRound:6,phase:'recruit',historical:false,data:{boundary:'round_start',players:[]}}},
    end={factId:'combat',kind:'combat_start_protection',payload:{kind:'combat_start_protection',sequence:4,sessionId:'session',gameRound:6,phase:'combat',historical:false,data:{trigger:'combat_setup_complete'}}};
  f.assessment.payload.sequence=3;
  f.projection._journal.unshift({factId:'game-start',kind:'game_started',payload:{kind:'game_started',sequence:1,sessionId:'session',gameRound:1,phase:'recruit',historical:false,data:{}}},start);
  f.projection._journal.push(end);
  const output=projectFormalAnimalAutomation({room:f.room(),projections:[f.projection]});
  assert.ok(output.proposals.some(p=>p.type==='record_formal_upgrade_affordability'));
  assert.ok(!output.proposals.some(p=>p.payload.playerId===f.ids[0]&&p.payload.verdict==='violation'));
  const close=output.proposals.find(p=>p.type==='record_formal_execution_evidence' && p.payload.playerId===f.ids[0]);
  assert.equal(close?.payload.details.windowClosed,true);
  f.record();f.engine.applyCompanionAction(f.roomId,{type:close.type,...close.payload});
  assert.equal(f.room().current.formalExecutionEvidence[0].details.windowClosed,true);
});

test('maximum tavern tier is an explicit observed exception; a missing upgrade button alone proves nothing',()=>{
  const f=fixture();Object.assign(f.data,{canUpgrade:false,upgradeCost:null,shortfall:null,tavernTier:6,maximumTavernTier:6,
    evidence:['maximum_tavern_tier_observed']});
  assert.equal(formalUpgradeAssessments(f.room(),[f.projection])[0]?.atMaximumTier,true);
  f.record();assert.equal(f.room().current.formalUpgradeAssessments[0].atMaximumTier,true);
  f.data.maximumTavernTier=7;assert.equal(formalUpgradeAssessments(f.room(),[f.projection]).length,0);
  f.data.maximumTavernTier=null;assert.equal(formalUpgradeAssessments(f.room(),[f.projection]).length,0);
});

test('positive upgrade during recruit stays provisional until the complete opening combat boundary',()=>{
  const f=fixture();f.projection._journal=[];
  const add=(seq,kind,phase,data)=>f.projection._journal.push({factId:`upgrade-${seq}`,kind,
    payload:{sequence:seq+1,kind,sessionId:'session',gameRound:kind==='game_started'?1:6,phase,historical:false,data}});
  add(0,'game_started','recruit',{});
  add(1,'player_snapshot','recruit',{boundary:'round_start',players:[{playerId:1,tavernTier:3}]});
  add(2,'player_activity','recruit',{playerId:1,action:'upgrade_tavern',fromValue:3,toValue:4,evidence:'tag_increase'});
  let output=projectFormalAnimalAutomation({room:f.room(),projections:[f.projection]});
  const positive=output.proposals.find(p=>p.type==='record_formal_execution_evidence' && p.payload.playerId===f.ids[0]);
  assert.equal(positive.payload.verdict,'satisfied');assert.notEqual(positive.payload.details.windowClosed,true);
  f.engine.applyCompanionAction(f.roomId,{type:positive.type,...positive.payload});
  add(3,'combat_start_protection','combat',{trigger:'combat_setup_complete',players:[{playerId:1,tavernTier:4}]});
  output=projectFormalAnimalAutomation({room:f.room(),projections:[f.projection]});
  const close=output.proposals.find(p=>p.type==='record_formal_execution_evidence' && p.payload.playerId===f.ids[0] && p.payload.details.windowClosed);
  assert.equal(close?.payload.verdict,'satisfied');
  f.engine.applyCompanionAction(f.roomId,{type:close.type,...close.payload});
  assert.equal(f.room().current.formalExecutionEvidence[0].details.toTier,4);
});

test('a late cannot-upgrade snapshot suspends an earlier automatic penalty and rejecting the exception restores its evidence',()=>{
  const f=fixture();
  f.engine.applyCompanionAction(f.roomId,{type:'record_formal_execution_evidence',requestId:f.requestId,playerId:f.ids[0],gameRound:6,
    requirement:'upgrade_tavern',verdict:'violation',details:{windowClosed:true}});
  const penalty=f.room().current.formalExecutionPenalties[0];assert.equal(penalty.active,true);
  f.record();assert.equal(f.room().current.formalExecutionPenalties[0].active,false);
  f.act(f.judge,'review_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,acceptedCannotUpgrade:false,note:'核对快照后不予豁免'});
  assert.equal(f.room().current.formalExecutionPenalties[0].active,true);
  assert.equal(f.room().current.formalExecutionEvidence[0].verdict,'violation');
});

test('rejecting affordability or replaying evidence never revives a separately revoked penalty',()=>{
  const f=fixture();
  f.engine.applyCompanionAction(f.roomId,{type:'record_formal_execution_evidence',requestId:f.requestId,playerId:f.ids[0],gameRound:6,
    requirement:'upgrade_tavern',verdict:'violation',details:{windowClosed:true}});
  f.record();const penaltyId=f.room().current.formalExecutionPenalties[0].id;
  f.act(f.judge,'review_formal_execution_penalty',{penaltyId,active:false,note:'裁判独立撤销该罚分'});
  f.act(f.judge,'review_formal_upgrade_affordability',{requestId:f.requestId,playerId:f.ids[0],gameRound:6,acceptedCannotUpgrade:false,note:'金币例外不成立，独立撤销决定仍然保留'});
  f.record();assert.equal(f.room().current.formalExecutionPenalties[0].active,false);
  const third=projectRoom(f.room(),{playerId:f.ids[1]});assert.deepEqual(third.current.formalExecutionPenalties,[]);
});

test('settlement archives private ability snapshots while other players cannot read current or historical private ledgers',()=>{
  const f=fixture();f.record();const snapshot=structuredClone(f.room().current.formalUpgradeAssessments);
  f.room().current.rankings=[...f.ids];f.room().phase='settlement';
  f.act(f.judge,'confirm_settlement');
  assert.deepEqual(f.room().rounds[0].formalUpgradeAssessments,snapshot);
  assert.equal(projectRoom(f.room(),{isJudge:true}).rounds[0].formalUpgradeAssessments.length,1);
  assert.equal(projectRoom(f.room(),{playerId:f.ids[0]}).rounds[0].formalUpgradeAssessments.length,1);
  assert.deepEqual(projectRoom(f.room(),{playerId:f.ids[1]}).rounds[0].formalUpgradeAssessments,[]);
});
