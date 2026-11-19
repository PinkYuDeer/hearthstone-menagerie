import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

test('playing player: the God panel says only whether the binding exists, and that its target stays private until settlement',
  async t => {
    const { display, control } = roomSample('playing-display-player');
    const symbiosis = { id: 'GOD', name: '上帝甲', animalKey: null, boundPlayerId: null, total: 0 };
    const playing = { ...display.playing, symbiosisStatus: '共生已绑定 · 第 9 回合起生效' };
    const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
    dom.mount(Playing, { display: { referees: [], scores: [], history: [], ...display, symbiosis, playing }, control,
      registrations: [], busy: false, submit: async () => assert.fail('viewing is not submitting') });
    const panel = dom.root.querySelector('[aria-label="上帝与裁判席"]');
    assert.match(panel.textContent, /共生已绑定 · 第 9 回合起生效/);
    assert.match(panel.textContent, /共生对象与技能详情在结算前不公开/);
    assert.doesNotMatch(panel.textContent, /共生对象：/);
  });
