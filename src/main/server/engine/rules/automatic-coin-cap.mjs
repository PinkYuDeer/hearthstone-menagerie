import { contentHash } from '#server/ingest/service/store.mjs';
import { observationInputs, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { originalSource } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { frozenInPlace } from '#server/engine/rules/shared/immutable.mjs';

const clone = structuredClone;
const cap = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000;
const finalTrigger = value => /^(?:player_terminal:(?:WON|LOST|TIED|CONCEDED)|persistent_hero_lethal_transition|local_concession|game_end)$/.test(value ?? '');

function observations(snapshot, playerId) {
  const latest = [];
  for (const source of snapshot.sources) {
    const rows = source.rounds.flatMap(round => (round.sections.coinCaps ?? [])
      .filter(record => record.playerId === playerId).map(record => ({ ...record, gameRound: round.round })));
    const sequence = Math.max(0, ...rows.map(row => row.seq));
    // Duplicate source sequence with different contents remains a conflict.
    for (const row of rows.filter(row => row.seq === sequence)) latest.push({ ...row, sourceId: source.sourceId });
  }
  return latest;
}

/** Actual physical computation over the original admitted snapshot, not a saved report decoder. */
export function evaluateCoinCap(snapshot, playerId) {
  const rows = observations(snapshot, playerId);
  const valid = row => row.missing.length === 0 && row.value.kind === 'coin_cap_snapshot'
    && cap(row.value.coinCap) && row.value.coinCapEvidence === 'battlegrounds_gold_cap:3148'
    && ['observed_tag_state', 'post_gap_partial'].includes(row.value.stateQuality)
    && (row.value.final === false || row.value.final === true && finalTrigger(row.value.trigger));
  const values = [...new Set(rows.filter(valid).map(row => JSON.stringify([row.value.coinCap, row.value.final])))];
  const state = values.length > 1 ? 'conflict' : !rows.length || rows.some(row => !valid(row)) ? 'pending_evidence'
    : rows.every(row => row.value.final) ? 'final' : 'observed';
  const reliable = ['observed', 'final'].includes(state);
  return { playerId, coinCap: reliable ? rows[0].value.coinCap : null,
    gameRound: rows.length ? Math.max(...rows.map(row => row.gameRound)) || null : null,
    final: state === 'final', state, source: 'automatic',
    evidenceDigest: contentHash(rows.map(row => ({ sourceId: row.sourceId, seq: row.seq,
      gameRound: row.gameRound, proof: row.proof, value: row.value, missing: row.missing }))) };
}

/** The old literal labels belong exclusively to this independent historical audit/signature material. */
function rememberSignature(report, at) {
  const revisions = clone(report?.revisions ?? []);
  if (report) revisions.push({ coinCap: report.coinCap, status: report.status, authority: report.authority,
    source: report.source, evidenceDigest: report.evidenceDigest, submittedBy: clone(report.submittedBy),
    resolvedBy: clone(report.resolvedBy ?? null), judgeNote: report.judgeNote ?? '',
    updatedAt: report.updatedAt ?? report.createdAt, replacedAt: at,
    replacedBy: { name: '伴侣自动采集', role: 'system' } });
  return revisions;
}

/** Replay identity, generation and time come only from the real admission event and frozen roster. */
function nextReport(players, result, previous, signature, at, reportId) {
  const status = result.state === 'final' ? 'approved' : 'pending';
  const actor = { name: '伴侣自动采集', role: 'system', playerId: result.playerId };
  return { id: reportId, playerId: result.playerId,
    playerName: players.find(player => player.id === result.playerId)?.name ?? '',
    coinCap: result.state === 'final' ? result.coinCap : null, status,
    revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? at, updatedAt: at,
    submittedBy: actor, resolvedAt: status === 'approved' ? at : null,
    resolvedBy: status === 'approved' ? clone(actor) : null, judgeNote: '',
    revisions: rememberSignature(signature, at), authority: 'automatic', source: 'automatic',
    evidenceDigest: result.evidenceDigest, evidenceState: result.state };
}

function historicalReport(report) {
  const material = clone(report);
  material.authority = 'ingest_auto';
  material.source = 'ingest';
  return material;
}

function replay(seeds, admitted) {
  const reports = seeds.map(seed => ({ projection: clone(seed.projection), signature: clone(seed.signature) }));
  for (const { snapshot, admission } of admitted) for (const event of admission.coinCapUpdates ?? []) {
    if (!admission.players.some(player => player.id === event.playerId)) continue;
    const previous = reports.find(row => row.projection.playerId === event.playerId);
    const result = evaluateCoinCap(snapshot, event.playerId);
    const projection = nextReport(admission.players, result, previous?.projection, previous?.signature, admission.at, event.reportId);
    const value = { projection, signature: historicalReport(projection) };
    if (previous) Object.assign(previous, value); else reports.push(value);
  }
  return reports;
}

function emptyObservationBoundary(room, boundary) {
  const records = room.current?.records?.observations;
  return records?.scope === null
    && Array.isArray(records.sources) && records.sources.length === 0
    && Array.isArray(records.admissions) && records.admissions.length === 0
    && records.watermarks && Object.keys(records.watermarks).length === 0
    && boundary.scope === null && boundary.snapshot === null && boundary.selectedSnapshotAdmission === null
    && Array.isArray(boundary.sourceInputs) && boundary.sourceInputs.length === 0
    && Array.isArray(boundary.admittedSnapshotAdmissions) && boundary.admittedSnapshotAdmissions.length === 0
    && Array.isArray(boundary.diagnostics) && boundary.diagnostics.length > 0
    && boundary.diagnostics.every(item => item.code === 'observation_scope_missing');
}

/** Only the selected canonical boundary can supply seeds and actual ordered admission events. */
function coinCapProjection(room) {
  const records = room.current?.records?.observations;
  if (!Object.hasOwn(room ?? {}, 'observationInputs') || room.observationInputs == null) {
    if (records?.sources?.length || records?.admissions?.length || Object.keys(records?.watermarks ?? {}).length)
      throw new TypeError('Invalid canonical coin-cap boundary');
    return [];
  }
  const boundary = observationInputs(room, observationScope(room)).value;
  if (boundary === null && emptyObservationBoundary(room, room.observationInputs)) return [];
  if (!boundary || !Array.isArray(boundary.sourceInputs) || !Array.isArray(boundary.admittedSnapshotAdmissions))
    throw new TypeError('Invalid canonical coin-cap boundary');
  const seeds = boundary.sourceInputs.filter(input => input.kind === 'coin-cap').filter(input => input.data.replaySeed === true)
    .map(source => ({ projection: { id: source.reference.key.id, playerId: source.binding.playerId,
      playerName: source.data.playerName, coinCap: source.data.coinCap, revision: source.data.revision,
      status: source.sourceState.status, ...source.metadata, evidenceDigest: source.data.evidenceDigest,
      authority: 'automatic', source: 'automatic' },
    // Original body is used only for previous audit/signature material, never eligibility or generation.
    signature: clone(originalSource(room, source)) }));
  return replay(seeds, boundary.admittedSnapshotAdmissions);
}

/** Independent, immutable RAM results; no F ownership or J review is folded into automatic evidence. */
export function automaticCoinCapReports(room) {
  return frozenInPlace(coinCapProjection(room).map(row => row.projection));
}

/** Exact old report body for audit/hash readers only. Never feed this material back into a source input. */
export function coinCapReportSignatureMaterial(room, recordOrId) {
  const record = recordOrId?.record ?? recordOrId;
  const reportId = typeof recordOrId === 'string' ? recordOrId
    : record?.claim?.id ?? record?.projection?.id ?? record?.source?.reference.key.id;
  const report = coinCapProjection(room).find(row => row.projection.id === reportId);
  if (report) return clone(report.signature);
  const source = record?.source;
  return source?.kind === 'coin-cap' && source.origin.source.kind === 'legacy_automatic'
    ? clone(originalSource(room, source)) : null;
}
