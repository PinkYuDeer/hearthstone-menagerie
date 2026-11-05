// Load teaching guidance only after an authorized demo/tutorial entry.
(() => {
  'use strict';
  let pending;
  globalThis.ZooDemoGuideLoader = Object.freeze({
    load() {
      if (globalThis.ZooDemoGuide) return Promise.resolve();
      if (pending) return pending;
      pending = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const finish = error => {
          clearTimeout(timer);
          script.onload = script.onerror = null;
          if (error) { script.remove(); reject(error); } else resolve();
        };
        const timer = setTimeout(() => finish(new Error('教程资料读取超时，请重新进入教程。')), 10000);
        script.src = '/js/demo-guide.js'; script.async = true;
        script.onload = () => finish(globalThis.ZooDemoGuide ? null : new Error('教程资料不完整，请重新进入教程。'));
        script.onerror = () => finish(new Error('教程资料暂时无法读取，请重新进入教程。'));
        document.head.append(script);
      }).finally(() => { pending = null; });
      return pending;
    },
  });
})();
