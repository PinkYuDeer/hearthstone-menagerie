import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';
import { AnimalCard } from '../components/animal-card';
import { Observations, ObservedChoices, SeatObservation } from '../components/playing-observations';
import { PlayingScores, ResultWarning } from '../components/playing-results';
import { RegistrationList } from '../registrations/list';
import '../styles/playing.css';

type Seat = PageDisplay['participants'][number];
type Jump = (row: PageRegistration) => void;
const roleNames = { judge: '裁判视角', player: '选手视角', observer: '观战视角' };
const nextName = { postgame: '局后核对', settlement: '积分结算' };
const shortcuts = new Set(['record_elimination', 'undo_elimination', 'move_elimination', 'set_elimination_round']);

function NextPhase({ control, busy, submit }: Pick<PhaseProps, 'control' | 'busy' | 'submit'>) {
  if (!control || !control.next && !control.command && !control.blockers.length) return null;
  const command = control.command;
  const next = control.next === 'postgame' || control.next === 'settlement' ? nextName[control.next] : '下一阶段';
  return <section class="playing-transition" aria-label="阶段推进">
    <h3>阶段推进</h3>
    {control.blockers.length > 0 && <>
      <p>确认完赛前，还需处理：</p>
      <ul>{control.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <a href="#playing-work">前往登记清单</a>
    </>}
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
  return <li class="playing-seat" data-own={own || undefined}>
    <div class="playing-seat-heading">
      <span class="playing-number">{person.number === null ? '—' : String(person.number).padStart(2, '0')}</span>
      <div><h3>{person.name}{own && <small>我</small>}</h3>
        <p class="playing-help">{person.seat !== null && `${person.seat} 号位 · `}{person.connected ? '房间在线' : '房间离线'}</p>
      </div>
    </div>
    <span class="playing-placement" data-placed={registered || undefined}>
      {registered ? `第 ${person.placement} 名 · ${person.placement === 1 ? '胜者' : '已出局'}` : '尚未登记名次'}
    </span>
    <AnimalCard animalKey={person.animalKey} />
    {live?.effectiveAnimalKey && live.effectiveAnimalKey !== person.animalKey && <details class="playing-disclosure">
      <summary>实际生效能力</summary><AnimalCard animalKey={live.effectiveAnimalKey} />
    </details>}
    <SeatObservation seat={live} name={name} />
    <ObservedChoices choices={display.playing?.choices.filter(item => item.playerId === person.id) ?? []} />
    <p class="playing-seat-total">累计 <strong>{person.total}</strong> 分</p>
    {operations.length > 0 && <div class="playing-shortcuts" aria-label={`${person.name}的名次登记`}>
      {operations.map(row => <button type="button" key={row.id} onClick={() => jump(row)}>{row.title}</button>)}
    </div>}
  </li>;
}

function Officials({ display, name }: { display: PageDisplay; name: (id: string) => string }) {
  const god = display.symbiosis;
  const others = display.referees.filter(person => person.name !== god?.name);
  if (!god && !others.length) return null;
  return <section class="playing-panel" aria-label="上帝与裁判席">
    <h2>上帝与裁判席</h2>
    {god && <div class="playing-official">
      <h3>{god.name} <small>上帝 · 共生</small></h3>
      {display.playing?.symbiosisStatus && <p>{display.playing.symbiosisStatus}</p>}
      {god.animalKey && <AnimalCard animalKey={god.animalKey} />}
      {god.boundPlayerId && <p>共生对象：{name(god.boundPlayerId)}</p>}
      {!god.boundPlayerId && display.viewingAs.role !== 'judge' && <p class="playing-help">共生对象与技能详情在结算前不公开。</p>}
    </div>}
    {others.length > 0 && <div class="playing-official"><h3>辅助裁判</h3>
      <ul>{others.map(person => <li key={person.id}>{person.name}</li>)}</ul></div>}
  </section>;
}

export function Playing({ display, registrations, control, busy, submit, upload }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const people = [...display.participants].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
  const names = new Map(people.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (id: string) => names.get(id) ?? '未识别选手';
  const placed = people.filter(person => person.placement !== null).length;
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  return <div class="playing-page">
    <section class="playing-panel playing-overview" aria-label="本局进度">
      <div class="playing-overview-grid">
        <div>
          <p class="playing-kicker">
            {display.gameNumber === null ? '本局' : `第 ${display.gameNumber} 局`} / {roleNames[display.viewingAs.role]}
          </p>
          <h2>比赛进行中</h2>
          <p>在炉石中完成对局，在这里登记名次、发动技能并核对战报。登记实时同步，由裁判确认完赛。</p>
          <nav aria-label="对局中导航">
            <a href="#playing-lineup">选手名单</a><a href="#playing-work">当前登记</a><a href="#playing-scores">赛事积分</a>
          </nav>
        </div>
        <div class="playing-progress">
          <span>本局名次已登记</span>
          <p><strong>{placed}</strong> / {people.length}</p>
          {people.length > 0 && <progress value={placed} max={people.length} aria-label="本局名次登记进度" />}
        </div>
      </div>
      <ResultWarning conflicts={display.resultConflicts} name={name} />
      <NextPhase control={control} busy={busy} submit={submit} />
    </section>
    <Observations live={display.playing} name={name} />
    <section class="playing-panel" aria-label="本局选手" id="playing-lineup">
      <h2>本局选手</h2><p class="playing-help">按抽签序号排列。场上排名来自采集，不代替已登记的本局名次。</p>
      <ul class="playing-lineup-grid">{people.map(person => <SeatCard key={person.id} person={person} display={display}
        entries={registrations} jump={jump} name={name} />)}</ul>
    </section>
    <div id="playing-work">
      <RegistrationList display={display} registrations={registrations} submit={submit} upload={upload} focusRow={focusRow} />
    </div>
    <Officials display={display} name={name} />
    <PlayingScores display={display} name={name} />
  </div>;
}
