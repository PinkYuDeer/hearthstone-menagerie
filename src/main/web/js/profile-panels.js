(() => {
  'use strict';

  const prefix = 'account-panel-';
  const panels = new Map();
  const inactiveController = new AbortController();
  inactiveController.abort();
  let requested = null;
  let ready = document.readyState === 'complete';
  let suspended = false;
  let disposed = false;

  function capturePanels() {
    const main = document.getElementById('account-main');
    if (!main) return;
    for (const node of Array.from(main.children)) {
      if (node.tagName !== 'SECTION' || !node.id.startsWith(prefix)) continue;
      const name = node.id.slice(prefix.length);
      if (!name || panels.has(name)) continue;
      const anchor = document.createComment(node.id);
      main.insertBefore(anchor, node);
      panels.set(name, { node, anchor, controller: null });
      if (requested === null) continue;
      node.hidden = !requested.has(name);
    }
  }

  function abortPanel(panel) {
    panel.controller?.abort();
    panel.controller = null;
  }

  function apply() {
    let changed = false;
    for (const [name, panel] of panels) {
      const active = !suspended && requested.has(name);
      panel.node.hidden = !active;
      if (active) {
        panel.controller ??= new AbortController();
        if (ready && panel.node.parentNode !== panel.anchor.parentNode && panel.anchor.parentNode) {
          panel.anchor.parentNode.insertBefore(panel.node, panel.anchor.nextSibling);
          changed = true;
        }
      } else {
        abortPanel(panel);
        if (ready && panel.node.parentNode) {
          panel.node.remove();
          changed = true;
        }
      }
    }
    if (changed) window.dispatchEvent(new Event('zoo:profile-panels-changed'));
  }

  function activate(names) {
    if (disposed) return;
    requested = new Set(Array.isArray(names) ? names.filter(name => panels.has(name)) : []);
    apply();
  }

  function get(id) {
    id = String(id);
    const mounted = document.getElementById(id);
    if (mounted) return mounted;
    const selector = globalThis.CSS?.escape ? '#' + CSS.escape(id)
      : '[id="' + id.replace(/["\\\x00-\x1f\x7f]/g, char => '\\' + char.charCodeAt(0).toString(16) + ' ') + '"]';
    for (const { node } of panels.values()) {
      if (node.id === id) return node;
      // Search the current subtree so newly rendered children never leave stale references.
      const child = node.querySelector(selector);
      if (child) return child;
    }
    return null;
  }

  function isActive(name) {
    return !disposed && !suspended && panels.has(name) && requested.has(name);
  }

  function retains(target) {
    if (disposed || !target) return false;
    for (const { node } of panels.values()) if (node.contains(target)) return true;
    return false;
  }

  function signal(name) {
    return panels.get(name)?.controller?.signal ?? inactiveController.signal;
  }

  function onReady() {
    if (disposed) return;
    capturePanels();
    ready = true;
    apply();
  }

  function onPageHide(event) {
    suspended = true;
    apply();
    if (event.persisted) return;
    disposed = true;
    document.removeEventListener('DOMContentLoaded', onReady);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    for (const { anchor } of panels.values()) anchor.remove();
    panels.clear();
    requested.clear();
  }

  function onPageShow(event) {
    if (!event.persisted || disposed || !suspended) return;
    suspended = false;
    apply();
  }

  capturePanels();
  requested = new Set([...panels].filter(([, panel]) => !panel.node.hidden).map(([name]) => name));
  apply();
  // Deferred scripts run while readyState is interactive, before later scripts bind controls.
  if (!ready) document.addEventListener('DOMContentLoaded', onReady, { once: true });
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  globalThis.ZooProfilePanels = { get, activate, isActive, retains, signal };
})();
