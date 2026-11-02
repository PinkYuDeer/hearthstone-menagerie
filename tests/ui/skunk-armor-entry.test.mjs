import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { damageRevisionMarkup } from '../../dist/js/tournament/damage-revision.js';
import { ui as revisionUi, actions as revisionActions } from '../../dist/js/tournament/runtime.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,`${name} is implemented`);
  const next=source.slice(start+1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const definitions=['isArmorRequest','armorReportSkillId','mergedArmorReports','skunkRoundKey','skunkDamageMarkup'].map(definition).join('\n');
const plain=value=>JSON.parse(JSON.stringify(value));
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

function fixture(){
  const players=['owner','copy','host','target','hedgehog','hedgehog-copy'].map(id=>({id,name:`选手 ${id}`}));
  const room={id:'armor-entry-room',phase:'playing',roundNumber:2,players,god:{id:'god',name:'裁判'},current:{skills:[],damageReports:[]}};
  const scope={room,session:{role:'judge'},mine:'owner',skunkRoundCounts:new Map(),
    myPlayer:()=>players.find(player=>player.id===scope.mine),isJudge:()=>scope.session.role==='judge',
    isGodSkill:request=>request.actorType==='god',playerName:id=>players.find(player=>player.id===id)?.name||id,escapeHTML,
    playerOptions:(selected,excluded=[],label='选择选手')=>`<option value="">${label}</option>`+players.filter(player=>!excluded.includes(player.id)).map(player=>`<option value="${player.id}">${escapeHTML(player.name)}</option>`).join(''),
  };
  scope.damageRevisionMarkup=report=>{
    revisionUi.room=room;
    Object.assign(revisionActions,{isJudge:scope.isJudge,escapeHTML:scope.escapeHTML,playerOptions:scope.playerOptions});
    return damageRevisionMarkup(report);
  };
  runInContext(definitions,createContext(scope));
  function addSkill({id,roleId,payload={},playerId='owner',god=false}){
    const skill={id,roleId,playerId,payload,kind:'use',status:'approved',...(god?{actorType:'god',ownerId:'god'}:{})};
    if(payload.copiedRoleId)room.current.skills.push({...skill,id:id+'-copy',kind:'copy',payload:{mode:'copy',targetId:'target',copiedRoleId:payload.copiedRoleId}});
    room.current.skills.push(skill);return skill;
  }
  function addReport(skill,status='pending'){
    const report={id:skill.id+'-'+status,skillRequestId:skill.id,playerId:skill.playerId,status,noTrigger:false,entries:[{killerId:'target',gameRound:9,damage:12}],...(skill.actorType==='god'?{actorType:'god',ownerId:'god'}:{})};
    room.current.damageReports.push(report);return report;
  }
  return {room,scope,addSkill,addReport};
}

const skunkVariants=[
  {name:'native targeted skunk',roleId:12,payload:{targetId:'target'}},
  {name:'native legacy approved skunk with an empty payload',roleId:12,payload:{}},
  {name:'parrot copying targeted skunk',roleId:7,playerId:'copy',payload:{copiedRoleId:12,targetId:'target'}},
  {name:'parrot legacy approved skunk use without a target',roleId:7,playerId:'copy',payload:{copiedRoleId:12,mode:'use'}},
  {name:'God borrowing targeted skunk',roleId:12,playerId:'host',god:true,payload:{targetId:'target'}},
  {name:'God legacy approved skunk with an empty payload',roleId:12,playerId:'host',god:true,payload:{}},
  {name:'God parrot copying targeted skunk',roleId:7,playerId:'host',god:true,payload:{copiedRoleId:12,targetId:'target'}},
  {name:'God parrot legacy approved skunk use without a target',roleId:7,playerId:'host',god:true,payload:{copiedRoleId:12,mode:'use'}},
];

for(const [index,variant] of skunkVariants.entries())test(`${variant.name} has no armor registration or confirmation entry`,()=>{
  const f=fixture(),skill=f.addSkill({id:'skunk-'+index,...variant});
  for(const status of ['approved','pending','rejected'])f.addReport(skill,status);
  const legacy=f.addReport(skill);legacy.id+='-unlinked';delete legacy.skillRequestId;
  const before=plain({skills:f.room.current.skills,reports:f.room.current.damageReports});
  assert.equal(f.scope.isArmorRequest(skill),false);
  for(const phase of ['playing','postgame','settlement'])for(const role of ['judge','player']){
    f.room.phase=phase;f.scope.session.role=role;f.scope.mine=skill.playerId;
    assert.equal(f.scope.skunkDamageMarkup(),'');
  }
  assert.deepEqual(plain({skills:f.room.current.skills,reports:f.room.current.damageReports}),before);
});

const hedgehogVariants=[
  {name:'native hedgehog',roleId:21,playerId:'hedgehog'},
  {name:'parrot copying hedgehog',roleId:7,playerId:'hedgehog-copy',payload:{copiedRoleId:21}},
  {name:'God borrowing hedgehog',roleId:21,playerId:'host',god:true},
  {name:'God parrot copying hedgehog',roleId:7,playerId:'host',god:true,payload:{copiedRoleId:21}},
];

for(const [index,variant] of hedgehogVariants.entries())test(`${variant.name} retains its armor registration and pending confirmation`,()=>{
  const f=fixture(),skill=f.addSkill({id:'hedgehog-'+index,...variant}),report=f.addReport(skill);
  assert.equal(f.scope.isArmorRequest(skill),true);
  for(const phase of ['playing','postgame']){
    f.room.phase=phase;
    const html=f.scope.skunkDamageMarkup();
    assert.match(html,new RegExp(`id="skunk-damage-${skill.id}"`));
    assert.match(html,new RegExp(`data-action="approve-skunk-report" data-report="${report.id}"`));
    assert.match(html,new RegExp(`data-action="reject-skunk-report" data-report="${report.id}"`));
    assert.match(html,/确认登记/);assert.match(html,/反甲作用人/);
    if(variant.god)assert.match(html,/上帝 · 共生反甲/);
  }
  f.scope.session.role='player';f.scope.mine=skill.playerId;
  const own=f.scope.skunkDamageMarkup();
  if(variant.god)assert.equal(own,'');
  else{assert.match(own,/提交裁判核对/);assert.doesNotMatch(own,/approve-skunk-report|reject-skunk-report/);}
});

test('a mixed judge panel only contains native, copied and symbiotic hedgehog armor entries',()=>{
  const f=fixture();
  for(const [index,variant] of skunkVariants.entries()){
    const skill=f.addSkill({id:'skunk-'+index,...variant});f.addReport(skill);
  }
  for(const [index,variant] of hedgehogVariants.entries()){
    const skill=f.addSkill({id:'hedgehog-'+index,...variant});f.addReport(skill);
  }
  const html=f.scope.skunkDamageMarkup();
  assert.equal((html.match(/class="skunk-ledger"/g)||[]).length,hedgehogVariants.length);
  assert.equal((html.match(/data-action="approve-skunk-report"/g)||[]).length,hedgehogVariants.length);
  assert.equal((html.match(/class="skunk-damage-form"/g)||[]).length,hedgehogVariants.length);
  assert.doesNotMatch(html,/data-skill="skunk-\d|data-report="skunk-\d|id="skunk-damage-skunk-\d/);
});
