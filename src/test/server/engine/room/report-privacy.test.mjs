import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import pufferfish from '#server/engine/rules/animals/pufferfish.mjs';
import { scoringRuleSet } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { appendReportCase, setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup as setupRoom, room, command, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

const viewers = ['judge', 'player-A', 'player-B', 'player-C', null];
const secret = { state: 'active', authority: 'human', logicalKey: 'internal-source', evidenceRefs: [{ private: true }] };
const provenance = () => ({ ingestCombat: structuredClone(secret), coverageBaseline: { privateDigest: 'internal-coverage' },
  ingestPufferfishTrigger: { private: true }, ingestPufferfish: { private: true }, ingestPufferfishManualTrigger: true });
function use(id, animal, playerId, payload, god = false) {
  const identity = { playerId, ownerId: god ? 'GOD' : playerId, actorType: god ? 'god' : 'player', animalKey: animal };
  return { id, declaration: animal === 'hedgehog' ? null : submittedUse({ id, ...identity, submittedAt: at, payload }),
    review: { id, status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, evidenceRevision: 0,
      ...(animal === 'hedgehog' ? { abilityRef: identity } : {}) },
    execution: { id, replies: [] } };
}
function setup(commands, options, fixture) {
  return fixture?.input ? setupRoom(commands, { ...options, observationRepository: fixture.observationRepository }, fixture.input)
    : setupRoom(commands, options, fixture);
}
function inputFor(phase = 'playing') {
  const observationRepository = createObservationRepository();
  const input = room({ phase });
  const scope = { roomId: input.id, roomRound: input.meta.gameNumber, attemptId: null, gameUuid: null };
  const setReports = (...args) => setReportCases(...args, { observationRepository, scope }); input.roster.god = { id: 'GOD', name: 'Judge' };
  input.current.records.draft.godAnimalKey = 'peacock';
  input.current.records.decisions.godBinding = {
    playerId: 'A', gameRound: 8, alivePlayerIds: ids, actor: 'J', at };
  input.current.records.draft.picks = { B: 'peacock', C: 'hedgehog' };
  input.current.records.facts.physicalPlacements = [...ids];
  for (const [index, playerId] of ids.entries()) physicalFact(input, 'placement.final', { playerId }, { rank: index + 1 }, `place-${playerId}`);
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const god = use('god-use', 'peacock', 'A', { gameRounds: [10, 12, 14], tribes: ['野兽'] }, true);
  const own = use('own-use', 'peacock', 'B', { gameRounds: [10, 12, 14], tribes: ['机械'] });
  const armor = use('armor-use', 'hedgehog', 'C', {});
  const reply = (id, playerId, role = 'player') => ({ id, playerId, name: playerId, role, note: `private-note-${id}`,
    evidenceRevision: 0, evidenceForIds: playerId ? [playerId] : ['A'], createdAt: at,
    attachments: [{ id: `attachment-${id}`, requestId: god.id, url: `/attachments/${id}`, mimeType: 'image/png',
      uploadedBy: { role, playerId } }], obligationBindings: [{ private: 'canonical-key' }] });
  god.execution.replies = [reply('A-reply', 'A'), reply('B-reply', 'B'), reply('judge-reply', null, 'judge')];
  own.execution.replies = [reply('own-B-reply', 'B'), reply('other-A-reply', 'A')];
  own.execution.replies.forEach(row => row.attachments.forEach(attachment => { attachment.requestId = own.id; }));
  setDeclarations(input, { uses: [god.declaration, own.declaration], reviews: [god.review, own.review, armor.review], executions: [god.execution, own.execution, armor.execution] });
  setReports(input, 'battleClaims', [
    ...[10, 12, 14].map(gameRound => ({
      claim: { id: `god-battle-${gameRound}`, skillRequestId: god.id,
        playerId: 'A', ownerId: 'GOD', actorType: 'god', animalKey: 'peacock', gameRound, opponentId: 'B',
        tribes: ['野兽'], selfCount: 2, opponentCount: 2 },
      review: { id: `god-battle-${gameRound}`, status: 'approved', judgeNote: 'private-god-evidence' },
      observation: { id: `god-battle-${gameRound}`, ...provenance() } })),
    { claim: { id: 'own-battle', skillRequestId: own.id, playerId: 'B', ownerId: 'B', actorType: 'player', animalKey: 'peacock',
      gameRound: 10, opponentId: 'D', tribes: ['机械'], selfCount: 3, opponentCount: 4 },
    review: { id: 'own-battle', status: 'approved' }, observation: { id: 'own-battle', ...provenance() } },
    { claim: { id: 'misattributed-battle', skillRequestId: god.id, playerId: 'B', ownerId: 'B', actorType: 'player',
      gameRound: 11, opponentId: 'E', selfCount: 1, opponentCount: 1 },
    review: { id: 'misattributed-battle', status: 'pending' }, observation: { id: 'misattributed-battle', ...provenance() } },
  ]);
  setReports(input, 'combatClaims', [
    { claim: { id: 'claim-A', playerId: 'A', killerId: 'A', victimId: 'H', gameRound: 10, lethal: false },
      review: { id: 'claim-A', status: 'pending', judgeNote: 'A claim' }, observation: { id: 'claim-A', ...provenance() } },
    { claim: { id: 'claim-B', playerId: 'B', killerId: 'B', victimId: 'G', gameRound: 11, lethal: false },
      review: { id: 'claim-B', status: 'pending' }, observation: { id: 'claim-B', ...provenance() } },
  ]);
  const damage = (id, playerId, ownerId, actorType, skillRequestId) => ({
    claim: { id, playerId, ownerId, actorType, skillRequestId, createdAt: at,
      entries: [{ gameRound: 10, killerId: 'F', damage: 11, outcome: 'loss' }] },
    review: { id, status: 'approved', resolvedAt: at,
      manualRevisionHistory: [{ note: `private-revision-${id}` }], judgeNote: `damage-note-${id}` },
    observation: { id, ...provenance() } });
  const damageCases = [damage('own-damage', 'C', 'C', 'player', armor.id),
    damage('god-damage', 'A', 'GOD', 'god', god.id), damage('misattributed-damage', 'C', 'C', 'player', god.id)];
  setReports(input, 'damageClaims', damageCases);
  setReports(input, 'combatEvents', [
    { claim: { id: 'direct-event', killerId: 'D', victimId: 'E', gameRound: 10, damage: 2, lethal: false, createdAt: at },
      review: { id: 'direct-event', ingestPufferfishManualTrigger: false, ingestPufferfishTrigger: { original: 'flat audit' },
        ingestPufferfish: null },
      observation: { id: 'direct-event', ...provenance() } },
    ...damageCases.map(({ claim: report }, index) => ({
      claim: { id: `event-${report.id}`, reportIds: [report.id], killerId: 'F', victimId: report.playerId,
        gameRound: 12 + index, damage: 1, lethal: false, createdAt: at },
      observation: { id: `event-${report.id}`, reportId: report.id, ...provenance() } })),
  ]);
  setReports(input, 'coverageClaims', [{
    claim: { id: 'raw-check', skillRequestId: god.id, playerId: 'A', ownerId: 'GOD', actorType: 'god',
      noTrigger: false, fingerprint: 'private-fingerprint' },
    review: { id: 'raw-check', status: 'pending' },
  }]);
  // This human provenance was never an automatic coverage fact. Keep the raw
  // source in the existing battle source document, independently of F/J coverage.
  const coverageProvenance = { id: 'raw-check', ...provenance() };
  const originalFacts = structuredClone(input.current.records.facts), originalDecisions = structuredClone(input.current.records.decisions);
  appendReportCase(input, 'battleClaims', { observation: coverageProvenance }, { scope, observationRepository });
  assert.deepEqual(input.current.records.facts, originalFacts);
  assert.deepEqual(input.current.records.decisions, originalDecisions);
  assert.deepEqual(input.observationInputs.sourceInputs.filter(row => ['battle-report', 'combat-claim', 'combat-event', 'damage-report'].includes(row.kind)), []);
  assert.deepEqual(observationRepository.resolve(input.current.records.observations.sources.find(reference => {
    const document = observationRepository.resolve(reference);
    return document.kind === 'legacy_automatic' && document.payload.field === 'battleReports';
  })).payload.value.at(-1), coverageProvenance);
  return { input, observationRepository };
}
test('S02-ROOM-2 exact probe: anonymous and nonbound player cannot identify God peacock through an otherwise nonempty battle report', () => {
  const f = setup([command()], {}, inputFor('playing'));
  for (const token of [null, 'player-C', 'player-A']) {
    const dto = f.engine.getRoom('room', token);
    assert.equal(dto.current.battleReports.some(row => row.id.startsWith('god-battle')), false);
  }
});
const find = (rows, id) => rows.find(row => row.id === id);
function assertSourcesRemoved(section) {
  for (const key of ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'postgameCombatChecks'])
    for (const row of section[key] ?? []) for (const field of Object.keys(provenance())) assert.equal(row[field], undefined, `${key}.${field}`);
}
for (const phase of ['pregame', 'playing', 'postgame']) test(`report privacy ${phase}: God peacock reports cannot bypass hidden skill; real own reports remain visible`, () => {
  const f = setup([command()], {}, inputFor(phase)), before = f.engine.serialize();
  const full = f.engine.getPrivateRoom('room');
  assert.ok(full.current.skillTrace.some(row => row.animalKey === 'peacock' && row.actorType === 'god'), 'real God peacock scored');
  assert.equal(full.current.records.facts.battleClaims.length, 5);
  for (const token of viewers) {
    const dto = f.engine.getRoom('room', token), judge = token === 'judge';
    const owner = token?.slice('player-'.length);
    assert.deepEqual(dto.current.battleReports.map(row => row.id), judge ? full.current.records.facts.battleClaims.map(row => row.id)
      : owner === 'B' ? ['own-battle'] : []);
    assert.deepEqual(dto.current.combatReports.map(row => row.id), judge ? ['claim-A', 'claim-B']
      : owner === 'A' ? ['claim-A'] : owner === 'B' ? ['claim-B'] : []);
    assert.equal(find(dto.current.damageReports, 'own-damage').visibility, judge || owner === 'C' ? 'full' : 'status');
    assert.equal(find(dto.current.damageReports, 'god-damage').visibility, judge ? 'full' : 'status');
    assert.equal(find(dto.current.damageReports, 'misattributed-damage').visibility, judge ? 'full' : 'status');
    if (!judge) {
      assert.equal(find(dto.current.damageReports, 'god-damage').playerId, undefined);
      assert.equal(find(dto.current.damageReports, 'god-damage').entries, undefined);
      assert.deepEqual(find(dto.current.damageReports, 'own-damage').manualRevisionHistory, owner === 'C'
        ? full.current.records.decisions.reportReviews.damageClaims[0].manualRevisionHistory : undefined);
      assert.deepEqual(dto.current.combatEvents.map(row => row.id), owner === 'C' ? ['direct-event', 'event-own-damage'] : ['direct-event']);
      for (const row of dto.current.combatEvents) assert.deepEqual(Object.keys(row).sort(),
        ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt'].sort());
    }
    assert.equal(dto.current.postgameCombatChecks, undefined);
    assertSourcesRemoved(dto.current);
  }
  assert.equal(f.calls.length, 0); assert.deepEqual(f.engine.serialize(), before);
});
for (const phase of ['pregame', 'playing', 'postgame', 'settlement']) test(`skill evidence ${phase}: nonowner cannot read another participant or judge attachment before confirmation`, () => {
  const f = setup([command()], {}, inputFor(phase)), before = f.engine.serialize();
  for (const token of viewers) {
    const dto = f.engine.getRoom('room', token), god = find(dto.current.skills, 'god-use'), own = find(dto.current.skills, 'own-use');
    assert.deepEqual(god.replies?.map(row => row.id) ?? [], token === 'judge' ? ['A-reply', 'B-reply', 'judge-reply'] : []);
    assert.deepEqual(own.replies?.map(row => row.id) ?? [], ['judge', 'player-B'].includes(token) ? ['own-B-reply', 'other-A-reply'] : []);
    assert.equal(JSON.stringify(dto).includes('canonical-key'), false);
  }
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, 0);
});
test('real delivered notification grants collaborators only their own uploaded evidence, not judge evidenceForIds attachments', () => {
  const input = room({ cat: true, phase: 'playing' });
  const cat = { id: input.current.records.declarations.uses[0].id, replies: [] };
  input.current.records.receipts.declarationReceipts.push(cat);
  cat.replies = ['B', 'C', null].map(playerId => ({ id: `${playerId ?? 'judge'}-proof`, playerId,
    role: playerId ? 'player' : 'judge', note: 'private proof', evidenceRevision: 0, evidenceForIds: ['B'],
    attachments: [{ id: `${playerId ?? 'judge'}-image`, requestId: cat.id,
      uploadedBy: { role: playerId ? 'player' : 'judge', playerId } }] }));
  const capability = Symbol('delivery');
  const deliver = command('delivery', { authority: ['capability:delivery'], recordPaths: [], receipts: true,
    write: (before, payload, ctx) => ({ receipts: Object.values(ctx.obligations).filter(row => row.kind === 'notify'
      && row.useId === cat.id).map(({ key, digest, generation, kind }) => ({ key, digest, generation, kind })) }) });
  const f = setup([deliver], { capabilities: { delivery: capability } }, input);
  f.act('delivery', {}, null, capability); f.calls.length = 0;
  const before = f.engine.serialize();
  for (const token of ['player-B', 'player-C']) {
    const dto = f.engine.getRoom('room', token), skill = find(dto.current.skills, cat.id);
    assert.deepEqual(skill.replies.map(reply => reply.id), [`${token.slice(7)}-proof`]);
    assert.equal(skill.replies[0].attachments.length, 1);
    assert.equal(skill.evidenceSubmitted, true);
    assert.equal(JSON.stringify(skill).includes('judge-image'), false);
  }
  assert.deepEqual(find(f.engine.getRoom('room', null).current.skills, cat.id).replies ?? [], []);
  assert.equal(f.calls.length, 0); assert.deepEqual(f.engine.serialize(), before);
});
test('settlement reveals real reports, not private revisions or all unconfirmed attachments; raw source and coverage annotations stay internal', () => {
  const f = setup([command()], {}, inputFor('settlement')), before = f.engine.serialize();
  for (const token of viewers) {
    const dto = f.engine.getRoom('room', token);
    assert.equal(dto.current.battleReports.length, 5); assert.equal(dto.current.damageReports.length, 3);
    for (const report of dto.current.damageReports) {
      assert.equal(report.visibility, 'full');
      if (token !== 'judge' && !(token === 'player-C' && report.id === 'own-damage')) assert.equal(report.manualRevisionHistory, undefined);
    }
    assert.equal(dto.current.postgameCombatChecks, undefined); assertSourcesRemoved(dto.current);
  }
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, 0);
});
test('confirmed archive exposes referenced evidence and basic battle history without mutating saved records or exposing private source metadata', () => {
  const f = setup([command()], {}, inputFor('settlement')), saved = f.engine.serialize();
  const section = saved.rooms.room.current;
  saved.rooms.room.games = [{ ...structuredClone(section), number: 1, confirmedAt: at, results: structuredClone(section.skillResults) }];
  saved.rooms.room.meta.phase = 'finished';
  saved.rooms.room.current.records.receipts.declarationReceipts[0].replies.push({ id: 'temporary-unreferenced', playerId: 'A', role: 'player',
    note: 'temporary-private-note', attachments: [{ id: 'temporary-image', requestId: 'god-use',
      uploadedBy: { role: 'player', playerId: 'A' } }] });
  const frozen = structuredClone(saved.rooms.room.games); f.engine.restore(saved); f.calls.length = 0;
  const before = f.engine.serialize();
  for (const token of viewers) {
    const dto = f.engine.getRoom('room', token);
    for (const section of [dto.current, dto.rounds[0]]) {
      assert.equal(find(section.skills, 'god-use').replies.length, token === 'judge' && section === dto.current ? 4 : 3);
      if (token !== 'judge') assert.equal(JSON.stringify(section.skills).includes('temporary-private-note'), false);
      assert.equal(find(section.skills, 'own-use').replies.length, 2);
      assertSourcesRemoved(section);
      if (token !== 'judge') for (const row of section.combatEvents) assert.equal(row.reportId, undefined);
    }
  }
  assert.deepEqual(f.engine.serialize(), before); assert.deepEqual(before.rooms.room.games, frozen); assert.equal(f.calls.length, 0);
});

test('combat audit policy permits exact retention but rejects additions, changes and removals in both directions', () => {
  const input = room(), path = 'current.records.decisions.reportReviews';
  input.current.records.decisions.reportReviews.combatEvents = [{ id: 'original', status: 'pending',
    ingestPufferfishManualTrigger: false, ingestPufferfishTrigger: { originalHash: 'same' }, ingestPufferfish: null }];
  const edit = command('edit_reviews', { recordPaths: [path], write(previous, payload) {
    const reviews = structuredClone(previous.current.records.decisions.reportReviews), row = reviews.combatEvents[0];
    if (payload.change === 'value') row.ingestPufferfishManualTrigger = true;
    else if (payload.change === 'leaf') delete row.ingestPufferfishTrigger;
    else if (payload.change === 'row') reviews.combatEvents = [];
    else if (payload.change === 'add') reviews.combatEvents.push({ id: 'new', ingestPufferfish: null });
    else row.status = 'approved';
    return { patch: { [path]: reviews } };
  } });
  const f = setup([edit], { ruleSet: scoringRuleSet(pufferfish) }, input),
    original = JSON.stringify(input.current.records.decisions.reportReviews.combatEvents[0]);
  f.act('edit_reviews');
  const stored = f.engine.getPrivateRoom('room').current.records.decisions.reportReviews.combatEvents[0];
  assert.equal(JSON.stringify({ ...stored, status: 'pending' }), original);
  for (const change of ['value', 'leaf', 'row', 'add']) {
    const before = f.engine.serialize();
    assert.throws(() => f.act('edit_reviews', { change }), /signature audit is read-only/);
    assert.deepEqual(f.engine.serialize(), before);
  }
});
