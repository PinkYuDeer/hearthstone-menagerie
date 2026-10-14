import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const monkeyAchievements = [
  { id:'great_sage_monkey', title:'齐天大圣', description:'在同一局的猴子竞猜中，全部猜中选手最终名次。' },
  { id:'stone_monkey', title:'山中石猴', description:'在同一局的猴子竞猜中，所有名次均未猜中。' },
];
const earnedAt = '2026-10-13T08:30:00Z';
const baseAccount = { name:'猴子选手#1234', inviteTier:'ordinary', remaining:0, inviteLimit:0, achievements:[], createdAt:'2026-10-12T00:00:00Z' };
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.innerHTML = ''; this.textContent = ''; this.attributes = new Map();
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name,{value:''}]));
  }
  addEventListener() {}
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
}

async function profile({ achievements = [], publicProfile = false, privacy = {} } = {}) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
  };
  const tabs = ['stats','achievements','account','invites'].map(tab => {
    const element = new Element(); element.dataset.accountTab = tab; return element;
  });
  const account = { ...baseAccount, achievements, privacy };
  const location = {
    pathname:publicProfile ? '/p/' + encodeURIComponent(account.name) : '/profile',
    search:'', hash:'#achievements', origin:'https://web.pinkyudeer.asia', replace() {},
  };
  const requests = [];
  vm.runInNewContext(client, {
    document:{getElementById:get,querySelectorAll:()=>tabs,querySelector:selector=>tabs.find(tab=>selector.includes('"' + tab.dataset.accountTab + '"'))},
    location, URL, URLSearchParams, Date, Intl, matchMedia:()=>({matches:true}),
    sessionStorage:{getItem:()=>null}, history:{replaceState() {}}, window:{addEventListener() {}},
    ZooAccountReady:Promise.resolve(publicProfile ? {...baseAccount,name:'另一位选手#5678'} : account),
    async fetch(path) {
      requests.push(path);
      const data = new URL(path,location.origin).pathname.endsWith('/stats') ? {summary:{},matches:[]} : {account,invites:[]};
      return {ok:true,status:200,json:async()=>data};
    },
  }, {filename:'account.js'});
  await settle();
  assert.equal(get('account-main').attributes.get('aria-busy'),'false', 'the profile rendered successfully');
  return {get,requests};
}

function cards(html) {
  return [...html.matchAll(/<article class="account-gameplay-card[^]*?<\/article>/g)].map(match=>match[0]);
}

function medals(html) {
  return html.split(/(?=<span class="account-achievement(?: |"))/).filter(part=>/^<span class="account-achievement(?: |")/.test(part));
}

test('personal profiles show both monkey milestones and their unlocking conditions', async () => {
  const {get} = await profile();
  const html = get('account-gameplay-achievements').innerHTML;
  assert.equal(get('account-gameplay-heading').hidden,false);
  for (const achievement of monkeyAchievements) {
    const card = cards(html).find(card=>card.includes('<h3>' + achievement.title + '</h3>'));
    assert.ok(card, achievement.title + ' is visible before unlocking');
    assert.match(card,/🐵/);
    assert.match(card,/待解锁/);
    assert.ok(card.includes(achievement.description));
    assert.match(card,/结算确认后自动解锁/);
    assert.doesNotMatch(card,/is-earned/);
  }
  assert.doesNotMatch(get('account-achievements').innerHTML,/齐天大圣|山中石猴/);
});

for (const achievement of monkeyAchievements) {
  test('earned ' + achievement.title + ' is a gameplay medal with its condition and earned date', async () => {
    const {get} = await profile({achievements:[{...achievement,earnedAt}]});
    const card = cards(get('account-gameplay-achievements').innerHTML).find(card=>card.includes('<h3>' + achievement.title + '</h3>'));
    assert.match(card,/account-gameplay-card is-earned/);
    assert.match(card,/已达成/);
    assert.match(card,/2026/);
    assert.doesNotMatch(card,/待解锁|结算确认后自动解锁/);
    const medal = medals(get('account-achievements').innerHTML).find(medal=>medal.includes(achievement.title));
    assert.match(medal,/data-achievement-category="gameplay"/);
    assert.match(medal,/account-achievement-gameplay/);
    assert.ok(medal.includes(achievement.description), 'the medal tooltip explains the achievement');
    assert.doesNotMatch(get('account-identity-achievements').innerHTML,/齐天大圣|山中石猴/);
  });
}

test('both monkey achievements remain distinct and rank after identities and certificates', async () => {
  const {get} = await profile({achievements:[
    ...monkeyAchievements.map(achievement=>({...achievement,earnedAt})),
    {id:'player_tutorial',title:'选手教程毕业认证',earnedAt},
    {id:'sponsor',title:'赞助伙伴',earnedAt},
  ]});
  const header = medals(get('account-achievements').innerHTML).sort((a,b)=>Number(a.match(/data-medal-index="(\d+)"/)[1])-Number(b.match(/data-medal-index="(\d+)"/)[1]));
  assert.equal(header.length,4);
  for (const [index,title] of ['赞助伙伴','选手证','齐天大圣','山中石猴'].entries()) assert.ok(header[index].includes(title));
  for (const achievement of monkeyAchievements) {
    const card = cards(get('account-gameplay-achievements').innerHTML).find(card=>card.includes(achievement.title));
    assert.match(card,/is-earned/);
  }
});

for (const achievement of monkeyAchievements) {
  test('public profiles display earned ' + achievement.title + ' without other locked gameplay achievements', async () => {
    const {get} = await profile({publicProfile:true,achievements:[{...achievement,earnedAt}]});
    const html = get('account-gameplay-achievements').innerHTML;
    assert.equal(cards(html).length,1);
    assert.ok(html.includes(achievement.title));
    assert.ok(html.includes(achievement.description));
    assert.match(html,/is-earned/);
    assert.doesNotMatch(html,/待解锁|五德鸡|苦命鸳鸯|比翼双飞/);
    assert.equal(get('account-gameplay-achievements').hidden,false);
  });
}

test('public profiles without monkey achievements do not reveal their locked cards', async () => {
  const {get} = await profile({publicProfile:true});
  assert.equal(get('account-gameplay-achievements').hidden,true);
  assert.equal(get('account-gameplay-heading').hidden,true);
  assert.doesNotMatch(get('account-gameplay-achievements').innerHTML,/齐天大圣|山中石猴/);
});

test('achievement privacy hides public monkey awards while keeping certification visible', async () => {
  const {get} = await profile({publicProfile:true,privacy:{hideAchievements:true},achievements:[
    ...monkeyAchievements.map(achievement=>({...achievement,earnedAt})),
    {id:'player_tutorial',title:'选手教程毕业认证',earnedAt},
  ]});
  assert.equal(get('account-gameplay-achievements').hidden,true);
  assert.equal(get('account-gameplay-achievements').innerHTML,'');
  assert.doesNotMatch(get('account-achievements').innerHTML,/齐天大圣|山中石猴/);
  assert.match(get('account-achievements').innerHTML,/选手证/);
});

test('owners can still see their monkey achievements when public achievement visibility is disabled', async () => {
  const {get} = await profile({privacy:{hideAchievements:true},achievements:monkeyAchievements.map(achievement=>({...achievement,earnedAt}))});
  assert.equal(get('account-gameplay-achievements').hidden,false);
  for (const achievement of monkeyAchievements) {
    assert.ok(get('account-achievements').innerHTML.includes(achievement.title));
    const card = cards(get('account-gameplay-achievements').innerHTML).find(card=>card.includes(achievement.title));
    assert.match(card,/is-earned/);
  }
});
