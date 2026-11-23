import '../styles/phase-results.css';
import type { ComponentChildren } from 'preact';
import { AnimalCard } from './animal-card';
import { IdentityName, useStarrySurface } from './identity-effect';
import type { PageDisplay, PageScore, ResultConflict } from '../types';

type NameFor = (id: string) => string;
const score = (value: number | null) => value === null ? '—' : String(value);

function conflictMessage(row: ResultConflict, name: NameFor) {
  switch (row.code) {
    case 'winner_eliminated':
      return `${name(row.playerId)}登记为冠军，同时登记在第 ${row.gameRound} 回合淘汰。`;
    case 'elimination_after_terminal':
      return `${name(row.playerId)}登记在第 ${row.gameRound} 回合淘汰，晚于第 ${row.terminalRound} 回合终局。`;
    case 'elimination_order_disagrees': {
      const measurement = (part: typeof row.earlier) => {
        const rank = part.rank === null ? '名次未定' : `第 ${part.rank} 名`;
        return `${name(part.playerId)}（${rank}，第 ${part.gameRound} 回合淘汰）`;
      };
      return `${measurement(row.earlier)}比${measurement(row.later)}更早淘汰，名次与淘汰顺序矛盾。`;
    }
  }
}

export function ResultWarning({ conflicts, name, workHref }: { conflicts: ResultConflict[]; name: NameFor; workHref: string }) {
  if (!conflicts.length) return null;
  return <aside class="phase-warning" role="alert" aria-label="名次登记矛盾">
    <h3>名次或淘汰回合有矛盾</h3>
    <ul>{conflicts.map(row => <li key={JSON.stringify(row)}>{conflictMessage(row, name)}</li>)}</ul>
    <a href={workHref}>前往登记清单，更正原登记</a>
  </aside>;
}

interface ScoreSheetProps {
  rows: PageScore[];
  name: NameFor;
  label: string;
  extraCell?: (row: PageScore) => ComponentChildren;
  animalKeyFor?: (row: PageScore) => string | null;
}

function ScoreDetail({ row, name, animalKey }: { row: PageScore; name: NameFor; animalKey?: string | null }) {
  const hasDetails = row.details.length || row.penalties?.length || row.note || row.correctionNote || animalKey;
  if (!hasDetails) return <>{name(row.participantId)}</>;
  return <details>
    <summary>{name(row.participantId)}</summary>
    {animalKey && <AnimalCard animalKey={animalKey} />}
    {row.details.length > 0 && <ul aria-label="技能计分明细">{row.details.map((item, i) => <li key={i}>
      {item.label}：{score(item.delta)}
      {item.sourceId && <small> · 来源：{name(item.sourceId)}</small>}
      {item.animalKey && item.animalKey !== animalKey && <AnimalCard animalKey={item.animalKey} />}
    </li>)}</ul>}
    {!!row.penalties?.length && <ul aria-label="违规扣分明细">{row.penalties.map((item, i) => <li key={i}>
      {item.label}{item.gameRound !== null && ` · 第 ${item.gameRound} 回合`}：{score(item.delta)}
    </li>)}</ul>}
    {row.note && row.note !== row.correctionNote && <p>{row.note}</p>}
    {row.correctionNote && <p>裁判修正说明：{row.correctionNote}</p>}
  </details>;
}

export function HistoryPlace({ rank, tied = false }: { rank: number | null; tied?: boolean }) {
  if (rank === null) return <>—</>;
  return <span class={`history-place${rank <= 3 ? ` podium-place podium-place-${rank}` : ''}`}
    aria-label={`${tied ? '并列' : ''}第 ${rank} 名`}>
    <span class="history-place-number">{String(rank).padStart(2, '0')}</span>
    {rank <= 3 && <svg class="history-place-crown" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8.5 8 12l4-7 4 7 4-3.5L18 18H6L4 8.5Z M7 21h10" /></svg>}
    {tied && <small>并列</small>}
  </span>;
}

function ScoreRow({ row, name, extraCell, animalKeyFor }: Omit<ScoreSheetProps, 'rows' | 'label'> & { row: PageScore }) {
  const starry = useStarrySurface([row.participantId], 'table');
  return <tr class={starry.className || undefined}>
    <th scope="row" class={starry.className ? 'score-name identity-cell' : 'score-name'}>
      {starry.ornament}{starry.ornament ? <div><ScoreDetail row={row} name={name} animalKey={animalKeyFor?.(row)} /></div>
        : <ScoreDetail row={row} name={name} animalKey={animalKeyFor?.(row)} />}
    </th>
    <td class="score-place" data-label="名次">
      {row.placement === null ? '—' : `第 ${row.placement} 名`}
    </td>
    <td data-label="基础">{score(row.base)}</td><td data-label="技能">{score(row.skill)}</td>
    <td data-label="修正">{score(row.adjustment)}</td>
    <td data-label="罚分">{score(row.penalty)}</td><td class="score-total" data-label="本局积分">
      <strong key={String(row.total)} class="score-reveal">{score(row.total)}</strong></td>
    {extraCell && <td class="score-actions">{extraCell(row)}</td>}
  </tr>;
}

export function ScoreSheet({ rows, name, label, extraCell, animalKeyFor }: ScoreSheetProps) {
  return <div class="phase-table-wrap" tabIndex={0} role="region" aria-label={label}>
    <table class="phase-table">
      <caption>{label}</caption>
      <thead><tr>{['选手 / 明细', '名次', '基础', '技能', '修正', '罚分', '本局'].map(title => <th scope="col" key={title}>{title}</th>)}
        {extraCell && <th scope="col">操作</th>}
      </tr></thead>
      <tbody>{rows.map(row => <ScoreRow key={row.participantId} row={row} name={name} extraCell={extraCell}
        animalKeyFor={animalKeyFor} />)}</tbody>
    </table>
  </div>;
}

/** One cumulative standing; a starry account's row carries its sky and lit name at every rank. */
export function StandingRow({ person, name, prefix = '', label = `第 ${person.rank} 名` }: {
  person: PageDisplay['standings'][number];
  name: NameFor;
  prefix?: string;
  label?: string;
}) {
  const starry = useStarrySurface([person.id], 'leaderboard');
  return <li class={starry.className || undefined}>
    {starry.ornament}
    <span><small>{label}</small> {prefix}<IdentityName id={person.id} name={name(person.id)} /></span>
    <strong key={String(person.total)} class="score-reveal">{person.total} 分</strong>
  </li>;
}

export function RoomScores({ display, name, id, showStandings = true }: {
  display: PageDisplay; name: NameFor; id: string; showStandings?: boolean;
}) {
  const { scores, history, symbiosis, standings } = display;
  if (!showStandings && !scores.length && !history.length) return null;
  return <section class="phase-panel" aria-label="赛事积分" id={id}>
    <h2>赛事积分</h2>
    {showStandings && <><p class="phase-help">累计积分只计已确认的对局。</p>
    <ol class="phase-totals" aria-label="累计积分">{standings.map(person => <StandingRow key={person.id} person={person} name={name}
      prefix={person.id === symbiosis?.id ? '上帝 · ' : ''} />)}</ol></>}
    {scores.length > 0 && <details class="phase-disclosure">
      <summary>本局积分预览（未结算）</summary><ScoreSheet rows={scores} name={name} label="按当前登记计算的本局积分" />
    </details>}
    {history.map(game => <details key={game.gameNumber} class="phase-disclosure">
      <summary>第 {game.gameNumber} 局 · 已确认成绩</summary><ScoreSheet rows={game.scores} name={name} label={`第 ${game.gameNumber} 局积分明细`} />
    </details>)}
  </section>;
}
