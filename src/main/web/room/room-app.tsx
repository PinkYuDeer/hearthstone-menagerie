import { Finished } from './phases/finished';
import { Draw } from './phases/draw';
import { ArenaHall } from './hall/arena-hall';
import { hallUrl } from './hall/routes';
import { Lobby, RoomSeats } from './phases/lobby';
import { Draft } from './phases/draft';
import { RoomHeader } from './components/room-header';
import { Leaderboard } from './components/leaderboard';
import { PlayerCards } from './components/player-cards';
import { Pregame } from './phases/pregame';
import { Settlement } from './phases/settlement';
import { Postgame } from './phases/postgame';
import type { ComponentType } from 'preact';
import type { PageDisplay } from './types';
import { RoomCatalog } from './components/animal-card';
import { RoomActions } from './components/room-actions';
import { Playing } from './phases/playing';
import { useWorkReminder, WorkReminder } from './components/work-reminder';
import { IdentityEffects, StarryTooltip } from './components/identity-effect';
import { RoomToasts, useRoomToasts } from './components/room-toasts';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ProgressSlot, type OrbitRing, type ProgressHost } from './components/stage-progress';
import type { PhaseProps } from './phase-props';
import type { createRoomClient } from './state/room';
import './styles/reveal.css';

type Client = Omit<ReturnType<typeof createRoomClient>, 'open' | 'close' | 'dissolved'>
  & Partial<Pick<ReturnType<typeof createRoomClient>, 'dissolved'>>;
const phases: Record<PageDisplay['stage'], ComponentType<PhaseProps>> = {
  lobby: Lobby, draw: Draw, ban: Draft, pick: Draft, pregame: Pregame,
  playing: Playing, postgame: Postgame, settlement: Settlement, finished: Finished,
};
const connections = {
  idle: '尚未连接', connecting: '正在连接', live: '实时同步', reconnecting: '正在重新连接', offline: '连接已断开',
};

interface RoomProps { client: Client; reference: string; isolated?: boolean }

export function RoomApp({ client, reference, isolated = false }: RoomProps) {
  const display = client.display.value;
  const control = client.control.value;
  const error = client.error.value;
  const dissolved = client.dissolved?.value === true;
  // A dissolved room has nothing left to show: the judge and every player go back to the hall.
  useEffect(() => {
    if (dissolved) location.replace(hallUrl());
  }, [dissolved]);
  const reminder = useWorkReminder(display, client.registrations.value);
  const toasts = useRoomToasts(display, client.registrations.value);
  const shell = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<HTMLDivElement | null>(null);
  // Each sub-progress the phase shows registers its ring here; the header draws them around the current stage.
  const [rings, setRings] = useState<ReadonlyMap<object, OrbitRing>>(new Map());
  const host = useMemo<ProgressHost>(() => ({ slot: progress, ring: (key, ring) => setRings(current => {
    const next = new Map(current);
    if (ring) next.set(key, ring);
    else next.delete(key);
    return next;
  }) }), [progress]);
  if (!reference) return <ArenaHall />;
  if (!display || !control) return <section aria-live="polite" data-screen={error ? undefined : 'loading'}>
    <h1>赛事房间</h1>
    <p>{error || '正在读取房间…'}</p>
    {error && <><a href={hallUrl(reference, true)}>选择参赛身份</a> · <a href={location.href}>重新连接</a> · <a href={hallUrl()}>返回大厅</a></>}
  </section>;
  const viewer = display.viewingAs;
  const scope = `${display.roomId}:${viewer.role}:${viewer.playerId ?? ''}:${display.gameNumber}`;
  const rows = client.registrations.value;
  const seatWork = display.stage === 'lobby' ? [] : rows.filter(row => row.id.startsWith('roster:'));
  const entries = seatWork.length ? rows.filter(row => !row.id.startsWith('roster:')) : rows;
  const props: PhaseProps = { display, control, registrations: entries, busy: client.busy.value, isolated,
    submit: client.submit, upload: client.upload };
  const Phase = phases[display.stage];
  const finished = display.stage === 'finished';
  // Seating and the draw come before any game is scored: their right column introduces the players (选手名片), not the 积分榜.
  const drawing = display.stage === 'lobby' || display.stage === 'draw';
  const starry = [...display.participants, display.symbiosis].some(person => person?.identityEffect === 'starry');
  // The starry identity uses the old room's violet palette and eight-second Kepler period.
  return <div ref={shell} class="room-shell" data-attention={reminder.attention ?? undefined} data-dimension-palette="violet"
    style={{ '--dimension-period': '8s', '--dimension-intensity': '1' }}>
    <ProgressSlot.Provider value={host}>
    <RoomHeader display={display} reference={reference} connectionLabel={connections[client.connection.value]} isolated={isolated}
      progressSlot={setProgress} rings={[...rings.values()]} />
    {error && <p role="alert">{error}</p>}
    <WorkReminder display={display} reminder={reminder} />
    <RoomCatalog>
      <div class="room-layout" data-finished={finished || undefined}>
        <div class="room-main">
          <Phase key={scope} {...props} inRoomLayout />
          {seatWork.length > 0 && <RoomSeats key={'seats:' + scope} rows={seatWork} {...props} />}
          <RoomActions key={scope} control={control} busy={props.busy} submit={props.submit} />
        </div>
        {!finished && <IdentityEffects display={display} profiles={!isolated}>
          {drawing ? <PlayerCards display={display} isolated={isolated} /> : <Leaderboard display={display} />}</IdentityEffects>}
      </div>
    </RoomCatalog>
    </ProgressSlot.Provider>
    {starry && <StarryTooltip root={shell} />}
    <RoomToasts toasts={toasts} />
  </div>;
}
