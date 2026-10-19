import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture({ plannedRounds = 2, workflowVersion = 1 } = {}) {
  const engine = new TournamentEngine({}, { randomInt: () => 0 });
  const god = engine.createSession({ name: '主裁判#1001', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判#1002', role: 'judge' });
  const late = engine.createSession({ name: '后来裁判#1003', role: 'judge' });
  const created = engine.createRoom(god.token, { title: '裁判参与历史', plannedRounds });
  const privateRoom = () => engine.getPrivateRoom(created.id);
  const action = (actor, type, payload = {}) => engine.action(created.id, actor.token, { type, revision: privateRoom().revision, ...payload });
  for (let seat = 1; seat <= 8; seat++) action(god, 'set_seat', { seat, name: `选手${seat}#${2000 + seat}` });
  function stage() {
    const room = privateRoom();
    room.workflowVersion = workflowVersion;
    room.phase = 'playing';
    room.current.rankings = room.players.map(player => player.id);
    room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 6]));
  }
  function remove(actor) {
    const judge = privateRoom().judges.find(item => item.name === actor.name);
    return engine.expireAuxiliaryJudge(created.id, judge.id);
  }
  stage();
  return { engine, god, helper, late, id: created.id, action, privateRoom, stage, remove };
}

const names = round => round.referees.map(referee => referee.name);

test('settlement and next-round cutoffs retain departed and newly joined auxiliary participants', () => {
  const h = fixture();
  h.action(h.helper, 'join_judge');
  const helperId = h.privateRoom().judges.find(judge => judge.name === h.helper.name).id;
  h.action(h.god, 'prepare_settlement');
  const entry = structuredClone(h.privateRoom().current.referees);
  h.remove(h.helper);
  h.action(h.late, 'join_judge');
  const result = h.action(h.god, 'confirm_settlement');
  const archive = result.rounds[0];
  assert.deepEqual(names(archive), [h.god.name, h.helper.name, h.late.name]);
  assert.equal(archive.referees.find(referee => referee.name === h.helper.name).id, helperId);
  assert.equal(archive.referees.find(referee => referee.name === h.helper.name).role, 'auxiliary');
  assert.equal(archive.referees[0].role, 'god');
  assert.ok(entry.every(referee => archive.referees.some(saved => saved.name === referee.name)));
  assert.equal(result.current.referees, undefined, 'the next round starts with an empty participation cutoff');
  assert.equal(archive.results.length, 8, 'auxiliary service adds no player score');
  assert.equal(Object.keys(result.totals).length, 9, 'only players and the God score slot have totals');
  assert.equal(result.totals[helperId], undefined);
  assert.equal(h.engine.isJudge(h.privateRoom(), h.helper), false);
  assert.throws(() => h.action(h.helper, 'rename_room', { title: '无权修改' }), /只有本房间裁判/);
});

test('membership removed before settlement is excluded; disconnected roster members still count', () => {
  const h = fixture();
  h.action(h.helper, 'join_judge');
  h.remove(h.helper);
  h.action(h.late, 'join_judge');
  h.privateRoom().judges.find(judge => judge.name === h.late.name).connected = false;
  h.action(h.god, 'prepare_settlement');
  const result = h.action(h.god, 'confirm_settlement');
  assert.deepEqual(names(result.rounds[0]), [h.god.name, h.late.name]);
  assert.ok(result.rounds[0].referees.every(referee => Object.keys(referee).every(key => ['id', 'name', 'role', 'joinedAt'].includes(key))));
});

test('God transfer uses the final God score owner and archives one identity for each referee', () => {
  const h = fixture();
  h.action(h.helper, 'join_judge');
  h.action(h.god, 'prepare_settlement');
  h.action(h.god, 'transfer_god', { judgeName: h.helper.name });
  h.remove(h.god);
  const result = h.action(h.helper, 'confirm_settlement');
  const archive = result.rounds[0];
  assert.equal(archive.godResult.judgeName, h.helper.name);
  assert.equal(archive.god.judgeName, h.helper.name);
  assert.deepEqual(archive.referees.map(({ name, role }) => ({ name, role })), [
    { name: h.god.name, role: 'auxiliary' }, { name: h.helper.name, role: 'god' },
  ]);
  assert.equal(new Set(names(archive)).size, archive.referees.length);
  assert.equal(h.engine.isJudge(h.privateRoom(), h.god), false);
});

test('archives survive subsequent rounds, public projection and save/restore without restoring permissions', () => {
  const h = fixture();
  h.action(h.helper, 'join_judge');
  h.action(h.god, 'prepare_settlement');
  h.action(h.god, 'confirm_settlement');
  const first = structuredClone(h.privateRoom().rounds[0]);
  h.remove(h.helper);
  h.stage();
  h.action(h.god, 'prepare_settlement');
  h.action(h.god, 'confirm_settlement');
  assert.deepEqual(h.privateRoom().rounds[0], first);
  assert.deepEqual(names(h.privateRoom().rounds[1]), [h.god.name]);
  const restored = new TournamentEngine(h.engine.serialize());
  const room = restored.getPrivateRoom(h.id);
  assert.deepEqual(room.rounds[0], first);
  assert.equal(restored.isJudge(room, h.helper), false);
  assert.equal(room.judges.some(judge => judge.name === h.helper.name), false);
  const projected = projectRoom(restored.getRoom(h.id), { isJudge: false });
  assert.deepEqual(projected.rounds[0].referees, first.referees);
  projected.rounds[0].referees[0].name = '只修改返回值';
  assert.deepEqual(room.rounds[0], first);
});

test('restart overtime commits the same membership union while finished overtime never rewrites past participation', () => {
  const h = fixture({ plannedRounds: 1 });
  h.action(h.helper, 'join_judge');
  h.action(h.god, 'prepare_settlement');
  h.remove(h.helper);
  const next = h.action(h.god, 'add_overtime');
  assert.deepEqual(names(next.rounds[0]), [h.god.name, h.helper.name]);
  h.stage();
  h.action(h.god, 'prepare_settlement');
  h.action(h.god, 'confirm_settlement');
  const history = structuredClone(h.privateRoom().rounds);
  h.action(h.late, 'join_judge');
  h.action(h.god, 'add_overtime');
  assert.deepEqual(h.privateRoom().rounds, history);
});

test('automatic finish-game settlement entry captures participation before a disconnect', () => {
  const h = fixture({ workflowVersion: 2 });
  h.privateRoom().current.picks = Object.fromEntries(h.privateRoom().players.map(player => [player.id, 3]));
  h.action(h.helper, 'join_judge');
  const settlement = h.action(h.god, 'finish_game');
  assert.equal(settlement.phase, 'settlement');
  assert.deepEqual(names(settlement.current), [h.god.name, h.helper.name]);
  h.remove(h.helper);
  const next = h.action(h.god, 'confirm_settlement');
  assert.deepEqual(names(next.rounds[0]), [h.god.name, h.helper.name]);
});
