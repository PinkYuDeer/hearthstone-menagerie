/** Temporary, independent acceptance oracle for the approved earliest-death fix.
 * Reads frozen strict corpus records; it never records candidate output as expected.
 * Decision: 2026-11-03 user approval; explicit scalar timing remains authoritative.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const stable = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right))) : item);
const hash = value => createHash('sha256').update(value).digest('hex');
const ordered = rows => rows.toSorted((left, right) => stable(left).localeCompare(stable(right)));
const active = row => !!row && (!row.ingestCombat || row.ingestCombat.state === 'active');
const human = row => row?.authority === 'human' || row?.source === 'judge' || !!row?.reviewedAt
  || row?.ingestCombat?.authority === 'human' || !row?.ingestCombat && !row?.authority && !row?.source
    && (row?.killerId != null || row?.skillRequestId != null);
const asRound = value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
const validRound = value => Number.isSafeInteger(asRound(value)) && asRound(value) >= 1 && asRound(value) <= 100;
const known = value => ({ state: 'known', value });
const unknown = () => ({ state: 'unknown', value: null });
const conflict = () => ({ state: 'conflict', value: null });

/** D5 protects historical scalars unless current-scope ownership proves automatic.
 * A puffer-derived scalar is an output, so it cannot establish its own input barrier. */
export function referenceScalars(room) {
  return new Map(Object.entries(room.current?.eliminationRounds ?? {}).filter(([, value]) => validRound(value))
    .map(([id, value]) => [id, { round: asRound(value), kind:
      room.current?.pufferfishAutomaticEliminations?.[id] === value ? 'derived'
        : scopedOwner(room, id)?.authority === 'ingest_auto' ? 'automatic' : 'manual' }]));
}
const scalarContradiction = (row, timings) => row.lethal !== false && validRound(row.gameRound)
  && timings.get(row.victimId)?.kind === 'manual' && timings.get(row.victimId).round !== asRound(row.gameRound);

/** Source facts stay intact. Only an earlier accepted round establishes a ghost. */
export function referenceCombatEvents(room, { scalar = true } = {}) {
  const timings = scalar ? referenceScalars(room) : new Map();
  const rows = (room.current?.combatEvents ?? []).filter(active).filter(row => !scalarContradiction(row, timings)), dead = new Set();
  const keep = new Set(rows.filter(row => !validRound(row.gameRound)));
  const rounds = [...new Set(rows.filter(row => validRound(row.gameRound)).map(row => asRound(row.gameRound)))].sort((a, b) => a - b);
  for (const round of rounds) {
    for (const [id, timing] of timings) if (timing.kind !== 'derived' && timing.round < round) dead.add(id);
    const batch = rows.filter(row => asRound(row.gameRound) === round && !dead.has(row.killerId) && !dead.has(row.victimId));
    for (const row of batch) keep.add(row);
    for (const row of batch) if (row.lethal !== false && row.victimId != null) dead.add(row.victimId);
  }
  return rows.filter(row => keep.has(row));
}
const disputed = row => ['conflict', 'suspended'].includes(row.status ?? row.verdict)
  || row.verdict === 'conflict' || row.currentIngestEvidence?.state === 'conflict';
const unavailable = row => ['withdrawn', 'pending', 'rejected'].includes(row.status)
  || row.withdrawn || row.currentIngestEvidence?.state === 'pending_evidence';
export function referenceStrictEvents(room, { scalar = true } = {}) {
  const timings = scalar ? referenceScalars(room) : new Map();
  const raw = (room.current?.combatEvents ?? []).filter(active).filter(row => !scalarContradiction(row, timings));
  const manualDeaths = new Set(raw.filter(row => row.lethal !== false && human(row)).map(row => row.victimId));
  const priority = raw.filter(row => row.lethal === false || !manualDeaths.has(row.victimId) || human(row));
  const resolved = referenceCombatEvents({ ...room, current: { ...room.current,
    combatEvents: priority.filter(row => !disputed(row) && !unavailable(row)) } }, { scalar });
  const kept = new Set(resolved);
  return priority.filter(row => disputed(row) || unavailable(row) || kept.has(row));
}
function scopedOwner(room, playerId) {
  const ledger = room.current?.ingestSettlementLedger, scope = ledger?.scope;
  const expected = { roomId: room.id, roomRound: room.roundNumber ?? 0,
    attemptId: room.current?.companionAttemptId ?? null,
    gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null };
  return scope && Object.entries(expected).every(([key, value]) => scope[key] === value)
    ? ledger.ownership?.eliminations?.[playerId] : null;
}
const animalMap = output => new Map((output?.uses ?? []).map(row => [row.requestId, row.animal]));
function elephantRows(room, playerId, animals) {
  return (room.current?.skills ?? []).filter(row => row.status === 'approved' && !row.automatic
    && row.playerId === playerId && (row.kind ?? row.payload?.mode) !== 'copy' && row.payload?.gameRound != null
    && animals.get(row.id)?.state === 'known' && animals.get(row.id)?.value === 'elephant');
}
/** Priority and availability precede min: an earlier automatic fact cannot beat a human fact. */
export function referenceElimination(room, playerId, { strict = true, output = {}, scalar = true } = {}) {
  const confirmed = room.current?.eliminationRounds?.[playerId];
  if (confirmed != null && !validRound(confirmed)) return conflict();
  const automatic = scalar && referenceScalars(room).get(playerId)?.kind === 'automatic';
  if (confirmed != null && !automatic) return known(asRound(confirmed));
  const cleared = scopedOwner(room, playerId)?.authority === 'human' && scopedOwner(room, playerId)?.value === null;
  const events = strict ? referenceStrictEvents(room, { scalar }) : referenceCombatEvents(room, { scalar });
  const deaths = events.filter(row => row.lethal !== false && row.victimId === playerId && (!strict || !cleared || human(row)));
  const animals = animalMap(output), elephants = deaths.length || automatic ? [] : elephantRows(room, playerId, animals);
  let rows = deaths.length ? deaths : elephants;
  if (strict) {
    const manual = rows.filter(human);
    if (manual.length) rows = manual;
    if (rows.some(row => ['conflict', 'suspended'].includes(row.status ?? row.verdict)
      || row.verdict === 'conflict' || row.currentIngestEvidence?.state === 'conflict')) return conflict();
    if (rows.some(row => ['withdrawn', 'pending', 'rejected'].includes(row.status)
      || row.withdrawn || row.currentIngestEvidence?.state === 'pending_evidence')) return unknown();
  }
  if (!rows.length) return automatic ? known(asRound(confirmed)) : unknown();
  const values = rows.map(row => deaths.length ? row.gameRound : row.payload.gameRound);
  if ((strict || deaths.length) && values.some(value => !validRound(value))) return conflict();
  if (!strict && !deaths.length) return validRound(values[0]) ? known(asRound(values[0])) : conflict();
  const valid = values.filter(validRound).map(asRound);
  if (!valid.length) return conflict();
  // Approval metadata for old elephant declarations is unaffected by this decision.
  if (!deaths.length) return strict && new Set(valid).size > 1 ? conflict() : known(valid[0]);
  return known(Math.min(...valid, ...(automatic ? [asRound(confirmed)] : [])));
}
const legacyShape = value => value.state === 'conflict' ? { state: 'invalid' } : known(value.state === 'known' ? value.value : null);
function frozenFirstElimination(room, playerId, output) {
  const confirmed = room.current?.eliminationRounds?.[playerId];
  const first = (room.current?.combatEvents ?? []).find(row => active(row) && row.lethal !== false && row.victimId === playerId);
  const elephant = elephantRows(room, playerId, animalMap(output))[0];
  const value = confirmed ?? first?.gameRound ?? elephant?.payload?.gameRound;
  return value == null ? unknown() : validRound(value) ? known(asRound(value)) : conflict();
}
function pufferTriggers(room, output, options) {
  const animals = animalMap(output), scope = { roomId: room.id, roomRound: room.roundNumber ?? 0,
    attemptId: room.current?.companionAttemptId ?? null,
    gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null };
  const requires = room.workflowVersion === 2 && room.formalCompanion?.roomRound === room.roundNumber;
  return referenceCombatEvents(room, options).filter(event => event.lethal !== false && event.killerId !== event.victimId
    && (event.ingestPufferfishManualTrigger || (event.ingestPufferfish
      ? event.ingestPufferfish.state === 'active' && (event.ingestPufferfish.authority === 'human'
        || event.ingestPufferfish.scopeKey === JSON.stringify(scope))
      : event.ingestPufferfishTrigger || !requires && (!event.ingestCombat || event.ingestCombat.authority === 'human')))
    && (room.current?.skills ?? []).some(use => use.status === 'approved' && (use.kind ?? use.payload?.mode) !== 'copy'
      && use.playerId === event.victimId && animals.get(use.id)?.value === 'pufferfish'
      && Number(event.gameRound) >= (use.actorType === 'god'
        ? Number(room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? 9 : 1)) : 1)));
}
function bearsFromFrozenInstances(output, secondPlace) {
  if (output.instances?.state !== 'known') return output.bears;
  return known(ordered(output.instances.value.filter(row => row.animalKey === 'bear' && row.state === 'active'
    && (row.origin !== 'symbiosis' || secondPlace == null || secondPlace >= row.grantWindow.from)).map(row => ({
    playerId: row.subject, fromRound: row.grantWindow.from, actorType: row.origin === 'symbiosis' ? 'god' : 'player',
    ...(row.origin === 'symbiosis' ? { ownerId: row.owner } : {}),
  }))));
}
export function independentExpected(record, { scalar = true } = {}) {
  const expected = structuredClone(record.output), room = record.input;
  const edits = [], queries = [], apply = (field, before, after, reason, subject = null) => {
    if (stable(before) !== stable(after)) edits.push({ field, subject, before, after, reason });
    return after;
  };
  const ids = new Set([...(room.players ?? []).map(row => row.id), ...(room.current?.rankings ?? []),
    ...Object.keys(room.current?.eliminationRounds ?? {})]);
  const oldStrict = new Map((record.output.strictEliminations ?? []).map(row => [row.playerId, row.round]));
  for (const playerId of ids) queries.push({ playerId, old: oldStrict.get(playerId) ?? frozenFirstElimination(room, playerId, record.output),
    supplemental: !oldStrict.has(playerId),
    strict: referenceElimination(room, playerId, { output: record.output, scalar }),
    compatibility: referenceElimination(room, playerId, { strict: false, output: record.output, scalar }) });
  expected.eliminations = expected.eliminations.map(row => ({ ...row, round: apply('eliminations', row.round,
    legacyShape(referenceElimination(room, row.playerId, { strict: false, output: record.output, scalar })), 'earliest_effective_death', row.playerId) }));
  expected.strictEliminations = expected.strictEliminations.map(row => ({ ...row, round: apply('strictEliminations', row.round,
    referenceElimination(room, row.playerId, { output: record.output, scalar }), 'same_priority_earliest_death', row.playerId) }));
  const secondId = room.current?.rankings?.[1];
  const second = referenceElimination(room, secondId, { strict: false, output: record.output, scalar });
  // Without a pufferfish trigger, terminal equals the second-place death by definition.
  // Pufferfish chains are left frozen: any candidate change there needs a separate exact review.
  if (!pufferTriggers(room, record.output, { scalar }).length)
    expected.finalRound = apply('finalRound', expected.finalRound, legacyShape(second), 'second_place_earliest_death', secondId);
  expected.bears = apply('bears', expected.bears, bearsFromFrozenInstances(record.output, second.state === 'known' ? second.value : null),
    'second_place_death_guards_symbiosis_bear', secondId);
  const projected = referenceCombatEvents(room, { scalar }), retained = new Set(projected);
  const ghosts = (room.current?.combatEvents ?? []).filter(active).filter(row => !retained.has(row)).map(row => ({
    eventId: row.id ?? null, victimId: row.victimId, killerId: row.killerId, gameRound: row.gameRound, lethal: row.lethal,
  }));
  return { expected, edits, queries, ghosts };
}
export function compareExpected(expected, actual) {
  return stable(expected) === stable(actual);
}

/** The reviewed audit is an exact identity/value approval, never a field wildcard. */
export function matchesDeadKillerApproval(audit, identity, change) {
  return (audit?.recordsDetail ?? []).some(row => row.directory === identity.directory && row.file === identity.file
    && row.inputDigest === identity.inputDigest && row.queries.some(query => query.kind === change.kind
      && query.id === change.id && compareExpected(query.before, change.before) && compareExpected(query.after, change.after)));
}

/** A D5 allowance identifies the complete independent D4-to-D5 delta of one input. */
export function matchesScalarApproval(audit, identity, delta) {
  return (audit?.recordsDetail ?? []).some(row => row.directory === identity.directory && row.file === identity.file
    && row.inputDigest === identity.inputDigest && ['queries', 'fields', 'events'].every(key => compareExpected(row[key], delta[key])));
}
export function independentScalarChanges(record, before = independentExpected(record, { scalar: false }), after = independentExpected(record)) {
  const queries = [], fields = [], events = [], room = record.input;
  for (let index = 0; index < after.queries.length; index++) {
    for (const kind of ['strict', 'compatibility']) {
      const shape = kind === 'strict' ? value => value : legacyShape;
      const oldValue = shape(before.queries[index][kind]), newValue = shape(after.queries[index][kind]);
      if (!compareExpected(oldValue, newValue)) queries.push({ kind, id: after.queries[index].playerId, before: oldValue, after: newValue });
    }
  }
  for (const field of Object.keys(after.expected)) {
    if (compareExpected(before.expected[field], after.expected[field])) continue;
    if (['eliminations', 'strictEliminations'].includes(field)) {
      for (let index = 0; index < after.expected[field].length; index++) {
        const oldRow = before.expected[field][index], newRow = after.expected[field][index];
        if (!compareExpected(oldRow, newRow)) fields.push({ field, subject: newRow.playerId, before: oldRow.round, after: newRow.round });
      }
    } else fields.push({ field, subject: room.current?.rankings?.[1] ?? null, before: before.expected[field], after: after.expected[field] });
  }
  const raw = room.current?.combatEvents ?? [];
  const describe = row => ({ index: raw.indexOf(row), id: row.id ?? null, killerId: row.killerId,
    victimId: row.victimId, gameRound: row.gameRound, lethal: row.lethal });
  for (const [kind, reader] of [['compatibility', referenceCombatEvents], ['strict', referenceStrictEvents]]) {
    const oldRows = reader(room, { scalar: false }), newRows = reader(room);
    if (compareExpected(oldRows, newRows)) continue;
    events.push({ kind, before: oldRows.map(row => raw.indexOf(row)), after: newRows.map(row => raw.indexOf(row)),
      removed: oldRows.filter(row => !newRows.includes(row)).map(describe), restored: newRows.filter(row => !oldRows.includes(row)).map(describe) });
  }
  return { queries, fields, events };
}

/** Reports every changed field against the reviewed original 44 and optional exact batch audit. */
export async function auditEarliestAcceptance({ corpusRoot, reportDirectory, priorAudit, candidate = null, strictCandidate = null,
  frozenManifest = null, deadKillerAudit = null, scalarAudit = null, eventCandidate = null }) {
  const reportRoot = resolve(reportDirectory), corpus = resolve(corpusRoot);
  if (!relative(corpus, reportRoot).startsWith('..')) throw new Error('Reports must not overwrite the frozen corpus.');
  await mkdir(reportRoot, { recursive: true });
  const startedAt = new Date().toISOString(), previous = JSON.parse(await readFile(priorAudit, 'utf8'));
  if (candidate && !frozenManifest) throw new Error('Candidate comparison requires the independently frozen corpus manifest.');
  if (candidate && scalarAudit && !eventCandidate) throw new Error('D5 candidate acceptance requires both complete effective event projections.');
  const frozen = frozenManifest ? JSON.parse(await readFile(frozenManifest, 'utf8')) : null;
  const approved = new Set(previous.examples.map(row => `${row.directory}/${row.file}/${row.id}`));
  const reviewed = deadKillerAudit ? JSON.parse(await readFile(deadKillerAudit, 'utf8')) : null;
  const additional = (reviewed?.recordsDetail ?? []).flatMap(row => row.queries.map(query => ({
    directory: row.directory, file: row.file, inputDigest: row.inputDigest, ...query })));
  const additionKey = row => stable([row.directory, row.file, row.inputDigest, row.kind, row.id]);
  if (reviewed && (reviewed.additionalStrictQueries !== 45 || reviewed.additionalCompatibilityQueries !== 45
    || additional.filter(row => row.kind === 'strict').length !== 45
    || additional.filter(row => row.kind === 'compatibility').length !== 45
    || new Set(additional.map(additionKey)).size !== additional.length)) throw new Error('Expected the reviewed 45 exact strict/compatibility batch changes.');
  const admitted = new Set();
  const scalarReview = scalarAudit ? JSON.parse(await readFile(scalarAudit, 'utf8')) : null;
  const scalarKey = row => stable([row.directory, row.file, row.inputDigest]);
  if (scalarReview && (scalarReview.format !== 'd5-independent-scalar-review-v1' || scalarReview.candidateRead !== false
    || scalarReview.records !== 38825 || scalarReview.queries !== 338831 || scalarReview.d4ModeDisagreements.length
    || new Set(scalarReview.recordsDetail.map(scalarKey)).size !== scalarReview.recordsDetail.length))
    throw new Error('D5 review must be an independent, complete, exact frozen-input audit.');
  const admittedScalars = new Set(), unapprovedScalarChanges = [], eventMismatches = [], scalarChanges = [], inputMutations = [];
  const manifest = [], changes = [], actualDifferences = [], extraQueries = [], oldSources = [], ghosts = [], queryMismatches = [];
  const stats = { records: 0, queries: 0, sameQueries: 0, changedQueries: 0, supplementedQueries: 0,
    states: {}, byDirectory: {}, proposedFields: {}, candidateMatches: 0, candidateMismatches: 0,
    candidateQueryMatches: 0, candidateQueryMismatches: 0, baselineChangedQueries: 0,
    candidateEventMatches: 0, candidateEventMismatches: 0 };
  for (const directory of ['tests-v3', 'archived', 'combinations']) {
    const folder = join(corpus, `strict-${directory}`), local = stats.byDirectory[directory] = { records: 0, queries: 0 };
    for (const file of (await readdir(folder)).filter(name => name.endsWith('.json')).sort()) {
      const raw = await readFile(join(folder, file), 'utf8'), record = JSON.parse(raw);
      const inputBefore = stable(record.input);
      if (record.kind !== 'grants' || !record.output?.strictEliminations) throw new Error(`Not a frozen strict record: ${file}`);
      manifest.push({ file: `${directory}/${file}`, sha256: hash(raw), inputDigest: record.inputDigest });
      const derived = independentExpected(record, { scalar: !!scalarReview });
      const baseline = scalarReview ? independentExpected(record, { scalar: false }) : derived;
      if (scalarReview) {
        const delta = independentScalarChanges(record, baseline, derived);
        if (delta.queries.length || delta.fields.length || delta.events.length) {
          const identity = { directory, file, inputDigest: record.inputDigest };
          scalarChanges.push({ ...identity, ...delta });
          if (matchesScalarApproval(scalarReview, identity, delta)) admittedScalars.add(scalarKey(identity));
          else unapprovedScalarChanges.push({ ...identity, ...delta });
        }
      }
      const queryCandidate = strictCandidate ? await strictCandidate(record.input) : null;
      stats.records++; local.records++;
      for (const query of derived.queries) {
        stats.queries++; local.queries++;
        stats.states[query.strict.state] = (stats.states[query.strict.state] ?? 0) + 1;
        if (query.supplemental) stats.supplementedQueries++;
        if (compareExpected(query.old, query.strict)) stats.sameQueries++;
        else {
          stats.changedQueries++;
        }
        const priorQuery = baseline.queries.find(row => row.playerId === query.playerId);
        if (!compareExpected(priorQuery.old, priorQuery.strict)) {
          stats.baselineChangedQueries++;
          if (!approved.has(`${directory}/${file}/${query.playerId}`)
            && !matchesDeadKillerApproval(reviewed, { directory, file, inputDigest: record.inputDigest },
              { kind: 'strict', id: query.playerId, before: priorQuery.old, after: priorQuery.strict }))
            extraQueries.push({ directory, file, ...priorQuery });
        }
        if (!compareExpected(legacyShape(query.strict), legacyShape(query.compatibility)))
          oldSources.push({ directory, file, ...query });
        if (queryCandidate) {
          const received = await queryCandidate(query.playerId);
          if (compareExpected(query.strict, received)) stats.candidateQueryMatches++;
          else {
            stats.candidateQueryMismatches++;
            queryMismatches.push({ directory, file, inputDigest: record.inputDigest, playerId: query.playerId,
              expected: query.strict, actual: received });
          }
        }
      }
      if (baseline.edits.length) {
        for (const edit of baseline.edits) {
          stats.proposedFields[edit.field] = (stats.proposedFields[edit.field] ?? 0) + 1;
          const kind = { eliminations: 'compatibility', strictEliminations: 'strict' }[edit.field];
          if (kind && matchesDeadKillerApproval(reviewed, { directory, file, inputDigest: record.inputDigest },
            { kind, id: edit.subject, before: edit.before, after: edit.after }))
            admitted.add(additionKey({ directory, file, inputDigest: record.inputDigest, kind, id: edit.subject }));
        }
        changes.push({ directory, file, inputDigest: record.inputDigest, roomId: record.input.id, edits: baseline.edits });
      }
      if (derived.ghosts.length) ghosts.push({ directory, file, inputDigest: record.inputDigest,
        roomId: record.input.id, events: derived.ghosts });
      if (eventCandidate) {
        const actual = await eventCandidate(record.input);
        for (const [kind, reader] of [['compatibility', referenceCombatEvents], ['strict', referenceStrictEvents]]) {
          const expected = reader(record.input, { scalar: !!scalarReview });
          if (compareExpected(expected, actual[kind])) stats.candidateEventMatches++;
          else {
            stats.candidateEventMismatches++;
            eventMismatches.push({ directory, file, inputDigest: record.inputDigest, kind, expected, actual: actual[kind] });
          }
        }
      }
      if (candidate) {
        let actual;
        try { actual = await candidate(record.input); }
        catch (error) { actual = { error: { name: error.name, message: error.message } }; }
        if (compareExpected(derived.expected, actual)) stats.candidateMatches++;
        else {
          stats.candidateMismatches++;
          const fields = [...new Set([...Object.keys(derived.expected), ...Object.keys(actual ?? {})])]
            .filter(key => !compareExpected(derived.expected[key], actual?.[key]))
            .map(field => ({ field, frozen: record.output[field], expected: derived.expected[field], actual: actual?.[field] }));
          actualDifferences.push({ directory, file, inputDigest: record.inputDigest, fields });
        }
      }
      if (stable(record.input) !== inputBefore) inputMutations.push({ directory, file, inputDigest: record.inputDigest });
    }
    await writeFile(join(reportRoot, 'progress.json'), JSON.stringify({ directory, ...stats }, null, 2) + '\n');
  }
  const exactApproved = changes.flatMap(row => row.edits.filter(edit => edit.field === 'strictEliminations')
    .map(edit => `${row.directory}/${row.file}/${edit.subject}`));
  const missingApproved = [...approved].filter(key => !exactApproved.includes(key));
  const missingDeadKiller = additional.filter(row => !admitted.has(additionKey(row)));
  const missingScalarChanges = (scalarReview?.recordsDetail ?? []).filter(row => !admittedScalars.has(scalarKey(row)));
  const unapprovedEdits = changes.flatMap(row => row.edits.filter(edit =>
    !approved.has(`${row.directory}/${row.file}/${edit.subject}`)
    && !matchesDeadKillerApproval(reviewed, row, { kind: { eliminations: 'compatibility', strictEliminations: 'strict' }[edit.field],
      id: edit.subject, before: edit.before, after: edit.after })).map(edit => ({ directory: row.directory, file: row.file, ...edit })));
  const corpusMutations = [];
  if (frozen && stable(manifest) !== stable(frozen)) corpusMutations.push({ reason: 'frozen_manifest_changed' });
  if (scalarReview && hash(stable(manifest)) !== scalarReview.corpusManifestSha256)
    corpusMutations.push({ reason: 'scalar_review_manifest_changed' });
  for (const entry of manifest) {
    const [directory, ...name] = entry.file.split('/');
    const current = hash(await readFile(join(corpus, `strict-${directory}`, ...name)));
    if (current !== entry.sha256) corpusMutations.push({ file: entry.file, before: entry.sha256, after: current });
  }
  const report = { format: 'earliest-acceptance-v1', startedAt, finishedAt: new Date().toISOString(), corpusRoot: corpus, priorAudit: resolve(priorAudit),
    priorAuditSha256: hash(await readFile(priorAudit)), corpusManifestSha256: hash(stable(manifest)),
    frozenManifest: frozenManifest ? resolve(frozenManifest) : null,
    deadKillerAudit: deadKillerAudit ? resolve(deadKillerAudit) : null,
    deadKillerAuditSha256: deadKillerAudit ? hash(await readFile(deadKillerAudit)) : null,
    scalarAudit: scalarAudit ? resolve(scalarAudit) : null,
    scalarAuditSha256: scalarAudit ? hash(await readFile(scalarAudit)) : null,
    scalarChanges, missingScalarChanges, unapprovedScalarChanges, eventMismatches, inputMutations,
    stats, approved44: approved.size, approvedDeadKiller45: reviewed ? 45 : 0, missingApproved, missingDeadKiller,
    extraQueries, priorityDisagreements: oldSources, unapprovedEdits, corpusMutations,
    changes, ghosts, actualDifferences, queryMismatches, candidateChecked: !!candidate, allStrictQueriesChecked: !!strictCandidate,
    accepted: !extraQueries.length && !missingApproved.length && !missingDeadKiller.length && !oldSources.length && !unapprovedEdits.length && !corpusMutations.length
      && !missingScalarChanges.length && !unapprovedScalarChanges.length && !eventMismatches.length && !inputMutations.length
      && stats.queries === 338831 && stats.baselineChangedQueries === 44 + (reviewed ? 45 : 0) && (!candidate || !stats.candidateMismatches)
      && (!eventCandidate || stats.candidateEventMatches === 77650 && !stats.candidateEventMismatches)
      && (!strictCandidate || stats.candidateQueryMatches === 338831 && !stats.candidateQueryMismatches) };
  await writeFile(join(reportRoot, 'corpus-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(reportRoot, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).map(arg => {
    const split = arg.indexOf('='); return split < 0 ? [arg.replace(/^--/, ''), true] : [arg.slice(2, split), arg.slice(split + 1)];
  }));
  if (!args.corpus || !args.report || !args['prior-audit']) throw new Error('Usage: earliest-acceptance.mjs --corpus=<frozen-grants> --report=<new-log-dir> --prior-audit=<review-details.json> --frozen-manifest=<independent-manifest.json> [--dead-killer-audit=<reviewed-impact.json>] [--scalar-audit=<independent-scalar-impact.json>] [--audit-only]');
  const candidate = args['audit-only'] ? null : (await import('#scripts/dev/rules/grants-projection.mjs')).candidateGrantsProjection;
  const build = args['audit-only'] ? null : (await import('#server/engine/rules/index.mjs')).buildRoomTimeline;
  const strictCandidate = build ? room => {
    const timeline = build(room);
    return id => { const { state, value } = timeline.eliminationRound(id); return { state, value }; };
  } : null;
  const eventReader = !args['audit-only'] && args['scalar-audit'] ? await import('#server/ingest/combat/ingest-combat-state.mjs') : null;
  const strictEvents = eventReader ? await import('#server/engine/rules/adapters/fact-readers/common.mjs') : null;
  const eventCandidate = eventReader ? room => ({ compatibility: eventReader.effectiveCombatEvents(room), strict: strictEvents.effectiveFactEvents(room) }) : null;
  const report = await auditEarliestAcceptance({ corpusRoot: args.corpus, reportDirectory: args.report, priorAudit: args['prior-audit'],
    candidate, strictCandidate, eventCandidate, frozenManifest: args['frozen-manifest'], deadKillerAudit: args['dead-killer-audit'], scalarAudit: args['scalar-audit'] });
  console.log(JSON.stringify({ ...report, changes: report.changes.length, ghosts: report.ghosts.length,
    scalarChanges: report.scalarChanges.length, eventMismatches: report.eventMismatches.length,
    actualDifferences: report.actualDifferences.length, extraQueries: report.extraQueries.length, priorityDisagreements: report.priorityDisagreements.length }, null, 2));
  process.exitCode = report.accepted ? 0 : 1;
}
