(() => {
  'use strict';

  // The in-game leaderboard card of one seat: hero, the animal it plays, its
  // board's dominant tribe, tavern tier, triples, win streak and every battle
  // the room knows (the client only fits the last three; we list them all).
  const TRIBES = Object.freeze({ BEAST: '野兽', DEMON: '恶魔', DRAGON: '龙', ELEMENTAL: '元素', MECHANICAL: '机械',
    MURLOC: '鱼人', NAGA: '娜迦', PIRATE: '海盗', QUILBOAR: '野猪人', UNDEAD: '亡灵', ABERRATION: '畸变怪' });
  const RESULTS = new Set(['win', 'loss', 'tie']);
  const FLIP = Object.freeze({ win: 'loss', loss: 'win', tie: 'tie' });
  const ASSETS = '/assets/battlegrounds/';
  const integer = (value, minimum, maximum) => Number.isInteger(value) && value >= minimum && value <= maximum;
  const id = value => typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : null;

  /** One seat's battles, newest first. A round counts once its result is
   * known from the seat's own capture, its opponent's (mirrored) or the
   * game's public history (whoever took damage lost; nobody means a tie).
   * A fight against a ghost (the opponent conceded or died earlier) stays
   * the fighter's own round: no damage, no kill, nothing for the dead.
   * `fallen` maps a seat to its elimination round. A later pairing still
   * shows on both sides: the fighter faces a ghost, and the dead seat's own
   * row shows its corpse (grey), taking no damage. */
  function playerBattles(battles, playerId, fallen = new Map()) {
    const records = Object.values(battles && typeof battles === 'object' ? battles : {})
      .filter(record => record && integer(record.gameRound, 1, 100) && id(record.playerId));
    const at = new Map(records.map(record => [`${record.gameRound}:${record.playerId}`, record]));
    const opponentOf = record => id(record?.opponentPlayerId) ?? id(record?.publicOpponentPlayerId);
    const facing = record => opponentOf(record) === playerId;
    const dead = fallen.get(playerId), ghostOf = (opponentId, round) => fallen.get(opponentId) < round;
    const rounds = new Set(records.filter(record => record.playerId === playerId || facing(record))
      .map(record => record.gameRound));
    const list = [];
    for (const round of [...rounds].sort((a, b) => b - a)) {
      const own = at.get(`${round}:${playerId}`);
      const mirror = records.find(record => record.gameRound === round && record.playerId !== playerId && facing(record));
      const opponentId = opponentOf(own) ?? mirror?.playerId ?? null;
      if (opponentId === playerId) continue;
      const ghost = own?.ghost === true || ghostOf(opponentId, round);
      const theirs = opponentId && !ghost ? at.get(`${round}:${opponentId}`) : null;
      // The game's public list also names the damage each seat dealt, so a
      // ghost fight (one side has no row) still has a result on both rows.
      const taken = integer(own?.damageTaken, 0, 1_000_000) ? own.damageTaken
        : integer(theirs?.damageDealt, 0, 1_000_000) ? theirs.damageDealt : null;
      const dealt = integer(theirs?.damageTaken, 0, 1_000_000) ? theirs.damageTaken
        : integer(own?.damageDealt, 0, 1_000_000) ? own.damageDealt : null;
      let result = RESULTS.has(own?.result) ? own.result : RESULTS.has(theirs?.result) ? FLIP[theirs.result] : null;
      if (!result && taken !== null && dealt !== null) result = taken > 0 ? 'loss' : dealt > 0 ? 'win' : 'tie';
      if (!result) continue;
      const applied = [own?.damage, theirs?.damage].find(value => integer(value, 0, 1_000_000)) ?? null;
      const damage = result === 'loss' ? taken ?? applied : result === 'win' ? dealt ?? applied : null;
      // The opponent's own record of a ghost fight means this seat was the ghost.
      const corpse = dead < round || !own && mirror?.ghost === true;
      list.push({ round, opponentId, result, ghost, ...(corpse ? { fallen: true } : {}),
        damage: !ghost && !corpse && integer(damage, 1, 1_000_000) ? damage : null,
        lethal: !corpse && (own?.died === true || !!id(own?.killerPlayerId) || theirs?.died === true || !!id(theirs?.killerPlayerId)) });
    }
    return list;
  }

  /** The scheduled pairing after the newest result (the companion sees the
   * next opponent before combat), or null. A pairing from a round already
   * past (a fight whose result never arrived) is not upcoming. */
  function nextBattle(battles, playerId, list, fallen = new Map(), currentRound = null) {
    const records = Object.values(battles && typeof battles === 'object' ? battles : {})
      .filter(record => record && integer(record.gameRound, 1, 100) && record.gameRound > (list[0]?.round ?? 0)
        && !(integer(currentRound, 1, 100) && record.gameRound < currentRound));
    const own = records.filter(record => record.playerId === playerId && id(record.opponentPlayerId) && id(record.opponentPlayerId) !== playerId);
    const mirrored = records.filter(record => record.playerId !== playerId && id(record.opponentPlayerId) === playerId);
    const latest = [...own.map(record => [record.gameRound, record.opponentPlayerId]), ...mirrored.map(record => [record.gameRound, record.playerId])]
      .sort((a, b) => b[0] - a[0])[0];
    return latest ? { round: latest[0], opponentId: latest[1], result: 'next', ...(fallen.get(latest[1]) < latest[0] ? { ghost: true } : {}),
      ...(fallen.get(playerId) < latest[0] ? { fallen: true } : {}) } : null;
  }

  /** Consecutive wins ending at the newest known battle. A loss, a tie or an
   * unknown round in between ends the streak. */
  function winStreak(list) {
    let streak = 0;
    for (const [index, battle] of list.entries()) {
      if (battle.result !== 'win' || index && battle.round !== list[index - 1].round - 1) break;
      streak++;
    }
    return streak;
  }

  const tribeLabel = tribe => tribe && Object.hasOwn(TRIBES, tribe.tribe) ? TRIBES[tribe.tribe] : tribe?.tribe === null ? '混编战团' : '';

  function tribePresentation(model) {
    const board = tribeLabel(model.tribe), native = model.nativeTribe;
    const valid = native?.source === 'native_summary' && native.sourceRound === null;
    const nativeLabel = !valid ? '' : native.state === 'single' && Object.hasOwn(TRIBES, native.tribe)
      && integer(native.count, 1, 7) ? TRIBES[native.tribe] : native.state === 'mixed' ? '混编战团' : '';
    const label = board || nativeLabel || (valid && native.state === 'conflict' ? '随从类型待核对' : '');
    const count = board ? model.tribe?.tribe && integer(model.tribe.count, 1, 7) ? model.tribe.count : null
      : nativeLabel && native.state === 'single' ? native.count : null;
    const notes = [];
    if (board && integer(model.tribeRound, 1, 100)) notes.push(`开战观测 · 第 ${model.tribeRound} 回合`);
    if (valid) {
      const at = native.changedObservedAt || native.observedAt;
      const time = typeof at === 'string' && Number.isFinite(Date.parse(at))
        ? ` · ${new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })} 观测` : '';
      const summary = nativeLabel ? board ? `游戏摘要：${nativeLabel}${native.state === 'single' ? ` ${native.count}` : ''}` : '游戏摘要'
        : native.state === 'conflict' ? '游戏摘要待核对' : '游戏摘要未知';
      notes.push(`${summary}${time} · 所属回合未定`);
    }
    return { label, count, notes, source: board ? 'board_derived' : nativeLabel ? 'native_summary' : 'unknown' };
  }

  function face(esc, person, kind, ghost = false) {
    const image = person?.imageId ? ` style="background-image:url('https://art.hearthstonejson.com/v1/256x/${esc(person.imageId)}.jpg');${globalThis.ZooArtCrops?.background?.(person.imageId) || ''}"` : '';
    return `<span class="formal-record-face is-${kind}${image ? '' : ' is-empty'}${ghost ? ' is-ghost' : ''}" title="${esc(ghost ? `${person?.name || ''}（幽灵）` : person?.name || '')}"${image}></span>`;
  }

  // The client's three bands fade 1, .4, .12. A longer list keeps both ends
  // (newest 1, oldest .12) and spreads the rows between on the same curve,
  // which passes through .4 halfway.
  const FADE_CURVE = Math.log(0.88 / 0.28) / Math.LN2;
  function bandOpacity(index, count) {
    if (count <= 3) return [1, 0.4, 0.12][index] ?? 0.12;
    return Math.round((0.12 + 0.88 * (1 - index / (count - 1)) ** FADE_CURVE) * 100) / 100;
  }

  function battleMarkup(esc, battle, self, opponent, index = 0, count = 1) {
    const band = ` style="--record-band:${bandOpacity(index, count)}"`;
    const corpse = battle.fallen ? ' is-fallen' : '', fallenLabel = battle.fallen ? ' · 已淘汰（幽灵）' : '';
    if (battle.result === 'next') return `<li class="formal-record-battle is-next${battle.ghost ? ' is-ghost' : ''}${corpse}"${band} aria-label="${esc(`第 ${battle.round} 回合${fallenLabel} · 即将对战${opponent?.name ? ` ${opponent.name}${battle.ghost ? '（幽灵）' : ''}` : ''}`)}" title="第 ${battle.round} 回合 · 即将对战">${face(esc, self, 'self', battle.fallen)}<span class="formal-record-next">下回合</span>${face(esc, opponent, 'opponent', battle.ghost)}</li>`;
    const label = { win: '胜', loss: '负', tie: '平' }[battle.result];
    const burst = battle.damage ? `<span class="formal-record-burst is-${battle.result === 'loss' ? 'self' : 'opponent'}">-${battle.damage}</span>` : '';
    // A fight that leaves a hero at zero or below is a kill: the skull sits between them.
    const middle = battle.lethal ? `<img class="formal-record-skull" src="${ASSETS}roster-record-skull.webp" alt="击杀" decoding="async">`
      : battle.result === 'tie' ? `<img class="formal-record-tie" src="${ASSETS}roster-record-swords.webp" alt="" decoding="async">` : '';
    return `<li class="formal-record-battle is-${battle.result}${battle.ghost ? ' is-ghost' : ''}${corpse}"${band} aria-label="${esc(`第 ${battle.round} 回合${fallenLabel} · ${label}${opponent?.name ? ` · 对手 ${opponent.name}${battle.ghost ? '（幽灵）' : ''}` : ''}${battle.damage ? ` · ${battle.damage} 伤害` : ''}${battle.lethal ? ' · 击杀' : ''}`)}" title="第 ${battle.round} 回合">${face(esc, self, 'self', battle.fallen)}${middle}${burst}${face(esc, opponent, 'opponent', battle.ghost)}</li>`;
  }

  /** The hover card; `model.hero` is the seat's own hero markup. */
  function panelMarkup(esc, model) {
    const summary = tribePresentation(model), tribe = summary.label;
    const summaryNote = summary.notes.length ? `<p class="formal-record-tribe-source" data-tribe-source="${summary.source}">${summary.notes.map(note => `<span>${esc(note)}</span>`).join('')}</p>` : '';
    const counter = (kind, image, value, label) => `<span class="formal-record-counter is-${kind}" title="${label}"><img src="${image}" alt="${label}" decoding="async">${value === null ? '' : `<b>${esc(value)}</b>`}</span>`;
    // Newest result first; the next known pairing closes the list.
    const rows = [...model.battles, ...(model.next ? [model.next] : [])];
    const battles = rows.map((battle, index) => battleMarkup(esc, battle, model.self, model.opponents.get(battle.opponentId), index, rows.length)).join('');
    return `<div class="formal-roster-record" role="tooltip"><div class="formal-record-sheet"><div class="formal-record-top">${model.hero}</div><p class="formal-record-role"><small>扮演……</small><strong>${esc(model.animal || '动物尚未公开')}</strong></p><i class="formal-record-divider is-plus" aria-hidden="true"></i><p class="formal-record-tribe${tribe ? '' : ' is-unknown'}"><span>${esc(tribe || '随从类型未观测')}</span>${summary.count !== null ? `<b>${esc(summary.count)}</b>` : ''}</p>${summaryNote}<div class="formal-record-counters">${model.tier ? counter('tier', `${ASSETS}native-tier-${model.tier}.png`, null, `酒馆 ${model.tier} 级`) : '<span class="formal-record-counter is-tier is-empty"></span>'}${counter('triple', `${ASSETS}roster-record-triple.webp`, model.triples, `三连 ${model.triples} 次`)}${counter('streak', `${ASSETS}roster-record-flame.webp`, model.streak, `连胜 ${model.streak} 场`)}</div><i class="formal-record-divider" aria-hidden="true"></i><h4>战斗记录</h4>${battles ? `<ol class="formal-record-battles">${battles}</ol>` : '<p class="formal-record-empty">尚无已知战斗</p>'}</div></div>`;
  }

  globalThis.ZooRosterRecord = Object.freeze({ playerBattles, nextBattle, winStreak, panelMarkup, tribeLabel, tribePresentation, bandOpacity });
})();
