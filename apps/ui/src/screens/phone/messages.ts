import type { ScreenMessages } from '../../i18n';

/*
 * Strings of this screen, in every language it has. Keys start with
 * `phone.`; they are merged into the one typed catalogue, so use them with
 * `t('phone.…')` like any other. Shared strings are in i18n/zh-CN/common.ts.
 */
export const zhCN = {
  'phone.title': '手机访问',
  'phone.unavailable': '手机访问暂不可用',

  'phone.lan': '允许家庭网络里的设备访问',
  'phone.step.wifi': '手机连上这台电脑所在的 Wi-Fi',
  'phone.step.scan': '用手机相机扫二维码',
  'phone.step.allow': '回到这里，点“允许”',
  'phone.step.keep': '在手机浏览器里把 JFox 添加到主屏幕',
  'phone.address': '或者在手机浏览器里输入',
  'phone.address.label': '在手机上输入的地址',
  'phone.offline': '这台电脑没有连上网络',

  'phone.pending': '等待允许',
  'phone.devices': '已配对的设备',
  'phone.devices.none': '还没有配对的设备',
  /* `when` comes spaced for what follows it (`spaceBefore`): 刚刚扫码, 今天 21:40 用过, 刚刚允许. */
  'phone.device.requested': '{when}扫码',
  'phone.device.lastSeen': '{when}用过',
  'phone.device.approved': '{when}允许',
  'phone.device.never': '还没用过',
  'phone.device.this': '本机',
  'phone.device.allow': '允许',
  'phone.device.decline': '拒绝',
  'phone.device.allowNamed': '允许“{name}”',
  'phone.device.declineNamed': '拒绝“{name}”',
  'phone.device.removeNamed': '移除“{name}”',

  'phone.allowed': '“{name}”可以访问了',
  'phone.declined': '已拒绝“{name}”',
  'phone.removed': '已移除“{name}”',
  'phone.failed': '没有成功，请再试一次',
  'phone.remove.title': '移除“{name}”？',
  'phone.remove.detail': '它会马上断开，重新扫码才能再用。',

  'phone.add': '添加设备',
  'phone.remote.step.open': '打开电脑上的 JFox，进入“手机访问”',
  'phone.remote.step.scan': '用要添加的设备扫二维码',
  'phone.remote.step.allow': '在电脑上点“允许”',
} as const;

/** English. Missing keys fall back to zh-CN. */
export const en: ScreenMessages<typeof zhCN> = {
  'phone.title': 'Phone access',
  'phone.unavailable': 'Phone access isn’t available yet',

  'phone.lan': 'Allow devices on the home network',
  'phone.step.wifi': 'Join the Wi-Fi this computer is on',
  'phone.step.scan': 'Scan the code with the phone’s camera',
  'phone.step.allow': 'Come back here and choose Allow',
  'phone.step.keep': 'In the phone’s browser, add JFox to the Home Screen',
  'phone.address': 'Or type this in the phone’s browser',
  'phone.address.label': 'Address to type on the phone',
  'phone.offline': 'This computer is not on a network',

  'phone.pending': 'Waiting to be allowed',
  'phone.devices': 'Paired devices',
  'phone.devices.none': 'No paired devices yet',
  'phone.device.requested': 'Scanned {when}',
  'phone.device.lastSeen': 'Last used: {when}',
  'phone.device.approved': 'Allowed {when}',
  'phone.device.never': 'Not used yet',
  'phone.device.this': 'This device',
  'phone.device.allow': 'Allow',
  'phone.device.decline': 'Decline',
  'phone.device.allowNamed': 'Allow “{name}”',
  'phone.device.declineNamed': 'Decline “{name}”',
  'phone.device.removeNamed': 'Remove “{name}”',

  'phone.allowed': '“{name}” can connect now',
  'phone.declined': 'Declined “{name}”',
  'phone.removed': 'Removed “{name}”',
  'phone.failed': 'That did not work. Try again.',
  'phone.remove.title': 'Remove “{name}”?',
  'phone.remove.detail': 'It disconnects at once and has to scan the code again.',

  'phone.add': 'Add a device',
  'phone.remote.step.open': 'Open JFox on the computer and go to Phone access',
  'phone.remote.step.scan': 'Scan the code with the device to add',
  'phone.remote.step.allow': 'Choose Allow on the computer',
};

export const es: ScreenMessages<typeof zhCN> = {
  'phone.title': 'Acceso móvil',
  'phone.unavailable': 'El acceso móvil aún no está disponible',

  'phone.lan': 'Permitir dispositivos en la red local',
  'phone.step.wifi': 'Conecta el móvil al mismo Wi-Fi que este ordenador',
  'phone.step.scan': 'Escanea el código QR con la cámara del móvil',
  'phone.step.allow': 'Vuelve aquí y pulsa Permitir',
  'phone.step.keep': 'En el navegador del móvil, añade JFox a la pantalla de inicio',
  'phone.address': 'O escribe esta dirección en el navegador del móvil',
  'phone.address.label': 'Dirección para escribir en el móvil',
  'phone.offline': 'Este ordenador no está conectado a ninguna red',

  'phone.pending': 'Esperando aprobación',
  'phone.devices': 'Dispositivos vinculados',
  'phone.devices.none': 'Aún no hay dispositivos vinculados',
  'phone.device.requested': 'Escaneado {when}',
  'phone.device.lastSeen': 'Último uso: {when}',
  'phone.device.approved': 'Permitido {when}',
  'phone.device.never': 'Aún sin usar',
  'phone.device.this': 'Este dispositivo',
  'phone.device.allow': 'Permitir',
  'phone.device.decline': 'Rechazar',
  'phone.device.allowNamed': 'Permitir «{name}»',
  'phone.device.declineNamed': 'Rechazar «{name}»',
  'phone.device.removeNamed': 'Quitar «{name}»',

  'phone.allowed': '«{name}» ya puede conectarse',
  'phone.declined': 'Se rechazó «{name}»',
  'phone.removed': 'Se quitó «{name}»',
  'phone.failed': 'No se pudo completar. Inténtalo de nuevo.',
  'phone.remove.title': '¿Quitar «{name}»?',
  'phone.remove.detail': 'Se desconectará al instante y tendrá que volver a escanear el código.',

  'phone.add': 'Añadir dispositivo',
  'phone.remote.step.open': 'Abre JFox en el ordenador y ve a Acceso móvil',
  'phone.remote.step.scan': 'Escanea el código con el dispositivo que quieras añadir',
  'phone.remote.step.allow': 'Pulsa Permitir en el ordenador',
};
