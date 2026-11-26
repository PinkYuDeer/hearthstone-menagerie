import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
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

/** Every card turns every two seconds, from its own random phase, so the column never turns over in step. */
const period = 2000;

/** A shuffled order of every medal but the one on show: each appears once before any repeats. */
function shuffled(total: number, current: number) {
  const order = Array.from({ length: total }, (_, i) => i).filter(i => i !== current);
  for (let i = order.length - 1; i > 0; i--) {
    const swap = Math.floor(Math.random() * (i + 1));
    [order[i], order[swap]] = [order[swap], order[i]];
  }
  return order;
}

/** A player with no public achievement yet: the default card, with a nudge to keep playing. */
function DefaultMedal() {
  return <div class="room-player-card-medal is-default">
    <span class="room-player-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24">
      <ellipse cx="7.2" cy="9.6" rx="1.8" ry="2.4" /><ellipse cx="10.6" cy="6.6" rx="1.7" ry="2.4" />
      <ellipse cx="14.4" cy="6.6" rx="1.7" ry="2.4" /><ellipse cx="17.8" cy="9.6" rx="1.8" ry="2.4" />
      <path d="M8.2 15.6c1.5-1.2 2-3.4 4.3-3.4s2.8 2.2 4.3 3.4c2 1.6 1 4-1 4-1.3 0-2-.7-3.3-.7s-2 .7-3.3.7c-2 0-3-2.4-1-4Z" />
    </svg></span>
    <span class="room-player-card-copy"><strong>动物园新面孔</strong><small>继续参与动物园，点亮第一枚成就</small></span>
    <span class="room-player-card-tip" role="tooltip">参与对局、议事与活动，点亮第一枚成就</span>
  </div>;
}

function PlayerCard({ person, renderer, sample }: { person: Person; renderer: Renderer | null; sample: boolean }) {
  const earned = useAchievements(person.name, sample, !!renderer);
  const medals = useMemo(() => renderer && earned ? earned.map(item => describe(renderer, item)) : [], [renderer, earned]);
  const total = medals.length;
  const [index, setIndex] = useState(() => Math.floor(Math.random() * 64));
  const [held, hold] = useState(false);
  const bag = useRef<number[]>([]);
  // Time left on the current medal: a random phase at first, then a full period; hovering keeps what is left.
  const left = useRef(Math.random() * period);
  const at = total ? index % total : 0;
  useEffect(() => {
    if (total < 2 || held) return;
    const started = Date.now();
    let fired = false;
    const timer = setTimeout(() => {
      fired = true;
      left.current = period;
      if (!bag.current.length) bag.current = shuffled(total, at);
      setIndex(bag.current.pop() ?? 0);
    }, left.current);
    return () => {
      clearTimeout(timer);
      if (!fired) left.current = Math.max(0, left.current - (Date.now() - started));
    };
  }, [total, held, at]);
  useEffect(() => {
    bag.current = [];
  }, [total]);
  const medal = medals[at];
  const loading = earned === undefined || (!renderer && earned.length > 0);
  // A faint line under the medal runs down until the next turn; hovering pauses it with the turn itself.
  const timer = total > 1 && <span class="room-player-card-timer" key={`${at}:${index}`} aria-hidden="true"
    style={{ animationDuration: `${period}ms`, animationDelay: `${left.current - period}ms` }} />;
  return <li class="room-player-card" data-held={held || undefined} onMouseEnter={() => hold(true)} onMouseLeave={() => hold(false)}>
    <div class="room-player-card-head">
      <span class="room-player-card-seat">{person.seat ?? '—'}</span>
      <strong><IdentityName id={person.id} name={person.name} /></strong>
      {total > 0 && <small>{total > 1 ? `${at + 1}/${total}` : '1 项'}</small>}
    </div>
    {medal ? <div key={medal.id} class="room-player-card-medal" data-rarity={medal.rarity?.id}>
      {/* The shared renderer's own static icon markup. */}
      <span class="room-player-card-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: medal.icon }} />
      <span class="room-player-card-copy"><strong>{medal.title}</strong><small>{medal.rarity?.label ?? '成就'}</small></span>
      {timer}
      {/* The tooltip belongs to the medal, so it always tells the one in view. */}
      <span class="room-player-card-tip" role="tooltip">{medal.description}</span>
    </div> : loading ? <p class="room-player-card-empty">正在读取成就…</p> : <DefaultMedal />}
  </li>;
}

/**
 * The right column while seating and drawing, before any game is scored: still titled 积分榜, it introduces the players. Each
 * card shows one public achievement at a time and turns to the next every two seconds, in a shuffled order that shows each
 * once before repeating; a faint line counts down to the turn, and hovering the card holds it. A player with none shows the
 * default card.
 */
export function PlayerCards({ display, isolated = false }: { display: PageDisplay; isolated?: boolean }) {
  const renderer = useRenderer();
  const people = display.participants.filter(person => person.name)
    .sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity));
  return <aside id="room-player-cards" class="phase-panel room-scoreboard room-player-cards" aria-label="积分榜">
    <div class="room-scoreboard-title"><h2>积分榜</h2><span>首局结束后显示积分</span></div>
    <ol class="room-player-card-list">{people.map(person =>
      <PlayerCard key={person.id} person={person} renderer={renderer} sample={isolated} />)}</ol>
  </aside>;
}
