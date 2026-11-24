import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {deflateSync} from 'node:zlib';

const source = readFileSync(new URL('../../dist/js/discussion-workshop.js',import.meta.url),'utf8');
const formatSource = readFileSync(new URL('../../dist/js/workshop-image-format.js',import.meta.url),'utf8');
const sample = name => readFileSync(new URL('../fixtures/workshop-images/'+name,import.meta.url));
function pngBytes(width, height) {
  const chunk=(type,data)=>{const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);out.write(type,4);data.copy(out,8);return out;};
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(height*(width*4+1)))),chunk('IEND',Buffer.alloc(0))]);
}
const asUrl = (bytes, label = 'image/png') => `data:${label};base64,${bytes.toString('base64')}`;
const slotPng = {seat:asUrl(pngBytes(16,10)),'leaderboard-long':asUrl(pngBytes(20,3)),'leaderboard-short':asUrl(pngBytes(10,3)),champion:asUrl(pngBytes(16,9))};
const styles = readFileSync(new URL('../../dist/css/discussion-workshop.css',import.meta.url),'utf8');
const image = (slot = 'seat', overrides = {}) => ({id:'11111111-2222-4333-8444-555555555555',slot,url:'/api/discussions/images/11111111-2222-4333-8444-555555555555',name:'同系列.png',width:960,height:600,...overrides});
const archive = overrides => ({id:'11111111-2222-4333-8444-555555555555',url:'/api/discussions/archives/11111111-2222-4333-8444-555555555555',name:'森林主题.zip',size:1024,...overrides});
const zipFile = overrides => ({name:'forest.zip',type:'application/zip',size:1024,dataUrl:'data:application/zip;base64,UEsFBg==',...overrides});
function harness({deferred = false, Image} = {}) {
  const readers = [], previews = [];
  const context = vm.createContext({atob,Image,ZooWorkshopBrowser:{open:(images,options)=>previews.push({images,options}),examples(){}},FileReader:class {
    constructor() { readers.push(this); }
    readAsDataURL(file) { this.result=file.dataUrl || slotPng.seat; if (!deferred) { if (file.readError) this.onerror(); else this.onload(); } }
  }});
  vm.runInContext(formatSource,context);vm.runInContext(source,context);
  const api = context.ZooDiscussionWorkshop;
  function form(category = 'skin-effect',topic = null) {
    const nodes = new Map(), listeners = new Map();
    const dialogListeners = new Map(), dialog = {addEventListener(name,callback) {const list=dialogListeners.get(name)||[];list.push(callback);dialogListeners.set(name,list);}};
    const get = selector => { if (!nodes.has(selector)) nodes.set(selector,{hidden:false,innerHTML:'',textContent:'',value:'',disabled:false}); return nodes.get(selector); };
    const fields = Object.keys(api.categories).map(value => ({value,disabled:false,required:false}));
    const inputs = api.slots.map(({id}) => ({dataset:{workshopFile:id},value:'',files:[],disabled:false,matches:s=>s==='[data-workshop-file]'}));
    const archiveInput = {dataset:{workshopArchiveFile:''},value:'',files:[],disabled:false,matches:s=>s==='[data-workshop-archive-file]'};
    nodes.set('[data-workshop-archive-file]',archiveInput);
    const current = {isConnected:true,elements:{kind:{value:'workshop'},workshopCategory:{value:category},body:{value:'这是一组在晨曦里相遇的星空。'}},
      querySelector:get,querySelectorAll:s=>s==='[name="workshopCategory"]'?fields:s==='[data-workshop-file]'?inputs:[],
      closest:selector=>selector==='dialog'?dialog:null,
      addEventListener(name,callback) {const list=listeners.get(name)||[];list.push(callback);listeners.set(name,list);},
    };
    api.bind(current,topic);api.sync(current);
    return {form:current,get,fields,inputs,archiveInput,
      choose(slot,file) {const input=inputs.find(value=>value.dataset.workshopFile===slot);input.files=[file];for(const callback of listeners.get('change'))callback({target:input});},
      remove(slot) {for(const callback of listeners.get('click'))callback({target:{closest:()=>({dataset:{workshopRemove:slot}})}});},
      browse() {for(const callback of listeners.get('click'))callback({target:{closest:selector=>selector==='[data-workshop-browse-draft]'?{dataset:{workshopBrowseDraft:''}}:null}});},
      chooseArchive(...files) {archiveInput.files=files;for(const callback of listeners.get('change'))callback({target:archiveInput});},
      removeArchive() {for(const callback of listeners.get('click'))callback({target:{closest:selector=>selector==='[data-workshop-archive-remove]'?{dataset:{workshopArchiveRemove:''}}:null}});},
      category(value) {current.elements.workshopCategory.value=value;api.sync(current);},
      close() {for(const callback of dialogListeners.get('close')||[])callback();dialogListeners.delete('close');},
    };
  }
  return {api,form,readers,previews};
}
const flush = () => new Promise(resolve=>setImmediate(resolve));

test('workshop offers three categories and four independently optional series slots with real page examples', () => {
  const {api} = harness();
  assert.deepEqual(Object.values(api.categories),['网站主题','皮肤特效','其他']);
  const fields = api.fields(null,{skinCreative:true}) + api.attachments();
  assert.match(fields,/name="workshopCategory" value="skin-effect" checked/);
  for (const label of ['入座背景','积分榜长条','积分榜短条','结算第一名大图']) assert.match(fields,new RegExp(label+'构图示例'));
  assert.equal((fields.match(/type="file"[^>]*data-workshop-file=/g)||[]).length,4);
  assert.equal((fields.match(/type="file"[^>]*data-workshop-archive-file/g)||[]).length,1);
  assert.doesNotMatch(fields,/type="file"[^>]*\brequired/);
  assert.match(fields,/图片可选，描述必填/);
  assert.match(fields,/全园所有人都可以使用/);
  assert.match(fields,/workshop-upload-actions"><button[^>]+data-workshop-browse-draft>预览/);
  assert.ok(fields.indexOf('data-workshop-browse-draft') > fields.lastIndexOf('data-workshop-file='));
  assert.equal((fields.match(/src="\/workshop-preview.html#/g)||[]).length,4);
  assert.doesNotMatch(fields,/<svg/);
  assert.match(fields,/data-workshop-archive-file[^>]*aria-label="网站主题 ZIP，可选"/);
  assert.match(fields,/1 个 ZIP 压缩文件，最多 20 MB/);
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
  for(const slot of h.api.slots)f.choose(slot.id,{name:slot.id+'.png',type:'image/png',size:1024,dataUrl:slotPng[slot.id]});
  await flush();
  assert.equal(h.api.payload(f.form).workshopImages.length,4);
  assert.match(f.get('[data-workshop-preview="seat"]').innerHTML,/<img src="data:image\/png;base64,/);
  assert.equal(f.get('[data-workshop-preview="seat"]').hidden,false);
  f.remove('leaderboard-short');
  assert.equal(h.api.payload(f.form).workshopImages.length,3);
  assert.equal(f.get('[data-workshop-preview="leaderboard-short"]').hidden,true);
});

test('invalid content, size, animation or ratio is shown per slot and can be removed or corrected before submission', async () => {
  const h=harness(),f=h.form();
  const errors={'fake.png':/PNG、JPEG、WebP、GIF 或 AVIF/,'large.png':/不超过 2 MiB/,'moving.gif':/暂不支持动图/,'square.png':/宽高比须在 1.07:1 至 2.4:1 之间（建议 8:5，当前约 1:1）/};
  for(const file of [{name:'fake.png',type:'image/png',size:100,dataUrl:'data:image/png;base64,aGVsbG8='},{name:'large.png',type:'image/png',size:2*1024*1024+1},
    {name:'moving.gif',type:'image/gif',size:100,dataUrl:asUrl(sample('animated.gif'),'image/gif')},{name:'square.png',type:'image/png',size:100,dataUrl:asUrl(pngBytes(10,10))}]) {
    f.choose('seat',file);await flush();
    assert.match(f.get('[data-workshop-error="seat"]').textContent,errors[file.name]);
    assert.throws(()=>h.api.payload(f.form),/先处理图片错误/);
    assert.equal(f.get('[data-workshop-error="seat"]').hidden,false);
    assert.equal(f.get('[data-workshop-remove="seat"]').hidden,false);
    f.remove('seat');assert.equal(h.api.payload(f.form).workshopImages.length,0);
  }
  f.choose('seat',{name:'<script>.png',type:'image/png',size:10});await flush();
  assert.doesNotMatch(f.get('[data-workshop-preview="seat"]').innerHTML,/<script>/);
});

test('mainstream formats are relabelled from their bytes, so a WeChat JPEG named .png previews as JPEG', async () => {
  const h=harness(),f=h.form();
  const files={'still.jpg':'image/jpeg','still.webp':'image/webp','still.gif':'image/gif','still.avif':'image/avif'};
  for(const [name,mime] of Object.entries(files)) {
    f.choose('champion',{name:'微信图片.png',type:'image/png',size:500,dataUrl:asUrl(sample(name))});await flush();
    const [image]=h.api.payload(f.form).workshopImages;
    assert.equal(image.dataUrl,asUrl(sample(name),mime),name);
    assert.match(f.get('[data-workshop-preview="champion"]').innerHTML,new RegExp('<img src="data:'+mime+';base64,.*64 × 36'));
    f.browse();assert.equal(h.previews.at(-1).images[0].dataUrl,image.dataUrl);
  }
  f.choose('champion',{name:'octet',type:'',size:500,dataUrl:asUrl(sample('still.jpg'),'application/octet-stream')});await flush();
  assert.match(h.api.payload(f.form).workshopImages[0].dataUrl,/^data:image\/jpeg;base64,/);
  const fields=h.api.fields(null,{skinCreative:true});
  assert.match(fields,/accept="image\/png,image\/jpeg,image\/webp,image\/gif,image\/avif,[^"]*"/);
  assert.match(fields,/比例 16:9，可接受 1.19:1 至 2.67:1/);
});

test('an image the browser cannot decode is reported instead of silently falling back to the default look', async () => {
  class Broken { set src(value) { this.onerror(); } }
  const h=harness({Image:Broken}),f=h.form();
  f.choose('champion',{name:'still.avif',type:'image/avif',size:500,dataUrl:asUrl(sample('still.avif'),'image/avif')});await flush();
  assert.match(f.get('[data-workshop-error="champion"]').textContent,/当前浏览器无法显示这张图片/);
  assert.throws(()=>h.api.payload(f.form),/先处理图片错误/);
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

test('website themes accept one optional ZIP, normalize browser MIME types and keep skin images independent', async () => {
  const h=harness(),f=h.form('website-theme');
  assert.equal(f.get('[data-workshop-archive]').hidden,false);
  assert.equal(f.archiveInput.disabled,false);
  assert.equal(h.api.payload(f.form).workshopArchive,null);
  for (const type of ['application/zip','application/x-zip-compressed','application/octet-stream','']) {
    f.chooseArchive(zipFile({type,dataUrl:`data:${type};base64,UEsFBg==`,name:'<森林>.ZIP'}));await flush();
    const payload=h.api.payload(f.form);
    assert.equal(payload.workshopArchive.name,'<森林>.ZIP');
    assert.equal(payload.workshopArchive.dataUrl,'data:application/zip;base64,UEsFBg==');
    assert.equal(payload.workshopImages.length,0);
    assert.equal(f.get('[data-workshop-archive-preview]').textContent,'<森林>.ZIP · 1 KiB');
    assert.equal(f.get('[data-workshop-archive-preview]').innerHTML,'');
  }
  f.category('skin-effect');
  assert.equal(f.get('[data-workshop-archive]').hidden,true);
  assert.equal(f.archiveInput.disabled,true);
  assert.equal(Object.hasOwn(h.api.payload(f.form),'workshopArchive'),false);
  f.choose('seat',{name:'skin.png',type:'image/png',size:1024});await flush();
  assert.equal(h.api.payload(f.form).workshopImages.length,1);
  f.category('website-theme');assert.equal(h.api.payload(f.form).workshopArchive,null);
});

test('archive errors block only website themes and can be corrected or removed before saving', async () => {
  const h=harness(),f=h.form('website-theme');
  for (const files of [[zipFile({name:'theme.html'})],[zipFile({type:'text/html'})],[zipFile({size:0})],[zipFile({size:20*1024*1024+1})],[zipFile(),zipFile()]]) {
    f.chooseArchive(...files);
    assert.throws(()=>h.api.payload(f.form),/先处理 ZIP 错误/);
    assert.equal(f.get('[data-workshop-archive-error]').hidden,false);
    f.removeArchive();assert.equal(h.api.payload(f.form).workshopArchive,null);
  }
  f.chooseArchive(zipFile({dataUrl:'data:text/html;base64,UEsFBg=='}));await flush();
  assert.throws(()=>h.api.payload(f.form),/先处理 ZIP 错误/);
  f.category('skin-effect');assert.doesNotThrow(()=>h.api.payload(f.form));
  f.category('website-theme');f.chooseArchive(zipFile({readError:true}));await flush();
  assert.equal(f.get('[data-workshop-archive-error]').textContent,'ZIP 读取失败，请重新选择。');
  f.chooseArchive(zipFile());await flush();assert.equal(h.api.payload(f.form).workshopArchive.name,'forest.zip');
});

test('archive reads cannot restore removed, superseded, hidden or closed form attachments', async () => {
  const h=harness({deferred:true}),f=h.form('website-theme');
  f.chooseArchive(zipFile({name:'removed.zip'}));assert.throws(()=>h.api.payload(f.form),/ZIP 正在读取/);
  f.removeArchive();h.readers[0].onload();await flush();assert.equal(h.api.payload(f.form).workshopArchive,null);
  f.chooseArchive(zipFile({name:'old.zip'}));f.chooseArchive(zipFile({name:'new.zip'}));
  h.readers[1].onload();await flush();assert.throws(()=>h.api.payload(f.form),/ZIP 正在读取/);
  h.readers[2].onload();await flush();assert.equal(h.api.payload(f.form).workshopArchive.name,'new.zip');
  f.chooseArchive(zipFile({name:'hidden.zip'}));f.category('other');h.readers[3].onload();await flush();
  f.category('website-theme');assert.equal(h.api.payload(f.form).workshopArchive,null);
  f.chooseArchive(zipFile({name:'closed.zip'}));f.close();h.readers[4].onload();await flush();
  assert.equal(h.api.payload(f.form).workshopArchive,null);
  const next=h.form('website-theme');assert.equal(h.api.payload(next.form).workshopArchive,null);
  f.chooseArchive(zipFile({name:'detached.zip'}));f.form.isConnected=false;h.readers[5].onload();await flush();
  assert.equal(h.api.payload(next.form).workshopArchive,null);
  f.form.isConnected=true;h.api.bind(f.form,null);assert.equal(h.api.payload(f.form).workshopArchive,null);
});

test('archive editing preserves owned metadata, supports removal and exposes only safe authenticated downloads', async () => {
  const h=harness(),f=h.form('website-theme',{workshopArchive:archive()});
  assert.deepEqual(JSON.parse(JSON.stringify(h.api.payload(f.form).workshopArchive)),{id:archive().id});
  assert.match(f.get('[data-workshop-archive-preview]').textContent,/森林主题.zip · 1 KiB/);
  const topic={kind:'workshop',workshopCategory:'website-theme',workshopArchive:archive({name:'<夜空>.zip'})};
  const html=h.api.gallery(topic);
  assert.match(html,/workshop-archive-link/);assert.match(html,/href="\/api\/discussions\/archives\//);
  assert.match(html,/download="&lt;夜空&gt;.zip"/);assert.doesNotMatch(html,/<夜空>|<iframe|<script|data:/);
  for (const unsafe of [{url:'javascript:alert(1)'},{url:'https://example.test/theme.zip'},{url:archive().url+'?raw=1'},{id:'other-id'},{name:'theme.html'},{size:21*1024*1024}]) {
    assert.equal(h.api.gallery({...topic,workshopArchive:archive(unsafe)}),'');
    const invalid=h.form('website-theme',{workshopArchive:archive(unsafe)});assert.equal(h.api.payload(invalid.form).workshopArchive,null);
  }
  assert.equal(h.api.gallery({...topic,kind:'website'}),'');
  assert.equal(h.api.gallery({...topic,workshopCategory:'other'}),'');
  f.removeArchive();assert.equal(h.api.payload(f.form).workshopArchive,null);
  f.chooseArchive(zipFile({name:'replacement.zip'}));await flush();assert.equal(h.api.payload(f.form).workshopArchive.name,'replacement.zip');
});
