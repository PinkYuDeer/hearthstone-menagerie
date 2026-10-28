import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../dist/js/discussion-workshop.js',import.meta.url),'utf8');
const styles = readFileSync(new URL('../../dist/css/discussion-workshop.css',import.meta.url),'utf8');
const image = (slot = 'seat', overrides = {}) => ({id:'11111111-2222-4333-8444-555555555555',slot,url:'/api/discussions/images/11111111-2222-4333-8444-555555555555',name:'同系列.png',width:960,height:600,...overrides});
function harness({deferred = false} = {}) {
  const readers = [], previews = [];
  const context = vm.createContext({ZooWorkshopBrowser:{open:(images,options)=>previews.push({images,options}),examples(){}},FileReader:class {
    constructor() { readers.push(this); }
    readAsDataURL(file) { this.result=file.dataUrl || 'data:image/png;base64,aGVsbG8='; if (!deferred) this.onload(); }
  }});
  vm.runInContext(source,context);
  const api = context.ZooDiscussionWorkshop;
  function form(category = 'skin-effect',topic = null) {
    const nodes = new Map(), listeners = new Map();
    const get = selector => { if (!nodes.has(selector)) nodes.set(selector,{hidden:false,innerHTML:'',textContent:'',value:'',disabled:false}); return nodes.get(selector); };
    const fields = Object.keys(api.categories).map(value => ({value,disabled:false,required:false}));
    const inputs = api.slots.map(({id}) => ({dataset:{workshopFile:id},value:'',files:[],disabled:false,matches:s=>s==='[data-workshop-file]'}));
    const current = {elements:{kind:{value:'workshop'},workshopCategory:{value:category},body:{value:'这是一组在晨曦里相遇的星空。'}},
      querySelector:get,querySelectorAll:s=>s==='[name="workshopCategory"]'?fields:s==='[data-workshop-file]'?inputs:[],
      addEventListener(name,callback) {const list=listeners.get(name)||[];list.push(callback);listeners.set(name,list);},
    };
    api.bind(current,topic);api.sync(current);
    return {form:current,get,fields,inputs,
      choose(slot,file) {const input=inputs.find(value=>value.dataset.workshopFile===slot);input.files=[file];for(const callback of listeners.get('change'))callback({target:input});},
      remove(slot) {for(const callback of listeners.get('click'))callback({target:{closest:()=>({dataset:{workshopRemove:slot}})}});},
      browse() {for(const callback of listeners.get('click'))callback({target:{closest:selector=>selector==='[data-workshop-browse-draft]'?{dataset:{workshopBrowseDraft:''}}:null}});},
    };
  }
  return {api,form,readers,previews};
}
const flush = () => new Promise(resolve=>setImmediate(resolve));

test('workshop offers three categories and four independently optional series slots with real page examples', () => {
  const {api} = harness();
  assert.deepEqual(Object.values(api.categories),['网站主题','皮肤特效','其他']);
  const fields = api.fields(null,{skinCreative:true});
  assert.match(fields,/name="workshopCategory" value="skin-effect" checked/);
  for (const label of ['入座背景','积分榜长条','积分榜短条','结算第一名大图']) assert.match(fields,new RegExp(label+'构图示例'));
  assert.equal((fields.match(/type="file"/g)||[]).length,4);
  assert.doesNotMatch(fields,/type="file"[^>]*\brequired/);
  assert.match(fields,/图片可选，描述必填/);
  assert.match(fields,/全园所有人都可以使用/);
  assert.match(fields,/workshop-upload-actions"><button[^>]+data-workshop-browse-draft>预览/);
  assert.ok(fields.indexOf('data-workshop-browse-draft') > fields.lastIndexOf('data-workshop-file='));
  assert.equal((fields.match(/src="\/workshop-preview.html#/g)||[]).length,4);
  assert.doesNotMatch(fields,/<svg/);
});

test('wide examples remain bounded by their upload slot even when the minimum preview height overrides the ratio', () => {
  for (const selector of ['workshop-example-wrap','workshop-example']) {
    const rule = new RegExp('\\.' + selector + '\\{([^}]+)\\}').exec(styles)?.[1];
    assert.ok(rule,selector);
    for (const declaration of ['width:100%','max-width:100%','min-width:0']) assert.ok(rule.split(';').includes(declaration),`${selector}: ${declaration}`);
  }
  assert.match(styles,/\.workshop-example\{[^}]*height:100%/);
});

test('description is required with no pictures, while website theme hides files and submits no skin images', () => {
  const h=harness(), f=h.form();
  assert.equal(h.api.payload(f.form).workshopImages.length,0);
  f.form.elements.body.value='   ';
  assert.throws(()=>h.api.payload(f.form),/请填写创意描述/);
  f.form.elements.body.value='描述晨光与云';f.form.elements.workshopCategory.value='website-theme';h.api.sync(f.form);
  assert.equal(f.get('[data-workshop-images]').hidden,true);
  assert.equal(f.inputs.every(input=>input.disabled),true);
  assert.equal(h.api.payload(f.form).workshopImages.length,0);
  f.form.elements.kind.value='website';h.api.sync(f.form);
  assert.equal(f.get('[data-workshop-field]').hidden,true);
  assert.equal(f.fields.every(input=>input.disabled),true);
  assert.equal(f.get('[data-general-body-field] .field-label').textContent,'正文');
});

test('all four PNGs create previews and payloads; each can be removed without losing the others', async () => {
  const h=harness(), f=h.form();
  for(const slot of h.api.slots)f.choose(slot.id,{name:slot.id+'.png',type:'image/png',size:1024});
  await flush();
  assert.equal(h.api.payload(f.form).workshopImages.length,4);
  assert.match(f.get('[data-workshop-preview="seat"]').innerHTML,/<img src="data:image\/png;base64,/);
  assert.equal(f.get('[data-workshop-preview="seat"]').hidden,false);
  f.remove('leaderboard-short');
  assert.equal(h.api.payload(f.form).workshopImages.length,3);
  assert.equal(f.get('[data-workshop-preview="leaderboard-short"]').hidden,true);
});

test('invalid type or size is shown per slot and can be removed or corrected before submission', async () => {
  const h=harness(),f=h.form();
  for(const file of [{name:'photo.jpg',type:'image/jpeg',size:100},{name:'large.png',type:'image/png',size:2*1024*1024+1}]) {
    f.choose('seat',file);
    assert.throws(()=>h.api.payload(f.form),/先处理图片错误/);
    assert.equal(f.get('[data-workshop-error="seat"]').hidden,false);
    assert.equal(f.get('[data-workshop-remove="seat"]').hidden,false);
    f.remove('seat');assert.equal(h.api.payload(f.form).workshopImages.length,0);
  }
  f.choose('seat',{name:'<script>.png',type:'image/png',size:10});await flush();
  assert.doesNotMatch(f.get('[data-workshop-preview="seat"]').innerHTML,/<script>/);
});

test('pending reads prevent submission, and a late reader cannot restore a removed or replaced image', async () => {
  const h=harness({deferred:true}),f=h.form();
  f.choose('seat',{name:'old.png',type:'image/png',size:10});
  assert.throws(()=>h.api.payload(f.form),/正在读取/);
  f.remove('seat');h.readers[0].onload();await flush();
  assert.equal(h.api.payload(f.form).workshopImages.length,0);
  f.choose('seat',{name:'one.png',type:'image/png',size:10});
  f.choose('seat',{name:'two.png',type:'image/png',size:10});
  h.readers[1].onload();await flush();assert.throws(()=>h.api.payload(f.form),/正在读取/);
  h.readers[2].onload();await flush();assert.equal(h.api.payload(f.form).workshopImages[0].name,'two.png');
});

test('editing retains server image IDs and gallery renders only authenticated image URLs with escaped names', () => {
  const h=harness(),f=h.form('skin-effect',{workshopImages:[image()]});
  const payload=h.api.payload(f.form);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.workshopImages)),[{slot:'seat',id:image().id}]);
  const gallery=h.api.gallery({kind:'workshop',title:'<夜空>',workshopImages:[image(),image('champion',{url:'javascript:alert(1)'})]});
  assert.match(gallery,/同一系列 · 1 张画面/);assert.match(gallery,/&lt;夜空&gt;/);
  assert.doesNotMatch(gallery,/javascript:|data:image|<夜空>/);
  f.remove('seat');assert.equal(h.api.payload(f.form).workshopImages.length,0);
  assert.equal(h.api.gallery({kind:'website',workshopImages:[image()]}),'');
});

test('draft browse waits for image reads, supports no description, and reflects removal while other categories stay outside skin preview', async()=>{
  const h=harness({deferred:true}),f=h.form();f.form.elements.body.value='';
  f.choose('seat',{name:'draft.png',type:'image/png',size:10});f.browse();assert.equal(h.previews.length,0);
  h.readers[0].onload();await flush();f.browse();assert.equal(h.previews[0].images[0].slot,'seat');
  f.remove('seat');f.browse();assert.equal(h.previews[1].images.length,0);
  f.form.elements.workshopCategory.value='other';f.browse();assert.equal(h.previews.length,2);
  assert.equal(h.api.browseButton({kind:'workshop',workshopCategory:'other'}),'');
  const topic={id:'skin',kind:'workshop',workshopCategory:'skin-effect',title:'预览',workshopImages:[image()]};
  h.api.browse(topic);assert.equal(h.previews[2].images[0].url,image().url);
  assert.match(h.api.gallery({...topic,workshopImages:[]}),/尚未上传图片/);
});
