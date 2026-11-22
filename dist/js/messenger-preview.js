(() => {
  'use strict';
  const body = document.body;
  const status = document.getElementById('status');
  const theme = document.getElementById('theme');
  const choices = [...document.querySelectorAll('[data-choice]')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const sample = {id:'messenger_preview', title:'动物园信使', category:'identity', rarity:'epic', earnedAt:'2026-11-22'};
  const container = document.getElementById('card');
  container.innerHTML = globalThis.ZooAchievementRenderer.render({achievements:[sample]}, {publicProfile:true}).identity.html;
  const icon = container.querySelector('.account-identity-icon');
  icon.innerHTML = '<svg viewBox="0 0 120 100" aria-hidden="true"><use class="motif" href="#bird"/></svg>';
  container.querySelector('.account-muted').textContent = '动物园宣发 · 隐藏身份';
  let timer;
  function replay() {
    clearTimeout(timer);
    body.classList.remove('playing');
    const name = choices.find(button => button.dataset.choice === body.dataset.design).querySelector('strong').textContent;
    if (reduced.matches) {
      status.textContent = '当前试样：' + name + ' · 已按系统偏好显示静态效果';
      return;
    }
    void body.offsetWidth;
    body.classList.add('playing');
    status.textContent = '正在播放：' + name;
    timer = setTimeout(() => { body.classList.remove('playing'); status.textContent = '当前试样：' + name; }, 1050);
  }
  for (const button of choices) button.addEventListener('click', () => {
    body.dataset.design = button.dataset.choice;
    for (const option of choices) option.setAttribute('aria-pressed', String(option === button));
    for (const use of document.querySelectorAll('use.motif')) use.setAttribute('href', '#' + button.dataset.choice);
    replay();
  });
  theme.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', String(dark));
  });
  document.getElementById('replay').addEventListener('click', replay);
})();
