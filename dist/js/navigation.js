(() => {
  'use strict';
  const label = document.getElementById('remembered-identity-label');
  if (!label) return;
  function read(name) {
    const cookie = document.cookie.split('; ').find(value => value.startsWith(name + '='));
    try { return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : ''; }
    catch { return ''; }
  }
  function update() {
    const name = read('zoo_display_name').trim(), role = read('zoo_display_role');
    const valid = name && [...name].length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name) && ['player', 'judge'].includes(role);
    label.textContent = valid ? `${name} · ${role === 'judge' ? '裁判' : '选手'}` : '尚未选择身份';
    label.title = valid ? '点击切换身份' : '点击选择身份';
    label.setAttribute('aria-label', `${label.textContent}，${label.title}`);
  }
  update();
  addEventListener('pageshow', update);
})();
