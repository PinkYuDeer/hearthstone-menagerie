import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFormalHeroSelection, projectFormalSelectionPreviews } from '../lib/formal-hero-selection.mjs';

const ids = ['BG20_HERO_201', 'BG35_HERO_001', 'TB_BaconShop_HERO_49', 'BG20_HERO_100'];
const now = () => Date.parse('2026-10-22T00:00:10Z');
const room = () => ({ id: 'heroes', phase: 'pregame', roundNumber: 3,
  players: [1, 2].map(n => ({ id: `p${n}`, name: `选手${n}#100${n}`, seat: n, membership: 'active' })),
  current: { formalCompanion: { gameUuid: 'current-game' } } });
const fact = (sequence, kind = 'selection_snapshot', extra = {}, payload = {}, owner = 1) => ({
  factId: `fact-${owner}-${sequence}`, kind, payload: { kind, sequence, sessionId: `session-${owner}`,
    gameRound: 0, phase: 'hero_selection', observedAt: `2026-10-22T00:00:${String(sequence).padStart(2, '0')}Z`,
    data: { category: 'hero_selection', playerId: owner, choiceId: 1, candidates: ids.slice(0, 2).map(cardId => ({ cardId })), selected: [], ...extra }, ...payload } });
const projection = (journal, owner = 1) => ({ roomId: 'heroes', roundNumber: 3, gameUuid: 'current-game',
  ownerPlayerId: `p${owner}`, localGamePlayerId: owner, boundSessionId: `session-${owner}`,
  identity: { status: 'verified' }, bindings: { 1: 'p1', 2: 'p2' },
  participants: Object.fromEntries([1, 2].map(n => [n, { gamePlayerId: n, roomPlayerId: `p${n}`, fullBattleTag: `选手${n}#100${n}` }])),
  issues: [], _journal: journal });
const project = (r, p, viewer = { playerId: 'p1' }, ownObservations = []) => projectFormalHeroSelection(r, p, { viewer, ownObservations, now });

test('two/four offers contain fixed server names, artwork and exact hero skills; capture text is ignored', () => {
  for (const count of [2, 4]) {
    const stream = projection([fact(1, 'selection_snapshot', { candidates: ids.slice(0, count)
      .map(cardId => ({ cardId, name: '<script>capture name</script>', text: 'fake skill', imageId: '../secret', powers: ['fake'] })) })]);
    const before = structuredClone(stream), result = project(room(), [stream]);
    assert.equal(result.players[0].candidates.length, count);
    const card = result.players[0].candidates[0];
    assert.equal(card.name, '沃金'); assert.equal(card.imageId, 'BG20_HERO_201');
    assert.equal(card.powers[0].name, '灵魂互换'); assert.match(card.powers[0].text, /选择2个随从/);
    if (count === 4) assert.equal(result.players[0].candidates[2].powers[0].name, '法力风暴', 'legacy relationship comes from heroPowerDbfId');
    assert.doesNotMatch(JSON.stringify(result), /capture name|fake skill|secret|_journal|session-1|fact-1/);
    assert.deepEqual(stream, before);
  }
});

test('only owner sees offers; judge sees verified owners and spectators receive no private data', () => {
  const streams = [projection([fact(1)]), projection([fact(1, 'selection_snapshot', {}, {}, 2)], 2)];
  assert.deepEqual(project(room(), streams).players.map(p => p.playerId), ['p1']);
  assert.deepEqual(project(room(), streams, { playerId: 'p2' }).players.map(p => p.playerId), ['p2']);
  assert.deepEqual(project(room(), streams, { isJudge: true }).players.map(p => p.playerId), ['p1', 'p2']);
  for (const viewer of [{}, { playerId: 'spectator' }, { role: 'judge' }]) assert.deepEqual(project(room(), streams, viewer).players, []);
});

test('hero lock evidence distinguishes four displayed heroes from two available without guessing entitlement', () => {
  const candidates = ids.map((cardId, index) => ({ cardId, heroSelectionLocked: index === 0 || index === 3 }));
  const stream = projection([fact(1, 'selection_snapshot', { candidates })]);
  const result = project(room(), [stream]);
  assert.deepEqual(result.players[0].candidates.map(card => card.locked), [true, false, false, true]);
  assert.equal(result.players[0].candidates.length, 4);
  assert.equal(project(room(), [stream], { playerId: 'p2' }).players.length, 0);
  assert.deepEqual(project(room(), [stream], { isJudge: true }).players[0].candidates.map(card => card.locked), [true, false, false, true]);
  assert.doesNotMatch(JSON.stringify(result), /perksUnlocked|battlePass/);
  for (const invalid of [undefined, 'false', 0, null]) {
    candidates[1].heroSelectionLocked = invalid;
    const unknown = project(room(), [projection([fact(2, 'selection_snapshot', { candidates })])]);
    assert.equal(Object.hasOwn(unknown.players[0].candidates[1], 'locked'), false, 'unknown remains unknown');
  }
});

test('same-time captures merge unknown hero locks only for matching cards/entities and keep explicit conflicts hidden', () => {
  const unknown = ids.map((cardId, index) => ({ cardId, entityId: index + 100 }));
  const known = unknown.map((card, index) => ({ ...card, heroSelectionLocked: index === 0 || index === 3 }));
  const make = candidates => projection([fact(1, 'selection_snapshot', { candidates })]);
  const streams = [make(unknown), make(known)], before = structuredClone(streams);
  for (const latest of [streams, [...streams].reverse()]) {
    for (const viewer of [{ playerId: 'p1' }, { isJudge: true }]) {
      const result = project(room(), latest, viewer);
      assert.equal(result.players.length, 1);
      assert.deepEqual(result.players[0].candidates.map(card => card.locked), [true, false, false, true]);
      assert.deepEqual(result.players[0].candidates.map(card => [card.cardId, card.entityId]), unknown.map(card => [card.cardId, card.entityId]));
    }
    assert.deepEqual(project(room(), latest, { playerId: 'p2' }).players, [], 'merged evidence stays private to its owner and judge');
  }
  assert.deepEqual(streams, before, 'merging never changes capture evidence');
  assert.ok(project(room(), [make(unknown), make(unknown)]).players[0].candidates.every(card => !Object.hasOwn(card, 'locked')));

  const contradictory = known.map(card => ({ ...card })); contradictory[0].heroSelectionLocked = false;
  const otherEntity = known.map(card => ({ ...card })); otherEntity[0].entityId = 999;
  const otherCard = known.map(card => ({ ...card })); otherCard[0].cardId = ids[1];
  for (const different of [contradictory, otherEntity, otherCard]) {
    for (const pair of [[make(known), make(different)], [make(different), make(known)]])
      assert.deepEqual(project(room(), pair).players, [], 'explicit conflicts or different entities/cards remain hidden');
  }
  const newerUnknown = make(unknown); newerUnknown._journal[0].payload.observedAt = '2026-10-22T00:00:02Z';
  assert.ok(project(room(), [make(known), newerUnknown]).players[0].candidates.every(card => !Object.hasOwn(card, 'locked')),
    'old known evidence cannot fill a newer observation’s unknown state');
});

test('UUID-less observations are restricted to authenticated owner/judge and cannot enter shared route', () => {
  const own = projection([fact(1)]); own.gameUuid = null; own.bindings = { 1: 'p1' };
  assert.equal(project(room(), [], { playerId: 'p1', authenticated: true }, [own]).players.length, 1);
  assert.equal(project(room(), [], { isJudge: true, authenticated: true }, [own]).players.length, 1);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2', authenticated: true }, { isJudge: true }])
    assert.deepEqual(project(room(), [], viewer, [own]).players, []);
  assert.deepEqual(project(room(), [own], { playerId: 'p1', authenticated: true }).players, []);
  own.bindings[2] = 'p2'; assert.deepEqual(project(room(), [], { playerId: 'p1', authenticated: true }, [own]).players, []);
});

test('authenticated judge reads each UUID-less owner only; remote events cannot become another owner offer', () => {
  const own = projection([fact(1)]); own.gameUuid = null; own.bindings = { 1: 'p1' };
  const other = projection([fact(1, 'selection_snapshot', {}, {}, 2)], 2); other.gameUuid = null; other.bindings = { 2: 'p2' };
  assert.deepEqual(project(room(), [], { isJudge: true, authenticated: true }, [own, other]).players.map(player => player.playerId), ['p1', 'p2']);
  own._journal[0].payload.data.playerId = 2;
  assert.deepEqual(project(room(), [], { isJudge: true, authenticated: true }, [own]).players, []);
});

test('verified identity, formal participant, current room/round/game, nonhistorical session are mandatory', () => {
  const mutations = [p => p.identity.status = 'pending', p => p.reviewRequired = true,
    p => p.issues.push('identity_mismatch'), p => p.participants[1].fullBattleTag = '别人#1234',
    p => p.roomId = 'elsewhere', p => p.roundNumber--, p => p.gameUuid = 'previous-game',
    p => delete p.roomId, p => p._journal[0].payload.sessionId = 'unbound',
    p => p._journal[0].payload.historical = true, p => p._journal[0].payload.data.playerId = 2,
    p => p._journal[0].payload.data.gameUuid = 'previous-game'];
  for (const mutate of mutations) { const p = projection([fact(1)]); mutate(p); assert.deepEqual(project(room(), [p]).players, [], String(mutate)); }
  const r = room(); r.current.formalCompanion = {}; assert.deepEqual(project(r, [projection([fact(1)])]).players, []);
});

test('final pick stays confirmed when a delayed snapshot arrives; reversed journal insertion has no effect', () => {
  const snapshot = fact(1), selected = fact(2, 'selection_picked', { selected: [{ cardId: ids[1] }] });
  const delayed = fact(3);
  const stream = projection([delayed, selected, snapshot]);
  const result = project(room(), [stream]).players[0];
  assert.equal(result.status, 'selected'); assert.equal(result.selected[0].cardId, ids[1]);
  const old = fact(4, 'selection_snapshot', { choiceId: 2 }, { observedAt: snapshot.payload.observedAt });
  stream._journal.push(old); assert.equal(project(room(), [stream]).players[0].status, 'selected');
});

test('a recruit boundary from any trusted witness suppresses all old offers including a late sequence', () => {
  const owner = projection([fact(1), fact(8)]), other = projection([fact(2, 'round_changed', {}, { gameRound: 1, phase: 'recruit' }, 2)], 2);
  assert.deepEqual(project(room(), [owner, other]).players, []);
  owner._journal.push(fact(3, 'round_changed', {}, { gameRound: 1, phase: 'recruit' }));
  assert.deepEqual(project(room(), [owner]).players, []);
});

test('malformed/missing candidates and picks never imply a complete offer or unobserved chosen hero', () => {
  for (const extra of [{ candidates: ids.slice(0, 3) }, { candidates: [ids[0], ids[0]] },
    { candidates: [ids[0], { cardId: '<img>' }] }, { candidates: [ids[0], 'BG20_HERO_201p'] }, { category: 'discover' }])
    assert.deepEqual(project(room(), [projection([fact(1, 'selection_snapshot', extra)])]).players, []);
  const stream = projection([fact(1), fact(2, 'selection_picked', { selected: [{ cardId: ids[3] }] })]);
  assert.equal(project(room(), [stream]).players[0].status, 'offered');
  stream._journal.push(fact(3, 'selection_picked', { candidates: [], selected: [{ cardId: ids[0] }] }));
  assert.equal(project(room(), [stream]).players[0].status, 'selected');
});

test('conflicting captures at equal observation time remain hidden independent of input order', () => {
  const a = projection([fact(1)]), b = projection([fact(1, 'selection_snapshot', { candidates: ids.slice(2) })]);
  for (const streams of [[a, b], [b, a]]) assert.deepEqual(project(room(), streams).players, []);
});

test('interruptions remove stale offers until a fresh observation and inactive phases/owners stay hidden', () => {
  const stream = projection([fact(1), fact(2, 'session_interrupted')]);
  assert.deepEqual(project(room(), [stream]).players, []);
  stream._journal.push(fact(3)); assert.equal(project(room(), [stream]).players.length, 1);
  for (const phase of ['lobby', 'pick', 'postgame', 'finished']) assert.deepEqual(project({ ...room(), phase }, [stream]).players, []);
  const r = room(); r.players[0].membership = 'inactive'; assert.deepEqual(project(r, [stream]).players, []);
});

test('trinket and dark gift choices project current owner cards and fixed descriptions without enabling arbitrary discovers', () => {
  const choices = [
    ['trinket', ['BG30_MagicItem_301', 'BG30_MagicItem_303'], '永恒肖像'],
    ['dark_gift_discover', ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t10'], '进攻献祭'],
  ];
  const r = room(); r.phase = 'playing';
  for (const [category, candidates, name] of choices) {
    const journal = [fact(1, 'selection_snapshot', { category, candidates: candidates.map(cardId => ({ cardId, text: 'capture lie', name: 'lie' })) }, { gameRound: 6, phase: 'recruit' })];
    const p = projection(journal), result = projectFormalSelectionPreviews(r, [p], { viewer: { playerId: 'p1' }, now });
    assert.equal(result.players[0].category, category); assert.equal(result.players[0].candidates[0].name, name);
    assert.ok(result.players[0].candidates[0].text); assert.doesNotMatch(JSON.stringify(result), /capture lie|session-1/);
    assert.deepEqual(projectFormalHeroSelection(r, [p], { viewer: { playerId: 'p1' }, now }).players, []);
    p._journal[0].payload.data.category = 'discover';
    assert.deepEqual(projectFormalSelectionPreviews(r, [p], { viewer: { playerId: 'p1' }, now }).players, []);
  }
});

test('a combined picked frame preserves first candidates across recruit/combat for browser minimum presentation', () => {
  for (const category of ['hero_selection', 'trinket', 'dark_gift_discover']) {
    const candidates = category === 'hero_selection' ? ids.slice(0, 2)
      : category === 'trinket' ? ['BG30_MagicItem_301', 'BG30_MagicItem_303'] : ['BG36_MidGameEffect_000t', 'BG36_MidGameEffect_000t10'];
    const gameRound = category === 'hero_selection' ? 0 : 6, phase = category === 'hero_selection' ? 'hero_selection' : 'recruit';
    const snapshot = fact(1, 'selection_snapshot', { category, candidates: candidates.map(cardId => ({ cardId })) }, { gameRound, phase });
    const picked = fact(2, 'selection_picked', { category, candidates: [], selected: [{ cardId: candidates[0] }] }, { gameRound, phase });
    const boundary = fact(3, 'round_changed', {}, { gameRound: gameRound || 1, phase: category === 'hero_selection' ? 'recruit' : 'combat' });
    const p = projection([boundary, picked, snapshot]);
    const result = projectFormalSelectionPreviews(room(), [p], { viewer: { playerId: 'p1' }, now }).players[0];
    assert.equal(result.status, 'selected'); assert.equal(result.candidates.length, 2); assert.equal(result.selected.length, 1);
    assert.match(result.selectionKey, /^[a-f0-9]{64}$/);
    const newSession = structuredClone(p); newSession.boundSessionId = 'new-current-session';
    for (const item of newSession._journal) item.payload.sessionId = 'new-current-session';
    assert.notEqual(projectFormalSelectionPreviews(room(), [newSession], { viewer: { playerId: 'p1' }, now }).players[0].selectionKey, result.selectionKey);
  }
});

test('an unconfirmed right-side choice closes at a shared combat boundary, while selection phases and effects are constrained', () => {
  const own = projection([fact(1, 'selection_snapshot', { category: 'trinket', candidates: [{ cardId: 'BG30_MagicItem_301' }] }, { gameRound: 6, phase: 'recruit' })]);
  const other = projection([fact(2, 'round_changed', {}, { gameRound: 6, phase: 'combat' }, 2)], 2);
  assert.deepEqual(projectFormalSelectionPreviews(room(), [own, other], { viewer: { playerId: 'p1' }, now }).players, []);
  const gift = projection([fact(1, 'selection_snapshot', { category: 'dark_gift_discover', candidates: [{ cardId: 'BGS_004',
    darkGifts: ['BG36_MidGameEffect_000t'], effects: [{ kind: 'dark_gift', cardId: '../escape', name: 'fake', text: 'fake' }] }] }, { gameRound: 6, phase: 'recruit' })]);
  const projected = projectFormalSelectionPreviews(room(), [gift], { viewer: { playerId: 'p1' }, now }).players[0];
  assert.equal(projected.candidates[0].effects[0].name, '进攻献祭'); assert.doesNotMatch(JSON.stringify(projected), /fake|escape/);
  gift._journal[0].payload.phase = 'combat';
  assert.deepEqual(projectFormalSelectionPreviews(room(), [gift], { viewer: { playerId: 'p1' }, now }).players, []);
});

test('a reroll snapshot replaces real offers and picked without candidates inherits the latest offers', () => {
  const p = projection([fact(1), fact(2, 'selection_snapshot', { candidates: ids.slice(2).map(cardId => ({ cardId })) }),
    fact(3, 'selection_picked', { candidates: [], selected: [{ cardId: ids[2] }] })]);
  const result = project(room(), [p]).players[0];
  assert.deepEqual(result.candidates.map(card => card.cardId), ids.slice(2));
  assert.equal(result.selected[0].cardId, ids[2]);
});

test('completed choices expire after thirty seconds and cannot replay in a later game round', () => {
  const picked = fact(2, 'selection_picked', { selected: [{ cardId: ids[0] }] });
  const p = projection([fact(1), picked]);
  const run = (offset, journal = p) => projectFormalSelectionPreviews(room(), [journal], { viewer: { playerId: 'p1' },
    now: () => Date.parse(picked.payload.observedAt) + offset });
  assert.equal(run(30000).players.length, 1); assert.equal(run(30001).players.length, 0);
  const future = structuredClone(p); future._journal.push(fact(3, 'round_changed', {}, { gameRound: 10, phase: 'recruit' }));
  assert.deepEqual(run(8000, future).players, []);
  const trinket = projection([fact(1, 'selection_snapshot', { category: 'trinket', candidates: [{ cardId: 'BG30_MagicItem_301' }] }, { gameRound: 6, phase: 'recruit' }),
    fact(2, 'selection_picked', { category: 'trinket', candidates: [], selected: [{ cardId: 'BG30_MagicItem_301' }] }, { gameRound: 6, phase: 'recruit' }),
    fact(3, 'round_changed', {}, { gameRound: 7, phase: 'recruit' })]);
  assert.deepEqual(run(8000, trinket).players, []);
});

test('a real dark-gift selected entity can become golden without rewriting or losing the observed offer', () => {
  const candidates = [{ entityId: 6715, cardId: 'BG36_332' }, { entityId: 6718, cardId: 'BG36_366' },
    { entityId: 6719, cardId: 'BGS_020' }];
  const p = projection([fact(1, 'selection_snapshot', { category: 'dark_gift_discover', candidates }, { gameRound: 8, phase: 'recruit' }),
    fact(2, 'selection_picked', { category: 'dark_gift_discover', candidates,
      selected: [{ entityId: 6715, cardId: 'BG36_332_G' }] }, { gameRound: 8, phase: 'recruit' })]);
  const options = { viewer: { isJudge: true, authenticated: true }, now };
  const result = projectFormalSelectionPreviews(room(), [p], options).players[0];
  assert.equal(result.status, 'selected'); assert.equal(result.selected[0].cardId, 'BG36_332_G');
  assert.deepEqual(result.candidates.map(card => card.cardId), candidates.map(card => card.cardId));
  p._journal[1].payload.data.selected[0].entityId = 9999;
  assert.equal(projectFormalSelectionPreviews(room(), [p], options).players[0].status, 'offered');
  delete p._journal[1].payload.data.selected[0].entityId;
  assert.equal(projectFormalSelectionPreviews(room(), [p], options).players[0].status, 'offered');
});

test('actual three-category card IDs reach authenticated judges through shared and UUID-less own observations', () => {
  const examples = [
    ['hero_selection', ['TB_BaconShop_HERO_75_SKIN_G', 'BG36_HERO_000', 'BG22_HERO_004', 'BG22_HERO_002_SKIN_E'], 0, 'hero_selection'],
    ['trinket', ['BG30_MagicItem_423', 'BG36_MagicItem_403', 'BG30_MagicItem_426', 'BG32_MagicItem_428'], 6, 'recruit'],
    ['dark_gift_discover', ['BG36_101', 'BG36_332', 'BG26_814'], 6, 'recruit'],
  ];
  for (const [category, ids, gameRound, phase] of examples) {
    const p = projection([fact(1, 'selection_snapshot', { category, candidates: ids.map(cardId => ({ cardId })) }, { gameRound, phase })]);
    for (const own of [false, true]) {
      const r = room(); r.phase = 'playing';
      const q = structuredClone(p);
      if (own) { q.gameUuid = null; q.bindings = { 1: 'p1' }; }
      const run = viewer => projectFormalSelectionPreviews(r, own ? [] : [q], {
        ownObservations: own ? [q] : [], viewer: { ...viewer, authenticated: true }, now });
      const offered = run({ isJudge: true }).players[0];
      assert.equal(offered.category, category); assert.equal(offered.candidates.length, ids.length);
      assert.ok(offered.candidates.every(card => card.name && card.imageId));
      assert.deepEqual(run({ playerId: 'p2' }).players, []);
      q._journal.push(fact(2, 'selection_picked', { category, candidates: [], selected: [{ cardId: ids[1] }] }, { gameRound, phase }));
      assert.equal(run({ isJudge: true }).players[0].selected[0].cardId, ids[1]);
      q._journal.push(fact(3, 'session_interrupted', {}, { gameRound, phase }));
      assert.deepEqual(run({ isJudge: true }).players, []);
    }
  }
});
