import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/prestige-materials.js', import.meta.url), 'utf8');

class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(name, listener) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(listener);
  }
  removeEventListener(name, listener) { this.listeners.get(name)?.delete(listener); }
  emit(name, event = {}) { for (const listener of [...this.listeners.get(name) || []]) listener(event); }
}

class WebGL {
  constructor(options = {}) {
    this.options = options;
    this.lost = false; this.draws = []; this.values = {}; this.losses = 0;
    this.shaders = new Set(); this.programs = new Set(); this.buffers = new Set();
    for (const name of ['VERTEX_SHADER','FRAGMENT_SHADER','COMPILE_STATUS','LINK_STATUS','ARRAY_BUFFER','STATIC_DRAW','FLOAT','TRIANGLE_STRIP']) this[name] = name;
  }
  createShader() { if (this.lost || this.options.noShader) return null; const value = {}; this.shaders.add(value); return value; }
  shaderSource() {}
  compileShader() {}
  getShaderParameter() { return !this.lost && !this.options.compileFailure; }
  deleteShader(value) { this.shaders.delete(value); }
  createProgram() { if (this.lost || this.options.noProgram) return null; const value = {}; this.programs.add(value); return value; }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() { return !this.lost && !this.options.linkFailure; }
  deleteProgram(value) { this.programs.delete(value); }
  createBuffer() { if (this.lost || this.options.noBuffer) return null; const value = {}; this.buffers.add(value); return value; }
  deleteBuffer(value) { this.buffers.delete(value); }
  useProgram() {}
  bindBuffer() {}
  bufferData() {}
  getAttribLocation() { return 0; }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  getUniformLocation(program, name) { return name; }
  uniform1f(name, value) { this.values[name] = value; }
  uniform2f(name, x, y) { this.values[name] = [x,y]; }
  viewport() {}
  drawArrays() { assert.equal(this.lost, false, 'a lost WebGL context must not draw'); this.draws.push({...this.values}); }
  lose() { this.lost = true; this.shaders.clear(); this.programs.clear(); this.buffers.clear(); }
  getExtension(name) { return name === 'WEBGL_lose_context' ? { loseContext:() => { this.losses++; this.lose(); } } : null; }
}

class Canvas extends Events {
  constructor(gl = new WebGL(), {hidden = false, connected = true, material = 'liquid-gold', radius = '12px', fringe = '7px'} = {}) {
    super(); this.gl = gl; this.isConnected = connected;
    this.dataset = {material};
    this.parentElement = {dataset:{}, hidden, borderTopLeftRadius:radius, plushFringe:fringe}; this.width = 300; this.height = 150;
    this.box = {width:240,height:72,top:20,bottom:92,left:10,right:250}; this.contextRequests = 0; this.contextOptions = [];
  }
  getContext(kind, options) { this.contextRequests++; this.contextOptions.push({kind,options}); if (this.gl instanceof Error) throw this.gl; return this.gl; }
  getBoundingClientRect() { return this.box; }
  closest(selector) { return selector === '[hidden]' && this.parentElement.hidden ? this.parentElement : null; }
  loseContext() { this.gl.lose(); let prevented = false; this.emit('webglcontextlost', {preventDefault() { prevented = true; }}); return prevented; }
  restoreContext() { this.gl.lost = false; this.emit('webglcontextrestored'); }
}

function harness({reduced = false, observers = true, computedStyle = true} = {}) {
  const document = new Events(), window = new Events(), preference = new Events();
  window.innerWidth = 1280; window.innerHeight = 800;
  const retained = new Set();
  document.hidden = false; document.documentElement = {dataset:{theme:'dark'}};
  preference.matches = reduced;
  const frames = new Map(), intersectionObservers = [], resizeObservers = [], mutationObservers = [];
  let serial = 0, currentCanvases = [];
  document.querySelectorAll = () => currentCanvases;
  class Observer {
    constructor(callback) { this.callback = callback; this.observed = new Set(); this.observations = 0; }
    observe(target) { this.observed.add(target); this.observations++; }
    unobserve(target) { this.observed.delete(target); }
  }
  const globals = {
    document, window, ZooProfilePanels:{retains:canvas=>retained.has(canvas)}, matchMedia:() => preference, devicePixelRatio:2,
    requestAnimationFrame(callback) { const id = ++serial; frames.set(id,callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    MutationObserver:class extends Observer { constructor(callback) { super(callback); mutationObservers.push(this); } },
  };
  if (observers) {
    globals.IntersectionObserver = class extends Observer { constructor(callback) { super(callback); intersectionObservers.push(this); } };
    globals.ResizeObserver = class extends Observer { constructor(callback) { super(callback); resizeObservers.push(this); } };
  }
  if (computedStyle) globals.getComputedStyle = target => ({
    borderTopLeftRadius:target.borderTopLeftRadius,
    getPropertyValue:name => name === '--plush-fringe' ? target.plushFringe || '' : '',
  });
  vm.runInNewContext(client, globals, {filename:'prestige-materials.js'});
  return {
    window, document, retained, frames, intersectionObservers, resizeObservers,
    mount(canvases) { currentCanvases = canvases; window.ZooPrestigeMaterials.mount(canvases); },
    intersect(entries) { intersectionObservers[0].callback(entries.map(([target,isIntersecting]) => ({target,isIntersecting}))); },
    frame(now = 100) { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(now); },
    reduce(value) { preference.matches = value; preference.emit('change'); },
    visibility(value) { document.hidden = value; document.emit('visibilitychange'); },
    theme(value) { document.documentElement.dataset.theme = value; for (const observer of mutationObservers) observer.callback([]); },
  };
}

test('unsupported WebGL and failed resource creation retain the CSS fallback without a frame loop', () => {
  for (const gl of [null,new Error('WebGL unavailable'),...['noShader','compileFailure','noProgram','linkFailure','noBuffer'].map(key => new WebGL({[key]:true}))]) {
    const h = harness(), canvas = new Canvas(gl);
    assert.doesNotThrow(() => h.mount([canvas]));
    assert.equal(canvas.parentElement.dataset.materialReady,undefined);
    assert.equal(h.frames.size,0);
    assert.equal(h.intersectionObservers[0].observed.size,0);
    if (gl instanceof WebGL) {
      assert.equal(gl.draws.length,0);
      assert.equal(gl.shaders.size + gl.programs.size + gl.buffers.size,0);
    }
  }
});

test('only visible connected surfaces outside hidden panels draw, sharing one frame loop', () => {
  const h = harness(), visible = new Canvas(), offscreen = new Canvas(), hidden = new Canvas(new WebGL(),{hidden:true});
  offscreen.box = {...offscreen.box,top:1000,bottom:1072};
  h.mount([visible,offscreen,hidden]);
  assert.equal(h.frames.size,1);
  assert.equal(visible.parentElement.dataset.materialReady,'true','the visible badge must render before an asynchronous visibility callback');
  assert.equal(visible.gl.draws.length,1);
  h.intersect([[visible,true],[hidden,true],[offscreen,false]]);
  assert.equal(h.frames.size,1);
  h.frame();
  assert.ok(visible.gl.draws.length > 0);
  assert.equal(offscreen.gl.draws.length,0);
  assert.equal(hidden.gl.draws.length,0);
  visible.parentElement.hidden = true;
  const lastCount = visible.gl.draws.length;
  h.frame(200);
  assert.equal(visible.gl.draws.length,lastCount);
  assert.equal(h.frames.size,0);
  visible.parentElement.hidden = false;
  h.mount([visible,offscreen,hidden]);
  assert.equal(h.frames.size,1);
  visible.isConnected = false;
  h.frame(300);
  assert.equal(h.frames.size,0);
  h.mount([visible,offscreen,hidden]);
  assert.equal(visible.contextRequests,1, 'detached targets must not recreate a WebGL context');
  assert.equal(h.intersectionObservers[0].observed.has(visible),false);
});

test('reduced motion draws a static surface and runtime preference changes stop and resume animation', () => {
  const h = harness({reduced:true}), canvas = new Canvas();
  h.mount([canvas]); h.intersect([[canvas,true]]);
  assert.equal(canvas.parentElement.dataset.materialReady,'true');
  assert.equal(h.frames.size,0);
  const staticTime = canvas.gl.draws.at(-1).time;
  h.reduce(false); assert.equal(h.frames.size,1);
  h.frame(100); h.frame(200);
  assert.ok(canvas.gl.draws.at(-1).time > staticTime);
  h.reduce(true); assert.equal(h.frames.size,0);
  const pausedTime = canvas.gl.draws.at(-1).time;
  h.frame(300);
  assert.equal(canvas.gl.draws.at(-1).time,pausedTime);
});

test('repeated mounts reuse WebGL resources and removing a surface frees observers and resources', () => {
  const h = harness(), a = new Canvas(), b = new Canvas();
  h.mount([a,b]); h.intersect([[a,true],[b,true]]);
  for (let count = 0; count < 5; count++) h.mount([a,b]);
  assert.equal(a.contextRequests,1); assert.equal(b.contextRequests,1);
  assert.equal(a.gl.programs.size,1); assert.equal(a.gl.buffers.size,1);
  assert.equal(h.intersectionObservers[0].observations,2);
  assert.equal(h.frames.size,1);
  h.mount([b]);
  assert.equal(a.gl.programs.size + a.gl.buffers.size,0);
  assert.equal(a.gl.losses,1);
  assert.equal(a.parentElement.dataset.materialReady,undefined);
  assert.equal(a.listeners.get('webglcontextlost').size,0);
  assert.equal(h.intersectionObservers[0].observed.has(a),false);
  assert.equal(h.resizeObservers[0].observed.has(a),false);
  assert.equal(h.frames.size,1);
  h.mount([]);
  assert.equal(b.gl.programs.size + b.gl.buffers.size,0);
  assert.equal(h.frames.size,0);
});

test('retained profile badges resume completely across tab switches without drawing while detached', () => {
  for (const reduced of [false,true]) for (const observers of [false,true]) {
    const h = harness({reduced,observers});
    const canvases = ['liquid-gold','brushed-gold','plush-iridescent','plush-champagne'].map(material=>new Canvas(new WebGL(),{material}));
    canvases.forEach(canvas=>h.retained.add(canvas));
    h.mount(canvases);
    for (let cycle=0;cycle<5;cycle++) {
      const draws = canvases.map(canvas=>canvas.gl.draws.length);
      canvases.forEach(canvas=>{canvas.isConnected=false;canvas.parentElement.hidden=true;});
      h.mount([]);
      if (observers) h.intersect(canvases.map(canvas=>[canvas,false]));
      h.frame(100+cycle*100);
      assert.equal(h.frames.size,0);
      canvases.forEach((canvas,index)=>{
        assert.equal(canvas.gl.draws.length,draws[index]);
        assert.equal(canvas.gl.losses,0);
        canvas.isConnected=true;canvas.parentElement.hidden=false;
      });
      h.mount(canvases);
      canvases.forEach((canvas,index)=>{
        assert.equal(canvas.contextRequests,1);
        assert.equal(canvas.parentElement.dataset.materialReady,'true');
        assert.ok(canvas.gl.draws.length>draws[index],'returning paints the complete retained material immediately');
        assert.equal(canvas.gl.programs.size,1);
      });
      assert.equal(h.frames.size,reduced?0:1);
    }
    // Replaced content and removed previews must still release their resources.
    h.retained.clear();
    canvases.forEach(canvas=>{canvas.isConnected=false;});
    h.mount([]);
    assert.equal(h.frames.size,0);
    canvases.forEach(canvas=>assert.equal(canvas.gl.losses,1));
  }
});

test('visibility changes suspend all work and theme changes redraw even a static surface', () => {
  const h = harness({reduced:true}), canvas = new Canvas();
  h.mount([canvas]); h.intersect([[canvas,true]]);
  assert.equal(canvas.gl.draws.at(-1).dark,1);
  h.theme('light'); assert.equal(canvas.gl.draws.at(-1).dark,0);
  h.reduce(false); assert.equal(h.frames.size,1);
  h.visibility(true); assert.equal(h.frames.size,0);
  const count = canvas.gl.draws.length;
  h.theme('dark'); assert.equal(canvas.gl.draws.length,count);
  h.visibility(false);
  assert.equal(canvas.gl.draws.at(-1).dark,1);
  assert.equal(h.frames.size,1);
});

test('missing optional observers still supports static and animated surfaces with bounded canvas resolution', () => {
  const h = harness({observers:false}), canvas = new Canvas();
  canvas.box = {width:1280,height:384};
  h.mount([canvas]);
  assert.equal(canvas.parentElement.dataset.materialReady,'true');
  assert.ok(canvas.width <= 640); assert.ok(canvas.height <= 192);
  assert.equal(h.frames.size,1);
  h.reduce(true); assert.equal(h.frames.size,0);
  h.window.emit('resize'); assert.equal(h.frames.size,0);
});

test('context loss returns to the CSS fallback and restoration rebuilds a single active renderer', () => {
  const h = harness(), canvas = new Canvas();
  h.mount([canvas]); h.intersect([[canvas,true]]);
  assert.equal(canvas.loseContext(),true);
  assert.equal(canvas.parentElement.dataset.materialReady,undefined);
  assert.equal(h.frames.size,0);
  const count = canvas.gl.draws.length;
  h.frame(100); assert.equal(canvas.gl.draws.length,count);
  canvas.restoreContext();
  assert.equal(canvas.parentElement.dataset.materialReady,'true');
  assert.equal(canvas.gl.programs.size,1); assert.equal(canvas.gl.buffers.size,1);
  assert.equal(h.frames.size,1);
  canvas.loseContext(); canvas.gl.options.compileFailure = true; canvas.restoreContext();
  assert.equal(canvas.parentElement.dataset.materialReady,undefined);
  assert.equal(h.frames.size,0);
  assert.equal(canvas.gl.programs.size + canvas.gl.buffers.size,0);
});

test('navigation and page cache both retain every visible material until the document is replaced', () => {
  for (const persisted of [false,true]) {
    const h = harness();
    const canvases = ['liquid-gold','brushed-gold','plush-iridescent','plush-champagne'].map(material => new Canvas(new WebGL(),{material}));
    h.mount(canvases); h.intersect(canvases.map(canvas => [canvas,true]));
    h.window.emit('pagehide',{persisted});
    assert.equal(h.frames.size,0);
    for (const canvas of canvases) {
      assert.equal(canvas.parentElement.dataset.materialReady,'true');
      assert.equal(canvas.gl.programs.size,1);
      assert.equal(canvas.gl.buffers.size,1);
      assert.equal(canvas.gl.losses,0,'leaving the page must not clear the material');
    }
    h.window.emit('pageshow',{persisted});
    for (const canvas of canvases) {
      assert.equal(canvas.contextRequests,1);
      assert.equal(canvas.gl.programs.size,1);
    }
    assert.equal(h.frames.size,1);
  }
});

test('late mounts and observer callbacks cannot resume or allocate materials after pagehide', () => {
  const h = harness(), existing = new Canvas(), added = new Canvas();
  h.mount([existing]); h.intersect([[existing,true]]);
  h.window.emit('pagehide',{persisted:false});
  const draws = existing.gl.draws.length;
  h.mount([existing,added]);
  h.intersect([[existing,true]]);
  h.resizeObservers[0].callback([]);
  h.window.emit('resize'); h.theme('light'); h.reduce(true); h.reduce(false);
  h.visibility(true); h.visibility(false); h.frame(200);
  assert.equal(h.frames.size,0);
  assert.equal(existing.gl.draws.length,draws);
  assert.equal(existing.gl.losses,0);
  assert.equal(added.contextRequests,0);
  h.window.emit('pageshow',{persisted:true});
  h.intersect([[added,true]]);
  assert.equal(existing.contextRequests,1);
  assert.equal(added.contextRequests,1);
  assert.equal(existing.gl.draws.at(-1).dark,0);
  assert.equal(h.frames.size,1);
});

test('preview cleanup after pagehide releases the detached preview while preserving connected cards', () => {
  const h = harness(), card = new Canvas(), preview = new Canvas();
  h.mount([card,preview]); h.intersect([[card,true],[preview,true]]);
  h.window.emit('pagehide',{persisted:true});
  preview.isConnected = false;
  h.mount([card]);
  assert.equal(preview.gl.losses,1);
  assert.equal(preview.parentElement.dataset.materialReady,undefined);
  assert.equal(card.gl.losses,0);
  assert.equal(card.parentElement.dataset.materialReady,'true');
  assert.equal(h.frames.size,0);
  h.window.emit('pageshow',{persisted:true});
  assert.equal(card.contextRequests,1);
  assert.equal(h.frames.size,1);
});

test('a cached context restoration waits until pageshow to rebuild and redraw', () => {
  const h = harness(), canvas = new Canvas();
  h.mount([canvas]); h.intersect([[canvas,true]]);
  h.window.emit('pagehide',{persisted:true});
  canvas.loseContext(); canvas.restoreContext();
  assert.equal(canvas.parentElement.dataset.materialReady,undefined);
  assert.equal(canvas.gl.programs.size + canvas.gl.buffers.size,0);
  assert.equal(h.frames.size,0);
  h.window.emit('pageshow',{persisted:true});
  assert.equal(canvas.contextRequests,1);
  assert.equal(canvas.parentElement.dataset.materialReady,'true');
  assert.equal(canvas.gl.programs.size,1);
  assert.equal(canvas.gl.buffers.size,1);
  assert.equal(h.frames.size,1);
});

test('removing a restored cached preview releases its context without rebuilding it', () => {
  const h = harness(), canvas = new Canvas();
  h.mount([canvas]); h.intersect([[canvas,true]]);
  h.window.emit('pagehide',{persisted:true});
  canvas.loseContext(); canvas.restoreContext();
  const draws = canvas.gl.draws.length;
  canvas.isConnected = false;
  h.mount([]);
  assert.equal(canvas.gl.losses,1);
  assert.equal(canvas.gl.lost,true);
  assert.equal(canvas.gl.programs.size + canvas.gl.buffers.size,0);
  assert.equal(canvas.gl.draws.length,draws);
  assert.equal(canvas.listeners.get('webglcontextrestored').size,0);
  assert.equal(h.frames.size,0);
});

test('liquid, rigid metal and both plush surfaces retain distinct modes in the shared renderer', () => {
  const h = harness();
  const materials = ['liquid-gold','brushed-gold','plush-iridescent','plush-champagne'];
  const canvases = materials.map(material => new Canvas(new WebGL(),{material}));
  h.mount(canvases); h.intersect(canvases.map(canvas => [canvas,true]));
  assert.equal(h.frames.size,1);
  h.frame(100);
  for (const [index,canvas] of canvases.entries()) {
    assert.equal(canvas.gl.draws.at(-1).material,index);
    assert.equal(canvas.parentElement.dataset.materialReady,'true');
    assert.equal(canvas.contextOptions[0].kind,'webgl');
    assert.equal(canvas.contextOptions[0].options.alpha,true,'plush edges need a transparent canvas');
  }
  h.theme('light');
  for (const [index,canvas] of canvases.entries()) {
    assert.equal(canvas.gl.draws.at(-1).material,index);
    assert.equal(canvas.gl.draws.at(-1).dark,0);
  }
});

test('material sizing follows CSS dimensions, corner radius and plush fringe independently of the raster budget', () => {
  const h = harness({reduced:true}), canvas = new Canvas(new WebGL(),{material:'plush-iridescent',radius:'18.5px'});
  canvas.box = {width:1280,height:384};
  h.mount([canvas]); h.intersect([[canvas,true]]);
  assert.deepEqual(canvas.gl.draws.at(-1).resolution,[640,192]);
  assert.deepEqual(canvas.gl.draws.at(-1).size,[1280,384]);
  assert.equal(canvas.gl.draws.at(-1).radius,18.5);
  assert.equal(canvas.gl.draws.at(-1).fringe,7);
  canvas.box = {width:90,height:39};
  canvas.parentElement.borderTopLeftRadius = '9px';
  canvas.parentElement.plushFringe = '3px';
  h.window.emit('resize');
  assert.deepEqual(canvas.gl.draws.at(-1).resolution,[135,59]);
  assert.deepEqual(canvas.gl.draws.at(-1).size,[90,39]);
  assert.equal(canvas.gl.draws.at(-1).radius,9);
  assert.equal(canvas.gl.draws.at(-1).fringe,3);
  h.theme('light');
  assert.equal(canvas.gl.draws.at(-1).dark,0);
  assert.equal(canvas.gl.draws.at(-1).fringe,3);
  assert.deepEqual(canvas.gl.draws.at(-1).size,[90,39]);
  assert.equal(h.frames.size,0);
});

test('a missing computed-style API preserves the default rounded material surface', () => {
  const h = harness({reduced:true,computedStyle:false}), canvas = new Canvas(new WebGL(),{material:'plush-champagne'});
  assert.doesNotThrow(() => h.mount([canvas]));
  assert.doesNotThrow(() => h.intersect([[canvas,true]]));
  assert.equal(canvas.gl.draws.at(-1).material,3);
  assert.equal(canvas.gl.draws.at(-1).radius,12);
  assert.equal(canvas.gl.draws.at(-1).fringe,7);
  assert.deepEqual(canvas.gl.draws.at(-1).size,[240,72]);
  assert.equal(canvas.parentElement.dataset.materialReady,'true');
  assert.equal(h.frames.size,0);
});
