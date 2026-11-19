import test from 'node:test';
import assert from 'node:assert/strict';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices, declare, rank, sourceScenario } from '#test/server/support/room.mjs';
import { evidenceGame } from '#test/server/support/ingest-animal-evidence.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { room, ids, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';

const page = (s, actor) => s.engine.getRoomPage(s.roomId, actor?.token).registrations.filter(row => row.id.startsWith('review:'));
const command = (rows, type) => {
  const row = rows.find(item => item.command?.type === type);
  assert.ok(row, `missing review ${type}`);
  return row;
};
const submit = (s, actor, row, input = {}) => s.act(row.command.type, { ...row.command.payload, ...input }, actor);
const sample = (name, row) => publicRoomSample(`post-review-${name}`, { registrations: [row] });
function open() {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  return s;
}

test('postgame: actual owner attests to a finite range, judge approves or returns, outsiders never receive the claim', () => {
  const s = open(), owner = s.players[6];
  declare(s, { targetId: s.id(2) }, 'native', 6);
  confirmOpenNotices(s);
  s.start();
  s.act('bind_god', { gameRound: 8, rankings: s.stored().players.map(row => row.id) });
  rank(s);
  confirmOpenNotices(s);
  s.act('finish_game');
  const required = command(page(s, owner), 'submit_postgame_combat_check');
  assert.equal(required.status, 'required');
  assert.ok(required.confirmation);
  assert.deepEqual(page(s, s.players[2]), []);
  assert.deepEqual(page(s), []);
  sample('postgame-owner-required', required);
  submit(s, owner, required);
  const waiting = page(s, owner).find(row => row.id === required.id);
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.command, null);
  sample('postgame-owner-waiting', waiting);
  const resolve = command(page(s, s.judge), 'resolve_postgame_combat_check');
  assert.deepEqual(resolve.form.properties.approved.enum, [true, false]);
  submit(s, s.judge, resolve, { approved: true });
  const done = page(s, owner).find(row => row.id === required.id);
  assert.equal(done.status, 'completed');
  sample('postgame-owner-completed', done);
  const withdraw = command(page(s, s.judge), 'review_combat_coverage');
  assert.equal(withdraw.command.payload.decision, 'withdraw');
  submit(s, s.judge, withdraw);
  assert.equal(command(page(s, owner), 'submit_postgame_combat_check').status, 'required');
});

test('sealed board conflicts identify both actual values; judge submission resolves exactly that candidate and hides raw evidence', () => {
  const engine = createTestEngine({ sessions: sessions(), rooms: { room: room() } });
  const read = token => engine.getRoomPage('room', token).registrations.filter(row => row.id.startsWith('review:source:'));
  const action = (type, payload) => engine.action('room', 'judge', { ...payload, type, revision: engine.roomRevision('room') });
  engine.reconcileRules('room', sealedBoard(engine.storedRoom('room'), [...ids].reverse()));
  action('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 4 }, value: {
    players: ids.map((playerId, place) => ({ playerId, place: place + 1, health: 30 })) }, operationId: 'page-review-manual-board-001' });
  const judge = read('judge'), row = command(judge, 'review_ingest_lion');
  assert.deepEqual(row.form.properties.decision.enum, ['use_current', 'keep', 'withdraw']);
  assert.match(row.form.description, /采集：.+人工：.+/u);
  assert.doesNotMatch(JSON.stringify(row), /source-account|ingest-interval|physical-source-/u);
  assert.deepEqual(read('player-A'), []);
  assert.deepEqual(read(null), []);
  action(row.command.type, { ...row.command.payload, decision: 'use_current' });
  assert.equal(read('judge').find(item => item.id === row.id).status, 'completed');
});

test('a real resource shortfall, decision and resulting execution penalty can be reviewed without leaking judge evidence', () => {
  const s = open();
  confirmOpenNotices(s);
  s.start();
  const q = declare(s, { gameRound: 1, effectiveRound: 2 }, 'native', 5);
  const who = s.id(1), scope = { requestId: q.id, playerId: who, gameRound: 2 };
  s.act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 }, operationId: 'review-final-round-001' });
  s.act('record_rule_fact', { kind: 'tavern.upgrade', key: { playerId: who, gameRound: 2 }, value: {
    upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false }, operationId: 'review-no-upgrade-001' });
  s.act('record_formal_upgrade_affordability', { ...scope, assessment: { upgradeCost: 10, availableCoins: 1, boardMinionCount: 1,
    handMinionCount: 1, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, canUpgrade: false }, acceptedCannotUpgrade: true });
  const afford = command(page(s, s.judge), 'review_formal_upgrade_affordability');
  assert.equal(afford.subject.playerId, who);
  submit(s, s.judge, afford, { acceptedCannotUpgrade: false });
  const penalty = command(page(s, s.judge), 'review_formal_execution_penalty');
  assert.match(penalty.form.description, /第2回合/);
  submit(s, s.judge, penalty, { active: false, note: '核对本局实际情况，撤回扣分' });
  assert.equal(page(s, s.judge).find(row => row.id === penalty.id).status, 'completed');
  for (const row of page(s, s.players[1])) assert.notEqual(row.id, penalty.id);
  sample('playing-judge-exception', afford);
});

test('a God borrowing panda gets the same simultaneous-elimination ruling on the judge page once bound; no player sees it', () => {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'panda' });
  confirmOpenNotices(s);
  s.start();
  assert.ok(!page(s, s.judge).some(row => row.command?.type === 'adjudicate_panda'), 'no ruling before the God is bound');
  s.act('bind_god', { gameRound: 8, rankings: s.stored().players.map(row => row.id) });
  const row = command(page(s, s.judge), 'adjudicate_panda');
  assert.equal(row.status, 'available');
  assert.match(row.command.payload.instanceId, /^symbiosis:/);
  for (const seat of [0, 7]) assert.ok(!page(s, s.players[seat]).some(item => item.id === row.id));
  sample('playing-judge-god-panda', row);
});

test('a passive placement ruling uses the actual grant and the form declared by that animal; it is optional and judge-only', () => {
  const s = sourceScenario('panda', 'native');
  s.start();
  const row = command(page(s, s.judge), 'adjudicate_panda');
  assert.equal(row.status, 'available');
  assert.equal(row.blocking, null);
  const recipients = row.form.properties.payload.properties.overrides.items.properties.playerId.enum;
  assert.ok(recipients.includes(s.id(1)) && !recipients.includes(s.id(0)));
  submit(s, s.judge, row, { payload: { simultaneousPlayerIds: [s.id(1)], overrides: [] } });
  const updated = page(s, s.judge).find(item => item.id === row.id);
  assert.equal(updated.status, 'completed');
  assert.deepEqual(updated.values.payload.simultaneousPlayerIds, [s.id(1)]);
  assert.equal(page(s, s.players[0]).some(item => item.id === row.id), false);
});


test('early end requires eight original results and an explicit confirmation before a reversible judge decision is shown', () => {
  const g = evidenceGame('deer');
  g.start();
  g.apply([{ kind: 'player_snapshot', gameRound: 1, phase: 'recruit', payload: { boundary: 'round_start', quality: 'observed_partial',
    players: g.ids.map((_, i) => ({ playerId: i + 1, placement: i + 1, health: 30 })) } }]);
  const read = () => g.engine.getRoomPage(g.roomId, g.judge.token).registrations.filter(row => row.command?.type === 'review_early_game_end');
  const act = (type, payload) => g.engine.action(g.roomId, g.judge.token, { type, ...payload, revision: g.engine.roomRevision(g.roomId) });
  assert.deepEqual(read(), []);
  for (const [i, playerId] of g.ids.entries()) act('rank', { playerId, rank: i + 1 });
  for (const playerId of g.ids.slice(1)) act('set_elimination_round', { playerId, gameRound: 6 });
  const [row] = read();
  assert.match(row.confirmation, /完整八人/);
  assert.equal(row.command.payload.gameRound, 6);
  act(row.command.type, row.command.payload);
  const [confirmed] = read();
  assert.equal(confirmed.status, 'completed');
  assert.equal(confirmed.command.payload.decision, 'withdraw');
  act(confirmed.command.type, confirmed.command.payload);
  assert.equal(read()[0].command.payload.decision, 'confirm');
});
