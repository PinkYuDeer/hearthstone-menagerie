import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
const declarations=source.slice(source.indexOf('const DRAW_DURATION ='),source.indexOf('const escapeHTML ='));
const presentation=source.slice(source.indexOf('function drawAssigned('),source.indexOf('function notifySkills('));
const refreshClock=source.slice(source.indexOf('function animalRefreshClock('),source.indexOf('function animalRefreshWallet('));
const roster=source.slice(source.indexOf('const roomAnimalRoles ='),source.indexOf('const playerById ='));
const previews=source.slice(source.indexOf('function captureSelectionPreviewDisclosures('),source.indexOf('const demoClient'));
const start=Date.parse('2026-10-04T10:00:00.000Z');
const plain=value=>JSON.parse(JSON.stringify(value));
const revealGaps=[400,358,317,275,233,192,150];
const revealSpan=1925;

function makeRoom(id='timing-room'){
  const players=Array.from({length:8},(_,index)=>({id:`p${index+1}`,name:`选手 ${index+1}`,number:index+1,seat:index+1}));
  return {id,phase:'draw',roundNumber:1,workflowVersion:2,players,
    current:{drawStartedAt:new Date(start).toISOString(),picks:Object.fromEntries(players.map((player,index)=>[player.id,index+1])),bans:{p1:[19],p2:[20]}}};
}

function fixture({room=makeRoom(),clock=start,reduced=false,judge=false}={}){
  let now=clock,timerId=0,cards=[],previousRolling=new Set();
  const timers=new Map(),writes=[],animations=[],reveals=[],actions=[],renders=[];
  const roles=Array.from({length:20},(_,index)=>({id:index+1,name:`动物 ${index+1}`,skill:`技能 ${index+1}`}));
  class ClockDate extends Date { static now(){return now;} }
  function textNode(playerId,field,initial=''){
    let text=initial;
    return {
      get textContent(){return text;},
      set textContent(value){text=value;writes.push({playerId,field,value,at:now});},
      getAnimations(){return [];},
      animate(frames,options){animations.push({playerId,frames,options,at:now});},
    };
  }
  function card(player){
    const refreshing=scope.animalRefreshRemaining(player)>0;
    const nodes={name:textNode(player.id,'name'),skill:textNode(player.id,'skill'),number:textNode(player.id,'number',refreshing?String(player.number):'')};
    return {dataset:{drawPlayer:player.id,...refreshing?{drawRefresh:'true'}:{}},nodes,querySelector(selector){
      if(selector==='[data-draw-number]'&&refreshing)return null;
      return nodes[selector==='[data-draw-name]'?'name':selector==='[data-draw-skill]'?'skill':'number'];
    }};
  }
  const scope=createContext({room,roles,Date:ClockDate,
    app:{querySelectorAll:()=>cards},isJudge:()=>judge,act:type=>actions.push(type),
    matchMedia:()=>({matches:reduced}),playerById:id=>scope.room.players.find(player=>player.id===id),
    setTimeout(callback,delay){const id=++timerId;timers.set(id,{callback,due:now+delay});return id;},
    clearTimeout(id){timers.delete(id);},
    render(){rebuild();renders.push(now);scope.syncDrawPresentation();},
  });
  runInContext(roster+refreshClock+declarations+presentation,scope);
  function rebuild(){
    const rolling=scope.room.players.filter(player=>scope.drawPresentationRemaining(player)>0);
    const next=new Set(rolling.map(player=>player.id));
    for(const id of previousRolling)if(!next.has(id))reveals.push({playerId:id,at:now});
    previousRolling=next;cards=rolling.map(card);
  }
  rebuild();
  function runUntil(target){
    let callbacks=0;
    while(true){
      const next=[...timers.entries()].sort((a,b)=>a[1].due-b[1].due)[0];
      if(!next||next[1].due>target)break;
      assert.ok(++callbacks<20000,'the draw scheduler must make forward progress');
      now=next[1].due;timers.delete(next[0]);next[1].callback();
    }
    now=target;
  }
  return {scope,roles,writes,animations,reveals,actions,renders,timers,
    cards:()=>cards,clock:()=>now,runUntil,rebuild,
    setClock(value){now=value;},
    fallback(value){runInContext(`drawFallbackStarts.set(drawResultKey(),${value});`,scope);rebuild();},
    resetCache(){runInContext("drawPlanKey='';drawPlan=null;",scope);},
  };
}

test('all room plans shorten the seven reveal gaps from 400ms to 150ms across a 1.925 second span',()=>{
  for(let index=0;index<100;index++){
    const f=fixture({room:makeRoom(`room-${index}`)}),plan=f.scope.drawTimingPlan();
    assert.equal(new Set(plan.order).size,8);
    assert.deepEqual([...plan.order].sort(),f.scope.room.players.map(player=>player.id).sort());
    const times=plan.order.map(id=>plan.players[id].revealAfter);
    assert.ok(times[0]>=5000,'the first card must receive a full five seconds of randomization');
    assert.ok(times[0]<5500,'the first result should appear promptly after randomization');
    const gaps=times.slice(1).map((time,player)=>time-times[player]);
    assert.deepEqual(gaps,revealGaps,`room ${index} uses the rounded descending cadence`);
    assert.equal(gaps[0],400);assert.equal(gaps.at(-1),150);
    assert.ok(gaps.every(Number.isInteger));assert.ok(gaps.slice(1).every((gap,index)=>gap<gaps[index]));
    assert.equal(times.at(-1)-times[0],revealSpan);
    assert.equal(gaps.reduce((sum,gap)=>sum+gap,0),revealSpan);
    assert.equal(plan.duration,times.at(-1));
  }
});

test('demo time offsets preserve the same draw and seat refresh deadlines after observer navigation',()=>{
  const offset=120000,room=makeRoom('observer-clock');
  room.demo={mode:'test',refreshCoins:{simulated:true,balance:2,clockOffsetMs:offset}};
  room.current.drawStartedAt=new Date(start+offset).toISOString();
  const f=fixture({room}),player=room.players[0],duration=f.scope.drawTimingPlan().players[player.id].revealAfter;
  assert.equal(f.scope.drawCardRemaining(player),duration);
  f.setClock(start+duration);assert.equal(f.scope.drawCardRemaining(player),0);
  f.setClock(start+8000);
  room.current.picks[player.id]=24;
  room.current.animalRefreshes=[{playerId:player.id,fromRoleId:1,toRoleId:24,createdAt:new Date(start+offset+8000).toISOString()}];
  assert.equal(f.scope.animalRefreshRemaining(player),2800);
  f.setClock(start+10799);assert.equal(f.scope.animalRefreshRemaining(player),1);
  f.setClock(start+10800);assert.equal(f.scope.animalRefreshRemaining(player),0);
});

test('judge, player, refresh and seat rearrangement share exactly the same plan',()=>{
  const original=makeRoom('shared-room'),expected=plain(fixture({room:original}).scope.drawTimingPlan());
  const moved=structuredClone(original);
  moved.players.reverse();
  moved.players.forEach((player,index)=>{player.seat=index+1;player.name+='改名';player.connected=index%2===0;});
  for(const options of [{room:structuredClone(original),judge:true},{room:moved},{room:structuredClone(original),clock:start+3200},
    {room:structuredClone(original),reduced:true},{room:structuredClone(original),reduced:true,judge:true}]){
    const f=fixture(options);
    assert.deepEqual(plain(f.scope.drawTimingPlan()),expected);
    f.resetCache();assert.deepEqual(plain(f.scope.drawTimingPlan()),expected);
  }
});

test('a redraw or a changed assignment generates a fresh plan instead of retaining the old cached sequence',()=>{
  const f=fixture(),first=plain(f.scope.drawTimingPlan());
  f.scope.room.current.drawStartedAt=new Date(start+60000).toISOString();
  const redrawn=plain(f.scope.drawTimingPlan());assert.notDeepEqual(redrawn,first);
  f.scope.room.current.picks.p1=12;
  assert.notDeepEqual(plain(f.scope.drawTimingPlan()),redrawn);
  const variants=Array.from({length:12},(_,index)=>plain(fixture({room:makeRoom(`variant-${index}`)}).scope.drawTimingPlan()));
  assert.ok(new Set(variants.map(plan=>plan.order.join('|'))).size>8,'rooms must not reveal every card in a fixed shared order');
});

test('each card has its own irregular cadence and substantially decelerates before revealing',()=>{
  for(let index=0;index<24;index++){
    const plan=fixture({room:makeRoom(`cadence-${index}`)}).scope.drawTimingPlan();
    assert.equal(new Set(Object.values(plan.players).map(entry=>entry.refreshes.join(','))).size,8);
    assert.ok(new Set(Object.values(plan.players).map(entry=>entry.refreshes[0])).size>=5,'first rolls should not all use a shared tick');
    for(const entry of Object.values(plan.players)){
      const intervals=entry.refreshes.slice(1).map((time,index)=>time-entry.refreshes[index]);
      assert.ok(intervals.every(interval=>interval>0));
      assert.ok(entry.refreshes.at(-1)<entry.revealAfter);
      const sample=Math.max(3,Math.floor(intervals.length/4));
      const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
      assert.ok(mean(intervals.slice(-sample))>mean(intervals.slice(0,sample))*2.5,'later rolls must visibly slow down');
      assert.ok(new Set(intervals).size>sample,'jitter must vary the visible roll spacing');
    }
  }
});

test('frame lookup changes only at a card own refresh boundary and resumes correctly after a page refresh',()=>{
  const f=fixture(),player=f.scope.room.players[3],entry=f.scope.drawTimingPlan().players[player.id];
  for(const [index,offset] of entry.refreshes.entries()){
    const before=f.scope.drawRollFrame(player,f.scope.room,start+offset-1);
    const after=f.scope.drawRollFrame(player,f.scope.room,start+offset);
    assert.equal(before.step,index);assert.equal(after.step,index+1);
    assert.equal(before.nextAt,start+offset);
    assert.ok(after.nextAt>start+offset);
    assert.equal(after.salt,entry.salt);
    assert.ok(after.progress>=before.progress&&after.progress<=1);
  }
  const refreshed=fixture({clock:start+2300});
  assert.deepEqual(plain(refreshed.scope.drawRollFrame(player)),plain(f.scope.drawRollFrame(player,f.scope.room,start+2300)));
});

test('the scheduler updates only cards whose individual next roll became due',()=>{
  const f=fixture({clock:start+1800});f.scope.syncDrawPresentation();
  const plan=f.scope.drawTimingPlan(),before=new Map(f.cards().map(card=>[card.dataset.drawPlayer,Number(card.dataset.drawStep)]));
  const next=Math.min(...[...f.timers.values()].map(timer=>timer.due));
  f.writes.length=0;f.animations.length=0;
  f.runUntil(next);
  const expected=f.scope.room.players.filter(player=>f.scope.drawRollFrame(player,f.scope.room,next).step>before.get(player.id)).map(player=>player.id).sort();
  const changed=[...new Set(f.writes.map(write=>write.playerId))].sort();
  assert.deepEqual(changed,expected);assert.ok(changed.length>0&&changed.length<8);
  assert.deepEqual([...new Set(f.animations.map(animation=>animation.playerId))].sort(),expected);
  assert.ok(changed.every(id=>plan.players[id]));
});

test('repeated synchronization at the same frame does not rewrite names or restart animations',()=>{
  const f=fixture({clock:start+2400});f.scope.syncDrawPresentation();
  f.writes.length=0;f.animations.length=0;
  for(let repeat=0;repeat<15;repeat++)f.scope.syncDrawPresentation();
  assert.equal(f.writes.length,0);assert.equal(f.animations.length,0);
  assert.equal(f.timers.size,1,'rerenders must not accumulate overlapping presentation loops');
});

test('rebuilding the page restores current identities without restarting all rolling animations',()=>{
  const f=fixture({clock:start+2600});f.scope.syncDrawPresentation();
  const frames=new Map(f.scope.room.players.map(player=>[player.id,plain(f.scope.drawRollFrame(player))]));
  f.writes.length=0;f.animations.length=0;f.scope.render();
  assert.equal(f.animations.length,0);
  const pool=f.roles.filter(role=>![19,20].includes(role.id));
  for(const card of f.cards()){
    const frame=frames.get(card.dataset.drawPlayer),candidate=pool[(frame.step*7+frame.salt)%pool.length];
    assert.equal(Number(card.dataset.drawStep),frame.step);
    assert.equal(card.nodes.name.textContent,candidate.name);
    assert.equal(card.nodes.skill.textContent,candidate.skill);
  }
  f.runUntil(Math.min(...[...f.timers.values()].map(timer=>timer.due)));
  assert.ok(f.animations.length>0&&f.animations.length<8,'only subsequent due cards should animate');
});

test('the real page renderer does not replay the panel entrance when individual cards or the complete draw are revealed',()=>{
  const f=fixture(),panelAnimations=[];
  const renderSource=source.slice(source.indexOf('function render(){'),source.indexOf('function readCookie('));
  f.scope.sessionRestorePending=false;f.scope.session={role:'judge'};f.scope.hallView='active';
  f.scope.renderedScene='';f.scope.arenaPinnedFlips=new Set();f.scope.arenaHoveredFlips=new Set();f.scope.auditRoundNumber=null;
  f.scope.renderContents=f.rebuild;f.scope.syncCollaborationAlert=()=>{};f.scope.restoreArenaFlips=()=>{};
  f.scope.selectionPreviewHandles=[];f.scope.selectionPreviewDisclosures=new Map();
  f.scope.demoGuide=null;
  f.scope.app.querySelectorAll=selector=>selector==='[data-draw-player]'?f.cards():selector==='[data-hero-selection-key]'?[]:[{animate(){panelAnimations.push(f.clock());}}];
  runInContext(previews+renderSource,f.scope);
  f.scope.render();assert.equal(panelAnimations.length,1,'entering the draw page still gets its initial transition');
  for(let repeat=0;repeat<5;repeat++)f.scope.render();
  const plan=f.scope.drawTimingPlan();f.runUntil(start+plan.players[plan.order[6]].revealAfter);
  assert.equal(f.reveals.length,7);assert.equal(panelAnimations.length,1,'partial reveal renders must leave the panel entrance alone');
  f.runUntil(start+plan.duration);
  assert.equal(f.reveals.length,8);assert.equal(panelAnimations.length,1,'the last reveal must not flash the complete panel');
  for(let repeat=0;repeat<5;repeat++)f.scope.render();
  assert.equal(panelAnimations.length,1,'updates after the draw must leave the revealed panel steady');
  f.scope.room.phase='pregame';f.scope.render();
  assert.equal(panelAnimations.length,2,'entering a different match phase still gets its initial transition');
});

test('the real scheduler reveals every result at its exact planned time across varied rooms',()=>{
  for(let room=0;room<16;room++){
    const f=fixture({room:makeRoom(`scheduled-room-${room}`)}),plan=f.scope.drawTimingPlan();f.scope.syncDrawPresentation();
    f.runUntil(start+4999);assert.equal(f.reveals.length,0);assert.ok(f.writes.length>0,'random rolls last the full five seconds');
    for(const [index,id] of plan.order.entries()){
      const due=start+plan.players[id].revealAfter;
      f.runUntil(due-1);assert.equal(f.reveals.length,index,'the next card remains random until its precise deadline');
      f.runUntil(due);assert.equal(f.reveals.length,index+1);assert.deepEqual(f.reveals[index],{playerId:id,at:due});
    }
    f.runUntil(start+plan.duration+1000);
    assert.equal(f.reveals.length,8);assert.equal(new Set(f.reveals.map(reveal=>reveal.playerId)).size,8);
    assert.deepEqual(f.reveals.map(reveal=>reveal.playerId),[...plan.order]);
    assert.deepEqual(f.reveals.slice(1).map((reveal,index)=>reveal.at-f.reveals[index].at),revealGaps);
    assert.equal(f.reveals.at(-1).at-f.reveals[0].at,revealSpan);
    assert.equal(f.cards().length,0);assert.equal(f.timers.size,0);assert.equal(f.scope.drawIsRolling(),false);
  }
});

test('reduced motion removes rolling effects while respecting the same reveal times',()=>{
  const f=fixture({reduced:true}),plan=f.scope.drawTimingPlan();f.scope.syncDrawPresentation();
  f.runUntil(start+plan.players[plan.order[0]].revealAfter-1);
  assert.equal(f.reveals.length,0);assert.equal(f.scope.drawIsRolling(),true);
  f.runUntil(start+plan.duration);
  assert.deepEqual(f.reveals.map(reveal=>reveal.playerId),[...plan.order]);
  assert.equal(f.writes.length,0);assert.equal(f.animations.length,0);
  for(const reveal of f.reveals)assert.equal(reveal.at,start+plan.players[reveal.playerId].revealAfter);
  assert.deepEqual(f.reveals.slice(1).map((reveal,index)=>reveal.at-f.reveals[index].at),revealGaps);
  assert.equal(f.reveals.at(-1).at-f.reveals[0].at,revealSpan);
});

test('refreshing partway through confirmation resumes the shared remaining deadlines without replaying revealed cards',()=>{
  const original=makeRoom('mid-reveal-refresh'),live=fixture({room:original}),plan=plain(live.scope.drawTimingPlan());
  live.scope.syncDrawPresentation();
  const checkpoint=start+plan.players[plan.order[2]].revealAfter+100;
  live.runUntil(checkpoint);assert.deepEqual(live.reveals.map(reveal=>reveal.playerId),plan.order.slice(0,3));
  for(const reduced of [false,true]){
    const refreshed=fixture({room:structuredClone(original),clock:checkpoint,reduced});
    assert.deepEqual(plain(refreshed.scope.drawTimingPlan()),plan);
    assert.deepEqual(refreshed.cards().map(card=>card.dataset.drawPlayer).sort(),plan.order.slice(3).sort());
    refreshed.scope.syncDrawPresentation();refreshed.runUntil(start+plan.duration);
    const expected=plan.order.slice(3).map(playerId=>({playerId,at:start+plan.players[playerId].revealAfter}));
    assert.deepEqual(refreshed.reveals,expected);assert.equal(refreshed.cards().length,0);assert.equal(refreshed.timers.size,0);
    if(reduced){assert.equal(refreshed.writes.length,0);assert.equal(refreshed.animations.length,0);}
  }
  live.runUntil(start+plan.duration);
  assert.deepEqual(live.reveals.slice(3),plan.order.slice(3).map(playerId=>({playerId,at:start+plan.players[playerId].revealAfter})));
});

test('old room snapshots without a server start time honor their recorded local fallback',()=>{
  const room=makeRoom('fallback-room');delete room.current.drawStartedAt;
  const f=fixture({room});
  assert.equal(f.scope.drawCardRemaining(room.players[0]),0,'a previously completed legacy draw should not unexpectedly replay');
  f.fallback(start);
  const plan=f.scope.drawTimingPlan();assert.equal(f.scope.drawIsRolling(),true);
  f.scope.syncDrawPresentation();f.runUntil(start+plan.duration);
  assert.equal(f.reveals.length,8);assert.equal(f.scope.drawIsRolling(),false);
});

test('legacy workflow never starts the modern roll loop and unassigned judge rooms retry only once',()=>{
  const legacy=makeRoom();legacy.workflowVersion=1;
  const old=fixture({room:legacy,judge:true});old.scope.syncDrawPresentation();
  assert.equal(old.timers.size,0);assert.equal(old.actions.length,0);assert.equal(old.scope.drawIsRolling(),false);
  const unassigned=makeRoom();unassigned.current.picks={};unassigned.players.forEach(player=>{player.number=null;});
  const judge=fixture({room:unassigned,judge:true});
  for(let attempt=0;attempt<5;attempt++)judge.scope.syncDrawPresentation();
  assert.deepEqual(judge.actions,['draw']);assert.equal(judge.timers.size,0);
  const player=fixture({room:structuredClone(unassigned)});player.scope.syncDrawPresentation();assert.equal(player.actions.length,0);
});

test('a stale timer cannot continue animating after leaving the draw phase or receiving a redraw',()=>{
  for(const change of [f=>{f.scope.room.phase='pregame';},f=>{f.scope.room.current.drawStartedAt=new Date(start+10000).toISOString();}]){
    const f=fixture({clock:start+2000});f.scope.syncDrawPresentation();
    f.writes.length=0;f.animations.length=0;change(f);f.runUntil(start+5000);
    assert.equal(f.writes.length,0);assert.equal(f.animations.length,0);assert.equal(f.timers.size,0);
  }
});

test('demo rendering waits for the last draw card without treating map indexes as room snapshots',()=>{
  const guideSync=source.split(/\r?\n/).find(line=>line.includes('demoGuide?.sync(room,'));
  assert.ok(guideSync);
  for(const mode of ['player','judge']){
    const f=fixture(),plan=f.scope.drawTimingPlan();
    f.scope.room.demo={mode};
    f.scope.demoClient={previousSession:null};
    f.scope.rememberedIdentity=()=>null;
    f.scope.skillStages=()=>[];
    f.scope.openDemoPlayerSkill=()=>null;
    f.scope.closeDemoPlayerSkill=()=>{};
    let remaining;
    f.scope.demoGuide={sync(room,env){assert.equal(room,f.scope.room);remaining=env.drawRemaining();}};
    runInContext(guideSync,f.scope);
    assert.equal(remaining,plan.duration);
    f.setClock(start+2000);
    runInContext(guideSync,f.scope);
    assert.equal(remaining,plan.duration-2000);
    f.setClock(start+plan.duration);
    runInContext(guideSync,f.scope);
    assert.equal(remaining,0);
  }
});

function refreshedRoom(){
  const room=makeRoom('refresh-seat-room'),createdAt=new Date(start+10000).toISOString();
  room.current.picks.p1=11;
  room.current.animalRefreshes=[{playerId:'p1',fromRoleId:1,toRoleId:11,cost:1,createdAt}];
  return room;
}

test('an animal refresh animates only its seat, keeps the seat number and reveals at 2800ms',()=>{
  const f=fixture({room:refreshedRoom(),clock:start+10000});
  assert.equal(f.scope.drawIsRolling(),false,'refreshing one animal does not replay the opening draw');
  assert.deepEqual(f.cards().map(card=>card.dataset.drawPlayer),['p1']);
  assert.equal(f.cards()[0].dataset.drawRefresh,'true');
  assert.equal(f.cards()[0].nodes.number.textContent,'1');
  f.scope.syncDrawPresentation();f.runUntil(start+12799);
  assert.equal(f.cards().length,1);assert.equal(f.reveals.length,0);
  assert.ok(f.writes.length>10);assert.ok(f.animations.length>0);
  assert.deepEqual([...new Set(f.writes.map(write=>write.playerId))],['p1']);
  assert.ok(f.writes.every(write=>write.field!=='number'),'animal refresh must preserve the assigned number');
  f.runUntil(start+12800);
  assert.deepEqual(f.reveals,[{playerId:'p1',at:start+12800}]);
  assert.equal(f.cards().length,0);assert.equal(f.timers.size,0);
});

test('player, judge and reconnect use the same public receipt without needing its private operation key',()=>{
  const room=refreshedRoom(),clock=start+11175;
  const player=fixture({room:structuredClone(room),clock});
  player.scope.room.current.animalRefreshes[0].operationId='private-player-retry-key';
  const observer=fixture({room:structuredClone(room),clock,judge:true});
  assert.equal(Object.hasOwn(observer.scope.room.current.animalRefreshes[0],'operationId'),false);
  assert.deepEqual(plain(player.scope.animalRefreshFrame(room.players[0])),plain(observer.scope.animalRefreshFrame(room.players[0])));
  assert.equal(observer.scope.animalRefreshRemaining(room.players[0]),1625);
  player.scope.syncDrawPresentation();observer.scope.syncDrawPresentation();
  assert.deepEqual(player.writes,observer.writes);
  assert.equal(player.animations.length,0);assert.equal(observer.animations.length,0,'reconnection restores the current frame without restarting it');
  for(const f of [player,observer]){
    f.runUntil(start+12800);
    assert.deepEqual(f.reveals,[{playerId:'p1',at:start+12800}]);
  }
  assert.deepEqual(player.writes,observer.writes);
});

test('expired or superseded refresh receipts do not replay on reconnection',()=>{
  for(const clock of [start+12800,start+20000]){
    const f=fixture({room:refreshedRoom(),clock});f.scope.syncDrawPresentation();
    assert.equal(f.cards().length,0);assert.equal(f.writes.length,0);assert.equal(f.timers.size,0);
  }
  const room=refreshedRoom();room.current.picks.p1=12;
  const f=fixture({room,clock:start+11000});f.scope.syncDrawPresentation();
  assert.equal(f.scope.animalRefreshReceipt(room.players[0]),null);
  assert.equal(f.cards().length,0);assert.equal(f.writes.length,0);assert.equal(f.timers.size,0);
});

test('simultaneous player refreshes retain independent deadlines and reduced motion respects both',()=>{
  const room=refreshedRoom();room.current.picks.p2=12;
  room.current.animalRefreshes.push({playerId:'p2',fromRoleId:2,toRoleId:12,cost:1,createdAt:new Date(start+10400).toISOString()});
  for(const reduced of [false,true]){
    const f=fixture({room:structuredClone(room),clock:start+10500,reduced});
    assert.deepEqual(f.cards().map(card=>card.dataset.drawPlayer),['p1','p2']);
    f.scope.syncDrawPresentation();f.runUntil(start+12800);
    assert.deepEqual(f.reveals,[{playerId:'p1',at:start+12800}]);
    assert.deepEqual(f.cards().map(card=>card.dataset.drawPlayer),['p2']);
    f.runUntil(start+13200);
    assert.deepEqual(f.reveals,[{playerId:'p1',at:start+12800},{playerId:'p2',at:start+13200}]);
    assert.equal(f.timers.size,0);assert.equal(f.cards().length,0);
    assert.ok(f.writes.every(write=>write.field!=='number'));
    if(reduced){assert.equal(f.writes.length,0);assert.equal(f.animations.length,0);}
  }
});

test('a refreshing seat stays on its front despite persisted hover and pinned flip state',()=>{
  const room=refreshedRoom();room.current.rankings=[];
  const f=fixture({room,clock:start+11000});
  Object.assign(f.scope,{
    nextEliminationRank:()=>8,canRecordElimination:()=>false,
    roleById:id=>f.roles.find(role=>role.id===id),
    lineupSkillState:(id,effective)=>({effective,detail:'技能详情',label:'已确认',status:'approved'}),
    lineupBindingMarkup:()=>'',myPlayer:()=>room.players[0],
    arenaPinnedFlips:new Set(['lineup-p1','lineup-p2']),arenaHoveredFlips:new Set(['lineup-p1']),
    eliminationRecording:null,playerBattleTagCopyMarkup:()=>'',playerBattleTagHintMarkup:()=>'',
    playerNameMarkup:player=>`<strong>${player.name}</strong>`,escapeHTML:value=>String(value??''),
    skillDescriptionMarkup:role=>`<p>${role.skill}</p>`,
  });
  runInContext(source.slice(source.indexOf('function lineupMarkup('),source.indexOf('function draftAnimalMarkup(')),f.scope);
  const articles=[...f.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)].map(match=>match[0]);
  const refreshed=articles.find(article=>article.includes('data-arena-flip="lineup-p1"'));
  const untouched=articles.find(article=>article.includes('data-arena-flip="lineup-p2"'));
  assert.match(refreshed,/data-draw-player="p1" data-draw-refresh="true"/);
  assert.doesNotMatch(refreshed,/is-flipped|data-flip-stage|data-flip-control|data-draw-number/);
  assert.match(refreshed,/<span class="number-chip" >1<\/span>/);
  assert.match(untouched,/is-flipped/,'other seats retain their existing detail state');
  runInContext(source.slice(source.indexOf('function setArenaFlip('),source.indexOf('function restoreArenaFlips(')),f.scope);
  const toggles=[],faces={'.arena-card-front':{setAttribute(){}},'.arena-card-back':{setAttribute(){}}};
  const card={dataset:{drawPlayer:'p1'},classList:{toggle:(name,value)=>toggles.push({name,value})},querySelector:selector=>faces[selector]||null};
  f.scope.setArenaFlip(card,true);
  assert.deepEqual(toggles,[{name:'is-flipped',value:false}]);
  assert.equal(faces['.arena-card-front'].inert,false);assert.equal(faces['.arena-card-back'].inert,true);
});
