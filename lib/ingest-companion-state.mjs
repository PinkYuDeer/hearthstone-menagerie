import { formalNativeContext, formalNativeRoundEnded } from './formal-native-context.mjs';
import { PASSIVE_ROLE_IDS, ROLE_SKILL_STAGES, roleForSkill } from './skills.mjs';
import { chooseRoomParty, partyRevision, partySignature, sanitizePartyRoster } from './ingest-party-roster.mjs';

// Frozen adapters for the site's historical numeric pick representation. New
// companion state exposes animalKey; unknown rule versions are never guessed.
const legacyKeys = Object.freeze([
  'lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat',
  'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk',
  'white-wolf', 'spider', 'mandarin-duck', 'panda', 'hedgehog', 'peacock',
  'owl', 'rooster', 'flamingo', 'pufferfish', 'dog', 'koi',
]);
const supportedVersions = new Set(['宗师初版手册', '0930', '1007', '1011', '1012', '1013']);
const passiveKeys = new Set(PASSIVE_ROLE_IDS.map(id => legacyKeys[id - 1]));
const activeSeat = player => player && (player.membership ?? 'active') === 'active'
  && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
const owns = (player, account) => activeSeat(player)
  && (player.accountId ? player.accountId === account.id : player.name === account.name);
const rulesVersion = room => String(room.current?.rulesVersion ?? room.current?.ruleVersion ?? room.rulesVersion ?? room.ruleVersion ?? '1013');

function animal(room, roleId, catalog) {
  const version = rulesVersion(room);
  const key = supportedVersions.has(version) && Number.isInteger(roleId) ? legacyKeys[roleId - 1] : null;
  const entry = key ? catalog?.get(roleId) : null;
  return entry && String(entry.version) === version ? { key, ...entry.animal } : null;
}

/** Private website-owned context. It must remain outside capture.context,
 * durable source summaries and public room_events. */
export function projectIngestCompanionContext({ rooms, account, resolution, catalog }) {
  if (resolution?.webState?.state !== 'in_room' || !account?.id) return null;
  const room = rooms[resolution.webState.roomId];
  const player = room?.players?.find(person => person.id === resolution.webState.playerId);
  if (!room || room.phase === 'finished' || !owns(player, account)) return null;
  const ended = formalNativeRoundEnded(room.phase);
  const pick = room.current?.picks?.[player.id];
  const assigned = ended ? null : animal(room, typeof pick === 'object' ? pick?.roleId : pick, catalog);
  const copy = (room.current?.skills ?? []).find(request => request.playerId === player.id
    && request.status === 'approved' && (request.kind ?? request.payload?.mode) === 'copy');
  let effective = assigned;
  if (assigned?.key === 'parrot' && copy) {
    // Resolve a use of the approved ability, not the copy declaration itself.
    // A declaration's id/kind would exclude it from roleForSkill's lookup.
    try { effective = animal(room, roleForSkill(room, { playerId: player.id, roleId: assigned.id, kind: 'use' }), catalog); }
    catch { effective = null; }
  }
  const passive = !!effective && passiveKeys.has(effective.key);
  return { accountId: account.id, roomId: room.id, playerId: player.id,
    roundNumber: room.roundNumber ?? 0, phase: room.phase, rulesVersion: rulesVersion(room),
    ...formalNativeContext({ room, playerId: player.id }),
    animalKey: assigned?.key ?? null, animalName: assigned?.name ?? null,
    effectiveAnimalKey: effective?.key ?? null, effectiveAnimalName: effective?.name ?? null,
    skillName: effective?.skill ?? null, skillDescription: effective?.rules ?? null,
    skillStages: effective ? ROLE_SKILL_STAGES[effective.id] ?? [] : [],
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
    if (!room || room.phase === 'finished') return [];
    for (const device of devices.values()) {
      const person = room.players?.find(player => player.id === device.playerId);
      if (device.roomId !== roomId || !owns(person, device.account)) continue;
      const prior = players.get(person.id);
      players.set(person.id, { playerId: person.id, verified: true,
        connected: prior?.connected === true || device.online });
    }
    return [...players.values()].sort((a, b) => a.playerId.localeCompare(b.playerId));
  }
  // Only online devices of the seat owner contribute a lobby party roster.
  function party(roomId) {
    const room = rooms()[roomId];
    if (!room || room.phase === 'finished') return null;
    return chooseRoomParty([...devices.values()].filter(device => device.roomId === roomId && device.online && device.party
      && owns(room.players?.find(player => player.id === device.playerId), device.account))
      .map(device => ({ playerId: device.playerId, party: device.party })));
  }
  const signature = roomId => JSON.stringify([connections(roomId), partySignature(party(roomId)?.party)]);
  function changed(affected, before) {
    for (const roomId of affected) if (before.get(roomId) !== signature(roomId)) pendingEdges.set(roomId, ++nextEdgeVersion);
    // A prior persistence/publication failure must be retried even when this
    // heartbeat repeats an already observed connection state.
    return [...pendingEdges.keys()];
  }
  // Party reports are sent only on change: an omitted (undefined) report keeps
  // the device's roster, null clears it. `echoes` holds the revision last
  // received per device (also for rejected or roomless reports) and is
  // returned to the companion, which re-sends whenever it differs.
  const echoes = new Map();
  function record({ deviceId, account, resolution, party: reported }) {
    if (typeof deviceId !== 'string' || !deviceId || !account?.id) return [];
    const prior = devices.get(deviceId), roomId = resolution?.webState?.state === 'in_room' ? resolution.webState.roomId : null;
    const affected = new Set([prior?.roomId, roomId].filter(Boolean));
    const before = new Map([...affected].map(id => [id, signature(id)]));
    const keep = reported === undefined && prior?.roomId === roomId && prior?.playerId === resolution?.webState?.playerId;
    if (reported !== undefined) {
      const revision = partyRevision(reported);
      if (revision) { if (echoes.size >= 65536) echoes.clear(); echoes.set(deviceId, { revision, at: now() }); }
      else echoes.delete(deviceId);
    } else if (!keep && prior) echoes.delete(deviceId); // a new room or seat needs a fresh report
    else if (echoes.has(deviceId)) echoes.get(deviceId).at = now();
    if (roomId) devices.set(deviceId, { roomId, playerId: resolution.webState.playerId,
      account: { id: account.id, name: account.name }, lastSeen: now(), online: true,
      party: keep ? prior.party ?? null : reported === undefined ? null : sanitizePartyRoster(reported, now()) });
    else devices.delete(deviceId);
    return changed(affected, before);
  }
  function expire() {
    const stale = device => device.online && now() - device.lastSeen >= ttlMs;
    const affected = new Set([...devices.values()].filter(stale).map(device => device.roomId));
    const before = new Map([...affected].map(id => [id, signature(id)]));
    for (const [deviceId, device] of devices) if (stale(device)) { device.online = false; device.party = null; echoes.delete(deviceId); }
    for (const [deviceId, echo] of echoes) if (now() - echo.at >= ttlMs) echoes.delete(deviceId);
    return changed(affected, before);
  }
  return { record, expire, connections, party, partyRevision: deviceId => echoes.get(deviceId)?.revision ?? null,
    version: roomId => pendingEdges.get(roomId),
    acknowledge(roomId, version) {
      if (pendingEdges.get(roomId) === version) pendingEdges.delete(roomId);
    } };
}
