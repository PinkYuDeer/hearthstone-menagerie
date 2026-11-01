import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestPangolin, validateIngestPangolinSnapshotScope } from '../../lib/ingest-pangolin-rule.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { pangolinFixture, pangolinSnapshot, minion, addPangolinTerminal } from './pangolin-fixtures.mjs';

const evaluate = (g, snapshot, extra = {}) => evaluateIngestPangolin({ room: g.room(), snapshot,
  requestId: g.requestId, playerId: g.ids[2], gameRound: 1, ...extra });
const rehash = snapshot => { const { digest: _digest, ...value } = snapshot; return { ...value, digest: contentHash(value) }; };

test('a complete target opening proves the exact boundary before the whole round closes', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g), before = g.engine.serialize();
  const result = evaluate(g, snapshot);
  assert.equal(snapshot.sources[0].rounds[0].closed, false);
  assert.equal(result.verdict.state, 'satisfied');
  assert.equal(result.verdict.window.closedBy, 's3:1');
  assert.ok(result.verdict.evidence.refs.includes('s3:1'));
  assert.equal(result.actions[0].details.observedCount, 0);
  assert.equal(result.actions[0].details.boardComplete, true);
  assert.deepEqual(g.engine.serialize(), before, 'the pure rule cannot mutate a room');
  assert.ok(Object.isFrozen(result.actions[0].details));
  assert.throws(() => { result.actions.push({}); }, TypeError);
});

test('a complete opponent-side opening proves that player even when the owner board is unknown', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ local: 4, opponent: 2, opponentCount: 1,
    value: { friendlyBoard: null, friendlyBoardComplete: false } }]);
  const result = evaluate(g, snapshot);
  assert.equal(result.verdict.state, 'violated');
  assert.equal(result.actions[0].details.observedCount, 1);
  assert.equal(result.coverage.boundaryRefs[0].side, 'opponent');
});

test('irrelevant missing opponent metadata does not erase a complete local empty board', () => {
  const g = pangolinFixture();
  const snapshot = pangolinSnapshot(g, [{ value: { opponentBoard: null, opponentBoardComplete: false } }]);
  assert.ok(snapshot.missing.length);
  assert.equal(evaluate(g, snapshot).verdict.state, 'satisfied');
});

test('numeric string minion/zone aliases count actual entities without catalog attack or race', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ value: { friendlyBoard: [
    minion(11, 3, { cardType: '4', zone: '1', attack: null, metadata: { races: [] } }),
  ] } }]);
  assert.equal(evaluate(g, snapshot).verdict.state, 'violated');
  assert.equal(evaluate(g, snapshot).actions[0].details.observedCount, 1);
});

test('recruit played/sold activity cannot replace an opening board or contradict an empty opening', () => {
  const g = pangolinFixture(), withActivity = sources => {
    const round = sources[0].summary.rounds[1], proof = round.combatOpenings[0];
    round.activities = ['play', 'sell'].map((action, index) => ({ ...proof, seq: index + 2,
      phase: 'recruit', evidence: { eventId: `s3:${index + 2}` }, value: { action, playerId: 3 } }));
    sources[0].summary.throughSeq = 3;
  };
  assert.equal(evaluate(g, pangolinSnapshot(g, [{}], withActivity)).verdict.state, 'satisfied');
  const absent = pangolinSnapshot(g, [{}], sources => { withActivity(sources); sources[0].summary.rounds[1].combatOpenings = []; });
  const result = evaluate(g, absent);
  assert.equal(result.verdict.state, 'pending_evidence'); assert.deepEqual(result.actions, []);
});

for (const [label, change] of [
  ['partial board', value => { value.friendlyBoardComplete = false; }],
  ['unknown board', value => { value.friendlyBoard = null; }],
  ['unknown minion definition', value => { value.friendlyBoard = [minion(1, 3, { definitionComplete: false })]; }],
  ['non-minion entity', value => { value.friendlyBoard = [minion(1, 3, { cardType: 'SPELL' })]; }],
  ['unknown minion type', value => { value.friendlyBoard = [minion(1, 3, { cardType: null })]; }],
  ['minion outside play', value => { value.friendlyBoard = [minion(1, 3, { zone: 'HAND' })]; }],
  ['wrong entity controller', value => { value.friendlyBoard = [minion(1, 5)]; }],
  ['duplicate minion entity', value => { value.friendlyBoard = [minion(1, 3), minion(1, 3)]; }],
  ['negative entity identity', value => { value.friendlyBoard = [minion(-1, 3)]; }],
  ['unknown boundary quality', value => { value.quality = 'unknown'; }],
  ['recruit boundary', value => { value.trigger = 'recruit_start'; }],
]) test(`${label} stays pending and creates no automatic punishment`, () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{}], sources => change(sources[0].summary.rounds[1].combatOpenings[0].value));
  const result = evaluate(g, snapshot);
  assert.equal(result.verdict.state, 'pending_evidence');
  assert.equal(result.verdict.window.closed, false); assert.deepEqual(result.actions, []);
});

test('spectator and mismatched event owners cannot supply the primary opening board', () => {
  for (const change of [record => { record.sourceContext.localRole = 'spectator'; },
    record => { record.sourceContext.perspectiveOwner = 5; }, record => { record.evidence = {}; }]) {
    const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{}], sources => change(sources[0].summary.rounds[1].combatOpenings[0]));
    assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
  }
});

test('contradictory complete opening counts conflict; matching counts from primary sources agree', () => {
  const g = pangolinFixture(), conflict = pangolinSnapshot(g, [{ local: 2, opponent: 4 }, { local: 4, opponent: 2, opponentCount: 1 }]);
  const result = evaluate(g, conflict);
  assert.equal(result.verdict.state, 'conflict'); assert.deepEqual(result.actions, []);
  assert.equal(result.reviewPlans.length, 1); assert.ok(result.verdict.evidence.refs.includes('s5:2'));
  const consistent = pangolinSnapshot(g, [{ local: 2, opponent: 4 }, { local: 4, opponent: 2 }]);
  assert.equal(evaluate(g, consistent).verdict.state, 'satisfied');
});

test('partial observations do not invalidate a different complete opening', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{ local: 2, opponent: 4 },
    { local: 4, opponent: 2, value: { opponentBoardComplete: false } }]);
  assert.equal(evaluate(g, snapshot).verdict.state, 'satisfied');
});

test('source arrival permutations and a serialized restart preserve the exact verdict', () => {
  const g = pangolinFixture(), inputs = [{ local: 2, opponent: 4, count: 1 }, { local: 4, opponent: 2, opponentCount: 1 }];
  const first = pangolinSnapshot(g, inputs), reordered = pangolinSnapshot(g, inputs, sources => sources.reverse());
  assert.deepEqual(first, reordered);
  assert.deepEqual(evaluate(g, first), evaluate(g, JSON.parse(JSON.stringify(reordered))));
});

test('room, game, attempt, roster and content seal failures remain explicit pending verdicts', () => {
  const g = pangolinFixture(), original = pangolinSnapshot(g);
  for (const change of [value => { value.roomId = 'other'; }, value => { value.gameUuid = 'other'; },
    value => { value.attemptId = 'other'; }, value => { value.rosterDigest = '0'.repeat(64); }]) {
    const value = structuredClone(original); change(value);
    const snapshot = rehash(value), result = evaluate(g, snapshot);
    assert.ok(validateIngestPangolinSnapshotScope(g.room(), snapshot).length);
    assert.equal(result.verdict.state, 'pending_evidence'); assert.deepEqual(result.actions, []);
  }
  const value = structuredClone(original); value.sources[0].rounds[0].sections.combatOpenings[0].value.friendlyBoard = [minion(9, g.ids[2])];
  assert.ok(validateIngestPangolinSnapshotScope(g.room(), value).includes('snapshot:digest'));
});

test('native owner, bear, copied declarations and rejected declarations are outside this actual target', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g);
  for (const playerId of [g.ids[0], g.ids[3]]) assert.equal(evaluate(g, snapshot, { playerId }).verdict.state, 'not_applicable');
  g.request().kind = 'copy'; assert.equal(evaluate(g, snapshot).verdict.state, 'not_applicable');
  delete g.request().kind; g.request().status = 'rejected'; assert.equal(evaluate(g, snapshot).verdict.state, 'not_applicable');
});

test('skunk reverses another target while reflection onto the owner adds the original prohibition', () => {
  const target = pangolinFixture({ reflect: 2 });
  assert.equal(evaluate(target, pangolinSnapshot(target)).requirement, 'play_minion');
  assert.equal(evaluate(target, pangolinSnapshot(target)).verdict.state, 'violated');
  assert.equal(evaluate(target, pangolinSnapshot(target, [{ count: 1 }])).verdict.state, 'satisfied');
  const owner = pangolinFixture({ reflect: 0 });
  const result = evaluate(owner, pangolinSnapshot(owner, [{ local: 0, opponent: 2 }]), { playerId: owner.ids[0] });
  assert.equal(result.requirement, 'do_not_play_minion'); assert.equal(result.verdict.state, 'satisfied');
});

test('cannot-play is accepted only from the same authoritative judge scope, never a companion assertion', () => {
  const g = pangolinFixture({ reflect: 2 }), snapshot = pangolinSnapshot(g);
  const record = { requestId: g.requestId, playerId: g.ids[2], gameRound: 1, requirement: 'play_minion',
    verdict: 'satisfied', source: 'companion', details: { cannotPlay: true } };
  g.room().current.formalExecutionEvidence = [record];
  assert.equal(evaluate(g, snapshot).verdict.state, 'violated');
  record.source = 'judge'; assert.equal(evaluate(g, snapshot).verdict.state, 'satisfied');
  record.gameRound = 2; assert.equal(evaluate(g, snapshot).verdict.state, 'violated');
});

test('first-game God is too late; later-game bound God uses the actual first two rounds', () => {
  const first = pangolinFixture({ borrowed: true });
  assert.equal(evaluate(first, pangolinSnapshot(first)).verdict.state, 'not_applicable');
  const later = pangolinFixture({ borrowed: true, roomRound: 2 });
  assert.equal(evaluate(later, pangolinSnapshot(later)).verdict.state, 'satisfied');
  assert.equal(evaluate(later, pangolinSnapshot(later), { gameRound: 3 }).verdict.state, 'not_applicable');
});

test('late absence invalidates automatic evidence into review but never overwrites a judge conclusion', () => {
  const g = pangolinFixture(), complete = pangolinSnapshot(g);
  g.engine.applyIngestPangolinEvidence(g.id, complete);
  const missing = pangolinSnapshot(g, []), result = evaluate(g, missing);
  assert.equal(result.verdict.state, 'pending_evidence'); assert.equal(result.reviewPlans.length, 1);
  assert.equal(result.reviewPlans[0].action.type, 'record_formal_execution_conflict');
  const old = g.room().current.formalExecutionEvidence.find(row => row.playerId === g.ids[2]);
  old.source = 'judge'; old.reviewedAt = '2026-11-01T00:00:00Z';
  assert.deepEqual(evaluate(g, missing).reviewPlans, []);
});

test('a proven first-round terminal loss makes only the later opening not applicable with its real proof', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{}], sources => addPangolinTerminal(sources));
  assert.equal(evaluate(g, snapshot).verdict.state, 'satisfied', 'death after combat does not excuse this same opening');
  const later = evaluate(g, snapshot, { gameRound: 2 });
  assert.equal(later.verdict.state, 'not_applicable'); assert.equal(later.verdict.reason, 'player_ended_before_opening');
  assert.equal(later.verdict.window.closedBy, 's3:2'); assert.equal(later.actions[0].verdict, 'not_applicable');
  assert.equal(later.actions[0].details.observedEndRound, 1); assert.equal(later.actions[0].details.observedCount, undefined);
});

test('a third-party primary can prove an explicitly observed target loss but its own end cannot end another target', () => {
  const g = pangolinFixture(), openings = [{ local: 4, opponent: 2 }];
  const loss = pangolinSnapshot(g, openings, sources => addPangolinTerminal(sources, { local: 4, target: 2 }));
  assert.equal(evaluate(g, loss, { gameRound: 2 }).verdict.state, 'not_applicable');
  const localEnd = pangolinSnapshot(g, openings, sources => addPangolinTerminal(sources, { local: 4, boundary: true }));
  assert.equal(evaluate(g, localEnd, { gameRound: 2 }).verdict.state, 'pending_evidence');
});

test('own complete game-end boundary proves later non-applicability but a bare complete phase does not', () => {
  const g = pangolinFixture();
  for (const [kind, expected] of [['game_ended', 'not_applicable'], ['round_changed', 'pending_evidence']]) {
    const snapshot = pangolinSnapshot(g, [{}], sources => addPangolinTerminal(sources, { boundary: true, kind }));
    assert.equal(evaluate(g, snapshot, { gameRound: 2 }).verdict.state, expected);
  }
});

test('zero health and provisional leaderboard terminal flags never manufacture a missing later opening', () => {
  const g = pangolinFixture();
  for (const change of [{ playState: 'PLAYING' }, { playState: 'LOST', placementStatus: 'observed_leaderboard' }]) {
    const snapshot = pangolinSnapshot(g, [{}], sources => addPangolinTerminal(sources, change));
    assert.equal(evaluate(g, snapshot, { gameRound: 2 }).verdict.state, 'pending_evidence');
  }
});

test('an opening after a proven earlier terminal boundary is a conflict without an automatic score change', () => {
  const g = pangolinFixture(), snapshot = pangolinSnapshot(g, [{}, { round: 2 }], sources => addPangolinTerminal(sources));
  const result = evaluate(g, snapshot, { gameRound: 2 });
  assert.equal(result.verdict.state, 'conflict'); assert.equal(result.verdict.reason, 'opening_after_proven_terminal');
  assert.deepEqual(result.actions, []);
});

test('advancing only the source watermark or unrelated minion catalog details preserves the scoped verdict digest', () => {
  const g = pangolinFixture(), first = pangolinSnapshot(g, [{ count: 1 }]);
  const later = pangolinSnapshot(g, [{ count: 1 }], sources => {
    sources[0].summary.throughSeq += 10;
    sources[0].summary.rounds[1].combatOpenings[0].value.friendlyBoard[0].attack = 999;
  });
  assert.notEqual(first.digest, later.digest);
  assert.equal(evaluate(g, first).verdict.evidence.digest, evaluate(g, later).verdict.evidence.digest);
});
