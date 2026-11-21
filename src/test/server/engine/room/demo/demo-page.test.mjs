import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '#test/server/support/demo-tutorials.mjs';

function pageSession(mode) {
  const f = fixture({ accountId: 'visitor' });
  let sequence = 0;
  let page = f.rooms.read(f.id, f.token, 'visitor', {});
  function submit(command, fields = {}) {
    assert.ok(command, 'the page offered the command');
    page = f.rooms.action(f.id, f.token, {
      ...command.payload, ...fields, type: command.type, revision: page.room.display.revision,
      operationId: (++sequence).toString(16).padStart(32, '0'),
    }, 'visitor', {});
    return page;
  }
  function poll(elapsed = page.demo.nextInMs) {
    assert.ok(Number.isFinite(elapsed) && elapsed >= 0, 'the server scheduled the next read');
    f.clock.now += elapsed;
    page = f.rooms.read(f.id, f.token, 'visitor', {});
    return page;
  }
  function menu(type, direction) {
    return page.demo.controls.find(item => item.command.type === type
      && (direction === undefined || item.command.payload.direction === direction));
  }
  submit(page.demo.controls.find(item => item.command.payload.mode === mode).command);
  return { submit, poll, menu, get page() { return page; }, graduates: f.graduates };
}

function practiceInputs(row) {
  const fields = { ...row.values };
  if (row.command.type === 'adjust') return { value: -3, note: '违规一次' };
  if (row.command.type === 'stage_draft' && !row.command.payload.confirmed) {
    const { animalKey, roles } = row.form.properties;
    const [chosen, ...others] = animalKey.enum.filter(Boolean);
    return { animalKey: chosen, roles: others.slice(0, roles.maxItems) };
  }
  if (row.command.type === 'pick') fields.animalKey ??= row.form.properties.animalKey.enum[0];
  return fields;
}

for (const mode of ['player', 'judge']) test(`${mode} follows only page controls, registrations and poll deadlines to graduation`, () => {
  const s = pageSession(mode), submitted = new Set();
  for (let turn = 0; turn < 1600 && s.page.room.display.stage !== 'finished'; turn++) {
    const { room, demo } = s.page;
    assert.equal(demo.graduated, false);
    if (mode === 'player') assert.notEqual(room.display.viewingAs.role, 'judge');
    const row = room.registrations.find(r => r.id === demo.focusId);
    const command = s.menu('demo_next')?.command ?? s.menu('demo_fill')?.command ?? room.control.command;
    if (command) s.submit(command);
    else if (row) {
      submitted.add(row.command.type);
      s.submit(row.command, practiceInputs(row));
      if (row.command.type === 'join') {
        assert.throws(() => s.submit({ type: 'rename_room', payload: { title: '越权改名' } }), error => error.status === 403);
      }
    } else {
      assert.notEqual(demo.nextInMs, null, `${room.display.stage}: ${demo.message}`);
      s.poll();
    }
  }
  assert.equal(s.page.room.display.stage, 'finished');
  assert.deepEqual(s.page.room.display.history.map(game => game.gameNumber), [1, 2, 3]);
  for (const type of mode === 'player' ? ['join', 'refresh_animal', 'confirm_draw_animal', 'stage_draft', 'confirm_pick_animal']
    : ['choose_god_role', 'adjust']) assert.ok(submitted.has(type), type);
  assert.equal(s.page.demo.graduated, true);
  assert.equal(s.poll(1000).demo.nextInMs, null);
  assert.equal(s.graduates.length, 1);
  assert.equal(s.graduates[0].mode, mode);
});

test('test page selects the real viewer, changes a drawn animal, and restores the room and draw clock', () => {
  const s = pageSession('test');
  assert.equal(s.page.demo.paused, true);
  assert.equal(s.menu('demo_observer_step', -1), undefined);
  s.submit(s.menu('demo_observer_page', 1).command);
  const judge = s.page.room, [first, second] = judge.display.participants;
  assert.equal(judge.display.stage, 'draw');
  const view = s.menu('demo_observer_view');
  assert.ok(view.form.properties.playerId.enum.includes(first.id));
  s.submit(view.command, { playerId: first.id });
  assert.deepEqual(s.page.room.display.viewingAs, { role: 'player', playerId: first.id });
  assert.equal(s.page.room.display.participants.find(p => p.id === second.id).animalKey, null);
  assert.equal(s.page.room.control.command, null);
  assert.throws(() => s.submit({ type: 'choose_god_role', payload: {} }), error => error.status === 403);

  const pick = s.menu('demo_observer_pick');
  assert.ok(pick.form.properties.animalKey.enum.includes(second.animalKey));
  s.submit(pick.command, { playerId: first.id, animalKey: second.animalKey });
  assert.equal(s.page.room.display.participants.find(p => p.id === first.id).animalKey, second.animalKey);
  const oldClock = judge.display.draw.serverNow;
  s.poll(20_000);
  assert.ok(s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
  s.submit(s.menu('demo_observer_step', -1).command);
  assert.equal(s.page.reset, true);
  assert.equal(s.page.room.display.draw.serverNow, oldClock);
  assert.equal(s.page.room.display.participants.find(p => p.id === first.id).animalKey, first.animalKey);
  assert.ok(!s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
  assert.ok(s.page.demo.nextInMs > 0);
  s.poll();
  assert.ok(s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
});

test('automatic page advances on its own clock, pauses on demand and denies test navigation', () => {
  const s = pageSession('auto');
  assert.equal(s.page.room.display.viewingAs.role, 'judge');
  assert.equal(s.menu('demo_observer_step', 1), undefined);
  assert.throws(() => s.submit({ type: 'demo_observer_page', payload: { direction: 1 } }), error => error.status === 403);
  s.poll();
  assert.equal(s.page.room.display.participants.length, 1);
  s.submit(s.menu('demo_pause').command);
  assert.equal(s.page.demo.nextInMs, null);
  assert.equal(s.poll(1000).room.display.participants.length, 1);
  s.submit(s.menu('demo_resume').command);
  assert.equal(s.poll().room.display.participants.length, 2);
  assert.equal(s.page.demo.graduated, false);
});
