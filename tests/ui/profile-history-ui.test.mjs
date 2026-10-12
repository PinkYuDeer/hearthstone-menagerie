import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/account.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {}; this.innerHTML = ''; this.textContent = '';
    this.listeners = new Map(); this.attributes = new Map();
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name,{value:''}]));
  }
  addEventListener(name, callback) { this.listeners.set(name,callback); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
  focus() { this.focused = true; }
  scrollIntoView() { this.scrolled = true; }
}
const name = '赛场记录#1234';
const details = [
  {round:1,animal:'狮子',rank:1,baseScore:9,skillScore:2,adjustment:-1,finalScore:10,skillDetails:[]},
  {round:2,animal:'兔子',rank:8,baseScore:2,skillScore:-4,adjustment:1,finalScore:-1,skillDetails:[]},
];
const match = (index = 1, overrides = {}) => ({roomId:'match-'+index,title:'赛事 '+index,joinCode:'ABC234',role:'player',status:'finished',rounds:2,place:3,totalScore:9,details,animals:[{name:'狮子'},{name:'兔子'}],...overrides});
function harness({matches = [match()],search = '',handler} = {}) {
  const elements = new Map(), requests = [];
  const get = id => { if (!elements.has(id)) elements.set(id,new Element()); return elements.get(id); };
  const tabs = ['stats','achievements','account','invites'].map(tab => { const element = new Element(); element.dataset.accountTab = tab; return element; });
  const context = vm.createContext({
    document:{getElementById:get,querySelectorAll:()=>tabs,querySelector:selector=>tabs.find(item=>selector.includes('"'+item.dataset.accountTab+'"'))},
    location:{hash:'',search,pathname:'/profile',replace(){}},sessionStorage:{getItem(){return null;}},
    window:{addEventListener(){}},URLSearchParams,Intl,Date,matchMedia:()=>({matches:true}),navigator:{},
    async fetch(path) {
      requests.push(path);
      const response = handler && await handler(path);
      if (response) return response;
      return {ok:true,status:200,json:async()=>path.includes('/stats') ? {summary:{tournaments:matches.length,rounds:46,totalScore:207},matches} : {account:{name,achievements:[],inviteTier:'ordinary',createdAt:'2026-10-12',inviteLimit:0,remaining:0},invites:[]}};
    },
  });
  vm.runInContext(client,context,{filename:'account.js'});
  return {get,requests,async click(id) { await get(id).listeners.get('click')({}); await settle(); }};
}

test('collapsed history shows score components, average and highest game from confirmed round details', async () => {
  const h = harness(); await settle();
  const html = h.get('account-matches').innerHTML;
  const summary = html.slice(0,html.indexOf('</summary>'));
  for (const [label,value] of [['名次积分','11'],['技能积分','-2'],['裁判修正','0'],['平均 / 局','4.5'],['单局最高','10']]) {
    assert.ok(summary.includes(`<dt>${label}</dt><dd>${value}</dd>`),label);
  }
  assert.match(summary,/总排名第 3 名/);
  assert.match(summary,/<strong>9<\/strong><span>累计积分/);
  assert.doesNotMatch(html,/<details[^>]*\bopen\b/);
  assert.match(html,/查看对局/);
});

test('God has a distinct row and score attribution while auxiliary judges show no personal points', async () => {
  const h = harness({matches:[match(1,{role:'god'}),match(2,{role:'judge',rounds:0,details:[],totalScore:0,place:null})]}); await settle();
  const html = h.get('account-matches').innerHTML;
  assert.match(html,/class="account-match account-match-god"/);
  assert.match(html,/上帝 · 共生/);
  assert.match(html,/<dt>共生名次<\/dt><dd>11<\/dd>/);
  assert.match(html,/<dt>共生技能<\/dt><dd>-2<\/dd>/);
  assert.match(html,/<strong>9<\/strong><span>共生积分/);
  assert.match(html,/共生者第 1 名/);
  assert.match(html,/借用动物：狮子、兔子/);
  const judge = html.slice(html.indexOf('<details class="account-match account-match-no-scores">'));
  assert.match(judge,/<strong>—<\/strong><span>赛事执裁/);
  assert.doesNotMatch(judge,/account-match-metrics|总排名/);
});

test('history requests ten records per page while the overall statistics stay unchanged', async () => {
  const matches = Array.from({length:23},(_,index)=>match(index+1));
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    const page = Number(new URL(path,'http://localhost').searchParams.get('page') || 1);
    return {ok:true,status:200,json:async()=>({summary:{tournaments:23,rounds:46,totalScore:207},matches:matches.slice((page-1)*10,page*10),pagination:{page,pageSize:10,total:23,pageCount:3}})};
  }}); await settle();
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,10);
  assert.equal(h.get('account-match-pagination').hidden,false);
  assert.equal(h.get('account-match-prev').disabled,true);
  assert.equal(h.get('account-match-page-status').textContent,'1–10 / 23 场');
  const summary = h.get('account-stats-summary').innerHTML;
  await h.click('account-match-next');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2');
  assert.equal(h.get('account-match-page-status').textContent,'11–20 / 23 场');
  assert.equal(h.get('account-match-page-number').textContent,'第 2 / 3 页');
  assert.equal(h.get('account-match-page-number').focused,true);
  assert.equal(h.get('account-match-heading').scrolled,true);
  assert.doesNotMatch(h.get('account-matches').innerHTML,/<strong>赛事 1<\/strong>/);
  assert.equal(h.get('account-stats-summary').innerHTML,summary);
  await h.click('account-match-next');
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,3);
  assert.equal(h.get('account-match-next').disabled,true);
  assert.equal(h.get('account-match-page-status').textContent,'21–23 / 23 场');
  await h.click('account-stats-refresh');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=3');
  await h.click('account-match-prev');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2');
  assert.equal(h.requests.some(path=>path.includes('/animals')),false);
});

test('failed page loads keep the visible history and let the player retry', async () => {
  let fail = true;
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    if (path.includes('page=2') && fail) return {ok:false,status:503,json:async()=>({error:'网络暂不可用'})};
    const page = path.includes('page=2') ? 2 : 1;
    return {ok:true,status:200,json:async()=>({summary:{},matches:[match(page)],pagination:{page,pageSize:10,total:11,pageCount:2}})};
  }}); await settle();
  const original = h.get('account-matches').innerHTML;
  await h.click('account-match-next');
  assert.equal(h.get('account-matches').innerHTML,original);
  assert.equal(h.get('account-match-page-number').textContent,'第 1 / 2 页');
  assert.equal(h.get('account-match-next').disabled,false);
  assert.equal(h.get('account-message').textContent,'网络暂不可用');
  fail = false; await h.click('account-match-next');
  assert.match(h.get('account-matches').innerHTML,/赛事 2/);
  assert.equal(h.get('account-message').hidden,true);
});

test('page requests coalesce and disable both controls until the requested page arrives', async () => {
  let release;
  const response = page=>({ok:true,status:200,json:async()=>({summary:{},matches:[match(page)],pagination:{page,pageSize:10,total:11,pageCount:2}})});
  const h = harness({handler:path=>path.includes('/stats') ? path.includes('page=2') ? new Promise(resolve=>{release=resolve;}) : response(1) : null});
  await settle();
  const pending = h.click('account-match-next'); await settle();
  assert.equal(h.get('account-match-prev').disabled,true);
  assert.equal(h.get('account-match-next').disabled,true);
  await h.click('account-match-next');
  assert.equal(h.requests.filter(path=>path.includes('page=2')).length,1);
  release(response(2)); await pending;
  assert.equal(h.get('account-match-prev').disabled,false);
  assert.equal(h.get('account-match-next').disabled,true);
});

test('unpaginated cached responses still show only ten rows without requesting another page', async () => {
  const h = harness({matches:Array.from({length:11},(_,index)=>match(index+1))}); await settle();
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,10);
  const before = h.requests.length;
  await h.click('account-match-next');
  assert.equal(h.requests.length,before);
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,1);
  assert.match(h.get('account-matches').innerHTML,/赛事 11/);
});

test('empty histories and public profiles keep pagination hidden', async () => {
  const empty = harness({matches:[]}); await settle();
  assert.equal(empty.get('account-match-pagination').hidden,true);
  assert.match(empty.get('account-matches').innerHTML,/还没有赛事记录/);
  const publicPage = harness({search:'?name='+encodeURIComponent(name)}); await settle();
  assert.equal(publicPage.get('account-match-pagination').hidden,true);
  const before = publicPage.requests.length;
  await publicPage.click('account-match-next');
  assert.equal(publicPage.requests.length,before);
  assert.equal(publicPage.get('account-matches').innerHTML,'');
});
