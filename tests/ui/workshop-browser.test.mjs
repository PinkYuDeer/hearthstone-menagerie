import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../dist/js/workshop-browser.js',import.meta.url),'utf8');
const good='/api/discussions/images/11111111-2222-4333-8444-555555555555';
function harness() {
  const listeners=new Map(), sent=[], examples=[], root={dataset:{theme:'dark'}};
  let mutation, focusCount=0, created;
  function node() {
    return {isConnected:true,listeners:new Map(),attributes:{},open:false,
      addEventListener(name,fn){this.listeners.set(name,fn);},
      setAttribute(name,value){this.attributes[name]=value;},
      close(){this.open=false;this.listeners.get('close')?.();},showModal(){this.open=true;},
    };
  }
  const frame=node();frame.contentWindow={postMessage:(data,origin)=>sent.push({data,origin})};
  const heading={}, button=node(), dialog=node();
  dialog.querySelector=selector=>selector==='iframe'?frame:selector==='button'?button:heading;
  const context=vm.createContext({location:{origin:'http://local.test'},
    document:{documentElement:root,activeElement:{isConnected:true,focus(){focusCount++;}},body:{append(value){created=value;}},
      createElement(){return dialog;},querySelectorAll(){return examples;}},
    addEventListener:(name,fn)=>listeners.set(name,fn),MutationObserver:class {constructor(fn){mutation=fn;}observe(){}},
  });
  vm.runInContext(source,context);
  const ready=(origin='http://local.test',from=frame.contentWindow)=>listeners.get('message')({origin,source:from,data:{type:'zoo:workshop-preview-ready'}});
  return {api:context.ZooWorkshopBrowser,sent,frame,heading,button,dialog,listeners,ready,root,mutation:()=>mutation(),created:()=>created,focusCount:()=>focusCount,examples,node};
}
test('browser sends only known skin surfaces and safe image URLs to its own same-origin frame',()=>{
  const h=harness();h.api.open([{slot:'seat',url:good},{slot:'champion',url:'https://external.test/a.png'},{slot:'leaderboard-long',url:'javascript:alert(1)'}],{title:'<星空>'});
  assert.equal(h.dialog.open,true);assert.equal(h.heading.textContent,'<星空>');
  assert.equal(h.frame.attributes.src,'/workshop-preview.html');
  h.ready('https://evil.test');h.ready('http://local.test',{});assert.equal(h.sent.length,0);
  h.ready();assert.equal(h.sent.length,1);assert.equal(h.sent[0].origin,'http://local.test');
  assert.deepEqual(JSON.parse(JSON.stringify(h.sent[0].data.images)),[{slot:'seat',url:good}]);
  assert.equal(h.sent[0].data.theme,'dark');assert.equal(h.sent[0].data.example,false);
});
test('browser forwards mainstream static image data URLs and drops other data URLs',()=>{
  const h=harness(),jpeg='data:image/jpeg;base64,/9j/4AAQ',webp='data:image/webp;base64,UklGRg==';
  h.api.open([{slot:'seat',dataUrl:jpeg},{slot:'champion',dataUrl:webp},{slot:'leaderboard-long',dataUrl:'data:image/svg+xml;base64,PHN2Zz4='},
    {slot:'leaderboard-short',dataUrl:'data:text/html;base64,PGI+'}]);h.ready();
  assert.deepEqual(JSON.parse(JSON.stringify(h.sent[0].data.images)),[{slot:'seat',url:jpeg},{slot:'champion',url:webp}]);
});
test('close clears draft images, unloads the frame and ignores late ready messages; empty previews may reopen',()=>{
  const h=harness();h.api.open([{slot:'seat',url:good}]);h.ready();h.api.close();
  assert.equal(h.frame.attributes.src,'about:blank');assert.equal(h.focusCount(),1);
  h.ready();assert.equal(h.sent.length,1);
  h.api.open([]);h.ready();assert.equal(h.sent[1].data.images.length,0);
  h.root.dataset.theme='light';h.mutation();assert.equal(h.sent.at(-1).data.theme,'light');
  h.listeners.get('pagehide')();assert.equal(h.dialog.open,false);
});
test('real page examples receive only example mode and follow theme changes',()=>{
  const h=harness(), child=h.node(), messages=[];
  child.contentWindow={postMessage:(data,origin)=>messages.push({data,origin})};h.examples.push(child);
  h.api.examples({querySelectorAll:()=>[child]});child.listeners.get('load')();
  assert.equal(messages[0].data.example,true);assert.equal(messages[0].data.images.length,0);
  h.ready('http://local.test',child.contentWindow);assert.equal(messages.length,2);
  h.root.dataset.theme='light';h.mutation();assert.equal(messages.at(-1).data.theme,'light');
});
