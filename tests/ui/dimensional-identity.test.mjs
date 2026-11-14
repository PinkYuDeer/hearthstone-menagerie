import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../dist/js/dimensional-identity.js', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../../dist/js/identity-effects-preview.js', import.meta.url), 'utf8');
function harness(search = '') {
  const elements = new Map(), documentEvents = new Map(), copied = [];
  function get(id) {
    if (!elements.has(id)) elements.set(id, { value:'',checked:false,innerHTML:'',textContent:'',hidden:false,
      attributes:{},listeners:{},type:['preview-stars','preview-geometry','preview-is-me'].includes(id) ? 'checkbox' : 'text',
      addEventListener(name,callback) { this.listeners[name] = callback; },
      setAttribute(name,value) { this.attributes[name] = value; },
      click() { this.listeners.click?.({target:this}); },
    });
    return elements.get(id);
  }
  const kindInputs = ['player','god'].map(value => ({value,checked:false,listeners:{},addEventListener(name,callback) { this.listeners[name] = callback; }}));
  const body = {dataset:{},style:{properties:{},setProperty(name,value) { this.properties[name] = value; }}};
  const context = vm.createContext({document:{body,readyState:'complete',hidden:false,documentElement:{dataset:{theme:'dark'}},
    getElementById:get,querySelectorAll:()=>kindInputs,addEventListener(name,listener) { documentEvents.set(name,listener); }},
    URLSearchParams,URL,location:{search,href:'https://example.test/identity-effects-preview.html'+search},
    navigator:{clipboard:{async writeText(value) { copied.push(value); }}},
  });
  vm.runInContext(source,context);
  vm.runInContext(preview,context);
  return {effect:context.ZooDimensionalIdentity,get,body,kindInputs,copied,context,documentEvents};
}

test('effect settings bound untrusted URL values and name markup escapes HTML', () => {
  const h = harness();
  const settings = h.effect.settings({intensity:999,period:-100,palette:'<img>',stars:false});
  assert.equal(settings.intensity,140);
  assert.equal(settings.period,8);
  assert.equal(settings.palette,'silver');
  assert.equal(settings.stars,false);
  assert.equal(h.effect.settings({intensity:'NaN',period:null}).period,18);
  assert.equal(h.effect.settings({intensity:'NaN',period:null}).intensity,85);
  assert.doesNotMatch(h.effect.nameMarkup('<img onerror="evil">#1234'),/<img/);
  assert.match(h.effect.nameMarkup('<img>#1234'),/&lt;img&gt;#1234/);
  assert.match(h.effect.ornamentMarkup('seat'),/aria-hidden="true"/);
});

test('orbiters begin at different angles and obey the outer-orbit slowdown', () => {
  const markup = harness().effect.ornamentMarkup('leaderboard');
  const factors = [...markup.matchAll(/--dimension-orbit-factor:([\d.]+);--dimension-orbit-angle:(\d+)deg/g)]
    .map(([, factor, angle]) => ({ factor:Number(factor), angle:Number(angle) }));
  assert.equal(factors.length,8);
  assert.equal(new Set(factors.map(item => item.angle)).size,8);
  assert.ok(factors.every((item,index) => index === 0 || item.factor > factors[index - 1].factor));
});

test('replacement ornaments carry the elapsed page time for the mobile orbit animation', () => {
  const h = harness();
  h.context.document.timeline = { currentTime:740.6 };
  assert.match(h.effect.ornamentMarkup('seat'), /--dimension-phase:-741ms/);
  h.context.document.timeline.currentTime = 1840;
  assert.match(h.effect.ornamentMarkup('seat'), /--dimension-phase:-1840ms/);
});

test('tester preview decorates the seat and both scoreboards with no extra identity title', () => {
  const h = harness();
  const seat = h.get('preview-seats').innerHTML;
  assert.equal((seat.match(/class="seat-card/g)||[]).length,8);
  assert.match(seat,/seat-card occupied is-me dimensional-identity/);
  for (const id of ['preview-live','preview-final','preview-champion']) {
    const markup = h.get(id).innerHTML;
    assert.match(markup,/dimensional-identity/);
    assert.match(markup,/tester#1111/);
    assert.doesNotMatch(markup,/四维行者|星轨旅者|身份成就/);
  }
  assert.match(h.get('preview-final').innerHTML,/dimensional-history-row/);
  assert.match(h.get('preview-final').innerHTML,/dimensional-row-surface/);
  assert.equal((h.get('preview-live').innerHTML.match(/<li class=/g)||[]).length,9);
  assert.match(h.get('preview-champion').innerHTML,/27\.5/);
});

test('switching to god keeps the same name effects in live, final and round scoreboards', () => {
  const h = harness();
  const god = h.kindInputs[1];
  god.checked = true;
  god.listeners.change();
  assert.match(h.get('preview-live').innerHTML,/<li class="is-god dimensional-identity">/);
  assert.equal((h.get('preview-live').innerHTML.match(/tester#1111/g)||[]).length,1);
  assert.match(h.get('preview-final').innerHTML,/tester#1111[\s\S]*?上帝 · 共生/);
  assert.match(h.get('preview-champion').innerHTML,/本次胜利者 · 上帝/);
  h.get('preview-round').click();
  assert.match(h.get('preview-final').innerHTML,/dimensional-identity/);
  assert.match(h.get('preview-final').innerHTML,/tester#1111[\s\S]*?上帝 · 共生/);
  assert.equal(h.get('preview-round').attributes['aria-pressed'],'true');
  h.get('preview-total').click();
  assert.match(h.get('preview-final').innerHTML,/第 1 局/);
});

test('appearance controls pause, restore defaults and preserve all selected link settings', async () => {
  const h = harness('?glow=120&period=12&palette=violet&stars=0&kind=god&me=0');
  assert.equal(h.body.style.properties['--dimension-intensity'],1.2);
  assert.equal(h.body.style.properties['--dimension-period'],'12s');
  assert.equal(h.body.dataset.dimensionPalette,'violet');
  assert.equal(h.body.dataset.dimensionStars,'false');
  assert.doesNotMatch(h.get('preview-seats').innerHTML,/occupied is-me dimensional-identity/);
  h.get('preview-pause').click();
  assert.equal(h.body.dataset.dimensionPaused,'true');
  assert.equal(h.get('preview-pause').attributes['aria-pressed'],'true');
  await h.get('preview-copy').listeners.click();
  const copied = new URL(h.copied[0]);
  for (const [key,value] of Object.entries({glow:'120',period:'12',palette:'violet',stars:'0',geometry:'1',kind:'god',me:'0',theme:'dark'})) assert.equal(copied.searchParams.get(key),value);
  const intensity = h.get('preview-intensity');
  intensity.value = 65;
  intensity.listeners.input();
  assert.equal(h.body.style.properties['--dimension-intensity'],.65);
  h.get('preview-reset').click();
  assert.equal(h.body.style.properties['--dimension-period'],'18s');
  assert.equal(h.body.dataset.dimensionPaused,'false');
  assert.equal(h.body.dataset.dimensionStars,'true');
});
