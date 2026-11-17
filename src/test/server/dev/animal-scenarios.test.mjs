import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_TIMING_ANIMALS, COMMAND_TIMING_AT, COMMAND_TIMING_TOKEN,
  commandTimingSpecimen } from '#test/server/dev/fixtures/command-timing.mjs';
import { orderedReplayAnimals, replayGodAnimal, refreshPreviewGodAnimal }
  from '#test/server/dev/fixtures/animal-scenarios.mjs';

test('独立回放房保持原八动物优先顺序与剩余输入顺序，预览God选择不变', () => {
  const first = ['deer', 'weasel', 'mouse', 'cat', 'rabbit', 'fox', 'spider', 'mandarin-duck'];
  const input = ['bear', 'fox', 'koi', 'deer', 'lion'];
  const before = [...input];
  assert.deepEqual(orderedReplayAnimals(input), [...first, 'bear', 'koi', 'lion']);
  assert.deepEqual(input, before);
  assert.equal(replayGodAnimal, 'bear');
  assert.equal(refreshPreviewGodAnimal, 'koi');
});

test('显式命令夹具保持四个原样本的名次、死亡与专属观察，调用间不共享可变输入', () => {
  assert.deepEqual(COMMAND_TIMING_ANIMALS, ['elephant', 'pufferfish', 'rooster', 'skunk']);
  const samples = COMMAND_TIMING_ANIMALS.map(key => commandTimingSpecimen(key, 'fixture-rules'));
  for (const [index, sample] of samples.entries()) {
    const key = COMMAND_TIMING_ANIMALS[index];
    assert.equal(sample.id, `timing-${key}`);
    assert.equal(sample.meta.phase, 'settlement');
    assert.equal(sample.meta.createdAt, COMMAND_TIMING_AT);
    assert.equal(sample.roster.creator.sessionToken, COMMAND_TIMING_TOKEN);
    assert.equal(sample.current.records.draft.rulesVersion, 'fixture-rules');
    assert.equal(sample.current.records.draft.picks.A, key);
    assert.deepEqual(declarationUses(sample).find(row => row.id === 'deer-source').payload, { targetId: 'A' });
    assert.equal(declarationUses(sample).find(row => row.id === 'deer-source').animalKey, 'deer');
    const before = structuredClone(sample);
    const another = commandTimingSpecimen(key, 'fixture-rules');
    assert.deepEqual(another, before);
    another.current.records.decisions.scoreNotes.A = 'isolated mutation';
    assert.deepEqual(sample, before);
  }
  assert.deepEqual(samples[0].current.records.facts.physicalPlacements, ['B', 'C', 'D', 'E', 'F', 'A', 'G', 'H']);
  assert.equal(samples[0].current.records.facts.eliminationRounds.A, 16);
  assert.deepEqual(samples[0].current.records.facts.entries.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'A').value, { gameRound: 16 });
  assert.deepEqual(samples[1].current.records.facts.physicalPlacements, ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(samples[1].current.records.facts.eliminationRounds.A, 8);
  const board = samples[1].current.records.facts.entries.find(fact => fact.kind === 'board.recruitStart');
  assert.equal(board.key.gameRound, 9);
  assert.deepEqual(board.value.players.map(player => player.playerId), ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(board.value.players.at(-1).health, 0);
  assert.deepEqual(samples[2].current.records.facts.physicalPlacements, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.equal(samples[2].current.records.facts.eliminationRounds.H, 10);
  assert.equal(samples[2].current.records.facts.battleClaims[0].metric, 'armored_win');
  assert.equal(samples[2].current.records.facts.battleClaims[0].armor, 3);
  assert.deepEqual(declarationUses(samples[3]).find(row => row.id === 'main-skunk').payload, { targetId: 'A' });
  assert.equal(declarationUses(samples[3]).find(row => row.id === 'main-skunk').submittedPhase, 'pre');
});
