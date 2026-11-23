import { useId, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { SeatAction } from '../components/seat-action';
import { RoundAnimal, RoundReferees } from '../components/archive-identity';
import { HistoryPlace } from '../components/results';
import { FinishedRound } from '../components/finished-round';
import { RegistrationList } from '../registrations/list';
import { hallUrl } from '../hall/routes';
import { IdentityEffects, IdentityName, useStarrySurface } from '../components/identity-effect';
import '../styles/phase-results.css';
import '../styles/finished.css';

type Name = (id: string) => string;
const measure = (value: number | null | undefined) => value == null ? '—' : String(value);

type Standing = PageDisplay['standings'][number];
function TotalRow({ row, display, names }: { row: Standing; display: PageDisplay; names: ReadonlyMap<string, string> }) {
  const starry = useStarrySurface([row.id], 'table');
  const tied = display.standings.some(other => other.id !== row.id && other.rank === row.rank);
  const god = display.symbiosis?.id === row.id;
  const podium = row.rank <= 3 ? `history-podium-row history-podium-${row.rank}` : '';
  return <tr data-participant-id={row.id} data-place={row.rank} class={`${starry.className} ${podium} ${god ? 'god-history-row' : ''}`}>
    <td data-label="名次" class="final-place history-place-column"><HistoryPlace rank={row.rank} tied={tied} /></td>
    <th scope="row" class={starry.className ? 'final-name identity-cell' : 'final-name'}>
      {starry.ornament}<div class="history-person"><strong><IdentityName id={row.id} name={names.get(row.id) || '姓名未记录'} /></strong>
        {god && <small class="god-history-label">上帝 · 共生</small>}</div>
    </th>
    {display.history.map(game => {
      const person = game.identities?.find(item => item.id === row.id);
      const score = game.scores.find(item => item.participantId === row.id);
      const bound = person?.boundPlayerId;
      const boundName = bound ? game.identities?.find(item => item.id === bound)?.name || names.get(bound) || '姓名未记录' : undefined;
      return <td class="history-round-cell" data-label={`第 ${game.gameNumber} 局`} key={game.gameNumber}>
        <div class="history-round-result"><strong class="history-round-score">{measure(score?.total)}</strong>
          <RoundAnimal person={person} boundName={boundName} /></div>
      </td>;
    })}
    <td data-label="最高单局">{measure(display.finished?.highestById[row.id])}</td>
    <td data-label="总积分" class="final-total score-total"><strong>{measure(row.total)}</strong></td>
  </tr>;
}

function Totals({ display, names }: { display: PageDisplay; names: ReadonlyMap<string, string> }) {
  const { standings, history } = display;
  return <>
    <div class="phase-table-wrap table-scroll" tabIndex={0} role="region" aria-label="赛事总榜">
      <table class="phase-table finished-totals history-table history-totals-table" style={{ '--history-round-count': history.length }}>
        <caption hidden>赛事总榜</caption>
        <colgroup><col class="history-col-place" /><col class="history-col-player" />
          {history.map(game => <col key={game.gameNumber} class="history-col-round" />)}
          <col class="history-col-peak" /><col class="history-col-total" /></colgroup>
        <thead><tr><th scope="col" class="history-place-column">名次</th><th scope="col">选手</th>
          {history.map(game => <th scope="col" class="history-round-column" key={game.gameNumber}>第 {game.gameNumber} 局</th>)}
          <th scope="col">最高单局</th><th scope="col">总积分</th>
        </tr></thead>
        <tbody>{standings.map(row => <TotalRow key={row.id} row={row} display={display} names={names} />)}</tbody>
      </table>
    </div>
  </>;
}

export function Champion({ display, name, overtime }: { display: PageDisplay; name: Name; overtime?: ComponentChildren }) {
  const winners = display.history.length ? display.finished?.winnerIds ?? [] : [];
  const starry = useStarrySurface(winners, 'champion');
  return <section class={`champion-panel phase-panel finished-hero ${starry.className}`.trim()} aria-label="赛事结果">
    {starry.ornament}
    <p class="finished-kicker eyebrow" lang="en">THE FINAL STANDINGS</p>
    {winners.length > 0 ? <>
      <span class="finished-label champion-label">{winners.length > 1 ? '并列胜利者' : '本次胜利者'}</span>
      <h2 class="finished-winners champion-name">{winners.map((id, i) => <strong key={id}>
        {i > 0 && <span> &amp; </span>}<IdentityName id={id} name={name(id)} /></strong>)}</h2>
      <p class="finished-score champion-score">{measure(display.standings.find(row => row.id === winners[0])?.total)}<span>总积分</span></p>
    </> : <p>{display.history.length ? '未公布获胜者。' : '没有已归档的分局成绩。'}</p>}
    <p class="finished-outcome">完成 {display.history.length} 局 · 每一分，都是本局的故事。</p>
    {overtime || <p class="waiting-note">裁判可在此增加加赛。</p>}
  </section>;
}

// The selected tab is local navigation. It must never submit a command or initiate a server read.
function History({ display, currentNames, visible, ...actions }: Pick<PhaseProps, 'display' | 'submit' | 'upload'> & {
  currentNames: ReadonlyMap<string, string>;
  visible: PageRegistration[];
}) {
  const [chosen, select] = useState<number | null>(null);
  const group = useId();
  const buttons = useRef(new Map<number | null, HTMLButtonElement>());
  const game = display.history.find(item => item.gameNumber === chosen);
  const active = game?.gameNumber ?? null;
  const records = game ? visible.filter(row => row.subject.gameNumber === game.gameNumber) : visible;
  const tabs = [null, ...display.history.map(item => item.gameNumber)];
  const tabId = (number: number | null) => `${group}-tab-${number ?? 'all'}`;
  const panelId = (number: number | null) => `${group}-panel-${number ?? 'all'}`;
  function move(event: JSX.TargetedKeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = (index - 1 + tabs.length) % tabs.length;
        break;
      case 'ArrowRight':
        next = (index + 1) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default: return;
    }
    event.preventDefault();
    select(tabs[next]);
    buttons.current.get(tabs[next])?.focus();
  }
  return <section class="panel history-panel score-audit-panel final-history-panel phase-panel finished-history" aria-label="赛事履历">
    <div class="panel-heading"><div><p class="eyebrow muted">THE TOURNAMENT STORIES</p><h2>赛事履历</h2></div>
      <span class="tag">{display.history.length} 局已结算</span></div>
    <p class="panel-description">{game ? '本局动物、初始积分、技能加减分与裁判修正，完整留在这里。'
      : '每局分数下方对应本局动物，从首局到最后一局完整保留。同分先比最高单局，再从末局逐局向前比较；全部相同才并列。'}</p>
    <div aria-label="本局参与裁判">{(game ? [game] : display.history).map(round => <RoundReferees key={round.gameNumber} game={round} />)}</div>
    <div class="audit-round-tabs finished-tabs" role="tablist" aria-label="选择赛事总计或分局">{tabs.map((number, index) =>
      <button key={number ?? 'all'} id={tabId(number)} class={`audit-round-tab${active === number ? ' active' : ''}`}
        role="tab" type="button" aria-selected={active === number}
        ref={node => { if (node) buttons.current.set(number, node); }} tabIndex={active === number ? 0 : -1}
        aria-controls={panelId(number)} onKeyDown={event => move(event, index)} onClick={() => select(number)}>
        {number === null ? '总计' : `第 ${number} 局`}
      </button>)}
    </div>
    {tabs.map(number => <div key={number ?? 'all'} id={panelId(number)} role="tabpanel" hidden={active !== number}
      aria-labelledby={tabId(number)} tabIndex={active === number ? 0 : -1}>
      {active === number && <>
        {game ? <FinishedRound game={game} currentNames={currentNames} /> : <Totals display={display} names={currentNames} />}
        <ArchivedFacts display={display} rows={records} {...actions} />
      </>}
    </div>)}
  </section>;
}

type RecordProps = Pick<PhaseProps, 'display' | 'submit' | 'upload'> & { rows: PageRegistration[] };

function ArchivedFacts({ display, rows, submit, upload }: RecordProps) {
  if (!rows.length) return null;
  return <details class="finished-records">
    <summary>已归档登记（{rows.length} 项）</summary>
    <RegistrationList display={display} registrations={rows} submit={submit} upload={upload} />
  </details>;
}

function FinishedPage({ display, registrations, submit, busy, upload }: PhaseProps) {
  const currentNames = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) currentNames.set(display.symbiosis.id, display.symbiosis.name);
  const name: Name = id => currentNames.get(id) || '姓名未记录';
  const overtime = registrations.find(row => row.command?.type === 'add_overtime' && row.confirmation);
  const visible = registrations.filter(row => !row.command);
  return <div class="room-screen phase-page finished-page">
    <Champion display={display} name={name} overtime={overtime && <div aria-label="追加一局">
      <SeatAction row={overtime} display={display} submit={submit} busy={busy} upload={upload} /></div>} />
    {display.history.length > 0 ? <History display={display} currentNames={currentNames} visible={visible}
      submit={submit} upload={upload} /> : <ArchivedFacts display={display} rows={visible} submit={submit} upload={upload} />}
    <a class="button subtle finished-back" href={hallUrl('', false, true)}>返回历史对局</a>
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Finished(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><FinishedPage {...props} /></IdentityEffects>;
}
