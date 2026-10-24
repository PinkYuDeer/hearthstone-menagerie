(() => {
  'use strict';
  if (globalThis.parent === globalThis) return;
  const origin = location.origin;
  let used = false, cap, closed = false;
  function cleanup() {
    closed = true;
    try { cap?.widget?.remove(); } catch {}
  }
  globalThis.addEventListener('pagehide', cleanup, { once: true });
  function loadWidget() {
    globalThis.CAP_CUSTOM_WASM_URL = '/oracle-assets/cap_wasm_bg.wasm';
    globalThis.CAP_CUSTOM_HASHWX_URL = '/oracle-assets/hashwx.wasm';
    globalThis.CAP_PAKO_URL = '/oracle-assets/pako_inflate.min.js';
    return new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = '/oracle-assets/widget.js'; script.async = true;
      const timer = setTimeout(() => reject(new Error('load_timeout')), 15000);
      script.onload = () => { clearTimeout(timer); typeof globalThis.Cap === 'function' ? resolve() : reject(new Error('load_failed')); };
      script.onerror = () => { clearTimeout(timer); reject(new Error('load_failed')); };
      document.head.append(script);
    });
  }
  globalThis.addEventListener('message', async event => {
    const data = event.data;
    if (used || closed || event.source !== globalThis.parent || event.origin !== origin || data?.type !== 'zoo:oracle-cap:solve' || typeof data.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(data.nonce)) return;
    used = true;
    let capError;
    const reply = result => { if (!closed) globalThis.parent.postMessage({ type: 'zoo:oracle-cap:result', nonce: data.nonce, ...result }, origin); };
    try {
      await loadWidget(); if (closed) return;
      cap = new globalThis.Cap({ apiEndpoint: '/api/oracle-gate/cap/', workers: 2, 'data-cap-worker-count': 2 });
      cap.addEventListener('error', error => { if (error.detail?.isCap) capError = error.detail.code; });
      const result = await cap.solve(); if (closed) return;
      if (typeof result?.token !== 'string' || !result.token || result.token.length > 8192 || /[\r\n]/.test(result.token)) throw new Error(capError || 'solve_failed');
      reply({ ok: true, token: result.token });
    } catch (error) {
      const code = error.message === 'instr_blocked' ? 'ORACLE_BROWSER_BLOCKED' : 'ORACLE_UNAVAILABLE';
      reply({ ok: false, code, message: code === 'ORACLE_BROWSER_BLOCKED' ? '神明考验未能确认当前浏览器，请使用常规浏览器后重试。' : '神谕之门暂时无法完成验证，请稍后重试。' });
    } finally { cleanup(); }
  });
})();
