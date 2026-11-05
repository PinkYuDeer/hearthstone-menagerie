'use strict';

// Keep demo and live draft cards, forms and animations mounted. Compare
// generated markup, rather than live DOM, so hover, drafts and picker helpers
// added by the tournament page are left alone.
window.ZooDemoRenderer = class ZooDemoRenderer {
  constructor(root) { this.root = root; this.nodes = new WeakMap(); }

  clear() { this.tree = null; this.markup = null; this.context = null; this.nodes = new WeakMap(); }

  render(markup, context, prepare, stateKey = '') {
    if (this.context === context && this.markup === markup && this.stateKey === stateKey) return;
    const template = document.createElement('template');
    template.innerHTML = markup;
    prepare?.(template.content);
    if (this.context !== context || !this.tree) {
      this.root.replaceChildren(template.content.cloneNode(true));
      this.link(template.content, this.root);
    } else this.children(this.root, this.tree, template.content);
    this.tree = template.content;
    this.markup = markup;
    this.context = context;
    this.stateKey = stateKey;
  }

  key(node) {
    if (node.nodeType !== 1) return null;
    for (const name of ['id', 'data-arena-flip', 'data-request', 'data-draft-player', 'data-player', 'data-seat']) {
      const value = node.getAttribute(name);
      if (value) return `${node.tagName}:${name}:${value}`;
    }
    const name = (node.getAttribute('class') || '').split(/\s+/).find(value => value && !['panel', 'phase-entry'].includes(value));
    return name ? `${node.tagName}:class:${name}` : null;
  }

  link(template, live) {
    this.nodes.set(template, live);
    [...template.childNodes].forEach((child, index) => this.link(child, live.childNodes[index]));
  }

  retain(previous, next) {
    this.nodes.set(next, this.nodes.get(previous));
    [...previous.childNodes].forEach((child, index) => this.retain(child, next.childNodes[index]));
  }

  mount(node, parent) {
    // Player pickers wrap selects after rendering. Move/remove their wrapper
    // with the original select rather than stripping the helper controls.
    while (node.parentNode && node.parentNode !== parent) node = node.parentNode;
    return node;
  }

  patch(previous, next) {
    let live = this.nodes.get(previous);
    if (previous.isEqualNode(next)) { this.retain(previous, next); return live; }
    if (next.nodeType !== 1) {
      live.nodeValue = next.nodeValue;
      this.nodes.set(next, live);
      return live;
    }
    // Rebuild changed forms as a unit, then let the existing draft restoration
    // restore values. Unchanged forms retain focus and their helper controls.
    if (['FORM', 'INPUT', 'SELECT', 'TEXTAREA', 'SVG'].includes(next.tagName.toUpperCase())) {
      const replacement = next.cloneNode(true);
      live.replaceWith(replacement);
      this.link(next, replacement);
      return replacement;
    }
    for (const name of new Set([...previous.attributes, ...next.attributes].map(attribute => attribute.name))) {
      const before = previous.getAttribute(name), after = next.getAttribute(name);
      if (before === after) continue;
      if (name === 'disabled' && live.dataset.busyWasDisabled !== undefined) {
        // Busy-aware controls already declare their underlying eligibility.
        // Their temporary disabled attribute must not replace that value.
        live.dataset.busyWasDisabled = next.getAttribute('data-busy-was-disabled') ?? (after === null ? '0' : '1');
        continue;
      }
      if (name === 'class') {
        const oldClasses = new Set((before || '').split(/\s+/).filter(Boolean));
        const newClasses = new Set((after || '').split(/\s+/).filter(Boolean));
        for (const value of oldClasses) if (!newClasses.has(value)) live.classList.remove(value);
        for (const value of newClasses) if (!oldClasses.has(value)) live.classList.add(value);
      } else if (after === null) live.removeAttribute(name);
      else live.setAttribute(name, after);
    }
    this.nodes.set(next, live);
    this.children(live, previous, next);
    return live;
  }

  children(parent, previous, next) {
    const available = [...previous.childNodes];
    let preceding = null;
    for (const child of next.childNodes) {
      const key = this.key(child);
      const index = available.findIndex(candidate => candidate.nodeType === child.nodeType && candidate.nodeName === child.nodeName && this.key(candidate) === key);
      let live;
      if (index < 0) { live = child.cloneNode(true); this.link(child, live); }
      else live = this.patch(available.splice(index, 1)[0], child);
      const mounted = this.mount(live, parent);
      const cursor = preceding ? preceding.nextSibling : parent.firstChild;
      if (mounted !== cursor) parent.insertBefore(mounted, cursor);
      preceding = mounted;
    }
    for (const child of available) this.mount(this.nodes.get(child), parent).remove();
  }
};
