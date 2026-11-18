import { standingStats } from '#server/engine/standings.mjs';
import { declarationUses, declarationIsActive } from '#server/engine/rules/shared/declaration-records.mjs';

const text = value => typeof value === 'string' && value.trim() ? value : null;
const owned = (value, key) => value != null && Object.hasOwn(value, key) ? value[key] : undefined;
const firstRecorded = (...values) => values.find(value => value !== undefined);

/** Historical identity is independent of today's room roster, account names, and current animal pick. */
export function archiveDetails(game) {
  const draft = game.records?.draft, decisions = game.records?.decisions;
  const resultById = new Map((game.results ?? []).map(row => [row.playerId, row]));
  const archived = { current: game };
  const activeCopies = declarationUses(archived).filter(use => use.kind === 'copy' && declarationIsActive(archived, use));
  const godId = text(game.godResult?.playerId);
  const ids = new Set([...resultById.keys(), ...(game.rankings ?? []), ...Object.keys(draft?.picks ?? {}), ...(godId ? [godId] : [])]);
  /** @type {import('./public-page.js').ArchiveIdentity[]} */
  const identities = [...ids].filter(id => typeof id === 'string' && id).map(id => {
    const god = id === godId, result = resultById.get(id);
    const animalKey = text(god ? firstRecorded(owned(game.godResult, 'borrowedAnimalKey'), draft?.godAnimalKey) : owned(draft?.picks, id));
    const selected = owned(draft?.abilitySelections, id);
    const formAnimalKey = selected?.status === 'confirmed' && selected.actorType === (god ? 'god' : 'player')
      && animalKey && selected.animalKey === animalKey && selected.options?.includes(selected.chosenAnimalKey) ? text(selected.chosenAnimalKey) : null;
    const copies = activeCopies.filter(use => use.animalKey === animalKey && (god ? use.actorType === 'god' && use.ownerId === id
      : use.actorType === 'player' && use.playerId === id));
    const copiedAnimalKey = animalKey && copies.length === 1 ? text(copies[0].payload.copiedAnimalKey) : null;
    const boundPlayerId = god ? text(firstRecorded(owned(game.godResult, 'boundPlayerId'), owned(game.god, 'boundPlayerId'),
      decisions?.godBinding?.playerId)) : null;
    return { id, kind: god ? 'god' : 'player', name: god ? text(firstRecorded(owned(game.godResult, 'judgeName'), game.god?.judgeName))
      : text(result?.name) ?? text(result?.playerName), animalKey, formAnimalKey, copiedAnimalKey, boundPlayerId };
  });
  const referees = (decisions?.referees ?? []).filter(ref => text(ref?.name)).map(({ name, role }) => ({ name,
    role: role === 'god' || role === 'auxiliary' ? role : null }));
  const judgeName = identities.find(row => row.kind === 'god')?.name;
  if (judgeName && !referees.some(ref => ref.name === judgeName)) referees.push({ name: judgeName, role: 'god' });
  return { identities, referees };
}

/** The executor already chose the winner(s); no leaderboard order / rule re-derivation here. */
export function finishedDisplay(room) {
  const games = room.games.filter(game => Number.isSafeInteger(game.number) && game.confirmedAt && Array.isArray(game.results) && game.results.length);
  const stats = standingStats({ roster: room.roster, totals: room.totals, games });
  const highestById = Object.fromEntries(Object.entries(stats).map(([id, value]) => [id, value.highest]));
  const winnerIds = (room.winnerIds ?? []).filter(id => Number.isFinite(highestById[id]));
  return { winnerIds, highestById };
}

export function archivedScoreFields(game, row) {
  // God mirrors the host's completed score. Only that game's saved J text is a referee correction note.
  const id = row === game.godResult ? row.boundPlayerId : row.playerId;
  const correctionNote = id && text(owned(game.records?.decisions?.scoreNotes, id));
  return correctionNote ? { correctionNote } : {};
}
