import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { formalNativeContext, formalNativeRoundEnded } from "#server/engine/room/companion-context.mjs";
import { ownsIngestSeat } from "./ingest-authority.mjs";
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { catalogAnimalId } from "#server/engine/animal-catalog.mjs";
import { isAnimalKey } from "#server/engine/rules/ruleset.mjs";
import { chooseRoomParty, partyRevision, partySignature, sanitizePartyRoster } from "./ingest-party-roster.mjs";
import { sanitizeSelectionReport, selectionsRevision, selectionsSignature } from "./ingest-selection-previews.mjs";
import { sanitizeMatchmaking, matchmakingRevision, matchmakingSignature } from "./ingest-matchmaking.mjs";

const REPORTS = {
  party: { sanitize: sanitizePartyRoster, revision: partyRevision },
  selections: { sanitize: sanitizeSelectionReport, revision: selectionsRevision },
  matchmaking: { sanitize: sanitizeMatchmaking, revision: matchmakingRevision },
};

const activeSeat = player => player && (player.membership ?? 'active') === 'active'
  && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
const owns = (player, account) => activeSeat(player) && ownsIngestSeat(player, account);
const rulesVersion = room => String(room.current?.records.draft.rulesVersion ?? '1013');

// The catalog keeps its numeric entry id; the room stores the animalKey.
function animal(room, key, catalog) {
  const entry = isAnimalKey(key) ? catalog?.get(catalogAnimalId(key)) : null;
  return entry && String(entry.version) === rulesVersion(room) ? { ...entry.animal, key } : null;
}

/** Private website-owned context. It must remain outside capture.context,
 * durable source summaries and public room_events. */
export function projectIngestCompanionContext({ rooms, account, resolution, catalog, resultsForRoom = () => [] }) {
  if (resolution?.webState?.state !== 'in_room' || !account?.id) return null;
  const room = rooms[resolution.webState.roomId];
  const player = room?.roster?.players?.find(person => person.id === resolution.webState.playerId);
  if (!room || room.meta?.phase === 'finished' || !owns(player, account)) return null;
  const ended = formalNativeRoundEnded(room.meta?.phase);
  const pick = room.current?.records.draft.picks?.[player.id];
  const assigned = ended ? null : animal(room, pick, catalog);
  const copy = declarationUses(room).find(request => request.playerId === player.id
    && declarationReview(room, request)?.status === 'approved' && !request.withdrawal.active && request.kind === 'copy');
  let effective = assigned;
  if (assigned && isGrantProvider(assigned.key) && copy) {
    const grant = deriveGrants(room).find(instance => instance.origin === 'copy' && instance.state === 'active'
      && instance.subject === player.id && instance.sourceUseId === copy.id);
    effective = grant ? animal(room, grant.animalKey, catalog) : null;
  }
  const definition = effective ? animalDefinitionFor(effective.key) : null;
  const passive = !!definition && isPassiveAnimal(definition);
  // Use the same engine results as the website, including God's shared score.
  // Archived totals alone omit the current round until its final confirmation.
  const currentResults = room.meta?.phase === 'settlement' ? resultsForRoom(room) : [];
  return { accountId: account.id, roomId: room.id, playerId: player.id,
    roundNumber: room.meta?.gameNumber ?? 0, phase: room.meta?.phase, rulesVersion: rulesVersion(room),
    ...formalNativeContext({ room, playerId: player.id, currentResults }),
    animalKey: assigned?.key ?? null, animalName: assigned?.name ?? null,
    effectiveAnimalKey: effective?.key ?? null, effectiveAnimalName: effective?.name ?? null,
    skillName: effective?.skill ?? null, skillDescription: effective?.rules ?? null,
    skillStages: [...(definition?.declare?.stages ?? [])],
    skillTimingText: effective?.when ?? null, skillMode: effective ? passive ? 'passive' : 'active' : null,
    skillPassive: passive, skillState: effective ? passive ? 'passive' : 'website' : 'unassigned',
    skillStateText: ended ? '本局已结束' : effective ? passive ? '被动技能 · 无需发动' : '请在网页查看与操作' : '等待分配技能',
    webPath: `/?room=${encodeURIComponent(room.id)}` };
}

/** Ephemeral authenticated device liveness. Only connection edges need a room
 * revision/SSE publication; repeated polling never revises a game context. */
export function createIngestCompanionPresence({ rooms, now = Date.now, ttlMs = 20_000 } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new Error('Invalid companion presence TTL');
  const devices = new Map(), pendingEdges = new Map();
  let nextEdgeVersion = 0;
  function connections(roomId) {
    const room = rooms()[roomId], players = new Map();
    if (!room || room.meta?.phase === 'finished') return [];
    for (const device of devices.values()) {
      const person = room.roster.players?.find(player => player.id === device.playerId);
      if (device.roomId !== roomId || !owns(person, device.account)) continue;
      const prior = players.get(person.id);
      players.set(person.id, { playerId: person.id, verified: true,
        connected: prior?.connected === true || device.online });
    }
    return [...players.values()].sort((a, b) => a.playerId.localeCompare(b.playerId));
  }
  function reports(roomId, name) {
    const room = rooms()[roomId];
    if (!room || room.meta?.phase === 'finished') return [];
    return [...devices.values()].filter(device => device.roomId === roomId && device.online && device[name]
      && device.roundNumber === room.meta?.gameNumber
      && device.seat === room.roster.players?.find(player => player.id === device.playerId)?.seat
      && owns(room.roster.players?.find(player => player.id === device.playerId), device.account))
      .map(device => ({ playerId: device.playerId, [name]: device[name] }))
      .sort((a, b) => a.playerId.localeCompare(b.playerId));
  }
  // Only online devices of the seat owner contribute reports.
  function party(roomId) {
    return chooseRoomParty(reports(roomId, 'party'));
  }
  const selections = roomId => reports(roomId, 'selections');
  const matchmaking = roomId => reports(roomId, 'matchmaking');
  const signature = roomId => JSON.stringify([connections(roomId), partySignature(party(roomId)?.party),
    selections(roomId).map(report => [report.playerId, selectionsSignature(report.selections)]),
    matchmaking(roomId).map(report => [report.playerId, matchmakingSignature(report.matchmaking)])]);
  function changed(affected, before) {
    for (const roomId of affected) if (before.get(roomId) !== signature(roomId)) pendingEdges.set(roomId, ++nextEdgeVersion);
    // A prior persistence/publication failure must be retried even when this
    // heartbeat repeats an already observed connection state.
    return [...pendingEdges.keys()];
  }
  // Omitted reports keep state; null clears it. Rejected and roomless reports
  // echo their revision too, so an unchanged invalid report is not retried.
  const echoes = new Map(Object.keys(REPORTS).map(name => [name, new Map()]));
  function record({ deviceId, account, resolution, ...reported }) {
    if (typeof deviceId !== 'string' || !deviceId || !account?.id) return [];
    const prior = devices.get(deviceId), roomId = resolution?.webState?.state === 'in_room' ? resolution.webState.roomId : null;
    const affected = new Set([prior?.roomId, roomId].filter(Boolean));
    const before = new Map([...affected].map(id => [id, signature(id)]));
    const roundNumber = rooms()[roomId]?.meta?.gameNumber;
    const seat = rooms()[roomId]?.players?.find(player => player.id === resolution?.webState?.playerId)?.seat;
    const scope = JSON.stringify([account.id, roomId, resolution?.webState?.playerId ?? null, roundNumber ?? null, seat ?? null]);
    const sameSeat = prior?.roomId === roomId && prior?.playerId === resolution?.webState?.playerId
      && prior?.account.id === account.id && prior?.roundNumber === roundNumber && prior?.seat === seat;
    const values = {};
    for (const [name, descriptor] of Object.entries(REPORTS)) {
      const report = reported[name], revisions = echoes.get(name);
      const keep = report === undefined && sameSeat;
      if (report !== undefined) {
        const revision = descriptor.revision(report);
        if (revision) { if (revisions.size >= 65536) revisions.clear(); revisions.set(deviceId, { revision, at: now(), scope }); }
        else revisions.delete(deviceId);
      } else if (!keep && prior || revisions.has(deviceId) && revisions.get(deviceId).scope !== scope) revisions.delete(deviceId);
      else if (revisions.has(deviceId)) revisions.get(deviceId).at = now();
      values[name] = keep ? prior[name] ?? null : report === undefined ? null : descriptor.sanitize(report, now());
    }
    if (roomId) devices.set(deviceId, { roomId, playerId: resolution.webState.playerId,
      roundNumber, seat, account: { id: account.id, name: account.name }, lastSeen: now(), online: true, ...values });
    else devices.delete(deviceId);
    return changed(affected, before);
  }
  function expire() {
    const stale = device => device.online && now() - device.lastSeen >= ttlMs;
    const affected = new Set([...devices.values()].filter(stale).map(device => device.roomId));
    const before = new Map([...affected].map(id => [id, signature(id)]));
    for (const [deviceId, device] of devices) if (stale(device)) {
      device.online = false;
      for (const name of Object.keys(REPORTS)) { device[name] = null; echoes.get(name).delete(deviceId); }
    }
    for (const revisions of echoes.values())
      for (const [deviceId, echo] of revisions) if (now() - echo.at >= ttlMs) revisions.delete(deviceId);
    return changed(affected, before);
  }
  // A feeder replay restart drops its stopped devices at once rather than
  // leaving their last choices and matchmaking until the heartbeat TTL.
  function forget(roomId, accountPredicate) {
    const before = new Map([[roomId, signature(roomId)]]);
    for (const [deviceId, device] of devices) if (device.roomId === roomId && accountPredicate(device.account)) {
      devices.delete(deviceId);
      for (const revisions of echoes.values()) revisions.delete(deviceId);
    }
    return changed([roomId], before);
  }
  return { record, expire, forget, connections, party, selections, matchmaking,
    partyRevision: deviceId => echoes.get('party').get(deviceId)?.revision ?? null,
    selectionsRevision: deviceId => echoes.get('selections').get(deviceId)?.revision ?? null,
    matchmakingRevision: deviceId => echoes.get('matchmaking').get(deviceId)?.revision ?? null,
    version: roomId => pendingEdges.get(roomId),
    acknowledge(roomId, version) {
      if (pendingEdges.get(roomId) === version) pendingEdges.delete(roomId);
    } };
}
