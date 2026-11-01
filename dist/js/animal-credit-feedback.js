(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const labels = { author: '原创作者', optimizer: '最终优化者', revision: '本次修订作者' };
  const requestId = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const people = person => {
    const source = Array.isArray(person?.people) ? person.people.map(entry => entry.name) : Array.isArray(person?.names) ? person.names : String(person?.name || '待确认').split('、');
    const names = [...new Set(source.map(name => String(name || '').trim()).filter(Boolean))];
    return names.length ? names : ['待确认'];
  };
  const roleFor = id => (window.ZOO_ROLES || []).find(role => Number(role.id) === Number(id));
  const button = (id, field, context = {}) => `<button type="button" class="credit-feedback-button" data-credit-feedback="${escape(field)}" data-animal-id="${Number(id)}"${field === 'revision' ? ` data-revision-id="${escape(context.revisionId)}" data-revision-version="${escape(context.revisionVersion)}" data-revision-summary="${escape(context.revisionSummary)}" data-revision-current-credit="${escape(context.currentCredit || '待确认')}"` : ''} aria-label="反馈${escape(roleFor(id)?.name || '动物')}的${escape(labels[field] || '作者')}署名" title="对细节有疑问？点击反馈"><span aria-hidden="true">?</span></button>`;
  function render(person, id, field, context = {}) {
    const names = people(person);
    const confirmed = person?.status === 'confirmed' && person.name && person.name !== '待确认' && !(field === 'revision' && person.kind === 'record');
    const links = names.map(name => {
      const identity = person?.people?.find(entry => entry.name === name);
      const disabled = identity && (['deleted','hidden'].includes(identity.status) || identity.profileUrl === null);
      const destination = identity ? identity.profileUrl : '/p/' + encodeURIComponent(name);
      return confirmed && !disabled && /^\/(?:u|p)\//.test(destination || '') ? `<a class="role-author" data-credit="${field}" href="${escape(destination)}" title="${escape(labels[field])}">${escape(name)}</a>` : `<span class="role-author" data-credit="${field}">${escape(name)}</span>`;
    }).join(' ');
    return `<span class="animal-credit${names.length > 1 ? ' is-multiple' : ''}">${names.length > 1 ? `<span class="animal-credit-names">${links}</span>` : links}${button(id, field, { ...context, currentCredit: names.join('、') })}</span>`;
  }
  window.ZooAnimalCredits = { people, render, button };

  // Keep complete player IDs together; use a column if the entire row cannot fit.
  if (typeof ResizeObserver !== 'undefined' && typeof MutationObserver !== 'undefined') {
    const selector = '.animal-credit.is-multiple', observed = new Set();
    const layout = credit => {
      const names = credit.querySelector('.animal-credit-names');
      if (!names?.clientWidth) return;
      const gap = parseFloat(getComputedStyle(names).columnGap) || 0;
      const width = [...names.children].reduce((sum, name) => sum + name.offsetWidth, 0) + gap * (names.children.length - 1);
      credit.classList.toggle('is-inline', width <= names.clientWidth);
    };
    const resize = new ResizeObserver(entries => entries.forEach(entry => layout(entry.target)));
    const scan = node => {
      if (node.nodeType !== 1) return;
      const credits = [...node.querySelectorAll(selector)];
      if (node.matches(selector)) credits.push(node);
      for (const credit of credits) if (!observed.has(credit)) {
        observed.add(credit);
        resize.observe(credit);
      }
    };
    const start = () => {
      scan(document.body);
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) scan(node);
        for (const credit of observed) if (!credit.isConnected) {
          resize.unobserve(credit);
          observed.delete(credit);
        }
      }).observe(document.body, { childList: true, subtree: true });
      document.fonts?.ready.then(() => observed.forEach(layout));
      document.fonts?.addEventListener('loadingdone', () => observed.forEach(layout));
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }

  let dialog, opener, busy = false, attempt, pendingRequest, generation = 0;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'animal-credit-feedback';
    dialog.className = 'credit-feedback-dialog';
    dialog.setAttribute('aria-labelledby', 'credit-feedback-title');
    document.body.append(dialog);
    dialog.addEventListener('submit', submit);
    dialog.addEventListener('click', event => {
      if (event.target.closest?.('[data-credit-close]')) dialog.close();
    });
    dialog.addEventListener('close', () => {
      generation++;
      pendingRequest?.abort();
      pendingRequest = null;
      busy = false;
      opener?.focus({ preventScroll: true });
      opener = null;
    });
    return dialog;
  }
  function openDialog(html, source) {
    const box = ensureDialog();
    if (busy) return false;
    opener = source || document.activeElement;
    generation++;
    attempt = null;
    box.innerHTML = html;
    if (!box.open) box.showModal();
    return true;
  }
  const closeButton = '<button type="button" class="credit-feedback-cancel" data-credit-close>关闭</button>';
  const revisionContext = context => `<div class="credit-feedback-revision"><p>${escape(window.ZooRulesVersions.format(context.revisionVersion || '版本待确认'))}</p><strong>${escape(window.ZooRulesVersions.formatText(context.revisionSummary || '规则修订'))}</strong></div>`;
  function openForm(source) {
    const id = Number(source.dataset.animalId), field = source.dataset.creditFeedback;
    const role = roleFor(id);
    if (!role || !Object.hasOwn(labels, field)) return;
    const revision = field === 'revision' ? {
      revisionId: source.dataset.revisionId || '', revisionVersion: source.dataset.revisionVersion || '', revisionSummary: source.dataset.revisionSummary || '',
    } : null;
    const person = window.ZOO_ANIMAL_HISTORY?.[id]?.[field];
    const currentCredit = revision ? source.dataset.revisionCurrentCredit || '待确认' : people(person).join('、');
    if (!openDialog(`<form class="credit-feedback-form"><p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p><h2 id="credit-feedback-title">${escape(role.name)}</h2>${revision ? revisionContext(revision) : ''}<p class="credit-feedback-context">${labels[field]}：${escape(currentCredit)}</p><label for="credit-feedback-message">需要核实的细节</label><textarea id="credit-feedback-message" name="message" rows="5" maxlength="1000" required placeholder="请说明署名需要调整的内容，可附相关提案或规则来源。"></textarea><p class="credit-feedback-status" role="status" aria-live="polite">提交后将通知网站管理。</p><div class="credit-feedback-actions"><button type="button" class="credit-feedback-cancel" data-credit-close>取消</button><button class="credit-feedback-submit" type="submit">提交反馈</button></div></form>`, source)) return;
    dialog.dataset.animalId = String(id);
    dialog.dataset.field = field;
    dialog.dataset.currentCredit = currentCredit;
    for (const key of ['revisionId', 'revisionVersion', 'revisionSummary']) {
      if (revision) dialog.dataset[key] = revision[key];
      else delete dialog.dataset[key];
    }
    dialog.querySelector('textarea').focus();
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = dialog.querySelector('form'), textarea = dialog.querySelector('textarea');
    if (!form || !textarea || !form.reportValidity()) return;
    const message = textarea.value.trim(), status = dialog.querySelector('.credit-feedback-status');
    if (!message) { status.textContent = '请填写需要核实的细节。'; textarea.focus(); return; }
    // Keep the request ID for unchanged retries after a lost response.
    if (!attempt || attempt.message !== message) attempt = { requestId: requestId(), message };
    busy = true;
    const submitButton = dialog.querySelector('[type="submit"]');
    submitButton.disabled = true;
    textarea.readOnly = true;
    status.textContent = '正在提交……';
    const requestGeneration = generation;
    const controller = pendingRequest = new AbortController();
    const revision = dialog.dataset.field === 'revision' ? {
      revisionId: dialog.dataset.revisionId, revisionVersion: dialog.dataset.revisionVersion, revisionSummary: dialog.dataset.revisionSummary,
    } : {};
    try {
      const response = await fetch(`/api/animals/${dialog.dataset.animalId}/credit-feedback`, {
        method: 'POST', credentials: 'same-origin', signal: controller.signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...attempt, field: dialog.dataset.field, currentCredit: dialog.dataset.currentCredit, ...revision }),
      });
      const data = await response.json();
      if (requestGeneration !== generation) return;
      if (!response.ok) throw new Error(data.error || data.message || '反馈未能提交，请稍后重试。');
      dialog.innerHTML = '<div class="credit-feedback-result"><p class="credit-feedback-eyebrow">署名反馈</p><h2 id="credit-feedback-title">已通知管理</h2><p role="status">感谢补充，管理会核实您提供的细节。</p><div class="credit-feedback-actions">' + closeButton + '</div></div>';
    } catch (error) {
      if (requestGeneration !== generation) return;
      status.textContent = error.message || '网络暂时不可用，请重试。';
      submitButton.disabled = false;
      textarea.readOnly = false;
    } finally { if (requestGeneration === generation) { busy = false; pendingRequest = null; } }
  }
  async function openReport(id) {
    if (!openDialog('<div class="credit-feedback-result"><h2 id="credit-feedback-title">署名反馈</h2><p class="credit-feedback-status" role="status">正在读取反馈……</p><div class="credit-feedback-actions">' + closeButton + '</div></div>')) return;
    const box = dialog;
    busy = true;
    const requestGeneration = generation;
    const controller = pendingRequest = new AbortController();
    try {
      const response = await fetch(`/api/animal-credit-feedback/${encodeURIComponent(id)}`, { credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (requestGeneration !== generation) return;
      if (!response.ok) throw new Error(data.error || data.message || '无法读取这条反馈。');
      const report = data.feedback, role = roleFor(report.animalId);
      const date = new Date(report.createdAt);
      const reporterUrl = Object.hasOwn(report,'reporterProfileUrl') ? report.reporterProfileUrl : '/p/' + encodeURIComponent(report.reporterName);
      const reporter = !['deleted','hidden'].includes(report.reporterStatus) && /^\/(?:u|p)\//.test(reporterUrl || '') ? `<a href="${escape(reporterUrl)}">${escape(report.reporterName)}</a>` : `<span>${escape(report.reporterName)}</span>`;
      box.innerHTML = `<div class="credit-feedback-result"><p class="credit-feedback-eyebrow">动物图鉴 / 署名反馈</p><h2 id="credit-feedback-title">${escape(role?.name || '动物')} · ${escape(labels[report.field] || '署名')}</h2>${report.field === 'revision' ? revisionContext(report) : ''}<p class="credit-feedback-context">提交时署名：${escape(report.currentCredit || '待确认')}</p><p class="credit-feedback-reporter">反馈人：${reporter}${Number.isNaN(date.valueOf()) ? '' : `<time datetime="${escape(report.createdAt)}">${escape(date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }))}</time>`}</p><p class="credit-feedback-message">${escape(report.message)}</p><div class="credit-feedback-actions">${closeButton}</div></div>`;
    } catch (error) {
      if (requestGeneration !== generation) return;
      box.querySelector('.credit-feedback-status').textContent = error.message || '无法读取这条反馈。';
    } finally { if (requestGeneration === generation) { busy = false; pendingRequest = null; } }
  }
  document.addEventListener('click', event => {
    const source = event.target.closest?.('[data-credit-feedback]');
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    openForm(source);
  }, true);
  const reportId = new URLSearchParams(location.search).get('feedback');
  if (reportId && /^\/[a-z-]*animal(?:\.html)?$/.test(location.pathname)) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => openReport(reportId), { once: true });
    else openReport(reportId);
  }
})();
