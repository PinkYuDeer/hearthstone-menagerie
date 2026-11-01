import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuleSnapshot, RULE_SNAPSHOT_EXTRACTION_REVISION } from '../../services/ingest/rule-snapshot.mjs';
import { context, event, source, snapshot } from './settlement-proof-fixtures.mjs';

const result = (change = {}) => ({ round: 2, localPlayerId: 1, opponentPlayerId: 2, quality: 'observed',
  outcome: 'win', healthLost: 5, armorLost: 10, damageApplied: 15, lethal: false, issues: [],
  pairingScope: 'actual_participant_result', attackerEntityId: 11, defenderEntityId: 22,
  attackValue: 30, damageCap: 15, source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
  perspective: { isSpectating: false, watchedPlayerId: null, source: 'local_player' }, ...change });
const combat = (seq = 1, change = {}, extra = {}) => event(seq, 'combat_result', 2, result(change), { phase: 'combat', ...extra });
const rows = value => value.sources.flatMap(source => source.rounds.flatMap(round => round.sections.combatResults));
const raw = events => {
  const value = source(events), { reducer: _reducer, ...input } = value;
  return structuredClone(input);
};
const fromRaw = value => createRuleSnapshot({ context, sources: [value] });

test('rev5 reads the real battles storage and keeps only mapped combat proof fields', () => {
  assert.equal(RULE_SNAPSHOT_EXTRACTION_REVISION, 5);
  const value = result({ kind: 'FAKE_KIND', raw: 'PRIVATE_RAW', hand: ['PRIVATE_HAND'],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result', actorName: 'PRIVATE_NAME', actorCardId: 'PRIVATE_CARD' },
    perspective: { isSpectating: false, watchedPlayerId: 2, source: 'local_player', watchedAccount: 'PRIVATE_ACCOUNT' } });
  const fixed = snapshot([source([combat(1, value)])]), row = rows(fixed)[0];
  assert.equal(row.value.kind, 'combat_result');
  assert.deepEqual([row.playerId, row.value.localPlayerId, row.value.opponentPlayerId], ['p1', 'p1', 'p2']);
  assert.deepEqual(row.value.source, { kind: 'hero_attack', evidence: 'observed_hero_attack_result' });
  assert.equal(Object.hasOwn(row.value, 'perspective'), false, 'current SourceReducer compact omits payload perspective');
  const supplied = raw([combat()]); supplied.summary.rounds[2].battles[0].value.perspective = value.perspective;
  assert.deepEqual(rows(fromRaw(supplied))[0].value.perspective,
    { isSpectating: false, watchedPlayerId: 'p2', source: 'local_player' });
  assert.deepEqual(row.missing, []);
  assert.doesNotMatch(JSON.stringify(fixed), /PRIVATE_|FAKE_KIND|"hand"|"raw"/);
  assert.equal(row.proof.eventId, 's1:1');
  assert.deepEqual(fixed.sources[0].rounds[0].sectionCoverage.combatResults, { observed: 1, accepted: 1 });
  assert.equal(fixed.missing.some(item => item.section === 'combatResults' && item.reason === 'section_missing'), false);
});

test('empty battles is observed empty while missing battles is explicit missing evidence', () => {
  const input = raw([event(1, 'round_changed', 2, { round: 2 })]);
  assert.deepEqual(fromRaw(input).sources[0].rounds[0].sectionCoverage.combatResults, { observed: 0, accepted: 0 });
  delete input.summary.rounds[2].battles;
  const fixed = fromRaw(input);
  assert.deepEqual(fixed.sources[0].rounds[0].sectionCoverage.combatResults, { observed: null, accepted: 0 });
  assert.ok(fixed.missing.some(item => item.section === 'combatResults' && item.reason === 'section_missing'));
});

test('unknown and absent actual losses remain incomplete observations rather than zero or tie', () => {
  for (const mutate of [value => { value.healthLost = null; }, value => { delete value.armorLost; },
    value => { value.outcome = 'unknown'; }, value => { value.damageApplied = -1; },
    value => { value.lethal = null; }, value => { delete value.issues; }]) {
    const payload = result(); mutate(payload);
    const row = rows(snapshot([source([event(1, 'combat_result', 2, payload, { phase: 'combat' })])]))[0];
    assert.ok(row.missing.includes('actual:unproven'));
    assert.notEqual(row.value.outcome, 'tie');
    if (!Object.hasOwn(payload, 'armorLost')) assert.equal(Object.hasOwn(row.value, 'armorLost'), false);
    if (payload.healthLost === null) assert.equal(row.value.healthLost, null);
    if (payload.damageApplied < 0) assert.equal(Object.hasOwn(row.value, 'damageApplied'), false);
  }
});

test('source kind and exact evidence control positive actual, prevented zero, and explicit empty-board tie', () => {
  for (const change of [
    { source: { kind: 'player_changed', evidence: 'observed_hero_attack_result' } },
    { source: { kind: 'hero_attack', evidence: 'attack_value' } },
    { source: null }, { source: { kind: 'hero_attack' } },
    { healthLost: 4 }, { phase: 'recruit' },
    { healthLost: 0, armorLost: 0, damageApplied: 0 },
    { outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0 },
  ]) {
    const { phase, ...payload } = change;
    const row = rows(snapshot([source([combat(1, payload, phase ? { phase } : {})])]))[0];
    assert.ok(row.missing.includes('actual:unproven'), JSON.stringify(change));
  }
  for (const [outcome, proof] of [['win', { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' }],
    ['tie', { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' }]]) {
    const row = rows(snapshot([source([combat(1, { outcome, source: proof, healthLost: 0, armorLost: 0, damageApplied: 0 })])]))[0];
    assert.deepEqual(row.missing, []); assert.equal(row.value.damageApplied, 0);
  }
});

test('real Core ghost absence remains absent, and explicit ghost or null never proves real-player actual', () => {
  const core = rows(snapshot([source([combat()])]))[0];
  assert.equal(Object.hasOwn(core.value, 'ghost'), false); assert.deepEqual(core.missing, []);
  for (const ghost of [null, true]) {
    const row = rows(snapshot([source([combat(1, { ghost })])]))[0];
    assert.equal(row.value.ghost, ghost); assert.ok(row.missing.includes('actual:unproven'));
  }
});

test('event-time primary authorization and original proof are required for combat records', () => {
  const original = raw([combat()]);
  for (const mutate of [input => { input.accountId = 'a2'; },
    input => { input.summary.rounds[2].battles[0].sourceContext.localRole = 'spectator'; },
    input => { input.summary.rounds[2].battles[0].sourceContext.perspectiveOwner = null; },
    input => { input.summary.rounds[2].battles[0].value.localPlayerId = 2; },
    input => { input.summary.rounds[2].battles[0].sourceContext.gameUuid = 'other-game'; },
    input => { input.summary.rounds[2].battles[0].seq = 2; },
    input => { input.summary.rounds[2].battles[0].evidence = {}; }]) {
    const input = structuredClone(original); mutate(input);
    assert.equal(rows(fromRaw(input)).length, 0);
  }
  original.summary.context = { localRole: 'spectator' };
  assert.equal(rows(fromRaw(original)).length, 1, 'current view cannot replace valid event-time authorization');
});

test('mirror source keeps the same actual loser losses without flipping or double attributing amounts', () => {
  const mirrored = combat(1, { localPlayerId: 2, opponentPlayerId: 1, outcome: 'loss' });
  const fixed = snapshot([source([combat()]), source([mirrored], 's2', 2)]), values = rows(fixed);
  assert.deepEqual(values.map(row => row.value.outcome), ['win', 'loss']);
  assert.deepEqual(values.map(row => [row.value.healthLost, row.value.armorLost, row.value.damageApplied]), [[5, 10, 15], [5, 10, 15]]);
  assert.equal(fixed.conflicts.filter(issue => issue.section === 'combatResults').length, 0);
});

test('combat setup retains same-event mapped life and armor, omits identity and latest-row fields', () => {
  const setup = event(1, 'board_snapshot', 2, { round: 2, localPlayerId: 1, opponentPlayerId: 2, quality: 'complete',
    trigger: 'combat_setup_complete', friendlyBoard: [], opponentBoard: [], friendlyBoardComplete: true,
    opponentBoardComplete: true, players: [{ playerId: 1, health: 20, armor: 0, tavernTier: 3, name: 'PRIVATE_NAME' },
      { playerId: 2, health: 21, armor: null, accountHi: 'PRIVATE_ACCOUNT' }] },
  { phase: 'combat', visibility: 'owner_private', evidence: { eventId: 's1:1', ownerPlayerId: 1 } });
  const fixed = snapshot([source([setup])]), row = fixed.sources[0].rounds[0].sections.combatOpenings[0];
  assert.deepEqual(row.value.players, [{ playerId: 'p1', health: 20, armor: 0, tavernTier: 3 }, { playerId: 'p2', health: 21, armor: null }]);
  assert.ok(row.missing.includes('players.1.armor:unknown'));
  assert.doesNotMatch(JSON.stringify(fixed), /PRIVATE_|"accountHi"/);
  for (const players of [null, [null], [{ playerId: 99, health: 30 }], [{ playerId: 1 }, { playerId: 1 }]]) {
    const altered = raw([setup]); altered.summary.rounds[2].combatOpenings[0].value.players = players;
    const result = fromRaw(altered).sources[0].rounds[0].sections.combatOpenings[0];
    assert.ok(result.missing.some(reason => reason.startsWith('players')));
  }
});

test('combat extraction is deterministic, detached, immutable and retains same-event contradictions', () => {
  const original = raw([combat()]), fixed = fromRaw(original);
  original.summary.rounds[2].battles[0].value.healthLost = 999;
  assert.equal(rows(fixed)[0].value.healthLost, 5);
  assert.throws(() => { rows(fixed)[0].value.source.kind = 'fake'; }, TypeError);
  const input = raw([combat()]), different = structuredClone(input.summary.rounds[2].battles[0]);
  different.value.healthLost = 6; different.value.damageApplied = 16;
  input.summary.rounds[2].battles.push(different);
  const first = fromRaw(input); input.summary.rounds[2].battles.reverse();
  assert.equal(fromRaw(input).digest, first.digest);
  assert.equal(rows(first).length, 2);
  assert.ok(first.conflicts.some(issue => issue.section === 'combatResults' && issue.reason === 'observation_conflict'));
});
