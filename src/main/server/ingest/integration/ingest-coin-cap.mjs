import { contentHash } from "#server/ingest/service/store.mjs";
import { ingestRuleSnapshotMatchesRoom, validateIngestRuleSnapshot } from "./ingest-rule-evidence.mjs";

const clone = structuredClone;
const cap = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000;
const finalTrigger = value => /^(?:player_terminal:(?:WON|LOST|TIED|CONCEDED)|persistent_hero_lethal_transition|local_concession|game_end)$/.test(value ?? '');
const scope = room => [room.id, room.roundNumber, room.current?.records.observations.attempt?.id ?? null,
  room.current?.records.observations.scope?.gameUuid ?? null];

function remember(report, at) {
  report.revisions ??= [];
  report.revisions.push({ coinCap: report.coinCap, status: report.status, authority: report.authority,
    source: report.source, evidenceDigest: report.evidenceDigest, submittedBy: clone(report.submittedBy),
    resolvedBy: clone(report.resolvedBy ?? null), judgeNote: report.judgeNote ?? '',
    updatedAt: report.updatedAt ?? report.createdAt, replacedAt: at,
    replacedBy: { name: '伴侣自动采集', role: 'system' } });
}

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

function evaluate(snapshot, playerId) {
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
    final: state === 'final', state, source: 'ingest',
    evidenceDigest: contentHash(rows.map(row => ({ sourceId: row.sourceId, seq: row.seq,
      gameRound: row.gameRound, proof: row.proof, value: row.value, missing: row.missing }))) };
}

/** A report is reconstructed from an observed value and its real admission identity/time. */
function nextReport(players, result, previous, at, reportId) {
  if (previous) remember(previous, at);
  const status = result.state === 'final' ? 'approved' : 'pending';
  const actor = { name: '伴侣自动采集', role: 'system', playerId: result.playerId };
  return { id: reportId, playerId: result.playerId,
    playerName: players.find(player => player.id === result.playerId)?.name ?? '',
    coinCap: result.state === 'final' ? result.coinCap : null, status,
    revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? at, updatedAt: at,
    submittedBy: actor, resolvedAt: status === 'approved' ? at : null,
    resolvedBy: status === 'approved' ? clone(actor) : null, judgeNote: '',
    revisions: previous?.revisions ?? [], authority: 'ingest_auto', source: 'ingest',
    evidenceDigest: result.evidenceDigest, evidenceState: result.state };
}

/** Replay only explicit report-admission events, never infer one from a saved aggregate. */
export function reconstructCoinCapReports(originals, admitted) {
  const reports = clone(originals ?? []);
  for (const { snapshot, admission } of admitted) for (const event of admission.coinCapUpdates ?? []) {
    if (!admission.players.some(player => player.id === event.playerId)) continue;
    const previous = reports.find(row => row.playerId === event.playerId && row.authority === 'ingest_auto');
    const result = evaluate(snapshot, event.playerId);
    const report = nextReport(admission.players, result, previous, admission.at, event.reportId);
    if (previous) Object.assign(previous, report); else reports.push(report);
  }
  return reports;
}

/** Pure display projection over the admitted seal, never stored as a verdict. */
export function projectCoinCapStates(room) {
  const snapshot = room.observationInputs?.snapshot;
  if (!snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)) return [];
  return room.players.filter(player => !player.managed && !['left', 'retired'].includes(player.membership))
    .map(player => {
      const { evidenceDigest: _digest, ...result } = evaluate(snapshot, player.id);
      return result;
    });
}

/** Record-only admission for the new command transaction. Automatic display
 * evaluations remain a projection and are deliberately absent from this patch. */
/** @param {import('#server/engine/room/records/room-record-types.js').DraftRoom} room
 * @param {import('#server/engine/room/records/observation-input-types.js').SealedRuleSnapshot} snapshot
 * @param {{at?:string,id?:()=>string}} [options] */
export function coinCapEvidencePatch(room, snapshot, { at, id } = {}) {
  if (typeof at !== 'string' || !at || typeof id !== 'function') throw new TypeError('Coin-cap admission requires injected time and id');
  if (!room || !snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)
    || room.rounds?.some(round => (round.number ?? round.roundNumber) === room.roundNumber && round.confirmedAt))
    throw Object.assign(new Error('铸币原始证据不属于当前进行中的对局'), { status: 409 });
  validateIngestRuleSnapshot(snapshot, { ...snapshot, snapshotId: `rules-${snapshot.digest}` });
  const records = room.current.records.observations, currentScope = scope(room), ledger = records.watermarks.coinCap;
  if (ledger && JSON.stringify(ledger.scope) === JSON.stringify(currentScope) && ledger.snapshotDigest === snapshot.digest) return { patch: {} };
  const admissions = clone(records.admissions), admission = admissions.findLast(row => row.document.kind === 'sealed_snapshot'
    && 'digest' in row && row.digest === snapshot.digest);
  if (!admission || !('digest' in admission)) throw new TypeError('Coin-cap admission requires the exact admitted snapshot');
  const reports = room.observationInputs?.automatic.achievementReports ?? [], updates = [];
  for (const player of room.players.filter(row => !row.managed && !['left', 'retired'].includes(row.membership)
    && Number.isInteger(row.seat) && row.seat >= 1 && row.seat <= 8)) {
    if (room.current.records.facts.achievementClaims.some(claim => claim.playerId === player.id)) continue;
    const result = evaluate(snapshot, player.id), previous = reports.find(row => row.playerId === player.id && row.authority === 'ingest_auto');
    if (result.state !== 'final' && !previous) continue;
    const status = result.state === 'final' ? 'approved' : 'pending';
    if (previous && previous.evidenceDigest === result.evidenceDigest && previous.status === status && previous.coinCap === result.coinCap) continue;
    updates.push({ playerId: player.id, reportId: previous?.id ?? id() });
  }
  if (updates.length) admission.coinCapUpdates = updates;
  return { patch: { 'current.records.observations.admissions': admissions,
    'current.records.observations.watermarks': { ...clone(records.watermarks), coinCap: { scope: currentScope, snapshotDigest: snapshot.digest } } } };
}
