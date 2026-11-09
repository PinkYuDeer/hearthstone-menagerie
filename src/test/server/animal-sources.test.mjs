import test from 'node:test';
import assert from 'node:assert/strict';
import { animalKeys, roleId } from '#test/server/support/animals.mjs';
import { sourceScenario, declare, receipts, complete, rank, settle, confirmEntryNotices, confirmOpenNotices, audience } from '#test/server/support/room.mjs';

const passive = new Set(['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog']);
const pre = new Set(['mouse', 'deer', 'skunk', 'viper', 'monkey', 'goshawk', 'wolf', 'spider', 'mandarin-duck', 'peacock', 'owl', 'flamingo']);
const score = (s, seat) => s.room.current.skillResults.find(result => result.playerId === s.id(seat));
const pending = s => s.room.current.skills.filter(skill => skill.status === 'pending');
const order = [1, 3, 2, 0, 4, 5, 6, 7];

export function animalCase(key, source) {
  if (key === 'parrot' && source === 'copy') {
    const s = sourceScenario('parrot', 'native');
    assert.throws(() => declare(s, { mode: 'copy', targetId: s.id(0) }), { status: 400 });
    s.act('start_game');
    settle(s);
    assert.equal(score(s, 0).finalScore, 5);
    return;
  }
  const s = sourceScenario(key, source);
  const fact = (kind, coordinates, value, name) => s.act('record_rule_fact', { kind, key: coordinates, value,
    operationId: `animal-source-${key}-${source}-${name}` });
  const coverage = (seat, metric, noTrigger = true) => fact('kill.coverage', {
    playerId: s.id(seat), metric, fromRound: 1, throughRound: 20 }, { closed: true, complete: true, noTrigger }, `${seat}-${metric}`);
  const isGod = source === 'god';
  const use = payload => declare(s, { ...payload, ...(source === 'copy' ? { mode: 'use', copiedRoleId: roleId(key) } : {}) }, source);
  if (source === 'copy') declare(s, { mode: 'copy', targetId: s.id(1) });
  let request;
  const input = () => {
    switch (key) {
      case 'mouse': case 'deer': case 'skunk': case 'spider': case 'mandarin-duck': case 'flamingo': return { targetId: s.id(3) };
      case 'viper': return { gameRound: 10, targetRank: 2 };
      case 'monkey': return { predictions: order.map((seat, index) => ({ playerId: s.id(seat), rank: index + 1 })) };
      case 'wolf': return { targetIds: [3, 4, 5].map(seat => s.id(seat)) };
      case 'peacock': return { gameRounds: [10, 12, 14], tribes: ['野兽'] };
      case 'owl': return { gameRound: 10 };
      case 'lion': return { gameRound: 10 };
      case 'cat': case 'rabbit': case 'fox': return { effectiveRound: 4, gameRound: 3 };
      case 'weasel': return { targetId: s.id(3) };
      default: return {};
    }
  };
  if (key === 'parrot') {
    request = declare(s, { mode: 'copy', targetId: s.id(3) }, source);
    assert.equal(request.payload.copiedRoleId, s.room.current.picks[s.id(3)]);
    // Fixture seat 3 is mouse. Exercise the real copied public grant.
    request = declare(s, { mode: 'use', targetId: s.id(3) }, source);
  } else if (pre.has(key)) request = use(input());
  if (request) receipts(s, request.id);
  confirmEntryNotices(s);
  s.act('start_game');
  if (key === 'pangolin') request = s.room.current.skills.find(skill => skill.status !== 'rejected' && skill.kind !== 'copy'
    && Number(skill.roleId) === roleId('pangolin'));
  if (passive.has(key)) request = s.room.current.skills.find(skill => skill.status === 'approved' && skill.kind !== 'copy' && (isGod ? skill.actorType === 'god' : skill.actorType !== 'god' && skill.playerId === s.id(0)));
  if (['lion', 'cat', 'rabbit', 'fox'].includes(key)) request = use(input());
  if (key === 'lion') {
    const players = order.map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: 30 }));
    assert.throws(() => s.act('record_lion_survivor_board', { requestId: request.id, gameRound: 11, players: players.slice(1), confirmed: true, note: 'controlled test board' }), { status: 400 });
    s.act('record_lion_survivor_board', { requestId: request.id, gameRound: 11, players, confirmed: true, note: 'controlled test board' });
    assert.equal(s.skill(request.id).lionTargetId, s.id(7));
  }
  if (key === 'goshawk') {
    s.act('declare_hawk_armor', { requestId: request.id, payload: { initialArmorByPlayer: Object.fromEntries(s.room.players.map(player => [player.id, player.id === s.id(0) ? 0 : 10])) } });
    s.act('acknowledge_skill', { requestId: request.id });
  }
  if (key === 'fox') {
    assert.equal(s.skill(request.id).collaboration, undefined);
    fact('opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(3), ghost: false }, 'actual-opponent');
  }
  if (key === 'pangolin') {
    const obligations = Object.values(s.engine.getPrivateRoom(s.room.id).current.obligations ?? {})
      .filter(row => row.kind === 'acknowledge' && String(row.instanceId ?? '').endsWith(':pangolin'));
    const recipients = [...new Set(obligations.flatMap(row => row.audience ?? []))];
    // The copied ability targets the donor at seat 1; native/god notices exclude
    // their own subject at seat 0.
    const excluded = source === 'copy' ? s.id(1) : s.id(0);
    const expectedRecipients = s.room.players.filter(p => p.id !== excluded).map(p => p.id);
    assert.deepEqual([...recipients].sort(), [...expectedRecipients].sort());
  } else if (['cat', 'rabbit'].includes(key)) {
    const recipients = audience(s, request.id);
    const expectedRecipients = s.room.players.map(p => p.id);
    assert.deepEqual([...recipients].sort(), [...expectedRecipients].sort());
  } else if (['fox', 'goshawk'].includes(key)) {
    const recipients = audience(s, request.id);
    const expectedRecipients = key === 'fox' ? [s.id(3)] : s.room.players.filter(p => p.id !== s.id(0)).map(p => p.id);
    assert.deepEqual([...recipients].sort(), [...expectedRecipients].sort());
  }
  if (key === 'goshawk') fact('game.terminal', { kind: 'rules' }, { gameRound: 20 }, 'terminal');
  if (request) complete(s, request.id);
  if (key === 'viper') s.act('confirm_viper_target', { requestId: request.id, payload: { targetId: s.id(3) } });
  if (['turtle', 'bear', 'skunk'].includes(key)) {
    if (key === 'bear') assert.throws(() => declare(s, { targetId: s.id(0) }, 'native', 2), { status: 409 });
  }
  if (key === 'hedgehog') s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), damage: 10, lethal: false, gameRound: 12 });
  if (['wolf', 'spider'].includes(key)) s.act('record_combat', { killerId: s.id(0), victimId: s.id(3), gameRound: 12, lethal: true });
  if (key === 'flamingo') s.act('record_combat', { killerId: s.id(3), victimId: s.id(4), gameRound: 12, lethal: true });
  if (key === 'peacock') for (const gameRound of request.payload.gameRounds) s.act('record_skill_battle', {
    skillRequestId: request.id, opponentId: s.id(3), gameRound, tribes: request.payload.tribes, selfCount: 2, opponentCount: 2 });
  if (key === 'dog') s.act('record_skill_battle', { playerId: s.id(0), opponentId: s.id(3), gameRound: 12,
    killable: true, survived: true, hasIceBlock: false });
  if (key === 'owl') s.act('record_skill_battle', { skillRequestId: request.id, opponentId: s.id(3), gameRound: 12, outcome: 'win' });
  if (key === 'pufferfish') {
    s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), gameRound: 12, lethal: true });
    const physicalOrder = [...order.filter(seat => seat !== 0), 0];
    s.act('record_rule_fact', { operationId: `A26-${source}-physical-board`, kind: 'board.recruitStart', key: { gameRound: 13 }, value: {
      players: physicalOrder.map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: seat === 0 ? 0 : 30 })) } });
    // The puffer is eliminated by the triggering kill; its explosion projects
    // the post-death leaderboard from the physical next-recruit board alone.
    assert.equal(s.room.current.rankings.at(-1), s.id(0));
  } else {
    // D5: explicit death facts must agree with this scenario's real kill.
    // A contradictory manual round deliberately suppresses that kill.
    const deaths = ['wolf', 'spider'].includes(key) ? { 3: 12 } : key === 'flamingo' ? { 4: 12 } : {};
    rank(s, undefined, deaths);
  }
  if (key === 'hedgehog' && source === 'copy') coverage(1, 'damage');
  if (key === 'dog') {
    coverage(0, 'survival', false);
    if (source === 'copy') coverage(1, 'survival');
  }
  if (key === 'rooster') for (const seat of source === 'copy' ? [0, 1] : [0]) {
    coverage(seat, 'kills'); coverage(seat, 'courage', false);
  }
  if (key === 'rooster') {
    const room = s.engine.getPrivateRoom(s.room.id);
    const battle = fields => s.act('record_skill_battle', { metric: 'courage', opponentId: s.id(3), gameRound: 12,
      selfHealth: 40, opponentHealth: 30, damage: 5, ...fields });
    for (let seat = 0; seat < 8; seat++) if (Number(room.current.picks[s.id(seat)]) === roleId('rooster')) battle({ playerId: s.id(seat) });
    if (Number(room.current.god?.borrowedRoleId) === roleId('rooster') && room.current.god.boundPlayerId)
      battle({ playerId: room.current.god.boundPlayerId, actorType: 'god', ownerId: room.god.id });
    const copied = (room.current.skills ?? []).find(use => use.status === 'approved'
      && (use.kind ?? use.payload?.mode) !== 'copy' && Number(use.payload?.copiedRoleId) === roleId('rooster'));
    if (copied) battle({ skillRequestId: copied.id });
  }
  confirmOpenNotices(s);
  if (s.room.phase === 'playing') s.act('finish_game');
  if (key === 'koi') request = declare(s, source === 'copy' ? { mode: 'use', copiedRoleId: roleId('koi') } : {},
    source, 0, { operationId: `animal-source-koi-${source}` });
  else if (key === 'weasel') request = use(input());
  if (['turtle', 'skunk'].includes(key)) declare(s, { targetId: s.id(key === 'turtle' ? 0 : 3) }, 'native', 2);
  if (s.room.phase === 'postgame') {
    for (const skill of s.room.current.skills.filter(skill => skill.status === 'approved' && skill.kind !== 'copy')) {
      const effective = skill.payload.copiedRoleId ?? skill.roleId;
      if (['spider', 'rooster'].some(animal => roleId(animal) === effective)) {
        const trigger = key === 'spider' && skill.id === request.id;
        s.act('submit_postgame_combat_check', { skillRequestId: skill.id, noTrigger: !trigger });
        if (effective === roleId('rooster') && s.room.current.rankings[0] === skill.playerId)
          s.act('record_skill_battle', { skillRequestId: skill.id, metric: 'armored_win', gameRound: 20, armor: 0 });
      }
    }
    // Passive rooster instances have no skills[] declaration row; their
    // postgame combat check is projected by instance id.
    const privateRoom = s.engine.getPrivateRoom(s.room.id);
    const submitted = new Set((privateRoom.current.postgameCombatChecks ?? []).map(check => check.skillRequestId));
    for (const check of privateRoom.current.ruleProjection?.postgameChecks ?? []) {
      if (check.animalKey !== 'rooster') continue;
      // The projection labels a check by its obligation: armor rows carry the
      // terminal/rank decision, combat rows carry hasTrigger.
      if (check.hasTrigger === undefined) {
        if (s.room.current.rankings[0] === check.subjectId)
          s.act('record_skill_battle', { playerId: check.subjectId, metric: 'armored_win', gameRound: 20, armor: 0 });
        continue;
      }
      if (submitted.has(check.useId)) continue;
      s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: !check.hasTrigger });
      if (s.room.current.rankings[0] === check.subjectId)
        s.act('record_skill_battle', { playerId: check.subjectId, metric: 'armored_win', gameRound: 20, armor: 0 });
    }
    s.act('prepare_settlement');
  }
  assert.equal(s.room.phase, 'settlement');
  assert.equal(pending(s).length, 0);
  let expected = ({ elephant: 7, mouse: 7, deer: 7, weasel: 6, skunk: 5.5, monkey: 13, wolf: 7, spider: 6, 'mandarin-duck': 6,
    hedgehog: 5, peacock: 8, owl: 5.5, rooster: 1, flamingo: 6.5, dog: 6, koi: 11, pufferfish: 1 })[key] ?? 5;
  if (key === 'parrot') expected = 7;
  if (key === 'panda' && source === 'copy') expected = 6; // Native winner panda rewards every lower-ranked player, including the copied panda.
  assert.equal(score(s, 0).finalScore, expected, `${key}/${source} source final score`);
  if (key === 'panda') {
    assert.equal(score(s, 3).finalScore, source === 'copy' ? 7 : 6);
    assert.equal(score(s, 7).finalScore, source === 'copy' ? 3 : 2);
  }
  if (key === 'turtle') assert.ok(score(s, 0).trace.some(entry => entry.turtleAdjusted && entry.delta === 0));
  if (key === 'viper') assert.equal(score(s, 3).finalScore, 5);
  if (key === 'hedgehog') assert.equal(score(s, 3).finalScore, 6);
  if (key === 'skunk') assert.equal(score(s, 3).finalScore, 8);
  if (key === 'mouse') assert.equal(score(s, 3).finalScore, 5);
  if (key === 'mandarin-duck') assert.equal(score(s, 3).finalScore, 6);
  if (key === 'koi') {
    assert.deepEqual(s.skill(request.id).koiRoll.dice, [6, 6]);
    assert.throws(() => use({}), { status: 409 });
  }
  if (isGod) {
    assert.equal(s.room.current.god.boundPlayerId, s.id(0));
    assert.equal(s.room.current.godResult.finalScore, score(s, 0).finalScore);
  }
}

for (const [index, key] of animalKeys.entries()) for (const [offset, source] of ['native', 'copy', 'god'].entries())
  test(`A${String(index + 1).padStart(2, '0')}-${offset + 1} ${key}/${source}: catalog trigger → public settlement score`, () => animalCase(key, source));
