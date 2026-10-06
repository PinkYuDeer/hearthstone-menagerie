import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../../dist/js/app.js',import.meta.url),'utf8');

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
            const value=part.trim();return value.startsWith('.')?element.classList.contains(value.slice(1)):value.toUpperCase()===element.tagName;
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
  const frontButton=node('button',['role-toggle'],front),backButton=node('button',['role-toggle'],back);
  const action=node('span',['role-back-action'],backButton),hint=node('span',['role-flip-hint'],back),timingList=node('div');
  name.textContent='孔雀';card.id='role-22';card.dataset={animal:'22'};area.clientHeight=160;area.scrollHeight=500;
  front.setAttribute('aria-hidden','false');back.setAttribute('aria-hidden','true');back.inert=true;
  for(const button of [frontButton,backButton])button.setAttribute('aria-expanded','false');
  const selectors={'.platform-front':front,'.platform-back':back,'.platform-front .role-toggle':frontButton,
    '.platform-back .role-toggle':backButton,'.role-name':name,'.role-back-action':action,'.role-flip-hint':hint,'.role-back-scroll':area};
  card.querySelector=selector=>selectors[selector]||null;
  card.querySelectorAll=selector=>selector==='.role-toggle'?[frontButton,backButton]:[];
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
  runInContext(source,createContext({document,window,matchMedia:query=>({matches:query.includes('hover:')&&hover}),
    addEventListener:window.addEventListener,location:{hash:''},cancelAnimationFrame(){},requestAnimationFrame:()=>1,
    performance:{now:()=>0},history:{pushState(){}},innerHeight:900,innerWidth:1200,scrollY:0,scrollTo(){},
  }));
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
    for(const button of [frontButton,backButton])assert.equal(button.getAttribute('aria-expanded'),'false');
  };
  const assertBack=()=>{
    assert.equal(card.classList.contains('is-flipped'),true);assert.equal(front.inert,true);assert.equal(back.inert,false);
    assert.equal(front.getAttribute('aria-hidden'),'true');assert.equal(back.getAttribute('aria-hidden'),'false');
    for(const button of [frontButton,backButton])assert.equal(button.getAttribute('aria-expanded'),'true');
  };
  return {card,front,back,area,text,ruleLink,frontButton,backButton,action,hint,focused,document,fire,assertFront,assertBack,
    select:value=>{selectedText=value;}};
}

test('clicking skill text pins the hovered card and a second click releases it',()=>{
  const f=fixture();f.fire('pointerenter');f.assertBack();assert.equal(f.card.classList.contains('is-pinned'),false);
  f.fire('click');assert.equal(f.card.classList.contains('is-pinned'),true);f.assertBack();assert.equal(f.action.textContent,'返回卡面');
  f.fire('click');f.assertFront();assert.equal(f.action.textContent,'固定阅读');assert.equal(f.hint.textContent,'移开复原 · 点击固定');
  assert.equal(f.focused.length,0,'ordinary text clicks retain reading focus without moving it to a toggle button');
});

test('clicking the skunk rule-table link leaves the pinned card readable for navigation',()=>{
  const f=fixture();f.fire('click');f.assertBack();
  const event=f.fire('click',f.ruleLink);
  assert.equal(event.defaultPrevented,false);
  f.assertBack();assert.equal(f.card.classList.contains('is-pinned'),true);
});

test('pointerleave restores temporary hover and restores a released card even while its text retains focus',()=>{
  const f=fixture();f.fire('pointerenter');f.assertBack();f.fire('pointerleave');f.assertFront();
  f.fire('pointerenter');f.fire('click');f.area.focus({preventScroll:true});f.fire('click');f.fire('pointerleave');
  f.assertFront();assert.equal(f.document.activeElement,f.area,'a focused text region does not re-pin the card');
});

test('pointerleave preserves explicit pins until a text click releases them',()=>{
  const f=fixture();f.fire('pointerenter');f.fire('click');f.fire('pointerleave');f.assertBack();
  assert.equal(f.card.classList.contains('is-pinned'),true);assert.equal(f.card.classList.contains('is-hovered'),false);
  f.fire('click');f.assertFront();
});

test('drag-selected skill text does not release a pinned card or steal its reading focus',()=>{
  const f=fixture();f.fire('click');f.area.focus({preventScroll:true});const before=f.focused.length;
  f.fire('pointerdown');f.select('选择三个回合和一个种族。');f.fire('pointerup');f.fire('click');
  assert.equal(f.card.classList.contains('is-pinned'),true);f.assertBack();assert.equal(f.focused.length,before);
  f.fire('pointerleave');f.assertBack();f.select('');f.fire('click');f.assertFront();
});

test('Enter and Space toggle keyboard pinning, and Escape restores the front and its button focus',()=>{
  const f=fixture();const enter=f.fire('keydown',f.card,{key:'Enter'});assert.equal(enter.defaultPrevented,true);f.assertBack();
  assert.equal(f.card.classList.contains('is-pinned'),true);assert.equal(f.focused.at(-1).element,f.backButton);
  const escape=f.fire('keydown',f.area,{key:'Escape'});assert.equal(escape.defaultPrevented,true);f.assertFront();assert.equal(f.focused.at(-1).element,f.frontButton);
  f.fire('keydown',f.card,{key:' '});f.assertBack();f.fire('keydown',f.card,{key:'Enter'});f.assertFront();
});

test('toggle buttons preserve pointer focus and transfer focus for keyboard-generated clicks',()=>{
  const f=fixture();f.frontButton.focus({preventScroll:true});const before=f.focused.length;
  f.fire('click',f.frontButton);f.assertBack();assert.equal(f.focused.length,before);assert.equal(f.document.activeElement,f.frontButton);
  assert.equal(f.backButton.getAttribute('aria-label'),'返回孔雀角色卡面');
  f.fire('click',f.backButton,{detail:0});f.assertFront();assert.equal(f.focused.at(-1).element,f.frontButton);
  assert.equal(f.backButton.getAttribute('aria-label'),'固定孔雀技能卡面');
  f.fire('click',f.frontButton,{detail:0});f.assertBack();assert.equal(f.focused.at(-1).element,f.backButton);
});

test('wheel and scroll events preserve a pinned reading card, including after the pointer moves away',()=>{
  const f=fixture();f.fire('click');f.area.focus({preventScroll:true});const before=f.focused.length;
  f.fire('wheel',f.area,{deltaY:80,deltaMode:0});f.area.scrollTop=80;f.fire('scroll',f.area);f.assertBack();
  assert.equal(f.card.classList.contains('is-pinned'),true);assert.equal(f.focused.length,before);
  f.fire('pointerleave');f.fire('wheel',f.area,{deltaY:-30,deltaMode:0});f.area.scrollTop=50;f.fire('scroll',f.area);
  f.assertBack();assert.equal(f.card.classList.contains('is-pinned'),true);assert.equal(f.area.scrollTop,50);
});

test('touch or unavailable hover never flips on pointerenter, while explicit clicks still work',()=>{
  for(const options of [{hover:false},{hover:true}]){
    const f=fixture(options);f.fire('pointerenter',f.text,{pointerType:'touch'});f.assertFront();f.fire('click');f.assertBack();
  }
  const f=fixture({hover:false});f.fire('pointerenter');f.assertFront();
});
