import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceRosterBindings } from '../../services/ingest/source-roster-bindings.mjs';
import { classifySource, bindGamePlayer } from '../../services/ingest/classification.mjs';

function fixture({ arbitraryNames = false } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, accountId: `a${i}`, fullBattleTag: `Player${i}#1234` }));
  const sources = players.map((_, own) => ({ sourceId: `s${own}`, accountId: `a${own}`, summary: {
    context: { gameUuid: `agent-s${own}`, gameType: 'GT_BATTLEGROUNDS_FRIENDLY', localRole: 'player',
      localPlayerId: own + 1, perspectiveOwner: own + 1, isSpectating: false },
    identities: Object.fromEntries(players.map((player, i) => [i + 1, { playerId: i + 1,
      fullBattleTag: arbitraryNames ? `AnyGameName${i}#5678` : i === 3 ? 'AnotherAccount#5678' : player.fullBattleTag,
      account: { hi: '10', lo: String(100 + i) } }])),
  } }));
  const context = { roomId: 'room', roomRound: 1, gameUuid: 'agent-s0', players,
    sourceGameUuids: Object.fromEntries(sources.map(source => [source.sourceId, source.summary.context.gameUuid])), bindings: {} };
  return { context, sources };
}

test('authenticated website accounts bind all eight arbitrary game names without changing account names', () => {
  const { context, sources } = fixture({ arbitraryNames: true }), before = structuredClone(context);
  const next = sourceRosterBindings(context, sources);
  assert.deepEqual(context, before);
  for (const source of sources) {
    assert.equal(classifySource(next, source).classification, 'player_primary');
    for (let raw = 1; raw <= 8; raw++) assert.equal(bindGamePlayer(next, source.sourceId, source.summary.identities[raw]), `p${raw - 1}`);
  }
  assert.deepEqual(next.players, before.players);
  assert.deepEqual(sourceRosterBindings(next, sources), next);
});

test('game names can repeat and change without changing the physical account fingerprint or self seat', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  for (const source of sources) for (const row of Object.values(source.summary.identities)) row.fullBattleTag = 'SameDisplayName#1234';
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s3[4], 'p3');
  assert(sources.every(source => classifySource(next, source).eligible));
});

for (const defect of ['unpaired', 'unknown_owner', 'spectator', 'wrong_owner', 'incomplete', 'wrong_game', 'other_mode', 'unknown_raw_other_mode', 'type_conflict', 'binding_conflict', 'missing_account']) {
  test(`self binding still requires authenticated explicit player proof: ${defect}`, () => {
    const { context, sources } = fixture(), own = sources[3];
    if (defect === 'unpaired') own.accountId = 'outsider';
    if (defect === 'unknown_owner') own.summary.context.perspectiveOwner = null;
    if (defect === 'spectator') own.summary.context.localRole = 'spectator';
    if (defect === 'wrong_owner') own.summary.context.perspectiveOwner = 2;
    if (defect === 'incomplete') delete own.summary.identities[8];
    if (defect === 'wrong_game') own.summary.context.gameUuid = 'another-game';
    if (['other_mode', 'unknown_raw_other_mode', 'type_conflict', 'binding_conflict'].includes(defect))
      own.summary.game = { gameType: 'GT_BATTLEGROUNDS_FRIENDLY' };
    if (defect === 'other_mode') own.summary.context.gameType = 'GT_RANKED';
    if (defect === 'unknown_raw_other_mode') {
      own.summary.context.gameTypeRaw = 'unknown'; own.summary.context.gameType = 'GT_RANKED';
    }
    if (defect === 'type_conflict') own.summary.context.gameTypeConflict = true;
    if (defect === 'binding_conflict') own.summary.context.bindingConflict = true;
    if (defect === 'missing_account') delete own.summary.identities[4].account;
    const next = sourceRosterBindings(context, sources);
    assert.notEqual(next.bindings?.s3?.[4], 'p3');
    assert.notEqual(classifySource(next, own).classification, 'player_primary');
  });
}

test('exact names supplement members lacking companions but never take an authenticated seat', () => {
  const { context, sources } = fixture();
  const next = sourceRosterBindings(context, [sources[0], sources[3]]);
  assert.equal(next.bindings.s0[4], 'p3');
  assert.equal(next.bindings.s0[8], 'p7');
  sources[0].summary.identities[2].fullBattleTag = context.players[3].fullBattleTag;
  const conflict = sourceRosterBindings(context, [sources[0], sources[3]]);
  assert.equal(conflict.bindings.s0[2], undefined, 'an observed name cannot borrow a proved seat');
});

test('a different physical lobby cannot borrow website self bindings, even with all eight matching names', () => {
  const { context, sources } = fixture();
  sources[2].summary.identities[4].account.lo = '999';
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s2, undefined);
  assert.equal(classifySource(next, sources[2]).eligible, false);
  assert.equal(next.bindings.s1[4], 'p3');
});

test('absent canonical own view does not choose another physical lobby as the anchor', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  assert.equal(sourceRosterBindings(context, sources.slice(1)), context);
});

test('a game account claimed by two website accounts cannot acquire a self binding', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  context.players.forEach((player, index) => { player.gamePlayerId = index + 1; });
  sources[3].summary.context.localPlayerId = 3; sources[3].summary.context.perspectiveOwner = 3;
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s2[3], undefined);
  assert.equal(next.bindings.s3[3], undefined);
  assert.equal(classifySource(next, sources[2]).eligible, false);
  assert.equal(classifySource(next, sources[3]).eligible, false);
});

test('several spectators corroborate the same room target with separate view IDs and cannot become primary', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  const viewers = [10, 20].map(start => {
    const source = structuredClone(sources[2]); source.transportCaptureId = 's2'; source.sourceId = `s2@${start}`;
    source.summary.context.localRole = 'spectator'; source.summary.context.localPlayerId = null;
    source.summary.context.isSpectating = true; source.summary.context.perspectiveOwner = 4;
    context.sourceGameUuids[source.sourceId] = 'agent-s2';
    return source;
  });
  const next = sourceRosterBindings(context, [...sources, ...viewers]);
  for (const viewer of viewers) {
    const classification = classifySource(next, viewer);
    assert.equal(classification.classification, 'spectator_corroboration');
    assert.equal(classification.perspectiveOwner, 'p3');
  }
  viewers[0].summary.context.perspectiveOwner = 99;
  assert.equal(classifySource(next, viewers[0]).eligible, false, 'an unbound target cannot contribute');
  viewers[1].summary.identities[8].account.lo = '9999';
  assert.equal(classifySource(next, viewers[1]).eligible, false, 'another watched lobby cannot reuse the capture UUID');
});

test('conflicting existing source bindings isolate that source instead of overwriting its assignment', () => {
  const { context, sources } = fixture();
  context.bindings.s0 = { 4: 'p5' };
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s0[4], 'p5');
  assert.equal(classifySource(next, sources[0]).eligible, false);
  assert.equal(next.bindings.s2[4], 'p3');
});

test('an original explicit self context keeps its account binding after a spectator switch without changing current role', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  for (const source of sources) {
    source.summary.selfContexts = [{ ...source.summary.context, observedSeq: 10 }];
    source.summary.context = { ...source.summary.context, localRole: 'spectator', localPlayerId: null,
      perspectiveOwner: 2, isSpectating: true };
  }
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s0[1], 'p0');
  assert.equal(next.bindings.s3[4], 'p3');
  for (const source of sources) assert.equal(classifySource(next, source).classification, 'spectator_corroboration');
  const unknown = structuredClone(sources[0]); delete unknown.summary.selfContexts;
  assert.equal(sourceRosterBindings(context, [unknown]), context, 'spectator context alone never establishes the canonical self account');
});

test('self contexts of two different game accounts in one view cannot silently choose an owner', () => {
  const { context, sources } = fixture({ arbitraryNames: true }), own = sources[3];
  own.summary.selfContexts = [{ ...own.summary.context, observedSeq: 10 },
    { ...own.summary.context, localPlayerId: 5, perspectiveOwner: 5, observedSeq: 20 }];
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s3[4], undefined);
  assert.notEqual(classifySource(next, own).classification, 'player_primary');
});

test('an inherited player context on a new view cannot fabricate an authenticated self account', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  sources[0].summary.selfContexts = [];
  assert.equal(sourceRosterBindings(context, sources), context,
    'the canonical transport source must prove its own account in this physical game');
  sources[0].summary.selfContexts = [{ ...sources[0].summary.context, observedSeq: 10 }];
  sources[3].summary.selfContexts = [];
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s3[4], undefined, 'other sources cannot inherit a proof from the previous game');
  assert.notEqual(classifySource(next, sources[3]).classification, 'player_primary');
});

test('a spectator-entry context reset cannot revoke the original physical game and its explicit self bindings', () => {
  const { context, sources } = fixture({ arbitraryNames: true });
  for (const index of [0, 3]) {
    const summary = sources[index].summary;
    summary.selfContexts = [{ ...summary.context, observedSeq: 10 }];
    summary.game = { gameType: 'GT_BATTLEGROUNDS_FRIENDLY', startSeq: 1 };
    summary.context = { ...summary.context, gameType: null, localPlayerId: null,
      localRole: 'spectator', perspectiveOwner: null, isSpectating: true };
  }
  const next = sourceRosterBindings(context, sources);
  assert.equal(next.bindings.s0[1], 'p0', 'the canonical own view keeps its physical match anchor');
  assert.equal(next.bindings.s3[4], 'p3', 'the source keeps its own earlier event-time account binding');
  for (const index of [0, 3]) {
    assert.equal(classifySource(next, sources[index]).reason, 'unconfirmed_context');
    const source = sources[index];
    assert.equal(classifySource(next, { ...source, summary: { ...source.summary,
      context: source.summary.selfContexts[0] } }).classification, 'player_primary',
    'only the original explicit player interval retains its own authority');
  }
});
