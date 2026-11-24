import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

test('playing player: the officials panel shows the God and the live status without disclosing the target',
  async t => {
    const { display, control } = roomSample('playing-display-player');
    const symbiosis = { id: 'GOD', name: '上帝甲', animalKey: null, boundPlayerId: null, total: 0 };
    const playing = { ...display.playing, symbiosisStatus: '共生已绑定 · 第 9 回合起生效' };
    const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
    dom.mount(Playing, { display: { referees: [], scores: [], history: [], ...display, symbiosis, playing }, control,
      registrations: [], busy: false, submit: async () => assert.fail('viewing is not submitting') });
    const panel = dom.root.querySelector('[aria-label="裁判席"]');
    assert.match(panel.textContent, /共生已绑定 · 第 9 回合起生效/);
    assert.equal(panel.querySelector('h2').textContent, '裁判席');
    assert.equal(panel.querySelector('.phase-official h3 small').textContent, '上帝');
    assert.doesNotMatch(panel.textContent, /共生对象：|在结算前不公开/);
  });
