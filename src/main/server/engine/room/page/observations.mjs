import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { currentObservationEntry, lastObservableRound, observationEffectRound, observationOwner,
  observationSource, observationSubject } from '#server/engine/room/commands/playing-facts.mjs';

/** @import {PageRegistration, PageViewer} from './public-page.js' */

function matchingNeed(needs, use, reg, basis) {
  if (!basis.key && !basis.needKind) return null;
  return needs.find(need => {
    const { key, kind } = need.query;
    const related = key.useId === use.id || key.requestId === use.id || need.key.startsWith(`${encodeURIComponent(use.id)}:`);
    if (!related || basis.key?.playerId && key.playerId && key.playerId !== basis.key.playerId) return false;
    if (basis.gameRound && key.gameRound && key.gameRound !== basis.gameRound) return false;
    return kind === basis.needKind || reg.factKind && (kind === reg.factKind || need.refs.some(ref => ref.kind === reg.factKind));
  });
}

/** Declaration-bound observations only; unbound fact editors, votes and reviews have their own producers.
 * @param {PageViewer} viewer @param {(type:string, payload?:object)=>boolean} offer @returns {PageRegistration[]} */
export function observationRegistrations(room, viewer, offer, options = {}) {
  if (viewer.role === 'observer' || !['playing', 'postgame', 'settlement'].includes(room.meta.phase)) return [];
  const judge = viewer.role === 'judge', scope = observationScope(room);
  const { roomId, roomRound, attemptId } = scope, expectedScope = { roomId, roomRound, attemptId };
  const records = room.current.records, entries = records.facts.entries.filter(row => row.status !== 'withdrawn' && sameRuleFactScope(row.scope, scope));
  const lastRound = lastObservableRound(room), needs = room.current.ruleProjection?.lifecycle?.needs ?? [];
  /** @type {PageRegistration[]} */
  const rows = [];
  let facts;
  for (const use of declarationUses(room)) {
    const subjectId = observationSubject(room, use), owner = observationOwner(use, subjectId, viewer);
    if (!subjectId || !judge && !owner) continue;
    const source = observationSource(room, use, options.ruleSet);
    if (!source || source.review.interruption) continue;
    const firstRound = use.actorType === 'god' ? room.current.god.effectStartRound : 1;
    if (firstRound > lastRound) continue;
    for (const reg of source.definition.registrations ?? []) {
      if (reg.kind !== 'fact-record' || reg.command === 'record_animal_input' || !reg.basis || !(reg.form || reg.schema)
        || !reg.phases.includes(room.meta.phase) || !reg.actors.includes(judge ? 'judge' : 'owner') || !offer(reg.command)) continue;
      const context = { ...source, subjectId, players: room.roster.players, effectiveRound: observationEffectRound(use), firstRound, lastRound,
        state: room.current.ruleProjection?.executionStates?.[use.id], entries: entries.filter(row => row.kind === reg.factKind),
        history: (records.decisions.ruleHistory ?? []).filter(row => row.requestId === use.id && row.type === reg.command && sameRuleFactScope(row.scope, scope)) };
      for (const participant of reg.participants?.(context) ?? [null]) {
        const at = { ...context, participant };
        for (const basis of reg.basis(at)) {
          if (basis.gameRound != null && (!Number.isInteger(basis.gameRound) || basis.gameRound < firstRound || basis.gameRound > lastRound)) continue;
          const entry = basis.key && currentObservationEntry(context.entries, reg.factKind, basis.key, scope);
          const pending = entry?.status === 'pending';
          const known = !entry && basis.key && (facts ??= createRoomFacts(room)).get(reg.factKind, basis.key).state === 'known';
          const writable = judge || !entry && !known || pending;
          const need = matchingNeed(needs, use, reg, basis);
          const done = !(judge && need) && (basis.completed || known || entry && (!pending || !judge));
          const form = reg.form?.({ ...at, basis }) ?? reg.schema;
          const values = basis.values ?? (judge && entry && basis.recordValues?.(entry.value));
          const payload = { requestId: use.id, ...basis.fixed, ...(reg.factKind && { expectedScope }), ...(entry && { version: entry.version }) };
          const playerId = participant?.id ?? subjectId;
          rows.push({ id: `observation:${JSON.stringify([use.id, reg.id, participant?.id ?? null, basis.id ?? null])}`,
            kind: reg.kind, title: form.title, subject: { playerId, animalKey: source.definition.key, useId: use.id,
              ...(basis.gameRound && { gameRound: basis.gameRound }), ...(reg.factKind && { factKind: reg.factKind }), ...(participant && { participant }) },
            status: done ? 'completed' : need || pending ? 'required' : 'available', form,
            command: writable ? { type: reg.command, payload } : null,
            blocking: !done && need?.blocks.some(edge => edge.startsWith(`${room.meta.phase}->`)) ? `待登记：${form.title}` : null,
            ...(values && { values }) });
        }
      }
    }
  }
  return structuredClone(rows);
}
