/**
 * Minimal DOM stand-in for page tests (stage 09 task 1). No dependency: it parses the
 * markup the page modules produce and implements only what those modules call —
 * element tree and attributes, a small selector engine, form controls with their
 * validity rules, FormData, dialogs and document event listeners. Unsupported
 * selectors throw so a gap is visible instead of silently matching nothing.
 */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
// Elements whose start tag closes an open <p> (HTML parsing rules, subset in use).
const CLOSES_P = new Set(['address', 'article', 'aside', 'details', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
const LISTED = new Set(['input', 'select', 'textarea', 'button', 'fieldset', 'output', 'object']);
const SUBMITTABLE = new Set(['input', 'select', 'textarea']);

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×' };
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => name[0] === '#'
  ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
  : entities[name.toLowerCase()] ?? match);
const escapeText = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const camel = name => name.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

export class Node {
  constructor(document) { this.ownerDocument = document; this.parentNode = null; this.childNodes = []; }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.ownerDocument?.documentElement; }
  contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
}

export class Text extends Node {
  constructor(document, data) { super(document); this.data = data; }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
}

export class Element extends Node {
  constructor(document, localName, attributes = []) {
    super(document);
    this.localName = localName;
    this.attributes = new Map(attributes);
    this.validationMessage = '';
    this.open = this.attributes.has('open');
  }
  get tagName() { return this.localName.toUpperCase(); }
  get children() { return this.childNodes.filter(node => node instanceof Element); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name.toLowerCase(), String(value)); }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  get id() { return this.getAttribute('id') ?? ''; }
  set id(value) { this.setAttribute('id', value); }
  get name() { return this.getAttribute('name') ?? ''; }
  set type(value) { this.setAttribute('type', value); }
  get title() { return this.getAttribute('title') ?? ''; }
  set title(value) { this.setAttribute('title', value); }
  get type() { return (this.getAttribute('type') ?? (this.localName === 'button' ? 'submit' : this.localName === 'select' ? 'select-one' : 'text')).toLowerCase(); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() {
    const element = this, list = () => element.className.split(/\s+/).filter(Boolean);
    return { contains: name => list().includes(name),
      add: (...names) => element.setAttribute('class', [...new Set([...list(), ...names])].join(' ')),
      remove: (...names) => element.setAttribute('class', list().filter(name => !names.includes(name)).join(' ')),
      toggle(name, force = !list().includes(name)) { if (force) this.add(name); else this.remove(name); return force; } };
  }
  get dataset() {
    const element = this;
    return new Proxy({}, {
      get: (_target, key) => typeof key === 'string' ? element.getAttribute(`data-${kebab(key)}`) ?? undefined : undefined,
      set: (_target, key, value) => { element.setAttribute(`data-${kebab(key)}`, value); return true; },
      deleteProperty: (_target, key) => { element.removeAttribute(`data-${kebab(key)}`); return true; },
      has: (_target, key) => element.hasAttribute(`data-${kebab(key)}`),
      ownKeys: () => [...element.attributes.keys()].filter(name => name.startsWith('data-')).map(name => camel(name.slice(5))),
      getOwnPropertyDescriptor: (_target, key) => element.hasAttribute(`data-${kebab(key)}`)
        ? { enumerable: true, configurable: true, value: element.getAttribute(`data-${kebab(key)}`) } : undefined,
    });
  }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { if (value) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get disabled() { return this.hasAttribute('disabled') || (this.localName === 'option' && this.#disabled === true); }
  set disabled(value) { if (this.localName === 'option') this.#disabled = !!value; else if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  #disabled = false;
  get required() { return this.hasAttribute('required'); }

  get textContent() { return super.textContent; }
  set textContent(value) { this.childNodes = []; this.append(new Text(this.ownerDocument, String(value))); }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  set innerHTML(markup) {
    for (const node of this.childNodes) node.parentNode = null;
    this.childNodes = [];
    for (const node of parse(this.ownerDocument, String(markup), this.localName)) this.append(node);
  }
  append(...nodes) { for (const node of nodes) { detach(node); node.parentNode = this; this.childNodes.push(node); } }
  prepend(...nodes) { for (const node of nodes.reverse()) { detach(node); node.parentNode = this; this.childNodes.unshift(node); } }
  before(...nodes) {
    const parent = this.parentNode;
    for (const node of nodes) { detach(node); node.parentNode = parent; parent.childNodes.splice(parent.childNodes.indexOf(this), 0, node); }
  }
  remove() { detach(this); }
  cloneNode(deep = false) {
    const copy = create(this.ownerDocument, this.localName, [...this.attributes]);
    if (deep) for (const node of this.childNodes) copy.append(node instanceof Element ? node.cloneNode(true) : new Text(this.ownerDocument, node.data));
    return copy;
  }

  // Selectors
  matches(selector) { return parseSelectorList(selector).some(complex => matchComplex(this, complex)); }
  closest(selector) { for (let node = this; node instanceof Element; node = node.parentNode) if (node.matches(selector)) return node; return null; }
  querySelectorAll(selector) { const list = parseSelectorList(selector); return descendants(this).filter(element => list.some(complex => matchComplex(element, complex))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  // Form controls
  get value() {
    if (this.localName === 'select') return this.selectedOptions[0]?.value ?? '';
    if (this.localName === 'option') return this.getAttribute('value') ?? this.textContent.trim();
    if (this.localName === 'textarea') return this.#value ?? this.textContent;
    if (this.localName === 'input' && ['checkbox', 'radio'].includes(this.type)) return this.getAttribute('value') ?? 'on';
    return this.#value ?? this.getAttribute('value') ?? '';
  }
  set value(value) {
    if (this.localName === 'select') { for (const option of this.options) option.selected = option.value === String(value); return; }
    this.#value = String(value);
  }
  #value = null;
  get checked() { return this.#checked ?? this.hasAttribute('checked'); }
  set checked(value) {
    this.#checked = !!value;
    if (value && this.type === 'radio' && this.name) {
      const scope = this.form ?? this.ownerDocument.documentElement;
      for (const other of scope.querySelectorAll('input')) if (other !== this && other.type === 'radio' && other.name === this.name) other.#checked = false;
    }
  }
  #checked = null;
  get options() { return descendants(this).filter(element => element.localName === 'option'); }
  get selectedOptions() {
    const options = this.options, chosen = options.filter(option => option.selected);
    if (this.hasAttribute('multiple')) return chosen;
    return chosen.length ? [chosen.at(-1)] : options.filter(option => !option.disabled).slice(0, 1);
  }
  get selected() { return this.#selected ?? this.hasAttribute('selected'); }
  set selected(value) {
    const select = this.closest('select');
    if (value && select && !select.hasAttribute('multiple')) for (const option of select.options) option.#selected = false;
    this.#selected = !!value;
  }
  #selected = null;
  get files() { return []; }
  get form() { return this.closest('form'); }
  get parentElement() { return this.parentNode instanceof Element && this.parentNode.localName !== '#fragment' ? this.parentNode : null; }
  get labels() {
    const ancestor = this.closest('label');
    const byFor = this.id ? this.ownerDocument.documentElement.querySelectorAll('label').filter(label => label.getAttribute('for') === this.id) : [];
    return [...new Set([...(ancestor ? [ancestor] : []), ...byFor])];
  }
  get elements() {
    const controls = descendants(this).filter(element => LISTED.has(element.localName));
    const namedItem = name => {
      const matches = controls.filter(element => element.id === name || element.name === name);
      if (matches.length > 1 && matches.every(element => element.type === 'radio'))
        return { value: matches.find(element => element.checked)?.value ?? '', length: matches.length, [Symbol.iterator]: () => matches[Symbol.iterator]() };
      return matches[0] ?? null;
    };
    return new Proxy(controls, { get: (target, key) => key === 'namedItem' ? namedItem
      : typeof key === 'string' && !(key in target) ? namedItem(key) ?? undefined : target[key] });
  }
  setCustomValidity(message) { this.validationMessage = String(message); }
  checkValidity() { return validity(this); }
  reportValidity() {
    if (this.localName !== 'form') return validity(this);
    return this.elements.filter(element => SUBMITTABLE.has(element.localName)).every(validity);
  }
  // Dialog
  showModal() { this.open = true; this.setAttribute('open', ''); }
  close() { this.open = false; this.removeAttribute('open'); }
  // Nothing in the page modules under test relies on focus or layout.
  focus() {}
  scrollIntoView() {}
  animate() { return { finished: Promise.resolve() }; }
}

export class HTMLFormElement extends Element {}

function detach(node) {
  if (!node.parentNode) return;
  const siblings = node.parentNode.childNodes;
  siblings.splice(siblings.indexOf(node), 1);
  node.parentNode = null;
}

const create = (document, name, attributes) => name === 'form' ? new HTMLFormElement(document, name, attributes) : new Element(document, name, attributes);

function descendants(root) {
  const out = [];
  const visit = node => { for (const child of node.childNodes) if (child instanceof Element) { out.push(child); visit(child); } };
  visit(root);
  return out;
}

/** Constraint validation for the attributes the page uses (required, min, max, maxlength, custom). */
function validity(element) {
  if (!SUBMITTABLE.has(element.localName) || element.disabled || element.type === 'hidden' && element.localName === 'input') return true;
  if (element.validationMessage) return false;
  const value = element.value;
  if (element.localName === 'input' && element.type === 'checkbox') return !element.required || element.checked;
  if (element.localName === 'input' && element.type === 'radio') {
    if (!element.required) return true;
    const scope = element.form ?? element.ownerDocument.documentElement;
    return scope.querySelectorAll('input').some(other => other.type === 'radio' && other.name === element.name && other.checked);
  }
  if (element.required && value === '') return false;
  if (value === '') return true;
  if (element.localName === 'input' && element.type === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) return false;
    const min = element.getAttribute('min'), max = element.getAttribute('max'), step = element.getAttribute('step');
    if (min !== null && number < Number(min) || max !== null && number > Number(max)) return false;
    if (step !== 'any' && !Number.isInteger((number - Number(min ?? 0)) / Number(step ?? 1))) return false;
  }
  const maxLength = element.getAttribute('maxlength');
  return maxLength === null || value.length <= Number(maxLength);
}

/** FormData over the form's submittable controls, in tree order (HTML "constructing the entry list"). */
export class FormData {
  #entries = [];
  constructor(form) {
    if (!form) return;
    for (const element of descendants(form)) {
      if (!SUBMITTABLE.has(element.localName) || !element.name || element.disabled || element.closest('fieldset[disabled]')) continue;
      if (element.localName === 'input') {
        if (['submit', 'button', 'reset', 'image', 'file'].includes(element.type)) continue;
        if (['checkbox', 'radio'].includes(element.type) && !element.checked) continue;
        this.#entries.push([element.name, element.value]);
      } else if (element.localName === 'select') {
        for (const option of element.selectedOptions) this.#entries.push([element.name, option.value]);
      } else this.#entries.push([element.name, element.value.replace(/\r?\n/g, '\r\n')]);
    }
  }
  append(name, value) { this.#entries.push([String(name), String(value)]); }
  get(name) { return this.#entries.find(([key]) => key === name)?.[1] ?? null; }
  getAll(name) { return this.#entries.filter(([key]) => key === name).map(([, value]) => value); }
  has(name) { return this.#entries.some(([key]) => key === name); }
  entries() { return this.#entries.map(entry => [...entry])[Symbol.iterator](); }
  keys() { return this.#entries.map(([key]) => key)[Symbol.iterator](); }
  [Symbol.iterator]() { return this.entries(); }
}

// HTML parsing (well-formed page markup; implied end tags for <p> and <option>).
function parse(document, markup, context) {
  const root = new Element(document, '#fragment'), stack = [root];
  const top = () => stack.at(-1);
  if (RAW.has(context)) { root.append(new Text(document, context === 'textarea' ? decode(markup) : markup)); return root.childNodes; }
  const token = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</g;
  for (let match; (match = token.exec(markup));) {
    const [text, end, start, attributeText = '', selfClosing] = match;
    if (text.startsWith('<!--')) continue;
    if (end) {
      const name = end.toLowerCase(), index = stack.findLastIndex(element => element.localName === name);
      if (index > 0) stack.length = index;
      continue;
    }
    if (start) {
      const name = start.toLowerCase();
      if (CLOSES_P.has(name) && stack.some(element => element.localName === 'p')) stack.length = stack.findLastIndex(element => element.localName === 'p');
      if (name === 'option' && top().localName === 'option') stack.pop();
      const attributes = [...attributeText.matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
        .map(([, key, double, single, bare]) => [key.toLowerCase(), decode(double ?? single ?? bare ?? '')]);
      const element = create(document, name, attributes);
      top().append(element);
      if (RAW.has(name)) {
        const close = markup.toLowerCase().indexOf(`</${name}`, token.lastIndex);
        const content = markup.slice(token.lastIndex, close < 0 ? markup.length : close);
        if (content) element.append(new Text(document, name === 'textarea' || name === 'title' ? decode(content) : content));
        token.lastIndex = close < 0 ? markup.length : markup.indexOf('>', close) + 1;
      } else if (!VOID.has(name) && !selfClosing) stack.push(element);
      continue;
    }
    top().append(new Text(document, decode(text)));
  }
  for (const node of root.childNodes) node.parentNode = null;
  return root.childNodes;
}

function serialize(node) {
  if (node instanceof Text) return node.parentNode && RAW.has(node.parentNode.localName) && node.parentNode.localName !== 'textarea' ? node.data : escapeText(node.data);
  const attributes = [...node.attributes].map(([key, value]) => value === '' ? ` ${key}` : ` ${key}="${escapeAttribute(value)}"`).join('');
  return VOID.has(node.localName) ? `<${node.localName}${attributes}>` : `<${node.localName}${attributes}>${node.innerHTML}</${node.localName}>`;
}

// Selector engine: lists, descendant and child combinators, tag/#id/.class, [attr], [attr=value], :checked, :not(simple).
const selectorCache = new Map();
function parseSelectorList(selector) {
  if (selectorCache.has(selector)) return selectorCache.get(selector);
  const list = splitTopLevel(selector, ',').map(part => {
    const steps = [];
    let rest = part.trim(), combinator = ' ';
    while (rest) {
      if (rest[0] === '>') { combinator = '>'; rest = rest.slice(1).trim(); continue; }
      const { compound, length } = parseCompound(rest, selector);
      steps.push({ combinator, compound });
      rest = rest.slice(length);
      combinator = /^\s+/.test(rest) ? ' ' : '';
      rest = rest.trim();
      if (combinator === '' && rest && rest[0] !== '>') throw new SyntaxError(`DOM stand-in: unsupported selector ${selector}`);
    }
    return steps;
  });
  selectorCache.set(selector, list);
  return list;
}
function splitTopLevel(text, separator) {
  const parts = []; let depth = 0, quote = null, current = '';
  for (const character of text) {
    if (quote) { if (character === quote) quote = null; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '[' || character === '(') depth++;
    else if (character === ']' || character === ')') depth--;
    else if (character === separator && depth === 0) { parts.push(current); current = ''; continue; }
    current += character;
  }
  parts.push(current);
  return parts;
}
function parseCompound(text, selector) {
  const tests = [];
  const pattern = /^(?:(\*|[a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]|:checked|:disabled|:not\(([^()]*)\))/;
  let length = 0;
  for (let match; text.slice(length) && (match = pattern.exec(text.slice(length)));) {
    const [whole, tag, id, cls, attribute, operator, double, single, bare, negated] = match;
    if (tag) tests.push(element => tag === '*' || element.localName === tag.toLowerCase());
    else if (id) tests.push(element => element.id === id);
    else if (cls) tests.push(element => element.classList.contains(cls));
    else if (attribute) {
      const expected = double ?? single ?? bare;
      if (operator && operator !== '=') throw new SyntaxError(`DOM stand-in: unsupported attribute operator in ${selector}`);
      tests.push(element => operator ? element.getAttribute(attribute) === expected : element.hasAttribute(attribute));
    } else if (whole === ':disabled') tests.push(element => element.disabled);
    else if (whole === ':checked') tests.push(element => element.localName === 'option' ? element.selected : element.checked);
    else if (negated !== undefined) { const inner = parseSelectorList(negated); tests.push(element => !inner.some(complex => matchComplex(element, complex))); }
    length += whole.length;
  }
  if (!length || tests.length === 0) throw new SyntaxError(`DOM stand-in: unsupported selector ${selector}`);
  return { compound: tests, length };
}
function matchComplex(element, steps, index = steps.length - 1) {
  if (!steps[index].compound.every(test => test(element))) return false;
  if (index === 0) return true;
  const { combinator } = steps[index];
  for (let parent = element.parentNode; parent instanceof Element; parent = parent.parentNode) {
    if (matchComplex(parent, steps, index - 1)) return true;
    if (combinator === '>') return false;
  }
  return false;
}

/** A document with a body holding `#app` and the shared `#skill-dialog`. */
export class Document {
  constructor() {
    this.listeners = new Map();
    this.documentElement = new Element(this, 'html');
    this.documentElement.innerHTML = '<body><main id="app"></main><dialog id="skill-dialog"></dialog></body>';
    this.body = this.documentElement.querySelector('body');
    this.activeElement = null;
  }
  getElementById(id) { return this.documentElement.querySelectorAll('[id]').find(element => element.id === id) ?? null; }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  createElement(name) { return create(this, name.toLowerCase(), []); }
  addEventListener(type, listener) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(listener); }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener)); }
  /** Dispatches like a bubbling event reaching the document; resolves after async listeners settle. */
  async dispatch(type, target) {
    let prevented = false;
    const event = { type, target, preventDefault() { prevented = true; }, get defaultPrevented() { return prevented; } };
    for (const listener of [...(this.listeners.get(type) ?? [])]) await listener(event);
    return event;
  }
}

/** Installs the stand-in on globalThis; returns the document and a restore function. */
export function installDom() {
  const names = ['document', 'window', 'HTMLFormElement', 'HTMLElement', 'Element', 'FormData'];
  const previous = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const document = new Document();
  Object.assign(globalThis, { document, window: globalThis, HTMLFormElement, HTMLElement: Element, Element });
  Object.defineProperty(globalThis, 'FormData', { value: FormData, configurable: true, writable: true });
  return { document, restore() {
    for (const [name, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  } };
}
