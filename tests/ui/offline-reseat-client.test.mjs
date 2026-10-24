import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const client=readTournamentSource();
const entry=client.slice(client.indexOf('async function rejoinPlayerMembership('),client.indexOf('async function refreshRooms('));
const roomURL=client.slice(client.indexOf('function roomURL('),client.indexOf('function clearRoomView('));
const player=(membership='active',seat=3)=>({id:'returning-player',name:'回房选手',membership,seat});
const snapshot=(revision=4,players=[],phase='playing')=>({room:{id:'room-123456789',revision,players,phase}});

function harness(responses,{role='player',rooms=[]}={}){
  const requests=[],events=[],errors=[],pending=[...responses];
  const context=vm.createContext({
    demoClient:{active:false},
    session:{name:'回房选手',role,token:'new-browser-token'},roomList:rooms,
    room:{id:'previous-room'},seenSkills:new Set(['old-request']),membershipExpanded:true,
    hallView:'active',selectedRoomId:'',encodeURIComponent,
    isSeated:p=>!!p&&(p.membership??'active')==='active'&&Number.isInteger(p.seat)&&p.seat>=1&&p.seat<=8,
    async api(path,body){
      requests.push({path,body});const response=pending.shift();
      if(response instanceof Error)throw response;
      if(!response)throw new Error('Unexpected room request');
      return structuredClone(response);
    },
    enterJudgeMembership:async(id,result)=>{events.push('judge-membership');return result;},
    acceptRoom(next){context.room=next;events.push('accept');},
    connectRoomEvents(id){events.push('connect:'+id);},
    history:{replaceState(a,b,url){events.push('url:'+url);}},
    toast(message,error){errors.push({message,error});},render(){events.push('render');},
  });
  vm.runInContext(roomURL+entry,context);
  return {context,requests,events,errors,enter:id=>context.enterRoom(id),pending};
}
const failure=(status,message)=>Object.assign(new Error(message),{status});

test('returning after a disconnect restores the server-selected seat before showing the room and opening live events',async()=>{
  const restored=player('active',6),h=harness([snapshot(4,[player('left',null)]),snapshot(5,[restored])]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.requests[1].body.type,'rejoin');
  assert.equal(h.requests[1].body.revision,4);
  assert.equal(Object.hasOwn(h.requests[1].body,'seat'),false,'only the server chooses an available seat');
  assert.equal(h.context.room.players[0].seat,6);
  assert.equal(h.context.membershipExpanded,false);
  assert.equal(h.context.seenSkills.size,0);
  assert.deepEqual(h.events,['url:/arena?room=room-123456789','accept','connect:room-123456789']);
});

test('a lobby player removed from the visible roster still requests automatic return',async()=>{
  const h=harness([snapshot(8,[],'lobby'),snapshot(9,[player('active',2)],'lobby')]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.requests[1].body.type,'rejoin');
  assert.equal(h.context.room.players[0].seat,2);
});

test('an occupied original seat or a full room is handled by the server without guessed joins or entry failure',async()=>{
  const left=snapshot(5,[player('left',null)]),h=harness([left,left]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.context.membershipExpanded,true);
  assert.equal(h.requests.length,2);
  assert.equal(h.errors.length,0);
  assert.equal(h.context.room.players[0].membership,'left');
});

test('voluntary departures and kicked players remain viewers when automatic return is declined',async()=>{
  for(const membership of ['left','kicked']){
    const state=snapshot(5,[player(membership,null)]),h=harness([state,state]);
    assert.equal(await h.enter('room-123456789'),true);
    assert.equal(h.context.room.players[0].membership,membership);
    assert.equal(h.context.room.players[0].seat,null);
    assert.equal(h.requests.some(request=>request.body?.type==='join'),false);
  }
});

test('a new visitor can view the room without receiving an automatic seat',async()=>{
  const state=snapshot(5,[],'lobby'),h=harness([state,state]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.context.room.players.length,0);
  assert.equal(h.context.membershipExpanded,false);
});

test('concurrent room changes fetch the latest revision and retry restoration once',async()=>{
  const h=harness([snapshot(4,[]),failure(409,'房间状态已更新'),snapshot(7,[]),snapshot(8,[player()])]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.deepEqual(h.requests.filter(request=>request.body).map(request=>request.body.revision),[4,7]);
  assert.equal(h.context.room.revision,8);
});

test('many simultaneous returning players can recover through more than one revision conflict',async()=>{
  const responses=[snapshot(4,[])];
  for(let revision=5;revision<9;revision++)responses.push(failure(409,'房间状态已更新'),snapshot(revision,[]));
  responses.push(snapshot(9,[player()]));
  const h=harness(responses);
  assert.equal(await h.enter('room-123456789'),true);
  assert.deepEqual(h.requests.filter(request=>request.body).map(request=>request.body.revision),[4,5,6,7,8]);
  assert.equal(h.context.room.players[0].membership,'active');
  assert.equal(h.errors.length,0);
});

test('exhausted automatic seat conflicts still open the latest room for manual return',async()=>{
  const responses=[snapshot(4,[player('left',null)])];
  for(let revision=5;revision<=12;revision++)responses.push(failure(409,'房间状态已更新'),snapshot(revision,[player('left',null)]));
  const h=harness(responses);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.context.room.revision,12);
  assert.equal(h.context.membershipExpanded,true);
  assert.equal(h.errors.length,0);
  assert.equal(h.requests.filter(request=>request.body).length,8);
  assert.equal(h.events.at(-1),'connect:room-123456789');
});

test('an identity switch during room entry cannot apply a stale seat claim or reopen the old room',async()=>{
  let resolve;
  const h=harness([]);
  h.context.api=()=>new Promise(done=>{resolve=done;});
  const entered=h.enter('room-123456789');
  h.context.session={name:'另一个身份',role:'judge',token:'replacement-session'};
  resolve(snapshot(5,[player()]));
  assert.equal(await entered,false);
  assert.equal(h.context.room.id,'previous-room');
  assert.equal(h.events.length,0);
});

test('completed history never claims a seat, including when completion races with room entry',async()=>{
  const h=harness([snapshot(9,[player()],'finished')]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.requests.length,1);
  assert.equal(h.context.hallView,'history');
  const raced=harness([snapshot(4,[]),failure(409,'房间状态已更新'),snapshot(5,[],'finished')]);
  assert.equal(await raced.enter('room-123456789'),true);
  assert.equal(raced.requests.filter(request=>request.body).length,1);
  assert.equal(raced.context.hallView,'history');
});

test('judge entry retains judge membership without any player restoration action',async()=>{
  const h=harness([snapshot(5,[])],{role:'judge'});
  assert.equal(await h.enter('room-123456789'),true);
  assert.equal(h.requests.length,1);
  assert.equal(h.events[0],'judge-membership');
});

test('short room identifiers resolve to the full identifier for restoration and live connection',async()=>{
  const state=snapshot(5,[player()]),h=harness([state,state],{rooms:[{id:'room-123456789'}]});
  assert.equal(await h.enter('ROOM-123'),true);
  assert.ok(h.requests.every(request=>request.path.includes('/room-123456789')));
  assert.equal(h.context.selectedRoomId,'room-123456789');
});

test('six-character aliases resolve before rejoining and keep UUID live connections with a short address',async()=>{
  const state=snapshot(5,[player()]);state.room.joinCode='ABC123';
  for(const listed of [[],[{id:state.room.id,joinCode:state.room.joinCode}]]){
    const h=harness([state,state],{rooms:listed});
    assert.equal(await h.enter('abc123'),true);
    assert.equal(h.requests[0].path,listed.length?'/api/rooms/room-123456789':'/api/rooms/abc123');
    assert.equal(h.requests[1].path,'/api/rooms/room-123456789/actions');
    assert.deepEqual(h.events,['url:/arena?r=ABC123','accept','connect:room-123456789']);
    assert.equal(h.context.selectedRoomId,state.room.id);
  }
});

test('an older server keeps existing seat claims until the user restarts it',async()=>{
  const state=snapshot(4,[player()]),h=harness([state,failure(400,'未知操作'),snapshot(5,[player()])]);
  assert.equal(await h.enter('room-123456789'),true);
  assert.deepEqual(h.requests.filter(request=>request.body).map(request=>request.body.type),['rejoin','join']);
  assert.equal(h.requests[2].body.seat,3);
  const viewer=harness([snapshot(4,[]),failure(400,'未知操作')]);
  assert.equal(await viewer.enter('room-123456789'),true);
  assert.equal(viewer.requests.length,2);
});

test('unrelated failures are surfaced and never converted into manual seat claims',async()=>{
  const h=harness([snapshot(4,[]),failure(403,'身份无效')]);
  assert.equal(await h.enter('room-123456789'),false);
  assert.deepEqual(h.errors,[{message:'身份无效',error:true}]);
  assert.equal(h.requests.length,2);
  assert.ok(!h.events.some(event=>event.startsWith('connect:')));
});
