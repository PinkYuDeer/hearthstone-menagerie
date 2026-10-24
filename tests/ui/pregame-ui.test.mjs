import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
const source=readTournamentSource();
const progressMarkup=source.slice(source.indexOf('function stageProgressMarkup('),source.indexOf('function roundReviewProgressState('));
const helpers=source.slice(source.indexOf('function pregameCueClass('),source.indexOf('function stepperMarkup('));
function fixture(progress){
  const dialog={innerHTML:'',showCount:0,closeCount:0,showModal(){this.showCount++;},close(){this.closeCount++;}};
  const calls=[],messages=[];
  const room={id:'room',roundNumber:1,phase:'pregame',revision:1,players:[],current:{preparation:progress}};
  const context=createContext({room,busy:false,document:{getElementById(){return dialog;}},isJudge:()=>true,
    escapeHTML:value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    api:async()=>({room:structuredClone(context.nextRoom||context.room)}),
    acceptRoom:next=>{context.room=next;},setBusy:value=>{context.busy=value;},
    toast:(message,error)=>messages.push({message,error}),
    act:async(type,payload)=>{calls.push({type,payload});return context.room;}
  });
  runInContext(progressMarkup+helpers,context);
  return {context,dialog,calls,messages};
}
function progress(status='waiting'){
  const required=status!=='unnecessary';
  return {participants:[{id:'a',name:'青禾',kind:'player',required,status}],requiredCount:+required,
    submittedCount:+['pending','approved'].includes(status),confirmedCount:+(status==='approved'),pendingCount:+(status==='pending'),
    waitingIds:status==='waiting'?['a']:[],godMissing:false,ready:['approved','unnecessary'].includes(status)};
}
test('both preparation button locations use the same action, and players receive neither button',()=>{
  const f=fixture(progress());
  for(const location of ['top','bottom'])assert.match(f.context.pregameStartMarkup(location),/data-action="start_game"/);
  f.context.isJudge=()=>false;assert.equal(f.context.pregameStartMarkup('top'),'');assert.equal(f.context.pregameStartMarkup('bottom'),'');
});
test('start refreshes the server snapshot before deciding whether the game can begin',async()=>{
  const f=fixture(progress('approved'));
  f.context.nextRoom={...structuredClone(f.context.room),current:{preparation:progress('waiting')}};
  await f.context.openPregameStartDialog();
  assert.equal(f.calls.length,0);assert.equal(f.dialog.showCount,1);assert.match(f.dialog.innerHTML,/青禾/);
  assert.match(f.dialog.innerHTML,/skipConfirmed/);assert.match(f.dialog.innerHTML,/确认跳过未发动技能，进入游戏/);
});
test('waiting judge confirmations cannot be skipped through the preparation dialog',async()=>{
  const f=fixture(progress('pending'));await f.context.openPregameStartDialog();
  assert.equal(f.calls.length,0);assert.match(f.dialog.innerHTML,/等待裁判确认/);
  assert.doesNotMatch(f.dialog.innerHTML,/skipConfirmed|type="submit"/);
});

test('target receipt is a separate preparation gate and cannot be bypassed by skipping declarations',async()=>{
  const state={...progress('pending'),reviewPendingCount:0,awaitingAcknowledgementCount:1};
  const f=fixture(state);await f.context.openPregameStartDialog();
  assert.equal(f.calls.length,0);
  assert.match(f.dialog.innerHTML,/等待目标确认收到/);
  assert.doesNotMatch(f.dialog.innerHTML,/等待裁判确认|skipConfirmed|type="submit"/);
  for(const location of ['top','bottom'])assert.match(f.context.pregameStartMarkup(location),/1 项等待目标确认收到/);
  assert.match(f.context.pregameProgressMarkup(),/等待目标确认收到/);
  assert.doesNotMatch(f.context.pregameProgressMarkup(),/1 人等待裁判确认/);
  assert.equal(f.context.pregameCueClass('等待目标确认收到'),'is-pregame-pending');
});
test('unselected God must choose an ability before final confirmation, even with no required player abilities',async()=>{
  const state={...progress('unnecessary'),godMissing:true,ready:false};const f=fixture(state);
  await f.context.openPregameStartDialog();assert.equal(f.calls.length,0);
  assert.match(f.dialog.innerHTML,/上帝尚未选择/);assert.doesNotMatch(f.dialog.innerHTML,/skipConfirmed/);
});
test('fully prepared or all unnecessary abilities enter play without a second popup',async()=>{
  for(const status of ['approved','unnecessary']){
    const f=fixture(progress(status));await f.context.openPregameStartDialog();
    assert.equal(f.calls.length,1);assert.equal(f.calls[0].type,'start_game');assert.equal(f.dialog.showCount,0);
  }
});
test('explicit skip sends only the current missing participant IDs after a fresh check',async()=>{
  const f=fixture(progress());
  const form={dataset:{waiting:'["a"]',room:'room',round:'1'},elements:{skipConfirmed:{checked:true}}};
  await f.context.submitPregameStart(form);
  assert.equal(f.calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].payload)),{skipPregamePlayerIds:['a']});
  assert.equal(f.dialog.closeCount,1);
});
test('new pending requests invalidate an already opened skip confirmation',async()=>{
  const f=fixture(progress());f.context.nextRoom={...structuredClone(f.context.room),current:{preparation:progress('pending')}};
  await f.context.submitPregameStart({dataset:{waiting:'["a"]',room:'room',round:'1'},elements:{skipConfirmed:{checked:true}}});
  assert.equal(f.calls.length,0);assert.ok(f.messages.some(message=>message.error));
  assert.match(f.dialog.innerHTML,/等待裁判确认/);assert.doesNotMatch(f.dialog.innerHTML,/skipConfirmed/);
});
test('changed participant lists require a new explicit acknowledgement',async()=>{
  const f=fixture(progress());const changed=progress();changed.waitingIds=['b'];changed.participants[0]={id:'b',name:'云川',kind:'player',required:true,status:'waiting'};
  f.context.nextRoom={...structuredClone(f.context.room),current:{preparation:changed}};
  await f.context.submitPregameStart({dataset:{waiting:'["a"]',room:'room',round:'1'},elements:{skipConfirmed:{checked:true}}});
  assert.equal(f.calls.length,0);assert.match(f.dialog.innerHTML,/云川/);assert.doesNotMatch(f.dialog.innerHTML,/青禾/);
});
test('busy, non-judge and unchecked confirmation cannot start a game',async()=>{
  const f=fixture(progress());f.context.busy=true;await f.context.openPregameStartDialog();assert.equal(f.calls.length,0);
  f.context.busy=false;f.context.isJudge=()=>false;await f.context.openPregameStartDialog();assert.equal(f.calls.length,0);
  f.context.isJudge=()=>true;await f.context.submitPregameStart({elements:{skipConfirmed:{checked:false}}});assert.equal(f.calls.length,0);
});
test('another round or a phase change closes a stale preparation confirmation without starting',async()=>{
  const f=fixture(progress());await f.context.submitPregameStart({dataset:{waiting:'["a"]',room:'room',round:'2'},elements:{skipConfirmed:{checked:true}}});
  assert.equal(f.calls.length,0);assert.equal(f.dialog.closeCount,1);
  f.context.nextRoom={...structuredClone(f.context.room),phase:'playing'};
  await f.context.openPregameStartDialog();assert.equal(f.calls.length,0);assert.equal(f.dialog.closeCount,2);
});
test('progress distinguishes submitted, judge-confirmed and final readiness; unnecessary skills never divide by zero',()=>{
  const f=fixture(progress('pending'));const pending=f.context.pregameProgressMarkup();
  assert.match(pending,/1 人等待裁判确认/);assert.match(pending,/等待裁判核对/);
  f.context.room.current.preparation=progress('unnecessary');const empty=f.context.pregameProgressMarkup();
  assert.doesNotMatch(empty,/NaN|Infinity/);assert.match(empty,/等待最终确认/);
});
test('amber and blue cues are stage-specific and completed skills have no flashing cue',()=>{
  const f=fixture(progress());assert.equal(f.context.pregameCueClass('等待发动'),'is-pregame-waiting');
  assert.equal(f.context.pregameCueClass('待裁判确认'),'is-pregame-pending');assert.equal(f.context.pregameCueClass('已经发动'),'');
  f.context.room.phase='playing';assert.equal(f.context.pregameCueClass('等待发动'),'');
});
