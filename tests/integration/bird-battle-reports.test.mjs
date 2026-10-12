import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement, eliminationRoundFor } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';

const declaration = (role, gameRounds = [6, 8, 10], tribes = ['龙']) => role === 22 ? { gameRounds, tribes } : { gameRound: 8 };

function game({ borrowedRole, godCopiedRole = 22, peacockRounds = [6, 8, 10], peacockTribes = ['龙'], start = true, autoConfirmScoreSkills = false, engineOverride } = {}) {
  const engine = engineOverride ?? new TournamentEngine({}, { godWorkflowVersion: 1, autoConfirmScoreSkills });
  const judge = engine.createSession({ name: '飞鸟裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助飞鸟裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入房裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `飞鸟选手${index + 1}`, role: 'player' }));
  if (engineOverride) prepareHttpBattleTags(engine, [judge, helper, outsider, ...actors]);
  const id = engine.createRoom(judge.token, { title: '飞鸟战斗登记', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(helper, 'join_judge');
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  const roles = [22, 23, 7, 11, 10, 6, 8, 21].map(role => role === borrowedRole ? 1 : role);
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]]));
  const request = (index, payload) => {
    const previous = new Set(room().current.skills.map(skill => skill.id));
    action(actors[index], 'request_skill', { payload });
    return room().current.skills.find(skill => !previous.has(skill.id) && skill.playerId === ids[index] && skill.actorType !== 'god' && skill.kind === (payload.mode ?? 'use'));
  };
  const approve = requestId => action(judge, 'resolve_skill', { requestId, approved: true });
  const peacock = borrowedRole === 22 ? null : request(0, declaration(22, peacockRounds, peacockTribes));
  const owl = borrowedRole === 23 ? null : request(1, declaration(23));
  for (const skill of [peacock, owl].filter(Boolean)) approve(skill.id);
  if (borrowedRole) {
    room().current.god.borrowedRoleId = borrowedRole;
    action(judge, 'request_god_skill', { payload: borrowedRole === 7 ? { mode: 'copy', targetId: ids[godCopiedRole === 23 ? 1 : 0] } : declaration(borrowedRole, peacockRounds, peacockTribes) });
    approve(room().current.skills.find(skill => skill.actorType === 'god').id);
    if (borrowedRole === 7) {
      action(judge, 'request_god_skill', { payload: { mode: 'use', ...declaration(godCopiedRole, peacockRounds, peacockTribes) } });
      approve(room().current.skills.filter(skill => skill.actorType === 'god').at(-1).id);
    }
  }
  if (start) room().phase = 'playing';
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'invalid actions preserve the entire audit');
  };
  const fields = (skillRequestId = peacock.id, gameRound = 6, opponent = 3) => ({ skillRequestId, opponentId: ids[opponent], gameRound, ...(skillRequestId === owl.id ? { outcome: 'win' } : { selfCount: 4, opponentCount: 1 }) });
  const report = (actor, payload) => { action(actor, 'record_skill_battle', payload); return room().current.battleReports.at(-1); };
  const view = actor => projectRoom(engine.getRoom(id), roomViewer(engine, room(), actor));
  const scores = () => Object.fromEntries(calcSettlement({ ...room(), current: { ...room().current, rankings: ids, eliminationRounds: Object.fromEntries(ids.slice(1).map(playerId => [playerId, 12])) } }).results.map(result => [result.playerId, result.skillScore]));
  return { engine, judge, helper, outsider, actors, ids, action, request, approve, reject, fields, report, view, scores, peacock, owl, get room() { return room(); } };
}

for (const actorType of ['native', 'parrot', 'god']) test(`two-tribe peacock declarations survive ${actorType} ownership, battle review and persistence`, () => {
  const tribes = ['龙', '畸变怪'];
  const g = game({ borrowedRole: actorType === 'god' ? 22 : undefined, peacockTribes: tribes, start: false, autoConfirmScoreSkills: true });
  let skill = g.peacock, actor = g.actors[0];
  if (actorType === 'parrot') {
    g.request(2, { mode: 'copy', targetId: g.ids[0] });
    skill = g.request(2, { mode: 'use', ...declaration(22, [6, 8, 10], tribes) });
    actor = g.actors[2];
  } else if (actorType === 'god') {
    skill = g.room.current.skills.find(item => item.actorType === 'god');
    actor = g.helper;
  }
  assert.deepEqual(skill.payload.tribes, tribes);assert.equal(skill.status, 'approved');
  g.room.phase = 'playing';
  if (actorType === 'god') g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const report = g.report(actor, { skillRequestId: skill.id, gameRound: 10, opponentId: g.ids[4], selfCount: 2, opponentCount: 2 });
  if (actorType !== 'god') {
    assert.equal(report.status, 'pending');assert.equal(g.scores()[report.playerId], 0);
    g.action(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true });
  }
  assert.equal(g.scores()[report.playerId], 1);assert.equal(g.scores()[g.ids[4]], 1);
  assert.deepEqual(g.view(actor).current.skills.find(item => item.id === skill.id).payload.tribes, tribes);
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1 });
  assert.deepEqual(restored.getPrivateRoom(g.room.id).current.skills.find(item => item.id === skill.id).payload.tribes, tribes);
});

test('bird battle reports require an approved owned use, valid opponent, declaration round and bounded facts', () => {
  const g = game();
  g.reject(g.actors[0], 'record_skill_battle', { ...g.fields(), skillRequestId: 'missing' }, 409);
  g.reject(g.actors[1], 'record_skill_battle', g.fields(), 403);
  g.reject(g.outsider, 'record_skill_battle', g.fields(), 403);
  for (const patch of [{ opponentId: g.ids[0] }, { opponentId: 'missing' }, { gameRound: 7 }, { gameRound: 0 }, { gameRound: 101 }, { selfCount: -1 }, { selfCount: 1.5 }, { opponentCount: 101 }, { selfCount: '4a' }, { selfCount: null }, { subjectId: g.ids[1] }, { playerId: g.ids[1] }]) g.reject(g.actors[0], 'record_skill_battle', { ...g.fields(), ...patch }, 400);
  const report = g.report(g.actors[0], { ...g.fields(), selfCount: 0, opponentCount: 0 });
  assert.equal(report.status, 'pending'); assert.equal(report.subjectId, g.ids[0]);
  assert.equal(report.playerId, g.ids[0]); assert.equal(report.roleId, 22); assert.equal(report.ownerId, g.ids[0]);
  assert.deepEqual(g.room.current.combatEvents, []); assert.deepEqual(g.room.current.combatReports, []);
  assert.equal(eliminationRoundFor(g.room, g.ids[3]), undefined);
  assert.equal(g.scores()[g.ids[0]], 0, 'pending facts do not score');
  g.reject(g.helper, 'record_skill_battle', { ...g.fields(), opponentId: g.ids[4] }, 409);
  g.reject(g.actors[0], 'resolve_skill_battle', { reportId: report.id, approved: true }, 403);
  g.reject(g.outsider, 'resolve_skill_battle', { reportId: report.id, approved: true }, 403);
  g.reject(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: 'yes' }, 400);
});

test('peacock may declare and record rounds one, two and five and approved early facts score normally', () => {
  const g = game({ peacockRounds: [1, 2, 5] });
  assert.deepEqual(g.peacock.payload.gameRounds, [1, 2, 5]);
  g.reject(g.actors[0], 'record_skill_battle', g.fields(g.peacock.id, 0, 4), 400);
  g.reject(g.actors[0], 'record_skill_battle', g.fields(g.peacock.id, 3, 4), 400);
  const first = g.report(g.actors[0], { ...g.fields(g.peacock.id, 1, 4), selfCount: 2, opponentCount: 2 });
  assert.equal(g.scores()[g.ids[0]], 0);
  g.action(g.helper, 'resolve_skill_battle', { reportId: first.id, approved: true });
  for (const gameRound of [2, 5]) g.report(g.helper, { ...g.fields(g.peacock.id, gameRound, 4), selfCount: 2, opponentCount: 2 });
  assert.deepEqual(g.room.current.battleReports.map(report => report.gameRound), [1, 2, 5]);
  assert.equal(g.scores()[g.ids[0]], 3); assert.equal(g.scores()[g.ids[4]], 3);
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('judge confirmations and assistance retain a separate ledger, rejected and withdrawn rounds may be refilled', () => {
  const g = game();
  const first = g.report(g.actors[0], g.fields());
  g.action(g.helper, 'resolve_skill_battle', { reportId: first.id, approved: true, note: '已核对棋子数' });
  assert.equal(g.room.current.battleReports[0].status, 'approved');
  assert.equal(g.room.current.battleReports[0].judgeNote, '已核对棋子数');
  g.reject(g.actors[0], 'remove_skill_battle', { reportId: first.id }, 403);
  g.reject(g.actors[0], 'record_skill_battle', g.fields(), 409);
  g.action(g.helper, 'remove_skill_battle', { reportId: first.id });
  const second = g.report(g.actors[0], g.fields());
  g.action(g.helper, 'resolve_skill_battle', { reportId: second.id, approved: false, note: '回合错了' });
  const third = g.report(g.actors[0], g.fields());
  g.reject(g.actors[1], 'remove_skill_battle', { reportId: third.id }, 403);
  g.action(g.actors[0], 'remove_skill_battle', { reportId: third.id });
  const assisted = g.report(g.helper, g.fields());
  assert.equal(assisted.status, 'approved'); assert.equal(assisted.submittedBy.role, 'judge');
  assert.deepEqual(g.room.current.battleReports.map(report => report.status), ['withdrawn', 'rejected', 'withdrawn', 'approved']);
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('owl outcomes are subject-relative and twilight cannot be registered, each real round allows one opponent', () => {
  const g = game();
  for (const patch of [{ gameRound: 8 }, { outcome: 'victory' }, { outcome: null }, { gameRound: 0 }, { opponentId: g.ids[1] }]) g.reject(g.actors[1], 'record_skill_battle', { ...g.fields(g.owl.id, 7), ...patch }, 400);
  for (const [gameRound, outcome] of [[1, 'win'], [7, 'loss'], [9, 'tie']]) {
    const report = g.report(g.helper, { ...g.fields(g.owl.id, gameRound), outcome });
    assert.equal(report.outcome, outcome); assert.equal(report.subjectId, g.ids[1]);
    assert.equal(report.selfCount, undefined);
  }
  g.reject(g.actors[1], 'record_skill_battle', { ...g.fields(g.owl.id, 9), opponentId: g.ids[4] }, 409);
  assert.deepEqual(g.room.current.combatEvents, []);
});

for (const role of [22, 23]) test(`parrot may report copied bird ${role} only after its copied use is approved`, () => {
  const g = game({ start: false });
  const target = role === 22 ? 0 : 1;
  const copy = g.request(2, { mode: 'copy', targetId: g.ids[target] }); g.approve(copy.id);
  const facts = { skillRequestId: copy.id, opponentId: g.ids[3], gameRound: role === 22 ? 1 : 6, ...(role === 22 ? { selfCount: 4, opponentCount: 1 } : { outcome: 'win' }) };
  g.room.phase = 'playing';
  g.reject(g.actors[2], 'record_skill_battle', facts, 409);
  g.room.phase = 'pregame';
  const use = g.request(2, { mode: 'use', ...declaration(role, [1, 2, 5]) });
  g.room.phase = 'playing';
  g.reject(g.actors[2], 'record_skill_battle', { ...facts, skillRequestId: use.id }, 409);
  g.approve(use.id);
  g.reject(g.actors[target], 'record_skill_battle', { ...facts, skillRequestId: use.id }, 403);
  const report = g.report(g.actors[2], { ...facts, skillRequestId: use.id });
  assert.equal(report.roleId, role); assert.equal(report.playerId, g.ids[2]); assert.equal(report.subjectId, g.ids[2]);
});

for (const role of [22, 23]) test(`God bird ${role} uses its actual host and remains private to judges before settlement`, () => {
  const g = game({ borrowedRole: role });
  const request = g.room.current.skills.find(skill => skill.actorType === 'god');
  const facts = { skillRequestId: request.id, opponentId: g.ids[3], gameRound: 6, ...(role === 22 ? { selfCount: 4, opponentCount: 1 } : { outcome: 'win' }) };
  g.reject(g.helper, 'record_skill_battle', facts, 409);
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  g.reject(g.actors[7], 'record_skill_battle', facts, 403);
  const early = g.report(g.helper, facts);
  assert.equal(early.status, 'approved'); assert.equal(early.actorType, 'god');
  assert.equal(early.subjectId, g.ids[7]); assert.equal(early.ownerId, g.room.god.id);
  assert.equal(g.scores()[g.ids[7]], 0, 'first-game pre-nine facts do not give God points');
  assert.equal(g.view(g.actors[7]).current.battleReports.length, 0);
  assert.equal(g.view(g.actors[7]).current.skills.find(skill => skill.id === request.id).roleId, GOD_ROLE_ID);
  assert.equal(g.room.god.roleId, GOD_ROLE_ID);
  const late = g.report(g.helper, { ...facts, gameRound: 10 });
  assert.equal(late.subjectId, g.ids[7]);
  assert.equal(g.view(g.helper).current.battleReports.length, 2);
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('first-game God peacock accepts a round-one fact but its score still starts at round nine', () => {
  const g = game({ borrowedRole: 22, peacockRounds: [1, 9, 10] });
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const use = g.room.current.skills.find(skill => skill.actorType === 'god');
  const facts = { skillRequestId: use.id, opponentId: g.ids[4], selfCount: 2, opponentCount: 2 };
  g.report(g.helper, { ...facts, gameRound: 1 });
  assert.equal(g.scores()[g.ids[7]], 0); assert.equal(g.scores()[g.ids[4]], 0);
  g.report(g.helper, { ...facts, gameRound: 9 });
  assert.equal(g.scores()[g.ids[7]], 1); assert.equal(g.scores()[g.ids[4]], 1);
  assert.deepEqual(g.room.current.battleReports.map(report => report.gameRound), [1, 9]);
});

test('pending battle facts gate finish and settlement, private audit persists and confirmed history is independent', () => {
  const g = game();
  const first = g.report(g.actors[0], g.fields());
  assert.deepEqual(g.view(g.actors[0]).current.battleReports.map(report => report.id), [first.id]);
  assert.deepEqual(g.view(g.actors[3]).current.battleReports, []);
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, autoConfirmScoreSkills: false });
  assert.equal(restored.getPrivateRoom(g.room.id).current.battleReports[0].status, 'pending');
  g.ids.forEach((playerId, index) => g.action(g.judge, 'rank', { rank: index + 1, playerId }));
  g.reject(g.judge, 'finish_game', {}, 409);
  g.action(g.judge, 'resolve_skill_battle', { reportId: first.id, approved: true });
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'postgame');
  const post = g.report(g.actors[1], g.fields(g.owl.id, 9));
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: [g.ids[4], g.ids[5]] }, 409);
  g.action(g.judge, 'resolve_skill_battle', { reportId: post.id, approved: true });
  g.action(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(g.room).waitingIds });
  assert.equal(g.view(g.actors[3]).current.battleReports.length, 2);
  const pendingState = g.engine.serialize();
  pendingState.rooms[g.room.id].current.battleReports.push({ ...pendingState.rooms[g.room.id].current.battleReports[0], id: 'late-pending', status: 'pending', gameRound: 8 });
  const pending = new TournamentEngine(pendingState, { godWorkflowVersion: 1, autoConfirmScoreSkills: false });
  assert.throws(() => pending.action(g.room.id, g.judge.token, { type: 'confirm_settlement', revision: pending.getPrivateRoom(g.room.id).revision }), error => error.status === 409);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].battleReports.length, 2);
  assert.deepEqual(g.room.rounds[0].combatEvents, []);
  assert.equal(g.room.rounds[0].godResult.roleId, GOD_ROLE_ID);
  assert.equal(g.view(g.actors[3]).rounds[0].battleReports.length, 2);
});

test('departed owners lose report access while judge can confirm retained battle facts including a bear opponent', () => {
  const g = game(), report = g.report(g.actors[0], g.fields());
  assert.equal(g.room.current.picks[report.opponentId], 11);
  g.action(g.actors[0], 'leave');
  g.reject(g.actors[0], 'record_skill_battle', g.fields(g.peacock.id, 8), 403);
  g.reject(g.actors[0], 'remove_skill_battle', { reportId: report.id }, 403);
  assert.deepEqual(g.view(g.actors[0]).current.battleReports, []);
  g.action(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true });
  assert.equal(g.room.current.battleReports[0].status, 'approved');
  assert.equal(g.scores()[g.ids[3]], 0, 'battle registration accepts facts; bear immunity protects scoring');
});

test('old saved rooms gain an empty battle ledger, old God history keeps its identity and bird declarations count in progress', () => {
  const g = game({ start: false });
  assert.equal(pregamePreparation(g.room).participants.find(player => player.id === g.ids[0]).required, true);
  assert.equal(pregamePreparation(g.room).participants.find(player => player.id === g.ids[1]).required, true);
  const saved = g.engine.serialize(); delete saved.rooms[g.room.id].current.battleReports;
  saved.rooms[g.room.id].god.roleId = 22;
  saved.rooms[g.room.id].current.godResult = { kind: 'god', roleId: 22, playerId: g.room.god.id };
  saved.rooms[g.room.id].rounds.push({ number: 0, skills: [], combatEvents: [], godResult: { kind: 'god', roleId: 22, playerId: g.room.god.id }, confirmedAt: 'old' });
  const restored = new TournamentEngine(saved, { godWorkflowVersion: 1, autoConfirmScoreSkills: false });
  const room = restored.getPrivateRoom(g.room.id);
  assert.deepEqual(room.current.battleReports, []);
  assert.equal(room.god.roleId, GOD_ROLE_ID); assert.equal(room.current.godResult.roleId, GOD_ROLE_ID); assert.equal(room.rounds[0].godResult.roleId, 22);
});

for (const role of [22, 23]) test(`bird ${role} declarations auto-confirm for native, copied and God owners while facts await judge review`, () => {
  const g = game({ start: false, autoConfirmScoreSkills: true });
  const native = role === 22 ? g.peacock : g.owl;
  assert.equal(native.automatic, true); assert.equal(native.automaticReason, 'score_only');
  const copy = g.request(2, { mode: 'copy', targetId: g.ids[role === 22 ? 0 : 1] });
  assert.equal(copy.status, 'approved'); assert.equal(copy.automatic, true);
  const use = g.request(2, { mode: 'use', ...declaration(role) });
  assert.equal(use.status, 'approved'); assert.equal(use.automatic, true);
  g.room.phase = 'playing';
  const report = g.report(g.actors[2], { skillRequestId: use.id, opponentId: g.ids[3], gameRound: 6, ...(role === 22 ? { selfCount: 2, opponentCount: 2 } : { outcome: 'loss' }) });
  assert.equal(report.status, 'pending');
  const god = game({ borrowedRole: role, autoConfirmScoreSkills: true });
  assert.equal(god.room.current.skills.find(skill => skill.actorType === 'god').automatic, true);
});

for (const role of [22, 23]) test(`God parrot copying bird ${role} keeps its actual host separate from the God owner`, () => {
  const g = game({ borrowedRole: 7, godCopiedRole: role, peacockRounds: [1, 9, 10] });
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const use = g.room.current.skills.find(skill => skill.actorType === 'god' && skill.kind === 'use');
  const facts = { skillRequestId: use.id, opponentId: g.ids[4], gameRound: 10, ...(role === 22 ? { selfCount: 3, opponentCount: 0 } : { outcome: 'win' }) };
  if (role === 22) {
    g.report(g.helper, { ...facts, gameRound: 1, selfCount: 2, opponentCount: 2 });
    assert.equal(g.scores()[g.ids[7]], 0); assert.equal(g.scores()[g.ids[4]], 0);
  }
  g.reject(g.actors[7], 'record_skill_battle', facts, 403);
  const report = g.report(g.helper, facts);
  assert.equal(report.actorType, 'god'); assert.equal(report.ownerId, g.room.god.id);
  assert.equal(report.playerId, g.ids[7]); assert.equal(report.subjectId, g.ids[7]); assert.equal(report.roleId, role);
  if (role === 22) assert.equal(g.scores()[g.ids[4]], -1, 'copied God peacock still applies its declared late-round effect');
  assert.deepEqual(g.view(g.actors[7]).current.battleReports, []);
});

test('battle reports hide again on return from settlement and approval rejects a changed skill source atomically', () => {
  const g = game(), report = g.report(g.actors[0], g.fields());
  g.room.current.skills.find(skill => skill.id === g.peacock.id).status = 'rejected';
  g.reject(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true }, 409);
  g.action(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: false });
  g.room.phase = 'settlement';
  assert.equal(g.view(g.actors[3]).current.battleReports.length, 1);
  g.action(g.judge, 'back_to_results');
  assert.deepEqual(g.view(g.actors[3]).current.battleReports, []);
  assert.equal(g.view(g.actors[0]).current.battleReports.length, 1);
});

test('HTTP and SSE preserve battle ownership, pending confirmation and the independent persisted ledger', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-bird-battles-'));
  const controller = new AbortController();
  let server, base;
  async function start() {
    server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { controller.abort(); await stop(); await rm(directory, { recursive: true, force: true }); });
  const g = game({ engineOverride: server.tournamentEngine });
  let revision = g.room.revision;
  const sse = await fetch(`${base}/api/rooms/${g.room.id}/events?token=${g.actors[3].token}`, { signal: controller.signal });
  const reader = sse.body.getReader(), decoder = new TextDecoder();
  let buffered = '';
  async function roomAt(minRevision) {
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      while (true) {
        const split = buffered.indexOf('\n\n');
        if (split >= 0) {
          const event = buffered.slice(0, split); buffered = buffered.slice(split + 2);
          const data = event.split('\n').find(line => line.startsWith('data: '));
          if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= minRevision) return room; }
        } else { const next = await reader.read(); assert.equal(next.done, false); buffered += decoder.decode(next.value, { stream: true }); }
      }
    } finally { clearTimeout(timer); }
  }
  async function action(actor, type, payload, expectedStatus = 200) {
    const response = await fetch(`${base}/api/rooms/${g.room.id}/actions`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type, revision, ...payload }) });
    const data = await response.json(); assert.equal(response.status, expectedStatus, JSON.stringify(data));
    if (data.room) revision = data.room.revision;
    return data.room;
  }
  await action(g.actors[1], 'record_skill_battle', g.fields(), 403);
  const own = await action(g.actors[0], 'record_skill_battle', g.fields());
  const report = own.current.battleReports.at(-1);
  assert.equal(report.status, 'pending'); assert.deepEqual(own.current.combatEvents, []);
  assert.deepEqual((await roomAt(revision)).current.battleReports, []);
  await action(g.outsider, 'resolve_skill_battle', { reportId: report.id, approved: true }, 403);
  const confirmed = await action(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true });
  assert.equal(confirmed.current.battleReports[0].status, 'approved');
  assert.deepEqual((await roomAt(revision)).current.battleReports, []);
  const pending = await action(g.actors[1], 'record_skill_battle', g.fields(g.owl.id, 9));
  assert.equal(pending.current.battleReports[0].status, 'pending');
  controller.abort(); await stop(); await start();
  const response = await fetch(`${base}/api/rooms/${g.room.id}`, { headers: { Authorization: `Bearer ${g.helper.token}` } });
  assert.equal(response.status, 200);
  const restored = (await response.json()).room;
  assert.deepEqual(restored.current.battleReports.map(report => report.status), ['approved', 'pending']);
  assert.deepEqual(restored.current.combatEvents, []); assert.deepEqual(restored.current.combatReports, []);
});

test('draft and God animal ranges include all animals and exclude the separate God identity', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '动物范围裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `范围选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '动物范围' }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(judge, 'begin_ban');
  action(actors[0], 'ban', { roles: [22] });
  action(actors[1], 'ban', { roles: [23] });
  action(actors[2], 'ban', { roles: [24] });
  action(actors[3], 'ban', { roles: [25] });
  assert.throws(() => action(actors[4], 'ban', { roles: [GOD_ROLE_ID] }), error => error.status === 400);
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame'; room().current.bans = {};
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index + 1]));
  action(judge, 'choose_god_role', { roleId: 23 });
  assert.equal(room().current.god.borrowedRoleId, 23);
  assert.throws(() => action(judge, 'choose_god_role', { roleId: GOD_ROLE_ID }), error => error.status === 400);
  action(judge, 'choose_god_role', { roleId: 24 });
  assert.equal(room().current.god.borrowedRoleId, 24);
  action(judge, 'choose_god_role', { roleId: 25 });
  assert.equal(room().current.god.borrowedRoleId, 25);
  assert.equal(room().god.roleId, GOD_ROLE_ID);
});
