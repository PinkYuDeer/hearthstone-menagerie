import { useState } from 'preact/hooks';
import type { PhaseProps } from '../phase-props';
import { IdentityEffects } from '../components/identity-effect';
import type { PageDisplay, PageRegistration } from '../types';
import { DraftName, DraftPool, type AnimalNameMap } from '../components/draft-pool';
import { Officials } from '../components/officials';
import { StageProgress } from '../components/stage-progress';
import { RoomScores } from '../components/results';
import { RegistrationList } from '../registrations/list';
import '../styles/draft.css';

const statusLabels = { waiting: '等待选禁', locked: '已锁定', ready: '已就绪' };
type Names = (id: string) => string;

function StageLock({ row, busy, confirm }: { row?: PageRegistration; busy: boolean; confirm: () => void }) {
  const [checking, setChecking] = useState(false);
  if (checking && row?.confirmation) return <div class="draft-lock-check" role="group" aria-label="确认本次选禁">
    <p>{row.confirmation}</p>
    <button class="draft-primary" type="button" disabled={busy} onClick={() => {
      setChecking(false);
      confirm();
    }}>确认锁定</button>
    <button type="button" onClick={() => setChecking(false)}>继续调整</button>
  </div>;
  return <button class="draft-primary" type="button" disabled={busy || !row?.command} onClick={() => {
    if (!row?.command) return;
    if (row.confirmation) setChecking(true);
    else confirm();
  }}>锁定本次选禁</button>;
}

function TurnOrder({ display, labels, name }: { display: PageDisplay; labels: AnimalNameMap; name: Names }) {
  const draft = display.draft;
  if (!draft) return null;
  const stage = display.stage === 'ban';
  const participants = new Map(display.participants.map(person => [person.id, person]));
  return <div role="region" aria-label="本局选禁顺序" id="draft-order">
    <ol class="draft-order">{draft.order.map(turn => {
      const seat = participants.get(turn.playerId);
      const mine = display.viewingAs.playerId === turn.playerId;
      const deferred = stage && turn.banCount === 0;
      const state = deferred ? '等待众选' : turn.status === 'choosing' ? stage ? '选禁中' : '众选中' : statusLabels[turn.status];
      return <li key={turn.playerId} data-player-id={turn.playerId} data-status={turn.status}
        aria-current={draft.turnId === turn.playerId ? 'step' : undefined}>
        <span class="draft-number" aria-label={`优先序 ${turn.priority}`}>{turn.priority}</span>
        {seat?.number != null && <small>序号 {seat.number}</small>}
        <strong>{name(turn.playerId)}{mine && '（我）'}</strong>
        <span>{state}{seat?.connected === false && ' · 房间离线'}</span>
        {stage && !deferred && <small>本轮禁用名额：{turn.banCount}</small>}
        {seat?.animalKey && <p>已选：<DraftName value={seat.animalKey} labels={labels} /></p>}
        {!!seat?.bans.length && <p>已禁：{seat.bans.map((key, i) => <span key={key}>
          {i > 0 && '、'}<DraftName value={key} labels={labels} />
        </span>)}</p>}
      </li>;
    })}</ol>
  </div>;
}

function PhaseGate({ control, busy, waiver, submit, open, returnTo }: Pick<PhaseProps, 'control' | 'busy' | 'submit'> & {
  waiver?: PageRegistration;
  returnTo?: string;
  open: (row: PageRegistration) => void;
}) {
  const command = control.command;
  if (!command && !control.next && !control.blockers.length && !waiver) return null;
  return <section class="phase-panel" aria-label="阶段推进">
    <h2>阶段推进</h2>
    {!!control.blockers.length && <ul>{control.blockers.map(label => <li key={label}>{label}</li>)}</ul>}
    {returnTo && <p><a href="#draft-controls">{returnTo}</a></p>}
    {command && <button class="draft-primary" type="button" disabled={busy}
      onClick={() => { void submit(command).catch(() => undefined); }}>确认众选，进入赛前准备</button>}
    {waiver && <div class="draft-waiver"><strong>另行核对未就绪选手</strong><p>{waiver.confirmation}</p>
      <button type="button" onClick={() => open(waiver)}>查看未就绪名单</button></div>}
  </section>;
}

function DraftPage({ display, registrations, control, busy, submit, upload, inRoomLayout }: PhaseProps) {
  const [asPlayer, setPlayer] = useState('');
  const [focus, setFocus] = useState<{ id: string }>();
  const stage = display.stage === 'ban';
  const draft = display.draft;
  const work = registrations.filter(row => row.id.startsWith('draft:'));
  const editors = work.filter(row => row.id.startsWith(stage ? 'draft:stage:' : 'draft:pick:') && row.command && row.subject.playerId);
  const editing = editors.find(row => row.subject.playerId === asPlayer)
    ?? editors.find(row => row.status === 'required') ?? editors[0];
  const id = editing?.subject.playerId;
  const lock = id ? work.find(row => row.id === `draft:lock:${id}` && row.command) : undefined;
  const clear = id ? work.find(row => row.id === `draft:clear:${id}` && row.command) : undefined;
  const ready = work.find(row => row.id.startsWith('draft:ready:') && row.command);
  const waiver = registrations.find(row => row.id === 'waive:pick' && row.command && row.confirmation);
  const extras = registrations.filter(row => !row.id.startsWith('draft:'));
  const names = new Map(display.participants.map(person => [person.id, person.name]));
  if (display.symbiosis) names.set(display.symbiosis.id, display.symbiosis.name);
  const name = (playerId: string) => names.get(playerId) ?? '未识别选手';
  const labels: Record<string, string> = {};
  for (const row of editors) {
    Object.assign(labels, row.form.properties?.animalKey?.optionLabels, row.form.properties?.roles?.items?.optionLabels);
  }
  const seat = id ? display.participants.find(person => person.id === id) : undefined;
  const order = draft?.order ?? [];
  const progress = order.filter(person => stage ? person.banCount > 0 : person.status !== 'locked');
  const activeTurn = stage ? order.find(turn => turn.playerId === draft?.turnId) : undefined;
  const confirmed = progress.filter(person => person.status === (stage ? 'locked' : 'ready')).length;
  function send(row: PageRegistration, answers: NonNullable<PageRegistration['values']> = {}) {
    if (busy || !row.command) return;
    // A gesture carries the exact owner's basis/revision anchors, never a local guess at the next room state.
    void submit({ type: row.command.type, payload: { ...answers, ...row.command.payload } }).catch(() => undefined);
  }
  const title = stage ? '顺序选禁' : '众选';
  return <div class="phase-page draft-page">
    <section class="phase-panel draft-overview" aria-label={title}>
      <p class="room-phase-kicker">THE DRAFT / ROUND {String(display.gameNumber ?? '—').padStart(2, '0')}</p>
      <h2>{stage ? '先选一个，再留下变数。' : '其余五人，一起选择。'}</h2>
      <p>{stage ? '按本局顺序各选一个动物并禁用指定数量。锁定后轮到下一位。'
        : '前三位的身份已锁定。其余五人同时选择，优先序靠前者可抢选。'}</p>
      <StageProgress label={stage ? '顺序选禁进度' : '众选准备进度'} count={confirmed} total={progress.length}
        state={confirmed === progress.length && confirmed > 0 ? 'ready' : 'waiting'}
        help={activeTurn ? `${name(activeTurn.playerId)} · 选 1 个动物，禁用 ${activeTurn.banCount} 个。` : undefined}>
        {editing && <a href="#draft-controls">{stage ? '本轮选禁操作' : '本轮众选操作'}</a>}
      </StageProgress>
      <TurnOrder display={display} labels={labels} name={name} />
      {editing && <div role="region" id="draft-controls" class="draft-active" aria-label="当前选禁操作">
        {editors.length > 1 ? <label>操作选手<select value={id} aria-label="操作选手" disabled={busy}
          onChange={event => setPlayer(event.currentTarget.value)}>
          {editors.map(row => <option key={row.id} value={row.subject.playerId}>{name(row.subject.playerId!)}</option>)}
        </select></label> : <p>操作选手：<strong>{id && name(id)}</strong></p>}
        <p>{seat?.animalKey ? <>已选 <DraftName value={seat.animalKey} labels={labels} /></> : '尚未选择动物'}
          {stage && ` · 已禁 ${seat?.bans.length ?? 0} / ${editing.form.properties?.roles?.maxItems ?? '—'}`}</p>
        {stage && <StageLock key={JSON.stringify([display.roomId, lock?.command, lock?.confirmation])} row={lock} busy={busy}
          confirm={() => lock && send(lock)} />}
        {!stage && clear && <button type="button" disabled={busy} onClick={() => send(clear)}>撤回当前选择</button>}
        {!stage && ready && <button class="draft-primary" type="button" disabled={busy} onClick={() => send(ready)}>
          {ready.command?.payload.ready === false ? '取消就绪' : '准备就绪'}
        </button>}
      </div>}
      <DraftPool display={display} labels={labels} row={editing} clear={clear} send={send} busy={busy} />
    </section>
    <PhaseGate control={control} busy={busy} submit={submit} waiver={waiver} open={row => setFocus({ id: row.id })}
      returnTo={editing && stage ? '返回本轮选禁操作' : undefined} />
    {!!extras.length && <div id="draft-work">
      <RegistrationList registrations={extras} display={display} submit={submit} upload={upload} focusRow={focus} />
    </div>}
    <Officials display={display} name={name} />
    <RoomScores display={display} name={name} id="draft-scores" showStandings={!inRoomLayout} />
  </div>;
}

/** Name effects come from this page's participants, so every phase carries its own provider. */
export function Draft(props: PhaseProps) {
  return <IdentityEffects display={props.display} profiles={!props.isolated}><DraftPage {...props} /></IdentityEffects>;
}
