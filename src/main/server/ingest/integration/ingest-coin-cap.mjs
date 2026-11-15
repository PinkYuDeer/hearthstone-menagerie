import { randomUUID } from 'node:crypto';
import { contentHash } from "#server/ingest/service/store.mjs";
import { ingestRuleSnapshotMatchesRoom, validateIngestRuleSnapshot } from "./ingest-rule-evidence.mjs";

const clone = structuredClone;
const cap = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000;
const finalTrigger = value => /^(?:player_terminal:(?:WON|LOST|TIED|CONCEDED)|persistent_hero_lethal_transition|local_concession|game_end)$/.test(value ?? '');
const scope = room => [room.id, room.roundNumber, room.current?.companionAttemptId ?? null, room.formalCompanion?.gameUuid ?? null];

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

function applyReport(room, result, { now, id }) {
  const reports = room.current.achievementReports ??= [];
  // A human registration remains authoritative, including a same-value takeover.
  if (room.current.records.facts.achievementClaims.some(claim => claim.playerId === result.playerId)) return;
  const previous = reports.find(report => report.playerId === result.playerId && report.authority === 'ingest_auto');
  if (result.state !== 'final' && !previous) return;
  const status = result.state === 'final' ? 'approved' : 'pending';
  if (previous && previous.evidenceDigest === result.evidenceDigest && previous.status === status
      && previous.coinCap === result.coinCap) return;
  const at = now(), actor = { name: '伴侣自动采集', role: 'system', playerId: result.playerId };
  if (previous) remember(previous, at);
  const report = { id: previous?.id ?? id(), playerId: result.playerId,
    playerName: room.players.find(player => player.id === result.playerId)?.name ?? '',
    coinCap: result.state === 'final' ? result.coinCap : null, status,
    revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? at, updatedAt: at,
    submittedBy: actor, resolvedAt: status === 'approved' ? at : null,
    resolvedBy: status === 'approved' ? clone(actor) : null, judgeNote: '',
    revisions: previous?.revisions ?? [], authority: 'ingest_auto', source: 'ingest',
    evidenceDigest: result.evidenceDigest, evidenceState: result.state };
  if (previous) Object.assign(previous, report); else reports.push(report);
}

/** Called by the website inside its room/evidence/cursor SQLite transaction. */
export function applyCoinCapSnapshot(room, snapshot, { now = () => new Date().toISOString(), id = randomUUID } = {}) {
  if (!room || room.formalCompanion?.version !== 2 || !snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)
      || room.rounds?.some(round => round.number === room.roundNumber && round.confirmedAt)) return false;
  validateIngestRuleSnapshot(snapshot, { ...snapshot, snapshotId: `rules-${snapshot.digest}` });
  const currentScope = scope(room), ledger = room.current.ingestCoinCapLedger;
  if (ledger && JSON.stringify(ledger.scope) === JSON.stringify(currentScope) && ledger.snapshotDigest === snapshot.digest) return false;
  const results = room.players.filter(player => !player.managed && !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat)
    && player.seat >= 1 && player.seat <= 8).map(player => evaluate(snapshot, player.id));
  room.current.ingestCoinCapLedger = { scope: currentScope, snapshotDigest: snapshot.digest };
  room.formalCompanion.coinCaps = results.map(({ evidenceDigest: _digest, ...result }) => result);
  for (const result of results) applyReport(room, result, { now, id });
  return true;
}

/** Pure display projection over the admitted seal, never stored as a verdict. */
export function projectCoinCapStates(room) {
  const snapshot = room.current?.ingestEvidence?.snapshot;
  if (!snapshot || !ingestRuleSnapshotMatchesRoom(snapshot, room)) return [];
  return room.players.filter(player => !player.managed && !['left', 'retired'].includes(player.membership))
    .map(player => {
      const { evidenceDigest: _digest, ...result } = evaluate(snapshot, player.id);
      return result;
    });
}

/** Record-only admission for the new command transaction. Automatic display
 * evaluations remain a projection and are deliberately absent from this patch. */
export function coinCapEvidencePatch(room, snapshot, { at, id } = {}) {
  if (typeof at !== 'string' || !at || typeof id !== 'function') throw new TypeError('Coin-cap admission requires injected time and id');
  if (!room || room.formalCompanion?.version !== 2 || !snapshot
      || !ingestRuleSnapshotMatchesRoom(snapshot, room)
      || room.rounds?.some(round => (round.number ?? round.roundNumber) === room.roundNumber && round.confirmedAt))
    throw Object.assign(new Error('铸币原始证据不属于当前进行中的对局'), { status: 409 });
  validateIngestRuleSnapshot(snapshot, { ...snapshot, snapshotId: `rules-${snapshot.digest}` });
  const work = clone(room);
  if (!applyCoinCapSnapshot(work, snapshot, { now: () => at, id })) return { patch: {} };
  return { patch: { 'current.achievementReports': work.current.achievementReports ?? [],
    'current.ingestCoinCapLedger': work.current.ingestCoinCapLedger } };
}
