(() => {
  'use strict';
  const own = (value, key) => Object.hasOwn(value ?? {}, key);
  const cardId = value => typeof value === 'string' && value.trim() ? value.trim() : null;
  const positive = value => Number.isSafeInteger(value) && value > 0;

  function render(player, { document = globalThis.document, showUnknown = false } = {}) {
    const node = (tag, className, value) => {
      const element = document.createElement(tag); element.className = className;
      if (value !== undefined) element.textContent = value;
      return element;
    };
    const panel = node('dl', 'player-loadout');
    const add = (kind, label, dbId, rawCardId, empty) => {
      const id = cardId(rawCardId);
      // An explicit zero clears the whole skill, including any stale fallback.
      const cleared = dbId === 0;
      const face = cleared ? null : id ? globalThis.ZooCardVisuals?.cardFace?.(id)
        : positive(dbId) ? globalThis.ZooCardVisuals?.cardByDbfId?.(dbId) : null;
      const value = cleared ? empty : id || positive(dbId)
        ? face?.name || `待识别卡牌 ${id || dbId}` : '尚未识别';
      const row = node('div', `player-loadout-item loadout-${kind}`);
      const content = node('dd', '');
      if (face?.text) {
        const disclosure = node('details', 'loadout-description');
        disclosure.setAttribute('data-disclosure-key', JSON.stringify(['loadout', player?.id ?? player?.playerId
          ?? player?.gamePlayerId ?? '', kind, id, dbId]));
        const summary = node('summary', '', value);
        summary.setAttribute('title', face.text);
        summary.setAttribute('aria-label', `${label}：${value}，展开说明`);
        disclosure.append(summary, node('p', 'loadout-description-text', face.text));
        content.append(disclosure);
      } else content.textContent = value;
      row.append(node('dt', '', label), content); panel.append(row);
    };
    if (showUnknown || own(player, 'heroCardId')) add('hero', '英雄', null, player?.heroCardId, '');
    if (showUnknown || own(player, 'heroPowerDbId') || own(player, 'heroPowerCardId'))
      add('power', '英雄技能', player?.heroPowerDbId, player?.heroPowerCardId, '无');
    if (showUnknown || own(player, 'lesserTrinketDbId')) add('lesser', '小饰品', player?.lesserTrinketDbId, null, '未选择');
    if (showUnknown || own(player, 'greaterTrinketDbId')) add('greater', '大饰品', player?.greaterTrinketDbId, null, '未选择');
    return panel;
  }

  globalThis.ZooPlayerLoadout = Object.freeze({ render });
})();
