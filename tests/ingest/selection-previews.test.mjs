import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSelectionReport, selectionsRevision, selectionsSignature, projectRoomSelections } from '../../lib/ingest-selection-previews.mjs';
import { createIngestCompanionPresence } from '../../lib/ingest-companion-state.mjs';

const now = Date.parse('2026-10-28T01:00:10Z');
const room = () => ({ id: 'r1', phase: 'pregame', roundNumber: 2, players: [1, 2].map(n => ({
  id: `p${n}`, seat: n, name: `选手${n}#100${n}`, accountId: `a${n}`, membership: 'active' })), current: {} });
const event = (extra = {}, data = {}) => ({ kind: 'selection_snapshot', eventId: 'event-1', sequence: 1,
  sessionId: 'session-1', gameRound: 0, phase: 'hero_selection', observedAt: '2026-10-28T01:00:01Z',
  ...extra, data: { category: 'hero_selection', playerId: 1, choiceId: 1,
    candidates: ['BG20_HERO_201', 'BG35_HERO_001'].map(cardId => ({ cardId })), selected: [], ...data } });
const report = (...events) => ({ schema: 1, revision: 'selection-1', events: events.length ? events : [event()] });

test('selection reports are cloned, signed by content, and malformed events reject the whole report', () => {
  const raw = report(), clean = sanitizeSelectionReport(raw, now);
  assert.equal(clean.receivedAt, now); assert.equal(clean.revision, 'selection-1');
  raw.events[0].data.candidates[0].cardId = 'BG20_HERO_100';
  assert.equal(clean.events[0].data.candidates[0].cardId, 'BG20_HERO_201');
  assert.equal(selectionsSignature(clean), selectionsSignature({ ...clean, receivedAt: now + 10 }));
  assert.notEqual(selectionsSignature(clean), selectionsSignature(sanitizeSelectionReport(raw, now)));
  assert.equal(selectionsSignature(null), '');
  assert.equal(selectionsRevision({ revision: 'bad/value' }), null);
  const mutations = [r => r.schema++, r => r.events = Array(17).fill(event()),
    r => r.events[0].kind = 'board_state', r => r.events[0].eventId = '', r => r.events[0].sequence = 0,
    r => r.events[0].sessionId = '', r => r.events[0].gameRound = 101, r => r.events[0].phase = '',
    r => r.events[0].observedAt = 'invalid', r => r.events[0].historical = true,
    r => r.events[0].data.playerId = 0, r => r.events[0].data.category = 'arbitrary',
    r => r.events[0].data.candidates = [{ cardId: '../escape' }], r => r.events[0].data.selected = {},
    r => r.events[0].data.choiceId = -1, r => r.events.push(event({ sequence: 2 }, { candidates: null })),
    r => r.events.push(event({ kind: 'selection_picked', sequence: 2 }, { selected: ['BG20_HERO_201', 'BG35_HERO_001'] }))];
  for (const mutate of mutations) { const r = report(); mutate(r); assert.equal(sanitizeSelectionReport(r, now), null, String(mutate)); }
  assert.equal(sanitizeSelectionReport({ schema: 1, events: [] }, now), null);
  assert.equal(sanitizeSelectionReport(null, now), null);
});

test('empty chosen or partial packets are valid observations and do not discard the preceding offer', () => {
  const raw = report(event(), event({ kind: 'selection_picked', eventId: 'empty-confirmation', sequence: 2 }, { selected: [] }));
  const clean = sanitizeSelectionReport(raw, now);
  assert.equal(clean.events.length, 2);
  const result = projectRoomSelections(room(), [{ playerId: 'p1', selections: clean }], { playerId: 'p1' }, now);
  assert.equal(result.players.length, 1); assert.equal(result.players[0].status, 'offered');
});

test('generic discovers become Finley powers or Denathrius rewards only for uniform candidates', () => {
  const power = event({}, { category: 'discover', candidates: ['TB_BaconShop_HP_001', 'TB_BaconShop_HP_049'].map(cardId => ({ cardId })) });
  const reward = event({ gameRound: 1, phase: 'recruit' }, { category: 'discover', candidates: [{ cardId: 'BG24_Reward_001' }] });
  const cleaned = sanitizeSelectionReport(report(power, reward), now);
  assert.deepEqual(cleaned.events.map(e => e.data.category), ['hero_power', 'quest_reward']);
  power.data.candidates.push({ cardId: 'BG24_Reward_001' });
  assert.equal(sanitizeSelectionReport(report(power), now).events[0].data.category, 'discover');
  for (const e of cleaned.events) {
    const choices = projectRoomSelections(room(), [{ playerId: 'p1', selections: { ...cleaned, events: [e] } }], { playerId: 'p1' }, now);
    assert.deepEqual(choices.players.map(p => p.category), [e.data.category]);
  }
  for (const [cardId, category, stage] of [['TB_BaconShop_HP_001', 'hero_power', {}],
    ['BG24_Reward_107', 'quest_reward', { gameRound: 1, phase: 'recruit' }]]) {
    const picked = sanitizeSelectionReport(report(event({ kind: 'selection_picked', ...stage },
      { category: 'discover', candidates: [], selected: [cardId] })), now);
    assert.equal(picked.events[0].data.category, category);
    assert.equal(projectRoomSelections(room(), [{ playerId: 'p1', selections: picked }], { playerId: 'p1' }, now).players[0].status, 'selected');
  }
});

test('judge sees all seated owners, players only themselves, spectators and inactive seats see no choices', () => {
  const r = room(), clean = sanitizeSelectionReport(report(), now);
  const reports = [1, 2].map(n => ({ playerId: `p${n}`, selections: clean }));
  assert.deepEqual(projectRoomSelections(r, reports, { isJudge: true }, now).players.map(p => p.playerId), ['p1', 'p2']);
  for (const playerId of ['p1', 'p2'])
    assert.deepEqual(projectRoomSelections(r, reports, { playerId }, now).players.map(p => p.playerId), [playerId]);
  for (const viewer of [{}, { playerId: 'spectator' }, { role: 'judge' }])
    assert.deepEqual(projectRoomSelections(r, reports, viewer, now).players, []);
  r.players[0].membership = 'inactive';
  assert.deepEqual(projectRoomSelections(r, reports, { playerId: 'p1' }, now).players, []);
  assert.doesNotMatch(JSON.stringify(projectRoomSelections(r, reports, { isJudge: true }, now)), /session-1|event-1|accountId/);
});

test('presence retains omitted reports and echoes, clears null/invalid, room/seat/round changes and offline', () => {
  let time = now;
  const r = room(), rooms = { [r.id]: r }, presence = createIngestCompanionPresence({ rooms: () => rooms, now: () => time, ttlMs: 20 });
  const heartbeat = (extra = {}) => presence.record({ deviceId: 'device', account: { id: 'a1', name: r.players[0].name },
    resolution: { webState: { state: 'in_room', roomId: r.id, playerId: 'p1' } }, ...extra });
  const acknowledge = () => presence.acknowledge(r.id, presence.version(r.id));
  heartbeat({ selections: report() }); acknowledge();
  assert.equal(presence.selectionsRevision('device'), 'selection-1');
  assert.equal(presence.selections(r.id).length, 1);
  assert.deepEqual(heartbeat(), []);
  assert.equal(presence.selectionsRevision('device'), 'selection-1');
  const updated = report(); updated.events[0].data.candidates[0].cardId = 'BG20_HERO_100';
  assert.deepEqual(heartbeat({ selections: updated }), [r.id], 'same event id, changed offers publish'); acknowledge();
  assert.deepEqual(heartbeat({ selections: null }), [r.id]); acknowledge();
  assert.equal(presence.selectionsRevision('device'), null); assert.deepEqual(presence.selections(r.id), []);
  heartbeat({ selections: { ...report(), schema: 9 } }); acknowledge();
  assert.equal(presence.selectionsRevision('device'), 'selection-1'); assert.deepEqual(presence.selections(r.id), []);
  heartbeat({ selections: report() }); acknowledge();
  r.players[0].seat = 3; heartbeat(); acknowledge();
  assert.deepEqual(presence.selections(r.id), []); assert.equal(presence.selectionsRevision('device'), null, 'move_seat retains playerId');
  heartbeat({ selections: report() }); acknowledge();
  r.roundNumber++; heartbeat(); acknowledge();
  assert.deepEqual(presence.selections(r.id), []); assert.equal(presence.selectionsRevision('device'), null);
  heartbeat({ selections: report() }); acknowledge();
  heartbeat({ resolution: { webState: { state: 'in_room', roomId: r.id, playerId: 'p2' } }, account: { id: 'a2' } }); acknowledge();
  assert.deepEqual(presence.selections(r.id), []); assert.equal(presence.selectionsRevision('device'), null);
  heartbeat({ selections: report() }); acknowledge();
  heartbeat({ resolution: { webState: { state: 'paired_idle' } } }); acknowledge();
  assert.deepEqual(presence.selections(r.id), []); assert.equal(presence.selectionsRevision('device'), null);
  heartbeat({ resolution: { webState: { state: 'paired_idle' } }, selections: report() });
  assert.equal(presence.selectionsRevision('device'), 'selection-1');
  heartbeat(); acknowledge();
  assert.equal(presence.selectionsRevision('device'), null, 'entering a room must request a fresh report even after an idle echo');
  assert.deepEqual(presence.selections(r.id), []);
  heartbeat({ selections: report(), account: { id: 'stranger', name: r.players[0].name } }); acknowledge();
  assert.deepEqual(presence.selections(r.id), [], 'matching name cannot replace account ownership');
  heartbeat({ selections: report() }); acknowledge();
  time += 20; assert.deepEqual(presence.expire(), [r.id]);
  assert.deepEqual(presence.selections(r.id), []); assert.equal(presence.selectionsRevision('device'), null);
  heartbeat(); assert.deepEqual(presence.selections(r.id), []);
});

test('a chosen quest shows its target, reward and progress for the rest of the game', () => {
  const quest = (cardId, progress, total, completed = false) => ({ cardId, entityId: cardId.endsWith('314') ? 315 : 317,
    quest: { progress, total, rewardCardId: 'BG24_Reward_350', rewardDbId: 95867, completed } });
  const offer = event({ gameRound: 1, phase: 'recruit' }, { category: 'quest', choiceId: 2,
    candidates: [quest('BG24_Quest_313', 0, 6), quest('BG24_Quest_314', 0, 45)] });
  const pick = (sequence, gameRound, phase, progress, completed) => event({ kind: 'selection_picked', eventId: `pick-${sequence}`, sequence,
    gameRound, phase, observedAt: '2026-10-28T01:00:05Z' }, { category: 'quest', choiceId: 2,
    candidates: offer.data.candidates, selected: [quest('BG24_Quest_314', progress, 45, completed)] });
  const project = (...events) => projectRoomSelections(room(), [{ playerId: 'p1', selections: sanitizeSelectionReport(report(...events), now) }],
    { playerId: 'p1' }, now + 3600_000).players;
  const [offered] = projectRoomSelections(room(), [{ playerId: 'p1', selections: sanitizeSelectionReport(report(offer), now) }], { playerId: 'p1' }, now).players;
  assert.equal(offered.category, 'quest');
  assert.deepEqual(offered.candidates.map(card => card.text), ['任务：购买6个随从。', '任务：将45张牌置入你的手牌。']);
  assert.equal(offered.candidates[1].quest.reward.name, '偷来的神灯');
  const early = project(offer, pick(2, 1, 'recruit', 0));
  const [later] = project(offer, pick(2, 1, 'recruit', 0), pick(3, 7, 'combat', 30));
  assert.equal(later.status, 'selected');
  assert.deepEqual([later.gameRound, later.selectionKey], [1, early[0].selectionKey], 'the same choice, an hour later, in combat');
  assert.deepEqual({ progress: later.selected[0].quest.progress, total: later.selected[0].quest.total }, { progress: 30, total: 45 });
  assert.equal(project(offer, pick(3, 8, 'recruit', 45, true))[0].selected[0].quest.completed, true);
  // A companion before 0.1.30 reports the choice as a generic discover.
  const legacy = event({ gameRound: 1, phase: 'recruit' }, { category: 'discover', candidates: [{ cardId: 'BG24_Quest_313' }, { cardId: 'BG24_Quest_314' }] });
  assert.equal(sanitizeSelectionReport(report(legacy), now).events[0].data.category, 'quest');
});
