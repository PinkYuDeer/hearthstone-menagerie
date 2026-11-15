import assert from 'node:assert/strict';
import test from 'node:test';
import { convertDraftSection } from '#scripts/maintenance/room-record-conversion/draft.mjs';
import { convertDeclarationsSection } from '#scripts/maintenance/room-record-conversion/declarations.mjs';
import { convertDecisionsSection } from '#scripts/maintenance/room-record-conversion/decisions.mjs';
import { convertReceiptsSection } from '#scripts/maintenance/room-record-conversion/receipts.mjs';

const own = (row, key) => Object.hasOwn(row, key);
const clone = structuredClone;
const options = { label: 'synthetic.current', sectionKind: 'current',
  room: { id: 'synthetic', phase: 'postgame', roundNumber: 9, players: [{ id: 'A' }, { id: 'B' }] }, roomRound: 3 };
const records = () => ({ draft: { original: null }, declarations: { uses: [
  { id: 'panda-use', animalKey: 'panda' }, { id: 'viper-use', animalKey: 'viper' }, { id: 'empty-use', animalKey: 'cat' },
] }, facts: { combatEvents: [{ id: 'fact-only' }] } });

function unchangedSecondPass(convert, section, discarded) {
  const before = clone(section), beforeDiscarded = clone(discarded);
  assert.equal(convert(section, { ...options, discarded }), false);
  assert.deepEqual(section, before);
  assert.deepEqual(discarded, beforeDiscarded);
}

function noUndefined(value) {
  assert.notEqual(value, undefined, 'conversion must not manufacture an undefined own leaf');
  if (value && typeof value === 'object') for (const item of Object.values(value)) noUndefined(item);
}

test('J conversion retains original adjudications, only Q carriers and O sources; missing/null and second pass stay exact', () => {
  const originalRecords = records();
  const automaticReport = { id: 'automatic-event', authority: 'ingest_auto', status: 'approved',
    evidenceRefs: [{ sourceId: 'original-source' }], ingestCombat: { authority: 'ingest_auto', original: null } };
  const automaticEvidence = { id: 'automatic-evidence', requestId: 'original-request', source: 'companion',
    details: { observedCount: 2 }, currentIngestEvidence: { original: true } };
  const history = [{ id: 'old-audit', previousState: { status: 'pending', replies: [{ id: 'old-reply' }] } }];
  const collaboration = { acknowledgements: [{ playerId: 'A', acknowledgedAt: 'old-time' }], completions: [],
    judgeNotificationConfirmation: null, requiredPlayerIds: ['A'], completed: true };
  const section = { records: clone(originalRecords), results: [{ playerId: 'A', finalScore: 7 }],
    adjustments: { A: -1 }, notes: { A: 'original note' }, pickReadinessOverride: null,
    referees: [], declarationWaivers: {}, god: { manualBinding: null, other: 'unchanged' },
    manualEarlyGameEnd: null, manualEarlyGameEndHistory: [], manualEarlyGameEndGeneration: 0,
    combatCoverageLedger: { current: {}, history: [] }, manualRuleHistory: history,
    postgameTransitions: [], postgameCombatCheckHistory: [], ingestReviewDecisions: null,
    skills: [
      { id: 'panda-use', status: 'approved', approvedAt: null, judgeUpdates: history,
        payload: { overrides: [{ playerId: 'A', delta: 1, reason: 'original ruling' }], simultaneousPlayerIds: null,
          resolvedProjection: { never: 'an input' } }, replies: [{ id: 'historical-reply', note: 'missing actor/time stays missing' }],
        operationId: null, obligationBindings: null, collaboration, executionStatus: 'derived' },
      { id: 'viper-use', status: 'approved', payload: { targetId: null, resolvedTargets: ['B'] },
        operationId: 'old-operation', collaboration: null },
      { id: 'empty-use', status: 'pending', payload: { derived: true }, replies: [], acknowledgedAt: null,
        obligationBindings: [], collaboration: {} },
    ],
    combatEvents: [{ id: 'human-event', status: 'approved', manualHistory: history },
      { id: 'fact-only', ingestPufferfishManualTrigger: true }, automaticReport],
    combatReports: [{ id: 'combat-claim', status: 'withdrawn', eventId: null,
      eventSnapshot: { review: { original: true }, observation: { source: 'original' } } }],
    battleReports: [{ id: 'battle-claim', armorContext: 'original armor' }],
    damageReports: [{ id: 'damage-claim', reportRevision: 2, manualRevisionHistory: [] }],
    achievementReports: [{ id: 'achievement-claim', revisions: [{ status: 'approved', original: null }] }],
    postgameCombatChecks: [{ id: 'coverage-claim', invalidatedReason: 'old reason' }],
    settlementFacts: [{ id: 'settlement-claim', review: null, history: [] }],
    formalExecutionEvidence: [{ id: 'judge-evidence', requestId: 'original-request', source: 'judge',
      details: { upgraded: false }, currentIngestEvidence: null }, automaticEvidence],
    ingestSettlementReviews: [
      { id: 'reviewed-observation', key: 'old-key', status: 'resolved', decision: 'keep', note: null,
        reviewedBy: { role: 'judge', name: 'Old judge' }, sourceEvidence: { original: true } },
      { id: 'unreviewed-observation', reviewedBy: null, status: 'pending', sourceEvidence: null },
    ],
    formalExecutionPenalties: [
      { id: 'missing-active', reviews: [{ note: 'old review with no active' }], source: 'automatic' },
      { id: 'explicit-active', active: false, version: 2, reviewedAt: null, reviews: [],
        obligationReview: { id: 'original-review', active: false, sources: [] }, obligationReviewHistory: [] },
    ],
  };
  const before = clone(section), discarded = [];
  assert.equal(convertDecisionsSection(section, { ...options, discarded }), true);
  const actual = section.records.decisions;
  const direct = [['adjustments', 'scoreAdjustments'], ['notes', 'scoreNotes'],
    ['pickReadinessOverride', 'pickReadinessOverride'], ['referees', 'referees'], ['declarationWaivers', 'declarationWaivers'],
    ['manualEarlyGameEnd', 'earlyEndDecision'], ['manualEarlyGameEndHistory', 'earlyEndHistory'],
    ['manualEarlyGameEndGeneration', 'earlyEndGeneration'], ['combatCoverageLedger', 'coverageDecisions'],
    ['manualRuleHistory', 'ruleHistory'], ['postgameTransitions', 'phaseTransitions'],
    ['postgameCombatCheckHistory', 'coverageReviewHistory']];
  for (const [old, leaf] of direct) {
    assert.deepEqual(actual[leaf], before[old], leaf);
    assert.equal(own(section, old), false, old);
  }
  assert.equal(actual.godBinding, null);
  assert.deepEqual(section.god, { other: 'unchanged' });
  assert.deepEqual(actual.declarationReviews, [
    { id: 'panda-use', status: 'approved', approvedAt: null, reviewAuthority: 'human', judgeUpdates: history,
      payload: { overrides: before.skills[0].payload.overrides, simultaneousPlayerIds: null } },
    { id: 'viper-use', status: 'approved', reviewAuthority: 'human', payload: { targetId: null } },
    { id: 'empty-use', status: 'pending' },
  ]);
  assert.deepEqual(section.skills, [
    { id: 'panda-use', operationId: null, replies: before.skills[0].replies, obligationBindings: null, collaboration },
    { id: 'viper-use', operationId: 'old-operation', collaboration: null },
  ]);
  assert.deepEqual(actual.reportReviews, {
    combatEvents: [{ id: 'human-event', status: 'approved', manualHistory: history }],
    combatClaims: before.combatReports, battleClaims: before.battleReports, damageClaims: before.damageReports,
    achievementClaims: before.achievementReports, coverageClaims: before.postgameCombatChecks,
    settlementClaims: before.settlementFacts,
  });
  assert.deepEqual(section.combatEvents, [automaticReport]);
  for (const old of ['combatReports', 'battleReports', 'damageReports', 'achievementReports']) assert.deepEqual(section[old], []);
  for (const old of ['postgameCombatChecks', 'settlementFacts']) assert.equal(own(section, old), false);
  assert.deepEqual(actual.observationReviews, { ingestReviewDecisions: null,
    formalExecutionEvidence: [{ id: 'judge-evidence', requestId: 'original-request', source: 'judge', details: { upgraded: false } }],
    ingestSettlementReviews: [{ id: 'reviewed-observation', key: 'old-key', status: 'resolved', decision: 'keep', note: null,
      reviewedBy: { role: 'judge', name: 'Old judge' } }],
  });
  assert.deepEqual(section.formalExecutionEvidence, [automaticEvidence]);
  assert.deepEqual(section.ingestSettlementReviews, [
    { id: 'reviewed-observation', key: 'old-key', sourceEvidence: { original: true } }, before.ingestSettlementReviews[1],
  ]);
  assert.deepEqual(actual.executionPenaltyReviews, [
    { id: 'missing-active', reviews: before.formalExecutionPenalties[0].reviews },
    { id: 'explicit-active', active: false, version: 2, reviewedAt: null, reviews: [],
      obligationReview: before.formalExecutionPenalties[1].obligationReview, obligationReviewHistory: [] },
  ]);
  assert.equal(own(actual.executionPenaltyReviews[0], 'active'), false);
  assert.deepEqual(section.formalExecutionPenalties, [
    { id: 'missing-active', source: 'automatic' }, { id: 'explicit-active', active: false },
  ]);
  for (const key of ['draft', 'declarations', 'facts']) assert.deepEqual(section.records[key], originalRecords[key]);
  assert.deepEqual(section.results, before.results);
  assert.equal(own(section.records, 'observations'), false, 'no synthetic admission or postgame scope');
  assert.deepEqual(discarded.find(row => row.path.join('.') === 'skills.0.payload.resolvedProjection'), {
    label: options.label, path: ['skills', 0, 'payload', 'resolvedProjection'], value: { never: 'an input' },
    reason: 'Original resolved animal projection',
  });
  assert.equal(discarded.some(row => row.path.join('.') === 'skills.2.acknowledgedAt' && row.value === null), true);
  noUndefined(section);
  unchangedSecondPass(convertDecisionsSection, section, discarded);

  for (const input of [
    { records: records() },
    { records: records(), manualEarlyGameEnd: null, pickReadinessOverride: null, god: { manualBinding: null } },
    { records: { ...records(), decisions: null } },
  ]) {
    const beforeInput = clone(input), alreadyConverted = own(input.records, 'decisions');
    assert.equal(convertDecisionsSection(input, options), !alreadyConverted);
    if (alreadyConverted) assert.deepEqual(input, beforeInput);
    else {
      assert.equal(own(input.records.decisions, 'declarationReviews'), false);
      assert.equal(own(input.records.decisions, 'reportReviews'), false);
      assert.equal(own(input.records.decisions, 'phaseTransitions'), false);
      if (own(beforeInput, 'manualEarlyGameEnd')) assert.equal(input.records.decisions.earlyEndDecision, null);
    }
    unchangedSecondPass(convertDecisionsSection, input, []);
  }
});

test('J approval normalization sees original automatic before the D → S → J split and never invents passive S or Q', () => {
  const section = { picks: { A: 'lion' }, skills: [
    { id: 'automatic-use', playerId: 'A', animalKey: 'lion', kind: 'use', payload: { gameRound: 1, effectiveRound: 2 },
      status: 'approved', automatic: true, resolvedAt: 'original-acceptance' },
    { id: 'passive', playerId: 'B', animalKey: 'elephant', kind: 'use', payload: {}, status: 'pending', automatic: true },
  ] };
  convertDraftSection(section, options);
  convertDeclarationsSection(section, options);
  assert.equal(section.skills[0].automatic, true, 'S split must retain the original approval evidence for J');
  const declarations = clone(section.records.declarations), discarded = [];
  assert.equal(convertDecisionsSection(section, { ...options, discarded }), true);
  assert.deepEqual(section.records.decisions.declarationReviews, [
    { id: 'automatic-use', status: 'approved', resolvedAt: 'original-acceptance', approvedAt: 'original-acceptance', reviewAuthority: 'system' },
    { id: 'passive', status: 'pending' },
  ]);
  assert.deepEqual(section.records.declarations, declarations);
  assert.deepEqual(declarations.uses.map(row => row.id), ['automatic-use']);
  assert.equal(own(section.records, 'receipts'), false);
  assert.deepEqual(section.skills, []);
  assert.equal(discarded.filter(row => row.path.at(-1) === 'automatic' && row.value === true).length, 2);
  unchangedSecondPass(convertDecisionsSection, section, discarded);
});

test('J reviewAuthority uses only exact original approval evidence, with an existing legal authority taking precedence', () => {
  const kinds = ['automatic_confirmation', 'automatic_acceptance', 'automatic_passive', 'automatic_entry_notice'];
  const cases = [
    ...kinds.map(kind => ({ input: { status: 'approved', judgeUpdates: [{ kind }] }, authority: 'system' })),
    { input: { status: 'rejected', automatic: true, autoAccepted: false }, authority: 'system' },
    { input: { status: 'approved', automatic: false, autoAccepted: true }, authority: 'system' },
    { input: { status: 'approved', automatic: 'true', autoAccepted: false }, authority: 'human' },
    { input: { status: 'approved', judgeUpdates: [{ kind: 'automatic_acceptance_extra' }, { kind: 'Automatic_acceptance' }] }, authority: 'human' },
    { input: { status: 'rejected', source: 'server', origin: 'server' }, authority: 'human' },
    { input: { status: 'approved', reviewAuthority: 'human', automatic: true, autoAccepted: true }, authority: 'human' },
    { input: { status: 'approved', reviewAuthority: 'system' }, authority: 'system' },
    { input: { status: 'pending', automatic: true }, authority: undefined },
    { input: { status: 'withdrawn', autoAccepted: true }, authority: undefined },
    { input: { automatic: true }, authority: undefined },
    { input: { status: 'pending', reviewAuthority: 'human' }, authority: 'human' },
    { input: { status: 'approved', judgeUpdates: null }, authority: 'human' },
  ];
  for (const [index, { input, authority }] of cases.entries()) for (const existing of [false, true]) {
    const raw = { id: `review-${index}`, ...input }, discarded = [];
    const section = { records: records(), ...(existing ? {} : { skills: [clone(raw)] }) };
    if (existing) section.records.decisions = { declarationReviews: [clone(raw)] };
    assert.equal(convertDecisionsSection(section, { ...options, discarded }), !existing || own(raw, 'automatic') || own(raw, 'autoAccepted')
      || authority !== undefined && !own(raw, 'reviewAuthority'));
    const review = section.records.decisions.declarationReviews[0];
    assert.equal(review.reviewAuthority, authority);
    assert.equal(own(review, 'reviewAuthority'), authority !== undefined);
    for (const key of ['autoAccepted', 'automatic']) {
      assert.equal(own(review, key), false);
      if (own(raw, key)) assert.equal(discarded.some(row => row.path.at(-1) === key && row.value === raw[key]), true);
    }
    if (own(raw, 'judgeUpdates')) assert.deepEqual(review.judgeUpdates, raw.judgeUpdates);
    assert.equal(own(review, 'approvedAt'), false, 'no original approval time is available');
    unchangedSecondPass(convertDecisionsSection, section, discarded);
  }
});

test('J approvedAt preserves the precise old nullish and first-withdrawal expression without manufacturing time', () => {
  const withdrawal = approvedAt => ({ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt } });
  const cases = [
    { raw: { status: 'approved', approvedAt: 'original', resolvedAt: 'resolved', judgeUpdates: [withdrawal('withdrawn')] }, at: 'original' },
    { raw: { status: 'approved', approvedAt: null, resolvedAt: 'resolved' }, at: 'resolved' },
    { raw: { status: 'approved', resolvedAt: 'resolved' }, at: 'resolved' },
    { raw: { status: 'approved', judgeUpdates: [withdrawal('not-for-approved')] }, at: undefined },
    { raw: { status: 'approved', approvedAt: null, resolvedAt: null, judgeUpdates: [withdrawal('not-for-approved')] }, at: null },
    { raw: { status: 'rejected', resolvedAt: 'not-approval', judgeUpdates: [
      { kind: 'withdrawal', previousStatus: 'pending', previousState: { approvedAt: 'not-approved' } }, withdrawal('first'), withdrawal('last'),
    ] }, at: 'first' },
    { raw: { status: 'rejected', judgeUpdates: [withdrawal(null), withdrawal('later-must-not-win')] }, at: undefined },
    { raw: { status: 'rejected', approvedAt: null, judgeUpdates: [withdrawal(null), withdrawal('later-must-not-win')] }, at: null },
    { raw: { status: 'pending', resolvedAt: 'not-approval' }, at: undefined },
    { raw: { status: 'pending', approvedAt: null, resolvedAt: 'not-approval' }, at: null },
    { raw: { status: 'pending', judgeUpdates: [withdrawal('historical-approval')] }, at: 'historical-approval' },
    { raw: { status: 'historical-status', approvedAt: 'unaltered-format', judgeUpdates: null }, at: 'unaltered-format' },
  ];
  for (const [index, { raw, at }] of cases.entries()) for (const existing of [false, true]) {
    const row = { id: `time-${index}`, ...raw }, section = { records: records() };
    if (existing) section.records.decisions = { declarationReviews: [clone(row)] };
    else section.skills = [clone(row)];
    convertDecisionsSection(section, options);
    const actual = section.records.decisions.declarationReviews[0];
    assert.equal(actual.approvedAt, at);
    assert.equal(own(actual, 'approvedAt'), at !== undefined);
    if (raw.status === 'pending') assert.equal(own(actual, 'reviewAuthority'), false);
    if (own(raw, 'judgeUpdates')) assert.deepEqual(actual.judgeUpdates, raw.judgeUpdates);
    unchangedSecondPass(convertDecisionsSection, section, []);
  }
});

test('existing J upgrade is atomic, touches only original review rows and never re-extracts the other record classes', () => {
  const audit = [{ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt: 'original', automatic: true } }];
  const section = { records: { ...records(), receipts: { declarationReceipts: [{ id: 'Q', automatic: true }] },
    observations: { original: null }, decisions: { declarationReviews: [
      { id: 'review', status: 'rejected', automatic: true, judgeUpdates: audit, payload: { original: null } },
      { id: 'lost-bit', status: 'approved' },
    ], scoreAdjustments: { A: -1 }, reportReviews: { combatClaims: [{ id: 'claim', automatic: true }] }, other: null } },
  skills: [{ id: 'must-not-reextract', automatic: true }], adjustments: { A: 99 }, results: [{ finalScore: 7 }] };
  section.records.declarations.uses.push({ id: 'lost-bit', origin: 'server' });
  const before = clone(section), discarded = [];
  assert.equal(convertDecisionsSection(section, { ...options, discarded }), true);
  const expected = clone(before);
  expected.records.decisions.declarationReviews = [
    { id: 'review', status: 'rejected', reviewAuthority: 'system', approvedAt: 'original', judgeUpdates: audit, payload: { original: null } },
    { id: 'lost-bit', status: 'approved', reviewAuthority: 'human' },
  ];
  assert.deepEqual(section, expected);
  assert.deepEqual(discarded, [{ label: options.label, path: ['records', 'decisions', 'declarationReviews', 0, 'automatic'],
    value: true, reason: 'Original legacy approval marker' }]);
  unchangedSecondPass(convertDecisionsSection, section, discarded);
  for (const decisions of [null, {}, { declarationReviews: null }, { declarationReviews: [] }]) {
    const unchanged = { records: { ...records(), decisions }, skills: [{ id: 'old', automatic: true }], adjustments: null };
    const original = clone(unchanged);
    assert.equal(convertDecisionsSection(unchanged, options), false);
    assert.deepEqual(unchanged, original);
  }
  for (const invalid of [null, [], { id: 1 }, { id: 'bad', reviewAuthority: 'ingest_auto' },
    { id: 'bad', reviewAuthority: null }, { id: 'bad', reviewAuthority: undefined }]) for (const existing of [false, true]) {
    const rows = [{ id: 'valid-first', status: 'approved', autoAccepted: true, resolvedAt: 'saved' }, invalid];
    const failed = { records: records(), adjustments: { A: 1 }, notes: { A: 'unmoved' } };
    if (existing) failed.records.decisions = { declarationReviews: rows, other: { original: true } };
    else failed.skills = rows;
    const original = clone(failed), failedDiscarded = [{ original: true }];
    assert.throws(() => convertDecisionsSection(failed, { ...options, discarded: failedDiscarded }), /invalid declaration review|skill id|invalid reviewAuthority/);
    assert.deepEqual(failed, original, 'all rows must validate before the first write');
    assert.deepEqual(failedDiscarded, [{ original: true }]);
  }
});

test('Q conversion moves only own old leaves, preserves signed obligations/events and null without creating missing proof', () => {
  const originalRecords = { ...records(), decisions: { earlyEndDecision: null } };
  const obligations = { 'old-key': { generation: 7, receipts: [{ id: 'old-receipt', generation: 6, digest: 'original-digest' }],
    history: [{ id: 'defined-event', kind: 'defined', definition: { content: { original: null }, resolution: null } },
      { kind: 'retired', digest: 'old-generation-digest' }] } };
  const collaboration = { acknowledgements: [{ playerId: 'A', acknowledgedAt: 'original-time' }],
    completions: [{ playerId: 'A', completedAt: 'original-completion', completedBy: { name: 'Old judge' } }],
    judgeNotificationConfirmation: null, requiredPlayerIds: ['A'], acknowledgedPlayerIds: ['A'], waivedReason: null };
  const present = { records: clone(originalRecords), skills: [
    { id: 'real-reply', operationId: null, replies: [{ id: 'old-reply', attachments: ['old-attachment'] }],
      obligationBindings: null, collaboration },
    { id: 'no-collaboration', acknowledgedAt: 'old-ack' },
    { id: 'null-collaboration', operationId: 'original-operation', collaboration: null },
  ], ruleFactOperations: [{ id: 'pending-armor', actor: { role: 'player', name: 'A', playerId: 'A' }, factId: 'old-fact' }],
  settlementFactOperations: [], notificationConfirmations: [{ id: 'old-confirmation', digest: 'signed-digest', generation: 4 }],
  executionConfirmations: null, obligationRecords: obligations, results: [{ finalScore: 7 }] };
  const before = clone(present), discarded = [];
  assert.equal(convertReceiptsSection(present, { ...options, discarded }), true);
  assert.deepEqual(present.records.receipts, { declarationReceipts: [
    { id: 'real-reply', operationId: null, replies: before.skills[0].replies, obligationBindings: null,
      collaboration: { acknowledgements: collaboration.acknowledgements, completions: collaboration.completions,
        judgeNotificationConfirmation: null } },
    before.skills[1], before.skills[2],
  ], ruleFactOperations: before.ruleFactOperations, settlementFactOperations: [],
  notificationConfirmations: before.notificationConfirmations, executionConfirmations: null, obligations });
  assert.deepEqual(Object.fromEntries(Object.entries(present.records).filter(([key]) => key !== 'receipts')), originalRecords);
  assert.deepEqual(present.results, before.results);
  for (const old of ['skills', 'ruleFactOperations', 'settlementFactOperations', 'notificationConfirmations',
    'executionConfirmations', 'obligationRecords']) assert.equal(own(present, old), false);
  assert.deepEqual(discarded.map(({ path, value }) => ({ path, value })), [
    { path: ['skills', 0, 'collaboration', 'requiredPlayerIds'], value: ['A'] },
    { path: ['skills', 0, 'collaboration', 'acknowledgedPlayerIds'], value: ['A'] },
    { path: ['skills', 0, 'collaboration', 'waivedReason'], value: null },
  ]);
  assert.equal(own(present.records.receipts.declarationReceipts[1], 'collaboration'), false);
  assert.equal(own(present.records.receipts.declarationReceipts[0].replies[0], 'actorId'), false);
  assert.equal(own(present.records.receipts.declarationReceipts[0].replies[0], 'createdAt'), false);
  assert.equal(own(present.records.receipts.ruleFactOperations[0], 'digest'), false);
  assert.equal(own(present.records, 'observations'), false, 'no generated admission');
  noUndefined(present);
  unchangedSecondPass(convertReceiptsSection, present, discarded);

  const inherited = Object.assign(Object.create({ notificationConfirmations: [{ id: 'not-own' }] }), { records: records() });
  const cases = [
    { input: { records: records() }, changed: false, expected: undefined },
    { input: inherited, changed: false, expected: undefined },
    { input: { records: records(), notificationConfirmations: [] }, changed: true, expected: { notificationConfirmations: [] } },
    { input: { records: records(), skills: null, obligationRecords: null }, changed: true,
      expected: { declarationReceipts: null, obligations: null } },
    { input: { records: { ...records(), receipts: null } }, changed: false, expected: null },
    { input: { records: records(), skills: [{ id: 'historical', collaboration: { acknowledgements: null, completions: [] } }] },
      changed: true, expected: { declarationReceipts: [{ id: 'historical', collaboration: { acknowledgements: null, completions: [] } }] } },
  ];
  for (const { input, changed, expected } of cases) {
    assert.equal(convertReceiptsSection(input, options), changed);
    assert.deepEqual(input.records.receipts, expected);
    if (expected === undefined) assert.equal(own(input.records, 'receipts'), false);
    unchangedSecondPass(convertReceiptsSection, input, []);
  }
});
