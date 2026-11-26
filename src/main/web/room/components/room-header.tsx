import { useEffect, useId } from 'preact/hooks';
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

/** One lap of the satellites, in seconds. */
const satelliteLap = 9;
const stillMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A passed stage's closed ring, shrunk round its star, with one star still circling it. Each stage starts at its own point of
 * the lap, so a finished row of systems never turns in step; with reduced motion the star rests on the ring.
 */
function DoneOrbit({ index }: { index: number }) {
  const id = useId();
  return <svg class="room-done-orbit" viewBox="-15 -6 30 12" aria-hidden="true">
    <g transform="rotate(-16)">
      <path id={id} d="M -13 0 A 13 4 0 1 1 13 0 A 13 4 0 1 1 -13 0" />
      {stillMotion() ? <circle cx="0" cy="4" r="1.5" /> : <circle r="1.5">
        <animateMotion dur={`${satelliteLap}s`} begin={`-${fixed(index * 2.3)}s`} repeatCount="indefinite">
          <mpath href={`#${id}`} /></animateMotion>
      </circle>}
    </g>
  </svg>;
}

/**
 * The current stage's sub-progresses as satellite rings around its star, one colour per ring. Each satellite keeps circling
 * its ring (left end, through the front, round the back) trailing a solid tail as long as its progress: a fuller progress
 * draws a longer tail, and a finished one closes the ring. With reduced motion the satellite rests at the head of its tail.
 */
function SatelliteRings({ rings }: { rings: readonly OrbitRing[] }) {
  const still = stillMotion();
  return <svg class="room-satellites" viewBox="-60 -30 120 60" aria-hidden="true">
    <g transform="rotate(-16)">
      {[...rings].sort((a, b) => a.tone - b.tone).map((ring, index) => {
        const rx = 22 + index * 9, ry = fixed(rx * .36);
        const share = ring.total > 0 ? Math.min(1, Math.max(0, ring.count / ring.total)) : 0;
        const [startX] = ellipsePoint(rx, ry, Math.PI);
        // One closed lap measured as 100 units, so the tail's dash is its share of the ring and wraps cleanly past the start.
        const lap = `M${startX} 0A${rx} ${ry} 0 0 0 ${-startX} 0A${rx} ${ry} 0 0 0 ${startX} 0Z`;
        const tail = fixed(share * 100), head = fixed(share), turn = fixed(1 - share);
        const [headX, headY] = ellipsePoint(rx, ry, Math.PI - 2 * Math.PI * share);
        const id = `room-satellite-lap-${index}`;
        return <g key={index} class="room-satellite-ring" data-tone={ring.tone}
          data-complete={share >= 1 || undefined}>
          <ellipse class="room-satellite-rest" rx={rx} ry={ry} />
          <path id={id} class="room-satellite-done" d={lap} pathLength={100} stroke-dasharray={`${tail} ${fixed(100 - tail)}`}
            visibility={share > 0 ? undefined : 'hidden'}>
            {!still && <animate attributeName="stroke-dashoffset" from="0" to="-100" dur={`${satelliteLap}s`}
              repeatCount="indefinite" />}
          </path>
          {still ? <circle class="room-satellite" cx={headX} cy={headY} r="2.8" />
            : <circle class="room-satellite" r="2.8">
              <animateMotion dur={`${satelliteLap}s`} repeatCount="indefinite" calcMode="linear"
                keyPoints={`${head};1;0;${head}`} keyTimes={`0;${turn};${turn};1`}><mpath href={`#${id}`} /></animateMotion>
            </circle>}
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
          {index === active && rings.length > 0 && <SatelliteRings rings={rings} />}
          {index < active && <DoneOrbit index={index} />}{roomStageLabels[stage]}</li>)}
      </ol>
    </div>
    <div class="room-header-progress" ref={progressSlot} aria-label={`${roomStageLabels[display.stage]}进度`} role="group" />
  </header>;
}
