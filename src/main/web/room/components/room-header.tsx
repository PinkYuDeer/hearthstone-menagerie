import { useEffect } from 'preact/hooks';
import { hallUrl } from '../hall/routes';
import type { PageDisplay } from '../types';
import { SeatInvitation } from './seat-invitation';
import type { OrbitRing } from './stage-progress';
import '../styles/room-header.css';

type Stage = PageDisplay['stage'];
export const roomStageLabels: Record<Stage, string> = {
  lobby: '等候入座', draw: '抽签', ban: '依次选禁', pick: '选角', pregame: '赛前准备',
  playing: '对局中', postgame: '局后核对', settlement: '结算', finished: '已完赛',
};
const commonSteps: Stage[] = ['pregame', 'playing', 'postgame', 'settlement', 'finished'];
const firstGame: Stage[] = ['lobby', 'draw', ...commonSteps];
const laterGame: Stage[] = ['ban', 'pick', ...commonSteps];

/** Stage stars sit on a gentle arc: the end stars on the baseline, the middle one lifted by `orbitLift` pixels. */
const orbitBase = 18, orbitLift = 8;
const fixed = (value: number) => Number(value.toFixed(2));
const orbitLiftAt = (index: number, count: number) => {
  const t = count > 1 ? index / (count - 1) : .5;
  return fixed(4 * orbitLift * t * (1 - t));
};

/**
 * The star orbit behind the stage steps, one quadratic arc through every stage centre (x in percent, y in pixels). Its
 * travelled part, split off the same arc, is a comet trail that brightens towards the current stage.
 */
function StageOrbit({ count, active }: { count: number; active: number }) {
  const start = 50 / count, end = 100 - start, control = orbitBase - 2 * orbitLift;
  const rail = `M${fixed(start)} ${orbitBase}Q50 ${control} ${fixed(end)} ${orbitBase}`;
  const s = count > 1 ? active / (count - 1) : 1;
  const headX = fixed((1 - s) ** 2 * start + 2 * s * (1 - s) * 50 + s * s * end);
  const bend = `${fixed(start + s * (50 - start))} ${fixed(orbitBase + s * (control - orbitBase))}`;
  const trail = active > 0 && `M${fixed(start)} ${orbitBase}Q${bend} ${headX} ${fixed(orbitBase - 4 * orbitLift * s * (1 - s))}`;
  return <svg class="room-orbit" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="room-orbit-trail" gradientUnits="userSpaceOnUse" x1={fixed(start)} y1="0" x2={headX} y2="0">
      <stop class="room-orbit-tail" offset="0" /><stop class="room-orbit-head" offset="1" /></linearGradient></defs>
    <path class="room-orbit-rail" d={rail} vector-effect="non-scaling-stroke" />
    {trail && <path class="room-orbit-trail" d={trail} vector-effect="non-scaling-stroke" />}
  </svg>;
}

/** A point on an origin-centred ellipse at parameter angle theta. */
const ellipsePoint = (rx: number, ry: number, theta: number) => [fixed(rx * Math.cos(theta)), fixed(ry * Math.sin(theta))] as const;

/**
 * The current stage's sub-progresses as satellite rings around its star, one colour per ring. A ring starts at its left end
 * and runs through the front: the travelled part is solid with the satellite at its head, the rest stays dashed.
 */
function SatelliteRings({ rings }: { rings: readonly OrbitRing[] }) {
  return <svg class="room-satellites" viewBox="-60 -30 120 60" aria-hidden="true">
    <g transform="rotate(-16)">
      {[...rings].sort((a, b) => a.tone - b.tone).map((ring, index) => {
        const rx = 22 + index * 9, ry = fixed(rx * .36);
        const share = ring.total > 0 ? Math.min(1, Math.max(0, ring.count / ring.total)) : 0;
        const [startX, startY] = ellipsePoint(rx, ry, Math.PI);
        const [headX, headY] = ellipsePoint(rx, ry, Math.PI - 2 * Math.PI * share);
        const arc = `M${startX} ${startY}A${rx} ${ry} 0 ${share > .5 ? 1 : 0} 0 ${headX} ${headY}`;
        return <g key={index} class="room-satellite-ring" data-tone={ring.tone}
          data-complete={share >= 1 || undefined}>
          <ellipse class="room-satellite-rest" rx={rx} ry={ry} />
          {share >= 1 ? <ellipse class="room-satellite-done" rx={rx} ry={ry} />
            : share > 0 && <path class="room-satellite-done" d={arc} />}
          <circle class="room-satellite" cx={headX} cy={headY} r="2.8" />
        </g>;
      })}
    </g>
  </svg>;
}

function roomIdentity({ viewingAs, participants }: PageDisplay) {
  if (viewingAs.role === 'judge') return '裁判';
  if (viewingAs.role === 'observer') return '观战者';
  const person = participants.find(candidate => candidate.id === viewingAs.playerId);
  const seat = person?.seat == null ? '选手' : `${person.seat} 号选手`;
  return person?.name ? `${seat} · ${person.name}` : seat;
}

interface HeaderProps {
  display: PageDisplay; reference: string; connectionLabel: string; isolated?: boolean;
  /** Receives the line under the stage track where the phase's sub-progress notes render. */
  progressSlot?: (element: HTMLDivElement | null) => void;
  /** The phase's sub-progresses, drawn as satellite rings around the current stage. */
  rings?: readonly OrbitRing[];
}

export function RoomHeader({ display, reference, connectionLabel, isolated, progressSlot, rings = [] }: HeaderProps) {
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
    <div class="room-header-orbit" data-complete={finished || undefined}>
      <StageOrbit count={steps.length} active={active} />
      <ol class="room-header-steps" style={{ '--room-step-count': steps.length }} aria-label="赛事阶段">
        {steps.map((stage, index) => <li key={stage} aria-current={index === active ? 'step' : undefined}
          class={index < active ? 'done' : undefined} style={{ '--orbit-lift': `${orbitLiftAt(index, steps.length)}px` }}>
          {index === active && rings.length > 0 && <SatelliteRings rings={rings} />}{roomStageLabels[stage]}</li>)}
      </ol>
    </div>
    <div class="room-header-progress" ref={progressSlot} aria-label={`${roomStageLabels[display.stage]}进度`} role="group" />
  </header>;
}
