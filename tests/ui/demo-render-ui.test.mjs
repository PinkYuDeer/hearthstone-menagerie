import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../dist/js/demo-render.js', import.meta.url), 'utf8');
const dataAttribute = name => 'data-' + String(name).replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
const escape = value => String(value).replace(/[&<>\"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

// Only DOM semantics needed by the renderer are modelled. Templates receive
// independent clones of page fixtures; assertions inspect the resulting live
// tree and user state, rather than the renderer's private bookkeeping.
class Node {
  constructor(nodeType, nodeName, attributes = {}, nodeValue = null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    if (nodeType === 1) this.tagName = nodeName;
    this.nodeValue = nodeValue;
    this.attributeMap = new Map(Object.entries(attributes));
    this.childNodes = [];
    this.parentNode = null;
    this.ownerDocument = null;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.dataset = new Proxy({}, {
      get: (_, name) => this.getAttribute(dataAttribute(name)) ?? undefined,
      set: (_, name, value) => { this.setAttribute(dataAttribute(name), String(value)); return true; },
      deleteProperty: (_, name) => { this.removeAttribute(dataAttribute(name)); return true; },
    });
    const classes = () => new Set((this.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    this.classList = {
      contains: value => classes().has(value),
      add: (...values) => { const next = classes(); values.forEach(value => next.add(value)); this.setAttribute('class', [...next].join(' ')); },
      remove: (...values) => { const next = classes(); values.forEach(value => next.delete(value)); this.setAttribute('class', [...next].join(' ')); },
    };
  }
  get attributes() { return [...this.attributeMap].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.attributeMap.get(name) ?? null; }
  setAttribute(name, value) { this.attributeMap.set(name, String(value)); }
  removeAttribute(name) { this.attributeMap.delete(name); }
  get disabled() { return this.attributeMap.has('disabled'); }
  set disabled(value) { if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get isConnected() { return !!this.connectedRoot || !!this.parentNode?.isConnected; }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(child => child.textContent).join(''); }
  get value() {
    if (this.liveValue !== undefined) return this.liveValue;
    if (this.tagName === 'SELECT') {
      const options = descendants(this).filter(node => node.tagName === 'OPTION');
      return (options.find(option => option.getAttribute('selected') !== null) || options[0])?.getAttribute('value') || '';
    }
    return this.tagName === 'TEXTAREA' ? this.textContent : this.getAttribute('value') || '';
  }
  set value(value) { this.liveValue = String(value); }
  contains(node) { for (; node; node = node.parentNode) if (node === this) return true; return false; }
  adopt(document) { this.ownerDocument = document; this.childNodes.forEach(child => child.adopt(document)); }
  append(...nodes) { nodes.forEach(node => this.insertBefore(node, null)); }
  insertBefore(node, cursor) {
    if (node.nodeType === 11) { [...node.childNodes].forEach(child => this.insertBefore(child, cursor)); return node; }
    if (node === cursor) return node;
    assert.ok(cursor === null || cursor.parentNode === this, 'insertBefore cursor belongs to its parent');
    if (node.parentNode) node.remove();
    const index = cursor === null ? this.childNodes.length : this.childNodes.indexOf(cursor);
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    node.adopt(this.ownerDocument);
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    if (this.isConnected) {
      this.ownerDocument.removed.push(this);
      if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null;
    }
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  replaceWith(node) { const parent = this.parentNode; parent.insertBefore(node, this); this.remove(); }
  replaceChildren(...nodes) {
    if (this.isConnected) this.ownerDocument.replacements.push(this);
    [...this.childNodes].forEach(child => child.remove());
    this.append(...nodes);
  }
  cloneNode(deep = false) {
    const copy = new Node(this.nodeType, this.nodeName, Object.fromEntries(this.attributeMap), this.nodeValue);
    copy.ownerDocument = this.ownerDocument;
    if (deep) copy.append(...this.childNodes.map(child => child.cloneNode(true)));
    return copy;
  }
  isEqualNode(other) {
    return this.nodeType === other.nodeType && this.nodeName === other.nodeName && this.nodeValue === other.nodeValue
      && this.attributeMap.size === other.attributeMap.size
      && [...this.attributeMap].every(([name, value]) => other.getAttribute(name) === value)
      && this.childNodes.length === other.childNodes.length
      && this.childNodes.every((child, index) => child.isEqualNode(other.childNodes[index]));
  }
  html() {
    if (this.nodeType === 3) return escape(this.nodeValue);
    const contents = this.childNodes.map(child => child.html()).join('');
    if (this.nodeType === 11) return contents;
    const tag = this.tagName.toLowerCase(), attributes = [...this.attributeMap].map(([name, value]) => value === '' ? ` ${name}` : ` ${name}="${escape(value)}"`).join('');
    return `<${tag}${attributes}>${['input', 'img', 'br'].includes(tag) ? '' : contents + `</${tag}>`}`;
  }
}

function element(tag, attributes = {}, ...children) {
  const node = new Node(1, tag.toUpperCase(), attributes);
  node.append(...children.flat().map(child => typeof child === 'string' ? new Node(3, '#text', {}, child) : child));
  return node;
}
function fragment(...children) { const node = new Node(11, '#document-fragment'); node.append(...children); return node; }
function descendants(root) { return root.childNodes.flatMap(child => [child, ...descendants(child)]); }
function byId(root, id) { return descendants(root).find(node => node.getAttribute('id') === id); }
function card(root, id) { return descendants(root).find(node => node.getAttribute('data-arena-flip') === `lineup-${id}`); }

function page({ score = 0, status = 'waiting', order = ['a', 'b'], formRound = '6', stageDisabled = false, includeForm = true } = {}) {
  const skillForm = element('form', { id: 'skill-battle-form-a', class: 'skill-battle-form' },
    element('input', { id: 'game-round', name: 'gameRound', type: 'number', value: formRound }),
    element('select', { id: 'opponent', name: 'opponentId' }, element('option', { value: 'a', selected: '' }, '云朵'), element('option', { value: 'b' }, '松果')),
    element('textarea', { id: 'judge-note', name: 'note' }, ''),
    element('button', { type: 'submit', 'data-submit': '' }, '提交裁判核对'));
  return fragment(element('section', { class: 'room-screen', 'data-demo-mode': 'auto' },
    element('header', { class: 'room-heading' }, element('h1', {}, '演示房间')),
    element('div', { class: 'room-layout' },
      element('div', { class: 'room-main' },
        element('section', { id: 'round-flow', class: 'panel round-flow' },
          element('button', { id: 'stage-button', 'data-action': 'start_game', 'data-submit': '', ...(stageDisabled ? { disabled: '' } : {}) }, '确认赛前准备，进入游戏')),
        element('section', { id: 'lineup-panel', class: 'panel phase-panel' },
          element('div', { class: 'lineup-grid' }, order.map(id => element('article', { class: `lineup-card is-pregame-${id === 'a' ? status : 'waiting'}`, 'data-arena-flip': `lineup-${id}` },
            element('span', { class: 'lineup-skill-status' }, id === 'a' && status === 'pending' ? '待裁判确认' : '等待发动'),
            element('div', { class: 'arena-card-scroll' }, `${id} 的技能规则`))))),
        element('section', { id: 'skill-center', class: 'panel skill-center' }, ...(includeForm ? [skillForm] : []))),
      element('aside', { id: 'scoreboard', class: 'panel scoreboard' }, element('b', { id: 'score' }, String(score))))));
}

function harness() {
  const fixtures = new Map();
  const document = {
    activeElement: null, removed: [], replacements: [],
    createElement(tag) {
      assert.equal(tag, 'template');
      const content = fragment(); content.adopt(this);
      return { content, set innerHTML(markup) {
        assert.ok(fixtures.has(markup), 'the requested markup has a prebuilt template fixture');
        content.replaceChildren(fixtures.get(markup).cloneNode(true));
      } };
    },
  };
  const root = element('main', { id: 'app' }); root.adopt(document); root.connectedRoot = true;
  const context = vm.createContext({ window: {}, document });
  vm.runInContext(source, context);
  const renderer = new context.window.ZooDemoRenderer(root);
  return { root, document, renderer,
    render(tree, scene = 'demo-room:1:pregame', prepare, stateKey = '') {
      const markup = tree.html(); fixtures.set(markup, tree);
      renderer.render(markup, scene, prepare, stateKey);
    },
    resetObservations() { document.removed.length = 0; document.replacements.length = 0; },
  };
}

test('repeated room snapshots retain the page, panels and their running presentation state', () => {
  const h = harness(); h.render(page());
  const screen = h.root.firstChild, panel = byId(h.root, 'lineup-panel');
  panel.classList.add('demo-spotlight'); panel.scrollTop = 137;
  h.resetObservations();
  h.render(page());
  h.render(page(), undefined, undefined, 'another-render-state');
  assert.strictEqual(h.root.firstChild, screen);
  assert.strictEqual(byId(h.root, 'lineup-panel'), panel);
  assert.equal(panel.classList.contains('demo-spotlight'), true);
  assert.equal(panel.scrollTop, 137);
  assert.deepEqual(h.document.replacements, []);
  assert.deepEqual(h.document.removed, []);
});

test('draw roulette keeps one text node so revealing an identity never appends a second seat number', async () => {
  const tournamentSource = readTournamentSource();
  const context = vm.createContext({});
  vm.runInContext(tournamentSource.slice(tournamentSource.indexOf('function setDrawText('), tournamentSource.indexOf('function syncDrawPresentation(')), context);
  const drawPage = (rolling, number = '—') => fragment(element('section', { class: 'draw-phase' },
    element('article', { 'data-arena-flip': 'lineup-a', ...(rolling ? { 'data-draw-player': 'a' } : {}) },
      element('span', { id: 'draw-number', class: 'number-chip', ...(rolling ? { 'data-draw-number': '' } : {}) }, String(number)),
      element('strong', { id: 'draw-name' }, rolling ? '正在抽签' : '苍鹰'))));
  const h = harness();
  h.render(drawPage(true), 'demo:1:draw');
  const number = byId(h.root, 'draw-number'), text = number.firstChild, name = byId(h.root, 'draw-name');
  for (const value of [3, 5, 8]) {
    context.setDrawText(number, value);
    context.setDrawText(name, `随机动物 ${value}`);
    h.render(drawPage(true), 'demo:1:draw');
    assert.strictEqual(number.firstChild, text);
    assert.equal(number.childNodes.length, 1);
    assert.equal(number.textContent, String(value));
  }
  h.render(drawPage(false, 2), 'demo:1:draw');
  assert.strictEqual(byId(h.root, 'draw-number'), number);
  assert.equal(number.textContent, '2');
  assert.equal(number.childNodes.length, 1);
  assert.equal(byId(h.root, 'draw-name').textContent, '苍鹰');
});

test('a skill status update retains the flipped card, its panel and other animals', () => {
  const h = harness(); h.render(page());
  const panel = byId(h.root, 'lineup-panel'), changed = card(h.root, 'a'), unchanged = card(h.root, 'b');
  const status = changed.firstChild, rules = changed.childNodes[1];
  changed.classList.add('is-flipped'); rules.scrollTop = 91;
  h.resetObservations(); h.render(page({ status: 'pending' }));
  assert.strictEqual(byId(h.root, 'lineup-panel'), panel);
  assert.strictEqual(card(h.root, 'a'), changed);
  assert.strictEqual(card(h.root, 'b'), unchanged);
  assert.strictEqual(changed.firstChild, status);
  assert.equal(status.textContent, '待裁判确认');
  assert.equal(changed.classList.contains('is-flipped'), true);
  assert.equal(changed.classList.contains('is-pregame-pending'), true);
  assert.equal(changed.classList.contains('is-pregame-waiting'), false);
  assert.strictEqual(changed.childNodes[1], rules);
  assert.equal(rules.scrollTop, 91);
  assert.deepEqual(h.document.removed, []);
});

test('another player update preserves a form draft, enhanced picker, focus and scroll positions', () => {
  const h = harness(); h.render(page());
  const form = byId(h.root, 'skill-battle-form-a'), input = byId(h.root, 'game-round'), select = byId(h.root, 'opponent');
  const note = byId(h.root, 'judge-note'), panel = byId(h.root, 'skill-center');
  const wrapper = element('div', { class: 'player-select-control' }), random = element('button', { class: 'player-random-button' }, '随机');
  form.insertBefore(wrapper, select); wrapper.append(select, random);
  input.value = '18'; select.value = 'b'; note.value = '正在核对截图';
  input.selectionStart = 1; input.selectionEnd = 2;
  form.scrollTop = 31; panel.scrollTop = 244; select.scrollLeft = 7;
  h.document.activeElement = input; h.resetObservations();
  h.render(page({ score: 9, status: 'pending' }));
  assert.strictEqual(byId(h.root, 'skill-battle-form-a'), form);
  assert.strictEqual(byId(h.root, 'game-round'), input);
  assert.strictEqual(byId(h.root, 'opponent'), select);
  assert.strictEqual(select.parentNode, wrapper);
  assert.strictEqual(wrapper.childNodes[1], random);
  assert.equal(input.value, '18'); assert.equal(select.value, 'b'); assert.equal(note.value, '正在核对截图');
  assert.equal(input.selectionStart, 1); assert.equal(input.selectionEnd, 2);
  assert.equal(form.scrollTop, 31); assert.equal(panel.scrollTop, 244); assert.equal(select.scrollLeft, 7);
  assert.strictEqual(h.document.activeElement, input);
  assert.equal(byId(h.root, 'score').textContent, '9');
  assert.deepEqual(h.document.removed, []);
});

test('a changed form is rebuilt with the new server defaults without replacing its panel', () => {
  const h = harness(); h.render(page());
  const form = byId(h.root, 'skill-battle-form-a'), input = byId(h.root, 'game-round'), panel = byId(h.root, 'skill-center');
  input.value = '18'; h.document.activeElement = input;
  h.render(page({ formRound: '8' }));
  assert.notStrictEqual(byId(h.root, 'skill-battle-form-a'), form);
  assert.notStrictEqual(byId(h.root, 'game-round'), input);
  assert.strictEqual(byId(h.root, 'skill-center'), panel);
  assert.equal(byId(h.root, 'game-round').value, '8');
  assert.equal(form.isConnected, false);
  assert.equal(h.document.activeElement, null);
});

test('keyed animals can be added, reordered and removed without replacing surviving cards', () => {
  const h = harness(); h.render(page());
  const first = card(h.root, 'a'), second = card(h.root, 'b'), panel = byId(h.root, 'lineup-panel');
  first.classList.add('is-flipped');
  h.render(page({ order: ['b', 'c', 'a'] }));
  const added = card(h.root, 'c'), grid = panel.firstChild;
  assert.deepEqual(grid.childNodes, [second, added, first]);
  assert.equal(added.isConnected, true);
  assert.strictEqual(byId(h.root, 'lineup-panel'), panel);
  h.render(page({ order: ['c', 'a'] }));
  assert.deepEqual(grid.childNodes, [added, first]);
  assert.equal(second.isConnected, false);
  assert.equal(first.classList.contains('is-flipped'), true);
  h.render(page({ order: ['a', 'c'] }));
  assert.deepEqual(grid.childNodes, [first, added]);
});

test('crowd selections and ready toggles retain animal cards, progress entries and ready controls', () => {
  const draftPage = ({picked=false,ready=false}={}) => fragment(element('section', {class:'room-screen'},
    element('section', {class:'panel draft-pick-phase'},
      element('ol', {class:'turn-order'}, ['a','b'].map(id=>element('li', {'data-draft-player':id,class:id==='b'&&ready?'completed':''},
        element('strong',{},id),element('small',{},id==='b'&&picked?ready?'已就绪':'待准备':'等待选择')))),
      element('button', {class:'animal-ready-button','data-action':'confirm-pick-animal'},'准备就绪'),
      element('div', {class:'draft-animal-grid'}, ['1','2'].map(id=>element('div', {'data-arena-flip':`draft-${id}`,class:`animal-choice is-draft-selectable ${id==='2'&&picked?'is-draft-raised':'is-draft-sunk'}`},
        element('div', {class:'arena-card-scroll'},'技能详情'),
        element('span', {class:'animal-state'},id==='2'&&picked?'已由 b 选择':'可选择')))))));
  for(const mode of ['live','player','judge','auto','test']){
    const h=harness(),scene=`room:${mode}:2:pick`;h.render(draftPage(),scene);
    const animals=descendants(h.root).filter(node=>node.getAttribute('data-arena-flip'));
    const entries=descendants(h.root).filter(node=>node.getAttribute('data-draft-player'));
    const button=descendants(h.root).find(node=>node.getAttribute('data-action')==='confirm-pick-animal');
    animals[0].classList.add('is-flipped');animals[0].firstChild.scrollTop=90;
    h.document.activeElement=button;h.resetObservations();
    for(const state of [{picked:true},{picked:true,ready:true},{picked:true,ready:false},{picked:false}]){
      h.render(draftPage(state),scene);
      assert.deepEqual(descendants(h.root).filter(node=>node.getAttribute('data-arena-flip')),animals,mode);
      assert.deepEqual(descendants(h.root).filter(node=>node.getAttribute('data-draft-player')),entries,mode);
      assert.strictEqual(h.document.activeElement,button);
      assert.equal(animals[0].classList.contains('is-flipped'),true);
      assert.equal(animals[0].firstChild.scrollTop,90);
    }
    assert.deepEqual(h.document.replacements,[]);
    assert.ok(h.document.removed.every(node=>!node.contains(animals[0])&&!node.contains(button)));
  }
});

test('removing a keyed form also removes its picker helpers without disturbing other panels', () => {
  const h = harness(); h.render(page());
  const form = byId(h.root, 'skill-battle-form-a'), select = byId(h.root, 'opponent'), animal = card(h.root, 'b');
  const wrapper = element('div', { class: 'player-select-control' });
  form.insertBefore(wrapper, select); wrapper.append(select, element('button', {}, '随机'));
  h.render(page({ includeForm: false }));
  assert.equal(byId(h.root, 'skill-battle-form-a'), undefined);
  assert.equal(form.isConnected, false); assert.equal(wrapper.isConnected, false); assert.equal(select.isConnected, false);
  assert.strictEqual(card(h.root, 'b'), animal);
  assert.equal(byId(h.root, 'skill-center').childNodes.length, 0);
});

test('reordering and removing enhanced ranking controls moves their whole picker wrapper', () => {
  const rankingControls = order => fragment(element('section', { id: 'rank-panel', class: 'panel results-panel' },
    order.map(id => element('select', { id: `rank-${id}`, 'data-rank': id },
      element('option', { value: 'a' }, '云朵'), element('option', { value: 'b' }, '松果')))));
  const h = harness(); h.render(rankingControls(['1', '2']));
  const panel = byId(h.root, 'rank-panel'), first = byId(h.root, 'rank-1'), second = byId(h.root, 'rank-2');
  const wrapper = element('div', { class: 'player-select-control' }), random = element('button', { class: 'player-random-button' }, '随机');
  panel.insertBefore(wrapper, first); wrapper.append(first, random); first.value = 'b';
  h.render(rankingControls(['2', '1', '3']));
  const added = byId(h.root, 'rank-3');
  assert.strictEqual(byId(h.root, 'rank-panel'), panel);
  assert.deepEqual(panel.childNodes, [second, wrapper, added]);
  assert.strictEqual(byId(h.root, 'rank-1'), first);
  assert.strictEqual(first.parentNode, wrapper);
  assert.strictEqual(wrapper.childNodes[1], random);
  assert.equal(first.value, 'b');
  h.render(rankingControls(['3', '2']));
  assert.deepEqual(panel.childNodes, [added, second]);
  assert.equal(wrapper.isConnected, false);
  assert.equal(first.isConnected, false);
  assert.equal(random.isConnected, false);
});

test('prepare can lock and unlock the same stage control while unchanged markup retains drafts', () => {
  const h = harness(); let locked = true, preparations = 0;
  const prepare = root => { preparations++; const button = byId(root, 'stage-button'); button.disabled = button.disabled || locked; };
  h.render(page(), undefined, prepare, 'lesson');
  const button = byId(h.root, 'stage-button'), input = byId(h.root, 'game-round'); input.value = '14';
  assert.equal(button.disabled, true);
  locked = false; h.render(page(), undefined, prepare, 'stage');
  assert.strictEqual(byId(h.root, 'stage-button'), button);
  assert.equal(button.disabled, false);
  assert.strictEqual(byId(h.root, 'game-round'), input);
  assert.equal(input.value, '14');
  locked = true; h.render(page(), undefined, prepare, 'next-lesson');
  assert.equal(button.disabled, true);
  assert.equal(preparations, 3);
});

test('an in-flight button records current base availability before busy state is released', () => {
  const h = harness(); h.render(page());
  const button = byId(h.root, 'stage-button');
  const beginBusy = () => { button.dataset.busyWasDisabled = button.disabled ? '1' : '0'; button.disabled = true; };
  const finishBusy = () => { button.disabled = button.dataset.busyWasDisabled === '1'; delete button.dataset.busyWasDisabled; };
  beginBusy(); h.render(page({ stageDisabled: true }));
  assert.strictEqual(byId(h.root, 'stage-button'), button);
  assert.equal(button.disabled, true); assert.equal(button.dataset.busyWasDisabled, '1');
  finishBusy(); assert.equal(button.disabled, true, 'a newly unavailable control stays disabled after the request');
  beginBusy(); h.render(page());
  assert.equal(button.disabled, true, 'busy state still blocks an otherwise available control');
  assert.equal(button.dataset.busyWasDisabled, '0');
  finishBusy(); assert.equal(button.disabled, false);
});

test('a prepared stage lock is respected when an in-flight action becomes available again', () => {
  const h = harness(); let locked = false;
  const prepare = root => { const button = byId(root, 'stage-button'); button.disabled = button.disabled || locked; };
  h.render(page(), undefined, prepare, 'stage');
  const button = byId(h.root, 'stage-button'); button.dataset.busyWasDisabled = '0'; button.disabled = true;
  locked = true; h.render(page(), undefined, prepare, 'lesson');
  assert.equal(button.dataset.busyWasDisabled, '1');
  locked = false; h.render(page(), undefined, prepare, 'stage');
  assert.equal(button.dataset.busyWasDisabled, '0');
  assert.equal(button.disabled, true);
  button.disabled = button.dataset.busyWasDisabled === '1'; delete button.dataset.busyWasDisabled;
  assert.equal(button.disabled, false);
});

test('an explicit busy render keeps the base availability of draw refresh and ready controls', () => {
  for (const action of ['open-animal-refresh', 'confirm-draw-animal']) {
    const h = harness();
    const draw = (busy, unavailable = false, label = '准备就绪') => fragment(element('section', { class: 'draw-phase' },
      element('button', { id: 'draw-control', 'data-action': action, 'data-submit': '',
        ...(busy ? { 'data-busy-was-disabled': unavailable ? '1' : '0' } : {}),
        ...(busy || unavailable ? { disabled: '' } : {}) }, label)));
    h.render(draw(false));
    const button = byId(h.root, 'draw-control');
    button.dataset.busyWasDisabled = '0'; button.disabled = true;
    h.render(draw(true));
    assert.strictEqual(byId(h.root, 'draw-control'), button);
    assert.equal(button.disabled, true, 'the request still blocks double submission');
    assert.equal(button.dataset.busyWasDisabled, '0', 'busy markup must not become the base disabled state');
    h.render(draw(true, false, '引导已就绪'));
    assert.equal(button.dataset.busyWasDisabled, '0');
    button.disabled = button.dataset.busyWasDisabled === '1'; delete button.dataset.busyWasDisabled;
    assert.equal(button.disabled, false, 'refresh and ready are usable after the guide action completes');

    button.dataset.busyWasDisabled = '0'; button.disabled = true;
    h.render(draw(true, true));
    button.disabled = button.dataset.busyWasDisabled === '1'; delete button.dataset.busyWasDisabled;
    assert.equal(button.disabled, true, 'a real eligibility change still prevents the action');
  }
});

test('a new room, round or phase gets a new page instead of carrying old interaction state', () => {
  for (const scene of ['another-room:1:pregame', 'demo-room:2:pregame', 'demo-room:1:playing']) {
    const h = harness(); h.render(page());
    const screen = h.root.firstChild, animal = card(h.root, 'a'), input = byId(h.root, 'game-round');
    animal.classList.add('is-flipped'); input.value = '99'; screen.scrollTop = 180;
    h.document.activeElement = input; h.resetObservations();
    h.render(page(), scene);
    assert.notStrictEqual(h.root.firstChild, screen);
    assert.notStrictEqual(card(h.root, 'a'), animal);
    assert.equal(screen.isConnected, false);
    assert.equal(card(h.root, 'a').classList.contains('is-flipped'), false);
    assert.equal(byId(h.root, 'game-round').value, '6');
    assert.equal(h.root.firstChild.scrollTop, 0);
    assert.equal(h.document.activeElement, null);
    assert.deepEqual(h.document.replacements, [h.root]);
  }
});
