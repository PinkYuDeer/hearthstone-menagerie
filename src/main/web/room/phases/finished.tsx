import { useId, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { SeatAction } from '../components/seat-action';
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
type GameTotals = Map<string, number | null>[];

function TotalRow({ row, display, name, byGame }: { row: Standing; display: PageDisplay; name: Name; byGame: GameTotals }) {
  const starry = useStarrySurface([row.id], 'table');
  const tied = display.standings.some(other => other.id !== row.id && other.rank === row.rank);
  return <tr data-participant-id={row.id} data-place={row.rank} class={starry.className || undefined}>
    <td data-label="名次" class="final-place"><HistoryPlace rank={row.rank} tied={tied} /></td>
    <th scope="row" class={starry.className ? 'final-name identity-cell' : 'final-name'}>
      {starry.ornament}<span><IdentityName id={row.id} name={name(row.id)} /></span>
    </th>
    {display.history.map((game, i) => <td data-label={`第 ${game.gameNumber} 局`} key={game.gameNumber}>
      {measure(byGame[i].get(row.id))}
    </td>)}
    <td data-label="最高单局">{measure(display.finished?.highestById[row.id])}</td>
    <td data-label="总积分" class="final-total"><strong>{measure(row.total)}</strong></td>
  </tr>;
}

function Totals({ display, name }: { display: PageDisplay; name: Name }) {
  const { standings, history } = display;
  const byGame = history.map(game => new Map(game.scores.map(row => [row.participantId, row.total])));
  return <>
    <p class="phase-help">名次与总积分采用服务器已确认的结果。破折号表示没有记录，不等于零分。</p>
    <div class="phase-table-wrap" tabIndex={0} role="region" aria-label="赛事总榜">
      <table class="phase-table finished-totals">
        <caption>赛事总榜</caption>
        <thead><tr><th scope="col">名次</th><th scope="col">选手</th>
          {history.map(game => <th scope="col" key={game.gameNumber}>第 {game.gameNumber} 局</th>)}
          <th scope="col">最高单局</th><th scope="col">总积分</th>
        </tr></thead>
        <tbody>{standings.map(row => <TotalRow key={row.id} row={row} display={display} name={name} byGame={byGame} />)}</tbody>
      </table>
    </div>
  </>;
}

export function Champion({ display, name }: { display: PageDisplay; name: Name }) {
  const winners = display.history.length ? display.finished?.winnerIds ?? [] : [];
  const starry = useStarrySurface(winners, 'champion');
  return <section class={`phase-panel finished-hero ${starry.className}`.trim()} aria-label="赛事结果">
    {starry.ornament}
    <p class="finished-kicker" lang="en">THE FINAL STANDINGS</p>
    {winners.length > 0 ? <>
      <h2 class="finished-label">{winners.length > 1 ? '并列冠军' : '赛事冠军'}</h2>
      <ul class="finished-winners">{winners.map(id => <li key={id}><strong><IdentityName id={id} name={name(id)} /></strong></li>)}</ul>
      <p class="finished-score">{measure(display.standings.find(row => row.id === winners[0])?.total)}<small>总积分</small></p>
    </> : <p>{display.history.length ? '未公布获胜者。' : '没有已归档的分局成绩。'}</p>}
    <div class="finished-outcome"><span>已归档 {display.history.length} 局</span><a href={hallUrl('', false, true)}>返回历史对局</a></div>
  </section>;
}

// The selected tab is local navigation. It must never submit a command or initiate a server read.
function History({ display, currentNames, name, visible, ...actions }: Pick<PhaseProps, 'display' | 'submit' | 'upload'> & {
  currentNames: ReadonlyMap<string, string>;
  name: Name;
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
  return <section class="phase-panel finished-history" aria-label="赛事履历">
    <h2>赛事履历</h2>
    <div class="finished-tabs" role="tablist" aria-label="选择赛事总计或分局">{tabs.map((number, index) =>
      <button key={number ?? 'all'} id={tabId(number)} role="tab" type="button" aria-selected={active === number}
        ref={node => { if (node) buttons.current.set(number, node); }} tabIndex={active === number ? 0 : -1}
        aria-controls={panelId(number)} onKeyDown={event => move(event, index)} onClick={() => select(number)}>
        {number === null ? '总计' : `第 ${number} 局`}
      </button>)}
    </div>
    {tabs.map(number => <div key={number ?? 'all'} id={panelId(number)} role="tabpanel" hidden={active !== number}
      aria-labelledby={tabId(number)} tabIndex={active === number ? 0 : -1}>
      {active === number && <>
        {game ? <FinishedRound game={game} currentNames={currentNames} /> : <Totals display={display} name={name} />}
        <ArchivedFacts display={display} rows={records} {...actions} />
      </>}
    </div>)}
  </section>;
}

type RecordProps = Pick<PhaseProps, 'display' | 'submit' | 'upload'> & { rows: PageRegistration[] };

function ArchivedFacts({ display, rows, submit, upload }: RecordProps) {
  if (!rows.length) return null;
  return <section class="finished-records" aria-label="已归档登记">
    <h3>已归档登记</h3><p>仅展示这个视角可查看的历史登记；没有记录的事实不作推断。</p>
    <RegistrationList display={display} registrations={rows} submit={submit} upload={upload} />
  </section>;
}

function FinishedPage({ display, registrations, submit, busy, upload }: PhaseProps) {
  const currentNames = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) currentNames.set(display.symbiosis.id, display.symbiosis.name);
  const name: Name = id => id === display.symbiosis?.id ? `上帝 · ${display.symbiosis.name}` : currentNames.get(id) || '姓名未记录';
  const overtime = registrations.find(row => row.command?.type === 'add_overtime' && row.confirmation);
  const visible = registrations.filter(row => !row.command);
  return <div class="phase-page finished-page">
    <Champion display={display} name={name} />
    {display.history.length > 0 ? <History display={display} currentNames={currentNames} name={name} visible={visible}
      submit={submit} upload={upload} /> : <ArchivedFacts display={display} rows={visible} submit={submit} upload={upload} />}
    {overtime && <section class="phase-panel finished-overtime" aria-label="追加一局">
      <h2>加赛</h2><p>另开一局继续比赛；不会改写已归档的成绩。</p>
      <SeatAction row={overtime} display={display} submit={submit} busy={busy} upload={upload} />
    </section>}
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Finished(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><FinishedPage {...props} /></IdentityEffects>;
}
