import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(id = '') {
    this.id = id; this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.listeners = new Map(); this.attributes = new Map(); this.innerHTML = ''; this.textContent = ''; this.open = false;
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name, {value:''}]));
  }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function harness(currentInvites = [], {accountTier = 'developer', globalInvites = [], handler} = {}) {
  const elements = new Map(), requests = [], copied = [];
  let timerId = 0;
  const tabs = ['stats','achievements','account','invites'].map(name => { const item = new Element(); item.dataset.accountTab = name; return item; });
  const get = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  get('account-invite-status-filter').value = 'all';
  get('account-invite-tier-filter').value = 'all';
  get('account-invite-page-size').value = '25';
  get('account-invite-scope').value = 'mine';
  get('account-invite-issuer-filter').value = 'all';
  const currentAccount = {name:'测试开发者#1234',inviteTier:accountTier,inviteLimit:accountTier === 'developer' ? null : 8,remaining:accountTier === 'developer' ? null : 8,achievements:[],createdAt:'2026-10-12T00:00:00Z'};
  const context = vm.createContext({
    document:{getElementById:get,querySelectorAll:()=>tabs,querySelector:selector=>tabs.find(item=>selector.includes('"' + item.dataset.accountTab + '"'))},
    location:{hash:'#invites',pathname:'/profile',search:'',origin:'https://web.pinkyudeer.asia',replace(){}},
    sessionStorage:{getItem(){return null;}},URLSearchParams,Intl,Date,matchMedia:()=>({matches:true}),
    navigator:{clipboard:{async writeText(value){copied.push(value);}}},confirm:()=>true,
    async fetch(path, options = {}) {
      requests.push({path,options});
      const response = handler && await handler(path, options);
      if (response) return response;
      if (path.endsWith('/revoke')) {
        const id = decodeURIComponent(path.split('/').at(-2));
        currentInvites = currentInvites.map(item=>item.id === id ? {...item,status:'revoked',canRevoke:false} : item);
        globalInvites = globalInvites.map(item=>item.id === id ? {...item,status:'revoked',canRevoke:false} : item);
      }
      if (path === '/api/account/invites?scope=all') return {ok:true,status:200,json:async()=>({invites:globalInvites})};
      if (path === '/api/account/invites?scope=mine') return {ok:true,status:200,json:async()=>({invites:currentInvites})};
      return {ok:true,status:200,json:async()=>({account:currentAccount,invites:currentInvites})};
    },
    window:{addEventListener(){}},
    // account.js renders its protection timer through setTimeout/clearTimeout.
    setTimeout:() => ++timerId,
    clearTimeout() {},
  });
  vm.runInContext(client,context,{filename:'account.js'});
  return {
    get,requests,copied,
    rows(){return [...get('account-invite-list').innerHTML.matchAll(/<tr\b[^>]*data-invite-row="([^"]+)"/g)].map(match=>match[1]);},
    async change(id,value,event='change') { get(id).value=value; const listener=get(id).listeners.get(event); assert.ok(listener, `${id} listens to ${event}`); await listener({target:get(id),currentTarget:get(id)}); await settle(); },
    async click(id,dataset={}) {
      const target={disabled:false,dataset,closest(selector){return Object.keys(dataset).some(key=>selector.includes('[data-' + key.replace(/[A-Z]/g,char=>'-' + char.toLowerCase()))) ? this : null;}};
      const listener=get(id).listeners.get('click'); assert.ok(listener,`${id} listens to click`);
      await listener({target,currentTarget:get(id)}); await settle();
    },
  };
}

const invite = (id, extra={}) => ({id,code:'CODE-' + id,tier:'ordinary',status:'active',canRevoke:true,createdAt:'2026-10-01T00:00:00Z',expiresAt:'2026-11-01T00:00:00Z',...extra});

test('invitation history renders a compact table and defaults to latest creation first',async()=>{
  const h=harness([
    invite('older',{createdAt:'2026-09-01T00:00:00Z'}),
    invite('newer',{createdAt:'2026-10-10T00:00:00Z'}),
    invite('middle',{createdAt:'2026-10-02T00:00:00Z'}),
  ]); await settle();
  assert.match(h.get('account-invite-list').innerHTML,/<table\b/);
  assert.match(h.get('account-invite-list').innerHTML,/<tbody>/);
  assert.deepEqual(h.rows(),['newer','middle','older']);
  assert.equal(h.get('account-invite-toolbar').hidden,false);
});

test('search matches code or recipient case-insensitively and does not request the server again',async()=>{
  const h=harness([
    invite('code',{code:'AbC-MATCH'}),
    invite('recipient',{status:'redeemed',redeemedBy:{name:'小鹿#5210'}}),
    invite('other',{status:'used',redeemedBy:'其他人#1234'}),
  ]); await settle(); const before=h.requests.length;
  await h.change('account-invite-search','  abc-match  ','input'); assert.deepEqual(h.rows(),['code']);
  await h.change('account-invite-search','小鹿#5210','input'); assert.deepEqual(h.rows(),['recipient']);
  await h.change('account-invite-search','其他人','input'); assert.deepEqual(h.rows(),['other']);
  await h.change('account-invite-search','不存在','input'); assert.deepEqual(h.rows(),[]);
  assert.equal(h.requests.length,before);
});

test('unicode search normalizes composed names and empty results remain on page one',async()=>{
  const h=harness([invite('unicode',{status:'used',redeemedBy:{name:'Caf\u00e9#1234'}})]); await settle();
  await h.change('account-invite-search','  CAFE\u0301#1234  ','input');
  assert.deepEqual(h.rows(),['unicode']);
  await h.change('account-invite-search','找不到','input');
  assert.deepEqual(h.rows(),[]);
  assert.match(h.get('account-invite-list').innerHTML,/第 1 \/ 1 页/);
  assert.match(h.get('account-invite-list').innerHTML,/0 条记录/);
  assert.doesNotMatch(h.get('account-invite-list').innerHTML,/第 0|\/ 0 页/);
});

test('status and tier filters compose with search and normalize redeemed status',async()=>{
  const h=harness([
    invite('wanted',{tier:'sponsor',status:'redeemed',redeemedBy:{name:'目标#1234'}}),
    invite('active',{tier:'sponsor',status:'active',redeemedBy:{name:'目标#1234'}}),
    invite('wrong-tier',{tier:'beta',status:'used',redeemedBy:{name:'目标#1234'}}),
    invite('wrong-name',{tier:'sponsor',status:'used',redeemedBy:{name:'别名#1234'}}),
  ]); await settle();
  await h.change('account-invite-status-filter','used');
  await h.change('account-invite-tier-filter','sponsor');
  await h.change('account-invite-search','目标','input');
  assert.deepEqual(h.rows(),['wanted']);
  await h.click('account-invite-reset');
  assert.equal(h.rows().length,4);
  assert.equal(h.get('account-invite-search').value,'');
  assert.equal(h.get('account-invite-status-filter').value,'all');
  assert.equal(h.get('account-invite-tier-filter').value,'all');
});

test('column sorting toggles both directions and starts textual columns ascending',async()=>{
  const h=harness([
    invite('b',{code:'B-CODE',createdAt:'2026-10-02T00:00:00Z'}),
    invite('a',{code:'A-CODE',createdAt:'2026-10-03T00:00:00Z'}),
    invite('c',{code:'C-CODE',createdAt:'2026-10-01T00:00:00Z'}),
  ]); await settle();
  await h.click('account-invite-list',{inviteSort:'code'}); assert.deepEqual(h.rows(),['a','b','c']);
  await h.click('account-invite-list',{inviteSort:'code'}); assert.deepEqual(h.rows(),['c','b','a']);
  await h.click('account-invite-list',{inviteSort:'createdAt'}); assert.deepEqual(h.rows(),['a','b','c']);
  await h.click('account-invite-list',{inviteSort:'createdAt'}); assert.deepEqual(h.rows(),['c','b','a']);
});

test('missing expiry or recipient stays last in either sorting direction',async()=>{
  const h=harness([
    invite('early',{expiresAt:'2026-10-20T00:00:00Z',redeemedBy:'A#1234'}),
    invite('late',{expiresAt:'2026-11-20T00:00:00Z',redeemedBy:'Z#1234'}),
    invite('permanent',{expiresAt:null}),
  ]); await settle();
  await h.click('account-invite-list',{inviteSort:'expiresAt'}); assert.deepEqual(h.rows(),['late','early','permanent']);
  await h.click('account-invite-list',{inviteSort:'expiresAt'}); assert.deepEqual(h.rows(),['early','late','permanent']);
  await h.click('account-invite-list',{inviteSort:'redeemedBy'}); assert.deepEqual(h.rows(),['early','late','permanent']);
  await h.click('account-invite-list',{inviteSort:'redeemedBy'}); assert.deepEqual(h.rows(),['late','early','permanent']);
});

test('pagination limits rows and filter, sort or page size changes return to first page',async()=>{
  const records=Array.from({length:60},(_,index)=>invite(String(index).padStart(2,'0'),{code:'CODE-' + String(index).padStart(2,'0'),tier:index<30?'beta':'ordinary',createdAt:new Date(Date.UTC(2026,9,1,0,index)).toISOString()}));
  const h=harness(records); await settle();
  assert.equal(h.rows().length,25); assert.equal(h.rows()[0],'59');
  await h.click('account-invite-list',{invitePage:'2'}); assert.equal(h.rows()[0],'34');
  await h.change('account-invite-search','CODE','input'); assert.equal(h.rows()[0],'59');
  await h.click('account-invite-list',{invitePage:'2'});
  await h.change('account-invite-tier-filter','beta'); assert.equal(h.rows()[0],'29');
  await h.click('account-invite-list',{invitePage:'2'});
  await h.click('account-invite-list',{inviteSort:'code'}); assert.equal(h.rows()[0],'00');
  await h.click('account-invite-list',{invitePage:'2'});
  await h.change('account-invite-page-size','50'); assert.equal(h.rows().length,30); assert.equal(h.rows()[0],'00');
});

test('table escapes untrusted text and retains active copy and permitted revoke actions',async()=>{
  const h=harness([
    invite('active',{code:'<script>bad</script>',label:'<img src=x onerror=bad>'}),
    invite('used',{status:'used',redeemedBy:{name:'<img src=x onerror=bad>#1234'}}),
    invite('revoked',{status:'revoked'}),
    invite('forbidden',{status:'used',canRevoke:false}),
  ]); await settle();
  const markup=h.get('account-invite-list').innerHTML;
  assert.doesNotMatch(markup,/<(?:script|img)\b/);
  assert.match(markup,/&lt;scrip…ipt&gt;/);
  assert.match(markup,/data-invite-copy="active"/); assert.match(markup,/data-invite-link="active"/);
  assert.match(markup,/data-invite-revoke="used"/);
  assert.doesNotMatch(markup,/data-invite-copy="(?:used|revoked|forbidden)"/);
  assert.doesNotMatch(markup,/data-invite-revoke="(?:revoked|forbidden)"/);
  await h.click('account-invite-list',{inviteCopy:'active'});
  assert.match(h.copied[0],/<script>bad<\/script>/);
  await h.click('account-invite-list',{inviteRevoke:'used'});
  assert.ok(h.requests.some(item=>item.path==='/api/account/invites/used/revoke'));
});

test('short codes remain whole and long codes copy the full raw code in every status',async()=>{
  const records=['active','used','expired','revoked'].map(status=>invite(status,{status,code:'ABCDEF-MIDDLE-1234'}));
  records.push(invite('short',{code:'SHORT12'}));
  const h=harness(records); await settle();
  const markup=h.get('account-invite-list').innerHTML;
  assert.match(markup,/>ABCDEF…1234<\/code>/);
  assert.match(markup,/>SHORT12<\/code>/);
  assert.doesNotMatch(markup,/ABCDEF-MIDDLE-1234/);
  for (const status of ['active','used','expired','revoked']) {
    assert.match(markup,new RegExp('data-invite-code-copy="' + status + '"'));
    await h.click('account-invite-list',{inviteCodeCopy:status});
    assert.equal(h.copied.at(-1),'ABCDEF-MIDDLE-1234');
  }
});

test('developer switches between own and global records, with issuer search filter and sort',async()=>{
  const h=harness([invite('mine')],{globalInvites:[
    invite('alice',{issuerId:'a',issuerName:'Alice#1234'}),
    invite('zoe',{issuerId:'z',issuerName:'Zoe#1234'}),
    invite('alice-again',{issuerId:'a',issuerName:'Alice#1234'}),
  ]}); await settle();
  assert.equal(h.get('account-invite-scope-field').hidden,false);
  assert.equal(h.requests.some(item=>item.path.includes('scope=')),false);
  assert.deepEqual(h.rows(),['mine']);
  await h.change('account-invite-scope','all');
  assert.equal(h.get('account-invite-issuer-field').hidden,false);
  assert.match(h.get('account-invite-list').innerHTML,/data-invite-sort="issuerName"/);
  assert.match(h.get('account-invite-issuer-filter').innerHTML,/value="a">Alice#1234/);
  assert.equal((h.get('account-invite-issuer-filter').innerHTML.match(/value="a"/g) || []).length,1);
  await h.change('account-invite-search','alice#','input');
  assert.deepEqual(h.rows(),['alice','alice-again']);
  await h.change('account-invite-search','','input');
  await h.change('account-invite-issuer-filter','z'); assert.deepEqual(h.rows(),['zoe']);
  await h.change('account-invite-issuer-filter','all');
  await h.click('account-invite-list',{inviteSort:'issuerName'}); assert.deepEqual(h.rows(),['alice','alice-again','zoe']);
  await h.click('account-invite-list',{inviteSort:'issuerName'}); assert.deepEqual(h.rows(),['zoe','alice','alice-again']);
  await h.change('account-invite-scope','mine');
  assert.deepEqual(h.rows(),['mine']);
  assert.equal(h.get('account-invite-issuer-field').hidden,true);
  assert.doesNotMatch(h.get('account-invite-list').innerHTML,/data-invite-sort="issuerName"/);
  assert.ok(h.requests.some(item=>item.path==='/api/account/invites?scope=mine'));
});

test('nondeveloper cannot load global records even when scope change is dispatched',async()=>{
  const h=harness([invite('own')],{accountTier:'management',globalInvites:[invite('global')]}); await settle();
  assert.equal(h.get('account-invite-scope-field').hidden,true);
  await h.change('account-invite-scope','all');
  assert.equal(h.requests.some(item=>item.path==='/api/account/invites?scope=all'),false);
  assert.deepEqual(h.rows(),['own']);
});

test('a failed scope request preserves records and restores the previously selected scope',async()=>{
  let failAll=true;
  const h=harness([invite('own')],{globalInvites:[invite('global')],handler:path=>{
    if (path === '/api/account/invites?scope=all' && failAll) return {ok:false,status:503,json:async()=>({error:'暂时无法加载全站'})};
    if (path === '/api/account/invites?scope=mine') return {ok:false,status:503,json:async()=>({error:'暂时无法加载本人'})};
  }}); await settle();
  await h.change('account-invite-scope','all');
  assert.deepEqual(h.rows(),['own']); assert.equal(h.get('account-invite-scope').value,'mine');
  assert.equal(h.get('account-invite-scope').disabled,false);
  assert.equal(h.get('account-message').textContent,'暂时无法加载全站');
  failAll=false;
  await h.change('account-invite-scope','all'); assert.deepEqual(h.rows(),['global']);
  await h.change('account-invite-scope','mine');
  assert.deepEqual(h.rows(),['global']); assert.equal(h.get('account-invite-scope').value,'all');
  assert.equal(h.get('account-invite-issuer-field').hidden,false);
});

test('pending scope requests disable selection and coalesce repeated change events',async()=>{
  let release;
  const h=harness([invite('own')],{handler:path=>path === '/api/account/invites?scope=all' ? new Promise(resolve=>{release=resolve;}) : null}); await settle();
  const pending=h.change('account-invite-scope','all'); await settle();
  assert.equal(h.get('account-invite-scope').disabled,true);
  assert.equal(h.get('account-invite-list').attributes.get('aria-busy'),'true');
  await h.change('account-invite-scope','all');
  assert.equal(h.requests.filter(item=>item.path==='/api/account/invites?scope=all').length,1);
  release({ok:true,status:200,json:async()=>({invites:[invite('global')]})}); await pending;
  assert.deepEqual(h.rows(),['global']);
  assert.equal(h.get('account-invite-scope').disabled,false);
  assert.equal(h.get('account-invite-list').attributes.get('aria-busy'),'false');
});

test('revoking while viewing global records refreshes the full list without switching to mine',async()=>{
  const h=harness([invite('own')],{globalInvites:[invite('other',{issuerId:'other',issuerName:'另一位管理#1234'})]}); await settle();
  await h.change('account-invite-scope','all');
  await h.click('account-invite-list',{inviteRevoke:'other'});
  assert.equal(h.requests.filter(item=>item.path==='/api/account/invites?scope=all').length,2);
  assert.equal(h.get('account-invite-scope').value,'all');
  assert.deepEqual(h.rows(),['other']);
  assert.match(h.get('account-invite-list').innerHTML,/data-status="revoked"/);
  assert.doesNotMatch(h.get('account-invite-list').innerHTML,/data-invite-revoke="other"/);
});
