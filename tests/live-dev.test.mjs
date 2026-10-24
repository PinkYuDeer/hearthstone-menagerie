import test from 'node:test';
import assert from 'node:assert/strict';
import { reduceDevStream, projectDevRoom } from '../lib/live-dev.mjs';

const event=(kind,sequence,data,round=1,sourceId='s')=>({eventId:`${kind}-${sequence}`,kind,sourceId,offset:sequence,sequence,sessionId:'session',gameRound:round,phase:'combat',observedAt:'2026-10-15T08:00:00Z',historical:false,data});
const meta=(captureId,observerPlayerId,bytes=100)=>({captureId,observerPlayerId,deviceName:`device-${observerPlayerId}`,transportBytes:bytes,receivedAt:'2026-10-15T08:00:00Z'});

test('dev stream keeps late full tags and records health/armor changes without inventing counts',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'game-1',players:[{playerId:1,name:'本机'},{playerId:2,name:'对手'}]}),meta('c1','1'));
 state=reduceDevStream(state,event('player_changed',2,{playerId:2,before:{health:35,armor:0},after:{health:20,armor:3},reason:'combat'}),meta('c1','1'));
 state=reduceDevStream(state,event('player_name_observed',3,{playerId:2,name:'对手#2000'}),meta('c1','1'));
 assert.equal(state.players[2].name,'对手#2000'); assert.equal(state.lifeChanges.length,1); assert.equal(state.counters[1],undefined);
});

test('restored names require the current session and accept the explicit full tag without replacing life',()=>{
 let state=reduceDevStream(null,event('game_started',1,{players:[{playerId:2,name:'对手',health:30,armor:4}]}),meta('c1','1'));
 state=reduceDevStream(state,event('player_names_restored',2,{expectedSessionId:'another',players:[{playerId:2,fullBattleTag:'外局#2000'}]}),meta('c1','1'));
 assert.equal(state.players[2].name,'对手');
 state=reduceDevStream(state,event('player_names_restored',3,{expectedSessionId:'session',players:[{playerId:2,name:'对手',fullBattleTag:'对手#2000',health:1,armor:0}]}),meta('c1','1'));
 assert.equal(state.players[2].name,'对手#2000'); assert.equal(state.players[2].fullBattleTag,'对手#2000');
 assert.equal(state.players[2].health,30); assert.equal(state.players[2].armor,4);
});

test('dev projection separates unknown sessions and marks same-game second witness',()=>{
 const base=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[]}),meta('c1','1'));
 const second=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[]}),meta('c2','2'));
 const pair=event('combat_pairing',2,{playerId:1,opponentPlayerId:2},3);
 const a=reduceDevStream(base,pair,meta('c1','1')); const b=reduceDevStream(second,pair,meta('c2','2'));
 const projected=projectDevRoom({roomId:'room',streams:[a,b],events:[],totals:{rawBytes:'0',eventBytes:'200'},lastCursor:'0'});
 assert.equal(projected.pairings[0].status,'corroborated'); assert.equal(projected.pairings[0].witnessCount,2);
 const unknown=reduceDevStream(null,event('combat_pairing',2,{playerId:1,opponentPlayerId:2},3),meta('c3','3'));
 const projectedUnknown=projectDevRoom({roomId:'room',streams:[unknown],events:[],totals:{},lastCursor:'0'});
 assert.match(projectedUnknown.pairings[0].gameKey,/unassociated:c3/);
});

test('snapshots retain event provenance and older deliveries cannot overwrite the latest board or phase',()=>{
 const latest=event('board_snapshot',12,{localPlayerId:1,opponentPlayerId:2,trigger:'combat_setup_complete',friendlyBoard:[{entityId:10,name:'新阵容',attack:7,health:8}],opponentBoard:[]},3);
 let state=reduceDevStream(null,latest,meta('c1','1'));
 state=reduceDevStream(state,event('board_snapshot',8,{localPlayerId:1,friendlyBoard:[{name:'旧阵容'}]},3),meta('c1','1'));
 assert.equal(state.lastBoard.friendlyBoard[0].name,'新阵容');
 assert.equal(state.lastBoard.sequence,12); assert.equal(state.lastBoard.observedAt,latest.observedAt);
 assert.equal(state.lastBoard.receivedAt,meta('c1','1').receivedAt); assert.equal(state.lastBoard.sourceId,'s');
 assert.equal(state.lastBoard.eventKind,'board_snapshot');
 state=reduceDevStream(state,{...event('recruitment_snapshot',13,{viewPlayerId:1,board:[{name:'招募新阵容',attack:0,health:null}],hand:[],shop:[]},4),phase:'recruit'},meta('c1','1'));
 state=reduceDevStream(state,event('board_snapshot',11,{localPlayerId:1,friendlyBoard:[{name:'延迟开战'}]},3),meta('c1','1'));
 assert.equal(state.gameRound,4); assert.equal(state.phase,'recruit'); assert.equal(state.lastBoard.sequence,12);
 assert.equal(state.lastRecruitment.board[0].attack,0); assert.equal(state.lastRecruitment.board[0].health,null);
 state=reduceDevStream(state,{...event('recruitment_snapshot',10,{board:[{name:'旧招募'}]},4),phase:'unknown'},meta('c1','1'));
 assert.equal(state.phase,'recruit'); assert.equal(state.lastRecruitment.sequence,13);
});

test('the first received shop per round stays distinct from later refreshes and new sessions clear snapshots',()=>{
 const shop=(sequence,round,name)=>({...event('shop_snapshot',sequence,{viewPlayerId:1,offers:[{name}],trigger:'outer_block_end'},round),phase:'recruit'});
 let state=reduceDevStream(null,shop(8,2,'首次送达'),meta('c1','1'));
 state=reduceDevStream(state,shop(9,2,'刷新后'),meta('c1','1'));
 state=reduceDevStream(state,shop(7,2,'更早的延迟快照'),meta('c1','1'));
 assert.equal(state.lastShop.offers[0].name,'刷新后');
 assert.equal(state.firstShops[2].offers[0].name,'更早的延迟快照');
 state=reduceDevStream(state,event('board_snapshot',10,{friendlyBoard:[{name:'旧局开战'}]},2),meta('c1','1'));
 const reopened={...event('game_started',11,{gameUuid:'new-game',players:[]},0),sessionId:'new-session',phase:'unknown'};
 state=reduceDevStream(state,reopened,meta('c1','1'));
 assert.equal(state.gameUuid,'new-game'); assert.equal(state.lastBoard,null); assert.equal(state.lastShop,null);
 assert.equal(state.lastRecruitment,null); assert.deepEqual(state.firstShops,{}); assert.equal(state.gameRound,0);
 state=reduceDevStream(state,shop(12,2,'旧会话延迟投递'),meta('c1','1'));
 assert.equal(state.sessionId,'new-session'); assert.equal(state.lastShop,null);
});

test('authenticated same-capture reconnects retain earlier choices and final outcomes with their original provenance',()=>{
 const ordinaryMeta=meta('c1','1');
 const restoredMeta={...ordinaryMeta,nativeGameSessionIds:['session','restored']};
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'game-1',players:[{playerId:1,health:30}]}),ordinaryMeta);
 state=reduceDevStream(state,event('selection_snapshot',2,{category:'hero_selection',choiceId:1,candidates:[{cardId:'HERO_01'}]}),ordinaryMeta);
 state=reduceDevStream(state,event('selection_picked',3,{category:'hero_selection',choiceId:1,selected:[{cardId:'HERO_01'}]}),ordinaryMeta);
 state=reduceDevStream(state,event('player_outcome',4,{playerId:2,placement:8,finalPlacement:8,placementStatus:'final',eliminated:true}),ordinaryMeta);
 state=reduceDevStream(state,{...event('game_started',5,{},6),sessionId:'restored'},restoredMeta);
 state=reduceDevStream(state,{...event('selection_picked',6,{category:'trinket',choiceId:5,selected:[{cardId:'BG30_MagicItem_847'}]},6),sessionId:'restored'},restoredMeta);
 state=reduceDevStream(state,{...event('player_names_restored',7,{expectedSessionId:'restored',players:[{playerId:2,fullBattleTag:'对手#2000'}]},6),sessionId:'restored'},restoredMeta);
 const view=project([state]);
 assert.equal(state.sessionId,'session'); assert.equal(state.gameUuid,'game-1');
 assert.equal(view.selections.length,3); assert.equal(state.players[2].finalPlacement,8);
 assert.equal(state.players[2].fullBattleTag,'对手#2000');
 assert.deepEqual(view.selections.map(row=>row.sessionId),['session','session','restored']);
 assert.equal(view.outcomes[0].sessionId,'session');
 const newGame=reduceDevStream(state,{...event('game_started',8,{gameUuid:'game-2'},0),sessionId:'new-game'},restoredMeta);
 assert.equal(newGame.sessionId,'new-game'); assert.equal(newGame.selections.length,0); assert.deepEqual(newGame.players,{});
});

test('event claims, UUID reuse, another binding or a conflicting UUID cannot preserve an unrelated session',()=>{
 const ordinaryMeta=meta('c1','1');
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'game-1'}),ordinaryMeta);
 state=reduceDevStream(state,event('selection_picked',2,{category:'hero_selection',selected:[{cardId:'HERO_01'}]}),ordinaryMeta);
 const reconnect={...event('game_started',3,{gameUuid:'game-1',nativeGameSessionIds:['session','restored']},6),sessionId:'restored'};
 for(const binding of [undefined,['foreign','restored'],Array(257).fill('session')]) {
  const next=reduceDevStream(state,reconnect,{...ordinaryMeta,nativeGameSessionIds:binding});
  assert.equal(next.sessionId,'restored'); assert.equal(next.selections.length,0);
 }
 const conflicting=reduceDevStream(state,{...reconnect,data:{gameUuid:'another-game'}},{...ordinaryMeta,nativeGameSessionIds:['session','restored']});
 assert.equal(conflicting.sessionId,'restored'); assert.equal(conflicting.selections.length,0);
});

test('retained reconnect facts and the real latest-event feed share one game without losing session provenance',()=>{
 for (const gameUuid of ['game-1',null]) {
  const ordinary=meta('c1','1'), trusted={...ordinary,nativeGameSessionIds:['session','restored']};
  let state=reduceDevStream(null,event('game_started',1,gameUuid?{gameUuid}:{}),ordinary);
  state=reduceDevStream(state,{...event('game_started',2,{},6),sessionId:'restored'},trusted);
  const pick={...event('selection_picked',3,{category:'trinket',choiceId:5,selected:[{cardId:'BG30_MagicItem_847'}]},6),sessionId:'restored'};
  state=reduceDevStream(state,pick,trusted);
  const row={...ordinary,event:pick,cursor:'3'};
  const view=projectDevRoom({roomId:'room',streams:[JSON.parse(JSON.stringify(state))],events:[row],totals:{},lastCursor:'3'});
  assert.equal(view.selections.length,1);
  assert.equal(view.selections[0].sessionId,'restored');
  const gameKey=gameUuid??'unassociated:c1:session';
  assert.equal(view.selections[0].gameKey,gameKey);
  assert.ok(view.coverageScopes.every(scope=>scope.gameKey===gameKey));
  assert.equal(view.coverageScopes.filter(scope=>scope.sessionId==='restored').length,1);
  assert.equal(view.coverageScopes.find(scope=>scope.sessionId==='restored').fields['gifts.selected'].count,1);
  const foreign={...row,event:{...pick,eventId:'foreign',sessionId:'foreign',sequence:4}};
  const separate=projectDevRoom({roomId:'room',streams:[state],events:[foreign],totals:{},lastCursor:'4'});
  assert.equal(separate.selections.find(fact=>fact.eventId==='foreign').gameKey,'unassociated:c1:foreign');
 }
});

test('a delayed unknown game start cannot reset a later session',()=>{
 let state=reduceDevStream(null,{...event('game_started',20,{gameUuid:'current'},0),sessionId:'current'},meta('c1','1'));
 state=reduceDevStream(state,{...event('game_started',10,{gameUuid:'old'},0),sessionId:'old'},meta('c1','1'));
 assert.equal(state.sessionId,'current'); assert.equal(state.gameUuid,'current');
});

test('projection exposes capture choices without coupling them to the retained feed',()=>{
 const capturePlan={eventKinds:['game_started','recruitment_snapshot'],revision:'r1'};
 const row={cursor:'1',captureId:'c1',observerPlayerId:'1',receivedAt:meta('c1','1').receivedAt,transportBytes:100,event:event('shop_snapshot',1,{offers:[]})};
 const projected=projectDevRoom({roomId:'room',streams:[],events:[row]}, {capturePlan,detailEventKinds:['recruitment_snapshot','shop_snapshot']});
 assert.deepEqual(projected.capturePlan,capturePlan); assert.deepEqual(projected.detailEventKinds,['recruitment_snapshot','shop_snapshot']);
 assert.equal(projected.events[0].kind,'shop_snapshot'); assert.equal(projected.events[0].sourceId,'s');
 assert.equal(projected.events[0].observedAt,row.event.observedAt);
});

test('developer projection exposes the 18-category coverage audit without claiming website or human facts',()=>{
 const events=[
  {cursor:'1',captureId:'c1',observerPlayerId:'1',receivedAt:meta('c1','1').receivedAt,transportBytes:100,event:event('game_started',1,{gameUuid:'g-1',players:[{playerId:1,name:'本机#1000'}]})},
  {cursor:'2',captureId:'c1',observerPlayerId:'1',receivedAt:meta('c1','1').receivedAt,transportBytes:120,event:event('combat_result',2,{localPlayerId:1,opponentPlayerId:2,outcome:'loss',damageApplied:5,healthLost:5,armorLost:0,source:{kind:'hero_attack'}})},
  {cursor:'3',captureId:'c1',observerPlayerId:'1',receivedAt:meta('c1','1').receivedAt,transportBytes:120,event:event('player_name_observed',3,{playerId:2,name:'对手#2000'})},
 ];
 const projected=projectDevRoom({roomId:'room',streams:[],events,totals:{},lastCursor:'3',retainedEventLimit:50});
 assert.equal(projected.coverageCatalog.length,18);
 assert.deepEqual(projected.observedKinds.sort(),['combat_result','game_started','player_name_observed'].sort());
 const combat=projected.coverageCatalog.find(row=>row.id==='combat');
 assert.equal(combat.status,'partial'); assert.deepEqual(combat.evidenceKinds,['combat_result']);
 assert.equal(projected.coverageCatalog.find(row=>row.id==='scoring').status,'unknown');
 assert.equal(projected.coverageCatalog.find(row=>row.id==='scoring').owner,'website');
 assert.equal(projected.events[1].data.damageApplied,5); assert.equal(projected.events[1].offset,2);
});

test('a lower sequence cannot replace a lineup or phase by claiming a higher round',()=>{
 let state=reduceDevStream(null,{...event('recruitment_snapshot',30,{board:[{name:'当前阵容'}]},3),phase:'recruit'},meta('c1','1'));
 state=reduceDevStream(state,event('recruitment_snapshot',20,{board:[{name:'过期投递'}]},4),meta('c1','1'));
 assert.equal(state.gameRound,3); assert.equal(state.phase,'recruit');
 assert.equal(state.lastRecruitment.board[0].name,'当前阵容'); assert.equal(state.lastRecruitment.sequence,30);
});

test('a retired session cannot overwrite a new session even with a higher sequence',()=>{
 let state=reduceDevStream(null,event('board_snapshot',30,{friendlyBoard:[{name:'前局'}]},8),meta('c1','1'));
 state=reduceDevStream(state,{...event('game_started',31,{gameUuid:'new'},0),sessionId:'new-session'},meta('c1','1'));
 state=reduceDevStream(state,{...event('recruitment_snapshot',32,{board:[{name:'新局'}]},1),sessionId:'new-session',phase:'recruit'},meta('c1','1'));
 for(const kind of ['recruitment_snapshot','board_snapshot','shop_snapshot','game_started']) {
  state=reduceDevStream(state,event(kind,99,{gameUuid:'old',board:[{name:'旧局'}],friendlyBoard:[{name:'旧局'}],offers:[{name:'旧局'}]},9),meta('c1','1'));
 }
 assert.equal(state.gameUuid,'new'); assert.equal(state.gameRound,1); assert.equal(state.lastRecruitment.board[0].name,'新局');
 assert.equal(state.lastBoard,null); assert.equal(state.lastShop,null); assert.equal(state.lastSequence,32);
});

const project=streams=>projectDevRoom({roomId:'room',streams,events:[],totals:{},lastCursor:'0'});
const player=(room,id,game='g-1')=>room.matchPlayers.find(row=>row.playerId===id&&row.gameKey===game);

test('refreshes are observed per round, merge duplicate manual descriptions, and never carry into the next round',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',localPlayerId:1,players:[{playerId:1}]}),meta('c1','1'));
 assert.equal(state.players[1].rerollsThisRound,null);
 const refresh=event('shop_action',2,{playerId:1,action:'refresh_shop'},2);
 state=reduceDevStream(state,refresh,meta('c1','1'));
 state=reduceDevStream(state,event('recruitment_trace',3,{playerId:1,action:'refresh_shop'},2),meta('c1','1'));
 assert.equal(state.players[1].rerollsThisRound,1,'manual button and completed trace describe one observed refresh');
 state=reduceDevStream(state,event('recruitment_trace',4,{playerId:1,action:'refresh_shop_effect',refresh:{kinds:['wisdom_ball']}},2),meta('c1','1'));
 assert.equal(state.players[1].rerollsThisRound,2);
 const count=state.eventCount,bytes=state.eventBytes;
 state=reduceDevStream(state,refresh,meta('c1','1'));
 assert.equal(state.eventCount,count); assert.equal(state.eventBytes,bytes); assert.equal(state.players[1].rerollsThisRound,2);
 state=reduceDevStream(state,{...event('round_changed',5,{round:3},3),phase:'recruit'},meta('c1','1'));
 assert.equal(state.players[1].rerollsThisRound,null);
 state=reduceDevStream(state,event('shop_action',6,{playerId:1,action:'refresh_shop'},2),meta('c1','1'));
 assert.equal(state.gameRound,3); assert.equal(state.players[1].rerollsThisRound,null);
 state=reduceDevStream(state,event('shop_action',7,{playerId:1,action:'refresh_shop'},3),meta('c1','1'));
 assert.equal(player(project([state]),1).rerollsThisRound,1);
 assert.equal(state.counters[1].observedRefreshes,4);
});

test('names arriving first do not block older state fields and observed tiers are not inferred from upgrade counts',()=>{
 let state=reduceDevStream(null,event('player_name_observed',10,{playerId:2,name:'对手#2000'}),meta('c1','1'));
 state=reduceDevStream(state,event('player_snapshot',5,{players:[{playerId:2,name:'对手',health:31,armor:0,tavernTier:2,heroEntityId:22}]}),meta('c1','1'));
 assert.equal(state.players[2].name,'对手#2000'); assert.equal(state.players[2].health,31); assert.equal(state.players[2].armor,0);
 state=reduceDevStream(state,event('tavern_upgraded',12,{playerId:2,fromTier:2,toTier:3},2),meta('c1','1'));
 assert.equal(state.players[2].tavernTier,3);
 state=reduceDevStream(state,event('player_snapshot',11,{players:[{playerId:2,health:28,tavernTier:2}]}),meta('c1','1'));
 assert.equal(state.players[2].health,28); assert.equal(state.players[2].tavernTier,3);
 state=reduceDevStream(state,event('player_activity',13,{playerId:2,action:'upgrade_tavern',fromValue:3,toValue:4},2),meta('c1','1'));
 state=reduceDevStream(state,event('recruitment_snapshot',14,{viewPlayerId:1,tavernTier:5,board:[],hand:[],shop:[]},2),meta('c1','1'));
 assert.equal(state.players[2].tavernTier,4); assert.equal(state.players[1].tavernTier,5);
 state=reduceDevStream(state,event('board_snapshot',15,{localPlayerId:1,opponentPlayerId:2,players:[{playerId:2,health:40,armor:9,tavernTier:1,heroEntityId:2002}],friendlyBoard:[],opponentBoard:[]},2),meta('c1','1'));
 state=reduceDevStream(state,event('player_state',16,{players:[{playerId:2,health:40,armor:9}]}),meta('c1','1'));
 assert.equal(state.players[2].health,28); assert.equal(state.players[2].armor,0); assert.equal(state.players[2].heroEntityId,22);
 assert.equal(state.players[2].tavernTier,4);
});

test('dark gift opportunity keeps explicit zero and provenance, and late deliveries cannot replace newer remaining uses',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1},{playerId:2}]}),meta('c1','1'));
 const used=event('dark_gift_opportunity',10,{playerId:1,buttonEntityId:419,remaining:0,used:3,evidence:'button_tag:TAG_SCRIPT_DATA_NUM_2'},4);
 state=reduceDevStream(state,used,meta('c1','1'));
 state=reduceDevStream(state,event('dark_gift_opportunity',8,{playerId:1,buttonEntityId:419,remaining:2,used:1},3),meta('c1','1'));
 state=reduceDevStream(state,event('recruitment_trace',11,{playerId:1,action:'open_dark_gift'},4),meta('c1','1'));
 assert.equal(state.players[1].darkGift.remaining,0); assert.equal(state.players[1].darkGift.used,3);
 assert.equal(state.players[1].darkGift.eventId,used.eventId); assert.equal(state.players[2].darkGift,null);
 state=reduceDevStream(state,event('selection_snapshot',12,{playerId:2,category:'dark_gift_discover',opportunity:{buttonEntityId:420,remaining:null,used:null}},4),meta('c1','1'));
 const room=project([state]); assert.equal(player(room,1).darkGift.remaining,0); assert.equal(player(room,2).darkGift.remaining,null);
 assert.equal(player(room,2).darkGift.used,null);
});

test('combat results reconcile late hero life changes once and names remain independently enrichable',()=>{
 let state=reduceDevStream(null,event('player_snapshot',1,{gameUuid:'g-1',players:[{playerId:1,health:35,armor:5,heroEntityId:11},{playerId:2,name:'对手',health:35,armor:0,heroEntityId:22}]}),meta('c1','1'));
 const source={kind:'hero_attack',actorEntityId:22,targetEntityId:11,evidence:'matched_hero_attack'};
 const result=event('combat_result',10,{localPlayerId:1,opponentPlayerId:2,outcome:'loss',damageApplied:8,healthLost:3,armorLost:5,attackerEntityId:22,defenderEntityId:11,source},3);
 state=reduceDevStream(state,result,meta('c1','1'));
 const change=event('player_changed',9,{playerId:1,before:{health:35,armor:5,heroEntityId:11},after:{health:32,armor:0,heroEntityId:11},reason:'stable_boundary',source},3);
 state=reduceDevStream(state,change,meta('c1','1'));
 state=reduceDevStream(state,event('combat_pairing',8,{playerId:1,opponentPlayerId:2},3),meta('c1','1'));
 state=reduceDevStream(state,event('player_name_observed',11,{playerId:2,name:'对手#2000'},3),meta('c1','1'));
 state=reduceDevStream(state,change,meta('c1','1')); state=reduceDevStream(state,result,meta('c1','1'));
 const room=project([state]),rows=player(room,1).damageHistory;
 assert.equal(rows.length,1); assert.equal(rows[0].gameRound,3); assert.equal(rows[0].opponentPlayerId,2);
 assert.equal(rows[0].damage,8); assert.equal(rows[0].healthBefore,35); assert.equal(rows[0].healthAfter,32);
 assert.equal(rows[0].armorBefore,5); assert.equal(rows[0].armorAfter,0); assert.equal(rows[0].attribution,'combat_result');
 assert.deepEqual(new Set(rows[0].eventIds),new Set([result.eventId,change.eventId]));
 assert.equal(player(room,2).fullBattleTag,'对手#2000'); assert.equal(state.lifeChanges.length,1);
});

test('pairing never turns demon self damage, mint damage, unexplained life loss or gained armor into opponent damage',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1,health:35,armor:0,heroEntityId:11},{playerId:2}]}),meta('c1','1'));
 state=reduceDevStream(state,event('combat_pairing',2,{playerId:1,opponentPlayerId:2},3),meta('c1','1'));
 for(const [sequence,before,after,source] of [
  [3,{health:35,armor:0},{health:33,armor:0},{kind:'block_context',actorEntityId:301,targetEntityId:11,actorName:'恶魔',evidence:'active_trigger_context'}],
  [4,{health:33,armor:0},{health:32,armor:0},{kind:'block_context',actorEntityId:11,targetEntityId:11,actorName:'铸币',evidence:'active_power_context'}],
  [5,{health:32,armor:0},{health:31,armor:0},null],
  [6,{health:31,armor:0},{health:31,armor:3},null]]) {
  state=reduceDevStream(state,event('player_changed',sequence,{playerId:1,before,after,reason:'stable_boundary',source},3),meta('c1','1'));
 }
 const rows=player(project([state]),1).damageHistory;
 assert.equal(rows.length,3); assert.deepEqual(rows.map(row=>row.damage),[2,1,1]);
 assert.ok(rows.every(row=>row.opponentPlayerId===null&&row.attribution==='unknown'));
 assert.equal(state.players[1].armor,3);
});

test('a logged hero result reconciles a unique later persistent-copy life delta from older collectors',()=>{
 let state=reduceDevStream(null,event('player_snapshot',1,{gameUuid:'g-1',players:[{playerId:5,heroEntityId:142,health:30,armor:13}]}),meta('c1','2'));
 state=reduceDevStream(state,event('combat_result',10,{localPlayerId:2,opponentPlayerId:5,outcome:'win',damageApplied:2,
  healthLost:0,armorLost:2,attackerEntityId:109,defenderEntityId:582,
  source:{kind:'hero_attack',actorEntityId:109,targetEntityId:582,evidence:'observed_hero_attack_result'}},1),meta('c1','2'));
 state=reduceDevStream(state,event('player_changed',11,{playerId:5,before:{heroEntityId:142,health:30,armor:13},
  after:{heroEntityId:142,health:30,armor:11},reason:'log_state_change'},1),meta('c1','2'));
 const rows=player(project([state]),5).damageHistory;
 assert.equal(rows.length,1); assert.equal(rows[0].opponentPlayerId,2); assert.equal(rows[0].damage,2);
 assert.equal(rows[0].armorBefore,13); assert.equal(rows[0].armorAfter,11);
 assert.equal(rows[0].reconciliationEvidence,'unique_post_attack_life_delta');
 assert.deepEqual(rows[0].eventIds,['combat_result-10','player_changed-11']);
});

test('split persistent-copy updates reconcile only when both observed life losses exactly match the attack',()=>{
 const make=()=>reduceDevStream(null,event('combat_result',10,{gameUuid:'g-1',localPlayerId:2,opponentPlayerId:1,outcome:'win',
  damageApplied:10,healthLost:1,armorLost:9,source:{kind:'hero_attack',actorEntityId:109,targetEntityId:2955}},5),meta('c1','2'));
 let state=make();
 for(const [sequence,before,after] of [[11,{heroEntityId:123,health:30,armor:9},{heroEntityId:123,health:29,armor:9}],
  [12,{heroEntityId:123,health:29,armor:9},{heroEntityId:123,health:29,armor:0}]])
  state=reduceDevStream(state,event('player_changed',sequence,{playerId:1,before,after},5),meta('c1','2'));
 const rows=player(project([state]),1).damageHistory;
 assert.equal(rows.length,1); assert.equal(rows[0].damage,10); assert.equal(rows[0].healthBefore,30); assert.equal(rows[0].armorAfter,0);
 for(const modification of [
  {source:{kind:'block_context',actorCardId:'BGS_004',evidence:'demon_self_damage'}},
  {source:{kind:'block_context',actorCardId:'BG_COIN',evidence:'buy_coin'}},
  {after:{heroEntityId:123,health:29,armor:1}},
 ]) {
  let other=make(); other=reduceDevStream(other,event('player_changed',11,{playerId:1,before:{heroEntityId:123,health:30,armor:9},
   after:{heroEntityId:123,health:29,armor:0},...modification},5),meta('c1','2'));
  const history=player(project([other]),1).damageHistory;
  assert.equal(history.length,2); assert.equal(history[1].opponentPlayerId,null);
 }
});

test('immune attacks, wrong scopes, recruit effects and ambiguous later losses cannot borrow combat attribution',()=>{
 const result={gameUuid:'g-1',localPlayerId:2,opponentPlayerId:5,outcome:'win',damageApplied:2,healthLost:0,armorLost:2,
  source:{kind:'hero_attack',actorEntityId:109,targetEntityId:582}};
 const change={playerId:5,before:{heroEntityId:142,health:30,armor:13},after:{heroEntityId:142,health:30,armor:11}};
 for(const mode of ['immune','coverage_gap','wrong_source','recruit','ambiguous','before_attack']) {
  const report=mode==='immune'?{...result,damageApplied:0,armorLost:0}:mode==='coverage_gap'?{...result,issues:['coverage_gap']}:result;
  let state=reduceDevStream(null,event('combat_result',10,report),meta('c1','2'));
  let next=event('player_changed',mode==='before_attack'?9:11,change);
  if(mode==='wrong_source') next.sourceId='other';
  if(mode==='recruit') next.phase='recruit';
  state=reduceDevStream(state,next,meta('c1','2'));
  if(mode==='ambiguous') state=reduceDevStream(state,event('player_changed',12,{playerId:5,before:change.after,
   after:{heroEntityId:142,health:30,armor:9}}),meta('c1','2'));
  const rows=player(project([state]),5).damageHistory.filter(row=>row.type==='life_change');
  assert.equal(rows.length,mode==='ambiguous'?2:1,mode); assert.ok(rows.every(row=>row.opponentPlayerId===null),mode);
 }
});

test('a gap or session interruption after the attack prevents legacy life reconciliation, including delayed delivery',()=>{
 const result=event('combat_result',10,{gameUuid:'g-1',localPlayerId:2,opponentPlayerId:5,outcome:'win',damageApplied:2,
  healthLost:0,armorLost:2,source:{kind:'hero_attack',actorEntityId:109,targetEntityId:582}});
 const change=event('player_changed',12,{playerId:5,before:{heroEntityId:142,health:30,armor:13},
  after:{heroEntityId:142,health:30,armor:11}});
 for(const kind of ['coverage_gap','session_interrupted']) for(const delayed of [false,true]) {
  let state=reduceDevStream(null,result,meta('c1','2'));
  const gap=event(kind,11,{});
  for(const row of delayed?[change,gap]:[gap,change]) state=reduceDevStream(state,row,meta('c1','2'));
  const rows=player(project([state]),5).damageHistory;
  assert.equal(rows.length,2,`${kind} delayed=${delayed}`);
  assert.equal(rows[0].reconciliationEvidence,null); assert.equal(rows[0].armorBefore,null);
  assert.deepEqual(rows[0].eventIds,['combat_result-10']);
  assert.equal(rows[1].attribution,'unknown'); assert.equal(rows[1].opponentPlayerId,null);
 }
});

test('a gap between split damage and armor updates prevents reconciling either part as the complete attack',()=>{
 let state=reduceDevStream(null,event('combat_result',10,{gameUuid:'g-1',localPlayerId:2,opponentPlayerId:1,outcome:'win',
  damageApplied:10,healthLost:1,armorLost:9,source:{kind:'hero_attack',actorEntityId:109,targetEntityId:2955}}),meta('c1','2'));
 for(const row of [
  event('player_changed',11,{playerId:1,before:{heroEntityId:123,health:30,armor:9},after:{heroEntityId:123,health:29,armor:9}}),
  event('coverage_gap',12,{}),
  event('player_changed',13,{playerId:1,before:{heroEntityId:123,health:29,armor:9},after:{heroEntityId:123,health:29,armor:0}}),
 ]) state=reduceDevStream(state,row,meta('c1','2'));
 const rows=player(project([state]),1).damageHistory;
 assert.equal(rows.length,3); assert.equal(rows[0].healthBefore,null); assert.equal(rows[0].reconciliationEvidence,null);
 assert.ok(rows.slice(1).every(row=>row.opponentPlayerId===null));
});

test('legacy reconciliation ignores gaps before the attack, after the life update and in another source or session',()=>{
 const result=event('combat_result',10,{gameUuid:'g-1',localPlayerId:2,opponentPlayerId:5,outcome:'win',damageApplied:2,
  healthLost:0,armorLost:2,source:{kind:'hero_attack',actorEntityId:109,targetEntityId:582}});
 const change=event('player_changed',12,{playerId:5,before:{heroEntityId:142,health:30,armor:13},
  after:{heroEntityId:142,health:30,armor:11}});
 for(const gap of [event('coverage_gap',9,{}),event('coverage_gap',13,{}),event('coverage_gap',11,{},1,'another-source')]) {
  let state=reduceDevStream(null,result,meta('c1','2'));
  state=reduceDevStream(state,gap,meta('c1','2')); state=reduceDevStream(state,change,meta('c1','2'));
  const rows=player(project([state]),5).damageHistory;
  assert.equal(rows.length,1); assert.equal(rows[0].reconciliationEvidence,'unique_post_attack_life_delta');
 }
 let state=reduceDevStream(null,result,meta('c1','2'));
 state=reduceDevStream(state,change,meta('c1','2'));
 state.counterCoverageBreaks={11:{sequence:11,sourceId:'s',sessionId:'different-session',eventKind:'coverage_gap'}};
 assert.equal(player(project([state]),5).damageHistory.length,1);
});

test('a hero attack can use a unique actual pairing, but contradictory pairings remain visible and clear attribution',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1,heroEntityId:11},{playerId:2,heroEntityId:22}]}),meta('c1','1'));
 const change=event('player_changed',3,{playerId:1,before:{health:35,armor:0,heroEntityId:11},after:{health:30,armor:0,heroEntityId:11},source:{kind:'hero_attack',actorEntityId:22,targetEntityId:11}},3);
 state=reduceDevStream(state,change,meta('c1','1'));
 assert.equal(state.players[1].damageHistory[0].opponentPlayerId,null);
 state=reduceDevStream(state,event('combat_pairing',2,{playerId:1,opponentPlayerId:2},3),meta('c1','1'));
 assert.equal(state.players[1].damageHistory[0].opponentPlayerId,2);
 state=reduceDevStream(state,event('combat_pairing',4,{playerId:1,opponentPlayerId:3},3),meta('c1','1'));
 const room=project([state]); assert.equal(player(room,1).damageHistory[0].opponentPlayerId,null);
 assert.equal(room.pairings.length,2); assert.ok(room.pairings.every(row=>row.status==='conflict'));
});

test('same-game views enrich a roster, expose disagreements, and keep other games and unknown sessions isolated',()=>{
 const make=(capture,observer,game,health,round=2)=>reduceDevStream(null,{...event('player_snapshot',1,{gameUuid:game,players:[{playerId:1,health,armor:0,tavernTier:3},{playerId:2,name:'对手#2000'}]},round),sessionId:`session-${capture}`},meta(capture,observer));
 const a=make('c1','1','g-1',30),b=make('c2','2','g-1',28),other=make('c3','3','g-2',40),unknown=make('c4','4',null,17);
 const room=project([a,b,other,unknown]),one=player(room,1);
 assert.equal(one.health,null); assert.equal(one.armor,0); assert.equal(one.tavernTier,3);
 assert.ok(one.issues.includes('health_conflict')); assert.equal(one.observations.length,2);
 assert.equal(player(room,2).fullBattleTag,'对手#2000'); assert.equal(player(room,1,'g-2').health,40);
 assert.equal(player(room,1,'unassociated:c4:session-c4').health,17);
 assert.equal(room.matchPlayers.length,6);
 const current=make('c5','5','g-1',25,3);
 const next=player(project([a,b,current]),1); assert.equal(next.health,25); assert.equal(next.gameRound,3);
 assert.equal(next.rerollsThisRound,null); assert.ok(!next.issues.includes('health_conflict'));
});

test('combat history disagreements across views are reported without selecting an opponent or summing damage',()=>{
 const make=(capture,observer,opponent,damage)=>{
  let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1},{playerId:opponent}]}),meta(capture,observer));
  return reduceDevStream(state,event('combat_result',2,{localPlayerId:1,opponentPlayerId:opponent,outcome:'loss',damageApplied:damage,healthLost:damage,armorLost:0},3),meta(capture,observer));
 };
 const row=player(project([make('c1','1',2,5),make('c2','2',3,7)]),1).damageHistory[0];
 assert.equal(row.opponentPlayerId,null); assert.equal(row.damage,null); assert.equal(row.attribution,'unknown');
 assert.ok(row.issues.includes('opponentPlayerId_conflict')); assert.ok(row.issues.includes('damage_conflict'));
 assert.equal(row.reports.length,2);
});

test('legacy saved streams project existing life and incomplete histories without needing a replay',()=>{
 const legacy={captureId:'legacy',observerPlayerId:'1',sessionId:'old',gameUuid:'g-1',gameRound:5,phase:'recruit',players:{1:{playerId:1,name:'旧玩家#1000',health:21,armor:0,tavernTier:4,stateSequence:50}},
  pairings:{'4:1':{gameRound:4,playerId:1,opponentPlayerId:2}},lifeChanges:[{eventId:'legacy-life',gameRound:4,playerId:1,before:{health:30,armor:0},after:{health:21,armor:0},reason:'combat',receivedAt:meta('legacy','1').receivedAt}],actions:[],counters:{1:{observedRefreshes:12,actionKeys:[]}},darkGifts:{},lastSequence:50,eventCount:10,eventBytes:1000};
 const row=player(project([legacy]),1);
 assert.equal(row.health,21); assert.equal(row.armor,0); assert.equal(row.tavernTier,4); assert.equal(row.rerollsThisRound,null);
 assert.equal(row.damageHistory.length,1); assert.equal(row.damageHistory[0].damage,9);
 assert.equal(row.damageHistory[0].opponentPlayerId,null); assert.equal(row.damageHistory[0].attribution,'unknown');
 const next=reduceDevStream(legacy,{...event('player_name_observed',51,{playerId:2,name:'后来补名#2000'},5),sessionId:'old'},meta('legacy','1'));
 assert.equal(next.players[1].health,21); assert.equal(next.players[2].fullBattleTag,'后来补名#2000');
 assert.equal(legacy.players[1].damageHistory,undefined,'projection and updates do not mutate saved state');
});

test('a peer pairing conflict clears damage attribution even without a peer damage result',()=>{
 const result=event('combat_result',2,{gameUuid:'g-1',localPlayerId:1,opponentPlayerId:2,outcome:'loss',damageApplied:5,healthLost:5,armorLost:0},3);
 const a=reduceDevStream(null,result,meta('a','1'));
 const b=reduceDevStream(null,event('combat_pairing',2,{gameUuid:'g-1',playerId:1,opponentPlayerId:3},3),meta('b','3'));
 let row=player(project([a,b]),1).damageHistory[0];
 assert.equal(row.opponentPlayerId,null); assert.equal(row.damage,5); assert.equal(row.attribution,'unknown');
 assert.ok(row.issues.includes('combat_evidence_conflict'));
 const unrelated={...b,gameUuid:'another-game'};
 row=player(project([a,unrelated]),1).damageHistory[0];
 assert.equal(row.opponentPlayerId,2); assert.deepEqual(row.issues,[]);
});

test('split armor and health hero changes form one hit, while attack values never substitute for observed damage',()=>{
 let state=reduceDevStream(null,event('combat_pairing',1,{gameUuid:'g-1',playerId:1,opponentPlayerId:2},3),meta('c1','1'));
 const source={kind:'hero_attack',actorEntityId:22,targetEntityId:11};
 for(const [sequence,before,after] of [[2,{health:35,armor:5},{health:35,armor:0}],[3,{health:35,armor:0},{health:32,armor:0}]])
  state=reduceDevStream(state,event('player_changed',sequence,{playerId:1,before,after,source},3),meta('c1','1'));
 let rows=player(project([state]),1).damageHistory;
 assert.equal(rows.length,1); assert.equal(rows[0].damage,8); assert.equal(rows[0].healthBefore,35); assert.equal(rows[0].healthAfter,32);
 assert.equal(rows[0].armorBefore,5); assert.equal(rows[0].armorAfter,0); assert.equal(rows[0].opponentPlayerId,2);
 state=reduceDevStream(state,event('combat_result',4,{localPlayerId:1,opponentPlayerId:2,outcome:'loss',attackValue:30,issues:['missing_health_or_armor']},3),meta('c1','1'));
 rows=player(project([state]),1).damageHistory; assert.equal(rows.length,1); assert.equal(rows[0].damage,8);
 const partial={...state,players:{1:{playerId:1,health:25}},lifeChanges:[
  {gameRound:2,playerId:1,before:{health:30},after:{health:28}},
  {gameRound:2,playerId:1,before:{health:28},after:{health:25}}],combatResults:{}};
 rows=player(project([partial]),1).damageHistory;
 assert.equal(rows.length,2); assert.ok(rows.every(row=>row.damage===null&&row.opponentPlayerId===null));
 assert.deepEqual(rows.map(row=>row.healthLost),[2,3]);
});

const coverage=(room,id)=>room.coverageCatalog.find(row=>row.id===id);
const wireRow=(value,captureId='c1',observerPlayerId='1')=>({event:value,...meta(captureId,observerPlayerId)});

test('historical event-kind lists alone never certify current field coverage',()=>{
 const room=projectDevRoom({streams:[],events:[],observedKinds:['game_started','player_snapshot','combat_result','board_snapshot','recruitment_snapshot','shop_snapshot','combat_start_protection']});
 assert.equal(room.observedKinds.length,7);
 assert.ok(room.coverageCatalog.every(row=>row.status==='unknown'&&row.evidenceKinds.length===0));
 assert.ok(room.coverageCatalog.every(row=>row.unverifiedFields.length>0));
});

test('coverage keeps player evidence in separate games and source views',()=>{
 const make=(capture,game,start)=>reduceDevStream(null,{...event('player_snapshot',1,{gameUuid:game,
  players:Array.from({length:4},(_,index)=>({playerId:start+index,name:`玩家#${1000+start+index}`,health:30,armor:0,placement:index+1}))}),
  sessionId:`session-${capture}`},meta(capture,String(start)));
 const room=project([make('a','first',1),make('b','second',5),make('c','first',1)]);
 for(const id of ['identity','vitals','ranking']) {
  const row=coverage(room,id); assert.equal(row.status,'partial'); assert.equal(row.scopes.length,3);
  assert.ok(row.scopes.every(scope=>scope.playerCount===4&&scope.fullBattleTagCount===4));
  assert.deepEqual(new Set(row.scopes.map(scope=>scope.gameKey)),new Set(['first','second']));
  assert.ok(row.scopes.every(scope=>scope.historyCompleteness==='unknown'));
 }
 assert.equal(room.matchPlayers.length,8); assert.equal(coverage(room,'identity').fieldCoverage.find(row=>row.id==='binding').status,'unknown');
});

test('protection evidence requires explicit combat-start field values and preserves false',()=>{
 const nulls=event('combat_start_protection',1,{players:[{playerId:1,damageCap:null,damageCapEnabled:null,immune:null,iceBlock:null,iceBlockEntityIds:[],evidence:'iceBlock not observed'}]});
 let state=reduceDevStream(null,nulls,meta('c1','1'));
 assert.equal(coverage(project([state]),'protection').status,'unknown');
 const observed=event('combat_start_protection',2,{players:[{playerId:1,damageCap:15,damageCapEnabled:false,immune:false,iceBlock:null,evidence:'explicit tags'}]});
 state=reduceDevStream(state,observed,meta('c1','1'));
 const row=coverage(project([state]),'protection');
 assert.equal(row.status,'partial'); assert.deepEqual(row.evidenceKinds,['combat_start_protection']);
 assert.equal(row.fieldCoverage.find(field=>field.id==='enabled').status,'observed');
 assert.equal(row.fieldCoverage.find(field=>field.id==='ice').status,'unknown');
 assert.equal(row.fieldCoverage.find(field=>field.id==='killable').status,'unknown');
 assert.equal(project([state]).combatStarts[1].data.players[0].immune,false);
});

test('three snapshot kinds and a feed without gaps still leave scope completeness unverified',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[]}),meta('c1','1'));
 for(const [kind,data] of [['board_snapshot',{friendlyBoard:[],opponentBoard:[]}],['recruitment_snapshot',{board:[],hand:[],shop:[]}],['shop_snapshot',{offers:[]}]])
  state=reduceDevStream(state,event(kind,state.lastSequence+1,data),meta('c1','1'));
 const room=project([state]),snapshots=coverage(room,'snapshots'),provenance=coverage(room,'provenance');
 assert.equal(snapshots.status,'partial'); assert.equal(snapshots.fieldCoverage.find(field=>field.id==='complete').status,'unknown');
 assert.equal(provenance.status,'partial'); assert.equal(provenance.fieldCoverage.find(field=>field.id==='complete').status,'unknown');
 assert.equal(room.historyCompleteness,'unknown'); assert.match(provenance.detail,/未出现缺口不证明历史连续/);
 assert.ok(room.coverageCatalog.every(row=>row.status!=='observed'&&row.status!=='complete'));
});

test('field evidence and game fact collections survive feed retention, preserve nulls, and deduplicate replay',()=>{
 const start=event('game_started',1,{gameUuid:'g-1',localPlayerId:1,players:[{playerId:1}]});
 let state=reduceDevStream(null,start,meta('c1','1'));
 const economy=event('economy_snapshot',2,{playerId:1,resources:10,resourcesUsed:0,tempResources:0,availableCoins:null,coinCap:null,resourceCapRule:{tag:'MAXRESOURCES',value:10},evidence:'explicit resource tags'});
 const action=event('recruitment_trace',3,{playerId:1,action:'play_card',actorEntityId:101,cardId:'minion',changes:[{entityId:101,field:'zone',previousValue:'HAND',value:'PLAY'}],steps:[],stepCount:0,changesTruncated:false});
 const combat=event('combat_trace',4,{action:'attack',actorEntityId:101,targetEntityId:202,steps:[{order:1,kind:'attack',entityId:101,relatedEntityId:202}],stepCount:1,stepsTruncated:false,changes:[]});
 const selection=event('selection_picked',5,{playerId:1,category:'discover',options:[{entityId:101}],selected:[{entityId:101}],evidence:'chosen_packet'});
 const cards=event('recruitment_snapshot',6,{viewPlayerId:1,board:[{entityId:101,cardId:'minion',zonePosition:1,attack:0,health:3,maxHealth:4,golden:false,metadata:{race:'BEAST',tavernTier:1,evidence:'explicit tags'}}],hand:[],shop:[]});
 for(const value of [economy,action,combat,selection,cards]) state=reduceDevStream(state,value,meta('c1','1'));
 const room=projectDevRoom({streams:[state],events:[wireRow(economy)],retainedEventLimit:1});
 assert.equal(room.events.length,1); assert.equal(room.economySnapshots.length,1); assert.equal(room.actions.length,2);
 assert.equal(room.combatSteps[0].data.steps[0].relatedEntityId,202); assert.equal(room.selections.length,1); assert.equal(room.cardSnapshots.length,1);
 for(const fact of [...room.economySnapshots,...room.actions,...room.combatSteps,...room.selections,...room.cardSnapshots]) {
  assert.equal(fact.gameKey,'g-1'); assert.equal(fact.captureId,'c1'); assert.equal(fact.sourceId,'s'); assert.equal(fact.sessionId,'session');
  assert.equal(fact.retentionCompleteness,'partial');
 }
 assert.equal(room.economySnapshots[0].data.resourcesUsed,0); assert.equal(room.economySnapshots[0].data.availableCoins,null);
 assert.equal(coverage(room,'economy').fieldCoverage.find(field=>field.id==='cap').status,'unknown');
 assert.equal(coverage(room,'economy').fieldCoverage.find(field=>field.id==='available').status,'unknown');
 assert.equal(coverage(room,'snapshots').fieldCoverage.find(field=>field.id==='metadata').status,'observed');
 assert.equal(coverage(room,'gifts').fieldCoverage.find(field=>field.id==='confirmed').status,'observed');
 assert.equal(coverage(room,'gifts').fieldCoverage.find(field=>field.id==='global').status,'unknown');
 assert.equal(state.coverageSources[JSON.stringify(['session','s'])].eventCount,6);
 const reset=reduceDevStream(state,{...event('game_started',7,{gameUuid:'g-2',players:[]}),sessionId:'next'},meta('c1','1'));
 assert.equal(reset.economySnapshots.length,0); assert.equal(project([reset]).combatSteps.length,0);
});

test('website records carry their source and never imply that a full requirement set was verified',()=>{
 const websiteRecords={skills:[{id:'skill',source:'website',roomId:'r',siteGameNumber:2,status:'approved'}],review:[],scoring:[{id:'ledger',source:'website',siteGameNumber:1,delta:0}]};
 const room=projectDevRoom({streams:[],events:[],websiteRecords});
 assert.deepEqual(room.websiteFacts,websiteRecords); assert.equal(coverage(room,'skills').status,'partial');
 assert.equal(coverage(room,'skills').owner,'website'); assert.equal(coverage(room,'skills').websiteRecordCount,1);
 assert.equal(coverage(room,'skills').fieldCoverage.find(row=>row.id==='lifecycle').status,'unknown');
 assert.equal(coverage(room,'review').status,'unknown'); assert.equal(coverage(room,'review').owner,'human');
 assert.equal(coverage(room,'scoring').websiteRecordCount,1); assert.ok(coverage(room,'scoring').unverifiedFields.length>0);
});

test('cost-only card metadata leaves race, tavern tier and other prices unverified',()=>{
 const state=reduceDevStream(null,event('recruitment_snapshot',1,{viewPlayerId:1,board:[{
  entityId:101,cardId:'minion',metadata:{cost:3,race:null,tavernTier:null,buyCost:null,sellValue:null,evidence:['COST']},
 }]}),meta('c1','1'));
 const row=coverage(project([state]),'snapshots');
 for(const id of ['metadata','cost']) assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'observed');
 for(const id of ['race','tavernTier','buyCost','sellValue']) {
  const field=row.fieldCoverage.find(field=>field.id===id);
  assert.equal(field.status,'unknown'); assert.ok(row.unverifiedFields.includes(field.label));
 }
 assert.ok(row.observedFields.includes('已提供卡牌费用'));
 assert.equal(row.status,'partial');
});

test('leaderboard placement and terminal playstate remain distinct and conflicts stay visible',()=>{
 const make=(capture,placement,playState)=>{
  let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1,placement:6}]}),meta(capture,'1'));
  return reduceDevStream(state,event('player_outcome',2,{playerId:1,placement,playState,eliminated:playState==='LOST',placementStatus:'leaderboard_with_terminal_playstate'}),meta(capture,'1'));
 };
 let room=project([make('a',3,'LOST')]),row=player(room,1);
 assert.equal(row.placement,3); assert.equal(row.playState,'LOST'); assert.equal(row.eliminated,true);
 assert.equal(row.finalPlacement,null); assert.equal(room.outcomes.length,1);
 assert.equal(coverage(room,'ranking').fieldCoverage.find(field=>field.id==='final').status,'unknown');
 room=project([make('a',3,'LOST'),make('b',4,'WON')]); row=player(room,1);
 assert.equal(row.placement,null); assert.equal(row.playState,null); assert.equal(row.eliminated,null);
 assert.ok(row.issues.includes('placement_conflict')); assert.ok(row.issues.includes('playState_conflict'));
});

test('explicit final placement keeps independent leaderboard evidence, survives later outcomes and remains session scoped',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g-1',players:[{playerId:1,placement:3}]}),meta('a','1'));
 const confirmed=event('player_outcome',3,{playerId:1,playState:'LOST',eliminated:true,finalPlacement:7,placementStatus:'final'},8);
 state=reduceDevStream(state,confirmed,meta('a','1'));
 assert.equal(state.players[1].placement,3); assert.equal(state.players[1].finalPlacement,7);
 assert.equal(state.players[1].fieldObservations.placement.eventId,'game_started-1');
 assert.equal(state.players[1].fieldObservations.finalPlacement.eventId,confirmed.eventId);
 let room=project([state]),row=player(room,1);
 assert.equal(row.placement,3); assert.equal(row.finalPlacement,7);
 assert.equal(coverage(room,'ranking').fieldCoverage.find(field=>field.id==='final').status,'observed');
 const ranking=coverage(room,'ranking');
 assert.ok(ranking.evidenceKinds.includes('player_outcome'));
 state=reduceDevStream(state,event('player_outcome',4,{playerId:1,placement:6,playState:'LOST',eliminated:true,
  placementStatus:'leaderboard_with_terminal_playstate'},8),meta('a','1'));
 state=reduceDevStream(state,event('player_outcome',2,{playerId:1,finalPlacement:8,placementStatus:'final'},8),meta('a','1'));
 row=player(project([state]),1);
 assert.equal(row.placement,6); assert.equal(row.finalPlacement,7,'missing or older final evidence cannot erase the confirmed rank');
 assert.equal(state.players[1].fieldObservations.finalPlacement.eventId,confirmed.eventId);
 state=reduceDevStream(state,{...event('game_started',5,{gameUuid:'new-game',players:[{playerId:1}]},1),sessionId:'new-session'},meta('a','1'));
 assert.equal(player(project([state]),1,'new-game').finalPlacement,null);
 state=reduceDevStream(state,event('player_outcome',99,{playerId:1,finalPlacement:1,placementStatus:'final'},9),meta('a','1'));
 assert.equal(player(project([state]),1,'new-game').finalPlacement,null,'retired sessions cannot restore an earlier final rank');
});

test('final placement accepts the legacy final status, prefers the explicit final field and never promotes terminal leaderboard values',()=>{
 const make=data=>reduceDevStream(null,event('player_outcome',1,{playerId:1,gameUuid:'g-1',...data}),meta('a','1'));
 for(const finalPlacement of [null,undefined,0,-1,'7']) {
  const state=make({placement:3,finalPlacement,playState:'LOST',placementStatus:'leaderboard_with_terminal_playstate'});
  assert.equal(player(project([state]),1).finalPlacement,null);
  assert.equal(coverage(project([state]),'ranking').fieldCoverage.find(field=>field.id==='final').status,'unknown');
 }
 assert.equal(player(project([make({placement:8,placementStatus:'final'})]),1).finalPlacement,8);
 assert.equal(player(project([make({placement:3,finalPlacement:7,placementStatus:'final'})]),1).finalPlacement,7);
 const a=make({finalPlacement:7,placement:3,placementStatus:'final'});
 const b={...make({finalPlacement:8,placement:3,placementStatus:'final'}),captureId:'b',observerPlayerId:'2'};
 const row=player(project([a,b]),1);
 assert.equal(row.placement,3); assert.equal(row.finalPlacement,null);
 assert.ok(row.issues.includes('finalPlacement_conflict'));
 assert.deepEqual(row.observations.map(item=>item.finalPlacement),[7,8]);
});

test('stable final placement establishes explicit elimination coverage even when the log has no player playstate',()=>{
 const make=data=>project([reduceDevStream(null,event('player_outcome',1,{playerId:2,gameUuid:'g-1',...data},8),meta('a','1'))]);
 for(const eliminated of [true,false]) {
  const room=make({placement:3,finalPlacement:eliminated?7:1,eliminated,playState:null,placementStatus:'final'});
  const row=player(room,2);
  assert.equal(row.playState,null); assert.equal(row.eliminated,eliminated);
  assert.equal(row.finalPlacement,eliminated?7:1);
  const fields=coverage(room,'ranking').fieldCoverage;
  assert.equal(fields.find(field=>field.id==='eliminated').status,'observed');
  assert.equal(fields.find(field=>field.id==='final').status,'observed');
 }
 for(const data of [{eliminated:true,placement:7,placementStatus:'leaderboard_with_terminal_playstate'},
  {eliminated:false,finalPlacement:0},{eliminated:null,finalPlacement:7},{finalPlacement:7}]) {
  const row=coverage(make(data),'ranking');
  assert.equal(row.fieldCoverage.find(field=>field.id==='eliminated').status,'unknown');
 }
});

test('legacy field observations remain available after updating an old saved stream',()=>{
 const legacy={captureId:'legacy',observerPlayerId:'1',sessionId:'old',gameUuid:'g-1',gameRound:2,phase:'recruit',lastSequence:4,
  players:{1:{playerId:1,health:28,armor:0,tavernTier:2}},eventCount:4,eventBytes:400};
 const next=reduceDevStream(legacy,{...event('player_name_observed',5,{playerId:1,name:'旧数据#1000'},2),sessionId:'old'},meta('legacy','1'));
 const row=coverage(project([next]),'vitals'); assert.equal(row.status,'partial');
 assert.ok(row.observedFields.includes('生命')); assert.ok(row.observedFields.includes('护甲'));
 assert.ok(row.scopes.some(scope=>scope.sourceId==='unknown')); assert.equal(legacy.coverageSources,undefined);
});

test('real SelectionFrame candidates and economy change after fields establish only the observed facts',()=>{
 let state=reduceDevStream(null,event('selection_snapshot',1,{playerId:1,candidates:[{entityId:8,cardId:'CARD'}],selected:[]}),meta('a','1'));
 state=reduceDevStream(state,event('economy_changed',2,{playerId:1,tag:'RESOURCES',beforeValue:'9',value:'10',
  after:{resources:10,resourcesUsed:0,tempResources:0,availableCoins:null,coinCap:null}}),meta('a','1'));
 const room=project([state]);
 assert.equal(coverage(room,'gifts').fieldCoverage.find(row=>row.id==='offers').status,'observed');
 assert.equal(coverage(room,'gifts').fieldCoverage.find(row=>row.id==='selected').status,'unknown');
 assert.equal(coverage(room,'economy').fieldCoverage.find(row=>row.id==='spent').status,'observed');
 assert.equal(coverage(room,'economy').fieldCoverage.find(row=>row.id==='cap').status,'unknown');
});

test('wire offsets preserve arbitrary precision and provider versions do not masquerade as parser versions',()=>{
 const state=reduceDevStream(null,{...event('game_ended',1,{}),phase:'complete',offset:'9007199254740993'},
  {...meta('a','1'),providerVersion:'0.1.0'});
 const room=project([state]),fields=coverage(room,'provenance').fieldCoverage;
 assert.equal(fields.find(row=>row.id==='locator').status,'observed');
 assert.equal(fields.find(row=>row.id==='provider').status,'observed');
 assert.equal(fields.find(row=>row.id==='version').status,'unknown');
 assert.equal(coverage(room,'rounds').fieldCoverage.find(row=>row.id==='phase').status,'observed');
 const invalid=reduceDevStream(null,{...event('game_started',1,{}),offset:'-1'},meta('b','1'));
 assert.equal(coverage(project([invalid]),'provenance').fieldCoverage.find(row=>row.id==='locator').status,'unknown');
});

const economic = (overrides = {}) => ({ playerId:1, resources:10, resourcesUsed:4, tempResources:2,
 availableCoins:8, availableCoinsEvidence:'server_resource_balance:R+T-U', coinCap:12,
 coinCapEvidence:'PLAYER_TAG_3148', ...overrides });

test('latest per-player economy survives feed retention and preserves total balance and raw temporary coins at the original round',()=>{
 let state=reduceDevStream(null,event('game_started',1,{gameUuid:'g',localPlayerId:1,players:[{playerId:1}]}),meta('a','1'));
 state=reduceDevStream(state,event('economy_snapshot',2,economic(),3),meta('a','1'));
 state=reduceDevStream(state,event('round_changed',3,{round:4},4),meta('a','1'));
 const saved=structuredClone(state);
 saved.economySnapshots=[];
 let player=projectDevRoom({streams:[saved],events:[]}).matchPlayers[0];
 assert.equal(player.gameRound,4); assert.equal(player.economy.gameRound,3);
 assert.equal(player.economy.availableCoins,8); assert.equal(player.economy.tempResources,2);
 assert.equal(player.economy.reports[0].sourceId,'s'); assert.equal(player.observedPeakCoinCap,12);
 state=reduceDevStream(state,event('economy_changed',4,{playerId:1,after:economic({resources:0,resourcesUsed:0,tempResources:0,
  availableCoins:0,coinCap:null,coinCapEvidence:null,
  resourceCapRule:{tag:'MAXRESOURCES',value:99},stateQuality:'post_gap_partial'})},4),meta('a','1'));
 player=state.players[1];
 assert.equal(player.economy.availableCoins,0); assert.equal(player.economy.coinCap,null);
 assert.equal(player.economy.tempResources,0); assert.equal(player.economy.stateQuality,'post_gap_partial');
 assert.equal(player.observedPeakCoinCap,12); assert.equal(player.finalCoinCap,null);
});

test('economy rejects same-sequence replacements, keeps delayed cap evidence only as an observed peak, and isolates sessions',()=>{
 let state=reduceDevStream(null,event('economy_snapshot',10,economic(),3),meta('a','1'));
 state=reduceDevStream(state,{...event('economy_snapshot',10,economic({availableCoins:1,coinCap:99}),9),eventId:'same-sequence'},meta('a','1'));
 assert.equal(state.players[1].economy.availableCoins,8); assert.equal(state.players[1].observedPeakCoinCap,12);
 state=reduceDevStream(state,event('economy_snapshot',9,economic({availableCoins:3,coinCap:15}),2),meta('a','1'));
 assert.equal(state.players[1].economy.gameRound,3); assert.equal(state.players[1].economy.availableCoins,8);
 assert.equal(state.players[1].observedPeakCoinCap,15); assert.equal(state.players[1].observedPeakCoinCapEvidence.gameRound,2);
 state=reduceDevStream(state,{...event('economy_snapshot',9,economic({coinCap:88}),2),eventId:'older-same-sequence'},meta('a','1'));
 assert.equal(state.players[1].observedPeakCoinCap,15);
 state=reduceDevStream(state,{...event('game_started',11,{players:[{playerId:1}]},1),sessionId:'new-session'},meta('a','1'));
 assert.equal(state.players[1].economy,null); assert.equal(state.players[1].observedPeakCoinCap,null);
 state=reduceDevStream(state,event('economy_snapshot',99,economic({coinCap:99}),8),meta('a','1'));
 assert.equal(state.players[1].economy,null);
});

test('only a game_end economy event can establish final cap and cannot borrow an earlier cap',()=>{
 let state=reduceDevStream(null,event('economy_snapshot',1,economic({coinCap:20}),7),meta('a','1'));
 state=reduceDevStream(state,event('economy_snapshot',2,economic({trigger:'local_eliminated',coinCap:18}),7),meta('a','1'));
 state=reduceDevStream(state,event('game_ended',3,{},7),meta('a','1'));
 assert.equal(state.players[1].finalCoinCap,null);
 state=reduceDevStream(state,event('economy_snapshot',4,economic({trigger:'game_end',coinCap:null,coinCapEvidence:null}),7),meta('a','1'));
 assert.equal(state.players[1].finalCoinCap,null); assert.equal(state.players[1].finalCoinCapEvidence.eventId,'economy_snapshot-4');
 assert.equal(state.players[1].observedPeakCoinCap,20);
 state=reduceDevStream(state,event('economy_snapshot',5,economic({trigger:'game_end',coinCap:16}),7),meta('a','1'));
 assert.equal(state.players[1].finalCoinCap,16);
 const row=coverage(projectDevRoom({streams:[state],events:[]}), 'economy');
 for(const id of ['resources','spent','temporary','available','cap','observedPeak','final'])
  assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'observed',id);
 assert.equal(row.fieldCoverage.find(field=>field.id==='completePeak').status,'unknown'); assert.equal(row.status,'partial');
});

test('zero or unverified coin caps and MAXRESOURCES cannot create a confirmed cap, peak or final value',()=>{
 for(const [coinCap,coinCapEvidence] of [[0,'PLAYER_TAG_3148'],[99,null],[null,null]]) {
  const state=reduceDevStream(null,event('economy_snapshot',1,economic({coinCap,coinCapEvidence,trigger:'game_end',
   resourceCapRule:{tag:'MAXRESOURCES',value:99}}),3),meta('a','1'));
  const player=projectDevRoom({streams:[state],events:[]}).matchPlayers[0];
  assert.equal(player.economy.coinCap,null); assert.equal(player.observedPeakCoinCap,null); assert.equal(player.finalCoinCap,null);
  const row=coverage(projectDevRoom({streams:[state],events:[]}), 'economy');
  assert.equal(row.fieldCoverage.find(field=>field.id==='candidate').status,'observed');
  for(const id of ['cap','observedPeak','final']) assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'unknown');
 }
});

test('same-game economy conflicts remain unknown with both view locators and separate peak and final observations',()=>{
 function view(capture,observer,value) {
  let state=reduceDevStream(null,event('game_started',1,{gameUuid:'shared',players:[{playerId:1}]}),meta(capture,observer));
  return reduceDevStream(state,event('economy_snapshot',2,economic({availableCoins:value,coinCap:value+10,
   tempResources:value,trigger:'game_end'}),3),meta(capture,observer));
 }
 const player=projectDevRoom({streams:[view('a','1',2),view('b','2',4)],events:[]}).matchPlayers[0];
 for(const key of ['availableCoins','coinCap','tempResources']) assert.equal(player.economy[key],null,key);
 assert.deepEqual(player.economy.reports.map(row=>row.captureId),['a','b']);
 assert.equal(player.economy.fieldSources.availableCoins.length,2);
 assert.equal(player.observedPeakCoinCap,14); assert.equal(player.finalCoinCap,null);
 assert.ok(player.issues.includes('economy_availableCoins_conflict')); assert.ok(player.issues.includes('finalCoinCap_conflict'));
});

test('card race arrays and verified catalog builds have independent coverage from explicit log tags',()=>{
 const cards=[{entityId:1,cardId:'multi',metadata:{races:['BEAST','DRAGON'],race:'BEAST',raceSource:'catalog',
  tavernTier:3,tavernTierSource:'catalog',catalogVersionStatus:'game_build_unverified'}}];
 let state=reduceDevStream(null,event('recruitment_snapshot',1,{viewPlayerId:1,board:cards}),meta('a','1'));
 let row=coverage(projectDevRoom({streams:[state],events:[]}), 'snapshots');
 for(const id of ['metadata','races']) assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'observed');
 for(const id of ['race','tavernTier','metadataVersion']) assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'unknown');
 state=reduceDevStream(state,event('recruitment_snapshot',2,{viewPlayerId:1,board:[{...cards[0],metadata:{...cards[0].metadata,
  raceSource:'log_primary_tag_with_catalog_races',tavernTierSource:'log_tag',catalogVersionStatus:'build_match'}}]}),meta('a','1'));
 row=coverage(projectDevRoom({streams:[state],events:[]}), 'snapshots');
 for(const id of ['race','races','tavernTier','metadataVersion']) assert.equal(row.fieldCoverage.find(field=>field.id===id).status,'observed');
 state=reduceDevStream(state,event('game_build_observed',3,{build:244123,source:'Power.log build banner'}),meta('a','1'));
 assert.equal(state.gameBuild,244123); assert.equal(state.gameBuildEvidence.eventKind,'game_build_observed');
});

const recruitmentTotals = (overrides = {}) => ({ playerId: 1, round: 3,
 refreshesThisRound: 2, refreshesThisGame: 7, coinsSpentThisRound: 8, coinsSpentThisGame: 29,
 roundComplete: true, gameComplete: true, quality: 'observed_complete', evidence: ['confirmed_client_totals'], ...overrides });
const recruitmentEvent = (sequence, overrides = {}, envelope = {}) => ({
 ...event('recruitment_counters', sequence, recruitmentTotals(overrides), overrides.round ?? 3), phase: 'recruit', ...envelope });
const counterStart = (capture = 'a', overrides = {}) => reduceDevStream(null,
 event('game_started', 1, { gameUuid: 'g-1', localPlayerId: 1, players: [{ playerId: 1 }, { playerId: 2 }], ...overrides }), meta(capture, capture));

test('trusted reconnect client counters retain monotonic totals, account scope, gaps and original sessions',()=>{
 const ordinary=meta('a','a'), trusted={...ordinary,nativeGameSessionIds:['session','restored']};
 for (const prior of [false,true]) {
  let state=counterStart();
  if(prior) state=reduceDevStream(state,recruitmentEvent(2),ordinary);
  state=reduceDevStream(state,{...event('game_started',3,{},3),sessionId:'restored'},trusted);
  const resumed=(seq,values={})=>recruitmentEvent(seq,values,{sessionId:'restored'});
  state=reduceDevStream(state,resumed(4,{refreshesThisRound:3,refreshesThisGame:8}),trusted);
  assert.equal(state.players[1].refreshesThisRound,3);
  assert.equal(Object.values(state.recruitmentCounterReports[1]).sort((a,b)=>a.sequence-b.sequence).at(-1).sessionId,'restored');
  state=reduceDevStream(state,resumed(5,{refreshesThisRound:1,refreshesThisGame:7}),trusted);
  assert.equal(state.players[1].refreshesThisRound,3,'a restore cannot regress a counter');
  state=reduceDevStream(state,{...event('coverage_gap',6,{reason:'reconnect'},3),sessionId:'restored'},trusted);
  state=reduceDevStream(state,resumed(7,{refreshesThisRound:4,refreshesThisGame:9}),trusted);
  assert.equal(state.players[1].refreshesThisRound,4);
  assert.equal(state.players[1].recruitmentCounters.roundComplete,false);
  assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
  state=reduceDevStream(state,recruitmentEvent(8,{refreshesThisRound:5,refreshesThisGame:10},{sessionId:'foreign'}),trusted);
  assert.equal(state.players[1].refreshesThisRound,4);
 }
});

test('restored counter segments keep fresh round values while whole-game totals remain incomplete lower bounds',()=>{
 const ordinary=meta('a','a'), trusted={...ordinary,nativeGameSessionIds:['session','restored']};
 let state=reduceDevStream(counterStart(),recruitmentEvent(2,{round:12,refreshesThisRound:4,refreshesThisGame:9,
  coinsSpentThisRound:44,coinsSpentThisGame:68}),ordinary);
 state=reduceDevStream(state,{...event('game_started',3,{},13),sessionId:'restored'},trusted);
 state=reduceDevStream(state,{...event('coverage_gap',4,{reason:'restored_game_snapshot'},13),sessionId:'restored'},trusted);
 state=reduceDevStream(state,recruitmentEvent(5,{round:13,refreshesThisRound:2,refreshesThisGame:2,
  coinsSpentThisRound:34,coinsSpentThisGame:34,gameComplete:false,quality:'partial'},{sessionId:'restored'}),trusted);
 const view=player(project([state]),1).recruitmentCounters;
 assert.equal(view.coinsSpentThisRound,34); assert.equal(view.coinsSpentThisGame,68);
 assert.equal(view.refreshesThisRound,2); assert.equal(view.refreshesThisGame,9);
 assert.equal(view.gameComplete,false); assert.equal(view.roundComplete,false); assert.equal(view.quality,'partial');
 assert.deepEqual(new Set(view.reports.map(report=>report.sessionId)),new Set(['session','restored']));
 assert.ok(view.reports.every(report=>!report.gameComplete));
 state=reduceDevStream(state,recruitmentEvent(6,{round:13,refreshesThisRound:1,refreshesThisGame:1,
  coinsSpentThisRound:33,coinsSpentThisGame:33},{sessionId:'restored'}),trusted);
 assert.equal(state.players[1].coinsSpentThisRound,34,'the restored segment still rejects a decreasing total');
 // A reconnect in the same round must not overwrite the original segment.
 let sameRound=reduceDevStream(counterStart(),recruitmentEvent(2,{coinsSpentThisRound:40,coinsSpentThisGame:68}),ordinary);
 sameRound=reduceDevStream(sameRound,{...event('game_started',3,{},3),sessionId:'restored'},trusted);
 sameRound=reduceDevStream(sameRound,{...event('coverage_gap',4,{reason:'restored_game_snapshot'},3),sessionId:'restored'},trusted);
 sameRound=reduceDevStream(sameRound,recruitmentEvent(5,{coinsSpentThisRound:4,coinsSpentThisGame:4,
  refreshesThisRound:0,refreshesThisGame:0,roundComplete:false,gameComplete:false,quality:'partial'},{sessionId:'restored'}),trusted);
 assert.equal(Object.keys(sameRound.recruitmentCounterReports[1]).length,2);
 assert.equal(sameRound.players[1].coinsSpentThisRound,40,'overlapping segments are lower bounds and cannot be summed');
 assert.equal(sameRound.players[1].coinsSpentThisGame,68);
 assert.equal(sameRound.players[1].recruitmentCounters.gameComplete,false);
});

test('client cumulative recruitment conclusions survive retention and supersede both detailed refresh descriptions',()=>{
 let state=counterStart();
 state=reduceDevStream(state,event('shop_action',2,{playerId:1,action:'refresh_shop'},3),meta('a','a'));
 const next={...recruitmentEvent(10),offset:'900719925474099312345',parserVersion:'parser-counter-v1'};
 state=reduceDevStream(state,next,meta('a','a'));
 const before=state.counters[1].observedRefreshes;
 for(const [kind,sequence] of [['shop_action',11],['recruitment_trace',12]])
  state=reduceDevStream(state,event(kind,sequence,{playerId:1,action:'refresh_shop'},3),meta('a','a'));
 assert.equal(state.players[1].refreshesThisRound,2); assert.equal(state.players[1].refreshesThisGame,7);
 assert.equal(state.counters[1].observedRefreshes,before,'detailed actions cannot rebuild a client counter');
 assert.equal(state.players[1].coinsSpentThisRound,8); assert.equal(state.players[1].coinsSpentThisGame,29);
 const persisted=JSON.parse(JSON.stringify(state)); persisted.actions=[]; persisted.refreshes={};
 const current=player(project([persisted]),1).recruitmentCounters;
 assert.equal(current.refreshesThisRound,2); assert.equal(current.refreshesThisGame,7);
 assert.equal(current.roundComplete,true); assert.equal(current.gameComplete,true);
 const report=current.reports[0];
 assert.equal(report.eventId,next.eventId); assert.equal(report.sessionId,'session');
 assert.equal(report.offset,next.offset); assert.equal(report.parserVersion,'parser-counter-v1');
 assert.deepEqual(report.evidence,['confirmed_client_totals']);
});

test('recruitment totals reject retries, old deliveries, decreasing totals, and invalid or differently scoped values',()=>{
 let state=reduceDevStream(counterStart(),recruitmentEvent(10),meta('a','a'));
 const originalCount=state.eventCount;
 state=reduceDevStream(state,recruitmentEvent(10),meta('a','a'));
 assert.equal(state.eventCount,originalCount);
 const cases=[
  recruitmentEvent(10,{refreshesThisRound:3,refreshesThisGame:8},{eventId:'same-sequence'}),
  recruitmentEvent(9,{refreshesThisRound:1,refreshesThisGame:6},{eventId:'older'}),
  recruitmentEvent(11,{refreshesThisRound:1}),
  recruitmentEvent(12,{coinsSpentThisGame:28}),
  recruitmentEvent(13,{refreshesThisRound:-1}),
  recruitmentEvent(14,{coinsSpentThisGame:Number.MAX_SAFE_INTEGER+1}),
  recruitmentEvent(15,{round:4},{gameRound:3}),
  recruitmentEvent(16,{quality:'assumed'}),
  recruitmentEvent(17,{}, {sessionId:null}),
 ];
 for(const candidate of cases) state=reduceDevStream(state,candidate,meta('a','a'));
 assert.equal(state.players[1].refreshesThisRound,2); assert.equal(state.players[1].coinsSpentThisGame,29);
 assert.equal(state.recruitmentCounterReports[1][3].sequence,10); assert.equal(state.players[2].recruitmentCounters,null);
 assert.ok(state.issues.includes('recruitment_counter_rejected'));
 state=reduceDevStream(state,recruitmentEvent(18,{refreshesThisRound:3,refreshesThisGame:8,coinsSpentThisRound:9,coinsSpentThisGame:30}),meta('a','a'));
 assert.equal(state.players[1].refreshesThisRound,3); assert.equal(state.players[1].coinsSpentThisGame,30);
});

test('client round totals stay unknown until that round is observed and reset across sessions',()=>{
 let state=reduceDevStream(counterStart(),recruitmentEvent(10),meta('a','a'));
 state=reduceDevStream(state,{...event('round_changed',11,{round:4},4),phase:'recruit'},meta('a','a'));
 state=reduceDevStream(state,event('shop_action',12,{playerId:1,action:'refresh_shop'},4),meta('a','a'));
 assert.equal(state.players[1].refreshesThisRound,null); assert.equal(state.players[1].coinsSpentThisRound,null);
 assert.equal(state.players[1].refreshesThisGame,7); assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 state=reduceDevStream(state,recruitmentEvent(13,{round:4,refreshesThisRound:0,coinsSpentThisRound:0}),meta('a','a'));
 assert.equal(state.players[1].refreshesThisRound,0); assert.equal(state.players[1].recruitmentCounters.roundComplete,true);
 state=reduceDevStream(state,recruitmentEvent(14,{round:3,refreshesThisRound:3,refreshesThisGame:8}),meta('a','a'));
 assert.equal(state.gameRound,4); assert.equal(state.players[1].refreshesThisRound,0);
 state=reduceDevStream(state,{...event('game_started',20,{gameUuid:'new-game',localPlayerId:1,players:[{playerId:1}]},1),sessionId:'new-session'},meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters,null); assert.deepEqual(state.recruitmentCounterReports,{});
 state=reduceDevStream(state,recruitmentEvent(99),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters,null,'retired sessions cannot restore old totals');
});

test('known gaps preserve lower bounds while resolved client baseline uncertainty may gain completeness',()=>{
 let state=reduceDevStream(counterStart(),recruitmentEvent(10),meta('a','a'));
 state=reduceDevStream(state,event('coverage_gap',11,{reason:'rotation'},3),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,false);
 assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 state=reduceDevStream(state,recruitmentEvent(12),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,false,'a declared complete counter cannot erase a known gap');
 state=reduceDevStream(state,recruitmentEvent(13,{round:4,refreshesThisRound:0,coinsSpentThisRound:0,gameComplete:false,quality:'partial'}),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,true);
 assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 const partial=reduceDevStream(counterStart(),recruitmentEvent(10,{refreshesThisRound:0,refreshesThisGame:0,
  coinsSpentThisRound:0,coinsSpentThisGame:0,roundComplete:false,gameComplete:false,quality:'partial'}),meta('a','a'));
 assert.equal(partial.players[1].refreshesThisRound,0); assert.equal(partial.players[1].recruitmentCounters.roundComplete,false);
 const claimedComplete=reduceDevStream(partial,recruitmentEvent(11,{refreshesThisRound:0,refreshesThisGame:0,
  coinsSpentThisRound:0,coinsSpentThisGame:0}),meta('a','a'));
 assert.equal(claimedComplete.players[1].recruitmentCounters.roundComplete,true,'a finished entity definition can resolve a pending baseline');
});

test('spectating totals remain separate player lower bounds, including delayed perspective evidence',()=>{
 let state=reduceDevStream(counterStart(),recruitmentEvent(10),meta('a','a'));
 state=reduceDevStream(state,event('perspective_changed',11,{isSpectating:true,watchedPlayerId:2},3),meta('a','a'));
 state=reduceDevStream(state,recruitmentEvent(12,{playerId:2,refreshesThisGame:99}),meta('a','a'));
 state=reduceDevStream(state,recruitmentEvent(13),meta('a','a'));
 assert.equal(state.players[1].refreshesThisGame,7); assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 assert.equal(state.players[2].refreshesThisGame,99); assert.equal(state.players[2].recruitmentCounters.gameComplete,false);
 state=reduceDevStream(state,event('perspective_changed',14,{isSpectating:false,watchedPlayerId:1},3),meta('a','a'));
 state=reduceDevStream(state,recruitmentEvent(15),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,false);
 state=reduceDevStream(state,recruitmentEvent(16,{round:4,refreshesThisRound:0,coinsSpentThisRound:0}),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,true);
 let delayed=reduceDevStream(counterStart(),recruitmentEvent(12),meta('a','a'));
 delayed=reduceDevStream(delayed,event('perspective_changed',11,{isSpectating:true,watchedPlayerId:2},3),meta('a','a'));
 assert.equal(delayed.players[1].refreshesThisGame,7);
 assert.equal(delayed.players[1].recruitmentCounters.gameComplete,false,'late evidence invalidates completeness inside spectating');
});

test('same-game client counter views merge as observed maxima without adding legacy counts or changing balance',()=>{
 let a=reduceDevStream(counterStart('a'),recruitmentEvent(10,{roundComplete:false,gameComplete:false,quality:'partial'}),meta('a','a'));
 a=reduceDevStream(a,event('economy_snapshot',11,{playerId:1,availableCoins:4,tempResources:0},3),meta('a','a'));
 const b=reduceDevStream(counterStart('b'),recruitmentEvent(20,{refreshesThisRound:3,refreshesThisGame:8,coinsSpentThisRound:6,
  coinsSpentThisGame:25,roundComplete:false,gameComplete:false,quality:'partial'}),meta('b','b'));
 let legacy=counterStart('legacy');
 for(let i=2;i<12;i++) legacy=reduceDevStream(legacy,event('shop_action',i,{playerId:1,action:'refresh_shop'},3),meta('legacy','legacy'));
 const current=player(project([a,b,legacy]),1);
 assert.equal(current.refreshesThisRound,3); assert.equal(current.refreshesThisGame,8);
 assert.equal(current.coinsSpentThisRound,8); assert.equal(current.coinsSpentThisGame,29);
 assert.equal(current.economy.availableCoins,4,'spent totals never replace current balance');
 assert.equal(current.recruitmentCounters.roundComplete,false); assert.equal(current.recruitmentCounters.reports.length,2);
 assert.ok(current.recruitmentCounters.issues.includes('refreshesThisRound_sources_differ'));
 const duplicate=player(project([a,{...a,captureId:'other-device'}]),1);
 assert.equal(duplicate.refreshesThisGame,7); assert.equal(duplicate.coinsSpentThisGame,29);
 const legacyOnly=player(project([legacy]),1).recruitmentCounters;
 assert.equal(legacyOnly.mode,'legacy'); assert.equal(legacyOnly.roundComplete,false);
 assert.equal(legacyOnly.coinsSpentThisRound,null);
});

test('counter observer and player account scopes accept fresh totals without borrowing earlier complete observations',()=>{
 const account=lo=>({hi:'1',lo:String(lo)});
 const scope={observerAccountId:account(10),playerAccountId:account(1),perspective:{isSpectating:false,watchedPlayerId:1,source:'identity'}};
 let state=reduceDevStream(counterStart(),recruitmentEvent(10,scope),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.gameComplete,true);
 state=reduceDevStream(state,recruitmentEvent(11,{...scope,observerAccountId:account(20),refreshesThisRound:0,refreshesThisGame:0,
  coinsSpentThisRound:0,coinsSpentThisGame:0}),meta('a','a'));
 let counters=state.players[1].recruitmentCounters;
 assert.equal(counters.refreshesThisGame,0,'a new observer scope starts its own observed lower bound');
 assert.equal(counters.roundComplete,false); assert.equal(counters.gameComplete,false);
 assert.equal(counters.reports.length,1); assert.deepEqual(counters.reports[0].observerAccountId,account(20));
 assert.ok(counters.reports[0].coverageIssues.includes('counter_identity_scope_changed'));
 assert.equal(Object.keys(state.recruitmentCounterReports[1]).length,2,'old scope provenance remains independently retained');
 state=reduceDevStream(state,recruitmentEvent(12,{...scope,observerAccountId:account(20),round:4,refreshesThisRound:0,refreshesThisGame:0,
  coinsSpentThisRound:0,coinsSpentThisGame:0}),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,true);
 assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 state=reduceDevStream(state,recruitmentEvent(13,{...scope,observerAccountId:account(20),playerAccountId:account(2),round:4,
  refreshesThisRound:0,refreshesThisGame:0,coinsSpentThisRound:0,coinsSpentThisGame:0}),meta('a','a'));
 counters=state.players[1].recruitmentCounters;
 assert.deepEqual(counters.reports[0].playerAccountId,account(2)); assert.equal(counters.roundComplete,false);
 const peer=reduceDevStream(counterStart('b'),recruitmentEvent(15,scope),meta('b','b'));
 const conflicted=player(project([state,peer]),1).recruitmentCounters;
 assert.equal(conflicted.refreshesThisGame,null); assert.equal(conflicted.coinsSpentThisGame,null);
 assert.ok(conflicted.issues.includes('player_account_conflict'));
});

test('counter perspective metadata preserves only observed lower bounds and initial account binding can finish baseline confirmation',()=>{
 const playerAccountId={hi:'1',lo:'1'},observerAccountId={hi:'1',lo:'10'};
 let state=reduceDevStream(counterStart(),recruitmentEvent(10,{playerAccountId,roundComplete:false,gameComplete:false,quality:'partial'}),meta('a','a'));
 state=reduceDevStream(state,recruitmentEvent(11,{playerAccountId,observerAccountId,perspective:{isSpectating:false,watchedPlayerId:1,source:'identity'}}),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.gameComplete,true,'first identity binding enriches an existing scope');
 state=reduceDevStream(state,recruitmentEvent(12,{playerAccountId,observerAccountId,perspective:{isSpectating:true,watchedPlayerId:2,source:'spectator'}}),meta('a','a'));
 assert.equal(state.players[1].refreshesThisGame,7); assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
 state=reduceDevStream(state,recruitmentEvent(13,{playerAccountId,observerAccountId,perspective:{isSpectating:false,watchedPlayerId:1,source:'identity'}}),meta('a','a'));
 assert.equal(state.players[1].recruitmentCounters.roundComplete,false,'a later complete declaration cannot erase observed spectating');
 state=reduceDevStream(counterStart(),recruitmentEvent(10,{playerAccountId,observerAccountId}),meta('a','a'));
 state=reduceDevStream(state,recruitmentEvent(14,{playerAccountId,observerAccountId:null,refreshesThisRound:0,
  refreshesThisGame:0,coinsSpentThisRound:0,coinsSpentThisGame:0}),meta('a','a'));
 assert.equal(state.players[1].refreshesThisGame,0,'returning to an unbound observer is a separate scope');
 assert.equal(state.players[1].recruitmentCounters.gameComplete,false);
});
