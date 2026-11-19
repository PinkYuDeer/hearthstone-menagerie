/* A quiet, locally synthesized bell. No downloads or remote audio requests. */
export type ReminderState = 'idle' | 'playing' | 'blocked' | 'unavailable';
export interface ReminderAudio {
  update: (active: boolean) => void;
  unlock: () => void;
  destroy: () => void;
  readonly state: ReminderState;
}

type AudioConstructor = new () => AudioContext;
interface Note { oscillator: OscillatorNode; gain: GainNode }
const tones = [523.25, 659.25, 783.99];
const repeatMs = 6500;

function audioConstructor(): AudioConstructor | undefined {
  const scope = window as unknown as { AudioContext?: AudioConstructor; webkitAudioContext?: AudioConstructor };
  return scope.AudioContext ?? scope.webkitAudioContext;
}

export function createReminderAudio(onState: (state: ReminderState) => void = () => undefined): ReminderAudio {
  let context: AudioContext | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false;
  let destroyed = false;
  let state: ReminderState = 'idle';
  const notes = new Set<Note>();
  const publish = (next: ReminderState) => {
    if (state === next) return;
    state = next;
    onState(next);
  };
  function release({ oscillator, gain }: Note) {
    oscillator.disconnect();
    gain.disconnect();
  }
  function stopNotes() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    for (const note of notes) {
      try {
        note.oscillator.stop();
      } catch {
        // A note that already ended cannot be stopped twice.
      }
      release(note);
    }
    notes.clear();
  }
  function ring(audio: AudioContext) {
    const start = audio.currentTime + .025;
    tones.forEach((frequency, index) => {
      // A soft fundamental and faint second harmonic give the bell its warmth.
      for (const harmonic of [1, 2]) {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const begin = start + index * .19;
        const end = begin + .72;
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency * harmonic;
        gain.gain.setValueAtTime(.0001, begin);
        gain.gain.exponentialRampToValueAtTime(harmonic === 1 ? .055 : .008, begin + .02);
        gain.gain.exponentialRampToValueAtTime(.0001, end);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        const note = { oscillator, gain };
        notes.add(note);
        oscillator.onended = () => {
          notes.delete(note);
          release(note);
        };
        oscillator.start(begin);
        oscillator.stop(end + .02);
      }
    });
  }
  function loop() {
    if (destroyed || !active) return;
    if (!context || context.state !== 'running') {
      publish('blocked');
      return;
    }
    publish('playing');
    if (timer !== null) return;
    ring(context);
    timer = setTimeout(() => {
      timer = null;
      loop();
    }, repeatMs);
  }
  function unlock() {
    if (destroyed) return;
    const Audio = audioConstructor();
    if (!Audio) {
      if (active) publish('unavailable');
      return;
    }
    try {
      if (!context) {
        const created = new Audio();
        context = created;
        created.addEventListener('statechange', () => {
          if (destroyed || !active) return;
          if (created.state !== 'running') stopNotes();
          loop();
        });
      }
      if (context.state === 'running') {
        loop();
        return;
      }
      if (active) publish('blocked');
      // Some browsers defer this promise until the next trusted click or key press.
      Promise.resolve(context.resume()).then(loop).catch(() => {
        if (active) publish('blocked');
      });
    } catch {
      if (active) publish('unavailable');
    }
  }
  return {
    update(value) {
      active = value;
      if (!active) {
        stopNotes();
        publish('idle');
        return;
      }
      unlock();
    },
    unlock,
    destroy() {
      destroyed = true;
      active = false;
      stopNotes();
      context?.close().catch(() => undefined);
      publish('idle');
    },
    get state() {
      return state;
    },
  };
}
