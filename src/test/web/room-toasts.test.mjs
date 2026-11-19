import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const { h } = createRequire(import.meta.url)('preact');

async function harness(t) {
  const dom = roomDom(t);
  const { useRoomToasts, RoomToasts } = await loadRoomModule(t, 'components/room-toasts.tsx');
  const Harness = ({ display, rows }) => h(RoomToasts, { toasts: useRoomToasts(display, rows) });
  const show = (display, rows) => dom.mount(Harness, { display, rows });
  const toasts = () => [...dom.root.querySelectorAll('.room-toast')].map(node => [node.textContent, node.hasAttribute('data-error')]);
  return { dom, show, toasts };
}

test('toasts: opening the page raises nothing; the viewer\'s waiting submission raises confirmed or sent back on the next push',
  async t => {
    const display = { ...roomSample('playing-display-player').display, resultConflicts: [] };
    const [waiting] = roomSample('execution-playing-owner-waiting').registrations;
    const { show, toasts } = await harness(t);
    show(display, [waiting]);
    assert.deepEqual(toasts(), []);
    show({ ...display }, [{ ...waiting, status: 'completed' }]);
    assert.deepEqual(toasts(), [[`「${waiting.title}」已确认`, false]]);
    show({ ...display }, [{ ...waiting, status: 'waiting' }]);
    show({ ...display }, [{ ...waiting, status: 'available' }]);
    assert.deepEqual(toasts().at(-1), [`「${waiting.title}」已退回，可重新登记`, true]);
    show({ ...display, playing: { ...display.playing, notices: ['狐狸魅惑于第 6 回合生效'] } }, [{ ...waiting, status: 'available' }]);
    assert.deepEqual(toasts().at(-1), ['狐狸魅惑于第 6 回合生效', false]);
  });

test('toasts: a pick taken by a higher priority, and a new result conflict for the judge, raise error bubbles that leave',
  async t => {
    const { display: sample, registrations } = roomSample('draft-pick-player');
    const display = { resultConflicts: [], ...sample };
    const { dom, show, toasts } = await harness(t);
    show(display, registrations);
    const lost = display.participants.map(person => person.id === display.viewingAs.playerId ? { ...person, animalKey: null } : person);
    show({ ...display, participants: lost }, registrations);
    assert.deepEqual(toasts(), [['优先级更高的选手选择了你的动物，请重新选择', true]]);
    const judge = roomSample('playing-display-judge').display;
    show({ ...judge, resultConflicts: [] }, []);
    show({ ...judge }, []);
    assert.deepEqual(toasts().at(-1), ['名次登记与采集结果出现新的冲突，请核对', true]);
    await dom.act(() => new Promise(resolve => setTimeout(resolve, 5200)));
    assert.deepEqual(toasts(), []);
  });

test('toasts: a different game, stage or viewer starts a new baseline instead of reporting the difference', async t => {
  const display = { ...roomSample('playing-display-player').display, resultConflicts: [] };
  const [waiting] = roomSample('execution-playing-owner-waiting').registrations;
  const { show, toasts } = await harness(t);
  show(display, [waiting]);
  show({ ...display, stage: 'postgame' }, [{ ...waiting, status: 'completed' }]);
  show({ ...display, stage: 'postgame', viewingAs: { role: 'observer', playerId: null } }, [{ ...waiting, status: 'available' }]);
  assert.deepEqual(toasts(), []);
});
