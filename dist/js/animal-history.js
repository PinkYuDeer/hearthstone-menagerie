// Full provenance is loaded only by detail/history consumers. Credits are
// available synchronously from animal-history-summary.js on the catalog.
(() => {
  'use strict';
  let cached, pending;
  function load() {
    if (cached) return Promise.resolve(cached);
    if (pending) return pending;
    pending = (async () => {
      const response = await fetch('/data/animal-history.json', {
        credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error('历史资料读取失败');
      const records = await response.json();
      if (!records || typeof records !== 'object' || Array.isArray(records) || !Object.keys(records).length
        || Object.values(records).some(record => !record || typeof record !== 'object' || !Array.isArray(record.history) || !record.author || !record.optimizer)) {
        throw new Error('历史资料格式不完整');
      }
      cached = records;
      window.ZOO_ANIMAL_HISTORY = records;
      return records;
    })().finally(() => { pending = null; });
    return pending;
  }
  window.ZooAnimalHistory = { load, get loaded() { return Boolean(cached); } };
})();
