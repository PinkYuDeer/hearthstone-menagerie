(() => {
  'use strict';
  const origin = location.origin;
  const slots = ['seat','leaderboard-long','leaderboard-short','champion'];
  const imageUrl = /^\/api\/discussions\/images\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
  const dataLimit = Math.ceil(2 * 1024 * 1024 / 3) * 4 + 23;
  const dataImage = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/;
  let dialog, frame, selection = null, trigger = null;
  const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  function imagesOf(images) {
    const result = new Map();
    for (const image of Array.isArray(images) ? images.slice(0,4) : []) {
      if (!image || !slots.includes(image.slot)) continue;
      const url = image.dataUrl || image.url;
      if (typeof url !== 'string' || !(imageUrl.test(url) || url.length <= dataLimit && dataImage.test(url))) continue;
      result.set(image.slot,{slot:image.slot,url});
    }
    return [...result.values()];
  }
  function send(target, images = [], example = false) {
    target?.postMessage({type:'zoo:workshop-preview',images,example,theme:theme()},origin);
  }
  function clear() {
    selection = null;
    frame?.setAttribute('src','about:blank');
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
    trigger = null;
  }
  function createDialog() {
    dialog = document.createElement('dialog');
    dialog.className = 'discussion-dialog workshop-browser-dialog';
    dialog.setAttribute('aria-labelledby','workshop-browser-title');
    dialog.innerHTML = '<header class="dialog-heading"><div><h2 id="workshop-browser-title">皮肤实景预览</h2><p>图片应用于实际对局布局；未上传的位置保留原样。姓名、积分与按钮为演示内容。</p></div><button class="dialog-close" type="button" aria-label="关闭皮肤预览">×</button></header><iframe class="workshop-browser-frame" title="皮肤在真实页面中的效果" sandbox="allow-scripts allow-same-origin"></iframe>';
    frame = dialog.querySelector('iframe');
    frame.addEventListener('load',() => { if (selection) send(frame.contentWindow,selection); });
    dialog.querySelector('button').addEventListener('click',() => dialog.close());
    dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close',clear);
    document.body.append(dialog);
  }
  function open(images, {title = '皮肤实景预览'} = {}) {
    if (!dialog) createDialog();
    selection = imagesOf(images);
    trigger = document.activeElement;
    dialog.querySelector('h2').textContent = String(title || '皮肤实景预览').slice(0,100);
    frame.setAttribute('src','/workshop-preview.html');
    if (!dialog.open) dialog.showModal();
  }
  function close() { if (dialog?.open) dialog.close(); }
  function examples(root) {
    for (const child of root.querySelectorAll?.('iframe[data-workshop-example]') || []) {
      child.addEventListener('load',() => { if (child.isConnected) send(child.contentWindow,[],true); });
    }
  }
  globalThis.addEventListener('message',event => {
    if (event.origin !== origin || event.data?.type !== 'zoo:workshop-preview-ready') return;
    if (dialog?.open && selection && event.source === frame?.contentWindow) { send(event.source,selection); return; }
    for (const child of document.querySelectorAll('iframe[data-workshop-example]')) {
      if (event.source === child.contentWindow) { send(event.source,[],true); break; }
    }
  });
  new MutationObserver(() => {
    if (dialog?.open && selection) send(frame.contentWindow,selection);
    for (const child of document.querySelectorAll('iframe[data-workshop-example]')) send(child.contentWindow,[],true);
  }).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  globalThis.addEventListener('pagehide',close);
  globalThis.ZooWorkshopBrowser = Object.freeze({open,close,examples});
})();
