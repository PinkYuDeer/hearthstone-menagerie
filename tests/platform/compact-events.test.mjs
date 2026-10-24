import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPlatformApp } from '../../services/platform/app.ts';
import { COMPACT_EVENT_FIELDS, COMPACT_EVENT_KINDS, decodeCompactEvents } from '../../services/platform/compact-events.ts';
import { DEFAULT_LIMITS, fail, validateObservationBatch } from '../../services/platform/contracts.ts';
import { GAME_EVENT_KINDS } from '../../lib/capture-plan.mjs';

const secret = 'compact-event-fixture-secret-at-least-32-bytes', observedAt = '2026-10-16T08:00:00Z';
const fieldId = name => String(COMPACT_EVENT_FIELDS.indexOf(name) + 1);
const pack = value => Array.isArray(value) ? value.map(pack) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [COMPACT_EVENT_FIELDS.includes(key) ? fieldId(key) : '_' + key, pack(item)])) : value;
const event = (sequence = 1, extra = {}) => ({ eventId: 'compact-event-' + sequence, sequence, kind: 'recruitment_trace',
  sessionId: 'game-session', sourceId: 'source-session', phase: 'recruit', gameRound: 2, observedAt, logTime: null,
  offset: String(9007199254740992n + BigInt(sequence)), historical: false, data: { playerId: 8, action: 'reroll' }, ...extra });
const observation = (e, controlSeq = String(e.sequence)) => ({ observationId: 'event_' + e.eventId, controlSeq, schemaVersion: 1,
  providerVersion: 'compact-test/1', observedAt: e.observedAt, relatedSourceWatermarks: [], kind: 'game_event', payload: { schemaVersion: 1, event: e } });
function wire(events, controlSeqs = []) {
  const contexts = [], e = events.map((value, index) => {
    const context = [value.sessionId, value.sourceId, value.phase];
    let contextIndex = contexts.findIndex(saved => JSON.stringify(saved) === JSON.stringify(context));
    if (contextIndex < 0) { contextIndex = contexts.length; contexts.push(context); }
    return [value.eventId, controlSeqs[index] ?? String(value.sequence), value.sequence, value.observedAt, value.offset,
      value.gameRound, contextIndex, COMPACT_EVENT_KINDS.indexOf(value.kind) + 1, pack(value.data), value.logTime];
  });
  return { v: 1, p: 'compact-test/1', c: contexts, e };
}
const decoded = body => validateObservationBatch(decodeCompactEvents(body));

test('settled elimination proof preserves extension fields and independent death round through compact transport', () => {
  const settlement = { id: 'game-12-settlement', observationRound: 12, players: [
    { playerId: 4, rank: 7, previousRank: 6, eliminationRound: 11 }, { playerId: 6, rank: 6, previousRank: 7, eliminationRound: 11 }] };
  const value = event(1, { kind: 'player_outcome', gameRound: 12, phase: 'recruit', data: { playerId: 4,
    placement: 7, finalPlacement: 7, eliminated: true, placementStatus: 'final', settlement,
    evidence: ['complete_eight_player_settled_eliminations', 'stable_outcome_boundary:recruit_settlement'] } });
  assert.deepEqual(decoded(wire([value])), [observation(value)]);
  const death = event(2, { kind: 'player_outcome', gameRound: 12, phase: 'combat', data: { playerId: 8,
    placement: 3, finalPlacement: null, eliminated: true, placementStatus: 'observed_leaderboard', evidence: ['persistent_hero_lethal_transition'] } });
  assert.deepEqual(decoded(wire([death])), [observation(death)]);
});

test('public solo combat history appends IDs and preserves double-sided deaths and exact damage', () => {
  assert.equal(COMPACT_EVENT_KINDS.indexOf('public_combat_history') + 1, 38);
  for (const [field, id] of [['dbId', 208], ['damageTaken', 209], ['dead', 210], ['diedThisRound', 211]])
    assert.equal(COMPACT_EVENT_FIELDS.indexOf(field) + 1, id);
  const value = event(1, { kind: 'public_combat_history', gameRound: 12, data: {
    round: 12, mode: 'solo', evidence: 'game_round_history', gameUuid: 'game-a', players: [
      { playerId: 3, opponentPlayerId: 4, damageTaken: 0, dead: false, diedThisRound: false },
      { playerId: 4, opponentPlayerId: 3, damageTaken: 16, dead: true, diedThisRound: true },
    ],
  } });
  const packed = wire([value]);
  assert.deepEqual(decoded(packed), [observation(value)]);
  assert.doesNotMatch(JSON.stringify(packed), /public_combat_history|damageTaken|diedThisRound/);
});

test('multi-power fields append stable IDs and round trip nested lists and explicit empty removals', () => {
  const previous = COMPACT_EVENT_FIELDS.indexOf('heroPowerCardId');
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('heroPowers'), previous + 1);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('dbId'), previous + 2);
  for (const powers of [[{ dbId: 63320, cardId: null }, { dbId: 117410, cardId: null }], [], null]) {
    const value = event(1, { kind: 'player_changed', data: { playerId: 3,
      after: { heroEntityId: 228, heroPowerDbId: 63320, heroPowers: powers } } });
    assert.deepEqual(decoded(wire([value]))[0], observation(value));
    assert.equal(JSON.stringify(wire([value])).includes('heroPowers'), false);
  }
});

test('compact event IDs and recursive field packing round trip every event kind, null, extensions and precise offsets', () => {
  assert.deepEqual([...COMPACT_EVENT_KINDS].sort(), [...GAME_EVENT_KINDS].sort());
  const data = JSON.parse('{"playerId":8,"players":[{"name":null,"golden":false,"tags":[1,"text",null]}],"extension":{"9":true,"_custom":null,"__proto__":{"playerId":4}},"empty":{}}');
  const events = COMPACT_EVENT_KINDS.map((kind, index) => event(index + 1, { kind, data, sessionId: index % 2 ? null : 'game-session', logTime: index % 2 ? '08:00:01.125' : null }));
  const encoded = wire(events), restored = decoded(encoded);
  assert.equal(encoded.c.length, 2);
  assert.deepEqual(restored, events.map(value => observation(value)));
  assert.equal(restored[0].payload.event.offset, '9007199254740993');
  assert.equal(Object.hasOwn(restored[0].payload.event.data.extension, '__proto__'), true);
  assert.equal({}.playerId, undefined);
  const omittedLogTime = wire([event()]); omittedLogTime.e[0].pop();
  assert.equal(decoded(omittedLogTime)[0].payload.event.logTime, null);
});

test('audited observable deltas and unknown fields round trip without changing existing wire IDs', () => {
  assert.equal(COMPACT_EVENT_KINDS.indexOf('selection_chosen') + 1, 30);
  const details = [
    ['economy_snapshot', {playerId:1,resources:8,resourcesUsed:2,tempResources:1,availableCoins:null,coinCap:null,resourceCapRule:null,evidence:'observed_resources'}],
    ['economy_changed', {playerId:1,tag:'RESOURCES',beforeValue:7,value:8,after:{resources:8,coinCap:null}}],
    ['combat_start_protection', {players:[{playerId:1,health:10,armor:2,damageCap:15,damageCapEnabled:null,iceBlock:null,iceBlockEntityIds:[]}]}],
    ['player_outcome', {playerId:1,playState:'LOST',eliminated:true,placement:8,placementStatus:'leaderboard_with_terminal_playstate'}],
    ['combat_trace', {action:'attack',actorEntityId:10,targetEntityId:11,changes:[],changeCount:0,changesTruncated:false,
      steps:[{order:1,kind:'death',entityId:11,healthBefore:4,healthAfter:0,toZone:'GRAVEYARD'}],stepCount:1,stepsTruncated:false}],
    ['recruitment_trace', {action:'board_position_change',playerId:1,
      changes:[{entityId:10,field:'position',previousValue:1,value:2}],changeCount:1,changesTruncated:false,steps:[],stepCount:0,stepsTruncated:false}],
    ['selection_picked', {choiceId:1,category:'discover',countMin:1,countMax:1,
      selected:[{entityId:10,metadata:{race:20,tavernTier:2,cost:3,buyCost:3,sellValue:1,evidence:'observed_entity_tags'}}]}],
  ].map(([kind,data],index) => event(index + 1,{kind,data}));
  assert.deepEqual(decoded(wire(details)),details.map(value => observation(value)));
  for (const name of ['changes','steps','metadata','iceBlock','resources','placementStatus']) assert.ok(COMPACT_EVENT_FIELDS.includes(name));
});

test('observed keyword hex bitmaps round trip for every card snapshot without keyword strings', () => {
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('tags') + 1, 18);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('keywordFlags') + 1, 192);
  const card = { entityId: 10, cardId: 'MINION_TEST', tags: {}, keywordFlags: '1f' };
  const values = [
    ['board_snapshot', { friendlyBoard: [card], opponentBoard: [{ ...card, keywordFlags: '7ff' }] }],
    ['shop_snapshot', { offers: [card] }],
    ['recruitment_snapshot', { board: [card], hand: [card], shop: [card] }],
    ['selection_snapshot', { source: card, candidates: [card], selected: [] }],
    ['selection_picked', { source: card, candidates: [card], selected: [card] }],
    ['board_snapshot', { friendlyBoard: [{ ...card, keywordFlags: null }], opponentBoard: [] }],
  ].map(([kind, data], index) => event(index + 1, { kind, data }));
  const packed = wire(values);
  assert.deepEqual(decoded(packed), values.map(value => observation(value)));
  assert.ok(JSON.stringify(packed).includes('"1f"'));
  assert.equal(JSON.stringify(packed).includes('keywordFlags'), false);
  assert.equal(JSON.stringify(packed).includes('DIVINE_SHIELD'), false);
  assert.equal(decoded(packed).at(-1).payload.event.data.friendlyBoard[0].keywordFlags, null);
});

test('rarity stays local without adding fields or moving existing compact IDs', () => {
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('keywordFlags') + 1, 192);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('playerAccountId') + 1, 200);
  assert.equal(COMPACT_EVENT_FIELDS.includes('rarity'), false);
  assert.equal(COMPACT_EVENT_FIELDS.includes('raritySource'), false);
});

test('player loadout IDs preserve skill changes and ordered empty/unknown trinket slots without verbose metadata', () => {
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('darkGifts') + 1, 202);
  for (const [field, code] of [['heroPowerDbId', 203], ['lesserTrinketDbId', 204], ['greaterTrinketDbId', 205], ['heroPowerCardId', 206]]) {
    assert.equal(COMPACT_EVENT_FIELDS.indexOf(field) + 1, code);
  }
  const player = { playerId: 1, heroCardId: 'TB_BaconShop_HERO_01', heroPowerDbId: 60218,
    lesserTrinketDbId: 0, greaterTrinketDbId: 0, heroPowerCardId: null };
  const changed = { ...player, heroPowerDbId: 120363, lesserTrinketDbId: 130838, greaterTrinketDbId: 113103 };
  const unknown = { ...changed, heroPowerDbId: null, heroPowerCardId: 'UNKNOWN_FUTURE_POWER', lesserTrinketDbId: null, greaterTrinketDbId: null };
  const values = [event(1, { kind: 'player_snapshot', data: { boundary: 'initial', players: [player] } }),
    event(2, { kind: 'player_changed', data: { playerId: 1, before: player, after: changed } }),
    event(3, { kind: 'player_changed', data: { playerId: 1, before: changed, after: unknown } }),
    ...[false, null, true, false].map((iceBlock, index) => event(index + 4, { kind: 'combat_start_protection', data: { players: [{ playerId: 1, iceBlock }] } }))];
  const packed = wire(values);
  assert.deepEqual(decoded(packed), values.map(value => observation(value)));
  assert.equal(JSON.stringify(packed).includes('heroPowerDbId'), false);
  assert.equal(JSON.stringify(packed).includes('BACON_FIRST_TRINKET_DATABASE_ID'), false);
  assert.equal(JSON.stringify(packed).includes('安全徽章'), false);
  assert.equal(decoded(packed)[2].payload.event.data.after.lesserTrinketDbId, null);
});

test('multiple current gift IDs and presence round trip without names, descriptions or shifted fields', () => {
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('keywordFlags') + 1, 192);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('finalPlacement') + 1, 201);
  assert.equal(COMPACT_EVENT_FIELDS.indexOf('darkGifts') + 1, 202);
  const ids = ['BG36_MidGameEffect_000t13', 'BG36_MidGameEffect_000t74', 'BG36_MidGameEffect_000t13'];
  const card = { entityId: 10, cardId: 'MINION_TEST', tags: {}, keywordFlags: '4000', darkGifts: ids };
  const values = [
    ['board_snapshot', { friendlyBoard: [card], opponentBoard: [{ ...card, darkGifts: undefined }] }],
    ['shop_snapshot', { offers: [card] }],
    ['recruitment_snapshot', { board: [card], hand: [card], shop: [card] }],
    ['selection_snapshot', { source: card, candidates: [card], selected: [] }],
    ['selection_picked', { source: card, candidates: [card], selected: [card] }],
    ['board_snapshot', { friendlyBoard: [{ entityId: 10, cardId: 'MINION_TEST', tags: {} }], opponentBoard: [] }],
  ].map(([kind, data], index) => event(index + 1, { kind, data: JSON.parse(JSON.stringify(data)) }));
  const packed = wire(values);
  assert.deepEqual(decoded(packed), values.map(value => observation(value)));
  assert.deepEqual(decoded(packed)[0].payload.event.data.friendlyBoard[0].darkGifts, ids);
  assert.equal(JSON.stringify(packed).includes('darkGifts'), false);
  assert.equal(JSON.stringify(packed).includes('HAS_DARK_GIFT'), false);
});

test('versioned card definitions and temporary coins use compact dictionary fields without moving old IDs', () => {
  assert.equal(COMPACT_EVENT_KINDS.indexOf('selection_chosen') + 1, 30);
  const economy = { playerId: 5, resources: 10, resourcesUsed: 0, tempResources: 5,
    availableCoins: 15, coinCap: 10, resourceCapRule: 99,
    coinCapEvidence: 'battlegrounds_gold_cap:3148',
    availableCoinsEvidence: 'server_resource_balance:R+T-U;excludes_client_queued_spend',
    stateQuality: 'observed_tag_state' };
  const metadata = { race: 'MECHANICAL', races: ['MECHANICAL', 'DEMON'], tavernTier: 4,
    raceSource: 'catalog', tavernTierSource: 'catalog', catalogBuild: '254477',
    catalogSourceSha256: '7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838',
    gameBuild: '254477', catalogVersionStatus: 'build_match' };
  const values = [event(1, { kind: 'game_build_observed', data: { build: '254477', source: 'power_debug_print_game' } }),
    event(2, { kind: 'economy_snapshot', data: economy }),
    event(3, { kind: 'recruitment_snapshot', data: { board: [{ entityId: 10, metadata }] } })];
  const packed = wire(values);
  assert.deepEqual(decoded(packed), values.map(value => observation(value)));
  const keys = value => value && typeof value === 'object'
    ? (Array.isArray(value) ? value.flatMap(keys) : Object.entries(value).flatMap(([key, child]) => [key, ...keys(child)])) : [];
  assert.ok(keys(packed.e.map(row => row[8])).every(key => /^[1-9]\d*$/.test(key)),
    'Known economy and metadata keys must use integer field IDs without verbose extension names');
});

test('client recruitment totals round trip as compact absolute conclusions without changing prior IDs', () => {
  assert.equal(COMPACT_EVENT_KINDS.indexOf('game_build_observed') + 1, 36);
  assert.equal(COMPACT_EVENT_KINDS.indexOf('recruitment_counters') + 1, 37);
  const data = { playerId: 1, round: 3, refreshesThisRound: 8, refreshesThisGame: 15,
    coinsSpentThisRound: 19, coinsSpentThisGame: 42, roundComplete: true, gameComplete: false,
    quality: 'partial', evidence: ['confirmed_recruitment_trace', 'resources_used_positive_delta'],
    observerAccountId: { hi: '123', lo: '9007199254740993' }, playerAccountId: { hi: '123', lo: '9007199254740993' },
    perspective: { isSpectating: false, localPlayerId: 1, watchedPlayerId: null } };
  const values = [event(1, { kind: 'recruitment_counters', data })];
  const body = wire(values);
  assert.deepEqual(decoded(body), values.map(value => observation(value)));
  for (const key of Object.keys(data)) assert.ok(COMPACT_EVENT_FIELDS.includes(key));
  assert.ok(Object.keys(body.e[0][8]).every(key => /^[1-9]\d*$/.test(key)));
});

test('compact codec rejects malformed dictionaries, contexts, rows, aliases, depth and expanded sizes', () => {
  const invalid = (mutate, code, observationIndex) => {
    const body = wire([event(), event(2)]); mutate(body);
    assert.throws(() => decoded(body), { code, ...(observationIndex === undefined ? {} : { observationIndex }) });
  };
  invalid(body => body.v = 2, 'unsupported_event_wire_version');
  invalid(body => body.extra = true, 'compact_event_field_not_allowed');
  invalid(body => body.c = [], 'compact_event_context_limit');
  invalid(body => body.c = Array.from({ length: 65 }, () => ['game', 'source', 'recruit']), 'compact_event_context_limit');
  invalid(body => body.c[0].push('extra'), 'invalid_compact_event_context');
  invalid(body => body.e = [], 'observation_batch_count_limit');
  invalid(body => body.e = Array.from({ length: 65 }, () => body.e[0]), 'observation_batch_count_limit');
  invalid(body => body.e[1].splice(8), 'invalid_compact_event_row', 1);
  invalid(body => body.e[1][6] = 1, 'invalid_compact_event_context_index', 1);
  invalid(body => body.e[1][6] = 0.5, 'invalid_compact_event_context_index', 1);
  invalid(body => body.e[1][7] = COMPACT_EVENT_KINDS.length + 1, 'unknown_compact_event_kind_id', 1);
  invalid(body => body.e[1][7] = 0, 'unknown_compact_event_kind_id', 1);
  invalid(body => body.e[1][1] = 2, 'invalid_compact_event_decimal', 1);
  invalid(body => body.e[1][4] = 9007199254740992, 'invalid_compact_event_decimal', 1);
  invalid(body => body.e[1][5] = '2', 'invalid_game_round', 1);
  invalid(body => body.e[1][9] = {}, 'invalid_compact_event_log_time', 1);
  for (const key of ['0', '01', String(COMPACT_EVENT_FIELDS.length + 1), 'playerId'])
    invalid(body => body.e[1][8] = { [key]: 8 }, 'unknown_compact_field_id', 1);
  invalid(body => body.e[1][8] = { [fieldId('playerId')]: 8, _playerId: 9 }, 'duplicate_compact_field', 1);
  invalid(body => { let value = null; for (let i = 0; i < 34; i++) value = [value]; body.e[1][8] = { _nested: value }; }, 'compact_event_depth_limit', 1);
  invalid(body => body.e[1][8] = { _rawLog: 'forbidden' }, 'raw_log_in_semantic_event', 1);
  invalid(body => body.e[1][8] = { _padding: '中'.repeat(12000) }, 'observation_limit', 1);
  const expanded = wire(Array.from({ length: 32 }, (_, i) => event(i + 1, { data: { players: Array.from({ length: 1300 }, () => ({ playerId: 8 })) } })));
  assert.ok(Buffer.byteLength(JSON.stringify(expanded)) < DEFAULT_LIMITS.maxObservationBatchBytes);
  assert.throws(() => decoded(expanded), { code: 'observation_batch_bytes_limit' });
});

test('compact batches reduce representative board and recruitment traffic while preserving every observation value', () => {
  const minion = { cardId: 'BG_MINION_001', entityId: 111, controller: 8, zone: 'PLAY', position: 1, cardType: 'MINION',
    attack: 12, health: 14, maxHealth: 14, armor: null, golden: false, tags: { PREMIUM: 0, DAMAGE: 0 }, effects: [], origins: [], enchantments: [], definitionComplete: true };
  const events = Array.from({ length: 32 }, (_, i) => event(i + 1, { kind: i % 2 ? 'recruitment_trace' : 'board_snapshot',
    data: i % 2 ? { playerId: 8, action: 'reroll', before: { gold: 5 }, after: { gold: 4 }, observation: null }
      : { playerId: 8, friendlyBoard: Array.from({ length: 7 }, (_, j) => ({ ...minion, entityId: 111 + j, position: j + 1 })), quality: 'full' } }));
  const original = { observations: events.map(value => observation(value)) }, encoded = wire(events);
  const compactBytes = Buffer.byteLength(JSON.stringify(encoded)), originalBytes = Buffer.byteLength(JSON.stringify(original));
  assert.deepEqual(decoded(encoded), original.observations);
  assert.ok(compactBytes < originalBytes * 0.65, `${compactBytes}/${originalBytes}`);
});

test('compact HTTP authenticates once, enforces capture and recovery scopes and rejects raw or expanded oversized requests', async t => {
  let accepted = 0, devices = 0, validations = 0, rejectAuthority = false;
  const principal = { accountId: 'account', roomId: 'room', playerId: 'player', deviceId: 'device', captureId: 'capture' };
  const store = { epoch: 'epoch', limits: DEFAULT_LIMITS,
    async device(token) { devices++; if (token !== 'zdev_valid') fail(401, 'device_token_invalid'); return principal; },
    async acceptObservations(captureId, p, observations) {
      accepted++; assert.equal(p.captureId, 'capture'); assert.equal(captureId, 'capture');
      return { status: 'accepted', captureId, receipts: observations.map(o => ({ observationId: o.observationId, controlSeq: o.controlSeq, status: 'accepted' })) };
    } };
  const app = await createPlatformApp({ store, internalToken: secret, pairingSecret: secret, role: 'ingest',
    bridge: async () => { validations++; if (rejectAuthority) fail(403, 'account_authorization_revoked'); return { valid: true }; } });
  t.after(() => app.close());
  const send = (payload, headers = { authorization: 'Bearer zdev_valid' }, captureId = 'capture') => app.inject({ method: 'POST',
    url: `/collector/v1/captures/${captureId}/events`, payload, headers: { 'content-type': 'application/json', ...headers } });
  const body = wire([event(), event(2)]), response = await send(body);
  assert.equal(response.statusCode, 201); assert.equal(response.json().receipts.length, 2);
  assert.deepEqual([devices, validations, accepted], [1, 1, 1]);
  assert.equal((await send(body, {})).statusCode, 401);
  assert.equal((await send(body, { authorization: 'Bearer browser-account-token' })).statusCode, 401);
  assert.equal((await send(body, { authorization: 'Bearer zdev_invalid' })).statusCode, 401);
  assert.equal((await send(body, undefined, 'other-capture')).statusCode, 403);
  assert.equal((await send(body, { authorization: 'Bearer zdev_valid', 'x-server-recovery-epoch': 'old' })).statusCode, 409);
  rejectAuthority = true; assert.equal((await send(body)).statusCode, 403); rejectAuthority = false;
  const invalid = wire([event(), event(2)]); invalid.e[1][7] = 0;
  const rejected = await send(invalid); assert.equal(rejected.statusCode, 400); assert.equal(rejected.json().observationIndex, 1); assert.equal(accepted, 1);
  const huge = wire([event(1, { data: { padding: '中'.repeat(12000) } })]);
  const expanded = await send(huge); assert.equal(expanded.statusCode, 413); assert.equal(expanded.json().observationIndex, 0);
  const exact = JSON.stringify(body) + ' '.repeat(DEFAULT_LIMITS.maxObservationBatchBytes - Buffer.byteLength(JSON.stringify(body)));
  assert.equal((await send(exact)).statusCode, 201);
  assert.equal((await send(exact + ' ')).statusCode, 413);
});

test('PostgreSQL compact and legacy batches share receipts, atomic rollback and exact semantic deduplication',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const accountId = randomUUID(), roomId = randomUUID(), playerId = randomUUID();
  const app = await createPlatformApp({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret,
    bridge: async () => ({ valid: true }) });
  t.after(() => app.close());
  const store = app.platformStore, pairing = await store.newPairing('Compact test', 'compact-test/1');
  await store.approve(pairing.userCode, { accountId, roomId, playerId });
  const approved = await store.poll(pairing.pairingId, pairing.pollToken);
  const send = async (route, body) => {
    const result = await app.inject({ method: 'POST', url: `/collector/v1/captures/${approved.captureId}/${route}`, payload: body,
      headers: { authorization: 'Bearer ' + approved.deviceToken } });
    return { status: result.statusCode, body: result.json() };
  };
  const body = wire([event(), event(2)]), initial = await send('events', body);
  assert.equal(initial.status, 201); assert.deepEqual(initial.body.receipts.map(receipt => receipt.status), ['accepted', 'accepted']);
  const legacy = await send('observations/batch', { observations: decoded(body) });
  assert.equal(legacy.status, 201); assert.deepEqual(legacy.body.receipts, initial.body.receipts.map(receipt => ({ ...receipt, status: 'duplicate' })));
  const snapshot = async () => ({
    events: (await store.pool.query('SELECT event_id,body FROM platform_game_events WHERE capture_id=$1 ORDER BY event_num', [approved.captureId])).rows,
    capture: (await store.pool.query('SELECT event_bytes,input_seq,planned_control_seq FROM platform_captures WHERE id=$1', [approved.captureId])).rows[0],
    state: (await store.pool.query('SELECT body FROM platform_game_event_states WHERE capture_id=$1', [approved.captureId])).rows[0].body,
    observations: (await store.pool.query('SELECT id FROM platform_observations WHERE capture_id=$1 ORDER BY control_seq', [approved.captureId])).rows,
  });
  const before = await snapshot(); assert.equal(before.state.counters[8].observedRefreshes, 2);
  const conflicting = wire([event(3), event(1, { data: { playerId: 8, action: 'buy' } })]);
  const rejected = await send('events', conflicting);
  assert.equal(rejected.status, 409); assert.equal(rejected.body.observationIndex, 1); assert.deepEqual(await snapshot(), before);
  const retries = await Promise.all([send('events', body), send('events', body)]);
  for (const result of retries) assert.deepEqual(result.body.receipts.map(receipt => receipt.status), ['duplicate', 'duplicate']);
  assert.deepEqual(await snapshot(), before);
});
