// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The page a phone sees until it is allowed in (phone/listener.ts serves it). Opened with
// the code of the computer's screen it asks to be let in, then waits for the answer there.
'use strict';
(() => {
  const TEXTS = {
    zh: {
      pending: ['在电脑上点“允许”', ''],
      none: ['扫描电脑上的二维码', '在 JFox 的“手机访问”里'],
      expired: ['二维码已经过期', '回到电脑上，重新扫一次'],
      declined: ['这次没有被允许', '要再试一次，请重新扫码'],
      later: ['请稍后再试', ''],
      offline: ['连不上电脑', '确认手机和电脑在同一个 Wi-Fi，JFox 也开着'],
      retry: '重试',
    },
    en: {
      pending: ['Choose Allow on the computer', ''],
      none: ['Scan the code on the computer', 'It is in JFox, under Phone access'],
      expired: ['This code has run out', 'Scan the one on the computer again'],
      declined: ['Not allowed this time', 'Scan the code again to ask once more'],
      later: ['Try again in a moment', ''],
      offline: ['Can’t reach the computer', 'Check that both are on the same Wi-Fi and JFox is open'],
      retry: 'Try again',
    },
    es: {
      pending: ['Pulsa Permitir en el ordenador', ''],
      none: ['Escanea el código del ordenador', 'Está en JFox, en Acceso móvil'],
      expired: ['Este código ha caducado', 'Vuelve a escanear el del ordenador'],
      declined: ['Esta vez no se ha permitido', 'Escanea el código de nuevo para volver a pedirlo'],
      later: ['Prueba de nuevo en un momento', ''],
      offline: ['No se puede conectar con el ordenador', 'Comprueba que ambos usan el mismo Wi-Fi y que JFox está abierto'],
      retry: 'Reintentar',
    },
  };
  const language = (navigator.languages || [navigator.language || 'en']).map((tag) => tag.slice(0, 2).toLowerCase()).find((tag) => TEXTS[tag]) || 'en';
  const texts = TEXTS[language];
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : language;

  const byId = (id) => document.getElementById(id);
  const code = (/^\/([a-z0-9]{6})$/i.exec(location.pathname) || [])[1];
  const POLL_MS = 1500;
  /** The device has asked: an answer of `none` from now on is a no. */
  let asked = false;

  const show = (state, name) => {
    document.body.dataset.state = state;
    byId('title').textContent = texts[state][0];
    byId('detail').textContent = state === 'pending' ? name || '' : texts[state][1];
    const retry = byId('retry');
    retry.textContent = texts.retry;
    retry.hidden = state !== 'offline' && state !== 'later';
  };

  const call = async (path, body) => {
    const response = await fetch('/__jfox/pair/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    return response.json();
  };

  // What this phone kept of the user goes with the permission to see it.
  const forget = () => {
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith('jfox.')) localStorage.removeItem(key);
    } catch {
      // Nothing is kept where storage is off.
    }
  };

  const step = async () => {
    try {
      let answer = await call('state');
      if (answer.state === 'none' && code && !asked) answer = await call('ask', { code, touch: navigator.maxTouchPoints > 1 });
      if (answer.state === 'paired') return location.replace('/');
      if (answer.state === 'pending') {
        asked = true;
        show('pending', answer.name);
        return setTimeout(step, POLL_MS);
      }
      forget();
      show(answer.state === 'none' ? (asked ? 'declined' : 'none') : texts[answer.state] ? answer.state : 'later');
    } catch {
      show('offline');
    }
  };

  byId('retry').addEventListener('click', step);
  // A phone that was put away while it waited asks again when it is taken out.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && document.body.dataset.state === 'offline') step();
  });
  step();
})();
