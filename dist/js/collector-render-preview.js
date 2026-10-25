// Fixed visual fixtures only. No account, room, capture-plan or event requests.
(function renderPreview() {
  'use strict';
  const $ = id => document.getElementById(id);
  if (!globalThis.ZooCardVisuals?.loaded) {
    const host = $('preview-gallery');
    host.textContent = '正在读取卡牌资料……';
    void globalThis.ZooCardVisuals.load().then(() => { host.replaceChildren(); renderPreview(); }).catch(() => {
      host.textContent = '卡牌资料暂时无法读取。';
      const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重新载入';
      retry.addEventListener('click', renderPreview); host.append(retry);
    });
    return;
  }
  const renderer = globalThis.ZooCardRenderer;
  const make = (tag, className, text) => { const node = document.createElement(tag); node.className = className; if (text != null) node.textContent = text; return node; };
  const minion = (name, keywordFlags = '0', extra = {}) => ({ name, cardId: 'BG35_814', cardType: 'MINION', attack: 3, health: 3, keywordFlags, ...extra });
  const face = (cardId, cardType, label) => ({ cardId, cardType, name: globalThis.ZooCardVisuals.cardFace(cardId)?.name || label || cardId, label });
  const groups = [
    { id: 'keywords', title: '关键词', note: '普通与金色框、独立关键词和叠加状态。强化圣盾包含完整、一次与两次承伤；滚出视野的动画会暂停。', cards: [
      minion('普通随从'), minion('金色随从', '0', { cardId: 'BG35_814_G', golden: true, attack: 6, health: 6 }),
      minion('圣盾', '1'), minion('嘲讽', '2'), minion('潜行', '4'), minion('风怒', '8'), minion('超级风怒', '40'),
      minion('复生', '80'), minion('亡语', '20'), minion('进击', '10'), minion('剧毒', '100'), minion('烈毒', '200'), minion('吸血', '400'),
      minion('强化圣盾 · 完整', '801'), minion('强化圣盾 · 承伤一次', '1801'), minion('强化圣盾 · 承伤两次', '2801'),
      minion('金色传说 · 嘲讽 / 圣盾 / 风怒', 'b', { cardId: 'BG29_815_G', golden: true, attack: 154, health: 182 }),
      minion('烈毒 / 亡语 / 进击', '230'),
      minion('金色潜行 · 边框', '4', { cardId: 'BG35_814_G', golden: true, attack: 6, health: 6 }),
      minion('金色复生 · 原生范围', '80', { cardId: 'BG35_814_G', golden: true, attack: 6, health: 6 }),
      minion('攻血层级 · 潜行 / 圣盾 / 复生', '85', { attack: 2467, health: 2374 }),
      minion('金色攻血层级 · 潜行 / 圣盾 / 复生', '85', { cardId: 'BG35_814_G', golden: true, attack: 154, health: 182 }),
      minion('时空扭曲烂肠', '8000', { cardId: 'BG34_Giant_590', attack: 7, health: 3, metadata: { tavernTier: 3 } }),
      minion('金色时空扭曲烂肠', '8000', { cardId: 'BG34_Giant_590_G', golden: true, attack: 14, health: 6, metadata: { tavernTier: 3 } }),
      minion('时空扭曲 / 圣盾 / 复生', '8081', { cardId: 'BG34_Giant_590', attack: 7, health: 3 }),
    ] },
    { id: 'tiers', title: '星级', note: '一至七星使用完整原生旗帜，贴在椭圆框右上角并略微覆盖边缘。四位攻血用于检查数字粗细与间距。', cards: Array.from({ length: 7 }, (_, i) =>
      minion(`${i + 1} 星`, '0', { metadata: { tavernTier: i + 1 }, attack: i === 6 ? 2467 : 3, health: i === 6 ? 2374 : 3 })) },
    { id: 'minions', title: '手牌随从', context: 'hand', note: '十张手牌紧凑排列，窄屏分两行保留完整牌面。普通、金色和传说随从采用完整中文卡图；下方“当前”为可变攻血。', cards: [
      minion('血色幸存飞龙'), minion('血色幸存飞龙', '0', { cardId: 'BG35_814_G', golden: true, attack: 12, health: 18 }),
      minion('布莱恩·铜须', '0', { cardId: 'BG_LOE_077', attack: 2, health: 4 }),
      minion('骨火巨龙夜之魇', '22', { cardId: 'BG29_815_G', golden: true, attack: 32, health: 16 }),
      minion('布莱恩·铜须', '0', { cardId: 'TB_BaconUps_045', golden: true, attack: 4, health: 8 }),
      minion('骨火巨龙夜之魇', '22', { cardId: 'BG29_815', attack: 16, health: 8 }),
      minion('血色幸存飞龙', '0', { attack: 12, health: 18 }),
      minion('血色幸存飞龙', '0', { cardId: 'BG35_814_G', golden: true, attack: 24, health: 36 }),
      minion('布莱恩·铜须', '0', { cardId: 'BG_LOE_077', attack: 12, health: 14 }),
      minion('骨火巨龙夜之魇', '22', { cardId: 'BG29_815', attack: 26, health: 18 }),
    ] },
    { id: 'spells', title: '手牌法术', context: 'hand', note: '酒馆法术与普通法术的完整卡面，不添加模拟星级、种族或说明条。', cards: [
      face('BG30_804', 'BATTLEGROUND_SPELL'), face('GAME_005', 'SPELL', '幸运币'),
    ] },
    { id: 'locked', title: '锁定手牌', context: 'hand', note: '原始锁链网格、纹理与滚动效果。仅日志明确确认 UNPLAYABLE_VISUALS 时显示；普通不可打出不推断锁定。离屏、暂停与减少动态效果使用静态图。', cards: [
      minion('锁定随从', '10000', { cardId: 'BG31_149', attack: 3, health: 3 }),
      { ...face('GAME_005', 'SPELL', '锁定法术'), keywordFlags: '10000' },
      minion('已解除锁定', '0', { cardId: 'BG31_149' }),
      { ...face('GAME_005', 'SPELL', '普通不可打出'), tags: { LITERALLY_UNPLAYABLE: '1' } },
    ] },
    { id: 'trinkets', title: '饰品', context: 'hand', note: '小型与大型饰品，保留原图中的费用、描述和专用外框。', cards: [
      face('BG30_MagicItem_303', 'BATTLEGROUND_TRINKET', '小型 · 自动机肖像'),
      face('BG30_MagicItem_410', 'BATTLEGROUND_TRINKET', '小型 · 鬃尖笔墨套装'),
      face('BG30_MagicItem_403', 'BATTLEGROUND_TRINKET', '大型 · 铁炉堡锻砧'),
      face('BG30_MagicItem_410t2', 'BATTLEGROUND_TRINKET', '大型 · 鬃尖笔墨套装'),
    ] },
    { id: 'gifts', title: '黑暗之赐', context: 'hand', note: '展示赠礼完整卡面，以及随从身上的单个、多重和重复赠礼。悬停或聚焦赠礼标签可查看效果。', cards: [
      face('BG36_MidGameEffect_000t', 'SPELL'), face('BG36_MidGameEffect_000t12', 'SPELL'), face('BG36_MidGameEffect_000t13', 'SPELL'),
    ], attached: [
      minion('单个黑暗之赐', '4000', { darkGifts: ['BG36_MidGameEffect_000t'] }),
      minion('多重黑暗之赐', '4000', { darkGifts: ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t12'] }),
      minion('相同赠礼叠加', '4000', { darkGifts: ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t'] }),
    ] },
    { id: 'powers', title: '技能', context: 'hand', note: '英雄技能的完整卡图，包含被动与主动技能。', cards: [
      face('BG20_HERO_100p', 'HERO_POWER'), face('BG20_HERO_101p', 'HERO_POWER'), face('BG20_HERO_103p', 'HERO_POWER'),
    ] },
  ];
  const rows = [];
  const sections = [];
  function addCards(section, cards, context = 'board') {
    const observer = renderer.createMotionObserver();
    const list = renderer.entityCards(cards, '', observer, context);
    list.setAttribute('aria-label', '渲染样例');
    cards.forEach((card, index) => {
      const item = list.children[index];
      if (context === 'hand') item.append(make('span', 'preview-caption', card.label || card.name));
      item.append(make('small', 'preview-card-id', card.cardId));
      const gifts = (card.darkGifts || []).map(id => globalThis.ZooDarkGiftCatalog?.definitions[id]?.name || id);
      rows.push({ item, section, observer, searchable: [card.name, card.label, card.cardId, ...gifts].join(' ').toLowerCase() });
    });
    section.append(list);
  }
  for (const group of groups) {
    const section = make('section', 'panel preview-section'); section.id = `preview-${group.id}`;
    const heading = make('div', 'panel-heading'); const title = make('h2', '', group.title); title.id = `${section.id}-title`;
    section.setAttribute('aria-labelledby', title.id);
    heading.append(title, make('span', 'preview-status', `${group.cards.length + (group.attached?.length || 0)} 个样例`));
    section.append(heading, make('p', 'panel-note', group.note)); addCards(section, group.cards, group.context);
    if (group.attached) { section.append(make('h3', 'preview-subtitle', '随从上的赠礼')); addCards(section, group.attached); }
    $('preview-gallery').append(section); sections.push(section);
  }
  function filter() {
    const query = $('preview-search').value.trim().toLowerCase();
    for (const row of rows) row.item.hidden = Boolean(query && !`${row.section.querySelector('h2').textContent.toLowerCase()} ${row.searchable}`.includes(query));
    for (const section of sections) section.hidden = !rows.some(row => row.section === section && !row.item.hidden);
    const count = rows.filter(row => !row.item.hidden).length;
    $('preview-count').textContent = `${count} / ${rows.length} 个样例 · ${sections.filter(section => !section.hidden).length} 个分类`;
    $('preview-empty').hidden = count !== 0;
  }
  $('preview-search').addEventListener('input', filter);
  $('preview-motion').addEventListener('click', () => {
    const button = $('preview-motion'), paused = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(paused)); button.textContent = paused ? '恢复动画' : '暂停动画'; renderer.setPaused(paused);
  });
  filter();
})();
