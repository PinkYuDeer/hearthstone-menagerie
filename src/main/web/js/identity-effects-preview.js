(() => {
  'use strict';
  const effect = globalThis.ZooDimensionalIdentity;
  const $ = id => document.getElementById(id);
  const name = 'tester#1111';
  const search = new URLSearchParams(location.search);
  let appearance = effect.settings({ intensity:search.get('glow'), period:search.get('period'), palette:search.get('palette'),
    stars:search.has('stars') ? search.get('stars') !== '0' : true,
    geometry:search.has('geometry') ? search.get('geometry') !== '0' : true });
  let kind = search.get('kind') === 'god' ? 'god' : 'player';
  let isMe = search.get('me') !== '0';
  let roundView = false;
  const controls = {
    intensity:$('preview-intensity'), period:$('preview-period'), palette:$('preview-palette'),
    stars:$('preview-stars'), geometry:$('preview-geometry'),
  };
  const examples = [
    { name, number:1, role:'刺猬', emoji:'🦔', rounds:[8,9,10.5] },
    { name:'星间客#6021', number:2, role:'狮子', emoji:'🦁', rounds:[7,8,8] },
    { name:'云上鹿#3320', number:3, role:'小鹿', emoji:'🦌', rounds:[6,7,7.5] },
    { name:'晚风#8026', number:4, role:'孔雀', emoji:'🦚', rounds:[5,6,7] },
    { name:'月下猫#6719', number:5, role:'小猫', emoji:'🐱', rounds:[4,5,6] },
    { name:'森林回声#9134', number:6, role:'猫头鹰', emoji:'🦉', rounds:[3,4,5] },
    { name:'白鸽#5261', number:7, role:'鸳鸯', emoji:'🦆', rounds:[2,3,4] },
    { name:'晨露#1436', number:8, role:'雄鸡', emoji:'🐓', rounds:[1,2,3] },
  ];
  const total = player => player.rounds.reduce((sum, score) => sum + score, 0);
  const personName = player => player.special ? effect.nameMarkup(player.name) : player.name;
  function people() {
    const result = examples.map((player, index) => ({...player, name:index === 0 && kind === 'god' ? '星河#2486' : player.name,
      special:index === 0 && kind === 'player', kind:'player'}));
    result.push({ name:kind === 'god' ? name : '观星者#5723', kind:'god', special:kind === 'god', role:'上帝', emoji:'✦', rounds:kind === 'god' ? [10,8,10.5] : [5,6,9] });
    return result.sort((a,b) => total(b) - total(a));
  }
  function seatsMarkup() {
    return examples.map((player,index) => {
      const special = index === 0;
      return `<article class="seat-card occupied${special && isMe ? ' is-me' : ''}${special ? ' dimensional-identity' : ''}">${special ? effect.ornamentMarkup('seat') : ''}<div class="seat-top"><span class="seat-label">SEAT ${String(index + 1).padStart(2,'0')}</span>${special && isMe ? '<span class="tag gold-tag">我</span>' : ''}</div><div class="player-name-row"><h3 class="player-name">${special ? effect.nameMarkup(name) : player.name}</h3></div><span class="seat-state">${special && isMe ? '你已入座' : '已有选手登记'}</span><div class="seat-actions"><button class="button ${special && isMe ? 'subtle' : 'outline'} small" type="button" data-preview-seat-action>${special && isMe ? '离场' : '互换座位'}</button></div></article>`;
    }).join('');
  }
  function liveMarkup() {
    return `<aside class="panel scoreboard"><div class="panel-heading"><h2>积分榜</h2><span class="tag">累计积分</span></div><p class="scoreboard-meta">已完成 3 局 · BO5</p><ol class="leaderboard">${people().map((player,index) => `<li class="${player.kind === 'god' ? 'is-god ' : ''}${player.special ? 'dimensional-identity' : ''}">${player.special ? effect.ornamentMarkup('leaderboard') : ''}<span class="leader-rank">${String(index + 1).padStart(2,'0')}</span><div><strong>${personName(player)}</strong><small>${player.kind === 'god' ? '角色：上帝 · 共生云上鹿' : '序号 ' + player.number}</small><small class="standing-tiebreak">最高 ${Math.max(...player.rounds)} · 末局 ${player.rounds.at(-1)}</small></div><b>${total(player)}</b></li>`).join('')}</ol></aside>`;
  }
  function nameCell(player) {
    return `${player.special ? `<span class="dimensional-row-surface" aria-hidden="true">${effect.ornamentMarkup('table')}</span>` : ''}<div class="history-person"><strong>${personName(player)}</strong>${player.kind === 'god' ? '<small class="god-history-label">上帝 · 共生</small>' : ''}</div>`;
  }
  function finalMarkup() {
    const sorted = roundView ? [...people()].sort((a,b) => b.rounds[2] - a.rounds[2]) : people();
    const rows = sorted.map((player,index) => `<tr class="${index < 3 ? 'history-podium-row history-podium-' + (index + 1) : ''}${player.kind === 'god' ? ' god-history-row' : ''}${player.special ? ' dimensional-identity dimensional-history-row' : ''}"><td class="history-place-column"><span class="history-place">${String(index + 1).padStart(2,'0')}</span></td><th scope="row">${nameCell(player)}</th>${roundView ? `<td class="history-round-cell"><div class="history-round-result"><strong class="history-round-score">${player.rounds[2]}</strong><span class="round-animal${player.kind === 'god' ? ' is-god' : ''}">${player.emoji} ${player.role}</span></div></td><td class="delta positive">+${player.special ? '2.5' : '1'}</td>` : player.rounds.map((score,index) => `<td class="history-round-cell"><div class="history-round-result"><strong class="history-round-score">${score}</strong><span class="round-animal${player.kind === 'god' ? ' is-god' : ''}">${player.kind === 'god' ? '✦ 共生' : index === 2 ? player.emoji + ' ' + player.role : ['🦌 小鹿','🦉 猫头鹰'][index]}</span></div></td>`).join('')}<td class="score-total">${roundView ? player.rounds[2] : total(player)}</td></tr>`).join('');
    return `<table class="history-table history-totals-table" style="--history-round-count:${roundView ? 1 : 3}"><colgroup><col class="history-col-place"><col class="history-col-player">${roundView ? '<col class="history-col-round"><col class="history-col-round">' : '<col class="history-col-round"><col class="history-col-round"><col class="history-col-round">'}<col class="history-col-total"></colgroup><thead><tr><th scope="col">名次</th><th scope="col">${roundView ? '选手 / 动物' : '选手'}</th>${roundView ? '<th scope="col">本局得分</th><th scope="col">技能加分</th>' : '<th scope="col">第 1 局</th><th scope="col">第 2 局</th><th scope="col">第 3 局</th>'}<th scope="col">${roundView ? '本局积分' : '总积分'}</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function championMarkup() {
    const winner = people()[0];
    return `<section class="champion-panel dimensional-identity">${effect.ornamentMarkup('champion')}<p class="eyebrow">THE FINAL STANDINGS</p><span class="champion-label">本次胜利者${winner.kind === 'god' ? ' · 上帝' : ''}</span><h2 class="champion-name">${effect.nameMarkup(name)}</h2><p class="champion-score">${total(winner)}<span>总积分</span></p><p>完成 3 局 · 每一分，都是本局的故事。</p></section>`;
  }
  function render() {
    $('preview-seats').innerHTML = seatsMarkup();
    $('preview-live').innerHTML = liveMarkup();
    $('preview-final').innerHTML = finalMarkup();
    for (const row of $('preview-final').querySelectorAll?.('tbody tr') || []) {
      if (row.querySelector('.dimensional-name')) {
        effect.decorateHistoryRow(row);
        effect.updateOrbitCount(row, 'table');
      }
    }
    $('preview-champion').innerHTML = championMarkup();
    if (typeof $('preview-seats').querySelector === 'function') {
      effect.updateOrbitCount($('preview-seats').querySelector('.dimensional-identity'), 'seat');
      effect.updateOrbitCount($('preview-live').querySelector('.dimensional-identity'), 'leaderboard');
      effect.updateOrbitCount($('preview-champion').querySelector('.dimensional-identity'), 'champion');
    }
    $('preview-total').setAttribute('aria-pressed', String(!roundView));
    $('preview-round').setAttribute('aria-pressed', String(roundView));
  }
  function apply() {
    appearance = effect.applySettings(document.body, appearance);
    controls.intensity.value = appearance.intensity;
    controls.period.value = appearance.period;
    controls.palette.value = appearance.palette;
    controls.stars.checked = appearance.stars;
    controls.geometry.checked = appearance.geometry;
    $('preview-intensity-value').textContent = appearance.intensity + '%';
    $('preview-period-value').textContent = appearance.period + ' 秒';
    $('preview-pause').textContent = appearance.paused ? '继续动画' : '暂停动画';
    $('preview-pause').setAttribute('aria-pressed', String(appearance.paused));
  }
  for (const [key,input] of Object.entries(controls)) {
    const update = () => {
      appearance[key] = input.type === 'checkbox' ? input.checked : input.value;
      apply();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }
  $('preview-is-me').checked = isMe;
  $('preview-is-me').addEventListener('change', event => { isMe = event.target.checked; render(); });
  for (const input of document.querySelectorAll('[name="preview-kind"]')) {
    input.checked = input.value === kind;
    input.addEventListener('change', () => { if (input.checked) { kind = input.value; render(); } });
  }
  $('preview-pause').addEventListener('click', () => { appearance.paused = !appearance.paused; apply(); });
  $('preview-reset').addEventListener('click', () => { appearance = {...effect.defaults}; apply(); });
  $('preview-total').addEventListener('click', () => { roundView = false; render(); });
  $('preview-round').addEventListener('click', () => { roundView = true; render(); });
  function message(text) { $('preview-message').hidden = false; $('preview-message').textContent = text; }
  $('preview-seats').addEventListener('click', event => { if (event.target.closest('[data-preview-seat-action]')) message('这是选手框样式预览，座位保持不变。'); });
  $('preview-copy').addEventListener('click', async () => {
    const url = new URL(location.href);
    url.search = new URLSearchParams({glow:String(appearance.intensity),period:String(appearance.period),palette:appearance.palette,
      stars:appearance.stars ? '1' : '0',geometry:appearance.geometry ? '1' : '0',kind,me:isMe ? '1' : '0',theme:document.documentElement.dataset.theme}).toString();
    try { await navigator.clipboard.writeText(url.href); message('已复制，链接包含当前效果设置。'); }
    catch { message('可复制当前地址：' + url.href); }
  });
  document.addEventListener('visibilitychange', () => { document.body.dataset.dimensionBackgrounded = String(document.hidden); });
  if (typeof window !== 'undefined') window.addEventListener('resize', () => {
    for (const row of $('preview-final').querySelectorAll('tbody tr.dimensional-history-row')) {
      effect.decorateHistoryRow(row);
      effect.updateOrbitCount(row, 'table');
    }
    effect.updateOrbitCount($('preview-seats').querySelector('.dimensional-identity'), 'seat');
    effect.updateOrbitCount($('preview-live').querySelector('.dimensional-identity'), 'leaderboard');
    effect.updateOrbitCount($('preview-champion').querySelector('.dimensional-identity'), 'champion');
  });
  effect.installSponsorTooltip($('app'));
  function requestedTheme() {
    if (['light','dark'].includes(search.get('theme')) && document.documentElement.dataset.theme !== search.get('theme')) $('theme-toggle').click();
  }
  if (document.readyState === 'complete') requestedTheme();
  else document.addEventListener('DOMContentLoaded', requestedTheme, { once:true });
  apply();
  render();
})();
