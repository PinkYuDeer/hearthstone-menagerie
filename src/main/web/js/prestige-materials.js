(() => {
  'use strict';
  // Material references: Paper Liquid Metal, jolonf/BrushedMetalShader, Sorumi/UnityFurShader.
  // Original procedural shaders; no downloaded textures, source copies, or dependencies.
  const vertexSource = `
    attribute vec2 position;
    varying vec2 uv;
    void main() { uv = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }
  `;
  const fragmentSource = `
    precision highp float;
    varying vec2 uv;
    uniform vec2 resolution;
    uniform float time;
    uniform float dark;
    uniform float seed;
    uniform float material;
    uniform vec2 size;
    uniform float radius;
    uniform float fringe;
    float grain(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(grain(i), grain(i + vec2(1., 0.)), f.x),
        mix(grain(i + vec2(0., 1.)), grain(i + vec2(1.)), f.x), f.y);
    }
    float surface(vec2 p, float t) {
      vec2 drift = vec2(sin(p.y * 1.1 + t * .38), cos(p.x * .86 - t * .3)) * .65;
      float fold = sin(p.x * .75 + p.y * 1.2 + sin(p.y * .85 - t * .55) * 1.1 + t * .7) * .55;
      fold += sin(p.y * 2.2 + sin(p.x * 1.15 + t * .6) + t * .44) * .24;
      return fold + noise(p * .9 + drift + vec2(t * .22, -t * .13)) * .55;
    }
    vec3 liquidGold() {
      vec2 p = (uv - .5) * vec2(min(resolution.x / resolution.y, 3.2), 1.) * 2.6 + seed;
      float t = time + seed, h = surface(p, t);
      vec2 slope = vec2(surface(p + vec2(.025, 0.), t) - h,
        surface(p + vec2(0., .025), t) - h) / .025;
      vec3 normal = normalize(vec3(-slope * .78, 1.));
      vec3 reflected = reflect(vec3(0., 0., -1.), normal);
      float band = reflected.x * .45 + reflected.y * .8 + reflected.z * .1;
      float softbox = exp(-pow((band - .26 * sin(t * .7)) / .22, 2.));
      float edge = exp(-pow((band + .4) / .055, 2.));
      float shade = .18 + .52 * softbox + .14 * edge + .16 * max(reflected.z, 0.);
      shade -= .12 * exp(-pow((band - .42) / .07, 2.));
      vec3 low = mix(vec3(.69, .55, .32), vec3(.085, .055, .022), dark);
      vec3 high = mix(vec3(.96, .84, .57), vec3(.74, .56, .28), dark);
      vec3 color = mix(low, high, clamp(shade, 0., 1.));
      vec3 light = normalize(vec3(sin(t * 2.4) * .65, .6 + cos(t * 2.4) * .3, 1.));
      float glint = pow(max(dot(reflected, light), 0.), 32.);
      color += vec3(.96, .88, .65) * glint * .24;
      color += (grain(gl_FragCoord.xy) - .5) * .007;
      color += sin(uv.y * resolution.y * 1.7 + sin(uv.x * 140.) * .3) * .004;
      return color;
    }
    vec3 brushedGold() {
      // The plate and brushing stay fixed; a moving softbox creates the reflections.
      vec2 p = uv * size;
      float t = time + seed;
      float streak = noise(vec2(p.x * .035, p.y * 2.5)) - .5;
      streak += (grain(vec2(floor(p.y * 1.8), 3.)) - .5) * .45;
      float reflectionAxis = uv.x + uv.y * .28;
      float phase = mod(t, 7.);
      float sweep = phase < 3.4 ? smoothstep(0., 1.6, phase)
        : 1. - smoothstep(3.4, 5., phase);
      float lightPosition = mix(-.38, 1.66, sweep);
      float softbox = exp(-pow((reflectionAxis - lightPosition) / .23, 2.));
      float sharp = exp(-pow((reflectionAxis - lightPosition - .025) / .022, 2.));
      float shade = .22 + softbox * .22 + sharp * .18 + streak * .045;
      shade += (1. - uv.y) * .06;
      vec3 low = vec3(.11, .09, .055), high = vec3(.56, .43, .22);
      vec3 color = mix(low, high, shade);
      color += vec3(.79, .72, .54) * sharp * .13;
      // Close, crisp edge reflections give the plate a machined bevel.
      float bevel = exp(-min(p.y, size.y - p.y) / .85);
      color += vec3(.43, .33, .18) * bevel * (.35 + .65 * softbox);
      return color + (grain(gl_FragCoord.xy) - .5) * .006;
    }
    float roundedBox(vec2 p, vec2 halfSize, float r) {
      vec2 q = abs(p) - halfSize + r;
      return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
    }
    vec3 furPalette(vec2 p) {
      float blend = .5 + .5 * sin(p.x / size.x * 3.8 + p.y / size.y * 2. + seed);
      if (material > 2.5) {
        return mix(mix(vec3(.89, .82, .68), vec3(.29, .22, .16), dark),
          mix(vec3(.96, .86, .81), vec3(.44, .30, .28), dark), blend);
      }
      vec3 a = mix(vec3(.80, .69, .94), vec3(.48, .34, .67), dark);
      vec3 b = mix(vec3(.63, .82, .94), vec3(.28, .55, .64), dark);
      vec3 c = mix(vec3(.97, .70, .86), vec3(.68, .37, .56), dark);
      float drift = p.x / size.x * 3.8 + p.y / size.y * 2.;
      return mix(mix(a, b, .5 + .5 * sin(drift + time * .8 + seed)),
        c, .35 + .35 * sin(drift * .7 - time * .6 + seed));
    }
    vec4 plush() {
      vec2 p = uv * size, halfSize = size * .5 - fringe;
      float r = min(radius, min(halfSize.x, halfSize.y));
      float d = roundedBox(p - size * .5, halfSize, r);
      float body = 1. - smoothstep(-.7, .7, d);
      float loft = exp(-abs(d + 3.) / 6.);
      vec3 base = furPalette(p) * ((material < 2.5 ? .83 : .74) + .11 * noise(p * .12));
      base += vec3(.10) * loft;
      vec3 fibers = vec3(0.);
      float coverage = 0.;
      vec2 cell = floor(p / 2.6);
      // Layered, curved strands and soft outward tips produce a short-pile plush edge.
      for (int x = -2; x <= 2; x++) {
        for (int y = -2; y <= 2; y++) {
          vec2 id = cell + vec2(float(x), float(y));
          float random = grain(id + seed);
          vec2 root = (id + vec2(random, grain(id + 13.))) * 2.6;
          float rootDistance = roundedBox(root - size * .5, halfSize, r);
          if (rootDistance < 0.) {
            vec2 relative = root - size * .5;
            vec2 edgeDirection = normalize(sign(relative) * max(abs(relative) - halfSize + r, .01));
            float comb = .8 * sin(root.y * .034 + root.x * .018) + (random - .5) * 1.2;
            vec2 direction = normalize(mix(vec2(sin(comb), cos(comb)), edgeDirection,
              smoothstep(-7., -.2, rootDistance)));
            float sway = sin(time * 1.15 + random * 6.3 + root.x * .018) * .09;
            direction = mat2(cos(sway), -sin(sway), sin(sway), cos(sway)) * direction;
            float fiberLength = mix(4. + random * 3.2, fringe - 1.2 + random * .7,
              smoothstep(-4., -1., rootDistance));
            vec2 delta = p - root;
            float along = dot(delta, direction) / fiberLength;
            float side = abs(dot(delta, vec2(-direction.y, direction.x)) - sin(clamp(along,0.,1.) * 3.14) * (.3 + random * .8));
            float hair = (1. - smoothstep(.10, .44, side)) * smoothstep(-.05, .06, along)
              * (1. - smoothstep(.7, 1., along));
            float light = .80 + .20 * random + .08 * clamp(along, 0., 1.);
            fibers += furPalette(root) * light * hair;
            coverage += hair;
          }
        }
      }
      vec3 color = mix(base, fibers / max(coverage, .001), clamp(coverage, 0., .9));
      float alpha = max(body, min(coverage, 1.)) * (1. - smoothstep(.5, fringe - .6, d));
      return vec4(color, alpha);
    }
    void main() {
      if (material > 1.5) { gl_FragColor = plush(); }
      else { gl_FragColor = vec4(material > .5 ? brushedGold() : liquidGold(), 1.); }
    }
  `;
  const surfaces = new Map();
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = null, previous = null, lastDraw = -Infinity, elapsed = 0, pageSuspended = false;
  const active = surface => surface.visible && !surface.lost && surface.canvas.isConnected
    && !surface.canvas.closest('[hidden]');
  function inViewport(canvas) {
    if (!canvas.isConnected || canvas.closest('[hidden]')) return false;
    const box = canvas.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0
      && box.top < window.innerHeight && box.left < window.innerWidth;
  }
  const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      const surface = surfaces.get(entry.target);
      if (surface) surface.visible = entry.isIntersecting;
    }
    refresh();
  }) : null;
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => refresh()) : null;
  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader); return null;
  }
  function build(surface) {
    const gl = surface.gl;
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
    if (!vertex || !fragment) {
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
      return false;
    }
    const program = gl.createProgram();
    if (!program) { gl.deleteShader(vertex); gl.deleteShader(fragment); return false; }
    gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    gl.deleteShader(vertex); gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return false; }
    const buffer = gl.createBuffer();
    if (!buffer) { gl.deleteProgram(program); return false; }
    gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    surface.program = program; surface.buffer = buffer;
    surface.uniforms = Object.fromEntries(['resolution','time','dark','seed','material','size','radius','fringe'].map(name => [name, gl.getUniformLocation(program, name)]));
    return true;
  }
  function draw(surface) {
    const {canvas, gl, uniforms} = surface;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.5, 640 / box.width, 192 / box.height);
    const width = Math.max(1, Math.round(box.width * ratio)), height = Math.max(1, Math.round(box.height * ratio));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height); gl.useProgram(surface.program);
    gl.uniform2f(uniforms.resolution, width, height);
    gl.uniform2f(uniforms.size, box.width, box.height);
    gl.uniform1f(uniforms.material, surface.material);
    const style = globalThis.getComputedStyle?.(canvas.parentElement);
    gl.uniform1f(uniforms.radius, parseFloat(style?.borderTopLeftRadius) || 12);
    gl.uniform1f(uniforms.fringe, parseFloat(style?.getPropertyValue?.('--plush-fringe')) || 7);
    gl.uniform1f(uniforms.time, elapsed); gl.uniform1f(uniforms.seed, surface.seed);
    gl.uniform1f(uniforms.dark, document.documentElement.dataset.theme === 'dark' ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (canvas.parentElement.dataset.materialReady !== 'true') canvas.parentElement.dataset.materialReady = 'true';
  }
  function tick(now) {
    frame = null;
    if (pageSuspended || document.hidden || preference.matches || ![...surfaces.values()].some(active)) { previous = null; return; }
    if (previous !== null) elapsed += Math.min((now - previous) / 1000, .1);
    previous = now;
    if (now - lastDraw >= 1000 / 30) {
      for (const surface of surfaces.values()) if (active(surface)) draw(surface);
      lastDraw = now;
    }
    frame = requestAnimationFrame(tick);
  }
  function refresh() {
    if (pageSuspended || document.hidden) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = previous = null;
      return;
    }
    for (const surface of surfaces.values()) if (surface.restorePending) {
      surface.restorePending = false;
      surface.lost = !build(surface);
    }
    if (preference.matches || ![...surfaces.values()].some(active)) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = previous = null;
    }
    for (const surface of surfaces.values()) if (active(surface)) draw(surface);
    if (!preference.matches && frame === null && [...surfaces.values()].some(active)) frame = requestAnimationFrame(tick);
  }
  function dispose(surface) {
    delete surface.canvas.parentElement?.dataset.materialReady;
    intersection?.unobserve(surface.canvas); resize?.unobserve(surface.canvas);
    surface.canvas.removeEventListener('webglcontextlost', surface.onLost);
    surface.canvas.removeEventListener('webglcontextrestored', surface.onRestored);
    if (!surface.lost) {
      surface.gl.deleteBuffer(surface.buffer); surface.gl.deleteProgram(surface.program);
    }
    if (!surface.lost || surface.restorePending) {
      surface.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    surfaces.delete(surface.canvas);
  }
  function mount(canvases) {
    const targets = new Set(canvases);
    for (const surface of surfaces.values()) if (!targets.has(surface.canvas) || !surface.canvas.isConnected) {
      // Profile tabs retain their DOM for returning visitors. Releasing their contexts
      // permanently disables those same canvases; pause them until reattached instead.
      if (globalThis.ZooProfilePanels?.retains(surface.canvas)) surface.visible = false;
      else dispose(surface);
    }
    if (pageSuspended) return;
    for (const canvas of targets) {
      if (!canvas.isConnected) continue;
      if (surfaces.has(canvas)) {
        surfaces.get(canvas).visible = !intersection || inViewport(canvas);
        continue;
      }
      let gl;
      try { gl = canvas.getContext('webgl', {alpha:true,premultipliedAlpha:false,antialias:false,depth:false,powerPreference:'low-power'}); } catch {}
      if (!gl) continue;
      const material = ({'liquid-gold':0,'brushed-gold':1,'plush-iridescent':2,'plush-champagne':3})[canvas.dataset.material] ?? 0;
      // Paint an already-visible badge before the first browser paint, without
      // waiting for IntersectionObserver to replace the CSS fallback asynchronously.
      const surface = {canvas, gl, material, visible:!intersection || inViewport(canvas), lost:false, seed:Math.random() * 30};
      if (!build(surface)) { gl.getExtension('WEBGL_lose_context')?.loseContext(); continue; }
      surface.onLost = event => {
        event.preventDefault(); surface.lost = true; surface.restorePending = false;
        delete canvas.parentElement.dataset.materialReady; refresh();
      };
      surface.onRestored = () => { surface.restorePending = true; refresh(); };
      canvas.addEventListener('webglcontextlost', surface.onLost);
      canvas.addEventListener('webglcontextrestored', surface.onRestored);
      surfaces.set(canvas, surface); intersection?.observe(canvas); resize?.observe(canvas);
    }
    refresh();
  }
  preference.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pagehide', () => {
    // Keep the last material frame until navigation replaces this document.
    // The browser releases discarded documents; detached previews still dispose on mount.
    pageSuspended = true;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = previous = null;
  });
  window.addEventListener('pageshow', () => {
    pageSuspended = false;
    mount(document.querySelectorAll('.account-material-canvas'));
  });
  window.addEventListener('resize', refresh);
  new MutationObserver(refresh).observe(document.documentElement, {attributes:true,attributeFilter:['data-theme']});
  window.ZooPrestigeMaterials = {mount};
})();
