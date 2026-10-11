import test from 'node:test';
import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import assert from 'node:assert/strict';
import {TournamentEngine} from '../../lib/tournament.mjs';
import {pregamePreparation} from '../../lib/pregame.mjs';
import {postgamePreparation} from '../../lib/postgame.mjs';
import {calcSettlement,roleForSkill} from '../../lib/skills.mjs';
import {projectRoom} from '../../lib/visibility.mjs';

function fixture({roles=[21,7,11,1,2,6,8,9],godRole,roundNumber=1,strict=false}={}){
  const engine=new TournamentEngine({}, {godWorkflowVersion:1, draftWorkflowVersion: 2});
  const judge=engine.createSession({name:'自动反甲裁判',role:'judge'});
  const actors=Array.from({length:8},(_,i)=>engine.createSession({name:`自动反甲选手${i+1}`,role:'player'}));
  const created=engine.createRoom(judge.token,{title:'反甲自动验证',settings:strict?{pregameConfirmationVersion:1}:{}});
  const action=(actor,type,payload={})=>engine.action(created.id,actor.token,{type,...payload,revision:engine.getPrivateRoom(created.id).revision});
  actors.forEach((actor,i)=>action(actor,'join',{seat:i+1}));
  const room=engine.getPrivateRoom(created.id),ids=room.players.map(player=>player.id);
  room.phase='pregame';room.roundNumber=roundNumber;
  room.current.picks=Object.fromEntries(ids.map((id,i)=>[id,roles[i]]));
  if(godRole)action(judge,'choose_god_role',{roleId:godRole});
  const passive=(index,god=false)=>engine.getPrivateRoom(created.id).current.skills.find(request=>request.status==='approved'&&request.kind==='use'&&(god?request.actorType==='god':request.actorType!=='god'&&request.playerId===ids[index])&&roleForSkill(engine.getPrivateRoom(created.id),request)===21);
  const rankings=()=>ids.forEach((playerId,i)=>action(judge,'rank',{playerId,rank:i+1}));
  const scores=()=>Object.fromEntries(calcSettlement(engine.getPrivateRoom(created.id)).results.map(result=>[result.playerId,result]));
  return {engine,judge,actors,action,ids,passive,rankings,scores,get room(){return engine.getPrivateRoom(created.id);}};
}

test('native skunk never needs a pregame declaration and automatically becomes active on entering play',()=>{
  const g=fixture({roles:[21,11,1,2,6,8,9,20],strict:true});
  const before=pregamePreparation(g.room),person=before.participants.find(player=>player.id===g.ids[0]);
  assert.equal(person.required,false);assert.equal(person.status,'unnecessary');
  assert.equal(before.requiredCount,0);assert.deepEqual(before.waitingIds,[]);
  assert.equal(g.passive(0),undefined);
  g.action(g.judge,'start_game');
  const activated=g.passive(0);
  assert.equal(activated.automatic,true);assert.equal(activated.status,'approved');
  assert.match(activated.summary,/自动生效/);
  assert.equal(projectRoom(g.room,{playerId:g.ids[0]}).current.skillStates[g.ids[0]].label,'已生效');
  assert.throws(()=>g.action(g.actors[0],'request_skill',{payload:{}}),error=>error.status===409);
  assert.equal(postgamePreparation(g.room).participants.find(player=>player.id===g.ids[0]).required,false);
});

test('automatic reflection still requires referee approval of player registration and blocks premature finishing',()=>{
  const g=fixture();g.action(g.judge,'start_game');
  const request=g.passive(0);
  g.action(g.actors[0],'report_skunk_damage',{entries:[{killerId:g.ids[7]}]});
  const report=g.room.current.damageReports.at(-1);
  assert.equal(report.status,'pending');assert.equal(report.skillRequestId,request.id);
  g.rankings();assert.equal(g.scores()[g.ids[7]].skillScore,0,'an unapproved source changes no score');
  assert.throws(()=>g.action(g.judge,'finish_game'),error=>error.status===409&&/扣血登记/.test(error.message));
  g.action(g.judge,'resolve_skunk_damage',{reportId:report.id,approved:true});
  assert.equal(g.scores()[g.ids[7]].skillScore,-1);
  assert.equal(g.room.current.combatEvents.length,0,'registration does not invent combat events');
});

test('no-trigger registration remains a real reviewable report without requiring a skill request',()=>{
  const g=fixture();g.action(g.judge,'start_game');
  g.action(g.actors[0],'report_skunk_damage',{noTrigger:true});
  const report=g.room.current.damageReports.at(-1);
  assert.equal(report.status,'pending');assert.deepEqual(report.entries,[]);
  g.action(g.judge,'resolve_skunk_damage',{reportId:report.id,approved:true});
  g.rankings();const scores=g.scores();
  assert.ok(Object.values(scores).every(result=>result.trace.filter(entry=>entry.roleId===21).every(entry=>entry.delta===0)));
  assert.ok(scores[g.ids[0]].trace.some(entry=>entry.roleId===21&&entry.delta===0));
});

test('overlapping player and referee armor registrations retain their audit trail and settle each target once',()=>{
  const g=fixture({roles:[21,11,1,2,6,8,9,14]});
  g.action(g.judge,'start_game');g.rankings();
  const request=g.passive(0);
  const first={killerId:g.ids[6],gameRound:8,damage:12};
  const second={killerId:g.ids[7],gameRound:10,damage:15};
  g.action(g.actors[0],'report_skunk_damage',{skillRequestId:request.id,entries:[first]});
  g.action(g.judge,'report_skunk_damage',{skillRequestId:request.id,entries:[first,second]});
  g.action(g.actors[0],'report_skunk_damage',{skillRequestId:request.id,entries:[second]});
  const reportIds=g.room.current.damageReports.map(report=>report.id);
  assert.deepEqual(g.room.current.damageReports.map(report=>report.status),['pending','approved','pending']);
  for(const reportId of [reportIds[0],reportIds[2]])g.action(g.judge,'resolve_skunk_damage',{reportId,approved:true});
  for(const id of [g.ids[6],g.ids[7]]){
    const score=g.scores()[id];
    assert.equal(score.skillScore,-1);
    assert.equal(score.trace.filter(entry=>entry.requestId===request.id&&entry.delta===-1).length,1);
  }
  assert.deepEqual(g.room.current.damageReports.map(report=>report.id),reportIds,'review operations retain each original submission');
  assert.deepEqual(g.room.current.damageReports.map(report=>report.submittedBy.role),['player','judge','player']);
  assert.equal(g.room.current.combatEvents.length,0);
  g.action(g.judge,'finish_game');
  if(g.room.phase==='postgame')g.action(g.judge,'prepare_settlement');
  g.action(g.judge,'confirm_settlement');
  const round=g.room.rounds[0];
  assert.deepEqual(round.damageReports.map(report=>report.id),reportIds);
  assert.deepEqual(round.damageReports.map(report=>report.entries.length),[1,2,1]);
  const restored=new TournamentEngine(JSON.parse(JSON.stringify(g.engine.serialize())));
  assert.deepEqual(restored.getRoom(g.room.id).rounds[0].damageReports,round.damageReports);
  for(const id of [g.ids[6],g.ids[7]])assert.equal(round.results.find(result=>result.playerId===id).skillScore,-1);
});

test('parrot copying skunk gets its own automatic reflection and separate source registration',()=>{
  const g=fixture();
  g.action(g.actors[1],'request_skill',{payload:{mode:'copy',targetId:g.ids[0]}});
  const copied=g.passive(1);assert.equal(copied.automatic,true);assert.equal(copied.payload.copiedRoleId,21);
  const prep=pregamePreparation(g.room).participants.find(person=>person.id===g.ids[1]);
  assert.equal(prep.status,'approved');assert.equal(prep.required,true,'only copying itself remains a declaration');
  g.action(g.judge,'start_game');
  const native=g.passive(0);
  for(const index of [0,1]){
    g.action(g.actors[index],'report_skunk_damage',{skillRequestId:g.passive(index).id,entries:[{killerId:g.ids[7]}]});
    g.action(g.judge,'resolve_skunk_damage',{reportId:g.room.current.damageReports.at(-1).id,approved:true});
  }
  assert.notEqual(native.id,copied.id);g.rankings();assert.equal(g.scores()[g.ids[7]].skillScore,-2);
  assert.throws(()=>g.action(g.actors[0],'report_skunk_damage',{skillRequestId:copied.id,entries:[{killerId:g.ids[7]}]}),error=>error.status===403);
  assert.equal(g.room.current.skills.filter(request=>request.id===copied.id).length,1);
});

test('first God skunk is automatic before binding and only accepts sources in its ninth-round effect window',()=>{
  const g=fixture({roles:[11,1,2,6,8,9,14,16],godRole:21});
  assert.equal(pregamePreparation(g.room).participants.find(person=>person.kind==='god').required,false);
  g.action(g.judge,'start_game');
  const skill=g.passive(null,true);assert.equal(skill.automatic,true);assert.equal(skill.playerId,null);
  assert.equal(skill.effectStartRound,9);assert.equal(skill.effectStatus,'awaiting_binding');
  g.action(g.judge,'bind_god',{playerId:g.ids[1],gameRound:8});
  assert.equal(g.passive(null,true).id,skill.id);assert.equal(g.passive(null,true).playerId,g.ids[1]);
  assert.throws(()=>g.action(g.judge,'report_skunk_damage',{skillRequestId:skill.id,entries:[{killerId:g.ids[7],gameRound:8}]}),error=>error.status===409);
  g.action(g.judge,'report_skunk_damage',{skillRequestId:skill.id,entries:[{killerId:g.ids[7],gameRound:9,damage:10}]});
  g.rankings();g.action(g.judge,'set_elimination_round',{playerId:g.ids[1],gameRound:20});
  assert.equal(g.scores()[g.ids[7]].skillScore,-1);
  assert.throws(()=>g.action(g.actors[1],'report_skunk_damage',{skillRequestId:skill.id,entries:[{killerId:g.ids[7]}]}),error=>error.status===403);
  const publicGod=projectRoom(g.room,{playerId:g.ids[1]}).current.skills.find(request=>request.id===skill.id);
  assert.equal(publicGod.roleId,GOD_ROLE_ID);assert.equal(publicGod.payload,undefined);
});

test('God copying skunk shares its host but never shares the native reflection report or single-source limit',()=>{
  const g=fixture({roles:[21,11,1,2,6,8,9,14],godRole:7});
  g.action(g.judge,'request_god_skill',{payload:{mode:'copy',targetId:g.ids[0]}});
  const godUse=g.passive(null,true);assert.equal(godUse.roleId,7);assert.equal(godUse.payload.copiedRoleId,21);
  g.action(g.judge,'start_game');g.action(g.judge,'bind_god',{playerId:g.ids[0],gameRound:8});
  const native=g.passive(0);assert.notEqual(native.id,godUse.id);
  for(const skillRequestId of [native.id,godUse.id])g.action(g.judge,'report_skunk_damage',{skillRequestId,entries:[{killerId:g.ids[7],gameRound:9}]});
  g.rankings();g.action(g.judge,'set_elimination_round',{playerId:g.ids[1],gameRound:20});
  assert.equal(g.scores()[g.ids[7]].skillScore,-2);
  assert.equal(g.room.current.damageReports[0].actorType,'player');assert.equal(g.room.current.damageReports[1].actorType,'god');
});

test('later God skunk accepts round-one sources and reflection never grants bear immunity',()=>{
  const later=fixture({roles:[11,1,2,6,8,9,14,16],godRole:21,roundNumber:2});
  later.room.current.god.boundPlayerId=later.ids[1];later.room.current.god.effectStartRound=1;
  later.action(later.judge,'start_game');const borrowed=later.passive(null,true);
  assert.equal(borrowed.effectStartRound,1);
  later.action(later.judge,'report_skunk_damage',{skillRequestId:borrowed.id,entries:[{killerId:later.ids[7],gameRound:1}]});
  later.rankings();assert.equal(later.scores()[later.ids[7]].skillScore,-1);
  const native=fixture();native.action(native.judge,'start_game');
  native.action(native.judge,'report_skunk_damage',{entries:[{killerId:native.ids[2]}],playerId:native.ids[0]});
  native.rankings();native.action(native.judge,'finish_game');
  native.action(native.actors[5],'request_skill',{payload:{targetId:native.ids[0]}});
  const scores=native.scores();
  assert.equal(scores[native.ids[0]].skillScore,-1,'ordinary skunk still receives another skill’s subtraction');
  assert.equal(scores[native.ids[2]].skillScore,0,'bear alone blocks reflection damage');
  assert.ok(scores[native.ids[2]].trace.some(entry=>entry.roleId===21&&entry.immune&&entry.attemptedDelta===-1));
});

test('old playing skunks acquire one automatic activation while pending historical uses keep their original IDs',()=>{
  const g=fixture();g.action(g.judge,'start_game');
  const saved=g.engine.serialize(),old=saved.rooms[g.room.id],previous=g.passive(0);
  old.current.skills.find(request=>request.id===previous.id).status='pending';
  const restored=new TournamentEngine(saved),view=restored.getRoom(g.room.id);
  const use=view.current.skills.filter(request=>request.playerId===g.ids[0]&&request.kind==='use');
  assert.equal(use.length,1);assert.equal(use[0].id,previous.id);assert.equal(use[0].status,'approved');
  assert.equal(use[0].automatic,true);assert.equal(use[0].judgeUpdates.at(-1).previousStatus,'pending');
  assert.deepEqual(new TournamentEngine(restored.serialize()).serialize(),restored.serialize());
  const missing=g.engine.serialize();missing.rooms[g.room.id].current.skills=missing.rooms[g.room.id].current.skills.filter(request=>request.id!==previous.id);
  const migrated=new TournamentEngine(missing);
  assert.equal(migrated.getRoom(g.room.id).current.skills.filter(request=>request.playerId===g.ids[0]&&request.kind==='use').length,1);
  assert.deepEqual(new TournamentEngine(migrated.serialize()).serialize(),migrated.serialize());
});
