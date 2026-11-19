import { useEffect, useRef, useState } from 'preact/hooks';
import '../styles/koi-roll.css';

type Roll = { id: string; dice: number[] };
const TICK_MS = 90;
const TICKS = 12;
const LINGER_MS = 2200;

const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** A spinning face before the server's dice land; the sequence follows the roll id so every viewer sees the same spin. */
function spin(roll: Roll, tick: number, index: number) {
  const seed = roll.id.charCodeAt((tick + index) % roll.id.length) || tick;
  return (tick * (index + 3) + seed) % 6 + 1;
}

/**
 * The old full-screen "锦鲤掷骰": when the server locks a new public roll while this page is open, every viewer watches the dice
 * tumble and land on the locked faces. Rolls already present when the page opened do not replay. The page shows the faces only;
 * the score they give stays in the published score sheet.
 */
export function KoiRoll({ rolls }: { rolls: Roll[] }) {
  const seen = useRef<Set<string> | null>(null);
  const [current, setCurrent] = useState<{ roll: Roll; tick: number } | null>(null);
  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(rolls.map(roll => roll.id));
      return;
    }
    const fresh = rolls.find(roll => !seen.current!.has(roll.id) && roll.dice.length === 2);
    for (const roll of rolls) seen.current.add(roll.id);
    if (fresh) setCurrent({ roll: fresh, tick: reduced() ? TICKS : 0 });
  }, [rolls]);
  useEffect(() => {
    if (!current) return;
    const timer = current.tick < TICKS ? setTimeout(() => setCurrent({ ...current, tick: current.tick + 1 }), TICK_MS)
      : setTimeout(() => setCurrent(null), LINGER_MS);
    return () => clearTimeout(timer);
  }, [current]);
  if (!current) return null;
  const { roll, tick } = current;
  const done = tick >= TICKS;
  return <div class="koi-roll-overlay" role="status" aria-live="polite" data-complete={done || undefined}>
    <div class="koi-roll-card">
      <p class="koi-roll-kicker">SERVER ROLL · 好运来</p>
      <h2>锦鲤掷骰</h2>
      <p class="koi-roll-caption">赛后服务器公开投掷，所有玩家同步观看</p>
      <div class="koi-roll-dice">{roll.dice.map((die, index) => <span key={index} class="koi-die" data-final={done || undefined}>
        {done ? die : spin(roll, tick, index)}</span>)}</div>
      <p class="koi-roll-result">{done ? `骰点 ${roll.dice.join('、')} · 已由服务器锁定，计分见本局成绩` : '骰子滚动中…'}</p>
    </div>
  </div>;
}
