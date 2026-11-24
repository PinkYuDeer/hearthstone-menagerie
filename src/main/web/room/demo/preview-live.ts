import type { PageCard, PageDisplay } from '../types';

import cast from './preview-cast.json';

type Live = NonNullable<PageDisplay['playing']>;
const card = (cardId: string, name: string, text = ''): PageCard => ({ cardId, name, text, imageId: cardId });
const heroes = [
  card('BG20_HERO_100', '洛卡拉'), card('BG20_HERO_101', '泽瑞拉'), card('TB_BaconShop_HERO_01', '艾德温·范克里夫'),
  card('TB_BaconShop_HERO_02', '迦拉克隆'), card('TB_BaconShop_HERO_11', '炎魔之王拉格纳罗斯'),
  card('TB_BaconShop_HERO_12', '鼠王'), card('TB_BaconShop_HERO_21', '伟大的阿卡扎曼扎拉克'), card('TB_BaconShop_HERO_22', '巫妖王'),
];
const powers = [card('BG20_HERO_100p', '战斗的荣耀', '在友方随从消灭敌人后，使其永久获得+1攻击力。'),
  card('BG20_HERO_101p', '亲见圣光', '选择酒馆中的一个随从，将其属性值变为2并置入你的手牌。'),
  card('TB_BaconShop_HP_001', '打磨利刃', '使一个随从获得+2/+2。在你购买4张牌后提升。'),
  card('TB_BaconShop_HP_011', '迦拉克隆的贪婪', '选择酒馆中的一个随从，另选一个更高等级的随从将其替换。')];
const lesser = card('BG30_MagicItem_406', '屠夫钩镰', '获取一张宰割。在每个回合开始时，再获取一张。');
const greater = card('BG30_MagicItem_310', '瑞文戴尔肖像', '获取一张提图斯·瑞文戴尔。战斗开始时：使你的提图斯·瑞文戴尔的生命值翻倍。');
const gift = card('BG36_MidGameEffect_000t', '进攻献祭', '+10攻击力。亡语：使另一个友方随从获得本随从的攻击力。');
const tribes = ['BEAST', 'MECHANICAL', 'DRAGON', 'UNDEAD', 'PIRATE', 'NAGA', 'DEMON', 'MURLOC'];
const places = [2, 1, 4, 3, 6, 5, 7, 8];

export function previewLive(display: PageDisplay, choosing: boolean): Live {
  const { participants, viewingAs } = display;
  const judge = viewingAs.role === 'judge';
  const round = choosing ? 0 : 12;
  const seen = '2026-11-24T12:08:00Z';
  const seats = participants.map((p, i): Live['seats'][number] => {
    const known = !choosing || (judge && i > 1);
    const mine = judge || viewingAs.playerId === p.id;
    return { playerId: p.id, skill: null, effectiveAnimalKey: (!choosing && cast.seats[i].copiedAnimalKey) || p.animalKey,
      partners: !choosing && i === 2 ? [participants[0].id] : [], coinCap: mine && !choosing ? {
        amount: 12 - i % 3, state: 'known', final: p.placement !== null, gameRound: round } : null,
      companionConnected: i !== 7, hero: known ? heroes[i].name : null, heroCard: known ? heroes[i] : null,
      heroPower: known ? powers[i] ?? null : null, health: known ? [28, 30, 17, 22, 9, 14, 0, 0][i] : null,
      armor: known ? [0, 2, 0, 1, 0, 0, 0, 0][i] : null, tavernTier: choosing ? null : i < 4 ? 6 : 5,
      place: choosing ? null : places[i], eliminated: choosing ? null : p.placement !== null,
      eliminationRound: p.placement !== null ? 18 - p.placement : null, board: choosing ? null : {
        gameRound: round, count: i === 7 ? null : 7, state: i === 7 ? 'unknown' : 'known' },
      trinkets: !choosing && i === 0 ? [{ ...lesser, slot: 'lesser' }, { ...greater, slot: 'greater' }] : [],
      triples: choosing ? null : 3 - i % 4, warband: choosing ? null : { gameRound: round, tribe: tribes[i], count: 5 + i % 3,
        darkGifts: i === 0 ? [{ ...gift, count: 2 }] : [] } };
  });
  const cards = choosing ? heroes.slice(0, 4) : [lesser, greater];
  const choices: Live['choices'] = !judge && viewingAs.role !== 'player' ? [] : [{ playerId: participants[0].id,
    category: choosing ? 'hero_selection' : 'trinket', status: choosing ? 'offered' : 'selected', gameRound: choosing ? 0 : 9,
    candidates: cards.map(c => c.name), selected: choosing ? [] : [greater.name], cards: cards.map((c, i) => ({ ...c,
      selected: !choosing && i === 1, power: choosing ? powers[i] : null, darkGifts: [] })) }];
  return { clock: choosing ? null : { gameRound: round, phase: 'combat' }, stage: { kind: choosing ? 'hero_selection' : 'in_game',
    gameRound: round }, observedRound: round, observedAt: seen, symbiosisStatus: choosing ? null : '已共生', seats, choices,
    party: { observedAt: seen, members: participants.map((p, i) => ({ playerId: p.id, name: p.name, status: i ? 'joined' : 'leader',
      ready: true })) }, notices: choosing ? [] : ['第 12 回合已开始，场上剩余六名选手。'], battles: choosing ? [] :
      [0, 1, 2, 3].map(i => ({ gameRound: round - i, playerId: participants[0].id, opponentId: participants[i + 1].id,
        result: ['win', 'loss', 'tie', 'win'][i], damage: [8, 5, 0, 7][i], damageTaken: [0, 5, 0, 0][i],
        damageDealt: [8, 0, 0, 7][i], corpse: false, killerId: null })) };
}
