import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { until, whole } from '#server/engine/rules/kernel/windows.mjs';

// Read-only adapter contract inputs isolate projection propagation from room commands.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const known = value => ({ state: 'known', value, source: 'placement_projection', refs: [] });
const room = () => (observationInputRoom({ id: 'projected-facts', meta: { gameNumber: 2 }, players: ids.map(id => ({ id })),
  current: {   records: { decisions: { ...createDecisionRecords(), reportReviews: { ...createDecisionRecords().reportReviews, battleClaims: [{ id: 'armor', armorContext: JSON.stringify(['A', 'B', 12]), status: 'approved' }] } }, declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: { ...createFactRecords(), physicalPlacements: [...ids], eliminationRounds: { B: 12 },
      combatEvents: [{ id: 'late-kill', killerId: 'C', victimId: 'D', gameRound: 11, lethal: true }],
      battleClaims: [{ id: 'armor', playerId: 'A', gameRound: 12, metric: 'armored_win', armor: 4 }] }},     combatEvents: [], battleReports: [], damageReports: [] } }, { scope: { roomId: 'projected-facts', roomRound: 2, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }));
const projected = (facts, patch = {}) => facts.withProjection({
  placements: ids.map((playerId, index) => ({ playerId, outcome: known(index + 1) })),
  eliminations: [{ playerId: 'C', outcome: known(10) }], terminal: known(12), ...patch });

test('Placement fact projection: restricted readers and nested qualification → same board, deaths and endpoint, raw snapshot stays intact', () => {
  const saved = room(), before = structuredClone(saved), facts = createRoomFacts(saved), facade = projected(facts);
  assert.equal(facts.get('eliminationRound', { playerId: 'C' }).state, 'unknown');
  assert.equal(facade.restrict(['eliminationRound']).get('eliminationRound', { playerId: 'C' }).value, 10);
  assert.equal(facts.observe('kill', until(12)).items.length, 1);
  assert.equal(facade.restrict(['kill']).observe('kill', until(12)).items.length, 0);
  assert.equal(facade.get('kill', { id: 'late-kill' }).state, 'unknown');
  assert.equal(facade.withProjection({ terminal: known(9) }).get('game.terminal', { kind: 'rules' }).value, 9);
  assert.equal(facade.get('game.terminal', { kind: 'rules' }).value, 12);
  assert.deepEqual(saved, before);
});

test('Placement fact projection: armor nested board/terminal context → stale report excluded even when raw shape matches', () => {
  const facts = createRoomFacts(room());
  assert.equal(facts.observe('armor.terminal', whole()).items.length, 1);
  const terminalChanged = projected(facts, { terminal: known(10) });
  assert.equal(terminalChanged.observe('armor.terminal', whole()).items.length, 0);
  const boardChanged = projected(facts, { placements: ['B', 'A', ...ids.slice(2)]
    .map((playerId, index) => ({ playerId, outcome: known(index + 1) })) });
  assert.equal(boardChanged.restrict(['armor.terminal', 'game.terminal', 'placement.final'])
    .get('armor.terminal', { id: 'armor' }).state, 'unknown');
});

test('Placement fact projection: reports at death boundary remain valid, later observations of either participant do not score', () => {
  const saved = room(); saved.current.records.facts.combatEvents = [];
  setReportCases(saved, 'battleClaims', [10, 11].map(gameRound => ({
    claim: { id: `battle:${gameRound}`, playerId: 'A', opponentId: 'C', gameRound, outcome: 'win' },
    review: { id: `battle:${gameRound}`, status: 'approved' } })));
  const facts = projected(createRoomFacts(saved));
  assert.deepEqual(facts.observe('battle.result', until(12)).items.map(item => item.value.gameRound), [10]);
  assert.equal(projected(createRoomFacts(saved), { terminal: known(9) }).observe('battle.result', until(12)).items.length, 0);
});

test('Placement fact projection: rejected ghost death → a later real action revives, retained raw scalar cannot suppress it', () => {
  const saved = room(); saved.current.records.facts.eliminationRounds = { B: 12, D: 11 };
  saved.current.records.facts.combatEvents.push({ id: 'real-D', killerId: 'D', victimId: 'E', gameRound: 12, lethal: true });
  const facts = createRoomFacts(saved);
  assert.equal(facts.observe('kill', until(12)).items.some(row => row.value.id === 'real-D'), false);
  const cleaned = projected(facts, { eliminations: [{ playerId: 'C', outcome: known(10) },
    { playerId: 'D', outcome: { state: 'unknown', value: null, source: 'projection', reason: 'ghost_death_excluded' } }] });
  assert.deepEqual(cleaned.observe('kill', until(12)).items.map(row => row.value.id), ['real-D']);
});

test('Placement fact projection: manual damage entry attacker died earlier → no ghost damage; correction restores same entry', () => {
  const saved = room(); setReportCases(saved, 'damageClaims', [{ claim: { id: 'damage', playerId: 'A',
    skillRequestId: 'hedgehog-use', entries: [{ killerId: 'C', gameRound: 11, damage: 10 }] },
    review: { id: 'damage', status: 'approved' } }]);
  const facts = createRoomFacts(saved), read = facade => facade.restrict(['damage'], { requestId: 'hedgehog-use', subjectId: 'A' })
    .observe('damage', until(12), { playerId: 'A' });
  assert.equal(read(projected(facts)).items.length, 0);
  const restored = read(projected(facts, { eliminations: [{ playerId: 'C', outcome: known(12) }] }));
  assert.equal(restored.items.length, 1); assert.equal(restored.items[0].value.killerId, 'C');
  assert.equal(restored.items[0].refs[0].identity.reportId, 'damage');
  assert.equal(saved.current.records.facts.damageClaims[0].entries[0].damage, 10);
});
