import type { PageDisplay } from '../types';
import { bandOpacity, nextBattle, playerBattles, winStreak, type BattleRow } from '../state/battle-record';
import { SeatNotices } from './seat-notices';
import '../styles/battle-record.css';

type Live = NonNullable<PageDisplay['playing']>;
type NameFor = (id: string) => string;
const ASSETS = '/assets/battlegrounds/';
const labels = { win: '胜', loss: '负', tie: '平' };

function Face({ name, kind, corpse }: { name: string | null; kind: 'self' | 'opponent'; corpse: boolean }) {
  return <span class={`battle-record-face is-${kind}${corpse ? ' is-corpse' : ''}`} title={corpse ? `${name ?? ''}（尸体）` : name ?? ''}
    aria-hidden="true">{name?.slice(0, 1)}</span>;
}

function Row({ battle, self, name, index, count }: { battle: BattleRow; self: string; name: NameFor; index: number; count: number }) {
  const opponent = battle.opponentId ? name(battle.opponentId) : null;
  const versus = opponent ? `${opponent}${battle.corpse ? '（尸体）' : ''}` : '';
  const fallen = battle.fallen ? ' · 已淘汰（尸体）' : '';
  const style = { '--record-band': String(bandOpacity(index, count)) };
  const classes = ['battle-record-row', `is-${battle.result}`, battle.corpse && 'is-corpse', battle.fallen && 'is-fallen']
    .filter(Boolean).join(' ');
  if (battle.result === 'next') return <li class={classes} style={style} title={`第 ${battle.round} 回合 · 即将对战`}
    aria-label={`第 ${battle.round} 回合${fallen} · 即将对战${versus && ` ${versus}`}`}>
    <Face name={self} kind="self" corpse={battle.fallen} /><span class="battle-record-next">下回合</span>
    <Face name={opponent} kind="opponent" corpse={battle.corpse} />
  </li>;
  const label = `第 ${battle.round} 回合${fallen} · ${labels[battle.result]}${versus && ` · 对手 ${versus}`}`
    + `${battle.damage ? ` · ${battle.damage} 伤害` : ''}${battle.lethal ? ' · 击杀' : ''}`;
  // A fight that leaves a hero at zero or below is a kill: the skull sits between them.
  return <li class={classes} style={style} title={`第 ${battle.round} 回合`} aria-label={label}>
    <Face name={self} kind="self" corpse={battle.fallen} />
    {battle.lethal ? <img class="battle-record-skull" src={`${ASSETS}roster-record-skull.webp`} alt="击杀" decoding="async" />
      : battle.result === 'tie' && <img class="battle-record-tie" src={`${ASSETS}roster-record-swords.webp`} alt="" decoding="async" />}
    {battle.damage && <span class={`battle-record-burst is-${battle.result === 'loss' ? 'self' : 'opponent'}`}>-{battle.damage}</span>}
    <Face name={opponent} kind="opponent" corpse={battle.corpse} />
  </li>;
}

/** The old in-game leaderboard card: tavern tier, win streak and every battle the room knows, newest first. */
export function BattleRecord({ live, playerId, name }: { live?: Live; playerId: string; name: NameFor }) {
  if (!live) return null;
  const fallen = new Map(live.seats.filter(seat => seat.eliminationRound !== null).map(seat => [seat.playerId, seat.eliminationRound!]));
  const list = playerBattles(live.battles, playerId, fallen);
  const next = nextBattle(live.battles, playerId, list, fallen, live.clock?.gameRound ?? null);

  const rows = [...list, ...(next ? [next] : [])];
  const streak = winStreak(list);
  const seat = live.seats.find(seat => seat.playerId === playerId);
  const tier = seat?.tavernTier ?? null;
  const self = name(playerId);
  return <>
    <SeatNotices tier={tier} triples={seat?.triples ?? null} streak={streak} />
    {rows.length > 0 && <details class="playing-disclosure battle-record" data-streak={streak}>
    <summary>战斗记录 · {list.length} 场{streak > 0 && ` · 连胜 ${streak}`}</summary>
    <div class="battle-record-sheet">
      <div class="battle-record-counters">
        {tier !== null && tier >= 1 && tier <= 7
          ? <span class="battle-record-counter is-tier" title={`酒馆 ${tier} 级`}>
            <img src={`${ASSETS}native-tier-${tier}.png`} alt={`酒馆 ${tier} 级`} decoding="async" /></span>
          : <span class="battle-record-counter is-tier is-empty" />}
        <span class="battle-record-counter is-streak" title={`连胜 ${streak} 场`}>
          <img src={`${ASSETS}roster-record-flame.webp`} alt={`连胜 ${streak} 场`} decoding="async" /><b>{streak}</b>
        </span>
      </div>
      <i class="battle-record-divider" aria-hidden="true" />
      <h4>战斗记录</h4>
      <ol class="battle-record-list">{rows.map((battle, index) => <Row key={`${battle.round}:${battle.result}`} battle={battle}
        self={self} name={name} index={index} count={rows.length} />)}</ol>
    </div>
  </details>}</>;
}
