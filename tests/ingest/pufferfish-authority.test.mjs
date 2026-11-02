import test from 'node:test';
import assert from 'node:assert/strict';
import { pufferfishHttpFixture as fixture, pufferQuietThrough, pufferAttack,
  pufferBoard, pufferTerminal, pufferFinalize, pufferState } from '../helpers/pufferfish-http-fixture.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { pufferfishDeathEvents } from '../../lib/skills.mjs';
import { ROLE_NAMES } from '../../lib/skills.mjs';
import { applyIngestCombatLedger } from '../../lib/ingest-combat-ledger.mjs';
import { applyIngestCombatRecord } from '../../lib/ingest-combat-adapter.mjs';

const kill = g => effectiveCombatEvents(g.room()).find(row => row.victimId === g.ids[g.owner]);
const registration = g => g.room().current.ingestCombatLedger.registrations[`puffer:${g.ids[g.owner]}`];
const confirmKill = g => g.action(g.judge, 'record_combat', {
  killerId: g.ids[4], victimId: g.ids[g.owner], gameRound: 10, lethal: true,
  note: '只核对真实击杀，不核定河豚触发时榜单',
});
async function suspended(g) {
  assert.equal(effectiveCombatEvents(g.room()).length, 1, 'the independently confirmed kill remains effective');
  assert.equal(kill(g).ingestPufferfishTrigger, undefined);
  assert.equal(kill(g).ingestPufferfish.state, 'suspended');
  assert.equal(g.room().current.pufferfishPreRankings, undefined);
  assert.equal(g.room().phase, 'playing');
  assert.notEqual((await g.pufferStatus()).webState.uploadRequired, false);
}

test('C-PA01 confirming the actual kill does not certify its independent causal trigger board', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g);
  const eventId = kill(g).id; await confirmKill(g);
  assert.equal(kill(g).id, eventId); assert.equal(kill(g).ingestCombat.authority, 'human');
  assert.equal(kill(g).ingestPufferfish.authority, 'ingest_auto');
  assert.equal(registration(g).manual, undefined, 'a kill-only action owns no puffer annotation');
  await pufferBoard(g, { order: [2, 1, 3, 4, 5, 6, 7, 0] }); await suspended(g);
  assert.equal(kill(g).id, eventId); assert.equal(kill(g).ingestCombat.authority, 'human');
  const stale = structuredClone(g.pufferReviews()[0]); assert(stale?.canUseCurrent);
  await pufferBoard(g, { order: [3, 2, 1, 4, 5, 6, 7, 0] });
  const current = g.pufferReviews()[0]; assert(current?.canUseCurrent);
  assert.notEqual(current.evidenceDigest, stale.evidenceDigest);
  const before = pufferState(g); await g.pufferReview(stale, 'use_current', g.judge, 409);
  assert.deepEqual(pufferState(g), before);
  await g.pufferReview(current);
  assert.equal(kill(g).ingestPufferfish.authority, 'human');
  assert.equal(kill(g).ingestCombat.authority, 'human');
  const stable = pufferState(g); await g.restart(); await g.replay(g.pufferFrames);
  assert.deepEqual(pufferState(g), stable);
  await pufferTerminal(g); await pufferFinalize(g, [3, 2, 1, 4, 5, 6, 7, 0]);
});

test('C-PA02 an already human-confirmed kill still accepts its first reliable automatic trigger board', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g, { board: false });
  const eventId = kill(g).id; await confirmKill(g);
  assert.equal(kill(g).ingestCombat.authority, 'human');
  assert.equal(kill(g).ingestPufferfishTrigger, undefined);
  assert.equal(pufferfishDeathEvents(g.room()).length, 0, 'a formal human kill alone proves no actual blast boundary');
  assert.equal(g.room().current.pufferfishPlayerId, undefined, 'no explosion state may exist before a board is proven or ordered');
  assert.equal(g.room().current.pufferfishPreRankings, undefined);
  assert.equal(g.room().phase, 'playing');
  assert.notEqual((await g.pufferStatus()).webState.uploadRequired, false);
  await pufferBoard(g, { order: [2, 1, 3, 4, 5, 6, 7, 0] });
  assert.equal(kill(g).id, eventId); assert.equal(effectiveCombatEvents(g.room()).length, 1);
  assert.equal(kill(g).ingestPufferfish.state, 'active');
  assert.equal(kill(g).ingestPufferfish.authority, 'ingest_auto');
  assert.equal(g.room().phase, 'postgame');
  assert.equal((await g.pufferStatus()).webState.uploadRequired, false);
  const stable = pufferState(g); await g.restart(); await g.replay(g.pufferFrames);
  assert.deepEqual(pufferState(g), stable);
  await pufferTerminal(g); await pufferFinalize(g, [2, 1, 3, 4, 5, 6, 7, 0]);
});

test('C-PA03 a real judge blast-order action keeps its own authority through later automatic board corrections', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g, { board: false });
  const order = [2, 1, 3, 4, 5, 6, 7, 0];
  await g.action(g.judge, 'record_pufferfish_order', { rankings: order.map(index => g.ids[index]) });
  assert.equal(kill(g).ingestPufferfishManualTrigger, true);
  assert.deepEqual(g.room().current.pufferfishPreRankings, order.map(index => g.ids[index]));
  await pufferBoard(g, { order: [3, 2, 1, 4, 5, 6, 7, 0] });
  assert.deepEqual(g.room().current.rankings, order.map(index => g.ids[index]));
  assert.equal(registration(g).manual, true); assert.equal(g.pufferReviews().length, 0);
  const stable = pufferState(g); await g.restart(); await g.replay(g.pufferFrames);
  assert.deepEqual(pufferState(g), stable);
  await pufferTerminal(g); await pufferFinalize(g, order);
});

test('C-PA04 withdrawing a current trigger review leaves a durable independent human tombstone', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g); await confirmKill(g);
  const eventId = kill(g).id;
  await pufferBoard(g, { order: [2, 1, 3, 4, 5, 6, 7, 0] });
  const review = g.pufferReviews()[0]; assert(review?.canUseCurrent);
  await g.pufferReview(review, 'withdraw'); await suspended(g);
  assert.equal(kill(g).ingestPufferfish.authority, 'human');
  assert.equal(registration(g).manual, true); assert.equal(registration(g).withdrawn, true);
  await pufferBoard(g, { order: [3, 2, 1, 4, 5, 6, 7, 0] }); await suspended(g);
  assert.equal(g.pufferReviews().length, 0, 'an automatic replay cannot ask to overwrite a human withdrawal');
  await g.restart(); await g.replay(g.pufferFrames); await suspended(g);
  assert.equal(kill(g).id, eventId); assert.equal(kill(g).ingestCombat.authority, 'human');
  assert.equal(kill(g).ingestPufferfish.authority, 'human');
  assert.equal(pufferfishDeathEvents(g.room()).length, 0);
  await g.action(g.judge, 'finish_game', {}, 409);
});

/** Controlled capability contract for an otherwise unreachable stale persisted
 * attempt. All live authority, actual ranks and history are covered above. */
function priorScope({ missingRecord = false } = {}) {
  const oldScope = { roomId: 'puffer-scope', roomRound: 1, attemptId: 'old-attempt', gameUuid: 'old-game' };
  const ids = Array.from({ length: 8 }, (_, index) => `scope-player-${index}`);
  const event = { id: 'scope-kill', killerId: ids[4], victimId: ids[0], gameRound: 10, lethal: true,
    ingestCombat: { state: 'active', authority: 'human', scopeKey: JSON.stringify(oldScope), logicalKey: `kill:${ids[0]}` },
    ingestPufferfish: { state: 'active', authority: 'ingest_auto', scopeKey: JSON.stringify(oldScope), evidenceDigest: 'old-proof' },
    ingestPufferfishTrigger: { gameRound: 10, evidenceDigest: 'old-proof', alivePlayerIds: ids.slice(1),
      players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: index ? 30 : 0 })) } };
  const room = { id: oldScope.roomId, roundNumber: 1, phase: 'playing', workflowVersion: 2, rounds: [],
    players: ids.map((id, index) => ({ id, seat: index + 1 })),
    formalCompanion: { roomRound: 1, gameUuid: 'new-game' },
    current: { companionAttemptId: 'new-attempt', skills: [{ id: 'scope-use', kind: 'use', status: 'approved',
      roleId: ROLE_NAMES.indexOf('河豚'), playerId: ids[0], payload: {} }],
      combatEvents: missingRecord ? [] : [event], ingestCombatReviews: [],
      ingestCombatLedger: { version: 1, scope: oldScope, migrations: {}, evaluations: [], registrations: {
        [`kill:${ids[0]}`]: { logicalKey: `kill:${ids[0]}`, recordType: 'combat', recordId: event.id, manual: true },
        [`puffer:${ids[0]}`]: { logicalKey: `puffer:${ids[0]}`, recordType: 'combat', recordId: event.id,
          appliedPlan: { targetLogicalKey: `kill:${ids[0]}`, annotation: { pufferfishTrigger: event.ingestPufferfishTrigger } } },
      } } } };
  const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
  const ctx = { room: () => room, refresh: () => {}, domain: () => assert.fail('scope retirement must not create a new kill') };
  const drain = () => applyIngestCombatLedger({ room: ctx.room,
    action: payload => applyIngestCombatRecord(ctx, payload, fail) });
  return { room, event, drain };
}

test('C-PA05 a new attempt invalidates and retires an old automatic trigger even when its real kill belongs to a human', () => {
  const g = priorScope();
  assert.equal(pufferfishDeathEvents(g.room).length, 0, 'a stale active automatic marker cannot become a current blast');
  const before = structuredClone(g.event.ingestCombat), result = g.drain();
  assert.equal(result.actions.length, 1, 'only the independent automatic puffer annotation is retired');
  assert.equal(g.event.ingestPufferfish.state, 'suspended');
  assert.equal(g.event.ingestPufferfish.authority, 'ingest_auto');
  assert.equal(g.event.ingestPufferfishTrigger, undefined);
  assert.deepEqual(g.event.ingestCombat, before, 'retirement cannot withdraw or seize the human kill');
  assert.equal(effectiveCombatEvents(g.room).length, 1);
  assert.equal(g.drain().actions.length, 0, 'an idle repeat cannot revive or retire the same annotation twice');
  const restored = JSON.parse(JSON.stringify(g.room));
  assert.equal(pufferfishDeathEvents(restored).length, 0);
  assert.equal(effectiveCombatEvents(restored).length, 1);
});

test('C-PA06 retiring a persisted puffer registration with an already removed real kill is harmless', () => {
  const g = priorScope({ missingRecord: true });
  assert.doesNotThrow(() => g.drain());
  assert.equal(effectiveCombatEvents(g.room).length, 0);
  assert.equal(g.drain().actions.length, 0);
});
