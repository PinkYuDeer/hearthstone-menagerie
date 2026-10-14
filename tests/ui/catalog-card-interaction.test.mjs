import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../../dist/js/app.js',import.meta.url),'utf8');
const frontSource=readFileSync(new URL('../../dist/js/animal-card-front.js',import.meta.url),'utf8');
const referenceSource=readFileSync(new URL('../../dist/js/animal-reference-preview.js',import.meta.url),'utf8');

function fixture({hover=true}={}){
  const focused=[],windowListeners=new Map(),documentListeners=new Map();
  let selectedText='';
  const classes=(...initial)=>{
    const values=new Set(initial);
    return {contains:name=>values.has(name),add:(...names)=>names.forEach(name=>values.add(name)),
      remove:(...names)=>names.forEach(name=>values.delete(name)),toggle(name,force){
        const present=force??!values.has(name);if(present)values.add(name);else values.delete(name);return present;
      }};
  };
  const navigation=[];
  const register=(listeners,type,handler)=>listeners.set(type,[...(listeners.get(type)||[]),handler]);
  function node(tag='div',classNames=[],parent=null){
    const attributes=new Map(),listeners=new Map();
    return {tagName:tag.toUpperCase(),classList:classes(...classNames),parentElement:parent,listeners,attributes,
      inert:false,textContent:'',innerHTML:'',scrollTop:0,
      setAttribute:(name,value)=>attributes.set(name,String(value)),getAttribute:name=>attributes.get(name)??null,
      removeAttribute:name=>attributes.delete(name),append(){},
      addEventListener:(type,handler)=>register(listeners,type,handler),
      closest(selector){
        for(let element=this;element;element=element.parentElement){
          if(selector.split(',').some(part=>{
            const value=part.trim();return value.startsWith('.')?value.slice(1).split('.').every(name=>element.classList.contains(name)):value.toUpperCase()===element.tagName;
          }))return element;
        }
        return null;
      },
      focus(options){focused.push({element:this,options});document.activeElement=this;},blur(){if(document.activeElement===this)document.activeElement=null;},
    };
  }
  const grid=node('div'),card=node('article',['role-card','animal-platform'],grid);
  const front=node('div',['platform-front'],card),back=node('div',['platform-back'],card);
  const area=node('div',['role-back-scroll'],back),text=node('p',[],area),ruleLink=node('a',['skill-rules-link'],area),name=node('h3',['role-name'],front);
  const frontButton=node('button',['role-toggle'],front),backButton=node('a',['role-detail-link'],back);
  const action=node('span',['role-back-action'],backButton),hint=node('span',['role-flip-hint'],back),timingList=node('div');
  backButton.setAttribute('href','/animal.html?id=22');
  const credits=node('div',['role-credits'],front),authorLink=node('a',['role-author'],credits);
  authorLink.setAttribute('href','/p/'+encodeURIComponent('作者#5201'));
  const creditFeedback=node('button',['credit-feedback-button'],credits);
  name.textContent='孔雀';card.id='role-22';card.dataset={animal:'22'};area.clientHeight=160;area.scrollHeight=500;
  front.setAttribute('aria-hidden','false');back.setAttribute('aria-hidden','true');back.inert=true;
  for(const button of [frontButton])button.setAttribute('aria-expanded','false');
  const selectors={'.platform-front':front,'.platform-back':back,'.platform-front .role-toggle':frontButton,
    '.platform-back .role-detail-link':backButton,'.platform-back .role-back-scroll':area,'.role-name':name,'.role-back-action':action,'.role-flip-hint':hint,'.role-back-scroll':area};
  card.querySelector=selector=>selectors[selector]||null;
  card.querySelectorAll=selector=>selector==='.role-toggle'?[frontButton]:[];
  back.querySelector=selector=>selector==='.role-toggle'?backButton:selector==='.role-back-scroll'?area:null;
  grid.querySelectorAll=selector=>selector==='.role-card'?[card]:[];
  const document={activeElement:null,body:node('body'),documentElement:node('html'),
    getElementById:id=>({'role-grid':grid,'timing-list':timingList,'role-22':card})[id]||null,
    querySelector:selector=>selector==='#role-22'?card:null,querySelectorAll:()=>[],createElement:tag=>node(tag),
    addEventListener:(type,handler)=>register(documentListeners,type,handler),
  };
  const window={ZOO_ROLES:[{id:22,name:'孔雀',skill:'开屏',status:'新角色',title:'比美',effect:'双方满足条件各加分',
    brief:'指定回合',when:'开局前指定',rules:'选择三个回合和一个种族。',position:'战斗计分'}],ZOO_TIMINGS:[],
    getSelection:()=>({isCollapsed:!selectedText,toString:()=>selectedText}),
    addEventListener:(type,handler)=>register(windowListeners,type,handler),
  };
  const context=createContext({document,window,matchMedia:query=>({matches:query.includes('hover:')&&hover}),
    addEventListener:window.addEventListener,location:{hash:'',assign:url=>navigation.push(url)},cancelAnimationFrame(){},requestAnimationFrame:()=>1,
    performance:{now:()=>0},history:{pushState(){}},innerHeight:900,innerWidth:1200,scrollY:0,scrollTo(){},setTimeout:()=>1,clearTimeout(){},getComputedStyle:()=>({lineHeight:'20px'}),
  });
  runInContext(frontSource,context);
  runInContext(referenceSource,context);
  runInContext(source,context);
  function fire(type,target=text,extra={}){
    const event={type,target,currentTarget:null,detail:1,button:0,pointerType:'mouse',defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true;},...extra};
    const call=(surface,listeners)=>{event.currentTarget=surface;for(const handler of listeners.get(type)||[])handler(event);};
    call(card,card.listeners);
    if(!['pointerenter','pointerleave','pointercancel'].includes(type)){call(document,documentListeners);call(window,windowListeners);}
    return event;
  }
  const assertFront=()=>{
    assert.equal(card.classList.contains('is-pinned'),false);assert.equal(card.classList.contains('is-hovered'),false);
    assert.equal(card.classList.contains('is-flipped'),false);assert.equal(front.inert,false);assert.equal(back.inert,true);
    assert.equal(front.getAttribute('aria-hidden'),'false');assert.equal(back.getAttribute('aria-hidden'),'true');
    for(const button of [frontButton])assert.equal(button.getAttribute('aria-expanded'),'false');
  };
  const assertBack=()=>{
    assert.equal(card.classList.contains('is-flipped'),true);assert.equal(front.inert,true);assert.equal(back.inert,false);
    assert.equal(front.getAttribute('aria-hidden'),'true');assert.equal(back.getAttribute('aria-hidden'),'false');
    for(const button of [frontButton])assert.equal(button.getAttribute('aria-expanded'),'true');
  };
  return {navigation,card,front,back,area,text,ruleLink,authorLink,creditFeedback,credits,frontButton,backButton,action,hint,focused,document,fire,assertFront,assertBack,
    select:value=>{selectedText=value;}};
}

test('hover temporarily reveals the back and leaving restores the front',()=>{
  const f=fixture();f.fire('pointerenter');f.assertBack();f.fire('pointerleave');f.assertFront();
});

test('front skill control opens the back, while back text click enters the animal encyclopedia',()=>{
  const f=fixture();f.fire('click',f.frontButton);f.assertBack();
  f.fire('click',f.text);assert.deepEqual(f.navigation,['/animal.html?id=22']);
});

test('back animal links retain normal encyclopedia navigation',()=>{
  const f=fixture();f.fire('pointerenter');f.assertBack();
  const event=f.fire('click',f.backButton);
  assert.equal(event.defaultPrevented,false);
  assert.equal(f.backButton.getAttribute('href'),'/animal.html?id=22');
  assert.deepEqual(f.navigation,[],'the native link performs navigation');
  f.fire('pointerleave');f.assertFront();
});

test('supplement links preserve their own destinations without being intercepted by the card',()=>{
  const f=fixture();f.fire('pointerenter');
  const event=f.fire('click',f.ruleLink);
  assert.equal(event.defaultPrevented,false);assert.deepEqual(f.navigation,[]);
});

test('the author profile link preserves its destination and pointer entry over credits keeps the front usable',()=>{
  const f=fixture();f.document.elementFromPoint=()=>f.authorLink;
  f.fire('pointerenter');f.assertFront();
  const event=f.fire('click',f.authorLink);
  assert.equal(event.defaultPrevented,false);assert.deepEqual(f.navigation,[]);
  assert.equal(f.authorLink.getAttribute('href'),'/p/'+encodeURIComponent('作者#5201'));
});

test('credit feedback controls never navigate the containing animal card',()=>{
  const f=fixture();f.fire('click',f.creditFeedback);
  assert.deepEqual(f.navigation,[]);f.assertFront();
});

test('selected skill text does not navigate or steal the reading focus',()=>{
  const f=fixture();f.fire('click',f.frontButton);f.area.focus({preventScroll:true});const before=f.focused.length;
  f.select('选择三个回合和一个种族。');f.fire('click',f.text);
  assert.deepEqual(f.navigation,[]);assert.equal(f.focused.length,before);f.assertBack();
});

test('keyboard card activation enters details and Escape restores the front skill control',()=>{
  const f=fixture();const enter=f.fire('keydown',f.card,{key:'Enter'});
  assert.equal(enter.defaultPrevented,true);assert.deepEqual(f.navigation,['/animal.html?id=22']);
  f.fire('click',f.frontButton,{detail:0});f.assertBack();assert.equal(f.focused.at(-1).element,f.area);
  const escape=f.fire('keydown',f.area,{key:'Escape'});
  assert.equal(escape.defaultPrevented,true);f.assertFront();assert.equal(f.focused.at(-1).element,f.frontButton);
  f.fire('keydown',f.card,{key:' '});assert.deepEqual(f.navigation,['/animal.html?id=22','/animal.html?id=22']);
  f.fire('keydown',f.area,{key:'Enter'});assert.equal(f.navigation.at(-1),'/animal.html?id=22');
});

test('wheel and scrolling preserve a touch-opened readable back without becoming navigation clicks',()=>{
  const f=fixture({hover:false});f.fire('click',f.frontButton);f.area.focus({preventScroll:true});
  f.fire('wheel',f.area,{deltaY:80,deltaMode:0});f.area.scrollTop=80;f.fire('scroll',f.area);f.fire('pointerleave');
  f.assertBack();assert.deepEqual(f.navigation,[]);
});

test('touch pointer entry does not flip automatically, but its skill control opens the back',()=>{
  const f=fixture();f.fire('pointerenter',f.text,{pointerType:'touch'});f.assertFront();
  f.fire('click',f.frontButton);f.assertBack();
});

test('wheel prioritizes back text and releases the page only when already at the requested boundary',()=>{
  const f=fixture();f.fire('pointerenter');
  const down=f.fire('wheel',f.text,{deltaY:80,deltaMode:0});
  assert.equal(down.defaultPrevented,true);assert.equal(f.area.scrollTop,80);
  const reachBottom=f.fire('wheel',f.text,{deltaY:1000,deltaMode:0});
  assert.equal(reachBottom.defaultPrevented,true);assert.equal(f.area.scrollTop,340);
  const pastBottom=f.fire('wheel',f.text,{deltaY:80,deltaMode:0});
  assert.equal(pastBottom.defaultPrevented,false);assert.equal(f.area.scrollTop,340);
  const up=f.fire('wheel',f.text,{deltaY:-80,deltaMode:0});
  assert.equal(up.defaultPrevented,true);assert.equal(f.area.scrollTop,260);
  const reachTop=f.fire('wheel',f.text,{deltaY:-1000,deltaMode:0});
  assert.equal(reachTop.defaultPrevented,true);assert.equal(f.area.scrollTop,0);
  assert.equal(f.fire('wheel',f.text,{deltaY:-80,deltaMode:0}).defaultPrevented,false);
  f.assertBack();assert.deepEqual(f.navigation,[]);
});

test('wheel over the back heading and footer follows the same boundaries and handles line and page deltas',()=>{
  const f=fixture();f.fire('pointerenter');
  assert.equal(f.fire('wheel',f.card,{deltaY:2,deltaMode:1}).defaultPrevented,true);
  assert.equal(f.area.scrollTop,40);
  assert.equal(f.fire('wheel',f.hint,{deltaY:1,deltaMode:2}).defaultPrevented,true);
  assert.equal(f.area.scrollTop,200);
  f.area.scrollTop=340;
  assert.equal(f.fire('wheel',f.card,{deltaY:1,deltaMode:2}).defaultPrevented,false);
  f.area.scrollTop=0;
  assert.equal(f.fire('wheel',f.hint,{deltaY:-1,deltaMode:1}).defaultPrevented,false);
});

test('fronts, backs without overflow, horizontal gestures and zoom keep native wheel behavior',()=>{
  const f=fixture();
  assert.equal(f.fire('wheel',f.text,{deltaY:80,deltaMode:0}).defaultPrevented,false);
  f.fire('pointerenter');f.area.scrollTop=100;
  for(const extra of [{ctrlKey:true,deltaY:80},{deltaX:100,deltaY:10},{deltaY:0}]){
    assert.equal(f.fire('wheel',f.text,{deltaMode:0,...extra}).defaultPrevented,false);
    assert.equal(f.area.scrollTop,100);
  }
  f.area.scrollHeight=f.area.clientHeight;f.area.scrollTop=0;
  assert.equal(f.fire('wheel',f.text,{deltaY:80,deltaMode:0}).defaultPrevented,false);
});
