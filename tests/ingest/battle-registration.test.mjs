import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { registerIngestBattles, ingestBattleEvidenceDigest } from '../../lib/ingest-battle-registration.mjs';

function fixture({ copy = null, borrowed = null, reflect = null } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '损失事实裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `损失事实${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '实际损失与胜负', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  const roles = [23, 21, 7, 11, 12, 6, 8, 9].map(role => role === borrowed ? 1 : role);
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]]));
  const approve = request => { if (request.status === 'pending') act(judge, 'resolve_skill', { requestId: request.id, approved: true }); };
  const request = (actor, type, payload) => {
    const previous = new Set(room().current.skills.map(item => item.id));
    act(actor, type, { payload });
    const skill = room().current.skills.find(item => !previous.has(item.id) && item.kind === (payload.mode ?? 'use'));
    if (skill) approve(skill);
    return skill;
  };
  if (borrowed !== 23) request(actors[0], 'request_skill', { gameRound: 6 });
  if (copy) {
    request(actors[2], 'request_skill', { mode: 'copy', targetId: ids[copy === 'owl' ? 0 : 1] });
    if (copy === 'owl') request(actors[2], 'request_skill', { mode: 'use', gameRound: 6 });
  }
  if (reflect != null) request(actors[4], 'request_skill', { targetId: ids[reflect] });
  if (borrowed) {
    room().current.god.borrowedRoleId = borrowed;
    if (borrowed === 23) request(judge, 'request_god_skill', { gameRound: 6 });
  }
  act(judge, 'start_game');
  room().current.rankings = [...ids];
  room().formalCompanion = { enabled: true, version: 2, gameUuid: 'battle-game', roomRound: room().roundNumber,
    actualBattles: {}, battles: {}, leaderboards: {}, rosterStatus: { players: ids.map(playerId => ({ playerId })) } };
  const battle = ({ gameRound = 4, local = 1, opponent = 0, outcome = 'loss', damage = 10, armorLost = 4 } = {}) => {
    const current = room(), localId = ids[local], opponentId = ids[opponent];
    current.formalCompanion.leaderboards[gameRound] = { boundary: 'round_start', phase: 'recruit',
      players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) };
    current.formalCompanion.actualBattles[`${gameRound}:${localId}`] = { playerId: localId, gameRound,
      opponentPlayerId: opponentId, outcome, healthLost: damage - armorLost, armorLost, damageApplied: damage,
      lethal: false, ghost: false, evidenceRefs: [`capture:${gameRound}:${localId}`] };
    current.formalCompanion.battles[`${gameRound}:${localId}`] = { playerId: localId, gameRound,
      opponentPlayerId: opponentId, result: outcome };
  };
  const score = playerId => calcSettlement(room()).results.find(row => row.playerId === playerId).finalScore;
  return { engine, judge, actors, ids, id, room, act, battle, score,
    register: () => registerIngestBattles(engine, room()) };
}

test('one actual ten-damage loss registers hedgehog and inverse owl outcomes in real scoring ledgers', () => {
  const g = fixture(); g.battle();
  const before = g.ids.map(g.score);
  assert.deepEqual(g.register(), { registered: 2 });
  const damage = g.room().current.damageReports[0], owl = g.room().current.battleReports[0];
  assert.equal(damage.status, 'approved'); assert.equal(damage.noTrigger, false);
  assert.deepEqual(damage.entries, [{ killerId: g.ids[0], gameRound: 4, outcome: 'loss', damage: 10 }]);
  assert.equal(owl.outcome, 'win'); assert.equal(owl.opponentId, g.ids[1]);
  assert.equal(g.score(g.ids[0]) - before[0], -1, 'hedgehog subtracts one from the real damage source');
  assert.equal(g.score(g.ids[1]) - before[1], 0, 'owl daytime win creates no score');
  g.battle({ gameRound: 7, local: 1, opponent: 0, outcome: 'loss' });
  assert.deepEqual(g.register(), { registered: 1 }, 'same source is not charged twice for hedgehog');
  assert.equal(g.room().current.damageReports.length, 1);
  assert.equal(g.score(g.ids[0]) - before[0], -0.5, 'owl nighttime win adds half a point through the engine');
  assert.equal(g.score(g.ids[1]) - before[1], 0.5);
});

test('nine actual damage, twilight and unknown facts never synthesize a trigger or no-trigger report', () => {
  const g = fixture();
  g.battle({ gameRound: 6, damage: 9, armorLost: 9 });
  assert.deepEqual(g.register(), { registered: 0 });
  assert.deepEqual(g.room().current.damageReports, []);
  assert.deepEqual(g.room().current.battleReports, []);
  g.battle({ gameRound: 7, damage: 9, armorLost: 9 });
  assert.deepEqual(g.register(), { registered: 1 });
  assert.deepEqual(g.room().current.damageReports, []);
  assert.equal(g.room().current.battleReports[0].outcome, 'win');
  assert.equal(g.room().current.combatEvents.length, 0);
});

test('actual shield absorption and high attack thresholds use life plus armor rather than display damage', () => {
  const g = fixture(); g.battle({ local: 1, opponent: 5, damage: 10, armorLost: 10 });
  g.room().formalCompanion.battles[`4:${g.ids[1]}`].damage = 1;
  const before = g.score(g.ids[5]);
  assert.deepEqual(g.register(), { registered: 1 });
  assert.equal(g.room().current.damageReports[0].entries[0].damage, 10);
  assert.equal(g.score(g.ids[5]) - before, -1);
});

test('native and copied owls record inverse real outcomes and retain their distinct declarations', () => {
  const g = fixture({ copy: 'owl' });
  g.battle({ local: 0, opponent: 2, outcome: 'loss', gameRound: 4 });
  const before = g.ids.map(g.score);
  assert.deepEqual(g.register(), { registered: 2 });
  const reports = g.room().current.battleReports;
  assert.equal(reports.find(row => row.playerId === g.ids[0]).outcome, 'loss');
  assert.equal(reports.find(row => row.playerId === g.ids[2]).outcome, 'win');
  assert.equal(g.score(g.ids[0]) - before[0], -0.5);
  assert.equal(g.score(g.ids[2]) - before[2], -0.5);
});

test('copied hedgehog uses its own actual loss and source deduplication', () => {
  const g = fixture({ copy: 'hedgehog' });
  g.battle({ local: 2, opponent: 5 });
  const before = g.score(g.ids[5]);
  assert.deepEqual(g.register(), { registered: 1 });
  const report = g.room().current.damageReports[0];
  assert.equal(report.playerId, g.ids[2]);
  assert.equal(g.score(g.ids[5]) - before, -1);
});

test('ghosts, conflicting sources, old deaths, incomplete rosters and unknown rules prevent registration', () => {
  const mutations = [
    g => { g.room().formalCompanion.actualBattles[`4:${g.ids[1]}`].ghost = true; },
    g => { g.room().formalCompanion.actualBattles[`4:${g.ids[1]}`].healthLost = null; },
    g => { g.room().formalCompanion.actualBattles[`4:${g.ids[1]}`].evidenceRefs = []; },
    g => { g.room().formalCompanion.leaderboards[4].players[0].health = 0; },
    g => { g.room().formalCompanion.leaderboards[4].players.pop(); },
    g => { g.room().current.eliminationRounds[g.ids[1]] = 3; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[1]}`].ghost = true; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[1]}`].publicOpponentPlayerId = g.ids[5]; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[1]}`].result = 'win'; },
    g => { g.room().formalCompanion.reviews = [{ kind: 'battle.actual', playerId: g.ids[1], gameRound: 4 }]; },
    g => { g.room().current.rulesVersion = 'unknown'; },
  ];
  for (const mutate of mutations) {
    const g = fixture(); g.battle(); mutate(g);
    assert.deepEqual(g.register(), { registered: 0 }, mutate.toString());
    assert.equal(g.room().current.damageReports.length, 0);
    assert.equal(g.room().current.battleReports.length, 0);
  }
});

test('matching opposite perspectives deduplicate while mismatched actual damage requires evidence', () => {
  const g = fixture(); g.battle();
  const original = structuredClone(g.room().formalCompanion.actualBattles[`4:${g.ids[1]}`]);
  g.battle({ local: 0, opponent: 1, outcome: 'win' });
  assert.deepEqual(g.register(), { registered: 2 });
  assert.deepEqual(g.register(), { registered: 0 });
  const mismatch = fixture(); mismatch.battle();
  mismatch.battle({ local: 0, opponent: 1, outcome: 'win', damage: 11 });
  assert.deepEqual(mismatch.register(), { registered: 0 });
  assert.equal(original.damageApplied, 10);
});

test('replay and restore do not duplicate reports; a manually withdrawn owl report stays withdrawn', () => {
  const g = fixture(); g.battle(); g.register();
  const before = structuredClone(g.room());
  assert.deepEqual(g.register(), { registered: 0 });
  assert.deepEqual(g.room(), before);
  g.engine.rooms[g.id] = structuredClone(before);
  assert.deepEqual(g.register(), { registered: 0 });
  const report = g.room().current.battleReports[0];
  g.act(g.judge, 'remove_skill_battle', { reportId: report.id });
  assert.deepEqual(g.register(), { registered: 0 });
  assert.equal(g.room().current.battleReports.length, 1);
  assert.equal(g.room().current.battleReports[0].status, 'withdrawn');
});

test('manual ledgers, including no-trigger decisions, remain authoritative', () => {
  const g = fixture(); g.battle();
  const hedgehog = g.room().current.skills.find(row => row.playerId === g.ids[1]);
  const owl = g.room().current.skills.find(row => row.playerId === g.ids[0]);
  g.act(g.judge, 'report_skunk_damage', { skillRequestId: hedgehog.id, playerId: g.ids[1], noTrigger: true, entries: [] });
  g.act(g.judge, 'record_skill_battle', { skillRequestId: owl.id, gameRound: 4, opponentId: g.ids[5], outcome: 'loss' });
  const reports = structuredClone([g.room().current.damageReports, g.room().current.battleReports]);
  assert.deepEqual(g.register(), { registered: 0 });
  assert.deepEqual([g.room().current.damageReports, g.room().current.battleReports], reports);
});

test('late substantive evidence and declaration changes produce one digest-bound pending review', () => {
  for (const change of ['damage', 'ghost', 'declaration']) {
    const g = fixture(); g.battle(); g.register();
    if (change === 'damage') {
      const battle = g.room().formalCompanion.actualBattles[`4:${g.ids[1]}`];
      battle.healthLost = 7; battle.damageApplied = 11;
    } else if (change === 'ghost') g.room().formalCompanion.battles[`4:${g.ids[1]}`].ghost = true;
    else g.room().current.skills.find(row => row.playerId === g.ids[0]).payload.gameRound = 7;
    assert.deepEqual(g.register(), { registered: 0 });
    const pending = g.room().current.ingestBattleReviews;
    assert.ok(pending.length >= 1);
    assert.ok(pending.every(row => row.status === 'pending' && /^[a-f0-9]{64}$/.test(row.digest)));
    const count = pending.length;
    g.register(); assert.equal(g.room().current.ingestBattleReviews.length, count);
    assert.equal(g.room().current.damageReports.length, 1);
    assert.equal(g.room().current.battleReports.length, 1);
  }
});

test('changed contradictory facts reopen review while replayed evidence references do not', () => {
  const g = fixture(); g.battle(); g.register();
  const registration = Object.values(g.room().formalCompanion.battleRegistrations).find(row => row.animalKey === 'hedgehog');
  const opposite = { local: 0, opponent: 1, outcome: 'win', damage: 11 };
  g.battle(opposite); g.register();
  const review = g.room().current.ingestBattleReviews.find(row => row.provenanceKey === registration.key);
  const first = review.digest;
  registration.reviewedDigest = first; review.status = 'resolved';
  const actual = g.room().formalCompanion.actualBattles[`4:${g.ids[0]}`];
  actual.evidenceRefs.push('same-values:new-source');
  assert.equal(ingestBattleEvidenceDigest(g.room(), registration), first);
  g.battle({ ...opposite, damage: 12 }); g.register();
  assert.equal(review.status, 'pending'); assert.notEqual(review.digest, first);
});

test('an earlier late qualifying loss asks the judge to review the original scoring effect round', () => {
  const g = fixture(); g.battle({ gameRound: 7 }); g.register();
  const original = structuredClone(g.room().current.damageReports);
  g.battle({ gameRound: 4 }); g.register();
  const review = g.room().current.ingestBattleReviews.find(row => row.reportType === 'damage');
  assert.equal(review.reason, 'earlier_qualifying_damage_requires_review');
  assert.deepEqual(g.room().current.damageReports, original);
  const registration = Object.values(g.room().formalCompanion.battleRegistrations).find(row => row.reportId === review.reportId);
  registration.reviewedDigest = review.digest; review.status = 'resolved';
  g.room().formalCompanion.leaderboards[4].players[1].health = 0;
  g.register(); assert.equal(review.status, 'resolved', 'invalid earlier evidence creates no qualifying loss');
  g.room().formalCompanion.leaderboards[4].players[1].health = 25;
  g.register(); assert.equal(review.status, 'pending', 'changed earlier living-player proof changes the digest');
});

test('hedgehog reflection and bear immunity remain engine-owned scoring effects', () => {
  const reflected = fixture({ reflect: 5 }); reflected.battle({ local: 1, opponent: 5 });
  const before = reflected.ids.map(reflected.score);
  assert.deepEqual(reflected.register(), { registered: 1 });
  assert.equal(reflected.score(reflected.ids[5]) - before[5], 1);
  assert.equal(reflected.score(reflected.ids[4]) - before[4], 0.5);
  const immune = fixture(); immune.battle({ local: 1, opponent: 3 });
  const score = immune.score(immune.ids[3]);
  assert.deepEqual(immune.register(), { registered: 1 });
  assert.equal(immune.score(immune.ids[3]), score);
});

for (const borrowed of [21, 23]) test(`God ${borrowed} waits for binding and uses the actual ninth-round window`, () => {
  const g = fixture({ borrowed });
  const outcome = borrowed === 21 ? 'loss' : 'win';
  g.battle({ local: 1, opponent: 5, gameRound: 7, outcome });
  assert.deepEqual(g.register(), { registered: 0 });
  g.act(g.judge, 'bind_god', { playerId: g.ids[1], gameRound: 8 });
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 20 });
  g.battle({ local: 1, opponent: 5, gameRound: 8, outcome });
  assert.deepEqual(g.register(), { registered: 0 });
  const before = g.score(g.ids[5]);
  g.battle({ local: 1, opponent: 5, gameRound: 9, outcome });
  assert.deepEqual(g.register(), { registered: 1 });
  const report = g.room().current[borrowed === 21 ? 'damageReports' : 'battleReports'][0];
  assert.equal(report.actorType, 'god');
  assert.equal(report.playerId, g.ids[1]);
  assert.equal(borrowed === 21 ? report.entries[0].gameRound : report.gameRound, 9);
  assert.equal(g.score(g.ids[5]) - before, borrowed === 21 ? -1 : 0.5);
});

test('late qualifying loss in settlement uses trusted actions and updates the actual score preview', () => {
  const g = fixture(); g.battle({ gameRound: 7 });
  g.room().phase = 'settlement';
  g.engine.calculateSkills(g.room());
  const before = g.ids.map(g.score);
  assert.deepEqual(g.register(), { registered: 2 });
  assert.equal(g.room().current.damageReports[0].status, 'approved');
  assert.equal(g.room().current.battleReports[0].status, 'approved');
  assert.equal(g.score(g.ids[0]) - before[0], -0.5);
  assert.equal(g.score(g.ids[1]) - before[1], 0.5);
  assert.equal(g.room().current.skillResults.find(row => row.playerId === g.ids[0]).finalScore, g.score(g.ids[0]));
});
