import { AnimalCard } from './animal-card';
import { HistoryPlace } from './results';
import { archivedName, RoundAnimal } from './archive-identity';
import { IdentityName, useStarrySurface } from './identity-effect';
import type { PageDisplay } from '../types';

type Game = PageDisplay['history'][number];
type Identity = NonNullable<Game['identities']>[number];

export function IdentityCard({ person, name }: { person: Identity; name: (id: string) => string }) {
  return <li data-participant-id={person.id}>
    <h4>{name(person.id)}</h4>
    <p>{person.kind === 'god' ? '上帝 · 共生' : '本局选手'}</p>
    {person.animalKey ? <div><strong>{person.kind === 'god' ? '借用动物' : '本局动物'}</strong>
      <AnimalCard animalKey={person.animalKey} /></div> : <p class="phase-help">未记录动物身份</p>}
    {person.formAnimalKey && <div><strong>确认形态</strong><AnimalCard animalKey={person.formAnimalKey} /></div>}
    {person.copiedAnimalKey && <div><strong>复制能力</strong><AnimalCard animalKey={person.copiedAnimalKey} /></div>}
    {person.kind === 'god' && <p>共生对象：{person.boundPlayerId ? name(person.boundPlayerId) : '未记录'}</p>}
  </li>;
}

const number = (value: number | null) => value === null ? '—' : String(value);
const signed = (value: number | null) => value !== null && value > 0 ? `+${value}` : number(value);

function ArchivedRow({ row, person, name }: { row: Game['scores'][number]; person?: Identity; name: (id: string) => string }) {
  const starry = useStarrySurface([row.participantId], 'table');
  const god = person?.kind === 'god';
  const place = row.placement;
  const podium = place !== null && place <= 3 ? `history-podium-row history-podium-${place}` : '';
  return <tr class={`${podium} ${starry.className} ${god ? 'god-result-row' : ''}`} data-place={place}>
    <td class="history-place-column"><HistoryPlace rank={place} /></td>
    <th scope="row" class={starry.className ? 'identity-cell' : undefined}>
      {starry.ornament}<div><div class="result-name history-person"><strong>
        <IdentityName id={row.participantId} name={name(row.participantId)} />
      </strong>{god && <small>上帝 · 共生名次</small>}</div>
        <RoundAnimal person={person} boundName={person?.boundPlayerId ? name(person.boundPlayerId) : undefined} /></div>
    </th>
    <td>{number(row.base)}</td>
    <td><strong class="audit-skill-total delta">{signed(row.skill)} 分</strong>
      {row.details.length > 0 && <details class="score-trace" open><summary>技能明细 · {row.details.length} 项</summary>
        {row.details.map((item, i) => <p key={i}><span>{item.label}{item.sourceId && ` · 来源：${name(item.sourceId)}`}</span>
          <strong>{signed(item.delta)}</strong></p>)}</details>}
      {Boolean(row.penalty || row.penalties?.length) && <div>罚分 {signed(row.penalty)}
        {row.penalties?.map((item, i) => <p key={i}>
          {item.label}{item.gameRound !== null && ` · 第 ${item.gameRound} 回合`}：{signed(item.delta)}</p>)}
      </div>}
    </td>
    <td><span class="delta">{signed(row.adjustment)}</span>
      {row.note && row.note !== row.correctionNote && <small class="audit-adjustment-note">{row.note}</small>}
      {row.correctionNote && <small class="audit-adjustment-note">{row.correctionNote}</small>}
      {god && <small class="audit-adjustment-note">同步共生者完整结算</small>}</td>
    <td class="score-total">{number(row.total)}</td>
  </tr>;
}

export function FinishedRound({ game, currentNames }: { game: Game; currentNames: ReadonlyMap<string, string> }) {
  const identities = new Map((game.identities ?? []).map(person => [person.id, person]));
  const name = (id: string) => archivedName(game, id, currentNames);
  const god = (id: string) => Number(identities.get(id)?.kind === 'god');
  const ordered = [...game.scores].sort((a, b) => god(a.participantId) - god(b.participantId)
    || (a.placement ?? Infinity) - (b.placement ?? Infinity));
  return <>
    {ordered.length ? <div class="phase-table-wrap table-scroll" tabIndex={0} aria-label="分局成绩">
      <table class="phase-table settlement-table audit-table"><caption hidden>第 {game.gameNumber} 局冻结积分明细</caption>
        <colgroup>
          {['place', 'player', 'base', 'skills', 'adjustment', 'total'].map(col => <col key={col} class={`history-col-${col}`} />)}
        </colgroup>
        <thead><tr>{['名次', '选手 / 动物', '初始分', '技能明细', '裁判修正', '本局积分'].map((label, i) =>
          <th key={label} scope="col" class={i === 0 ? 'history-place-column' : undefined}>{label}</th>)}</tr></thead>
        <tbody>
          {ordered.map(row => <ArchivedRow key={row.participantId} row={row} person={identities.get(row.participantId)} name={name} />)}
        </tbody>
      </table></div> : <p>本局未记录可展示的分数。</p>}
    <details class="finished-identities" aria-label="本局归档身份"><summary>本局归档身份</summary>
      {game.identities?.length ? <ul>{game.identities.map(person => <IdentityCard key={person.id} person={person} name={name} />)}</ul>
        : <p>本局未记录身份资料。</p>}
    </details>
  </>;
}
