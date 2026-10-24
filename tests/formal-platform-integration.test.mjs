import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer } from '../server.mjs';

const PASSWORD = 'Formal-Test-Only!2026';
const INTERNAL = 'temporary-formal-http-bridge-secret';
const PROXY = 'temporary-formal-https-proxy-test-secret';
const names = Array.from({ length: 8 }, (_, index) => `集成选手${index + 1}#200${index + 1}`);
const gameAccount = index => ({ hi: '34567', lo: String(40000 + index) });

async function fixture(t, formalCompanion = true, betaTestRooms = false) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-formal-http-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    managementLoginFile: null, presenceGraceMs: 3600000, formalCompanion, betaTestRooms,
    publicOrigin: 'https://test.pinkyudeer.asia', joinOrigin: 'https://test.pinkyudeer.asia',
    platformInternalToken: INTERNAL, trustedHttpsProxyToken: PROXY });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function request(path, { cookie, token, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: {
      ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, cookie: response.headers.getSetCookie()
      .find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const judge = await request('/api/auth/register', { body: { name: '集成裁判#9000', password: PASSWORD, inviteCode: bootstrap.code } });
  assert.equal(judge.status, 201); server.accounts.grantTutorialAchievement(judge.data.account.id, 'judge');
  const users = [];
  for (let index = 0; index < 2; index++) {
    const invitation = server.accounts.createInvite(judge.data.account.id);
    const user = await request('/api/auth/register', { body: { name: names[index], password: PASSWORD, inviteCode: invitation.code } });
    assert.equal(user.status, 201);
    const actor = await request('/api/session', { cookie: user.cookie, body: { role: 'player' } });
    assert.equal(actor.status, 201); users.push({ ...user, actor: actor.data });
  }
  const judged = await request('/api/session', { cookie: judge.cookie, body: { role: 'judge' } });
  assert.equal(judged.status, 201); judge.actor = judged.data;
  const engine = server.tournamentEngine;
  const actors = [...users.map(user => user.actor), ...names.slice(2).map(name => engine.createSession({ name, role: 'player' }))];
  const created = engine.createRoom(judge.actor.token, { title: '临时正式 HTTP 验收', plannedRounds: 1 });
  for (const [index, actor] of actors.entries()) engine.action(created.id, actor.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(created.id).revision });
  const room = () => engine.getPrivateRoom(created.id);
  room().phase = 'playing'; room().current.picks = Object.fromEntries(room().players.map(player => [player.id, 5]));
  const ids = room().players.map(player => player.id);
  const internal = (action, body, secret = INTERNAL) => request(`/internal/platform/v1/${action}`,
    { body, headers: secret === null ? {} : { 'x-platform-internal-token': secret } });
  const native = async index => {
    const result = await internal('native-login', { name: names[index], password: PASSWORD, accountId: 'caller-cannot-select-id' });
    assert.equal(result.status, 200); assert.equal(result.data.accountId, users[index].data.account.id);
    return result.data;
  };
  const view = (index = 0) => request(`/api/rooms/${created.id}`, { cookie: users[index].cookie, token: users[index].actor.token });
  const complete = (index, body) => request(`/api/rooms/${created.id}/companion`, {
    cookie: users[index].cookie, token: users[index].actor.token,
    body: { type: 'complete', complete: true, revision: room().revision, ...body },
  });
  return { server, origin, request, internal, native, users, judge, engine, room, ids, view, complete, id: created.id, db: server.accounts.db };
}

const fact = (sequence, kind, data = {}, { sessionId = 'http-game-1', gameRound = 2, phase = 'combat' } = {}) => ({
  factId: `${sessionId}:fact-${sequence}`, kind, status: 'observed', payload: {
    kind, eventId: `${sessionId}:event-${sequence}`, sequence, sessionId, gameRound, phase,
    historical: false, observedAt: '2026-10-20T01:00:00Z', sourceId: 'semantic-core', data,
  },
});
function evidence(owner = 1, sessionId = `http-game-${owner}`) {
  const row = (sequence, kind, data) => fact(sequence, kind, data, { sessionId });
  return [row(1, 'game_started', { gameUuid: 'http-shared-game-uuid' }),
    row(2, 'player_registered', { playerId: owner, account: gameAccount(owner) }),
    row(3, 'identity_observed', { account: gameAccount(owner), battleTag: names[owner - 1] }),
    row(4, 'player_snapshot', { boundary: 'initial', players: names.map((name, index) => ({
      playerId: index + 1, name, account: gameAccount(index + 1), health: 30, placement: index + 1,
    })) }), row(5, 'round_changed', { turn: 4, round: 2, phase: 'combat' })];
}
const delivery = (h, facts, extra = {}) => ({ deliveryId: 'http-delivery-1', roomId: h.id,
  playerId: h.ids[0], accountId: h.users[0].data.account.id, captureId: 'http-capture-1', runId: 'http-run-1',
  gameSessionId: 'http-game-1', facts, ...extra });

test('HTTP dissolved capture validation drains original facts into its archive with atomic ACKs and no tasks or commands', async t => {
  const h = await fixture(t), identity = await h.native(0);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1',
    gameUuid: 'http-shared-game-uuid', gameActive: true, captureId: 'http-capture-1' })).data.status, 'ready');
  assert.equal((await h.internal('room-facts', delivery(h, evidence()))).status, 200);
  const closed = await h.request(`/api/rooms/${h.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'dissolve_room', revision: h.room().revision } });
  assert.equal(closed.status, 200, JSON.stringify(closed.data)); assert.equal(closed.data.deleted, true);
  const originalHistory = h.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(h.id).state;
  const context = { ...identity, nativeAccount: true, roomId: h.id, playerId: h.ids[0], captureId: 'http-capture-1' };
  const validated = await h.internal('validate', context);
  assert.equal(validated.status, 200, JSON.stringify(validated.data)); assert.equal(validated.data.valid, true);
  assert.equal(validated.data.archived, true); assert.deepEqual(validated.data.tasks, []);
  assert.equal(validated.data.companionContext, undefined); assert.equal(validated.data.capturePlan, undefined);
  assert.equal((await h.internal('validate', { ...context, captureId: 'forged-capture' })).status, 404);
  assert.equal((await h.internal('command', { ...context, commandId: 'old-room-command', taskId: 'old-task', payload: {} })).status, 404);
  for (const key of ['raw', 'rawLog', 'rawBase64', 'lines']) {
    const invalid = delivery(h, [fact(6, 'player_activity', { [key]: 'private raw fixture' })],
      { deliveryId: 'http-invalid-archived-' + key });
    assert.equal((await h.internal('room-facts', invalid)).status, 400);
    assert.equal(h.db.prepare('SELECT count(*) n FROM formal_companion_deliveries WHERE id=?').get(invalid.deliveryId).n, 0);
    assert.equal(h.db.prepare('SELECT count(*) n FROM formal_companion_evidence_archive WHERE delivery_id=?').get(invalid.deliveryId).n, 0);
  }
  const pending = delivery(h, [fact(6, 'round_changed', { turn: 17, round: 9, phase: 'combat' })],
    { deliveryId: 'http-old-room-pending' });
  h.db.exec("CREATE TRIGGER fail_history_archive BEFORE INSERT ON formal_companion_evidence_archive BEGIN SELECT RAISE(ABORT,'history archive rollback'); END");
  assert.equal((await h.internal('room-facts', pending)).status, 500);
  assert.equal(h.db.prepare('SELECT count(*) n FROM formal_companion_deliveries WHERE id=?').get(pending.deliveryId).n, 0);
  h.db.exec('DROP TRIGGER fail_history_archive');
  const received = await h.internal('room-facts', pending);
  assert.equal(received.status, 200, JSON.stringify(received.data)); assert.equal(received.data.reason, 'formal_archived_game_evidence');
  assert.deepEqual((await h.internal('room-facts', pending)).data, received.data);
  assert.deepEqual(JSON.parse(h.db.prepare('SELECT body FROM formal_companion_evidence_archive WHERE delivery_id=?')
    .get(pending.deliveryId).body), pending);
  assert.equal(h.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(h.id).state, originalHistory);
  assert.equal(h.engine.rooms[h.id], undefined, 'draining evidence cannot reopen a dissolved room');
});

test('HTTP a retained old-session restart marker is archived before the new capture hero choices can continue', async t => {
  const h = await fixture(t), identity = await h.native(1);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-2',
    gameActive: true, captureId: 'old-http-capture-2' })).data.status, 'ready');
  assert.equal((await h.request(`/api/rooms/${h.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'dissolve_room', revision: h.room().revision } })).status, 200);
  const created = h.engine.createRoom(h.judge.actor.token, { title: 'Next isolated formal room', plannedRounds: 1 });
  const actors = [...h.users.map(user => user.actor), ...names.slice(2).map(name => h.engine.createSession({ name, role: 'player' }))];
  for (const [index, actor] of actors.entries()) h.engine.action(created.id, actor.token,
    { type: 'join', seat: index + 1, revision: h.engine.getPrivateRoom(created.id).revision });
  const next = h.engine.getPrivateRoom(created.id); next.phase = 'playing';
  next.current.picks = Object.fromEntries(next.players.map(player => [player.id, 5]));
  const playerId = next.players.find(player => player.name === names[1]).id;
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'new-http-game-2',
    gameActive: true, captureId: 'new-http-capture-2' })).data.status, 'ready');
  const marker = delivery(h, [fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'http-game-2', gameRound: null, phase: 'unknown' })], { deliveryId: 'http-retired-session-marker',
    roomId: next.id, playerId, accountId: h.users[1].data.account.id, captureId: 'new-http-capture-2',
    runId: 'new-http-run-2', gameSessionId: 'http-game-2' });
  const before = next.revision;
  const receipt = await h.internal('room-facts', marker);
  assert.equal(receipt.status, 200, JSON.stringify(receipt.data)); assert.equal(receipt.data.reason, 'formal_retired_parser_wait');
  assert.equal(next.revision, before, 'quarantine has no gameplay or room effect');
  const archived = h.db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(marker.deliveryId);
  assert.equal(archived.room_id, h.id); assert.deepEqual(JSON.parse(archived.body), marker);
  const observedAt = new Date().toISOString();
  const initial = evidence(2, 'new-http-game-2').map(fact => ({ ...fact,
    payload: { ...fact.payload, sequence: fact.payload.sequence + 1, gameRound: 0, phase: 'hero_selection', observedAt } }));
  initial[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
  const candidates = ['TB_BaconShop_HERO_49', 'BG20_HERO_100', 'BG20_HERO_201', 'BG35_HERO_001'];
  const choice = fact(7, 'selection_snapshot', { playerId: 2, category: 'hero_selection', choiceId: 1,
    candidates: candidates.map(cardId => ({ cardId })), selected: [] },
  { sessionId: 'new-http-game-2', gameRound: 0, phase: 'hero_selection' });
  choice.payload.observedAt = observedAt;
  const current = await h.internal('room-facts', { ...marker, deliveryId: 'http-new-game-choices',
    gameSessionId: 'new-http-game-2', facts: [...initial, choice] });
  assert.equal(current.status, 200, JSON.stringify(current.data));
  const view = await h.request(`/api/rooms/${next.id}`, { cookie: h.judge.cookie, token: h.judge.actor.token });
  assert.equal(view.status, 200); const offered = view.data.room.formalCompanion.selectionPreviews.players;
  assert.deepEqual(offered.map(row => row.playerId), [playerId]); assert.deepEqual(offered[0].candidates.map(card => card.cardId), candidates);
  assert.equal((await h.internal('room-facts', { ...marker, deliveryId: 'http-forged-old-session-play',
    facts: [fact(8, 'game_started', {}, { sessionId: 'http-game-2' })] })).status, 403);
});

test('HTTP both rooms may dissolve before the first delivery and still archive the old marker then every rightful new-game fact', async t => {
  const h = await fixture(t), identity = await h.native(1);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-2',
    gameUuid: 'old-http-uuid', gameActive: true, captureId: 'old-http-capture-2' })).data.status, 'ready');
  assert.equal((await h.request(`/api/rooms/${h.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'dissolve_room', revision: h.room().revision } })).status, 200);
  const created = h.engine.createRoom(h.judge.actor.token, { title: 'Next dissolved formal room', plannedRounds: 1 });
  const actors = [...h.users.map(user => user.actor), ...names.slice(2).map(name => h.engine.createSession({ name, role: 'player' }))];
  for (const [index, actor] of actors.entries()) h.engine.action(created.id, actor.token,
    { type: 'join', seat: index + 1, revision: h.engine.getPrivateRoom(created.id).revision });
  const next = h.engine.getPrivateRoom(created.id); next.phase = 'playing'; next.current.companionAttemptId = 'http-saved-attempt';
  next.current.picks = Object.fromEntries(next.players.map(player => [player.id, 5]));
  const playerId = next.players.find(player => player.name === names[1]).id;
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'new-http-game-2',
    gameUuid: 'http-shared-game-uuid', gameActive: true, captureId: 'new-http-capture-2' })).data.status, 'ready');
  assert.equal((await h.request(`/api/rooms/${next.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'dissolve_room', revision: next.revision } })).status, 200);
  const history = h.db.prepare('SELECT * FROM account_match_history ORDER BY room_id').all();
  assert.equal(h.db.prepare('SELECT count(*) n FROM formal_companion_captures').get().n, 0);
  const marker = delivery(h, [fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'http-game-2', gameRound: null, phase: 'unknown' })], { deliveryId: 'http-both-dissolved-marker',
    roomId: next.id, playerId, accountId: h.users[1].data.account.id, captureId: 'new-http-capture-2',
    runId: 'new-http-run-2', gameSessionId: 'http-game-2' });
  for (const change of [{ captureId: 'wrong-capture' }, { gameSessionId: 'other-session' }, { gameUuid: 'http-shared-game-uuid' }])
    assert.equal((await h.internal('room-facts', { ...marker, ...change, deliveryId: 'wrong-' + JSON.stringify(change) })).status, 403);
  h.db.exec("CREATE TRIGGER fail_double_archive BEFORE INSERT ON formal_companion_evidence_archive BEGIN SELECT RAISE(ABORT,'double archive rollback'); END");
  assert.equal((await h.internal('room-facts', marker)).status, 500);
  for (const table of ['formal_companion_deliveries', 'formal_companion_evidence_archive', 'formal_companion_captures'])
    assert.equal(h.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0);
  h.db.exec('DROP TRIGGER fail_double_archive');
  const receipt = await h.internal('room-facts', marker);
  assert.equal(receipt.status, 200, JSON.stringify(receipt.data)); assert.equal(receipt.data.reason, 'formal_retired_parser_wait');
  assert.deepEqual((await h.internal('room-facts', marker)).data, receipt.data);
  const original = h.db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(marker.deliveryId);
  assert.equal(original.room_id, h.id); assert.deepEqual(JSON.parse(original.body), marker);
  const body = { ...marker, deliveryId: 'http-both-dissolved-current-evidence', gameSessionId: 'new-http-game-2',
    facts: evidence(2, 'new-http-game-2') };
  const current = await h.internal('room-facts', body);
  assert.equal(current.status, 200, JSON.stringify(current.data)); assert.equal(current.data.reason, 'formal_archived_game_evidence');
  const archived = h.db.prepare('SELECT * FROM formal_companion_evidence_archive WHERE delivery_id=?').get(body.deliveryId);
  assert.equal(archived.room_id, next.id); assert.deepEqual(JSON.parse(archived.body), body);
  assert.deepEqual(h.db.prepare('SELECT * FROM account_match_history ORDER BY room_id').all(), history);
  assert.deepEqual(Object.keys(h.engine.rooms), [], 'delivery can archive evidence but cannot revive either room');
});

test('round-eight HTTP evidence automatically binds God to the complete leaderboard last including eliminated players, atomically and privately', async t => {
  const h = await fixture(t), identity = await h.native(0);
  h.room().current.picks = Object.fromEntries(h.ids.map(id => [id, 19]));
  h.room().current.god.borrowedRoleId = 5;
  assert.equal(h.room().god.automatic, undefined);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1',
    gameUuid: 'http-shared-game-uuid', gameActive: true, captureId: 'http-capture-1' })).data.status, 'ready');
  assert.equal((await h.internal('room-facts', delivery(h, evidence()))).status, 200);
  const boundary = [fact(6, 'round_changed', { turn: 15, round: 8, phase: 'recruit' }, { gameRound: 8, phase: 'recruit' }),
    fact(7, 'player_snapshot', { boundary: 'round_start', quality: 'observed', players: names.map((name, index) => ({
      playerId: index + 1, name, account: gameAccount(index + 1), health: index === 7 ? -12 : index === 6 ? -2 : 30,
      armor: 0, placement: index + 1,
    })) }, { gameRound: 8, phase: 'recruit' })];
  const body = delivery(h, boundary, { deliveryId: 'god-round-eight-boundary' });
  h.db.exec("CREATE TRIGGER reject_god_binding BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'fixture binding rollback'); END");
  const before = h.room().revision;
  assert.equal((await h.internal('room-facts', body)).status, 500);
  assert.equal(h.room().current.god.boundPlayerId, null);
  assert.equal(h.room().revision, before);
  h.db.exec('DROP TRIGGER reject_god_binding');
  const committed = await h.internal('room-facts', body);
  assert.equal(committed.status, 200, JSON.stringify(committed.data));
  const bound = structuredClone(h.room().current.god), revision = h.room().revision;
  assert.equal(bound.boundPlayerId, h.ids[7]); assert.equal(bound.bindingAutomatic, true);
  assert.equal(bound.boundAtGameRound, 8); assert.equal(bound.effectStartRound, 9);
  assert.deepEqual(bound.rankingsAtBinding, h.ids); assert.deepEqual(bound.alivePlayerIds, h.ids.slice(0, 6));
  assert.equal(bound.automatic, undefined);
  const passive = h.room().current.skills.find(skill => skill.actorType === 'god');
  assert.equal(passive.playerId, h.ids[7]); assert.equal(passive.effectStartRound, 9);
  const judge = (await h.request(`/api/rooms/${h.id}`, { cookie: h.judge.cookie, token: h.judge.actor.token })).data.room;
  const record = judge.formalCompanion.registrations.find(item => item.type === 'bind_god');
  assert.equal(record.source, 'companion'); assert.equal(record.payload.playerId, h.ids[7]);
  for (const index of [0, 1]) {
    const view = (await h.view(index)).data.room;
    assert.equal(view.formalCompanion.registrations.some(item => item.type === 'bind_god'), false);
    assert.deepEqual(view.current.god, { bindingStatus: 'bound', effectStartRound: 9 });
  }
  const stored = JSON.parse(h.db.prepare('SELECT state FROM rooms WHERE id=?').get(h.id).state);
  assert.deepEqual(stored.current.god, bound);
  const replayed = await h.internal('room-facts', body);
  assert.equal(replayed.status, 200); assert.equal(h.room().revision, revision);
  assert.deepEqual(h.room().current.god, bound);
});

test('a normally created formal room exposes native hero, trinket and dark-gift choices to owner and judge over HTTP', async t => {
  const h = await fixture(t), identity = await h.native(0);
  assert.equal(h.room().current.formalCompanion, undefined);
  const hand = await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1',
    gameUuid: 'http-shared-game-uuid', gameActive: true, captureId: 'http-capture-1' });
  assert.equal(hand.data.status, 'ready');
  const instant = new Date().toISOString();
  const fresh = value => ({ ...value, payload: { ...value.payload, observedAt: instant } });
  const initial = evidence().map(value => fresh({ ...value,
    payload: { ...value.payload, gameRound: 0, phase: 'hero_selection' } }));
  initial[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
  const examples = [
    ['hero_selection', ['TB_BaconShop_HERO_18', 'TB_BaconShop_HERO_45_SKIN_G', 'TB_BaconShop_HERO_14_SKIN_D', 'BG23_HERO_305'], 0, 'hero_selection'],
    ['trinket', ['BG30_MagicItem_423', 'BG36_MagicItem_403', 'BG30_MagicItem_426', 'BG32_MagicItem_428'], 6, 'recruit'],
    ['dark_gift_discover', ['BG36_101', 'BG36_332', 'BG26_814'], 8, 'recruit'],
  ];
  let sequence = 5;
  for (const [category, ids, gameRound, phase] of examples) {
    const choice = (kind, selected = []) => fresh(fact(++sequence, kind, { category, playerId: 1, choiceId: gameRound + 1,
      candidates: ids.map(cardId => ({ cardId })), selected: selected.map(cardId => ({ cardId })) }, { gameRound, phase }));
    const offered = choice('selection_snapshot');
    const result = await h.internal('room-facts', delivery(h, [...(gameRound === 0 ? initial : []), offered],
      { deliveryId: `${category}-offered` }));
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const views = await Promise.all([h.view(), h.request(`/api/rooms/${h.id}`,
      { cookie: h.judge.cookie, token: h.judge.actor.token }), h.view(1)]);
    for (const view of views.slice(0, 2)) {
      assert.equal(view.status, 200);
      const model = view.data.room.formalCompanion.selectionPreviews;
      assert.equal(model.connected, true); assert.equal(model.players.length, 1);
      assert.equal(model.players[0].category, category); assert.equal(model.players[0].status, 'offered');
      assert.deepEqual(model.players[0].candidates.map(card => card.cardId), ids);
      assert.ok(model.players[0].candidates.every(card => card.name && card.imageId));
      assert.doesNotMatch(JSON.stringify(model), /http-game-1|http-shared-game-uuid|_journal/);
    }
    assert.deepEqual(views[2].data.room.formalCompanion.selectionPreviews.players, []);
    assert.equal((await h.internal('room-facts', delivery(h, [choice('selection_picked', [ids[2]])],
      { deliveryId: `${category}-selected` }))).status, 200);
    const picked = (await h.view()).data.room.formalCompanion.selectionPreviews.players[0];
    assert.equal(picked.status, 'selected'); assert.equal(picked.selected[0].cardId, ids[2]);
    assert.equal(h.room().current.formalCompanion, undefined, 'snapshot does not write duplicate scope into the domain room');
  }
});

test('two live HTTP companions reach the judge after an unbound pregame restart marker is acknowledged without game effects', async t => {
  const h = await fixture(t), identities = [await h.native(0), await h.native(1)];
  const orphan = fact(1, 'coverage_gap', { reason: 'local_parser_state_lost_waiting_for_new_game' },
    { sessionId: 'http-unbound-parser-wait', gameRound: null, phase: 'unknown' });
  const head = delivery(h, [orphan], { deliveryId: 'http-second-pregame-head', playerId: h.ids[1],
    accountId: h.users[1].data.account.id, captureId: 'http-capture-2', runId: 'http-run-2',
    gameSessionId: 'http-unbound-parser-wait' });
  assert.equal((await h.internal('room-facts', head)).status, 403);
  for (const [index, identity] of identities.entries()) {
    const hand = await h.internal('native-handshake', { ...identity, gameSessionId: `http-game-${index + 1}`,
      ...(index === 0 ? { gameUuid: 'http-shared-game-uuid' } : {}),
      gameActive: true, captureId: `http-capture-${index + 1}` });
    assert.equal(hand.status, 200); assert.equal(hand.data.status, 'ready');
  }
  const readJudge = async () => (await h.request(`/api/rooms/${h.id}`,
    { cookie: h.judge.cookie, token: h.judge.actor.token })).data.room.formalCompanion;
  let model = await readJudge();
  assert.equal(model.connections.filter(row => row.connected).length, 2);
  assert.deepEqual(model.selectionPreviews.players, []);
  const acknowledged = await h.internal('room-facts', head);
  assert.equal(acknowledged.status, 200); assert.equal(acknowledged.data.applied, false);
  assert.equal(acknowledged.data.reason, 'formal_unbound_waiting_observation');
  assert.deepEqual((await h.internal('room-facts', head)).data, acknowledged.data);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions WHERE session_id=?')
    .get('http-unbound-parser-wait').n, 0, 'discarded control session never receives a formal game binding');
  const offered = [['BG20_HERO_201', 'BG35_HERO_001'], ['TB_BaconShop_HERO_49', 'BG20_HERO_100']];
  const observedAt = new Date().toISOString();
  for (const index of [0, 1]) {
    const owner = index + 1, initial = evidence(owner).map(item => ({ ...item,
      payload: { ...item.payload, sequence: item.payload.sequence + index,
        gameRound: 0, phase: 'hero_selection', observedAt } }));
    if (index === 1) initial[0].payload.data = {};
    initial[4].payload.data = { turn: 0, round: 0, phase: 'hero_selection' };
    const choice = fact(6 + index, 'selection_snapshot', { playerId: owner, category: 'hero_selection',
      choiceId: 1, candidates: offered[index].map(cardId => ({ cardId })), selected: [] },
    { sessionId: `http-game-${owner}`, gameRound: 0, phase: 'hero_selection' });
    choice.payload.observedAt = observedAt;
    const received = await h.internal('room-facts', delivery(h, [...initial, choice], {
      deliveryId: `http-current-candidates-${owner}`, playerId: h.ids[index], accountId: h.users[index].data.account.id,
      captureId: `http-capture-${owner}`, runId: `http-run-${owner}`, gameSessionId: `http-game-${owner}` }));
    assert.equal(received.status, 200, JSON.stringify(received.data));
  }
  model = await readJudge();
  assert.deepEqual(model.selectionPreviews.players.map(row => row.playerId), h.ids.slice(0, 2));
  assert.deepEqual(model.selectionPreviews.players.map(row => row.candidates.map(card => card.cardId)), offered);
  for (const index of [0, 1]) assert.deepEqual((await h.view(index)).data.room.formalCompanion.selectionPreviews.players
    .map(row => row.playerId), [h.ids[index]]);
  assert.doesNotMatch(JSON.stringify(model.selectionPreviews), /http-game-|http-unbound|_journal/);
  const selected = h.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? AND round_number=?')
    .get(h.id, h.room().roundNumber);
  const sources = Object.values(JSON.parse(selected.state).sources);
  assert.equal(sources.length, 2); assert.ok(sources.every(source => source.journal.every(item => item.factId !== orphan.factId)));
});

async function betaHttpRoom(h, humanCount = 1) {
  // The pre-existing fixture room is separate from this full HTTP lifecycle.
  h.room().phase = 'finished';
  const user = index => ({ cookie: h.users[index].cookie, token: h.users[index].actor.token });
  const created = await h.request('/api/rooms', { ...user(0), body: {
    title: '少量真人的隔离测试', plannedRounds: 2, settings: { betaTest: true, pregameConfirmationVersion: 1, postgameConfirmationVersion: 1 } } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.room.id, room = () => h.engine.getPrivateRoom(id);
  const act = (index, body) => h.request(`/api/rooms/${id}/actions`, { ...user(index), body: { revision: room().revision, ...body } });
  const companion = (index, body) => h.request(`/api/rooms/${id}/companion`, { ...user(index), body: { revision: room().revision, ...body } });
  const view = () => h.request(`/api/rooms/${id}`, user(0));
  for (let i = 0; i < humanCount; i++) assert.equal((await act(i, { type: 'join', seat: i + 1 })).status, 200);
  return { id, room, act, companion, view, user };
}

test('beta missing-player room is an explicit server capability and ordinary sites cannot enable it', async t => {
  const h = await fixture(t);
  assert.equal((await h.request('/api/info', { cookie: h.users[0].cookie })).data.betaTestRooms, false);
  const created = await h.request('/api/rooms', { cookie: h.users[0].cookie, token: h.users[0].actor.token,
    body: { title: '不允许客户端开启测试', settings: { betaTest: true } } });
  assert.equal(created.status, 403);
});

test('judge prepares the next full-companion test atomically while the old game and late deliveries remain isolated', async t => {
  const h = await fixture(t, true, true);
  h.room().betaTest = { enabled: true, fullCompanionTest: true, started: true };
  const identity = await h.native(0);
  const hand = context => h.internal('native-handshake', { ...identity, ...context });
  assert.equal((await hand({ gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' })).data.status, 'ready');
  const body = delivery(h, evidence());
  assert.equal((await h.internal('room-facts', body)).status, 200);
  const prior = h.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get(h.id).state;
  const before = structuredClone(h.room());
  const restart = () => h.request(`/api/rooms/${h.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'restart_beta_game', revision: h.room().revision } });
  h.db.exec("CREATE TRIGGER fail_attempt_archive BEFORE INSERT ON formal_companion_attempt_states BEGIN SELECT RAISE(ABORT,'fixture archive rollback'); END");
  assert.equal((await restart()).status, 500);
  assert.deepEqual(h.room(), before);
  assert.equal(h.db.prepare('SELECT state FROM formal_companion_states WHERE room_id=?').get(h.id).state, prior);
  h.db.exec('DROP TRIGGER fail_attempt_archive');
  const restarted = await restart();
  assert.equal(restarted.status, 200, JSON.stringify(restarted.data));
  assert.equal(h.room().roundNumber, before.roundNumber);
  assert.deepEqual(h.room().current.picks, before.current.picks);
  assert.equal(JSON.stringify(restarted.data).includes('betaGameAttempts'), false);
  assert.equal(h.db.prepare('SELECT state FROM formal_companion_attempt_states WHERE room_id=?').get(h.id).state, prior);
  assert.equal((await hand({ gameSessionId: 'http-game-1' })).data.reason, 'saved_game_closed');
  const late = await h.internal('room-facts', { ...body, deliveryId: 'late-before-restart',
    facts: [fact(6, 'round_changed', { turn: 6, round: 3, phase: 'combat' })] });
  assert.equal(late.status, 200); assert.equal(late.data.ignored, true);
  assert.equal((await hand({ gameSessionId: 'next-http-game', gameUuid: 'next-http-uuid' })).data.status, 'ready');
  const facts = evidence(1, 'next-http-game'); facts[0].payload.data.gameUuid = 'next-http-uuid';
  const fresh = await h.internal('room-facts', { ...body, deliveryId: 'next-http-delivery',
    gameSessionId: 'next-http-game', captureId: 'next-http-capture', runId: 'next-http-run', facts });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.data)); assert.equal(fresh.data.applied, true);
});

test('beta HTTP fill is host-only and commits sessions atomically with the room', async t => {
  const h = await fixture(t, true, true), b = await betaHttpRoom(h, 2);
  assert.equal((await h.request('/api/info', { cookie: h.users[0].cookie })).data.betaTestRooms, true);
  assert.equal((await b.companion(1, { type: 'start_beta_test' })).status, 403);
  const roomBefore = structuredClone(b.room()), sessionsBefore = structuredClone(h.engine.sessions);
  h.db.exec("CREATE TRIGGER reject_beta_room BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'fixture fill rollback'); END");
  assert.equal((await b.companion(0, { type: 'start_beta_test' })).status, 500);
  assert.deepEqual(b.room(), roomBefore); assert.deepEqual(h.engine.sessions, sessionsBefore);
  h.db.exec('DROP TRIGGER reject_beta_room');
  const result = await b.companion(0, { type: 'start_beta_test' });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(b.room().players.length, 8); assert.equal(b.room().players.filter(p => p.testBot).length, 6);
  assert.equal(b.room().phase, 'draw'); assert.equal(b.room().judges.length, 0);
  assert.ok(b.room().players.filter(p => p.testBot).every(p => p.name.startsWith('人机')));
  assert.equal(JSON.stringify(result.data).includes('sessionToken'), false);
  assert.equal((await b.act(0, { type: 'refresh_animal', operationId: 'fixtureOperation123456', expectedRoleId: b.room().current.picks[b.room().players[0].id] })).status, 403);
});

test('beta timer confirms revealed bot animals without clicks and an unchanged room stays idle', async t => {
  const h = await fixture(t, true, true), b = await betaHttpRoom(h);
  assert.equal((await b.companion(0, { type: 'start_beta_test' })).status, 200);
  b.room().current.animalRefreshOpensAt = new Date(Date.now() - 10000).toISOString();
  for (let i = 0; i < 30 && Object.keys(b.room().current.animalDrawConfirmed).length < 7; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(Object.keys(b.room().current.animalDrawConfirmed).length, 7);
  assert.equal(b.room().current.animalDrawConfirmed[b.room().players[0].id], undefined);
  assert.equal(b.room().phase, 'draw');
  const stable = JSON.stringify(b.room());
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(JSON.stringify(b.room()), stable);
  const saved = JSON.parse(h.db.prepare('SELECT state FROM rooms WHERE id=?').get(b.id).state);
  assert.equal(JSON.stringify(saved), stable);
});

test('beta real HTTP collector binds eight real IDs while heartbeat badges identify only actual devices', async t => {
  const h = await fixture(t, true, true), b = await betaHttpRoom(h);
  assert.equal((await b.companion(0, { type: 'start_beta_test' })).status, 200);
  const ids = b.room().players.map(p => p.id);
  // Fixture clock change skips only the wall-clock wait, not the ready actions.
  // Keep a real unsubmitted pregame choice; passive/later-stage animals now
  // automatically start and are deliberately not a preparation barrier.
  b.room().current.picks[ids[0]] = 3;
  b.room().current.animalRefreshOpensAt = new Date(Date.now() - 10000).toISOString();
  const confirm = await b.act(0, { type: 'confirm_draw_animal', expectedRoleId: b.room().current.picks[ids[0]] });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
  for (let i = 0; i < 30 && b.room().phase === 'draw'; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(b.room().phase, 'pregame');
  const identity = await h.native(0);
  const hand = await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' });
  assert.equal(hand.data.roomId, b.id);
  const facts = evidence();
  const body = { deliveryId: 'beta-real-roster', roomId: b.id, accountId: identity.accountId, playerId: ids[0],
    captureId: 'beta-real-capture', runId: 'beta-real-run', gameSessionId: 'http-game-1', facts };
  const accepted = await h.internal('room-facts', body);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.deepEqual(b.room().players.map(p => p.id), ids);
  assert.deepEqual(b.room().players.map(p => p.name).sort(), names.toSorted());
  const view = await b.view(); assert.equal(view.status, 200);
  assert.equal(view.data.room.formalCompanion.acceptedSources, 1);
  assert.deepEqual(view.data.room.formalCompanion.connections.filter(c => c.connected).map(c => c.playerId), [ids[0]]);
  const fakeMembership = await h.internal('native-handshake', await h.native(1));
  assert.equal(fakeMembership.data.status, 'waiting_room');
  const stolen = await b.act(1, { type: 'rejoin' });
  assert.equal(stolen.status, 403);
  const safe = JSON.stringify(view.data);
  for (const key of ['sessionToken', '_journal', 'accountProof', 'beta-real-capture', 'http-shared-game-uuid']) assert.equal(safe.includes(key), false, key);
});

test('real HTTP formal bridge derives native identity and pins a game independently of caller room fields', async t => {
  const h = await fixture(t), identity = await h.native(0);
  for (const secret of [null, 'wrong-secret']) assert.equal((await h.internal('native-login', { name: names[0], password: PASSWORD }, secret)).status, 401);
  assert.equal((await h.internal('native-handshake', { ...identity, accountId: h.users[1].data.account.id })).status, 403);
  assert.equal((await h.internal('native-handshake', { ...identity, simulation: {} })).status, 403);
  const ready = await h.internal('native-handshake', { ...identity, roomId: 'forged-room', playerId: h.ids[1],
    gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' });
  assert.equal(ready.status, 200); assert.equal(ready.data.status, 'ready');
  assert.equal(ready.data.roomId, h.id); assert.equal(ready.data.playerId, h.ids[0]);
  assert.equal(ready.data.capturePlan.mode, 'formal');
  assert.equal((await h.internal('validate', { ...identity, roomId: h.id, playerId: h.ids[1] })).status, 403);
  const other = h.engine.createRoom(h.judge.actor.token, { title: '另一临时房间' });
  h.engine.action(other.id, h.users[0].actor.token, { type: 'join', seat: 1, revision: other.revision });
  assert.equal((await h.internal('native-handshake', identity)).data.status, 'ambiguous_room');
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1' })).data.roomId, h.id);
  assert.equal((await h.request(`/api/rooms/${h.id}`, { cookie: h.users[1].cookie, token: h.users[0].actor.token })).status, 403);
  h.room().phase = 'finished';
  const finished = await h.internal('validate', { ...identity, roomId: h.id, playerId: h.ids[0], gameSessionId: 'http-game-1' });
  assert.equal(finished.status, 200); assert.equal(finished.data.companionContext.lifecycleState, 'finished');
  assert.equal(finished.data.companionContext.animalId, null);
  assert.equal((await h.internal('validate', { ...identity, roomId: h.id, playerId: h.ids[0], gameSessionId: 'http-game-1', gameUuid: 'different-game-uuid' })).status, 409);
  assert.equal((await h.internal('validate', { ...identity, roomId: h.id, playerId: h.ids[0], gameSessionId: 'unknown-game' })).status, 409);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions WHERE session_id=?').get('unknown-game').n, 0, 'context lookup cannot create a saved binding');
  h.room().phase = 'playing';
  h.room().roundNumber++;
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1' })).data.reason, 'saved_game_closed');
  const nextContext = await h.internal('validate', { ...identity, roomId: h.id, playerId: h.ids[0], gameSessionId: 'http-game-1' });
  assert.equal(nextContext.status, 200);
  assert.equal(nextContext.data.valid, true);
  assert.equal(nextContext.data.companionContext.roundNumber, h.room().roundNumber, 'saved capture binding can read the current room without reopening the old game');
  const closedDelivery = await h.internal('room-facts', delivery(h, evidence()));
  assert.equal(closedDelivery.status, 200);
  assert.equal(closedDelivery.data.applied, false, 'reading the next room context cannot reopen old evidence ingestion');
  assert.equal(closedDelivery.data.reason, 'formal_game_closed');
});

test('real HTTP facts, room registration and receipt commit together; snapshots omit private semantic journals', async t => {
  const h = await fixture(t), identity = await h.native(0);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' })).data.status, 'ready');
  const facts = [...evidence(), fact(6, 'player_changed', { playerId: 1, before: { heroEntityId: 1001, health: 30 }, after: { heroEntityId: 1001, health: 0 } }),
    fact(7, 'player_outcome', { playerId: 1, placement: 8, finalPlacement: 8, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] })];
  const body = delivery(h, facts), before = structuredClone(h.room());
  h.db.exec("CREATE TRIGGER fail_formal_delivery BEFORE INSERT ON formal_companion_deliveries BEGIN SELECT RAISE(ABORT,'temporary acceptance failure'); END");
  assert.equal((await h.internal('room-facts', body)).status, 500);
  assert.deepEqual(h.room(), before);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_deliveries').get().n, 0);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_automation_states').get().n, 0);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_captures').get().n, 0);
  h.db.exec('DROP TRIGGER fail_formal_delivery');
  const accepted = await h.internal('room-facts', body);
  assert.equal(accepted.status, 200); assert.equal(accepted.data.applied, true);
  assert.equal(h.room().current.rankings[7], h.ids[0]); assert.equal(h.room().current.eliminationRounds[h.ids[0]], 2);
  const revision = h.room().revision;
  assert.deepEqual((await h.internal('room-facts', Object.fromEntries(Object.entries(body).reverse()))).data, accepted.data);
  assert.equal(h.room().revision, revision);
  assert.equal((await h.internal('room-facts', { ...body, facts: [] })).status, 409);
  assert.equal((await h.internal('room-facts', { ...body, deliveryId: 'wrong-player', playerId: h.ids[1] })).status, 403);
  assert.equal((await h.internal('room-facts', { ...body, deliveryId: 'foreign-session', facts: [fact(8, 'round_changed', {}, { sessionId: 'foreign' })] })).status, 409);
  for (const index of [0, 1]) {
    const result = await h.view(index); assert.equal(result.status, 200);
    assert.equal(result.data.room.formalCompanion.acceptedSources, 1);
    const safe = JSON.stringify(result.data);
    for (const privateValue of ['_journal', 'http-game-1', 'http-capture-1', 'http-run-1', '34567', 'http-shared-game-uuid', 'stable_outcome_boundary'])
      assert.equal(safe.includes(privateValue), false, privateValue);
  }
  h.room().roundNumber++;
  const closedRevision = h.room().revision;
  const closed = await h.internal('room-facts', { ...body, deliveryId: 'closed-round', facts: [] });
  assert.equal(closed.status, 200); assert.equal(closed.data.ignored, true); assert.equal(h.room().revision, closedRevision);
});

test('formal SSE refreshes public roster changes and the local elimination boundary while the room is still playing', { timeout: 20000 }, async t => {
  const h = await fixture(t), identity = await h.native(0);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' })).data.status, 'ready');
  const initial = evidence();
  for (const player of initial[3].payload.data.players) Object.assign(player, {
    armor: 10, tavernTier: 3, heroCardId: `HERO_${player.playerId}`, heroPowerDbId: 71464,
    lesserTrinketDbId: 0, greaterTrinketDbId: 0,
  });
  assert.equal((await h.internal('room-facts', delivery(h, initial))).status, 200);

  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await fetch(`${h.origin}/api/rooms/${h.id}/events?token=${encodeURIComponent(h.users[0].actor.token)}`, {
    headers: { cookie: h.users[0].cookie }, signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  const nextRoom = async revision => {
    while (true) {
      const split = buffered.indexOf('\n\n');
      if (split < 0) {
        const chunk = await reader.read(); assert.equal(chunk.done, false);
        buffered += decoder.decode(chunk.value, { stream: true }); continue;
      }
      const message = buffered.slice(0, split); buffered = buffered.slice(split + 2);
      const line = message.split('\n').find(value => value.startsWith('data: '));
      if (line) { const room = JSON.parse(line.slice(6)).room; if (room.revision >= revision) return room; }
    }
  };
  const first = await nextRoom(h.room().revision);
  const status = (room, index) => room.formalCompanion.rosterStatus.players.find(player => player.playerId === h.ids[index]);
  assert.equal(status(first, 1).health, 30); assert.equal(status(first, 1).tavernTier, 3);

  const changed = fact(6, 'player_changed', { playerId: 2, after: {
    health: 19, armor: 3, tavernTier: 5, heroCardId: 'HERO_REPLACED', heroPowerDbId: 57567,
    heroPowers: [{ dbId: 57567 }, { dbId: 117410, cardId: 'BG31_HERO_005p' }],
    lesserTrinketDbId: 112397, greaterTrinketDbId: 130838,
  } }, { gameRound: 8, phase: 'recruit' });
  const update = await h.internal('room-facts', delivery(h, [changed], { deliveryId: 'http-roster-late-change' }));
  assert.equal(update.status, 200);
  const latest = await nextRoom(h.room().revision), other = status(latest, 1);
  assert.equal(latest.phase, 'playing'); assert.ok(latest.revision > first.revision);
  assert.deepEqual([other.health, other.armor, other.tavernTier, other.heroCardId, other.heroPowerDbId, other.lesserTrinketDbId, other.greaterTrinketDbId],
    [19, 3, 5, 'HERO_REPLACED', 57567, 112397, 130838]);
  assert.deepEqual(other.heroPowers, [{ dbId: 57567, cardId: null }, { dbId: 117410, cardId: 'BG31_HERO_005p' }]);
  assert.deepEqual(latest.formalCompanion.rosterStatus, (await h.view(1)).data.room.formalCompanion.rosterStatus,
    'the observer receives the same current public facts as another authenticated player');

  // A local COMPLETE can occur with several living opponents. Preserve the
  // final observable roster without claiming that the whole lobby has ended.
  const finalPlayers = initial[3].payload.data.players.map(player => ({ ...player,
    ...(player.playerId === 1 ? { health: -6, armor: 0, placement: 4, tavernTier: 6 }
      : player.playerId === 4 ? { placement: 1 } : player.playerId === 2 ? changed.payload.data.after : {}),
  }));
  const terminal = [
    fact(7, 'player_changed', { playerId: 1, after: finalPlayers[0] }, { gameRound: 12 }),
    fact(8, 'player_outcome', { playerId: 1, placement: 4, finalPlacement: 4, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:game_end'] }, { gameRound: 12 }),
    fact(9, 'player_snapshot', { boundary: 'game_end', quality: 'observed', players: finalPlayers }, { gameRound: 12 }),
    fact(10, 'game_ended', { players: finalPlayers }, { gameRound: 12, phase: 'complete' }),
  ];
  assert.equal((await h.internal('room-facts', delivery(h, terminal, { deliveryId: 'http-roster-local-ended' }))).status, 200);
  const ended = await nextRoom(h.room().revision), own = status(ended, 0);
  assert.equal(ended.phase, 'playing'); assert.ok(ended.revision > latest.revision);
  assert.deepEqual([own.health, own.armor, own.tavernTier, own.gameRank, own.eliminated], [-6, 0, 6, 4, true]);
  assert.equal(ended.formalCompanion.gameEnded, false, 'one local elimination cannot establish the whole-game leaderboard');
  assert.deepEqual(ended.formalCompanion.rosterStatus, (await h.view()).data.room.formalCompanion.rosterStatus);
  controller.abort();
});

test('real HTTP first player matchmaking appears to other players without a game binding, then clears on idle and next round', async t => {
  const h = await fixture(t), identity = await h.native(1);
  const baseline = Date.now();
  const send = async (stage, sequence, attemptId = 'http-match-attempt') => {
    const result = await h.internal('native-handshake', { ...identity, captureId: 'http-pregame-capture',
      matchmaking: { stage, sequence, attemptId, observedAt: new Date(baseline + sequence).toISOString() } });
    assert.equal(result.status, 200); assert.equal(result.data.status, 'ready');
  };
  for (const [sequence, stage] of ['matching', 'connecting', 'waiting_hero_selection'].entries()) {
    await send(stage, sequence + 1);
    assert.equal((await h.view(0)).data.room.formalCompanion.matchmaking.stage, stage);
    assert.equal((await h.view(1)).data.room.formalCompanion.matchmaking.stage, stage);
  }
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 0);
  await send('matching', 2);
  assert.equal((await h.view()).data.room.formalCompanion.matchmaking.stage, 'waiting_hero_selection');
  await send('idle', 4); assert.equal((await h.view()).data.room.formalCompanion.matchmaking, null);
  await send('matching', 5, 'http-requeue');
  assert.equal((await h.view()).data.room.formalCompanion.matchmaking.stage, 'matching');
  await send('connecting', 6, 'http-requeue');
  await send('idle', 7, 'http-match-attempt');
  for (const viewer of [0, 1]) {
    assert.equal((await h.view(viewer)).data.room.formalCompanion.matchmaking.stage, 'connecting',
      'a delayed cancellation for the retired attempt must not clear the requeue');
  }
  await send('waiting_hero_selection', 8, 'http-requeue');
  assert.equal((await h.view()).data.room.formalCompanion.matchmaking.stage, 'waiting_hero_selection');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM formal_companion_sessions').get().n, 0,
    'matchmaking cancellation and requeue never create a game binding');
  h.room().roundNumber++;
  await send('connecting', 9, 'http-requeue');
  assert.equal((await h.view()).data.room.formalCompanion.matchmaking, null);
});

test('late public history after local fourth place automatically registers same-round third-party kills over HTTP', async t => {
  const h = await fixture(t), identity = await h.native(0);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' })).data.status, 'ready');
  const terminal = [...evidence(), fact(6, 'player_outcome', { playerId: 1, finalPlacement: 4, placement: 4,
    playState: 'LOST', eliminated: true, placementStatus: 'final', evidence: ['stable_outcome_boundary:game_end'] }, { gameRound: 12 }),
  fact(7, 'game_ended', {}, { gameRound: 12, phase: 'complete' })];
  assert.equal((await h.internal('room-facts', delivery(h, terminal))).status, 200);
  const history = (sequence, round, winner, loser) => fact(sequence, 'public_combat_history', {
    round, mode: 'solo', gameUuid: 'http-shared-game-uuid', evidence: 'game_round_history', players: [
      { playerId: winner, opponentPlayerId: loser, damageTaken: 0, dead: false, diedThisRound: false },
      { playerId: loser, opponentPlayerId: winner, damageTaken: 16, dead: true, diedThisRound: true },
    ],
  }, { gameRound: round, phase: 'combat' });
  const late = delivery(h, [history(8, 12, 3, 4), history(9, 13, 5, 6)], { deliveryId: 'public-history-after-complete' });
  const accepted = await h.internal('room-facts', late);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.deepEqual(h.room().current.combatEvents.map(item => [item.killerId, item.victimId, item.gameRound]), [[h.ids[2], h.ids[3], 12]]);
  assert.equal(h.room().current.rankings[3], h.ids[0], 'later public history never changes own final fourth place');
  for (const index of [0, 1]) {
    const room = (await h.view(index)).data.room;
    if (index === 0) assert.ok(room.formalCompanion.registrations.some(item => item.type === 'record_combat'
      && item.payload.killerId === h.ids[2] && item.payload.victimId === h.ids[3] && item.payload.gameRound === 12));
    assert.ok(room.current.combatEvents.some(item => item.killerId === h.ids[2] && item.victimId === h.ids[3]
      && item.gameRound === 12 && item.lethal), 'all viewers see the registered public kill');
    assert.equal(room.formalCompanion.sharedPlayerFacts.players.find(item => item.playerId === h.ids[2]).observedKills, 1);
  }
  assert.equal((await h.internal('room-facts', late)).status, 200);
  assert.equal(h.room().current.combatEvents.length, 1, 'delivery retry cannot double-register a kill');
});

test('real HTTP participant completion rejects another owner and rolls back failed domain persistence', async t => {
  const h = await fixture(t);
  h.room().current.picks[h.ids[0]] = 23; h.room().current.picks[h.ids[1]] = 23;
  for (const index of [0, 1]) h.room().current.skills.push({ id: `http-owl-${index}`, roleId: 23,
    playerId: h.ids[index], kind: 'use', status: 'approved', payload: { gameRound: 6 } });
  const own = (await h.view()).data.room.formalCompanion.requirements.find(item => item.skillRequestId === 'http-owl-0');
  const foreign = (await h.view(1)).data.room.formalCompanion.requirements.find(item => item.skillRequestId === 'http-owl-1');
  assert.ok(own); assert.ok(foreign);
  const values = { gameRound: 2, opponentId: h.ids[2], outcome: 'win' };
  const before = structuredClone(h.room());
  assert.equal((await h.complete(0, { requirementKey: foreign.key, reportType: 'owl_battle', values })).status, 403);
  assert.deepEqual(h.room(), before);
  assert.equal((await h.complete(0, { requirementKey: own.key, reportType: 'owl_battle', values: { ...values, playerId: h.ids[1] } })).status, 400);
  assert.equal((await h.complete(0, { requirementKey: own.key, reportType: 'owl_battle', values: { ...values, gameRound: 6 } })).status, 400);
  assert.deepEqual(h.room(), before);
  h.db.exec("CREATE TRIGGER fail_formal_completion BEFORE INSERT ON formal_automation_states BEGIN SELECT RAISE(ABORT,'temporary completion failure'); END");
  assert.equal((await h.complete(0, { requirementKey: own.key, reportType: 'owl_battle', values })).status, 500);
  assert.deepEqual(h.room(), before);
  h.db.exec('DROP TRIGGER fail_formal_completion');
  assert.equal((await h.complete(0, { requirementKey: own.key, reportType: 'owl_battle', values })).status, 200);
  assert.equal(h.room().current.battleReports.length, 1);
  assert.equal(h.room().current.battleReports[0].skillRequestId, 'http-owl-0');
  assert.equal(h.room().current.battleReports[0].status, 'approved');
});

test('one authenticated client fills another player Viper target and unconnected players life, armor and lethal attack over HTTP', async t => {
  const h = await fixture(t);
  h.room().current.picks[h.ids[1]] = 13;
  h.room().current.skills.push({ id: 'shared-viper', roleId: 13, playerId: h.ids[1], kind: 'use', status: 'approved',
    executionStatus: 'awaiting_target', payload: { gameRound: 6, targetRank: 3, hits: [{ gameRound: 6, targetRank: 3 }] } });
  const identity = await h.native(0);
  assert.equal((await h.internal('native-handshake', { ...identity, gameSessionId: 'http-game-1', gameUuid: 'http-shared-game-uuid' })).data.status, 'ready');
  const facts = evidence(1);
  facts.push(fact(6, 'player_snapshot', { boundary: 'round_start', players: names.map((name, index) => ({
    playerId: index + 1, heroEntityId: 101 + index, name, account: gameAccount(index + 1),
    health: index === 3 ? 10 : 30, armor: index === 3 ? 2 : 0, placement: index + 1,
  })) }, { gameRound: 6, phase: 'recruit' }));
  facts.push(fact(7, 'player_changed', { playerId: 3,
    before: { playerId: 3, heroEntityId: 103, health: 30, armor: 0 },
    after: { playerId: 3, heroEntityId: 103, health: 30, armor: 5 }, reason: 'armor_change',
  }, { gameRound: 6, phase: 'recruit' }));
  facts.push(fact(8, 'player_changed', { playerId: 4,
    before: { playerId: 4, heroEntityId: 104, health: 10, armor: 2 },
    after: { playerId: 4, heroEntityId: 104, health: 0, armor: 0 }, reason: 'health_change',
    source: { kind: 'hero_attack', actorEntityId: 103, targetEntityId: 104, evidence: 'matched_hero_attack' },
  }, { gameRound: 6, phase: 'combat' }));
  const body = delivery(h, facts);
  const accepted = await h.internal('room-facts', body);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const own = (await h.view(1)).data.room;
  const skill = own.current.skills.find(item => item.id === 'shared-viper');
  assert.equal(skill.payload.hits[0].targetId, h.ids[2]);
  const record = own.formalCompanion.registrations.find(item => item.type === 'confirm_viper_target');
  assert.equal(record.payload.hits[0].targetId, h.ids[2]);
  assert.equal(own.formalCompanion.requirements.some(item => item.skillRequestId === 'shared-viper'), false);
  assert.equal(own.formalCompanion.sharedPlayerFacts.players.find(item => item.playerId === h.ids[2]).armorGained, 5);
  assert.equal(own.formalCompanion.sharedPlayerFacts.players.find(item => item.playerId === h.ids[3]).healthLost, 10);
  assert.ok(h.room().current.combatEvents.some(item => item.killerId === h.ids[2] && item.victimId === h.ids[3] && item.lethal));
  assert.equal(own.formalCompanion.connections.some(item => (item.playerId === h.ids[2] || item.playerId === h.ids[3]) && item.connected === true), false);
  const collectorView = (await h.view()).data.room.formalCompanion;
  assert.equal(collectorView.registrations.some(item => item.type === 'confirm_viper_target'), false);
  assert.doesNotMatch(JSON.stringify(collectorView), /evidenceFactIds|_journal|matched_hero_attack|actorEntityId/);
  const kills = h.room().current.combatEvents.length;
  assert.equal((await h.internal('room-facts', body)).status, 200);
  assert.equal(h.room().current.combatEvents.length, kills);
});

test('ordinary HTTP service keeps original settlement behavior and disables formal endpoints', async t => {
  const h = await fixture(t, false);
  assert.equal((await h.view()).data.room.formalCompanion, undefined);
  assert.equal((await h.complete(0, { requirementKey: 'none' })).status, 404);
  assert.equal((await h.internal('room-facts', {})).status, 404);
  h.room().current.rankings = [...h.ids];
  const finished = await h.request(`/api/rooms/${h.id}/actions`, { cookie: h.judge.cookie, token: h.judge.actor.token,
    body: { type: 'finish_game', revision: h.room().revision } });
  assert.equal(finished.status, 200); assert.equal(finished.data.room.phase, 'settlement');
  assert.equal(h.room().current.postgameSkipped, true);
});

test('formal demo HTTP returns shared controls and rejects an unowned companion action', async t => {
  const h = await fixture(t);
  const created = await h.request('/api/demo/rooms', { cookie: h.users[0].cookie, body: { mode: 'player' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.room.formalCompanion.simulated, true);
  const path = `/api/demo/rooms/${created.data.room.id}/companion`;
  const foreign = await h.request(path, { cookie: h.users[1].cookie, token: created.data.session.token, body: { type: 'review' } });
  assert.equal(foreign.status, 403);
  const own = await h.request(path, { cookie: h.users[0].cookie, token: created.data.session.token, body: { type: 'review' } });
  assert.equal(own.status, 403);
  assert.match(own.data.error, /结束|局后/);
});

test('formal public HTTP never serves a password form or accepts credentials before TLS', async t => {
  const h = await fixture(t);
  const wire = (path, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = httpRequest(h.origin + path, { method: body ? 'POST' : 'GET', headers: {
      ...headers, ...(body ? { 'content-type': 'application/json' } : {}) } }, res => {
      res.resume(); res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });
  const publicHeaders = { host: 'test.pinkyudeer.asia' };
  assert.equal((await wire('/auth.html', { headers: publicHeaders })).status, 308);
  assert.equal((await wire('/api/auth/login', { headers: publicHeaders, body: { name: 'test', password: 'not-a-secret' } })).status, 426);
  const forwarded = { ...publicHeaders, 'x-forwarded-proto': 'https' };
  assert.equal((await wire('/api/auth/login', { headers: forwarded, body: { name: 'test', password: 'not-a-secret' } })).status, 426);
  const secure = { ...forwarded, 'x-zoo-https-proxy': PROXY };
  assert.equal((await wire('/api/auth/me', { headers: secure })).status, 200);
  assert.equal((await wire('/internal/platform/v1/native-login', { headers: secure, body: {} })).status, 404);
});
