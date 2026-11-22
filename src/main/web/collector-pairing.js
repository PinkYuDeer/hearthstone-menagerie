// Companion pairing: the signed-in account approves the code its own companion shows.
import { companionActivationUri, startPairingHandoff } from './js/pairing-handoff.js';
const message = document.querySelector('#message'), form = document.querySelector('#pair');
const input = document.querySelector('#code'), button = form.querySelector('button');
const actions = document.querySelector('#handoff-actions'), openApp = document.querySelector('#open-app');
const say = (text, error = false) => { message.textContent = text; message.classList.toggle('error', error); };
let busy = false;
const code = new URLSearchParams(location.search).get('code');
if (code) input.value = code.toUpperCase();
const me = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null);
if (!me?.account) {
  say('请先登录，再批准伴侣。'); location.assign(`/auth?returnTo=${encodeURIComponent(location.pathname + location.search)}`);
} else {
  say(`当前账号：${me.account.name ?? me.account.id}`); button.disabled = false;
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !me?.account) return;
  busy = true; button.disabled = true; say('正在批准…');
  const response = await fetch('/api/ingest/v2/pairings/approve', { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: input.value.trim() }) }).catch(() => null);
  const body = await response?.json().catch(() => ({})) ?? {};
  if (response?.ok && body.approved === true) {
    try {
      openApp.href = companionActivationUri(body.pairingId);
      form.hidden = true; actions.hidden = false;
      const stop = startPairingHandoff({ pairingId: body.pairingId, say,
        openApp: () => openApp.click(), closePage: () => window.close(), isClosed: () => window.closed });
      window.addEventListener('pagehide', stop, { once: true });
    } catch (error) { say(error.message, true); }
    return;
  }
  const reasons = { invalid_pairing_code: '配对码格式不对，应为 12 位字母数字。', pairing_unavailable: '配对码已过期或已使用，请在伴侣上重新获取。',
    login_required: '登录已失效，请重新登录。', ingest_unavailable: '采集服务暂时不可用，请稍后重试。' };
  say(reasons[body.error] ?? '批准失败，请稍后重试。', true); busy = false; button.disabled = false;
});
