import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { IdentityEffects } from '../components/identity-effect';
import type { PageDisplay, PageRegistration, PhaseControl } from '../types';
import { Officials } from '../components/officials';
import { IdentityCard } from '../components/finished-round';
import { ResultWarning, ScoreSheet, StandingRow } from '../components/results';
import { MatchSteps } from '../components/match-steps';
import { StageProgress } from '../components/stage-progress';
import { RegistrationList } from '../registrations/list';
import { statuses } from '../registrations/types';
import '../styles/finished.css';
import '../styles/settlement.css';

type NameFor = (id: string) => string;
type Jump = (row: PageRegistration) => void;
const alternatives = new Set(['back_to_results', 'add_overtime', 'finish_match']);

function Standings({ rows, name, label }: { rows: PageDisplay['standings']; name: NameFor; label: string }) {
  return <ol class="phase-totals" aria-label={label}>{rows.map(row => <StandingRow key={row.id} person={row} name={name} />)}</ol>;
}

function Archive({ control, busy, submit }: { control: PhaseControl; busy: boolean; submit: PhaseProps['submit'] }) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length) return null;
  const outcome = control.next === 'finished' ? '结束赛事' : control.next === 'ban' ? '进入下一局' : '继续';
  return <section class="settle-archive" aria-label="确认归档">
    <h2>确认归档</h2>
    {control.blockers.length > 0 && <>
      <p>暂不能归档，请先核对：</p>
      <ul>{control.blockers.map(message => <li key={message}>{message}</li>)}</ul>
      <a href="#settle-work">查看登记清单</a>
    </>}
    {command && <>
      <p>确认后，本局成绩与明细将保存为历史记录。</p>
      <button type="button" class="settle-primary" disabled={busy}
        onClick={() => { void submit(command).catch(() => undefined); }}>确认归档，{outcome}</button>
    </>}
  </section>;
}

function ReviewQueue({ registrations, name, jump }: Pick<PhaseProps, 'registrations'> & { name: NameFor; jump: Jump }) {
  const attention = registrations.filter(row => row.status === 'required' || row.status === 'waiting');
  const choices = registrations.filter(row => row.command && row.confirmation && alternatives.has(row.command.type));
  if (!attention.length && !choices.length) return null;
  return <section class="phase-panel settle-queue" aria-label="结算核对与其他选择">
    <h2>核对与其他选择</h2>
    {attention.length > 0 && <div>
      <h3>此视角的待办</h3>
      <ul>{attention.map(row => <li key={row.id}>
        <button type="button" onClick={() => jump(row)}>{row.title}{row.subject.playerId && ` · ${name(row.subject.playerId)}`}</button>
        <span>{statuses[row.status]}{row.blocking && ` · ${row.blocking}`}</span>
      </li>)}</ul>
    </div>}
    {choices.length > 0 && <div class="settle-alternatives">
      <h3>不按计划归档？</h3>
      <p>这些操作与上方普通归档不同。先查看操作说明，再在对应表单中明确确认。</p>
      <ul>{choices.map(row => <li key={row.id}>
        <button type="button" onClick={() => jump(row)}>查看：{row.title}</button><span>{row.confirmation}</span>
      </li>)}</ul>
    </div>}
  </section>;
}

function ArchiveHistory({ display, name }: { display: PageDisplay; name: NameFor }) {
  return <section class="phase-panel" aria-label="已归档成绩" id="settle-history">
    <h2>已归档成绩</h2>
    {display.history.length ? <>
      <p class="phase-help">只含此前已确认的对局，不含本局预览。</p>
      <Standings rows={display.standings} name={name} label="已归档累计积分" />
      {display.history.map(game => <details key={game.gameNumber} class="phase-disclosure">
        <summary>第 {game.gameNumber} 局 · 已确认成绩</summary>
        <ScoreSheet rows={game.scores} name={name} label={`第 ${game.gameNumber} 局冻结积分明细`} />
      </details>)}
    </> : <p class="phase-help">尚无已归档的对局。</p>}
  </section>;
}

function SettlementPage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [focusRow, setFocus] = useState<{ id: string }>();
  const people = new Map(display.participants.map(person => [person.id, person]));
  const god = display.symbiosis;
  const name = (id: string) => god && id === god.id ? `上帝 · ${god.name}` : people.get(id)?.name ?? '未识别选手';
  const jump = (row: PageRegistration) => setFocus({ id: row.id });
  const edits = new Map(registrations.filter(row => row.command?.type === 'adjust' && row.subject.playerId)
    .map(row => [row.subject.playerId, row]));
  // Order the already published placements. Never derive a rank or add a score on the client.
  const scores = [...display.scores].sort((left, right) => Number(left.participantId === god?.id) - Number(right.participantId === god?.id)
    || (left.placement ?? Infinity) - (right.placement ?? Infinity));
  const preview = display.settlement?.previewStandings;
  const officials = display.settlement?.referees ?? [];
  const rolls = display.settlement?.rolls ?? [];
  const placed = display.participants.filter(person => person.placement != null).length;
  return <div class="phase-page settlement-page">
    <section class="phase-panel settle-intro" aria-label="积分结算" data-ready={!!control.command || undefined}>
      <p class="room-phase-kicker">ROUND {String(display.gameNumber ?? '—').padStart(2, '0')} / SETTLEMENT</p>
      <h2>把每一分，算清楚。</h2>
      <p class="phase-help">本局分数尚未归档，登记或裁判修正后会同步更新。</p>
      <MatchSteps current="settlement" />
      <StageProgress label={control.blockers.length ? '等待裁判核对' : '等待裁判确认结算'} count={placed}
        total={display.participants.length} state={control.blockers.length ? 'waiting' : 'pending'} />
      <nav aria-label="结算导航"><a href="#settle-scores">本局成绩</a>
        <a href={inRoomLayout ? '#room-scoreboard' : '#settle-preview'}>累计积分</a>
        <a href="#settle-work">登记清单</a><a href="#settle-history">历史成绩</a></nav>
      <ResultWarning conflicts={display.resultConflicts} workHref="#settle-work" name={name} />
    <section id="settle-scores" aria-label="本局成绩">
      <h2>本局成绩</h2><p class="phase-help">展开姓名可查看公开的计分明细。破折号表示尚无确认值，不等于零分。</p>
      {god?.boundPlayerId && <p class="phase-help">上帝同步{name(god.boundPlayerId)}的本局结算积分，不另计一次。</p>}
      {scores.length > 0 ? <ScoreSheet rows={scores} name={name} label="本局积分明细"
        animalKeyFor={row => god && row.participantId === god.id ? god.animalKey : people.get(row.participantId)?.animalKey ?? null}
        extraCell={edits.size ? row => {
          const entry = edits.get(row.participantId);
          if (!entry) return null;
          return <button type="button" onClick={() => jump(entry)} aria-label={`修正${name(row.participantId)}的积分`}>修正积分</button>;
        } : undefined} /> : <p>尚无可公开的本局积分明细。</p>}
      {rolls.length > 0 && <details class="phase-disclosure"><summary>公开骰点 · 服务器已锁定</summary>
        <ul>{rolls.map(roll => <li key={roll.id}>{roll.dice.join('、')} 点</li>)}</ul>
      </details>}
      {officials.length > 0 && <p class="settle-referees"><strong>本局参与裁判：</strong>
        {officials.map(ref => `${ref.name}（${ref.role === 'god' ? '上帝' : '辅助裁判'}）`).join('、')}</p>}
    </section>
      <Archive control={control} busy={busy} submit={submit} />
    </section>
    {(display.settlement?.identities.length ?? 0) > 0 && <section class="phase-panel finished-identities" aria-label="本局身份公开">
      <h2>本局身份公开</h2>
      <p class="phase-help">结算时公开每位选手的动物、确认的形态与复制的能力，以及上帝的共生对象。</p>
      <ul>{display.settlement?.identities.map(person => <IdentityCard key={person.id} person={person} name={name} />)}</ul>
    </section>}
    {!inRoomLayout && <section class="phase-panel settle-preview" id="settle-preview" aria-label="累计积分预览">
      <h2>累计积分预览</h2><p class="phase-help">含本局尚未归档的成绩，排名以服务器给出的预览为准。</p>
      {preview ? <Standings rows={preview} name={name} label="含本局的累计积分" /> : <p>累计排名待确认，暂不展示预估数值。</p>}
    </section>}
    <ReviewQueue registrations={registrations} name={name} jump={jump} />
    <div id="settle-work">
      <RegistrationList registrations={registrations} display={display} focusRow={focusRow} submit={submit} upload={upload} />
    </div>
    <Officials display={display} name={name} />
    <ArchiveHistory display={display} name={name} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Settlement(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><SettlementPage {...props} /></IdentityEffects>;
}
