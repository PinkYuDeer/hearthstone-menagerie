import assert from 'node:assert/strict';
import { fixture } from '#test/server/support/demo-tutorials.mjs';

/** A demo page driven only through what the page offers (shared by the demo-page-* tests). */

export function pageSession(mode) {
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

export function practiceInputs(row) {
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
