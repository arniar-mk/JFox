'use strict';

(() => {
  const bridge = window.jfoxToolbar;
  if (!bridge) return;
  const badge = document.getElementById('badge');
  const origin = document.getElementById('origin');
  const message = document.getElementById('message');
  const doneButton = document.getElementById('done');
  const cancelButton = document.getElementById('cancel');

  // In the language of the interface; the main process says which one that is.
  const TEXTS = {
    en: {
      verification: 'Verification',
      login: 'Sign in',
      verified: 'Done',
      signedIn: 'Done',
      busy: 'Checking…',
      cancel: 'Cancel',
      loading: 'Loading…',
      unfinished: 'Not verified yet. Finish on the page first.',
      failed: 'Couldn’t check. Try again.',
    },
    zh: {
      verification: '站点验证',
      login: '站点登录',
      verified: '完成验证',
      signedIn: '完成登录',
      busy: '正在检查…',
      cancel: '取消',
      loading: '正在加载…',
      unfinished: '验证还没有通过，请先在页面里完成',
      failed: '没能检查验证状态，请重试',
    },
    es: {
      verification: 'Verificación',
      login: 'Iniciar sesión',
      verified: 'Listo',
      signedIn: 'Listo',
      busy: 'Comprobando…',
      cancel: 'Cancelar',
      loading: 'Cargando…',
      unfinished: 'Aún no está verificada. Termina primero en la página.',
      failed: 'No se pudo comprobar. Inténtalo de nuevo.',
    },
  };

  const render = (state) => {
    if (!state || typeof state !== 'object') return;
    const language = typeof state.language === 'string' ? state.language.slice(0, 2) : 'en';
    const texts = Object.hasOwn(TEXTS, language) ? TEXTS[language] : TEXTS.en;
    const login = state.purpose === 'login';
    document.documentElement.lang = texts === TEXTS.zh ? 'zh-CN' : texts === TEXTS.es ? 'es' : 'en';
    badge.textContent = login ? texts.login : texts.verification;
    origin.textContent = typeof state.origin === 'string' && state.origin ? state.origin : texts.loading;
    message.textContent = ['unfinished', 'failed'].includes(state.message) ? texts[state.message] : '';
    const busy = state.busy === true;
    doneButton.disabled = busy;
    doneButton.textContent = busy ? texts.busy : login ? texts.signedIn : texts.verified;
    cancelButton.textContent = texts.cancel;
  };

  doneButton.addEventListener('click', () => bridge.done());
  cancelButton.addEventListener('click', () => bridge.cancel());
  bridge.onState(render);
})();
