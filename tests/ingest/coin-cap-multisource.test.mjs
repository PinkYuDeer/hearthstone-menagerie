import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { applyIngestCoinCaps } from '../../lib/ingest-coin-cap.mjs';
import { context as baseContext, room as baseRoom } from './settlement-proof-fixtures.mjs';

function fixture() {
  const context = structuredClone(baseContext);
  context.gameUuid = 'agent-s1'; context.bindings = {}; context.sourceGameUuids = {}; context.sourceRosterAliases = {};
  context.players = context.players.map(player => ({ ...player, fullBattleTag: player.name }));
  const identities = Object.fromEntries(context.players.map((player, index) => [index + 1,
    { playerId: index + 1, fullBattleTag: index === 3 ? 'AlternateMember#5678' : player.fullBattleTag }]));
  const sources = context.players.map((player, index) => {
    const local = index + 1, id = `s${local}`, gameUuid = `agent-${id}`;
    context.sourceGameUuids[id] = gameUuid;
    context.bindings[id] = { 4: 'p4' };
    context.sourceRosterAliases[id] = { 4: 'AlternateMember#5678' };
    const reducer = createSourceReducer({ captureId: id, sourceContext: { gameUuid,
      gameType: 'friendly', localRole: 'player', localPlayerId: local, perspectiveOwner: local } });
    reducer.applyBatch([{ seq: 1, kind: 'coin_cap_snapshot', gameRound: 4, phase: 'recruit',
      visibility: 'owner_private', subjectPlayerId: local, evidence: { eventId: `${id}:1`, ownerPlayerId: local },
      payload: { playerId: local, coinCap: 10 + index, coinCapEvidence: 'battlegrounds_gold_cap:3148',
        stateQuality: 'observed_tag_state', trigger: 'tag_change', final: false } }]);
    const summary = reducer.getSummary();
    return { sourceId: id, accountId: player.accountId, summary: { ...summary, identities: structuredClone(identities) } };
  });
  const room = baseRoom(); room.workflowVersion = 2; room.formalCompanion.version = 2;
  room.formalCompanion.gameUuid = context.gameUuid;
  return { context, sources, room };
}

test('eight authenticated capture UUIDs retain every own private cap with a confirmed alternate-name member', () => {
  const { context, sources, room } = fixture();
  const snapshot = createRuleSnapshot({ context, sources });
  assert.equal(snapshot.sources.flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps)).length, 8);
  assert.equal(snapshot.missing.filter(row => row.section === 'coinCaps').length, 0);
  assert.equal(applyIngestCoinCaps(room, snapshot), true);
  assert.deepEqual(room.formalCompanion.coinCaps.map(row => [row.playerId, row.coinCap, row.state]),
    context.players.map((player, index) => [player.id, 10 + index, 'observed']));
  assert.equal(room.current.achievementReports?.length ?? 0, 0, 'live values do not create terminal approvals');
});

test('capture UUID alias and member binding never authorize another seat\'s private cap', () => {
  const { context, sources } = fixture();
  for (const change of [
    row => { row.accountId = 'a8'; },
    row => { delete row.summary.identities[8]; },
    row => { row.summary.rounds[4].coinCaps[0].ownerPlayerId = 8; },
    row => { row.summary.rounds[4].coinCaps[0].sourceContext.localRole = 'spectator'; },
  ]) {
    const invalid = structuredClone({ ...sources[1], summary: { ...sources[1].summary, claims: [] } });
    change(invalid);
    const snapshot = createRuleSnapshot({ context, sources: [invalid] });
    assert.equal(snapshot.sources.flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps)).length, 0);
  }
  const noBinding = { ...context, bindings: {} };
  const snapshot = createRuleSnapshot({ context: noBinding, sources });
  assert.deepEqual(snapshot.sources.slice(1).flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps)), []);
});
