import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

test('playing player: the officials panel shows the God and the live status without disclosing the target',
  async t => {
    const { display, control } = roomSample('playing-display-player');
    const symbiosis = { id: 'GOD', name: '上帝甲', animalKey: null, boundPlayerId: null, total: 0, judgeLevel: 'master' };
    const playing = { ...display.playing, symbiosisStatus: '共生已绑定 · 第 9 回合起生效' };
    const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
    const referees = [{ id: 'AUX', name: '辅助乙' }];
    dom.mount(Playing, { display: { scores: [], history: [], ...display, referees, symbiosis, playing }, control,
      registrations: [], busy: false, submit: async () => assert.fail('viewing is not submitting') });
    const panel = dom.root.querySelector('[aria-label="裁判席"]');
    assert.match(panel.textContent, /共生已绑定 · 第 9 回合起生效/);
    assert.equal(panel.querySelector('h2').textContent, '裁判席');
    const god = panel.querySelector('.official-god');
    assert.equal(god.querySelector('.official-role').textContent, '本局上帝');
    assert.equal(god.querySelector('h3').textContent, '上帝甲');
    assert.equal(god.querySelector('.official-level').textContent, '宗师上帝', 'the God card shows its earned tier');
    const card = [...panel.querySelectorAll('.official-card:not(.official-god)')].find(row => row.textContent.includes('辅助乙'));
    assert.equal(card.querySelector('.official-role').textContent, '辅助裁判');
    assert.equal(card.querySelector('.official-level').textContent, '新晋裁判', 'a judge without a tier is newly seated');
    assert.doesNotMatch(panel.textContent, /共生对象：|在结算前不公开/);
  });
