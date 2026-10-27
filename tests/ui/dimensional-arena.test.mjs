import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { profileNameMarkup } from '../../dist/js/tournament/room-header.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';

const primitives = readFileSync(new URL('../../dist/js/dimensional-identity.js', import.meta.url), 'utf8');
const arena = readFileSync(new URL('../../dist/js/dimensional-arena.js', import.meta.url), 'utf8');
const owners = ['四维#51547', '唛唛唛朴#5320', '天道啊啊啊#5541', '闪亮培根#5713'];

// Model only the selectors used by the decoration adapter, retaining real shared
// markup, row sizing and orbit selection. Each fixture owns its live contents.
function element(name = '') {
  const classes = new Set();
  return {
    textContent: name, innerHTML: '', insertions: [], dataset: {},
    style: { properties: {}, setProperty(key, value) { this.properties[key] = value; } },
    classList: { contains: value => classes.has(value), add: (...values) => values.forEach(value => classes.add(value)) },
    getBoundingClientRect: () => ({ left: 0, right: 900, width: 900 }),
    insertAdjacentHTML(_position, markup) { this.insertions.push(markup); },
    querySelector(selector) { return selector === '.dimensional-name' && this.innerHTML.includes('class="dimensional-name"') ? {} : null; },
    querySelectorAll: () => [],
  };
}

function fixture(name) {
  const seat = element(), standing = element(), row = element(), person = element();
  const links = Object.fromEntries(['seat', 'standing', 'history', 'champion'].map(key => [key, element(name)]));
  seat.querySelector = () => links.seat;
  standing.querySelector = () => links.standing;
  person.querySelector = () => links.history;
  person.closest = () => row;
  row.cells = [element(), element(), element()];
  return { name, links, seat, standing, row, person };
}

function harness(names = owners, { demo = false } = {}) {
  const fixtures = names.map(fixture), champion = element(), body = element();
  champion.querySelectorAll = selector => selector === '.champion-name .profile-name-link'
    ? (demo ? [] : fixtures.map(item => item.links.champion)) : [];
  if (demo) for (const item of fixtures) {
    item.seat.querySelector = item.standing.querySelector = item.person.querySelector = () => null;
  }
  const collections = {
    '.seat-card.occupied': fixtures.map(item => item.seat),
    '.leaderboard > li': fixtures.map(item => item.standing),
    '.history-person': fixtures.map(item => item.person),
    '.champion-panel': [champion],
  };
  const app = { querySelectorAll: selector => collections[selector] || [] };
  let rerender;
  const context = vm.createContext({
    document: { body, getElementById: () => app, addEventListener() {} },
    window: { addEventListener() {} },
    MutationObserver: class { constructor(callback) { rerender = callback; } observe() {} },
  });
  vm.runInContext(primitives, context);
  // The sponsor tooltip is an independent pointer interaction; the adapter's
  // account selection still executes all real decoration primitives below.
  context.ZooDimensionalIdentity = { ...context.ZooDimensionalIdentity, installSponsorTooltip() {} };
  vm.runInContext(arena, context);
  return { fixtures, champion, body, rerender };
}

test('all effect owners keep their names and share the same effect in every tournament region', () => {
  const h = harness([...owners, '普通玩家#1234']);
  assert.equal(h.body.dataset.dimensionPalette, 'violet');
  assert.equal(h.body.style.properties['--dimension-period'], '8s');
  assert.equal(h.body.style.properties['--dimension-intensity'], 1);
  for (const item of h.fixtures.slice(0, owners.length)) {
    for (const link of Object.values(item.links)) {
      assert.ok(link.innerHTML.includes(`<span class="dimensional-name-text">${item.name}</span>`));
      assert.equal((link.innerHTML.match(/class="dimensional-name"/g) || []).length, 1);
    }
    for (const region of [item.seat, item.standing, item.row]) assert.equal(region.classList.contains('dimensional-identity'), true);
    assert.equal(item.seat.insertions.length, 1);
    assert.match(item.seat.insertions[0], /class="dimensional-ornament"/);
    assert.equal(item.standing.insertions.length, 1);
    assert.equal(item.row.cells[1].insertions.length, 1);
    assert.equal(item.row.cells[1].style.properties['--dimension-row-width'], '900px');
  }
  assert.equal(h.champion.insertions.length, 1, 'a joint championship shares one background');
  assert.equal(h.champion.classList.contains('dimensional-identity'), true);
  const ordinary = h.fixtures.at(-1);
  for (const link of Object.values(ordinary.links)) assert.equal(link.innerHTML, '');
  for (const region of [ordinary.seat, ordinary.standing, ordinary.row]) assert.equal(region.classList.contains('dimensional-identity'), false);
});

test('repeated room updates do not duplicate owner names or visual surfaces', () => {
  const h = harness();
  const before = h.fixtures.map(item => Object.values(item.links).map(link => link.innerHTML));
  h.rerender();
  h.rerender();
  assert.deepEqual(h.fixtures.map(item => Object.values(item.links).map(link => link.innerHTML)), before);
  for (const item of h.fixtures) {
    assert.equal(item.seat.insertions.length, 1);
    assert.equal(item.standing.insertions.length, 1);
    assert.equal(item.row.cells[1].insertions.length, 1);
  }
  assert.equal(h.champion.insertions.length, 1);
});

test('similar names and isolated tutorial names do not receive real-account effects', () => {
  const h = harness(['四维#9999', '唛唛唛朴#53200', '天道啊啊啊#55410', '闪亮培根#57130', '云朵', '松果', 'tester#1111']);
  for (const item of h.fixtures) {
    for (const link of Object.values(item.links)) assert.equal(link.innerHTML, '');
    assert.equal(item.seat.insertions.length, 0);
    assert.equal(item.row.cells[1].insertions.length, 0);
  }
  assert.equal(h.champion.insertions.length, 0);
});

test('player and judge tutorials, automatic demo and test views retain isolated plain names', t => {
  const previousRoom = ui.room, previousEscape = actions.escapeHTML;
  t.after(() => { ui.room = previousRoom; actions.escapeHTML = previousEscape; });
  actions.escapeHTML = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    ui.room = { demo: { mode } };
    for (const name of [...owners, '云朵', '松果']) assert.equal(profileNameMarkup(name), name, mode);
    const h = harness(owners, { demo: true });
    for (const item of h.fixtures) assert.equal(item.seat.insertions.length, 0, mode);
    assert.equal(h.champion.insertions.length, 0, mode);
  }
});
