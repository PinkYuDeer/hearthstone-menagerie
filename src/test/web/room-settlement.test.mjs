import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const roles = ['judge', 'player', 'observer'];
const numberText = n => n == null ? '—' : String(n);

for (const role of roles) test(`settlement ${role}: the score sheet and cumulative preview follow the delivered result`, async t => {
  const { display, registrations, control } = roomSample(`settlement-display-${role}`);
  const { Settlement } = await loadRoomModule(t, 'phases/settlement.tsx');
  const dom = roomDom(t), sent = [];
  const model = { history: [], referees: [], resultConflicts: [], ...display };
  dom.mount(Settlement, { display: model, registrations, control, busy: false, submit: async command => { sent.push(command); } });
  const section = label => dom.root.querySelector(`[aria-label="${label}"]`);
  const names = new Map([...display.participants, display.symbiosis].filter(Boolean).map(person => [person.id, person.name]));
  const current = section('本局成绩');
  const sheet = current.querySelector('table');
  for (const referee of display.settlement.referees) assert.ok(current.textContent.includes(referee.name));
  assert.equal(sheet.caption.textContent, '本局积分明细');
  const headers = [...sheet.querySelectorAll('thead th')].map(cell => cell.textContent);
  for (const score of display.scores) {
    const name = names.get(score.participantId);
    const row = [...sheet.querySelectorAll('tbody tr')].find(tr => {
      const th = tr.querySelector('th');
      const shown = (th.querySelector('summary') ?? th).textContent.trim();
      return shown === name || shown === `上帝 · ${name}`;
    });
    assert.ok(row, `score for ${name}`);
    const cells = Object.fromEntries([...row.cells].map((cell, i) => [headers[i], cell.textContent]));
    for (const [key, label] of [['base', '基础'], ['skill', '技能'], ['adjustment', '修正'], ['penalty', '罚分'], ['total', '本局']]) {
      assert.equal(cells[label], numberText(score[key]), `${role}/${name}/${label}`);
    }
    for (const part of score.details) assert.ok(row.textContent.includes(part.label), `source of ${name}'s skill score`);
    const reasons = [...row.querySelectorAll('[aria-label="违规扣分明细"] li')].map(li => li.textContent);
    assert.equal(reasons.length, score.penalties?.length ?? 0, 'only the delivered penalty reasons are public in this view');
    for (const [index, penalty] of (score.penalties ?? []).entries()) assert.ok(reasons[index].includes(penalty.label));
  }
  const preview = section('累计积分预览'), saved = section('已归档成绩');
  assert.ok(preview && saved, 'pending totals must not be presented as already archived');
  const checkStanding = (element, standings) => {
    assert.ok(element);
    const items = [...element.children];
    assert.equal(items.length, standings.length);
    for (const [i, { id, rank, total }] of standings.entries()) {
      const text = items[i].textContent.replace(/\s+/gu, ' ');
      assert.ok(text.includes(names.get(id)), 'use the ordering supplied by the server');
      assert.ok(text.includes(`第 ${rank} 名`) && text.endsWith(`${total} 分`), text);
    }
  };
  if (display.settlement.previewStandings) checkStanding(preview.querySelector('[aria-label="含本局的累计积分"]'), display.settlement.previewStandings);
  else assert.match(preview.textContent, /累计排名待确认/);
  if (model.history.length) checkStanding(saved.querySelector('[aria-label="已归档累计积分"]'), display.standings);
  else assert.equal(section('已归档累计积分'), null);
  const gate = section('确认归档');
  const button = gate?.querySelector('button:not([disabled])');
  if (control.command) {
    assert.ok(button);
    await dom.act(async () => button.click());
    assert.deepEqual(sent, [control.command]);
  } else assert.equal(button ?? null, null, 'no ordinary archive command in this view');
  const list = section('当前登记');
  for (const row of registrations) assert.ok(list.textContent.includes(row.title));
  if (role === 'observer') assert.equal(sheet.querySelector('button'), null, 'observer sees the amounts, not referee correction shortcuts');
}
);
