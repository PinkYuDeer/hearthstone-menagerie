import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source=readFileSync(new URL('../../dist/js/tournament.js',import.meta.url),'utf8');
function definition(name){
  const start=source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start>=0,`${name} exists`);
  const next=source.slice(start+1).search(/\n(?:async )?function \w+\(/);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const functions=['stageProgressMarkup','draftProgressMarkup','sequentialDraft','sortedDraftAnimals','stageDraftAnimalMarkup','stageDraftPhaseMarkup','updateStageDraft','legacyDraftPhaseMarkup','draftAnimalMarkup','draftPhaseMarkup','stepperMarkup','seatPhaseMarkup','skillTargetEffectRound','skillTargetPlayerOptions','skillTargetAttributes','targetField','demoRabbitRoundBounds','skillFields','playerOptions','isArmorRequest','isPassiveRole'].map(definition).join('\n');
const rolesScope=createContext({window:{}});runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),rolesScope);
const roles=rolesScope.window.ZOO_ROLES;
const escapeHTML=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
function fixture({judge=true,mine='p8',phase='ban',round=2}={}){
  const players=Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`选手${i+1}`,number:i+1}));
  const room={id:'draft-ui',roundNumber:round,workflowVersion:2,settings:{draftWorkflowVersion:3},phase,players,current:{draftWorkflowVersion:3,banOrder:['p8','p7','p6'],pickOrder:players.map(p=>p.id).reverse(),draftTurnId:'p8',lockedPickIds:[],bans:{},banConfirmed:{},picks:{},rankings:[],skills:[]}};
  const calls=[],messages=[];
  const context=createContext({room,roles,busy:false,editingPlayerId:null,selectionKey:'',banSelection:new Set(),escapeHTML,
    document:{addEventListener(){}},isJudge:()=>judge,myPlayer:()=>players.find(p=>p.id===mine),
    playerName:id=>players.find(p=>p.id===id)?.name||'未指定',playerById:id=>players.find(p=>p.id===id),roleById:id=>roles.find(r=>r.id===Number(id)),
    phaseLabels:{lobby:'入座',ban:'选禁',draw:'随机动物',pick:'选角',pregame:'赛前准备',playing:'对局',postgame:'局后技能',settlement:'结算',finished:'完赛'},
    legacySeatPhaseMarkup:()=>'<button data-action="draw">随机抽签 1–8 序号</button>',legacyStepperMarkup:()=>'',
    toast:(message,error)=>messages.push({message,error}),async act(type,payload){calls.push({type,payload:JSON.parse(JSON.stringify(payload))});room.current.picks[payload.playerId]=payload.roleId;room.current.bans[payload.playerId]=payload.roles;}
  });
  runInContext(functions,context);
  return {context,room,calls,messages,button:(id,player='p8')=>({dataset:{role:String(id),player}})};
}

test('first-round seating starts drawing directly and its stepper contains no ban stage',()=>{
  const f=fixture({phase:'lobby',round:1});
  const seat=f.context.seatPhaseMarkup();
  assert.match(seat,/data-action="draw"/);assert.match(seat,/随机动物与序号/);assert.doesNotMatch(seat,/begin_ban|BAN/);
  assert.doesNotMatch(f.context.stepperMarkup(),/>选禁</);
});

test('sequential draft shows visible mouse guidance, individual progress and a gated confirmation',()=>{
  const f=fixture();let html=f.context.stageDraftPhaseMarkup();
  assert.match(html,/左键选择动物 · 右键禁用动物/);assert.match(html,/Shift＋Enter/);
  assert.match(html,/aria-label="本局选禁顺序"/);assert.match(html,/class="crowd-step"/);assert.match(html,/众选/);assert.match(html,/其余五人同时选择/);
  assert.match(html,/等待第 8 名选禁/);assert.match(html,/身份 <strong>0<\/strong> \/ 1/);
  assert.match(html,/data-action="confirm-stage-draft"[^>]*disabled/);
  assert.doesNotMatch(html,/draft-stage-phase is-draft-ready/);
  f.room.current.picks.p8=21;f.room.current.bans.p8=[11];
  html=f.context.stageDraftPhaseMarkup();
  assert.doesNotMatch(html,/data-action="confirm-stage-draft"[^>]*disabled/);
  assert.match(html,/draft-stage-phase is-draft-ready/);
  assert.match(html,/选 1，禁 1/);assert.match(html,/交给第 7 名/);
  f.room.current.bans.p8=[];
  html=f.context.stageDraftPhaseMarkup();
  assert.doesNotMatch(html,/draft-stage-phase is-draft-ready/);
});

test('later stages have two and three bans and spectators cannot select or confirm for another player',()=>{
  for(const [id,rank,bans] of [['p7',7,2],['p6',6,3]]){
    const f=fixture({judge:false,mine:'p1'});f.room.current.draftTurnId=id;
    const html=f.context.stageDraftPhaseMarkup();
    assert.match(html,new RegExp(`选 1，禁 ${bans}`));assert.match(html,new RegExp(`等待第 ${rank} 名选禁`));
    assert.doesNotMatch(html,/data-action="confirm-stage-draft"|data-action="stage-ban-role"/);
    f.room.current.picks[id]=21;f.room.current.bans[id]=[1,2,3].slice(0,bans);
    assert.doesNotMatch(f.context.stageDraftPhaseMarkup(),/draft-stage-phase is-draft-ready/,'spectators never get a confirmation cue');
  }
});

test('only locked early picks move behind other animals and confirmed bans move to the very end',()=>{
  const f=fixture();Object.assign(f.room.current,{lockedPickIds:['p8'],picks:{p8:21,p7:20},bans:{p8:[1],p7:[2]},banConfirmed:{p8:true}});
  const ids=Array.from(f.context.sortedDraftAnimals(),r=>r.id);
  assert.deepEqual(ids.slice(-2),[21,1]);assert.ok(ids.indexOf(20)<ids.indexOf(21));assert.ok(ids.indexOf(2)<ids.indexOf(21));
  f.room.phase='pick';const all=Array.from(f.context.sortedDraftAnimals(),r=>r.id);
  assert.deepEqual(all.slice(-3),[21,1,2]);assert.ok(all.indexOf(20)<all.indexOf(21));
});

test('remaining players choose, change and withdraw animals without moving any card in the rendered grid',()=>{
  const f=fixture({phase:'pick'});
  Object.assign(f.room.current,{lockedPickIds:['p8','p7','p6'],picks:{p8:21,p7:19,p6:18},bans:{p8:[1],p7:[2,3],p6:[4,5,6]}});
  const order=()=>Array.from(f.context.draftPhaseMarkup().matchAll(/data-animal="(\d+)"/g),match=>Number(match[1]));
  const initial=order();assert.equal(initial.length,roles.length);
  const locked = new Set([18,19,21]), banned = new Set([1,2,3,4,5,6]);
  assert.deepEqual(initial.slice(-9),[
    ...roles.filter(role=>locked.has(role.id)).map(role=>role.id),
    ...roles.filter(role=>banned.has(role.id)).map(role=>role.id)
  ]);
  f.room.current.picks.p1=7;f.room.current.picks.p2=8;
  assert.deepEqual(order(),initial);
  f.room.current.picks.p1=10;
  assert.deepEqual(order(),initial);
  delete f.room.current.picks.p2;
  assert.deepEqual(order(),initial);
  f.room.current.picks.p5=10;delete f.room.current.picks.p1;
  assert.deepEqual(order(),initial,'a priority displacement also keeps every animal at its original position');
});

test('left-click chooses one animal, releases its ban, and repeated choice can be withdrawn',async()=>{
  const f=fixture();f.room.current.bans.p8=[13];
  await f.context.updateStageDraft(f.button(13));
  assert.deepEqual(f.calls[0],{type:'stage_draft',payload:{playerId:'p8',roleId:13,roles:[],confirmed:false}});
  await f.context.updateStageDraft(f.button(13));assert.equal(f.calls[1].payload.roleId,null);
});

test('right-click bans or releases an animal and never silently exceeds the stage quota',async()=>{
  const f=fixture();f.room.current.picks.p8=21;
  await f.context.updateStageDraft(f.button(21),true);
  assert.deepEqual(f.calls[0].payload,{playerId:'p8',roleId:null,roles:[21],confirmed:false});
  await f.context.updateStageDraft(f.button(3),true);assert.equal(f.calls.length,1);assert.equal(f.messages[0].error,true);
  await f.context.updateStageDraft(f.button(21),true);assert.deepEqual(f.calls[1].payload.roles,[]);
});

test('stale, unauthorized or busy selection controls do not submit stage drafts',async()=>{
  const f=fixture({judge:false,mine:'p1'});
  await f.context.updateStageDraft(f.button(3));assert.equal(f.calls.length,0);
  const judge=fixture();await judge.context.updateStageDraft(judge.button(3,'p7'));assert.equal(judge.calls.length,0);
  judge.context.busy=true;await judge.context.updateStageDraft(judge.button(3));assert.equal(judge.calls.length,0);
});

test('remaining five-player selection excludes locked identities from operation and prevents their displacement',()=>{
  const f=fixture({phase:'pick'});Object.assign(f.room.current,{lockedPickIds:['p8','p7','p6'],picks:{p8:21,p7:19,p6:18},bans:{p8:[1],p7:[2,3],p6:[4,5,6]}});
  const html=f.context.draftPhaseMarkup();
  assert.match(html,/其余五人，一起选择/);assert.match(html,/<small> \/ 5<\/small>/);
  for(const id of ['p8','p7','p6'])assert.ok(!html.match(new RegExp(`<option value="${id}"`)));
  for(const role of [21,19,18])assert.match(html,new RegExp(`data-role="${role}"[^>]*disabled`));
});

test('new skunk selects a protected target including self, while hedgehog is an automatic passive',()=>{
  const f=fixture({phase:'pregame'});f.room.current.picks.p1=11;
  const html=f.context.skillFields(12,{},false,'p8');
  assert.match(html,/赋予谁反弹/);assert.match(html,/<option value="p8"/);assert.doesNotMatch(html,/<option value="p1"/);
  assert.match(html,/仅反转动物技能；基础名次积分与裁判调整保持原值/);assert.doesNotMatch(html,/反转后分数的一半|有效场内反转 \+0\.5/);
  assert.equal(f.context.isPassiveRole(12),false);assert.equal(f.context.isPassiveRole(21),true);
  assert.equal(f.context.isArmorRequest({roleId:12,status:'approved',payload:{targetId:'p8'}}),false);
  assert.equal(f.context.isArmorRequest({roleId:12,status:'approved',payload:{}}),false);
  assert.equal(f.context.isArmorRequest({roleId:7,status:'approved',payload:{copiedRoleId:21}}),true);
});
