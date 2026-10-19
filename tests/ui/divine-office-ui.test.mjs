import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../dist/js/divine-office.js',import.meta.url),'utf8');
const styles=readFileSync(new URL('../../dist/css/divine-office.css',import.meta.url),'utf8');
const week=()=>Array.from({length:7},(_,i)=>({day:i+1,available:[],quiet:[]}));
const copy=value=>JSON.parse(JSON.stringify(value));
const allDays=[1,2,3,4,5,6,7];
const voidTags=new Set(['input','link','br','hr','img','meta']);
const selectors=value=>value.match(/(?:\[[^\]]*\]|[^,])+/g).map(selector=>selector.trim());

// Parse the generated form so selectors and delegated clicks use the controls
// rendered by the production script, without exposing its private draft state.
class Element {
  constructor(tag,attributes={}) {
    this.tagName=tag;this.attributes=attributes;this.children=[];this.parentElement=null;
    this.dataset=Object.fromEntries(Object.entries(attributes).filter(([name])=>name.startsWith('data-')).map(([name,value])=>[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase()),value]));
    this.name=attributes.name;this.value=attributes.value||'';this.type=attributes.type;
    this.checked='checked' in attributes;this.open='open' in attributes;
    this.hidden='hidden' in attributes;this.disabled='disabled' in attributes;this.textContent='';
    this.listeners=new Map();this._innerHTML='';
  }
  set innerHTML(html) {
    this._innerHTML=html;this.children=[];
    const stack=[this];
    for(const match of html.matchAll(/<\/?([a-z][\w-]*)\b([^>]*)>/gi)) {
      const [token,tag,attributeText]=match;
      if(token.startsWith('</')) {if(stack.at(-1).tagName===tag)stack.pop();continue;}
      const attributes={};
      for(const attr of attributeText.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))attributes[attr[1]]=attr[2]??attr[3]??attr[4]??'';
      const node=new Element(tag,attributes);stack.at(-1).append(node);
      if(!voidTags.has(tag)&&!token.endsWith('/>'))stack.push(node);
    }
    for(const select of this.querySelectorAll('select')) {
      const options=select.querySelectorAll('option');
      select.value=(options.find(option=>option.hasAttribute('selected'))||options[0])?.value||'';
    }
  }
  get innerHTML(){return this._innerHTML;}
  append(node){node.parentElement=this;this.children.push(node);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  hasAttribute(name){return name in this.attributes;}
  addEventListener(name,listener){this.listeners.set(name,listener);}
  matches(selector) {
    if(selector.endsWith(':checked')) {if(!this.checked)return false;selector=selector.slice(0,-8);}
    const tag=selector.match(/^[\w-]+/)?.[0];
    if(tag&&tag!==this.tagName)return false;
    return [...selector.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']*)["']?)?\]/g)].every(([,name,value])=>name==='open'?this.open:value===undefined?this.hasAttribute(name):this.attributes[name]===value);
  }
  closest(value){return selectors(value).some(selector=>this.matches(selector))?this:this.parentElement?.closest(value)||null;}
  querySelectorAll(value) {
    const result=[];
    for(const child of this.children) {
      if(selectors(value).some(selector=>child.matches(selector)))result.push(child);
      result.push(...child.querySelectorAll(value));
    }
    return result;
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  showModal(){this.open=true;}
  close(){this.open=false;}
}

function harness(options={}) {
  const slots=new Map(),storage=options.storage||new Map(),requests=[],events=[],updates=[];
  const account={name:'测试神明#1234',canJudge:true,divineOffice:{license:'GOD-ᚠᛁᛉᛟ',status:'ready',preferredStatus:'ready',configuredAt:null,weekly:week()},...options.account};
  const dialog=new Element('dialog');
  const focus={count:0,focus(){this.count++;}};
  const state={account,otherDialog:false};
  const append=node=>slots.set(node.id,node);
  const document={activeElement:focus,head:{append},body:{append},
    createElement:tag=>tag==='dialog'?dialog:new Element(tag),getElementById:id=>slots.get(id),
    querySelector:()=>state.otherDialog?{}:null,
    addEventListener(name,fn,options){events.push({name,fn,options});},
  };
  const context=vm.createContext({document,sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    ZooAccount:state,location:{assign(){throw new Error('unexpected auth redirect');}},
    dispatchEvent(event){updates.push(event);},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},
    async fetch(path,options){
      const body=JSON.parse(options.body);requests.push({path,options,body});
      return {ok:true,status:200,json:async()=>({divineOffice:{...account.divineOffice,preferredStatus:body.status,status:body.status,configuredAt:'2026-10-17T00:00:00Z',weekly:body.weekly}})};
    },
  });
  vm.runInContext(source,context);
  function click(target) {
    assert.ok(target,'the clicked control must be present in the rendered form');
    if(target.type==='checkbox')target.checked=!target.checked;
    if(target.type==='radio')for(const input of dialog.querySelectorAll('input[name="status"]'))input.checked=input===target;
    if(target.tagName==='summary')target.parentElement.open=!target.parentElement.open;
    dialog.listeners.get('click')({target,preventDefault(){}});
    if(target.type==='radio'||target.type==='checkbox')dialog.listeners.get('change')({target});
  }
  const editor=kind=>dialog.querySelector(`[data-editor="${kind}"]`);
  const saved=kind=>dialog.querySelector(`[data-saved="${kind}"]`);
  const pending=kind=>saved(kind).querySelector('[data-range-edit]');
  function setTimes(section,start,end) {
    for(const [field,value] of [['start',start],['end',end]]) {
      const [hour='',minute='']=value.split(':');
      const clock=section.querySelector(`[data-clock="${field}"]`);
      clock.querySelector('[data-hour]').value=hour;clock.querySelector('[data-minute]').value=minute;
    }
  }
  return {office:context.ZooDivineOffice,account,dialog,requests,slots,events,focus,storage,updates,state,
    get message(){return dialog.querySelector('[data-message]');},
    get button(){return dialog.querySelector('[type="submit"]');},
    get selected(){return dialog.querySelector('input[name="status"]:checked')?.value;},
    editor,click,
    select(value){click(dialog.querySelector(`input[name="status"][value="${value}"]`));},
    shortcut(kind,days){click(editor(kind).querySelector(`[data-days="${days.join(',')}"]`));},
    chooseDays(kind,days){for(const input of editor(kind).querySelectorAll('[data-weekday]'))if(input.checked!==days.includes(Number(input.value)))click(input);},
    setTimes,
    custom(kind,start,end){const section=editor(kind);setTimes(section,start,end);click(section.querySelector('[data-add-time]'));},
    preset(kind,start){click(editor(kind).querySelectorAll('[data-preset]').find(button=>button.dataset.start===start));},
    saved,pending,
    edit(kind,start,end){click(saved(kind).querySelectorAll('[data-edit-time]').find(button=>button.dataset.start===start&&button.dataset.end===end));},
    revise(kind,start,end){setTimes(pending(kind),start,end);},
    confirm(kind){click(pending(kind).querySelector('[data-confirm-time]'));},
    cancelEdit(kind){click(pending(kind).querySelector('[data-cancel-time]'));},
    setOtherDialog(value){state.otherDialog=value;},
    fireDocument(name){for(const event of [...events].filter(event=>event.name===name)){if(event.options?.once)events.splice(events.indexOf(event),1);event.fn();}},
    submit:()=>dialog.listeners.get('submit')({preventDefault(){}}),
    cancel:()=>dialog.listeners.get('cancel')({preventDefault(){}}),
  };
}

const configured=weekly=>({divineOffice:{configuredAt:'2026-10-16T00:00:00Z',preferredStatus:'ready',status:'ready',weekly}});
const clockValue=(section,field)=>{
  const clock=section.querySelector(`[data-clock="${field}"]`);
  return `${clock.querySelector('[data-hour]').value}:${clock.querySelector('[data-minute]').value}`;
};

function assertClockOptions(section) {
  const clocks=section.querySelectorAll('[data-clock]');
  assert.equal(clocks.length,2);
  for(const clock of clocks) {
    assert.equal(clock.attributes.role,'group');assert.ok(clock.attributes['aria-label']);
    for(const [attribute,size] of [['data-hour',24],['data-minute',60]]) {
      const select=clock.querySelector(`[${attribute}]`);
      assert.equal(select.tagName,'select');assert.ok(select.attributes['aria-label']);
      assert.deepEqual(select.querySelectorAll('option').map(option=>option.value),Array.from({length:size},(_,i)=>String(i).padStart(2,'0')));
    }
  }
}

test('custom and edited clocks offer all 24 hours and 60 minutes without native time inputs',async()=>{
  const weekly=week();weekly[0].quiet=[{start:'09:17',end:'24:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  for(const kind of ['quiet','available'])assertClockOptions(h.editor(kind));
  assert.equal(clockValue(h.editor('quiet'),'start'),'23:00');assert.equal(clockValue(h.editor('quiet'),'end'),'09:00');
  assert.equal(clockValue(h.editor('available'),'start'),'19:00');assert.equal(clockValue(h.editor('available'),'end'),'23:00');
  h.edit('quiet','09:17','24:00');
  assertClockOptions(h.pending('quiet'));
  assert.equal(clockValue(h.pending('quiet'),'start'),'09:17');assert.equal(clockValue(h.pending('quiet'),'end'),'00:00');
  assert.equal(h.dialog.querySelectorAll('input[type="time"]').length,0);
  assert.match(h.dialog.innerHTML,/24 小时制/);
  h.revise('quiet','00:00','23:59');h.confirm('quiet');await h.submit();
  const expected=week();expected[0].quiet=[{start:'00:00',end:'23:59'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('hover edit actions remain keyboard and touch accessible',()=>{
  const weekly=week();weekly[0].quiet=[{start:'09:00',end:'18:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  const edit=h.saved('quiet').querySelector('[data-edit-time]');
  assert.equal(edit.tagName,'button');assert.equal(edit.type,'button');assert.equal(edit.disabled,false);
  assert.notEqual(edit.attributes.tabindex,'-1');assert.equal(edit.hidden,false);
  assert.match(edit.attributes['aria-label'],/修改.*09:00.*18:00/);
  assert.equal(edit.querySelector('svg').attributes['aria-hidden'],'true');
  const restingRule=styles.match(/\.divine-range-actions\s+\[data-edit-time\]\s*\{([^}]*)\}/)?.[1];
  assert.ok(restingRule);assert.match(restingRule,/opacity\s*:\s*0/);
  assert.doesNotMatch(restingRule,/(?:display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none)/);
  assert.match(styles,/\.divine-saved-range:hover\s+\[data-edit-time\]\s*,\s*\.divine-saved-range:focus-within\s+\[data-edit-time\]\s*\{[^}]*opacity\s*:\s*1/);
  assert.match(styles,/@media\s*\(hover:\s*none\)\s*\{\s*\.divine-range-actions\s+\[data-edit-time\]\s*\{[^}]*opacity\s*:\s*1/);
  assert.match(styles,/\.divine-office-form\s+:focus-visible\s*\{[^}]*outline\s*:/);
});

test('editing a grouped range starts with its clocks and cancellation preserves all original days',async()=>{
  const weekly=week();for(const day of [1,3,5])weekly[day-1].quiet=[{start:'09:15',end:'18:45'}];
  weekly[1].quiet=[{start:'12:00',end:'14:00'}];weekly[6].available=[{start:'19:00',end:'23:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  const before=h.saved('quiet').innerHTML,original=copy(h.account);
  h.edit('quiet','09:15','18:45');
  assert.ok(h.pending('quiet'));assert.equal(clockValue(h.pending('quiet'),'start'),'09:15');
  assert.equal(clockValue(h.pending('quiet'),'end'),'18:45');
  h.revise('quiet','20:30','22:10');h.cancelEdit('quiet');
  assert.equal(h.pending('quiet'),null);assert.equal(h.saved('quiet').innerHTML,before);
  assert.equal(h.message.textContent,'');assert.equal(h.requests.length,0);assert.deepEqual(h.account,original);
  await h.submit();assert.deepEqual(h.requests[0].body.weekly,weekly);
});

for(const kind of ['quiet','available']) {
  test(`confirming a grouped ${kind} edit replaces every original day and preserves other ranges`,async()=>{
    const weekly=week();for(const day of [1,3,5])weekly[day-1][kind]=[{start:'09:00',end:'18:00'}];
    weekly[0][kind].push({start:'21:00',end:'22:00'});weekly[1][kind]=[{start:'12:00',end:'14:00'}];
    weekly[6][kind==='quiet'?'available':'quiet']=[{start:'08:00',end:'10:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);const original=copy(h.account);
    h.edit(kind,'09:00','18:00');h.revise(kind,'16:15','20:45');h.confirm(kind);
    assert.equal(h.pending(kind),null);assert.match(h.message.textContent,/时间已修改/);
    assert.equal(h.saved(kind).querySelectorAll('[data-edit-time][data-start="09:00"]').length,0);
    const replacement=h.saved(kind).querySelector('[data-edit-time][data-start="16:15"]');
    assert.equal(replacement.dataset.days,'1,3,5');assert.equal(replacement.dataset.end,'20:45');
    assert.equal(h.requests.length,0);assert.deepEqual(h.account,original,'confirm changes only the draft');
    await h.submit();
    const expected=copy(weekly);for(const day of [1,3,5])expected[day-1][kind]=[{start:'16:15',end:'20:45'},...(day===1?[{start:'21:00',end:'22:00'}]:[])];
    assert.deepEqual(h.requests[0].body.weekly,expected);
  });
}

test('editing grouped ranges across midnight replaces their originals and wraps Sunday into Monday',async()=>{
  const weekly=week();for(const day of [2,7])weekly[day-1].quiet=[{start:'10:00',end:'11:00'}];
  weekly[0].available=[{start:'12:00',end:'14:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  h.edit('quiet','10:00','11:00');h.revise('quiet','23:45','06:20');h.confirm('quiet');
  assert.equal(h.saved('quiet').querySelectorAll('[data-edit-time]').length,2);
  assert.equal(h.dialog.querySelector('[data-quiet-summary]').textContent,'4 天已设置');
  await h.submit();
  const expected=week();expected[0].available=[{start:'12:00',end:'14:00'}];
  for(const day of [2,7])expected[day-1].quiet=[{start:'23:45',end:'24:00'}];
  for(const day of [1,3])expected[day-1].quiet=[{start:'00:00',end:'06:20'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('editing an end to midnight keeps the range on its selected day',async()=>{
  const weekly=week();weekly[6].available=[{start:'19:00',end:'23:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  h.edit('available','19:00','23:00');h.revise('available','19:30','00:00');h.confirm('available');await h.submit();
  const expected=week();expected[6].available=[{start:'19:30',end:'24:00'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('confirming an unchanged full-day range preserves 00:00 through 24:00',async()=>{
  const weekly=week();weekly[0].quiet=[{start:'00:00',end:'24:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  h.edit('quiet','00:00','24:00');
  assert.equal(clockValue(h.pending('quiet'),'start'),'00:00');assert.equal(clockValue(h.pending('quiet'),'end'),'00:00');
  h.confirm('quiet');assert.equal(h.pending('quiet'),null);await h.submit();
  assert.deepEqual(h.requests[0].body.weekly,weekly);
});

test('grouped edits merge overlapping and adjacent times on each affected day',async()=>{
  const weekly=week();
  weekly[0].quiet=[{start:'09:00',end:'10:00'},{start:'13:00',end:'14:00'}];
  weekly[1].quiet=[{start:'09:00',end:'10:00'},{start:'11:00',end:'12:00'}];
  weekly[2].quiet=[{start:'10:00',end:'13:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  h.edit('quiet','09:00','10:00');h.revise('quiet','10:00','13:00');h.confirm('quiet');
  assert.equal(h.saved('quiet').querySelectorAll('[data-edit-time]').length,2);
  assert.equal(h.saved('quiet').querySelector('[data-edit-time][data-end="13:00"]').dataset.days,'2,3');
  await h.submit();
  const expected=week();expected[0].quiet=[{start:'10:00',end:'14:00'}];expected[1].quiet=expected[2].quiet=[{start:'10:00',end:'13:00'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

for(const [label,start,end,error] of [
  ['empty start','','21:00',/填写开始和结束时间/],
  ['empty end','19:00','',/填写开始和结束时间/],
  ['invalid hour','24:00','21:00',/填写开始和结束时间/],
  ['invalid minute','19:60','21:00',/填写开始和结束时间/],
  ['equal times','19:00','19:00',/不能相同/],
  ['equal midnight','00:00','00:00',/不能相同/],
]) {
  test(`an edit with ${label} leaves every original range intact`,async()=>{
    const weekly=week();for(const day of [1,7])weekly[day-1].quiet=[{start:'09:00',end:'18:00'}];
    weekly[2].quiet=[{start:'12:00',end:'14:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);
    const before=h.saved('quiet').innerHTML,original=copy(h.account);
    h.edit('quiet','09:00','18:00');h.revise('quiet',start,end);h.confirm('quiet');
    assert.match(h.message.textContent,error);assert.ok(h.pending('quiet'),'the failed edit remains correctable');
    assert.equal(h.requests.length,0);assert.deepEqual(h.account,original);
    h.cancelEdit('quiet');assert.equal(h.saved('quiet').innerHTML,before);
    await h.submit();assert.deepEqual(h.requests[0].body.weekly,weekly);
  });
}

test('the 12-range limit allows replacement at capacity and rejects an additional thirteenth range',async()=>{
  const weekly=week();weekly[0].quiet=Array.from({length:12},(_,i)=>({start:`${String(i).padStart(2,'0')}:10`,end:`${String(i).padStart(2,'0')}:20`}));
  const h=harness({account:configured(weekly)});h.office.open(h.account);h.chooseDays('quiet',[1]);
  const before=h.saved('quiet').innerHTML;
  h.custom('quiet','12:10','12:20');
  assert.match(h.message.textContent,/每天最多设置 12 个时段/);assert.equal(h.saved('quiet').innerHTML,before);
  h.edit('quiet','00:10','00:20');h.revise('quiet','12:10','12:20');h.confirm('quiet');
  assert.equal(h.pending('quiet'),null);assert.equal(h.saved('quiet').querySelectorAll('[data-edit-time]').length,12);
  await h.submit();
  const expected=copy(weekly);expected[0].quiet=[...expected[0].quiet.slice(1),{start:'12:10',end:'12:20'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('a cross-midnight edit exceeding the next-day limit atomically retains all grouped originals',async()=>{
  const weekly=week();for(const day of [1,7])weekly[day-1].quiet=[{start:'20:00',end:'21:00'}];
  weekly[1].quiet=Array.from({length:12},(_,i)=>({start:`${String(i).padStart(2,'0')}:10`,end:`${String(i).padStart(2,'0')}:20`}));
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  const before=h.saved('quiet').innerHTML,original=copy(h.account);
  h.edit('quiet','20:00','21:00');h.revise('quiet','23:00','00:05');h.confirm('quiet');
  assert.match(h.message.textContent,/每天最多设置 12 个时段/);assert.ok(h.pending('quiet'));
  await h.submit();
  assert.equal(h.requests.length,0);assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);
  assert.match(h.message.textContent,/每天最多设置 12 个时段/);assert.deepEqual(h.account,original);
  h.cancelEdit('quiet');assert.equal(h.saved('quiet').innerHTML,before);
  await h.submit();assert.deepEqual(h.requests[0].body.weekly,weekly);
});

for(const kind of ['quiet','available']) {
  test(`saving automatically confirms a pending ${kind} edit`,async()=>{
    const weekly=week();for(const day of [1,3])weekly[day-1][kind]=[{start:'10:00',end:'11:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);
    h.edit(kind,'10:00','11:00');h.revise(kind,'16:30','18:45');await h.submit();
    assert.equal(h.requests.length,1);assert.equal(h.dialog.open,false);
    const expected=week();for(const day of [1,3])expected[day-1][kind]=[{start:'16:30',end:'18:45'}];
    assert.deepEqual(h.requests[0].body.weekly,expected);assert.deepEqual(h.account.divineOffice.weekly,expected);
  });
}

test('saving an invalid pending edit sends no request and allows correction',async()=>{
  const weekly=week();weekly[0].available=[{start:'19:00',end:'23:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);const original=copy(h.account);
  h.edit('available','19:00','23:00');h.revise('available','20:00','20:00');await h.submit();
  assert.equal(h.requests.length,0);assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);
  assert.match(h.message.textContent,/不能相同/);assert.ok(h.pending('available'));assert.deepEqual(h.account,original);
  assert.equal(clockValue(h.pending('available'),'start'),'20:00');assert.equal(clockValue(h.pending('available'),'end'),'20:00');
  h.revise('available','20:00','22:00');await h.submit();
  const expected=week();expected[0].available=[{start:'20:00',end:'22:00'}];
  assert.equal(h.requests.length,1);assert.deepEqual(h.requests[0].body.weekly,expected);
});

for(const [label,dismiss] of [
  ['the cancel button',h=>h.click(h.dialog.querySelector('[data-divine-close]'))],
  ['the dialog cancel event',h=>h.cancel()],
]) {
  test(`closing with ${label} and reopening resets the pending edit`,async()=>{
    const weekly=week();weekly[0].quiet=[{start:'09:00',end:'18:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);
    const before=h.saved('quiet').innerHTML,original=copy(h.account);
    h.edit('quiet','09:00','18:00');h.revise('quiet','20:00','22:00');dismiss(h);
    assert.equal(h.dialog.open,false);assert.equal(h.requests.length,0);assert.deepEqual(h.account,original);
    h.office.open(h.account);assert.equal(h.pending('quiet'),null);assert.equal(h.saved('quiet').innerHTML,before);
    h.edit('quiet','09:00','18:00');assert.equal(clockValue(h.pending('quiet'),'start'),'09:00');h.cancelEdit('quiet');
    h.chooseDays('quiet',[2]);h.custom('quiet','12:00','14:00');assert.match(h.message.textContent,/已添加/);
    await h.submit();const expected=copy(weekly);expected[1].quiet=[{start:'12:00',end:'14:00'}];
    assert.deepEqual(h.requests[0].body.weekly,expected);
  });
}

for(const [label,start,end] of [['a valid','23:10','00:15'],['an invalid','20:00','20:00']]) {
  test(`switching to roaming discards ${label} availability edit and saves the original ranges`,async()=>{
    const weekly=week();for(const day of [1,7])weekly[day-1].available=[{start:'19:00',end:'23:00'}];
    weekly[2].quiet=[{start:'12:00',end:'14:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);
    const before=h.saved('available').innerHTML,original=copy(h.account);
    h.edit('available','19:00','23:00');h.revise('available',start,end);h.select('roaming');
    assert.equal(h.dialog.querySelector('[data-availability]').hidden,true);
    assert.ok(!h.pending('available'),'switching to roaming cancels the availability editor');assert.equal(h.saved('available').innerHTML,before);
    assert.match(h.message.textContent,/取消.*修改/);assert.equal(h.requests.length,0);assert.deepEqual(h.account,original);
    await h.submit();
    assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.status,'roaming');assert.equal(h.dialog.open,false);
    assert.deepEqual(h.requests[0].body.weekly,weekly);assert.deepEqual(h.account.divineOffice.weekly,weekly);
    h.office.open(h.account);h.select('ready');assert.ok(!h.pending('available'));
    h.edit('available','19:00','23:00');
    assert.equal(clockValue(h.pending('available'),'start'),'19:00');assert.equal(clockValue(h.pending('available'),'end'),'23:00');
    h.cancelEdit('available');
  });

  test(`discarding ${label} availability edit lets quiet times be edited while roaming`,async()=>{
    const weekly=week();weekly[6].available=[{start:'19:00',end:'23:00'}];weekly[2].quiet=[{start:'12:00',end:'14:00'}];
    const h=harness({account:configured(weekly)});h.office.open(h.account);
    h.edit('available','19:00','23:00');h.revise('available',start,end);h.select('roaming');
    assert.ok(!h.pending('available'),'switching to roaming cancels the availability editor');assert.match(h.message.textContent,/取消.*修改/);
    h.edit('quiet','12:00','14:00');assert.ok(h.pending('quiet'),'the hidden availability editor must not block quiet editing');
    h.revise('quiet','11:30','13:15');h.confirm('quiet');assert.equal(h.pending('quiet'),null);
    h.chooseDays('quiet',[5]);h.custom('quiet','16:00','17:00');assert.match(h.message.textContent,/已添加/);
    await h.submit();
    const expected=copy(weekly);expected[2].quiet=[{start:'11:30',end:'13:15'}];expected[4].quiet=[{start:'16:00',end:'17:00'}];
    assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.status,'roaming');assert.deepEqual(h.requests[0].body.weekly,expected);
  });
}

test('switching status retains a pending quiet edit and saving roaming confirms its clock changes',async()=>{
  const weekly=week();weekly[6].available=[{start:'19:00',end:'23:00'}];weekly[2].quiet=[{start:'12:00',end:'14:00'}];
  const h=harness({account:configured(weekly)});h.office.open(h.account);
  h.edit('quiet','12:00','14:00');h.revise('quiet','23:10','00:15');
  for(const status of ['roaming','ready','roaming']) {
    h.select(status);assert.ok(h.pending('quiet'));assert.equal(h.pending('available'),null);
    assert.equal(h.dialog.querySelector('[data-availability]').hidden,status==='roaming');
    assert.equal(clockValue(h.pending('quiet'),'start'),'23:10');assert.equal(clockValue(h.pending('quiet'),'end'),'00:15');
  }
  await h.submit();
  const expected=copy(weekly);expected[2].quiet=[{start:'23:10',end:'24:00'}];expected[3].quiet=[{start:'00:00',end:'00:15'}];
  assert.equal(h.requests[0].body.status,'roaming');assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('unconfigured and legacy ready accounts start on the right-hand roaming option with both time sections collapsed',()=>{
  for(const divineOffice of [undefined,null,{status:'ready',preferredStatus:'ready',configuredAt:null,weekly:week()}]) {
    const h=harness({account:{divineOffice}});h.office.open(h.account);
    assert.equal(h.dialog.open,true);assert.equal(h.selected,'roaming');
    assert.deepEqual(h.dialog.querySelectorAll('input[name="status"]').map(input=>input.value),['ready','roaming']);
    const weekly=h.dialog.querySelector('[data-weekly]');
    assert.equal(weekly.tagName,'section');assert.equal(weekly.children.filter(child=>child.tagName==='details').length,2);
    assert.equal(h.dialog.querySelector('[data-quiet]').tagName,'details');assert.equal(h.dialog.querySelector('[data-quiet]').open,false);
    assert.equal(h.dialog.querySelector('[data-availability]').tagName,'details');assert.equal(h.dialog.querySelector('[data-availability]').open,false);
    assert.equal(h.dialog.querySelector('[data-availability]').hidden,true);
    assert.equal(h.dialog.querySelector('[data-availability-note]').hidden,false);
    assert.deepEqual(h.dialog.querySelectorAll('[data-editor]').map(section=>section.dataset.editor),['quiet','available']);
    assert.match(h.dialog.innerHTML,/与勿扰时间重叠时，以勿扰为准/);
  }
});

test('configured status controls availability while independent collapsed sections retain their summaries',()=>{
  const weekly=week();weekly[0].quiet.push({start:'12:00',end:'14:00'});weekly[0].available.push({start:'12:00',end:'14:00'});
  const h=harness({account:{divineOffice:{configuredAt:'2026-10-16T00:00:00Z',preferredStatus:'ready',status:'ready',weekly}}});
  h.office.open(h.account);
  assert.equal(h.selected,'ready');assert.equal(h.dialog.querySelector('[data-weekly]').tagName,'section');
  assert.equal(h.dialog.querySelector('[data-availability]').hidden,false);
  assert.equal(h.dialog.querySelector('[data-availability]').open,false);
  assert.equal(h.dialog.querySelector('[data-availability-note]').hidden,true);
  const quiet=h.dialog.querySelector('[data-quiet]'),available=h.dialog.querySelector('[data-availability]');
  assert.equal(quiet.open,false);assert.equal(quiet.parentElement,available.parentElement);
  assert.equal(h.dialog.querySelector('[data-quiet-summary]').textContent,'1 天已设置');
  assert.equal(h.dialog.querySelector('[data-available-summary]').textContent,'1 天已设置');
  h.click(quiet.querySelector('summary'));assert.equal(quiet.open,true);assert.equal(available.open,false);
  h.click(available.querySelector('summary'));assert.equal(available.open,true);assert.equal(quiet.open,true);
  h.click(quiet.querySelector('summary'));assert.equal(quiet.open,false);assert.equal(available.open,true);
  h.select('roaming');
  assert.equal(h.dialog.querySelector('[data-availability]').hidden,true);
  assert.equal(h.dialog.querySelector('[data-quiet-summary]').textContent,'1 天已设置');
  assert.equal(h.dialog.querySelector('[data-available-summary]').textContent,'1 天已设置');
  assert.equal(h.editor('quiet').hidden,false);
  h.select('ready');assert.equal(available.hidden,false);assert.equal(available.open,true);assert.equal(quiet.open,false);
});

for(const [label,days] of [['every day',allDays],['weekdays',[1,2,3,4,5]],['weekend',[6,7]]]) {
  test(`${label} multi-select shortcuts support custom quiet times and one-click available presets`,async()=>{
    const h=harness();h.office.open(h.account);h.select('ready');
    h.shortcut('quiet',days);h.custom('quiet','18:15','20:45');
    h.shortcut('available',days);
    h.setTimes(h.editor('available'),'','');
    h.preset('available','12:00');
    assert.equal(h.requests.length,0,'adding only changes the form draft');
    assert.equal(h.saved('quiet').querySelectorAll('[data-remove-time]').length,1);
    assert.equal(h.saved('available').querySelectorAll('[data-remove-time]').length,1,'preset adds immediately even with empty custom inputs');
    await h.submit();
    assert.equal(h.requests.length,1);assert.equal(h.requests[0].path,'/api/account/divine-office');
    assert.equal(h.requests[0].body.accountName,h.account.name);assert.equal(h.requests[0].body.status,'ready');
    assert.deepEqual(h.requests[0].body.weekly,week().map(day=>({...day,
      quiet:days.includes(day.day)?[{start:'18:15',end:'20:45'}]:[],
      available:days.includes(day.day)?[{start:'12:00',end:'14:00'}]:[],
    })));
  });
}

test('individual weekday checkboxes refine shortcut selections independently for each editor',async()=>{
  const h=harness();h.office.open(h.account);h.select('ready');
  h.shortcut('quiet',[1,2,3,4,5]);h.chooseDays('quiet',[2,4,6]);h.custom('quiet','10:00','11:00');
  h.shortcut('available',[6,7]);h.chooseDays('available',[7]);h.preset('available','19:00');
  await h.submit();
  assert.deepEqual(h.requests[0].body.weekly,week().map(day=>({...day,
    quiet:[2,4,6].includes(day.day)?[{start:'10:00',end:'11:00'}]:[],
    available:day.day===7?[{start:'19:00',end:'23:00'}]:[],
  })));
});

test('overnight ranges split onto the next day, including Sunday to Monday, while midnight ends at 24:00',async()=>{
  const h=harness();h.office.open(h.account);h.select('ready');
  h.chooseDays('quiet',[1,7]);h.custom('quiet','23:30','08:15');
  h.chooseDays('available',[7]);h.custom('available','19:30','00:00');
  await h.submit();
  const expected=week();
  expected[0].quiet=[{start:'00:00',end:'08:15'},{start:'23:30',end:'24:00'}];
  expected[1].quiet=[{start:'00:00',end:'08:15'}];
  expected[6].quiet=[{start:'23:30',end:'24:00'}];
  expected[6].available=[{start:'19:30',end:'24:00'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('night-rest preset adds both halves for every selected day with no duplicate midnight ranges',async()=>{
  const h=harness();h.office.open(h.account);h.shortcut('quiet',allDays);
  h.preset('quiet','23:00');h.preset('quiet','23:00');
  assert.equal(h.saved('quiet').querySelectorAll('[data-remove-time]').length,2);
  await h.submit();
  assert.deepEqual(h.requests[0].body.weekly,week().map(day=>({...day,quiet:[{start:'00:00',end:'09:00'},{start:'23:00',end:'24:00'}]})));
});

test('overlapping, adjacent, and repeated additions merge without adding extra saved rows',async()=>{
  const h=harness();h.office.open(h.account);h.select('ready');h.chooseDays('available',[1,2]);
  h.custom('available','20:00','22:00');h.preset('available','19:00');h.preset('available','19:00');
  h.custom('available','22:30','23:30');h.custom('available','18:00','19:00');
  assert.equal(h.saved('available').querySelectorAll('[data-remove-time]').length,1);
  h.chooseDays('quiet',[1]);h.custom('quiet','20:00','21:00');
  await h.submit();
  const expected=week();expected[0].quiet=[{start:'20:00',end:'21:00'}];
  expected[0].available=expected[1].available=[{start:'18:00',end:'23:30'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);
});

test('removing grouped times and cancelling leave the original account intact; reopening restores saved times',async()=>{
  const weekly=week();weekly[0].quiet=weekly[1].quiet=[{start:'09:00',end:'18:00'}];weekly[6].available=[{start:'19:00',end:'23:00'}];
  const h=harness({account:{divineOffice:{configuredAt:'2026-10-16T00:00:00Z',preferredStatus:'ready',status:'ready',weekly}}});
  const original=copy(h.account);h.office.open(h.account);
  h.click(h.saved('quiet').querySelector('[data-remove-time]'));
  assert.equal(h.saved('quiet').querySelectorAll('[data-remove-time]').length,0);
  h.chooseDays('available',[3]);h.custom('available','12:00','14:00');
  assert.deepEqual(h.account,original,'deletion and addition edit cloned ranges');
  h.click(h.dialog.querySelector('[data-divine-close]'));
  assert.equal(h.dialog.open,false);assert.equal(h.requests.length,0);assert.deepEqual(h.account,original);
  h.office.open(h.account);
  assert.equal(h.saved('quiet').querySelectorAll('[data-remove-time]').length,1);
  assert.equal(h.saved('available').querySelectorAll('[data-remove-time]').length,1);
  h.click(h.saved('quiet').querySelector('[data-remove-time]'));
  assert.deepEqual(h.account,original,'the second deletion also waits for save');
  await h.submit();
  const expected=week();expected[6].available=[{start:'19:00',end:'23:00'}];
  assert.deepEqual(h.requests[0].body.weekly,expected);assert.deepEqual(h.account.divineOffice.weekly,expected);
});

test('switching status preserves both time drafts when saving as roaming and reopening',async()=>{
  const h=harness();h.office.open(h.account);h.select('ready');
  h.chooseDays('available',[7]);h.custom('available','19:30','00:00');
  h.chooseDays('quiet',[5]);h.preset('quiet','23:00');
  const availableRows=h.saved('available').innerHTML;
  h.select('roaming');assert.equal(h.dialog.querySelector('[data-availability]').hidden,true);
  assert.equal(h.dialog.querySelector('[data-quiet-summary]').textContent,'2 天已设置');
  h.select('ready');assert.equal(h.saved('available').innerHTML,availableRows);
  assert.equal(h.dialog.querySelector('[data-quiet-summary]').textContent,'2 天已设置');
  assert.equal(h.dialog.querySelector('[data-available-summary]').textContent,'1 天已设置');
  h.select('roaming');await h.submit();
  const expected=week();expected[4].quiet=[{start:'23:00',end:'24:00'}];expected[5].quiet=[{start:'00:00',end:'09:00'}];expected[6].available=[{start:'19:30',end:'24:00'}];
  assert.equal(h.requests[0].body.status,'roaming');assert.deepEqual(h.requests[0].body.weekly,expected);
  assert.equal(h.dialog.open,false);assert.ok(h.account.divineOffice.configuredAt);
  h.office.consider(h.account);assert.equal(h.dialog.open,false,'saved setup is not prompted again');
  h.office.open(h.account);assert.equal(h.selected,'roaming');h.select('ready');
  assert.equal(h.saved('available').innerHTML,availableRows);
});

for(const [label,start,end,days,error] of [
  ['empty times','','',[1],/填写开始和结束时间/],
  ['empty start','','21:00',[1],/填写开始和结束时间/],
  ['empty end','19:00','',[1],/填写开始和结束时间/],
  ['equal times','19:00','19:00',[1],/不能相同/],
  ['equal midnight times','00:00','00:00',[1],/不能相同/],
  ['no selected days','19:00','21:00',[],/选择至少一天/],
]) {
  test(`${label} do not add a time or change existing ranges`,async()=>{
    const weekly=week();weekly[1].quiet=[{start:'10:00',end:'11:00'}];
    const h=harness({account:{divineOffice:{status:'ready',preferredStatus:'ready',configuredAt:null,weekly}}});h.office.open(h.account);
    const before=h.saved('quiet').innerHTML;h.chooseDays('quiet',days);h.custom('quiet',start,end);
    assert.match(h.message.textContent,error);assert.equal(h.saved('quiet').innerHTML,before);
    assert.equal(h.requests.length,0);assert.deepEqual(h.account.divineOffice.weekly,weekly);
    await h.submit();assert.deepEqual(h.requests[0].body.weekly,weekly);
  });
}

test('automatic divine setup waits for certification and existing dialogs, and respects session dismissal',()=>{
  const h=harness();h.office.consider({...h.account,canJudge:false});assert.equal(h.dialog.open,false);
  h.setOtherDialog(true);h.office.consider(h.account);assert.equal(h.dialog.open,false);assert.equal(h.events.length,1);
  h.office.consider(h.account);assert.equal(h.events.length,1,'only one delayed open is registered for this account');
  h.setOtherDialog(false);h.fireDocument('close');assert.equal(h.dialog.open,true);assert.equal(h.selected,'roaming');
  h.cancel();assert.equal(h.dialog.open,false);assert.equal(h.focus.count,1);
  assert.equal(h.storage.get('zoo-divine-office-later:'+h.account.name),'1');
  h.office.consider(h.account);assert.equal(h.dialog.open,false);
  const next=harness({storage:h.storage});next.office.consider(next.account);assert.equal(next.dialog.open,false,'dismissal survives a new page context');
  h.office.open(h.account);assert.equal(h.dialog.open,true,'account settings can reopen after deferring');
});

test('delayed automatic setup and direct open ignore a stale account after identity switches',()=>{
  const h=harness();h.setOtherDialog(true);h.office.consider(h.account);
  h.state.account={...h.account,name:'其他神明#5678'};h.setOtherDialog(false);h.fireDocument('close');
  assert.equal(h.dialog.open,false);h.office.open(h.account);assert.equal(h.dialog.open,false);
  h.office.consider(h.account);assert.equal(h.dialog.open,false);
  h.office.consider(h.state.account);assert.equal(h.dialog.open,true,'the current account may open its own setup');
});

test('saving after identity switches keeps the form editable and sends no mutation',async()=>{
  const h=harness();h.office.open(h.account);h.custom('quiet','10:00','11:00');const original=copy(h.account);
  h.state.account={...h.account,name:'其他神明#5678'};await h.submit();
  assert.equal(h.requests.length,0);assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);
  assert.match(h.message.textContent,/身份已切换/);assert.deepEqual(h.account,original);
});
