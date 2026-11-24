/* Workshop skin image sniffing shared by the upload form and the preview
   iframe. The server repeats a stricter check; this only reads headers so
   drafts get the real MIME type, size, animation and ratio feedback early. */
(() => {
  'use strict';
  const formats = Object.freeze({png:'image/png',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif'});
  const slotRatios = Object.freeze({seat:[8,5],'leaderboard-long':[20,3],'leaderboard-short':[10,3],champion:[16,9]});
  const tolerance = 1.5, maxBytes = 2 * 1024 * 1024;
  const accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,.png,.jpg,.jpeg,.webp,.gif,.avif';
  const text = (b, start, end) => String.fromCharCode(...b.subarray(start,end));
  const u16 = (b, o) => b[o] << 8 | b[o + 1], u32 = (b, o) => (b[o] * 0x1000000) + (b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]);
  const l16 = (b, o) => b[o] | b[o + 1] << 8, l24 = (b, o) => b[o] | b[o + 1] << 8 | b[o + 2] << 16;
  const l32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16) + b[o + 3] * 0x1000000;
  function png(b) {
    if (b.length < 24 || text(b,12,16) !== 'IHDR') return null;
    let animated = false;
    for (let o = 8; o + 12 <= b.length;) {
      const size = u32(b,o);
      if (['acTL','fcTL','fdAT'].includes(text(b,o + 4,o + 8))) animated = true;
      if (size > b.length - o - 12) return null;
      o += size + 12;
    }
    return {width:u32(b,16),height:u32(b,20),animated};
  }
  const frames = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  function jpeg(b) {
    for (let o = 2; o + 4 <= b.length;) {
      if (b[o] !== 0xff) return null;
      while (b[o] === 0xff) o++;
      const marker = b[o++];
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (marker === 0xd9 || marker === 0xda) return null;
      const length = u16(b,o);
      if (length < 2 || o + length > b.length) return null;
      if (frames.has(marker) && length >= 8) return {width:u16(b,o + 5),height:u16(b,o + 3),animated:false};
      o += length;
    }
    return null;
  }
  function webp(b) {
    let result = null, animated = false;
    for (let o = 12; o + 8 <= b.length;) {
      const type = text(b,o,o + 4), size = l32(b,o + 4), c = o + 8;
      if (c + size > b.length) return null;
      if (type === 'ANIM' || type === 'ANMF') animated = true;
      if (type === 'VP8X' && size >= 10) { animated ||= Boolean(b[c] & 2); result ||= {width:l24(b,c + 4) + 1,height:l24(b,c + 7) + 1}; }
      else if (type === 'VP8 ' && size >= 10 && !result) result = {width:l16(b,c + 6) & 0x3fff,height:l16(b,c + 8) & 0x3fff};
      else if (type === 'VP8L' && size >= 5 && !result) { const bits = l32(b,c + 1); result = {width:(bits & 0x3fff) + 1,height:(bits >>> 14 & 0x3fff) + 1}; }
      o = c + size + (size & 1);
    }
    return result && {...result,animated};
  }
  function gif(b) {
    if (b.length < 14) return null;
    const table = flags => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
    let o = 13 + table(b[10]), count = 0;
    const skip = () => { while (o < b.length && b[o]) o += b[o] + 1; o++; };
    while (o < b.length && b[o] !== 0x3b) {
      const kind = b[o++];
      if (kind === 0x21) { o++; skip(); }
      else if (kind === 0x2c) { o += 9 + table(b[o + 8]) + 1; skip(); count++; }
      else return null;
    }
    return count ? {width:l16(b,6),height:l16(b,8),animated:count > 1} : null;
  }
  function boxes(b, start, end) {
    const list = [];
    for (let o = start; o + 8 <= end;) {
      let size = u32(b,o), header = 8;
      if (size === 1) { size = u32(b,o + 12) + u32(b,o + 8) * 0x100000000; header = 16; } else if (size === 0) size = end - o;
      if (size < header || o + size > end) return list;
      list.push({type:text(b,o + 4,o + 8),start:o + header,end:o + size});
      o += size;
    }
    return list;
  }
  function avif(b) {
    const top = boxes(b,0,b.length), ftyp = top[0];
    if (ftyp?.type !== 'ftyp') return null;
    const brands = [text(b,ftyp.start,ftyp.start + 4)];
    for (let o = ftyp.start + 8; o + 4 <= ftyp.end; o += 4) brands.push(text(b,o,o + 4));
    if (!brands.includes('avif')) return null;
    const child = (box, type, skip = 0) => box && boxes(b,box.start + skip,box.end).find(item => item.type === type);
    const ipco = child(child(top.find(box => box.type === 'meta'),'iprp',4),'ipco');
    const sizes = ipco ? boxes(b,ipco.start,ipco.end).filter(box => box.type === 'ispe' && box.end - box.start >= 12)
      .map(box => ({width:u32(b,box.start + 4),height:u32(b,box.start + 8)})) : [];
    if (!sizes.length) return null;
    return {...sizes.reduce((best, size) => size.width * size.height > best.width * best.height ? size : best),animated:brands.includes('avis')};
  }
  function sniff(b) {
    if (b.length >= 8 && b[0] === 0x89 && text(b,1,8) === 'PNG\r\n\x1a\n') return 'png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (b.length >= 12 && text(b,0,4) === 'RIFF' && text(b,8,12) === 'WEBP') return 'webp';
    if (b.length >= 6 && /^GIF8[79]a$/.test(text(b,0,6))) return 'gif';
    if (b.length >= 12 && text(b,4,8) === 'ftyp') return 'avif';
    return null;
  }
  const parsers = {png,jpeg,webp,gif,avif};
  // Returns {format,mime,width,height,animated} or null when the bytes are not a supported image.
  function inspect(bytes) {
    const format = sniff(bytes), info = format && parsers[format](bytes);
    return info && info.width > 0 && info.height > 0 ? {format,mime:formats[format],...info} : null;
  }
  function decode(base64) {
    if (!base64 || base64.length % 4 || base64.length > Math.ceil(maxBytes / 3) * 4 || !/^[a-z\d+/]+={0,2}$/i.test(base64)) return null;
    try { return Uint8Array.from(atob(base64),char => char.charCodeAt(0)); } catch { return null; }
  }
  // A data URL is safe for previews when its label matches the bytes and the image is static.
  function previewable(source) {
    const match = /^data:(image\/(?:png|jpeg|webp|gif|avif));base64,/.exec(typeof source === 'string' ? source : '');
    const bytes = match && decode(source.slice(match[0].length));
    const info = bytes && bytes.length <= maxBytes && inspect(bytes);
    return Boolean(info && info.mime === match[1] && !info.animated);
  }
  const ratioText = value => String(Math.round(value * 100) / 100);
  function ratioRange(slot) {
    const [w, h] = slotRatios[slot] || [];
    return w ? {ratio:`${w}:${h}`,min:w / h / tolerance,max:w / h * tolerance,text:`${ratioText(w / h / tolerance)}:1 至 ${ratioText(w / h * tolerance)}:1`} : null;
  }
  function ratioError(slot, width, height) {
    const range = ratioRange(slot), actual = width / height;
    if (!range || !width || !height || actual >= range.min - 1e-9 && actual <= range.max + 1e-9) return '';
    return `宽高比须在 ${range.text} 之间（建议 ${range.ratio}，当前约 ${ratioText(actual)}:1），请裁剪后再上传`;
  }
  globalThis.ZooWorkshopImageFormat = Object.freeze({formats,slotRatios,tolerance,maxBytes,accept,inspect,decode,previewable,ratioRange,ratioError});
})();
