import test from 'node:test';
import assert from 'node:assert/strict';
import { secondRound, sourceScenario, declare, receipts, complete, rank, settle, lobby } from '#test/server/support/room.mjs';
import { roleId } from '#test/server/support/animals.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { applyIngestRoomEvents } from '#server/ingest/integration/ingest-room-projection.mjs';
import { DemoController } from '#server/tournament/demo.mjs';

const score = (s, seat) => s.room.current.skillResults.find(result => result.playerId === s.id(seat));
const neutral = ['deer', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat'];
const closeCoverage = (s, playerId, metric) => s.act('record_rule_fact', { kind: 'kill.coverage',
  key: { playerId, metric, fromRound: 1, throughRound: 20 }, value: { closed: true, complete: true, noTrigger: true },
  operationId: `smoke-coverage-${metric}-${playerId}` });
export function clock(s, gameRound, phase = 'recruit') {
  const revision = (s.room.formalCompanion?.ingest?.roomRev ?? 0) + 1;
  applyIngestRoomEvents(s.engine, [{ cursor: revision, roomRev: revision, roomId: s.room.id,
    contextRevision: s.room.revision, eventId: `guard-${revision}`, sealId: `guard-seal-${revision}`,
    key: [s.room.id, s.room.roundNumber, 'guard-public-game', 'game', 'game.clock', 'all'].join('/'),
    value: { available: true, gameRound, phase, evidenceFactId: `guard-clock-${revision}` } }]);
}

test('G01 immunity → reflection: panda gain/penalty never reaches immune bear', () => {
  const s = secondRound(['deer', 'panda', 'skunk', ...neutral.filter(key => key !== 'deer').slice(0, 5)], 'owl');
  declare(s, { targetId: s.id(0) }, 'native', 2);
  s.act('choose_god_role', { roleId: roleId('bear') });
  s.act('start_game');
  settle(s);
  assert.equal(score(s, 0).finalScore, 5);
  assert.equal(score(s, 2).finalScore, 7); // native winner panda grants +1; blocked bear effect grants no reflection reward
});

test('G02 reflection → armor: reflected steal is a positive half bonus on turtle', () => {
  const s = secondRound(['turtle', 'skunk', 'weasel', ...neutral.slice(0, 5)], 'owl');
  declare(s, { targetId: s.id(0) }, 'native', 1);
  s.act('start_game'); rank(s); s.act('finish_game');
  declare(s, { targetId: s.id(0) }, 'native', 2);
  s.act('prepare_settlement');
  assert.equal(score(s, 0).finalScore, 5.5);
  assert.equal(score(s, 1).finalScore, 9.5);
});

test('G03 mandarin-duck group: koi +6 precedes K1 sharing; without reflection one pass suffices', () => {
  const s = secondRound(['mandarin-duck', 'koi', ...neutral.filter(key => !['mandarin-duck'].includes(key)).slice(0, 6)], 'weasel');
  declare(s, { targetId: s.id(1) });
  s.act('start_game'); rank(s); s.act('finish_game');
  declare(s, {}, 'native', 1, { operationId: 'smoke-G03-koi-double-six-01' });
  s.act('prepare_settlement');
  assert.equal(score(s, 0).finalScore, 10); // (rank4 5 + rank1 9 + double-six 6)/2
  assert.equal(score(s, 1).finalScore, 10);
});

test('G04 pufferfish explosion → bear survives and puffer remains eliminated', () => {
  const s = secondRound(['pufferfish', 'bear', ...neutral.slice(0, 6)], 'weasel');
  s.act('start_game');
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), gameRound: 12, lethal: true });
  s.act('record_rule_fact', { operationId: 'G04-physical-board', kind: 'board.recruitStart', key: { gameRound: 13 }, value: {
    players: [3, 1, 2, 4, 5, 6, 7, 0].map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: seat === 0 ? 0 : 30 })) } });
  // The new layer derives the blast order from the recorded death and next
  // recruit board; the old explicit order command no longer exists.
  assert.equal(s.room.current.rankings[0], s.id(1));
  assert.equal(s.room.current.rankings[7], s.id(0));
  if (s.room.phase === 'playing') s.act('finish_game');
  if (s.room.phase === 'postgame') s.act('prepare_settlement');
  assert.equal(score(s, 1).finalScore, 9);
});

test('G06 parrot copying cat → two inherited uses, third rejected', () => {
  const s = sourceScenario('cat', 'copy');
  const copied = declare(s, { mode: 'copy', targetId: s.id(1) });
  assert.equal(copied.payload.copiedRoleId, roleId('cat'));
  s.act('start_game');
  for (const effectiveRound of [4, 5]) complete(s, declare(s, { mode: 'use', gameRound: effectiveRound - 1, effectiveRound }, 'copy').id);
  assert.throws(() => declare(s, { mode: 'use', gameRound: 5, effectiveRound: 6 }, 'copy'), { status: 409 });
  settle(s);
  assert.equal(score(s, 0).finalScore, 5);
});

test('G07 bound God → full final score including judge adjustment', () => {
  const s = sourceScenario('koi', 'god');
  assert.equal(s.room.current.god.boundPlayerId, s.id(0));
  s.act('start_game'); rank(s); s.act('finish_game'); declare(s, {}, 'god', 0, { operationId: 'smoke-G07-god-koi-double-six' });
  s.act('prepare_settlement'); s.act('adjust', { playerId: s.id(0), value: 2 });
  assert.equal(score(s, 0).finalScore, 13);
  assert.equal(s.room.current.godResult.finalScore, 13);
});

test('G08 two-step lion: receipt does not certify execution; incomplete execution blocks finish', () => {
  const s = sourceScenario('lion', 'native'); s.act('start_game');
  const request = declare(s, { gameRound: 10 });
  s.act('record_lion_survivor_board', { requestId: request.id, gameRound: 11, players: s.room.players.map((p, i) => ({ playerId: p.id, place: i + 1, health: 30 })), confirmed: true, note: 'two-step test' });
  assert.throws(() => s.act('complete_skill_collaboration', { requestId: request.id }), { status: 409 });
  receipts(s, request.id);
  assert.notEqual(s.skill(request.id).executionConfirmed, true);
  rank(s);
  assert.throws(() => s.act('finish_game'), { status: 409 });
  complete(s, request.id); s.act('finish_game');
  if (s.room.phase === 'postgame') s.act('prepare_settlement');
  assert.equal(score(s, 0).finalScore, 5);
});

test('G10 rabbit receipt window: only previous/effect round requests receipt, later receipt rejected', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  assert.equal(s.skill(q.id).receiptWindow.receiptRequired, false);
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]), { status: 409 });
  s.act('record_rule_fact', { kind: 'game.clock', key: {}, value: { gameRound: 3, phase: 'recruit' }, operationId: 'G10-rabbit-clock-open' });
  assert.equal(s.skill(q.id).receiptWindow.receiptRequired, true);
  receipts(s, q.id);
  const clockFact = s.room.current.ruleFacts.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clockFact.id, version: clockFact.version, key: {}, value: { gameRound: 5, phase: 'recruit' },
    note: '当前实际第五回合', operationId: 'G10-rabbit-clock-expired' });
  assert.equal(s.skill(q.id).receiptWindow.receiptRequired, false);
  complete(s, q.id); settle(s);
  assert.equal(score(s, 0).finalScore, 5);
});

test('G11 lion: explicit target forbidden; full effect-round board selects living last place', () => {
  const s = sourceScenario('lion', 'native'); s.act('start_game');
  assert.throws(() => declare(s, { gameRound: 10, targetId: s.id(3) }), { status: 400 });
  const q = declare(s, { gameRound: 10 });
  const players = s.room.players.map((p, index) => ({ playerId: p.id, place: index + 1, health: index === 7 ? 0 : 30 }));
  s.act('record_lion_survivor_board', { requestId: q.id, gameRound: 11, players, confirmed: true, note: 'fixed effect-round public board' });
  assert.equal(s.skill(q.id).lionTargetId, s.id(6));
  // The target instruction is the public judge notice, not a stored skill field.
  assert.deepEqual(s.room.current.notices.find(notice => notice.requestId === q.id).targetIds, [s.id(6)]);
  complete(s, q.id);
});

test('G12/G14 phase gates: absent selections, pending pregame request or incomplete ranks block progression', () => {
  const l = lobby(); assert.throws(() => l.act('advance'), { status: 409 });
  const s = sourceScenario('mouse', 'native');
  s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
  // New-layer declarations auto-accept; the pending pregame step is the hawk's
  // complete-armor notification receipt, which still blocks the start.
  const h = sourceScenario('goshawk', 'native'); h.act('request_skill', { payload: {} }, h.players[0]);
  const hawk = h.room.current.skills.find(skill => skill.roleId === roleId('goshawk'));
  const armor = Object.fromEntries(h.room.players.map(player => [player.id, 0])); armor[h.id(3)] = 5;
  h.act('record_rule_fact', { kind: 'armor.initial', key: {}, value: { initialArmorByPlayer: armor }, operationId: 'G12-hawk-armor-fact' });
  assert.throws(() => h.act('start_game'), { status: 409 });
  h.act('notify_skill', { requestId: hawk.id });
  h.act('acknowledge_skill_collaboration', { requestId: hawk.id }, h.players[3]);
  h.act('start_game');
  s.act('start_game'); assert.throws(() => s.act('finish_game'), { status: 409 });
});

test('G13 exact pre/post skip lists: stale confirmation rejected, matching current list permits next phase', () => {
  const s = lobby({ pregameConfirmationVersion: 1, postgameConfirmationVersion: 1 });
  s.act('draw'); s.act('advance'); s.act('choose_god_role', { roleId: roleId('bear') });
  assert.throws(() => s.act('start_game', { skipPregamePlayerIds: [] }), { status: 409 });
  const waiting = s.room.players.filter(player => ['deer', 'mouse', 'spider', 'mandarin-duck'].map(roleId).includes(s.room.current.picks[player.id])).map(player => player.id);
  s.act('start_game', { skipPregamePlayerIds: waiting });
  s.act('bind_god', { gameRound: 8, rankings: s.room.players.map(p => p.id) });
  rank(s); s.act('finish_game');
  assert.throws(() => s.act('prepare_settlement', { skipPostgamePlayerIds: [] }), { status: 409 });
  s.act('prepare_settlement', { skipPostgamePlayerIds: s.room.current.postgamePreparation.waitingIds });
  assert.equal(s.room.phase, 'settlement');
});

test('G15 Spider no-trigger review is mandatory and player submission needs judge approval', () => {
  const s = sourceScenario('spider', 'native'); const q = declare(s, { targetId: s.id(3) });
  s.act('start_game'); rank(s); s.act('finish_game');
  assert.throws(() => s.act('prepare_settlement'), { status: 409 });
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  assert.throws(() => s.act('prepare_settlement'), { status: 409 });
  s.act('resolve_postgame_combat_check', { skillRequestId: q.id, approved: true });
  // Approving the check also confirms the finite kill coverage it attests.
  s.act('prepare_settlement'); assert.equal(score(s, 0).finalScore, 5);
});

test('G16 champion rooster: zero armor must be reviewed; approval yields base9 + Wen2', () => {
  const s = sourceScenario('rooster', 'native'); s.act('start_game');
  // Passive rooster has no skills[] row; its public judge view exposes the
  // synthetic execution root used by the postgame attestation commands.
  const q = { id: s.room.current.postgamePreparation.combatChecks
    .find(check => check.playerId === s.id(0) && check.roleId === roleId('rooster')).skillRequestId };
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]); s.act('finish_game');
  closeCoverage(s, s.id(0), 'kills'); closeCoverage(s, s.id(0), 'courage');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true });
  assert.throws(() => s.act('prepare_settlement'), { status: 409 });
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 0 }, s.players[0]);
  assert.throws(() => s.act('prepare_settlement'), { status: 409 });
  const report = s.room.current.battleReports[0];
  s.act('resolve_skill_battle', { reportId: report.id, approved: true });
  s.act('prepare_settlement'); assert.equal(score(s, 0).finalScore, 11);
});

test('G17 true kill player report → pending cannot score, approval is deduplicated in public settlement', () => {
  const s = sourceScenario('spider', 'native'); const q = declare(s, { targetId: s.id(3) });
  s.act('start_game');
  s.act('record_combat', { skillRequestId: q.id, killerId: s.id(0), victimId: s.id(3), gameRound: 12 }, s.players[0]);
  const r = s.room.current.combatReports[0]; assert.equal(r.status, 'pending');
  assert.equal(s.room.current.combatEvents.length, 0);
  assert.throws(() => s.act('resolve_combat_report', { reportId: r.id, approved: true }, s.players[0]), { status: 403 });
  s.act('resolve_combat_report', { reportId: r.id, approved: true });
  assert.equal(s.room.current.combatEvents.length, 1);
  settle(s, { eliminationRounds: { 3: 12 }, afterFinish: () => s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: false }) }); assert.equal(score(s, 0).finalScore, 6);
});

test('G18 demo controller uses isolated public room actions without changing another real room', () => {
  const engine = createTestEngine({}, { randomInt: max => max - 1 });
  const judge = engine.createSession({ name: 'DemoJudge#1001', role: 'judge' });
  const real = engine.createRoom(judge.token, { title: 'untouched' });
  const demo = engine.createRoom(judge.token, { title: 'controlled demo' });
  const controller = new DemoController(engine, { random: () => 0.4 });
  for (let count = 0; count < 8; count++) controller.fillSeat(demo.id, judge.token);
  engine.action(demo.id, judge.token, { type: 'draw', revision: engine.getRoom(demo.id).revision });
  engine.action(demo.id, judge.token, { type: 'advance', revision: engine.getRoom(demo.id).revision });
  for (let count = 0; count < 100; count++) if (!controller.step(demo.id, judge.token).more) break;
  assert.equal(engine.getRoom(demo.id).players.length, 8);
  assert.deepEqual(engine.getRoom(real.id), real);
});
