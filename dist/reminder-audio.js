/* A quiet, locally synthesized bell. No downloads or remote audio requests. */
'use strict';
window.createZooReminderAudio = function ({onState = () => {}} = {}) {
  let context = null, timer = null, active = false, destroyed = false, state = 'idle';
  const notes = new Set();
  const publish = next => { if (state !== next) { state = next; onState(next); } };
  function stopNotes() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    for (const {oscillator, gain} of notes) {
      try { oscillator.stop(); } catch {}
      oscillator.disconnect(); gain.disconnect();
    }
    notes.clear();
  }
  function ring() {
    const start = context.currentTime + .025;
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      // A soft fundamental and faint second harmonic give the bell its warmth.
      [1, 2].forEach(harmonic => {
        const oscillator = context.createOscillator(), gain = context.createGain();
        const begin = start + index * .19, end = begin + .72;
        oscillator.type = 'sine'; oscillator.frequency.value = frequency * harmonic;
        gain.gain.setValueAtTime(.0001, begin);
        gain.gain.exponentialRampToValueAtTime(harmonic === 1 ? .055 : .008, begin + .02);
        gain.gain.exponentialRampToValueAtTime(.0001, end);
        oscillator.connect(gain); gain.connect(context.destination);
        const note = {oscillator, gain}; notes.add(note);
        oscillator.onended = () => { notes.delete(note); oscillator.disconnect(); gain.disconnect(); };
        oscillator.start(begin); oscillator.stop(end + .02);
      });
    });
  }
  function startLoop() {
    if (destroyed || !active) return;
    if (!context || context.state !== 'running') { publish('blocked'); return; }
    publish('playing');
    if (timer !== null) return;
    ring();
    timer = setTimeout(() => { timer = null; startLoop(); }, 6500);
  }
  function unlock() {
    if (destroyed) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) { if (active) publish('unavailable'); return; }
    try {
      if (!context) {
        context = new Audio();
        context.addEventListener('statechange', () => {
          if (destroyed || !active) return;
          if (context.state !== 'running') stopNotes();
          startLoop();
        });
      }
      if (context.state === 'running') { startLoop(); return; }
      if (active) publish('blocked');
      // Some browsers defer this promise until the next trusted click/keypress.
      Promise.resolve(context.resume()).then(startLoop).catch(() => { if (active) publish('blocked'); });
    } catch { if (active) publish('unavailable'); }
  }
  return {
    update(value) {
      active = !!value;
      if (!active) { stopNotes(); publish('idle'); return; }
      unlock();
    },
    unlock,
    destroy() { destroyed = true; active = false; stopNotes(); context?.close().catch(() => {}); publish('idle'); },
    get state() { return state; },
  };
};
