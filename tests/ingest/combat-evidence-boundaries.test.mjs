import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';
import { registerIngestCombats } from '../../lib/ingest-combat-registration.mjs';
import { calcSettlement, runtimeSkillEffect } from '../../lib/skills.mjs';

// Saved public-projection/old-review compatibility only. The current run-v2
// path consumes the private snapshot; it never invokes this legacy registrar.
// Current HTTP registration and proof coverage live in combat-*-http tests.
function fixture(role = 17) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '边界裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `边界${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '自动击杀证据边界', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(id, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  let room = engine.getPrivateRoom(id);
  const ids = room.players.map(player => player.id);
  room.current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index === 0 ? role : [3, 4, 6, 8, 9, 10, 13][index - 1]]));
  room.phase = 'pregame';
  if (role === 17) act(actors[0], 'request_skill', { payload: { targetIds: ids.slice(5) } });
  room = engine.getPrivateRoom(id); room.phase = 'playing';
  if (role === 1) act(actors[0], 'request_skill', { payload: { gameRound: 10 } });
  for (const request of engine.getPrivateRoom(id).current.skills.filter(item => item.status === 'pending'))
    act(judge, 'resolve_skill', { requestId: request.id, approved: true });
  engine.getPrivateRoom(id).current.rankings = ids;
  let cursor = 0;
  const fact = (kind, playerId, value, gameRound = 11, review = false) => ({
    roomId: id, cursor: ++cursor, roomRev: cursor, eventId: `boundary:${cursor}`, sealId: `seal:${cursor}`, contextRevision: 0,
    key: [...(review ? ['review'] : []), id, 1, 'boundary-game', gameRound ?? 'game', kind, playerId].map(encodeURIComponent).join('/'),
    value, evidence: [{ observedAt: '2026-11-01T12:00:00Z' }],
  });
  const start = fact('leaderboard.snapshot', ids[0], { boundary: 'round_start', phase: 'recruit',
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) });
  const kill = (victim = ids[7], killer = ids[0]) => [fact('battle.pair', killer, victim), fact('battle.pair', victim, killer),
    fact('kill.actor', victim, killer), fact('elimination.round', victim, 11, null)];
  const drain = events => {
    const changed = applyIngestRoomEvents(engine, events);
    for (const value of changed) registerIngestCombats(engine, engine.getPrivateRoom(value.id));
    return changed.map(value => engine.getPrivateRoom(value.id));
  };
  drain([start]);
  return { engine, id, ids, actors, judge, act, fact, kill, drain, room: () => engine.getPrivateRoom(id),
    register: () => registerIngestCombats(engine, engine.getPrivateRoom(id)) };
}

test('legacy registration compatibility: a late ghost never silently preserves an automatic kill: a domain review blocks all settlement routes', () => {
  const g = fixture();
  g.drain(g.kill());
  assert.equal(g.room().current.combatEvents.length, 1);
  g.drain([g.fact('battle.ghost', g.ids[0], true)]);
  const review = g.room().current.ingestCombatReviews[0];
  assert.equal(review.status, 'pending'); assert.equal(review.reason, 'ghost_opponent');
  for (const type of ['finish_game', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'add_overtime'])
    assert.throws(() => g.act(g.judge, type), /击杀.*复核/);
  assert.throws(() => g.act(g.actors[0], 'review_ingest_combat', { reviewId: review.id, digest: review.digest, approved: true, note: '不能冒充裁判' }), /裁判/);
  g.act(g.judge, 'review_ingest_combat', { reviewId: review.id, digest: review.digest, approved: false, note: '核对为尸体对战，撤销真实击杀' });
  assert.equal(g.room().current.combatEvents.length, 0);
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
  g.register(); assert.equal(g.room().current.combatEvents.length, 0);
  g.room().phase = 'settlement';
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room().phase, 'finished', 'a judge can complete the actual settlement after resolving the review');
});

test('legacy registration compatibility: late source conflict, opponent change and earlier death each reopen a previously applied kill', () => {
  for (const contradiction of [
    g => g.fact('kill.actor', g.ids[7], { reason: 'source_conflict', candidates: [] }, 11, true),
    g => g.fact('battle.pair', g.ids[7], g.ids[4]),
    g => g.fact('elimination.round', g.ids[0], 10, null),
  ]) {
    const g = fixture(); g.drain(g.kill()); g.drain([contradiction(g)]);
    assert.equal(g.room().current.ingestCombatReviews[0].status, 'pending', contradiction.toString());
    assert.throws(() => g.act(g.judge, 'finish_game'), /击杀.*复核/);
  }
});

test('legacy registration compatibility: judge retention resolves only the current digest and materially changed evidence requires fresh review', () => {
  const g = fixture(); g.drain(g.kill()); g.drain([g.fact('battle.ghost', g.ids[0], true)]);
  const first = structuredClone(g.room().current.ingestCombatReviews[0]);
  g.act(g.judge, 'review_ingest_combat', { reviewId: first.id, digest: first.digest, approved: true, note: '核对原始比赛证据，保留击杀' });
  g.register(); assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
  assert.equal(g.room().current.combatEvents.length, 1);
  g.drain([g.fact('battle.pair', g.ids[7], g.ids[4])]);
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'pending');
  assert.notEqual(g.room().current.ingestCombatReviews[0].digest, first.digest);
  assert.throws(() => g.act(g.judge, 'review_ingest_combat', {
    reviewId: first.id, digest: first.digest, approved: true, note: '旧摘要' }), /证据已更新/);
});

test('legacy registration compatibility: a start-board conflict from a third player reopens the kill and boundary changes invalidate review', () => {
  const g = fixture(); g.drain(g.kill());
  g.drain([g.fact('leaderboard.snapshot', g.ids[4], { reason: 'source_conflict', candidates: [] }, 11, true)]);
  const first = structuredClone(g.room().current.ingestCombatReviews[0]);
  assert.equal(first.reason, 'source_evidence_requires_review');
  g.act(g.judge, 'review_ingest_combat', { reviewId: first.id, digest: first.digest,
    approved: true, note: '核对原始开战存活名单，保留击杀' });
  g.register(); assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
  g.room().formalCompanion.leaderboards[11].boundary = 'combat_start';
  g.register();
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'pending');
  assert.notEqual(g.room().current.ingestCombatReviews[0].digest, first.digest);
  assert.throws(() => g.act(g.judge, 'review_ingest_combat', { reviewId: first.id, digest: first.digest,
    approved: true, note: '旧摘要不能继续使用' }), /证据已更新/);
});

test('legacy registration compatibility: the existing manual removal resolves its review and survives serialized recovery without resurrection', () => {
  const g = fixture(); g.drain(g.kill()); g.drain([g.fact('battle.ghost', g.ids[0], true)]);
  g.act(g.judge, 'remove_combat', { eventId: g.room().current.combatEvents[0].id });
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
  const recovered = new TournamentEngine({ rooms: structuredClone(g.engine.rooms), sessions: structuredClone(g.engine.sessions) }, { godWorkflowVersion: 1 });
  const room = recovered.getPrivateRoom(g.id);
  assert.deepEqual(registerIngestCombats(recovered, room), { registered: 0 });
  assert.equal(recovered.getPrivateRoom(g.id).current.combatEvents.length, 0);
  assert.equal(recovered.getPrivateRoom(g.id).current.ingestCombatReviews[0].status, 'resolved');
});

test('legacy registration compatibility: v2 automatic rooster Ren waits for both actual round-end survivors and complete preceding kill scope', () => {
  const g = fixture(24); g.drain(g.kill());
  const ren = () => calcSettlement(g.room()).trace.filter(item => item.roleId === 24 && item.label.includes('五德·仁'));
  assert.deepEqual(ren(), []);
  const event = g.room().current.combatEvents[0];
  assert.equal(event.ingestEvidenceVersion, 2);
  const base = { type: 'record_combat', killerId: g.ids[0], victimId: g.ids[7], gameRound: 11, lethal: true, ingestEvidenceVersion: 2 };
  g.engine.applyCompanionAction(g.id, { ...base, alivePlayerIds: [g.ids[0], g.ids[1]] });
  assert.deepEqual(ren(), [], 'a living list alone never proves this was the first actual kill');
  g.engine.applyCompanionAction(g.id, { ...base, alivePlayerIds: [g.ids[0], g.ids[1]], ingestKillCoverageThroughRound: 11 });
  assert.deepEqual(ren().map(item => item.playerId).sort(), [g.ids[0], g.ids[1]].sort());
  assert.equal(g.room().current.combatEvents.length, 1);
});

test('legacy registration compatibility: HTTP-supplied evidence markers cannot certify Ren, while an explicit judge correction remains authoritative', () => {
  const g = fixture(24); g.drain(g.kill());
  g.drain([g.fact('battle.ghost', g.ids[0], true)]);
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'pending');
  const base = { killerId: g.ids[0], victimId: g.ids[7], gameRound: 11, lethal: true,
    alivePlayerIds: [g.ids[0]], ingestEvidenceVersion: 2, ingestKillCoverageThroughRound: 11 };
  g.act(g.judge, 'record_combat', base);
  const event = g.room().current.combatEvents[0];
  assert.equal(event.ingestEvidenceVersion, undefined, 'a normal action cannot manufacture the server-only marker');
  assert.equal(event.ingestKillCoverageThroughRound, undefined);
  assert.equal(calcSettlement(g.room()).trace.filter(item => item.roleId === 24 && item.label.includes('五德·仁')).length, 1);
  assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
  g.register(); assert.equal(g.room().current.ingestCombatReviews[0].status, 'resolved');
});

test('legacy registration compatibility: v2 lion never chooses a target from same-round event arrival or UUID order', () => {
  const g = fixture(1), before = structuredClone(g.room());
  const [smaller, bigger] = [g.ids[6], g.ids[7]].sort();
  const large = g.kill(bigger, g.ids[1]), small = g.kill(smaller, g.ids[2]);
  for (const split of [false, true]) {
    g.engine.rooms[g.id] = structuredClone(before);
    if (split) { g.drain(large); g.drain(small); } else g.drain([...large, ...small]);
    assert.equal(g.room().current.combatEvents.length, 2);
    const request = g.room().current.skills.find(item => item.playerId === g.ids[0]);
    assert.equal(runtimeSkillEffect(g.room(), request).awaitingTarget, true);
    assert.equal(runtimeSkillEffect(g.room(), request).originalTargetId, null);
  }
});

test('legacy registration compatibility: an existing v2 manual lion target remains authoritative while unproven automatic candidates stay deferred', () => {
  const g = fixture(1);
  const request = g.room().current.skills.find(item => item.playerId === g.ids[0]);
  // Simulate a saved pre-migration request, not a way for a new request to choose its policy.
  delete request.lionSelection;
  g.room().current.formalLionTargets = { 11: { byRequestId: { [request.id]: {
    requestId: request.id, source: 'manual', selection: 'last_actual_elimination', gameRound: 11, targetId: g.ids[7],
  } } } };
  assert.equal(runtimeSkillEffect(g.room(), request).originalTargetId, g.ids[7]);
  g.room().current.formalLionTargets[11].byRequestId[request.id].source = 'companion';
  assert.equal(runtimeSkillEffect(g.room(), request).awaitingTarget, true);
});
