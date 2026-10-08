import test from 'node:test';
import assert from 'node:assert/strict';
import {TournamentEngine} from '../../lib/tournament.mjs';
import {calcSettlement} from '../../lib/skills.mjs';
import {projectRoom} from '../../lib/visibility.mjs';

function fixture({roleId=12,copied=false,god=false,copyPayload=false}={}){
  const options={godWorkflowVersion:1,draftWorkflowVersion:2};
  let engine=new TournamentEngine({},options);
  const judge=engine.createSession({name:'旧反甲兼容裁判',role:'judge'});
  const actors=Array.from({length:8},(_,index)=>engine.createSession({name:`旧反甲兼容选手${index+1}`,role:'player'}));
  const created=engine.createRoom(judge.token,{title:'臭鼬反甲入口回归',plannedRounds:1});
  const roomId=created.id;
  const action=(actor,type,payload={})=>engine.action(roomId,actor.token,{type,...payload,revision:engine.getPrivateRoom(roomId).revision});
  actors.forEach((actor,index)=>action(actor,'join',{seat:index+1}));
  const room=engine.getPrivateRoom(roomId),ids=room.players.map(player=>player.id);
  room.phase='playing';room.roundNumber=2;
  room.current.picks=Object.fromEntries(ids.map((id,index)=>[id,[12,14,1,4,5,6,8,9][index]]));
  const ownerId=god?ids[1]:ids[0],originalRoleId=copied?7:roleId;
  if(!god)room.current.picks[ownerId]=originalRoleId;
  if(copied)room.current.picks[ids[2]]=roleId;
  if(god)Object.assign(room.current.god,{borrowedRoleId:originalRoleId,boundPlayerId:ownerId,effectStartRound:1});
  const ownership={playerId:ownerId,...(god?{actorType:'god',ownerId:room.god.id}:{})};
  if(copied)room.current.skills.push({id:'saved-copy',...ownership,roleId:7,kind:'copy',status:'approved',payload:{mode:'copy',targetId:ids[2],copiedRoleId:roleId}});
  const skill={id:'saved-armor',...ownership,roleId:originalRoleId,kind:'use',status:'approved',payload:copyPayload?{copiedRoleId:roleId}:{},summary:'保存的反甲记录'};
  room.current.skills.push(skill);
  const report={id:'saved-pending-report',skillRequestId:skill.id,playerId:ownerId,actorType:god?'god':'player',ownerId:god?room.god.id:ownerId,
    status:'pending',entries:[{killerId:ids[6],gameRound:10,damage:12}],noTrigger:false,eventIds:[],createdAt:'2026-10-01T00:00:00.000Z',resolvedAt:null,judgeNote:''};
  room.current.damageReports.push(report);
  const rank=()=>ids.forEach((playerId,index)=>action(judge,'rank',{playerId,rank:index+1}));
  const score=playerId=>calcSettlement(engine.getPrivateRoom(roomId)).results.find(result=>result.playerId===playerId);
  const reload=()=>{engine=new TournamentEngine(engine.serialize(),options);};
  return {judge,actors,ids,ownerId,action,rank,score,reload,
    get engine(){return engine;},get room(){return engine.getPrivateRoom(roomId);},
    get skill(){return engine.getPrivateRoom(roomId).current.skills.find(item=>item.id===skill.id);},
    get report(){return engine.getPrivateRoom(roomId).current.damageReports.find(item=>item.id===report.id);},
  };
}

function assertOmitted(g,reportId=g.report.id){
  for(const viewer of [{isJudge:true},{playerId:g.ownerId},{playerId:g.ids[7]},{}]){
    assert.equal(projectRoom(g.engine.getRoom(g.room.id),viewer).current.damageReports.some(report=>report.id===reportId),false);
  }
}

function finish(g){
  g.action(g.judge,'finish_game');
  g.action(g.judge,'prepare_settlement');
  assert.equal(g.room.phase,'settlement');
}

const legacyVariants=[
  {name:'native old skunk'},
  {name:'parrot old skunk use with an empty payload',copied:true},
  {name:'parrot old skunk use with copied-role metadata',copied:true,copyPayload:true},
  {name:'God old skunk',god:true},
  {name:'God parrot old skunk use with an empty payload',god:true,copied:true},
  {name:'God parrot old skunk use with copied-role metadata',god:true,copied:true,copyPayload:true},
];

for(const variant of legacyVariants)test(`${variant.name} retires pending armor work while retaining approved historical scores and audit`,()=>{
  const g=fixture(variant);
  const confirmed={...structuredClone(g.report),id:'saved-approved-report',status:'approved',resolvedAt:'2026-10-01T00:01:00.000Z',
    entries:[{killerId:g.ids[7],gameRound:9,damage:10}],judgeNote:'重做前已确认'};
  g.room.current.damageReports.push(confirmed);
  const oldSkill=structuredClone(g.skill),oldReports=structuredClone(g.room.current.damageReports);
  g.reload();
  assert.deepEqual(g.skill,oldSkill);assert.deepEqual(g.room.current.damageReports,oldReports);
  assertOmitted(g);
  assert.equal(projectRoom(g.engine.getRoom(g.room.id),{isJudge:true}).current.damageReports.find(report=>report.id===confirmed.id).status,'approved');
  const rejectOld=error=>error.status===409&&/反甲登记仅适用于刺猬/.test(error.message);
  assert.throws(()=>g.action(g.judge,'report_skunk_damage',{skillRequestId:g.skill.id,entries:[{killerId:g.ids[7]}]}),rejectOld);
  assert.throws(()=>g.action(g.judge,'report_skunk_damage',{playerId:g.ownerId,noTrigger:true}),rejectOld);
  if(!variant.god)assert.throws(()=>g.action(g.actors[0],'report_skunk_damage',{noTrigger:true}),rejectOld);
  assert.throws(()=>g.action(g.judge,'resolve_skunk_damage',{reportId:g.report.id,approved:true}),rejectOld);
  assert.deepEqual(g.room.current.damageReports,oldReports,'failed registration and approval preserve the saved reports');
  g.rank();
  assert.equal(g.score(g.ids[7]).skillScore,-1,'the pre-rework approved hit retains its original deduction');
  assert.equal(g.score(g.ids[6]).skillScore,0,'the obsolete pending hit remains unscored');
  finish(g);assertOmitted(g);
  assert.equal(g.room.current.skillResults.find(result=>result.playerId===g.ids[7]).skillScore,-1);
  assert.deepEqual(g.skill,oldSkill);assert.deepEqual(g.room.current.damageReports,oldReports);
  g.action(g.judge,'confirm_settlement');
  assert.equal(g.room.phase,'finished');
  assert.deepEqual(g.room.rounds[0].damageReports,oldReports,'confirmation archives the original audit without changing pending to approved');
  assert.equal(g.room.rounds[0].results.find(result=>result.playerId===g.ids[7]).skillScore,-1);
  const history=structuredClone(g.room.rounds);
  g.reload();assertOmitted(g);
  assert.deepEqual(g.room.rounds,history);assert.deepEqual(g.room.current.damageReports,oldReports);
});

for(const variant of [{name:'native old skunk'},{name:'God old skunk',god:true},{name:'parrot old skunk',copied:true}])test(`${variant.name} retires an unlinked report only when its ownership identifies a unique old source`,()=>{
  const g=fixture(variant);delete g.report.skillRequestId;
  if(!variant.god){delete g.report.actorType;delete g.report.ownerId;}
  const old=structuredClone(g.report);
  g.reload();assertOmitted(g);g.rank();finish(g);
  assert.deepEqual(g.report,old);
});

const hedgehogVariants=[
  {name:'native hedgehog'},
  {name:'parrot hedgehog',copied:true},
  {name:'God hedgehog',god:true},
  {name:'God parrot hedgehog',god:true,copied:true},
];

for(const variant of hedgehogVariants)test(`${variant.name} still blocks finish for a pending armor report until judge approval`,()=>{
  const g=fixture({roleId:21,...variant});g.reload();g.rank();
  assert.equal(projectRoom(g.engine.getRoom(g.room.id),{isJudge:true}).current.damageReports.find(report=>report.id===g.report.id).status,'pending');
  assert.throws(()=>g.action(g.judge,'finish_game'),error=>error.status===409&&/反甲扣血登记/.test(error.message));
  assert.equal(g.score(g.ids[6]).skillScore,0);
  g.action(g.judge,'resolve_skunk_damage',{reportId:g.report.id,approved:true});
  assert.equal(g.report.status,'approved');assert.equal(g.score(g.ids[6]).skillScore,-1);
  g.action(g.judge,'report_skunk_damage',{skillRequestId:g.skill.id,entries:[{killerId:g.ids[7],gameRound:11,damage:10}]});
  assert.equal(g.room.current.damageReports.at(-1).status,'approved','new judge registration remains available for hedgehog');
  assert.equal(g.score(g.ids[7]).skillScore,-1);
  finish(g);g.action(g.judge,'confirm_settlement');
  assert.equal(g.room.phase,'finished');
});

const unrelatedReports=[
  {name:'an unknown skill ID',change:g=>{g.report.skillRequestId='unknown-skill';}},
  {name:'a mismatched player ID',change:g=>{g.report.playerId=g.ids[3];}},
  {name:'a mismatched actor',change:g=>{g.report.actorType='god';}},
  {name:'a mismatched owner',change:g=>{g.report.ownerId=g.ids[3];}},
  {name:'a copy declaration instead of a use',copied:true,change:g=>{g.report.skillRequestId='saved-copy';}},
  {name:'a rejected old skill',change:g=>{g.skill.status='rejected';}},
  {name:'a modern skunk with a reflection target',change:g=>{g.skill.payload.targetId=g.ids[3];}},
  {name:'an ambiguous unlinked report',change:g=>{delete g.report.skillRequestId;g.room.current.skills.push({...structuredClone(g.skill),id:'second-old-armor'});}},
];

for(const variant of unrelatedReports)test(`pending armor work associated with ${variant.name} remains visible and blocking`,()=>{
  const g=fixture(variant);variant.change(g);g.rank();
  const projected=projectRoom(g.engine.getRoom(g.room.id),{isJudge:true}).current.damageReports;
  assert.equal(projected.find(report=>report.id===g.report.id)?.status,'pending');
  assert.throws(()=>g.action(g.judge,'finish_game'),error=>error.status===409&&/反甲扣血登记/.test(error.message));
  assert.equal(g.report.status,'pending');
});
