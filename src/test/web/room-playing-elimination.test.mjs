import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

async function mount(t, display, control) {
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, { display: { referees: [], symbiosis: null, scores: [], history: [], ...display }, control, registrations: [],
    busy: false, submit: async () => assert.fail('viewing is not submitting') });
  return id => dom.root.querySelector(`[aria-label="本局选手"] li[data-participant-id="${id}"]`);
}

for (const role of ['judge', 'player', 'observer']) test(`playing ${role}: the winner stays marked and its observed round is not shown`,
  async t => {
    const { display, control } = roomSample(`playing-display-${role}`);
    const seat = await mount(t, display, control);
    const [winner, other] = display.participants;
    assert.equal(winner.placement, 1);
    assert.equal(seat(winner.id).dataset.state, 'winner');
    assert.doesNotMatch(seat(winner.id).textContent, /回合淘汰/);
    assert.equal(seat(other.id).dataset.state, 'alive');
    assert.match(seat(other.id).textContent, /仍在场上/);
  });

test('playing: a registered elimination greys the seat and names the accepted round; a companion marker waits for registration',
  async t => {
    const { display, control } = roomSample('playing-display-judge');
    const [first, second] = display.participants;
    const participants = [{ ...first, placement: 8 }, { ...second, placement: null }];
    const seats = display.playing.seats.map(row => row.playerId === first.id ? { ...row, eliminationRound: 6 }
      : { ...row, eliminated: true, eliminationRound: null });
    const seat = await mount(t, { ...display, participants, playing: { ...display.playing, seats } }, control);
    assert.equal(seat(first.id).dataset.state, 'out');
    assert.match(seat(first.id).querySelector('.lineup-result-state').textContent, /^第 8 名 · 已出局 · 第 6 回合淘汰$/);
    assert.equal(seat(second.id).dataset.state, 'out');
    assert.equal(seat(second.id).querySelector('.lineup-result-state').textContent, '伴侣显示已出局 · 待登记名次');
  });
