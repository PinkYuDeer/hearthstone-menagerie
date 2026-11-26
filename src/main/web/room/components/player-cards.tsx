import { useEffect, useMemo, useState } from 'preact/hooks';
import type { PageDisplay } from '../types';
import { IdentityName } from './identity-effect';
import '../styles/room-layout.css';
import '../styles/player-cards.css';

type Person = PageDisplay['participants'][number];
interface Earned { id: string; title?: string; count?: number }
interface Definition { id: string; title?: string; caption?: string; category?: string; descriptionLines?: string[] }
interface Renderer {
  achievementIcon(id: string): string;
  achievementTitle(item: Earned): string;
  achievementRarity(item: Earned): { id: string; label: string } | undefined;
}
interface Medal { id: string; title: string; icon: string; rarity?: { id: string; label: string }; description: string }
type Globals = typeof globalThis & { ZOO_ACHIEVEMENTS?: Definition[]; ZooAchievementRenderer?: Renderer };

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`无法加载 ${src}`));
    document.head.append(script);
  });
}

/** The site's shared achievement definitions and renderer (profile and catalogue), loaded once on first use. */
let shared: Promise<Renderer | null> | undefined;
function sharedRenderer() {
  const scope = globalThis as Globals;
  shared ??= (async () => {
    if (!scope.ZOO_ACHIEVEMENTS) await loadScript('/js/achievements.js');
    if (!scope.ZooAchievementRenderer) await loadScript('/js/achievement-renderer.js');
    return scope.ZooAchievementRenderer ?? null;
  })().catch(() => null);
  return shared;
}

function useRenderer() {
  const [renderer, setRenderer] = useState<Renderer | null>((globalThis as Globals).ZooAchievementRenderer ?? null);
  useEffect(() => {
    if (renderer) return;
    let live = true;
    void sharedRenderer().then(found => {
      if (live && found) setRenderer(found);
    });
    return () => {
      live = false;
    };
  }, [renderer]);
  return renderer;
}

/** A player's public achievements: the public profile already leaves out every hidden one. Cached for the page. */
const profiles = new Map<string, Promise<Earned[]>>();
function publicAchievements(name: string) {
  let found = profiles.get(name);
  if (!found) {
    found = fetch(`/api/profile?name=${encodeURIComponent(name)}`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async response => {
        if (!response.ok) return [];
        const body = await response.json() as { account?: { achievements?: unknown } };
        const list = body.account?.achievements;
        return Array.isArray(list) ? list.filter((item): item is Earned => typeof item?.id === 'string') : [];
      }).catch(() => []);
    profiles.set(name, found);
  }
  return found;
}

function hash(text: string) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  return seed;
}

/** A demonstration room has fictional players: each shows a few catalogue achievements, picked from its name. */
function sampleAchievements(name: string): Earned[] {
  const pool = ((globalThis as Globals).ZOO_ACHIEVEMENTS ?? []).filter(item => item.category !== 'tutorial');
  if (!pool.length) return [];
  const seed = hash(name), count = 2 + seed % 3;
  return Array.from({ length: count }, (_, i) => pool[(seed + i * 7919) % pool.length]).filter((item, i, all) => all.indexOf(item) === i);
}

function useAchievements(name: string, sample: boolean, ready: boolean) {
  const [list, setList] = useState<Earned[]>();
  useEffect(() => {
    if (sample) {
      if (ready) setList(sampleAchievements(name));
      return;
    }
    let live = true;
    void publicAchievements(name).then(found => {
      if (live) setList(found);
    });
    return () => {
      live = false;
    };
  }, [name, sample, ready]);
  return list;
}

function describe(renderer: Renderer, item: Earned): Medal {
  const definition = (globalThis as Globals).ZOO_ACHIEVEMENTS?.find(row => row.id === item.id);
  const title = renderer.achievementTitle(item);
  return { id: item.id, title, icon: renderer.achievementIcon(item.id), rarity: renderer.achievementRarity(item),
    description: definition?.caption ?? definition?.descriptionLines?.join('') ?? title };
}

/** Every card turns once per period; its own random phase keeps the column from turning over in step. */
const period = 5000;

/** The next medal: any other one, at random. */
const another = (current: number, total: number) => (current + 1 + Math.floor(Math.random() * (total - 1))) % total;

function PlayerCard({ person, renderer, sample }: { person: Person; renderer: Renderer | null; sample: boolean }) {
  const earned = useAchievements(person.name, sample, !!renderer);
  const medals = useMemo(() => renderer && earned ? earned.map(item => describe(renderer, item)) : [], [renderer, earned]);
  const [index, setIndex] = useState(() => Math.floor(Math.random() * 64));
  const [phase] = useState(() => Math.random() * period);
  // A fixed period from this card's own phase. Nothing but the list itself restarts it: no hover, focus or scroll.
  const total = medals.length;
  useEffect(() => {
    if (total < 2) return;
    const turn = () => setIndex(current => another(current % total, total));
    let interval: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      turn();
      interval = setInterval(turn, period);
    }, phase);
    return () => {
      clearTimeout(start);
      clearInterval(interval);
    };
  }, [total, phase]);
  const at = medals.length ? index % medals.length : 0, medal = medals[at];
  return <li class="room-player-card">
    <div class="room-player-card-head">
      <span class="room-player-card-seat">{person.seat ?? '—'}</span>
      <strong><IdentityName id={person.id} name={person.name} /></strong>
      {medals.length > 0 && <small>{medals.length > 1 ? `${at + 1}/${medals.length}` : '1 项'}</small>}
    </div>
    {medal ? <div key={medal.id} class="room-player-card-medal" data-rarity={medal.rarity?.id} title={medal.description}>
      {/* The shared renderer's own static icon markup. */}
      <span class="room-player-card-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: medal.icon }} />
      <span class="room-player-card-copy"><strong>{medal.title}</strong><small>{medal.rarity?.label ?? '成就'}</small></span>
    </div> : <p class="room-player-card-empty">{earned === undefined || (!renderer && earned.length) ? '正在读取成就…' : '暂无公开成就'}</p>}
  </li>;
}

/**
 * 选手名片: while seating and drawing, before any game is scored, the right column introduces the players instead of the 积分榜.
 * Each card shows one of the player's public achievements at a time and turns to another at random every five seconds, each
 * card on its own phase.
 */
export function PlayerCards({ display, isolated = false }: { display: PageDisplay; isolated?: boolean }) {
  const renderer = useRenderer();
  const people = display.participants.filter(person => person.name)
    .sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity));
  return <aside id="room-player-cards" class="phase-panel room-scoreboard room-player-cards" aria-label="选手名片">
    <div class="room-scoreboard-title"><h2>选手名片</h2><span>首局结束后显示积分</span></div>
    <ol class="room-player-card-list">{people.map(person =>
      <PlayerCard key={person.id} person={person} renderer={renderer} sample={isolated} />)}</ol>
  </aside>;
}
