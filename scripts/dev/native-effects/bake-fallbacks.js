// Run through agent-browser eval -b. Uses the shipped meshes/shaders and the
// preview's real portrait coverage. No frame or portrait is baked into the FX.
(async () => {
  const captured = new Map(), original = NativeKeywordRenderer.prototype.render;
  NativeKeywordRenderer.prototype.render = function(time, options) {
    if (options?.background) captured.set(options.effects.golden ? 'gold' : 'normal', options.background);
    return original.call(this, time, options);
  };
  ZooCardRenderer.setPaused(true);
  for (const frame of document.querySelectorAll('.entity-frame:has(.entity-native-canvas)')) ZooNativeEffects.setState(frame, { visible: true, animate: false });
  const deadline = performance.now() + 15000;
  while (captured.size < 2 && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  NativeKeywordRenderer.prototype.render = original;
  const normal = captured.get('normal'), gold = captured.get('gold');
  if (!normal || !gold) throw new Error('Both keyword fixture profiles must finish loading before baking');
  const canvas = document.createElement('canvas'); canvas.width = 250; canvas.height = 275;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true });
  const shaderSource = gl.shaderSource.bind(gl), blendFuncSeparate = gl.blendFuncSeparate.bind(gl);
  let shadowAdapted = false;
  // Only destination-dependent multiply shadows need a source-over PNG form.
  gl.shaderSource = (shader, source) => {
    const shadow = 'frag=vec4(1.)+uColor.a*(texture(uMain,vUV.xy)-vec4(1.));';
    if (source.includes(shadow)) { source = source.replace(shadow, 'frag=vec4(0.,0.,0.,uColor.a*(1.-texture(uMain,vUV.xy).r)*texture(uCoverage,gl_FragCoord.xy/uViewport.xy).a);'); shadowAdapted = true; }
    shaderSource(shader, source);
  };
  gl.blendFuncSeparate = (...args) => blendFuncSeparate(...(args[0] === gl.DST_COLOR
    ? [gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA] : args));
  const engine = await NativeKeywordRenderer.create(canvas, { assetBase: '/assets/battlegrounds/native-fx/' });
  gl.shaderSource = shaderSource;
  if (!shadowAdapted) throw new Error('Fallback shadow adapter no longer matches the runtime');
  const drawArrays = gl.drawArrays.bind(gl), draw = engine.draw.bind(engine);
  // Upload real coverage, but leave the background out of the exported image.
  gl.drawArrays = (...args) => { if (gl.getParameter(gl.CURRENT_PROGRAM) !== engine.bgProgram) drawArrays(...args); };
  engine.draw = (item, ...args) => {
    if (item.kind === 1) {
      gl.useProgram(engine.program); gl.activeTexture(gl.TEXTURE0 + 2); gl.bindTexture(gl.TEXTURE_2D, engine.backgroundTexture);
      gl.uniform1i(engine.uniforms.uCoverage, 2); gl.uniform3fv(engine.uniforms.uViewport, [canvas.width, canvas.height, 1]);
    }
    if (engine.curlIndex == null || item.kind !== 2 || engine.draws.Windfury.indexOf(item) === engine.curlIndex) draw(item, ...args);
  };
  const definitions = [
    ['client-stealth', { stealth: true }, 40], ['client-stealth-golden', { stealth: true, golden: true }, 40],
    ['client-reborn', { reborn: true }, 70], ['client-reborn-golden', { reborn: true, golden: true }, 70],
    ['client-windfury-curl-1', { windfury: true, curl: 0 }, 26], ['client-windfury-curl-2', { windfury: true, curl: 1 }, 30],
    ['client-mega-windfury-curl-1', { megaWindfury: true, curl: 0 }, 26], ['client-mega-windfury-curl-2', { megaWindfury: true, curl: 1 }, 30],
  ];
  const frames = [];
  for (const [name, effects, count] of definitions) for (let index = 0; index < count; index++) {
    const time = index / 10;
    const sample = effects.windfury && effects.curl === 1 && time < .2 ? time + 3 : time;
    engine.curlIndex = effects.curl;
    engine.render(sample, { effects, background: effects.golden ? gold : normal });
    const error = gl.getError(); if (error) throw new Error(`WebGL ${error}: ${name} @ ${time}`);
    frames.push({ name, time, image: canvas.toDataURL('image/png').split(',')[1] });
  }
  const result = { width: canvas.width, height: canvas.height, frames };
  engine.destroy(); return result;
})()
