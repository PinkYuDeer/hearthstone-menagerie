(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const author = role => window.ZOO_ANIMAL_HISTORY?.[role.id]?.author;
  const optimizer = role => window.ZOO_ANIMAL_HISTORY?.[role.id]?.optimizer;
  const names = person => window.ZooAnimalCredits?.people?.(person) || [...new Set((Array.isArray(person?.names) ? person.names : String(person?.name || '待确认').split('、')).map(name => String(name).trim()).filter(Boolean))];
  function credit(person, label, kind, id, preview) {
    const confirmed = person?.status === 'confirmed' && person.name && person.name !== '待确认';
    const text = escape(person?.name || '待确认');
    const name = preview
      ? `<span class="role-author" data-credit="${kind}">${escape(names(person).join('、') || '待确认')}</span>`
      : window.ZooAnimalCredits?.render?.(person, id, kind) || (confirmed
        ? `<a class="role-author" data-credit="${kind}" href="/p/${encodeURIComponent(person.name)}" title="${escape(label)}">${text} <span aria-hidden="true">↗</span></a>`
        : `<span class="role-author" data-credit="${kind}" title="${escape(label)}">${text}</span>`);
    return `<p class="role-credit"><span>${label}：</span>${name}</p>`;
  }
  const showOptimizer = role => {
    const original = author(role), person = optimizer(role);
    return !person?.sameAsAuthor && person?.status === 'confirmed' && person.name && person.name !== '待确认' && person.name.trim().normalize('NFC') !== String(original?.name || '').trim().normalize('NFC');
  };
  const authorLine = (role, includeOptimizer = false, { preview = false } = {}) => `<div class="role-credits${includeOptimizer ? ' role-back-credits' : ''}">${credit(author(role), '原创作者', 'author', role.id, preview)}${includeOptimizer && showOptimizer(role) ? credit(optimizer(role), '最终优化者', 'optimizer', role.id, preview) : ''}</div>`;
  const effect = role => Array.isArray(role.effectGroups) ? role.effectGroups.map(part => `<span class="effect-group">${escape(part)}</span>`).join('') : escape(role.effect);
  const badge = role => role.status ? `<span class="role-badge ${role.status === '新角色' ? 'new' : role.status === '已重做' ? 'reworked' : role.status === '已调整' ? 'adjusted' : ''}">${escape(role.status)}</span>` : '';
  function front(role, { preview = false } = {}) {
    const id = escape(role.id), name = escape(role.name);
    const identity = preview ? name : `<a href="/animal.html?id=${encodeURIComponent(role.id)}">${name}</a>`;
    const action = preview
      ? '<span class="role-preview-hint">点击动物名查看图鉴</span>'
      : `<button class="role-toggle" type="button" aria-expanded="false" aria-controls="role-back-${id}" aria-label="翻看${name}的完整技能">完整技能 <span aria-hidden="true">↻</span></button>`;
    return `<div class="platform-front"><div class="role-meta"><span class="role-index">${role.id === 'god' ? 'GOD' : escape(String(role.id).padStart(2, '0'))}</span>${badge(role)}</div><h3 class="role-name">${identity}</h3><p class="role-subtitle">${escape(role.title)}</p>${preview && role.id === 'god' ? '' : authorLine(role, false, { preview })}<p class="role-effect${Array.isArray(role.effectGroups) ? ' role-effect-grouped' : ''}">${effect(role)}</p><p class="role-brief">${escape(role.brief)}</p><div class="role-bottom"><span class="role-when"><small>发动时机</small>${escape(role.when)}</span>${action}</div></div>`;
  }
  window.ZooAnimalCards = { front, authorLine, badge };
})();
