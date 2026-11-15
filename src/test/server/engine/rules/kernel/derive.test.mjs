import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, createCommandDeriver, RULE_SET } from '#server/engine/rules/index.mjs';

// Pure kernel input represents persisted choices; no runtime cache is assembled (§N.1.3).
const input = id => ({ id, revision: 1, roundNumber: 1,
  players: [{ id: 'A' }], current: { records: { decisions: createDecisionRecords(),  draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks: { A: 'bear' } }, declarations: createDeclarationRecords() , facts: { ...createFactRecords(), eliminationRounds: {} }},
    skills: [], rankings: []} });

test('derive §1.7: persisted choices → immutable instances and empty later-stage outputs', () => {
  const room = input('one'), before = structuredClone(room), result = derive(RULE_SET, room);
  assert.equal(result.instances[0].animalKey, 'bear');
  assert.equal(result.instances[0].definition.key, 'bear');
  assert.deepEqual(result.effects, []); assert.deepEqual(result.obligations, []);
  assert.equal(result.timeline.finalRound().state, 'unknown');
  assert.throws(() => result.instances[0].subject = 'other', TypeError);
  assert.throws(() => result.records.declarations.push({}), TypeError);
  assert.deepEqual(room, before);
});

test('derive §1.7: same command and revision → reused projection; distinct rooms → distinct projection', () => {
  const run = createCommandDeriver(RULE_SET), room = input('one'), first = run(room);
  assert.equal(run(room), first);
  const other = run(input('two'));
  assert.notEqual(other, first);
  assert.equal(other.instances[0].animalKey, 'bear');
  room.revision++;
  assert.notEqual(run(room), first);
  assert.notEqual(createCommandDeriver(RULE_SET)(room), run(room));
});

test('derive §1.7: input changed between commands → next command reads the new facts', () => {
  const room = input('one'), before = createCommandDeriver(RULE_SET)(room);
  room.current.records.draft.picks.A = 'mouse';
  const after = createCommandDeriver(RULE_SET)(room);
  assert.equal(before.instances[0].animalKey, 'bear');
  assert.equal(after.instances[0].animalKey, 'mouse');
});
