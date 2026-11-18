import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function fixture({ phase = 'pregame', game = 1, incomplete = false } = {}) {
  const input = room({ phase });
  setStored(input, 'game', game);
  const picks = ['deer', 'cat', 'rabbit', 'fox', 'bear', 'skunk', 'owl', 'koi'];
  const candidates = ['viper', 'pufferfish', 'monkey', 'lion', 'panda', 'turtle', 'weasel'];
  setStored(input, 'settings', { allowedAnimalKeys: [...picks, ...candidates] });
  setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).judges.push({ id: 'J2', name: 'OtherJudge' });
  const draft = stored(input).draft;
  ids.slice(0, incomplete ? 7 : 8).forEach((id, i) => { draft.picks[id] = picks[i]; });
  if (game > 1) draft.bans.A = ['pufferfish'];
  let serial = 0;
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at, id: () => `prep-${++serial}` });
  const page = actor => engine.getRoomPage('room', actor);
  const setup = actor => page(actor).registrations.find(row => row.id === 'setup:god-role');
  const act = (actor, command, fields) => engine.action('room', actor, { type: command.type,
    ...command.payload, ...fields, revision: engine.roomRevision('room') });
  return { page, setup, act };
}

test('上帝选角对主、辅裁判开放；完成申报后锁定，不向选手或观战者泄露候选、借用或共生声明', () => {
  const f = fixture(), main = 'judge', auxiliary = 'judge2';
  const first = f.setup(main);
  assert.equal(first.status, 'required');
  assert.ok(first.blocking);
  const candidates = first.form.properties.animalKey;
  assert.ok(candidates.enum.includes('skunk'), '允许同选的能力即使已占用也可选');
  assert.ok(!candidates.enum.includes('deer') && !candidates.enum.includes('flamingo'));
  assert.deepEqual(f.setup(auxiliary), first);
  for (const animalKey of candidates.enum) f.act(auxiliary, first.command, { animalKey });
  f.act(auxiliary, first.command, { animalKey: 'viper' });
  const selected = f.setup(main);
  assert.equal(selected.status, 'completed');
  assert.deepEqual(selected.values, { animalKey: 'viper' });
  assert.deepEqual(selected.command, first.command, '选择未随申报锁定前仍可改');
  assert.equal(f.page(auxiliary).registrations.some(row => row.command?.type === 'request_god_skill'), false);
  for (const [role, actor] of [['judge', main], ['player', 'player-A'], ['observer', null]]) {
    const { display, control, registrations } = f.page(actor);
    if (role !== 'judge') {
      assert.equal(display.symbiosis.animalKey, null);
      assert.equal(f.setup(actor), undefined);
      assert.ok(!registrations.some(row => row.subject?.animalKey === 'viper' || row.command?.type === 'request_god_skill'));
    }
    const relevant = registrations.filter(row => row.id === 'setup:god-role' || row.id === 'waive:pregame'
      || row.command?.type === 'request_skill' || row.command?.type === 'request_god_skill');
    publicRoomSample(`pregame-display-${role}`, { display: { stage: display.stage, gameNumber: display.gameNumber, viewingAs: display.viewingAs,
      participants: display.participants, symbiosis: display.symbiosis, referees: display.referees }, registrations: relevant, control });
  }
  const declare = f.page(main).registrations.find(row => row.command?.type === 'request_god_skill');
  f.act(main, declare.command, { payload: { gameRound: 10, targetRank: 2 } });
  const locked = f.setup(auxiliary);
  assert.equal(locked.status, 'completed');
  assert.equal(locked.command, null);
  assert.deepEqual(locked.values, selected.values);
  assert.throws(() => f.act(auxiliary, selected.command, { animalKey: 'lion' }), { status: 409 });
});

test('准备登记沿命令真实阶段与八位名单：首局抽签可提前选，后局待禁用完成，缺选手选择不发命令', () => {
  assert.equal(fixture({ phase: 'draw' }).setup('judge').status, 'available');
  assert.equal(fixture({ phase: 'draw', game: 2 }).setup('judge'), undefined);
  assert.equal(fixture({ incomplete: true }).setup('judge').command, null);
  const later = fixture({ game: 2 });
  const row = later.setup('judge');
  assert.ok(!row.form.properties.animalKey.enum.includes('pufferfish'));
  assert.throws(() => later.act('judge', row.command, { animalKey: 'pufferfish' }), { status: 409 });
});
