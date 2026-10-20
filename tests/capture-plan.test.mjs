import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_EVENT_KINDS, DETAIL_EVENT_KINDS, capturePlanForRoom, normalizeDetailEventKinds } from '../lib/capture-plan.mjs';

test('formal rooms receive baseline semantic events while live tests receive subscribed detail', () => {
 const formal=capturePlanForRoom({current:{skills:[]}}); const live=capturePlanForRoom({liveTest:{},current:{skills:[]}});
 assert.equal(formal.mode,'formal'); assert.deepEqual(formal.eventKinds,BASE_EVENT_KINDS);
 assert.equal(live.mode,'test'); assert.deepEqual(live.eventKinds,[...BASE_EVENT_KINDS,...DETAIL_EVENT_KINDS]);
 assert.match(live.revision,/^[a-f0-9]{20}$/);
});

test('rabbit detail subscription uses the effective round published by the server', () => {
 const room={current:{skills:[{id:'rabbit-1',roleId:9,status:'approved',payload:{gameRound:2,effectiveRound:3}},{id:'pending',roleId:9,status:'pending',payload:{effectiveRound:5}}]}};
 const plan=capturePlanForRoom(room);
 assert.equal(plan.subscriptions.length,2); assert.deepEqual(plan.subscriptions.map(x=>x.gameRound),[3,5]);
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
