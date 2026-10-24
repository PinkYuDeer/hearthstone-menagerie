import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = name => readFileSync(new URL(`../../dist/js/${name}.js`, import.meta.url),'utf8');
function render(record) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {innerHTML:'',setAttribute(){},addEventListener(){}});
    return elements.get(id);
  };
  const window = {ZOO_VERSION:'1013',ZOO_ROLES:[{id:26,name:'河豚',title:'爆裂终局',skill:'毒液飞溅',effect:'跟你们爆了！',rules:'被击杀引爆',when:'自动生效'}],ZOO_ANIMAL_HISTORY:{26:record}};
  const context = {window,document:{getElementById:element,querySelectorAll:()=>[],addEventListener(){}},location:{origin:'http://localhost',search:'?id=26'},URL,URLSearchParams,AbortController,Intl,fetch:async()=>({ok:false})};
  runInNewContext(source('animal-credit-feedback'),context);
  runInNewContext(source('rules-version-label'),context);
  runInNewContext(source('animal-stats-motion'),context);
  runInNewContext(source('animal-detail'),context);
  return {html:element('animal-content').innerHTML,credits:window.ZooAnimalCredits};
}
const credit = {name:'设计师#1234',status:'confirmed',description:'用户确认的 1013 版原创作者。'};

test('credits without a discussion retain names but show no provenance text or source placeholders', () => {
  const {html,credits} = render({author:credit,history:[{version:'1013',summary:'规则修订',sources:[{label:'Git记录',url:'https://github.com/PinkYuDeer/hearthstone-menagerie/commit/abc'},{label:'用户确认',url:'/manual.html'}]}]});
  assert.match(html,/设计师#1234/);
  assert.doesNotMatch(html,/用户确认|Git记录|议事厅记录|原创作者来源|github\.com|原始意见来源待确认|现有记录未提供独立提案链接/);
  assert.doesNotMatch(credits.render(credit,26,'author'),/用户确认/);
  assert.doesNotMatch(html,/现有历史未能确认原创作者/);
});

test('recorded discussions appear as deduplicated topic links, independently of confirmed designer provenance', () => {
  const url='/discussions?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27';
  const {html} = render({author:{...credit,sourceUrl:url},history:[{version:'1013',summary:'新增河豚',sources:[{label:'河豚原始议题',url},{label:'重复议题',url:'https://web.pinkyudeer.asia'+url},{label:'其他域名',url:'https://example.com'+url}]}]});
  const hero=html.slice(0,html.indexOf('</section>'));
  assert.equal((hero.match(/href="http:\/\/localhost\/discussions\?topic=/g)||[]).length,1);
  assert.match(hero,/议事厅记录/);
  assert.doesNotMatch(html,/用户确认|example\.com|重复议题/);
  assert.match(html,/href="http:\/\/localhost\/discussions\?topic=4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27"/);
});

test('invalid or unrecorded discussion URLs never create a source section', () => {
  for (const sourceUrl of [null,'javascript:alert(1)','/discussions','/discussions?topic=','https://example.com/discussions?topic=other']) {
    const {html}=render({author:{...credit,sourceUrl},history:[]});
    assert.doesNotMatch(html,/议事厅记录|原创作者来源|href="javascript:|example\.com/);
  }
});
