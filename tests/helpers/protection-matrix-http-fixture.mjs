import assert from 'node:assert/strict';
import { settlementHttpFixture, animalRole, finalOutcomes, prepare, confirm } from './settlement-http-fixture.mjs';
import { hawkHttpFixture, hawkRound, hawkPick } from './hawk-http-fixture.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { roleForSkill } from '../../lib/skills.mjs';

export const orderedSources = (g, reverse = false) => reverse ? [...g.sources].reverse() : g.sources;
export function assertProtectionAliases(g) {
  assert.equal(g.sources.length, 8);
  assert.equal(new Set(g.sources.map(source => source.gameUuid)).size, 8);
  assert(g.sources.every(source => source.gameUuid === `agent-settlement-capture-${source.i + 1}`));
}
export async function assertProtectionSeal(g, { hawk = false } = {}) {
  // The paginated global reader caps at 1000 events; split frames can exceed
  // that. Read this room's actual sealed history rather than its first page.
  const seals = g.runtime.ingest.store.readRoomEventsForRoom(g.roomId);
  const marker = seals.filter(event => event.type === 'rule_snapshot').at(-1); assert(marker);
  const snapshot = hawk ? g.room().current.ingestHawkLedger.snapshot
    : g.runtime.ingest.store.getRuleSnapshot(marker.value.snapshotId);
  assert.equal(snapshot.roomId, g.roomId); assert.equal(snapshot.sources.length, 8);
  assert.match(snapshot.digest, /^[a-f0-9]{64}$/);
  for (const source of snapshot.sources) {
    const own = g.sources.find(item => item.captureId === source.sourceId); assert(own);
    assert(source.throughSeq > 0 && source.throughSeq <= own.seq);
    const observed = source.rounds.flatMap(round => round.players);
    assert(observed.length > 0); assert(observed.every(row => row.proof.eventId && row.sourceContext.gameUuid === own.gameUuid));
  }
  assert(seals.some(event => event.type === 'rule_snapshot'));
  if (hawk) {
    assert(seals.some(event => event.type === 'rule_snapshot' && event.value.digest === snapshot.digest));
    assert.equal(g.db.prepare('SELECT COUNT(*) AS n FROM ingest_rule_evidence WHERE digest=?').get(snapshot.digest).n, 1);
  }
  else {
    const accepted = Object.values(g.room().current.ingestSettlementLedger.acceptedFacts.lethalBoards);
    assert(accepted.some(row => row.status === 'accepted' && row.evidenceRefs.length > 0));
    assert(g.room().current.combatEvents.some(row => row.ingestPufferfishTrigger && row.ingestPufferfish?.state === 'active'));
  }
}

/** Only draw/configuration are controlled. Every declaration, binding and
 * battle/board comes through the authenticated current HTTP routes. */
export async function protectionPufferFixture(t, { roles, declarations = () => [], god = null } = {}) {
  const g = await settlementHttpFixture(t, { animal: '河豚', roles, declarations, start: false,
    captureGameUuid: index => `agent-settlement-capture-${index + 1}` });
  if (god) {
    g.room().settings.godWorkflowVersion = 2;
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole(god === 'copied-bear' ? 'parrot' : god) });
    if (god === 'copied-bear') await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[1] } });
    if (god === 'skunk') await g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
    await g.approve(); await g.acknowledge();
  }
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room()).waitingIds });
  Object.assign(g, { owner: 0, completedRound: 0, health: Array(8).fill(30), physicalDeaths: {}, physicalRanks: {}, pufferFrames: [] });
  g.pufferUse = (index = 0) => g.room().current.skills.findLast(row => row.playerId === g.ids[index]
    && row.actorType !== 'god' && row.kind !== 'copy' && roleForSkill(g.room(), row) === animalRole('河豚'));
  g.bindProtectionGod = async () => {
    if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god', { playerId: g.ids[7], gameRound: 8, alivePlayerIds: g.ids });
    assert.equal(g.room().current.god.boundPlayerId, g.ids[7]);
  };
  g.uploadRequired = async () => {
    const source = g.sources[0], response = await fetch(`${g.ingestOrigin}/ingest/v2/status`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${source.token}` },
      body: JSON.stringify({ captureId: source.captureId }) });
    assert.equal(response.status, 200); return (await response.json()).webState.uploadRequired;
  };
  assertProtectionAliases(g); assert.equal(g.pufferUse().status, 'approved'); return g;
}

export async function protectionHawkFixture(t, { layers, reverse = false } = {}) {
  const g = await hawkHttpFixture(t, { start: false, target: 6, armor: [10, 0, 0, 0, 30, 0, 20, 0],
    roles: ['苍鹰', 'skunk', 'parrot', '小猫', 'bear', '兔子', '狐狸', '小猫'] });
  const declareNative = async () => {
    await g.action(g.actors[1], 'request_skill', { payload: { targetId: g.ids[6] } }); await g.approve();
  };
  const declareCopy = async () => {
    await g.action(g.actors[2], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[1] } }); await g.approve();
    await g.action(g.actors[2], 'request_skill', { payload: { mode: 'use', targetId: g.ids[6] } }); await g.approve();
  };
  const declareGod = async () => {
    g.room().settings.godWorkflowVersion = 2;
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole('skunk') });
    await g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[6] } }); await g.approve();
  };
  const declarations = [declareNative, declareCopy, ...(layers === 3 ? [declareGod] : [])];
  for (const declare of reverse ? declarations.toReversed() : declarations) await declare();
  await g.acknowledge();
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room()).waitingIds });
  g.through = async through => {
    for (let round = g.completedRound + 1; round <= through; round++)
      await hawkRound(g, round, { sources: orderedSources(g, reverse), drain: false });
    await g.drain();
  };
  await g.through(layers === 3 ? 8 : 1);
  if (layers === 3) {
    if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god', { playerId: g.ids[7], gameRound: 8, alivePlayerIds: g.ids });
    assert.equal(g.room().current.god.boundPlayerId, g.ids[7]);
  }
  assertProtectionAliases(g); return g;
}

export async function protectionHawkPicks(g, round, owner, reverse = false) {
  const source = g.sources[owner], events = [1, 2, 3].map(choiceId => hawkPick(g, source, round,
    { owner, choiceId: `${owner}:${choiceId}` })), frames = [];
  if (reverse) for (const event of events) frames.push(await g.send(source, [event]));
  else frames.push(await g.send(source, events));
  await g.drain(); return frames;
}

export async function protectionHawkFinalize(g, reverse = false) {
  await g.through(12); await finalOutcomes(g, { sources: orderedSources(g, reverse) }); await g.acknowledge();
  const readiness = postgamePreparation(g.room());
  assert.deepEqual(readiness.waitingIds, [], JSON.stringify(readiness)); assert.equal(readiness.pendingCount, 0);
  await prepare(g); return confirm(g);
}
