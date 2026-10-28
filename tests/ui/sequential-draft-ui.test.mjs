import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start>=0,`${name} exists`);
  const next=source.slice(start+1).search(/\n(?:async )?function \w+\(/);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const functions=['stageProgressMarkup','draftProgressMarkup','sequentialDraft','crowdPickState','crowdPickReadyMarkup','confirmPickAnimal','openCrowdPickAdvanceDialog','submitCrowdPickAdvance','stageDraftTurnId','draftRosterOrder','draftPlayerStatusMarkup','sortedDraftAnimals','stageDraftAnimalMarkup','stageDraftPhaseMarkup','updateStageDraft','legacyDraftPhaseMarkup','draftAnimalMarkup','draftPhaseMarkup','stepperMarkup','seatPhaseMarkup','skillTargetEffectRound','skillTargetPlayerOptions','skillTargetAttributes','targetField','demoRabbitRoundBounds','skillFields','playerOptions','isArmorRequest','isPassiveRole'].map(definition).join('\n');
const clickStart=source.indexOf("document.addEventListener('click',async event=>{const button=event.target.closest('button')");
const clickHandler=source.slice(clickStart,source.indexOf('\nlet battleTagCopyPointer',clickStart));
const rolesScope=createContext({window:{}});runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),rolesScope);
const roles=rolesScope.window.ZOO_ROLES;
const escapeHTML=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
function fixture({judge=true,mine='p8',phase='ban',round=2}={}){
  const players=Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`选手${i+1}`,number:i+1}));
  const room={id:'draft-ui',roundNumber:round,workflowVersion:2,settings:{draftWorkflowVersion:3},phase,players,current:{draftWorkflowVersion:3,banOrder:['p8','p7','p6'],pickOrder:players.map(p=>p.id).reverse(),draftTurnId:'p8',lockedPickIds:[],bans:{},banConfirmed:{},picks:{},rankings:[],skills:[]}};
  const calls=[],messages=[],listeners=new Map();
  const dialog={innerHTML:'',open:false,showModal(){this.open=true;},close(){this.open=false;}};
  const context=createContext({room,roles,busy:false,editingPlayerId:null,selectionKey:'',banSelection:new Set(),escapeHTML,app:{contains:()=>true},
    document:{addEventListener:(name,callback)=>listeners.set(name,callback),getElementById:()=>dialog},matchMedia:()=>({matches:false}),isJudge:()=>judge,myPlayer:()=>players.find(p=>p.id===mine),
    playerName:id=>players.find(p=>p.id===id)?.name||'未指定',playerById:id=>players.find(p=>p.id===id),roleById:id=>roles.find(r=>r.id===Number(id)),
    phaseLabels:{lobby:'入座',ban:'选禁',draw:'随机动物',pick:'选角',pregame:'赛前准备',playing:'对局',postgame:'局后技能',settlement:'结算',finished:'完赛'},
    legacySeatPhaseMarkup:()=>'<button data-action="draw">随机抽签 1–8 序号</button>',legacyStepperMarkup:()=>'',
    toast:(message,error)=>messages.push({message,error}),async act(type,payload){calls.push({type,payload:JSON.parse(JSON.stringify(payload))});room.current.picks[payload.playerId]=payload.roleId;room.current.bans[payload.playerId]=payload.roles;}
  });
  runInContext(functions+'\n'+clickHandler+'\n'+source.split('\n').find(line=>line.startsWith("document.addEventListener('contextmenu'")),context);
  const click=async (dataset,event={})=>{const button={dataset,disabled:false,hasAttribute:()=>false,matches:()=>false};await listeners.get('click')({detail:0,...event,target:{closest:()=>button}});};
  return {context,room,calls,messages,click,dialog,listeners,button:(id,player='p8')=>({dataset:{role:String(id),player}})};
}

test('first-round seating starts drawing directly and its stepper contains no ban stage',()=>{
  const f=fixture({phase:'lobby',round:1});
  const seat=f.context.seatPhaseMarkup();
  assert.match(seat,/data-action="draw"/);assert.match(seat,/随机动物与序号/);assert.doesNotMatch(seat,/begin_ban|BAN/);
  assert.doesNotMatch(f.context.stepperMarkup(),/>选禁</);
});

test('sequential draft shows visible mouse guidance, individual progress and a gated confirmation',()=>{
  const f=fixture();let html=f.context.stageDraftPhaseMarkup();
  assert.match(html,/左键选择动物 · 右键禁用动物/);assert.match(html,/再次左键可撤回选择；再次右键可撤回禁用/);assert.match(html,/Shift＋Enter/);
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

test('desktop left click selects and right click bans for players and proxy judges',async()=>{
  for(const judge of [false,true]){
    const f=fixture({judge}),dataset={draft:'stage',role:'21',player:'p8'};
    await f.click(dataset,{detail:1,pointerType:'mouse'});
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:21,roles:[],confirmed:false});
    await f.click(dataset,{detail:1,pointerType:'mouse'});
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:null,roles:[],confirmed:false});
    const button={dataset,disabled:false};let prevented=false;
    await f.listeners.get('contextmenu')({target:{closest:()=>button},preventDefault(){prevented=true;}});
    assert.equal(prevented,true);
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:null,roles:[21],confirmed:false});
    await f.listeners.get('contextmenu')({pointerType:'mouse',target:{closest:()=>button},preventDefault(){}});
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:null,roles:[],confirmed:false},'right click withdraws its ban');
    await f.click(dataset,{detail:1,pointerType:'touch'});
    assert.equal(f.calls.at(-1).payload.roleId,21);
    await f.click({action:'stage-ban-role',role:'1',player:'p8'});
    assert.deepEqual(f.calls.at(-1).payload.roles,[1]);
    await f.click(dataset);
    assert.equal(f.calls.at(-1).payload.roleId,null,'keyboard Enter toggles selection');
    await f.click({action:'stage-ban-role',role:'1',player:'p8'});
    const count=f.calls.length;
    await f.listeners.get('contextmenu')({pointerType:'touch',target:{closest:()=>button},preventDefault(){}});
    assert.equal(f.calls.length,count,'touch long press never chooses or bans');
    f.context.matchMedia=()=>({matches:true});
    await f.listeners.get('contextmenu')({target:{closest:()=>button},preventDefault(){}});
    assert.equal(f.calls.length,count,'legacy long press on a coarse pointer never chooses or bans');
    await f.listeners.get('contextmenu')({pointerType:'mouse',target:{closest:()=>button},preventDefault(){}});
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:null,roles:[21],confirmed:false},'an attached mouse can right-click to ban on a coarse-pointer device');
  }
});

test('phone taps and compatibility clicks select in manual views while automatic observers stay read-only',async()=>{
  for(const mode of [null,'player','judge','auto','test'])for(const coarse of [false,true]){
    for(const event of [{detail:1,pointerType:'touch'},{detail:1,pointerType:'pen'},{detail:1},{detail:1,sourceCapabilities:{firesTouchEvents:true}}]){
      const f=fixture({judge:mode!=='player'}),dataset={draft:'stage',role:'21',player:'p8'};
      if(mode)f.room.demo={mode,...(mode==='auto'?{observer:{}}:{})};
      f.context.matchMedia=()=>({matches:coarse});
      await f.click(dataset,event);
      if(mode==='auto'){
        await f.click({action:'stage-ban-role',role:'1',player:'p8'},event);
        assert.equal(f.calls.length,0,'automatic observers cannot choose or ban');
        continue;
      }
      assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:21,roles:[],confirmed:false},`${mode||'production'} card tap selects`);
      await f.click({action:'stage-ban-role',role:'1',player:'p8'},event);
      assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:21,roles:[1],confirmed:false},'only the explicit ban button adds a ban');
      await f.click({action:'stage-ban-role',role:'1',player:'p8'},event);
      assert.deepEqual(f.calls.at(-1).payload.roles,[],'explicit ban button withdraws a ban');
      await f.click(dataset,event);
      assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:null,roles:[],confirmed:false},'repeated taps withdraw selection without banning');
    }
  }
});

test('later stages have two and three bans and spectators cannot select or confirm for another player',()=>{
  for(const [id,rank,bans] of [['p7',7,2],['p6',6,3]]){
    const f=fixture({judge:false,mine:'p1'});f.room.current.draftTurnId=id;
    for(const previous of f.room.current.banOrder.slice(0,f.room.current.banOrder.indexOf(id)))f.room.current.banConfirmed[previous]=true;
    const html=f.context.stageDraftPhaseMarkup();
    assert.match(html,new RegExp(`选 1，禁 ${bans}`));assert.match(html,new RegExp(`等待第 ${rank} 名选禁`));
    assert.doesNotMatch(html,/data-action="confirm-stage-draft"|data-action="stage-ban-role"/);
    f.room.current.picks[id]=21;f.room.current.bans[id]=[1,2,3].slice(0,bans);
    assert.doesNotMatch(f.context.stageDraftPhaseMarkup(),/draft-stage-phase is-draft-ready/,'spectators never get a confirmation cue');
  }
});

test('real animal, ban and confirmation clicks use the legal turn when its cached id is absent or stale for players and judges',async()=>{
  for(const judge of [false,true])for(const cached of [null,undefined,'p6','removed-player']){
    const f=fixture({judge});f.room.current.draftTurnId=cached;
    const html=f.context.stageDraftPhaseMarkup();
    assert.match(html,/data-draft="stage" data-player="p8"[^>]*aria-label="选择 刺猬"(?![^>]*disabled)/);
    await f.click({draft:'stage',role:'21',player:'p8'});
    await f.click({action:'stage-ban-role',role:'1',player:'p8'});
    await f.click({action:'confirm-stage-draft',player:'p8'});
    assert.deepEqual(f.calls.map(call=>call.type),['stage_draft','stage_draft','stage_draft']);
    assert.deepEqual(f.calls.at(-1).payload,{playerId:'p8',roleId:21,roles:[1],confirmed:true});
  }
});

test('confirmed turns cannot act again when a stale cached id still points to them',async()=>{
  const f=fixture({judge:false,mine:'p7'});
  f.room.current.banConfirmed.p8=true;f.room.current.picks.p8=21;f.room.current.bans.p8=[1];
  assert.equal(f.context.stageDraftTurnId(),'p7');
  assert.match(f.context.stageDraftPhaseMarkup(),/data-draft="stage" data-player="p7"/);
  await f.click({draft:'stage',role:'13',player:'p8'});
  await f.click({action:'confirm-stage-draft',player:'p8'});
  assert.equal(f.calls.length,0);
  await f.click({draft:'stage',role:'13',player:'p7'});
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].payload.playerId,'p7');
  for(const id of f.room.current.banOrder)f.room.current.banConfirmed[id]=true;
  assert.equal(f.context.stageDraftTurnId(),null);
  await f.click({draft:'stage',role:'13',player:'p7'});
  await f.click({action:'confirm-stage-draft',player:'p7'});
  assert.equal(f.calls.length,1);
});

test('a returning player can select and confirm after manual reseating using the real ownership lookup',async()=>{
  const f=fixture({judge:false}),returning=f.room.players.find(player=>player.id==='p8');
  Object.assign(f.context,{session:{name:returning.name,role:'player'},ownedPlayerId:returning.id,demoSkillActorId:null});
  const actualOwnership=source.slice(source.indexOf('const isSeated = '),source.indexOf('const isJudge = ')).replace('const isSeated = ','globalThis.isSeated = ').replace('const myPlayer = ','globalThis.myPlayer = ');
  runInContext(actualOwnership,f.context);
  Object.assign(returning,{membership:'left',seat:null,connected:false});f.room.current.draftTurnId=null;
  assert.equal(f.context.myPlayer(),undefined);
  await f.click({draft:'stage',role:'21',player:'p8'});assert.equal(f.calls.length,0);
  Object.assign(returning,{membership:'active',seat:8,connected:true});
  assert.equal(f.context.myPlayer().id,'p8');
  await f.click({draft:'stage',role:'21',player:'p8'});
  await f.click({action:'stage-ban-role',role:'1',player:'p8'});
  await f.click({action:'confirm-stage-draft',player:'p8'});
  assert.equal(f.calls.length,3);assert.equal(f.calls.at(-1).payload.confirmed,true);
});

test('sequential bans show three players and a crowd overview while group picks keep all eight names',()=>{
  const f=fixture();
  Object.assign(f.room.players.find(player=>player.id==='p8'),{connected:false,membership:'active',seat:8});
  Object.assign(f.room.players.find(player=>player.id==='p3'),{connected:false,membership:'left',seat:null,lastSeat:3});
  f.room.phase='ban';
  const banHtml=f.context.draftPhaseMarkup();
  const orderHtml=banHtml.match(/<ol class="turn-order"[^>]*>([\s\S]*?)<\/ol>/)[1];
  assert.equal((orderHtml.match(/data-draft-player=/g)||[]).length,3);
  for(let number=6;number<=8;number++)assert.match(orderHtml,new RegExp(`data-draft-player="p${number}"`));
  for(let number=1;number<=5;number++)assert.doesNotMatch(orderHtml,new RegExp(`选手${number}`));
  assert.equal((orderHtml.match(/class="crowd-step"/g)||[]).length,1);
  assert.match(orderHtml,/<strong>众选<\/strong><small>其余五人同时选择<\/small>/);
  assert.equal((banHtml.match(/离线 · 裁判可代选/g)||[]).length,1);
  f.room.phase='pick';
  const pickHtml=f.context.draftPhaseMarkup();
  assert.equal((pickHtml.match(/data-draft-player=/g)||[]).length,8);
  for(let number=1;number<=8;number++)assert.match(pickHtml,new RegExp(`data-draft-player="p${number}"`));
  assert.equal((pickHtml.match(/离线 · 裁判可代选/g)||[]).length,2);
  f.room.phase='ban';
  assert.match(f.context.stageDraftPhaseMarkup(),/data-action="confirm-stage-draft" data-player="p8"/,'judges can act for the offline current participant');
});

test('legacy bans display the complete roster and let judges select an offline participant for a proxy ban',()=>{
  const f=fixture();f.room.current.draftWorkflowVersion=2;f.room.settings.draftWorkflowVersion=2;
  f.room.current.banOrder=['p8','p7'];
  Object.assign(f.room.players.find(player=>player.id==='p8'),{connected:false,membership:'left',seat:null});
  const html=f.context.draftPhaseMarkup();
  assert.equal((html.match(/data-draft-player=/g)||[]).length,8);
  assert.match(html,/<select data-player-picker id="draft-player"/);
  assert.match(html,/<option value="p8" selected>选手8（离线，裁判代选）/);
  assert.match(html,/data-draft="ban" data-player="p8"[^>]*>/);
  const player=fixture({judge:false,mine:'p1'});player.room.current.draftWorkflowVersion=2;player.room.settings.draftWorkflowVersion=2;player.room.current.banOrder=['p8','p7'];
  assert.doesNotMatch(player.context.draftPhaseMarkup(),/id="draft-player"/);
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

test('crowd readiness appears only for the five choosing players and becomes cancelable after their own confirmation',async()=>{
  const f=fixture({phase:'pick',judge:false,mine:'p1'});
  Object.assign(f.room.current,{lockedPickIds:['p8','p7','p6'],picks:{p8:21,p7:19,p6:18,p1:7},pickReady:{}});
  let html=f.context.draftPhaseMarkup();
  assert.match(html,/aria-label="众选准备进度"[^>]*aria-valuenow="0"/);
  assert.match(html,/等待确认/);assert.doesNotMatch(html,/等待选角/);
  assert.ok(html.indexOf('data-action="confirm-pick-animal"')>html.indexOf('crowd-pick-progress'));
  assert.ok(html.indexOf('data-action="confirm-pick-animal"')<html.indexOf('<ol class="turn-order"'),'readiness is on the progress row above the animal grid');
  assert.doesNotMatch(html,/crowd-pick-confirmation|phase-actions animal-ready-actions/);
  assert.match(html,/鹦鹉 · 待准备/);
  assert.match(html,/data-action="confirm-pick-animal" data-ready="true" data-submit >准备就绪/);
  f.context.act=async(type,payload)=>f.calls.push({type,payload:JSON.parse(JSON.stringify(payload))});
  await f.click({action:'confirm-pick-animal',ready:'true'});
  assert.deepEqual(f.calls[0],{type:'confirm_pick_animal',payload:{playerId:'p1',draftRound:2,expectedRoleId:7,ready:true}});
  f.room.current.pickReady.p1={roundNumber:2,roleId:7};
  html=f.context.draftPhaseMarkup();assert.match(html,/aria-label="众选准备进度"[^>]*aria-valuenow="1"/);assert.match(html,/data-ready="false"[^>]*>取消就绪/);
  await f.click({action:'confirm-pick-animal',ready:'false'});assert.equal(f.calls[1].payload.ready,false);
  f.room.current.picks.p1=8;html=f.context.draftPhaseMarkup();assert.match(html,/aria-label="众选准备进度"[^>]*aria-valuenow="0"/);
  f.room.current.pickReady.p1={roundNumber:1,roleId:8};assert.match(f.context.draftPhaseMarkup(),/aria-label="众选准备进度"[^>]*aria-valuenow="0"/);
  const locked=fixture({phase:'pick',judge:false,mine:'p8'});locked.room.current.lockedPickIds=['p8','p7','p6'];
  assert.doesNotMatch(locked.context.draftPhaseMarkup(),/data-action="confirm-pick-animal"/);
  const judge=fixture({phase:'pick'});assert.doesNotMatch(judge.context.draftPhaseMarkup(),/data-action="confirm-pick-animal"/);
});

test('tutorial, judge, automatic and test snapshots share crowd progress and require explicit readiness',()=>{
  for(const mode of ['player','judge','auto','test']){
    const f=fixture({phase:'pick',judge:mode==='judge'||mode==='auto',mine:'p1'});
    f.room.demo={mode};
    Object.assign(f.room.current,{lockedPickIds:['p8','p7','p6'],picks:{p8:21,p7:19,p6:18,p1:7},pickReady:{}});
    let html=f.context.draftPhaseMarkup();
    assert.match(html,/crowd-pick-progress/);assert.match(html,/aria-label="众选准备进度"[^>]*aria-valuenow="0"/);
    if(mode==='player'||mode==='test')assert.match(html,/stage-progress-actions"><button[^>]*data-action="confirm-pick-animal"/);
    f.room.current.pickReady.p1={roleId:7,roundNumber:2};
    html=f.context.draftPhaseMarkup();assert.match(html,/aria-label="众选准备进度"[^>]*aria-valuenow="1"/);
  }
});

test('judge next-step clicks confirm the current unready crowd and never open a bypass with missing animals',async()=>{
  const f=fixture({phase:'pick'});
  Object.assign(f.room.current,{lockedPickIds:['p8','p7','p6'],picks:Object.fromEntries(f.room.players.map((p,i)=>[p.id,i+1])),pickReady:{p1:{roundNumber:2,roleId:1}}});
  f.context.act=async(type,payload)=>{f.calls.push({type,payload:JSON.parse(JSON.stringify(payload))});return f.room;};
  await f.click({action:'advance'});
  assert.equal(f.calls.length,0);assert.equal(f.dialog.open,true);
  assert.match(f.dialog.innerHTML,/以下 4 位选手尚未就绪/);assert.match(f.dialog.innerHTML,/强制下一步/);
  assert.doesNotMatch(f.dialog.innerHTML,/<li>选手[1678]<\/li>/);
  const form={dataset:{room:f.room.id,round:'2',waiting:JSON.stringify(['p2','p3','p4','p5'])}};
  await f.context.submitCrowdPickAdvance(form);
  assert.deepEqual(f.calls[0],{type:'advance',payload:{skipPickReadyPlayerIds:['p2','p3','p4','p5']}});
  assert.equal(f.dialog.open,false);
  f.calls.length=0;f.room.current.pickReady.p2={roundNumber:2,roleId:2};
  await f.context.submitCrowdPickAdvance(form);assert.equal(f.calls.length,0);assert.match(f.messages.at(-1).message,/状态已变化/);
  form.dataset.round='1';await f.context.submitCrowdPickAdvance(form);assert.equal(f.calls.length,0);
  delete f.room.current.picks.p3;await f.click({action:'advance'});
  assert.equal(f.dialog.open,false);assert.equal(f.calls.length,0);assert.match(f.messages.at(-1).message,/完成所有选角/);
});

test('fully ready crowd proceeds directly and judges cannot send player ready actions',async()=>{
  const f=fixture({phase:'pick'});f.room.current.lockedPickIds=['p8','p7','p6'];
  f.room.players.forEach((player,i)=>f.room.current.picks[player.id]=i+1);
  f.room.current.pickReady=Object.fromEntries(f.room.players.slice(0,5).map((player,i)=>[player.id,{roundNumber:2,roleId:i+1}]));
  f.context.act=async(type,payload)=>f.calls.push({type,payload:JSON.parse(JSON.stringify(payload))});
  await f.click({action:'advance'});assert.deepEqual(f.calls[0],{type:'advance',payload:{}});assert.equal(f.dialog.open,false);
  await f.click({action:'confirm-pick-animal',ready:'true'});assert.equal(f.calls.length,1);
});

test('crowd controls rendered during an action unlock afterward while a missing animal remains disabled',()=>{
  const f=fixture({phase:'pick',judge:false,mine:'p1'});
  f.room.current.lockedPickIds=['p8','p7','p6'];f.room.current.picks.p1=7;
  f.context.refreshEvidenceDialog=()=>{};runInContext(definition('setBusy'),f.context);
  for(const selected of [true,false]){
    if(selected)f.room.current.picks.p1=7;else delete f.room.current.picks.p1;
    f.context.busy=true;
    const tag=f.context.crowdPickReadyMarkup().match(/<button[^>]+data-action="confirm-pick-animal"[^>]*>/)[0];
    const button={disabled:true,dataset:{busyWasDisabled:tag.match(/data-busy-was-disabled="([01])"/)[1]}};
    f.context.document.querySelectorAll=()=>[button];
    f.context.setBusy(false);assert.equal(button.disabled,!selected);
  }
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
