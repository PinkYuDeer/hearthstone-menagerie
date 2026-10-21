// Real-browser acceptance against the same renderer used by live lineups.
// Evaluate in collector-render-preview.html via agent-browser eval -b (base64).
(async () => {
  const captured = new Map(), original = NativeKeywordRenderer.prototype.render;
  NativeKeywordRenderer.prototype.render = function(time, options) {
    if (options?.background && options.effects.reborn) captured.set(options.effects.golden ? 'gold' : 'normal', {
      background: options.background, frameOverlay: options.frameOverlay, rebornOverlay: options.rebornOverlay });
    return original.call(this, time, options);
  };
  ZooCardRenderer.setPaused(true);
  const frames = [...document.querySelectorAll('.entity-frame:has(.entity-native-canvas)')];
  for (const frame of frames) ZooNativeEffects.setState(frame, { visible: true, animate: false });
  const deadline = performance.now() + 15000;
  while (captured.size < 2 && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  NativeKeywordRenderer.prototype.render = original;
  if (captured.size !== 2) throw new Error('Both frame profiles must finish loading');
  const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 330;
  const engine = await NativeKeywordRenderer.create(canvas, { assetBase: '/assets/battlegrounds/native-fx/' });
  const gl = engine.gl, report = { frames: 0, glErrors: [], layers: [], samples: [] }, sheets = [];
  const read = () => { const pixels = new Uint8Array(300 * 330 * 4); gl.readPixels(0, 0, 300, 330, gl.RGBA, gl.UNSIGNED_BYTE, pixels); return pixels; };
  const hash = pixels => pixels.reduce((value, byte) => Math.imul(value ^ byte, 16777619) >>> 0, 2166136261);
  const times = [0, .25, .5, 1.1, 2, 3.5, 5, 6.9, 7.1];
  for (const profile of ['normal', 'gold']) {
    const sheet = document.createElement('canvas'); sheet.width = times.length * 220; sheet.height = 4 * 270;
    const context = sheet.getContext('2d'); context.fillStyle = '#211c16'; context.fillRect(0, 0, sheet.width, sheet.height);
    for (const [row, effect] of ['stealth', 'windfury', 'reborn', 'combined'].entries()) {
      const effects = effect === 'combined' ? { stealth: true, reborn: true } : { [effect]: true };
      effects.golden = profile === 'gold';
      const hashes = [];
      for (let step = 0; step <= 78; step++) {
        const time = step / 10;
        engine.render(time, { effects, ...captured.get(profile) });
        const pixels = read(), value = hash(pixels); hashes.push(value); report.frames++;
        const error = gl.getError(); if (error) report.glErrors.push({ profile, effect, time, error });
      }
      if (new Set(hashes).size < 10) throw new Error(`${profile}/${effect}: animation did not advance`);
      for (const [col, time] of times.entries()) {
        engine.render(time, { effects, ...captured.get(profile) });
        context.drawImage(canvas, col * 220, row * 270 + 25, 220, 242);
        context.fillStyle = '#fff'; context.font = '14px sans-serif'; context.fillText(`${profile} ${effect} ${time}s`, col * 220 + 5, row * 270 + 18);
        report.samples.push({ profile, effect, time, hash: hash(read()) });
      }
    }
    sheets.push({ name: `${profile}-cycle`, image: sheet.toDataURL('image/png').split(',')[1] });
  }
  // Exercise the real transparent shield pass: routing-only mocks cannot catch
  // missing textures or a CommonFX program silently losing its cracks/glow.
  report.shields = [];
  const shieldStates = ['ordinary', 'full', 'cracks-1', 'cracks-2'];
  for (const profile of ['normal', 'gold']) {
    const sheet = document.createElement('canvas'); sheet.width = times.length * 220; sheet.height = shieldStates.length * 270;
    const context = sheet.getContext('2d'); context.fillStyle = '#211c16'; context.fillRect(0, 0, sheet.width, sheet.height);
    const states = [];
    for (const [row, state] of shieldStates.entries()) {
      const effects = { golden: profile === 'gold', divineShield: true, shieldState: state === 'ordinary' ? null : state };
      const hashes = [];
      for (let step = 0; step <= 78; step++) {
        engine.render(step / 10, { effects }); hashes.push(hash(read())); report.frames++;
        const error = gl.getError(); if (error) report.glErrors.push({ profile, effect: state, time: step / 10, error });
      }
      if (new Set(hashes).size < 10) throw new Error(`${profile}/${state}: shield animation did not advance`);
      states.push(hashes); report.shields.push({ profile, state, uniqueFrames: new Set(hashes).size });
      for (const [col, time] of times.entries()) {
        engine.render(time, { effects: {}, ...captured.get(profile) });
        context.drawImage(canvas, col * 220, row * 270 + 25, 220, 242);
        engine.render(time, { effects });
        context.drawImage(canvas, col * 220, row * 270 + 25, 220, 242);
        context.fillStyle = '#fff'; context.font = '14px sans-serif'; context.fillText(`${profile} ${state} ${time}s`, col * 220 + 5, row * 270 + 18);
      }
    }
    for (let a = 0; a < states.length; a++) for (let b = a + 1; b < states.length; b++) {
      if (states[a].every((value, i) => value === states[b][i])) throw new Error(`${profile}: ${shieldStates[a]} and ${shieldStates[b]} are identical`);
    }
    sheets.push({ name: `${profile}-shield-cycle`, image: sheet.toDataURL('image/png').split(',')[1] });
  }
  for (const frame of document.querySelectorAll('.entity-frame[data-native-divine-shield="true"]')) {
    const shield = frame.querySelector('.entity-native-shield-canvas');
    const stats = frame.querySelector('.entity-stats'), backplates = frame.querySelector('.entity-stat-backplates');
    if (!shield) continue; // Only cards that have a shield need the extra layer.
    const shieldZ = Number(getComputedStyle(shield).zIndex), statsZ = Number(getComputedStyle(stats).zIndex), backZ = Number(getComputedStyle(backplates).zIndex);
    if (shield.hidden || shieldZ <= statsZ || shieldZ <= backZ) throw new Error('Shield does not cover both stat layers');
    report.layers.push({ shieldZ, statsZ, backZ });
  }
  if (!report.layers.length) throw new Error('No shield layer was exercised');
  if (report.glErrors.length) throw new Error(JSON.stringify(report.glErrors));
  report.driver = gl.getParameter(gl.RENDERER); report.floatComposite = engine.floatComposite;
  engine.destroy(); return { report, sheets };
})()
