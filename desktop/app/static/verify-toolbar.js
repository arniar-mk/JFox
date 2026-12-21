'use strict';

(() => {
  const bridge = window.jfoxToolbar;
  if (!bridge) return;
  const badge = document.getElementById('badge');
  const origin = document.getElementById('origin');
  const message = document.getElementById('message');
  const doneButton = document.getElementById('done');
  const cancelButton = document.getElementById('cancel');

  let currentPurpose = 'verification';

  const render = (state) => {
    if (!state || typeof state !== 'object') return;
    currentPurpose = state.purpose === 'login' ? 'login' : 'verification';
    badge.textContent = currentPurpose === 'login' ? '站点登录' : '站点验证';
    origin.textContent = typeof state.origin === 'string' && state.origin ? state.origin : '正在加载…';
    message.textContent = typeof state.message === 'string' ? state.message : '';
    const busy = state.busy === true;
    doneButton.disabled = busy;
    doneButton.textContent = busy ? '正在检查…' : currentPurpose === 'login' ? '完成登录' : '完成验证';
  };

  doneButton.addEventListener('click', () => bridge.done());
  cancelButton.addEventListener('click', () => bridge.cancel());
  bridge.onState(render);
})();
