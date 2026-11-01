import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const sources=Object.fromEntries(['theme','theme-assets','homepage-loader','arena-entry','scene'].map(name=>
  [name,readFileSync(new URL(`../../dist/js/${name}.js`,import.meta.url),'utf8')]));
const paths={
  dark:{backdrop:'/assets/night-sky/nebula.webp',foreground:'/assets/night-sky/clouds.webp'},
  light:{backdrop:'/assets/backgrounds/cloud-reference-expanded-v3.webp',foreground:'/assets/backgrounds/cloud-reference-pink.jpg'},
};
const flush=async()=>{for(let index=0;index<40;index++)await Promise.resolve();};
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}

class Surface {
  constructor(){
    this.listeners=new Map();this.attributes=new Map();this.dataset={};this.styles=new Map();this.children=[];
    this.style={setProperty:(name,value)=>this.styles.set(name,value),getPropertyValue:name=>this.styles.get(name)||''};
    const classes=new Set();
    this.classList={contains:name=>classes.has(name),add:(...names)=>names.forEach(name=>classes.add(name)),
      remove:(...names)=>names.forEach(name=>classes.delete(name)),toggle(name,force){const enabled=force??!classes.has(name);if(enabled)classes.add(name);else classes.delete(name);return enabled;}};
    this.hidden=false;this.inert=false;this.isConnected=true;this.textContent='';this.complete=true;this.naturalWidth=100;
    this.offsetTop=0;this.offsetHeight=900;this.clientHeight=900;this.clientWidth=1200;
  }
  addEventListener(type,handler,options){const list=this.listeners.get(type)||[];list.push({handler,once:!!options?.once});this.listeners.set(type,list);}
  removeEventListener(type,handler){this.listeners.set(type,(this.listeners.get(type)||[]).filter(listener=>listener.handler!==handler));}
  dispatchEvent(event){for(const listener of [...this.listeners.get(event.type)||[]]){listener.handler(event);if(listener.once)this.removeEventListener(event.type,listener.handler);}return true;}
  fire(type,extra={}){this.dispatchEvent({type,target:this,preventDefault(){},...extra});}
  setAttribute(name,value){this.attributes.set(name,String(value));}
  removeAttribute(name){this.attributes.delete(name);}
  querySelector(){return null;}
  querySelectorAll(){return [];}
  contains(element){return element===this||this.children.some(child=>child.contains(element));}
  append(...children){this.children.push(...children);}
  getBoundingClientRect(){return {left:0,top:0,right:1200,bottom:this.offsetHeight,height:this.offsetHeight};}
  async decode(){}
  focus(){}
  closest(){return null;}
}

function fixture({theme='dark',page='none',reduced=false,savedTheme,systemDark=false,bootstrapPending=false,wide=false}={}){
  const selectedPaths=wide?{...paths,dark:{backdrop:'/assets/night-sky/nebula-large.webp',foreground:'/assets/night-sky/clouds-large.webp'}}:paths;
  const root=new Surface(),body=new Surface(),events=new Surface(),documentEvents=new Surface(),meta=new Surface();
  root.dataset.theme=theme;
  const elements=new Map(),images=[],frames=new Map(),timers=new Map(),marks=[],emissions=[],storage=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,new Surface());return elements.get(id);};
  const world=element('.scene-world'),clouds=element('.scene-clouds'),worldImage=new Surface(),cloudImage=new Surface();
  worldImage.src='http://zoo.test/assets/backgrounds/cloud-reference-expanded-v3.webp';cloudImage.src='http://zoo.test/assets/backgrounds/cloud-reference-pink.jpg';
  worldImage.closest=selector=>selector.split(',').includes('.scene-world')?world:null;
  cloudImage.closest=selector=>selector.split(',').includes('.scene-clouds')?clouds:null;
  const scene=element('zoo-scene');scene.offsetHeight=2400;
  scene.querySelector=selector=>selector==='.sky-god-card'?null:element(selector);
  scene.querySelectorAll=selector=>selector==='.scene-layer img'?[worldImage,cloudImage]:selector==='.scene-progress i'?[element('progress-0'),element('progress-1')]:[];
  const homepageLoader=element('homepage-loader'),homepageActions=element('.homepage-loader-actions');
  homepageLoader.querySelector=selector=>selector==='.homepage-loader-actions'?homepageActions:null;
  const main=element('main'),contentRoots=[element('skip'),element('topbar'),main,element('footer')];
  if(page==='homepage')root.classList.add('homepage-loading');
  const arenaScene=element('.arena-entry-scene'),arenaLoader=element('.arena-loader'),arenaActions=element('.arena-loader-actions');
  arenaScene.querySelector=element;arenaLoader.querySelector=selector=>selector==='.arena-loader-actions'?arenaActions:null;
  const app=element('app'),panel=element('panel'),panelImage=new Surface();panelImage.src='http://zoo.test/assets/portrait.webp';
  panel.querySelectorAll=selector=>selector==='img'?[panelImage]:[];
  app.querySelector=()=>panel;
  const cue=element('.scene-scroll-cue');cue.querySelector=()=>element('cue-span');
  const button=element('theme-toggle'),buttonLabel=element('.theme-toggle-label');button.querySelector=()=>buttonLabel;
  const system=new Surface();system.matches=systemDark;
  const motion=new Surface();motion.matches=reduced;
  if(savedTheme!==undefined)storage.set('zoo_theme',savedTheme);
  const bootstrap=deferred();if(!bootstrapPending)bootstrap.resolve();
  let frameId=0,timerId=0;
  class Image extends Surface {
    constructor(){super();this.decoding='';this.decodeCalls=0;this.gate=deferred();images.push(this);}
    set src(value){this.source=new URL(value,'http://zoo.test/').href;queueMicrotask(()=>this.fire('load'));}
    get src(){return this.source;}
    decode(){this.decodeCalls++;return Object.values(selectedPaths).some(group=>Object.values(group).includes(new URL(this.src).pathname))?this.gate.promise:Promise.resolve();}
  }
  const document={documentElement:root,body,baseURI:'http://zoo.test/',readyState:'complete',fonts:null,activeElement:body,
    getElementById:id=>id==='zoo-scene'?(page==='homepage'?scene:null):element(id),
    querySelector:selector=>selector==='meta[name="theme-color"]'?meta:selector==='main'?main:
      selector==='.arena-entry-scene'?arenaScene:selector==='.arena-loader'?arenaLoader:
      selector==='.topbar[data-scene-navigation]'?element('navigation'):null,
    querySelectorAll:selector=>selector==='.scene-world > img'?(page==='homepage'?[worldImage]:[]):
      selector==='.scene-clouds > img'?(page==='homepage'?[cloudImage]:[]):
      selector==='body > .skip, body > .topbar, body > main, body > footer'?contentRoots:[],
    createElement:()=>new Surface(),addEventListener:documentEvents.addEventListener.bind(documentEvents),
  };
  const window={ZOO_ARENA_BOOTSTRAP:bootstrap.promise,ZOO_ROLES:[],ZOO_PHOTOS:[],
    addEventListener:events.addEventListener.bind(events),removeEventListener:events.removeEventListener.bind(events),
    dispatchEvent:event=>{emissions.push(event);return events.dispatchEvent(event);},
    matchMedia:query=>query.includes('prefers-color-scheme')?system:query.includes('prefers-reduced-motion')?motion:{matches:wide&&query.includes('min-width: 1600px'),addEventListener(){}},
  };
  const context=createContext({document,window,Image,URL,DOMException,AbortController,queueMicrotask,
    CustomEvent:class {constructor(type,options){this.type=type;this.detail=options?.detail;}},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    addEventListener:window.addEventListener,removeEventListener:window.removeEventListener,dispatchEvent:window.dispatchEvent,
    matchMedia:window.matchMedia,performance:{mark:name=>marks.push(name)},
    MutationObserver:class {observe(){}disconnect(){}},IntersectionObserver:class {observe(){}disconnect(){}},
    requestAnimationFrame:callback=>{frames.set(++frameId,callback);return frameId;},cancelAnimationFrame:id=>frames.delete(id),
    setTimeout:(callback,delay)=>{timers.set(++timerId,{callback,delay});return timerId;},clearTimeout:id=>timers.delete(id),
    getComputedStyle:()=>({bottom:'0px'}),location:{hash:''},innerWidth:1200,innerHeight:900,scrollX:0,scrollY:0,scrollTo(){},
  });
  const run=name=>runInContext(sources[name],context,{filename:`dist/${name}.js`});
  const imageFor=(theme,part='backdrop',last=true)=>{
    const list=images.filter(image=>new URL(image.src).pathname===selectedPaths[theme][part]);
    assert.ok(list.length,`${theme} ${part} was requested`);return last?list.at(-1):list[0];
  };
  return {run,context,window,root,body,scene,worldImage,cloudImage,images,marks,emissions,timers,frames,storage,button,buttonLabel,meta,system,motion,
    panel,homepageLoader,homepageActions,arenaActions,contentRoots,bootstrap,imageFor,
    changeTheme(next){root.dataset.theme=next;window.dispatchEvent(new context.CustomEvent('zoo:theme-change',{detail:{theme:next}}));},
    resolveTheme(next){for(const part of ['backdrop','foreground'])imageFor(next,part).gate.resolve();},
    async frame(time=0){const queued=[...frames.entries()];for(const [id,callback]of queued){frames.delete(id);callback(time);}await flush();},
    css(){return {backdrop:root.styles.get('--cloud-backdrop-image'),foreground:root.styles.get('--cloud-foreground-image')};},
    readyEvents(){return emissions.filter(event=>event.type==='zoo:cloud-assets-ready');},
  };
}

test('first dark visit decodes both local night assets before committing the matching scene and CSS pair',async()=>{
  const f=fixture({page:'homepage'});f.run('theme-assets');await flush();
  assert.equal(f.images.length,2);assert.equal(f.imageFor('dark').decodeCalls,1);assert.equal(f.imageFor('dark','foreground').decodeCalls,1);
  assert.equal(f.root.dataset.themeCloudState,'loading');assert.deepEqual(f.css(),{backdrop:undefined,foreground:undefined});
  const waiting=f.window.ZOO_THEME_ASSETS.prepare();f.imageFor('dark').gate.resolve();await flush();
  assert.equal(f.readyEvents().length,0);assert.deepEqual(f.css(),{backdrop:undefined,foreground:undefined});
  f.imageFor('dark','foreground').gate.resolve();const result=await waiting;
  assert.equal(result.theme,'dark');assert.equal(f.window.ZOO_THEME_ASSETS.isCurrent(result),true);
  assert.equal(f.root.dataset.themeCloudState,'ready');assert.equal(f.root.dataset.themeCloudTheme,'dark');
  assert.match(f.css().backdrop,/night-sky\/nebula\.webp/);assert.match(f.css().foreground,/night-sky\/clouds\.webp/);
  assert.equal(f.worldImage.src,result.backdrop);assert.equal(f.cloudImage.src,result.foreground);assert.equal(f.readyEvents().length,1);
  assert.equal(f.images.length,2,'prepare shares the initial decode work');
});

test('switching a ready theme retains its complete image pair until the new pair has decoded',async()=>{
  const f=fixture();f.run('theme-assets');await flush();f.resolveTheme('dark');const previous=await f.window.ZOO_THEME_ASSETS.prepare();
  const previousCSS=f.css();f.changeTheme('light');await flush();assert.deepEqual(f.css(),previousCSS);
  assert.equal(f.window.ZOO_THEME_ASSETS.isCurrent(previous),false);f.imageFor('light').gate.resolve();await flush();assert.deepEqual(f.css(),previousCSS);
  f.imageFor('light','foreground').gate.resolve();const current=await f.window.ZOO_THEME_ASSETS.prepare();
  assert.equal(current.theme,'light');assert.equal(f.root.dataset.themeCloudTheme,'light');assert.match(f.css().backdrop,/cloud-reference-expanded/);
  f.changeTheme('dark');const restored=await f.window.ZOO_THEME_ASSETS.prepare();
  assert.equal(restored.theme,'dark');assert.deepEqual(f.css(),previousCSS);assert.equal(f.images.length,4,'returning to a decoded theme reuses the cache');
});

test('wide-screen entrance waits for both larger night assets and commits them as one pair',async()=>{
  const f=fixture({page:'homepage',wide:true});f.run('theme-assets');await flush();
  const waiting=f.window.ZOO_THEME_ASSETS.prepare();
  assert.match(f.imageFor('dark').src,/nebula-large\.webp$/);
  assert.match(f.imageFor('dark','foreground').src,/clouds-large\.webp$/);
  f.imageFor('dark').gate.resolve();await flush();
  assert.equal(f.root.dataset.themeCloudState,'loading');assert.equal(f.readyEvents().length,0);
  f.imageFor('dark','foreground').gate.resolve();await waiting;
  assert.equal(f.root.dataset.themeCloudState,'ready');assert.match(f.css().backdrop,/nebula-large\.webp/);
  assert.match(f.css().foreground,/clouds-large\.webp/);assert.equal(f.images.length,2);
});

test('a slow obsolete decode cannot replace the newer theme, and prepare follows the current theme',async()=>{
  const f=fixture();f.run('theme-assets');await flush();const waiting=f.window.ZOO_THEME_ASSETS.prepare();
  f.changeTheme('light');await flush();f.resolveTheme('light');const current=await f.window.ZOO_THEME_ASSETS.prepare();
  const currentCSS=f.css();f.resolveTheme('dark');assert.equal((await waiting).theme,'light');await flush();
  assert.deepEqual(f.css(),currentCSS);assert.equal(f.root.dataset.themeCloudTheme,'light');assert.equal(f.readyEvents().length,1);
  assert.equal(f.window.ZOO_THEME_ASSETS.isCurrent(current),true);
});

test('a late failure from the obsolete theme cannot replace the ready state or reject the current wait',async()=>{
  const f=fixture();f.run('theme-assets');await flush();const waiting=f.window.ZOO_THEME_ASSETS.prepare();
  f.changeTheme('light');await flush();f.resolveTheme('light');await f.window.ZOO_THEME_ASSETS.prepare();
  f.imageFor('dark').gate.reject(new Error('old decode failed'));f.imageFor('dark','foreground').gate.resolve();
  assert.equal((await waiting).theme,'light');assert.equal(f.root.dataset.themeCloudState,'ready');assert.equal(f.readyEvents().length,1);
});

test('a failed current decode preserves the old pair and explicit retry reloads both assets before committing',async()=>{
  const f=fixture({theme:'light'});f.run('theme-assets');await flush();f.resolveTheme('light');await f.window.ZOO_THEME_ASSETS.prepare();
  const previous=f.css();f.changeTheme('dark');await flush();const failed=f.window.ZOO_THEME_ASSETS.prepare();
  f.imageFor('dark').gate.resolve();f.imageFor('dark','foreground').gate.reject(new Error('failed night cloud decode'));
  await assert.rejects(failed,/failed night cloud decode/);assert.equal(f.root.dataset.themeCloudState,'error');assert.deepEqual(f.css(),previous);
  const retried=f.window.ZOO_THEME_ASSETS.prepare({retry:true});await flush();
  for(const part of ['backdrop','foreground'])assert.ok(new URL(f.imageFor('dark',part).src).searchParams.has('sky-retry'));
  f.imageFor('dark').gate.resolve();await flush();assert.deepEqual(f.css(),previous);f.imageFor('dark','foreground').gate.resolve();
  const result=await retried;assert.equal(result.theme,'dark');assert.equal(f.root.dataset.themeCloudState,'ready');assert.equal(f.readyEvents().length,2);
});

test('aborting an entrance wait does not cancel the shared theme decode or prevent another wait from succeeding',async()=>{
  const f=fixture();f.run('theme-assets');await flush();const controller=new AbortController();
  const cancelled=f.window.ZOO_THEME_ASSETS.prepare({signal:controller.signal}),other=f.window.ZOO_THEME_ASSETS.prepare();
  controller.abort();await assert.rejects(cancelled,error=>error.name==='AbortError');assert.equal(f.root.dataset.themeCloudState,'loading');
  f.resolveTheme('dark');assert.equal((await other).theme,'dark');assert.equal(f.images.length,2);
});

test('saved preference, toggle, storage and system changes drive the real theme manager without redundant reloads',async()=>{
  const f=fixture({theme:'light',savedTheme:'dark'});f.run('theme');f.run('theme-assets');await flush();
  assert.equal(f.root.dataset.theme,'dark');assert.equal(f.button.attributes.get('aria-pressed'),'true');assert.equal(f.buttonLabel.textContent,'亮色');
  f.resolveTheme('dark');await f.window.ZOO_THEME_ASSETS.prepare();f.button.fire('click');await flush();
  assert.equal(f.storage.get('zoo_theme'),'light');assert.equal(f.root.dataset.theme,'light');assert.equal(f.buttonLabel.textContent,'暗色');
  f.resolveTheme('light');await f.window.ZOO_THEME_ASSETS.prepare();f.system.matches=true;f.system.fire('change');await flush();
  assert.equal(f.root.dataset.theme,'light','an explicit preference takes precedence over the operating system');assert.equal(f.images.length,4);
  f.window.dispatchEvent({type:'storage',key:'zoo_theme',newValue:null});await f.window.ZOO_THEME_ASSETS.prepare();
  assert.equal(f.root.dataset.theme,'dark');assert.equal(f.meta.attributes.get('content'),'#141524');assert.equal(f.images.length,4);
  const readyCount=f.readyEvents().length;f.window.dispatchEvent({type:'storage',key:'unrelated',newValue:'light'});await flush();
  assert.equal(f.root.dataset.theme,'dark');assert.equal(f.readyEvents().length,readyCount);
});

for(const reduced of [false,true])test(`homepage entrance waits for the dark pair before opening the forest (${reduced?'reduced':'normal'} motion)`,async()=>{
  const f=fixture({page:'homepage',reduced});f.run('theme-assets');f.run('scene');f.run('homepage-loader');await flush();await f.frame();
  assert.equal(f.root.classList.contains('homepage-loading'),true);assert.equal(f.contentRoots.every(node=>node.inert),true);
  assert.equal(f.marks.includes('homepage-loader:assets-ready'),false);assert.equal(f.emissions.some(event=>event.type==='homepage:ready'),false);
  assert.equal([...f.timers.values()].some(timer=>timer.delay===100),false,'the actual scene has not scheduled its curtain opening');
  assert.equal(f.scene.querySelector('.scene-curtain-left').style.transition,undefined);
  assert.equal(f.root.dataset.homepageLoadTotal,'3','the two shared cloud assets count once alongside the loader poster');
  f.imageFor('dark').gate.resolve();await flush();await f.frame();assert.equal(f.root.classList.contains('homepage-loading'),true);
  f.imageFor('dark','foreground').gate.resolve();await flush();await f.frame();await f.frame();
  assert.equal(f.root.dataset.homepageLoadState,'ready');assert.equal(f.root.classList.contains('homepage-loading'),false);
  assert.equal(f.contentRoots.every(node=>!node.inert),true);assert.equal(f.emissions.filter(event=>event.type==='homepage:ready').length,1);
  assert.ok(f.marks.indexOf('homepage-loader:assets-ready')<f.marks.indexOf('homepage-loader:ready'));
  assert.equal(f.root.dataset.themeCloudTheme,'dark');
  assert.equal([...f.timers.values()].some(timer=>timer.delay===100),!reduced);
  assert.equal(f.scene.querySelector('.scene-curtain-left').style.transition,reduced?'none':'transform 1.8s cubic-bezier(.16,1,.3,1)');
});

test('homepage loading follows a theme switch and never releases on the obsolete assets',async()=>{
  const f=fixture({page:'homepage'});f.run('theme-assets');f.run('homepage-loader');await flush();await f.frame();
  f.changeTheme('light');await flush();f.resolveTheme('dark');await flush();await f.frame();
  assert.equal(f.root.classList.contains('homepage-loading'),true);assert.equal(f.emissions.some(event=>event.type==='homepage:ready'),false);
  f.resolveTheme('light');await flush();await f.frame();await f.frame();
  assert.equal(f.root.dataset.homepageLoadState,'ready');assert.equal(f.root.dataset.themeCloudTheme,'light');assert.match(f.css().backdrop,/cloud-reference-expanded/);
});

test('homepage retry recovers a failed theme decode without opening the forest early',async()=>{
  const f=fixture({page:'homepage'});f.run('theme-assets');f.run('homepage-loader');await flush();await f.frame();
  f.imageFor('dark').gate.resolve();f.imageFor('dark','foreground').gate.reject(new Error('decode failed'));await flush();await f.frame();
  assert.equal(f.root.dataset.homepageLoadState,'error');assert.equal(f.homepageActions.hidden,false);assert.equal(f.root.classList.contains('homepage-loading'),true);
  f.context.document.getElementById('homepage-load-retry').fire('click');await flush();await f.frame();
  assert.equal(f.root.dataset.homepageLoadState,'loading');assert.ok(new URL(f.imageFor('dark').src).searchParams.has('sky-retry'));
  f.resolveTheme('dark');await flush();await f.frame();await f.frame();assert.equal(f.root.dataset.homepageLoadState,'ready');
});

for(const reduced of [false,true])test(`arena entry waits for identity bootstrap and both dark assets (${reduced?'reduced':'normal'} motion)`,async()=>{
  const f=fixture({page:'arena',reduced,bootstrapPending:true});f.run('theme-assets');f.run('arena-entry');await flush();
  assert.equal(f.marks.includes('arena-entry:loading'),false);f.bootstrap.resolve();await flush();
  assert.equal(f.body.dataset.arenaEntryState,'loading');assert.equal(f.panel.attributes.has('inert'),true);
  f.imageFor('dark').gate.resolve();await flush();assert.equal(f.marks.includes('arena-entry:assets-ready'),false);assert.equal(f.marks.includes('arena-entry:animation-start'),false);
  f.imageFor('dark','foreground').gate.resolve();await flush();assert.ok(f.marks.includes('arena-entry:assets-ready'));
  assert.equal(f.root.dataset.themeCloudTheme,'dark');assert.match(f.css().backdrop,/night-sky\/nebula/);
  if(reduced){assert.equal(f.body.dataset.arenaEntryState,'ready');assert.equal(f.marks.includes('arena-entry:animation-start'),false);}
  else{assert.equal(f.body.dataset.arenaEntryState,'forest');assert.ok(f.marks.includes('arena-entry:animation-start'));await f.frame(0);await f.frame(600);assert.equal(f.body.dataset.arenaEntryState,'ready');await f.frame(1200);assert.ok(f.marks.includes('arena-entry:animation-end'));}
  assert.equal(f.panel.attributes.has('inert'),false);
});

test('a missing card art or a lazy image in the room never keeps the arena entry on the forest screen',async()=>{
  const f=fixture({page:'arena',reduced:true});
  const broken=f.panel.querySelectorAll('img')[0];broken.naturalWidth=0;
  const failing=new broken.constructor();failing.complete=false;failing.naturalWidth=0;
  const lazy=new broken.constructor();lazy.complete=false;lazy.naturalWidth=0;lazy.loading='lazy';
  f.panel.querySelectorAll=selector=>selector==='img'?[broken,failing,lazy]:[];
  f.run('theme-assets');f.run('arena-entry');await flush();
  failing.complete=true;failing.fire('error');f.resolveTheme('dark');await flush();
  assert.ok(f.marks.includes('arena-entry:assets-ready'));assert.equal(f.body.dataset.arenaEntryState,'ready');
  assert.equal(f.arenaActions.hidden,true,'no retry prompt for room pictures');assert.equal(f.panel.attributes.has('inert'),false);
});

test('a card image that never loads or errors has a bounded wait and releases its event listeners',async()=>{
  const f=fixture({page:'arena',reduced:true}),image=f.panel.querySelectorAll('img')[0];
  image.complete=false;image.naturalWidth=0;
  f.run('theme-assets');f.run('arena-entry');await flush();f.resolveTheme('dark');await flush();
  assert.equal(f.body.dataset.arenaEntryState,'loading');
  for(let pass=0;pass<2;pass++){
    const waiting=[...f.timers.entries()].filter(([,timer])=>timer.delay===1500);
    assert.equal(waiting.length,1);
    for(const[id,timer]of waiting){f.timers.delete(id);timer.callback();}await flush();
  }
  assert.equal(f.body.dataset.arenaEntryState,'ready');assert.equal(f.panel.attributes.has('inert'),false);
  assert.equal(image.listeners.get('load')?.length,0);assert.equal(image.listeners.get('error')?.length,0);
  image.complete=true;image.naturalWidth=100;image.fire('load');await flush();
  assert.equal(f.marks.filter(mark=>mark==='arena-entry:ready').length,1);
});

test('arena loading waits for the current theme after a switch instead of starting on a stale pair',async()=>{
  const f=fixture({page:'arena'});f.run('theme-assets');f.run('arena-entry');await flush();f.changeTheme('light');await flush();
  f.resolveTheme('dark');await flush();assert.equal(f.marks.includes('arena-entry:animation-start'),false);assert.equal(f.panel.attributes.has('inert'),true);
  f.resolveTheme('light');await flush();assert.ok(f.marks.includes('arena-entry:animation-start'));assert.equal(f.root.dataset.themeCloudTheme,'light');
  assert.match(f.css().foreground,/cloud-reference-pink/);
});

test('arena retry recovers failed night assets and keeps the current panel hidden until decoding completes',async()=>{
  const f=fixture({page:'arena'});f.run('theme-assets');f.run('arena-entry');await flush();
  f.imageFor('dark').gate.resolve();f.imageFor('dark','foreground').gate.reject(new Error('night failed'));await flush();
  assert.equal(f.arenaActions.hidden,false);assert.equal(f.panel.attributes.has('inert'),true);assert.equal(f.marks.includes('arena-entry:animation-start'),false);
  f.context.document.getElementById('arena-load-retry').fire('click');await flush();assert.ok(new URL(f.imageFor('dark').src).searchParams.has('sky-retry'));
  f.imageFor('dark').gate.resolve();await flush();assert.equal(f.marks.includes('arena-entry:animation-start'),false);
  f.imageFor('dark','foreground').gate.resolve();await flush();assert.ok(f.marks.includes('arena-entry:animation-start'));
});

test('switching theme before the arena form is revealed cancels the old animation until the new pair is ready',async()=>{
  const f=fixture({page:'arena'});f.run('theme-assets');f.run('arena-entry');await flush();f.resolveTheme('dark');await flush();
  await f.frame(0);await f.frame(100);assert.equal(f.body.dataset.arenaEntryState,'forest');assert.equal(f.panel.attributes.has('inert'),true);
  f.changeTheme('light');await flush();assert.equal(f.body.dataset.arenaEntryState,'loading');
  await f.frame(600);assert.equal(f.panel.attributes.has('inert'),true);assert.equal(f.marks.includes('arena-entry:ready'),false);
  assert.equal(f.marks.filter(mark=>mark==='arena-entry:animation-start').length,1);
  f.imageFor('light').gate.resolve();await flush();await f.frame(1200);assert.equal(f.panel.attributes.has('inert'),true);
  f.imageFor('light','foreground').gate.resolve();await flush();assert.equal(f.marks.filter(mark=>mark==='arena-entry:animation-start').length,2);
  await f.frame(1600);await f.frame(2200);assert.equal(f.body.dataset.arenaEntryState,'ready');assert.equal(f.panel.attributes.has('inert'),false);
});

test('switching theme after the arena form is revealed preserves interaction while the new background decodes',async()=>{
  const f=fixture({page:'arena'});f.run('theme-assets');f.run('arena-entry');await flush();f.resolveTheme('dark');await flush();
  await f.frame(0);await f.frame(600);const previous=f.css(),loadCount=f.marks.filter(mark=>mark==='arena-entry:loading').length;
  f.changeTheme('light');await flush();assert.equal(f.body.dataset.arenaEntryState,'ready');assert.equal(f.panel.attributes.has('inert'),false);
  assert.equal(f.marks.filter(mark=>mark==='arena-entry:loading').length,loadCount);assert.deepEqual(f.css(),previous);
  f.resolveTheme('light');await flush();assert.equal(f.root.dataset.themeCloudTheme,'light');assert.equal(f.panel.attributes.has('inert'),false);
});
