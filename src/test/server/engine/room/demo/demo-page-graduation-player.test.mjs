import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSession, practiceInputs } from '#test/server/support/demo-page-session.mjs';

const mode = 'player';
test(`${mode} follows only page controls, registrations and poll deadlines to graduation`, () => {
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
