import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { formalGodRoundEightBinding } from '../lib/formal-god-binding.mjs';
import { createFormalAutomation } from '../lib/formal-automation.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';

function fixture() {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '自动共生裁判', role: 'judge' });
  const sessions = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `共生${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '第八回合共生', plannedRounds: 1 }).id;
  for (const [index, session] of sessions.entries()) engine.action(id, session.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  const room = () => engine.getPrivateRoom(id), ids = room().players.map(player => player.id);
  room().phase = 'playing'; room().current.picks = Object.fromEntries(ids.map(id => [id, 19]));
  room().current.god.borrowedRoleId = 5;
  room().current.skills.push({ id: 'god-passive', actorType: 'god', ownerId: room().god.id,
    playerId: null, roleId: 5, kind: 'use', status: 'approved', automatic: true, payload: {}, declarationPhase: 'pre', declaredBeforeBinding: true });
  let sources = [];
  const db = new DatabaseSync(':memory:'), automation = createFormalAutomation({ engine, db, projections: () => sources });
  const source = (last = 7, owner = 0) => {
    const sessionId = `session-${owner}`, ordered = ids.filter((_, i) => i !== last).concat(ids[last]);
    return { roomId: id, roundNumber: 1, gameUuid: 'game-one', ownerPlayerId: ids[owner],
      boundSessionId: sessionId, localGamePlayerId: owner + 1, identity: { status: 'verified' }, issues: [],
      bindings: Object.fromEntries(ids.map((id, i) => [i + 1, id])),
      _journal: [{ factId: `opening-eight-${owner}`, kind: 'player_snapshot', payload: {
        kind: 'player_snapshot', sessionId, sequence: 1, gameRound: 8, phase: 'recruit', historical: false,
        data: { boundary: 'round_start', round: 8, quality: 'observed', players: ordered.map((id, index) => ({
          playerId: ids.indexOf(id) + 1, placement: index + 1, health: id === ids[7] ? -12 : id === ids[6] ? -2 : 30, armor: 0,
        })) },
      } }] };
  };
  const run = values => { sources = values; const result = automation.run({ roomId: id, state: { projections: sources } }); result.persistExtra(); return result; };
  return { engine, judge, sessions, id, ids, room, db, automation, source, run };
}

test('eighth recruit boundary automatically binds full leaderboard last, including earlier eliminated players, once', t => {
  const f = fixture(); t.after(() => f.db.close());
  f.room().current.rankings[7] = f.ids[7]; f.room().current.eliminationRounds[f.ids[7]] = 6;
  const result = f.run([f.source()]);
  const god = f.room().current.god;
  assert.equal(god.boundPlayerId, f.ids[7]);
  assert.equal(god.boundAtGameRound, 8); assert.equal(god.effectStartRound, 9);
  assert.equal(god.bindingAutomatic, true); assert.equal(god.automatic, undefined, 'automatic binding must not turn a human God into a system scoring placeholder');
  assert.deepEqual(god.rankingsAtBinding, f.ids);
  assert.deepEqual(god.alivePlayerIds, f.ids.slice(0, 6));
  assert.equal(f.room().current.skills[0].playerId, f.ids[7]);
  assert.equal(f.room().current.skills[0].effectStartRound, 9);
  const record = Object.values(result.state.applied).find(item => item.type === 'bind_god');
  assert.deepEqual(record.evidenceFactIds, ['opening-eight-0']);
  assert.equal(record.source, 'companion'); assert.equal(record.visibility, 'owner_and_judge');
  assert.equal(f.automation.visible(f.id, { playerId: f.ids[7] }).registrations.some(item => item.type === 'bind_god'), false);
  assert.equal(f.automation.visible(f.id, { isJudge: true }).registrations.some(item => item.type === 'bind_god'), true);
  const before = structuredClone(f.room().current.god), revision = f.room().revision;
  f.run([f.source()]);
  assert.deepEqual(f.room().current.god, before); assert.equal(f.room().revision, revision);
  const restored = new TournamentEngine(f.engine.serialize());
  assert.deepEqual(restored.getPrivateRoom(f.id).current.god, before);
  f.run([f.source(0)]); assert.deepEqual(f.room().current.god, before, 'later evidence never silently rewrites a fixed binding');
});

test('no elimination still selects the complete leaderboard last rather than a roster seat', t => {
  const f = fixture(); t.after(() => f.db.close());
  const s = f.source(2);
  s._journal[0].payload.data.players.forEach(player => player.health = 30);
  f.run([s]);
  assert.equal(f.room().current.god.boundPlayerId, f.ids[2]);
  assert.deepEqual(f.room().current.god.alivePlayerIds, f.room().current.god.rankingsAtBinding);
});

test('only exact trusted complete round-eight recruit evidence can bind; late receipt and observed gaps do not erase its proof', t => {
  const f = fixture(); t.after(() => f.db.close());
  const mutations = [s => { s._journal[0].payload.gameRound = 7; }, s => { s._journal[0].payload.gameRound = 9; },
    s => { s._journal[0].payload.phase = 'combat'; }, s => { s._journal[0].payload.data.boundary = 'combat_start'; },
    s => { s._journal[0].payload.data.round = 9; }, s => { s._journal[0].payload.data.players.pop(); },
    s => { s._journal[0].payload.data.players[7].placement = 7; }, s => { s._journal[0].payload.data.players[7].playerId = 7; },
    s => { delete s.bindings[8]; }, s => { s.reviewRequired = true; }, s => { s.identity.status = 'unverified'; },
    s => { s._journal[0].payload.historical = true; }, s => { s._journal[0].payload.sessionId = 'foreign'; },
    s => { s.roomId = 'foreign-room'; }, s => { s.roundNumber = 2; }, s => { s._journal[0].payload.data.isSpectating = true; },
    s => { s._journal[0].payload.data.quality = 'coverage_gap'; },
    s => { s._journal[0].payload.data.players[0].health = -1; }];
  for (const mutate of mutations) { const s = f.source(); mutate(s); assert.equal(formalGodRoundEightBinding(f.room(), [s]), null, mutate.toString()); }
  const s = f.source();
  s._journal.push({ kind: 'session_interrupted', factId: 'later-disconnect', payload: {
    kind: 'session_interrupted', sessionId: s.boundSessionId, sequence: 2, gameRound: 10, phase: 'combat', data: {},
  } });
  assert.equal(formalGodRoundEightBinding(f.room(), [s]).status, 'ready');
  f.run([s]); assert.equal(f.room().current.god.boundPlayerId, f.ids[7]);
});

test('conflicting round-eight last places or registered eighth place wait for the referee and remain private', t => {
  const f = fixture(); t.after(() => f.db.close());
  assert.equal(formalGodRoundEightBinding(f.room(), [f.source(), f.source(6, 1)]).status, 'conflict');
  f.room().current.rankings[7] = f.ids[6];
  f.room().current.eliminationRounds[f.ids[6]] = 6;
  f.run([f.source()]);
  assert.equal(f.room().current.god.boundPlayerId, null);
  const judge = f.automation.visible(f.id, { isJudge: true }, { projections: [f.source()] });
  assert.ok(judge.requirements.some(item => item.kind === 'evidence_conflict' && item.fields.includes('boundPlayerId')));
  assert.equal(f.automation.visible(f.id, { playerId: f.ids[0] }, { projections: [f.source()] })
    .requirements.some(item => item.fields?.includes('boundPlayerId')), false);
  f.engine.action(f.id, f.judge.token, { type: 'bind_god', playerId: f.ids[7], gameRound: 8, revision: f.room().revision });
  assert.equal(f.room().current.god.boundPlayerId, f.ids[7]);
});

test('late eighth-round evidence uses that boundary rather than a later final eighth place', t => {
  for (const deathRound of [undefined, 8, 10]) {
    const f = fixture(); t.after(() => f.db.close());
    const s = f.source(); s._journal[0].payload.data.players.forEach(player => player.health = 30);
    f.room().current.rankings[7] = f.ids[6];
    if (deathRound !== undefined) f.room().current.eliminationRounds[f.ids[6]] = deathRound;
    f.run([s]);
    assert.equal(f.room().current.god.boundPlayerId, f.ids[7]);
    assert.equal(f.room().current.rankings[7], f.ids[6], 'binding does not rewrite the later final placement');
    assert.deepEqual(f.room().current.god.alivePlayerIds, f.ids);
  }
});

test('disagreeing round-eight survival metadata never depends on source upload order', t => {
  for (const reversed of [false, true]) {
    const f = fixture(); t.after(() => f.db.close());
    const a = f.source(), b = f.source(7, 1);
    b._journal[0].payload.data.players[6].health = 30;
    const sources = reversed ? [b, a] : [a, b];
    assert.equal(formalGodRoundEightBinding(f.room(), sources).status, 'conflict');
    const result = f.run(sources);
    assert.equal(f.room().current.god.boundPlayerId, null);
    assert.equal(Object.values(result.state.applied).some(item => item.type === 'bind_god'), false);
    assert.ok(result.output.requirements.some(item => item.fields.includes('boundPlayerId')));
  }
});

test('automatic binding cannot be impersonated by a player and cannot change later or completed games', t => {
  const f = fixture(); t.after(() => f.db.close());
  const payload = formalGodRoundEightBinding(f.room(), [f.source()]).payload;
  assert.throws(() => f.engine.action(f.id, f.sessions[0].token, { type: 'bind_god', ...payload, revision: f.room().revision }), { status: 403 });
  assert.throws(() => f.engine.applyCompanionAction(f.id, { type: 'bind_god', gameRound: 8, playerId: f.ids[7] }));
  for (const phase of ['pregame', 'postgame', 'settlement', 'finished']) {
    f.room().phase = phase; assert.equal(formalGodRoundEightBinding(f.room(), [f.source()]), null);
  }
  f.room().phase = 'playing'; f.room().roundNumber = 2;
  assert.equal(formalGodRoundEightBinding(f.room(), [f.source()]), null);
  f.room().roundNumber = 1; f.room().god.automatic = true;
  assert.equal(formalGodRoundEightBinding(f.room(), [f.source()]), null, 'system referee placeholder is not a symbiosis player');
});
