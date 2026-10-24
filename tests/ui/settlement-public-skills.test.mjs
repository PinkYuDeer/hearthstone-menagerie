import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInContext,createContext} from 'node:vm';

const source=readTournamentSource();
const choices=source.slice(source.indexOf('function peacockTribes('),source.indexOf('function skillFields('))+source.slice(source.indexOf('function canEditSkillDeclaration('),source.indexOf('function judgeSkillFields('))+source.slice(source.indexOf('function skillChoiceMarkup('),source.indexOf('function canNotifySkill('));
const records=source.slice(source.indexOf('function armorReportSkillId('),source.indexOf('function skillCenterMarkup('));
const roleContext={window:{}};runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),createContext(roleContext));
const roles=roleContext.window.ZOO_ROLES;

function fixture(){
  const room={phase:'settlement',players:[{id:'a',name:'青禾'},{id:'b',name:'远山'},{id:'c',name:'知秋'}],god:{id:'god',name:'裁判'},current:{picks:{a:9,b:20,c:7},god:{borrowedRoleId:9,boundPlayerId:'a'},skills:[],damageReports:[],combatEvents:[]}};
  const scope={room,session:{name:'青禾',role:'player'},ownedPlayerId:null,
    competitivePeople:()=>[...room.players,{...room.god,kind:'god'}],
    myPlayer:()=>scope.session.role==='player'?room.players.find(person=>person.name===scope.session.name):undefined,
    isJudge:()=>scope.session.role==='judge',settlementRevealed:()=>['settlement','finished'].includes(room.phase),
    isGodSkill:request=>request.actorType==='god',isPassiveRole:id=>[5,11,20,21].includes(Number(id)),
    isArmorRequest:request=>Number(request.payload?.copiedRoleId||request.roleId)===21||Number(request.roleId)===12&&request.status==='approved'&&!request.payload?.targetId,
    playerName:id=>room.players.find(person=>person.id===id)?.name||room.god.name,
    roleById:id=>roles.find(role=>role.id===Number(id)),
    signed:n=>n>0?'+'+n:String(n),
    escapeHTML:value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  };
  scope.profileNameMarkup=scope.escapeHTML;
  runInContext(choices+records,createContext(scope));
  const request=(playerId,roleId,payload={},extra={})=>{
    const item={id:'r'+room.current.skills.length,playerId,roleId,payload,kind:'use',status:'approved',visibility:'full',...extra};room.current.skills.push(item);return item;
  };
  return {room,scope,request,render:()=>scope.publicSkillRecordsMarkup()};
}
const card=(html,id)=>html.match(new RegExp(`<article[^>]+data-public-skill-player="${id}"[^>]*>[\\s\\S]*?</article>`))?.[0];

test('settlement reveals exactly one record per participant, merges repeated abilities, and marks only the owner',()=>{
  const f=fixture();f.request('a',9,{targetId:'b',gameRound:3,effectiveRound:4});f.request('a',9,{targetId:'c',gameRound:5,effectiveRound:6});
  const html=f.render(),mine=card(html,'a');
  assert.equal((html.match(/data-public-skill-player=/g)||[]).length,4);
  assert.equal((html.match(/data-public-skill-player="a"/g)||[]).length,1);
  assert.match(mine,/自己/);assert.match(mine,/已经发动 · 2 次/);
  assert.match(mine,/第 1 次发动/);assert.match(mine,/第 2 次发动/);
  assert.match(mine,/<strong>远山<\/strong>/);assert.match(mine,/<strong>知秋<\/strong>/);
  assert.match(mine,/第 4 回合/);assert.match(mine,/第 6 回合/);
  assert.doesNotMatch(card(html,'b'),/public-skill-own/);
});

test('panda is a read-only record with simultaneous eliminations and overrides, never screenshot or reply controls',()=>{
  const f=fixture();f.request('b',20,{simultaneousPlayerIds:['a'],overrides:[{playerId:'a',delta:0}]},{automatic:true,evidenceRequired:true,requiredEvidenceFromIds:['a'],replies:[{name:'截图回复',attachments:[{url:'/private-evidence.png'}]}],collaboration:{requireEvidence:true,playerIds:['a']}});
  const html=f.render(),panda=card(html,'b');
  assert.match(panda,/已生效/);assert.match(panda,/同时淘汰/);assert.match(panda,/<strong>青禾<\/strong>/);assert.match(panda,/团宠裁定/);
  assert.doesNotMatch(html,/<button|<form|<input|回复|上传|adjudicate-panda|private-evidence|截图回复/);
});

test('the player and judge see the same record structure, with no separate own identity section',()=>{
  const f=fixture();f.request('a',9,{targetId:'b'});
  const player=card(f.render(),'a');f.scope.session={name:'裁判',role:'judge'};const judge=card(f.render(),'a');
  const withoutOwn=html=>html.replace('is-own','').replace('<span class="tag public-skill-own">自己</span>','');
  const withoutEdits=html=>html.replace(/<button\b[^>]*class="skill-choice-edit"[^>]*>[\s\S]*?<\/button>/g,'');
  assert.doesNotMatch(player,/data-edit-skill/);
  assert.match(judge,/data-edit-skill/,'judge can correct a choice until settlement confirmation');
  assert.equal(withoutOwn(player),withoutEdits(judge));
  assert.match(card(f.render(),'god'),/自己/);
  const center=source.slice(source.indexOf('function skillCenterMarkup('),source.indexOf('function skunkRoundKey('));
  assert.match(center,/if\(settlementRevealed\(\)\)return publicSkillRecordsMarkup\(\)/);
  f.room.phase='finished';
  assert.doesNotMatch(f.render(),/data-edit-skill/,'confirmed history is read-only');
});

test('parrot copy and copied skill declarations merge into one record with all custom choices',()=>{
  const f=fixture();f.request('c',7,{targetId:'a',copiedRoleId:9},{kind:'copy'});f.request('c',7,{targetId:'b',copiedRoleId:9,gameRound:3,effectiveRound:4});f.request('c',7,{targetId:'a',copiedRoleId:9,gameRound:5,effectiveRound:6});
  const html=f.render(),parrot=card(html,'c');assert.equal((html.match(/data-public-skill-player="c"/g)||[]).length,1);
  assert.match(parrot,/鹦鹉 → 兔子/);assert.match(parrot,/复制对象/);assert.match(parrot,/复制选择/);assert.match(parrot,/第 2 次发动/);
});

test('God requests are attributed to God and never duplicate the symbiotic player record',()=>{
  const f=fixture();f.request('a',9,{targetId:'b',gameRound:9,effectiveRound:10},{actorType:'god',ownerId:'god'});
  assert.doesNotMatch(card(f.render(),'a'),/第 9 回合/);
  const god=card(f.render(),'god');assert.match(god,/上帝 · 兔子/);assert.match(god,/共生选手/);assert.match(god,/第 9 回合/);assert.match(god,/<strong>远山<\/strong>/);
});

test('all twenty-four animals render without actions, including bird declarations, passive, and ineffective records',()=>{
  for(let roleId=1;roleId<=23;roleId++){
    const f=fixture();f.room.current.picks.a=roleId;
    const payload=roleId===22?{gameRounds:[6,8,10],tribe:'龙'}:roleId===23?{gameRound:8}:{targetId:'b'};
    f.request('a',roleId,payload,{automatic:[11,20,21,22,23].includes(roleId),...([22,23].includes(roleId)?{automaticReason:'score_only'}:{})});
    const html=f.render(),record=card(html,'a');assert.match(record,new RegExp(roles.find(role=>role.id===roleId).name));assert.doesNotMatch(html,/<button|<form|<input/);
    if(roleId===22){assert.match(record,/第 6 回合、第 8 回合、第 10 回合/);assert.match(record,/<span>比美种族<\/span><strong>龙<\/strong>/);}
    if(roleId===23){assert.match(record,/昼夜分界 · 黄昏/);assert.match(record,/第 8 回合/);}
  }
  const f=fixture();f.request('a',9,{targetId:'b'},{effectStatus:'ineffective',ineffectiveReason:'无法凑足金币'});f.request('c',7,{targetId:'a'},{kind:'copy',status:'rejected'});
  assert.match(card(f.render(),'a'),/本局未生效/);assert.match(card(f.render(),'a'),/无法凑足金币/);
  assert.match(card(f.render(),'c'),/未发动/);assert.doesNotMatch(card(f.render(),'c'),/<span>复制对象<\/span>/);
});

test('an owl declaration with no non-zero score is omitted from the public skill list',()=>{
  const f=fixture();f.room.current.picks.a=23;f.request('a',23,{gameRound:8});
  f.room.current.skillResults=[{playerId:'a',trace:[{roleId:23,delta:0}]}];
  assert.equal(card(f.render(),'a'),undefined);
  f.room.current.skillResults[0].trace=[{roleId:23,delta:-0.5}];
  assert.match(card(f.render(),'a'),/猫头鹰/);
});

test('confirmed skunk triggers and relevant hunt kills are merged into their owning records',()=>{
  const f=fixture();f.room.current.picks.a=21;f.room.current.picks.b=17;
  const skunk=f.request('a',21,{}),wolf=f.request('b',17,{targetIds:['a','c']});
  f.room.current.damageReports=[{id:'d',skillRequestId:skunk.id,playerId:'a',status:'approved',entries:[{killerId:'b',gameRound:5,damage:12}]},{id:'unapproved',skillRequestId:skunk.id,status:'pending',entries:[{killerId:'c',damage:99}]}];
  f.room.current.combatEvents=[{killerId:'b',victimId:'c',gameRound:8,lethal:true},{killerId:'a',victimId:'c',gameRound:9,lethal:true}];
  const html=f.render();assert.match(card(html,'a'),/反甲作用人/);assert.match(card(html,'a'),/远山 · 第 5 回合 · 12 点伤害/);assert.doesNotMatch(html,/99 点伤害/);
  const hunt=card(html,'b');assert.match(hunt,/<strong>青禾、知秋<\/strong>/);assert.doesNotMatch(hunt,/等待裁判确认/);assert.match(hunt,/远山 → 知秋/);assert.doesNotMatch(hunt,/青禾 → 知秋/);
});

test('monkey predictions, viper digits, and unsafe names are shown as escaped custom choices',()=>{
  const f=fixture();f.room.players[1].name='<img src=x onerror=alert(1)>';
  f.room.current.picks.a=14;f.request('a',14,{predictions:[{playerId:'b',rank:1},{playerId:'c',rank:8}]});
  f.room.current.picks.c=13;f.request('c',13,{hits:[{gameRound:5,targetRank:2,targetId:'a'},{gameRound:6,targetRank:4,targetId:'b'}]});
  const html=f.render();assert.match(html,/火眼金睛/);assert.match(html,/→第 1 名/);assert.match(html,/→第 8 名/);assert.doesNotMatch(html,/猜吃鸡|猜第八/);assert.match(html,/第 5 回合 · 当时第 2 名 · 青禾/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<img/);
});

test('no public records leak before settlement and status-only requests remain redacted',()=>{
  const f=fixture();f.request('a',9,{targetId:'b',secret:'hidden'},{visibility:'status'});assert.doesNotMatch(card(f.render(),'a'),/选择目标/);
  for(const phase of ['pregame','playing','postgame']){f.room.phase=phase;assert.equal(f.render(),'');}
});
