import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores, loadRuleSet, legacyIdFor, pufferfish, elephant, bear, skunk, peacock, wolf } from '#server/engine/rules/index.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const rules = animals => loadRuleSet({ animals: [...animals, parrot] });
const effectFor = (result, key) => result.effects.filter(row => row.source.animalKey === key);
function saved() {
  return { id: 'puffer-placement-consumer', roundNumber: 2, phase: 'postgame', players: ids.map(id => ({ id })),
    current: { skills: [], picks: { A: legacyIdFor('pufferfish'), D: legacyIdFor('elephant') }, rankings: [...ids],
      combatEvents: [{ id: 'real:A', killerId: 'B', victimId: 'A', gameRound: 10, lethal: true, ingestPufferfishManualTrigger: true }],
      eliminationRounds: {}, pufferfishEventId: 'real:A', pufferfishPlayerId: 'A', pufferfishEndedRound: 10,
      pufferfishPreviousRankings: Array(8).fill(null), pufferfishPreRankings: [...ids] } };
}

test('puffer pipeline: one normalized board reaches base points and every later placement consumer before Emit', () => {
  const room = saved(), before = structuredClone(room), result = deriveScores(rules([pufferfish, elephant]), room);
  assert.equal(result.settlement.state, 'ready');
  const elephantResult = result.settlement.results.find(row => row.playerId === 'D');
  assert.equal(elephantResult.rank, 3); assert.equal(elephantResult.skillScore, 0);
  assert.equal(elephantResult.baseScore, 6);
  assert.ok(effectFor(result, 'elephant').some(row => row.kind === 'note' && row.label.key === 'top'));
  assert.equal(result.terminal.value, 10); assert.deepEqual(room, before);
  assert.equal(result.timeline.finalPlacement('D').value, 3);
  assert.equal(result.timeline.eliminationRound('D').value, 10);
  assert.equal(result.timeline.finalRound().value, 10);
  assert.equal(result.facts.get('placement.final', { playerId: 'D' }).value, 3);
  assert.deepEqual(deriveScores(rules([elephant, pufferfish]), room).settlement, result.settlement);
});

test('puffer pipeline: public protected survivor/reflection use the real interceptor source; derived reward does not reflect again', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk' } });
  const requestId = g.declare(2, { targetId: g.ids[3] }); g.start();
  const eventId = g.combat(1, 0, 10);
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const result = deriveScores(rules([pufferfish, skunk]), g.room());
  assert.equal(result.terminal.value, 10);
  assert.equal(result.placements.find(row => row.playerId === g.ids[3]).outcome.value, 1);
  const reward = effectFor(result, 'skunk').filter(row => row.kind === 'score');
  assert.equal(reward.length, 1); assert.equal(reward[0].delta, 0.5);
  assert.equal(reward[0].source.useId, requestId); assert.equal(reward[0].combatEventId, eventId);
  assert.ok(reward[0].tags.includes('derived')); assert.equal(reward[0].reflected, undefined);
  assert.ok(!effectFor(result, 'skunk').some(row => row.label?.key === 'noTrigger'));
});

test('puffer pipeline: self reflection and bear immunity are actual blast interventions even without reflection income', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[2] }); g.start(); g.combat(1, 0, 10);
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const result = deriveScores(rules([pufferfish, bear, skunk]), g.room());
  assert.deepEqual(new Set(result.blasts[0].protectedPlayerIds), new Set([g.ids[1], g.ids[2]]));
  assert.ok(result.placements.filter(row => [g.ids[1], g.ids[2]].includes(row.playerId)).every(row => row.outcome.state === 'unknown'));
  assert.deepEqual(effectFor(result, 'skunk').filter(row => row.kind === 'score'), []);
  assert.ok(!result.effects.some(row => ['bear', 'skunk'].includes(row.source.animalKey) && row.label?.key === 'noTrigger'));
});

test('puffer pipeline: real terminal correction excludes approved bird facts after the blast and preserves the original reports', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'peacock' } });
  const requestId = g.declare(2, { gameRounds: [7, 9, 11], tribes: ['野兽'] }); g.start();
  for (const gameRound of [7, 9]) g.action(g.judge, 'record_skill_battle', { skillRequestId: requestId,
    gameRound, opponentId: g.ids[1], selfCount: 2, opponentCount: 2 });
  g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const before = structuredClone(g.room().current.battleReports);
  const result = deriveScores(rules([pufferfish, peacock]), g.room());
  assert.equal(result.terminal.value, 8);
  assert.deepEqual(effectFor(result, 'peacock').filter(row => row.kind === 'score').map(row => row.round), [7, 7]);
  assert.deepEqual(g.room().current.battleReports, before);
});

test('puffer pipeline: current copied survivor can trigger again and withdrawing that real death reopens the surviving prefix', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' } });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const second = g.combat(1, 3, 10), set = rules([pufferfish, bear, skunk]);
  const result = deriveScores(set, g.room());
  assert.deepEqual(result.blasts.map(row => row.event.id), [first, second]);
  assert.equal(result.terminal.value, 10);
  assert.equal(result.placements.find(row => row.playerId === g.ids[3]).outcome.value, 2);
  assert.deepEqual(effectFor(result, 'skunk').filter(row => row.kind === 'score').map(row => row.round).toSorted((a, b) => a - b), [8, 10]);
  g.action(g.judge, 'remove_combat', { eventId: second });
  const reopened = deriveScores(set, g.room()); assert.equal(reopened.blasts.length, 1);
  assert.equal(reopened.terminal.state, 'unknown');
  assert.equal(reopened.placements.find(row => row.playerId === g.ids[3]).outcome.state, 'unknown');
});

test('puffer pipeline: ghost kill after blast stays audit data; withdrawing the blast re-evaluates that same physical event for wolf', () => {
  const room = saved(), current = room.current, set = rules([pufferfish, bear, wolf]);
  current.picks = { A: legacyIdFor('pufferfish'), B: legacyIdFor('bear'), C: legacyIdFor('wolf') };
  current.skills.push({ id: 'hunt:C', playerId: 'C', roleId: legacyIdFor('wolf'), status: 'approved',
    kind: 'use', payload: { targetIds: ['B', 'D', 'E'] } });
  current.pufferfishPreviousRankings = [...ids];
  current.combatEvents[0].alivePlayerIds = ids.slice(1);
  current.combatEvents.push({ id: 'physical:C-kills-B', killerId: 'C', victimId: 'B', gameRound: 11, lethal: true });
  const before = structuredClone(current.combatEvents), ghost = structuredClone(current.combatEvents[1]);
  const blast = deriveScores(set, room);
  assert.equal(blast.terminal.value, 10);
  assert.equal(blast.eliminations.find(row => row.playerId === 'C').outcome.value, 10);
  assert.deepEqual(effectFor(blast, 'wolf').filter(row => row.kind === 'score'), []);
  assert.deepEqual(current.combatEvents, before, 'projection must preserve the physical event and its identity');
  current.combatEvents = current.combatEvents.filter(row => row.id !== 'real:A');
  const withdrawn = deriveScores(set, room), [reward] = effectFor(withdrawn, 'wolf').filter(row => row.kind === 'score');
  assert.equal(withdrawn.blasts.length, 0); assert.equal(withdrawn.terminal.value, 11);
  assert.equal(reward.delta, 2); assert.equal(reward.recipient, 'C'); assert.equal(reward.round, 11);
  assert.ok(reward.refs.some(ref => ref.identity.eventId === ghost.id));
  assert.deepEqual(current.combatEvents, [ghost], 'withdrawal only removes its blast source; the same physical kill becomes eligible');
});

test('puffer pipeline: first-blast casualty cannot kill a protected copied puffer later; withdrawing first blast re-evaluates the retained death', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' } });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const second = g.combat(4, 3, 10), set = rules([pufferfish, bear, skunk]);
  const before = structuredClone(g.room().current.combatEvents), result = deriveScores(set, g.room());
  assert.deepEqual(result.blasts.map(row => row.event.id), [first]);
  assert.equal(result.terminal.state, 'unknown');
  assert.equal(result.eliminations.find(row => row.playerId === g.ids[3]).outcome.state, 'unknown');
  assert.deepEqual(g.room().current.combatEvents, before);
  g.action(g.judge, 'remove_combat', { eventId: first });
  assert.ok(g.room().current.combatEvents.some(row => row.id === second));
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const restored = deriveScores(set, g.room());
  assert.deepEqual(restored.blasts.map(row => row.event.id), [second]);
  assert.equal(restored.terminal.value, 10);
  assert.ok(restored.blasts[0].refs.some(ref => ref.identity.eventId === second));
});

test('puffer pipeline: a ghost death of an ordinary protected survivor cannot close the game even after every rank is entered', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'elephant' } });
  g.declare(2, { targetId: g.ids[3] }); g.start();
  g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const ghost = g.combat(4, 3, 10), order = [1, 3, 2, 4, 5, 6, 7, 0].map(index => g.ids[index]);
  order.forEach((playerId, index) => g.action(g.judge, 'rank', { playerId, rank: index + 1 }));
  const before = structuredClone(g.room().current.combatEvents), set = rules([pufferfish, bear, skunk, elephant]);
  const result = deriveScores(set, g.room());
  assert.equal(result.blasts.length, 1); assert.equal(result.terminal.state, 'unknown');
  assert.equal(result.eliminations.find(row => row.playerId === g.ids[3]).outcome.state, 'unknown');
  assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === g.ids[3]));
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(g.room().current.combatEvents, before);
  assert.ok(g.room().current.combatEvents.some(row => row.id === ghost));
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[3], gameRound: 12 });
  const corrected = deriveScores(set, g.room());
  assert.equal(corrected.terminal.value, 12); assert.equal(corrected.eliminations.find(row => row.playerId === g.ids[3]).outcome.value, 12);
});

test('puffer pipeline: a rejected earlier ghost death does not hide the later real copied-puffer death', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' } });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  // The legacy write path closes at the earliest saved death; register the later
  // observation first, then supplement the earlier false observation publicly.
  const real = g.combat(1, 3, 12), ghost = g.combat(4, 3, 10), before = structuredClone(g.room().current.combatEvents);
  const result = deriveScores(rules([pufferfish, bear, skunk]), g.room());
  assert.deepEqual(result.blasts.map(row => row.event.id), [first, real]);
  assert.equal(result.terminal.value, 12); assert.equal(result.eliminations.find(row => row.playerId === g.ids[3]).outcome.value, 12);
  assert.ok(result.blasts[1].refs.some(ref => ref.identity.eventId === real));
  assert.ok(!result.blasts[1].refs.some(ref => ref.identity.eventId === ghost));
  assert.deepEqual(result.needs, []); assert.ok(result.placements.every(row => row.outcome.state === 'known'));
  assert.deepEqual(effectFor(result, 'skunk').filter(row => row.kind === 'score').map(row => row.round).toSorted((a, b) => a - b), [8, 12]);
  assert.deepEqual(g.room().current.combatEvents, before); assert.equal(before.length, 3);
});

test('puffer pipeline: two already-dead attackers cannot create a later attribution conflict or erase the first blast', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' } });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = g.combat(1, 0, 8); g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  g.combat(4, 3, 10); g.combat(5, 3, 10);
  const before = structuredClone(g.room().current.combatEvents), result = deriveScores(rules([pufferfish, bear, skunk]), g.room());
  assert.deepEqual(result.blasts.map(row => row.event.id), [first]);
  assert.equal(result.placements.find(row => row.playerId === g.ids[0]).outcome.value, 8);
  assert.equal(result.eliminations.find(row => row.playerId === g.ids[3]).outcome.state, 'unknown');
  assert.ok(!result.needs.some(row => row.reason === 'puffer_death_attribution_conflict'));
  assert.deepEqual(g.room().current.combatEvents, before); assert.equal(before.length, 3);
});
