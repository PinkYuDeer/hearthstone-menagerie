(() => {
  'use strict';
  if (globalThis.ZooDivineOffice) return;
  const statuses = {
    ready: ['神迹可期', '这位神明愿意回应众生的邀约。至于神迹何时降临，还要看神明的心意。'],
    roaming: ['星河漫游', '神明暂时收起了神力，在星河享受自己的时光。众生不必催促，重逢自有其时。'],
    idle: ['下凡摸鱼中', '神明遨游得远了，已有些时日未曾回望此间。众生无需等候，待神明归来，再续未完的邀约。'],
  };
  const days = ['一', '二', '三', '四', '五', '六', '日'];
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const statusDescription = text => text.split(/(?<=。)/u).filter(Boolean).map(sentence => `<span>${escape(sentence)}</span>`).join('');
  const emptyWeek = () => days.map((_, index) => ({ day:index + 1, available:[], quiet:[] }));
  let dialog, editing, draftWeek, editingRange = null, automatic = false, saving = false, lastFocus;
  const deferred = new Set(), dismissed = new Set();
  function styles() {
    if (document.getElementById('divine-office-style')) return;
    const link = document.createElement('link');
    link.id = 'divine-office-style'; link.rel = 'stylesheet'; link.href = '/css/divine-office.css';
    document.head.append(link);
  }
  function renderCard(element, account) {
    if (!element) return;
    element.hidden = !account?.canJudge;
    if (element.hidden) { element.replaceChildren(); return; }
    styles();
    const office = account.divineOffice, status = statuses[office?.status] || statuses.roaming;
    element.innerHTML = `<div class="divine-office-card-heading"><div><p class="divine-office-eyebrow">DIVINE OFFICE</p><h3>神职状态</h3></div><span class="divine-office-status" data-status="${escape(office?.status || 'roaming')}">${status[0]}</span></div><div class="divine-office-card-body"><p class="divine-office-license">${escape(office?.license || '执照待签发')}</p><p class="divine-office-caption">${statusDescription(status[1])}</p></div><div class="divine-office-card-actions"><button class="account-button" type="button" data-divine-edit>设置神职与邀约时间</button><a href="/god-bureau">神迹见证录 ↗</a></div>`;
    element.querySelector('[data-divine-edit]').addEventListener('click', () => open(account));
  }
  const current = () => globalThis.ZooAccount?.account;
  async function request(path, options) {
    const response = await fetch(path, { credentials:'same-origin', cache:'no-store', ...options });
    if (response.status === 401) { location.assign('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search + location.hash)); throw new Error('请重新登录。'); }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.message || '暂时无法保存，请稍后重试。');
    return result;
  }
  function clock(field, value, label) {
    const [hour, minute] = (value === '24:00' ? '00:00' : value).split(':');
    const options = (size, selected) => Array.from({length:size}, (_, i) => {
      const number = String(i).padStart(2, '0');
      return `<option value="${number}"${number === selected ? ' selected' : ''}>${number}</option>`;
    }).join('');
    return `<span class="divine-clock" data-clock="${field}" role="group" aria-label="${label}"><select data-hour aria-label="${label} · 小时（24小时制）">${options(24, hour)}</select><span aria-hidden="true">:</span><select data-minute aria-label="${label} · 分钟">${options(60, minute)}</select></span>`;
  }
  function readClock(section, field) {
    const element = section.querySelector(`[data-clock="${field}"]`);
    return element.querySelector('[data-hour]').value + ':' + element.querySelector('[data-minute]').value;
  }
  function editor(kind) {
    const quiet = kind === 'quiet', label = quiet ? '勿扰' : '赴约';
    const presets = quiet ? [['夜间休息', '23:00', '09:00'], ['白天忙碌', '09:00', '18:00']]
      : [['午间', '12:00', '14:00'], ['晚间', '19:00', '23:00']];
    return `<div class="divine-time-editor" data-editor="${kind}"><div class="divine-day-shortcuts"><span>重复日期</span><div>${[['每天', '1,2,3,4,5,6,7'], ['工作日', '1,2,3,4,5'], ['周末', '6,7']].map(([text, value]) => `<button type="button" data-days="${value}">${text}</button>`).join('')}</div></div><div class="divine-day-picker" role="group" aria-label="${label}日期">${days.map((day, i) => `<label><input type="checkbox" data-weekday value="${i + 1}" checked><span>周${day}</span></label>`).join('')}</div><div class="divine-time-presets"><span>快捷添加</span>${presets.map(([text, start, end]) => `<button type="button" data-preset data-start="${start}" data-end="${end}">${text}<small>${start}–${end}</small></button>`).join('')}</div><div class="divine-time-range">${clock('start', quiet ? '23:00' : '19:00', label + '开始时间')}<span>至</span>${clock('end', quiet ? '09:00' : '23:00', label + '结束时间')}<button type="button" data-add-time>添加时段</button></div><div class="divine-saved-times" data-saved="${kind}" aria-live="polite"></div></div>`;
  }
  function dayLabel(selected) {
    const key = selected.join(',');
    if (key === '1,2,3,4,5,6,7') return '每天';
    if (key === '1,2,3,4,5') return '工作日';
    if (key === '6,7') return '周末';
    return selected.map(day => '周' + days[day - 1]).join('、');
  }
  function renderSchedule() {
    for (const kind of ['quiet', 'available']) {
      const groups = new Map();
      for (const day of draftWeek) for (const range of day[kind]) {
        const key = range.start + '–' + range.end;
        if (!groups.has(key)) groups.set(key, { ...range, days:[] });
        groups.get(key).days.push(day.day);
      }
      dialog.querySelector(`[data-saved="${kind}"]`).innerHTML = [...groups.values()].map(range => {
        const attributes = `data-kind="${kind}" data-days="${range.days.join(',')}" data-start="${range.start}" data-end="${range.end}"`;
        const active = editingRange?.kind === kind && editingRange.start === range.start && editingRange.end === range.end;
        return `<div class="divine-saved-range${active ? ' is-editing' : ''}"><span>${dayLabel(range.days)}</span>${active ? `<div class="divine-range-edit" data-range-edit>${clock('start', range.start, '修改开始时间')}<span>至</span>${clock('end', range.end, '修改结束时间')}<div class="divine-edit-actions"><button type="button" data-confirm-time>确定</button><button type="button" data-cancel-time>取消</button></div></div>` : `<strong>${range.start}–${range.end}</strong><div class="divine-range-actions"><button type="button" data-edit-time ${attributes} title="修改时间" aria-label="修改${escape(dayLabel(range.days))} ${range.start}至${range.end}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 3 5 5L9 20l-6 1 1-6L16 3Z M13 6l5 5"/></svg></button><button type="button" data-remove-time ${attributes} aria-label="移除${escape(dayLabel(range.days))} ${range.start}至${range.end}">×</button></div>`}</div>`;
      }).join('');
    }
    updateScheduleSummary();
  }
  function updateScheduleSummary() {
    const quietDays = draftWeek.filter(day => day.quiet.length).length;
    const availableDays = draftWeek.filter(day => day.available.length).length;
    dialog.querySelector('[data-quiet-summary]').textContent = quietDays ? `${quietDays} 天已设置` : '选填';
    dialog.querySelector('[data-available-summary]').textContent = availableDays ? `${availableDays} 天已设置` : '选填';
  }
  function reviseTime(kind, selected, start, end, original = null) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) throw new Error('请填写开始和结束时间。');
    if (start === end && !(original?.start === '00:00' && original.end === '24:00' && start === '00:00')) throw new Error('开始和结束时间不能相同。');
    end = end === '00:00' ? '24:00' : end;
    if (!selected.length) throw new Error('请先选择至少一天。');
    const next = draftWeek.map(day => ({ day:day.day, quiet:day.quiet.map(range => ({...range})), available:day.available.map(range => ({...range})) }));
    if (original) for (const day of selected) next[day - 1][kind] = next[day - 1][kind].filter(range => range.start !== original.start || range.end !== original.end);
    for (const day of selected) {
      next[day - 1][kind].push({ start, end:end > start ? end : '24:00' });
      if (end < start) next[day % 7][kind].push({ start:'00:00', end });
    }
    // Merge overlaps and duplicates, including ranges split across midnight.
    for (const day of next) {
      const merged = [];
      for (const range of day[kind].sort((a, b) => a.start.localeCompare(b.start))) {
        const last = merged.at(-1);
        if (last && range.start <= last.end) last.end = last.end > range.end ? last.end : range.end;
        else merged.push({...range});
      }
      if (merged.length > 12) throw new Error('每天最多设置 12 个时段，请先移除不需要的时段。');
      day[kind] = merged;
    }
    draftWeek = next;
  }
  function addTime(section, start, end) {
    if (editingRange) throw new Error('请先确定或取消正在修改的时段。');
    const selected = [...section.querySelectorAll('[data-weekday]:checked')].map(input => Number(input.value));
    const kind = section.dataset.editor;
    reviseTime(kind, selected, start, end);
    renderSchedule();
    dialog.querySelector('[data-message]').textContent = `已添加${dayLabel(selected)}的${kind === 'quiet' ? '勿扰' : '赴约'}时间，保存后生效。`;
  }
  function confirmTime() {
    const row = dialog.querySelector('[data-range-edit]');
    reviseTime(editingRange.kind, editingRange.days.split(',').map(Number), readClock(row, 'start'), readClock(row, 'end'), editingRange);
    editingRange = null;
    renderSchedule();
    dialog.querySelector('[data-message]').textContent = '时间已修改，保存后生效。';
  }
  function syncStatus() {
    const ready = dialog.querySelector('input[name="status"]:checked')?.value === 'ready';
    if (!ready && editingRange?.kind === 'available') {
      editingRange = null;
      renderSchedule();
      dialog.querySelector('[data-message]').textContent = '已取消尚未确认的赴约时间修改，原时段保留。';
    }
    dialog.querySelector('[data-availability]').hidden = !ready;
    dialog.querySelector('[data-availability-note]').hidden = ready;
    updateScheduleSummary();
  }
  function markDismissed(account) {
    dismissed.add(account.name);
    try { sessionStorage.setItem('zoo-divine-office-later:' + account.name, '1'); } catch {}
  }
  function wasDismissed(account) {
    if (dismissed.has(account.name)) return true;
    try { return sessionStorage.getItem('zoo-divine-office-later:' + account.name) === '1'; } catch { return false; }
  }
  function close() {
    if (saving) return;
    if (automatic && editing) markDismissed(editing);
    dialog.close();
    lastFocus?.focus?.({ preventScroll:true });
  }
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const message = dialog.querySelector('[data-message]');
    const target = editing;
    saving = true;
    dialog.querySelector('[type="submit"]').disabled = true;
    message.textContent = '正在保存…';
    try {
      if (current() && current().name !== target.name) throw new Error('身份已切换，请重新打开神职设置。');
      if (editingRange) confirmTime();
      const status = dialog.querySelector('input[name="status"]:checked').value;
      const data = await request('/api/account/divine-office', { method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ accountName:target.name, status, weekly:draftWeek }) });
      target.divineOffice = data.divineOffice;
      if (!current() || current().name === target.name) {
        if (current()) current().divineOffice = data.divineOffice;
        renderCard(document.getElementById('account-divine-office'), target);
      }
      globalThis.dispatchEvent(new CustomEvent('zoo:divine-office-updated', {detail:{name:target.name, divineOffice:data.divineOffice}}));
      saving = false;
      automatic = false;
      close();
    } catch (error) { message.textContent = error.message || '暂时无法保存，请稍后重试。'; }
    finally { saving = false; dialog.querySelector('[type="submit"]').disabled = false; }
  }
  function open(account, options = {}) {
    if (!account?.canJudge || saving || dialog?.open) return;
    if (current() && current().name !== account.name) return;
    styles(); editing = account; automatic = options.automatic === true; lastFocus = document.activeElement;
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.id = 'divine-office-dialog'; dialog.className = 'divine-office-dialog';
      dialog.setAttribute('aria-labelledby', 'divine-office-title'); document.body.append(dialog);
      dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
      dialog.addEventListener('click', event => {
        if (saving) { event.preventDefault(); return; }
        if (event.target.closest('[data-divine-close]')) return close();
        if (event.target.closest('[data-cancel-time]')) {
          editingRange = null; renderSchedule(); dialog.querySelector('[data-message]').textContent = ''; return;
        }
        if (event.target.closest('[data-confirm-time]')) {
          try { confirmTime(); } catch (error) { dialog.querySelector('[data-message]').textContent = error.message; } return;
        }
        const edit = event.target.closest('[data-edit-time]');
        if (edit) {
          if (editingRange) { dialog.querySelector('[data-message]').textContent = '请先确定或取消正在修改的时段。'; return; }
          editingRange = {...edit.dataset}; renderSchedule();
          dialog.querySelector('[data-range-edit] [data-hour]')?.focus?.({preventScroll:true}); return;
        }
        const remove = event.target.closest('[data-remove-time]');
        if (remove) {
          if (editingRange) { dialog.querySelector('[data-message]').textContent = '请先确定或取消正在修改的时段。'; return; }
          const {kind, days:selected, start, end} = remove.dataset;
          for (const day of selected.split(',').map(Number)) draftWeek[day - 1][kind] = draftWeek[day - 1][kind].filter(range => range.start !== start || range.end !== end);
          renderSchedule(); dialog.querySelector('[data-message]').textContent = '已移除，保存后生效。'; return;
        }
        const shortcut = event.target.closest('[data-days]');
        if (shortcut) {
          shortcut.closest('[data-editor]').querySelectorAll('[data-weekday]').forEach(input => { input.checked = shortcut.dataset.days.split(',').includes(input.value); }); return;
        }
        const add = event.target.closest('[data-add-time], [data-preset]');
        if (!add) return;
        const section = add.closest('[data-editor]');
        try {
          const preset = add.hasAttribute('data-preset');
          const start = preset ? add.dataset.start : readClock(section, 'start');
          const end = preset ? add.dataset.end : readClock(section, 'end');
          addTime(section, start, end);
        } catch (error) { dialog.querySelector('[data-message]').textContent = error.message; }
      });
      dialog.addEventListener('change', event => { if (event.target.name === 'status') syncStatus(); });
      dialog.addEventListener('submit', save);
    }
    const office = account.divineOffice;
    editingRange = null; draftWeek = emptyWeek().map(day => {
      const saved = office?.weekly?.find(record => record.day === day.day);
      return { day:day.day, available:(saved?.available || []).map(range => ({...range})), quiet:(saved?.quiet || []).map(range => ({...range})) };
    });
    const preference = office?.configuredAt ? office.preferredStatus : 'roaming';
    dialog.innerHTML = `<form class="divine-office-form" novalidate><header><p class="divine-office-eyebrow">${automatic ? 'CERTIFIED / 神职已启' : 'DIVINE OFFICE'}</p><h2 id="divine-office-title">${automatic ? '神明，愿意回应邀约吗？' : '我的神职与邀约'}</h2><p class="divine-office-license">${escape(office?.license || '')}</p><p class="divine-office-caption">${automatic ? '裁判认证已通过。先自在漫游，愿意时再回应众生的邀约。' : '状态与时间会显示在神迹见证录，随时可以更改。'}</p></header><fieldset class="divine-status-options"><legend>神职状态</legend>${['ready', 'roaming'].map(status => `<label data-status="${status}"><input type="radio" name="status" value="${status}"${preference === status ? ' checked' : ''}><span><strong>${statuses[status][0]}</strong><small>${statusDescription(statuses[status][1])}</small></span></label>`).join('')}</fieldset><section class="divine-time-settings" data-weekly><p class="divine-time-zone">北京时间 · UTC+8 · 24 小时制</p><details class="divine-quiet" data-quiet><summary><strong>不便打扰的时间</strong><span data-quiet-summary>选填</span><span class="divine-details-toggle" aria-hidden="true">＋</span></summary><div class="divine-time-content"><p class="divine-office-caption">先留一份清静。多选日期，一次添加；跨午夜会自动延续到次日。</p>${editor('quiet')}</div></details><details class="divine-availability" data-availability><summary><strong>愿意赴约的时间</strong><span data-available-summary>选填</span><span class="divine-details-toggle" aria-hidden="true">＋</span></summary><div class="divine-time-content"><p class="divine-office-caption">若有余暇，告诉众生何时适合相邀。与勿扰时间重叠时，以勿扰为准。</p>${editor('available')}</div></details><p class="divine-office-caption divine-roaming-note" data-availability-note>愿意回应邀约时，切换为「神迹可期」，即可另设赴约时间。</p></section><p class="divine-office-note">连续 15 日未访问网站，名录会显示「下凡摸鱼中」。回来后恢复你设置的状态。</p><p class="divine-office-message" data-message role="status" aria-live="polite"></p><footer><button type="button" data-divine-close>${automatic ? '稍后设置' : '取消'}</button><button type="submit">保存神职状态</button></footer></form>`;
    renderSchedule(); syncStatus(); dialog.showModal();
    dialog.querySelector('input[name="status"]:checked')?.focus?.({preventScroll:true});
  }
  function consider(account) {
    if (!account?.canJudge || account.divineOffice?.configuredAt || wasDismissed(account) || dialog?.open) return;
    if (current() && current().name !== account.name) return;
    if (document.querySelector('dialog[open]')) {
      if (!deferred.has(account.name)) {
        deferred.add(account.name);
        document.addEventListener('close', () => { deferred.delete(account.name); consider(current()?.name === account.name ? current() : account); }, {once:true, capture:true});
      }
      return;
    }
    open(account, {automatic:true});
  }
  globalThis.ZooDivineOffice = { consider, open, renderCard };
})();
