const PAIRING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function companionActivationUri(pairingId) {
  if (typeof pairingId !== 'string' || !PAIRING_ID.test(pairingId)) throw new Error('设备批准信息不完整，请切回伴侣检查连接。');
  return `zoo-companion://authorization/?state=${pairingId.toLowerCase()}`;
}

/** The callback only wakes the app. Account credentials never enter this page. */
export function startPairingHandoff({ pairingId, openApp, closePage, isClosed, say,
  fetchImpl = fetch, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const activationUri = companionActivationUri(pairingId);
  const statusUrl = `/api/ingest/v2/pairings/${pairingId.toLowerCase()}/status`;
  const controller = new AbortController();
  let finished = false, pollTimer, closeHintTimer;
  const stop = () => {
    finished = true;
    clearTimer(deadline); clearTimer(pollTimer); clearTimer(closeHintTimer);
    controller.abort();
  };
  const finish = connected => {
    if (finished) return;
    stop();
    say(connected ? '伴侣已连接，正在关闭此页面…' : '设备已批准，正在关闭此页面…');
    try { closePage(); } catch { /* Some browser tabs require a manual close. */ }
    closeHintTimer = setTimer(() => {
      if (!isClosed()) say('设备已批准。浏览器未允许自动关闭，你可以关闭此页面；若伴侣尚未打开，请点击“打开伴侣”。');
    }, 150);
  };
  const deadline = setTimer(() => finish(false), 3000);
  async function poll() {
    try {
      const response = await fetchImpl(statusUrl, { credentials: 'same-origin', cache: 'no-store',
        signal: controller.signal, redirect: 'error' });
      const status = response.ok ? await response.json() : null;
      if (!finished && status?.pairingId === pairingId.toLowerCase() && status.connected === true) { finish(true); return; }
    } catch { /* The three-second deadline still applies during an outage. */ }
    if (!finished) pollTimer = setTimer(() => { void poll(); }, 250);
  }
  say('已批准，正在打开伴侣；连接成功或 3 秒后将自动关闭此页面…');
  try { openApp(activationUri); } catch { /* Keep the manual app link available. */ }
  void poll();
  return stop;
}
