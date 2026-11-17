import { battleTagValue } from "#server/accounts/battletag.mjs";

const tag = value => battleTagValue(value)?.normalize('NFC') ?? null;
const active = player => (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8;

export function resetBetaTestIdentities(room) {
  if (!room.meta?.testRoom?.enabled || room.meta.testRoom.identityRound === room.meta?.gameNumber) return false;
  for (const [index, player] of room.roster.players.filter(p => p.testBot).sort((a, b) => a.seat - b.seat).entries()) {
    player.betaPlaceholderName ??= `人机${index + 1}`;
    player.name = player.betaPlaceholderName;
    delete player.betaIdentityRound;
  }
  room.meta.testRoom.identityRound = room.meta?.gameNumber;
  return true;
}

/** Only called inside the authenticated fact-delivery transaction. IDs belonging
 * to a parser are local to its perspective; complete BattleTags are the join key. */
export function bindBetaTestIdentities(room, state) {
  if (!room.meta?.testRoom?.enabled || !room.meta.testRoom.started) return;
  resetBetaTestIdentities(room);
  const players = room.roster.players.filter(active), humans = players.filter(p => !p.testBot);
  const humanNames = humans.map(p => tag(p.name));
  const candidates = [];
  let conflict = false;
  for (const source of Object.values(state.sources)) {
    const raw = source.projection;
    if (source.blocked || !source.gameUuid || source.gameUuid !== state.gameUuid
        || !humans.some(p => p.id === source.playerId) || !raw || raw.ownerPlayerId !== source.playerId
        || raw.identity?.status !== 'verified' || raw.reviewRequired
        || raw.issues?.some(value => /conflict|mismatch|spectat/.test(value))) continue;
    const participants = Object.values(raw.participants ?? {});
    const local = participants.find(p => p.gamePlayerId === raw.localGamePlayerId);
    const owner = humans.find(p => p.id === source.playerId);
    if (!owner || tag(local?.fullBattleTag) !== tag(owner.name)) continue;
    const names = participants.map(p => tag(p.fullBattleTag)).filter(Boolean);
    if (new Set(names).size !== names.length || names.length > 8) { conflict = true; continue; }
    // A partial roster cannot prove that every website participant is in this game.
    if (humanNames.some(name => !name || !names.includes(name))) {
      if (names.length === 8) conflict = true;
      continue;
    }
    candidates.push(names);
  }
  const union = new Set(candidates.flat());
  const bound = players.filter(p => p.testBot && p.betaIdentityRound === room.meta?.gameNumber);
  for (const player of bound) union.add(tag(player.name));
  if (union.size > 8 || candidates.some(names => names.length === 8 && bound.some(p => !names.includes(tag(p.name))))) conflict = true;
  if (conflict) {
    if (!state.issues.includes('beta_roster_conflict')) state.issues.push('beta_roster_conflict');
    return;
  }
  // Never erase a conflict merely because one source stopped delivering.
  if (state.issues.includes('beta_roster_conflict')) return;
  const occupied = new Set([...humanNames, ...bound.map(p => tag(p.name))]);
  const remaining = [...union].filter(name => !occupied.has(name)).sort();
  const vacant = players.filter(p => p.testBot && p.betaIdentityRound !== room.meta?.gameNumber).sort((a, b) => a.seat - b.seat);
  if (remaining.length > vacant.length) return;
  for (const [index, name] of remaining.entries()) {
    vacant[index].name = name;
    vacant[index].betaIdentityRound = room.meta?.gameNumber;
  }
}
