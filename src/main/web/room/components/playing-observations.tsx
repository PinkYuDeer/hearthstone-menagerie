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
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function ObservedTime({ at }: { at: string }) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const title = date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）';
  return <time dateTime={at} title={title}>{time.format(date)}</time>;
}

export function SeatObservation({ seat, name }: { seat?: Seat; name: NameFor }) {
  if (!seat) return null;
  const { board, partners, health, armor, tavernTier, place, companionConnected, skill, hero, coinCap } = seat;
  return <>
    {skill && <p class="playing-skill">{skill}</p>}
    {partners.length > 0 && <p class="playing-partners">关联选手：{partners.map(name).join('、')}</p>}
    {hero && <p><span class="playing-help">英雄：</span>{hero}</p>}
    <dl class="playing-seat-values">
      {health !== null && <div><dt>生命</dt><dd>{health}</dd></div>}
      {armor !== null && <div><dt>护甲</dt><dd>{armor}</dd></div>}
      {tavernTier !== null && <div><dt>酒馆等级</dt><dd>{tavernTier}</dd></div>}
      {place !== null && <div><dt>场上排名</dt><dd>{place}</dd></div>}
      {coinCap && <div><dt>{coinCap.final ? '最终铸币上限' : '当前铸币上限'}</dt>
        <dd>{coinCap.amount ?? (coinCap.state === 'conflict' ? '待核对' : '未确认')}
          {coinCap.gameRound !== null && <small> · 第 {coinCap.gameRound} 回合</small>}</dd>
      </div>}
    </dl>
    {board && <p class="playing-help">第 {board.gameRound} 回合开战 · {board.state === 'known' && board.count !== null
      ? `${board.count} 个随从` : board.state === 'conflict' ? '随从数量待核对' : '随从数量尚未确认'}</p>}
    {companionConnected !== null && <p class="playing-help">伴侣{companionConnected ? '已连接' : '未连接'}</p>}
  </>;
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
  return <section class="playing-panel" aria-label="对局实况">
    <h2>对局实况</h2>
    <div class="playing-live-summary">
      {clock && <strong>第 {clock.gameRound} 回合 · {phaseText}</strong>}
      {stage && <span>{stages[stage.kind] ?? '游戏状态待核对'}{stage.gameRound !== null && !clock && ` · 第 ${stage.gameRound} 回合`}</span>}
      {observedRound !== null && <span>采集回合：{observedRound}</span>}
      {observedAt && <span>采集时间（北京时间）：<ObservedTime at={observedAt} /></span>}
    </div>
    {notices.length > 0 && <aside class="playing-live-notices" aria-label="场内通知" aria-live="polite">
      <h3>场内通知</h3><ul>{notices.map((text, i) => <li key={`${i}:${text}`}>{text}</li>)}</ul>
    </aside>}
    {party && <details class="playing-disclosure">
      <summary>组队名单 · {party.members.length} 人</summary>
      <p class="playing-help">组队快照：<ObservedTime at={party.observedAt} /></p>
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
  </section>;
}
