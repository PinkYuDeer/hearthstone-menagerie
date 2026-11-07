import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { legacyRoleIdForAnimal } from '../../dist/js/tournament/animal-identity.js';
import { escapeHTML } from '../../dist/js/tournament/utils.js';
import { dungBeetleBallotsMarkup, castDungBeetleVote, postgameBlockers } from '../../dist/js/tournament/postgame.js';
import { skillFields } from '../../dist/js/tournament/skill-forms.js';

const BEETLE = legacyRoleIdForAnimal('dung-beetle', '1107');
const names = { p1: '蜣螂', p2: '冠军', p3: '亚军', p4: '殿军', god: '主裁' };

function setup(t, { judge = false, me = null, phase = 'postgame', votes = {} } = {}) {
  const commands = [];
  const voters = [['god', 'god'], ['p2', 'player'], ['p3', 'player'], ['p1', 'player'], ['p4', 'player']].map(([voterId, kind], index) =>
    ({ voterId, kind, name: names[voterId], ...(kind === 'player' ? { rank: index } : {}), vote: votes[voterId] ?? null }));
  const missing = voters.filter(voter => voter.vote == null).map(voter => voter.voterId);
  Object.assign(ui, { busy: false, room: { phase, roundNumber: 1, players: [], current: { rulesVersion: '1107', rankings: ['p2', 'p3', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8'], skills: [], combatReports: [],
    postgamePreparation: { beetleChecks: [{ skillRequestId: 'beetle', subjectId: 'p1', kind: 'player', declarationStatus: 'approved', required: true, inactiveReason: '',
      tavernTier: 3, voters, yesCount: voters.filter(voter => voter.vote === true).length, missingVoterIds: missing, status: missing.length ? 'waiting' : 'approved' }] } } } });
  Object.assign(actions, {
    escapeHTML, legacyRoleIdForAnimal, isJudge: () => judge, myPlayer: () => me ? { id: me } : null,
    playerName: id => names[id] ?? id, act: async (type, payload) => { commands.push({ type, payload }); return true; },
    pendingSkills: () => [], collaborationMissing: () => [], awaitingTargets: () => [], missingEliminationPlayers: () => [],
    demoRabbitRoundBounds: () => null, skillTargetEffectRound: () => null,
  });
  t.after(() => { for (const key of Object.keys(ui)) delete ui[key]; for (const key of Object.keys(actions)) delete actions[key]; });
  return commands;
}

const button = (markup, voter, vote) => new RegExp(`data-voter="${voter}" data-vote="${vote}"`).test(markup);

test('a top-four player sees every named vote and can cast only their own ballot', async t => {
  const commands = setup(t, { me: 'p3', votes: { god: true, p2: false } });
  const markup = dungBeetleBallotsMarkup();
  assert.match(markup, /蜣螂 · 酒馆清道夫记名投票/);
  assert.match(markup, /请投出你的一票/);
  assert.match(markup, /上帝 · 主裁[\s\S]*在推粪球/);
  assert.match(markup, /第 1 名 · 冠军[\s\S]*不是/);
  assert.match(markup, /已确认出局或夺冠瞬间的酒馆等级：3 本/);
  assert.match(markup, /已投 2\/5/);
  assert.ok(button(markup, 'p3', 'true') && button(markup, 'p3', 'false'));
  for (const other of ['god', 'p2', 'p1', 'p4']) assert.equal(button(markup, other, 'true'), false, other);
  await castDungBeetleVote({ dataset: { request: 'beetle', voter: 'p3', vote: 'false' } });
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{ type: 'cast_dung_beetle_vote', payload: { skillRequestId: 'beetle', voterId: 'p3', vote: false } }]);
});

test('the judge registers God and absent voters, and missing votes block settlement', t => {
  setup(t, { judge: true });
  const judged = dungBeetleBallotsMarkup();
  for (const voter of ['god', 'p2', 'p3', 'p1', 'p4']) assert.ok(button(judged, voter, 'true'), voter);
  assert.match(judged, /上帝：是，在推粪球/);
  assert.match(judged, /代登记：不是/);
  assert.deepEqual(postgameBlockers(), ['1 项蜣螂记名投票尚未投完']);
});

test('non-voters see the public ballot without controls, and settlement is read-only', t => {
  setup(t, { me: 'p6', votes: { god: true, p2: true, p3: true, p1: false, p4: true } });
  let markup = dungBeetleBallotsMarkup();
  assert.match(markup, /投票完成 · 4\/5 票认定推粪球/);
  assert.doesNotMatch(markup, /data-action="dung-beetle-vote"|请投出你的一票/);
  ui.room.phase = 'settlement';
  actions.isJudge = () => true;
  markup = dungBeetleBallotsMarkup();
  assert.doesNotMatch(markup, /data-action="dung-beetle-vote"/);
});

test('the declaration form registers the tavern tier for the subject', t => {
  setup(t, { me: 'p1' });
  const own = skillFields(BEETLE, {}, false, 'p1', false);
  assert.match(own, /name="tavernTier" required/);
  assert.match(own, /<option value="">选择酒馆等级<\/option>/);
  assert.match(own, /你出局或夺冠瞬间的酒馆等级/);
  const review = skillFields(BEETLE, { tavernTier: 5 }, true, 'p4', true);
  assert.match(review, /共生者出局或夺冠瞬间的酒馆等级/);
  assert.match(review, /<option value="5" selected>5 本<\/option>/);
  assert.match(review, /核对登记的等级后确认/);
});
