import { projectIngestCompanionDisplay, projectIngestOpenings } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { catalogCard } from '#server/ingest/integration/selection-previews-projection.mjs';
import { projectHeroSelectionVisibility } from '#server/engine/hero-selection-visibility.mjs';
import { currentIngestGameClock } from '#server/ingest/integration/ingest-game-clock.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { skillDisplayInputs, publicSkillStates, visibleShareBindings, publicCopiedAnimalKey, canReadPlayingNotice } from '#server/engine/room/ability-display.mjs';

const number = value => Number.isFinite(value) ? value : null;
const text = value => typeof value === 'string' && value ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const known = (readings, id) => readings?.find(row => row.playerId === id && row.outcome.state === 'known')?.outcome.value;

const unknownCard = name => ({ cardId: null, name, text: '', imageId: null });
/** A catalog card by dbfId (preferred) or CardID; zero means nothing equipped. */
function card(dbfId, cardId, type, missing) {
  if (dbfId === 0 || dbfId == null && !text(cardId)) return null;
  return (Number.isSafeInteger(dbfId) ? catalogCard(dbfId, type) : null) ?? (text(cardId) ? catalogCard(cardId, type) : null)
    ?? unknownCard(missing);
}
/** The seat's leaderboard loadout as the companion read it: hero, hero power, trinkets and triples. */
function loadout(row, chosen) {
  const trinkets = [['lesser', row?.lesserTrinketDbId], ['greater', row?.greaterTrinketDbId]]
    .map(([slot, id]) => [slot, card(id, null, 'BATTLEGROUND_TRINKET', '未识别的饰品')]).filter(([, value]) => value)
    .map(([slot, value]) => ({ slot, ...value }));
  return { heroCard: card(null, row?.heroCardId ?? chosen?.cardId, 'HERO', '未识别的英雄'),
    heroPower: card(row?.heroPowerDbId, row?.heroPowerCardId, 'HERO_POWER', '未识别的英雄技能'), trinkets, triples: number(row?.triples) };
}
/** The dominant tribe and dark gifts of the seat's latest combat-start board. */
const warband = opening => opening ? { gameRound: opening.gameRound, tribe: opening.tribe, count: opening.tribeCount,
  darkGifts: opening.darkGifts.map(gift => ({ ...catalogCard(gift.cardId) ?? unknownCard('未识别的黑暗之赐'), cardId: gift.cardId,
    count: gift.count })) } : null;

const shown = card => ({ cardId: text(card?.cardId), name: card?.name ?? '未识别卡牌', text: card?.text ?? '', imageId: text(card?.imageId) });
const same = (left, right) => left.entityId && right.entityId ? left.entityId === right.entityId : left.cardId === right.cardId;
/** The offered cards face up, as the game shows them: a hero with its hero power, a card with the dark gifts it carries. */
const choiceCards = row => (row.candidates.length ? row.candidates : row.selected).map(card => ({ ...shown(card),
  selected: row.selected.some(pick => same(pick, card)),
  power: card.powers?.[0] ? shown(card.powers[0]) : null, darkGifts: (card.effects ?? []).map(shown) }));

/** A complete opening is a physical observation, private to its seat and judges. Never treat a missing opening as an empty board. */
function latestBoards(room, viewer) {
  const boards = new Map();
  if (!viewer.isJudge && !viewer.playerId) return boards;
  const items = createRoomFacts(room).observe('board.minionCount').items;
  for (const outcome of items) {
    const key = outcome.refs.find(ref => ref.kind === 'board.minionCount')?.key;
    if (!key?.playerId || !Number.isInteger(key.gameRound) || !viewer.isJudge && key.playerId !== viewer.playerId) continue;
    if ((boards.get(key.playerId)?.gameRound ?? -1) > key.gameRound) continue;
    boards.set(key.playerId, { gameRound: key.gameRound, state: outcome.state,
      count: outcome.state === 'known' ? number(outcome.value?.count) : null });
  }
  return boards;
}

/** @returns {import('./public-page.js').PlayingDisplay} */
export function playingDisplay(room, actor, options) {
  const viewer = { isJudge: actor.role === 'judge', playerId: actor.role === 'player' ? actor.playerId : null };
  const rules = options.ruleSet ?? {};
  const presence = options.pagePresence?.(room, viewer) ?? {};
  const previews = presence.selectionPreviews;
  const physical = projectIngestCompanionDisplay(room);
  // The old roster/hero panel was visible to seats and referees, not public observers.
  const live = viewer.isJudge || viewer.playerId ? projectHeroSelectionVisibility(physical ?? {}, viewer,
    { phase: room.meta.phase, selectionPreviews: previews }) : null;
  const choices = (live?.selectionPreviews?.players ?? []).map(row => ({ playerId: row.playerId, category: row.category,
    status: row.status, gameRound: row.gameRound, candidates: row.candidates.map(card => card.name), selected: row.selected.map(card => card.name),
    cards: choiceCards(row) }));
  const inputs = skillDisplayInputs(room), states = publicSkillStates(room, viewer, false, rules, inputs);
  const links = visibleShareBindings(room, viewer, false, rules, inputs);
  const board = latestBoards(room, viewer);
  const openings = viewer.isJudge || viewer.playerId ? projectIngestOpenings(room) : new Map();
  const judgedClock = viewer.isJudge ? readGameClock(room) : null;
  const measuredClock = judgedClock ? judgedClock.state === 'known' ? judgedClock.value : null : currentIngestGameClock(room);
  const clock = measuredClock ? { gameRound: measuredClock.gameRound, phase: measuredClock.phase } : null;
  const party = presence.party;
  const stage = presence.liveStage;
  const seats = room.roster.players.map(({ id: playerId }) => {
    const row = live?.rosterStatus?.players.find(player => player.playerId === playerId);
    const chosen = choices.find(choice => choice.category === 'hero_selection' && choice.status === 'selected' && choice.playerId === playerId);
    const picked = live?.selectionPreviews?.players.find(choice => choice.category === 'hero_selection' && choice.status === 'selected'
      && choice.playerId === playerId)?.selected[0];
    const copy = inputs.find(use => use.playerId === playerId && use.actorType !== 'god' && use.kind === 'copy' && use.status === 'approved');
    const cap = (viewer.isJudge || viewer.playerId === playerId) && room.current.ruleProjection?.coinCaps?.find(c => c.playerId === playerId);
    return { playerId, skill: states[playerId]?.label ?? null,
      coinCap: cap ? { gameRound: number(cap.gameRound), final: cap.final === true, state: cap.state,
        amount: ['final', 'observed'].includes(cap.state) ? number(cap.coinCap) : null } : null,
      effectiveAnimalKey: states[playerId]?.effectiveAnimalKey ?? publicCopiedAnimalKey(room, copy, rules),
      partners: links.filter(link => link.playerIds.includes(playerId)).flatMap(link => link.playerIds.filter(id => id !== playerId)),
      companionConnected: presence.connections?.find(connection => connection.playerId === playerId)?.connected ?? null,
      hero: chosen?.selected[0] ?? null, health: number(row?.health), armor: number(row?.armor),
      tavernTier: number(row?.tavernTier), place: number(row?.leaderboardPlace ?? row?.place), board: board.get(playerId) ?? null,
      // The companion's own marker and the room's accepted elimination round; neither one is a registered placement.
      eliminated: flag(row?.eliminated), eliminationRound: number(known(room.current.ruleProjection?.physicalEliminations, playerId)),
      ...loadout(row, picked), warband: warband(viewer.isJudge || viewer.playerId === playerId ? openings.get(playerId) : null) };
  });
  const binding = room.roster.god && room.current.god;
  const symbiosisStatus = !binding ? null : binding.bindingNotRequired ? '本局无需绑定共生对象'
    : `${binding.boundPlayerId ? '共生已绑定' : '共生尚未绑定'}${binding.effectStartRound ? ` · 第 ${binding.effectStartRound} 回合起生效` : ''}`;
  const own = new Set(inputs.filter(use => use.actorType !== 'god' && viewer.playerId && use.playerId === viewer.playerId).map(use => use.id));
  const notices = (room.current.notices ?? []).filter(n => canReadPlayingNotice(n, viewer, own)).map(n => n.summary).filter(Boolean);
  return { clock, symbiosisStatus, stage: stage ? { kind: stage.stage, gameRound: number(stage.gameRound) } : null,
    observedAt: text(live?.rosterStatus?.observedAt), observedRound: live?.rosterStatus?.gameRound > 0 ? live.rosterStatus.gameRound : null, seats, choices,
    party: party ? { observedAt: party.observedAt, members: party.members.map(m => ({ playerId: m.playerId,
      name: m.name, ready: m.readied, status: m.status, ...(viewer.isJudge && { rating: number(m.duosRating) }) })) } : null,
    battles: Object.values(live?.battles ?? {}).map(row => ({ gameRound: row.gameRound, playerId: row.playerId,
      opponentId: text(row.opponentPlayerId), result: text(row.result), damage: number(row.damage), corpse: row.ghost === true,
      killerId: text(row.killerPlayerId), damageTaken: number(row.damageTaken), damageDealt: number(row.damageDealt) })), notices };
}
