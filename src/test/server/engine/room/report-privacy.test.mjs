import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import pufferfish from '#server/engine/rules/animals/pufferfish.mjs';
import { scoringRuleSet } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { appendReportCase, setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup as setupRoom, room, command, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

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
  const scope = { roomId: input.id, roomRound: stored(input).game, attemptId: null, gameUuid: null };
  const setReports = (...args) => setReportCases(...args, { observationRepository, scope }); setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).draft.godAnimalKey = 'peacock';
  stored(input).decisions.godBinding = {
    playerId: 'A', gameRound: 8, alivePlayerIds: ids, actor: 'J', at };
  stored(input).draft.picks = { B: 'peacock', C: 'hedgehog' };
  stored(input).facts.physicalPlacements = [...ids];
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
  const originalFacts = structuredClone(stored(input).facts), originalDecisions = structuredClone(stored(input).decisions);
  appendReportCase(input, 'battleClaims', { observation: coverageProvenance }, { scope, observationRepository });
  assert.deepEqual(stored(input).facts, originalFacts);
  assert.deepEqual(stored(input).decisions, originalDecisions);
  assert.deepEqual(input.observationInputs.sourceInputs.filter(row => ['battle-report', 'combat-claim', 'combat-event', 'damage-report'].includes(row.kind)), []);
  assert.deepEqual(observationRepository.resolve(stored(input).observations.sources.find(reference => {
    const document = observationRepository.resolve(reference);
    return document.kind === 'legacy_automatic' && document.payload.field === 'battleReports';
  })).payload.value.at(-1), coverageProvenance);
  return { input, observationRepository };
}
const reportIds = ['god-battle', 'god-damage', 'own-battle', 'claim-A', 'claim-B', 'own-damage', 'misattributed-damage', 'direct-event'];
const privateMarkers = ['internal-source', 'internal-coverage', 'canonical-key', 'private-note', 'god-use'];
// Before the archive the page names a report only to the judge and to the report's own subject; a God peacock
// report never reveals the hidden skill, and replies or raw provenance never reach any page.
const ownReports = { judge: reportIds, 'player-B': ['own-battle'], 'player-C': ['own-damage'] };
for (const phase of ['pregame', 'playing', 'postgame', 'settlement'])
  test(`report privacy ${phase}: each page names only its own reports and never God work, replies or raw provenance`, () => {
    const f = setup([command()], {}, inputFor(phase)), before = f.engine.serialize();
    const full = f.engine.getPrivateRoom('room');
    assert.ok(stored(full).live.skillTrace.some(row => row.animalKey === 'peacock' && row.actorType === 'god'), 'real God peacock scored');
    assert.equal(stored(full).facts.battleClaims.length, 5);
    for (const token of viewers) {
      const text = JSON.stringify(f.engine.getRoomPage('room', token));
      const expected = phase === 'pregame' ? [] : ownReports[token] ?? [];
      assert.deepEqual(reportIds.filter(id => text.includes(`"${id}`) || text.includes(`:${id}`)), expected, `${phase}/${token}`);
      for (const marker of privateMarkers) {
        assert.equal(text.includes(marker), token === 'judge' && marker === 'god-use', `${phase}/${token}/${marker}`);
      }
    }
    assert.equal(f.calls.length, 0); assert.deepEqual(f.engine.serialize(), before);
  });

test('combat audit policy permits exact retention but rejects additions, changes and removals in both directions', () => {
  const input = room(), path = 'current.records.decisions.reportReviews';
  stored(input).decisions.reportReviews.combatEvents = [{ id: 'original', status: 'pending',
    ingestPufferfishManualTrigger: false, ingestPufferfishTrigger: { originalHash: 'same' }, ingestPufferfish: null }];
  const edit = command('edit_reviews', { recordPaths: [path], write(previous, payload) {
    const reviews = structuredClone(stored(previous).decisions.reportReviews), row = reviews.combatEvents[0];
    if (payload.change === 'value') row.ingestPufferfishManualTrigger = true;
    else if (payload.change === 'leaf') delete row.ingestPufferfishTrigger;
    else if (payload.change === 'row') reviews.combatEvents = [];
    else if (payload.change === 'add') reviews.combatEvents.push({ id: 'new', ingestPufferfish: null });
    else row.status = 'approved';
    return { patch: { [path]: reviews } };
  } });
  const f = setup([edit], { ruleSet: scoringRuleSet(pufferfish) }, input),
    original = JSON.stringify(stored(input).decisions.reportReviews.combatEvents[0]);
  f.act('edit_reviews');
  const review = stored(f.engine.getPrivateRoom('room')).decisions.reportReviews.combatEvents[0];
  assert.equal(JSON.stringify({ ...review, status: 'pending' }), original);
  for (const change of ['value', 'leaf', 'row', 'add']) {
    const before = f.engine.serialize();
    assert.throws(() => f.act('edit_reviews', { change }), /signature audit is read-only/);
    assert.deepEqual(f.engine.serialize(), before);
  }
});
