import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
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
    setTimeout:(callback,delay)=>setTimeout(callback,delay).unref(),clearTimeout,
    async fetch(path) {
      requests.push(path);
      const response = handler && await handler(path);
      if (response) return response;
      return {ok:true,status:200,json:async()=>path.includes('/stats') ? {summary:{tournaments:matches.length,rounds:46,totalScore:207},matches} : {account:{name,achievements:[],inviteTier:'ordinary',createdAt:'2026-10-12',inviteLimit:0,remaining:0},invites:[]}};
    },
  });
  vm.runInContext(client,context,{filename:'account.js'});
  return {get,requests,async click(id) { await get(id).listeners.get('click')({}); await settle(); },async change(id,value) { get(id).value = value; await get(id).listeners.get('change')({target:get(id)}); await settle(); }};
}

test('collapsed history combines skill and extra points and shows the average, highest and lowest confirmed game', async () => {
  const h = harness({matches:[match(1,{totalScore:8,details:[{...details[0],adjustment:-2,finalScore:9},details[1]]})]}); await settle();
  const html = h.get('account-matches').innerHTML;
  const summary = html.slice(0,html.indexOf('</summary>'));
  for (const [label,value] of [['名次积分','11'],['技能奖惩','-3'],['场均积分','4'],['单局最高','9'],['单局最低','-1']]) {
    assert.ok(summary.includes(`<dt>${label}</dt><dd${label === '技能奖惩' ? ' class="is-negative"' : ''}>${value}</dd>`),label);
  }
  assert.match(summary,/总排名第 3 名/);
  assert.match(summary,/<strong>8<\/strong><span>累计积分/);
  assert.doesNotMatch(summary,/<dt>技能积分<\/dt>|<dt>裁判修正<\/dt>/);
  assert.doesNotMatch(html,/<details[^>]*\bopen\b/);
  assert.match(html,/查看对局/);
});

test('God has a distinct row and score attribution while auxiliary judges show no personal points', async () => {
  const h = harness({matches:[match(1,{role:'god'}),match(2,{role:'judge',rounds:0,details:[],totalScore:0,place:null})]}); await settle();
  assert.doesNotMatch(h.get('account-matches').innerHTML,/赛事执裁/);
  await h.change('account-match-scope','all');
  const html = h.get('account-matches').innerHTML;
  assert.match(html,/class="account-match account-match-god"/);
  assert.match(html,/上帝 · 共生/);
  assert.match(html,/<dt>共生名次<\/dt><dd>11<\/dd>/);
  assert.match(html,/<dt>技能奖惩<\/dt><dd class="is-negative">-2<\/dd>/);
  assert.match(html,/<dt>单局最低<\/dt><dd>-1<\/dd>/);
  assert.match(html,/<strong>9<\/strong><span>共生积分/);
  assert.match(html,/共生者第 1 名/);
  assert.match(html,/借用动物：狮子、兔子/);
  const judge = html.slice(html.indexOf('<details class="account-match account-match-no-scores">'));
  assert.match(judge,/<strong>—<\/strong><span>赛事执裁/);
  assert.doesNotMatch(judge,/account-match-metrics|总排名/);
});

test('personal history names lower-place ties for players and God while distinct places stay unqualified', async () => {
  const h = harness({matches:[
    match(1,{place:2,tied:true}),
    match(2,{place:4,tied:true,role:'god'}),
    match(3,{place:3,tied:false}),
  ]}); await settle();
  const html = h.get('account-matches').innerHTML;
  assert.match(html,/总排名并列第 2 名/);
  assert.match(html,/总排名并列第 4 名/);
  assert.match(html,/总排名第 3 名/);
  assert.doesNotMatch(html,/总排名并列第 3 名/);
});

test('history requests five records per page while the overall statistics stay unchanged', async () => {
  const matches = Array.from({length:23},(_,index)=>match(index+1));
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    const page = Number(new URL(path,'http://localhost').searchParams.get('page') || 1);
    return {ok:true,status:200,json:async()=>({summary:{tournaments:23,rounds:46,totalScore:207},matches:matches.slice((page-1)*5,page*5),pagination:{page,pageSize:5,total:23,pageCount:5}})};
  }}); await settle();
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,5);
  assert.equal(h.get('account-match-page-size').value,'5');
  assert.equal(h.get('account-match-pagination').hidden,false);
  assert.equal(h.get('account-match-prev').disabled,true);
  assert.equal(h.get('account-match-page-status').textContent,'1–5 / 23 场');
  const summary = h.get('account-stats-summary').innerHTML;
  await h.click('account-match-next');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2');
  assert.equal(h.get('account-match-page-status').textContent,'6–10 / 23 场');
  assert.equal(h.get('account-match-page-number').textContent,'第 2 / 5 页');
  assert.equal(h.get('account-match-page-number').focused,true);
  assert.equal(h.get('account-match-heading').scrolled,true);
  assert.doesNotMatch(h.get('account-matches').innerHTML,/<strong>赛事 1<\/strong>/);
  assert.equal(h.get('account-stats-summary').innerHTML,summary);
  await h.click('account-match-next');
  await h.click('account-match-next');
  await h.click('account-match-next');
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,3);
  assert.equal(h.get('account-match-next').disabled,true);
  assert.equal(h.get('account-match-page-status').textContent,'21–23 / 23 场');
  await h.click('account-stats-refresh');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=5');
  await h.click('account-match-prev');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=4');
  assert.equal(h.requests.some(path=>path.includes('/animals')),false);
});

test('choosing five, ten or fifteen requests only that page, resets the page and preserves filters', async () => {
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    const query = new URL(path,'http://localhost').searchParams;
    const pageSize = Number(query.get('pageSize') || 5), page = Number(query.get('page') || 1), role = query.get('role') || 'player';
    const matches = Array.from({length:23},(_,index)=>match(index+1,{role}));
    return {ok:true,status:200,json:async()=>({summary:{tournaments:23,rounds:46,totalScore:207},matches:matches.slice((page-1)*pageSize,page*pageSize),pagination:{page,pageSize,total:23,pageCount:Math.ceil(23/pageSize)}})};
  }}); await settle();
  const count = () => (h.get('account-matches').innerHTML.match(/<details class="account-match(?: account-match-god)?"/g)||[]).length;
  const summary = h.get('account-stats-summary').innerHTML;
  assert.equal(count(),5);
  await h.click('account-match-next');
  await h.change('account-match-page-size','10');
  assert.equal(h.requests.at(-1),'/api/account/stats?pageSize=10');
  assert.equal(count(),10);
  assert.equal(h.get('account-match-page-number').textContent,'第 1 / 3 页');
  await h.click('account-match-next');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&pageSize=10');
  await h.change('account-match-role','god');
  await h.change('account-match-scope','all');
  await h.click('account-match-next');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&pageSize=10&score=all&role=god');
  await h.change('account-match-page-size','15');
  assert.equal(h.requests.at(-1),'/api/account/stats?pageSize=15&score=all&role=god');
  assert.equal(count(),15);
  assert.equal(h.get('account-match-page-number').textContent,'第 1 / 2 页');
  await h.click('account-match-next');
  assert.equal(count(),8);
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&pageSize=15&score=all&role=god');
  await h.click('account-stats-refresh');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&pageSize=15&score=all&role=god');
  await h.change('account-match-page-size','5');
  assert.equal(h.requests.at(-1),'/api/account/stats?score=all&role=god');
  assert.equal(count(),5);
  assert.equal(h.get('account-match-page-size').value,'5');
  assert.equal(h.get('account-stats-summary').innerHTML,summary);
  assert.equal(h.requests.some(path=>path.includes('/animals')),false);
});

test('failed page-size requests restore the selected size and old page, then allow retry', async () => {
  let fail = true;
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    const query = new URL(path,'http://localhost').searchParams, page = Number(query.get('page') || 1), pageSize = Number(query.get('pageSize') || 5);
    if (pageSize === 15 && fail) return {ok:false,status:503,json:async()=>({error:'网络暂不可用'})};
    return {ok:true,status:200,json:async()=>({summary:{tournaments:23},matches:[match(page)],pagination:{page,pageSize,total:23,pageCount:Math.ceil(23/pageSize)}})};
  }}); await settle();
  await h.click('account-match-next');
  const original = h.get('account-matches').innerHTML;
  await h.change('account-match-page-size','15');
  assert.equal(h.get('account-matches').innerHTML,original);
  assert.equal(h.get('account-match-page-number').textContent,'第 2 / 5 页');
  assert.equal(h.get('account-match-page-size').value,'5');
  assert.equal(h.get('account-match-page-size').disabled,false);
  fail = false; await h.change('account-match-page-size','15');
  assert.equal(h.get('account-match-page-number').textContent,'第 1 / 2 页');
  assert.equal(h.get('account-match-page-size').value,'15');
  assert.equal(h.get('account-message').hidden,true);
  const before = h.requests.length;
  await h.change('account-match-page-size','20');
  assert.equal(h.requests.length,before,'invalid sizes never request a larger response');
});

test('failed page loads keep the visible history and let the player retry', async () => {
  let fail = true;
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    if (path.includes('page=2') && fail) return {ok:false,status:503,json:async()=>({error:'网络暂不可用'})};
    const page = path.includes('page=2') ? 2 : 1;
    return {ok:true,status:200,json:async()=>({summary:{},matches:[match(page)],pagination:{page,pageSize:5,total:6,pageCount:2}})};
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
  const response = page=>({ok:true,status:200,json:async()=>({summary:{},matches:[match(page)],pagination:{page,pageSize:5,total:6,pageCount:2}})});
  const h = harness({handler:path=>path.includes('/stats') ? path.includes('page=2') ? new Promise(resolve=>{release=resolve;}) : response(1) : null});
  await settle();
  const pending = h.click('account-match-next'); await settle();
  assert.equal(h.get('account-match-prev').disabled,true);
  assert.equal(h.get('account-match-next').disabled,true);
  assert.equal(h.get('account-match-page-size').disabled,true);
  await h.click('account-match-next');
  assert.equal(h.requests.filter(path=>path.includes('page=2')).length,1);
  release(response(2)); await pending;
  assert.equal(h.get('account-match-prev').disabled,false);
  assert.equal(h.get('account-match-next').disabled,true);
  assert.equal(h.get('account-match-page-size').disabled,false);
});

test('unpaginated cached responses still show only five rows without requesting another page', async () => {
  const h = harness({matches:Array.from({length:11},(_,index)=>match(index+1))}); await settle();
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,5);
  const before = h.requests.length;
  await h.click('account-match-next');
  assert.equal((h.get('account-matches').innerHTML.match(/<details class="account-match"/g)||[]).length,5);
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
  assert.equal(publicPage.get('account-match-filters').hidden,true);
  const before = publicPage.requests.length;
  await publicPage.click('account-match-next');
  assert.equal(publicPage.requests.length,before);
  assert.equal(publicPage.get('account-matches').innerHTML,'');
});

test('default history hides unscored participation and role filters preserve zero and negative games', async () => {
  const zero = match(2,{title:'零分比赛',totalScore:0,rounds:1,details:[{...details[0],finalScore:0}]}), negative = match(3,{title:'负分上帝',role:'god',totalScore:-2});
  const h = harness({matches:[match(1,{title:'未结算',rounds:0,details:[],totalScore:0}),zero,negative,match(4,{title:'执裁比赛',role:'judge',rounds:0,details:[],totalScore:0})]});
  await settle();
  assert.equal(h.get('account-match-scope').value,'scored');
  assert.match(h.get('account-matches').innerHTML,/零分比赛/);
  assert.match(h.get('account-matches').innerHTML,/负分上帝/);
  assert.doesNotMatch(h.get('account-matches').innerHTML,/未结算|执裁比赛/);
  const summary = h.get('account-stats-summary').innerHTML;
  await h.change('account-match-role','player');
  assert.equal(h.requests.at(-1),'/api/account/stats?role=player');
  assert.match(h.get('account-matches').innerHTML,/零分比赛/);
  assert.doesNotMatch(h.get('account-matches').innerHTML,/负分上帝/);
  await h.change('account-match-role','god');
  assert.equal(h.requests.at(-1),'/api/account/stats?role=god');
  assert.match(h.get('account-matches').innerHTML,/负分上帝/);
  assert.doesNotMatch(h.get('account-matches').innerHTML,/零分比赛/);
  await h.change('account-match-scope','all');
  assert.equal(h.requests.at(-1),'/api/account/stats?score=all&role=god');
  await h.change('account-match-role','all');
  assert.equal(h.requests.at(-1),'/api/account/stats?score=all');
  assert.match(h.get('account-matches').innerHTML,/未结算/);
  assert.match(h.get('account-matches').innerHTML,/执裁比赛/);
  assert.equal(h.get('account-stats-summary').innerHTML,summary);
});

test('filter changes start at page one and subsequent paging and refreshing preserve the filters', async () => {
  const h = harness({handler:path=>{
    if (!path.includes('/stats')) return null;
    const query = new URL(path,'http://localhost').searchParams, page = Number(query.get('page') || 1), role = query.get('role') || 'player';
    return {ok:true,status:200,json:async()=>({summary:{tournaments:30},matches:Array.from({length:5},(_,index)=>match((page-1)*5+index+1,{role})),pagination:{page,pageSize:5,total:30,pageCount:6}})};
  }}); await settle();
  await h.click('account-match-next');
  assert.equal(h.get('account-match-page-number').textContent,'第 2 / 6 页');
  await h.change('account-match-role','god');
  assert.equal(h.requests.at(-1),'/api/account/stats?role=god');
  assert.equal(h.get('account-match-page-number').textContent,'第 1 / 6 页');
  await h.change('account-match-scope','all');
  await h.click('account-match-next');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&score=all&role=god');
  await h.click('account-stats-refresh');
  assert.equal(h.requests.at(-1),'/api/account/stats?page=2&score=all&role=god');
});

test('failed filter changes restore the previous controls, page and records for retry', async () => {
  let fail = true;
  const h = harness({handler:path=>path.includes('role=god') && fail ? {ok:false,status:503,json:async()=>({error:'筛选暂不可用'})} : null});
  await settle();
  const original = h.get('account-matches').innerHTML;
  await h.change('account-match-role','god');
  assert.equal(h.get('account-match-role').value,'all');
  assert.equal(h.get('account-match-role').disabled,false);
  assert.equal(h.get('account-matches').innerHTML,original);
  fail = false; await h.change('account-match-role','god');
  assert.equal(h.get('account-match-role').value,'god');
  assert.match(h.get('account-matches').innerHTML,/暂无上帝已计分比赛/);
  assert.equal(h.get('account-match-pagination').hidden,true);
});
