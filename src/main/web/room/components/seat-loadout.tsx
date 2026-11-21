import type { PageCard, PageDisplay } from '../types';
import { useDarkGiftMotes } from '../state/dark-gift-motes';
import { useCrossFade } from '../state/roster-motion';
import '../styles/seat-loadout.css';

type Seat = NonNullable<PageDisplay['playing']>['seats'][number];
const ASSETS = '/assets/battlegrounds/';
const tribes: Record<string, string> = { BEAST: '野兽', DEMON: '恶魔', DRAGON: '龙', ELEMENTAL: '元素', MECHANICAL: '机械',
  MURLOC: '鱼人', NAGA: '娜迦', PIRATE: '海盗', QUILBOAR: '野猪人', UNDEAD: '亡灵', ABERRATION: '畸变怪' };
const slots = { lesser: '小饰品', greater: '大饰品' };

/** HearthstoneJSON art of a card, as the old roster showed it; empty when the card has no known art. */
const art = (card: PageCard | null) => card?.imageId
  ? { backgroundImage: `url('https://art.hearthstonejson.com/v1/256x/${card.imageId}.jpg')` } : undefined;

function Equipment({ card, label, kind }: { card: PageCard; label: string; kind: string }) {
  return <article class={`seat-loadout-card is-${kind}`} tabIndex={0} aria-label={`${label}：${card.name}`}>
    <span class={`seat-loadout-art${card.imageId ? '' : ' is-empty'}`} style={art(card)} aria-hidden="true" />
    <span class="seat-loadout-label"><small>{label}</small><strong>{card.name}</strong></span>
    <p class="seat-loadout-tip" data-pending={!card.text || undefined}>{card.text || '效果说明尚未识别'}</p>
  </article>;
}

/** The hero in its arched in-game frame; the default Battlegrounds portrait until the hero is known. */
export function HeroPortrait({ card }: { card: PageCard | null }) {
  const known = Boolean(card?.imageId);
  return <span class={`seat-loadout-portrait${known ? '' : ' is-default'}`} data-hero={card?.cardId ?? undefined} aria-hidden="true">
    {known && <><span class="seat-loadout-portrait-art" style={art(card)} /><span class="seat-loadout-frame" /></>}
  </span>;
}

type View = Pick<Seat, 'heroCard' | 'heroPower' | 'trinkets' | 'triples' | 'warband'> & { heroName: string | null };
const viewOf = (seat?: Seat): View | null => {
  if (!seat) return null;
  const { heroCard, heroPower, trinkets, triples, warband } = seat, heroName = heroCard?.name ?? seat.hero;
  return heroName || heroPower || trinkets.length || triples !== null || warband
    ? { heroCard, heroPower, trinkets, triples, warband, heroName } : null;
};

function Gift({ gift, motes }: { gift: NonNullable<Seat['warband']>['darkGifts'][number]; motes: boolean }) {
  const ref = useDarkGiftMotes<HTMLLIElement>(motes);
  return <li ref={ref} class="seat-loadout-gift" tabIndex={motes ? 0 : -1}>
    <span class="seat-loadout-gift-keyword"><i aria-hidden="true">✦</i>{gift.name}
      {gift.count > 1 && <small title="携带此赐福的场上随从数"> ×{gift.count}</small>}</span>
    <span class="seat-loadout-tip">{gift.text || '赐福效果说明尚未识别'}</span>
  </li>;
}

function Body({ view, live }: { view: View; live: boolean }) {
  const { heroCard, heroPower, trinkets, triples, warband, heroName } = view, gifts = warband?.darkGifts ?? [];
  const tribe = warband && (warband.tribe ? tribes[warband.tribe] ?? '随从类型待核对' : '混编战团');
  return <>
    <div class="seat-loadout-head">
      <HeroPortrait card={heroCard} />
      <div class="seat-loadout-summary">
        <p class="seat-loadout-hero"><small>英雄</small><strong>{heroName ?? '尚未确认'}</strong></p>
        {triples !== null && <span class="seat-loadout-counter" title={`三连 ${triples} 次`}>
          <img src={`${ASSETS}roster-record-triple.webp`} alt={`三连 ${triples} 次`} decoding="async" /><b>{triples}</b>
        </span>}
        {warband && <p class="seat-loadout-tribe" title={`第 ${warband.gameRound} 回合开战观测`}>
          <span>{tribe}</span>{warband.count !== null && <b>{warband.count}</b>}<small>第 {warband.gameRound} 回合开战</small>
        </p>}
      </div>
    </div>
    {(heroPower || trinkets.length > 0) && <div class="seat-loadout-equipment">
      {heroPower && <Equipment card={heroPower} label="英雄技能" kind="power" />}
      {trinkets.map(card => <Equipment key={card.slot} card={card} label={slots[card.slot]} kind={card.slot} />)}
    </div>}
    {gifts.length > 0 && <ul class="seat-loadout-gifts" aria-label={`场上黑暗之赐（第 ${warband?.gameRound} 回合开战）`}>
      {gifts.map(gift => <Gift key={gift.cardId ?? gift.name} gift={gift} motes={live} />)}
    </ul>}
  </>;
}

/** The seat's in-game leaderboard loadout: hero, hero power, trinkets, triples, its board's tribe and dark gifts. A change
 * cross-fades: the previous loadout stays as a decorative copy that never duplicates accessible text. */
export function SeatLoadout({ seat }: { seat?: Seat }) {
  const view = viewOf(seat);
  const { leaving, generation, done } = useCrossFade(view, JSON.stringify(view));
  if (!view && !leaving) return null;
  return <section class="seat-loadout" aria-label="阵容" data-changing={leaving ? '' : undefined}>
    {view && <div class="seat-loadout-current" key={generation}><Body view={view} live /></div>}
    {leaving && <div class="seat-loadout-previous" aria-hidden="true" {...{ inert: true }} onAnimationEnd={done}>
      <Body view={leaving} live={false} /></div>}
  </section>;
}
