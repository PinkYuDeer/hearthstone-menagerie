import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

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
 const {scope,dialog}=fixture();scope.openFinishMatchDialog();assert.equal(dialog.open,true);
 assert.match(dialog.innerHTML,/上局（第 1 局）结算后的累计成绩/);
 assert.match(dialog.innerHTML,/本局进度与未结算成绩不计入结果/);
 assert.match(dialog.innerHTML,/无需完成名次登记或技能确认/);
 assert.match(dialog.innerHTML,/确认后进入历史对局/);
 assert.match(dialog.innerHTML,/<button class="button danger" data-submit type="submit">确认完赛房间/);
});
test('successful finish confirmation returns to history while failed actions stay in the room',async()=>{
 const start=source.indexOf("if(form.id==='room-finish-form')");const block=source.slice(start,source.indexOf('\n',start));
 for(const success of [true,false]){
  const calls=[];const scope={form:{id:'room-finish-form'},act:async(...args)=>{calls.push(args);return success?{phase:'finished'}:undefined;},navigateHall:view=>calls.push(['navigate',view])};
  await runInNewContext('(async()=>{'+block+'})()',scope);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),['finish_match',{},'房间已按上局结果完赛']);
  assert.deepEqual(calls.slice(1),success?[['navigate','history']]:[]);
 }
});
