import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const value = number => number == null ? '—' : String(number);

for (const role of ['judge', 'player', 'observer']) test(`finished ${role}: read the total and both frozen games with the keyboard and no writes`, async t => {
  const { display, control, registrations } = roomSample(`finished-display-${role}`);
  const dom = roomDom(t), { Finished } = await loadRoomModule(t, 'phases/finished.tsx');
  const sent = [], model = { resultConflicts: [], scores: [], referees: [], symbiosis: null, ...display };
  dom.mount(Finished, { display: model, control, registrations, busy: false, submit: async cmd => { sent.push(cmd); } });
  const region = name => dom.root.querySelector(`[aria-label="${name}"]`);
  const winner = region('赛事结果'), names = new Map([...display.participants, display.symbiosis].filter(Boolean).map(p => [p.id, p.name]));
  assert.ok(display.finished.winnerIds.length > 1, 'actual tied finish, not a UI tie-break simulation');
  for (const id of display.finished.winnerIds) assert.ok(winner.textContent.includes(names.get(id)));
  assert.match(winner.textContent, /并列/);
  const tabs = region('选择赛事总计或分局');
  const active = () => tabs.querySelector('[role="tab"][aria-selected="true"]');
  const panel = () => dom.document.getElementById(active().getAttribute('aria-controls'));
  assert.equal(active().textContent, '总计');
  const totals = panel().querySelector('table');
  assert.deepEqual([...totals.querySelectorAll('tbody tr')].map(row => row.dataset.participantId), display.standings.map(s => s.id));
  assert.equal(totals.caption.textContent, '赛事总榜');
  const columns = [...totals.querySelectorAll('thead th')].map(th => th.textContent);
  for (const { id, total, rank } of display.standings) {
    const cells = totals.querySelector(`tr[data-participant-id="${id}"]`).cells;
    assert.equal(Boolean(cells[0].querySelector('svg')), rank <= 3);
    assert.equal(cells[columns.indexOf('总积分')].textContent, value(total));
    assert.equal(cells[columns.indexOf('最高单局')].textContent, value(display.finished.highestById[id]));
    for (const game of display.history) {
      const amount = game.scores.find(row => row.participantId === id)?.total;
      assert.equal(cells[columns.indexOf(`第 ${game.gameNumber} 局`)].querySelector('.history-round-score').textContent, value(amount));
    }
  }
  active().focus();
  async function key(key) {
    await dom.act(() => active().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    assert.equal(dom.document.activeElement, active(), 'the selected tab has keyboard focus');
  }
  assert.equal(display.history.length, 2, 'the producer sample has two independently confirmed histories');
  for (const game of display.history) {
    await key('ArrowRight');
    assert.equal(active().textContent, `第 ${game.gameNumber} 局`);
    const caption = [...panel().querySelectorAll('caption')].find(el => el.textContent === `第 ${game.gameNumber} 局冻结积分明细`);
    assert.ok(caption);
    const table = caption.closest('table'), headers = [...table.querySelectorAll('thead th')].map(cell => cell.textContent);
    const amounts = [...table.querySelectorAll('tbody tr')].map(row => row.cells[headers.indexOf('本局积分')].textContent);
    assert.deepEqual(amounts.toSorted(), game.scores.map(score => value(score.total)).toSorted(), 'visible amounts come from that frozen game');
    const refs = region('本局参与裁判');
    for (const referee of game.referees) assert.ok(refs.textContent.includes(referee.name), `referee in game ${game.gameNumber}`);
    const identities = panel().querySelector('[aria-label="本局归档身份"]');
    if (game.identities.some(person => !person.name && person.kind === 'player')) assert.match(identities.textContent, /当时姓名未记录/);
    for (const person of game.identities) {
      const card = identities.querySelector(`[data-participant-id="${person.id}"]`);
      assert.ok(card);
      assert.equal(card.textContent.includes('确认形态'), Boolean(person.formAnimalKey));
      assert.equal(card.textContent.includes('复制能力'), Boolean(person.copiedAnimalKey));
    }
    const records = panel().querySelector('details.finished-records');
    const visible = registrations.filter(row => !row.command && row.subject.gameNumber === game.gameNumber);
    assert.equal(Boolean(records), Boolean(visible.length));
    if (records) {
      assert.equal(records.open, false);
      records.open = true;
      for (const row of visible) assert.ok(records.textContent.includes(row.title));
      for (const row of registrations.filter(row => !row.command && row.subject.gameNumber !== game.gameNumber)) {
        assert.ok(!records.textContent.includes(row.title), 'a supplement from another game stays out of the selected archive');
      }
    }
  }
  await key('Home');
  assert.equal(active().textContent, '总计');
  const overtime = registrations.find(row => row.command?.type === 'add_overtime');
  assert.equal(Boolean(region('追加一局')), Boolean(overtime));
  assert.deepEqual(sent, [], 'selecting an archived game or returning to totals has no command path');
});
