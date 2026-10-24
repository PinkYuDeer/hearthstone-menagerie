import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFormalSharedPlayerEvidence, formalPlayerEvidenceStreams, sharedHeroAttackObservations,
  sharedInitialPlayerEvidenceForStreams } from '../lib/formal-shared-player-evidence.mjs';

const room = () => ({ id: 'room', roundNumber: 3, current: {}, players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Seat${i + 1}#100${i + 1}` })) });
const fact = (sequence, kind, data, gameRound = 2, phase = 'combat', sessionId = 'session') => ({ factId: `${sessionId}-${sequence}`, kind,
  payload: { sequence, kind, sessionId, gameRound, phase, data, historical: false } });
const player = (playerId, health, armor) => ({ playerId, heroEntityId: playerId * 100, health, armor });
const projection = (journal, extra = {}) => ({ ownerPlayerId: 'p1', boundSessionId: 'session', localGamePlayerId: 1,
  gameUuid: 'game-a', roomId: 'room', roundNumber: 3, bindings: { 1: 'p1', 2: 'p2', 3: 'p3' },
  identity: { status: 'verified' }, issues: [], _journal: journal, ...extra });
const project = streams => projectFormalSharedPlayerEvidence({ room: room(), projections: streams });
const changed = (sequence, id, before, after, source, gameRound = 2, phase = 'combat') => fact(sequence, 'player_changed',
  { playerId: id, before: player(id, ...before), after: player(id, ...after), source }, gameRound, phase);
const source = { kind: 'hero_attack', actorEntityId: 200, targetEntityId: 300, evidence: 'matched_hero_attack' };

test('one capture supplies third-party life, armor gains and explicit hero-attack direction without installing on either player', () => {
  const stream = projection([
    fact(1, 'player_snapshot', { boundary: 'round_start', players: [player(1, 30, 2), player(2, 22, 4), player(3, 8, 6)] }),
    changed(2, 2, [22, 4], [22, 11], null, 2, 'recruit'),
    fact(3, 'player_activity', { playerId: 2, action: 'gain_armor', fromValue: 4, toValue: 11, evidence: 'persistent_armor_increase' }, 2, 'recruit'),
    changed(4, 3, [8, 6], [8, 0], source), changed(5, 3, [8, 0], [-2, 0], source),
  ]);
  const before = structuredClone(stream), output = project([stream]);
  const p2 = output.players.find(item => item.playerId === 'p2'), p3 = output.players.find(item => item.playerId === 'p3');
  assert.equal(p2.armorGained, 7); assert.equal(p2.currentArmor, 4); // combat-start state is newer than recruit
  assert.equal(p3.healthLost, 10); assert.equal(p3.currentHealth, -2); assert.equal(p3.currentArmor, 0);
  const attacks = sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0]);
  assert.equal(attacks.length, 1); assert.equal(attacks[0].killerId, 'p2'); assert.equal(attacks[0].victimId, 'p3');
  assert.equal(attacks[0].damage, 16); assert.equal(attacks[0].lethal, true); assert.equal(attacks[0].damageComplete, false);
  assert.deepEqual(attacks[0].evidenceFactIds, ['session-4', 'session-5']);
  assert.equal(p3.complete, false); assert.equal(p3.scope, 'observed_at_least'); assert.deepEqual(stream, before);
});

test('life decreases, block associations, unknown actor entities and wrong source targets never invent killers', () => {
  for (const bad of [null, { ...source, kind: 'block_context' }, { ...source, evidence: 'guessed_pairing' },
    { ...source, actorEntityId: 999 }, { ...source, targetEntityId: 200 }]) {
    const stream = projection([fact(1, 'player_snapshot', { players: [player(2, 20, 4), player(3, 6, 0)] }), changed(2, 3, [6, 0], [0, 0], bad)]);
    assert.equal(sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0]).length, 0);
    assert.equal(project([stream]).players.find(item => item.playerId === 'p3').healthLost, 6);
  }
});

test('third-party attacks remain observable through the local elimination round, including later-arriving settlements', () => {
  const stream = projection([
    fact(1, 'player_snapshot', { players: [player(1, 10, 0), player(2, 20, 4), player(3, 6, 0)] }, 12),
    fact(2, 'player_outcome', { playerId: 1, eliminated: true, playState: 'LOST', finalPlacement: 4 }, 12),
    changed(3, 3, [6, 0], [-2, 0], source, 12),
    changed(4, 3, [6, 0], [-2, 0], source, 13),
  ]);
  const attacks = sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0]);
  assert.deepEqual(attacks.map(attack => [attack.gameRound, attack.killerId, attack.victimId]), [[12, 'p2', 'p3']]);
  assert.deepEqual(attacks[0].evidenceFactIds, ['session-3']);
});

const openingProjection = (armor = 0) => projection([], {
  bindings: Object.fromEntries(room().players.map((p, i) => [i + 1, p.id])),
  _journal: [fact(1, 'player_snapshot', { boundary: 'round_start',
    players: room().players.map((p, i) => player(i + 1, 30, i === 1 ? armor : 5)) }, 1, 'recruit')],
});

test('shared initial armor requires one complete first recruit boundary and keeps explicit zero', () => {
  for (const [boundary, gameRound, phase, expected] of [['initial', 5, 'recruit', null], ['round_start', 1, 'combat', null],
    ['round_start', 2, 'recruit', null], ['round_start', 1, 'recruit', 0]]) {
    const stream = openingProjection(), event = stream._journal[0].payload;
    event.gameRound = gameRound; event.phase = phase; event.data.boundary = boundary;
    assert.equal(project([stream]).players.find(item => item.playerId === 'p2').initialArmor, expected);
  }
  const empty = project([]).players[0];
  for (const field of ['currentHealth', 'currentArmor', 'initialArmor', 'armorGained', 'healthLost']) assert.equal(empty[field], null);
});

test('opening blood and armor ignore hero-selection transitions and reject missing, partial or contradictory full frames', () => {
  const stream = openingProjection();
  stream._journal.unshift(fact(2, 'player_snapshot', { boundary: 'initial', players: [player(2, 40, 20)] }, 0, 'hero_selection'));
  const opening = sharedInitialPlayerEvidenceForStreams(room(), formalPlayerEvidenceStreams(room(), [stream]));
  assert.equal(opening.complete, true);
  assert.deepEqual(opening.players.find(p => p.playerId === 'p2'), { playerId: 'p2', initialHealth: 30, initialArmor: 0,
    conflicts: [], evidenceFactIds: ['session-1'], ownerPlayerIds: ['p1'] });
  for (const mutate of [
    p => { p._journal[0].payload.data.players.pop(); },
    p => { delete p._journal[0].payload.data.players[4].health; },
    p => { delete p._journal[0].payload.data.players[4].armor; },
    p => { p._journal[0].payload.data.players[4].health = 0; },
    p => { p._journal[0].payload.data.players[4].armor = null; },
    p => { p._journal[0].payload.data.players[4].playerId = 1; },
    p => { p._journal[0].payload.data.quality = 'coverage_gap'; },
    p => { delete p.gameUuid; },
  ]) {
    const incomplete = openingProjection(); mutate(incomplete);
    const output = project([incomplete]);
    assert.equal(output.opening.complete, false, mutate.toString());
    assert.ok(output.players.every(p => p.initialArmor === null));
  }
  const halves = [openingProjection(), openingProjection()];
  halves[0]._journal[0].payload.data.players.splice(4);
  halves[1]._journal[0].payload.data.players.splice(0, 4);
  assert.equal(project(halves).opening.complete, false, 'partial frames cannot manufacture one complete opening');
  const other = openingProjection(2), output = project([openingProjection(), other]);
  assert.equal(output.opening.complete, false);
  assert.equal(output.players.find(p => p.playerId === 'p2').initialArmor, null);
  assert.ok(output.opening.conflicts.some(c => c.playerIds.includes('p2') && c.fields.includes('initialArmor')));
  const conflictingHealth = openingProjection(); conflictingHealth._journal[0].payload.data.players[1].health = 40;
  const untrustedOpening = project([openingProjection(), conflictingHealth]);
  assert.equal(untrustedOpening.opening.complete, false);
  assert.ok(untrustedOpening.players.every(p => p.initialArmor === null), 'uncertain opening blood cannot authorize a hawk declaration');
});

test('different client player IDs deduplicate totals and different sampling granularities do not inflate gains or loss', () => {
  const one = projection([changed(1, 2, [30, 0], [30, 6], null), changed(2, 3, [20, 0], [10, 0], null)]);
  const remap = fact => ({ ...fact, factId: `other-${fact.factId}`, payload: { ...fact.payload, sessionId: 'other', data: { ...fact.payload.data,
    playerId: fact.payload.data.playerId + 10,
    before: { ...fact.payload.data.before, playerId: fact.payload.data.playerId + 10 },
    after: { ...fact.payload.data.after, playerId: fact.payload.data.playerId + 10 } } } });
  const two = projection([changed(1, 2, [30, 0], [30, 3], null), changed(2, 2, [30, 3], [30, 6], null),
    changed(3, 3, [20, 0], [15, 0], null), changed(4, 3, [15, 0], [10, 0], null)].map(remap),
  { ownerPlayerId: 'p2', boundSessionId: 'other', localGamePlayerId: 12, bindings: { 11: 'p1', 12: 'p2', 13: 'p3' } });
  const output = project([one, two]);
  assert.equal(output.players.find(item => item.playerId === 'p2').armorGained, 6);
  assert.equal(output.players.find(item => item.playerId === 'p3').healthLost, 10);
  assert.equal(project([one, one]).players.find(item => item.playerId === 'p2').armorGained, 6);
});

test('current metric uses actual stage and explicit state transitions; unresolved same-stage and opening conflicts become null', () => {
  const snapshot = armor => openingProjection(armor);
  const conflict = project([snapshot(4), snapshot(5)]).players.find(item => item.playerId === 'p2');
  assert.equal(conflict.currentArmor, null); assert.equal(conflict.initialArmor, null);
  assert.deepEqual(conflict.conflicts, ['currentArmor', 'initialArmor']);
  const progressed = projection([fact(1, 'player_snapshot', { players: [player(2, 30, 4)] }), changed(2, 2, [30, 4], [30, 8], null)]);
  const stale = projection([fact(1, 'player_snapshot', { players: [player(2, 30, 4)] })]);
  assert.equal(project([stale, progressed]).players.find(item => item.playerId === 'p2').currentArmor, 8);
});

test('full BattleTag binding, UUID, room round, session, aliases and immutable fact identity guard shared evidence', () => {
  const make = () => projection([changed(1, 2, [30, 0], [30, 7], null)]);
  const participants = Object.fromEntries([1, 2, 3].map(id => [id, { gamePlayerId: id, roomPlayerId: `p${id}`, fullBattleTag: room().players[id - 1].name }]));
  const full = make(); full.participants = participants;
  assert.equal(project([full]).acceptedProjectionCount, 1);
  const partial = structuredClone(full); partial.participants[2].fullBattleTag = 'Seat2';
  const wrong = make(); wrong.roundNumber = 2;
  const foreign = make(); foreign._journal[0].payload.sessionId = 'foreign';
  const historical = make(); historical._journal[0].payload.historical = true;
  const duplicate = make(); duplicate._journal.push(structuredClone(duplicate._journal[0])); duplicate._journal[1].payload.data.after.armor = 99;
  assert.equal(project([partial, wrong, duplicate]).acceptedProjectionCount, 0);
  for (const stream of [foreign, historical]) assert.equal(project([stream]).players.find(item => item.playerId === 'p2').armorGained, null);
  const otherGame = make(); otherGame.gameUuid = 'game-b';
  assert.equal(project([make(), otherGame]).acceptedProjectionCount, 0);
  const aliased = make(); aliased._journal[0].payload.sessionId = 'continued'; aliased.aliasSessionIds = ['continued'];
  assert.equal(project([aliased]).players.find(item => item.playerId === 'p2').armorGained, 7);
  const gap = make(); gap._journal.push(fact(2, 'coverage_gap', { reason: 'incomplete' }));
  assert.equal(project([gap]).acceptedProjectionCount, 0);
});

test('persistent combat-copy source entities require an exact observed combat direction mapping', () => {
  const settlement = changed(3, 3, [8, 6], [-2, 0], { ...source, actorEntityId: 222, targetEntityId: 333,
    evidence: 'matched_persistent_hero_attack_settlement' });
  const stream = projection([fact(1, 'player_snapshot', { players: [player(2, 20, 4), player(3, 8, 6)] }), settlement]);
  assert.equal(sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0]).length, 0);
  stream._journal.splice(1, 0, fact(2, 'combat_result', { round: 2, localPlayerId: 2, opponentPlayerId: 3,
    attackerEntityId: 222, defenderEntityId: 333, outcome: 'win', damageApplied: 16, quality: 'partial',
    issues: ['log_local_binding'], source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }));
  stream.ownerPlayerId = 'p2'; stream.localGamePlayerId = 2;
  assert.equal(sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0])[0].killerId, 'p2');
});
