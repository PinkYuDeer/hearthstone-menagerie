import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {standingStats as archivedStats} from '../../lib/standings.mjs';
import {TournamentEngine} from '../../lib/tournament.mjs';
import {prepareEntryNotices,completeEntryNotices} from '../helpers/integration-entry-notices.mjs';

const source=readTournamentSource();
const standings=source.slice(source.indexOf('function standingStats('),source.indexOf('const settlementRevealed'));
const results=source.slice(source.indexOf('function currentResults('),source.indexOf('function traceMarkup('));
const trace=source.slice(source.indexOf('function traceMarkup('),source.indexOf('function finishedScoreDetailsMarkup('));
const leaderboard=source.slice(source.indexOf('function leaderboardMarkup('),source.indexOf('function roomTitleMarkup('));
const finishedHistory=source.slice(source.indexOf('function finishedScoreDetailsMarkup('),source.indexOf('function settlementAdjustmentKey('));
const history=source.slice(source.indexOf('function historyMarkup('),source.indexOf('function finishedMarkup('));
const plain=value=>JSON.parse(JSON.stringify(value));

function fixture(histories={a:[9,1],b:[4,5]},godScores=[2,3]){
  const count=Math.max(0,...Object.values(histories).map(scores=>scores.length),godScores.length);
  const players=Object.keys(histories).map((id,index)=>({id,name:id,number:index+1,seat:index+1}));
  const room={phase:'settlement',roundNumber:count+1,plannedRounds:5,players,god:{id:'god',name:'裁判'},
    baseScores:[9,7,6,5,4,3,2,1],
    totals:{...Object.fromEntries(Object.entries(histories).map(([id,scores])=>[id,scores.filter(Number.isFinite).reduce((sum,score)=>sum+score,0)])),god:godScores.filter(Number.isFinite).reduce((sum,score)=>sum+score,0)},
    rounds:Array.from({length:count},(_,index)=>({number:index+1,
      results:Object.entries(histories).map(([playerId,scores])=>({playerId,finalScore:scores[index]})),
      ...(index<godScores.length?{godResult:{playerId:'god',finalScore:godScores[index]}}:{})})),
    current:{rankings:players.map(player=>player.id),adjustments:{a:-1,b:.5},notes:{},
      skillResults:[{playerId:'a',skillScore:-2},{playerId:'b',skillScore:3}],
      god:{boundPlayerId:'b',borrowedRoleId:6},godResult:null}};
  room.standingStats=archivedStats(room);
  return room;
}
function client(room){
  const context=createContext({room,session:{role:'player',name:'a'},
    isGodId:id=>room.god?.id===id,
    competitivePeople:()=>[...room.players,...(room.god?[{...room.god,kind:'god'}]:[])],
    playerName:id=>room.players.find(player=>player.id===id)?.name||room.god?.name||id,
    signed:value=>value>0?'+'+value:String(value||0),
    escapeHTML:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;'),
    profileNameMarkup:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;'),
    myPlayer:()=>room.players.find(player=>player.id==='a'),isJudge:()=>false,
    isSeated:player=>!!player.seat,animalHistoryMarkup:()=>'',godPanelAvailable:()=>!!room.god,
    roundAnimalInfo:()=>null,settlementFactsMarkup:()=>'',auditRoundNumber:0});
  runInContext(`${results}\n${trace}\n${standings}\n${leaderboard}\n${finishedHistory}\n${history}`,context);
  return context;
}
function order(context){return Array.from(context.room.players.slice().sort(context.competitionOrder),player=>player.id);}
function setCurrentScores(room,scores){
  room.current.rankings=Object.keys(scores);room.current.skillResults=[];
  room.current.adjustments=Object.fromEntries(Object.entries(scores).map(([id,score],index)=>[id,score-room.baseScores[index]]));
  room.current.god={};room.current.godResult=null;
}

test('settlement scoreboard includes current base, skill changes and referee correction before final confirmation',()=>{
  const room=fixture(),context=client(room),before=structuredClone(room);
  assert.deepEqual(plain(context.standingStats('a')),{total:16,highest:9,last:6,rounds:3,scores:[9,1,6]});
  assert.deepEqual(plain(context.standingStats('b')),{total:19.5,highest:10.5,last:10.5,rounds:3,scores:[4,5,10.5]});
  assert.deepEqual(order(context),['b','a'],'current settlement can change the former overall leader');
  assert.deepEqual(room,before,'preview must not alter persisted totals, history or server statistics');
  const markup=context.leaderboardMarkup();
  assert.match(markup,/含本局结算/);assert.match(markup,/第 3 局结算中/);
  assert.match(markup,/最高 10\.5 · 末局 10\.5/);assert.match(markup,/<b>19\.5<\/b>/);
});

test('settlement skill details hide zero-point owl events while preserving real owl changes',()=>{
  const room=fixture(),context=client(room);
  const html=context.traceMarkup({trace:[
    {roleId:23,label:'梦呓：第 1 回合白昼，不触发',delta:0},
    {roleId:23,label:'梦呓：第 5 回合白昼，触发',delta:-0.5},
    {roleId:12,label:'反弹：臭鼬',delta:0},
  ]},true,room.current);
  assert.match(html,/技能明细 · 2 项/);
  assert.doesNotMatch(html,/第 1 回合白昼/);
  assert.match(html,/第 5 回合白昼/);
  assert.match(html,/反弹：臭鼬/);
});

test('first-game settlement displays real totals and tied places rather than empty historical standings',()=>{
  const room=fixture({a:[],b:[]},[]);room.current.skillResults=[];room.current.adjustments={};
  const context=client(room),markup=context.leaderboardMarkup();
  assert.equal(context.standingStats('a').total,9);assert.equal(context.standingStats('b').total,7);
  assert.equal(context.standingStats('god').total,7);
  assert.equal(context.competitionPlace({...room.god,kind:'god'}),2);
  assert.equal((markup.match(/class="leader-rank is-podium" aria-label="并列第 2 名">02/g)||[]).length,2,'the host and God share second place');
  assert.match(markup,/最高 9 · 末局 9/);
});

test('multiple lower-place ties share ranks, labels and podium styling in every overall results view',()=>{
  const room=fixture({winner:[12,0],a:[5,5],b:[5,5],middle:[4,3],low1:[-2,-1],low2:[-2,-1]},[4,3]);
  room.phase='playing';
  const context=client(room),people=[...room.players,{...room.god,kind:'god'}];
  assert.deepEqual(people.map(person=>context.competitionPlace(person)),[1,2,2,4,6,6,4]);
  for(const render of ['leaderboardMarkup','historyMarkup']){
    const markup=context[render]();
    assert.equal((markup.match(/aria-label="并列第 2 名"/g)||[]).length,2,render);
    assert.equal((markup.match(/aria-label="并列第 4 名"/g)||[]).length,2,render);
    assert.equal((markup.match(/aria-label="并列第 6 名"/g)||[]).length,2,render);
    assert.equal((markup.match(/aria-label="第 1 名"/g)||[]).length,1,render);
  }
  room.phase='finished';
  const finished=context.historyMarkup();
  assert.equal((finished.match(/aria-label="并列第 2 名"/g)||[]).length,2);
  assert.equal((finished.match(/aria-label="并列第 4 名"/g)||[]).length,2);
  assert.equal((finished.match(/aria-label="并列第 6 名"/g)||[]).length,2);
  context.auditRoundNumber=1;
  assert.doesNotMatch(context.historyMarkup(),/并列第/,'per-game elimination results are not overall tied ranks');
});

test('all tied third-place entries receive the same podium hint, and unscored seats have no tie labels',()=>{
  const room=fixture({winner:[12],second:[10],a:[7],b:[7],c:[7],last:[1]},[0]);
  room.phase='finished';
  const context=client(room),markup=context.leaderboardMarkup();
  assert.equal((markup.match(/class="leader-rank is-podium" aria-label="并列第 3 名">03/g)||[]).length,3);
  const empty=fixture({a:[],b:[]},[]);empty.phase='lobby';
  assert.doesNotMatch(client(empty).leaderboardMarkup(),/并列/);
});

test('settlement preview cannot change archived history ordering, rank, highest or total',()=>{
  const room=fixture(),context=client(room),expected=archivedStats(room);
  assert.deepEqual(order(context),['b','a'],'the sidebar includes the current settlement');
  assert.deepEqual(Array.from(room.players.slice().sort((a,b)=>context.competitionOrder(a,b,false)),player=>player.id),['a','b']);
  for(const id of ['a','b','god'])assert.deepEqual(plain(context.standingStats(id,false)),expected[id]);
  assert.equal(context.competitionPlace(room.players[0],null,false),1);
  assert.equal(context.competitionPlace(room.players[1],null,false),2);
  const history=context.historyMarkup();
  const names=[...history.matchAll(/class="history-person"><strong>([^<]+)<\/strong>/g)].map(match=>match[1]);
  assert.deepEqual(names,['a','b','裁判']);
  assert.match(history,/<td class="score-total">10<\/td>/);assert.match(history,/<td class="score-total">9<\/td>/);
  assert.doesNotMatch(history,/<strong>19\.5<\/strong>|<strong>16<\/strong>/);
  room.current.adjustments.b=20;
  assert.equal(context.standingStats('b').total,39);
  assert.equal(context.historyMarkup(),history,'further referee edits only update the preview scoreboard');
});

test('live round history switches between totals and every earlier round with archived skill details',()=>{
  for(const completed of [1,2]){
    const room=fixture({a:[9,1].slice(0,completed),b:[4,5].slice(0,completed)},[2,3].slice(0,completed));
    room.rounds.forEach((round,index)=>{
      Object.assign(round.results[0],{rank:1,baseScore:9,skillScore:index+0.5,adjustment:-1,note:`第${index+1}局修正`,
        trace:[{roleId:20,label:`第${index+1}局技能记录`,delta:index+0.5,sourceId:'b'}]});
      Object.assign(round.godResult,{rank:2,boundPlayerId:'b',judgeName:'归档裁判',
        trace:[{label:`第${index+1}局共生记录`,delta:round.godResult.finalScore}]});
    });
    const context=client(room);
    for(const phase of ['ban','pick','pregame','playing','postgame','settlement','finished']){
      room.phase=phase;context.auditRoundNumber=0;
      const totals=context.historyMarkup();
      const tabs=[...totals.matchAll(/data-action="audit-round" data-round="(\d+)"/g)].map(match=>Number(match[1]));
      assert.deepEqual(tabs,[0,...room.rounds.map(round=>round.number)],`${completed+1} / ${phase}`);
      assert.match(totals,/aria-selected="true"[^>]*data-round="0"/);
      for(const round of room.rounds){
        context.auditRoundNumber=round.number;
        const details=context.historyMarkup();
        assert.match(details,new RegExp(`aria-selected="true"[^>]*data-round="${round.number}"`));
        assert.ok(details.includes(`第${round.number}局技能记录`));
        assert.ok(details.includes(`第${round.number}局共生记录`));
        assert.ok(details.includes(`第${round.number}局修正`));
        assert.match(details,/来源：b/);
        assert.match(details,/归档裁判/);
        assert.doesNotMatch(details,new RegExp(`第${round.number===1?2:1}局技能记录`));
        assert.doesNotMatch(details,/data-action="(?:adjust|resolve_skill|confirm_settlement)"/,'archived details are read-only');
      }
      context.auditRoundNumber=room.roundNumber;
      assert.match(context.historyMarkup(),/aria-selected="true"[^>]*data-round="0"/,'an unarchived round falls back to totals');
    }
  }
  assert.equal(client(fixture({a:[],b:[]},[])).historyMarkup(),'');
});

test('God appends only its current complete symbiotic score to its own historical totals',()=>{
  const room=fixture(),context=client(room);
  assert.deepEqual(plain(context.standingStats('god')),{total:15.5,highest:10.5,last:10.5,rounds:3,scores:[2,3,10.5]});
  room.current.adjustments.b=-4;
  assert.equal(context.standingStats('b').total,15);assert.equal(context.standingStats('god').total,11);
  room.current.godResult={playerId:'god',finalScore:6.5,kind:'god'};
  assert.equal(context.standingStats('god').total,11.5,'a supplied canonical God result is used directly');
});

test('editable settlement scores recalculate the highest-score tie breaker',()=>{
  const room=fixture({a:[8,2],b:[6,4]},[]);setCurrentScores(room,{a:4,b:4});const context=client(room);
  assert.deepEqual(order(context),['a','b']);
  setCurrentScores(room,{a:3,b:4});assert.deepEqual(order(context),['b','a'],'total remains the primary key');
  setCurrentScores(room,{a:0,b:0});assert.deepEqual(order(context),['a','b'],'highest still wins over a stronger previous game');
});

test('equal total and maximum compare the current game, then every earlier game, before sharing places',()=>{
  const room=fixture({a:[9,3,6],b:[6,9,3]},[]);setCurrentScores(room,{a:4,b:4});const context=client(room);
  assert.deepEqual(order(context),['a','b'],'a stronger previous game separates equal current settlements');
  room.rounds[2].results[0].finalScore=3;room.rounds[2].results[1].finalScore=6;
  assert.deepEqual(order(context),['b','a']);
  room.rounds[0].results[0].finalScore=6;room.rounds[1].results[0].finalScore=9;room.rounds[2].results[0].finalScore=6;
  room.rounds[2].results[1].finalScore=6;room.totals.a=21;room.totals.b=21;
  assert.equal(context.standingScoreOrder(room.players[0],room.players[1]),0);
  assert.equal(context.competitionPlace(room.players[0]),context.competitionPlace(room.players[1]));
});

test('negative and half-point scores stay exact and absent current scores remain unscored',()=>{
  const room=fixture({a:[-2.5,null],b:[-1.5,-3.5]},[]);setCurrentScores(room,{a:-4.5,b:-2.5});
  const context=client(room);
  assert.deepEqual(plain(context.standingStats('a')),{total:-7,highest:-2.5,last:-4.5,rounds:2,scores:[-2.5,null,-4.5]});
  room.current.rankings=['b'];room.current.adjustments={b:-11.5};
  assert.deepEqual(plain(context.standingStats('a')),{total:-2.5,highest:-2.5,last:null,rounds:1,scores:[-2.5,null,null]});
});

test('all other phases retain confirmed scoreboard totals, statistics and sorting',()=>{
  const room=fixture(),context=client(room),expected=archivedStats(room);
  for(const phase of ['lobby','ban','draw','pick','pregame','playing','postgame','finished']){
    room.phase=phase;
    for(const id of ['a','b','god'])assert.deepEqual(plain(context.standingStats(id)),expected[id],phase);
    assert.deepEqual(order(context),['a','b'],phase);
    assert.doesNotMatch(context.leaderboardMarkup(),/含本局结算|第 3 局结算中/);
  }
});

test('an already archived current round is never appended again even in a settlement snapshot',()=>{
  const room=fixture(),context=client(room);
  const current=context.currentResults();
  room.rounds.push({number:room.roundNumber,results:plain(current.filter(row=>row.kind!=='god')),godResult:plain(current.find(row=>row.kind==='god'))});
  current.forEach(result=>room.totals[result.playerId]+=result.finalScore);
  room.standingStats=archivedStats(room);
  assert.equal(context.standingStats('b').total,19.5);
  assert.deepEqual(Array.from(context.standingStats('b').scores),[4,5,10.5]);
  assert.doesNotMatch(context.leaderboardMarkup(),/含本局结算/);
});

test('legacy archived statistics without score history still support the current settlement preview',()=>{
  const room=fixture();Object.values(room.standingStats).forEach(stats=>delete stats.scores);
  const context=client(room);
  assert.deepEqual(Array.from(context.standingStats('b').scores),[4,5,10.5]);
  assert.equal(context.standingStats('b').highest,10.5);
});

test('confirming an actual tournament preserves the visible settlement total without double counting',()=>{
  const engine=new TournamentEngine({}, {randomInt:max=>max-1,godWorkflowVersion:1, draftWorkflowVersion: 2});
  const judge=engine.createSession({name:'积分确认裁判',role:'judge'});
  const actors=Array.from({length:8},(_,index)=>engine.createSession({name:`积分选手${index+1}`,role:'player'}));
  let room=engine.createRoom(judge.token,{title:'积分即时预览验证',plannedRounds:1});
  const action=(type,payload={},actor=judge)=>room=engine.action(room.id,actor.token,{type,...payload,revision:room.revision});
  actors.forEach((actor,index)=>action('join',{seat:index+1},actor));
  action('begin_ban');room.current.banOrder.forEach((playerId,index)=>action('ban',{playerId,roles:[index+1]}));
  action('advance');action('draw');action('advance');
  const game={judge,actors,action:(actor,type,payload)=>action(type,payload,actor),get room(){return room;}};
  prepareEntryNotices(game);action('start_game');completeEntryNotices(game);
  const ids=room.players.map(player=>player.id);
  ids.forEach((playerId,index)=>action('rank',{rank:index+1,playerId}));
  action('finish_game');action('prepare_settlement');action('adjust',{playerId:ids[0],value:2});
  assert.equal(room.phase,'settlement');
  const preview=client(room),before=plain(preview.standingStats(ids[0]));
  assert.equal(before.total,11);assert.equal(room.totals[ids[0]],0);
  action('confirm_settlement');assert.equal(room.phase,'finished');
  const after=client(room);
  assert.deepEqual(plain(after.standingStats(ids[0])),before);
  assert.equal(room.totals[ids[0]],11);
});
