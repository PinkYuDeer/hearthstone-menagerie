import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { at, ids, room, sessions, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function game() {
  const input = room({ phase: 'settlement' });
  setStored(input, 'plannedGames', 2);
  setStored(input, 'settings', { allowedAnimalKeys: ['deer', 'cat', 'rabbit', 'mouse', 'fox', 'turtle', 'koi', 'bear', 'spider',
    'viper', 'panda', 'elephant', 'owl', 'skunk', 'peacock'] });
  ids.forEach((playerId, i) => {
    physicalFact(input, 'placement.final', { playerId }, { rank: i + 1 }, `rank-${playerId}`);
    if (i) physicalFact(input, 'eliminationRound', { playerId }, { gameRound: 18 - i }, `out-${playerId}`);
  });
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 17 });
  let seq = 0;
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at, id: () => `draft-id-${++seq}` });
  const page = token => engine.getRoomPage('room', token);
  const act = (token, cmd, answers = {}, revision = engine.roomRevision('room')) => engine.action('room', token,
    { ...cmd.payload, ...answers, type: cmd.type, revision });
  act('judge', page('judge').control.command);
  const row = (token, id) => page(token).registrations.find(r => r.id === 'draft:' + id);
  const samples = (stage, owner) => {
    for (const [role, token] of [['judge', 'judge'], ['player', 'player-' + owner], ['observer', null]]) {
      const { display, registrations, control } = page(token);
      const relevant = registrations.filter(r => r.subject.playerId === owner && r.id.startsWith('draft:') || r.id === 'waive:pick');
      publicRoomSample(`draft-${stage}-${role}`, { display: { stage: display.stage, viewingAs: display.viewingAs, gameNumber: display.gameNumber,
        participants: display.participants, draft: display.draft }, registrations: relevant, control });
    }
  };
  return { act, page, row, samples };
}

const member = id => 'player-' + id;

test('依次暂存不公开选禁；只有已存满额的本人或裁判可锁定，旧的同席确认不能覆盖更新', () => {
  const f = game();
  for (const [id, animalKey, roles] of [['H', 'deer', ['cat']], ['G', 'rabbit', ['mouse', 'fox']], ['F', 'turtle', ['koi', 'bear', 'spider']]]) {
    const actor = member(id), page = f.page(actor), stage = f.row(actor, `stage:${id}`);
    assert.equal(page.display.draft.turnId, id);
    assert.equal(stage.form.properties.roles.maxItems, roles.length);
    assert.deepEqual(f.row('judge', `stage:${id}`).command, stage.command);
    assert.equal(f.row('player-A', `stage:${id}`), undefined);
    assert.ok(!f.row(actor, `lock:${id}`));
    f.act(actor, stage.command, { animalKey, roles });
    const lock = f.row(actor, `lock:${id}`);
    assert.equal(lock.status, 'required');
    if (id === 'H') {
      const before = f.page(actor).display.revision;
      f.samples('ban', id);
      const observer = f.page(null);
      assert.equal(observer.display.participants.find(p => p.id === id).animalKey, null);
      assert.deepEqual(observer.display.participants.find(p => p.id === id).bans, []);
      const edit = f.row(actor, `stage:${id}`);
      f.act(actor, edit.command, { animalKey, roles: [] });
      assert.throws(() => f.act('judge', lock.command, {}, before), { status: 409 });
      f.act(actor, f.row(actor, `stage:${id}`).command, { animalKey, roles });
    }
    f.act(actor, f.row(actor, `lock:${id}`).command);
    assert.equal(f.page(null).display.participants.find(p => p.id === id).animalKey, animalKey);
    assert.deepEqual(f.page(null).display.participants.find(p => p.id === id).bans, roles);
  }
  assert.equal(f.page(null).display.stage, 'pick');
});

test('众选私选不改变别人的候选；跨席并发按实际优先级，轮次、阶段和本席基准过期均被拒绝', () => {
  const f = game();
  const stage = f.row('player-H', 'stage:H');
  for (const [id, animalKey, roles] of [['H', 'deer', ['cat']], ['G', 'rabbit', ['mouse', 'fox']], ['F', 'turtle', ['koi', 'bear', 'spider']]]) {
    f.act('judge', f.row('judge', `stage:${id}`).command, { animalKey, roles });
    f.act('judge', f.row('judge', `lock:${id}`).command);
  }
  assert.throws(() => f.act('player-H', stage.command, { animalKey: 'deer', roles: ['cat'] }), { status: 409 });
  const low = f.row('player-A', 'pick:A'), high = f.row('player-E', 'pick:E');
  const lowPage = f.page('player-A'), revision = lowPage.display.revision;
  f.act('player-E', high.command, { animalKey: 'elephant' });
  assert.equal(f.row(null, 'pick:E'), undefined);
  assert.deepEqual(f.row('player-A', 'pick:A'), low, '候选列表和固定参数不能泄露高优先级未确认的具体身份');
  assert.deepEqual(f.page('player-A').display.draft, lowPage.display.draft);
  assert.throws(() => f.act('player-A', low.command, { animalKey: 'elephant' }, revision), /该选择未能保留/);
  f.act('player-A', low.command, { animalKey: 'viper' }, revision);
  assert.throws(() => f.act('player-A', low.command, { animalKey: 'panda' }, revision), { status: 409 });
  const clear = f.row('player-A', 'clear:A');
  assert.throws(() => f.act('player-A', { ...clear.command, payload: { ...clear.command.payload, draftRound: 3 } }), { status: 409 });
  f.act('player-A', clear.command);
  assert.ok(!f.row('player-A', 'ready:A'));
  f.act('player-A', f.row('player-A', 'pick:A').command, { animalKey: 'viper' });
  f.act('player-A', f.row('player-A', 'ready:A').command);
  assert.equal(f.row('judge', 'ready:A'), undefined, '裁判不能代替选手确认众选就绪');
  assert.equal(f.page(null).display.participants.find(p => p.id === 'A').animalKey, 'viper');
  f.act('player-A', f.row('player-A', 'ready:A').command);
  assert.equal(f.page(null).display.participants.find(p => p.id === 'A').animalKey, null);
  f.act('player-A', f.row('player-A', 'ready:A').command);
  f.act('player-E', f.row('player-E', 'pick:E').command, { animalKey: 'viper' });
  assert.equal(f.row('player-A', 'ready:A'), undefined, '更高优先级可替换已就绪席位，其旧就绪一并失效');
  f.samples('pick', 'E');
});
