import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const dist = new URL('../../dist/', import.meta.url);
const source = readFileSync(new URL('js/animal-reference-preview.js', dist), 'utf8');
const frontSource = readFileSync(new URL('js/animal-card-front.js', dist), 'utf8');
const rolesSource = readFileSync(new URL('js/roles.js', dist), 'utf8');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const references = html => [...html.matchAll(/<strong><a class="animal-reference" data-animal-preview="([^"]+)" data-animal="\1" href="([^"]+)">([^]*?)<\/a><\/strong>/g)].map(match => ({ id: match[1], href: match[2], label: match[3] }));

function fixture({ hover = true, width = 1200, height = 900, previewWidth = 294, previewHeight = 350 } = {}) {
  const documentListeners = new Map(), windowListeners = new Map(), timers = new Map(), nodes = [];
  let timerId = 0;
  const register = (listeners, type, listener) => listeners.set(type, [...(listeners.get(type) || []), listener]);
  function node({ parent = null, id, rect, animalId } = {}) {
    const attributes = new Map(), listeners = new Map();
    return {
      parentElement: parent, id: id || '', dataset: animalId === undefined ? {} : { animalPreview: String(animalId) },
      style: {}, hidden: false, innerHTML: '', className: '',
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: name => attributes.get(name) ?? null,
      removeAttribute: name => attributes.delete(name),
      addEventListener: (type, listener) => register(listeners, type, listener),
      contains(target) { for (let item = target; item; item = item.parentElement) if (item === this) return true; return false; },
      closest(selector) { if (selector !== 'a[data-animal-preview]') return null; for (let item = this; item; item = item.parentElement) if (item.dataset?.animalPreview) return item; return null; },
      getBoundingClientRect: () => rect || { width: previewWidth, height: previewHeight },
      dispatch(type, extra = {}) { for (const listener of listeners.get(type) || []) listener({ target: this, ...extra }); },
    };
  }
  const body = node();
  body.append = element => { element.parentElement = body; nodes.push(element); };
  const document = {
    activeElement: null, body,
    createElement: () => node(),
    addEventListener: (type, listener) => register(documentListeners, type, listener),
  };
  const window = { innerWidth: width, innerHeight: height,
    matchMedia: () => ({ matches: hover }),
    addEventListener: (type, listener) => register(windowListeners, type, listener),
  };
  const context = { document, window,
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
  };
  runInNewContext(rolesSource, context);
  runInNewContext(frontSource, context);
  runInNewContext(source, context);
  function fire(type, target, extra = {}) {
    const event = { target, relatedTarget: null, pointerType: 'mouse', defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (const listener of documentListeners.get(type) || []) listener(event);
    return event;
  }
  return { window, document, nodes, node, render: window.ZooAnimalReferences.render,
    link(id, rect = { left: 420, right: 455, top: 200, bottom: 220 }) { return node({ animalId: id, rect }); },
    fire,
    flushTimers() { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } },
    windowEvent(type) { for (const listener of windowListeners.get(type) || []) listener({}); },
    preview: () => nodes[0],
  };
}

test('long animal names remain whole before matching shorter contained names', () => {
  const f = fixture();
  assert.deepEqual(references(f.render('熊猫、熊；熊猫。', 19)), [
    { id: '20', href: '/animal.html?id=20', label: '熊猫「团宠」' },
    { id: '11', href: '/animal.html?id=11', label: '熊「巨型」' },
    { id: '20', href: '/animal.html?id=20', label: '熊猫「团宠」' },
  ]);
});

test('existing canonical skill names are presented exactly once and owner references retain their original wording', () => {
  const f = fixture();
  const html = f.render('熊猫「团宠」、熊巨型，与鸳鸯「连锁」。', '19');
  assert.equal((html.match(/熊猫「团宠」/g) || []).length, 1);
  assert.equal((html.match(/熊「巨型」/g) || []).length, 1);
  assert.equal(references(html).length, 2);
  assert.ok(html.endsWith('，与 鸳鸯「连锁」。'));
  assert.equal(f.render('鸳鸯「连锁」与鸳鸯', 19), ' 鸳鸯「连锁」与 鸳鸯');
  assert.match(f.render('作用于熊猫「团宠」与 熊「巨型」', 19), /^作用于 <strong>/);
  assert.doesNotMatch(f.render('作用于 熊猫「团宠」', 19), /  <strong>/);
});

test('God references use the distinct shared role and retain the working manual destination', () => {
  const f = fixture();
  assert.deepEqual(references(f.render('上帝「共生」借用技能。', 19)), [{ id: 'god', href: '/manual.html#god-role', label: '上帝「共生」' }]);
  assert.equal(f.render('上帝「共生」', 'god'), ' 上帝「共生」');
  f.fire('pointerover', f.link('god'));
  assert.match(f.preview().innerHTML, /<span class="role-index">GOD<\/span>/);
  assert.doesNotMatch(f.preview().innerHTML, /原创作者|待确认/);
});

test('plain text, arbitrary role labels and skills remain escaped while invalid role IDs cannot create references', () => {
  const f = fixture();
  f.window.ZOO_ROLES = [{ id: 40, name: '<img src=x>', skill: '<script>bad()</script>' }, { id: '"><img>', name: '坏动物', skill: '坏技能' }];
  f.window.ZOO_GOD = null;
  const html = f.render('" & <img src=x>「<script>bad()</script>」 <svg onload=bad()> 坏动物', 19);
  assert.deepEqual(references(html), [{ id: '40', href: '/animal.html?id=40', label: '&lt;img src=x&gt;「&lt;script&gt;bad()&lt;/script&gt;」' }]);
  assert.match(html, /&quot; &amp;/);
  assert.match(html, /&lt;svg onload=bad\(\)&gt; 坏动物/);
  assert.doesNotMatch(html, /<img|<script|<svg|onload="/);
});

test('all current interaction descriptions emphasize precisely the referenced animal and its canonical skill', () => {
  const f = fixture(), roles = [...f.window.ZOO_ROLES, f.window.ZOO_GOD];
  const byName = new Map(roles.map(role => [role.name, role]));
  const namePattern = new RegExp(roles.map(role => role.name).sort((a, b) => b.length - a.length).join('|'), 'g');
  let checked = 0;
  for (const owner of roles) for (const description of owner.interactions || []) {
    const expected = [...description.matchAll(namePattern)].map(match => byName.get(match[0])).filter(role => role.id !== owner.id);
    const actual = references(f.render(description, owner.id));
    assert.deepEqual(actual.map(item => item.id), expected.map(role => String(role.id)), `${owner.name}: ${description}`);
    for (const [index, role] of expected.entries()) {
      assert.equal(actual[index].label, escape(`${role.name}「${role.skill}」`));
      assert.equal(actual[index].href, role.id === 'god' ? '/manual.html#god-role' : `/animal.html?id=${role.id}`);
    }
    assert.doesNotMatch(f.render(description, owner.id), /<\/a><\/strong>「[^」]+」/, `${owner.name} repeats a referenced skill`);
    checked++;
  }
  assert.equal(checked, roles.flatMap(role => role.interactions || []).length);
  assert.ok(checked >= 80);
});

test('delegated hover previews links added after initialization and restores existing accessible descriptions', () => {
  const f = fixture();
  assert.equal(f.nodes.length, 0, 'the preview creates no unused DOM before an interaction');
  const link = f.link(20);
  link.setAttribute('aria-describedby', 'existing-note');
  f.fire('pointerover', link);
  const preview = f.preview();
  assert.equal(preview.hidden, false);
  assert.equal(preview.getAttribute('role'), 'tooltip');
  assert.equal(link.getAttribute('aria-describedby'), 'existing-note animal-reference-preview');
  assert.match(preview.innerHTML, /data-animal="20"/);
  assert.doesNotMatch(preview.innerHTML, /role-toggle|data-credit-feedback|<a\b/);
  f.fire('keydown', link, { key: 'Escape' });
  assert.equal(preview.hidden, true);
  assert.equal(link.getAttribute('aria-describedby'), 'existing-note');
  const laterLink = f.link(11);
  f.fire('pointerover', laterLink);
  assert.equal(f.nodes.length, 1, 'the controller reuses one preview');
  assert.match(preview.innerHTML, /data-animal="11"/);
  f.fire('scroll', f.document.body);
  assert.equal(preview.hidden, true);
  assert.equal(laterLink.getAttribute('aria-describedby'), null);
});

test('keyboard focus works without hover capability while touch clicks retain their normal navigation', () => {
  const f = fixture({ hover: false }), link = f.link(20);
  f.fire('pointerover', link, { pointerType: 'touch' });
  assert.equal(f.nodes.length, 0);
  const touchClick = f.fire('click', link);
  assert.equal(touchClick.defaultPrevented, false);
  f.document.activeElement = link;
  f.fire('focusin', link);
  assert.equal(f.preview().hidden, false);
  f.fire('pointerout', link);
  f.flushTimers();
  assert.equal(f.preview().hidden, false, 'a focused reference stays readable');
  f.document.activeElement = null;
  f.fire('focusout', link);
  assert.equal(f.preview().hidden, true);
  assert.equal(link.getAttribute('aria-describedby'), null);
});

test('moving into the preview or quickly reentering a reference does not let a pending close hide it', () => {
  const f = fixture(), first = f.link(20), second = f.link(11);
  f.fire('pointerover', first);
  const preview = f.preview(), inside = f.node({ parent: preview });
  f.fire('pointerout', first, { relatedTarget: inside });
  f.flushTimers();
  assert.equal(preview.hidden, false);
  preview.dispatch('pointerleave');
  f.fire('pointerover', second);
  f.flushTimers();
  assert.equal(preview.hidden, false);
  assert.match(preview.innerHTML, /data-animal="11"/);
  assert.equal(first.getAttribute('aria-describedby'), null);
  f.fire('pointerout', second);
  f.fire('pointerover', second);
  f.flushTimers();
  assert.equal(preview.hidden, false);
  f.fire('pointerout', second);
  f.flushTimers();
  assert.equal(preview.hidden, true);
});

test('preview placement stays inside desktop and narrow viewport edges and closes on resize', () => {
  for (const scenario of [
    { width: 1200, height: 900, rect: { left: 1130, right: 1160, top: 880, bottom: 897 } },
    { width: 320, height: 480, rect: { left: 280, right: 310, top: 450, bottom: 470 } },
    { width: 1200, height: 900, rect: { left: 12, right: 32, top: 12, bottom: 32 } },
  ]) {
    const f = fixture(scenario), link = f.link(20, scenario.rect);
    f.fire('pointerover', link);
    const preview = f.preview(), left = parseFloat(preview.style.left), top = parseFloat(preview.style.top);
    assert.ok(left >= 12 && left + 294 <= scenario.width - 12);
    assert.ok(top >= 12 && top + 350 <= scenario.height - 12);
    f.windowEvent('resize');
    assert.equal(preview.hidden, true);
    assert.equal(link.getAttribute('aria-describedby'), null);
  }
});
