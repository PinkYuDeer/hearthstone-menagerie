import test from 'node:test';
import assert from 'node:assert/strict';
import { supplementGolden } from '#scripts/dev/rules/fact-supplements.mjs';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';
import { createRoomFacts } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';

// R1.5 comparison integrity: controlled evidence must go through public actions,
// preserve the recorded expectation and never rewrite its original observation.
const golden = (kind, input) => ({ format: 'zoo-rules-golden-v1', kind, input,
  inputDigest: digest({ kind, input }), output: { recordedExpectation: true }, metadata: { testOnly: true } });
const observation = s => ({ kind: 'opponent.actual', key: { playerId: s.id(0), gameRound: 4 },
  value: { opponentId: s.id(1), ghost: false } });

test('R1.5 controlled supplement: public judge observation preserves original digest and expected result', () => {
  const s = sourceScenario('deer', 'native'), record = golden('skillNotices', structuredClone(s.room));
  const before = structuredClone(record), fact = observation(s);
  const enriched = supplementGolden(record, { facts: [fact], note: '受控对位假设，仅供对照' });
  assert.deepEqual(record, before);
  assert.deepEqual(enriched.output, before.output);
  assert.notEqual(enriched.inputDigest, before.inputDigest);
  assert.equal(enriched.inputDigest, digest({ kind: enriched.kind, input: enriched.input }));
  assert.deepEqual(enriched.metadata.controlledSupplement.facts, [fact]);
  assert.equal(enriched.metadata.controlledSupplement.originalInputDigest, before.inputDigest);
  assert.equal(enriched.metadata.controlledSupplement.synthetic, true);
  const result = createRoomFacts(enriched.input).get(fact.kind, fact.key);
  assert.equal(result.source, 'human');
  assert.deepEqual(result.value, { ...fact.value, ...fact.key });
  assert.equal(enriched.input.current.ruleFacts[0].history.length, 1);
  assert.equal(s.room.current.ruleFacts?.length ?? 0, 0);
});

test('R1.5 gate supplement updates command revision; stale digest, external observations and invalid facts are rejected', () => {
  const s = sourceScenario('deer', 'native');
  const input = { room: structuredClone(s.room), command: { type: 'finish_game', revision: s.room.revision },
    externalGuard: { configured: false }, externalProjections: { configured: false } };
  const record = golden('transition', input), supplement = { facts: [observation(s)], note: '受控门禁对照' };
  const enriched = supplementGolden(record, supplement);
  assert.equal(enriched.input.command.revision, enriched.input.room.revision);
  assert.equal(enriched.input.command.revision, record.input.command.revision + 1);
  assert.throws(() => supplementGolden({ ...record, inputDigest: 'tampered' }, supplement));
  const external = structuredClone(input); external.externalGuard.configured = true;
  assert.throws(() => supplementGolden(golden('transition', external), supplement));
  assert.throws(() => supplementGolden(record, { ...supplement, facts: [{ ...observation(s), source: 'ingest_auto' }] }));
  assert.throws(() => supplementGolden(record, { ...supplement,
    facts: [{ ...observation(s), value: { opponentId: 'outside-room', ghost: false } }] }));
  assert.equal(digest(record), digest(golden('transition', input)));
});

test('R1.5 saved sparse collaboration: fact supplementation cannot manufacture old notices or alter comparison expectations', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const use = declare(s, { targetId: s.id(1), gameRound: 3 });
  // Persisted-format boundary: historical golden snapshots may have no saved
  // collaboration. Restoring them must not turn a refresh into observed evidence.
  const input = structuredClone(s.room);
  delete input.current.skills.find(row => row.id === use.id).collaboration;
  const record = golden('skillNotices', input);
  const enriched = supplementGolden(record, { facts: [observation(s)], note: '稀疏旧记录的受控事实' });
  assert.deepEqual(enriched.input.current.skills, record.input.current.skills);
  for (const [key, value] of Object.entries(record.input.current))
    if (!['ruleFacts', 'ruleFactOperations'].includes(key)) assert.deepEqual(enriched.input.current[key], value, key);
});
