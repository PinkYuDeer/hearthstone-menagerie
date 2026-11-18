import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { ids, physicalFact, room, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

// Start with real input facts, not a fabricated archive. The engine's final confirmation creates the frozen game.
function finalGame() {
  const input = room({ phase: 'settlement' });
  setStored(input, 'plannedGames', 1);
  for (const [index, playerId] of ids.entries()) {
    physicalFact(input, 'placement.final', { playerId }, { rank: index + 1 }, `placement-${playerId}`);
    if (index) physicalFact(input, 'eliminationRound', { playerId }, { gameRound: 20 - index }, `death-${playerId}`);
  }
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 19 });
  return createTestEngine({ rooms: { room: input }, sessions: sessions() });
}

test('finished: reopen the archived result; inspecting or cancelling overtime never writes, confirming adds exactly one game', async t => {
  const final = finalGame(), id = 'room';
  const confirm = final.getRoomPage(id, 'judge').control;
  assert.equal(confirm.next, 'finished');
  final.action(id, 'judge', { ...confirm.command.payload, type: confirm.command.type, revision: final.roomRevision(id) });
  const oldHistory = final.getRoomPage(id).display.history;
  const saved = final.serialize(), frozen = structuredClone(stored(saved.rooms[id]).games);
  const engine = createTestEngine(JSON.parse(JSON.stringify(saved)));
  const { Finished } = await loadRoomModule(t, 'phases/finished.tsx');
  const dom = roomDom(t), sent = [];
  const read = token => engine.getRoomPage(id, token);
  const page = read('judge'), revision = page.display.revision;
  assert.equal(page.display.stage, 'finished');
  assert.deepEqual(page.display.history, oldHistory);
  dom.mount(Finished, { ...page, busy: false, submit: async command => {
    engine.action(id, 'judge', { ...command.payload, type: command.type, revision });
    sent.push(command);
  } });
  const overtime = page.registrations.find(row => row.command?.type === 'add_overtime');
  const panel = dom.root.querySelector('[aria-label="追加一局"]');
  assert.ok(overtime?.confirmation && panel);
  const click = title => dom.act(async () => {
    const button = [...panel.querySelectorAll('button')].find(item => item.textContent === title);
    assert.ok(button && !button.disabled, title);
    button.click();
  });
  await click(overtime.title);
  assert.ok(panel.textContent.includes(overtime.confirmation));
  await click('取消');
  assert.deepEqual(sent, []);
  assert.equal(read().display.stage, 'finished');
  assert.equal(engine.roomRevision(id), revision);
  await click(overtime.title);
  await click('确认提交');
  assert.deepEqual(sent, [overtime.command]);
  const after = read();
  assert.equal(after.display.stage, 'ban');
  assert.equal(after.display.gameNumber, 2);
  // ban has a smaller history display than finished; compare their common public score rows and then the full archive.
  const scores = history => history.map(({ gameNumber, scores }) => ({ gameNumber, scores }));
  assert.deepEqual(scores(after.display.history), scores(oldHistory), 'the observer still sees the identical frozen scores');
  assert.deepEqual(stored(engine.serialize().rooms[id]).games, frozen, 'reopening the room never edits its archived input or output');
});
