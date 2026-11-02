import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '../../services/ingest/source-reducer.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const captureId = 'game-views';
const event = (seq, kind, gameRound, payload, extra = {}) => ({ seq, kind, gameRound, payload,
  phase: gameRound ? 'recruit' : 'unknown', visibility: 'public',
  observedAt: `2026-11-02T13:${String(40 + Math.floor(seq / 60)).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')}Z`,
  evidence: { eventId: `${captureId}:${seq}` }, ...extra });
const context = (uuid, role = 'player', owner = 1) => ({ gameUuid: uuid,
  gameType: 'GT_BATTLEGROUNDS_FRIENDLY', localRole: role, localPlayerId: 1,
  perspectiveOwner: owner, isSpectating: role !== 'player' });
const players = health => Array.from({ length: 8 }, (_, id) => ({ playerId: id + 1,
  name: `View${id + 1}#1234`, account: { hi: '10', lo: String(100 + id) }, health }));
const cap = (seq, playerId, coinCap, final = false) => event(seq, 'coin_cap_snapshot', 1, {
  playerId, coinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148',
  trigger: final ? 'player_terminal:LOST' : 'tag_observed', stateQuality: 'observed_tag_state', final,
}, { visibility: 'owner_private', subjectPlayerId: playerId, evidence: { eventId: `${captureId}:${seq}`, ownerPlayerId: playerId } });
const ownGame = [
  event(1, 'game_started', null, { gameUuid: 'physical-own' }),
  event(2, 'session_context', null, context('physical-own')),
  event(3, 'identity_observed', 1, { players: players(30) }),
  event(4, 'player_snapshot', 1, { players: players(30) }),
  cap(5, 1, 13),
  event(6, 'round_changed', 2, { phase: 'recruit', round: 2 }),
  cap(7, 1, 18, true),
  event(8, 'game_ended', 2, { gameUuid: 'physical-own' }, { phase: 'complete' }),
];
const watchedGame = [
  event(9, 'game_started', null, { gameUuid: 'physical-watched' }),
  event(10, 'session_context', null, context('physical-watched', 'spectator', 2)),
  event(11, 'identity_observed', 1, { players: players(12) }),
  event(12, 'player_snapshot', 1, { players: players(12) }),
  cap(13, 2, 99),
  event(14, 'round_changed', 2, { phase: 'recruit', round: 2 }),
];
const all = [...ownGame, ...watchedGame];
const normalized = source => source.getGameViews().map(({ game, throughSeq, context, identities, rounds }) => ({
  game, throughSeq, context, identities, rounds,
}));

test('a later watched game preserves the original player view and its true terminal watermark without changing current summary', () => {
  const source = createSourceReducer({ captureId }); source.applyBatch(all);
  const [own, watched] = source.getGameViews();
  assert.equal(own.game.startSeq, 1); assert.equal(own.game.endSeq, 8); assert.equal(own.throughSeq, 8);
  assert.equal(own.game.uuid, 'physical-own'); assert.equal(own.context.localRole, 'player');
  assert.equal(own.context.perspectiveOwner, 1); assert.equal(own.identities[1].fullBattleTag, 'View1#1234');
  assert.equal(own.rounds[1].closed, true); assert.equal(own.rounds[1].claims.find(row => row.kind === 'player.health_observed').value, 30);
  const ownCap = source.getGameRound(own.game.startSeq, 1).coinCaps.at(-1);
  assert.equal(ownCap.value.coinCap, 18); assert.equal(ownCap.sourceContext.localRole, 'player');
  assert.equal(ownCap.sourceContext.perspectiveOwner, 1); assert.equal(ownCap.evidence.eventId, `${captureId}:7`);
  assert.equal(watched.game.startSeq, 9); assert.equal(watched.game.endSeq, 14); assert.equal(watched.throughSeq, 14);
  assert.equal(watched.context.localRole, 'spectator'); assert.equal(watched.context.perspectiveOwner, 2);
  assert.equal(source.getGameRound(9, 1).coinCaps[0].sourceContext.perspectiveOwner, 2);
  assert.equal(source.getSummary().game.startSeq, 9);
  assert.equal(source.getSummary().rounds[1].claims.find(row => row.kind === 'player.health_observed').value, 12);
  assert.equal(source.getGameRound(999, 1), null); assert.equal(source.getGameRound(1, 99), null);
});

test('game views are identical for a single batch, individual frames, split input and reordering across restart', () => {
  const baseline = createSourceReducer({ captureId }); baseline.applyBatch(all);
  const expected = normalized(baseline);
  for (const batches of [all.map(value => [value]), [all.slice(0, 6), all.slice(6, 10), all.slice(10)], [[...all].reverse()]]) {
    let source = createSourceReducer({ captureId });
    for (const batch of batches) {
      source.applyBatch(batch);
      source = createSourceReducer({ captureId, snapshot: source.snapshot() });
    }
    assert.deepEqual(normalized(source), expected);
  }
});

test('persisted historical rounds stay compact and reload only their physical game with original event-time owners', () => {
  const journal = [], loaded = [];
  const loadRoundEvents = round => { loaded.push(round); return journal.filter(event => (event.gameRound ?? 0) === round); };
  let source = createSourceReducer({ captureId, loadRoundEvents });
  for (const value of all) { journal.push(value); source.applyBatch([value]); }
  const saved = source.snapshot(), retained = saved.pastGames[0];
  assert(Object.values(retained.rounds).every(round => round.slim === true));
  assert(!Object.values(retained.rounds).some(round => Object.hasOwn(round, 'players') || Object.hasOwn(round, 'coinCaps')));
  source = createSourceReducer({ captureId, loadRoundEvents, snapshot: saved });
  const first = source.getGameRound(1, 1), count = loaded.length;
  assert.equal(first.coinCaps.at(-1).value.coinCap, 18);
  assert(first.coinCaps.every(record => record.seq <= 8 && record.ownerPlayerId === 1
    && record.sourceContext.localRole === 'player' && record.sourceContext.perspectiveOwner === 1));
  assert.equal(source.getGameRound(1, 1), first, 'only immutable historical rounds are cached');
  assert.equal(loaded.length, count);
  assert.equal(source.getGameRound(9, 1).coinCaps[0].value.coinCap, 99);
  assert.equal(source.getGameRound(9, 1).coinCaps[0].sourceContext.localRole, 'spectator');
  assert.deepEqual(source.getGameViews()[0], retained, 'full reads do not expand the saved compact view');
});

test('a resumed same-UUID session rejoins its original game without duplicate historical views', () => {
  const source = createSourceReducer({ captureId }); source.applyBatch(ownGame);
  source.applyBatch([event(9, 'game_started', null, {}), event(10, 'session_context', null, context('physical-own')),
    event(11, 'player_snapshot', 3, { players: players(10) })]);
  assert.equal(source.getSummary().game.startSeq, 1);
  assert.equal(source.getGameViews().length, 1); assert.equal(source.getGameViews()[0].throughSeq, 11);
  assert.equal(source.getGameRound(1, 1).coinCaps.at(-1).value.coinCap, 18);
  assert.equal(source.getGameRound(1, 3).players[1].latest.health, 10);
  const resumed = createSourceReducer({ captureId, snapshot: source.snapshot() });
  assert.deepEqual(normalized(resumed), normalized(source));
});

test('interruption resume and rollback cannot create, lose or leak a historical game view', () => {
  const source = createSourceReducer({ captureId }); source.applyBatch(ownGame);
  const before = normalized(source);
  source.begin(); source.applyBatch(watchedGame); assert.equal(source.getGameViews().length, 2);
  source.rollback(); assert.deepEqual(normalized(source), before);
  assert.throws(() => source.applyBatch([watchedGame[0], event(10, 'session_context', 1,
    { ...context('physical-watched'), appliesFromSeq: 10, appliesThroughSeq: 9 })]), /Invalid context correction/);
  assert.deepEqual(normalized(source), before);
  source.applyBatch([event(9, 'session_interrupted', 2, {}), event(10, 'game_started', 2, { gameUuid: 'physical-own' })]);
  assert.equal(source.getGameViews().length, 1); assert.equal(source.getSummary().game.startSeq, 1);
});

test('multiple genuinely new games keep separate bounded views and never append a later game’s records to an earlier one', () => {
  const source = createSourceReducer({ captureId }); source.applyBatch(all);
  source.applyBatch([event(15, 'game_started', null, { gameUuid: 'third-game' }),
    event(16, 'session_context', null, context('third-game')), event(17, 'identity_observed', 1, { players: players(40) })]);
  const views = source.getGameViews();
  assert.deepEqual(views.map(view => [view.game.startSeq, view.throughSeq]), [[1, 8], [9, 14], [15, 17]]);
  assert(source.getGameRound(1, 1).players[1].observations.every(row => row.seq <= 8));
  assert(source.getGameRound(9, 1).players[1].observations.every(row => row.seq >= 9 && row.seq <= 14));
  assert.equal(source.getSummary().identities[1].health, 40);
});

test('a bounded late role correction also invalidates cached historical private ownership across restart', () => {
  const journal = [...all];
  const options = { captureId, loadRoundEvents: round => journal.filter(value => (value.gameRound ?? 0) === round) };
  let source = createSourceReducer(options); source.applyBatch(all);
  assert.equal(source.getGameRound(1, 1).coinCaps[0].sourceContext.localRole, 'player');
  const correction = event(15, 'role_changed', 2, { after: 'spectator', appliesFromSeq: 2, appliesThroughSeq: 8 });
  journal.push(correction); source.applyBatch([correction]);
  assert.equal(source.getGameViews()[0].context.localRole, 'spectator');
  assert(source.getGameViews()[0].selfContexts.every(value => value.localRole === 'spectator'));
  assert(source.getGameRound(1, 1).coinCaps.every(value => value.sourceContext.localRole === 'spectator'));
  source = createSourceReducer({ ...options, snapshot: source.snapshot() });
  assert(source.getGameRound(1, 1).coinCaps.every(value => value.sourceContext.localRole === 'spectator'));
  assert.equal(source.getGameRound(9, 1).coinCaps[0].sourceContext.perspectiveOwner, 2);
});

test('an older checkpoint is rejected and journal replay recovers compact game views before the next checkpoint restart', async t => {
  const parent = workPath('tmp', 'tests', 'source-game-views'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'recovery-')), path = join(directory, 'ingest.sqlite');
  let store = createIngestStore({ path, sourceFactory: createSourceReducer, reducerVersion: 'source-v2-14' });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  store.createCapture({ captureId });
  store.appendFrame(captureId, { firstSeq: 1, lastSeq: all.at(-1).seq, events: all }); store.checkpoint(captureId); store.close();
  let recovered;
  const sourceFactory = options => (recovered = createSourceReducer(options));
  store = createIngestStore({ path, sourceFactory, reducerVersion: SOURCE_REDUCER_VERSION });
  assert(store.recovery[0].issues.some(issue => issue.code === 'checkpoint_rejected'));
  assert.equal(store.recovery[0].replayedThrough, 14);
  assert.deepEqual(recovered.getGameViews().map(view => [view.game.startSeq, view.throughSeq]), [[1, 8], [9, 14]]);
  assert.equal(recovered.getGameRound(1, 1).coinCaps.at(-1).value.coinCap, 18);
  store.checkpoint(captureId); store.close();
  store = createIngestStore({ path, sourceFactory, reducerVersion: SOURCE_REDUCER_VERSION });
  assert.equal(store.recovery[0].throughSeq, 14); assert.equal(store.recovery[0].issues.length, 0);
  assert.equal(recovered.getGameRound(1, 1).coinCaps.at(-1).value.coinCap, 18);
});
