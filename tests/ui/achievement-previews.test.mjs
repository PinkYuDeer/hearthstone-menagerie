import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const definitionsSource = readFileSync(new URL('../../dist/js/achievements.js', import.meta.url), 'utf8');
const rendererSource = readFileSync(new URL('../../dist/js/achievement-renderer.js', import.meta.url), 'utf8');
const previewSource = readFileSync(new URL('../../dist/js/achievement-previews.js', import.meta.url), 'utf8');
const cards = html => [...html.matchAll(/<(article|a)\b[\s\S]*?<\/\1>/g)].map(match => match[0]);
const identityCard = (html,id) => cards(html).find(card => card.includes('data-achievement-id="' + id + '"'));
const templateMarkup = html => html.match(/<template>([\s\S]*?)<\/template>/)?.[1] || '';
const liveMarkup = html => html.replace(/<template>[\s\S]*?<\/template>/g,'');

class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener) { this.listeners.set(type,[...this.listeners.get(type) || [],listener]); }
  dispatch(type, properties = {}) {
    const event = {type,target:this,defaultPrevented:false,preventDefault(){this.defaultPrevented = true;},...properties};
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
}

class Element extends Events {
  constructor({tag = 'span',classes = [],dataset = {},hidden = false,connected = false,box = {}} = {}) {
    super();
    this.tag = tag; this.classes = new Set(classes); this.dataset = {...dataset};
    this.hidden = hidden; this.rootConnected = connected; this.children = []; this.parentElement = null;
    this.hovered = false; this.textContent = ''; this.clientHeight = 100;
    this.box = {left:40,right:280,top:150,bottom:250,width:240,height:100,...box};
    const properties = new Map();
    this.style = {
      setProperty(name,value) { properties.set(name,value); },
      removeProperty(name) { properties.delete(name); },
      getPropertyValue(name) { return properties.get(name) || ''; },
    };
  }
  get isConnected() { return this.parentElement ? this.parentElement.isConnected : this.rootConnected; }
  matches(selector) {
    if (selector === ':hover') return this.hovered;
    if (selector === '[hidden]') return this.hidden;
    if (selector === '[data-achievement-preview]') return Object.hasOwn(this.dataset,'achievementPreview');
    if (selector === 'template') return this.tag === 'template';
    return selector.startsWith('.') && this.classes.has(selector.slice(1));
  }
  closest(selector) { for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
  contains(target) { for (let node = target; node; node = node.parentElement) if (node === this) return true; return false; }
  querySelectorAll(selector) {
    const matches = [];
    for (const child of this.children) {
      if (child.matches(selector)) matches.push(child);
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() { return this.box; }
  append(node) {
    if (node.tag === 'fragment') {
      for (const child of [...node.children]) this.append(child);
      return;
    }
    node.remove(); node.parentElement = this; this.children.push(node);
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
}

function rendererFixture({definitions,document = new Events(),window = new Events(),materials} = {}) {
  document.hidden ??= false;
  document.querySelectorAll ??= () => [];
  const requests = [], preference = new Events();
  preference.matches = false;
  const context = vm.createContext({
    document,window,Intl,Date,
    matchMedia:() => preference,
    fetch(...args) { requests.push(args); throw new Error('Achievement rendering must not request resources'); },
    ...(materials ? {ZooPrestigeMaterials:materials} : {}),
  });
  vm.runInContext(definitionsSource,context,{filename:'achievements.js'});
  if (definitions) context.ZOO_ACHIEVEMENTS = definitions;
  vm.runInContext('Math.random = () => 0.5;',context);
  vm.runInContext(rendererSource,context,{filename:'achievement-renderer.js'});
  return {context,renderer:context.ZooAchievementRenderer,definitions:context.ZOO_ACHIEVEMENTS,document,window,requests,preference};
}

function previewFixture({missingSection = false,width = 1000,height = 900} = {}) {
  const section = new Element({tag:'section',connected:true}), document = new Events(), window = new Events();
  document.activeElement = null; document.hidden = false;
  document.getElementById = id => !missingSection && id === 'account-identity-achievements' ? section : null;
  document.querySelectorAll = selector => selector === '.account-material-canvas' ? section.querySelectorAll(selector) : [];
  window.innerWidth = width; window.innerHeight = height;
  const mounts = [], surfaces = new Map(), contexts = [], disposed = [];
  const materials = {mount(canvases) {
    const live = new Set(canvases);
    mounts.push([...live]);
    for (const [canvas] of surfaces) if (!live.has(canvas) || !canvas.isConnected) { surfaces.delete(canvas); disposed.push(canvas); }
    for (const canvas of live) if (canvas.isConnected && !canvas.closest('[hidden]') && !surfaces.has(canvas)) {
      canvas.contextRequests++; contexts.push(canvas); surfaces.set(canvas,true);
    }
  }};
  const fixture = rendererFixture({document,window,materials});
  function makeCard(id, {cardBox = {},panelBox = {},withTemplate = true} = {}) {
    const card = new Element({tag:'article',dataset:{achievementPreview:'',identity:id},box:cardBox});
    const name = new Element({tag:'h3'}), panel = new Element({
      classes:['account-unlock-preview'],hidden:true,
      box:{left:40,right:350,top:260,bottom:430,width:310,height:170,...panelBox},
    });
    const visual = new Element({classes:['account-unlock-preview-visual']});
    card.append(name); card.append(panel); panel.append(visual); section.append(card);
    const template = new Element({tag:'template'});
    template.cloneCount = 0;
    const inertSource = new Element({tag:'fragment'});
    const sourceCard = new Element({classes:['account-unlock-preview-card']});
    const sourceCanvas = new Element({tag:'canvas',classes:['account-material-canvas'],dataset:{material:'brushed-gold'}});
    sourceCanvas.contextRequests = 0; sourceCard.append(sourceCanvas); inertSource.append(sourceCard);
    inertSource.cloneNode = deep => {
      assert.equal(deep,true);
      template.cloneCount++;
      const fragment = new Element({tag:'fragment'}), clone = new Element({classes:['account-unlock-preview-card']});
      const canvas = new Element({tag:'canvas',classes:['account-material-canvas'],dataset:{material:'brushed-gold'}});
      canvas.contextRequests = 0; clone.append(canvas); fragment.append(clone); return fragment;
    };
    template.content = inertSource;
    if (withTemplate) visual.append(template);
    return {card,name,panel,visual,template,sourceCanvas,
      get clone() { return visual.querySelector('.account-unlock-preview-card'); },
      get canvas() { return visual.querySelector('.account-material-canvas'); },
    };
  }
  vm.runInContext(previewSource,fixture.context,{filename:'achievement-previews.js'});
  return {...fixture,section,mounts,surfaces,contexts,disposed,makeCard,
    pointerIn(target,relatedTarget = null) { return section.dispatch('pointerover',{target,relatedTarget}); },
    pointerOut(target,relatedTarget = null) { return section.dispatch('pointerout',{target,relatedTarget}); },
    focusIn(target) { document.activeElement = target; return section.dispatch('focusin',{target}); },
    focusOut(target,relatedTarget = null) { document.activeElement = relatedTarget; return section.dispatch('focusout',{target,relatedTarget}); },
  };
}

test('own locked identities provide inert full-color previews, keyboard descriptions and the matching application controls', () => {
  const {renderer,requests} = rendererFixture();
  const result = renderer.render({achievements:[]});
  assert.equal(result.identity.items.length,3);
  for (const [id,effect] of [['management',/data-material="brushed-gold"/],['sponsor',/data-material="liquid-gold"/],['co_creator',/account-star-chain/]]) {
    const markup = identityCard(result.identity.html,id), preview = templateMarkup(markup);
    assert.ok(markup); assert.ok(preview);
    assert.match(markup,/account-identity-locked/);
    assert.match(markup,/data-achievement-preview tabindex="0" aria-describedby="account-unlock-/);
    assert.match(markup,new RegExp('id="account-unlock-' + id + '" role="tooltip" hidden'));
    assert.match(preview,/account-unlock-preview-card/);
    assert.match(preview,effect);
    assert.match(preview,/account-identity-icon/);
    assert.doesNotMatch(preview,/account-identity-locked|account-identity-lockmark|未解锁/);
    assert.doesNotMatch(liveMarkup(markup),/account-unlock-preview-card/);
  }
  const sponsor = identityCard(result.identity.html,'sponsor'), management = identityCard(result.identity.html,'management');
  for (const [id,markup] of [['sponsor',sponsor],['management',management]]) {
    assert.match(markup,new RegExp('data-' + id + '-open role="button" aria-haspopup="dialog" aria-controls="account-' + id + '-dialog"'));
    assert.match(markup,/悬浮预览解锁样式 · 点击申请/);
  }
  assert.match(sponsor,/点击填写表单告知意愿或直接联系管理沟通具体事项。/);
  assert.match(management,/联系萌友小酒馆管理沟通建设想法/);
  const creator = identityCard(result.identity.html,'co_creator');
  assert.doesNotMatch(creator,/data-(?:sponsor|management)-open/);
  assert.match(creator,/^<article\b/);
  assert.doesNotMatch(creator,/^<article[^>]*\bhref=/);
  assert.match(creator,/<a class="account-identity-link"/);
  assert.match(creator,/href="\/discussions" aria-label="共同创作者，前往动物议事厅"/);
  assert.deepEqual(requests,[]);
});

test('earned identities retain their actual appearance and their private application conversation entry', () => {
  const {renderer} = rendererFixture();
  const result = renderer.render({achievements:['management','sponsor','co_creator'].map(id => ({id,earnedAt:'2026-10-14T12:00:00Z'}))});
  assert.equal(result.identity.items.length,3);
  for (const id of ['management','sponsor','co_creator']) {
    const markup = identityCard(result.identity.html,id);
    assert.ok(markup);
    assert.match(markup,/身份成就/);
    assert.match(markup,/获得/);
    assert.doesNotMatch(markup,/account-identity-locked|data-achievement-preview|<template>/);
    if (id === 'co_creator') {
      assert.doesNotMatch(markup,/data-sponsor-open|data-management-open/);
      assert.match(markup,/^<article\b/);
      assert.doesNotMatch(markup,/^<article[^>]*\bhref=/);
      assert.match(markup,/<a class="account-identity-link"/);
      assert.match(markup,/href="\/discussions"/);
    }
    else assert.match(markup,new RegExp('data-' + id + '-open role="button" tabindex="0"'));
  }
});

test('co-creator discussion entry is an independent link on public and catalog cards too', () => {
  const {renderer} = rendererFixture();
  const account = {achievements:[{id:'co_creator',earnedAt:'2026-10-14T12:00:00Z'}]};
  for (const options of [{publicProfile:true}, {mode:'catalog'}]) {
    for (const current of [account, null]) {
      const markup = identityCard(renderer.render(current,options).identity.html,'co_creator');
      if (!markup) { assert.equal(options.publicProfile,true); continue; }
      assert.match(markup,/^<article\b/);
      assert.doesNotMatch(markup,/^<article[^>]*\bhref=/);
      assert.match(markup,/<a class="account-identity-link" href="\/discussions"[^>]*>动物议事厅/);
    }
  }
});

test('public profiles reveal only earned identities, and hidden achievements reveal none', () => {
  const {renderer} = rendererFixture(), account = {achievements:[{id:'sponsor',earnedAt:'2026-10-14'}]};
  const publicResult = renderer.render(account,{publicProfile:true});
  assert.equal(publicResult.identity.items.length,1);
  assert.match(publicResult.identity.html,/data-identity="sponsor"/);
  assert.doesNotMatch(publicResult.identity.html,/未解锁|data-achievement-preview|<template>|data-(?:management|sponsor)-open/);
  const hidden = renderer.render({...account,privacy:{hideAchievements:true}},{publicProfile:true});
  assert.equal(hidden.identity.items.length,0);
  assert.equal(hidden.identity.html,'');
  assert.equal(hidden.gameplay.html,'');
  assert.equal(hidden.tutorial.items.length,2);
});

test('catalog identity cards keep catalog links and avoid profile-only preview or dialog behavior', () => {
  const {renderer} = rendererFixture();
  const result = renderer.render(null,{mode:'catalog'});
  assert.equal(result.identity.items.length,3);
  assert.doesNotMatch(result.identity.html,/data-achievement-preview|account-unlock-preview|<template>|data-sponsor-open|data-management-open/);
  assert.match(identityCard(result.identity.html,'sponsor'),/href="\/profile#achievements"/);
  assert.match(identityCard(result.identity.html,'management'),/role="tooltip"/);
  const earned = renderer.render({achievements:[{id:'developer',earnedAt:'2026-10-14'}]},{mode:'catalog'});
  assert.match(earned.identity.html,/data-identity="developer"/);
  assert.doesNotMatch(earned.identity.html,/data-achievement-preview|<template>/);
});

test('preview labels and hints escape custom definition text in both inert and live markup', () => {
  const base = rendererFixture();
  const definitions = Array.from(base.definitions,item => item.id === 'sponsor'
    ? {...item,opportunityTitle:'赞助伙伴"><img src=x>',hint:'<script>bad()</script>'} : item);
  const {renderer} = rendererFixture({definitions});
  const markup = identityCard(renderer.render(null).identity.html,'sponsor');
  assert.match(templateMarkup(markup),/赞助伙伴&quot;&gt;&lt;img src=x&gt;/);
  assert.match(markup,/&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(markup,/<img\b|<script\b/);
});

test('preview templates consume no live material resources before interaction and hover fetches nothing', () => {
  const h = previewFixture(), a = h.makeCard('management');
  h.renderer.mount();
  assert.equal(a.template.cloneCount,0);
  assert.equal(a.sourceCanvas.isConnected,false);
  assert.equal(a.sourceCanvas.contextRequests,0);
  assert.equal(h.contexts.length,0);
  assert.equal(h.surfaces.size,0);
  h.pointerIn(a.name);
  assert.equal(a.template.cloneCount,1);
  assert.equal(a.panel.hidden,false);
  assert.equal(a.panel.dataset.previewActive,'true');
  assert.equal(h.contexts.length,1);
  assert.equal(h.surfaces.size,1);
  assert.equal(a.sourceCanvas.contextRequests,0);
  assert.deepEqual(h.requests,[]);
});

test('moving between nested card and preview children keeps one clone and one live material', () => {
  const h = previewFixture(), a = h.makeCard('management');
  h.pointerIn(a.card);
  const clone = a.clone, canvas = a.canvas, initialMounts = h.mounts.length;
  h.pointerOut(a.name,a.panel);
  h.pointerIn(a.panel,a.name);
  h.pointerOut(a.panel,clone);
  h.pointerIn(clone,a.panel);
  assert.equal(a.template.cloneCount,1);
  assert.equal(a.clone,clone);
  assert.equal(h.mounts.length,initialMounts);
  assert.equal(canvas.contextRequests,1);
  assert.equal(a.panel.hidden,false);
  h.pointerOut(clone,new Element());
  assert.equal(a.panel.hidden,true);
  assert.equal(a.panel.dataset.previewActive,undefined);
  assert.equal(a.clone,null);
  assert.equal(h.surfaces.size,0);
  assert.deepEqual(h.disposed,[canvas]);
});

test('switching cards disposes the old preview before mounting the next one', () => {
  const h = previewFixture(), a = h.makeCard('management'), b = h.makeCard('sponsor');
  h.pointerIn(a.name);
  const old = a.canvas;
  h.pointerIn(b.name,a.name);
  assert.equal(a.panel.hidden,true); assert.equal(a.clone,null);
  assert.equal(b.panel.hidden,false);
  assert.equal(a.template.cloneCount,1); assert.equal(b.template.cloneCount,1);
  assert.deepEqual(h.disposed,[old]);
  assert.equal(h.surfaces.size,1);
  assert.ok(h.surfaces.has(b.canvas));
  h.pointerIn(a.name,b.name);
  assert.equal(a.template.cloneCount,2);
  assert.equal(b.clone,null);
  assert.equal(h.surfaces.size,1);
});

test('keyboard focus opens previews, stays within the card, and preserves them while a pointer remains over it', () => {
  const h = previewFixture(), a = h.makeCard('management'), outside = new Element();
  h.focusIn(a.card);
  assert.equal(a.panel.hidden,false);
  h.pointerOut(a.card,outside);
  assert.equal(a.panel.hidden,false,'leaving with the pointer keeps a keyboard-focused preview');
  h.focusOut(a.card,a.name); h.focusIn(a.name);
  assert.equal(a.template.cloneCount,1);
  a.card.hovered = true;
  h.focusOut(a.name,outside);
  assert.equal(a.panel.hidden,false,'blurring keeps the preview while hovering inside it');
  a.card.hovered = false;
  h.pointerOut(a.card,outside);
  assert.equal(a.panel.hidden,true);
  assert.equal(h.surfaces.size,0);
  h.focusIn(a.card); h.focusOut(a.card,outside);
  assert.equal(a.panel.hidden,true);
});

test('Escape dismisses and releases the active preview while unrelated keys and inactive escapes do nothing', () => {
  const h = previewFixture(), a = h.makeCard('management');
  h.focusIn(a.card);
  const unrelated = h.section.dispatch('keydown',{key:'ArrowDown',target:a.card});
  assert.equal(unrelated.defaultPrevented,false);
  assert.equal(a.panel.hidden,false);
  const escape = h.section.dispatch('keydown',{key:'Escape',target:a.card});
  assert.equal(escape.defaultPrevented,true);
  assert.equal(a.panel.hidden,true);
  assert.equal(a.clone,null);
  assert.equal(h.surfaces.size,0);
  const mounts = h.mounts.length;
  const inactive = h.section.dispatch('keydown',{key:'Escape',target:a.card});
  assert.equal(inactive.defaultPrevented,false);
  assert.equal(h.mounts.length,mounts);
});

test('preview positioning shifts overflowing edges inward and moves above only when there is room', () => {
  const h = previewFixture({width:390,height:700});
  const a = h.makeCard('management',{cardBox:{top:520},panelBox:{left:220,right:530,bottom:820,height:170}});
  h.pointerIn(a.name);
  assert.equal(a.panel.style.getPropertyValue('--achievement-preview-shift'),'-156px');
  assert.equal(a.panel.dataset.previewSide,'above');
  a.panel.box = {...a.panel.box,left:4,right:314,bottom:500};
  h.window.dispatch('resize');
  assert.equal(a.panel.style.getPropertyValue('--achievement-preview-shift'),'12px');
  assert.equal(a.panel.dataset.previewSide,undefined);
  a.panel.box = {...a.panel.box,left:40,right:350,bottom:850};
  a.card.box.top = 100;
  h.window.dispatch('scroll');
  assert.equal(a.panel.style.getPropertyValue('--achievement-preview-shift'),'0px');
  assert.equal(a.panel.dataset.previewSide,undefined,'a panel cannot move above if there is no room');
});

test('pagehide and detached cards release active previews without leaving material instances running', () => {
  const h = previewFixture(), a = h.makeCard('management');
  h.pointerIn(a.name);
  h.window.dispatch('pagehide');
  assert.equal(a.panel.hidden,true); assert.equal(a.clone,null); assert.equal(h.surfaces.size,0);
  h.pointerIn(a.name);
  assert.equal(a.template.cloneCount,2);
  a.card.remove();
  h.window.dispatch('scroll');
  assert.equal(a.panel.hidden,true); assert.equal(a.clone,null); assert.equal(h.surfaces.size,0);
  assert.equal(h.disposed.length,2);
});

test('missing profile sections or incomplete preview markup are harmless and create no resources', () => {
  const missing = previewFixture({missingSection:true});
  assert.equal(missing.window.listeners.has('resize'),false);
  assert.equal(missing.mounts.length,0);
  const h = previewFixture(), a = h.makeCard('management',{withTemplate:false});
  assert.doesNotThrow(() => h.pointerIn(a.name));
  assert.equal(a.panel.hidden,true);
  assert.equal(h.contexts.length,0);
  assert.equal(h.mounts.length,0);
});

test('preview mount calls preserve existing matrix animations and stop them only when hidden or detached', () => {
  const root = new Element({connected:true}), stream = new Element(), animations = [];
  root.append(stream);
  stream.animate = (keyframes,options) => {
    const animation = {keyframes,options,cancels:0,cancel(){this.cancels++;},onfinish:null};
    animations.push(animation); return animation;
  };
  const document = new Events();
  document.querySelectorAll = selector => selector === '.account-matrix-code>span' && stream.isConnected ? [stream] : [];
  const {renderer} = rendererFixture({document});
  renderer.mount();
  assert.equal(animations.length,1);
  const first = animations[0], firstFinish = first.onfinish;
  renderer.mount(); renderer.mount();
  assert.equal(animations.length,1);
  assert.equal(first.cancels,0);
  assert.equal(first.onfinish,firstFinish);
  root.hidden = true;
  renderer.mount();
  assert.equal(first.cancels,1);
  assert.equal(first.onfinish,null);
  assert.equal(stream.dataset.prestigeMotionBound,undefined);
  root.hidden = false;
  renderer.mount();
  assert.equal(animations.length,2);
  stream.remove(); renderer.mount();
  assert.equal(animations[1].cancels,1);
  assert.equal(stream.dataset.prestigeMotionBound,undefined);
});
