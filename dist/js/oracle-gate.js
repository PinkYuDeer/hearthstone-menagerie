(() => {
  'use strict';
  if (globalThis.ZooOracleGate) return;
  const rawDefault = globalThis.fetch.zooOracleRawFetch || globalThis.fetch.bind(globalThis);
  const assets = Object.freeze({ apiEndpoint: '/api/oracle-gate/cap/', widgetUrl: '/oracle-assets/widget.js', wasmUrl: '/oracle-assets/cap_wasm_bg.wasm', hashwxUrl: '/oracle-assets/hashwx.wasm' });
  let queue = Promise.resolve(), dialogSequence = 0;

  class OracleGateError extends Error {
    constructor(message, code = 'ORACLE_UNAVAILABLE', status = 503) {
      super(message); this.name = 'OracleGateError'; this.code = code; this.status = status;
    }
  }
  const abortError = () => new DOMException('已取消神明考验，可再次提交原操作。', 'AbortError');
  const checkAbort = signal => { if (signal?.aborted) throw signal.reason || abortError(); };
  const plain = (value, fallback, length = 240) => typeof value === 'string' && value.trim() ? value.slice(0, length) : fallback;
  function waitFor(promise, signal) {
    checkAbort(signal);
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason || abortError()); };
      signal.addEventListener('abort', aborted, { once: true });
      Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
    });
  }
  function protectedRequest(input, init) {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/oracle-gate/')) return null;
    return new Request(input instanceof Request ? input : url.href, init);
  }
  function responseError(data, response) {
    if (data?.code === 'ORACLE_COOLDOWN') {
      const seconds = Math.ceil(Number(data.retryAfter || response.headers.get('Retry-After')));
      const error = new OracleGateError(plain(data.error, Number.isFinite(seconds) && seconds > 0 ? `神谕之门正在休息，请 ${seconds} 秒后再试。` : '神谕之门正在休息，请稍后重试。'), data.code, response.status);
      if (Number.isFinite(seconds) && seconds > 0) error.retryAfter = seconds;
      return error;
    }
    return new OracleGateError(plain(data?.error, '神谕之门暂时无法回应，请稍后重试。'), plain(data?.code, 'ORACLE_UNAVAILABLE', 80), response.status);
  }
  function challengeFrom(data) {
    const oracle = data.oracle;
    const expiry = typeof oracle?.expiresAt === 'number' ? oracle.expiresAt : Date.parse(oracle?.expiresAt);
    if (!oracle || ![1, 2].includes(oracle.level) || typeof oracle.challengeId !== 'string' || !oracle.challengeId || oracle.challengeId.length > 1024 || typeof oracle.action !== 'string' || !oracle.action || !Number.isFinite(expiry)) throw new OracleGateError('神谕之门未能准备好，请重新提交原操作。');
    if (Object.keys(assets).some(key => oracle.cap?.[key] !== assets[key])) throw new OracleGateError('神谕之门的验证资源不可用，请稍后重试。');
    if (oracle.level === 2) {
      const interaction = oracle.interaction, choices = interaction?.choices;
      if (interaction?.kind !== 'animal-choice' || typeof interaction.prompt !== 'string' || !interaction.prompt.trim() || interaction.prompt.length > 240 || !Array.isArray(choices) || choices.length !== 3 || new Set(choices.map(choice => choice?.id)).size !== 3 || new Set(choices.map(choice => choice?.label)).size !== 3 || choices.some(choice => typeof choice?.id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(choice.id) || typeof choice.label !== 'string' || !choice.label.trim() || choice.label.length > 24 || typeof choice.emoji !== 'string' || !choice.emoji.trim() || choice.emoji.length > 8)) throw new OracleGateError('神明考验暂时无法开启，请稍后重试。');
    }
    if (expiry <= Date.now()) throw new OracleGateError('通行印章已过期，请重新提交原操作。', 'ORACLE_EXPIRED', 428);
    return { ...oracle, deadline: expiry };
  }
  function solveInRunner(signal) {
    checkAbort(signal);
    return new Promise((resolve, reject) => {
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
      const frame = document.createElement('iframe');
      frame.src = '/oracle-assets/runner.html'; frame.hidden = true; frame.tabIndex = -1;
      frame.title = '神谕之门验证'; frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin'); frame.referrerPolicy = 'no-referrer';
      let settled = false;
      const finish = (error, token) => {
        if (settled) return; settled = true;
        clearTimeout(timer); signal.removeEventListener('abort', aborted); globalThis.removeEventListener('message', message);
        frame.onload = frame.onerror = null; frame.remove();
        if (error) reject(error); else resolve(token);
      };
      const aborted = () => finish(signal.reason || abortError());
      const message = event => {
        const data = event.data;
        if (event.origin !== location.origin || event.source !== frame.contentWindow || data?.type !== 'zoo:oracle-cap:result' || data.nonce !== nonce) return;
        if (data.ok !== true || typeof data.token !== 'string' || !data.token || data.token.length > 8192 || /[\r\n]/.test(data.token)) { finish(new OracleGateError(plain(data.message, '通行印章未能完成，请重试神明考验。'), plain(data.code, 'ORACLE_UNAVAILABLE', 80))); return; }
        finish(null, data.token);
      };
      const timer = setTimeout(() => finish(new OracleGateError('神谕之门响应超时，请稍后重试。')), 90000);
      globalThis.addEventListener('message', message); signal.addEventListener('abort', aborted, { once: true });
      frame.onload = () => { if (!settled) frame.contentWindow.postMessage({ type: 'zoo:oracle-cap:solve', nonce }, location.origin); };
      frame.onerror = () => finish(new OracleGateError('神谕之门暂时无法连接，请检查网络后重试。'));
      document.body.append(frame);
      if (signal.aborted) aborted();
    });
  }
  async function prove(oracle, choiceId, rawFetch, signal) {
    try {
      const capToken = await solveInRunner(signal); checkAbort(signal);
      const body = { challengeId: oracle.challengeId, capToken };
      if (choiceId) body.choiceId = choiceId;
      const response = await rawFetch('/api/oracle-gate/verify', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
      const data = await response.json().catch(() => ({})); checkAbort(signal);
      if (!response.ok) throw responseError(data, response);
      if (typeof data.token !== 'string' || !data.token || data.token.length > 8192 || /[\r\n]/.test(data.token)) throw new OracleGateError('通行印章未能完成，请重新提交原操作。');
      return data.token;
    } catch (error) {
      if (signal.aborted) throw signal.reason || abortError();
      if (error instanceof OracleGateError) throw error;
      throw new OracleGateError('神谕之门连接暂时中断，请检查网络后重试。');
    }
  }
  function animalDialog(oracle, rawFetch, signal) {
    return new Promise((resolve, reject) => {
      const previousFocus = document.activeElement, id = 'oracle-gate-' + (++dialogSequence);
      const element = (tag, className, text) => { const node = document.createElement(tag); node.className = className; if (text) node.textContent = text; return node; };
      const overlay = element('div', 'oracle-gate-overlay'), dialog = element('section', 'oracle-gate-dialog');
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-labelledby', id + '-title'); dialog.setAttribute('aria-describedby', id + '-prompt'); dialog.tabIndex = -1;
      const eyebrow = element('p', 'oracle-gate-eyebrow', '动物园 · 神明考验');
      const stamp = element('div', 'oracle-gate-stamp', 'Z.'); stamp.setAttribute('aria-hidden', 'true');
      const title = element('h2', 'oracle-gate-title', '神谕之门'); title.id = id + '-title';
      const prompt = element('p', 'oracle-gate-prompt', oracle.interaction.prompt); prompt.id = id + '-prompt';
      const status = element('p', 'oracle-gate-status', '看清题目再选择；选错后需要重新提交原操作。'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      const actions = element('div', 'oracle-gate-actions'), choiceGroup = element('div', 'oracle-gate-choices'), cancel = element('button', 'oracle-gate-cancel', '暂时离开');
      choiceGroup.setAttribute('role', 'group'); choiceGroup.setAttribute('aria-labelledby', prompt.id);
      const choices = oracle.interaction.choices.map(choice => {
        const button = element('button', 'oracle-gate-choice'); button.type = 'button'; button.setAttribute('aria-label', choice.label);
        const emoji = element('span', 'oracle-gate-animal', choice.emoji); emoji.setAttribute('aria-hidden', 'true');
        button.append(emoji, element('span', 'oracle-gate-animal-label', choice.label)); choiceGroup.append(button);
        return button;
      });
      cancel.type = 'button';
      actions.append(choiceGroup, cancel); dialog.append(eyebrow, stamp, title, prompt, status, actions); overlay.append(dialog);
      const background = [...document.body.children].map(node => [node, node.inert]);
      const overflow = document.body.style.overflow;
      document.body.append(overlay); document.body.style.overflow = 'hidden';
      background.forEach(([node]) => { node.inert = true; });
      let finished = false, attempted = false, terminalError;
      const close = (error, token) => {
        if (finished) return; finished = true;
        signal.removeEventListener('abort', aborted); document.removeEventListener('keydown', keydown, true); document.removeEventListener('focusin', focusin, true);
        overlay.remove(); document.body.style.overflow = overflow;
        background.forEach(([node, inert]) => { node.inert = inert; });
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        if (error) reject(error); else resolve(token);
      };
      const aborted = () => close(signal.reason || abortError());
      const cancelWork = () => close(terminalError || abortError());
      const keydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelWork(); }
        if (event.key !== 'Tab') return;
        const controls = [...choices, cancel].filter(node => !node.disabled), first = controls[0], last = controls.at(-1);
        if (!dialog.contains(document.activeElement) || event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      };
      const focusin = event => { if (!dialog.contains(event.target)) (attempted ? cancel : choices[0]).focus({ preventScroll: true }); };
      cancel.addEventListener('click', cancelWork);
      choices.forEach((button, index) => button.addEventListener('click', async () => {
        if (attempted || finished) return;
        attempted = true; choices.forEach(choice => { choice.disabled = true; }); button.dataset.selected = 'true';
        dialog.setAttribute('aria-busy', 'true'); overlay.dataset.state = 'working';
        status.textContent = '正在核对你的选择，请稍候…'; cancel.focus({ preventScroll: true });
        try { const token = await prove(oracle, oracle.interaction.choices[index].id, rawFetch, signal); close(null, token); }
        catch (error) {
          if (finished) return;
          if (signal.aborted || error.name === 'AbortError') { close(error); return; }
          terminalError = error; dialog.setAttribute('aria-busy', 'false'); overlay.dataset.state = 'error';
          status.textContent = plain(error.message, '神明考验暂时中断。') + '\n本题机会已用完，请返回后重新提交原操作。';
          cancel.textContent = '返回原操作'; cancel.focus({ preventScroll: true });
        }
      }));
      signal.addEventListener('abort', aborted, { once: true }); document.addEventListener('keydown', keydown, true); document.addEventListener('focusin', focusin, true);
      choices[0].focus({ preventScroll: true });
      if (signal.aborted) aborted();
    });
  }
  async function acquire(oracle, rawFetch, requestSignal) {
    const controller = new AbortController(), signal = controller.signal;
    const aborted = () => controller.abort(requestSignal.reason || abortError());
    requestSignal?.addEventListener('abort', aborted, { once: true });
    if (requestSignal?.aborted) aborted();
    const timer = setTimeout(() => controller.abort(new OracleGateError('通行印章已过期，请重新提交原操作。', 'ORACLE_EXPIRED', 428)), Math.min(oracle.deadline - Date.now(), 120000));
    try {
      checkAbort(signal);
      return oracle.level === 2 ? await animalDialog(oracle, rawFetch, signal) : await prove(oracle, null, rawFetch, signal);
    } finally { clearTimeout(timer); requestSignal?.removeEventListener('abort', aborted); controller.abort(abortError()); }
  }
  async function handleResponse(response, originalRequest, rawFetch = rawDefault) {
    const request = protectedRequest(originalRequest);
    if (!request || request.headers.has('X-Oracle-Pass') || ![428, 429, 503].includes(response.status)) return response;
    const data = await response.clone().json().catch(() => null);
    if (response.status !== 428 || data?.code !== 'ORACLE_REQUIRED') {
      if (['ORACLE_COOLDOWN', 'ORACLE_UNAVAILABLE'].includes(data?.code)) throw responseError(data, response);
      return response;
    }
    checkAbort(request.signal);
    const oracle = challengeFrom(data);
    const task = queue.then(() => { checkAbort(request.signal); if (oracle.deadline <= Date.now()) throw new OracleGateError('通行印章已过期，请重新提交原操作。', 'ORACLE_EXPIRED', 428); return acquire(oracle, rawFetch, request.signal); });
    queue = task.catch(() => {});
    const token = await waitFor(task, request.signal); checkAbort(request.signal);
    const headers = new Headers(request.headers); headers.set('X-Oracle-Pass', token);
    // The pass belongs only to this snapshot, and the raw fetch prevents recursion.
    return rawFetch(new Request(request, { headers }));
  }
  function createFetch(rawFetch = rawDefault) {
    const send = rawFetch.zooOracleRawFetch || rawFetch;
    return async (input, init) => {
      const request = protectedRequest(input, init);
      if (!request) return send(input, init);
      const original = request.clone(), response = await send(request);
      return handleResponse(response, original, send);
    };
  }
  globalThis.ZooOracleGate = Object.freeze({ handleResponse, createFetch, fetch: createFetch(rawDefault) });
})();
