/**
 * 取证约束：
 * 黑暗之赐逐回合计数要求同一本人来源和区间从真实招募开始连续到真实战果；一次已确认主动按钮选择只计一次，发现类别和按钮累
 * 计值不能替代次数。幽灵战果可闭合该窗口，证明由服务端检查原始载荷生成；完整窗口之外的正观察仅提供次数下界，矛盾不被完整
 * 零值掩盖。
 */
import { executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import { factInput, factPlayerId } from '#server/engine/rules/shared/fact-records.mjs';
import { combatResultProven } from '#server/engine/rules/facts/support/combat-result.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { selected, keyObject } from '#server/engine/rules/facts/support/common.mjs';
import { executionScopeMatches } from '#server/engine/rules/facts/support/common.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { provenObservations, primaryObservation, sourceInterrupted, observationRef } from '#server/ingest/storage/continuity.mjs';

const recruitQualities = new Set(['observed', 'observed_partial', 'complete', 'observed_complete',
  'log_local_binding', 'manual_identity_binding']);
const sameKey = (a, b) => a.playerId === b.playerId && a.gameRound === b.gameRound;

function recruitStart(record, gameRound) {
  const v = record.value;
  if (v.kind !== 'player_snapshot' || record.phase !== 'recruit' || v.boundary !== 'round_start') return null;
  const known = v.frameBoundary === 'round_start' && v.framePlayerIdsUnique === true
    && integer(v.framePlayerCount, 1, 8) && recruitQualities.has(v.frameQuality) && recruitQualities.has(v.quality)
    && v.frameComplete !== false && v.complete !== false && record.sourceContext.intervalId != null
    && !(record.missing ?? []).some(issue => /^(frame[A-Za-z]*|boundary|quality|complete):/.test(issue));
  return { key: { playerId: record.playerId, gameRound }, state: known ? 'known' : 'unknown',
    value: null, intervalId: record.sourceContext.intervalId ?? null };
}

function combatEnd(record, gameRound) {
  const v = record.value;
  if (v.kind !== 'combat_result') return null;
  const known = record.phase === 'combat' && combatResultProven(record, gameRound)
    && record.playerId === v.localPlayerId && record.sourceContext.intervalId != null
    && !(record.missing ?? []).length;
  return { key: { playerId: record.playerId, gameRound }, state: known ? 'known' : 'unknown', value: null,
    intervalId: record.sourceContext.intervalId ?? null };
}

function windowInterrupted(snapshot, source, start, end) {
  const inSpan = record => record.seq >= start.seq && record.seq <= end.seq;
  const changedInterval = source.rounds.some(round => [...round.players, ...Object.values(round.sections).flat()]
    .some(record => inSpan(record) && record.sourceContext?.intervalId !== start.intervalId));
  const round = source.rounds.find(round => round.round === start.key.gameRound);
  const coverage = round?.sectionCoverage.selections;
  const rejected = snapshot.missing.some(item => item.sourceId === source.sourceId && item.section === 'selections'
    && (item.seq == null ? item.round === start.key.gameRound : inSpan(item)));
  return changedInterval || !coverage || coverage.observed === null || coverage.observed !== coverage.accepted || rejected
    || sourceInterrupted(snapshot, source, start.seq, end.seq, ['players', 'combatResults', 'selections']);
}

function selectedIds(value) {
  const values = Array.isArray(value) ? value : value == null ? [] : [value];
  const ids = values.map(item => item && typeof item === 'object' ? item.entityId : item);
  if (!ids.length || ids.some(id => typeof id !== 'string' && !Number.isSafeInteger(id))) return null;
  return JSON.stringify(ids.map(id => `${typeof id}:${id}`).sort());
}

function choiceKind(record) {
  const v = record.value;
  if (v.origin?.kind === 'active_dark_gift')
    return v.origin.sourceCardId === 'BG36_Button_DarkGift' ? 'active' : null;
  return ['hero_power', 'trinket'].includes(v.origin?.kind) ? 'other' : null;
}

function reliablePick(record, gameRound) {
  const v = record.value;
  return v.kind === 'selection_picked' && v.choiceId != null && record.phase === 'recruit'
    && v.quality === 'server_confirmed' && v.complete !== false && selectedIds(v.selected) !== null
    && choiceKind(record) === 'active' && (v.round == null || v.round === gameRound)
    && (v.opportunity?.playerId == null || v.opportunity.playerId === record.playerId)
    && !(record.missing ?? []).some(issue => /^(choiceId|kind|quality|round|origin|opportunity\.playerId|selected)([.:])/.test(issue));
}

function contradictoryChoice(rows) {
  const kinds = new Set(rows.map(record => choiceKind(record)).filter(Boolean));
  const signatures = new Set(rows.filter(record => record.value.kind === 'selection_picked'
    && record.value.quality === 'server_confirmed').map(record => selectedIds(record.value.selected)).filter(Boolean));
  return kinds.size > 1 || signatures.size > 1;
}

function observedMinimums(room, snapshot) {
  const picks = provenObservations(room, snapshot, 'selections', (record, gameRound) => {
    if (record.value.kind !== 'selection_picked' || record.value.choiceId == null || record.sourceContext.intervalId == null) return null;
    return { key: { playerId: record.playerId, gameRound }, choiceId: record.value.choiceId,
      intervalId: record.sourceContext.intervalId, state: reliablePick(record, gameRound) ? 'known' : 'unknown',
      phase: record.phase, record, value: null };
  });
  const choices = new Map(), bounds = new Map();
  for (const row of picks) {
    const id = JSON.stringify([row.sourceId, row.intervalId, row.choiceId]);
    const rows = choices.get(id) ?? [];
    rows.push(row); choices.set(id, rows);
  }
  const conflicts = [];
  for (const rows of choices.values()) {
    const first = rows.toSorted((a, b) => a.seq - b.seq)[0];
    if (contradictoryChoice(rows.map(row => row.record))) {
      conflicts.push({ ...first, state: 'conflict', refs: rows.flatMap(row => row.refs), value: null,
        reason: 'dark_gift_choice_disagrees' });
      continue;
    }
    const source = snapshot.sources.find(source => source.sourceId === first.sourceId);
    const uncertainEarlierPick = source.rounds.some(round => round.sections.selections.some(record => record.seq < first.seq
      && record.playerId === first.key.playerId && record.sourceContext.intervalId === first.intervalId
      && record.value.kind === 'selection_picked' && record.value.choiceId === first.choiceId
      && (round.round !== first.key.gameRound || record.phase !== 'recruit')));
    if (uncertainEarlierPick) continue;
    const proof = first.phase === 'recruit' && rows.find(row => row.state === 'known' && sameKey(row.key, first.key));
    if (!proof) continue;
    const id = JSON.stringify([first.sourceId, first.intervalId, first.key]);
    const bound = bounds.get(id) ?? { ...proof, minimum: 0, refs: [] };
    bound.minimum++;
    bound.refs.push(...proof.refs); bounds.set(id, bound);
  }
  return [...bounds.values(), ...conflicts];
}

function countWindow(room, snapshot, source, start, end) {
  const choices = new Map(), refs = [...start.refs, ...end.refs];
  let used = 0, incomplete = false, conflicting = false;
  for (const round of source.rounds) for (const record of round.sections.selections) {
    if (record.seq > end.seq) continue;
    const inWindow = record.seq >= start.seq;
    const primary = primaryObservation(room, snapshot, source, record, round.round)
      && record.playerId === start.key.playerId && record.sourceContext.intervalId === start.intervalId;
    if (inWindow && (!primary || round.round !== start.key.gameRound)) incomplete = true;
    // Keep earlier authenticated packets even when their quality is deficient:
    // filtering them must not move an old choice into a later physical round.
    if (record.playerId !== start.key.playerId || record.sourceContext.intervalId !== start.intervalId) continue;
    const v = record.value;
    // Hero selection belongs to pregame and cannot be an active-button use.
    if (v.category === 'hero_selection') continue;
    const id = v.choiceId == null ? `unidentified:${record.seq}` : `${typeof v.choiceId}:${v.choiceId}`;
    const rows = choices.get(id) ?? [];
    rows.push({ record, gameRound: round.round, primary }); choices.set(id, rows);
  }
  for (const rows of choices.values()) {
    if (!rows.some(row => row.record.seq >= start.seq)) continue;
    const kinds = new Set(rows.map(row => choiceKind(row.record)).filter(Boolean));
    const picks = rows.filter(row => row.record.value.kind === 'selection_picked').sort((a, b) => a.record.seq - b.record.seq);
    const first = picks[0], current = first && first.gameRound === start.key.gameRound && first.record.seq >= start.seq;
    if (contradictoryChoice(rows.map(row => row.record))) { conflicting = true; continue; }
    // An explicitly known non-active provider cannot increment this counter.
    if (kinds.size === 1 && kinds.has('other') && rows.every(row => choiceKind(row.record) === 'other')) continue;
    const reliable = picks.some(({ record, gameRound, primary }) => primary && gameRound === first.gameRound && reliablePick(record, gameRound));
    const invalid = rows.some(({ record, gameRound }) => record.value.complete === false || record.missing?.includes('round:invalid')
      || record.value.round != null && record.value.round !== gameRound
      || record.value.opportunity?.playerId != null && record.value.opportunity.playerId !== record.playerId);
    if (!first || !reliable || invalid || first.record.phase !== 'recruit') { incomplete = true; continue; }
    // Choice IDs survive metadata enrichment. Their first picked event fixes the
    // physical round; a later copy never creates another button use.
    if (current) used++;
    else if (first.gameRound >= start.key.gameRound || windowInterrupted(snapshot, source,
      { ...start, seq: first.record.seq, key: { ...start.key, gameRound: first.gameRound } }, end)) incomplete = true;
    for (const { record } of rows) refs.push({ source: 'automatic', authority: 'automatic', identity: observationRef(source, record),
      evidenceRefs: [{ ...observationRef(source, record), snapshotDigest: snapshot.digest }] });
  }
  return { ...start, seq: end.seq, refs, state: conflicting ? 'conflict' : incomplete ? 'unknown' : 'known',
    value: conflicting || incomplete ? null : { used },
    ...(conflicting || incomplete ? { reason: 'dark_gift_window_incomplete' } : {}) };
}

function automaticDarkGiftCounts(room, snapshot) {
  const starts = provenObservations(room, snapshot, 'players', recruitStart);
  const ends = provenObservations(room, snapshot, 'combatResults', combatEnd);
  // A repeated round-start observation cannot restart coverage after a gap.
  const firstStarts = starts.filter(start => !starts.some(other => other.sourceId === start.sourceId
    && sameKey(other.key, start.key) && other.intervalId === start.intervalId && other.seq < start.seq));
  const results = firstStarts.map(start => {
    const source = snapshot.sources.find(source => source.sourceId === start.sourceId);
    const end = ends.filter(end => sameKey(start.key, end.key) && start.sourceId === end.sourceId
      && start.intervalId === end.intervalId && end.seq > start.seq && end.state === 'known')
      .sort((a, b) => a.seq - b.seq)[0];
    if (start.state !== 'known' || !end || windowInterrupted(snapshot, source, start, end))
      return { ...start, state: 'unknown', value: null, reason: 'dark_gift_window_incomplete' };
    return countWindow(room, snapshot, source, start, end);
  });
  // Incomplete captures do not prove an exact count, but a positively observed
  // use still contradicts a smaller count from an independently closed window.
  for (const bound of observedMinimums(room, snapshot)) {
    if (bound.state === 'conflict') { results.push(bound); continue; }
    const incompatible = results.some(row => row.state === 'known' && sameKey(row.key, bound.key) && row.value.used < bound.minimum);
    if (incompatible) results.push({ ...bound, state: 'conflict', value: null, reason: 'dark_gift_minimum_disagrees' });
    else if (!results.some(row => sameKey(row.key, bound.key)))
      results.push({ ...bound, state: 'unknown', value: null, reason: 'dark_gift_window_incomplete' });
  }
  return results;
}

const singleRound = row => integer(row.details?.effectFromRound)
  && row.details.effectFromRound === row.details.observedThroughRound;
const darkGiftKeys = room => (executionEvidenceRows(room))
  .filter(row => factInput(row).requirement === 'maximum_two_dark_gifts' && singleRound(factInput(row)))
  .map(row => ({ playerId: factPlayerId(row), gameRound: factInput(row).details.effectFromRound }));

function executionRows(room, key, requirements) {
  const { gameRound, ...coordinates } = keyObject(key);
  return executionEvidenceRows(room).filter(record => {
    const row = factInput(record);
    return factPlayerId(record) != null && singleRound(row) && requirements.includes(row.requirement)
      && selected(record, coordinates) && (gameRound == null || gameRound === row.details.effectFromRound)
      && executionScopeMatches(room, record);
  });
}

function darkGiftCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_two_dark_gifts']), record => {
    const row = factInput(record), d = row.details;
    // Historical totals spanning several rounds cannot establish any one round's count.
    return integer(d?.used, 0, 1_000_000) && d.windowClosed === true
      && integer(d.effectFromRound) && d.effectFromRound === d.observedThroughRound
      ? { playerId: factPlayerId(record), gameRound: d.effectFromRound, used: d.used,
        fromRound: d.effectFromRound, throughRound: d.effectFromRound, closed: true } : null;
  }, 'formalExecutionEvidence', { refs: row => sourceRefs(room, row, 'formalExecutionEvidence') });
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticDarkGiftCounts },
  manual: manualInput({ title: '本回合黑暗之赐使用次数', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { used: countField('本回合使用次数') },
    project: (value, key) => ({ ...value, ...key, fromRound: key.gameRound, throughRound: key.gameRound, closed: true }) }),
  "kind":"darkGift.count","scope":"turnPlayer","shape":{"used":"integer","closed":"boolean","fromRound":"integer","throughRound":"integer"},"boundary":"combatResult","coverage":"selections","visibility":"owner_private","sources":{"manual":{"formKey":"dark-gifts","authority":"judge"},"ingest":{"sections":["selections"]}},"merge":"humanOverAuto",
  read: darkGiftCount, keys: darkGiftKeys, sourceModule: import.meta.url,
});
