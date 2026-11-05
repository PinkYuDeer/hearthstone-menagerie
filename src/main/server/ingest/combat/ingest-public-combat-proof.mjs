import { combatPrimary as primary, combatRef as ref, combatFactRef as factRef,
  combatOrdered as ordered, combatHash as hash } from "./ingest-combat-common.mjs";
import { finishedGameRoundFor } from "#server/engine/skills.mjs";

const seal = value => ({ ...value, evidenceDigest: hash(value) });

/** A completed public fight and accepted consecutive full boards establish a
 * death independently of which player's companion watched that combat. Public
 * damage stays public damage; it is never converted to private actual losses. */
export function publicCombatProof({ room, snapshot, boardRecord, deathRecord, battles, kills }) {
  const groups = new Map(), latest = new Map(), startStats = new Map();
  const terminalBoards = new Map();
  for (const source of snapshot.sources) for (const round of source.rounds) {
    const frames = new Map();
    for (const record of round.players ?? []) {
      if (record.phase === 'recruit' && record.value?.boundary === 'round_start'
          && primary(room, snapshot, source, round, record, false) && !record.missing?.length
          && Number.isSafeInteger(record.value.health) && Number.isSafeInteger(record.value.armor) && record.value.armor >= 0) {
        const slot = `${round.round}:${record.playerId}`, values = startStats.get(slot) ?? [];
        values.push({ health: record.value.health, armor: record.value.armor }); startStats.set(slot, values);
      }
      if (record.phase === 'complete' && record.value?.boundary === 'game_end'
          && primary(room, snapshot, source, round, record, false) && !record.missing?.length
          && Number.isSafeInteger(record.value.health)) {
        const key = `${record.seq}:${record.proof.eventId}`, rows = frames.get(key) ?? [];
        rows.push(record); frames.set(key, rows);
      }
    }
    for (const rows of frames.values()) if (rows.length === 8 && new Set(rows.map(row => row.playerId)).size === 8) {
      const value = { players: rows.map(row => ({ playerId: row.playerId, health: row.value.health })) };
      const boards = terminalBoards.get(round.round) ?? [];
      boards.push({ value, publicRef: ref(source, rows[0]) }); terminalBoards.set(round.round, boards);
    }
  }
  for (const source of snapshot.sources) for (const round of source.rounds)
    for (const record of round.sections?.publicCombats ?? []) {
      const value = record.value, gameRound = value.gameRound;
      const finalRound = finishedGameRoundFor(room);
      if (record.missing?.length || !primary(room, snapshot, source, round, record, false)
          || !Number.isSafeInteger(gameRound) || gameRound < 1 || gameRound > round.round
          || gameRound === round.round && record.phase !== 'complete'
          || finalRound != null && gameRound > finalRound
          || ![value.damageTaken, value.damageDealt].every(item => Number.isSafeInteger(item) && item >= 0)
          || value.damageTaken > 0 && value.damageDealt > 0) continue;
      const pair = [record.playerId, value.opponentPlayerId].sort();
      if (pair[0] === pair[1] || pair.some(id => !room.players.some(player => player.id === id))) continue;
      const slot = `${source.sourceId}:${gameRound}:${record.playerId}`;
      if (!latest.has(slot) || latest.get(slot).record.seq < record.seq) latest.set(slot, { source, round, record, pair });
    }
  for (const item of latest.values()) {
    const { source, record, pair } = item, gameRound = record.value.gameRound;
    const key = `battle:${gameRound}:${pair.join(':')}`;
    const group = groups.get(key) ?? { key, pair, gameRound, records: new Map() };
    const slot = `${source.sourceId}:${record.playerId}`;
    if (!group.records.has(slot) || group.records.get(slot).record.seq < record.seq) group.records.set(slot, item);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const { gameRound, pair, key } = group, start = boardRecord(gameRound);
    const terminals = terminalBoards.get(gameRound) ?? [];
    const agreed = ordered(terminals.map(row => row.value));
    const end = boardRecord(gameRound + 1) ?? (agreed.length === 1 ? terminals[0] : null);
    if (!start || !end) continue;
    const rows = [...group.records.values()], refs = rows.map(item => ref(item.source, item.record));
    const direction = item => ({ damageTaken: item.record.value.damageTaken, damageDealt: item.record.value.damageDealt,
      ghost: item.record.value.ghost });
    const byId = id => rows.filter(item => item.record.playerId === id);
    const values = pair.map(id => ordered(byId(id).map(direction)));
    const conflict = values.some(items => items.length > 1);
    const ghost = rows.some(item => item.record.value.ghost === true)
      || pair.some(id => start.value.players.find(row => row.playerId === id)?.health <= 0
        || deathRecord(id)?.value < gameRound);
    const mirror = values.every(items => items.length === 1)
      && values[0][0].damageTaken === values[1][0].damageDealt
      && values[0][0].damageDealt === values[1][0].damageTaken;
    if (!ghost && !mirror && !conflict) continue;
    const overlaps = [...groups.values()].some(other => other !== group && other.gameRound === gameRound
      && other.pair.some(id => pair.includes(id)));
    const conflicts = conflict || !ghost && !mirror ? ['combat_public_results_conflict'] : [];
    if (overlaps) conflicts.push('combat_opponent_conflict');
    const endRef = end.publicRef ?? factRef(end), allRefs = ordered([...refs, factRef(start), endRef]);
    for (const [index, playerId] of pair.entries()) {
      if (battles.some(row => row.battleKey === key && row.playerId === playerId && row.state === 'satisfied')) continue;
      const value = values[index][0], other = values[1 - index][0];
      const taken = value?.damageTaken ?? other?.damageDealt, dealt = value?.damageDealt ?? other?.damageTaken;
      const outcome = taken > 0 ? 'loss' : dealt > 0 ? 'win' : 'tie';
      const victimId = taken > 0 ? playerId : dealt > 0 ? pair[1 - index] : null;
      const deadAtEnd = victimId != null && end.value.players.find(row => row.playerId === victimId)?.health <= 0;
      const stats = ordered(startStats.get(`${gameRound}:${victimId}`) ?? []);
      const damage = taken > 0 ? taken : dealt;
      const lethal = !ghost && deadAtEnd && deathRecord(victimId)?.value === gameRound
        && stats.length === 1 && stats[0].health > 0 && damage >= stats[0].health + stats[0].armor;
      const missing = !ghost && deadAtEnd && !lethal ? ['combat_public_lethal_transition_unproven'] : [];
      battles.push(seal({ key: `${key}:${playerId}`, battleKey: key, gameRound, playerId, opponentId: pair[1 - index],
        kind: 'public_combat_lethal_boundary', outcome, damageRecipientId: victimId,
        healthLost: null, armorLost: null, damageApplied: null, lethal, ghost,
        state: conflicts.length ? 'conflict' : missing.length ? 'pending_evidence' : ghost ? 'not_applicable' : 'satisfied',
        closed: true, closureRefs: [endRef], setup: null, setupConflict: false, setupRefs: [],
        missing, conflicts, evidenceRefs: allRefs }));
      if (lethal && outcome === 'loss' && !conflicts.length && !kills.some(row => row.victimId === victimId
          && ['satisfied', 'conflict'].includes(row.state)))
        kills.push(seal({ key: `kill:${victimId}`, kind: 'public_combat_lethal_boundary', gameRound,
          killerId: pair[1 - index], victimId, lethal: true, state: 'satisfied', missing: [], conflicts: [],
          evidenceRefs: ordered([...allRefs, factRef(deathRecord(victimId))]) }));
    }
  }
}
