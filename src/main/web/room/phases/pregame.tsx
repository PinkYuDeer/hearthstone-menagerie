import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { IdentityEffects, IdentityName } from '../components/identity-effect';
import { useBattleTagCopy } from '../components/battletag-copy';
import type { PageDisplay, PageRegistration } from '../types';
import { CollectibleCard } from '../components/collectible-card';
import { Officials } from '../components/officials';
import { PreparationSummary } from '../components/preparation-summary';
import { MatchSteps } from '../components/match-steps';
import { PlayingSkills } from '../components/playing-skills';
import { RoomScores } from '../components/results';
import { RegistrationList } from '../registrations/list';
import { statuses } from '../registrations/types';
import '../styles/pregame.css';

type Jump = (row: PageRegistration) => void;

function IdentitySeat({ person, own, related, jump }: {
  person: PageDisplay['participants'][number];
  own: boolean;
  related: PageRegistration[];
  jump: Jump;
}) {
  const copy = useBattleTagCopy(person.name);
  return <li data-own={own || undefined} {...copy.card}>
    {copy.hint}
    <h3><IdentityName id={person.id} name={person.name} />{own && <small>我</small>}</h3>
    <span class="pregame-seat">{person.number !== null && `序号 ${person.number} · `}
      {person.seat !== null && `${person.seat} 号位 · `}{person.connected ? '房间在线' : '房间离线'}</span>
    {copy.status}
    <CollectibleCard animalKey={person.animalKey} />
    {related.length > 0 && <details class="pregame-related">
      <summary>{own ? '我的登记' : '相关登记'} · {related.length} 项</summary>
      <ul>{related.map(row => <li key={row.id}>
        <button type="button" onClick={() => jump(row)}>{row.title}</button><small>{statuses[row.status]}</small>
      </li>)}</ul>
    </details>}
  </li>;
}

function Identities({ display, registrations, jump }: Pick<PhaseProps, 'display' | 'registrations'> & { jump: Jump }) {
  const people = [...display.participants].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
  return <section class="phase-panel" id="pregame-identities" aria-label="本局身份">
    <div class="playing-heading"><h2>本局动物身份</h2><span class="playing-tag">翻面查看技能</span></div>
    <p class="phase-help">按抽签序号排列。展开动物卡可查阅公开技能，点击登记事项可打开对应表单。</p>
    <ol class="pregame-identities">{people.map(person => <IdentitySeat key={person.id} person={person} jump={jump}
      own={person.id === display.viewingAs.playerId} related={registrations.filter(row => row.subject.playerId === person.id
        && (row.kind === 'declaration' || row.kind === 'execution' || row.blocking))} />)}</ol>
  </section>;
}

function GodChoice({ row, jump }: { row?: PageRegistration; jump: Jump }) {
  if (!row) return null;
  return <section class="phase-panel pregame-choice" aria-label="上帝能力选择">
    <h3>{row.title}</h3>
    <p>{statuses[row.status]}{row.blocking && ` · ${row.blocking}`}</p>
    <button type="button" aria-label="查看上帝能力选择" onClick={() => jump(row)}>
      {row.command ? '查看上帝能力选择' : '查看已确认的能力'}
    </button>
  </section>;
}

function Notifications({ rows, jump }: { rows: PageRegistration[]; jump: Jump }) {
  if (!rows.length) return null;
  return <section class="phase-panel pregame-notices" aria-label="赛前通知与回执">
    <h3>赛前通知与回执</h3>
    <ul>{rows.map(row => <li key={row.id}>
      <button type="button" onClick={() => jump(row)}>{row.title}</button><span>{statuses[row.status]}</span>
    </li>)}</ul>
  </section>;
}

function PregamePage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  const names = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (id: string) => names.get(id) ?? '未识别选手';
  const waiver = registrations.find(row => row.id === 'waive:pregame' && row.command && row.confirmation);
  const godChoice = registrations.find(row => row.id === 'setup:god-role');
  const notices = registrations.filter(row => row.kind === 'execution');
  return <div class="phase-page pregame-page">
    <section class="phase-panel pregame-intro" aria-label="赛前准备">
      <p class="room-phase-kicker">ROUND {String(display.gameNumber ?? '—').padStart(2, '0')} / 赛前准备</p>
      <h2>先准备，再开局。</h2>
      <p>选手先发起赛前技能，裁判确认目标与执行安排，再开始炉石游戏。</p>
      <MatchSteps current="pregame" />
      <nav aria-label="赛前导航"><a href="#pregame-identities">本局身份</a><a href="#pregame-work">登记清单</a>
        <a href="#pregame-officials">裁判席</a></nav>
    </section>
    <PreparationSummary label="赛前进度" workHref="#pregame-work" advanceLabel="确认赛前准备，开始游戏" blockedIntro="正常开局前，还需处理："
      registrations={registrations} control={control} busy={busy} submit={submit} jump={jump} name={name} waiver={waiver} />
    <GodChoice row={godChoice} jump={jump} />
    <Notifications rows={notices} jump={jump} />
    <Identities display={display} registrations={registrations} jump={jump} />
    <section id="pregame-work" class="phase-panel">
      <PlayingSkills display={display} rows={registrations.filter(row => row.id !== godChoice?.id)} jump={jump} />
      <RegistrationList display={display} registrations={registrations} focusRow={focusRow} submit={submit} upload={upload} />
    </section>
    <div id="pregame-officials"><Officials display={display} name={name} /></div>
    <RoomScores display={display} name={name} id="pregame-scores" showStandings={!inRoomLayout} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Pregame(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><PregamePage {...props} /></IdentityEffects>;
}
