import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createHash } from 'node:crypto';

const source = readFileSync(new URL('../../dist/js/battlegrounds-native-effects.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../dist/css/live-dev.css', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('hand lock assets retain three original meshes, resolved source curves and verified cached overlays', () => {
  const base = new URL('../../dist/assets/battlegrounds/', import.meta.url);
  const data = JSON.parse(readFileSync(new URL('native-fx/native-keywords.json', base), 'utf8'));
  const registration = JSON.parse(readFileSync(new URL('hand-lock-registration.json', base), 'utf8'));
  assert.equal(data.HandLock.length, 3);
  assert.equal(data.handlock_source.tag_id, 2798);
  assert.equal(data.handlock_source.spell_type, 229);
  assert.equal(data.handlock_source.wire_bit, 65536);
  assert.ok(data.HandLock.every(node => node.mesh_name === 'Chain_Mesh' && node.triangles.length > 0));
  const birth = data.handlock_clips['lock-birth'];
  assert.ok(birth.duration > 1 && birth.bindings.every(binding => binding.resolved_path && binding.resolved_property));
  for (const file of registration.files) {
    const bytes = readFileSync(new URL(file.name, base));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    assert.equal(bytes.length, file.bytes);
  }
  assert.equal(registration.duration_ms, 10000);
  assert.equal(registration.frames, 240);
  assert.equal(registration.fps, 24);
  const animation = readFileSync(new URL('client-hand-lock.webp', base)), durations = [];
  for (let offset = 12; offset + 8 <= animation.length;) {
    const size = animation.readUInt32LE(offset + 4);
    if (animation.toString('ascii', offset, offset + 4) === 'ANMF') durations.push(animation.readUIntLE(offset + 20, 3));
    offset += 8 + size + (size & 1);
  }
  assert.equal(durations.length, registration.frames, 'encoded frames must match the source samples');
  assert.ok(durations.every(ms => ms === 41 || ms === 42), 'chains retain 24fps timing instead of the previous 125ms steps');
  assert.equal(durations.reduce((sum, ms) => sum + ms, 0), registration.duration_ms, 'rounding must not slow the source cycle');
});

test('Reborn retains all native shards and samples their seven-second motion and fresnel pulses', () => {
  const data = JSON.parse(readFileSync(new URL('../../dist/assets/battlegrounds/native-fx/native-keywords.json', import.meta.url), 'utf8'));
  const runtime = readFileSync(new URL('../../dist/js/native-keyword-renderer.js', import.meta.url), 'utf8');
  const context = createContext({ document: {}, location: { href: 'http://preview.test/' } });
  runInContext(runtime.replace('globalThis.NativeKeywordRenderer=NativeKeywordRenderer;', 'globalThis.sample=streamedValue;globalThis.origin=particleOrigin;'), context);
  const clip = data.reborn_clip;
  assert.equal(data.Reborn.length, 19, 'two edge layers and seventeen original fragments');
  assert.equal(clip.duration, 7);
  assert.ok(clip.bindings.every(binding => binding.resolved_path && binding.resolved_property));
  for (const property of ['localEulerAnglesRaw', '_FresnelWidth', '_Intensity']) {
    const channels = clip.bindings.filter(binding => binding.resolved_property === property).flatMap(binding =>
      Array.from({ length: binding.channel_count }, (_, i) => binding.channel_start + i));
    assert.ok(channels.some(channel => context.sample(clip, channel, .37) !== context.sample(clip, channel, 2)), `${property} must animate`);
    for (const channel of channels) assert.ok(Math.abs(context.sample(clip, channel, .37) - context.sample(clip, channel, 7.37)) < 1e-6, 'native loop repeats');
  }
  assert.equal(data.Reborn.filter(node => node.material.name === 'FX_Fresnel_Reborn_Interior').length, 10);
  assert.equal(data.web_projection, undefined, 'source actor coordinates must not be stretched to alpha bounds');
  for (const node of data.Reborn.slice(2)) {
    const facing = node.triangles.map(([a, b, c]) => {
      const p = node.local_positions, u = p[b].map((v, i) => v - p[a][i]), v = p[c].map((n, i) => n - p[a][i]);
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      return normal.reduce((sum, n, i) => sum + n * (node.normals[a][i] + node.normals[b][i] + node.normals[c][i]), 0);
    });
    // A few source slivers have smoothed normals across a seam; the aggregate
    // orientation detects a reversed OBJ export without rewriting those faces.
    assert.ok(facing.filter(value => value >= -1e-8).length / facing.length > .95, `${node.mesh_name}: reversed winding`);
    assert.ok(facing.reduce((sum, value) => sum + value, 0) > 0);
  }
  const particle = data.darkgift_particle;
  assert.equal(particle.modules.ShapeModule.type, 10, 'native source uses a filled Circle, not the dormant mesh');
  assert.deepEqual(Array.from(context.origin(particle, 0, 0)), particle.emitter_center, 'disk includes its center');
  const center = context.origin(particle, 0, 0), edge = context.origin(particle, 1, 0), halfArea = context.origin(particle, .5, 0);
  assert.ok(Math.abs((halfArea[0] - center[0]) / (edge[0] - center[0]) - Math.SQRT1_2) < 1e-7, 'disk radius is area-uniform');
  const texture = data.Windfury[0].material.textures._MainTex.file;
  assert.equal(data.texture_settings[texture].m_WrapU, 1, 'native wind sweep must clamp instead of repeating several times per clip');
});

test('native composition preserves frame and premium leaves between the keyword passes', () => {
  const runtime = readFileSync(new URL('../../dist/js/native-keyword-renderer.js', import.meta.url), 'utf8');
  const context = createContext({ document: {}, location: { href: 'http://preview.test/' } });
  runInContext(runtime, context);
  const engine = Object.create(context.NativeKeywordRenderer.prototype), order = [];
  Object.assign(engine, { assets: { data: {} }, canvas: { width: 300, height: 330 }, compositeSize: [300, 330],
    gl: new Proxy({}, { get: (_, name) => name === 'isContextLost' ? () => false : () => {} }),
    uniforms: {}, lighting: [1, 1, 1], supportedEffects: [],
    draws: { Stealth: ['cloud', 'shadow'], Reborn: ['edge', 'underlay', 'shards'], Windfury: ['wind-1', 'wind-2'] },
    drawSurface: name => order.push(name), draw: name => order.push(name) });
  engine.render(1.1, { effects: { stealth: true, reborn: true, windfury: true }, background: {}, frameOverlay: {}, rebornOverlay: {} });
  assert.deepEqual(order, ['background', 'shadow', 'cloud', 'frameOverlay', 'underlay', 'edge', 'shards', 'rebornOverlay', 'wind-1', 'wind-2']);
});

function fixture({ fail = false, failShield = false, empowered = false } = {}) {
  const draws = [], loadedImages = [], tasks = new Map(), listeners = new Map(), canvasListeners = new Map(); let created = 0, destroyed = 0, id = 0;
  class Node {
    constructor() { this.attributes = new Map(); this.children = []; this.hidden = false; this.style = {}; this.copies = []; }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    append(node) { this.children.push(node); node.parent = this; }
    remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
    getBoundingClientRect() { return { left: 100, top: 100, width: 109.4, height: 144.4 }; }
    getContext() { return { scale() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      drawImage: image => this.copies.push({ image, render: draws.at(-1) }), clearRect() {} }; }
    addEventListener(kind, handler) { canvasListeners.set(kind, handler); }
  }
  const engine = { supportedEffects: ['stealth', 'windfury', 'reborn', 'divineShield', 'darkGift', 'timewarp'],
    render(time, options) { if (fail || failShield && (options.effects.divineShield || options.effects.shieldState)) throw new Error('context lost'); draws.push({ time, ...options }); },
    destroy() { destroyed++; } };
  if (empowered) engine.supportedEffects.push('empoweredShield');
  const document = { hidden: false, createElement: () => new Node() };
  const context = createContext({ document, URL, location: { href: 'http://preview.test/live-dev.html', origin: 'http://preview.test' },
    Image: class { constructor() { this.naturalWidth = this.naturalHeight = 256; } set src(value) { this.url = value; loadedImages.push(value); Promise.resolve().then(() => this.onload()); } },
    getComputedStyle: node => node.style,
    NativeKeywordRenderer: { async create() { created++; return engine; } },
    requestAnimationFrame(callback) { const next = ++id; tasks.set(next, callback); return next; },
    cancelAnimationFrame(key) { tasks.delete(key); }, addEventListener: (kind, handler) => listeners.set(kind, handler),
  });
  runInContext(source, context);
  const frame = () => {
    const node = new Node(), portrait = new Node(), art = new Node(), shell = new Node(), ornaments = new Node(), stats = new Node(), fallback = new Node();
    art.setAttribute('src', '/assets/battlegrounds/art/BG35_814.jpg');
    portrait.querySelector = () => art; portrait.style.maskImage = 'url("http://preview.test/assets/battlegrounds/client-portrait-mask.png")';
    shell.style.backgroundImage = 'url("http://preview.test/assets/battlegrounds/client-frame.png")';
    ornaments.style.backgroundImage = 'url("http://preview.test/assets/battlegrounds/native-idle-frame-gold-ornaments.png")';
    stats.style.backgroundImage = 'url("http://preview.test/assets/battlegrounds/client-stats.png")';
    node.querySelector = key => ({ '.entity-portrait': portrait, '.entity-shell': shell, '.entity-gold-ornaments': ornaments, '.entity-stat-backplates': stats })[key];
    node.querySelectorAll = () => [fallback];
    fallback.setAttribute('data-native-effect-kind', 'stealth');
    fallback.setAttribute('data-static-src', '/assets/battlegrounds/client-stealth.png');
    fallback.setAttribute('data-animated-src', '/assets/battlegrounds/client-stealth.webp');
    return { node, fallback };
  };
  return { api: context.ZooNativeEffects, document, tasks, draws, loadedImages, frame, listeners, canvasListeners,
    get created() { return created; }, get destroyed() { return destroyed; },
    tick(time) { const callbacks = [...tasks.values()]; tasks.clear(); callbacks.forEach(callback => callback(time)); } };
}

test('shield compositing uses a transparent layer above stat gems and numbers while other effects stay below', async () => {
  const f = fixture(), { node } = f.frame();
  f.api.register(node, { golden: true, stealth: true, divineShield: true, reborn: true, windfury: true, darkGifts: ['gift'] });
  f.api.setState(node, { visible: true, animate: true }); await settle();
  assert.equal(node.getAttribute('data-native-base'), 'true');
  assert.equal(node.getAttribute('data-native-divine-shield'), 'true');
  assert.ok(f.loadedImages.includes('/assets/battlegrounds/client-frame.png'));
  assert.ok(!f.loadedImages.includes('/assets/battlegrounds/client-stats.png'), 'stat gems must never enter the effect background');
  assert.equal(f.created, 1, 'both output layers share one GPU engine');
  assert.equal(f.draws.length, 2);
  const [base, shield] = f.draws;
  assert.equal(base.effects.divineShield, false); assert.equal(base.effects.shieldState, null);
  for (const effect of ['stealth', 'reborn', 'windfury']) assert.equal(base.effects[effect], true);
  assert.ok(base.background, 'portrait stays in the base pass');
  assert.ok(base.frameOverlay, 'the frame must be composited after Stealth');
  assert.ok(base.rebornOverlay, 'premium foreground leaves must be composited after Reborn');
  const sources = surface => surface.copies.map(copy => copy.image).map(image => image.url);
  assert.ok(!sources(base.background).includes('/assets/battlegrounds/client-frame.png'), 'Stealth must never shade the frame');
  assert.deepEqual(sources(base.frameOverlay), ['/assets/battlegrounds/client-frame.png']);
  assert.deepEqual(sources(base.rebornOverlay), ['/assets/battlegrounds/native-idle-frame-gold-ornaments.png']);
  assert.notEqual(base.frameOverlay, base.background);
  assert.notEqual(base.rebornOverlay, base.frameOverlay);
  assert.equal(shield.effects.divineShield, true); assert.equal(shield.effects.golden, true);
  for (const effect of ['stealth', 'reborn', 'windfury', 'darkGifts']) assert.equal(shield.effects[effect], undefined);
  assert.equal(shield.background, undefined, 'shield pass must remain transparent around its own pixels');
  assert.equal(base.time, shield.time, 'both passes sample the same animation time');
  const [baseCanvas, shieldCanvas] = node.children;
  assert.equal(baseCanvas.className, 'entity-native-canvas');
  assert.equal(shieldCanvas.className, 'entity-native-canvas entity-native-shield-canvas');
  assert.equal(baseCanvas.copies[0].render, base); assert.equal(shieldCanvas.copies[0].render, shield);
  assert.equal(baseCanvas.copies[0].image, shieldCanvas.copies[0].image, 'both copies come from the shared GPU canvas');
  assert.ok(node.children.every(canvas => !canvas.hidden));
  const layer = selector => Number([...styles.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors, declarations]) => selectors.split(',').map(value => value.trim()).includes(selector) && /z-index:/.test(declarations))
    .at(-1)?.[2].match(/z-index:(\d+)/)?.[1]);
  for (const stats of ['.entity-stat-backplates', '.entity-stats']) {
    assert.ok(layer('.entity-native-canvas') < layer(stats));
    assert.ok(layer('.entity-native-shield-canvas') > layer(stats));
    assert.ok(layer('.effect-divine-shield') > layer(stats), 'fallback shields obey the same layering');
  }
  assert.ok(layer('.effect-stealth') < layer('.entity-shell'), 'fallback Stealth stays underneath the frame');
  assert.ok(layer('.entity-shell') < layer('.effect-reborn'));
  assert.ok(layer('.effect-reborn') < layer('.entity-gold-ornaments'), 'only foreground leaves cover Reborn');
  assert.ok(layer('.entity-gold-ornaments') < layer('.entity-stat-backplates'));
  f.api.destroy();
});

test('native effects lazily share one GPU context, throttle visible work and stop hidden/reduced motion', async () => {
  const f = fixture(), first = f.frame(), second = f.frame();
  for (const { node } of [first, second]) f.api.register(node, { stealth: true });
  assert.equal(f.created, 0, 'registering offscreen cards never allocates GPU resources');
  for (const { node } of [first, second]) f.api.setState(node, { visible: true, animate: true });
  await settle();
  assert.equal(f.created, 1); assert.equal(f.draws.length, 2);
  assert.equal(first.node.children.length, 1); assert.equal(second.node.children.length, 1, 'cards without shields need no overlay or second GPU pass');
  assert.equal(first.node.getAttribute('data-native-base'), 'true');
  assert.equal(first.fallback.getAttribute('src'), '/assets/battlegrounds/client-stealth.png', 'hidden fallback no longer decodes WebP');
  assert.equal(f.tasks.size, 1, 'all cards share one animation clock');
  f.tick(0); const initial = f.draws.length; f.tick(20); assert.equal(f.draws.length, initial);
  f.tick(50); assert.equal(f.draws.length, initial + 2);
  f.api.setState(first.node, { visible: false, animate: false });
  f.api.setState(second.node, { visible: true, animate: false });
  assert.equal(f.tasks.size, 0, 'reduced motion preserves the native still without a running clock');
  assert.equal(second.node.children[0].hidden, false);
  f.api.setState(second.node, { visible: true, animate: true }); assert.equal(f.tasks.size, 1);
  f.document.hidden = true; f.api.setState(second.node, { visible: false, animate: false }); assert.equal(f.tasks.size, 0);
  f.api.release(first.node); f.api.release(second.node);
  assert.equal(first.node.getAttribute('data-native-base'), 'false'); assert.equal(first.node.children.length, 0);
  f.api.destroy(); await settle(); assert.equal(f.destroyed, 1);
});

test('newly visible Reborn starts at birth and resumes without advancing while paused or offscreen', async () => {
  const f = fixture(), first = f.frame(), second = f.frame();
  for (const { node } of [first, second]) f.api.register(node, { reborn: true });
  f.api.setState(first.node, { visible: true, animate: true }); await settle();
  f.tick(1000); f.tick(4500);
  assert.equal(f.draws.at(-1).time, 3.5);
  f.api.setState(second.node, { visible: true, animate: true }); await settle();
  assert.equal(f.draws.at(-1).time, 0, 'second card is born after the shared RAF was already running');
  f.tick(5000); assert.equal(f.draws.at(-1).time, 0, 'first tick cannot jump to the other card phase');
  f.tick(5250); assert.equal(f.draws.at(-1).time, .25);
  f.api.setState(second.node, { visible: false, animate: false }); f.tick(12000);
  f.api.setState(second.node, { visible: true, animate: true });
  f.tick(13000); assert.equal(f.draws.at(-1).time, .25, 'offscreen duration is excluded');
  f.tick(13250); assert.equal(f.draws.at(-1).time, .5);
  f.api.setState(second.node, { visible: true, animate: false }); f.tick(19000);
  f.api.setState(second.node, { visible: true, animate: true });
  f.tick(19500); assert.equal(f.draws.at(-1).time, .5, 'pause/resume retains the exact intermediate pose');
  f.api.destroy();
});

test('reduced-motion Windfury still does not skip the birth of a combined Reborn effect', async () => {
  const f = fixture(), { node } = f.frame();
  f.api.register(node, { reborn: true, windfury: true });
  f.api.setState(node, { visible: true, animate: false }); await settle();
  assert.equal(f.draws.at(-1).time, 0);
  assert.equal(f.draws.at(-1).windTimeSeconds, 1.1, 'only the otherwise empty wind birth frame uses a visible still');
  f.api.setState(node, { visible: true, animate: true }); f.tick(5000);
  assert.equal(f.draws.at(-1).time, 0, 'both effects resume their own birth animation');
  assert.equal(f.draws.at(-1).windTimeSeconds, undefined);
  f.api.destroy();
});

test('native context failures restore the complete DOM fallback and do not leave a drawing loop', async () => {
  const f = fixture({ fail: true }), { node, fallback } = f.frame();
  f.api.register(node, { stealth: true }); f.api.setState(node, { visible: true, animate: true }); await settle();
  assert.equal(node.getAttribute('data-native-base'), 'false');
  assert.equal(node.getAttribute('data-native-stealth'), 'false');
  assert.equal(node.children[0].hidden, true); assert.equal(f.tasks.size, 0);
  assert.equal(fallback.getAttribute('src'), '/assets/battlegrounds/client-stealth.webp');
});

test('shield-only cards keep a cached base while pause, hidden state and release cover both layers', async () => {
  const f = fixture(), { node, fallback } = f.frame();
  fallback.setAttribute('data-native-effect-kind', 'divine-shield');
  f.api.register(node, { divineShield: true }); f.api.setState(node, { visible: true, animate: true }); await settle();
  assert.equal(f.draws.length, 2);
  f.tick(0); f.tick(50);
  assert.equal(f.draws.filter(draw => draw.background).length, 1, 'an unchanged portrait/frame is copied only once');
  assert.equal(f.draws.length, 4, 'only the shield needs a GPU pass on subsequent ticks');
  f.api.setState(node, { visible: true, animate: false });
  assert.equal(f.tasks.size, 0); assert.equal(f.draws.at(-1).time, .05, 'pause retains the current shield pose');
  assert.ok(node.children.every(canvas => !canvas.hidden), 'both paused layers remain visible');
  const pausedDraws = f.draws.length;
  f.api.setState(node, { visible: false, animate: false }); f.tick(1000);
  assert.equal(f.draws.length, pausedDraws, 'hidden cards do no GPU work');
  f.api.setState(node, { visible: true, animate: true });
  assert.equal(f.tasks.size, 1); assert.equal(f.draws.at(-1).time, .05);
  f.document.hidden = true; f.tick(1050);
  assert.equal(f.tasks.size, 0, 'a hidden document cancels the shared clock');
  f.api.release(node);
  assert.equal(node.children.length, 0, 'release removes the base and shield canvases');
  assert.equal(node.getAttribute('data-native-base'), 'false'); assert.equal(node.getAttribute('data-native-divine-shield'), 'false');
  assert.equal(f.tasks.size, 0);
});

test('failure in the shield pass restores both DOM layers without presenting a partial native frame', async () => {
  const f = fixture({ failShield: true }), { node, fallback } = f.frame();
  fallback.setAttribute('data-native-effect-kind', 'divine-shield');
  f.api.register(node, { stealth: true, divineShield: true }); f.api.setState(node, { visible: true, animate: true }); await settle();
  assert.equal(f.draws.length, 1, 'the base succeeded before the shield pass failed');
  assert.equal(node.getAttribute('data-native-base'), 'false'); assert.equal(node.getAttribute('data-native-divine-shield'), 'false');
  assert.equal(node.children.length, 2); assert.ok(node.children.every(canvas => canvas.hidden));
  assert.equal(f.tasks.size, 0); assert.equal(fallback.getAttribute('src'), '/assets/battlegrounds/client-stealth.webp');
  f.api.release(node); assert.equal(node.children.length, 0);
});

test('leaving during asynchronous native setup cannot mount stale canvases or destroy a bfcache page', async () => {
  const f = fixture(), { node } = f.frame();
  f.api.register(node, { stealth: true, divineShield: true }); f.api.setState(node, { visible: true, animate: true }); f.api.release(node);
  await settle(); assert.equal(f.draws.length, 0); assert.equal(node.children.length, 0); assert.equal(f.tasks.size, 0);
  f.listeners.get('pagehide')({ persisted: true }); assert.equal(f.destroyed, 0);
});

test('a silent native context loss restores every mounted card and cancels the shared drawing clock', async () => {
  const f = fixture(), cards = [f.frame(), f.frame()];
  for (const { node } of cards) { f.api.register(node, { divineShield: true }); f.api.setState(node, { visible: true, animate: true }); }
  await settle(); assert.equal(f.tasks.size, 1);
  f.canvasListeners.get('webglcontextlost')();
  assert.equal(f.tasks.size, 0);
  for (const { node } of cards) {
    assert.equal(node.getAttribute('data-native-base'), 'false'); assert.equal(node.getAttribute('data-native-divine-shield'), 'false');
    assert.equal(node.children.length, 2); assert.ok(node.children.every(canvas => canvas.hidden));
  }
});

test('an empowered shield replaces its fallback only when the renderer supports its actual state', async () => {
  for (const empowered of [false, true]) for (const shieldState of ['full', 'cracks-1', 'cracks-2']) {
    const f = fixture({ empowered }), { node, fallback } = f.frame();
    fallback.setAttribute('data-native-effect-kind', 'divine-shield');
    f.api.register(node, { divineShield: true, shieldState });
    f.api.setState(node, { visible: true, animate: true }); await settle();
    assert.equal(node.getAttribute('data-native-divine-shield'), empowered ? 'true' : null);
    assert.equal(f.draws[0].effects.shieldState, null, 'empowered shields never leak into the base pass');
    assert.equal(f.draws[0].effects.divineShield, false);
    assert.equal(f.draws.length, empowered ? 2 : 1, 'unsupported shields retain their fallback without an extra GPU pass');
    assert.equal(node.children.length, empowered ? 2 : 1);
    if (empowered) {
      assert.equal(f.draws[1].effects.shieldState, shieldState, 'damage stage reaches the overlay without becoming an ordinary shield');
      assert.equal(f.draws[1].background, undefined);
    }
    f.api.destroy();
  }
});


test('timewarped state comes only from its observed tag or compact bit, never its name or alternate text', () => {
  const runtime=readFileSync(new URL('../../dist/js/collector-card-renderer.js', import.meta.url),'utf8');
  const context=createContext({ document: { addEventListener() {} } });runInContext(runtime,context);
  const kinds=card=>Array.from(context.ZooCardRenderer.cardKeywords(card),keyword=>keyword[0]);
  assert.deepEqual(kinds({ keywordFlags:'8000' }),['timewarp']);
  assert.deepEqual(kinds({ tags:{BACON_TIMEWARPED:1} }),['timewarp']);
  assert.deepEqual(kinds({ tags:{4503:1} }),['timewarp']);
  assert.deepEqual(kinds({ keywordFlags:'8008' }),['windfury','timewarp']);
  assert.deepEqual(kinds({ keywordFlags:'0', tags:{BACON_TIMEWARPED:1} }),[],'current compact zero wins');
  assert.deepEqual(kinds({ name:'时空扭曲随从',cardId:'BG34_Giant_590',tags:{HAS_TIMEWARPED_TAVERN_ALT_TEXT:1} }),[]);
  assert.deepEqual(kinds({ tags:{BACON_TIMEWARPED:0} }),[]);
  assert.deepEqual(kinds({ darkGifts:['BG34_Reward_001'] }),['dark-gift'],'appending a keyword must not redirect linked gifts to timewarp');
});

test('timewarp replays source emitter geometry and finite deterministic particle lifetimes', () => {
  const data=JSON.parse(readFileSync(new URL('../../dist/assets/battlegrounds/native-fx/native-keywords.json',import.meta.url),'utf8'));
  const runtime=readFileSync(new URL('../../dist/js/native-keyword-renderer.js',import.meta.url),'utf8');
  const context=createContext({document:{},location:{href:'http://preview.test/'}});
  runInContext(runtime.replace('globalThis.NativeKeywordRenderer=NativeKeywordRenderer;', 'globalThis.sample=timewarpParticles;'),context);
  assert.equal(data.timewarp_source.tag_id,4503);assert.equal(data.timewarp_source.spell_type,306);
  assert.equal(data.Timewarp.length,5);assert.equal(data.Timewarp.find(n=>n.render_mode===4).triangles.length,640);
  for(const node of data.Timewarp){
    assert.ok(!node.path.includes('Erosion_Burst'),'removal burst is not an idle emitter');
    assert.deepEqual(Array.from(context.sample(node,-1,.3)),[],'no particles precede their birth');
    let count=0;
    for(const time of [0,.1,.37,1.1,3,7,600]){
      const particles=context.sample(node,time,.3);count+=particles.length;
      assert.ok(particles.length<40,'particle work remains bounded after long sessions');
      assert.ok(particles.every(p=>[...p.position,...p.size,...p.angles,...p.color].every(Number.isFinite)));
      assert.equal(JSON.stringify(particles),JSON.stringify(context.sample(node,time,.3)));
    }
    assert.ok(count>0);
  }
});

test('timewarp uses the shared clock, keeps reduced motion visible and restores fallback after context loss', async () => {
  const f=fixture(),{node,fallback}=f.frame();fallback.setAttribute('data-native-effect-kind','timewarp');
  fallback.setAttribute('data-static-src','/assets/battlegrounds/client-timewarp.png');fallback.setAttribute('data-animated-src','/assets/battlegrounds/client-timewarp.webp');
  f.api.register(node,{timewarp:true,divineShield:true});f.api.setState(node,{visible:true,animate:false});await settle();
  assert.equal(f.draws[0].effects.timewarp,true);assert.equal(f.draws[0].timewarpTimeSeconds,1.1,'reduced motion gets a visible settled sample');
  assert.equal(f.draws[1].effects.timewarp,undefined,'timewarp is not duplicated in the shield pass');
  assert.equal(node.getAttribute('data-native-timewarp'),'true');assert.equal(f.tasks.size,0);
  f.api.setState(node,{visible:true,animate:true});f.tick(0);f.tick(50);assert.equal(f.created,1);
  assert.equal(f.draws.filter(d=>d.effects.timewarp).at(-1).time,.05);
  f.canvasListeners.get('webglcontextlost')();assert.equal(node.getAttribute('data-native-timewarp'),'false');
  assert.equal(fallback.getAttribute('src'),'/assets/battlegrounds/client-timewarp.webp');assert.equal(f.tasks.size,0);
  f.api.release(node);assert.equal(node.children.length,0);
});
