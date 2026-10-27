import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { openFinishMatchDialog } from '../../dist/js/tournament/room-header.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';

const source=readTournamentSource();
const fn=name=>{const start=source.indexOf('function '+name+'(');assert.ok(start>=0);return source.slice(start,source.indexOf('\n',start));};
function fixture(){
 const dialog={innerHTML:'',showModal(){this.open=true;}};
 const scope={room:{id:'test',joinCode:'TEST12',roundNumber:2,plannedRounds:3,phase:'ban',rounds:[{number:1}],judgeName:'裁判#1234',judges:[]},serverInfo:{},judge:true,document:{getElementById:()=>dialog},isJudge:()=>scope.judge,profileNameMarkup:s=>s,escapeHTML:s=>String(s??''),roomURL:()=>'/arena?r=TEST12',roomTitleMarkup:()=>'<h1>赛事</h1>',stepperMarkup:()=>''};
 runInNewContext(fn('roomHeaderMarkup')+'\n'+fn('openFinishMatchDialog'),scope);
 return {scope,dialog};
}
test('finish-match header button is red, judge-only and available in every unfinished phase from round two',()=>{
 const {scope}=fixture();
 for(const phase of ['ban','pick','pregame','playing','postgame','settlement']){
  scope.room.phase=phase;assert.match(scope.roomHeaderMarkup(),/<button class="button danger small" data-action="confirm-finish-match">完赛本局<\/button>/);
 }
 scope.room.roundNumber=1;assert.doesNotMatch(scope.roomHeaderMarkup(),/confirm-finish-match/);
 scope.room.roundNumber=2;scope.judge=false;assert.doesNotMatch(scope.roomHeaderMarkup(),/confirm-finish-match/);
 scope.judge=true;scope.room.phase='finished';assert.doesNotMatch(scope.roomHeaderMarkup(),/confirm-finish-match/);
 scope.room.phase='playing';scope.room.rounds=[];assert.doesNotMatch(scope.roomHeaderMarkup(),/confirm-finish-match/);
});
test('finish confirmation explains previous settled scores and excludes current progress',()=>{
 const {scope,dialog}=fixture();
 for(const phase of ['ban','pick','pregame','playing','postgame']){
  scope.room.phase=phase;scope.openFinishMatchDialog();assert.equal(dialog.open,true);
  assert.match(dialog.innerHTML,/上局（第 1 局）结算后的累计成绩/,phase);
  assert.match(dialog.innerHTML,/本局进度与未结算成绩不计入结果/,phase);
  assert.match(dialog.innerHTML,/无需完成名次登记或技能确认/,phase);
  assert.match(dialog.innerHTML,/确认后进入历史对局/,phase);
  assert.match(dialog.innerHTML,/<button class="button danger" data-submit type="submit">确认完赛房间/,phase);
  assert.doesNotMatch(dialog.innerHTML,/本局成绩计入累计成绩/,phase);
 }
});

test('settlement finish confirmation includes the current round and requires complete settlement',()=>{
 const {scope,dialog}=fixture();scope.room.phase='settlement';scope.openFinishMatchDialog();
 assert.equal(dialog.open,true);
 assert.match(dialog.innerHTML,/校验并归档本局（第 2 局）结算/);
 assert.match(dialog.innerHTML,/本局成绩计入累计成绩后完赛房间/);
 assert.match(dialog.innerHTML,/名次登记或技能确认尚未完成时，将留在结算阶段/);
 assert.match(dialog.innerHTML,/确认后进入历史对局/);
 assert.match(dialog.innerHTML,/<button class="button danger" data-submit type="submit">确认完赛房间/);
 assert.doesNotMatch(dialog.innerHTML,/按上局|本局进度与未结算成绩不计入|无需完成名次登记或技能确认/);
});

test('all four tutorial and demonstration views use the native finish dialog for both phase policies',t=>{
 const previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 const previousUi={...ui},previousActions={...actions};
 t.after(()=>{
  if(previousDocument)Object.defineProperty(globalThis,'document',previousDocument);else delete globalThis.document;
  for(const key of Object.keys(ui))delete ui[key];Object.assign(ui,previousUi);
  for(const key of Object.keys(actions))delete actions[key];Object.assign(actions,previousActions);
 });
 const dialog={innerHTML:'',showModal(){this.open=true;}};
 Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById:()=>dialog}});
 composeTournament();
 assert.equal(actions.openFinishMatchDialog,openFinishMatchDialog);
 const formal=fixture();
 for(const mode of ['player','judge','auto','test']){
  const demos=new DemoRooms({random:()=>0});
  try{
   const created=demos.create();
   ui.room=demos.action(created.room.id,created.session.token,{type:'demo_mode',mode}).room;
   assert.equal(ui.room.demo.mode,mode);
   ui.room.roundNumber=2;ui.room.rounds=[{number:1}];
   for(const phase of ['playing','settlement']){
    ui.room.phase=phase;formal.scope.room.phase=phase;
    actions.openFinishMatchDialog();formal.scope.openFinishMatchDialog();
    assert.equal(dialog.open,true,mode);
    assert.equal(dialog.innerHTML,formal.dialog.innerHTML,`${mode}/${phase}`);
   }
  }finally{demos.close();}
 }
});
test('successful finish confirmation returns to history while failed actions stay in the room',async()=>{
 const start=source.indexOf("if(form.id==='room-finish-form')");const block=source.slice(start,source.indexOf('\n',start));
 for(const success of [true,false]){
  const calls=[];const scope={form:{id:'room-finish-form'},act:async(...args)=>{calls.push(args);return success?{phase:'finished'}:undefined;},navigateHall:view=>calls.push(['navigate',view])};
  await runInNewContext('(async()=>{'+block+'})()',scope);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),['finish_match',{},'房间已完赛，成绩已归档']);
  assert.deepEqual(calls.slice(1),success?[['navigate','history']]:[]);
 }
});
