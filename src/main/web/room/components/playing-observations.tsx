import { BeijingTime } from './beijing-time';
import type { PageDisplay } from '../types';

type Live = NonNullable<PageDisplay['playing']>;
type Seat = Live['seats'][number];
type NameFor = (id: string) => string;
const stages: Record<string, string> = {
  waiting_start: '尚未收到游戏开局信息', matching: '正在匹配', connecting: '连接战场中', hero_selection: '选择英雄中',
  in_game: '已进入对局', game_over: '游戏已结束',
};
const turns: Record<string, string> = { recruit: '招募', combat: '战斗', complete: '已结束' };
const outcomes: Record<string, string> = { win: '胜', loss: '负', tie: '平局' };
const members: Record<string, string> = { leader: '房主', joined: '已加入', joining: '正在加入', spectating: '观战' };
const categories: Record<string, string> = {
  hero_selection: '英雄', trinket: '饰品', dark_gift_discover: '黑暗赠礼', hero_power: '英雄技能', quest_reward: '任务奖励', quest: '任务',
};
/** One player's collected facts as a single horizontal strip of labelled values (the facts board's middle column). */
export function SeatObservation({ seat }: { seat?: Seat }) {
  if (!seat) return null;
  const { board, health, armor, tavernTier, place, coinCap } = seat;
  const boardText = board && (board.state === 'known' && board.count !== null ? String(board.count)
    : board.state === 'conflict' ? '待核对' : '未确认');
  const coinRound = coinCap?.gameRound != null ? `第 ${coinCap.gameRound} 回合` : undefined;
  return <dl class="seat-fact-values">
    {health !== null && <div data-fact="health"><dt>生命</dt><dd>{health}</dd></div>}
    {armor !== null && <div data-fact="armor"><dt>护甲</dt><dd>{armor}</dd></div>}
    {tavernTier !== null && <div data-fact="tier"><dt>酒馆等级</dt><dd>{tavernTier}</dd></div>}
    {place !== null && <div data-fact="place"><dt>排名</dt><dd>{place}</dd></div>}
    {coinCap && <div data-fact="coins" title={coinRound}><dt>{coinCap.final ? '最终铸币上限' : '当前铸币上限'}</dt>
      <dd>{coinCap.amount ?? (coinCap.state === 'conflict' ? '待核对' : '未确认')}</dd>
    </div>}
    {board && <div data-fact="board" title={`第 ${board.gameRound} 回合开战`}><dt>开战随从</dt><dd>{boardText}</dd></div>}
  </dl>;
}

export function ObservedChoices({ choices }: { choices: Live['choices'] }) {
  if (!choices.length) return null;
  return <details class="playing-disclosure"><summary>选择记录 · {choices.length} 条</summary>
    <ul>{choices.map((row, i) => <li key={i}>
      第 {row.gameRound} 回合 · {categories[row.category] ?? '选择'} · {row.status === 'selected' ? '已选择' : '待选择'}
      {row.selected.length > 0 && <p>已选：{row.selected.join('、')}</p>}
      {row.candidates.length > 0 && <p>候选：{row.candidates.join('、')}</p>}
    </li>)}</ul>
  </details>;
}

export function Observations({ live, name }: { live?: Live; name: NameFor }) {
  if (!live) return null;
  const { clock, stage, observedRound, observedAt, party, battles, notices } = live;
  if (!clock && !stage && observedRound === null && !observedAt && !party && !battles.length && !notices.length) return null;
  const phaseText = clock && (turns[clock.phase] ?? '阶段待核对');
  const hasReport = observedRound !== null || !!observedAt || !!party || battles.length > 0 || notices.length > 0;
  return <section class="playing-observations" aria-label="对局实况">
    <div class="playing-live-summary">
      {clock && <strong>第 {clock.gameRound} 回合 · {phaseText}</strong>}
      {stage && <span>{stages[stage.kind] ?? '游戏状态待核对'}{stage.gameRound !== null && !clock && ` · 第 ${stage.gameRound} 回合`}</span>}
    </div>
    {hasReport && <details class="playing-report"><summary>实况详情{notices.length > 0 && ` · ${notices.length} 条通知`}</summary>
      <div class="playing-report-body">
        {observedRound !== null && <p>采集回合：{observedRound}</p>}
        {observedAt && <p>采集时间（北京时间）：<BeijingTime at={observedAt} /></p>}
        {notices.length > 0 && <aside class="playing-live-notices" aria-label="场内通知" aria-live="polite">
          <h3>场内通知</h3><ul>{notices.map((text, i) => <li key={`${i}:${text}`}>{text}</li>)}</ul>
        </aside>}
        {party && <details class="playing-disclosure">
          <summary>组队名单 · {party.members.length} 人</summary>
          <p class="playing-help">组队快照：<BeijingTime at={party.observedAt} /></p>
          <ul>{party.members.map((member, i) => <li key={i}>
            {member.name ?? (member.playerId ? name(member.playerId) : '队员')} · {members[member.status] ?? '队员'}
            {member.ready ? ' · 已准备' : ' · 未准备'}
            {member.rating !== null && member.rating !== undefined && ` · 等级分 ${member.rating}`}
          </li>)}</ul>
        </details>}
        {battles.length > 0 && <details class="playing-disclosure"><summary>采集到的战斗 · {battles.length} 条</summary>
          <ul>{battles.map((row, i) => <li key={i}>第 {row.gameRound} 回合 · {name(row.playerId)}
            {row.opponentId && ` 对 ${name(row.opponentId)}`}{row.result && ` · ${outcomes[row.result] ?? row.result}`}
            {row.damage !== null && ` · 伤害 ${row.damage}`}</li>)}</ul>
        </details>}
      </div>
    </details>}
  </section>;
}
