// Fixed identities load only when a real card/loadout view requests them.
// Live keywords and current stats continue to come from observed events.
(() => {
  'use strict';
  let catalog, pending, failure = '';
  const listeners = new Set(), failureListeners = new Set();
  function install(data) {
    if (!data || data.schemaVersion !== 1 || !/^\d+$/.test(data.build || '') || !/^[a-f0-9]{64}$/.test(data.sourceSha256 || '')
      || !Array.isArray(data.dragonMinions) || data.dragonMinions.some(id => typeof id !== 'string' || !id)
      || new Set(data.dragonMinions).size !== data.dragonMinions.length
      || !data.faces || typeof data.faces !== 'object' || Array.isArray(data.faces) || !Object.keys(data.faces).length
      || Object.values(data.faces).some(face => !face || ['name', 'type', 'text', 'imageId'].some(key => typeof face[key] !== 'string')
        || face.dbfId !== undefined && (!Number.isSafeInteger(face.dbfId) || face.dbfId <= 0)
        || face.premiumImageId !== undefined && typeof face.premiumImageId !== 'string')) throw new Error('卡牌资料格式不完整');
    const faces = Object.fromEntries(Object.entries(data.faces).map(([id, face]) => [id, Object.freeze({ ...face })]));
    catalog = { build: data.build, dragonMinions: new Set(data.dragonMinions), faces,
      dbfFaces: new Map(Object.entries(faces).filter(([, face]) => Number.isSafeInteger(face.dbfId)).map(([cardId, face]) => [face.dbfId, Object.freeze({ cardId, ...face })])) };
    failure = '';
    for (const listener of listeners) Promise.resolve().then(listener);
    listeners.clear();
    failureListeners.clear();
    return api;
  }
  function load() {
    if (catalog) return Promise.resolve(api);
    if (pending) return pending;
    failure = '';
    pending = (async () => {
      const response = await fetch('/data/battlegrounds-card-visuals.json', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('卡牌资料暂时无法读取');
      return install(await response.json());
    })().catch(error => {
      failure = '卡牌资料暂时无法读取';
      for (const listener of failureListeners) Promise.resolve().then(listener);
      throw error;
    }).finally(() => { pending = null; });
    return pending;
  }
  const api = Object.freeze({
    install, load,
    ensure() { if (!failure) void load().catch(() => {}); },
    onReady(listener, onError) {
      if (catalog) Promise.resolve().then(listener);
      else { listeners.add(listener); if (onError) failureListeners.add(onError); }
      return () => { listeners.delete(listener); failureListeners.delete(onError); };
    },
    get loaded() { return Boolean(catalog); }, get error() { return failure; }, get build() { return catalog?.build ?? null; },
    hasLegendaryFrame: cardId => catalog?.dragonMinions.has(cardId) ?? false,
    cardFace: cardId => catalog && Object.hasOwn(catalog.faces, cardId) ? catalog.faces[cardId] : null,
    cardByDbfId: dbfId => catalog?.dbfFaces.get(dbfId) ?? null,
  });
  globalThis.ZooCardVisuals = api;
  globalThis.document?.addEventListener?.('click', event => {
    const retry = event.target?.closest?.('[data-card-visuals-retry]');
    if (!retry) return;
    retry.disabled = true;
    void load().catch(() => { retry.disabled = false; });
  });
})();
