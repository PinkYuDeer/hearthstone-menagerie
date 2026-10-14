import test from 'node:test';
import assert from 'node:assert/strict';
import { applySkill, calcSettlement, validateSkillRequest } from '../../lib/skills.mjs';

function fixture(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `竞猜选手${i + 1}#1234`, number: i + 1 }));
  return { workflowVersion: 2, phase: 'pregame', roundNumber: 2, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: {
    picks: Object.fromEntries(players.map(player => [player.id, picks[player.id] ?? 1])),
    rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {},
  } };
}

function approve(room, playerId, payload, metadata = {}) {
  const input = { playerId, payload, ...metadata };
  const skill = { ...input, ...validateSkillRequest(room, input), id: `skill-${room.current.skills.length}`, status: 'approved' };
  room.current.skills.push(skill);
  applySkill(room, skill);
  return skill;
}

const predictions = room => room.players.map((player, index) => ({ playerId: player.id, rank: index + 1 }));
const scores = room => Object.fromEntries(calcSettlement(room).results.map(result => [result.playerId, result]));

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) {
  test(`${mode} monkey scores each correct rank and recomputes after placement corrections`, () => {
    const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
    const room = fixture({ p1: god ? 1 : copied ? 7 : 14, p2: copied ? 14 : 1 });
    const metadata = god ? { actorType: 'god', ownerId: 'god-seat' } : {};
    if (god) {
      room.god = { id: 'god-seat' };
      room.current.god = { borrowedRoleId: copied ? 7 : 14, boundPlayerId: 'p1', effectStartRound: 1 };
    }
    if (copied) approve(room, 'p1', { mode: 'copy', targetId: 'p2' }, metadata);
    const guesses = predictions(room);
    const skill = approve(room, 'p1', { ...(copied ? { mode: 'use' } : {}), predictions: guesses }, metadata);
    assert.equal(scores(room).p1.skillScore, 8);
    assert.equal(scores(room).p1.trace.filter(entry => entry.requestId === skill.id && entry.delta === 1).length, 8);

    [room.current.rankings[2], room.current.rankings[3]] = [room.current.rankings[3], room.current.rankings[2]];
    assert.equal(scores(room).p1.skillScore, 6);
    assert.deepEqual(skill.payload.predictions, guesses, 'correcting actual placements must not rewrite the declaration');
  });
}

test('monkey accepts array and player-to-rank mapping, normalizing form rank strings', () => {
  const room = fixture({ p1: 14 });
  const guesses = predictions(room);
  for (const input of [guesses, Object.fromEntries(guesses.map(item => [item.playerId, String(item.rank)]))]) {
    const normalized = validateSkillRequest(room, { playerId: 'p1', payload: { predictions: input } });
    assert.deepEqual(normalized.payload.predictions, guesses);
  }
});

test('monkey rejects missing players, repeated identities or ranks, and invalid ranks', () => {
  const room = fixture({ p1: 14 });
  const guesses = predictions(room);
  const invalid = [
    guesses.slice(0, 7),
    [...guesses, { playerId: 'p1', rank: 1 }],
    guesses.map((item, i) => i === 7 ? { ...item, playerId: 'p7' } : item),
    guesses.map((item, i) => i === 7 ? { ...item, playerId: 'foreign' } : item),
    ...[0, 7, 9, 1.5, '', 'invalid'].map(rank => guesses.map((item, i) => i === 7 ? { ...item, rank } : item)),
  ];
  for (const input of invalid) {
    assert.throws(() => validateSkillRequest(room, { playerId: 'p1', payload: { predictions: input } }), error => error.status === 400);
  }
});

test('monkey can finish with no correct predictions and only approved declarations score', () => {
  const room = fixture({ p1: 14 });
  const rotated = predictions(room).map(item => ({ ...item, rank: item.rank % 8 + 1 }));
  const skill = approve(room, 'p1', { predictions: rotated });
  assert.equal(scores(room).p1.skillScore, 0);
  assert.equal(scores(room).p1.trace.filter(entry => entry.requestId === skill.id).length, 8);
  skill.payload.predictions = predictions(room);
  for (const status of ['pending', 'rejected']) {
    skill.status = status;
    assert.equal(scores(room).p1.skillScore, 0);
    assert.equal(scores(room).p1.trace.some(entry => entry.requestId === skill.id), false);
  }
});

test('legacy monkey winner and last-place declarations keep their original independent rewards', () => {
  for (const [winnerId, lastId, expected] of [['p1', 'p8', 3], ['p2', 'p8', 1], ['p1', 'p7', 2], ['p2', 'p7', 0]]) {
    const room = fixture({ p1: 14 });
    const skill = approve(room, 'p1', { winnerId, lastId });
    assert.deepEqual(skill.payload, { winnerId, lastId });
    assert.equal(scores(room).p1.skillScore, expected);
    assert.equal(scores(room).p1.trace.filter(entry => entry.requestId === skill.id).length, 2);
  }
});
