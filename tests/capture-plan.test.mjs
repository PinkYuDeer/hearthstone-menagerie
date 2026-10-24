import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_EVENT_KINDS, FORMAL_BASE_EVENT_KINDS, DETAIL_EVENT_KINDS, SELECTION_PREVIEW_CATEGORIES, capturePlanForRoom, normalizeDetailEventKinds } from '../lib/capture-plan.mjs';

test('all formal players request only hero, trinket and gift choices without general discover or hand collection', () => {
 const room = {phase:'pregame',current:{skills:[]}};
 const plan = capturePlanForRoom(room);
 assert.deepEqual(plan.selectionCategories, ['hero_selection','trinket','dark_gift_discover']);
 assert.deepEqual(plan.eventKinds, BASE_EVENT_KINDS);
 assert.ok(!plan.selectionCategories.includes('discover'));
 assert.deepEqual(capturePlanForRoom({...room,phase:'playing'}).selectionCategories,SELECTION_PREVIEW_CATEGORIES);
 assert.deepEqual(capturePlanForRoom({...room,phase:'finished'}).selectionCategories,[]);
 assert.equal(capturePlanForRoom({...room,liveTest:{detailEventKinds:[]}}).selectionCategories,undefined);
 assert.deepEqual(capturePlanForRoom({...room,settings:{godWorkflowVersion:2},current:{skills:[
   {actorType:'god',roleId:7,status:'approved',payload:{copiedRoleId:22}}
 ]}}).selectionCategories,plan.selectionCategories);
});

test('formal rooms receive baseline semantic events while live tests receive subscribed detail', () => {
 const formal=capturePlanForRoom({current:{skills:[]}}); const live=capturePlanForRoom({liveTest:{},current:{skills:[]}});
 assert.equal(formal.mode,'formal'); assert.deepEqual(formal.eventKinds,BASE_EVENT_KINDS);
 assert.equal(live.mode,'test'); assert.deepEqual(live.eventKinds,[...BASE_EVENT_KINDS,...DETAIL_EVENT_KINDS]);
 assert.match(live.revision,/^[a-f0-9]{20}$/);
});

test('rabbit detail subscription uses the effective round published by the server', () => {
 const room={current:{skills:[{id:'rabbit-1',roleId:9,status:'approved',payload:{gameRound:2,effectiveRound:3}},{id:'pending',roleId:9,status:'pending',payload:{effectiveRound:5}}]}};
 const plan=capturePlanForRoom(room);
 assert.deepEqual(plan.subscriptions.filter(s=>s.eventKinds.includes('tavern_upgraded')).map(x=>x.gameRound),[3,5]);
 assert.deepEqual(plan.subscriptions.filter(s=>s.eventKinds.includes('tavern_upgrade_affordability')).map(x=>x.gameRound),[3,5]);
});

test('formal room basics exclude development counters while keeping combat and identity evidence', () => {
 const formal = capturePlanForRoom({current:{skills:[]}});
 assert.equal(formal.playerFields, 'room-basics-v1');
 assert.deepEqual(formal.baseEventKinds, FORMAL_BASE_EVENT_KINDS);
 assert.ok(formal.baseEventKinds.includes('player_activity'));
 for (const kind of ['recruitment_counters']) assert.ok(!formal.baseEventKinds.includes(kind));
 for (const kind of ['combat_result','player_snapshot','player_changed','player_outcome','identity_observed','public_combat_history'])
   assert.ok(formal.baseEventKinds.includes(kind));
 const debug = capturePlanForRoom({liveTest:{},current:{skills:[]}});
 assert.equal(debug.playerFields, undefined); assert.equal(debug.baseEventKinds, undefined);
});

test('detail selection retains referee baseline and produces a stable changed revision', () => {
 const all = capturePlanForRoom({liveTest:{},current:{skills:[]}});
 const selected = normalizeDetailEventKinds(['shop_snapshot','recruitment_snapshot','shop_snapshot']);
 const room = {liveTest:{detailEventKinds:selected},current:{skills:[]}};
 const plan = capturePlanForRoom(room);
 assert.deepEqual(plan.eventKinds,[...BASE_EVENT_KINDS,'shop_snapshot','recruitment_snapshot']);
 assert.notEqual(plan.revision,all.revision);
 room.liveTest.detailEventKinds = normalizeDetailEventKinds(['recruitment_snapshot','shop_snapshot']);
 assert.equal(capturePlanForRoom(room).revision,plan.revision);
 room.liveTest.detailEventKinds = [];
 assert.deepEqual(capturePlanForRoom(room).eventKinds,BASE_EVENT_KINDS);
 assert.deepEqual(capturePlanForRoom({...room,liveTest:undefined}).eventKinds,BASE_EVENT_KINDS);
});

test('invalid or raw log types cannot enter detail subscription', () => {
 for (const input of [null,{},'board_snapshot',['raw_log'],['player_changed'],[null],Array(100).fill('shop_snapshot')])
  assert.throws(()=>normalizeDetailEventKinds(input), {status:400});
});

test('audited game facts use baseline outcomes and explicitly selected economy and battle details', () => {
 const baseline = capturePlanForRoom({current:{skills:[]}});
 assert.ok(baseline.eventKinds.includes('combat_start_protection'));
 assert.ok(baseline.eventKinds.includes('player_outcome'));
 const details = ['economy_snapshot','economy_changed','combat_trace','selection_snapshot','selection_picked'];
 for (const kind of details) assert.equal(baseline.eventKinds.includes(kind),false);
 const selected = capturePlanForRoom({liveTest:{detailEventKinds:normalizeDetailEventKinds(details)},current:{skills:[]}});
 for (const kind of details) assert.ok(selected.eventKinds.includes(kind));
 assert.deepEqual(capturePlanForRoom({liveTest:{detailEventKinds:[]},current:{skills:[]}}).eventKinds,BASE_EVENT_KINDS);
});

test('formal room union enables only declared peacock battle starts and never general board, hand or shop detail', () => {
 const room = {current:{picks:{one:22},skills:[{id:'private-request-id',playerId:'one',roleId:22,status:'approved',payload:{gameRounds:[9,4,7],tribes:['龙']}}]}};
 const plan = capturePlanForRoom(room);
 assert.deepEqual(plan.eventKinds,BASE_EVENT_KINDS);
 assert.deepEqual(plan.subscriptions.map(s=>s.gameRound).sort((a,b)=>a-b),[4,7,9]);
 for (const subscription of plan.subscriptions) {
  assert.deepEqual(subscription.eventKinds,['board_snapshot']); assert.equal(subscription.phase,'combat');
  assert.deepEqual(subscription.triggers,['combat_setup_complete']);
  assert.equal(subscription.playerIds,undefined); assert.equal(subscription.requestId,undefined);
 }
 assert.doesNotMatch(JSON.stringify(plan),/private-request-id|tribes|shop_snapshot|recruitment_snapshot|combat_trace/);
 room.current.skills[0].status='rejected';
 assert.deepEqual(capturePlanForRoom(room).subscriptions,[]);
});

test('rooster and entry pangolin request immutable battle starts while dog protections remain baseline', () => {
 const rooster = capturePlanForRoom({current:{picks:{one:24},skills:[]}});
 assert.deepEqual(rooster.subscriptions,[{eventKinds:['board_snapshot'],fromGameRound:1,throughGameRound:100,
  phase:'combat',triggers:['combat_setup_complete']}]);
 const pangolin = capturePlanForRoom({current:{picks:{one:{roleId:15}},skills:[]}});
 assert.equal(pangolin.subscriptions[0].throughGameRound,2);
 const dog = capturePlanForRoom({current:{picks:{one:27},skills:[]}});
 assert.deepEqual(dog.subscriptions,[]); assert.ok(dog.eventKinds.includes('combat_start_protection'));
 assert.deepEqual(capturePlanForRoom({phase:'finished',current:{picks:{one:24},skills:[]}}).subscriptions,[]);
});

test('fox and goshawk add exact effect windows without enabling all selection or recruitment detail', () => {
 const plan = capturePlanForRoom({current:{skills:[
  {id:'fox',playerId:'one',roleId:10,status:'pending',payload:{effectiveRound:6}},
  {id:'goshawk',playerId:'two',roleId:16,status:'approved',payload:{}},
 ]}});
 const board=plan.subscriptions.find(s=>s.eventKinds.includes('board_snapshot'));
 assert.equal(board.gameRound,6); assert.deepEqual(board.triggers,['combat_setup_complete']);
 const gift=plan.subscriptions.find(s=>s.eventKinds.includes('selection_picked'));
 assert.deepEqual(gift.eventKinds,['selection_snapshot','selection_picked','dark_gift_opportunity']);
 assert.equal(gift.phase,'recruit'); assert.deepEqual(gift.selectionOrigins,['active_dark_gift']);
 assert.deepEqual(plan.eventKinds,BASE_EVENT_KINDS);
});

test('approved copies use the copied animal, awaiting or ineffective god skills do not over-collect', () => {
 const copy={id:'copy',playerId:'one',roleId:7,status:'approved',kind:'copy',payload:{copiedRoleId:22}};
 const use={id:'use',playerId:'one',roleId:7,status:'pending',kind:'use',payload:{copiedRoleId:22,gameRounds:[3,5,7]}};
 const room={roundNumber:1,current:{skills:[copy,use],picks:{one:7},god:{}}};
 assert.equal(capturePlanForRoom(room).subscriptions.length,3);
 room.current.skills[0].status='rejected'; assert.deepEqual(capturePlanForRoom(room).subscriptions,[]);
 const god={id:'god-secret',actorType:'god',ownerId:'judge',roleId:22,status:'approved',payload:{gameRounds:[3,9,12]}};
 room.current.skills=[god];
 assert.deepEqual(capturePlanForRoom(room).subscriptions,[]);
 room.current.god={boundPlayerId:'two',effectStartRound:9};
 assert.deepEqual(capturePlanForRoom(room).subscriptions.map(s=>s.gameRound).sort((a,b)=>a-b),[9,12]);
 god.payload.gameRounds=[3,4,5]; assert.deepEqual(capturePlanForRoom(room).subscriptions,[]);
});

test('formal equivalent request order keeps a stable plan revision and deduplicates union subscriptions', () => {
 const skills=[{id:'a',roleId:24,playerId:'one',status:'approved'},
  {id:'b',roleId:22,playerId:'two',status:'pending',payload:{gameRounds:[4,8,10]}},
  {id:'c',roleId:24,playerId:'three',status:'approved'}];
 const plan=capturePlanForRoom({current:{skills}});
 assert.equal(plan.subscriptions.length,4);
 assert.equal(capturePlanForRoom({current:{skills:[...skills].reverse()}}).revision,plan.revision);
});

test('v2 formal rooms use fixed public detail padding independent of every hidden god animal and binding', () => {
 const room={phase:'playing',roundNumber:1,settings:{godWorkflowVersion:2},
  current:{picks:{one:5},god:{},skills:[]}};
 const baseline=capturePlanForRoom(room);
 assert.deepEqual(baseline.eventKinds,BASE_EVENT_KINDS);
 assert.deepEqual(baseline.subscriptions,[
  {eventKinds:['tavern_upgrade_affordability'],fromGameRound:1,throughGameRound:100,phase:'recruit',triggers:['round_start','trinket_selection_completed']},
  {eventKinds:['board_snapshot'],fromGameRound:1,throughGameRound:100,phase:'combat',triggers:['combat_setup_complete']},
  {eventKinds:['selection_snapshot','selection_picked','dark_gift_opportunity'],fromGameRound:1,throughGameRound:100,
   phase:'recruit',selectionOrigins:['active_dark_gift']},
 ]);
 for (let roleId=1;roleId<=28;roleId++) for (const bound of [false,true]) {
  room.current.god={borrowedRoleId:roleId,...(bound?{boundPlayerId:'secret-host',effectStartRound:9}:{})};
  room.current.skills=[{id:`secret-god-${roleId}`,actorType:'god',ownerId:'judge',playerId:bound?'secret-host':null,
   roleId,effectiveRoleId:roleId,status:bound?'approved':'pending',payload:{gameRounds:[3,9,12],effectiveRound:7,copiedRoleId:22}}];
  assert.deepEqual(capturePlanForRoom(room),baseline,`role ${roleId}, bound ${bound}`);
 }
 room.current.god={}; room.current.skills=[]; room.phase='pregame';
 assert.deepEqual(capturePlanForRoom(room),baseline);
 room.current.picks={one:24,two:15};
 room.current.skills=[{id:'public-peacock',playerId:'three',roleId:22,status:'approved',payload:{gameRounds:[4,6,8]}}];
 assert.deepEqual(capturePlanForRoom(room),baseline,'the padding already covers ordinary animal detail needs');
 assert.doesNotMatch(JSON.stringify(baseline),/secret|borrowedRole|requestId|shop_snapshot|recruitment_snapshot|recruitment_trace|combat_trace|economy_/);
 room.phase='finished'; assert.deepEqual(capturePlanForRoom(room).subscriptions,[]);
});

test('v2 privacy padding does not enable test details or change public player rabbit timing subscriptions', () => {
 const skills=[{id:'public-rabbit',actorType:'player',roleId:9,status:'approved',payload:{effectiveRound:3}},
  {id:'secret-god-rabbit',actorType:'god',roleId:9,status:'approved',payload:{effectiveRound:5}}];
 const room={settings:{godWorkflowVersion:2},current:{skills}};
 const plan=capturePlanForRoom(room);
 assert.deepEqual(plan.subscriptions.filter(s=>s.requestId),[
  {requestId:'public-rabbit',eventKinds:['tavern_upgraded'],gameRound:3},
 ]);
 const testPlan=capturePlanForRoom({...room,liveTest:{detailEventKinds:[]}});
 assert.deepEqual(testPlan.eventKinds,BASE_EVENT_KINDS);
 assert.deepEqual(testPlan.subscriptions.map(s=>s.requestId),['public-rabbit','secret-god-rabbit']);
});
