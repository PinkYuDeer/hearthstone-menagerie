import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import { stored } from '#test/server/support/room-builder.mjs';
import assert from 'node:assert/strict';
import { COMMAND_TIMING_ANIMALS, COMMAND_TIMING_AT, COMMAND_TIMING_TOKEN,
  commandTimingSpecimen } from '#test/server/replay/fixtures/command-timing.mjs';
import { orderedReplayAnimals, replayGodAnimal, refreshPreviewGodAnimal }
  from '#test/server/replay/fixtures/animal-scenarios.mjs';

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
    const room = stored(sample);
    assert.equal(room.id, `timing-${key}`);
    assert.equal(room.phase, 'settlement');
    assert.equal(room.createdAt, COMMAND_TIMING_AT);
    assert.equal(room.creator.sessionToken, COMMAND_TIMING_TOKEN);
    assert.equal(room.draft.rulesVersion, 'fixture-rules');
    assert.equal(room.draft.picks.A, key);
    assert.deepEqual(declarationUses(sample).find(row => row.id === 'deer-source').payload, { targetId: 'A' });
    assert.equal(declarationUses(sample).find(row => row.id === 'deer-source').animalKey, 'deer');
    const before = structuredClone(sample);
    const another = commandTimingSpecimen(key, 'fixture-rules');
    assert.deepEqual(another, before);
    stored(another).decisions.scoreNotes.A = 'isolated mutation';
    assert.deepEqual(sample, before);
  }
  assert.deepEqual(stored(samples[0]).facts.physicalPlacements, ['B', 'C', 'D', 'E', 'F', 'A', 'G', 'H']);
  assert.equal(stored(samples[0]).facts.eliminationRounds.A, 16);
  assert.deepEqual(stored(samples[0]).facts.entries.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'A').value, { gameRound: 16 });
  assert.deepEqual(stored(samples[1]).facts.physicalPlacements, ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(stored(samples[1]).facts.eliminationRounds.A, 8);
  const board = stored(samples[1]).facts.entries.find(fact => fact.kind === 'board.recruitStart');
  assert.equal(board.key.gameRound, 9);
  assert.deepEqual(board.value.players.map(player => player.playerId), ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(board.value.players.at(-1).health, 0);
  assert.deepEqual(stored(samples[2]).facts.physicalPlacements, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.equal(stored(samples[2]).facts.eliminationRounds.H, 10);
  assert.equal(stored(samples[2]).facts.battleClaims[0].metric, 'armored_win');
  assert.equal(stored(samples[2]).facts.battleClaims[0].armor, 3);
  assert.deepEqual(declarationUses(samples[3]).find(row => row.id === 'main-skunk').payload, { targetId: 'A' });
  assert.equal(declarationUses(samples[3]).find(row => row.id === 'main-skunk').submittedPhase, 'pre');
});
