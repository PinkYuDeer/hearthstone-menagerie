import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {normalizePreviewImages,acceptsPreviewMessage,previewMarkup,previewSlots} from '../../dist/js/workshop-preview.js';

const stored='/api/discussions/images/11111111-2222-4333-8444-555555555555';
const onePixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
test('skin preview admits only bounded local PNG drafts and stored workshop images in known slots',()=>{
  assert.equal(normalizePreviewImages([{slot:'seat',url:stored}]).get('seat'),stored);
  assert.equal(normalizePreviewImages([{slot:'champion',dataUrl:onePixel}]).get('champion'),onePixel);
  for(const source of ['https://example.com/skin.png','javascript:alert(1)','data:image/svg+xml,<svg onload=alert(1)>',stored+'?other=1','data:image/png;base64,aGVsbG8=',onePixel+'AAA=']) {
    assert.equal(normalizePreviewImages([{slot:'seat',url:source}]).size,0,source.slice(0,90));
  }
  assert.equal(normalizePreviewImages([{slot:'unknown',url:stored}]).size,0);
  assert.equal(normalizePreviewImages(Array.from({length:5},()=>({slot:'seat',url:stored}))).size,0);
  assert.equal(normalizePreviewImages([{slot:'seat',url:stored},{slot:'seat',url:'https://example.com/replace.png'}]).get('seat'),stored);
  assert.equal(normalizePreviewImages([{slot:'seat',dataUrl:'data:image/png;base64,'+'A'.repeat(2796208)}]).size,0);
});

test('preview admits static JPEG, WebP, GIF and AVIF drafts only when the label matches the bytes',()=>{
  const sample=name=>readFileSync(new URL('../fixtures/workshop-images/'+name,import.meta.url)).toString('base64');
  for(const [name,mime] of [['still.jpg','jpeg'],['still.webp','webp'],['lossless.webp','webp'],['still.gif','gif'],['still.avif','avif']]) {
    const source='data:image/'+mime+';base64,'+sample(name);
    assert.equal(normalizePreviewImages([{slot:'champion',dataUrl:source}]).get('champion'),source,name);
  }
  // A JPEG still labelled as PNG (old clients) or an animated image never reaches the page.
  for(const source of ['data:image/png;base64,'+sample('still.jpg'),'data:image/gif;base64,'+sample('animated.gif'),
    'data:image/webp;base64,'+sample('animated.webp'),'data:image/png;base64,'+sample('animated.png'),'data:image/svg+xml;base64,'+sample('still.jpg')]) {
    assert.equal(normalizePreviewImages([{slot:'champion',dataUrl:source}]).size,0,source.slice(0,40));
  }
});

test('local animation chunks are rejected before entering the static background preview',()=>{
  const prefix=Buffer.from([137,80,78,71,13,10,26,10]);
  const chunk=(type,data)=>{const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length,0);out.write(type,4);data.copy(out,8);return out;};
  const png=Buffer.concat([prefix,chunk('IHDR',Buffer.alloc(13)),chunk('acTL',Buffer.alloc(8)),chunk('IDAT',deflateSync(Buffer.from([0,255,255,255,255]))),chunk('IEND',Buffer.alloc(0))]);
  assert.equal(normalizePreviewImages([{slot:'seat',dataUrl:'data:image/png;base64,'+png.toString('base64')}]).size,0);
});

test('only the same-origin embedding parent may replace preview images or theme',()=>{
  const parent={},other={},origin='http://127.0.0.1:4176';
  const event={source:parent,origin,data:{type:'zoo:workshop-preview'}};
  assert.equal(acceptsPreviewMessage(event,parent,origin),true);
  assert.equal(acceptsPreviewMessage({...event,source:other},parent,origin),false);
  assert.equal(acceptsPreviewMessage({...event,origin:'https://evil.example'},parent,origin),false);
  assert.equal(acceptsPreviewMessage({...event,data:{type:'other'}},parent,origin),false);
});

test('preview uses the production seat, standings and champion renderers with isolated sample people',()=>{
  const seat=previewMarkup('seat'),long=previewMarkup('leaderboard-long'),short=previewMarkup('leaderboard-short'),champion=previewMarkup('champion');
  assert.deepEqual(previewSlots.map(slot=>slot.id),['seat','leaderboard-long','leaderboard-short','champion']);
  assert.match(seat,/class="seat-card occupied is-me"/);
  assert.match(seat,/data-action="leave-player"/);
  assert.equal((seat.match(/class="seat-card /g)||[]).length,8);
  assert.equal(long,short);
  assert.match(long,/class="panel scoreboard"/);
  assert.match(long,/class="leaderboard"/);
  assert.match(long,/最高 8 · 末局 8/);
  assert.match(champion,/class="champion-panel"/);
  assert.match(champion,/24<span>总积分/);
  for(const markup of [seat,long,champion]) assert.match(markup,/预览园长#1000/);
  assert.equal(previewMarkup('not-a-slot'),'');
});

test('preview page loads real room styles and only its independent adapter, with inert sample controls',()=>{
  const html=readFileSync(new URL('../../dist/workshop-preview.html',import.meta.url),'utf8');
  const js=readFileSync(new URL('../../dist/js/workshop-preview.js',import.meta.url),'utf8');
  assert.match(html,/css\/tournament.css/);
  assert.match(html,/css\/arena-world.css/);
  assert.match(html,/css\/dimensional-identity.css/);
  assert.doesNotMatch(html,/tournament\/main.js|dimensional-arena.js/);
  assert.match(js,/from '\.\/tournament\/seats.js'/);
  assert.match(js,/from '\.\/tournament\/room-header.js'/);
  assert.match(js,/from '\.\/tournament\/settlement.js'/);
  assert.match(js,/inert>/);
  assert.doesNotMatch(js,/fetch\(|WebSocket|\/api\/account|\/api\/skins/);
});
