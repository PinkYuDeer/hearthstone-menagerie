import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageDisplay, PageRegistration } from '../types';
import '../styles/room-toasts.css';

export interface Toast { id: number; text: string; error: boolean; leaving?: boolean }
interface Snapshot { scope: string; notices: Set<string>; conflicts: number; rows: Map<string, PageRegistration>; animal: string | null }

const SHOW_MS = 4800;
const LEAVE_MS = 250;
let sequence = 0;

function snapshot(display: PageDisplay, rows: PageRegistration[]): Snapshot {
  const viewer = display.viewingAs;
  const own = display.participants.find(person => person.id === viewer.playerId);
  return { scope: `${display.roomId}:${viewer.role}:${viewer.playerId ?? ''}:${display.gameNumber}:${display.stage}`,
    // Demo lessons may omit conflicts; only the judge's page ever lists them.
    notices: new Set(display.playing?.notices ?? []), conflicts: display.resultConflicts?.length ?? 0,
    rows: new Map(rows.map(row => [row.id, row])), animal: own?.animalKey ?? null };
}

/**
 * Workflow bubbles, as the old page raised them when a push changed the room: a new field notice, the viewer's submission
 * confirmed or sent back, a new item for the judge to review, a new result conflict, or the viewer's pick taken by a higher
 * priority. Only changes between two pushes of the same room, viewer, game and stage count; opening the page raises none.
 */
export function workflowToasts(before: Snapshot, after: Snapshot, role: PageDisplay['viewingAs']['role'], stage: string) {
  if (before.scope !== after.scope) return [];
  const out: Omit<Toast, 'id'>[] = [];
  for (const text of after.notices) if (!before.notices.has(text)) out.push({ text, error: false });
  for (const [id, row] of after.rows) {
    const prior = before.rows.get(id);
    if (!prior && role === 'judge' && row.kind === 'review' && row.status === 'required') {
      out.push({ text: `收到新的核对：${row.title}`, error: false });
    }
    if (prior?.status !== 'waiting' || row.status === 'waiting') continue;
    if (row.status === 'completed') out.push({ text: `「${row.title}」已确认`, error: false });
    else out.push({ text: `「${row.title}」已退回，可重新登记`, error: true });
  }
  if (after.conflicts > before.conflicts) out.push({ text: '名次登记与采集结果出现新的冲突，请核对', error: true });
  if (stage === 'pick' && before.animal && !after.animal) out.push({ text: '优先级更高的选手选择了你的动物，请重新选择', error: true });
  return out;
}

export function useRoomToasts(display: PageDisplay | null, rows: PageRegistration[]) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const previous = useRef<Snapshot | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (!display) return;
    const next = snapshot(display, rows);
    const before = previous.current;
    previous.current = next;
    if (!before) return;
    const raised = workflowToasts(before, next, display.viewingAs.role, display.stage).map(toast => ({ ...toast, id: ++sequence }));
    if (!raised.length) return;
    setToasts(list => [...list, ...raised]);
    const later = (ms: number, run: () => void) => {
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        run();
      }, ms);
      timers.current.add(timer);
    };
    const ids = new Set(raised.map(toast => toast.id));
    later(SHOW_MS, () => setToasts(list => list.map(toast => ids.has(toast.id) ? { ...toast, leaving: true } : toast)));
    later(SHOW_MS + LEAVE_MS, () => setToasts(list => list.filter(toast => !ids.has(toast.id))));
  }, [display, rows]);
  return toasts;
}

export function RoomToasts({ toasts }: { toasts: Toast[] }) {
  return <div class="room-toasts" aria-live="polite" aria-atomic="true">
    {toasts.map(toast => <div key={toast.id} class="room-toast" data-error={toast.error || undefined}
      data-leaving={toast.leaving || undefined}>{toast.text}</div>)}
  </div>;
}
