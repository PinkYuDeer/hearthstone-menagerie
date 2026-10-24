import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = readTournamentSource();
const css = await readFile(new URL('../../dist/css/tournament.css', import.meta.url), 'utf8');

test('seat cards expose previous occupants and the explicit inheritance confirmation flow', () => {
  assert.match(source, /function vacantSeatRecord\(seat\)/);
  assert.match(source, /seat-vacancy-note/);
  assert.match(source, /seat-inheritance-form/);
  assert.match(source, /confirmInheritance:true/);
  assert.match(source, /openSeatInheritanceDialog\(seat,previous\)/);
  assert.match(source, /继承并入座/);
});

test('vacant seat history has a distinct light and dark visual treatment', () => {
  assert.match(css, /seat-card\.vacant-seat/);
  assert.match(css, /html\[data-theme="dark"\] \.seat-phase \.seat-card\.vacant-seat/);
});

function definition(name){
  const start=source.indexOf(`function ${name}(`),next=source.slice(start+1).search(/\n(?:async )?function \w+\(/);
  assert.ok(start>=0,`${name} exists`);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
function seatHarness({phase='playing',membership='left',registered=true,full=false,staleName=false}={}){
  const returning={id:'returning-player',name:'回房选手',membership,seat:null,lastSeat:3,number:5};
  const players=Array.from({length:8},(_,index)=>index+1).filter(seat=>full||seat!==3).map(seat=>({id:`seated-${seat}`,name:`在座${seat}`,seat,membership:'active'}));
  if(registered)players.push(returning);
  const calls=[],dialogs=[];
  const context=vm.createContext({
    room:{phase,players,current:{bans:{},picks:{}},totals:{'returning-player':17},seatHistory:{3:{playerId:'previous-player',name:'之前选手',total:9}}},
    session:{role:'player',name:staleName?'旧名字':'回房选手'},ownedPlayerId:registered?returning.id:null,membershipExpanded:false,
    isSeated:player=>!!player&&player.membership==='active'&&Number.isInteger(player.seat),
    isJudge:()=>false,escapeHTML:value=>String(value??''),playerNameMarkup:player=>`<h3>${player.name}</h3>`,
    playerBattleTagCopyMarkup:()=>'',playerBattleTagHintMarkup:()=>'',awayPlayersMarkup:()=>'',
    openSeatInheritanceDialog:(seat,previous)=>dialogs.push({seat,previous}),async act(type,payload,message){calls.push({type,payload,message});},
  });
  context.myPlayer=()=>context.room.players.find(player=>context.isSeated(player)&&player.id===context.ownedPlayerId);
  const clickStart=source.indexOf("if(action==='join-seat')"),clickEnd=source.indexOf("\n  if(action==='open-skill')",clickStart);
  vm.runInContext(['vacantSeatRecord','seatScoreSummary','seatsMarkup','roomMembershipMarkup'].map(definition).join('\n')+`\nasync function clickSeat(seat){const action='join-seat',button={dataset:{seat:String(seat)}};${source.slice(clickStart,clickEnd)}}`,context);
  return {context,returning,calls,dialogs};
}

test('registered players can manually return to any empty seat throughout every ongoing stage',async()=>{
  for(const phase of ['lobby','draw','ban','pick','pregame','playing','postgame','settlement']){
    const h=seatHarness({phase,staleName:true}),markup=h.context.seatsMarkup();
    assert.match(markup,/data-action="join-seat" data-seat="3"/,'the stable player id survives a name change');
    assert.equal((markup.match(/data-action="join-seat"/g)||[]).length,1,'occupied seats are never offered');
    await h.context.clickSeat(3);
    assert.equal(h.dialogs.length,0,'returning to one’s own record does not inherit another player’s results');
    assert.equal(h.calls[0].type,'join');assert.equal(h.calls[0].payload.seat,3);
    if(phase!=='lobby'){
      const membership=h.context.roomMembershipMarkup();
      assert.match(membership,/seat-manager" open/);assert.match(membership,/>重新入座</);
      assert.match(membership,/原来的序号、角色和积分/);
    }
  }
});

test('kicked players, new visitors after roster lock and full rooms cannot claim an occupied or unauthorized seat',()=>{
  for(const options of [{membership:'kicked'},{registered:false},{full:true}]){
    const h=seatHarness(options);
    assert.doesNotMatch(h.context.seatsMarkup(),/data-action="join-seat"/);
    assert.doesNotMatch(h.context.roomMembershipMarkup(),/>重新入座</);
  }
  assert.match(seatHarness({membership:'kicked'}).context.roomMembershipMarkup(),/需要裁判恢复入场/);
  assert.match(seatHarness({full:true}).context.roomMembershipMarkup(),/目前没有空位/);
});

test('lobby vacancies hide the former occupant and join directly without inheritance confirmation',async()=>{
  const h=seatHarness({phase:'lobby',registered:false});
  const markup=h.context.seatsMarkup();
  assert.match(markup,/>在此入座</);
  assert.doesNotMatch(markup,/之前选手|已离座|继承并入座|累计 9 分/);
  await h.context.clickSeat(3);
  assert.equal(h.calls.length,1);assert.equal(h.dialogs.length,0);
  assert.equal(h.calls[0].type,'join');assert.equal(h.calls[0].payload.seat,3);
});

test('lobby vacancies use the same ordinary empty seat in referee, player tutorial and observer views',()=>{
  for(const mode of [null,'player','judge','auto','test']){
    const h=seatHarness({phase:'lobby',registered:false});
    if(mode)h.context.room.demo={mode,guide:{step:'seats'}};
    if(mode!=='player'){
      h.context.session.role='judge';h.context.isJudge=()=>true;h.context.seatActionForm=()=>'';
    }
    const markup=h.context.seatsMarkup();
    assert.doesNotMatch(markup,/之前选手|已离座|继承并入座|累计 9 分/,String(mode));
    if(mode===null)assert.match(markup,/class="seat-edit-form" data-seat="3"/);
    if(mode==='player')assert.match(markup,/>在此入座</);
  }
});

test('new entrants still confirm score inheritance at the next round’s fresh ban stage',async()=>{
  const h=seatHarness({phase:'ban',registered:false});
  assert.match(h.context.seatsMarkup(),/>继承并入座</);
  await h.context.clickSeat(3);
  assert.equal(h.calls.length,0);assert.equal(h.dialogs.length,1);
  assert.equal(h.dialogs[0].previous.playerId,'previous-player');
});
