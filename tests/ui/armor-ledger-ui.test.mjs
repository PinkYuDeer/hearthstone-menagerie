import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { damageRevisionMarkup } from '../../dist/js/tournament/damage-revision.js';
import { ui as revisionUi, actions as revisionActions } from '../../dist/js/tournament/runtime.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.indexOf(`function ${name}(`),next=source.slice(start+1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  assert.ok(start>=0,`${name} is implemented`);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const definitions=['isArmorRequest','armorReportSkillId','mergedArmorReports','skunkRoundKey','skunkDamageMarkup','canEditSkillDeclaration','skillChoiceMarkup','publicSkillRecordsMarkup'].map(definition).join('\n');
const roleScope={window:{}};runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),createContext(roleScope));
const roles=roleScope.window.ZOO_ROLES;
const plain=value=>JSON.parse(JSON.stringify(value));
const count=(html,text)=>html.split(text).length-1;
const card=(html,id)=>html.match(new RegExp(`<article[^>]+data-public-skill-player="${id}"[^>]*>[\\s\\S]*?</article>`))?.[0];

function fixture(){
  const players=[{id:'owner',name:'四维'},{id:'a',name:'凤麟先生'},{id:'b',name:'MMM#5212'},{id:'copy',name:'鹦鹉选手'}];
  const native={id:'native',roleId:21,playerId:'owner',status:'approved',kind:'use',payload:{},automatic:true,visibility:'full'};
  const room={id:'room',phase:'settlement',roundNumber:2,players,god:{id:'god',name:'上帝裁判'},current:{picks:{owner:21,a:1,b:2,copy:7},god:{borrowedRoleId:21,boundPlayerId:'owner'},skills:[native],damageReports:[],combatEvents:[],battleReports:[]}};
  const scope={room,session:{name:'上帝裁判',role:'judge'},ownedPlayerId:null,skunkRoundCounts:new Map(),
    myPlayer:()=>scope.session.role==='player'?players.find(player=>player.name===scope.session.name):null,
    isJudge:()=>scope.session.role==='judge',isGodSkill:skill=>skill.actorType==='god',
    settlementRevealed:()=>['settlement','finished'].includes(room.phase),competitivePeople:()=>[...players,{...room.god,kind:'god'}],
    playerName:id=>players.find(player=>player.id===id)?.name||id,roleById:id=>roles.find(role=>role.id===Number(id)),
    isPassiveRole:id=>[11,20,21].includes(Number(id)),signed:value=>value>0?'+'+value:String(value),
    playerOptions:()=>'<option value="a">凤麟先生</option>',
    escapeHTML:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),
  };
  scope.profileNameMarkup=scope.escapeHTML;
  scope.damageRevisionMarkup=report=>{
    revisionUi.room=room;
    Object.assign(revisionActions,{isJudge:scope.isJudge,escapeHTML:scope.escapeHTML,playerOptions:scope.playerOptions});
    return damageRevisionMarkup(report);
  };
  runInContext(definitions,createContext(scope));
  const a={killerId:'a',gameRound:8,damage:12},b={killerId:'b',gameRound:10,damage:15};
  const report=(id,entries,extra={})=>{const report={id,skillRequestId:'native',playerId:'owner',status:'approved',entries,noTrigger:false,...extra};room.current.damageReports.push(report);return report;};
  return {room,scope,native,a,b,report};
}

test('player and judge overlapping armor reports render one public choice with each exact hit once, without modifying history',()=>{
  const f=fixture();f.report('player',[f.a],{submittedBy:{role:'player'}});f.report('judge',[f.a,f.b],{submittedBy:{role:'judge'}});f.report('player-2',[f.b]);
  const before=plain(f.room.current.damageReports),html=card(f.scope.publicSkillRecordsMarkup(),'owner');
  assert.equal(count(html,'<span>反甲作用人</span>'),1);
  assert.equal(count(html,'凤麟先生 · 第 8 回合 · 12 点伤害'),1);
  assert.equal(count(html,'MMM#5212 · 第 10 回合 · 15 点伤害'),1);
  assert.deepEqual(plain(f.room.current.damageReports),before);
});

test('different rounds, damage and outcomes remain distinct while equivalent omitted loss and numeric strings merge',()=>{
  const f=fixture();f.report('one',[f.a,{...f.a,gameRound:9},{...f.a,damage:13},{...f.a,outcome:'win'},{...f.a,outcome:'tie'}]);
  f.report('two',[{...f.a,outcome:'loss',gameRound:'8',damage:'12'},{killerId:'a',gameRound:null,damage:null}]);
  const reports=plain(f.scope.mergedArmorReports(f.room.current.damageReports));assert.equal(reports.length,1);assert.equal(reports[0].entries.length,6);
  const html=card(f.scope.publicSkillRecordsMarkup(),'owner');assert.equal(count(html,'凤麟先生 · 第 8 回合 · 12 点伤害'),1);
  assert.match(html,/凤麟先生 · 第 9 回合 · 12 点伤害/);assert.match(html,/凤麟先生 · 第 8 回合 · 13 点伤害/);assert.match(html,/胜利 · 不触发/);assert.match(html,/平局 · 不触发/);
});

test('judge hits retain original report IDs for correction and every pending request keeps its confirmation actions',()=>{
  const f=fixture();f.room.phase='playing';f.report('approved-1',[f.a]);f.report('approved-2',[f.a,f.b]);
  f.report('pending-1',[f.a],{status:'pending'});f.report('pending-2',[f.a],{status:'pending'});f.report('rejected',[f.a],{status:'rejected'});
  const html=f.scope.skunkDamageMarkup();assert.equal(count(html,'class="notice-card"'),5);assert.equal(count(html,'>已确认</span>'),2);
  for(const id of ['approved-1','approved-2','rejected'])assert.match(html,new RegExp(`data-report="${id}" data-report-revision="0"`));
  assert.equal(count(html,'>待裁判确认</span>'),2);assert.equal(count(html,'>已退回</span>'),1);
  for(const id of ['pending-1','pending-2']){
    assert.match(html,new RegExp(`data-action="approve-skunk-report" data-report="${id}"`));
    assert.match(html,new RegExp(`data-action="reject-skunk-report" data-report="${id}"`));
  }
  assert.equal(count(html,'data-action="approve-skunk-report"'),2);
});

test('native, parrot and God armor remain separate even when they affect the same player and battle',()=>{
  const f=fixture();f.room.current.skills.push({...f.native,id:'copy-declaration',kind:'copy',roleId:7,playerId:'copy',payload:{targetId:'owner',copiedRoleId:21}},
    {...f.native,id:'copy-use',roleId:7,playerId:'copy',payload:{copiedRoleId:21}},
    {...f.native,id:'god-use',actorType:'god',ownerId:'god'});
  for(const [skillRequestId,playerId] of [['native','owner'],['copy-use','copy'],['god-use','owner']]){
    f.report(skillRequestId+'-1',[f.a],{skillRequestId,playerId});f.report(skillRequestId+'-2',[f.a],{skillRequestId,playerId});
  }
  const html=f.scope.publicSkillRecordsMarkup();
  for(const id of ['owner','copy','god'])assert.equal(count(card(html,id),'凤麟先生 · 第 8 回合 · 12 点伤害'),1);
  assert.match(card(html,'copy'),/鹦鹉 → 刺猬/);assert.match(card(html,'god'),/上帝 · 刺猬/);
  const ledger=f.scope.skunkDamageMarkup();assert.equal(count(ledger,'class="skunk-ledger"'),3);assert.equal(count(ledger,'class="notice-card"'),6);
});

test('legacy reports join their unique player skill while a God report stays in the God record',()=>{
  const f=fixture();f.room.current.skills.push({...f.native,id:'god-use',actorType:'god',ownerId:'god'});
  f.report('legacy',[f.a],{skillRequestId:undefined});f.report('modern',[f.a,f.b]);
  f.report('legacy-god',[f.a],{skillRequestId:undefined,actorType:'god',ownerId:'god'});
  const html=f.scope.publicSkillRecordsMarkup();assert.equal(count(card(html,'owner'),'<span>反甲作用人</span>'),1);
  assert.equal(count(card(html,'owner'),'凤麟先生 · 第 8 回合 · 12 点伤害'),1);assert.equal(count(card(html,'god'),'凤麟先生 · 第 8 回合 · 12 点伤害'),1);
  const ledger=f.scope.skunkDamageMarkup();assert.equal(count(ledger,'class="notice-card"'),3);
});

test('merged no-trigger reports show once and confirmed notes and names stay escaped',()=>{
  const f=fixture();f.report('none-1',[],{noTrigger:true});f.report('none-2',[],{noTrigger:true});
  assert.equal(count(card(f.scope.publicSkillRecordsMarkup(),'owner'),'本局未触发'),1);
  f.room.players[1].name='<img src=x>';f.report('hit-1',[f.a],{judgeNote:'<script>bad</script>'});f.report('hit-2',[f.a],{judgeNote:'额外核对'});
  const html=f.scope.skunkDamageMarkup();assert.equal(count(html,'class="notice-card"'),4);assert.match(html,/&lt;img src=x&gt;/);assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);assert.match(html,/额外核对/);assert.doesNotMatch(html,/<script>|<img/);
});
