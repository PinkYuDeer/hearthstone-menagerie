import { StoreError } from "./store.mjs";
import { canonicalJson } from "#server/protocol/documents.mjs";

const idOf = player => player.playerId ?? player.id;
const scope = context => canonicalJson([context.roomRound ?? null, context.gameUuid ?? null, context.attemptId ?? null]);
const conflict = () => { throw new StoreError(409, 'context_revision_conflict'); };

// Website revisions describe the shared roster. A resolution additionally
// authenticates one capture's binding and its paired account; those additions
// are compatible at the same revision and must survive another device's poll.
export function mergeResolvedRoomContext(previous, incoming, { captureId, accountId } = {}) {
  incoming = structuredClone(incoming);
  if (captureId && incoming.gameUuid === `agent-${captureId}`) {
    incoming.sourceGameUuids = { [captureId]: incoming.gameUuid };
    // Agent transport identifiers name a capture, not the Hearthstone match.
    // Preserve the shared key; classification validates a complete identical
    // eight-player game roster before using another source's transport alias.
    if (previous?.gameUuid?.startsWith('agent-') && previous.roomRound === incoming.roomRound
        && (previous.attemptId ?? null) === (incoming.attemptId ?? null)) incoming.gameUuid = previous.gameUuid;
  }
  if (!previous) return incoming;
  if (incoming.revision < previous.revision) return structuredClone(previous);
  if (previous.roomRound === incoming.roomRound && (previous.attemptId ?? null) === (incoming.attemptId ?? null)
      && previous.gameUuid && incoming.gameUuid !== previous.gameUuid) conflict();
  const sameScope = scope(previous) === scope(incoming);
  const next = structuredClone(incoming);
  const priorPlayers = new Map((previous.players ?? []).map(player => [idOf(player), player]));
  const incomingPlayers = new Map((incoming.players ?? []).map(player => [idOf(player), player]));
  const ownIds = new Set(Object.values(incoming.bindings?.[captureId] ?? {}));
  const paired = (incoming.players ?? []).filter(player => player.accountId === accountId);
  if (paired.length === 1) ownIds.add(idOf(paired[0]));
  if (sameScope && Array.isArray(next.players)) for (const player of next.players) {
    const prior = priorPlayers.get(idOf(player));
    if (!prior) continue;
    const sameName = (prior.fullBattleTag ?? prior.name ?? null) === (player.fullBattleTag ?? player.name ?? null);
    if (!sameName) continue;
    if (incoming.revision === previous.revision && prior.accountId && player.accountId
        && prior.accountId !== player.accountId) conflict();
    // A resolver fills a missing account only for its own source's seat. Other
    // seats may still arrive as null without revoking an authenticated binding.
    if (prior.accountId && player.accountId == null) player.accountId = prior.accountId;
    else if (incoming.revision === previous.revision && !prior.accountId && player.accountId
        && (!ownIds.has(idOf(player)) || player.accountId !== accountId)) conflict();
  }
  if (incoming.revision === previous.revision) {
    const shared = context => {
      const value = structuredClone(context); delete value.bindings; delete value.sourceGameUuids;
      if (Array.isArray(value.players)) value.players = value.players.map(player => {
        const copy = { ...player }; delete copy.accountId; return copy;
      });
      return canonicalJson(value);
    };
    if (shared(previous) !== shared(incoming)) conflict();
  }
  if (sameScope) {
    if (previous.sourceGameUuids || incoming.sourceGameUuids) next.sourceGameUuids = {
      ...previous.sourceGameUuids, ...incoming.sourceGameUuids,
    };
    next.bindings = structuredClone(previous.bindings ?? {});
    // A departed seat cannot retain a source binding in the new roster.
    for (const [source, bindings] of Object.entries(next.bindings)) {
      next.bindings[source] = Object.fromEntries(Object.entries(bindings).filter(([, id]) => incomingPlayers.has(id)));
    }
    for (const [source, bindings] of Object.entries(incoming.bindings ?? {})) {
      const prior = next.bindings[source] ?? {};
      for (const [raw, id] of Object.entries(bindings)) if (prior[raw] != null && prior[raw] !== id) conflict();
      next.bindings[source] = { ...prior, ...bindings };
    }
    // Do not add a field to contexts which never carried source bindings.
    if (!previous.bindings && !incoming.bindings) delete next.bindings;
  }
  return next;
}
