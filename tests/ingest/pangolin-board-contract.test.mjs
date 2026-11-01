import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

// This is the real domain-action contract, not an ingest pipeline fixture.
// A trusted adapter must establish complete combat-opening boards before it
// submits the scalar count. Recruit activity (including a later sale) is not
// the new rule's decision input.
function fixture({ reflect = null, borrowed = false, roomRound = 1 } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '阵容契约裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `阵容契约${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '穿山甲完整开战阵容', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().settings.automaticReferee = true;
  room().phase = 'pregame'; room().roundNumber = roomRound;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId,
    [borrowed ? 3 : 15, 12, 4, 11, 6, 8, 9, 10][index]]));
  if (borrowed) {
    room().current.god.borrowedRoleId = 15;
    if (roomRound > 1) Object.assign(room().current.god,
      { boundPlayerId: ids[0], effectStartRound: 1, boundAtGameRound: 1 });
  }
  activatePassiveSkills(room());
  if (reflect !== null) act(actors[1], 'request_skill', { payload: { targetId: ids[reflect] } });
  if (borrowed && roomRound === 1) act(judge, 'request_god_skill', { payload: {} });
  engine.acceptFormalDeclarations(id);
  for (const request of room().current.skills) for (const playerId of request.collaboration?.playerIds ?? [])
    act(actors[ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: request.id });
  act(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  room().current.rankings = [...ids];
  const request = () => room().current.skills.find(item => item.status === 'approved'
    && roleForSkill(room(), item) === 15 && item.actorType === (borrowed ? 'god' : undefined));
  assert.ok(request(), 'the real skill lifecycle must produce the pangolin declaration');
  const record = (playerId, { gameRound = 1, requirement = 'do_not_play_minion', verdict = 'satisfied',
    details = { windowClosed: true, boardComplete: true, observedCount: 0 } } = {}) =>
    engine.applyCompanionAction(id, { type: 'record_formal_execution_evidence', requestId: request().id,
      playerId, gameRound, requirement, verdict, details });
  const result = playerId => {
    engine.calculateSkills(room());
    return engine.results(room()).find(row => row.playerId === playerId);
  };
  const rejectUnchanged = action => {
    const before = engine.serialize();
    assert.throws(action);
    assert.deepEqual(engine.serialize(), before, 'invalid or incomplete evidence must not create a penalty or partial domain state');
  };
  return { engine, id, ids, actors, judge, act, room, request, record, result, rejectUnchanged };
}

test('complete empty combat openings satisfy both opening rounds even after a minion was played and sold', () => {
  const g = fixture(), target = g.ids[2];
  for (const gameRound of [1, 2]) g.record(target, { gameRound,
    details: { windowClosed: true, boardComplete: true, observedCount: 0, hadPlayed: true } });
  assert.deepEqual(g.room().current.formalExecutionEvidence.filter(row => row.playerId === target)
    .map(row => [row.gameRound, row.requirement, row.verdict]),
  [[1, 'do_not_play_minion', 'satisfied'], [2, 'do_not_play_minion', 'satisfied']]);
  assert.equal(g.result(target).penaltyScore, 0);
  g.rejectUnchanged(() => g.record(target, { gameRound: 3 }));
});

test('a minion present at combat opening violates the original rule and replay deducts three only once per round', () => {
  const g = fixture(), target = g.ids[2];
  for (const gameRound of [1, 2]) {
    const payload = { gameRound, verdict: 'violation',
      details: { windowClosed: true, boardComplete: true, observedCount: 1, hadPlayed: false } };
    g.record(target, payload); g.record(target, payload);
  }
  assert.equal(g.room().current.formalExecutionEvidence.filter(row => row.playerId === target).length, 2);
  assert.equal(g.room().current.formalExecutionPenalties.filter(row => row.playerId === target && row.active).length, 2);
  const result = g.result(target);
  assert.equal(result.penaltyScore, -6);
  assert.equal(result.finalScore, result.baseScore + result.skillScore - 6);
});

test('skunk reflection requires another participant to have a minion and rejects the unreversed requirement', () => {
  for (const count of [0, 1]) {
    const g = fixture({ reflect: 2 }), target = g.ids[2];
    assert.equal(runtimeSkillEffect(g.room(), g.request()).restrictionReversals.find(row => row.targetId === target)?.reversed, true);
    g.rejectUnchanged(() => g.record(target));
    g.record(target, { requirement: 'play_minion', verdict: count ? 'satisfied' : 'violation',
      details: { windowClosed: true, boardComplete: true, observedCount: count } });
    assert.equal(g.result(target).penaltyScore, count ? 0 : -3);
  }
});

test('a trusted cannot-play exception is expressible for the reflected requirement without inventing a receipt', () => {
  const g = fixture({ reflect: 2 }), target = g.ids[2];
  const before = structuredClone(g.request().collaboration);
  // The adapter must prove this exception from owner-authorized evidence;
  // absence of a board or activity event is never such a proof.
  g.record(target, { requirement: 'play_minion', details: {
    windowClosed: true, boardComplete: true, observedCount: 0, cannotPlay: true,
  } });
  assert.equal(g.result(target).penaltyScore, 0);
  assert.deepEqual(g.request().collaboration, before, 'game facts must not create notification receipts or completion clicks');
});

test('reflecting the pangolin owner adds that owner to the prohibition rather than requiring a minion', () => {
  const g = fixture({ reflect: 0 }), owner = g.ids[0];
  const effect = runtimeSkillEffect(g.room(), g.request());
  assert.ok(effect.targetIds.includes(owner));
  g.rejectUnchanged(() => g.record(owner, { requirement: 'play_minion' }));
  g.record(owner);
  g.record(owner, { gameRound: 2, verdict: 'violation',
    details: { windowClosed: true, boardComplete: true, observedCount: 1 } });
  assert.equal(g.result(owner).penaltyScore, -3);
});

test('bear immunity prevents even a complete contrary opening board from becoming a pangolin penalty', () => {
  const g = fixture(), bear = g.ids[3];
  assert.equal(runtimeSkillEffect(g.room(), g.request()).targetIds.includes(bear), false);
  g.rejectUnchanged(() => g.record(bear, { verdict: 'violation',
    details: { windowClosed: true, boardComplete: true, observedCount: 1 } }));
  assert.equal(g.result(bear).penaltyScore, 0);
});

test('first-game God pangolin is outside rounds one and two while a later-game bound God uses the real opening window', () => {
  const first = fixture({ borrowed: true });
  assert.equal(runtimeSkillEffect(first.room(), first.request()).ineffective, true);
  first.rejectUnchanged(() => first.record(first.ids[2], { verdict: 'violation',
    details: { windowClosed: true, boardComplete: true, observedCount: 1 } }));
  assert.equal(first.result(first.ids[2]).penaltyScore, 0);
  const later = fixture({ borrowed: true, roomRound: 2 });
  assert.equal(runtimeSkillEffect(later.room(), later.request()).ineffective, false);
  for (const gameRound of [1, 2]) later.record(later.ids[2], { gameRound });
  later.rejectUnchanged(() => later.record(later.ids[2], { gameRound: 9, verdict: 'violation',
    details: { windowClosed: true, boardComplete: true, observedCount: 1 } }));
  assert.equal(later.result(later.ids[2]).penaltyScore, 0);
});

for (const [label, details] of [
  ['absent board', {}],
  ['missing completeness', { windowClosed: true, observedCount: 1 }],
  ['partial board', { windowClosed: true, boardComplete: false, observedCount: 1 }],
  ['unclosed combat window', { windowClosed: false, boardComplete: true, observedCount: 1 }],
  ['invalid minion count', { windowClosed: true, boardComplete: true, observedCount: -1 }],
]) test(`pangolin ${label} cannot authorize an automatic three-point penalty`, () => {
  const g = fixture();
  g.rejectUnchanged(() => g.record(g.ids[2], { verdict: 'violation', details }));
  assert.equal(g.result(g.ids[2]).penaltyScore, 0);
});

test('an empty complete board cannot be submitted as an original-rule violation', () => {
  const g = fixture();
  g.rejectUnchanged(() => g.record(g.ids[2], { verdict: 'violation' }));
  assert.equal(g.result(g.ids[2]).penaltyScore, 0);
});
