(() => {
  'use strict';
  const panel = document.getElementById('discussion-coins');
  if (!panel) return;
  const button = panel.querySelector('[data-coin-check-in]'), status = panel.querySelector('[data-coin-message]');
  const hint = panel.querySelector('[data-coin-records-hint]');
  function buttonLabel(text, showCoin = true) {
    button.textContent = text;
    const coin = showCoin && window.ZooRefreshCoin?.markup?.({size:'xs'});
    if (coin) button.insertAdjacentHTML('beforeend', coin);
  }
  let wallet, busy = false, enabled = false, ready = false, resetTimer, walletReadVersion = 0;
  let noticeTimer, noticeHideTimer, walletDay = '';

  // Discussion rendering replaces the summary strip; keep the same check-in control and listeners.
  function mount() {
    const summary = document.querySelector('.discussion-stats');
    if (summary && panel.parentElement !== summary) summary.append(panel);
    panel.hidden = !ready || !summary;
  }
  const app = document.getElementById('discussion-app');
  if (app && typeof MutationObserver === 'function') new MutationObserver(mount).observe(app, {childList:true,subtree:true});
  mount();

  function notice(text, error = false) {
    clearTimeout(noticeTimer); clearTimeout(noticeHideTimer);
    status.textContent = text; status.dataset.error = String(error); status.dataset.state = 'visible'; status.hidden = false;
    noticeTimer = setTimeout(() => {
      status.dataset.state = 'leaving';
      noticeHideTimer = setTimeout(() => { status.hidden = true; }, 250);
    }, 6500);
  }
  function scheduleReset(daily) {
    clearTimeout(resetTimer);
    const delay = Date.parse(daily.nextResetAt) - Date.now();
    if (delay > 0 && delay < 86400001) resetTimer = setTimeout(() => {
      if (!document.hidden) void reload();
    }, delay + 100);
  }
  function scheduleRetry() {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { if (!document.hidden) void reload(); }, 60000);
  }
  function showWallet(value) {
    wallet = value;
    const daily = value.daily || {}, day = daily.day || daily.nextResetAt || '';
    if (walletDay && day !== walletDay) {
      clearTimeout(noticeTimer); clearTimeout(noticeHideTimer); status.hidden = true;
    }
    walletDay = day;
    const checked = daily.checkedIn === true, eligible = daily.eligible !== false;
    panel.dataset.checked = String(checked);
    button.hidden = !eligible;
    buttonLabel(checked ? '今日已签到' : busy ? '领取中…' : '签到 ＋1', !checked);
    button.disabled = busy || !eligible;
    button.setAttribute('aria-label', checked ? '今日已签到，查看刷新币收支记录' : '签到，领取 1 枚刷新币');
    if (checked) button.setAttribute('aria-describedby', 'discussion-coin-records-hint');
    else button.removeAttribute('aria-describedby');
    hint.hidden = !checked;
    scheduleReset(daily);
  }
  async function api(checkIn = false) {
    const response = await fetch('/api/account/refresh-coins' + (checkIn ? '/check-in' : ''), {credentials:'same-origin', ...(checkIn ? {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'} : {})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '签到暂不可用，请重试');
    return data;
  }
  async function reload() {
    if (!enabled || busy) return false;
    const version = ++walletReadVersion;
    try {
      const data = await api();
      if (version !== walletReadVersion || busy) return false;
      showWallet(data.wallet);
      ready = true; mount();
      return true;
    } catch {
      if (version === walletReadVersion) scheduleRetry();
      return false;
    }
  }
  button.addEventListener('click', async () => {
    if (!ready || busy || wallet?.daily?.eligible === false) return;
    if (wallet?.daily?.checkedIn) {
      location.assign('/refresh-coins#coin-ledger-title');
      return;
    }
    busy = true; walletReadVersion++; button.disabled = true; buttonLabel('领取中…');
    try {
      const data = await api(true);
      showWallet(data.wallet);
      if (data.replayed) notice('今天已签到，明天再来。');
      else {
        const wish = window.ZooRefreshCoin?.blessing?.() || '愿每次重来，都带来新的可能。';
        notice(`＋1 枚已入账。${wish}`);
      }
    } catch (error) { notice(error.message, true); }
    finally { busy = false; if (wallet) showWallet(wallet); else { button.disabled = false; buttonLabel('签到 ＋1'); } }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && enabled) void reload(); });
  window.ZooAccountReady?.then(account => {
    if (!account?.refreshCoinsEnabled) return;
    enabled = true; void reload();
  });
})();
