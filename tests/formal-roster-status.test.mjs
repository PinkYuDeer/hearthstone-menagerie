import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { projectFormalRosterStatus } from '../lib/formal-roster-status.mjs';
import { createFormalCompanion } from '../lib/formal-companion.mjs';

const tags = Array.from({ length: 8 }, (_, index) => `状态选手${index + 1}#100${index + 1}`);
const fixture = () => ({ id: 'roster-room', title: '公共状态', phase: 'playing', roundNumber: 1, revision: 0,
  players: tags.map((name, index) => ({ id: `p${index + 1}`, name, seat: index + 1, membership: 'active', sessionToken: `actor-${index + 1}` })),
  current: { rankings: Array(8).fill(null), picks: { p1: 23, p2: 25 }, skills: [], combatEvents: [], eliminationRounds: {} } });
const fact = (sequence, kind, data, { owner = 1, gameRound = 3, phase = 'recruit', observedAt = '2026-10-21T12:00:00Z' } = {}) => ({
  factId: `roster-${owner}-${sequence}`, kind,
  payload: { kind, data, sequence, sessionId: `roster-session-${owner}`, gameRound, phase, observedAt, historical: false },
});
const projection = (journal, owner = 1) => ({ ownerPlayerId: `p${owner}`, roomId: 'roster-room', roundNumber: 1,
  identity: { status: 'verified' }, boundSessionId: `roster-session-${owner}`, localGamePlayerId: owner, gameUuid: 'roster-game',
  bindings: Object.fromEntries(tags.map((_, index) => [index + 1, `p${index + 1}`])),
  participants: Object.fromEntries(tags.map((name, index) => [index + 1, { gamePlayerId: index + 1, roomPlayerId: `p${index + 1}`, fullBattleTag: name }])),
  issues: [], _journal: journal });
const row = (result, playerId = 'p2') => result.players.find(player => player.playerId === playerId);

const giftA = 'BG36_MidGameEffect_000t13', giftB = 'BG36_MidGameEffect_000t18';
const giftMinion = (controller, entityId, position, darkGifts = [giftA], extra = {}) => ({
  entityId, controller, position, cardId: 'BGS_004', cardType: 'MINION', zone: 'PLAY',
  definitionComplete: true, darkGifts, keywordFlags: darkGifts.length ? '4000' : '0', tags: {}, ...extra,
});
// Actual no-gift serialization omits null optional fields; it does not emit
// keywordFlags: '0', darkGifts: [] or an explicit HAS_DARK_GIFT tag.
const ordinaryMinion = (controller, entityId, position) => ({
  entityId, controller, position, cardId: 'BGS_004', cardType: 'MINION', zone: 'PLAY',
  definitionComplete: true, tags: {},
});
const giftBoard = (sequence, localPlayerId, opponentPlayerId, friendlyBoard, opponentBoard, options = {}) =>
  fact(sequence, 'board_snapshot', { round: options.gameRound ?? 3, phase: 'combat', localPlayerId, opponentPlayerId,
    friendlyBoard, opponentBoard, friendlyBoardComplete: true, opponentBoardComplete: true,
    trigger: 'combat_setup_complete', quality: 'observed_entities', ...(options.data ?? {}) },
  { owner: localPlayerId, phase: 'combat', ...options });
const recruitGifts = (sequence, owner, board, options = {}) => fact(sequence, 'recruitment_snapshot', {
  round: options.gameRound ?? 3, viewPlayerId: owner, board, quality: 'observed_entities', ...(options.data ?? {}),
}, { owner, ...options });

test('public board gifts bind all eight real players, count carriers and expose only IDs and observation round', () => {
  const room = fixture(), streams = [];
  for (const owner of [1, 3, 5, 7]) {
    const opponent = owner + 1;
    const stream = projection([giftBoard(1, owner, opponent, [
      giftMinion(owner, owner * 100 + 1, 1, [giftA, giftA], {
        effects: [{ kind: 'dark_gift', cardId: giftA, text: 'private-capture-text', name: 'private-capture-name' }],
      }), giftMinion(owner, owner * 100 + 2, 2),
    ], [giftMinion(opponent, opponent * 100 + 1, 1, [giftB])])], owner);
    // Game IDs and room seats deliberately run in opposite directions.
    stream.bindings = Object.fromEntries(tags.map((_, index) => [index + 1, `p${8 - index}`]));
    stream.ownerPlayerId = `p${9 - owner}`;
    stream.participants = Object.fromEntries(tags.map((_, index) => [index + 1, {
      gamePlayerId: index + 1, roomPlayerId: `p${8 - index}`, fullBattleTag: tags[7 - index],
    }]));
    streams.push(stream);
  }
  const before = structuredClone(streams), result = projectFormalRosterStatus(room, streams);
  for (let gameId = 1; gameId <= 8; gameId++) {
    const player = row(result, `p${9 - gameId}`);
    assert.deepEqual(player.darkGifts, [{ cardId: gameId % 2 ? giftA : giftB, count: gameId % 2 ? 2 : 1 }]);
    assert.equal(player.darkGiftsRound, 3); assert.equal(player.darkGiftsUnknown, false);
  }
  for (const secret of ['entityId', 'controller', 'private-capture', 'friendlyBoard', 'opponentBoard'])
    assert.equal(JSON.stringify(result).includes(secret), false, secret);
  assert.deepEqual(streams, before);
});

test('complete public empty boards clear gifts while null, partial and malformed boards cannot erase known carriers', () => {
  const room = fixture(), stream = projection([recruitGifts(1, 1, [giftMinion(1, 101, 1)])]);
  const read = () => row(projectFormalRosterStatus(room, [stream]), 'p1');
  for (const event of [
    recruitGifts(2, 1, null),
    recruitGifts(3, 1, [], { data: { quality: 'coverage_gap' } }),
    giftBoard(4, 1, 2, [], [], { data: { friendlyBoardComplete: false } }),
    giftBoard(5, 1, 2, [giftMinion(1, 101, 1, [], { definitionComplete: false })], []),
    giftBoard(6, 1, 2, [giftMinion(1, 101, 1, [], { darkGifts: null, keywordFlags: null, effects: null })], []),
  ]) {
    stream._journal.push(event);
    assert.deepEqual(read().darkGifts, [{ cardId: giftA, count: 1 }]);
  }
  stream._journal.push(giftBoard(7, 1, 2, [], []));
  assert.deepEqual(read().darkGifts, []); assert.equal(read().darkGiftsUnknown, false);
  stream._journal.push(recruitGifts(8, 1, [giftMinion(1, 102, 1)], { gameRound: 4 }));
  assert.deepEqual(read().darkGifts, [{ cardId: giftA, count: 1 }]);
  stream._journal.push(recruitGifts(9, 1, [], { gameRound: 4 }));
  assert.deepEqual(read().darkGifts, []); assert.equal(read().darkGiftsRound, 4);
});

test('ordinary minions with omitted optional gift fields do not block mixed public board gifts', () => {
  const room = fixture(), normal = ordinaryMinion(1, 102, 2);
  for (const field of ['darkGifts', 'keywordFlags', 'effects']) assert.equal(Object.hasOwn(normal, field), false);
  assert.equal(Object.hasOwn(normal.tags, 'HAS_DARK_GIFT'), false);
  for (const snapshot of [
    giftBoard(1, 1, 2, [giftMinion(1, 101, 1), normal], []),
    recruitGifts(1, 1, [giftMinion(1, 101, 1), normal]),
  ]) {
    const player = row(projectFormalRosterStatus(room, [projection([snapshot])]), 'p1');
    assert.deepEqual(player.darkGifts, [{ cardId: giftA, count: 1 }]);
    assert.equal(player.darkGiftsUnknown, false); assert.equal(player.darkGiftsRound, 3);
  }
});

test('complete nonempty ordinary boards clear prior gifts using the collector omitted-field semantics', () => {
  const room = fixture(), normal = ordinaryMinion(1, 101, 1);
  for (const snapshots of [
    [giftBoard(1, 1, 2, [giftMinion(1, 101, 1)], []), giftBoard(2, 1, 2, [normal], [], { gameRound: 4 })],
    [recruitGifts(1, 1, [giftMinion(1, 101, 1)]), recruitGifts(2, 1, [normal], { gameRound: 4 })],
  ]) {
    const player = row(projectFormalRosterStatus(room, [projection(snapshots)]), 'p1');
    assert.deepEqual(player.darkGifts, []); assert.equal(player.darkGiftsUnknown, false);
    assert.equal(player.darkGiftsRound, 4);
  }
});

test('private hand, shop, selection candidates and picked gifts never enter shared roster gifts', () => {
  const room = fixture(), hidden = giftMinion(1, 201, 1, [giftB]);
  const stream = projection([
    recruitGifts(1, 1, [giftMinion(1, 101, 1)], { data: { hand: [hidden], shop: [hidden] } }),
    fact(2, 'selection_snapshot', { playerId: 1, category: 'dark_gift_discover', candidates: [hidden] }),
    fact(3, 'selection_picked', { playerId: 1, category: 'dark_gift_discover', selected: [hidden] }),
    fact(4, 'dark_gift_opportunity', { playerId: 1, remaining: 0, used: 3 }),
    fact(5, 'shop_snapshot', { viewPlayerId: 1, offers: [hidden] }),
    fact(6, 'player_snapshot', { players: [{ playerId: 1, darkGifts: [giftB], darkGift: { used: 3 } }] }),
  ]);
  const result = projectFormalRosterStatus(room, [stream]);
  assert.deepEqual(row(result, 'p1').darkGifts, [{ cardId: giftA, count: 1 }]);
  assert.equal(JSON.stringify(result).includes(giftB), false);
  assert.equal(JSON.stringify(result).includes('remaining'), false);
});

test('unrevealed gift links stay explicitly unknown and an observed removal overrides stale linked IDs', () => {
  const room = fixture(), stream = projection([recruitGifts(1, 1, [giftMinion(1, 101, 1, [], {
    keywordFlags: '4000', effects: [{ kind: 'dark_gift', cardId: null, name: 'untrusted-name' }],
  })])]);
  let player = row(projectFormalRosterStatus(room, [stream]), 'p1');
  assert.deepEqual(player.darkGifts, []); assert.equal(player.darkGiftsUnknown, true); assert.equal(player.darkGiftsRound, 3);
  stream._journal.push(recruitGifts(2, 1, [giftMinion(1, 101, 1, [giftA], {
    effects: [{ kind: 'dark_gift', cardId: giftA }], tags: { HAS_DARK_GIFT: '0' },
  })]));
  player = row(projectFormalRosterStatus(room, [stream]), 'p1');
  assert.deepEqual(player.darkGifts, []); assert.equal(player.darkGiftsUnknown, false);
  stream._journal.push(recruitGifts(3, 1, [giftMinion(1, 101, 1, [giftA], {
    effects: [{ kind: 'dark_gift', cardId: null }],
  })]));
  player = row(projectFormalRosterStatus(room, [stream]), 'p1');
  assert.deepEqual(player.darkGifts, [{ cardId: giftA, count: 1 }]); assert.equal(player.darkGiftsUnknown, true);
});

test('gift snapshots reconcile by stage and observation time without reviving delayed or cached earlier boards', () => {
  const room = fixture(), a = projection([giftBoard(1, 1, 2, [giftMinion(1, 101, 1)], [], {
    observedAt: '2026-10-21T12:00:10Z',
  })]);
  a._journal.push(recruitGifts(2, 1, [], { observedAt: '2026-10-21T12:00:11Z' }));
  a._journal.push(giftBoard(3, 1, 2, [], [], { observedAt: '2026-10-21T12:00:00Z' }));
  assert.deepEqual(row(projectFormalRosterStatus(room, [a]), 'p1').darkGifts, [{ cardId: giftA, count: 1 }]);
  a._journal.push(fact(4, 'round_changed', {}, { gameRound: 4 }));
  a._journal.push(giftBoard(5, 1, 2, [], [], { gameRound: 3, observedAt: '2026-10-21T12:00:20Z' }));
  a._journal.push(giftBoard(6, 1, 2, [], [], { gameRound: 4, data: { round: 3 }, observedAt: '2026-10-21T12:00:21Z' }));
  assert.equal(row(projectFormalRosterStatus(room, [a]), 'p1').darkGiftsRound, 3);
  const b = projection([giftBoard(1, 2, 1, [], [giftMinion(1, 101, 1, [giftB])], {
    observedAt: '2026-10-21T12:00:10Z',
  })], 2);
  for (const streams of [[a, b], [b, a]])
    assert.equal(row(projectFormalRosterStatus(room, streams), 'p1').darkGifts, undefined, 'tied contradictory boards stay unknown');
  b._journal[0].payload.observedAt = '2026-10-21T12:00:12Z';
  assert.deepEqual(row(projectFormalRosterStatus(room, [a, b]), 'p1').darkGifts, [{ cardId: giftB, count: 1 }]);
});

test('gift boards require verified game bindings, owners and complete current-round public entities', () => {
  const room = fixture(); room.current.formalCompanion = { gameUuid: 'roster-game' };
  const valid = projection([giftBoard(1, 1, 2, [giftMinion(1, 101, 1)], [giftMinion(2, 201, 1)])]);
  for (const mutate of [
    p => { p.identity.status = 'pending_full_battletag'; },
    p => { p.roundNumber = 0; }, p => { p.gameUuid = 'prior-game'; },
    p => { p.gameUuid = null; }, p => { delete p.bindings[1]; },
    p => { p._journal[0].payload.data.localPlayerId = 8; },
    p => { p._journal[0].payload.data.friendlyBoard[0].controller = 2; },
    p => { p._journal[0].payload.data.friendlyBoard[0].cardType = 'SPELL'; },
    p => { p._journal[0].payload.data.friendlyBoard[0].zone = 'HAND'; },
    p => { p._journal[0].payload.data.friendlyBoard.push({ ...p._journal[0].payload.data.friendlyBoard[0] }); },
    p => { p._journal[0].payload.data.perspective = { isSpectating: true }; },
  ]) {
    const rejected = structuredClone(valid); mutate(rejected);
    assert.equal(row(projectFormalRosterStatus(room, [rejected]), 'p1').darkGifts, undefined);
  }
  const unbound = structuredClone(valid); delete unbound.bindings[2];
  assert.equal(row(projectFormalRosterStatus(room, [unbound])).darkGifts, undefined);
  const foreignRecruit = projection([recruitGifts(1, 1, [giftMinion(2, 201, 1)], { data: { viewPlayerId: 2 } })]);
  assert.equal(row(projectFormalRosterStatus(room, [foreignRecruit])).darkGifts, undefined);
  const own = ownProjection([giftBoard(1, 2, 1, [giftMinion(2, 201, 1)], [])]);
  assert.equal(row(projectFormalRosterStatus(room, [], { ownObservations: [own] })).darkGifts, undefined);
});

test('multiple current powers are an ordered complete set; null, removal and old scalars stay compatible', () => {
  const room = fixture(), powers = [{ dbId: 63320, cardId: null }, { dbId: 117410, cardId: null }];
  const stream = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, heroPowerDbId: 63320, heroPowers: powers }] })]);
  const read = () => row(projectFormalRosterStatus(room, [stream]));
  assert.deepEqual(read().heroPowers, powers);
  stream._journal.push(fact(2, 'player_changed', { playerId: 2, after: { heroPowers: null } }));
  assert.deepEqual(read().heroPowers, powers);
  stream._journal.push(fact(3, 'player_changed', { playerId: 2, after: { heroPowers: [powers[1], { dbId: 117410, cardId: 'BG31_HERO_005p' }] } }));
  assert.deepEqual(read().heroPowers, [powers[1]]);
  stream._journal.push(fact(4, 'player_changed', { playerId: 2, after: { heroPowers: [] } }));
  stream._journal.push(fact(5, 'player_changed', { playerId: 2, after: { heroPowerDbId: 63320 } }));
  assert.deepEqual(read().heroPowers, [], 'legacy primary cannot restore explicitly removed list');
  stream._journal.push(fact(6, 'player_changed', { playerId: 2, after: { heroPowers: [{ cardId: '<unsafe>' }] } }));
  assert.deepEqual(read().heroPowers, [], 'malformed list cannot erase a verified set');
  const old = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, heroPowerDbId: 63320 }] })]);
  assert.equal(row(projectFormalRosterStatus(room, [old])).heroPowerDbId, 63320);
  assert.equal(Object.hasOwn(row(projectFormalRosterStatus(room, [old])), 'heroPowers'), false);
});

test('verified midgame snapshots remain visible despite an explicit coverage gap', () => {
  const room = fixture();
  const partial = projection([
    fact(1, 'coverage_gap', { reason: 'started_mid_game' }),
    fact(2, 'player_snapshot', { players: [{ playerId: 2, health: 21, armor: 0, tavernTier: 4, heroCardId: 'BG20_HERO_201' }] }),
  ]);
  partial.gaps = [{ reason: 'started_mid_game' }]; partial.issues = ['session_coverage_gap'];
  const result = row(projectFormalRosterStatus(room, [partial]));
  assert.equal(result.health, 21); assert.equal(result.armor, 0); assert.equal(result.tavernTier, 4);
  assert.equal(result.heroCardId, 'BG20_HERO_201'); assert.equal(result.eliminated, false);
  partial._journal.push(fact(3, 'spectator_ended', {}));
  assert.equal(row(projectFormalRosterStatus(room, [partial])).health, undefined);
});

test('formal public roster orders shuffled players by actual rank and never infers a death from health or interim placement', () => {
  const room = fixture(); room.players.reverse();
  const placements = [4, 1, 8, 2, 3, 7, 6, 5];
  const snapshot = fact(1, 'player_snapshot', { players: placements.map((placement, index) => ({ playerId: index + 1, placement,
    health: index === 2 ? 0 : 30, armor: index, tavernTier: 4 })), boundary: 'round_start' });
  const stream = projection([snapshot]);
  let result = projectFormalRosterStatus(room, [stream]);
  assert.deepEqual(result.players.map(player => player.playerId), ['p2', 'p4', 'p5', 'p1', 'p8', 'p7', 'p6', 'p3']);
  assert.deepEqual(result.players.map(player => player.gameRank), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(row(result, 'p3').eliminated, false, 'zero health is only a displayed observation');
  stream._journal.push(fact(2, 'player_outcome', { playerId: 3, placement: 8, finalPlacement: 8, placementStatus: 'final', eliminated: true }));
  result = projectFormalRosterStatus(room, [stream]);
  assert.equal(row(result, 'p3').eliminated, true);
  assert.equal(row(result, 'p2').eliminated, false, 'first place remains alive');
  room.current.rankings[0] = 'p2';
  stream._journal.push(fact(3, 'player_outcome', { playerId: 2, eliminated: true }));
  assert.equal(row(projectFormalRosterStatus(room, [stream]), 'p2').eliminated, false, 'confirmed winner cannot turn grey from another delayed outcome');
});

test('a persistent lethal outcome greys the roster immediately without claiming a final placement', () => {
  const room = fixture(), stream = projection([
    fact(1, 'player_snapshot', { boundary: 'round_start', players: [{ playerId: 8, health: 12, placement: 3 }] }, { gameRound: 12, phase: 'combat' }),
    fact(2, 'player_outcome', { playerId: 8, placement: 3, finalPlacement: null, eliminated: true,
      placementStatus: 'observed_leaderboard', evidence: ['persistent_hero_lethal_transition'] }, { gameRound: 12, phase: 'combat' }),
  ]);
  const status = row(projectFormalRosterStatus(room, [stream]), 'p8');
  assert.equal(status.eliminated, true); assert.equal(status.gameRank, 3);
  assert.deepEqual(room.current.rankings, Array(8).fill(null));
});

test('a trusted witness supplies another player health, armor, tavern and public loadout without private room fields', () => {
  const room = fixture();
  const stream = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, placement: 2, health: 27, armor: 5, tavernTier: 4,
    heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464, heroPowerCardId: 'BG20_HERO_201p', heroName: '沃金',
    lesserTrinketDbId: 112397, greaterTrinketDbId: 0, animalId: 25, targetId: 'private-target', rawJournal: 'private-journal' }] })]);
  const before = structuredClone([room, stream]);
  const result = projectFormalRosterStatus(room, [stream]), other = row(result);
  assert.equal(result.gameRound, 3);
  assert.equal(other.health, 27); assert.equal(other.armor, 5); assert.equal(other.tavernTier, 4);
  assert.equal(other.heroCardId, 'BG20_HERO_201'); assert.equal(other.heroName, '沃金');
  assert.equal(other.heroPowerDbId, 71464); assert.equal(other.heroPowerCardId, 'BG20_HERO_201p');
  assert.equal(other.lesserTrinketDbId, 112397); assert.equal(other.greaterTrinketDbId, 0);
  assert.equal(row(result, 'p8').gameRank, null, 'unknown rank does not borrow a seat number');
  for (const secret of ['animalId', 'targetId', 'private-target', 'private-journal', '_journal', 'boundSessionId', 'fullBattleTag'])
    assert.equal(JSON.stringify(result).includes(secret), false, secret);
  assert.deepEqual([room, stream], before, 'status reads persist no new facts');
});

test('selection changes replace current power and trinkets atomically, retain omitted fields and clear unknowns', () => {
  const room = fixture(); room.phase = 'pregame';
  const stream = projection([
    fact(1, 'player_snapshot', { players: [{ playerId: 2, heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464,
      heroPowerCardId: 'OLD_POWER', heroPowerName: '旧技能', lesserTrinketDbId: 0, greaterTrinketDbId: 0 }] }, { gameRound: 0, phase: 'hero_selection' }),
    fact(2, 'player_changed', { playerId: 2, after: { heroPowerDbId: 57567, lesserTrinketDbId: 112397 } }),
    fact(3, 'player_snapshot', { players: [{ playerId: 2, health: 26 }] }),
  ]);
  let player = row(projectFormalRosterStatus(room, [stream]));
  assert.equal(player.heroCardId, 'BG20_HERO_201'); assert.equal(player.heroPowerDbId, 57567);
  assert.equal(player.heroPowerCardId, null, 'new DBF never uses an old CardID fallback');
  assert.equal(player.heroPowerName, undefined, 'old display name cannot survive a power replacement');
  assert.equal(player.lesserTrinketDbId, 112397); assert.equal(player.greaterTrinketDbId, 0);
  stream._journal.push(fact(4, 'player_changed', { playerId: 2, after: { heroPowerDbId: 0, heroPowerCardId: 'OLD_POWER', lesserTrinketDbId: null } }));
  player = row(projectFormalRosterStatus(room, [stream]));
  assert.equal(player.heroPowerDbId, 0); assert.equal(player.heroPowerCardId, null);
  assert.equal(player.lesserTrinketDbId, null); assert.equal(player.greaterTrinketDbId, 0);
  stream._journal.push(fact(5, 'player_snapshot', { players: [{ playerId: 2, heroPowerDbId: 71464, greaterTrinketDbId: 112397 }] }, { gameRound: 0, phase: 'hero_selection' }));
  assert.equal(row(projectFormalRosterStatus(room, [stream])).heroPowerDbId, 0, 'delayed hero-selection metadata cannot restore a stale power');
});

test('same-stage source conflicts omit the field; a later observed time resolves changes without source-order preference', () => {
  const room = fixture();
  const a = projection([fact(800, 'player_snapshot', { players: [{ playerId: 2, health: 30, armor: 1, heroPowerDbId: 71464 }] })]);
  const b = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, health: 30, armor: 5, heroPowerDbId: 57567 }] }, { owner: 2 })], 2);
  let result = projectFormalRosterStatus(room, [a, b]);
  assert.equal(row(result).health, 30); assert.equal(row(result).armor, undefined); assert.equal(row(result).heroPowerDbId, undefined);
  assert.deepEqual(result, projectFormalRosterStatus(room, [b, a]), 'independent sequence counters cannot choose a witness');
  b._journal[0].payload.observedAt = '2026-10-21T12:00:01Z';
  result = projectFormalRosterStatus(room, [a, b]);
  assert.equal(row(result).armor, 5); assert.equal(row(result).heroPowerDbId, 57567);
  delete a._journal[0].payload.observedAt;
  assert.equal(row(projectFormalRosterStatus(room, [a, b])).armor, undefined, 'missing time cannot establish which conflicting value is newer');
});

test('a new round snapshot prevents delayed lower-round equipment from replacing its earlier valid loadout', () => {
  const room = fixture();
  const stream = projection([
    fact(1, 'player_snapshot', { players: [{ playerId: 2, heroPowerDbId: 57567 }] }, { gameRound: 4 }),
    fact(2, 'player_snapshot', { players: [{ playerId: 2, health: 25 }] }, { gameRound: 5 }),
    fact(3, 'player_changed', { playerId: 2, after: { heroPowerDbId: 71464 } }, { gameRound: 4 }),
  ]);
  const result = projectFormalRosterStatus(room, [stream]);
  assert.equal(result.gameRound, 5); assert.equal(row(result).heroPowerDbId, 57567); assert.equal(row(result).health, 25);
});

test('unknown identity, other games, older formal rounds and non-game phases cannot supply stale public state', () => {
  const room = fixture(), a = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, heroCardId: 'A', armor: 3 }] })]);
  const unknown = structuredClone(a); unknown.identity.status = 'pending_full_battletag';
  const old = structuredClone(a); old.roundNumber = 0;
  const mismatch = structuredClone(a); mismatch.participants[2].fullBattleTag = '冒名者#9999';
  for (const stream of [unknown, old, mismatch]) assert.equal(row(projectFormalRosterStatus(room, [stream])).heroCardId, undefined);
  const b = projection([fact(1, 'player_snapshot', { players: [{ playerId: 2, heroCardId: 'OTHER_GAME' }] }, { owner: 2 })], 2);
  b.gameUuid = 'different-game';
  assert.equal(row(projectFormalRosterStatus(room, [a, b])).heroCardId, undefined, 'mixed games are rejected as a whole');
  const partial = structuredClone(a); delete partial.bindings[2];
  assert.equal(row(projectFormalRosterStatus(room, [partial])).heroCardId, undefined, 'unbound opposing game IDs never become room seats');
  for (const phase of ['lobby', 'draw', 'ban', 'pick', 'finished']) {
    room.phase = phase; assert.deepEqual(projectFormalRosterStatus(room, [a]), { players: [] }, phase);
  }
});

test('duplicate interim rank claims remain unknown instead of choosing an arbitrary player', () => {
  const room = fixture(), stream = projection([fact(1, 'player_snapshot', { players: [
    { playerId: 1, placement: 2 }, { playerId: 2, placement: 2 }, { playerId: 3, placement: 8 },
  ] })]);
  let result = projectFormalRosterStatus(room, [stream]);
  assert.equal(row(result, 'p1').gameRank, null); assert.equal(row(result, 'p2').gameRank, null);
  assert.equal(row(result, 'p3').gameRank, 8); assert.equal(row(result, 'p3').eliminated, false);
  room.current.rankings[1] = 'p1';
  result = projectFormalRosterStatus(room, [stream]);
  assert.equal(row(result, 'p1').gameRank, 2); assert.equal(row(result, 'p1').eliminated, true);
  assert.equal(row(result, 'p2').gameRank, null);
});

const ownProjection = (journal, owner = 2) => ({ ...projection(journal, owner), gameUuid: null, bindings: { [owner]: `p${owner}` } });

test('authenticated own observations stay local, read-only and separate from the shared round and UUID', () => {
  const room = fixture(); room.current.formalCompanion = { gameUuid: 'trusted-shared-game' };
  const own = ownProjection([fact(1, 'player_snapshot', { players: [
    { playerId: 2, health: 21, armor: 4, tavernTier: 5, heroCardId: 'OWN_HERO' },
    { playerId: 3, health: 1, heroCardId: 'UNPROVEN_WITNESS' },
  ] }, { owner: 2, gameRound: 19 })]);
  const before = structuredClone(own);
  const result = projectFormalRosterStatus(room, [], { ownObservations: [own] });
  assert.equal(row(result).health, 21); assert.equal(row(result).heroCardId, 'OWN_HERO');
  assert.equal(row(result, 'p3').health, undefined); assert.equal(result.gameRound, undefined);
  assert.deepEqual(own, before, 'display preparation cannot mutate a domain projection');
  for (const mutate of [p => { p.gameUuid = 'another-game'; }, p => { p.roundNumber = 0; },
    p => { p.bindings[3] = 'p3'; }, p => { p.identity.status = 'spectating_rejected'; }]) {
    const rejected = structuredClone(own); mutate(rejected);
    assert.equal(row(projectFormalRosterStatus(room, [], { ownObservations: [rejected] })).health, undefined);
  }
});

test('own parser replays resolve by observation time and keep tied conflicts unknown without source-order preference', () => {
  const room = fixture();
  const recent = ownProjection([fact(1, 'player_snapshot', { players: [{ playerId: 2, health: 21 }] },
    { owner: 2, gameRound: 3, observedAt: '2026-10-21T12:00:10Z' })]);
  const replay = ownProjection([fact(1, 'player_snapshot', { players: [{ playerId: 2, health: 39 }] },
    { owner: 2, gameRound: 8, observedAt: '2026-10-21T12:00:00Z' })]);
  for (const ownObservations of [[recent, replay], [replay, recent], [recent, structuredClone(recent)]])
    assert.equal(row(projectFormalRosterStatus(room, [], { ownObservations })).health, 21);
  const conflict = structuredClone(recent); conflict._journal[0].payload.data.players[0].health = 22;
  assert.equal(row(projectFormalRosterStatus(room, [], { ownObservations: [recent, conflict] })).health, undefined);
});

test('late same-stage observations cannot overwrite a newer health or loadout within one capture', () => {
  const room = fixture();
  const stream = projection([
    fact(1, 'player_snapshot', { players: [{ playerId: 2, health: 21, heroPowerDbId: 57567 }] }, { observedAt: '2026-10-21T12:00:10Z' }),
    fact(2, 'player_changed', { playerId: 2, after: { health: 39, heroPowerDbId: 71464 } }, { observedAt: '2026-10-21T12:00:00Z' }),
  ]);
  const result = projectFormalRosterStatus(room, [stream]);
  assert.equal(row(result).health, 21); assert.equal(row(result).heroPowerDbId, 57567);
});

test('formal companion snapshot exposes safe common status from the current trusted round and refreshes selected metadata', async t => {
  const room = fixture(), db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const engine = { rooms: { [room.id]: room }, getPrivateRoom: () => room, getRoom: () => ({ id: room.id, revision: room.revision }),
    session: token => ({ token, role: 'player', name: room.players.find(player => player.sessionToken === token)?.name }) };
  const bridge = createFormalCompanion({ engine, db, transaction: async (id, operation, committed, options) => {
    const result = operation(); options?.persistExtra?.(result); committed?.(result); return result;
  } });
  const account = { id: 'roster-account', name: tags[0] };
  const viewer = playerId => ({ accountId: playerId === 'p1' ? account.id : 'other-account', accountName: room.players.find(player => player.id === playerId).name, playerId });
  await bridge.handshake(account, { gameSessionId: 'roster-session-1', gameUuid: 'roster-game' });
  const gameAccount = index => ({ hi: '42', lo: String(20000 + index) });
  const facts = [fact(1, 'game_started', { gameUuid: 'roster-game' }),
    fact(2, 'player_registered', { playerId: 1, account: gameAccount(1) }),
    fact(3, 'identity_observed', { account: gameAccount(1), battleTag: tags[0] }),
    fact(4, 'player_snapshot', { boundary: 'round_start', players: tags.map((name, index) => ({ name, playerId: index + 1,
      placement: 8 - index, health: 30, armor: 5, tavernTier: 4, account: gameAccount(index + 1), heroCardId: `HERO_${index + 1}`,
      heroPowerDbId: 71464, lesserTrinketDbId: 0, greaterTrinketDbId: 0 })) })];
  const deliver = (events, deliveryId) => bridge.ingest({ accountId: account.id, roomId: room.id, playerId: 'p1',
    captureId: 'roster-capture', runId: 'roster-run', gameSessionId: 'roster-session-1', deliveryId, facts: events });
  await deliver(facts, 'roster-first');
  const first = bridge.snapshot(room.id, viewer('p1'));
  assert.equal(first.acceptedSources, 1);
  assert.deepEqual(first.rosterStatus.players.map(player => player.gameRank), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(row(first.rosterStatus).heroPowerDbId, 71464);
  assert.deepEqual(bridge.snapshot(room.id, viewer('p2')).rosterStatus, first.rosterStatus, 'status is common public game information');
  await deliver([fact(5, 'player_changed', { playerId: 2, after: { heroPowerDbId: 57567, lesserTrinketDbId: 112397, health: 24, tavernTier: 5 } })], 'roster-changed');
  const updated = bridge.snapshot(room.id, viewer('p1'));
  assert.equal(row(updated.rosterStatus).heroPowerDbId, 57567); assert.equal(row(updated.rosterStatus).lesserTrinketDbId, 112397);
  assert.equal(row(updated.rosterStatus).health, 24); assert.equal(row(updated.rosterStatus).tavernTier, 5);
  for (const key of ['_journal', 'heroEntityId', 'accountKey', 'targetId', 'picks']) assert.equal(JSON.stringify(updated.rosterStatus).includes(key), false, key);
  room.roundNumber++;
  assert.equal(row(bridge.snapshot(room.id, viewer('p1')).rosterStatus).heroPowerDbId, undefined, 'a fresh formal round never borrows the prior capture');
  room.phase = 'lobby';
  assert.deepEqual(bridge.snapshot(room.id, viewer('p1')).rosterStatus, { players: [] });
});
