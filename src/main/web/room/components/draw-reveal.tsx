import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import type { PageDisplay } from '../types';
import { useCatalogAnimal } from './animal-card';
import { CollectibleCard } from './collectible-card';
import '../styles/draw-reveal.css';

type Participant = PageDisplay['participants'][number];
interface Track {
  start: number;
  duration: number;
  salt: number;
  stops: number[];
}

function hash(text: string) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  return seed;
}

function cadence(key: string) {
  let seed = hash(key);
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let n = Math.imul(seed ^ (seed >>> 15), seed | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

/** The old roulette rhythm, seeded only by public coordinates: private picks and numbers never affect the order or speed. */
export function drawTracks(roomId: string, startedAt: string, playerIds: string[]) {
  const ids = [...playerIds].sort();
  const random = cadence(JSON.stringify([roomId, startedAt, ids]));
  for (let i = ids.length - 1; i > 0; i--) {
    const swap = Math.floor(random() * (i + 1));
    [ids[i], ids[swap]] = [ids[swap], ids[i]];
  }
  const tracks = new Map<string, Track>();
  const start = Date.parse(startedAt);
  let duration = 5000 + Math.floor(random() * 180);
  for (const [index, id] of ids.entries()) {
    if (index) duration += Math.round(400 - 250 * ((index - 1) / Math.max(1, ids.length - 2)));
    const salt = Math.floor(random() * 1000);
    const pace = .8 + random() * .4;
    const stops: number[] = [];
    for (let at = 25 + Math.floor(random() * 120); at < duration;) {
      stops.push(at);
      const progress = at / duration;
      at += Math.round((35 + random() * 40 + progress ** 2 * (400 + random() * 240)) * pace);
    }
    tracks.set(id, { start, duration, salt, stops });
  }
  return tracks;
}

function refreshTrack(playerId: string, refreshedAt: string): Track {
  const duration = 2800;
  const start = Date.parse(refreshedAt);
  const salt = hash(`${playerId}:${refreshedAt}`);
  const stops: number[] = [];
  for (let at = 0; at < duration;) {
    stops.push(at);
    at += Math.round(55 + (at / duration) ** 2 * 320 + (salt + stops.length * 37) % 47);
  }
  return { start, duration, salt, stops };
}

function frame(track: Track | undefined, now: number, deadline = Infinity) {
  if (!track || !Number.isFinite(track.start) || !Number.isFinite(now)) return null;
  const end = Math.min(track.start + track.duration, deadline);
  if (now >= end) return null;
  const elapsed = now - track.start;
  const next = track.stops.findIndex(at => at > elapsed);
  const step = next === -1 ? track.stops.length : next;
  const until = next === -1 ? end : Math.min(end, track.start + track.stops[next]);
  const fade = Math.min(180, 55 + 160 * Math.max(0, elapsed) / track.duration);
  return { step, salt: track.salt, wait: Math.max(1, until - now), fade };
}

const reducedQuery = '(prefers-reduced-motion: reduce)';
function useReducedMotion() {
  const media = useMemo(() => window.matchMedia(reducedQuery), []);
  const [reduced, setReduced] = useState(() => media.matches);
  useEffect(() => {
    const changed = () => setReduced(media.matches);
    media.addEventListener('change', changed);
    changed();
    return () => media.removeEventListener('change', changed);
  }, [media]);
  return reduced;
}

// Retained snapshots (including a component remount) keep their arrival time, never a new draw epoch.
const arrivals = new WeakMap<NonNullable<PageDisplay['draw']>, number>();
function useDrawTime(draw: PageDisplay['draw']) {
  const anchor = useRef({ stamp: '', time: NaN, local: 0 });
  const local = performance.now();
  const elapsed = Math.max(0, local - anchor.current.local);
  const estimate = anchor.current.time + elapsed;
  if (!draw) return NaN;
  const arrived = arrivals.get(draw) ?? local;
  arrivals.set(draw, arrived);
  if (anchor.current.stamp === draw.serverNow) return estimate;
  const supplied = Date.parse(draw.serverNow) + Math.max(0, local - arrived);
  const time = Number.isFinite(estimate) && Number.isFinite(supplied) ? Math.max(estimate, supplied) : supplied;
  anchor.current = { stamp: draw.serverNow, time, local };
  return time;
}

interface RevealProps {
  display: PageDisplay; participant: Participant;
  /** The player line beside the number chip. */
  heading?: ComponentChildren;
  /** The card's top-right corner (the refresh-coin button) and its footer status and bottom-right action (准备). */
  corner?: ComponentChildren; status?: ComponentChildren; action?: ComponentChildren;
  /** Attributes for the seat element itself (data, battletag copy, stagger). */
  seat?: JSX.HTMLAttributes<HTMLLIElement>;
}

function Reveal({ display, participant, heading, corner, status, action, seat = {} }: RevealProps) {
  const draw = display.draw;
  const start = draw?.startedAt ?? '';
  const ids = JSON.stringify(display.participants.map(person => person.id).sort());
  const tracks = useMemo(() => drawTracks(display.roomId, start, display.participants.map(person => person.id)),
    [display.roomId, start, ids]);
  const refreshed = draw?.seats.find(seat => seat.playerId === participant.id)?.refreshedAt;
  const refresh = useMemo(() => refreshed ? refreshTrack(participant.id, refreshed) : undefined, [participant.id, refreshed]);
  const reduced = useReducedMotion();
  const now = useDrawTime(draw);
  const [, tick] = useReducer((v: number) => v + 1, 0);
  const current = frame(refresh, now);
  const end = Date.parse(draw?.revealAt ?? '');
  const initial = frame(tracks.get(participant.id), now, Number.isFinite(end) ? end : Infinity);
  const identity = JSON.stringify([start, refreshed ?? null]);
  const settled = useRef('');
  if (reduced || (!current && !initial)) settled.current = identity;
  const rolling = display.stage === 'draw' && settled.current !== identity ? current ?? initial : null;
  const wait = rolling?.wait;
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => tick(0), wait);
    return () => clearTimeout(timer);
  }, [wait, now]);
  const pool = draw?.pool ?? [];
  const candidate = rolling && rolling.step > 0 && pool.length ? pool[(rolling.step * 7 + rolling.salt) % pool.length] : null;
  const card = useCatalogAnimal(candidate);
  // The platform takes its animal colour only once the card has landed, so the roll never hints at the result.
  const landed = useCatalogAnimal(rolling ? null : participant.animalKey);
  if (display.stage !== 'draw') return null;
  const text = current ? '刷新进行中' : '抽签进行中';
  const number = rolling && !current ? rolling.step ? (rolling.step * 3 + rolling.salt) % 8 + 1 : null : participant.number;
  const numberLabel = number == null ? '序号未公开' : `序号 ${number}`;
  // Actions wait for the card to land; a rolling card only says it is rolling.
  const footer = rolling ? <div class="collectible-footer">
    <span class="lineup-skill-status skill-state drawing">{current ? '刷新中…' : '抽签中…'}</span>
  </div> : <div class="collectible-footer">{status}{action && <span class="collectible-action">{action}</span>}</div>;
  const classes = ['lineup-card', 'animal-platform', 'draw-reveal', rolling ? 'draw-reveal-rolling' : 'draw-reveal-final', seat.class];
  return <li {...seat} class={classes.filter(Boolean).join(' ')} data-animal={landed ? String(landed.id) : undefined}>
    <header class="lineup-card-heading draw-seat-heading">
      <span class="number-chip draw-reveal-number" title={rolling ? text : numberLabel} aria-hidden={rolling ? true : undefined}>
        <span class="draw-sr-only">{number == null ? '序号未公开' : '序号 '}</span>{number ?? '—'}
      </span>
      <div class="lineup-player">{heading}</div>
      {corner && !rolling && <span class="draw-corner">{corner}</span>}
    </header>
    {rolling ? <div class="draw-reveal-pending" aria-label={text}>
      <span class="animal-face-label">你的新身份即将落位</span>
      <div key={rolling.step} aria-hidden="true" class="draw-reveal-frame" style={{ animationDuration: `${rolling.fade}ms` }}>
        <strong>{card?.name ?? '正在翻牌'}</strong>
        <small>{card?.skill ?? '随机抽取剩余动物'}</small>
      </div>
      <p class="draw-roulette-note">每一次停下，都是新的可能。</p>
    </div> : participant.animalKey ? <CollectibleCard embedded animalKey={participant.animalKey} status={status} action={action} />
      : <div class="draw-unpublished"><strong>身份未公开</strong></div>}
    {(rolling || !participant.animalKey) && footer}
  </li>;
}

/**
 * One draw seat as the master lineup card: the number chip and player on top, then the rolling roulette or the landed
 * identity card. No commands or callbacks of its own: motion can only delay showing fields already released to this viewer.
 */
export function DrawReveal(props: RevealProps) {
  const { display, participant } = props;
  const scope = [display.roomId, display.gameNumber, participant.id, display.viewingAs.role, display.viewingAs.playerId];
  return <Reveal {...props} key={JSON.stringify(scope)} />;
}
