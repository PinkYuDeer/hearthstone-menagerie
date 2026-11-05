(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date = value => { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(parsed) : ''; };
  const titles = {registration:'新人加入礼',registration_bonus:'新人加入礼',check_in:'议员签到',daily_check_in:'议员签到',grant:'全服发放',developer_grant:'全服发放',code_redemption:'兑换码领取',tutorial_reward:'新手教程毕业礼',bankruptcy_protection:'破产保护',consume:'动物刷新',animal_refresh:'动物刷新'};
  let account, wallet, walletReadVersion = 0;
  let ledgerFilter = 'all', ledgerPage = 1, ledgerPageCount = 1, ledgerLoading = false, ledgerReadVersion = 0;
  let protectionTimer = null, lastProtectionResetRead = '';
  async function api(path) {
    const response = await fetch('/api/account/refresh-coins' + path, {credentials:'same-origin'});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '暂时无法处理，请重试');
    return data;
  }
  const coinMark = () => window.ZooRefreshCoin?.markup({size:'xs'}) || '';
  function message(text, error = false) { $('coin-message').textContent = text; $('coin-message').hidden = !text; $('coin-message').dataset.kind = error ? 'error' : 'success'; }
  function syncCheckInButton() {
    $('coin-check-in').disabled = wallet?.daily?.eligible !== true || wallet.daily.checkedIn === true;
  }
  function protectionCountdown(value, label) {
    const reset = Date.parse(value);
    if (!Number.isFinite(reset)) return '重置时间暂不可用';
    const seconds = Math.max(0, Math.ceil((reset - Date.now()) / 1000));
    if (!seconds) return `${label}额度正在更新…`;
    const days = Math.floor(seconds / 86400), pad = part => String(part).padStart(2,'0');
    return `距${label}额度重置 ${days ? `${days} 天 ` : ''}${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  }
  function renderProtectionSources(refreshExpired = false) {
    clearTimeout(protectionTimer); protectionTimer = null;
    const protection = wallet?.bankruptcyProtection;
    const dailyUsed = typeof protection?.usedToday === 'boolean' ? Number(protection.usedToday) : null;
    const weeklyUsed = Number.isSafeInteger(protection?.weeklyUsed) && protection.weeklyUsed >= 0 ? protection.weeklyUsed : null;
    for (const [period, label, used, limit, reset] of [
      ['daily','日',dailyUsed,1,protection?.nextDailyResetAt],
      ['weekly','周',weeklyUsed,5,protection?.nextResetAt],
    ]) {
      $(`coin-protection-${period}-used`).textContent = `${used ?? '—'} / ${limit} 枚`;
      $(`coin-protection-${period}-quota`).setAttribute('aria-label',used === null ? `${label}额度使用情况暂不可用` : `${label}额度已用 ${used} 枚，上限 ${limit} 枚`);
      $(`coin-protection-${period}-reset`).textContent = protectionCountdown(reset,label);
    }
    if (!protection || document.hidden) return;
    const expired = [protection.nextDailyResetAt,protection.nextResetAt].filter(reset => Number.isFinite(Date.parse(reset)) && Date.parse(reset) <= Date.now());
    const resetKey = expired.join('|');
    if (refreshExpired && resetKey && resetKey !== lastProtectionResetRead) {
      lastProtectionResetRead = resetKey;
      void loadWallet().catch(() => {}).finally(() => renderProtectionSources());
      return;
    }
    protectionTimer = setTimeout(() => renderProtectionSources(true),1000);
  }
  function renderWallet(value) {
    wallet = value; $('coin-balance').textContent = value.balance;
    renderProtectionSources();
    const daily = value.daily || {}, checked = daily.checkedIn === true;
    syncCheckInButton();
    $('coin-check-in').textContent = checked ? '今日已签到 ✓' : '前往议事厅签到';
    $('coin-checkin-help').textContent = checked ? '明天再来。北京时间 00:00 更新。' : '每日一次，北京时间 00:00 更新。';
  }
  $('wallet-coin-source-toggle').addEventListener('click', () => {
    const button = $('wallet-coin-source-toggle'), open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded',String(open)); $('wallet-coin-sources').dataset.open = String(open);
  });
  $('wallet-coin-source').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    $('wallet-coin-source-toggle').setAttribute('aria-expanded','false'); $('wallet-coin-sources').dataset.open = 'false';
    event.preventDefault();
  });
  for (const type of ['pointerenter','focusin']) $('wallet-coin-source').addEventListener(type, () => {
    if ($('wallet-coin-sources').dataset.open === 'false') delete $('wallet-coin-sources').dataset.open;
  });
  function syncLedgerControls() {
    $('coin-ledger-panel').setAttribute('aria-busy', String(ledgerLoading));
    $('coin-ledger-prev').disabled = ledgerLoading || ledgerPage <= 1;
    $('coin-ledger-next').disabled = ledgerLoading || ledgerPage >= ledgerPageCount;
    document.querySelectorAll('[data-ledger-filter]').forEach(button => {
      const active = button.dataset.ledgerFilter === ledgerFilter;
      button.classList.toggle('is-active',active); button.setAttribute('aria-pressed',String(active));
    });
  }
  function renderLedger(value) {
    ledgerPage = value.page; ledgerPageCount = value.pageCount;
    const entries = value.ledger || [];
    const empty = ledgerFilter === 'income' ? '还没有收益记录。' : ledgerFilter === 'expense' ? '还没有消耗记录。' : '还没有收支记录。去议事厅签到，领第一枚刷新币。';
    $('coin-ledger').innerHTML = entries.length ? entries.map(entry => {
      const delta = entry.delta ?? entry.amount;
      return `<li><div><strong>${esc(titles[entry.kind] || (delta < 0 ? '动物刷新' : '刷新币入账'))}</strong><p>${esc(entry.reason || '')}${entry.reason ? '<br>' : ''}<time datetime="${esc(entry.createdAt)}">${esc(date(entry.createdAt))} · 北京时间</time></p></div><span class="coin-delta${delta < 0 ? ' is-negative' : ''}">${coinMark()}<span>${delta > 0 ? '+' : ''}${esc(delta)}</span></span></li>`;
    }).join('') : `<li class="account-muted">${empty}</li>`;
    $('coin-ledger-page').textContent = `第 ${ledgerPage} / ${ledgerPageCount} 页`;
    const label = ledgerFilter === 'income' ? '收益' : ledgerFilter === 'expense' ? '消耗' : '收支';
    $('coin-ledger-status').textContent = `共 ${value.total} 条${label}记录 · 每页 ${value.pageSize} 条`;
  }
  async function loadLedger() {
    const version = ++ledgerReadVersion, filter = ledgerFilter, page = ledgerPage;
    const current = () => version === ledgerReadVersion;
    ledgerLoading = true; syncLedgerControls();
    $('coin-ledger-status').textContent = '正在读取记录…';
    try {
      const data = await api(`/ledger?page=${page}&filter=${filter}`);
      if (current()) renderLedger(data);
    } catch (error) { if (current()) { $('coin-ledger-status').textContent = '读取失败，请点击更新记录重试。'; throw error; } }
    finally { if (current()) { ledgerLoading = false; syncLedgerControls(); } }
  }
  const refreshLedger = () => { void loadLedger().catch(error => message(error.message,true)); };
  $('coin-ledger-filter').addEventListener('click', event => {
    const button = event.target.closest?.('[data-ledger-filter]'), filter = button?.dataset.ledgerFilter;
    if (!['all','income','expense'].includes(filter) || filter === ledgerFilter) return;
    ledgerFilter = filter; ledgerPage = 1; refreshLedger();
  });
  $('coin-ledger-prev').addEventListener('click', () => {
    if (ledgerLoading || ledgerPage <= 1) return;
    ledgerPage--; refreshLedger();
  });
  $('coin-ledger-next').addEventListener('click', () => {
    if (ledgerLoading || ledgerPage >= ledgerPageCount) return;
    ledgerPage++; refreshLedger();
  });
  async function loadWallet({ includeLedger = true } = {}) {
    const version = ++walletReadVersion;
    const current = () => version === walletReadVersion;
    try { const data = await api(''); if (current()) { renderWallet(data.wallet); if (includeLedger) refreshLedger(); } }
    catch (error) { if (current()) throw error; }
  }
  $('coin-check-in').addEventListener('click', () => {
    if (wallet?.daily?.eligible !== true || wallet.daily.checkedIn === true) return;
    location.assign('/discussions');
  });
  $('coin-reload').addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true;
    try { await loadWallet({includeLedger:false}); await loadLedger(); message('记录已更新。'); }
    catch (error) { message(error.message, true); }
    finally { button.disabled = false; }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(protectionTimer); protectionTimer = null; }
    else if (account) loadWallet().catch(() => {});
  });
  async function start() {
    try {
      account = await window.ZooAccountReady;
      if (!account) throw new Error('请先登录后查看刷新币。');
      const developer = account.inviteTier === 'developer' || account.identities?.some(identity => (identity.id || identity.tier || identity) === 'developer');
      if (developer) {
        if (globalThis.location?.hash === '#coin-distribution') {
          location.replace('/p/' + encodeURIComponent(account.name) + '#coin-distribution'); return;
        }
      }
      await loadWallet();
    } catch (error) { message(error.message, true); $('coin-check-in').textContent = '暂不可用'; }
    finally { $('coin-main').setAttribute('aria-busy','false'); }
  }
  void start();
})();
