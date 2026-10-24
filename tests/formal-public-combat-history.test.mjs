import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { reduceLiveTestFacts } from '../lib/live-test-automation.mjs';
import { formalPlayerEvidenceStreams, sharedHeroAttackObservations } from '../lib/formal-shared-player-evidence.mjs';

const room = (roles = {}) => ({ id: 'history-room', roundNumber: 1, phase: 'playing', workflowVersion: 2,
  players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Seat${i + 1}#100${i + 1}` })),
  current: { formalCompanion: { gameUuid: 'game-a' }, picks: roles, skills: Object.entries(roles).map(([playerId, roleId]) => ({
    id: `skill-${playerId}`, playerId, roleId, status: 'approved', kind: 'use', targetIds: [],
    payload: roleId === 23 ? { gameRound: 6 } : {},
  })), rankings: Array(8).fill(null), eliminationRounds: {}, combatEvents: [], battleReports: [], damageReports: [], god: {} } });
const fact = (sequence, kind, data, gameRound = 12, extra = {}) => ({ factId: `f-${sequence}`, kind,
  payload: { kind, sequence, sessionId: 'session', gameRound, phase: 'combat', historical: false, data, ...extra } });
const pair = (winner = 3, loser = 4, damage = 16, lethal = true) => [
  { playerId: winner, opponentPlayerId: loser, damageTaken: 0, dead: false, diedThisRound: false },
  { playerId: loser, opponentPlayerId: winner, damageTaken: damage, dead: lethal, diedThisRound: lethal },
];
const history = (sequence = 1, players = pair(), gameRound = 12, data = {}, extra = {}) => fact(sequence, 'public_combat_history', {
  round: gameRound, players, evidence: 'game_round_history', mode: 'solo', gameUuid: 'game-a', ...data,
}, gameRound, extra);
const projection = (journal, extra = {}) => ({ ownerPlayerId: 'p1', boundSessionId: 'session', localGamePlayerId: 1,
  gameUuid: 'game-a', roomId: 'history-room', roundNumber: 1, identity: { status: 'verified' }, issues: [], battles: {},
  bindings: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, `p${i + 1}`])), _journal: journal, ...extra });
const project = (streams, state = room(), extra = {}) => projectFormalAnimalAutomation({ room: state, projections: streams, ...extra });
const kills = output => output.proposals.filter(item => item.type === 'record_combat');

test('public history registers all proven third-party kills with complete damage and both owl outcomes', () => {
  const stream = projection([history(1, [...pair(3, 4), ...pair(5, 6, 12), ...pair(7, 8, 5, false)])]);
  const before = structuredClone(stream), output = project([stream], room({ p3: 23, p4: 23 }));
  assert.deepEqual(kills(output).map(item => item.payload).sort((a, b) => a.killerId.localeCompare(b.killerId)), [
    { killerId: 'p3', victimId: 'p4', gameRound: 12, damage: 16, lethal: true },
    { killerId: 'p5', victimId: 'p6', gameRound: 12, damage: 12, lethal: true },
  ]);
  const owl = output.proposals.filter(item => item.type === 'record_skill_battle');
  assert.equal(owl.find(item => item.payload.skillRequestId === 'skill-p3').payload.outcome, 'win');
  assert.equal(owl.find(item => item.payload.skillRequestId === 'skill-p4').payload.outcome, 'loss');
  assert.equal(output.sharedPlayerFacts.battles.length, 3);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p3').observedKills, 1);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p4').heroDamageTaken, 16);
  assert.deepEqual(kills(output)[0].ownerPlayerIds, ['p1']);
  assert.deepEqual(stream, before);
});

test('own outcome or history death permits late same-round kills and cuts off all later rounds', () => {
  const endings = [fact(1, 'player_outcome', { playerId: 1, eliminated: true, playState: 'LOST', finalPlacement: 4 }),
    history(1, pair(2, 1)), history(1, [{ playerId: 1, opponentPlayerId: 0, damageTaken: 0, dead: true, diedThisRound: true }, ...pair(7, 8, 0, false)])];
  for (const ending of endings) {
    const stream = projection([ending, fact(2, 'game_ended', { gameUuid: 'game-a' }, 12, { phase: 'complete' }),
      history(3, pair(), 12, {}, { phase: 'complete' }), history(4, pair(5, 6), 13)]);
    const output = project([stream]);
    assert.ok(kills(output).some(item => item.payload.killerId === 'p3'));
    assert.ok(kills(output).every(item => item.payload.gameRound === 12));
    assert.ok(!output.sharedPlayerFacts.battles.some(item => item.gameRound === 13));
  }
});

test('history death also bounds legacy hero-attack and direct-result evidence', () => {
  const players = [{ playerId: 3, heroEntityId: 300, health: 20, armor: 0 }, { playerId: 4, heroEntityId: 400, health: 8, armor: 0 }];
  const stream = projection([history(1, pair(2, 1)), fact(2, 'player_snapshot', { players }, 13),
    fact(3, 'player_changed', { playerId: 4, before: players[1], after: { ...players[1], health: -8 },
      source: { kind: 'hero_attack', actorEntityId: 300, targetEntityId: 400, evidence: 'matched_hero_attack' } }, 13),
    fact(4, 'combat_result', { round: 13, localPlayerId: 1, opponentPlayerId: 4, outcome: 'win', damageApplied: 16,
      lethal: true, quality: 'partial', issues: [], source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }, 13)]);
  assert.equal(sharedHeroAttackObservations(formalPlayerEvidenceStreams(room(), [stream])[0]).length, 0);
  assert.ok(project([stream]).sharedPlayerFacts.battles.every(item => item.gameRound === 12));
});

test('post-elimination witness history cannot contradict a surviving witness in a later round', () => {
  const ended = projection([history(1, pair(2, 1)), history(2, pair(7, 3), 13)]);
  const ongoing = projection([history(3, pair(), 13)], { ownerPlayerId: 'p2', localGamePlayerId: 2 });
  const output = project([ended, ongoing]);
  assert.ok(kills(output).some(item => item.payload.gameRound === 13 && item.payload.killerId === 'p3'));
  assert.ok(!kills(output).some(item => item.payload.killerId === 'p7'));
});

test('malformed, ambiguous, self, ghost and zero-damage histories never invent a battle', () => {
  const variants = [
    rows => { rows.push({ ...rows[0] }); },
    rows => { rows[0].playerId = 0; },
    rows => { rows[0].opponentPlayerId = 5; },
    rows => { rows[1].opponentPlayerId = 4; },
    rows => { rows[0].damageTaken = 2; },
    rows => { rows[1].damageTaken = 0; },
    rows => { rows[1].damageTaken = -1; },
    rows => { rows[1].damageTaken = 1000001; },
    rows => { rows[1].damageTaken = 1.5; },
    rows => { rows[1].damageTaken = '16'; },
    rows => { rows[1].damageTaken = NaN; },
    rows => { rows[1].damageTaken = Infinity; },
    rows => { rows[0].dead = true; },
    rows => { rows[0].dead = true; rows[0].diedThisRound = true; },
    rows => { rows[1].diedThisRound = false; },
    rows => { rows[1].dead = false; },
    rows => { delete rows[1].dead; },
  ];
  for (const mutate of variants) {
    const rows = pair(); mutate(rows);
    const output = project([projection([history(1, rows)])], room({ p3: 23, p4: 23 }));
    assert.equal(kills(output).length, 0, mutate.toString());
    assert.equal(output.sharedPlayerFacts.battles.length, 0, mutate.toString());
  }
  assert.equal(kills(project([projection([history(1, pair(3, 4, 1000000))])])).length, 1);
});

test('a previously dead participant cannot become a history killer or victim even when current flags claim alive', () => {
  for (const playerId of [3, 4]) for (const prior of [
    fact(1, 'player_outcome', { playerId, eliminated: true, playState: 'LOST', finalPlacement: 8 }, 11),
    history(1, pair(7, playerId), 11),
    history(1, [{ playerId, opponentPlayerId: 0, damageTaken: 0, dead: true, diedThisRound: false }, ...pair(7, 8, 0, false)], 11),
  ]) {
    const output = project([projection([prior, history(2)])]);
    assert.ok(!output.sharedPlayerFacts.battles.some(item => item.gameRound === 12));
    assert.ok(output.requirements.some(item => item.kind === 'evidence_conflict' && item.gameRound === 12));
  }
});

test('public death history blocks legacy ghost attackers and repeated victim deaths across surviving captures', () => {
  for (const outcome of ['win', 'loss']) {
    const death = projection([history(1, pair(7, 3), 11)]);
    const legacy = projection([fact(2, 'combat_result', { round: 12, localPlayerId: 2, opponentPlayerId: 3,
      outcome, damageApplied: 16, lethal: true, quality: 'partial', issues: [],
      source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } })], { ownerPlayerId: 'p2', localGamePlayerId: 2 });
    const output = project([death, legacy]);
    assert.deepEqual(kills(output).map(item => [item.payload.killerId, item.payload.victimId, item.payload.gameRound]), [['p7', 'p3', 11]]);
    assert.ok(output.requirements.some(item => item.kind === 'evidence_conflict' && item.gameRound === 12));
    const conflict = output.sharedPlayerFacts.conflicts.find(item => item.kind === 'battle' && item.gameRound === 12);
    assert.deepEqual(conflict.evidenceFactIds, ['f-1', 'f-2']);
    assert.deepEqual(conflict.ownerPlayerIds, ['p1', 'p2']);
  }
});

test('shared hero attacks respect public or outcome death evidence and keep same-round killer contradictions reviewable', () => {
  for (const deathRound of [11, 12]) for (const deadId of [3, 4]) for (const kind of ['history', 'outcome']) {
    const deathFact = kind === 'history' ? history(1, pair(7, deadId), deathRound)
      : fact(1, 'player_outcome', { playerId: deadId, eliminated: true, playState: 'LOST', finalPlacement: 4 }, deathRound);
    const players = [{ playerId: 3, heroEntityId: 300, health: 20, armor: 0 }, { playerId: 4, heroEntityId: 400, health: 8, armor: 0 }];
    const attacks = projection([fact(2, 'player_snapshot', { players }), fact(3, 'player_changed', {
      playerId: 4, before: players[1], after: { ...players[1], health: -8 },
      source: { kind: 'hero_attack', actorEntityId: 300, targetEntityId: 400, evidence: 'matched_hero_attack' },
    })], { ownerPlayerId: 'p2', localGamePlayerId: 2 });
    const output = project([projection([deathFact]), attacks]);
    const shouldConflict = deathRound < 12 || deadId === 3 || kind === 'history';
    assert.equal(kills(output).some(item => item.payload.killerId === 'p3' && item.payload.victimId === 'p4'), !shouldConflict);
    assert.equal(output.requirements.some(item => item.kind === 'evidence_conflict' && item.gameRound === 12), shouldConflict);
    if (deathRound < 12 || deadId === 3) {
      const conflict = output.sharedPlayerFacts.conflicts.find(item => item.kind === 'battle' && item.gameRound === 12
        && item.playerIds.includes('p3') && item.playerIds.includes('p4'));
      assert.ok(conflict.evidenceFactIds.includes('f-1'));
      assert.ok(conflict.evidenceFactIds.includes('f-3'));
    }
  }
});

test('legacy direct attacks from a killer who died that round remain pending for manual review', () => {
  const output = project([projection([fact(1, 'player_outcome', { playerId: 3, eliminated: true, playState: 'LOST', finalPlacement: 4 })]),
    projection([fact(2, 'combat_result', { round: 12, localPlayerId: 2, opponentPlayerId: 3, outcome: 'loss',
      damageApplied: 16, lethal: true, quality: 'partial', issues: [],
      source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } })], { ownerPlayerId: 'p2', localGamePlayerId: 2 })]);
  assert.equal(kills(output).length, 0);
  assert.ok(output.requirements.some(item => item.kind === 'evidence_conflict' && item.gameRound === 12));
  assert.deepEqual(output.sharedPlayerFacts.conflicts.find(item => item.kind === 'battle').evidenceFactIds, ['f-1', 'f-2']);
});

test('only solo same-game authenticated session history with exact evidence and round enters the authority', () => {
  for (const data of [{ mode: 'duos' }, { mode: undefined }, { evidence: 'health_delta' }, { round: 11 },
    { gameUuid: 'game-b' }, { gameUuid: undefined }])
    assert.equal(kills(project([projection([history(1, pair(), 12, data)])])).length, 0);
  for (const extra of [{ historical: true }, { sessionId: 'foreign' }, { gameRound: 101 }])
    assert.equal(kills(project([projection([history(1, pair(), 12, {}, extra)])])).length, 0);
  for (const extra of [{ identity: { status: 'pending' } }, { reviewRequired: true }, { gameUuid: 'game-b' },
    { bindings: { 1: 'p1', 3: 'p3', 4: 'p3' } }, { roomId: 'other-room' }, { roundNumber: 2 }])
    assert.equal(kills(project([projection([history()], extra)])).length, 0);
  const participants = Object.fromEntries(room().players.map((player, i) => [i + 1,
    { gamePlayerId: i + 1, roomPlayerId: player.id, fullBattleTag: player.name }]));
  participants[3].fullBattleTag = 'Seat3';
  assert.equal(kills(project([projection([history()], { participants })])).length, 0);
});

test('repeated histories, independent captures and existing combat registrations remain idempotent', () => {
  const one = projection([history(1), history(2)]);
  const other = projection([history(3)], { ownerPlayerId: 'p2', localGamePlayerId: 2 });
  const output = project([one, other, one]);
  assert.equal(kills(output).length, 1);
  assert.deepEqual(kills(output)[0].ownerPlayerIds, ['p1', 'p2']);
  assert.deepEqual(kills(output)[0].evidenceFactIds, ['f-1', 'f-2', 'f-3']);
  assert.equal(kills(project([one], room(), { appliedKeys: [kills(output)[0].key] })).length, 0);
  const state = room(); state.current.combatEvents.push(kills(output)[0].payload);
  assert.equal(kills(project([one], state)).length, 0);
});

test('contradicting damage, winners, lethal state or opponent sources require review instead of choosing a capture', () => {
  for (const rows of [pair(3, 4, 15), pair(4, 3), pair(3, 4, 16, false), pair(3, 5)]) {
    const output = project([projection([history(1)]), projection([history(2, rows)], { ownerPlayerId: 'p2', localGamePlayerId: 2 })]);
    assert.equal(kills(output).length, 0);
    assert.ok(output.requirements.some(item => item.kind === 'evidence_conflict'));
  }
  const currentDeath = project([projection([history(1), fact(2, 'player_outcome', {
    playerId: 3, eliminated: true, playState: 'LOST', finalPlacement: 4,
  })])]);
  assert.equal(kills(currentDeath).length, 0);
  assert.ok(currentDeath.requirements.some(item => item.kind === 'evidence_conflict'));
});

test('history and legacy full combat result corroborate one kill while mismatching damage requires review', () => {
  const direct = damageApplied => projection([fact(2, 'combat_result', { round: 12, localPlayerId: 3, opponentPlayerId: 4,
    outcome: 'win', damageApplied, lethal: true, quality: 'partial', issues: [],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } })], { ownerPlayerId: 'p3', localGamePlayerId: 3 });
  assert.equal(kills(project([projection([history()]), direct(16)])).length, 1);
  const conflict = project([projection([history()]), direct(15)]);
  assert.equal(kills(conflict).length, 0);
  assert.ok(conflict.requirements.some(item => item.kind === 'evidence_conflict'));
});

test('public kill history keeps rooster, pufferfish and private fox context pending', () => {
  const output = project([projection([history()])], room({ p3: 24, p4: 26 }));
  assert.equal(kills(output).length, 0);
  assert.equal(output.requirements.filter(item => item.kind === 'kill_context').length, 2);
  const fox = room({ p3: 10 }); fox.current.skills[0].payload = { gameRound: 11, effectiveRound: 12 };
  assert.equal(project([projection([history()])], fox).proposals.some(item => item.type === 'bind_formal_fox_opponent'), true);
});

test('live reducer retains the public history journal verbatim for formal evidence without inventing local battle effects', () => {
  const entry = history(), options = { captureId: 'capture', runId: 'run', ownerPlayerId: 'p1',
    otherPlayerIds: room().players.slice(1).map(player => player.id), facts: [entry] };
  const state = reduceLiveTestFacts(null, options);
  assert.deepEqual(state._journal, [entry]);
  assert.deepEqual(state.effects, []);
  assert.deepEqual(reduceLiveTestFacts(state, options)._journal, [entry]);
});
