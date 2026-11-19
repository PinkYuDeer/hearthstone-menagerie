import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const { h } = createRequire(import.meta.url)('preact');

function fakeBell() {
  const calls = [];
  let notify = () => undefined, state = 'idle';
  return { calls, create(onState) {
    notify = onState;
    return { update(active) {
      calls.push(active);
      state = active ? 'blocked' : 'idle';
      notify(state);
    }, unlock() {
      calls.push('unlock');
      if (state === 'blocked') notify(state = 'playing');
    }, destroy() {
      calls.push('destroy');
    }, get state() {
      return state;
    } };
  } };
}

async function mountReminder(t, sample) {
  const dom = roomDom(t);
  const { useWorkReminder, WorkReminder } = await loadRoomModule(t, 'components/work-reminder.tsx');
  const bell = fakeBell();
  const Harness = ({ display, rows }) => h(WorkReminder, { display, reminder: useWorkReminder(display, rows, { createAudio: bell.create }) });
  const show = rows => dom.mount(Harness, { display: sample.display, rows });
  return { dom, bell, show, banner: () => dom.root.querySelector('[aria-label="待处理提醒"]') };
}

test('reminder: a required row for this viewer rings; enable sound unlocks; acknowledging silences and survives a remount', async t => {
  const sample = roomSample('declaration-pregame-player-required');
  const row = sample.registrations.find(item => item.status === 'required');
  assert.ok(row?.command, 'sample has one required registration with a command');
  const { dom, bell, show, banner } = await mountReminder(t, { display: roomSample('pregame-display-player').display });
  show([row]);
  assert.equal(banner().getAttribute('role'), 'alert');
  assert.match(banner().textContent, /需要你处理 · 1 项/);
  assert.ok(banner().textContent.includes(row.title));
  assert.equal(bell.calls.at(-1), true);
  const enable = [...banner().querySelectorAll('button')].find(button => button.textContent === '开启声音');
  assert.ok(enable, 'a blocked bell offers the enable-sound button');
  await dom.act(() => enable.click());
  assert.match(banner().textContent, /声音提醒中/);
  const ack = [...banner().querySelectorAll('button')].find(button => button.textContent === '已知晓');
  await dom.act(() => ack.click());
  assert.equal(bell.calls.at(-1), false);
  assert.equal(banner().getAttribute('role'), 'status');
  assert.match(banner().textContent, /提醒已停止/);
  assert.equal(JSON.parse(sessionStorage.getItem('zoo_room_quiet_reminders')).length, 1);
  dom.unmount();
  show([row]);
  assert.equal(banner().getAttribute('role'), 'status', 'the same work stays quiet after a reload in this tab');
});

test('reminder: available, waiting, completed and seat rows never ring; a new required row rings again', async t => {
  const display = roomSample('pregame-display-player').display;
  const rows = ['declaration-pregame-player-completed', 'declaration-pregame-judge-waiting', 'lobby-display-judge']
    .flatMap(name => roomSample(name).registrations);
  assert.ok(rows.length && rows.every(row => row.status !== 'required'));
  const { bell, show, banner } = await mountReminder(t, { display });
  show(rows);
  assert.equal(banner(), null);
  assert.ok(!bell.calls.includes(true));
  const required = roomSample('declaration-pregame-player-required').registrations.find(item => item.status === 'required');
  show([...rows, required]);
  assert.equal(banner().getAttribute('role'), 'alert');
  assert.equal(bell.calls.at(-1), true);
});

test('reminder: a judge sees the referee wording and "go" opens the matching registration card', async t => {
  const sample = roomSample('observation-playing-judge-target');
  const row = sample.registrations.find(item => item.status === 'required');
  const display = roomSample('playing-display-judge').display;
  const { dom, show, banner } = await mountReminder(t, { display });
  const { registrationAnchor } = await loadRoomModule(t, 'registrations/anchor.ts');
  const card = dom.document.createElement('details');
  card.id = registrationAnchor(row.id);
  card.append(dom.document.createElement('summary'));
  dom.document.body.append(card);
  show([row]);
  assert.match(banner().textContent, /裁判有待处理事项 · 1 项/);
  await dom.act(() => [...banner().querySelectorAll('button')].find(button => button.textContent === '前往处理').click());
  assert.equal(card.open, true);
});
