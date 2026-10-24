import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');
const [tournament, versions, guide, achievements, renderer, entry] = await Promise.all([
  readTournamentSource(), read('dist/js/tutorial-versions.js'), read('dist/js/demo-guide.js'),
  read('dist/js/achievements.js'), read('dist/js/achievement-renderer.js'), read('dist/js/tutorial-entry.js'),
]);
const section = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const tick = () => new Promise(resolve => setImmediate(resolve));

function arena(account) {
  const context = vm.createContext({ ZooAccount:{account}, fetch:async () => { throw new Error('Unexpected fetch'); },
    location:new URL('http://localhost/arena'), battleTagRules:{pattern:'',error:''},
    rememberedIdentity:() => null, identityNeedsBattleTag:() => false,
    escapeHTML:value => String(value ?? '').replace(/</g, '&lt;'), updateRefreshCoinWallet:() => {}, render:() => {},
  });
  vm.runInContext(versions, context);
  vm.runInContext('let room = null, session = null, identityNotice = "";\n' +
    section(tournament, 'const currentAccount =', 'function canRegisterAchievements') + '\n' +
    section(tournament, 'const demoModes=', 'function closeDemoPlayerSkill') + '\n' +
    section(tournament, 'function identityMarkup()', 'function roomListMarkup()'), context);
  return { context, run:code => vm.runInContext(code, context) };
}

const expiredAccount = () => ({name:'复训裁判#1234', canJudge:false, hasJudgeCertification:true,
  tutorialVersions:{player:2,judge:4}, tutorialCompletions:{judge:{version:1,completedAt:'2026-10-10T00:00:00Z'}},
  judgeCertificate:{certified:true,expired:true,currentVersion:4,completedVersion:1,versionGap:3},
  judgeCertification:{completedPlayerRounds:0}, achievements:[{id:'judge_tutorial',earnedAt:'2026-10-10T00:00:00Z'}]});

function certificate(account, id, options = {}) {
  const context = vm.createContext({Intl,Date});
  for (const source of [versions, achievements, renderer]) vm.runInContext(source, context);
  const markup = context.ZooAchievementRenderer.render(account, options).tutorial.html;
  return [...markup.matchAll(/<article\b[^]*?<\/article>/g)].map(match => match[0])
    .find(card => card.includes(`data-achievement-id="${id}"`));
}

test('unawarded certificates are compact tutorial entries with referee progress in a disabled action', () => {
  for (const mode of ['profile','catalog']) {
    for (const rounds of [0,2,3]) {
      const account = {name:'新园长#1234',tutorialVersions:{player:2,judge:4},judgeCertification:{completedPlayerRounds:rounds}};
      const player = certificate(account,'player_tutorial',{mode});
      const judge = certificate(account,'judge_tutorial',{mode});
      for (const card of [player,judge]) {
        assert.match(card,/account-tutorial-entry/);
        assert.doesNotMatch(card,/account-certificate-sheet|account-certificate-recipient|account-cert-stamp|兹授予|待授予/);
      }
      assert.match(player,/href="\/arena\?demo=player"[^>]*>开始教程 V2/);
      if (rounds < 3) {
        assert.match(judge,new RegExp(`<button[^>]+disabled[^>]*>选手比赛 ${rounds} / 3 局</button>`));
        assert.doesNotMatch(judge,/href="\/arena\?demo=judge"/);
      } else assert.match(judge,/href="\/arena\?demo=judge"[^>]*>开始教程 V4/);
      for (const id of ['player_tutorial','judge_tutorial']) {
        const publicCard = certificate(account,id,{mode,publicProfile:true});
        assert.match(publicCard,/尚未获得此项认证。/);
        assert.doesNotMatch(publicCard,/<button|href=|account-certificate-sheet/);
      }
    }
  }
});

test('earned certificates weave completed versions into prose and offer review or further study', () => {
  for (const mode of ['profile','catalog']) for (const role of ['player','judge']) {
    const id = role + '_tutorial';
    for (const currentVersion of [1,2]) {
      const account = {name:'毕业园长#1234',tutorialVersions:{[role]:currentVersion},
        tutorialCompletions:{[role]:{version:1,completedAt:'2026-10-10T00:00:00Z'}},
        achievements:[{id,earnedAt:'2026-10-10T00:00:00Z'}]};
      const card = certificate(account,id,{mode});
      assert.match(card,new RegExp(`你已掌握${role === 'judge' ? '裁判' : '选手'}的版本 V1 比赛流程。`));
      assert.match(card,new RegExp(`>${currentVersion === 1 ? '回顾教程' : '进修教程'} V${currentVersion}<svg`));
      assert.match(card,/account-certificate-sheet/);
      assert.doesNotMatch(card,/account-tutorial-entry|累计更新|当前教程|已完成 V1 · 当前|参赛认证 · V/);
      const publicCard = certificate(account,id,{mode,publicProfile:true});
      assert.match(publicCard,/已掌握/);
      assert.doesNotMatch(publicCard,/href=|回顾教程|进修教程/);
    }
  }
  const legacy = certificate({achievements:[{id:'judge_tutorial'}],tutorialVersions:{judge:2}},'judge_tutorial');
  assert.match(legacy,/版本 V1 比赛流程。/);
  assert.match(legacy,/进修教程 V2/);
});

test('arena entries and administrator chooser show independently current tutorial versions', () => {
  const h = arena({...expiredAccount(),canUseDemoRooms:true});
  assert.match(h.run('demoEntryMarkup()'), /选手教程 V2.*裁判教程 V4/s);
  const chooser = h.run('demoModeChooserMarkup()');
  assert.match(chooser, /data-mode="player"[^]*选手教程 V2/);
  assert.match(chooser, /data-mode="judge"[^]*裁判教程 V4/);
  assert.match(chooser, /data-mode="auto"/);
  assert.match(chooser, /data-mode="test"/);
  assert.doesNotMatch(chooser, /自动演示 V\d|测试视角 V\d/);
  assert.doesNotMatch(chooser, /累计更新|重新认证/);
});

test('expired certificate holders can renew below three rounds while new players remain gated', () => {
  const h = arena(expiredAccount());
  assert.equal(h.run('judgeIdentityAllowed()'), false);
  assert.equal(h.run('judgeTutorialAllowed()'), true);
  assert.equal(h.run('demoModeAllowed("judge")'), true);
  assert.match(h.run('demoEntryMarkup()'), /重新认证 · 裁判教程 V4/);
  assert.match(h.run('judgeTutorialNotice()'), /裁判证已过期.*至少 3 个版本.*V4/);
  assert.match(h.run('identityMarkup()'), /裁判证已过期 · 完成 V4 教程重新认证/);
  for (const fields of [{hasJudgeCertification:true}, {judgeCertificate:{certified:true}}, {achievements:[{id:'judge_tutorial'}]}]) {
    const old = arena({canJudge:false,judgeCertification:{completedPlayerRounds:0},...fields});
    assert.equal(old.run('judgeTutorialAllowed()'), true);
  }
  const newcomer = arena({canJudge:false,judgeCertification:{completedPlayerRounds:2}});
  assert.equal(newcomer.run('judgeTutorialAllowed()'), false);
  assert.doesNotMatch(newcomer.run('demoEntryMarkup()'), /demo=judge/);
});

test('tutorial welcome labels use each tutorial version without a standing renewal warning', () => {
  const context = vm.createContext({window:{},ZooAccount:{account:expiredAccount()}});
  vm.runInContext(versions, context);
  vm.runInContext(guide, context);
  const view = Object.create(context.window.ZooDemoGuide.prototype);
  view.pending = false; view.env = {};
  for (const [mode, version] of [['player',2],['judge',4]]) {
    view.room = {demo:{mode},players:[]};
    const welcome = view.milestoneMarkup({kind:'orientation',step:'start'});
    assert.match(welcome, new RegExp(`欢迎来到${mode === 'judge' ? '裁判' : '选手'}教程 V${version}`));
    assert.doesNotMatch(welcome, /累计更新|裁判证过期|重新认证/);
    assert.doesNotMatch(welcome, /\d+ 天后|有效期.*天/);
  }
});

test('existing achievement never suppresses account refresh after renewal, and repeated snapshots fetch once', async () => {
  const account = expiredAccount(), h = arena(account);
  let requests = 0;
  h.context.fetch = async path => {
    assert.equal(path,'/api/auth/me'); requests++;
    return {ok:true,json:async () => ({account:{...account,canJudge:true,judgeCertificate:{certified:true,expired:false},
      tutorialCompletions:{judge:{version:4,completedAt:'2026-10-19T00:00:00Z'}}}})};
  };
  h.context.state = {id:'renewal',demo:{graduation:{id:'judge_tutorial',version:4,completedAt:'2026-10-19T00:00:00Z',earnedAt:'2026-10-10T00:00:00Z'}}};
  await h.run('refreshTutorialAccount(state)');
  await h.run('refreshTutorialAccount(state)');
  assert.equal(requests,1);
  assert.equal(h.context.ZooAccount.account.canJudge,true);
  h.context.state.demo.graduation.version = 7;
  await h.run('refreshTutorialAccount(state)');
  assert.equal(requests,2,'a later tutorial version refreshes again even with the same original award');
});

test('failed renewal refresh can retry and queued latest completion survives an in-flight response', async () => {
  const account = expiredAccount(), h = arena(account);
  let requests = 0, release;
  h.context.fetch = async () => {
    requests++;
    if (requests === 1) return {ok:false};
    if (requests === 2) await new Promise(resolve => {release=resolve;});
    return {ok:true,json:async () => ({account})};
  };
  h.context.state = {id:'renewal',demo:{graduation:{id:'judge_tutorial',version:4,completedAt:'first'}}};
  await h.run('refreshTutorialAccount(state)');
  const inFlight = h.run('refreshTutorialAccount(state)');
  h.context.laterState = {id:'renewal-later',demo:{graduation:{id:'judge_tutorial',version:7,completedAt:'later'}}};
  await h.run('refreshTutorialAccount(laterState)');
  await h.run('refreshTutorialAccount(state)');
  release(); await inFlight; await tick();
  assert.equal(requests,3);
  await h.run('refreshTutorialAccount(laterState)');
  assert.equal(requests,3);
});

test('catalogue and profile certificate cards expose expired recertification and current versions', () => {
  const context = vm.createContext({Intl,Date});
  vm.runInContext(versions, context);
  vm.runInContext(achievements, context);
  vm.runInContext(renderer, context);
  for (const mode of ['catalog','profile']) {
    const result = context.ZooAchievementRenderer.render(expiredAccount(), {mode});
    const judge = [...result.tutorial.html.matchAll(/<article\b[^]*?<\/article>/g)]
      .map(match => match[0]).find(card => card.includes('data-achievement-id="judge_tutorial"'));
    assert.match(judge, /你已掌握裁判的版本 V1 比赛流程。/);
    assert.match(judge, /已过期 · 待重新认证/);
    assert.match(judge, /href="\/arena\?demo=judge"[^>]*>进修教程 V4/);
    assert.doesNotMatch(judge, /累计更新|已完成 V1 · 当前|参赛认证 · V4/);
    assert.doesNotMatch(judge, /<span>已通过<\/span>|裁判身份已解锁/);
    const publicCards = context.ZooAchievementRenderer.render(expiredAccount(), {mode,publicProfile:true}).tutorial.html;
    assert.doesNotMatch(publicCards, /href="\/arena\?demo=/);
    assert.match(publicCards, /已过期 · 待重新认证/);
  }
});

test('static tutorial entries follow shared metadata then the resolved account without extra requests', async () => {
  const player = {dataset:{tutorialVersion:'player'}}, judge = {dataset:{tutorialVersion:'judge'}};
  let resolveAccount;
  const context = vm.createContext({document:{querySelectorAll:() => [player,judge]},
    ZooAccountReady:new Promise(resolve => {resolveAccount=resolve;})});
  vm.runInContext(versions, context); vm.runInContext(entry, context);
  assert.equal(player.textContent,'V1'); assert.equal(judge.textContent,'V1');
  resolveAccount({tutorialVersions:{player:2,judge:4}}); await tick();
  assert.equal(player.textContent,'V2'); assert.equal(judge.textContent,'V4');
});

test('all tutorial entry documents load shared version metadata before their consumers', async () => {
  for (const [file, consumer] of [['dist/tournament.html','js/demo-loader.js'],['dist/catalog.html','/js/achievement-renderer.js'],
    ['dist/profile.html','/js/achievement-renderer.js'],['dist/god-bureau.html','/js/achievement-renderer.js'],
    ['dist/index.html','/js/tutorial-entry.js'],['dist/manual.html','/js/tutorial-entry.js']]) {
    const html = await read(file), dependency = html.indexOf('src="/js/tutorial-versions.js"'), script = html.indexOf(`src="${consumer}"`);
    assert.ok(dependency >= 0 && dependency < script, file);
  }
});
