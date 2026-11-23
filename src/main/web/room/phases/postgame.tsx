import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { IdentityEffects, IdentityName } from '../components/identity-effect';
import type { PageDisplay, PageRegistration } from '../types';
import { CollectibleCard } from '../components/collectible-card';
import { Officials } from '../components/officials';
import { RoomScores, ResultWarning } from '../components/results';
import { RegistrationList } from '../registrations/list';
import { PreparationSummary } from '../components/preparation-summary';
import { KoiRoll } from '../components/koi-roll';
import { MatchSteps } from '../components/match-steps';
import { StageProgress } from '../components/stage-progress';
import '../styles/postgame.css';

type Jump = (row: PageRegistration) => void;

function LockedRolls({ rolls }: { rolls: NonNullable<PageDisplay['postgame']>['rolls'] }) {
  if (!rolls.length) return null;
  return <section class="phase-panel postgame-rolls" aria-label="公开骰点">
    <h2>公开骰点</h2><p>点数已由服务器锁定。刷新页面不会重掷。</p>
    <div aria-live="polite" aria-relevant="additions"><ol class="postgame-roll-list">{rolls.map(roll => <li key={roll.id}>
      <span>服务器已锁定</span><ol class="postgame-faces" aria-label="锁定的骰点">{roll.dice.map((die, i) =>
        <li key={i} aria-label={`第 ${i + 1} 颗：${die} 点`}>{die}</li>)}
      </ol>
    </li>)}</ol></div>
  </section>;
}

function RoundPlacements({ display, registrations, jump }: Pick<PhaseProps, 'display' | 'registrations'> & { jump: Jump }) {
  const ordered = [...display.participants].sort((a, b) => (a.placement ?? Infinity) - (b.placement ?? Infinity));
  return <section id="postgame-placements" class="phase-panel" aria-label="本局名次">
    <div class="postgame-heading"><h2>本局动物身份与名次</h2><span>翻面查看技能</span></div>
    <p class="phase-help">名次按当前登记展示，积分尚未结算。</p>
    <ol class="postgame-seats">{ordered.map(person => {
      const relevant = registrations.filter(row => row.subject.playerId === person.id && row.blocking
        && (row.status === 'required' || row.status === 'waiting'));
      return <li key={person.id} data-own={person.id === display.viewingAs.playerId || undefined}>
        <div><span class="postgame-place">{person.placement === null ? '名次待登记' : `第 ${person.placement} 名`}</span>
          <strong><IdentityName id={person.id} name={person.name} />{person.id === display.viewingAs.playerId && '（我）'}</strong></div>
        <CollectibleCard animalKey={person.animalKey} placement={person.placement} />
        {relevant.map(row => <button type="button" key={row.id} onClick={() => jump(row)}>{row.title}</button>)}
      </li>;
    })}</ol>
  </section>;
}

function PostgamePage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  const names = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (id: string) => names.get(id) ?? '未识别选手';
  const waiver = registrations.find(row => row.id === 'waive:postgame' && row.command && row.confirmation);
  const placed = display.participants.filter(person => person.placement != null).length;
  const total = display.participants.length;
  return <div class="phase-page postgame-page">
    <section class="phase-panel postgame-intro" aria-label="局后核对">
      <p class="room-phase-kicker">ROUND {String(display.gameNumber ?? '—').padStart(2, '0')} / 局后技能</p>
      <h2>局后核对</h2>
      <p>炉石对局已结束。核对本局的名次、技能、战斗和证据；没有记录不等于没有触发。</p>
      <MatchSteps current="postgame" />
      <StageProgress label="本局名次登记" count={placed} total={total} state={placed === total ? 'ready' : 'waiting'}
        help={placed === total ? '本局名次已齐，核对技能与证据后可进入结算。' : `还有 ${total - placed} 位选手的名次待登记。`} />
      <nav aria-label="局后导航"><a href="#postgame-work">登记清单</a><a href="#postgame-placements">本局名次</a>
        <a href={inRoomLayout ? '#room-scoreboard' : '#postgame-results'}>赛事积分</a></nav>
      <ResultWarning conflicts={display.resultConflicts} name={name} workHref="#postgame-work" />
    </section>
    <PreparationSummary label="局后进度" workHref="#postgame-work" advanceLabel="进入积分结算" blockedIntro="正常进入积分结算前，还需处理："
      registrations={registrations} control={control} busy={busy} submit={submit} jump={jump} name={name} waiver={waiver} />
    <RoundPlacements display={display} registrations={registrations} jump={jump} />
    <LockedRolls rolls={display.postgame?.rolls ?? []} />
    <KoiRoll rolls={display.postgame?.rolls ?? []} />
    <div id="postgame-work">
      <RegistrationList display={display} registrations={registrations} focusRow={focusRow} submit={submit} upload={upload} />
    </div>
    <Officials display={display} name={name} />
    <RoomScores display={display} name={name} id="postgame-results" showStandings={!inRoomLayout} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Postgame(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><PostgamePage {...props} /></IdentityEffects>;
}
