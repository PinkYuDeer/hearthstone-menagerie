import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../dist/js/match-records.js', import.meta.url), 'utf8');
const context = vm.createContext({ Intl });
vm.runInContext(source, context, { filename:'match-records.js' });
const { matchMarkup, skillMarkup } = context.ZooMatchRecords;
const details = [
  { round:1, animal:'狮子', rank:1, baseScore:9, skillScore:2, adjustment:-1, finalScore:10, skillDetails:[] },
  { round:2, animal:'兔子', rank:8, baseScore:2, skillScore:-4, adjustment:1, finalScore:-1, skillDetails:[] },
];
const match = (overrides = {}) => ({ roomId:'match-1', title:'赛事记录', joinCode:'ABC234', role:'player', status:'finished',
  rounds:2, place:3, totalScore:9, details, animals:[{ name:'狮子' }, { name:'兔子' }], ...overrides });

test('shared collapsed records preserve totals, skill adjustments, averages and confirmed score extremes', () => {
  const html = matchMarkup(match({ totalScore:8, details:[{ ...details[0], adjustment:-2, finalScore:9 }, details[1]] }));
  const summary = html.slice(0, html.indexOf('</summary>'));
  for (const [label, value] of [['名次积分','11'], ['技能奖惩','-3'], ['场均积分','4'], ['单局最高','9'], ['单局最低','-1']]) {
    assert.ok(summary.includes(`<dt>${label}</dt><dd${label === '技能奖惩' ? ' class="is-negative"' : ''}>${value}</dd>`), label);
  }
  assert.match(summary, /总排名第 3 名/);
  assert.match(summary, /<strong>8<\/strong><span>累计积分/);
  assert.doesNotMatch(summary, /<dt>技能积分<\/dt>|<dt>裁判修正<\/dt>/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  assert.match(html, /href="\/arena\?r=ABC234"/);
  assert.match(html, /第 1 局/);
  assert.match(html, /裁判修正<\/dt><dd>-2/);
});

test('God records keep their score attribution while auxiliary judges show no personal points', () => {
  const god = matchMarkup(match({ role:'god' }));
  assert.match(god, /class="account-match account-match-god"/);
  assert.match(god, /上帝 · 共生/);
  assert.match(god, /<dt>共生名次<\/dt><dd>11<\/dd>/);
  assert.match(god, /<dt>技能奖惩<\/dt><dd class="is-negative">-2<\/dd>/);
  assert.match(god, /<dt>单局最低<\/dt><dd>-1<\/dd>/);
  assert.match(god, /<strong>9<\/strong><span>共生积分/);
  assert.match(god, /共生者第 1 名/);
  assert.match(god, /借用动物：狮子、兔子/);
  const judge = matchMarkup(match({ role:'judge', rounds:0, details:[], totalScore:0, place:null }));
  assert.match(judge, /<strong>—<\/strong><span>赛事执裁/);
  assert.doesNotMatch(judge, /account-match-metrics|总排名/);
  assert.match(judge, /暂时没有已结算的单局记录/);
});

test('shared personal and animal records preserve ties, zero scores and negative scores', () => {
  assert.match(matchMarkup(match({ place:2, tied:true })), /总排名并列第 2 名/);
  assert.match(matchMarkup(match({ place:4, tied:true, role:'god' })), /总排名并列第 4 名/);
  assert.doesNotMatch(matchMarkup(match({ place:3, tied:false })), /总排名并列/);
  const zero = matchMarkup(match({ totalScore:0, rounds:1, details:[{ ...details[0], finalScore:0 }] }));
  assert.match(zero, /<strong>0<\/strong><span>累计积分/);
  assert.match(zero, /<dt>场均积分<\/dt><dd>0<\/dd>/);
  const animal = matchMarkup(match({ totalScore:-1, details:[details[1]] }), true);
  assert.match(animal, /<strong>-1<\/strong><span>该动物积分/);
  assert.doesNotMatch(animal, /总排名/);
});

test('record links prefer join codes, fall back to room ids and omit unavailable or disbanded destinations', () => {
  assert.match(matchMarkup(match({ joinCode:'A&B ?' })), /href="\/arena\?r=A%26B%20%3F"/);
  assert.match(matchMarkup(match({ joinCode:null, roomId:'room&id' })), /href="\/arena\?r=room%26id"/);
  assert.doesNotMatch(matchMarkup(match({ joinCode:null, roomId:null })), /查看对局|view=history/);
  const disbanded = matchMarkup(match({ status:'disbanded' }));
  assert.doesNotMatch(disbanded, /查看对局/);
  assert.match(disbanded, /已解散/);
});

test('skill details preserve signed points and escape names, descriptions and record titles', () => {
  const skill = skillMarkup({ skillDetails:[
    '<img src=x onerror=alert(1)>',
    { label:'自带 <技能>', description:'奖励 & 修正', score:2 },
    { name:'扣分', points:-3 },
    { skillName:'零分', delta:0 },
  ] });
  assert.match(skill, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(skill, /自带 &lt;技能&gt; · 奖励 &amp; 修正/);
  for (const value of ['+2','-3','0']) assert.ok(skill.includes(`<strong>${value}</strong>`));
  assert.doesNotMatch(skill, /<img/);
  assert.match(matchMarkup(match({ title:'<script>bad</script>' })), /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(skillMarkup({ skillDetails:[] }), /本局没有技能加减分/);
});
