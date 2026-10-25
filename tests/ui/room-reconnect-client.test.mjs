import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const client=readTournamentSource();
const connectionCode=client.slice(client.indexOf('function connectRoomEvents('),client.indexOf('async function enterRoom('));
const acceptCode=client.slice(client.indexOf('function acceptRoom('),client.indexOf('function drawAssigned('));
const ownershipCode=client.slice(client.indexOf('async function recoverOwnership('),client.indexOf('function connectRoomEvents('));
const state=(revision=4,connected=true)=>({id:'retained-room',phase:'playing',revision,roundNumber:1,players:[{id:'retained-player',name:'断线选手',seat:3,membership:'active',connected}]});
const response=(revision=4,connected=true)=>({room:state(revision,connected)});
const failure=(status,message)=>Object.assign(new Error(message),{status});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function connectionHarness(responses=[],{role='player'}={}){
  const requests=[],accepted=[],toasts=[],streams=[],timers=new Map(),intervals=new Map(),listeners=new Map(),pending=[...responses];
  const label={textContent:''};let nextTimer=0,exits=0,judgeEntries=0;
  class EventSource {
    static CONNECTING=0;static OPEN=1;static CLOSED=2;
    constructor(url){this.url=url;this.readyState=EventSource.CONNECTING;this.listeners=new Map();streams.push(this);}
    addEventListener(name,callback){this.listeners.set(name,callback);}
    close(){this.readyState=EventSource.CLOSED;this.closed=true;}
    open(){this.readyState=EventSource.OPEN;this.onopen();}
    error(state=EventSource.CONNECTING){this.readyState=state;this.onerror();}
  }
  const context=vm.createContext({
    session:{name:'断线选手',role,token:'retained-token'},room:state(),stream:null,needsOwnershipRecovery:false,demoClient:{active:false},
    roomStreamIds:new Map([['retained-room','public-viewer-selector']]),
    EventSource,document:{getElementById:()=>label,visibilityState:'visible',
      addEventListener(name,callback){listeners.set(name,callback);},removeEventListener(name,callback){if(listeners.get(name)===callback)listeners.delete(name);}},encodeURIComponent,
    setTimeout(callback,delay){const id=++nextTimer;timers.set(id,{callback,delay});return id;},
    clearTimeout(id){timers.delete(id);},
    setInterval(callback,delay){const id=++nextTimer;intervals.set(id,{callback,delay});return id;},
    clearInterval(id){intervals.delete(id);},
    async api(path,body){
      requests.push({path,body});const item=pending.shift();
      if(item instanceof Error)throw item;
      if(typeof item==='function')return item();
      if(!item)throw new Error('Unexpected recovery request');
      return structuredClone(item);
    },
    async enterJudgeMembership(id,result){judgeEntries++;return result;},
    acceptRoom(next,force){context.room=next;accepted.push({next,force});},
    exitRoom(){context.stream?.cancelRecovery?.();context.stream?.close();context.stream=null;context.room=null;exits++;},
    toast(message){toasts.push(message);},
  });
  vm.runInContext(connectionCode,context);
  return {context,streams,requests,accepted,toasts,label,timers,intervals,listeners,pending,
    connect:()=>context.connectRoomEvents('retained-room'),
    runTimers(){for(const [id,{callback}] of [...timers]){timers.delete(id);callback();}},
    get exits(){return exits;},get judgeEntries(){return judgeEntries;},
  };
}

test('opening or reopening live events synchronizes the latest snapshot and restores player membership',async()=>{
  const h=connectionHarness([response(5,false),response(6,true)]);h.connect();h.streams[0].open();
  await settle();
  assert.deepEqual(h.requests.map(item=>item.path),['/api/rooms/retained-room','/api/rooms/retained-room/actions']);
  assert.equal(h.requests[1].body.type,'rejoin');
  assert.equal(h.requests[1].body.revision,5);
  assert.equal(h.context.room.players[0].connected,true);
  assert.equal(h.accepted[0].force,true,'the projection can change even with the same room revision');
  assert.equal(h.label.textContent,'房间实时同步');
  assert.equal(h.exits,0);
});

test('temporary transport failure keeps the room and applies fresh progress while native reconnection runs',async()=>{
  const h=connectionHarness([response(5,false),response(6,false),response(7,true)]);h.connect();
  h.streams[0].error();await settle();
  assert.equal(h.context.room.id,'retained-room');
  assert.equal(h.context.room.revision,5);
  assert.match(h.label.textContent,/连接恢复中/);
  assert.equal(h.requests.length,1,'a failing transport does not claim a manual seat');
  h.streams[0].open();await settle();
  assert.equal(h.requests[2].body.type,'rejoin');
  assert.equal(h.label.textContent,'房间实时同步');
  assert.equal(h.exits,0);
});

test('an EventSource that stops retrying is reopened automatically and recovers the same seat',async()=>{
  const h=connectionHarness([response(5,false),response(6,false),response(7,true)]);h.connect();
  h.streams[0].error(h.context.EventSource.CLOSED);await settle();
  assert.equal(h.timers.size,1);
  assert.equal([...h.timers.values()][0].delay,2000);
  h.runTimers();
  assert.equal(h.streams.length,2);
  assert.equal(h.streams[0].closed,true);
  assert.ok(h.streams[1].url.includes('viewer=public-viewer-selector'));assert.ok(!h.streams[1].url.includes('retained-token'));
  h.streams[1].open();await settle();
  assert.equal(h.context.room.players[0].seat,3);
  assert.equal(h.context.room.players[0].connected,true);
  assert.equal(h.label.textContent,'房间实时同步');
});

test('a failed restoration is retried while an open transport preserves the current room',async()=>{
  const h=connectionHarness([failure(503,'暂时无法读取'),response(5,false),response(6,true)]);h.connect();h.streams[0].open();
  await settle();
  assert.equal(h.context.room.id,'retained-room');
  assert.equal(h.timers.size,1);
  h.runTimers();await settle();
  assert.equal(h.context.room.revision,6);
  assert.equal(h.label.textContent,'房间实时同步');
  assert.equal(h.streams.length,1);
});

test('a deleted room returns to the hall and does not keep retrying',async()=>{
  const h=connectionHarness([failure(404,'房间不存在')]);h.connect();h.streams[0].error(h.context.EventSource.CLOSED);
  await settle();h.runTimers();
  assert.equal(h.exits,1);
  assert.equal(h.context.room,null);
  assert.equal(h.timers.size,0);
  assert.equal(h.streams.length,1);
  assert.match(h.toasts[0],/房间已解散/);
});

test('switching identity while a recovery GET is pending cannot reclaim or apply the previous player',async()=>{
  let resolve;
  const h=connectionHarness([()=>new Promise(done=>{resolve=done;})]);h.connect();h.streams[0].open();
  h.context.session={name:'其他选手',role:'player',token:'new-token'};
  resolve(response(6,false));await settle();
  assert.equal(h.requests.length,1);
  assert.equal(h.accepted.length,0);
  assert.equal(h.context.room.revision,4);
});

test('exiting a room cancels pending closed-stream retries and ignores the old response',async()=>{
  let resolve;
  const h=connectionHarness([()=>new Promise(done=>{resolve=done;})]);h.connect();h.streams[0].error(h.context.EventSource.CLOSED);
  h.context.exitRoom();resolve(response(6,false));await settle();h.runTimers();
  assert.equal(h.requests.length,1);
  assert.equal(h.accepted.length,0);
  assert.equal(h.context.room,null);
  assert.equal(h.streams.length,1);
});

test('automatic reconnection does not override the explicit another-page ownership recovery prompt',async()=>{
  const h=connectionHarness([response(5)]);h.context.needsOwnershipRecovery=true;
  h.connect();h.streams[0].open();await settle();
  assert.equal(h.requests.length,1);
  assert.equal(h.context.needsOwnershipRecovery,true);
  assert.equal(h.context.room.id,'retained-room');
});

test('judge reconnection restores judge membership rather than issuing a player seat action',async()=>{
  const h=connectionHarness([response(5)],{role:'judge'});h.connect();h.streams[0].open();await settle();
  assert.equal(h.judgeEntries,1);
  assert.equal(h.requests.length,1);
  assert.equal(h.label.textContent,'房间实时同步');
});

function acceptanceHarness(){
  const events=[];
  const context=vm.createContext({
    room:state(),session:{name:'断线选手',role:'player'},ownedPlayerId:'retained-player',membershipExpanded:false,
    nameEditor:null,roomNameEditor:false,needsOwnershipRecovery:false,drawFallbackStarts:new Map(),
    isSeated:player=>!!player&&player.membership==='active'&&Number.isInteger(player.seat),
    drawAssigned:()=>false,drawResultKey:()=>'',animalRefreshState:()=>null,saveNameCookie(){},notifySkills(){},notifyWorkflowEvents(){},
    render(){events.push('render');},animateDraftChanges(){},refreshEvidenceDialog(){},
    stream:{recoverMembership(){events.push('recover');}},
    exitRoom(){context.room=null;events.push('exit');},toast(message){events.push(message);},
    window:{scrollTo(){}},matchMedia:()=>({matches:true}),
  });
  context.myPlayer=()=>context.room?.players.find(player=>context.isSeated(player)&&player.id===context.ownedPlayerId);
  vm.runInContext(acceptCode,context);
  return {context,events,accept:next=>context.acceptRoom(next)};
}

test('a disconnect departure snapshot retains the room and requests automatic membership recovery',()=>{
  const h=acceptanceHarness(),next=state(5,false);
  Object.assign(next.players[0],{membership:'left',seat:null});
  next.lastMembershipChange={type:'disconnect',playerId:'retained-player'};
  h.accept(next);
  assert.equal(h.context.room.id,'retained-room');
  assert.equal(h.context.ownedPlayerId,'retained-player');
  assert.equal(h.context.membershipExpanded,true);
  assert.deepEqual(h.events,['render','recover']);
});

test('intentional departures and judge removals still exit rather than automatically restoring a seat',()=>{
  for(const type of ['leave','kick']){
    const h=acceptanceHarness(),next=state(5,false);
    Object.assign(next.players[0],{membership:type==='kick'?'kicked':'left',seat:null});
    next.lastMembershipChange={type,playerId:'retained-player'};h.accept(next);
    assert.equal(h.context.room,null);
    assert.equal(h.events[0],'exit');
    assert.equal(h.events.includes('recover'),false);
  }
});

test('an offline locked participant stays seated and can continue viewing the current game',()=>{
  const h=acceptanceHarness();h.accept(state(5,false));
  assert.equal(h.context.myPlayer().id,'retained-player');
  assert.equal(h.context.room.players[0].seat,3);
  assert.deepEqual(h.events,['render']);
});

test('opening a retained record without a seat remembers the stable player id for manual recovery',()=>{
  const h=acceptanceHarness(),next=state(5,false);
  Object.assign(next.players[0],{membership:'left',seat:null,lastSeat:3});
  h.context.room=null;h.context.ownedPlayerId=null;
  h.accept(next);
  assert.equal(h.context.ownedPlayerId,'retained-player');
  assert.equal(h.context.room.players[0].lastSeat,3);
  assert.equal(h.context.myPlayer(),undefined);
  assert.deepEqual(h.events,['render']);
});

function ownershipHarness(membership='left'){
  const latest=state(6,false);Object.assign(latest.players[0],{membership,seat:null,lastSeat:3});
  const requests=[],messages=[],events=[];
  const context=vm.createContext({
    room:latest,session:{name:'断线选手',role:'player',token:'old-token'},ownedPlayerId:'retained-player',needsOwnershipRecovery:true,membershipExpanded:false,
    encodeURIComponent,isSeated:player=>!!player&&player.membership==='active'&&Number.isInteger(player.seat),setBusy(){},saveIdentity(){},
    async api(path,body){requests.push({path,body});return path==='/api/session'?{name:'断线选手',role:'player',token:'new-token'}:{room:latest};},
    async enterRoom(){events.push('enter');return true;},acceptRoom(next){context.room=next;},render(){events.push('render');},
    document:{getElementById:()=>({close(){events.push('close');}})},toast(message){messages.push(message);},exitRoom(){events.push('exit');context.room=null;},
  });
  context.myPlayer=()=>context.room?.players.find(player=>context.isSeated(player)&&player.id===context.ownedPlayerId);
  vm.runInContext(ownershipCode,context);
  return {context,requests,messages,events};
}

test('explicit operation recovery retains an unseated participant and exposes manual return instead of exiting',async()=>{
  const h=ownershipHarness();await h.context.recoverOwnership();
  assert.equal(h.context.room.id,'retained-room');assert.equal(h.context.ownedPlayerId,'retained-player');
  assert.equal(h.context.needsOwnershipRecovery,false);assert.equal(h.context.membershipExpanded,true);
  assert.equal(h.events.includes('exit'),false);assert.equal(h.requests[1].path,'/api/session');
  assert.match(h.messages[0],/选择空位重新入座/);
});

test('explicit operation recovery keeps the judge-removal boundary and does not mint a replacement seat session',async()=>{
  const h=ownershipHarness('kicked');await h.context.recoverOwnership();
  assert.equal(h.requests.length,1);assert.equal(h.events.includes('enter'),false);
  assert.equal(h.context.needsOwnershipRecovery,false);assert.match(h.messages[0],/等待裁判恢复参赛资格/);
});

test('browser history restoration and returning online resume synchronization without requiring a refresh',()=>{
  const listeners=new Map(),events=[];
  const context=vm.createContext({
    window:{addEventListener:(name,callback)=>listeners.set(name,callback)},
    room:state(),stream:{readyState:1,recoverMembership(){events.push('recover');}},
    EventSource:{CLOSED:2},collaborationSound:{update(){}},
    syncCollaborationAlert(){events.push('collaboration');},connectRoomEvents(id){events.push('connect:'+id);},
  });
  const start=client.indexOf("window.addEventListener('pagehide',()=>collaborationSound.update(false));");
  vm.runInContext(client.slice(start,client.indexOf('\n\nfunction animateDraftChanges(',start)),context);
  listeners.get('online')();assert.deepEqual(events,['recover']);
  context.stream.readyState=2;listeners.get('online')();
  assert.equal(events.at(-1),'connect:retained-room');
  listeners.get('pageshow')({persisted:true});
  assert.deepEqual(events.slice(-2),['collaboration','connect:retained-room']);
  const previous=events.length;context.room=null;listeners.get('online')();listeners.get('pageshow')({persisted:false});
  assert.equal(events.length,previous);
});


test('open live streams calibrate late rounds and final eliminated-player observations without reclaiming a seat', async () => {
  const final = response(12); final.room.formalCompanion = { enabled: true, rosterStatus: { gameRound: 12,
    players: [{ playerId: 'retained-player', health: -6, armor: 0, gameRank: 4, eliminated: true }] } };
  const h = connectionHarness([final]); h.context.room.formalCompanion = { enabled: true };
  h.connect(); h.streams[0].readyState = h.context.EventSource.OPEN;
  assert.equal(h.intervals.size, 1);
  const calibration = [...h.intervals.values()][0]; assert.equal(calibration.delay, 10000);
  calibration.callback(); await settle();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].body, undefined);
  assert.equal(h.context.room.formalCompanion.rosterStatus.gameRound, 12);
  assert.equal(h.context.room.formalCompanion.rosterStatus.players[0].eliminated, true);
  assert.equal(h.accepted[0].force, false);
  h.context.exitRoom(); assert.equal(h.intervals.size, 0); assert.equal(h.listeners.size, 0);
});

test('calibration skips hidden pages and non-game screens, resumes immediately, and coalesces pending reads', async () => {
  let resolve;
  const h = connectionHarness([() => new Promise(done => { resolve = done; })]);
  h.context.room.formalCompanion = { enabled: true }; h.connect();
  const tick = [...h.intervals.values()][0].callback;
  h.context.document.visibilityState = 'hidden'; tick(); assert.equal(h.requests.length, 0);
  h.context.document.visibilityState = 'visible'; h.context.room.phase = 'lobby'; tick(); assert.equal(h.requests.length, 0);
  h.context.room.phase = 'playing'; h.listeners.get('visibilitychange')(); tick(); tick();
  assert.equal(h.requests.length, 1, 'only one concurrent snapshot request');
  const next = response(8); next.room.formalCompanion = { enabled: true };
  h.pending.push(next); resolve(next); await settle();
  assert.equal(h.requests.length, 2, 'multiple wakeups coalesce into one follow-up');
  h.connect(); assert.equal(h.intervals.size, 1, 'reconnection replaces the old calibration timer');
});

test('same-revision companion refreshes apply changed live data and heartbeat state but identical snapshots never repaint', () => {
  const h = acceptanceHarness();
  const next = state(); next.formalCompanion = { enabled: true, connections: [{ playerId: 'retained-player', connected: true, verified: true }],
    rosterStatus: { gameRound: 11, players: [{ playerId: 'retained-player', health: 10 }] } };
  h.accept(next); assert.equal(h.events.length, 1);
  h.accept(structuredClone(next)); assert.equal(h.events.length, 1);
  const final = structuredClone(next); final.formalCompanion.rosterStatus = { gameRound: 12,
    players: [{ playerId: 'retained-player', health: -6, gameRank: 4, eliminated: true }] };
  h.accept(final); assert.equal(h.events.length, 2); assert.equal(h.context.room.formalCompanion.rosterStatus.gameRound, 12);
  const offline = structuredClone(final); offline.formalCompanion.connections[0].connected = false;
  h.accept(offline); assert.equal(h.events.length, 3);
  h.accept(structuredClone(offline)); assert.equal(h.events.length, 3);
  const stale = structuredClone(next); stale.revision--;
  h.accept(stale); assert.equal(h.events.length, 3); assert.equal(h.context.room.formalCompanion.rosterStatus.gameRound, 12);
});
