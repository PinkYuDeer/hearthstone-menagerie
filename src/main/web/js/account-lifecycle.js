(() => {
  'use strict';
  function create({getAccount, isPublic, post, onOpen = () => {}, onRenamed}) {
    const $ = id => globalThis.ZooProfilePanels?.get(id) || document.getElementById(id);
    if (!$('account-rename-toggle') || !$('account-delete-toggle')) return null;
    let owner = '', panel = '', busy = false, hideSignature = false;
    const forms = [$('account-rename-form'), $('account-delete-form')];
    const controls = ['rename-toggle','delete-toggle','rename-save','rename-back','delete-continue','delete-back','delete-save','delete-previous'];
    const allowed = () => !isPublic() && Boolean(getAccount()?.id);
    function message(text = '', kind = 'error') {
      const node = $('account-lifecycle-message');
      node.textContent = text; node.dataset.kind = kind; node.hidden = !text;
    }
    function clearPasswords() {
      forms.forEach(form => { form.elements.currentPassword.value = ''; });
    }
    function close() {
      if (busy) return;
      forms.forEach(form => form.reset());
      $('account-delete-hide-signature').checked = false;
      $('account-delete-intro').hidden = false; $('account-delete-form').hidden = true;
      $('account-rename-panel').hidden = true; $('account-delete-panel').hidden = true;
      $('account-details-panel').hidden = false;
      $('account-rename-toggle').setAttribute('aria-expanded', 'false');
      $('account-delete-toggle').setAttribute('aria-expanded', 'false');
      owner = ''; panel = ''; hideSignature = false; message();
    }
    function open(next) {
      if (busy || !allowed()) return;
      close(); onOpen();
      if (getAccount().passwordSetupRequired) { message('请先设置登录密码，再进行此操作。'); return; }
      owner = getAccount().id; panel = next;
      $('account-details-panel').hidden = true;
      $('account-' + next + '-panel').hidden = false;
      $('account-' + next + '-toggle').setAttribute('aria-expanded', 'true');
      if (next === 'rename') { $('account-rename-form').elements.name.value = getAccount().name; $('account-rename-form').elements.name.focus(); }
      else $('account-delete-hide-signature').focus();
    }
    function currentOwner() {
      if (!allowed() || getAccount().id !== owner) { clearPasswords(); message('当前账户已变化，请重新打开此操作。'); return false; }
      return true;
    }
    function setBusy(value) {
      busy = value;
      controls.forEach(id => { $('account-' + id).disabled = value; });
      forms.forEach(form => { for (const field of form.elements) field.disabled = value; });
      $('account-delete-hide-signature').disabled = value;
    }
    function cancel(toggle) { close(); $('account-' + toggle + '-toggle').focus(); }
    $('account-rename-toggle').addEventListener('click', () => open('rename'));
    $('account-delete-toggle').addEventListener('click', () => open('delete'));
    $('account-rename-back').addEventListener('click', () => { if (!busy) cancel('rename'); });
    $('account-delete-back').addEventListener('click', () => { if (!busy) cancel('delete'); });
    $('account-delete-continue').addEventListener('click', () => {
      if (busy || panel !== 'delete' || !currentOwner()) return;
      hideSignature = $('account-delete-hide-signature').checked;
      $('account-delete-signature-summary').textContent = hideSignature ? '所有保留记录中的署名将显示为“已注销账号”。' : '保留记录中的署名保持原样显示。';
      $('account-delete-intro').hidden = true; $('account-delete-form').hidden = false;
      message(); $('account-delete-form').elements.currentPassword.focus();
    });
    $('account-delete-previous').addEventListener('click', () => {
      if (busy) return;
      $('account-delete-form').reset(); $('account-delete-form').hidden = true;
      $('account-delete-intro').hidden = false; message(); $('account-delete-continue').focus();
    });
    $('account-rename-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || panel !== 'rename' || !currentOwner()) return;
      const form = event.currentTarget, name = form.elements.name.value.trim();
      if (!/^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name) || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) {
        message('请输入完整战网 ID（名称#数字），最多 24 个字符。'); form.elements.name.focus(); return;
      }
      if (!form.elements.currentPassword.value) { message('请输入当前密码。'); form.elements.currentPassword.focus(); return; }
      const body = {name, currentPassword:form.elements.currentPassword.value, expectedAccountId:owner};
      setBusy(true); message('正在更新战网 ID…', 'success');
      try {
        const data = await post('/api/account/rename', body);
        clearPasswords(); if (!currentOwner()) return;
        if (!data.account) throw new Error('未能读取更新后的账户，请刷新页面。');
        onRenamed(data);
      } catch (error) { clearPasswords(); message(error.message || '改名未完成，请稍后重试。'); }
      finally { setBusy(false); }
    });
    $('account-delete-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || panel !== 'delete' || $('account-delete-form').hidden || !currentOwner()) return;
      const form = event.currentTarget;
      if (!form.elements.currentPassword.value) { message('请输入当前密码以确认注销。'); form.elements.currentPassword.focus(); return; }
      const body = {currentPassword:form.elements.currentPassword.value, hideSignature, confirmation:'注销账户', expectedAccountId:owner};
      setBusy(true); message('正在注销账户…', 'success');
      try {
        await post('/api/account/delete', body); clearPasswords();
        if (!currentOwner()) return;
        forms.forEach(item => item.reset());
        location.replace('/auth');
      } catch (error) { clearPasswords(); message(error.message || '注销未完成，请稍后重试。'); }
      finally { setBusy(false); }
    });
    globalThis.addEventListener?.('pagehide', clearPasswords);
    globalThis.addEventListener?.('hashchange', () => { if (location.hash !== '#account') { clearPasswords(); close(); } });
    close();
    return {close};
  }
  globalThis.ZooAccountLifecycle = Object.freeze({create});
})();
