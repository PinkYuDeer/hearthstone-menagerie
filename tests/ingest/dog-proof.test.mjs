import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestDogProof } from '../../lib/ingest-dog-proof.mjs';
import { combatFreeze } from '../../lib/ingest-combat-common.mjs';
import { dogFixture, dogIds, dogUnit, signedDogCatalog } from './dog-proof-fixtures.mjs';

const edit = (f, callback) => { f.sources.forEach((source, index) => callback(source.summary.rounds[1], index, source)); return f.rebuild(); };
const board = (round, index) => round.combatOpenings[0].value[index ? 'friendlyBoard' : 'opponentBoard'];
const ownProtection = round => round.protections[0].value.players.find(row => row.playerId === 1);
const classify = options => dogFixture({ terminalRound: 1, rounds: [options] }).row().classification;

test('dog proof evaluates only approved stable actual dog subjects and can reuse one fixed snapshot after approval', () => {
  const f = dogFixture({ terminalRound: 1 }), request = f.room.current.skills[0], snapshot = f.snapshot, combatProof = f.combatProof;
  let calls = 0;
  const evaluate = () => evaluateIngestDogProof({ room: f.room, snapshot, combatProof,
    getVerifiedCardCatalog: build => { calls++; return f.catalogGetter(build); } });
  request.status = 'pending'; assert.deepEqual(evaluate().rounds, []); assert.equal(calls, 0);
  request.status = 'approved'; let proof = evaluate(); assert.equal(proof.rounds.length, 1);
  assert.equal(proof.rounds[0].playerId, dogIds[0]); assert.equal(proof.rounds[0].classification, 'proven_survival');
  request.kind = 'copy'; calls = 0; assert.deepEqual(evaluate().rounds, []); assert.equal(calls, 0);
  request.kind = 'use'; request.actorType = 'god'; f.room.current.god = { borrowedRoleId: 27, boundPlayerId: null, effectStartRound: 1 };
  assert.deepEqual(evaluate().rounds, []); assert.equal(calls, 0);
  f.room.current.god.boundPlayerId = dogIds[0]; proof = evaluate(); assert.equal(proof.rounds.length, 1);
  f.room.current.skills.push({ ...request, id: 'dog-also-native', actorType: 'player' });
  assert.equal(evaluate().rounds.length, 1, 'independent approved uses share the same actual player assessment');
});

test('dog signed exact-build catalog supports all 1–7 tavern and unit tiers at the lethal-potential boundary', () => {
  for (let tavernTier = 1; tavernTier <= 7; tavernTier++) for (let unit = 1; unit <= 7; unit++) {
    const f = dogFixture({ terminalRound: 1, rounds: [{ tavernTier, health: tavernTier + unit, board: [dogUnit(unit)] }] });
    assert.equal(f.row().classification, 'proven_survival', `tavern ${tavernTier}, unit ${unit}`);
    assert.equal(f.row().boardPotential, tavernTier + unit); assert.equal(f.scopes.plans.length, 1);
  }
});

test('dog potential life−1/life/life+1 uses opening health plus armor, never actual attack damage', () => {
  assert.equal(classify({ health: 11 }), 'proven_not_triggered');
  assert.equal(classify({ health: 10 }), 'proven_survival');
  assert.equal(classify({ health: 9 }), 'proven_survival');
  assert.equal(classify({ health: 4, armor: 6, outcome: 'loss', damage: 9, armorLost: 6 }), 'proven_survival');
  assert.equal(classify({ health: 1, armor: 9, outcome: 'loss', damage: 9, armorLost: 9 }), 'proven_survival');
  assert.equal(classify({ health: 10, damage: 99 }), 'proven_survival');
});

test('dog actual win, explicit tie and nonlethal actual loss survive; a real lethal loss cannot earn credit', () => {
  for (const options of [{ outcome: 'win' }, { outcome: 'tie' }, { outcome: 'loss', damage: 9 }])
    assert.equal(classify(options), 'proven_survival');
  assert.equal(classify({ outcome: 'loss', damage: 10, lethal: true }), 'proven_not_triggered');
  assert.equal(classify({ outcome: 'loss', damage: 10, lethal: false }), 'pending_evidence');
});

test('dog strict protection treats explicit immunity and opening ice block as negative, including a later consumed ice block', () => {
  assert.equal(classify({ immune: true }), 'proven_not_triggered');
  assert.equal(classify({ iceBlock: true, outcome: 'loss', damage: 0 }), 'proven_not_triggered');
  for (const field of ['immune', 'iceBlock', 'damageCapEnabled']) for (const unknown of [null, 'false']) {
    const f = dogFixture({ terminalRound: 1 });
    edit(f, round => { ownProtection(round)[field] = unknown; });
    assert.equal(f.row().classification, 'pending_evidence', `${field}: ${unknown}`); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog explicit damage cap bounds maximum potential and unknown cap never becomes disabled', () => {
  for (const [damageCap, expected] of [[9, 'proven_not_triggered'], [10, 'proven_survival'], [11, 'proven_survival']])
    assert.equal(classify({ damageCapEnabled: true, damageCap }), expected);
  const disabled = dogFixture({ terminalRound: 1 });
  edit(disabled, round => { ownProtection(round).damageCap = null; });
  assert.equal(disabled.row().classification, 'proven_survival');
  edit(disabled, round => { ownProtection(round).damageCapEnabled = true; });
  assert.equal(disabled.row().classification, 'pending_evidence');
});

test('dog explicit impossible cap and complete empty board prove negative without requiring unused card evidence', () => {
  const cap = dogFixture({ terminalRound: 1, rounds: [{ damageCapEnabled: true, damageCap: 9 }] });
  edit(cap, round => { round.combatOpenings = []; });
  assert.equal(cap.row().classification, 'proven_not_triggered');
  const empty = dogFixture({ terminalRound: 1, rounds: [{ board: [] }] }); empty.catalogGetter = () => null;
  edit(empty, round => { ownProtection(round).damageCapEnabled = null; round.buildObservations = []; });
  assert.equal(empty.row().classification, 'proven_not_triggered'); assert.equal(empty.row().boardPotential, 0);
  const below = dogFixture({ terminalRound: 1, rounds: [{ health: 11 }] });
  edit(below, round => { ownProtection(round).damageCapEnabled = null; });
  assert.equal(below.row().classification, 'proven_not_triggered');
});

test('dog missing or partial opponent board never means an observed empty board', () => {
  for (const change of [value => { delete value.opponentBoard; }, value => { value.opponentBoardComplete = false; },
    value => { value.opponentBoard = null; }, value => { value.opponentBoard = Array(1); }]) {
    const f = dogFixture({ mirror: false, terminalRound: 1 }); edit(f, round => change(round.combatOpenings[0].value));
    assert.equal(f.row().classification, 'pending_evidence'); assert.equal(f.scopes.evaluations[0].verdict.state, 'pending_evidence');
  }
});

test('dog relevant side requires 0–7 complete unique minion entities in PLAY with the real controller', () => {
  for (const change of [rows => { rows.push({ ...rows[0] }); }, rows => { rows[0].controller = 3; },
    rows => { rows[0].cardType = 'SPELL'; }, rows => { rows[0].zone = 'HAND'; },
    rows => { rows[0].definitionComplete = false; }, rows => { rows[0].entityId = 0; },
    rows => { delete rows[0].cardId; }, rows => { for (let i = 1; i < 8; i++) rows.push(dogUnit(7, i + 1)); }]) {
    const f = dogFixture({ terminalRound: 1 }); edit(f, (round, index) => change(board(round, index)));
    assert.equal(f.row().classification, 'pending_evidence'); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog ignores unrelated incomplete friendly boards and unrelated seven-player protection gaps', () => {
  const f = dogFixture({ mirror: false, terminalRound: 1 });
  edit(f, round => { const value = round.combatOpenings[0].value; value.friendlyBoardComplete = false; delete value.friendlyBoard; });
  assert.ok(f.snapshot.missing.some(item => item.reason === 'friendlyBoardComplete:unproven'));
  assert.ok(f.snapshot.missing.some(item => item.reason.includes('damageCap:missing')));
  assert.equal(f.row().classification, 'proven_survival');
});

test('dog exact server catalog supplies missing static metadata but not opposite explicit same-hash or log tiers', () => {
  const f = dogFixture({ terminalRound: 1 }); assert.equal(f.row().classification, 'proven_survival');
  edit(f, (round, index) => { board(round, index)[0].metadata = { gameBuild: f.catalog.build, catalogBuild: f.catalog.build,
    catalogSourceSha256: f.catalog.sourceSha256, tavernTierSource: 'catalog', tavernTier: 6 }; });
  assert.equal(f.row().classification, 'conflict'); assert.equal(f.scopes.plans.length, 0);
  const log = dogFixture({ terminalRound: 1 });
  edit(log, (round, index) => { board(round, index)[0].metadata = { tavernTierSource: 'log_tag', tavernTier: 6 }; });
  assert.equal(log.row().classification, 'conflict');
  edit(log, (round, index) => { board(round, index)[0].metadata.tavernTier = 7; });
  assert.equal(log.row().classification, 'proven_survival');
  edit(log, (round, index) => { board(round, index)[0].tags = { TECH_LEVEL: '0' }; });
  assert.equal(log.row().classification, 'pending_evidence');
});

test('dog unsigned, missing, rejected, wrong-build and invalid-revision catalog getters leave evidence pending', () => {
  for (const getter of [() => null, () => { throw new Error('signature rejected or revision rollback'); },
    f => structuredClone(f.catalog), f => combatFreeze({ ...f.catalog, build: '254477' }),
    f => combatFreeze({ ...f.catalog, revision: 0 }), f => combatFreeze({ ...f.catalog, payloadSha256: 'bad' })]) {
    const f = dogFixture({ terminalRound: 1 }); f.catalogGetter = () => getter(f); f.rebuild();
    assert.equal(f.row().classification, 'pending_evidence'); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog newly signed build 255791 works while absent card, null tier and tier8 never gain credit', () => {
  assert.equal(dogFixture({ catalog: signedDogCatalog({ build: '255791' }), terminalRound: 1 }).row().classification, 'proven_survival');
  for (const tiers of [[1], [null], [8]]) {
    const f = dogFixture({ catalog: signedDogCatalog({ tiers }), terminalRound: 1, rounds: [{ health: 1, board: [dogUnit(tiers[0] === 1 ? 7 : 1)] }] });
    assert.equal(f.row().classification, 'pending_evidence');
  }
});

test('dog build must be observed by the same primary source before the opening and remain unique', () => {
  for (const change of [round => { round.buildObservations = []; }, round => { round.buildObservations[0].seq = 17; },
    round => { round.buildObservations.push({ ...round.buildObservations[0], seq: 12,
      value: { ...round.buildObservations[0].value, build: '255791' } }); }]) {
    const f = dogFixture({ mirror: false, terminalRound: 1 }); edit(f, change);
    assert.notEqual(f.row().classification, 'proven_survival'); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog mirror boards reconcile card/tier/build multisets despite order and client entity IDs', () => {
  const f = dogFixture({ terminalRound: 1, rounds: [{ health: 10, board: [dogUnit(7), dogUnit(1, 2), dogUnit(1, 3)] }] });
  const digest = f.row().boardPotential;
  edit(f, (round, index) => { if (index) board(round, index).reverse().forEach((row, i) => { row.entityId = 100 + i; }); });
  assert.equal(f.row().classification, 'proven_survival'); assert.equal(f.row().boardPotential, digest);
  assert.equal(f.row().catalogDependencies[0].cards.length, 3);
  const roundDigest = f.row().evidenceDigest; f.sources.reverse(); f.rebuild(); assert.equal(f.row().evidenceDigest, roundDigest);
});

test('dog independent complete board, protection and tavern conflicts block all automatic plans', () => {
  for (const change of [round => { round.combatOpenings[0].value.friendlyBoard[0] = dogUnit(6, 50); },
    round => { ownProtection(round).immune = true; },
    round => { round.combatOpenings[0].value.players[1].tavernTier = 4; }]) {
    const f = dogFixture({ terminalRound: 1 }); change(f.sources[1].summary.rounds[1]); f.rebuild();
    assert.equal(f.row().classification, 'conflict'); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog source-local newer incomplete board and protection observations retire the older complete witness', () => {
  const f = dogFixture({ mirror: false, terminalRound: 1 }); const before = f.row().evidenceDigest;
  const round = f.sources[0].summary.rounds[1], correction = structuredClone(round.combatOpenings[0]);
  correction.seq = 17; correction.evidence.eventId = 'new-incomplete'; correction.value.opponentBoardComplete = false;
  round.combatOpenings.push(correction); f.rebuild();
  assert.equal(f.row().classification, 'pending_evidence'); assert.notEqual(f.row().evidenceDigest, before); assert.equal(f.scopes.plans.length, 0);
  const p = dogFixture({ mirror: false, terminalRound: 1 }), r = p.sources[0].summary.rounds[1];
  const newer = structuredClone(r.protections[0]); newer.seq = 17; newer.evidence.eventId = 'new-protection';
  newer.value.players[0].immune = null; r.protections.push(newer); p.rebuild();
  assert.equal(p.row().classification, 'pending_evidence');
});

test('dog strict setup quality and continuity gaps cannot borrow a later or unrelated protection boundary', () => {
  for (const change of [round => { round.protections[0].value.quality = 'complete'; },
    round => { round.protections[0].phase = 'recruit'; },
    round => { round.continuity = [{ ...round.protections[0], value: { reason: 'coverage_gap', appliesFromSeq: 13, appliesThroughSeq: 17 } }]; }]) {
    const f = dogFixture({ mirror: false, terminalRound: 1 }); edit(f, change);
    assert.equal(f.row().classification, 'pending_evidence'); assert.equal(f.scopes.plans.length, 0);
  }
});

test('dog ghost and actual death close negative applicability, while open round and unrelated identities remain pending', () => {
  assert.equal(classify({ ghost: true }), 'not_applicable');
  assert.equal(classify({ closed: false }), 'pending_evidence');
  const f = dogFixture({ terminalRound: 1 }); edit(f, (round, _index, source) => { source.summary.context.localRole = 'spectator'; });
  assert.equal(f.row().classification, 'pending_evidence');
});

test('dog missing-plan round digests bind changing unknown actual observations and immutable outputs never mutate room', () => {
  const f = dogFixture({ mirror: false, terminalRound: 1 }); const beforeRoom = JSON.stringify(f.room);
  edit(f, round => { round.battles[1].value.healthLost = null; }); const first = f.row().evidenceDigest;
  edit(f, round => { round.battles[1].value.armorLost = null; });
  assert.equal(f.row().classification, 'pending_evidence'); assert.notEqual(f.row().evidenceDigest, first);
  assert.equal(JSON.stringify(f.room), beforeRoom); assert.ok(Object.isFrozen(f.dogProof)); assert.ok(Object.isFrozen(f.row().dependencies));
  assert.throws(() => { f.row().classification = 'proven_survival'; }, TypeError);
});

test('dog snapshot scope, roster and base-proof snapshot identity must match the current room', () => {
  const f = dogFixture();
  for (const combatProof of [{ ...f.combatProof, snapshotRef: { digest: '0'.repeat(64) } },
    { ...f.combatProof, scope: { ...f.combatProof.scope, attemptId: 'other' } }]) {
    const result = evaluateIngestDogProof({ room: f.room, snapshot: f.snapshot, combatProof, getVerifiedCardCatalog: f.catalogGetter });
    assert.equal(result.rounds.length, 0); assert.ok(result.conflicts.length);
  }
  const none = evaluateIngestDogProof({ room: f.room, combatProof: f.combatProof });
  assert.deepEqual(none.missing, [{ reason: 'dog_snapshot_missing' }]); assert.equal(none.rounds.length, 0);
  assert.equal(f.row(1, dogIds[2]), undefined, 'unrelated seats have no dog assessment');
});

test('dog explicitly malformed tier metadata is not silently erased into a static-catalog fallback', () => {
  const f = dogFixture({ terminalRound: 1 });
  edit(f, (round, index) => { board(round, index)[0].metadata = { tavernTierSource: { invalid: true }, gameBuild: '255790' }; });
  assert.equal(f.row().classification, 'pending_evidence');
  assert.ok(f.row().missing.includes('dog_board_tier_metadata_invalid'));
});

test('dog mismatched payload round and explicit opening-life contradiction cannot prove a positive', () => {
  const wrongRound = dogFixture({ mirror: false, terminalRound: 1 });
  edit(wrongRound, round => { round.protections[0].value.round = 2; });
  assert.equal(wrongRound.row().classification, 'pending_evidence');
  const contradiction = dogFixture({ terminalRound: 1 });
  edit(contradiction, round => { ownProtection(round).health = 9; });
  assert.equal(contradiction.row().classification, 'conflict'); assert.equal(contradiction.scopes.plans.length, 0);
});
