import { classifySource } from "./classification.mjs";
import { contentHash } from "./store.mjs";
import { createRuleSnapshot, RULE_SNAPSHOT_VERSION, RULE_SNAPSHOT_EXTRACTION_REVISION, ruleSnapshotContextSignature } from "./rule-snapshot.mjs";
import { sourceRosterBindings } from "./source-roster-bindings.mjs";
import { gameLobbyIdentity } from "./lobby-identity.mjs";

const roomIdOf = capture => capture?.context?.roomId;
// A judge's beta test restart starts a new attempt within the same website
// round. Captures last bound to an earlier attempt belong to the discarded
// game and must not merge into (or conflict with) the new one.
const sameAttempt = (capture, context) => (capture?.context?.attemptId ?? null) === (context?.attemptId ?? null);
const sameScope = (capture, context) => sameAttempt(capture, context)
  && (capture?.context?.roomRound ?? null) === (context?.roomRound ?? null);
// A source's current game that began before this room round (a backlog from
// an earlier day, the previous round's game) never enters the round. A grace
// window would admit the last game's roster into a newly created room.
// Only Battlegrounds enters a room: a ranked or casual match played while
// waiting stays out, as does a new game until it reports its type.
const otherMode = summary => summary?.reportsGameTypes === true && !/^GT_BATTLEGROUNDS/.test(summary.game?.gameType ?? '');
const earlierGame = (summary, webState) => {
  const started = Date.parse(summary?.game?.startedAt ?? ''), floor = Date.parse(webState?.roundStartedAt ?? '');
  return Number.isFinite(started) && Number.isFinite(floor) && started < floor;
};

/** Seals each room's sources into one rule snapshot. A seal is keyed by its inputs (context and source watermarks),
 * so the same inputs never produce a second snapshot; the website admits the room's latest snapshot. */
export function createRoomSeals(store) {
  function roomInputs(roomId) {
    let context = store.getRoomContext(roomId);
    const webState = store.getRoomStatus(roomId).webState;
    if (!context) return { context, webState, candidates: [] };
    const candidates = [];
    for (const capture of store.listRoomCaptures(roomId).filter(capture => sameScope(capture, context))) {
      const views = (store.getSourceGameViews?.(capture.captureId) ?? [store.getSourceSummary(capture.captureId)])
        .filter(summary => summary?.throughSeq && !earlierGame(summary, webState) && !otherMode(summary));
      // Keep the first physical player game in this attempt. A later watched
      // game contributes separately, preserving the original own terminal data.
      const own = summary => (summary.selfContexts ?? [summary.context]).some(c => c?.localRole === 'player'
        && c.isSpectating !== true && c.localPlayerId != null && c.perspectiveOwner != null
        && String(c.localPlayerId) === String(c.perspectiveOwner));
      const first = views.find(view => own(view) && gameLobbyIdentity(view.identities)) ?? views[0];
      if (!first) continue;
      for (const view of views.filter(view => (view.game?.startSeq ?? 1) >= (first.game?.startSeq ?? 1))) {
        const sourceId = view === first ? capture.captureId : `${capture.captureId}@${view.game?.startSeq ?? 1}`;
        const gameUuid = context.sourceGameUuids?.[capture.captureId] ?? view.context?.gameUuid;
        if (typeof gameUuid === 'string' && gameUuid) context = { ...context,
          sourceGameUuids: { ...context.sourceGameUuids, [sourceId]: gameUuid } };
        candidates.push({ sourceId, transportCaptureId: capture.captureId, viewStartSeq: view.game?.startSeq ?? null,
          accountId: capture.accountId, summary: { ...view, captureId: sourceId,
            gameClaims: view.gameClaims ?? view.rounds?.[0]?.claims ?? [] } });
      }
    }
    context = sourceRosterBindings(context, candidates);
    // A shared agent-* key is a transport alias. Native summaries additionally
    // require the canonical source's independently observed physical UUID;
    // identical accounts in a later rematch must not corroborate this game.
    if (context.gameUuid?.startsWith('agent-')) {
      const anchor = candidates.find(source => source.sourceId === source.transportCaptureId
        && source.summary.context?.gameUuid === context.gameUuid
        && context.lobbyFingerprint && context.sourceLobbyFingerprints?.[source.sourceId] === context.lobbyFingerprint);
      context = { ...context, nativePhysicalGameUuid: anchor?.summary.context?.physicalGameUuid ?? null };
    }
    return { context, webState, candidates };
  }
  function seal(roomId) {
    const { context, candidates } = roomInputs(roomId);
    if (!context?.gameUuid || !Number.isSafeInteger(context.roomRound) || !Array.isArray(context.players)) return null;
    if (!candidates.length) return null;
    const sourceWatermarks = Object.fromEntries(candidates.map(source => [source.sourceId, source.summary.throughSeq]));
    const inputSignature = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: RULE_SNAPSHOT_EXTRACTION_REVISION,
      identity: ruleSnapshotContextSignature(context), sourceWatermarks });
    if (store.getLatestRuleSnapshotRef(roomId)?.inputSignature === inputSignature) return null;
    const sources = candidates.map(source => ({ sourceId: source.sourceId, transportCaptureId: source.transportCaptureId,
      accountId: source.accountId, summary: { captureId: source.summary.captureId, throughSeq: source.summary.throughSeq,
        identities: source.summary.identities ?? {} },
      rounds: Object.fromEntries(Object.keys(source.summary.rounds ?? {})
        .map(round => [round, source.viewStartSeq != null && store.getSourceGameRound
          ? store.getSourceGameRound(source.transportCaptureId, source.viewStartSeq, Number(round))
          : store.getSourceRound(source.transportCaptureId, Number(round))])) }));
    const ruleSnapshot = createRuleSnapshot({ context, sources });
    store.commitRuleSnapshot({ roomId, ruleSnapshot, ruleSnapshotInput: inputSignature });
    return ruleSnapshot.digest;
  }
  return {
    /** After a frame commits (inside its transaction): reseal the capture's room. */
    accept(captureId) {
      const capture = store.getCapture(captureId), roomId = roomIdOf(capture), context = roomId && store.getRoomContext(roomId);
      if (!context || !sameScope(capture, context)) return null;
      return seal(roomId);
    },
    /** A new roster, binding or boundary can change every source's mapping. */
    contextChanged(roomId) {
      return seal(roomId);
    },
    /** Which sources the room has and what each saw; the website names its test bots from `observedTags`. */
    status(roomId) {
      const base = store.getRoomStatus(roomId), { context, candidates } = roomInputs(roomId);
      if (!context) return base;
      return { ...base, sources: candidates.map(source => ({ sourceId: source.sourceId, throughSeq: source.summary.throughSeq,
        gameState: source.summary.gameState ?? {}, ...classifySource(context, source),
        observedTags: [...new Set(Object.values(source.summary.identities ?? {}).map(p => p?.fullBattleTag).filter(Boolean))].sort() })) };
    },
  };
}
