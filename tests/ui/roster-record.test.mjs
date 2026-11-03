import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const companion = read('../../dist/js/formal-companion.js'), record = read('../../dist/js/roster-record.js');
const styles = read('../../dist/css/roster-record.css');
const roles = { window: {} };
runInNewContext(read('../../dist/js/roles.js'), roles);
const faces = { HERO_A: { cardId: 'HERO_A', imageId: 'HERO_A_ART', name: '沃金', text: '' },
  HERO_P: { cardId: 'HERO_P', imageId: 'HERO_P_ART', name: '帕奇维克', text: '' } };
function runtime() {
  const context = { ZOO_ROLES: roles.window.ZOO_ROLES, ZooCardVisuals: { cardFace: id => faces[id] ?? null, cardByDbfId: () => null },
    ZooHeroSelectionPreview: { heroMaxHealth: id => ({ HERO_A: 30, HERO_P: 60 })[id] ?? null } };
  runInNewContext(record, context); runInNewContext(companion, context);
  return context;
}
const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, seat: i + 1, name: `测试选手${i + 1}#100${i}`, membership: 'active' }));
function fixture() {
  return { id: 'record-room', phase: 'playing', roundNumber: 1, players: structuredClone(players),
    current: { picks: { p1: roles.window.ZOO_ROLES[0].id } },
    formalCompanion: { enabled: true, connections: [], rosterStatus: { gameRound: 5, players: players.map((player, index) => ({
      playerId: player.id, health: index === 1 ? 45 : 30 - index, armor: 0, tavernTier: 3,
      heroCardId: index === 1 ? 'HERO_P' : 'HERO_A', ...(index === 0 ? { triples: 2, tribe: { tribe: 'UNDEAD', count: 4 }, place: 1 } : {}) })) },
    battles: {
      // p1's own captures: wins over p2 and p3.
      '2:p1': { gameRound: 2, playerId: 'p1', opponentPlayerId: 'p2', result: 'win', damage: 5 },
      '3:p1': { gameRound: 3, playerId: 'p1', opponentPlayerId: 'p3', result: 'win', damage: 3 },
      // Public history only: p4 took 7 from p1 and died.
      '4:p1': { gameRound: 4, playerId: 'p1', publicOpponentPlayerId: 'p4', damageTaken: 0 },
      '4:p4': { gameRound: 4, playerId: 'p4', publicOpponentPlayerId: 'p1', damageTaken: 7, died: true },
      // A scheduled pairing without a result is the next battle, not a result.
      '5:p1': { gameRound: 5, playerId: 'p1', opponentPlayerId: 'p5' },
    } } };
}
const row = (html, id) => {
  const start = html.indexOf(`<li class="formal-roster-player`, html.indexOf(`data-player="${id}"`) - 80);
  const end = html.indexOf('<li class="formal-roster-player', start + 1);
  return html.slice(start, end < 0 ? undefined : end);
};

const nativeSummary = (state = 'single') => ({ state, tribe: state === 'single' ? 'BEAST' : null,
  ...(state === 'single' ? { count: 4 } : {}), source: 'native_summary', sourceRound: null,
  observedRound: 5, observedAt: '2026-11-03T00:00:00Z', changedObservedAt: '2026-11-03T00:00:00Z' });

test('native summaries supplement unseen seats while retaining the known combat board and its round', () => {
  const context = runtime(), room = fixture(), rows = room.formalCompanion.rosterStatus.players;
  rows[0].tribeRound = 2; rows[0].nativeTribe = nativeSummary();
  rows[5].nativeTribe = nativeSummary();
  const html = context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' });
  assert.match(row(html, 'p1'), /formal-record-tribe"><span>亡灵<\/span><b>4<\/b>/);
  assert.match(row(html, 'p1'), /开战观测 · 第 2 回合/);
  assert.match(row(html, 'p1'), /游戏摘要：野兽 4[\s\S]*所属回合未定/);
  const unseen = row(html, 'p6');
  assert.match(unseen, /formal-record-tribe"><span>野兽<\/span><b>4<\/b>/);
  assert.match(unseen, /data-tribe-source="native_summary"/);
  assert.match(unseen, /游戏摘要[\s\S]*所属回合未定/);
  assert.doesNotMatch(unseen, /第 5 回合阵容|上一回合|随从总数/);
});

test('native mixed, unknown and conflicting sources remain distinct and never invent a count', () => {
  const context = runtime();
  for (const [state, label] of [['mixed', '混编战团'], ['unknown', '随从类型未观测'], ['conflict', '随从类型待核对']]) {
    const room = fixture(); room.formalCompanion.rosterStatus.players[5].nativeTribe = { ...nativeSummary(state), count: 7 };
    const html = row(context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' }), 'p6');
    assert.match(html, new RegExp(`<span>${label}<\\/span>`));
    const tribe = html.match(/<p class="formal-record-tribe[^>]*>[\s\S]*?<\/p>/)[0];
    assert.doesNotMatch(tribe, /<b>/);
    if (state === 'conflict') assert.match(html, /游戏摘要待核对/);
  }
});

test('a native row with an asserted source round or invalid single count cannot masquerade as a native observation', () => {
  const { ZooRosterRecord: api } = runtime();
  for (const nativeTribe of [{ ...nativeSummary(), sourceRound: 4 }, { ...nativeSummary(), count: 8 },
    { ...nativeSummary(), tribe: '<script>' }, { ...nativeSummary(), source: 'simulation' }]) {
    const result = api.tribePresentation({ nativeTribe });
    assert.equal(result.label, ''); assert.equal(result.count, null);
  }
});

test('battles merge own results, mirrored opponent results and public history; the streak counts consecutive wins', () => {
  const { ZooRosterRecord: api } = runtime(), room = fixture();
  const p1 = JSON.parse(JSON.stringify(api.playerBattles(room.formalCompanion.battles, 'p1')));
  assert.deepEqual(p1.map(b => [b.round, b.opponentId, b.result, b.damage, b.lethal]),
    [[4, 'p4', 'win', 7, true], [3, 'p3', 'win', 3, false], [2, 'p2', 'win', 5, false]]);
  assert.equal(api.winStreak(p1), 3);
  const p2 = JSON.parse(JSON.stringify(api.playerBattles(room.formalCompanion.battles, 'p2')));
  assert.deepEqual(p2.map(b => [b.round, b.opponentId, b.result, b.damage]), [[2, 'p1', 'loss', 5]], 'the loser sees the mirrored loss');
  assert.equal(api.winStreak(p2), 0);
  assert.equal(api.winStreak([{ round: 6, result: 'win' }, { round: 4, result: 'win' }]), 1, 'an unknown round ends the streak');
  assert.equal(api.winStreak([{ round: 6, result: 'win' }, { round: 5, result: 'tie' }, { round: 4, result: 'win' }]), 1);
  assert.deepEqual(JSON.parse(JSON.stringify(api.nextBattle(room.formalCompanion.battles, 'p5', api.playerBattles(room.formalCompanion.battles, 'p5')))),
    { round: 5, opponentId: 'p1', result: 'next' }, 'the opponent sees the same pairing');
  assert.equal(api.nextBattle(room.formalCompanion.battles, 'p2', p2), null, 'an older pairing is not upcoming');
  assert.equal(api.tribeLabel({ tribe: null }), '混编战团');
  assert.equal(api.tribeLabel({ tribe: 'ABERRATION', count: 1 }), '畸变怪');
});

test('hovering an in-game hero opens its leaderboard card with the animal, tribe, counters and every battle', () => {
  const context = runtime(), room = fixture();
  const html = context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' });
  const own = row(html, 'p1');
  assert.match(own, /data-roster-tier="3" data-roster-triples="2" data-roster-streak="3"/);
  assert.match(own, /<div class="formal-roster-hero-slot" tabindex="0" aria-label="测试选手1 的战斗记录"><div class="formal-roster-avatar"/);
  assert.match(own, /<div class="formal-roster-record" role="tooltip">/);
  assert.match(own, /<div class="formal-record-hero">[\s\S]*?<span class="formal-record-name">测试选手1<\/span>/);
  assert.match(own, new RegExp(`<small>扮演……</small><strong>${roles.window.ZOO_ROLES[0].name}</strong>`));
  assert.match(own, /<p class="formal-record-tribe"><span>亡灵<\/span><b>4<\/b><\/p>/);
  assert.match(own, /native-tier-3\.png" alt="酒馆 3 级"/);
  assert.match(own, /title="三连 2 次"><img src="\/assets\/battlegrounds\/roster-record-triple\.webp"[^>]*><b>2<\/b>/);
  assert.match(own, /title="连胜 3 场"><img src="\/assets\/battlegrounds\/roster-record-flame\.webp"[^>]*><b>3<\/b>/);
  const battles = [...own.matchAll(/<li class="formal-record-battle is-(\w+)" style="[^"]*" aria-label="([^"]+)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(battles.map(b => b[0]), ['win', 'win', 'win', 'next'], 'all known battles newest first, then the next pairing');
  assert.match(battles[3][1], /第 5 回合 · 即将对战 沃金/);
  assert.match(own, /<span class="formal-record-next">下回合<\/span>/);
  // The finished phase shows no live roster at all.
  for (const phase of ['postgame', 'settlement']) {
    const over = row(context.ZooFormalCompanion.rosterStatusMarkup({ ...room, phase }, { playerId: 'p1' }), 'p1');
    assert.doesNotMatch(over, /is-next|formal-record-next/, `no pairing is upcoming in ${phase}`);
    assert.equal([...over.matchAll(/class="formal-record-battle is-win"/g)].length, 3, 'the finished results still show');
  }
  assert.match(battles[0][1], /第 4 回合 · 胜 · 对手 沃金 · 7 伤害/);
  assert.match(own, /<span class="formal-record-burst is-opponent">-7<\/span>/);
  assert.match(own, /<span class="formal-record-face is-self"[^>]*><\/span><img class="formal-record-skull" src="\/assets\/battlegrounds\/roster-record-skull\.webp" alt="击杀"/, 'a kill puts the skull between the two heroes');
  const bands = [...own.matchAll(/class="formal-record-battle[^"]*" style="--record-band:([\d.]+)"/g)].map(m => Number(m[1]));
  assert.deepEqual(bands, [1, 0.57, 0.26, 0.12], 'a longer list runs from 1 to .12, newest to oldest');
  const { bandOpacity } = context.ZooRosterRecord;
  assert.deepEqual([0, 1, 2].map(index => bandOpacity(index, 3)), [1, 0.4, 0.12], 'three rows match the client bands');
  assert.deepEqual([0, 1].map(index => bandOpacity(index, 2)), [1, 0.4]);
  assert.deepEqual([0, 4, 8].map(index => bandOpacity(index, 9)), [1, 0.4, 0.12], 'the halfway row stays at .4');
  // An unobserved board reads as unknown, never as a mixed warband.
  assert.match(row(html, 'p6'), /<p class="formal-record-tribe is-unknown"><span>随从类型未观测<\/span><\/p>/);
  assert.match(row(html, 'p6'), /尚无已知战斗/);
  assert.match(row(html, 'p3'), /<li class="formal-record-battle is-loss" style="[^"]*" aria-label="第 3 回合 · 负[^"]*"[^>]*><span class="formal-record-face is-self"[^>]*><\/span><span class="formal-record-burst is-self">-3<\/span>/);
  // The members list (before a game) has no record card.
  room.phase = 'pregame'; delete room.formalCompanion.rosterStatus; room.formalCompanion.battles = {};
  assert.doesNotMatch(context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' }), /formal-roster-record/);
});

test('health below the hero starting maximum is red; Patchwerk is only red below sixty', () => {
  const context = runtime(), room = fixture();
  const html = context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' });
  assert.match(row(html, 'p1'), /<div class="formal-roster-stat is-health"><dt>生命<\/dt><dd>30<\/dd>/);
  assert.match(row(html, 'p3'), /<div class="formal-roster-stat is-health is-wounded"><dt>生命<\/dt><dd>28<\/dd>/);
  assert.match(row(html, 'p2'), /<div class="formal-roster-stat is-health is-wounded"><dt>生命<\/dt><dd>45<\/dd>/);
  room.formalCompanion.rosterStatus.players[1].health = 60;
  assert.doesNotMatch(row(context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' }), 'p2'), /is-wounded/);
  assert.match(styles, /\.formal-roster-stat\.is-health\.is-wounded dd \{ color:#ff3a2f; \}/);
  assert.match(styles, /\.formal-roster-hero-slot:is\(:hover,:focus-visible\) > \.formal-roster-record \{ opacity:1; visibility:visible;/);
  assert.match(styles, /\.formal-roster\.is-hero-phase \.formal-roster-record \{ display:none; \}/);
});

test('survivors follow life totals; the in-game board place breaks equal life', () => {
  const context = runtime(), room = fixture();
  const order = () => [...context.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: 'p1' })
    .matchAll(/<li class="formal-roster-player[^"]*" data-player="(p\d)"/g)].map(m => m[1]);
  room.formalCompanion.rosterStatus.players.forEach((seat, index) => { seat.place = 8 - index; });
  assert.deepEqual(order(), ['p2', 'p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'], 'life comes before the board place');
  room.formalCompanion.rosterStatus.players.forEach(seat => { seat.health = 20; });
  assert.deepEqual(order(), ['p8', 'p7', 'p6', 'p5', 'p4', 'p3', 'p2', 'p1']);
});

test('the page loads the record card after the companion and its stylesheet after the roster', () => {
  const page = read('../../dist/tournament.html');
  assert.ok(page.indexOf('js/roster-record.js') > page.indexOf('js/formal-companion.js'));
  assert.ok(page.indexOf('css/roster-record.css') > page.indexOf('css/live-roster.css'));
});

test('a fight against a conceded player is a ghost fight: no damage or kill, and the dead player row shows its grey corpse', () => {
  const { ZooRosterRecord: api } = runtime();
  const battles = {
    '12:p1': { gameRound: 12, playerId: 'p1', opponentPlayerId: 'p3', result: 'win', damage: 15 },
    // p3 conceded in round 14's recruit phase; p1 then fought its ghost.
    '14:p1': { gameRound: 14, playerId: 'p1', opponentPlayerId: 'p3', result: 'win', damage: 47, ghost: true },
  };
  const p1 = JSON.parse(JSON.stringify(api.playerBattles(battles, 'p1')));
  assert.deepEqual(p1.map(b => [b.round, b.result, b.ghost, b.damage, b.lethal]), [[14, 'win', true, null, false], [12, 'win', false, 15, false]]);
  assert.deepEqual(JSON.parse(JSON.stringify(api.playerBattles(battles, 'p3'))).map(b => [b.round, b.result, b.damage, b.lethal, b.fallen]),
    [[14, 'loss', null, false, true], [12, 'loss', 15, false, undefined]], 'the corpse keeps its later record, without damage');
  const corpse = api.panelMarkup(value => String(value), { hero: '', animal: '', tribe: null, tier: null, triples: 0, streak: 0,
    battles: api.playerBattles(battles, 'p3'), self: { name: '乙', imageId: 'B' }, opponents: new Map([['p1', { name: '甲', imageId: 'A' }]]) });
  assert.match(corpse, /<li class="formal-record-battle is-loss is-fallen"[^>]*aria-label="第 14 回合 · 已淘汰（幽灵） · 负 · 对手 甲"/);
  assert.match(corpse, /formal-record-face is-self is-ghost" title="乙（幽灵）"/);
  assert.doesNotMatch(corpse.slice(0, corpse.indexOf('第 12 回合')), /formal-record-burst|formal-record-skull/);
  const html = api.panelMarkup(value => String(value), { hero: '', animal: '', tribe: null, tier: null, triples: 0, streak: 0,
    battles: api.playerBattles(battles, 'p1'), self: { name: '甲', imageId: 'A' }, opponents: new Map([['p3', { name: '乙', imageId: 'B' }]]) });
  assert.match(html, /<li class="formal-record-battle is-win is-ghost"[^>]*aria-label="第 14 回合 · 胜 · 对手 乙（幽灵）"/);
  assert.match(html, /formal-record-face is-opponent is-ghost" title="乙（幽灵）"/);
  assert.doesNotMatch(html.slice(0, html.indexOf('第 12 回合')), /formal-record-burst|formal-record-skull/);
});

test('a known elimination round marks later pairings as ghost fights and the dead seat as its corpse', () => {
  const { ZooRosterRecord: api } = runtime();
  // p3 was eliminated in round 8. p2's round-9 record names p3 but carries no
  // ghost flag (the companion saw only the pairing); p4 is paired with p3 next.
  const battles = {
    '8:p1': { gameRound: 8, playerId: 'p1', opponentPlayerId: 'p3', result: 'win', damage: 15, killerPlayerId: null },
    '9:p2': { gameRound: 9, playerId: 'p2', opponentPlayerId: 'p3', result: 'win', damage: 9 },
    '10:p4': { gameRound: 10, playerId: 'p4', opponentPlayerId: 'p3' },
  };
  const fallen = new Map([['p3', 8]]);
  const plain = list => JSON.parse(JSON.stringify(list));
  assert.deepEqual(plain(api.playerBattles(battles, 'p2', fallen)).map(b => [b.round, b.ghost, b.damage]), [[9, true, null]]);
  const p3 = plain(api.playerBattles(battles, 'p3', fallen));
  assert.deepEqual(p3.map(b => [b.round, b.opponentId, b.fallen, b.damage]), [[9, 'p2', true, null], [8, 'p1', undefined, 15]]);
  assert.deepEqual(plain(api.nextBattle(battles, 'p3', p3, fallen)), { round: 10, opponentId: 'p4', result: 'next', fallen: true });
  assert.deepEqual(plain(api.nextBattle(battles, 'p4', [], fallen)), { round: 10, opponentId: 'p3', result: 'next', ghost: true });
  // By round 11 the round-10 pairing without a result is past, not upcoming.
  assert.equal(api.nextBattle(battles, 'p3', p3, fallen, 11), null);
  assert.deepEqual(plain(api.nextBattle(battles, 'p3', p3, fallen, 10)), { round: 10, opponentId: 'p4', result: 'next', fallen: true });
});

test('the public list alone gives a ghost fight its result on the fighter and the corpse rows', () => {
  const { ZooRosterRecord: api } = runtime();
  const plain = value => JSON.parse(JSON.stringify(value));
  // p2 was eliminated in round 8; in round 9 p1 hit its ghost for 6. Only p1's list grows.
  const battles = { '9:p1': { gameRound: 9, playerId: 'p1', publicOpponentPlayerId: 'p2', damageTaken: 0, damageDealt: 6 } };
  const fallen = new Map([['p2', 8]]);
  assert.deepEqual(plain(api.playerBattles(battles, 'p1', fallen)).map(b => [b.round, b.opponentId, b.result, b.ghost, b.damage]),
    [[9, 'p2', 'win', true, null]]);
  assert.deepEqual(plain(api.playerBattles(battles, 'p2', fallen)).map(b => [b.round, b.opponentId, b.result, b.fallen, b.damage]),
    [[9, 'p1', 'loss', true, null]]);
});
