import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';

const source=readTournamentSource();
const sampling=readFileSync(new URL('../../dist/js/random-player-selection.js',import.meta.url),'utf8');
function definition(name){
  const position=source.indexOf(`function ${name}(`);
  assert.ok(position>=0,`${name} exists`);
  const start=source.lastIndexOf('\n',position)+1;
  const next=source.slice(start+1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const definitions=['skillFields','syncPredictions','enhancePlayerPickers','randomizePlayerControl','randomPlayerFeedback',
  'readSkillPayload','canEditSkillDeclaration','skillChoiceMarkup','demoRabbitRoundBounds','skillTargetEffectRound',
  'canWithdrawSkill','skillWithdrawalMarkup','withdrawSkillRequest'].map(definition).join('\n');
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

function fixture({phase='pregame',judge=false,random=()=>0.999,busy=false}={}){
  const players=Array.from({length:8},(_,index)=>({id:`p${index+1}`,name:index===0?'自己#5210':`选手${index+1}#${1000+index}`}));
  const room={id:'room',phase,roundNumber:2,workflowVersion:2,players,current:{picks:{p1:14},rankings:[],skills:[]}};
  const events=[],message=[],progress={textContent:''},batch={disabled:true};
  const rows=players.map((player,index)=>({dataset:{predictionPlayer:player.id},index,label:{textContent:''},fields:[]}));
  const group={dataset:{},querySelectorAll(selector){
    if(selector==='[data-prediction-rank]')return rows.flatMap(row=>row.fields);
    if(selector==='.prediction-row')return rows;
    throw new Error(`Unexpected group query ${selector}`);
  },querySelector(selector){
    if(selector==='[data-prediction-progress]')return progress;
    if(selector==='[data-action="random-predictions"]')return batch;
    if(selector==='.player-predictions')return null;
    throw new Error(`Unexpected group selector ${selector}`);
  }};
  const form={dataset:{effectiveRole:'14',originalRole:'14'},elements:{},querySelectorAll:selector=>group.querySelectorAll(selector),querySelector(selector){return selector==='.player-predictions'?group:null;}};
  for(const row of rows){
    row.querySelectorAll=selector=>selector==='[data-prediction-rank]'?row.fields:[];
    row.querySelector=selector=>selector==='[data-prediction-rank]:checked'?row.fields.find(field=>field.checked):selector==='[data-prediction-selection]'?row.label:null;
    row.closest=()=>group;
    row.fields=Array.from({length:8},(_,rank)=>({type:'radio',name:`predictionRank${row.index}`,value:String(rank+1),checked:false,disabled:false,form,isConnected:true,
      setCustomValidity(value){this.error=value;},matches(selector){assert.equal(selector,':disabled');return this.disabled;},
      dispatchEvent(event){events.push({type:event.type,selected:rows.map(item=>item.fields.find(field=>field.checked)?.value||'')});}
    }));
  }
  class FormDataFixture{
    constructor(){this.entries=rows.flatMap((row,index)=>[[`predictionPlayer${index}`,players[index].id],...row.fields.filter(field=>field.checked).map(field=>[field.name,field.value])]);}
    get(key){return this.entries.find(([name])=>name===key)?.[1]??null;}
    [Symbol.iterator](){return this.entries[Symbol.iterator]();}
  }
  const math=Object.create(Math);math.random=random;
  const context=createContext({room,window:{},Math:math,busy,FormData:FormDataFixture,Event:class{constructor(type){this.type=type;}},
    myPlayer:()=>players[0],isJudge:()=>judge,isGodSkill:request=>request.actorType==='god',escapeHTML,
    playerName:id=>players.find(player=>player.id===id)?.name||'未指定',roleById:()=>({name:'猴子'}),peacockTribes:()=>[],
    matchMedia:()=>({matches:true}),toast:msg=>message.push(msg)
  });
  runInContext(sampling,context);runInContext(definitions,context);
  const choose=(index,rank)=>{rows[index].fields.forEach(field=>field.checked=field.value===String(rank));context.syncPredictions(form);};
  const ranks=()=>rows.map(row=>row.fields.find(field=>field.checked)?.value||'');
  const fill=()=>{rows.forEach((row,index)=>row.fields[index].checked=true);context.syncPredictions(group);};
  const root={querySelectorAll(selector){return selector==='.player-predictions'?[group]:[];}};
  const batchButton={dataset:{action:'random-predictions'},closest:()=>group};
  const rowButton=index=>({dataset:{action:'random-prediction'},closest:()=>rows[index]});
  const request=(roleId=14,extra={})=>({id:'monkey-request',playerId:'p1',roleId,status:'approved',automatic:true,automaticReason:'score_only',payload:{predictions:players.map((player,index)=>({playerId:player.id,rank:index+1}))},...extra});
  return {context,room,players,rows,group,form,events,message,progress,batch,root,batchButton,rowButton,choose,ranks,fill,request};
}

test('the editor names each player once and offers eight accessible rank buttons without player dropdowns',()=>{
  const f=fixture();const html=f.context.skillFields(14);
  assert.equal((html.match(/class="prediction-row"/g)||[]).length,8);
  assert.equal((html.match(/type="radio"/g)||[]).length,64);
  assert.equal((html.match(/type="hidden" name="predictionPlayer/g)||[]).length,8);
  assert.doesNotMatch(html,/<select|winnerId|lastId/);
  for(const player of f.players)assert.equal((html.match(new RegExp(`<strong>${player.name}</strong>`,'g'))||[]).length,1);
  assert.match(html,/已占名次自动交换/);
});

test('stored predictions are matched by player ID rather than display name or row order',()=>{
  const f=fixture();f.players[1].name=f.players[0].name;
  const html=f.context.skillFields(14,{predictions:[{playerId:'p2',rank:1},{playerId:'p1',rank:8}]});
  assert.match(html,/name="predictionRank0" data-prediction-rank value="8"[^>]* checked/);
  assert.match(html,/name="predictionRank1" data-prediction-rank value="1"[^>]* checked/);
});

test('unselected ranks are clearly labelled and progress starts empty',()=>{
  const f=fixture();f.context.enhancePlayerPickers(f.root);
  assert.equal(f.progress.textContent,'已选 0 / 8');
  assert.ok(f.rows.every(row=>row.label.textContent==='待选名次'));
  assert.equal(f.batch.disabled,false,'rank fields are not interpreted as player IDs');
});

test('selecting an occupied rank swaps both guesses while preserving all eight unique ranks',()=>{
  const f=fixture();f.fill();f.choose(0,8);
  assert.deepEqual(f.ranks(),['8','2','3','4','5','6','7','1']);
  assert.equal(f.progress.textContent,'已选 8 / 8');
  assert.equal(f.rows[7].label.textContent,'第 1 名');
  assert.ok(f.rows.flatMap(row=>row.fields).every(field=>!field.error));
});

test('assigning an occupied rank to a blank player leaves the previous owner ready for another rank',()=>{
  const f=fixture();f.choose(0,1);f.choose(1,1);
  assert.deepEqual(f.ranks(),['','1','','','','','','']);
  f.choose(0,8);assert.deepEqual(f.ranks().slice(0,2),['8','1']);
  assert.equal(f.progress.textContent,'已选 2 / 8');
});

test('one-click random produces all eight unique ranks and emits only the complete result',()=>{
  const f=fixture();f.context.randomizePlayerControl(f.batchButton);
  assert.deepEqual([...f.ranks()].sort(),['1','2','3','4','5','6','7','8']);
  assert.equal(f.events.length,1);assert.equal(new Set(f.events[0].selected).size,8);
  assert.equal(f.progress.textContent,'已选 8 / 8');
});

test('one-click random also replaces a full saved prediction without leaving stale swaps',()=>{
  const f=fixture();f.fill();f.context.randomizePlayerControl(f.batchButton);
  assert.deepEqual(f.ranks(),['8','1','2','3','4','5','6','7']);
  assert.equal(f.events.length,1);
  f.choose(7,8);assert.deepEqual(f.ranks(),['7','1','2','3','4','5','6','8']);
});

test('the random button for one player exchanges an occupied rank and keeps the other six guesses',()=>{
  const f=fixture();f.fill();f.context.randomizePlayerControl(f.rowButton(0));
  assert.deepEqual(f.ranks(),['8','2','3','4','5','6','7','1']);
  assert.equal(f.events.length,1);
});

test('busy controls and disabled rank groups do not make a random selection',()=>{
  const f=fixture({busy:true});f.context.randomizePlayerControl(f.batchButton);f.context.randomizePlayerControl(f.rowButton(0));
  assert.ok(f.ranks().every(rank=>rank===''));assert.equal(f.events.length,0);
  const disabled=fixture();disabled.rows.forEach(row=>row.fields.forEach(field=>field.disabled=true));
  disabled.context.enhancePlayerPickers(disabled.root);assert.equal(disabled.batch.disabled,true);
  disabled.context.randomizePlayerControl(disabled.rowButton(0));assert.equal(disabled.events.length,0);
});

test('submission keeps the full 8-player prediction payload and no display text fields',()=>{
  const f=fixture();f.fill();f.choose(0,8);
  const payload=JSON.parse(JSON.stringify(f.context.readSkillPayload(f.form)));
  assert.deepEqual(payload,{predictions:f.players.map((player,index)=>({playerId:player.id,rank:Number(f.ranks()[index])}))});
});

test('a copied monkey keeps its parrot identity while submitting the same unique guesses',()=>{
  const f=fixture();f.fill();f.form.dataset.originalRole='7';f.form.dataset.copiedRole='14';
  const payload=JSON.parse(JSON.stringify(f.context.readSkillPayload(f.form)));
  assert.equal(payload.mode,'use');assert.equal(payload.copiedRoleId,14);assert.equal(payload.predictions.length,8);
});

test('editing the owner’s pregame prediction starts with their saved ranking instead of eight blank guesses',async()=>{
  const f=fixture();const request=f.request();request.payload.predictions.reverse();f.room.current.skills=[request];
  const calls=[];let opened=0;
  f.context.act=async(action,payload)=>{calls.push({action,payload});return {ok:true};};
  f.context.document={getElementById:()=>({close(){},querySelector:()=>f.form})};
  f.context.openSkillDialog=()=>{opened++;f.group.dataset={};f.rows.forEach(row=>row.fields.forEach(field=>field.checked=false));};
  assert.match(f.context.skillWithdrawalMarkup(request),/修改名次竞猜/);
  await f.context.withdrawSkillRequest(request.id);
  assert.equal(opened,1);assert.deepEqual(f.ranks(),['1','2','3','4','5','6','7','8']);
  assert.deepEqual(calls.map(call=>call.action),['withdraw_skill']);
  assert.equal(f.progress.textContent,'已选 8 / 8');
  f.choose(0,8);assert.deepEqual(f.ranks(),['8','2','3','4','5','6','7','1']);
});

test('the owner cannot reopen or withdraw a prediction after the game begins',async()=>{
  const f=fixture({phase:'playing'});const request=f.request();f.room.current.skills=[request];
  f.context.act=async()=>{throw new Error('locked predictions must not call the server');};
  assert.equal(f.context.skillWithdrawalMarkup(request),'');
  await f.context.withdrawSkillRequest(request.id);assert.equal(f.message.length,1);
});

for(const phase of ['pregame','playing','postgame'])test(`the player's own predictions remain visible during ${phase}`,()=>{
  const f=fixture({phase});const request=f.request();request.payload.predictions.reverse();
  const html=f.context.skillChoiceMarkup(request);
  assert.match(html,/我的名次竞猜/);assert.equal((html.match(/<li>/g)||[]).length,8);
  assert.ok(html.indexOf('自己#5210→第 1 名')<html.indexOf('选手8#1007→第 8 名'));
  assert.doesNotMatch(html,/data-edit-skill/);
  assert.match(html,phase==='pregame'?/开局前可重新选择/:/赛前竞猜已锁定/);
});

for(const mode of ['native','parrot','god','god-parrot'])test(`judges may hover to edit ${mode} monkey predictions until settlement confirmation`,()=>{
  const f=fixture({judge:true});const request=f.request(mode.endsWith('parrot')?7:14);
  if(mode.endsWith('parrot')){request.kind='use';request.payload.copiedRoleId=14;}
  if(mode.startsWith('god')){request.actorType='god';request.ownerId='god-seat';}
  for(const phase of ['pregame','playing','postgame','settlement']){
    f.room.phase=phase;assert.equal(f.context.canEditSkillDeclaration(request),true);
    const html=f.context.skillChoiceMarkup(request);
    assert.match(html,/class="skill-choice-edit"[^>]*data-edit-skill="1"/);
    assert.match(html,/裁判可修正竞猜/);assert.doesNotMatch(html,/赛前竞猜已锁定/);
  }
  for(const phase of ['complete','finished','picking']){
    f.room.phase=phase;assert.equal(f.context.canEditSkillDeclaration(request),false);assert.doesNotMatch(f.context.skillChoiceMarkup(request),/data-edit-skill/);
  }
  f.room.phase='playing';request.status='rejected';
  assert.equal(f.context.canEditSkillDeclaration(request),false);assert.doesNotMatch(f.context.skillChoiceMarkup(request),/data-edit-skill/);
});

test('prediction names and ranks are escaped when displayed',()=>{
  const f=fixture();f.players[0].name='<img src=x onerror=alert(1)>#5210';
  const request=f.request();request.payload.predictions[0].rank='<script>';
  const html=f.context.skillChoiceMarkup(request);
  assert.doesNotMatch(html,/<img|<script>/);assert.match(html,/&lt;img/);assert.match(html,/第 &lt;script&gt; 名/);
});

test('a player sees only their current monkey prediction after a pregame replacement',()=>{
  const f=fixture();
  f.context.skillRequestMarkup=request=>`<article>${request.id}</article>`;
  f.context.settlementRevealed=()=>false;
  runInContext(definition('skillLogMarkup'),f.context);
  const old=f.request(14,{id:'old-monkey',status:'rejected',withdrawnAt:'2026-10-15T10:00:00Z'});
  const current=f.request(14,{id:'current-monkey'});
  assert.doesNotMatch(f.context.skillLogMarkup([old,current]),/old-monkey/);
  assert.match(f.context.skillLogMarkup([old,current]),/current-monkey/);
  const bird=f.request(7,{id:'withdrawn-bird-monkey',kind:'use',status:'rejected',withdrawnAt:'2026-10-15T10:00:00Z',payload:{copiedRoleId:14}});
  assert.doesNotMatch(f.context.skillLogMarkup([bird,current]),/withdrawn-bird-monkey/);
  const other=f.request(12,{id:'withdrawn-other-animal',status:'rejected',withdrawnAt:'2026-10-15T10:00:00Z'});
  assert.match(f.context.skillLogMarkup([other,current]),/withdrawn-other-animal/);
});
