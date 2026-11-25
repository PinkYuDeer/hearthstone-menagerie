import { useEffect } from 'preact/hooks';
import { hallUrl } from '../hall/routes';
import type { PageDisplay } from '../types';
import { SeatInvitation } from './seat-invitation';
import '../styles/room-header.css';

type Stage = PageDisplay['stage'];
export const roomStageLabels: Record<Stage, string> = {
  lobby: '等候入座', draw: '抽签', ban: '依次选禁', pick: '选角', pregame: '赛前准备',
  playing: '对局中', postgame: '局后核对', settlement: '结算', finished: '已完赛',
};
const commonSteps: Stage[] = ['pregame', 'playing', 'postgame', 'settlement', 'finished'];
const firstGame: Stage[] = ['lobby', 'draw', ...commonSteps];
const laterGame: Stage[] = ['ban', 'pick', ...commonSteps];

function roomIdentity({ viewingAs, participants }: PageDisplay) {
  if (viewingAs.role === 'judge') return '裁判';
  if (viewingAs.role === 'observer') return '观战者';
  const person = participants.find(candidate => candidate.id === viewingAs.playerId);
  const seat = person?.seat == null ? '选手' : `${person.seat} 号选手`;
  return person?.name ? `${seat} · ${person.name}` : seat;
}

interface HeaderProps {
  display: PageDisplay; reference: string; connectionLabel: string; isolated?: boolean;
  /** Receives the slot under the stage steps where the phase's sub-progress renders. */
  progressSlot?: (element: HTMLDivElement | null) => void;
}

export function RoomHeader({ display, reference, connectionLabel, isolated, progressSlot }: HeaderProps) {
  useEffect(() => {
    const status = document.getElementById('connection-status');
    if (status) status.textContent = isolated ? '演示房间 · 模拟选手' : connectionLabel;
  }, [connectionLabel, isolated]);
  const later = (display.gameNumber ?? 1) > 1 || display.stage === 'ban' || display.stage === 'pick';
  const steps = later ? laterGame : firstGame;
  const active = steps.indexOf(display.stage);
  const finished = display.stage === 'finished';
  const shortCode = display.lobby?.joinCode ?? (/^[A-Z0-9]{6}$/i.test(reference) ? reference.toUpperCase() : null);
  return <header class="room-heading room-header">
    <div class="room-header-context">
      <div class="room-header-info">
        <p class="room-header-kicker"><span>赛事房间</span> ROOM / {shortCode ?? display.roomId.slice(0, 8).toUpperCase()}</p>
        <h1>{display.title || '赛事房间'}</h1>
        <p class="room-header-identity">
          {display.gameNumber != null && <span>第 {display.gameNumber} 局
            {display.plannedGames != null && ` / ${display.plannedGames} 局`}</span>}
          <span>{roomIdentity(display)}视角</span>
        </p>
      </div>
      {isolated ? <p class="room-header-sharing">临时演示 · 不计入真实赛事</p> : <div class="room-header-sharing">
        <a class="room-close" href={hallUrl('', false, finished)} aria-label={finished ? '返回历史对局' : '返回赛事大厅'}
          title={finished ? '返回历史对局' : '返回赛事大厅'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></a>
        <SeatInvitation roomId={display.roomId} joinCode={shortCode} compact />
      </div>}
    </div>
    <ol class="room-header-steps" style={{ '--room-step-count': steps.length }} aria-label="赛事阶段">
      {steps.map((stage, index) => <li key={stage} aria-current={index === active ? 'step' : undefined}
        class={index < active ? 'done' : undefined}>{roomStageLabels[stage]}</li>)}
    </ol>
    <div class="room-header-progress" ref={progressSlot} aria-label={`${roomStageLabels[display.stage]}进度`} role="group" />
  </header>;
}
