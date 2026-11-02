import assert from 'node:assert/strict';
import { settlementHttpFixture, animalRole, outcome } from './settlement-http-fixture.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { roleForSkill, calcSettlement } from '../../lib/skills.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';

const FILLER = ['小猫', '兔子', '狐狸', '小猫', '兔子', '狐狸', '小猫', '兔子'];
const bases = [9, 7, 6, 5, 4, 3, 2, 1];

/** Dedicated eight-source HTTP flow. The shared fixture only supplies isolated
 * runtime/bootstrap and controlled draw/config. No domain proof is assigned. */
export async function pufferfishHttpFixture(t, { mode = 'native', roles, declarations,
  godAnimal = null, godPayload, godHost = 7, websiteOptions = {} } = {}) {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const owner = god ? godHost : copied ? 1 : 0;
  const selected = roles ?? (god && !copied ? FILLER : copied && !god
    ? ['河豚', 'parrot', ...FILLER].slice(0, 8) : ['河豚', ...FILLER].slice(0, 8));
  const g = await settlementHttpFixture(t, { animal: '河豚', roles: selected, start: false, websiteOptions,
    captureGameUuid: index => `agent-settlement-capture-${index + 1}`,
    declarations: ids => [...(copied && !god ? [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] : []),
      ...(declarations?.(ids) ?? [])] });
  if (god || godAnimal) {
    g.room().settings.godWorkflowVersion = 2;
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole(godAnimal ?? (copied ? 'parrot' : '河豚')) });
    if (god && copied) await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
    if (godPayload) await g.action(g.judge, 'request_god_skill', { payload: godPayload(g.ids) });
    await g.approve(); await g.acknowledge();
  }
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room()).waitingIds });
  Object.assign(g, { mode, owner, godHost, health: Array(8).fill(30), completedRound: 0,
    physicalDeaths: {}, physicalRanks: {}, pufferFrames: [] });
  g.pufferUse = (index = owner, actorType = god ? 'god' : 'player') => g.room().current.skills.findLast(row =>
    row.kind !== 'copy' && row.playerId === g.ids[index] && (actorType === 'god' ? row.actorType === 'god' : row.actorType !== 'god')
    && roleForSkill(g.room(), row) === animalRole('河豚'));
  g.pufferReviews = () => (g.room().current.ingestCombatReviews ?? []).filter(row =>
    row.status === 'pending' && row.logicalKey.startsWith('puffer:'));
  g.pufferReview = (row, decision = 'use_current', actor = g.judge, expected = 200) => g.action(actor,
    'review_ingest_combat_evidence', { reviewId: row.id, evidenceDigest: row.evidenceDigest,
      decision, note: '复核八来源实际攻击后的即时完整榜单' }, expected);
  g.pufferStatus = async (index = 0) => {
    const source = g.sources[index];
    const response = await fetch(`${g.ingestOrigin}/ingest/v2/status`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${source.token}` },
      body: JSON.stringify({ captureId: source.captureId }) });
    const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
  };
  if (god || godAnimal) {
    await pufferQuietThrough(g, 8);
    if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god',
      { playerId: g.ids[godHost], gameRound: 8, alivePlayerIds: g.ids });
  }
  assert.equal(g.pufferUse()?.status, 'approved');
  assert.equal(g.pufferUse().playerId, g.ids[owner]);
  return g;
}

export function pufferRows(g, { health = g.health, order = g.ids } = {}) {
  const ordered = order.map(index => typeof index === 'number' ? g.ids[index] : index);
  return g.ids.map((id, index) => ({ playerId: index + 1, name: g.actors[index].name,
    fullBattleTag: g.actors[index].name, health: health[index], armor: 0, tavernTier: 5,
    placement: ordered.indexOf(id) + 1 }));
}
function result(local, opponent, value = 'tie', { damage = 0, lethal = false } = {}) {
  return { kind: 'combat_result', phase: 'combat', payload: { localPlayerId: local + 1,
    opponentPlayerId: opponent + 1, outcome: value, pairingScope: 'actual_participant_result',
    healthLost: damage, armorLost: 0, damageApplied: damage, lethal, ghost: false,
    quality: 'observed_partial', issues: [], source: value === 'tie'
      ? { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' }
      : { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } } };
}
function pairing(local, opponent, rows) {
  return { kind: 'combat_pairing', phase: 'combat', payload: { localPlayerId: local + 1,
    opponentPlayerId: opponent + 1, ghost: false, pairingScope: 'scheduled_at_combat_boundary',
    boundary: 'scheduled_at_combat_boundary', players: rows } };
}
async function deliver(g, source, events, { split = false } = {}) {
  const frames = [];
  if (split) for (const event of events) frames.push(await g.send(source, [event]));
  else if (events.length) frames.push(await g.send(source, events));
  g.pufferFrames.push(...frames); return frames;
}

export async function pufferQuietThrough(g, through) {
  if (through <= g.completedRound) return [];
  const frames = [], rows = pufferRows(g), from = g.completedRound + 1;
  for (const source of g.sources) {
    const inputs = [], opponent = source.i % 2 ? source.i - 1 : source.i + 1;
    for (let round = from; round <= through; round++) inputs.push(
      { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
      { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary: 'round_start', players: rows } },
      { ...pairing(source.i, opponent, rows), gameRound: round }, { ...result(source.i, opponent), gameRound: round });
    frames.push(...await deliver(g, source, inputs));
  }
  g.completedRound = through; await g.drain(); return frames;
}

export async function pufferRecruit(g, round, { drain = true, reverse = false } = {}) {
  const frames = [], rows = pufferRows(g), sources = reverse ? [...g.sources].reverse() : g.sources;
  for (const source of sources.filter(row => g.health[row.i] > 0)) frames.push(...await deliver(g, source, [
    { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
    { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary: 'round_start', players: rows } },
  ]));
  g.completedRound = Math.max(g.completedRound, round); if (drain) await g.drain(); return frames;
}

export async function pufferBoard(g, { victim = g.owner, source = victim, round = 10,
  order = g.ids, health = g.health, boundary = 'lethal_combat', phase = 'combat',
  missing = false, drain = true, split = false } = {}) {
  const frames = await deliver(g, g.sources[source], [{ kind: 'player_snapshot', gameRound: round, phase,
    payload: { boundary, victimPlayerId: victim + 1, players: pufferRows(g, { order, health }).slice(0, missing ? 7 : 8) } }], { split });
  if (drain) await g.drain(); return frames;
}

/** Relevant actual results and all independent peers are source-authenticated.
 * The post-attack board is a semantic frame, never a website registration. */
export async function pufferAttack(g, { victim = g.owner, killer = victim === 4 ? 5 : 4,
  round = 10, rank = 8, order = g.ids, boardHealth, board = true, boardFirst = false,
  missingBoard = false, boundary = 'lethal_combat', start = true, peers = true,
  reverse = false, split = false, drain = true } = {}) {
  const frames = [], startHealth = [...g.health], rows = pufferRows(g);
  if (start) frames.push(...await pufferRecruit(g, round, { drain: false, reverse }));
  const pairs = [[victim, killer]], rest = g.sources.filter(source => startHealth[source.i] > 0
    && ![victim, killer].includes(source.i)).map(source => source.i);
  if (peers) {
    while (rest.length > 1) pairs.push([rest.shift(), rest.shift()]);
    assert.equal(rest.length, 0, 'this fixture supplies explicit actual pairs for each peer');
  }
  const after = boardHealth ?? startHealth.map((value, index) => index === victim ? 0 : value);
  const sources = (reverse ? [...g.sources].reverse() : g.sources).filter(source =>
    [victim, killer].includes(source.i) || peers && startHealth[source.i] > 0);
  for (const source of sources) {
    const pair = pairs.find(value => value.includes(source.i)); assert(pair);
    const opponent = pair.find(index => index !== source.i), lethal = pair.includes(victim);
    const inputs = [{ ...pairing(source.i, opponent, rows), gameRound: round }];
    const snapshot = { kind: 'player_snapshot', gameRound: round, phase: 'combat', payload: {
      boundary, victimPlayerId: victim + 1, players: pufferRows(g, { health: after, order }).slice(0, missingBoard ? 7 : 8) } };
    if (source.i === victim && board && boardFirst) inputs.push(snapshot);
    inputs.push({ ...result(source.i, opponent, lethal ? source.i === victim ? 'loss' : 'win' : 'tie',
      { damage: lethal ? 30 : 0, lethal }), gameRound: round });
    if (source.i === victim && board && !boardFirst) inputs.push(snapshot);
    if (source.i === victim) inputs.push(outcome(g, victim, rank, round, round));
    frames.push(...await deliver(g, source, inputs, { split }));
  }
  g.health[victim] = 0; g.physicalDeaths[victim] = round; g.physicalRanks[victim] = rank;
  g.completedRound = Math.max(g.completedRound, round);
  if (drain) await g.drain(); return frames;
}

export async function pufferTerminal(g, { round = g.completedRound, order,
  reverse = false, drain = true } = {}) {
  const ranked = Object.entries(g.physicalRanks).map(([index, rank]) => [g.ids[Number(index)], rank]);
  const physical = order ?? Array(8).fill(null);
  if (!order) {
    for (const [id, rank] of ranked) physical[rank - 1] = id;
    const remaining = g.ids.filter(id => !physical.includes(id));
    for (let index = 0; index < 8; index++) if (!physical[index]) physical[index] = remaining.shift();
  }
  const health = g.ids.map(id => physical[0] === id ? 30 : 0), frames = [];
  for (const source of reverse ? [...g.sources].reverse() : g.sources) {
    const rank = physical.indexOf(g.ids[source.i]) + 1, death = rank === 1 ? null : g.physicalDeaths[source.i] ?? round;
    frames.push(...await deliver(g, source, [
      { kind: 'player_snapshot', gameRound: round, phase: 'complete', payload: {
        boundary: 'game_end', quality: 'complete', players: pufferRows(g, { health, order: physical }), complete: true } },
      outcome(g, source.i, rank, death, round),
      { kind: 'game_ended', gameRound: round, phase: 'complete', payload: { gameUuid: source.gameUuid } },
    ]));
  }
  if (drain) await g.drain(); return frames;
}

export function pufferState(g) {
  return structuredClone({ rankings: g.room().current.rankings, phase: g.room().phase,
    kills: effectiveCombatEvents(g.room()), pre: g.room().current.pufferfishPreRankings,
    automatic: g.room().current.pufferfishAutomaticEliminations, additional: g.room().current.pufferfishAdditionalEliminations });
}

export async function pufferFinalize(g, expectedOrder, skillScores = {}) {
  assert.deepEqual(g.room().current.rankings, expectedOrder.map(index => g.ids[index]));
  if (g.room().phase === 'playing') await g.action(g.judge, 'finish_game');
  const readiness = postgamePreparation(g.room());
  assert.deepEqual(readiness.waitingIds, [], JSON.stringify(readiness));
  assert.equal(readiness.pendingCount, 0, JSON.stringify(readiness));
  assert.equal(readiness.settlementReady, true, JSON.stringify({ readiness,
    puffer: g.room().current.ingestCombatLedger?.proof?.pufferfish,
    reviews: g.room().current.ingestCombatReviews, settlementReviews: g.room().current.ingestSettlementReviews,
    formalReviewKinds: [...new Set((g.room().formalCompanion?.reviews ?? []).map(row => row.kind))] }));
  if (g.room().phase === 'postgame') await g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room().phase, 'settlement');
  const expected = calcSettlement(g.room()).results, actual = g.room().current.skillResults;
  for (const [rankIndex, index] of expectedOrder.entries()) {
    const row = actual.find(value => value.playerId === g.ids[index]); assert(row);
    assert.equal(row.rank, rankIndex + 1); assert.equal(row.baseScore, bases[rankIndex]);
    assert.equal(row.skillScore, skillScores[index] ?? 0); assert.equal(row.penaltyScore, 0);
    assert.equal(row.finalScore, bases[rankIndex] + (skillScores[index] ?? 0));
    assert.equal(expected.find(value => value.playerId === row.playerId).finalScore, row.finalScore);
  }
  const before = structuredClone(actual); await g.action(g.judge, 'confirm_settlement');
  const history = g.room().rounds[0]; assert(history.confirmedAt);
  const fields = rows => rows.toSorted((a, b) => a.rank - b.rank).map(row => Object.fromEntries(['playerId', 'rank', 'baseScore', 'skillScore',
    'penaltyScore', 'finalScore', 'trace'].map(key => [key, row[key]])));
  assert.deepEqual(fields(history.results), fields(before));
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds); assert.deepEqual(history.rankings, expectedOrder.map(index => g.ids[index]));
  const own = g.pufferUse(); assert.equal(history.skills.find(row => row.id === own.id).playerId, g.ids[g.owner]);
  for (const copy of history.skills.filter(row => row.kind === 'copy')) {
    assert.equal(copy.executionConfirmed, undefined);
    assert(!history.battleReports.some(row => row.skillRequestId === copy.id));
    assert(!history.combatEvents.some(row => row.skillRequestId === copy.id));
  }
  return history;
}
