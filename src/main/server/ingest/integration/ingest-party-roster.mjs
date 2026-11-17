import { battleTagValue } from "#server/accounts/battletag.mjs";

// Battlegrounds lobby party rosters reported by authenticated companions
// (protocol schema 1, see project/docs/architecture/ingest-v2.md). The roster
// is ephemeral lobby state: it lives only in companion presence memory and is
// never persisted, and game account ids never leave the server.
const STATUSES = new Set(['leader', 'joined', 'joining', 'spectating']);
const TAG = /^[^#\s]{1,24}#\d{3,8}$/u;
const nfc = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';
const decimal = value => typeof value === 'string' && /^\d{1,20}$/.test(value) ? value : null;
const namePart = tag => tag.slice(0, tag.lastIndexOf('#'));

/**
 * The companion's opaque roster revision. The website echoes the revision it
 * holds (even for a rejected report) so the companion sends only on change.
 */
export const partyRevision = party => party && typeof party === 'object'
  && typeof party.revision === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(party.revision) ? party.revision : null;

/** Returns a cleaned roster, or null when the report is absent or malformed. */
export function sanitizePartyRoster(party, receivedAt) {
  if (!party || typeof party !== 'object' || party.schema !== 1 || !Array.isArray(party.members)
    || party.members.length > 8) return null;
  const slots = new Set(), members = [];
  for (const item of party.members) {
    if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.slot) || item.slot < 0 || item.slot > 7
      || slots.has(item.slot) || !STATUSES.has(item.status)) return null;
    slots.add(item.slot);
    const battleTag = TAG.test(nfc(item.battleTag)) ? nfc(item.battleTag) : null;
    const name = nfc(item.name).slice(0, 64) || (battleTag ? namePart(battleTag) : null);
    const rating = Number.isSafeInteger(item.duosRating) && item.duosRating >= 0 && item.duosRating <= 20000 ? item.duosRating : null;
    members.push({ slot: item.slot, status: item.status, readied: item.readied === true, self: item.self === true,
      name, battleTag, duosRating: rating, accountHi: decimal(item.accountHi), accountLo: decimal(item.accountLo) });
  }
  if (!members.length || members.filter(member => member.self).length > 1) return null;
  return { receivedAt, revision: partyRevision(party), members: members.sort((a, b) => a.slot - b.slot) };
}

/** Change detection for room publication; excludes receipt time. */
export const partySignature = party => party ? JSON.stringify(party.members.map(member =>
  [member.slot, member.status, member.readied, member.name, member.battleTag, member.duosRating])) : '';

/**
 * Chooses one roster for a room among fresh reports from seated players'
 * companions: the party leader's own report wins, otherwise the newest.
 */
export function chooseRoomParty(reports) {
  const leaderOwn = report => report.party.members.some(member => member.self && member.status === 'leader');
  return [...reports].sort((a, b) => Number(leaderOwn(b)) - Number(leaderOwn(a))
    || b.party.receivedAt - a.party.receivedAt || a.playerId.localeCompare(b.playerId))[0] ?? null;
}

/**
 * Browser projection for a room member or judge. A missing #suffix shows the
 * BattleTag name part, which is enough to find each other in the lobby.
 * Duos ratings are judge-only; account ids are never projected.
 */
export function projectRoomParty(report, room, viewer) {
  if (!report || !(viewer?.isJudge || viewer?.playerId)) return null;
  const seated = (room.roster.players ?? []).filter(player => (player.membership ?? 'active') === 'active'
    && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8);
  const match = member => {
    if (member.self) return report.playerId;
    if (member.battleTag) return seated.find(player => battleTagValue(player.name)?.normalize('NFC') === member.battleTag)?.id ?? null;
    if (!member.name) return null;
    const byName = seated.filter(player => {
      const tag = battleTagValue(player.name)?.normalize('NFC');
      return (tag ? namePart(tag) : nfc(player.name)) === member.name;
    });
    return byName.length === 1 ? byName[0].id : null;
  };
  return { reporterPlayerId: report.playerId, observedAt: new Date(report.party.receivedAt).toISOString(),
    members: report.party.members.map(member => ({ slot: member.slot, status: member.status, readied: member.readied,
      name: member.battleTag ?? member.name, fullTag: member.battleTag != null, playerId: match(member),
      ...(viewer.isJudge ? { duosRating: member.duosRating } : {}) })) };
}
