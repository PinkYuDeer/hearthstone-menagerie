import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createReminderAudio, type ReminderAudio, type ReminderState } from '../state/reminder-audio';
import type { PageDisplay, PageRegistration } from '../types';
import { registrationAnchor } from '../registrations/anchor';
import '../styles/work-reminder.css';

const storageKey = 'zoo_room_quiet_reminders';
const retained = 256;
const soundLabels: Partial<Record<ReminderState, string>> = { playing: '声音提醒中', blocked: '声音待开启' };

function readQuiet(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

function saveQuiet(keys: string[]) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(keys.slice(-retained)));
  } catch {
    // A browser may deny storage; the reminder still stops for this page.
  }
}

/** Only what the server marked "必须做" for this viewer rings. The page never decides who must act. */
export function requiredWork(rows: PageRegistration[]) {
  return rows.filter(row => row.status === 'required' && row.command !== null && !row.id.startsWith('roster:'));
}

function reminderKey(display: PageDisplay, row: PageRegistration) {
  const viewer = display.viewingAs;
  return JSON.stringify([display.roomId, display.gameNumber, viewer.role, viewer.playerId, row.id, row.blocking]);
}

export type Attention = 'alert' | 'quiet' | null;
interface ReminderOptions { createAudio?: (onState: (state: ReminderState) => void) => ReminderAudio }

/** One bell per page: unlocked by the first trusted gesture, silenced on page hide. */
export function useWorkReminder(display: PageDisplay | null, rows: PageRegistration[], options: ReminderOptions = {}) {
  const [sound, setSound] = useState<ReminderState>('idle');
  const [quiet, setQuiet] = useState(readQuiet);
  const audio = useRef<ReminderAudio | null>(null);
  const work = useMemo(() => display ? requiredWork(rows) : [], [display, rows]);
  const keys = display ? work.map(row => reminderKey(display, row)) : [];
  const audible = keys.filter(key => !quiet.includes(key)).length;
  useEffect(() => {
    const bell = (options.createAudio ?? createReminderAudio)(setSound);
    audio.current = bell;
    const unlock = () => bell.unlock();
    const key = (event: KeyboardEvent) => {
      if (!event.repeat) bell.unlock();
    };
    const hide = () => bell.update(false);
    document.addEventListener('pointerdown', unlock, { capture: true });
    document.addEventListener('keydown', key, { capture: true });
    window.addEventListener('pagehide', hide);
    return () => {
      document.removeEventListener('pointerdown', unlock, { capture: true });
      document.removeEventListener('keydown', key, { capture: true });
      window.removeEventListener('pagehide', hide);
      bell.destroy();
      audio.current = null;
    };
  }, []);
  useEffect(() => {
    audio.current?.update(audible > 0);
  }, [audible]);
  function acknowledge() {
    const next = [...quiet.filter(key => !keys.includes(key)), ...keys];
    saveQuiet(next);
    setQuiet(next);
    audio.current?.update(false);
  }
  const attention: Attention = !work.length ? null : audible ? 'alert' : 'quiet';
  return { work, attention, sound, acknowledge, enableSound: () => audio.current?.unlock() };
}

function jumpTo(row: PageRegistration) {
  const card = document.getElementById(registrationAnchor(row.id)) as HTMLDetailsElement | null;
  if (card?.tagName !== 'DETAILS') return;
  card.open = true;
  card.scrollIntoView?.({ block: 'center' });
  card.querySelector('summary')?.focus({ preventScroll: true });
}

interface ReminderProps {
  display: PageDisplay;
  reminder: ReturnType<typeof useWorkReminder>;
}

export function WorkReminder({ display, reminder }: ReminderProps) {
  const { work, attention, sound, acknowledge, enableSound } = reminder;
  if (!attention) return null;
  const judge = display.viewingAs.role === 'judge';
  const quiet = attention === 'quiet';
  const titles = work.slice(0, 3).map(row => row.title).join('；');
  const more = work.length > 3 ? ` 等 ${work.length} 项` : '';
  return <aside class="work-reminder" data-quiet={quiet || undefined} role={quiet ? 'status' : 'alert'} aria-label="待处理提醒">
    <span class="work-reminder-icon" aria-hidden="true">!</span>
    <div>
      <strong>{judge ? '裁判有待处理事项' : '需要你处理'} · {work.length} 项
        {!quiet && soundLabels[sound] && <span class="work-reminder-sound">{soundLabels[sound]}</span>}
      </strong>
      <p>{titles}{more}。</p>
      <p>{quiet ? '提醒已停止，仍可继续处理。' : '请处理下方登记；点击已知晓可停止闪烁与声音提醒，事项仍待处理。'}</p>
    </div>
    <div class="work-reminder-actions">
      <button type="button" class="work-reminder-go" onClick={() => jumpTo(work[0])}>前往处理</button>
      {!quiet && sound === 'blocked' && <button type="button" class="work-reminder-sound-on" onClick={enableSound}>开启声音</button>}
      {!quiet && <button type="button" class="work-reminder-ack" onClick={acknowledge}>已知晓</button>}
    </div>
  </aside>;
}
