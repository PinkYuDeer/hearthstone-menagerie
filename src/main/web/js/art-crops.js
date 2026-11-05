(() => {
  'use strict';

  // Many HearthstoneJSON art tiles carry a white margin, each of a different
  // width (measured once by zoo-work/tooling/art-crops/scan.py, since the art
  // host sends no CORS headers). The art inside the margin keeps its aspect
  // and is enlarged to fill a square, which the element then shows as usual.
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : null;
  const listeners = new Set();
  let crops = null, requested = false;

  function ensure() {
    if (crops || requested || typeof globalThis.fetch !== 'function') return;
    requested = true;
    globalThis.fetch('/data/battlegrounds-art-crops.json').then(response => response.ok ? response.json() : null).catch(() => null).then(data => {
      const size = Number(data?.size) || 256;
      crops = new Map(Object.entries(data?.crops || {}).filter(([id, box]) => safeId(id) && Array.isArray(box) && box.length === 4
        && box.every(value => Number.isFinite(value) && value >= 0 && value < size / 2)).map(([id, box]) => [id, box.map(value => value / size)]));
      for (const listener of [...listeners]) listener();
    });
  }

  /** The square of the art (fractions of the tile) without its white margin. */
  function square(imageId) {
    ensure();
    const box = crops?.get(safeId(imageId));
    if (!box) return null;
    const [left, top, right, bottom] = box, width = 1 - left - right, height = 1 - top - bottom, side = Math.min(width, height);
    return side < 1 && side > 0.3 ? { x: left + (width - side) / 2, y: top + (height - side) / 2, side } : null;
  }

  const percent = value => `${Math.round(value * 10000) / 100}%`;
  /** CSS background-size/position showing the trimmed square in an element of
   * the given aspect (width / height, at most 1) like `cover`, optionally
   * zoomed further toward (x, y). Empty when the art has no margin. */
  function fit(imageId, { aspect = 1, zoom = 1, x = 0.5, y = 0.5 } = {}) {
    const crop = square(imageId);
    if (!crop) return null;
    const scale = zoom / crop.side, height = 1, width = Math.min(1, aspect);
    const left = (width - zoom) * x - crop.x * scale, top = (height - zoom) * y - crop.y * scale;
    const px = scale === width ? 0 : left / (width - scale), py = scale === height ? 0 : top / (height - scale);
    return { backgroundSize: `auto ${percent(scale)}`, backgroundPosition: `${percent(px)} ${percent(py)}` };
  }
  const background = (imageId, options) => {
    const value = fit(imageId, options);
    return value ? `background-size:${value.backgroundSize};background-position:${value.backgroundPosition};` : '';
  };

  /** The same trim for an <img> with object-fit:cover. */
  function viewBox(imageId) {
    const crop = square(imageId);
    return crop ? `inset(${percent(crop.y)} ${percent(1 - crop.x - crop.side)} ${percent(1 - crop.y - crop.side)} ${percent(crop.x)})` : '';
  }

  ensure();
  globalThis.ZooArtCrops = Object.freeze({ ensure, square, fit, background, viewBox,
    onLoad(listener) { listeners.add(listener); return () => listeners.delete(listener); } });
})();
