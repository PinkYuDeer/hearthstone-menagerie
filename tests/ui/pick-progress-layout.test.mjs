import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
const draft=source.slice(source.indexOf('function stageProgressMarkup('),source.indexOf('function playerOptions('));
const cards=source.slice(source.indexOf('function draftAnimalMarkup('),source.indexOf('function setArenaFlip('));
const workflow=source.slice(source.indexOf('function draftPhaseMarkup('),source.indexOf('function resultsMarkup('));
const render=source.slice(source.indexOf('function renderContents('),source.indexOf('const playerRandomIcon='));
const selectionHosts=source.slice(source.indexOf('function selectionPreviewHostsMarkup('),source.indexOf('function syncSelectionPreviews('));
const roster=source.slice(source.indexOf('function initialRosterMarkup('),source.indexOf('function syncSelectionPreviews('));
const roleScope={window:{}};runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),createContext(roleScope));
const roles=roleScope.window.ZOO_ROLES;

function fixture({judge=true,selected=3}={}){
  const players=Array.from({length:8},(_,i)=>({id:`p${i+1}`,name:`选手${i+1}`,seat:i+1,number:i+1,membership:'active'}));
  const room={phase:'pick',roundNumber:2,workflowVersion:2,players,current:{pickOrder:players.map(p=>p.id),banOrder:['p8','p7'],picks:Object.fromEntries(players.slice(0,selected).map((p,i)=>[p.id,i+1])),bans:{p8:[13,14,15,16],p7:[17,18,19,20]}}};
  const scope={room,roles,roomAnimalRoles:()=>roles,editingPlayerId:null,selectionKey:'',banSelection:new Set(),
    isJudge:()=>judge,myPlayer:()=>judge?undefined:players[7],
    playerById:id=>players.find(p=>p.id===id),playerName:id=>players.find(p=>p.id===id)?.name||id,
    roleById:id=>roles.find(role=>role.id===Number(id)),escapeHTML:value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  };
  runInContext(draft+cards+workflow,createContext(scope));
  return {room,scope,html:()=>scope.legacyDraftPhaseMarkup()};
}

test('partial picks show progress directly below the title and disable referee confirmation',()=>{
  const html=fixture().html();
  assert.match(html,/pick-progress/);assert.match(html,/等待选角/);
  assert.match(html,/<strong>3<small> \/ 8<\/small><\/strong>/);
  assert.match(html,/aria-label="选角选择进度"[^>]+aria-valuenow="3"/);
  assert.match(html,/width:37\.5%/);
  assert.ok(html.indexOf('THE PICK')<html.indexOf('pick-progress'),'the title precedes the full-width progress strip');
  assert.ok(html.indexOf('pick-progress')<html.indexOf('turn-order'),'the progress strip precedes selections');
  assert.match(html,/data-action="advance" data-submit disabled/);
});

test('all eight picks switch to the ready state and enable top and bottom judge confirmations',()=>{
  const html=fixture({selected:8}).html();
  assert.match(html,/pick-progress is-ready/);assert.match(html,/等待裁判确认/);
  assert.match(html,/<strong>8<small> \/ 8<\/small><\/strong>/);assert.match(html,/width:100%/);
  const buttons=[...html.matchAll(/<button[^>]+data-action="advance"[^>]*>/g)].map(match=>match[0]);
  assert.equal(buttons.length,2);assert.ok(buttons.every(button=>!button.includes('disabled')));
});

test('current workflow uses identical preparation labels for both judge confirmations',()=>{
  const f=fixture({selected:8}),html=f.scope.draftPhaseMarkup();
  assert.equal((html.match(/确认选角，进入赛前准备/g)||[]).length,2);
  assert.doesNotMatch(html,/确认选角，准备比赛/);
});

test('players see the same progress and confirmation reminder without judge controls',()=>{
  const html=fixture({judge:false,selected:8}).html();
  assert.match(html,/等待裁判确认/);assert.match(html,/aria-valuenow="8"/);
  assert.doesNotMatch(html,/data-action="advance"/);
});

test('displaced picks immediately return to waiting progress and preserve selection lighting and disabled ban cards',()=>{
  const f=fixture({selected:8});delete f.room.current.picks.p2;
  const html=f.html();assert.match(html,/等待选角/);assert.match(html,/aria-valuenow="7"/);
  assert.doesNotMatch(html,/pick-progress is-ready/);
  assert.match(html,/is-draft-raised[^>]+data-animal="1"/);
  assert.match(html,/is-draft-sunk[^>]+data-animal="2"/);
  assert.match(html,/is-draft-selectable[^>]+data-animal="2"/);
  assert.match(html,/is-draft-banned[^>]+data-animal="13"/);
  assert.ok(html.indexOf('data-animal="12"')<html.indexOf('data-animal="13"'));
});

test('the shared progress component preserves first-round and later-round ban counts',()=>{
  const first=fixture();first.room.phase='ban';first.room.roundNumber=1;first.room.current.banOrder=first.room.current.pickOrder;first.room.current.bans={p1:[1],p2:[2]};
  const partial=first.html();assert.match(partial,/等待禁用/);assert.match(partial,/aria-valuenow="2"/);assert.match(partial,/每人选 1 位/);
  const later=fixture();later.room.phase='ban';
  const ready=later.html();assert.match(ready,/等待裁判确认/);assert.match(ready,/<strong>2<small> \/ 2<\/small>/);assert.doesNotMatch(ready,/pick-progress/);
});

function layoutHarness(phase,count=8){
  const f=fixture();f.room.phase=phase;f.room.players=f.room.players.slice(0,count);
  const app={innerHTML:'',contains:()=>false,querySelectorAll:()=>[]};
  const element={textContent:'',title:'',dataset:{},setAttribute(){},removeAttribute(){}};
  Object.assign(f.scope,{app,identityButton:element,session:{name:'裁判',role:'judge'},sessionRestorePending:false,lastPhase:'',hallView:'active',
    document:{activeElement:null,getElementById:()=>element},isSeated:p=>p.membership==='active'&&!!p.seat,
    roomMembershipMarkup:()=>'<section>MEMBERSHIP</section>',draftPhaseMarkup:()=>'<section>CHOICES</section>',
    godPanelMarkup:()=>'<section>GOD</section>',refereeSeatsMarkup:()=>'<section>REFEREES</section>',historyMarkup:()=>'<section>HISTORY</section>',
    ownershipRecoveryMarkup:()=>'',collaborationAlertMarkup:()=>'',roomHeaderMarkup:()=>'',leaderboardMarkup:()=>'',achievementRegistrationMarkup:()=>'',
    demoClient:{active:false},demoRenderer:null,demoToolbarMarkup:()=>'',identityNeedsBattleTag:()=>false,
    restoreFormDrafts(){},enhancePlayerPickers(){},syncSkillBattleForm(){},syncRoosterCombatForm(){},syncPufferfishOrder(){},
  });
  runInContext(selectionHosts+roster+render,createContext(f.scope));return f.scope;
}
function layout(phase,count=8){const scope=layoutHarness(phase,count);scope.renderContents();return scope.app.innerHTML;}

test('live draft updates reuse the mounted renderer across selections and ready changes',()=>{
  for(const phase of ['ban','pick']){
    const scope=layoutHarness(phase),calls=[];
    scope.demoRenderer={clear:()=>assert.fail('same-phase updates must retain the mounted cards'),render:(...args)=>calls.push(args)};
    scope.renderContents();
    scope.room.current.picks.p4=21;scope.renderContents();
    scope.room.current.pickReady={p4:true};scope.renderContents();
    scope.room.current.pickReady.p4=false;scope.renderContents();
    assert.equal(calls.length,4);
    assert.ok(calls.every(call=>call[1]===calls[0][1]));
    assert.ok(calls.every(call=>call[2]===undefined),'formal controls never receive tutorial locks');
    assert.equal(scope.app.innerHTML,'','normal snapshots must not replace the page HTML');
    scope.session={name:'另一位裁判',role:'judge'};scope.renderContents();
    assert.notEqual(calls.at(-1)[1],calls[0][1],'changing identity resets private view state');
    scope.room.phase='pregame';scope.matchPhaseMarkup=()=>'';
    let cleared=false;scope.demoRenderer.clear=()=>{cleared=true;};scope.renderContents();
    assert.equal(cleared,true,'leaving the draft drops its cached tree');
  }
});

test('pick pages place choices, God and referee seats in order, even when a player is temporarily absent',()=>{
  for(const count of [7,8]){
    const html=layout('pick',count);
    assert.ok(html.indexOf('CHOICES')<html.indexOf('GOD'));
    assert.ok(html.indexOf('GOD')<html.indexOf('REFEREES'));
    assert.ok(html.indexOf('REFEREES')<html.indexOf('MEMBERSHIP'));
  }
});

test('ban pages retain the ban-first layout while referee seats remain below it',()=>{
  const html=layout('ban');assert.ok(html.indexOf('CHOICES')<html.indexOf('REFEREES'));
  assert.ok(html.indexOf('REFEREES')<html.indexOf('MEMBERSHIP'));
});
