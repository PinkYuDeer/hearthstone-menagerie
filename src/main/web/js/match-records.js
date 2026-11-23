(() => {
  'use strict';
  // One match card for the profile and the standalone /matches page.
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const signedScore = value => Number(value) > 0 ? '+' + score(value) : score(value);
  const scoreTone = value => Number(value) > 0 ? 'is-positive' : Number(value) < 0 ? 'is-negative' : '';
  function skillMarkup(detail) {
    const list = Array.isArray(detail.skillDetails) ? detail.skillDetails : [];
    if (!list.length) return '<p class="account-muted">本局没有技能加减分。</p>';
    return '<ul class="account-skill-list">' + list.map(item => {
      if (typeof item === 'string') return '<li><span>' + escape(item) + '</span></li>';
      const label = item.label || item.name || item.skillName || item.reason || item.description || '技能积分';
      const points = item.score ?? item.points ?? item.delta ?? item.amount;
      return `<li><span>${escape(label)}${item.description && item.description !== label ? ' · ' + escape(item.description) : ''}</span>${points !== undefined ? `<strong>${escape(signedScore(points))}</strong>` : ''}</li>`;
    }).join('') + '</ul>';
  }
  function matchMarkup(match, animalOnly = false) {
    const statuses = {settlement:'已结算',finished:'已结束',completed:'已结束',ended:'已结束',playing:'进行中',postgame:'局后技能',preparation:'赛前准备',draft:'选角中',seating:'入座中',disbanded:'已解散'};
    const role = match.role === 'judge' ? '裁判' : match.role === 'god' ? '上帝' : '选手';
    const details = Array.isArray(match.details) ? match.details : [];
    const god = match.role === 'god', judge = match.role === 'judge';
    const sum = key => details.reduce((total, detail) => total + (Number.isFinite(Number(detail[key])) ? Number(detail[key]) : 0), 0);
    const scores = details.map(detail => detail.finalScore).filter(value => typeof value === 'number' && Number.isFinite(value));
    const hasScores = !judge && scores.length > 0;
    const metric = (label,value,tone = '') => `<div><dt>${label}</dt><dd${tone ? ` class="${tone}"` : ''}>${escape(value)}</dd></div>`;
    const scoreLabel = judge ? '赛事执裁' : animalOnly ? '该动物积分' : god ? '共生积分' : '累计积分';
    const skillScore = sum('skillScore') + sum('adjustment');
    const scoreGroup = `<div class="account-match-score-group"><div class="account-match-score"><strong>${judge ? '—' : escape(score(match.totalScore))}</strong><span>${scoreLabel}</span></div>${hasScores ? `<dl class="account-match-metrics">${metric(god ? '共生名次' : '名次积分',score(sum('baseScore')))}${metric('技能奖惩',signedScore(skillScore),scoreTone(skillScore))}</dl>` : ''}</div>`;
    const averageGroup = hasScores ? `<div class="account-match-average-group"><dl class="account-match-average">${metric('场均积分',score(sum('finalScore') / scores.length))}</dl><dl class="account-match-metrics">${metric('单局最高',score(Math.max(...scores)))}${metric('单局最低',score(Math.min(...scores)))}</dl></div>` : '';
    const roleBadge = `<span class="account-match-role${god ? ' is-god' : ''}">${god ? '<span aria-hidden="true">✦</span> 上帝 · 共生' : role}</span>`;
    const animals = (Array.isArray(match.animals) ? match.animals : []).map(item => typeof item === 'string' ? item : item.name || item.animal || item.animalKey).filter(Boolean).join('、');
    const reference = match.joinCode || match.roomId;
    const url = reference ? '/arena?r=' + encodeURIComponent(reference) : '';
    return `<details class="account-match${god ? ' account-match-god' : ''}${hasScores ? '' : ' account-match-no-scores'}"><summary><div class="account-match-title"><div class="account-match-name">${roleBadge}<strong>${escape(match.title || '动物园大乱斗')}</strong></div><small>${escape(statuses[match.status] || match.status || '赛事记录')} · ${escape(score(match.rounds))} 局${!animalOnly && match.place ? ' · 总排名' + (match.tied ? '并列' : '') + '第 ' + escape(match.place) + ' 名' : ''}</small></div>${scoreGroup}${averageGroup}</summary><div class="account-match-content"><div class="account-match-actions">${url && match.status !== 'disbanded' ? `<a class="account-button" href="${escape(url)}">查看对局</a>` : ''}${animals ? `<span class="account-muted">${god ? '借用动物' : '使用动物'}：${escape(animals)}</span>` : ''}</div><div class="account-rounds">${details.length ? details.map(detail => `<details class="account-round"><summary><strong>第 ${escape(detail.round)} 局</strong><span>${escape(detail.animal || detail.roleId || '—')}</span><span>${detail.rank ? (god ? '共生者第 ' : '第 ') + escape(detail.rank) + ' 名' : '名次未登记'}</span><strong class="account-round-score">${escape(score(detail.finalScore))} 分</strong></summary><div class="account-round-content"><dl class="account-score-breakdown"><div><dt>${god ? '共生名次积分' : '名次积分'}</dt><dd>${escape(score(detail.baseScore))}</dd></div><div><dt>${god ? '共生技能积分' : '技能积分'}</dt><dd>${escape(signedScore(detail.skillScore))}</dd></div><div><dt>裁判修正</dt><dd>${escape(signedScore(detail.adjustment))}</dd></div></dl>${skillMarkup(detail)}</div></details>`).join('') : '<p class="account-empty">这场比赛暂时没有已结算的单局记录。</p>'}</div></div></details>`;
  }
  globalThis.ZooMatchRecords = Object.freeze({ matchMarkup, skillMarkup });
})();
