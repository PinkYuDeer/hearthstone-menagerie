import { useEffect, useRef, useState } from 'preact/hooks';
import { reducedMotion } from '../state/dark-gift-motes';

type Counts = { tier: number | null; triples: number | null; streak: number };
type Notice = { label: string; image: string };

export function SeatNotices({ tier, triples, streak }: Counts) {
  const previous = useRef<Counts | null>(null);
  const [queue, setQueue] = useState<Notice[]>([]);
  useEffect(() => {
    const before = previous.current;
    previous.current = { tier, triples, streak };
    if (!before || reducedMotion()) return;
    const items: Notice[] = [];
    if (before.tier !== null && tier !== null && tier > before.tier) {
      items.push({ label: `升至酒馆 ${tier} 级`, image: `native-tier-${tier}.png` });
    }
    if (triples !== null && triples > (before.triples ?? 0)) {
      items.push({ label: `第 ${triples} 次三连`, image: 'roster-record-triple.webp' });
    }
    if (streak >= 2 && streak > before.streak) items.push({ label: `${streak} 连胜`, image: 'roster-record-flame.webp' });
    if (items.length) setQueue(pending => [...pending, ...items]);
  }, [tier, triples, streak]);
  const head = queue[0];
  useEffect(() => {
    if (!head) return;
    const timer = setTimeout(() => setQueue(pending => pending.slice(1)), 2450);
    return () => clearTimeout(timer);
  }, [head]);
  return head ? <span class="seat-notice" key={head.label} role="status">
    <img src={`/assets/battlegrounds/${head.image}`} alt="" />{head.label}
  </span> : null;
}
