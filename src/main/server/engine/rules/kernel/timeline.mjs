/** Fact queries only. Source: architecture §4.3/§15.2, confirmed 2026-11-03. */
import { at, whole } from '#server/engine/rules/kernel/windows.mjs';

export function createTimeline(facts) {
  if (!facts || ['get', 'list', 'coverage'].some(name => typeof facts[name] !== 'function'))
    throw new TypeError('Timeline requires a fact reader');
  const value = outcome => outcome.state === 'known' ? outcome.value : undefined;
  const finalRound = () => facts.get('game.terminal', { kind: 'rules' });
  const eliminationRound = playerId => facts.get('eliminationRound', { playerId });
  const combats = (window = whole(), key = {}) => {
    const kinds = ['battle.result', 'damage', 'kill'], rows = kinds.map(kind => facts.list(kind, window, key));
    const state = rows.some(row => row.state === 'conflict') ? 'conflict' : rows.some(row => row.state === 'unknown') ? 'unknown' : 'known';
    return Object.freeze({ state, value: state === 'known' ? Object.freeze(rows.flatMap((row, index) =>
      row.value.map(item => Object.freeze({ kind: kinds[index], ...item })))) : null, source: 'combat_facts',
    ...(state === 'known' ? {} : { reason: 'combat_facts_incomplete' }) });
  };
  return Object.freeze({ facts, finalRound, eliminationRound,
    finishedGameRoundFor: () => value(finalRound()),
    eliminationRoundFor: playerId => value(facts.get('eliminationRound', { playerId, compatibility: true })),
    boundary: (gameRound, boundary = 'recruitStart', key = {}) => boundary === 'recruitStart'
      ? facts.get('board.recruitStart', { ...key, gameRound })
      : facts.list('battle.result', at(gameRound, boundary), key),
    pairing: (gameRound, playerId, key = {}) => facts.get('opponent.actual', { ...key, gameRound, playerId }),
    combats,
    battleResults: (window = whole(), key = {}) => facts.list('battle.result', window, key),
    finalPlacement: playerId => facts.get('placement.final', { playerId }),
    gameClock: () => facts.get('game.terminal', { kind: 'clock' }),
    coverage: (window, metric = 'kills', key = {}) => facts.coverage('kill.coverage', window, { ...key, metric }),
  });
}
