import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture, terminalCombat, strictCombatFinalize, actualPayload } from '../helpers/combat-http-fixture.mjs';
import { combatManualScopeRequirements } from '../../lib/ingest-combat-manual-scope.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const template=(g,request)=>combatManualScopeRequirements(g.room()).find(row=>row.requestId===request.id&&row.metric==='damage');
const reportFor=g=>g.room().current.damageReports.find(row=>row.skillRequestId===g.combatUse().id);
const view=async(g,actor=g.judge)=>{
  const response=await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`,{headers:{authorization:`Bearer ${actor.token}`}});
  assert.equal(response.status,200);return (await response.json()).room;
};
const revise=(g,report,extra={},actor=g.judge,expected=200)=>g.action(actor,'revise_skunk_damage',{
  reportId:report.id,reportRevision:report.reportRevision??0,decision:'revise',noTrigger:false,
  entries:[{killerId:g.ids[1],damage:10,gameRound:1}],note:'逐场核对原始录像，补齐实际发生回合',...extra},expected);
const scope=(g,request,extra={},expected=200)=>{
  const value=template(g,request);assert(value);
  return g.action(g.judge,'review_combat_manual_scope',{requestId:request.id,metric:'damage',
    evidenceDigest:value.evidenceDigest,fromRound:value.fromRound,throughRound:value.throughRound,
    confirmedComplete:true,noTrigger:false,decision:'confirm',note:'完整核对存活期内所有真实触发明细',...extra},expected);
};
async function legacy(t){
  const g=await combatHttpFixture(t,{animal:'hedgehog'});
  await g.playRound(1,{omit:[0,1]});await terminalCombat(g,{round:1});
  await g.action(g.judge,'report_skunk_damage',{skillRequestId:g.combatUse().id,entries:[{killerId:g.ids[1],damage:10}]});
  assert.equal(reportFor(g).entries[0].gameRound,null);assert.equal(g.liveScore(1).skillScore,-1);
  return g;
}

test('G1 judge repairs the original roundless approved damage, closes scope and archives one actual penalty',async t=>{
  const g=await legacy(t),request=g.combatUse(),old=structuredClone(reportFor(g));
  assert.equal(template(g,request).canConfirm,false);
  await scope(g,request,{},409);
  await revise(g,old);
  const updated=reportFor(g);assert.equal(updated.id,old.id);assert.equal(updated.reportRevision,1);
  assert.equal(updated.entries[0].gameRound,1);assert.equal(updated.manualRevisionHistory.length,1);
  assert.deepEqual(updated.manualRevisionHistory[0].previous.entries,old.entries);
  assert.equal(g.room().current.damageReports.filter(row=>row.skillRequestId===request.id).length,1);
  assert.equal(g.liveScore(1).skillScore,-1);assert.equal(template(g,request).canConfirm,true);
  assert.equal((await view(g)).current.damageReports.find(row=>row.id===old.id).manualRevisionHistory.length,1);
  assert.equal((await view(g,g.actors[0])).current.damageReports.find(row=>row.id===old.id).manualRevisionHistory.length,1);
  assert.equal((await view(g,g.actors[1])).current.damageReports.find(row=>row.id===old.id).manualRevisionHistory,undefined);
  await scope(g,request);assert.equal(template(g,request).confirmed,true);
  await g.replay(g.combatFrames);await g.restart();
  assert.equal(reportFor(g).id,old.id);assert.equal(template(g,g.combatUse()).confirmed,true);
  const history=await strictCombatFinalize(g,{expected:{1:-1}});
  assert.equal(history.damageReports.find(row=>row.id===old.id).entries[0].gameRound,1);
  assert.equal(history.damageReports.find(row=>row.id===old.id).manualRevisionHistory[0].previous.entries[0].gameRound,null);
  assert.equal((await view(g,g.actors[1])).rounds[0].damageReports.find(row=>row.id===old.id).manualRevisionHistory,undefined);
});

test('G1 damage revision rejects other actors, old versions and missing real rounds without changing the record',async t=>{
  const g=await legacy(t),old=structuredClone(reportFor(g));
  await revise(g,old,{},g.actors[0],403);
  await revise(g,old,{reportRevision:1},g.judge,409);
  await revise(g,old,{entries:[{killerId:g.ids[1],damage:10}]},g.judge,400);
  await revise(g,old,{note:''},g.judge,400);
  await revise(g,old,{entries:[{killerId:g.ids[0],damage:10,gameRound:1}]},g.judge,400);
  assert.deepEqual(reportFor(g),old);
  await revise(g,old);await revise(g,old,{},g.judge,409);
  assert.equal(reportFor(g).manualRevisionHistory.length,1);
});

test('G1 withdrawal retires one report, invalidates complete scope and cannot be resurrected by replay',async t=>{
  const g=await legacy(t),request=g.combatUse();await revise(g,reportFor(g));await scope(g,request);
  const previous=template(g,request),report=structuredClone(reportFor(g));
  await revise(g,report,{decision:'withdraw',entries:undefined,noTrigger:undefined,note:'录像更正：此条不是达标实际伤害，撤回原登记'});
  assert.equal(reportFor(g).status,'withdrawn');assert.equal(g.liveScore(1).skillScore,0);
  assert.equal(template(g,request).confirmed,false);
  await scope(g,request,{evidenceDigest:previous.evidenceDigest},409);
  await g.replay(g.combatFrames);await g.restart();assert.equal(reportFor(g).status,'withdrawn');
  const current=template(g,g.combatUse());assert.equal(current.hasPositiveFacts,false);
  await scope(g,g.combatUse(),{noTrigger:true});
  const history=await strictCombatFinalize(g,{expected:{1:0}});
  assert.equal(history.damageReports.find(row=>row.id===report.id).manualRevisionHistory.length,2);
});

test('G1 a judge correction takes authority over an existing automatic damage record across replay and restart',async t=>{
  const g=await combatHttpFixture(t,{animal:'hedgehog'});
  await g.playRound(1,{battles:[{a:0,b:1,outcome:'loss',damage:10}]});await terminalCombat(g,{round:1});
  const record=reportFor(g);assert.equal(record.ingestCombat.authority,'ingest_auto');
  await revise(g,record,{entries:[{killerId:g.ids[2],damage:11,gameRound:1}]});
  assert.equal(reportFor(g).ingestCombat.authority,'human');
  await g.replay(g.combatFrames);await g.restart();
  assert.equal(reportFor(g).id,record.id);assert.equal(reportFor(g).entries[0].killerId,g.ids[2]);
  assert.equal(g.liveScore(1).skillScore,0);assert.equal(g.liveScore(2).skillScore,-1);
  for(const index of [0,1])await g.send(g.sources[index],[{kind:'combat_result',gameRound:1,phase:'combat',
    payload:actualPayload({local:index,opponent:index===0?1:0,outcome:index===0?'loss':'win',damage:12})}]);
  await g.drain();
  assert.equal(reportFor(g).entries[0].killerId,g.ids[2]);assert.equal(reportFor(g).entries[0].damage,11);
  assert.equal(reportFor(g).ingestCombat.authority,'human');
  assert.equal(g.liveScore(1).skillScore,0);assert.equal(g.liveScore(2).skillScore,-1);
  await terminalCombat(g,{round:1});
  await strictCombatFinalize(g,{expected:{1:0,2:-1}});
});

test('G1 judge and test demo actors submit the real damage correction while other demo actors are rejected',t=>{
  for(const mode of ['judge','test','player','auto']){
    const rooms=new DemoRooms({formalCompanionDemo:true,now:()=>100000,random:max=>max-1});t.after(()=>rooms.close());
    const created=rooms.create(),id=created.room.id,token=created.session.token;
    rooms.action(id,token,{type:'demo_mode',mode});const entry=rooms.rooms.get(id);
    for(let index=0;index<8;index++)entry.controller.fillSeat(id,token);
    const room=entry.engine.getPrivateRoom(id),ids=room.players.map(player=>player.id);
    room.phase='playing';room.current.rulesVersion='1013';
    room.current.picks=Object.fromEntries(ids.map((playerId,i)=>[playerId,i===0?21:14]));
    room.current.skills=[{id:'hedgehog',playerId:ids[0],roleId:21,kind:'use',status:'approved',payload:{}}];
    room.current.damageReports=[{id:'old',skillRequestId:'hedgehog',playerId:ids[0],ownerId:ids[0],actorType:'player',
      noTrigger:false,entries:[{killerId:ids[1],damage:10,gameRound:null}],status:'approved'}];
    entry.viewerPlayerId=entry.openingPlayerId=ids[0];entry.paused=true;entry.snapshotKey=null;
    if(mode==='test')entry.observer.view='judge';
    const payload={type:'revise_skunk_damage',revision:room.revision,reportId:'old',reportRevision:0,decision:'revise',
      noTrigger:false,entries:[{killerId:ids[1],damage:10,gameRound:1}],note:'模拟裁判核对实际回合'};
    if(['judge','test'].includes(mode)){
      rooms.action(id,token,payload);const saved=entry.engine.getPrivateRoom(id).current.damageReports[0];
      assert.equal(saved.id,'old');assert.equal(saved.entries[0].gameRound,1);assert.equal(saved.manualRevisionHistory.length,1);
    }else assert.throws(()=>rooms.action(id,token,payload),error=>error.status===403);
  }
});
