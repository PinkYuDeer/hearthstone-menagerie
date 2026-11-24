import { useRef, useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { AnimalCard } from '../components/animal-card';
import { CollectibleCard } from '../components/collectible-card';
import { Observations, ObservedChoices, SeatObservation } from '../components/playing-observations';
import { StageProgress } from '../components/stage-progress';
import { PlayingSkills } from '../components/playing-skills';
import { Officials } from '../components/officials';
import { BattleRecord } from '../components/battle-record';
import { SeatLoadout } from '../components/seat-loadout';
import { SelectionPreview } from '../components/selection-preview';
import { useHeroLanding, useRowSlide } from '../state/roster-motion';
import { RoomScores, ResultWarning } from '../components/results';
import { RegistrationList } from '../registrations/list';
import { IdentityEffects, IdentityName, useStarrySurface } from '../components/identity-effect';
import '../styles/playing.css';

type Seat = PageDisplay['participants'][number];
type Jump = (row: PageRegistration) => void;
const nextName = { postgame: '局后核对', settlement: '积分结算' };
const shortcuts = new Set(['record_elimination', 'undo_elimination', 'move_elimination', 'set_elimination_round']);

function NextPhase({ control, busy, submit }: Pick<PhaseProps, 'control' | 'busy' | 'submit'>) {
  if (!control || !control.next && !control.command && !control.blockers.length) return null;
  const command = control.command;
  const next = control.next === 'postgame' || control.next === 'settlement' ? nextName[control.next] : '下一阶段';
  return <section class="playing-transition" aria-label="阶段推进">
    {control.blockers.length > 0 && <details>
      <summary>完赛待办 · {control.blockers.length} 项</summary>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <a href="#playing-work">前往登记清单</a>
    </details>}
    {command && <button class="playing-finish" type="button" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>确认完赛，进入{next}</button>}
  </section>;
}

function SeatCard({ person, display, entries, jump, name }: {
  person: Seat;
  display: PageDisplay;
  entries: PageRegistration[];
  jump: Jump;
  name: (id: string) => string;
}) {
  const live = display.playing?.seats.find(item => item.playerId === person.id);
  const own = display.viewingAs.playerId === person.id;
  const registered = person.placement !== null;
  const operations = entries.filter(row => row.subject.playerId === person.id && row.command && shortcuts.has(row.command.type));
  const starry = useStarrySurface([person.id], 'seat');
  const sighted = !registered && live?.eliminated === true;
  const state = person.placement === 1 ? 'winner' : registered || sighted ? 'out' : 'alive';
  const round = state === 'out' && live?.eliminationRound ? ` · 第 ${live.eliminationRound} 回合淘汰` : '';
  const placement = registered ? `第 ${person.placement} 名 · ${person.placement === 1 ? '胜者' : '已出局'}`
    : sighted ? '伴侣显示已出局 · 待登记名次' : '尚未登记名次';
  return <li class={`playing-seat ${starry.className}`.trim()} data-own={own || undefined} data-state={state}
    data-participant-id={person.id}>
    {starry.ornament}
    <div class="playing-seat-heading">
      <span class="playing-number">{person.number === null ? '—' : String(person.number).padStart(2, '0')}</span>
      <div><h3><IdentityName id={person.id} name={person.name} />{own && <small>我</small>}</h3>
        <p class="playing-help">{person.seat !== null && `${person.seat} 号位 · `}{person.connected ? '房间在线' : '房间离线'}</p>
      </div>
    </div>
    <CollectibleCard animalKey={person.animalKey} placement={person.placement} />
    <span class="playing-placement" data-placed={registered || undefined}>{placement}{round}</span>
    <SeatLoadout seat={live} />
    <SelectionPreview choices={display.playing?.choices.filter(item => item.playerId === person.id) ?? []} />
    {live?.effectiveAnimalKey && live.effectiveAnimalKey !== person.animalKey && <details class="playing-disclosure">
      <summary>实际生效能力</summary><AnimalCard animalKey={live.effectiveAnimalKey} />
    </details>}
    <SeatObservation seat={live} name={name} />
    <BattleRecord live={display.playing} playerId={person.id} name={name} />
    <ObservedChoices choices={display.playing?.choices.filter(item => item.playerId === person.id) ?? []} />
    <p class="playing-seat-total">累计 <strong>{person.total}</strong> 分</p>
    {operations.length > 0 && <div class="playing-shortcuts" aria-label={`${person.name}的名次登记`}>
      {operations.map(row => <button type="button" key={row.id} onClick={() => jump(row)}>{row.title}</button>)}
    </div>}
  </li>;
}

function PlayingPage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const [byPlace, setByPlace] = useState(false);
  const lineup = useRef<HTMLUListElement>(null);
  const byNumber = (a: Seat, b: Seat) => (a.number ?? Infinity) - (b.number ?? Infinity);
  const people = [...display.participants].sort(byNumber);
  const places = new Map(display.playing?.seats.map(seat => [seat.playerId, seat.place]) ?? []);
  const ranked = [...places.values()].some(place => place !== null);
  // The old roster followed the leaderboard; registered placements come first, then the live place.
  const place = (person: Seat) => person.placement ?? places.get(person.id) ?? Infinity;
  const shown = byPlace && ranked ? [...people].sort((a, b) => place(a) - place(b) || byNumber(a, b)) : people;
  const selected = new Set(display.playing?.seats.filter(seat => seat.heroCard || seat.hero).map(seat => seat.playerId));
  useHeroLanding(lineup, display.gameNumber, people.length > 0 && people.every(person => selected.has(person.id)));
  useRowSlide(lineup, shown.map(person => person.id).join(','));
  const names = new Map(people.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (id: string) => names.get(id) ?? '未识别选手';
  const placed = people.filter(person => person.placement !== null).length;
  const remaining = people.length - placed;
  const awaitingWinner = remaining === 1 && placed > 0 && people.every(person => person.placement !== 1);
  let progress = awaitingWinner ? '等待登记胜者' : '等待出局登记';
  if (remaining === 0) progress = control?.blockers.length ? '等待裁判核对' : '等待裁判确认完赛';
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  return <div class="playing-page phase-page">
    <section class="playing-panel playing-overview" aria-label="本局进度">
      <div class="playing-progress-head">
        <div><p class="playing-kicker">ROUND {String(display.gameNumber ?? '—').padStart(2, '0')}</p><h2>对局中</h2></div>
        <StageProgress label={progress} count={placed} total={people.length} state={remaining ? 'waiting' : 'pending'} />
      </div>
      <Observations live={display.playing} name={name} />
      <div class="playing-overview-actions"><nav aria-label="对局中导航"><a href="#playing-lineup">本局动物身份</a><a href="#playing-work">技能与登记</a>
        {(!inRoomLayout || display.scores.length > 0 || display.history.length > 0) && <a href="#playing-scores">赛事积分</a>}
      </nav>
      <NextPhase control={control} busy={busy} submit={submit} /></div>
      <ResultWarning conflicts={display.resultConflicts} workHref="#playing-work" name={name} />
    </section>
    <section class="playing-panel" aria-label="本局选手" id="playing-lineup">
      <div class="playing-heading"><h2>本局动物身份</h2><span class="playing-tag">翻面查看技能</span>
      {ranked &&
        <div class="playing-order" role="group" aria-label="选手排列方式">
          <button type="button" aria-pressed={!byPlace} onClick={() => setByPlace(false)}>抽签序号</button>
          <button type="button" aria-pressed={byPlace} onClick={() => setByPlace(true)}>场上排名</button>
        </div>}
      </div>
      {ranked && byPlace && <p class="playing-help">场上排名来自伴侣，最终名次以登记为准。</p>}
      <ul class="playing-lineup-grid" ref={lineup}>{shown.map(person => <SeatCard key={person.id} person={person} display={display}
        entries={registrations} jump={jump} name={name} />)}</ul>
    </section>
    <section class="playing-panel" id="playing-work">
      <PlayingSkills display={display} rows={registrations} jump={jump} />
      <RegistrationList display={display} registrations={registrations} submit={submit} upload={upload} focusRow={focusRow} />
    </section>
    <Officials display={display} name={name} />
    <RoomScores display={display} name={name} id="playing-scores" showStandings={!inRoomLayout} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Playing(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><PlayingPage {...props} /></IdentityEffects>;
}
