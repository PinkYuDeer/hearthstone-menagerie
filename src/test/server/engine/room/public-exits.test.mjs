import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { setup, room, command, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

const actors = ['judge', 'player-A', 'player-B', 'player-C', 'player-D', null];
const phases = ['pregame', 'playing', 'postgame', 'settlement'];
const byId = (rows, id) => rows.find(row => row.id === id);
const factScope = { roomId: 'room', roomRound: 1, attemptId: null };
const end = { authority: 'human', scope: factScope, gameRound: 20, evidenceDigest: 'private-end-digest',
  decision: 'withdraw', note: 'private judge decision', reviewedAt: at, reviewedBy: { role: 'judge', id: 'J' } };
const ownUpdate = { id: 'own-update', kind: 'request_revision', createdAt: at,
  payload: { gameRounds: [10, 12, 14], tribes: ['野兽'] }, previousPayload: { tribes: ['机械'] }, note: 'own original audit' };
function skill(id, animal, playerId, payload, god = false) {
  return { declaration: submittedUse({ id, playerId, animalKey: animal, payload, submittedAt: at,
    ...(god ? { actorType: 'god', ownerId: 'GOD' } : {}) }),
  review: { id, status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, judgeUpdates: [] },
  execution: { id, replies: [] } };
}
function formalInput() {
  return { enabled: true, version: 2, roomRound: 1, gameUuid: 'private-game-id',
    gameClock: { gameRound: 10, phase: 'recruit', evidenceFactId: 'private-clock-proof', unknownProof: 'defensive' },
    gameNames: { A: { gameName: 'Game A', evidenceFactId: 'name-proof-A' }, B: { gameName: 'Game B', evidenceFactId: 'name-proof-B' } },
    rosterStatus: { gameRound: 10, observedAt: at, players: [
      { playerId: 'A', health: 30, armor: 2 }, { playerId: 'B', heroCardId: 'HERO_B', health: 27, armor: 7, gameRank: 2, unknownProof: 'defensive' }] },
    battles: { A: { playerId: 'A', gameRound: 10, opponentPlayerId: 'B', damage: 3 },
      B: { playerId: 'B', gameRound: 10, opponentPlayerId: 'A', damage: 4, evidenceRefs: ['private-battle-proof'] } },
    coinCaps: [{ playerId: 'A', coinCap: 101, gameRound: 20, final: true, state: 'known', source: 'owner', evidenceFactId: 'coin-proof' },
      { playerId: 'B', coinCap: 77, gameRound: 20, final: true, state: 'known', source: 'owner' }],
    gameOver: { at, localPlayerId: 'A', placement: 1, simulated: false, evidenceFactId: 'private-end-proof' },
    actualBattles: { raw: { evidenceRefs: ['private-raw-battle'] } },
    gameClockBinding: { roomRound: 1, gameUuid: 'private-game-id', snapshotDigest: 'private-binding',
      refs: [{ sourceId: 'private-clock-source', seq: 1, eventId: 'private-clock-event', intervalId: 'private-clock-interval' }] },
    gameClockRevision: 1,
    ingest: { sources: ['private-source'] } };
}
function input(phase, observationRepository) {
  const value = room({ phase }); value.roster.god = { id: 'GOD', name: 'Judge' };
  value.current.records.draft.godAnimalKey = 'peacock'; value.current.records.draft.godChosenAt = at;
  value.current.records.decisions.godBinding = { playerId: 'C', gameRound: 8, alivePlayerIds: ids, actor: 'J', at, operationId: 'private-bind-operation' };
  Object.assign(value, observationInputRoom(value, { scope: { roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: 'private-game-id' }, formal: formalInput() }, observationRepository));
  value.roster = { ...value.roster, formerPlayers: [{ id: 'OLD', name: 'Former',
    gameNameDisplay: { mode: 'game', gameName: 'Old game', evidenceFactId: 'former-choice' } }] };
  value.current.records.draft.picks = { A: 'peacock', E: 'cat' };
  const declarations = [skill('own-use', 'peacock', 'A', { gameRounds: [10, 12, 14], tribes: ['野兽'] }),
    skill('god-use', 'peacock', 'C', { gameRounds: [10, 12, 14], tribes: ['机械'] }, true),
    skill('cat-use', 'cat', 'E', { gameRound: 1, effectiveRound: 2 })];
  setDeclarations(value, { uses: declarations.map(row => row.declaration), reviews: declarations.map(row => row.review), executions: declarations.map(row => row.execution) });
  value.current.records.facts.physicalPlacements = [...ids];
  for (const [index, playerId] of ids.entries()) physicalFact(value, 'placement.final', { playerId }, { rank: index + 1 }, `place:${playerId}`);
  physicalFact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  value.meta.discardedAttempts = [{ attemptId: 'old', current: { records: { decisions: { ...createDecisionRecords(), earlyEndDecision: structuredClone(end) }, declarations: createDeclarationRecords(), draft: createDraftRecords(), facts: createFactRecords() } } }];
  return value;
}
function fixture(phase = 'playing') {
  const delivery = Symbol('delivery'), observationRepository = createObservationRepository();
  const write = command('record_public_exit_inputs', { recordPaths: ['current.records.decisions.earlyEndDecision', 'current.records.decisions.earlyEndHistory',
    'current.records.decisions.earlyEndGeneration', 'current.records.observations.sources', 'current.records.facts.entries', 'current.records.facts.settlementClaims', 'current.records.decisions.reportReviews',
    'current.records.receipts.declarationReceipts', 'current.records.decisions.declarationReviews', 'current.records.decisions.scoreNotes', 'players'], write: (previous, _payload, ctx) => {
    const skills = structuredClone(previous.current.records.receipts.declarationReceipts), own = byId(skills, 'own-use');
    const reviews = structuredClone(previous.current.records.decisions.declarationReviews);
    byId(reviews, 'own-use').judgeUpdates = [structuredClone(ownUpdate)];
    byId(skills, 'cat-use').replies = ['B', 'D', null].map(playerId => ({ id: `cat-reply:${playerId ?? 'judge'}`, playerId,
      role: playerId ? 'player' : 'judge', note: `cat-note:${playerId}`, createdAt: at, evidenceRevision: 0, evidenceForIds: ['B'],
      attachments: [{ id: `cat-shot:${playerId ?? 'judge'}`, requestId: 'cat-use', uploadedBy: { role: playerId ? 'player' : 'judge', playerId } }] }));
    own.replies = ['A', 'B'].map(playerId => ({ id: `reply:${playerId}`, playerId, role: 'player', note: `private-note:${playerId}`, createdAt: at,
      attachments: [{ id: `shot:${playerId}`, requestId: own.id, url: `/attachments/${playerId}`, uploadedBy: { role: 'player', playerId } }] }));
    const facts = structuredClone(previous.current.records.facts.entries);
    facts.push({ id: 'manual-clock', kind: 'game.clock', key: {}, value: { gameRound: 10, phase: 'recruit' },
      status: 'accepted', authority: 'human', scope: factScope, version: 1, createdAt: at, history: [{ note: 'manual history' }] });
    const settlement = { id: 'supplement', schema: 1, source: 'player_supplement', roundNumber: 1, rulesVersion: '1013',
      submitter: { playerId: 'A', role: 'player', name: 'A' }, fact: { type: 'health_loss', subjectId: 'A', targetId: 'B', gameRound: 4, value: 1, occurrence: 1, note: 'actual measured loss' },
      version: 2, createdAt: at, updatedAt: at,
      history: [{ id: 'supplement-history-1', kind: 'rejected', actor: { role: 'judge', name: 'Judge', playerId: null }, at,
        note: 'old private review', version: 1,
        fact: { type: 'health_loss', subjectId: 'A', targetId: 'B', gameRound: 4, value: 99, occurrence: 1, note: 'private-old-rejected' } }] };
    const settlementReview = { id: settlement.id, status: 'approved',
      review: { actor: { role: 'judge', name: 'Judge', playerId: null }, at, note: 'current approved', factVersion: 2 },
      history: [{ id: 'supplement-history-1', status: 'rejected',
        review: { actor: { role: 'judge', name: 'Judge', playerId: null }, at, note: 'old private review', factVersion: 1 } }] };
    const scope = previous.current.records.observations.scope;
    const earlyObservation = ctx.observationSources.stage({ kind: 'legacy_automatic', payload: { scope, field: 'earlyGameEndObservations', value: { scope, knownRound: 20, sourceId: 'private-observation' } } });
    const originals = [...previous.current.records.observations.sources.filter(reference => reference.kind !== 'source_inputs'
      || ctx.observationSources.resolve(reference).payload.owner.kind !== 'conversion'), earlyObservation];
    const sourceInputs = ctx.observationSources.stage(decodeLegacySourceSet({ scope, sources: originals,
      resolve: reference => ctx.observationSources.resolve(reference) }));
    return { patch: { 'current.records.decisions.earlyEndDecision': structuredClone(end), 'current.records.decisions.earlyEndHistory': [{ ...end, note: 'old manual decision' }],
      'current.records.decisions.earlyEndGeneration': 2, 'current.records.observations.sources': [...originals, sourceInputs],
      'current.records.facts.entries': facts, 'current.records.facts.settlementClaims': [settlement],
      'current.records.decisions.reportReviews': { ...previous.current.records.decisions.reportReviews, settlementClaims: [settlementReview] },
      'current.records.receipts.declarationReceipts': skills, 'current.records.decisions.declarationReviews': reviews,
      'current.records.decisions.scoreNotes': { A: 'canonical note' }, players: previous.players.map(player => player.id === 'A' ? { ...player,
        gameNameDisplay: { mode: 'game', gameName: 'Game A', evidenceFactId: 'name-proof-A' } } : player) } };
  } });
  const deliver = command('deliver_public_exit', { authority: ['capability:delivery'], recordPaths: [], receipts: true,
    write: previous => ({ receipts: Object.values(previous.current.obligations).filter(row => row.useId === 'cat-use'
      && row.kind === 'notify' && row.audience.includes('B')).map(({ key, digest, generation, kind }) => ({ key, digest, generation, kind })) }) });
  const f = setup([write, deliver], { capabilities: { delivery }, observationRepository }, input(phase, observationRepository));
  f.act('record_public_exit_inputs', { operationId: 'public-exit-record-operation' });
  f.act('deliver_public_exit', {}, null, delivery); f.calls.length = 0;
  const state = f.engine.roomState('room');
  assert.ok(Object.values(state.current.obligations).some(row => row.useId === 'cat-use' && row.kind === 'notify'
    && row.state === 'completed' && row.audience.includes('B')), 'the collaborator has a genuine delivered canonical notification');
  return f;
}
const identity = token => token?.startsWith('player-') ? token.slice(7) : null;
function immutableQueries(f, check) {
  const before = f.engine.checkpoint();
  for (const token of actors) check(f.engine.getRoom('room', token), token, before.rooms.room);
  assert.equal(f.calls.length, 0, 'public queries do not derive'); assert.deepEqual(f.engine.checkpoint(), before);
}

for (const phase of phases) for (const token of ['player-D', null])
  test(`ROOM3 direct ${phase}/${token ?? 'anonymous'}: raw manual decision and history stay private before any judge assertion`, () => {
    const f = fixture(phase), before = f.engine.serialize(), dto = f.engine.getRoom('room', token);
    assert.equal(dto.current.manualEarlyGameEnd, undefined); assert.equal(dto.current.manualEarlyGameEndHistory, undefined);
    assert.equal(f.calls.length, 0); assert.deepEqual(f.engine.serialize(), before);
  });
for (const token of ['player-D', null])
  test(`ROOM3 direct confirmed/${token ?? 'anonymous'}: a real archived reference does not disclose the judge input`, () => {
    const f = fixture('settlement'), saved = f.engine.checkpoint();
    saved.rooms.room.games.push({ ...structuredClone(saved.rooms.room.current), number: 1, confirmedAt: at });
    f.engine.restore(saved); f.calls.length = 0;
    const before = f.engine.serialize(), dto = f.engine.getRoom('room', token);
    for (const section of [dto.current, dto.rounds[0]]) {
      assert.equal(section.manualEarlyGameEnd, undefined); assert.equal(section.manualEarlyGameEndHistory, undefined);
    }
    assert.equal(f.calls.length, 0); assert.deepEqual(f.engine.serialize(), before);
  });

for (const phase of phases) {
  test(`public exits ${phase}: six identities keep manual end judge-only and canonical facts/forms judge-visible`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token, raw) => {
      if (token === 'judge') {
        assert.deepEqual(dto.current.manualEarlyGameEnd, raw.current.records.decisions.earlyEndDecision);
        assert.deepEqual(dto.current.manualEarlyGameEndHistory, raw.current.records.decisions.earlyEndHistory);
        assert.deepEqual(dto.current.ruleFacts, raw.current.records.facts.entries);
        assert.deepEqual(dto.ruleFactForms.map(row => row.kind), FACT_DEFINITIONS.filter(row => row.manual).map(row => row.kind));
      } else {
        assert.equal(dto.current.manualEarlyGameEnd, undefined); assert.equal(dto.current.manualEarlyGameEndHistory, undefined);
        assert.deepEqual(dto.current.ruleFacts, []); assert.deepEqual(dto.ruleFactForms, []);
      }
      for (const field of ['manualEarlyGameEndGeneration', 'earlyGameEndObservations', 'ingestFactPool', 'ruleFactOperations', 'obligationRecords', 'obligations'])
        assert.equal(dto.current[field], undefined);
      assert.equal(dto.betaGameAttempts, undefined); assert.equal(dto.operations, undefined);
    });
  });
  test(`public exits ${phase}: supplement author/judge audit stays full while approved others receive only current selected fact`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token, raw) => {
      const own = token === 'judge' || token === 'player-A', revealed = phase === 'settlement';
      if (own) { assert.deepEqual(dto.current.settlementFacts[0].history, [{ ...raw.current.records.facts.settlementClaims[0].history[0],
        ...raw.current.records.decisions.reportReviews.settlementClaims[0].history[0] }]); assert.equal(dto.current.settlementFacts[0].visibility, 'full'); }
      else if (revealed) {
        const fact = dto.current.settlementFacts[0]; assert.equal(fact.visibility, 'confirmed'); assert.equal(fact.history, undefined);
        assert.deepEqual(fact.fact, raw.current.records.facts.settlementClaims[0].fact); assert.deepEqual(fact.review, raw.current.records.decisions.reportReviews.settlementClaims[0].review);
      } else assert.deepEqual(dto.current.settlementFacts, []);
    });
  });
  test(`public exits ${phase}: formal raw proof is omitted, true game status and owner-only coin/name evidence remain usable`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token) => {
      const formal = dto.formalCompanion, playerId = identity(token);
      for (const field of ['gameUuid', 'ingest', 'gameClockBinding', 'actualBattles', 'leaderboards', 'healthRounds', 'heroRounds', 'roundStartPlaces'])
        assert.equal(formal[field], undefined);
      assert.equal(formal.gameObserved, true); assert.deepEqual(formal.gameClock, { gameRound: 10, phase: 'recruit' });
      assert.deepEqual(formal.gameOver, { at, localPlayerId: 'A', placement: 1, simulated: false });
      for (const [id, name] of Object.entries(formal.gameNames)) assert.deepEqual(name,
        { gameName: `Game ${id}`, ...(id === playerId ? { evidenceFactId: `name-proof-${id}` } : {}) });
      assert.deepEqual(formal.coinCaps.map(row => row.playerId), token === 'judge' ? ['A', 'B'] : ['A', 'B'].filter(id => id === playerId));
      for (const row of formal.coinCaps) assert.equal(row.evidenceFactId, undefined);
    });
  });
  test(`public exits ${phase}: game display preference belongs only to the real player and nonGod owner keeps original judgeUpdates`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token) => {
      const person = byId(dto.players, 'A'); assert.equal(person.displayName, 'Game A');
      assert.deepEqual(person.gameNameDisplay, token === 'player-A' ? { mode: 'game', gameName: 'Game A', evidenceFactId: 'name-proof-A' } : undefined);
      assert.equal(dto.formerPlayers[0].gameNameDisplay.evidenceFactId, 'former-choice', 'former roster follows the original unchanged display contract');
      const updates = byId(dto.current.skills, 'own-use').judgeUpdates;
      assert.deepEqual(updates, token === 'judge' || token === 'player-A' ? [ownUpdate] : phase === 'settlement' ? [] : undefined);
      if (token !== 'judge' && phase === 'settlement') {
        assert.equal(dto.current.god.manualBinding, undefined); assert.equal(dto.current.god.boundPlayerId, 'C');
        assert.equal(dto.current.god.effectStartRound, 9);
      }
      if (token === 'judge') assert.equal(dto.current.god.manualBinding.operationId, 'private-bind-operation');
    });
  });
}
for (const phase of phases)
  test(`public exits ${phase}: delivered collaborator sees only self uploads and private work never makes global readiness true`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token, raw) => {
      const use = byId(dto.current.skills, 'cat-use');
      assert.deepEqual((use.replies ?? []).map(reply => reply.id), token === 'judge' ? ['cat-reply:B', 'cat-reply:D', 'cat-reply:judge']
        : token === 'player-B' ? ['cat-reply:B'] : []);
      if (token === 'player-B') assert.deepEqual(use.replies[0].attachments.map(attachment => attachment.id), ['cat-shot:B']);
      // Old pregamePreparation computes declaration readiness, not the kernel gate.
      assert.equal(dto.current.postgamePreparation.settlementReady, raw.current.postgamePreparation.settlementReady);
      assert.equal(dto.current.postgamePreparation.armorReady, raw.current.postgamePreparation.armorReady);
    });
  });

for (const phase of ['pregame', 'playing'])
  test(`public exits ${phase}: own hero selection gates other selected heroes without changing judge/observer contract`, () => {
    const f = fixture(phase);
    immutableQueries(f, (dto, token) => {
      const rows = dto.formalCompanion.rosterStatus.players;
      for (const row of rows) assert.equal(row.unknownProof, undefined);
      if (token === 'judge' || token == null || token === 'player-B') {
        assert.equal(rows.find(row => row.playerId === 'B').heroCardId, 'HERO_B');
        assert.equal(dto.formalCompanion.battles.B.damage, 4);
      } else {
        assert.equal(dto.formalCompanion.heroSelectionPending, true);
        assert.deepEqual(rows.find(row => row.playerId === 'B'), { playerId: 'B' });
        assert.ok(Object.values(dto.formalCompanion.battles).every(row => row.playerId === identity(token)));
      }
      for (const row of Object.values(dto.formalCompanion.battles)) assert.equal(row.evidenceRefs, undefined);
    });
  });

test('public exits live page selection preview: owner selected metadata stays usable without exposing other candidate offers or unknown proof', t => {
  t.mock.method(Date, 'now', () => Date.parse(at));
  const f = fixture('playing'), saved = f.engine.serialize();
  const originalPreview = { roomId: 'room', roundNumber: 1, players: [
    { playerId: 'A', category: 'hero_selection', status: 'selected', at, selectionKey: 'selected-A',
      candidates: [{ cardId: 'HERO_A', name: 'Hero A', unknownProof: 'defensive' }], selected: [{ cardId: 'HERO_A', name: 'Hero A' }] },
    { playerId: 'B', category: 'quest', status: 'offered', at, candidates: [{ cardId: 'QUEST_B', name: 'Private quest' }], selected: [] }] };
  const selections = originalPreview.players.map((row, index) => ({ playerId: row.playerId, selections: { receivedAt: at, events: [{
    kind: row.status === 'selected' ? 'selection_picked' : 'selection_snapshot', eventId: `public-preview-${row.playerId}`, sequence: 1, sessionId: `public-preview-session-${row.playerId}`,
    gameRound: row.category === 'hero_selection' ? 0 : 4, phase: row.category === 'hero_selection' ? 'hero_selection' : 'recruit', observedAt: at,
    data: { playerId: index + 1, category: row.category, candidates: row.candidates, selected: row.selected } }] } }));
  const rosterStatus = formalInput().rosterStatus, observationRepository = f.engine.options.observationRepository;
  rosterStatus.players.find(row => row.playerId === 'A').heroCardId = 'HERO_A';
  assert.equal(originalPreview.players.find(row => row.playerId === 'A').selected[0].cardId, rosterStatus.players.find(row => row.playerId === 'A').heroCardId);
  const scope = saved.rooms.room.current.records.observations.scope;
  const sourceView = observationRepository.begin(), selectedHero = sourceView.stage({ kind: 'legacy_unique_formal', payload: { scope, field: 'rosterStatus', value: rosterStatus } });
  const originals = saved.rooms.room.current.records.observations.sources.filter(reference => {
    const document = sourceView.resolve(reference);
    return !(document.kind === 'legacy_unique_formal' && document.payload.field === 'rosterStatus')
      && !(document.kind === 'source_inputs' && document.payload.owner.kind === 'conversion');
  }).concat(selectedHero);
  const sourceInputs = sourceView.stage(decodeLegacySourceSet({ scope, sources: originals,
    resolve: reference => sourceView.resolve(reference) }));
  sourceView.commit();
  saved.rooms.room.current.records.observations.sources = [...originals, sourceInputs];
  f.engine.restore(saved); f.calls.length = 0;
  const view = createRoomView({ storedRoom: id => f.engine.storedRoom(id), session: token => f.engine.session(token),
    isJudge: (_room, actor) => actor.role === 'judge', getRoom: (id, token) => f.engine.getRoom(id, token), getPrivateRoom: id => f.engine.getPrivateRoom(id),
    companionSelections: () => selections, companionConnections: () => [], companionParty: () => null, companionMatchmaking: () => [], projectLiveStage: () => null });
  const before = f.engine.serialize(), own = view.viewRoom({ id: 'room' }, 'player-A'), anonymous = view.viewRoom({ id: 'room' }, null);
  assert.equal(own.formalCompanion.rosterStatus.players.find(row => row.playerId === 'B').heroCardId, 'HERO_B');
  assert.deepEqual(own.formalCompanion.selectionPreviews.players.map(row => row.playerId), ['A']);
  // The old owner preview preserves synthetic unknown card metadata.
  assert.equal(anonymous.formalCompanion.selectionPreviews, undefined);
  assert.deepEqual(anonymous.formalCompanion.selectionPreviews?.players ?? [], []);
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, 0);
});

test('public exits confirmed archives: manual/fact/supplement/binding permissions still apply and raw archive/current/attempt never change', () => {
  const f = fixture('settlement'), saved = f.engine.checkpoint(), current = saved.rooms.room.current;
  saved.rooms.room.games.push({ ...structuredClone(current), number: 1, confirmedAt: at, results: structuredClone(current.skillResults) });
  f.engine.restore(saved); f.calls.length = 0;
  immutableQueries(f, (dto, token, raw) => {
    for (const section of [dto.current, dto.rounds[0]]) {
      assert.deepEqual(section.manualEarlyGameEnd, token === 'judge' ? end : undefined);
      assert.deepEqual(section.manualEarlyGameEndHistory, token === 'judge' ? raw.current.records.decisions.earlyEndHistory : undefined);
      assert.deepEqual(section.ruleFacts, token === 'judge' ? raw.current.records.facts.entries : []);
      assert.equal(section.god.manualBinding?.operationId, token === 'judge' ? 'private-bind-operation' : undefined);
      const fact = section.settlementFacts[0];
      assert.equal(fact.history?.[0].fact.note, token === 'judge' || token === 'player-A' ? 'private-old-rejected' : undefined);
    }
    assert.equal(dto.rounds[0].formalCompanion.gameUuid, undefined);
    assert.deepEqual(dto.rounds[0].formalCompanion.gameClock, { gameRound: 10, phase: 'recruit' });
    assert.deepEqual(dto.rounds[0].results, raw.games[0].results);
  });
});

test('public exits frozen unknown schema defense: public root/current/companion children are bounded, private stored values remain intact', () => {
  const f = fixture('settlement'), saved = f.engine.checkpoint(), room = saved.rooms.room;
  const current = room.current;
  room.meta.phase = 'finished';
  room.games = [{ number: 1, confirmedAt: at, records: structuredClone(current.records),
    rankings: structuredClone(current.rankings), results: structuredClone(current.skillResults),
    skillTrace: structuredClone(current.skillTrace), god: structuredClone(current.god), godResult: structuredClone(current.godResult) }];
  saved.rooms.room.unknownPrivate = { secret: 'root' }; saved.rooms.room.current.unknownPrivate = { secret: 'current' };
  saved.rooms.room.formalCompanion = { unknownPrivate: { secret: 'formal' } };
  saved.rooms.room.current.skills = [{ id: 'own-use', ingestHawkSuspended: 'private-old-marker' }];
  saved.rooms.room.current.skills[0].lionExecutionHistory = [{ at, reason: 'old audit', evidenceDigest: 'lion audit', unknownPrivate: 'not selected' }];
  saved.rooms.room.current.skills[0].formalTargetConflicts = [{ digest: 'private-target' }];
  f.engine.restore(saved); f.calls.length = 0;
  immutableQueries(f, (dto, token) => {
    // A finished room rebuilds from canonical records, not old root/current metadata.
    assert.equal(dto.formalCompanion.unknownPrivate, undefined); assert.equal(byId(dto.current.skills, 'own-use').ingestHawkSuspended, undefined);
    const skill = byId(dto.current.skills, 'own-use');
    if (token === 'judge') { assert.equal(skill.lionExecutionHistory?.[0]?.unknownPrivate, undefined);
      assert.equal(skill.lionExecutionHistory, undefined); }
    else { assert.equal(skill.lionExecutionHistory, undefined); assert.equal(skill.formalTargetConflicts, undefined); }
  });
});
