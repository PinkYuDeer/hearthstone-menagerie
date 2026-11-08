import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { terminal } from '#server/engine/rules/facts/game-terminal.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);

function currentArmorContext(room, row, context) {
  if (row.armorContext == null) return true;
  const finish = context?.get ? context.get('game.terminal', { kind: 'rules' }) : terminal(room, { kind: 'rules' });
  if (finish.state === 'conflict') return false;
  const end = finish.state === 'known' ? finish.value : null;
  const ranks = context?.get ? (room.players ?? []).map(player => ({ id: player.id,
    outcome: context.get('placement.final', { playerId: player.id }) })) : null;
  const pair = ranks ? [1, 2].map(rank => ranks.find(item => item.outcome.state === 'known' && item.outcome.value === rank)?.id ?? null)
    : [room.current?.physicalRankings?.[0] ?? null, room.current?.physicalRankings?.[1] ?? null];
  return row.armorContext === JSON.stringify([...pair, end])
    || end != null && Number(row.gameRound) === end && row.armorContext === JSON.stringify([...pair, null]);
}

const terminalArmorKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && row.metric === 'armored_win' && currentArmorContext(room, row, context))(room);

function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function terminalArmor(room, key, context = {}) {
  return mergeRows(battles(room, key, row => row.metric === 'armored_win' && currentArmorContext(room, row, context), context), row => integer(row.armor, 0)
    ? { playerId: row.playerId, gameRound: row.gameRound, armor: row.armor } : null, 'battleReports', references(room, 'battleReports'));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '战斗结束护甲', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { armor: countField('战斗结束护甲') } }),
  ...{"kind":"armor.terminal","scope":"turnPlayer","shape":{"armor":"integer","gameRound":"integer"},"boundary":"combatResult","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"terminal-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: terminalArmor, keys: terminalArmorKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('armor'),
});
