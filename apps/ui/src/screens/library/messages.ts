import type { ScreenMessages } from '../../i18n';

/*
 * Strings of this screen, in every language it has. Keys start with
 * `library.`; they are merged into the one typed catalogue, so use them with
 * `t('library.…')` like any other. Shared strings are in i18n/zh-CN/common.ts.
 */
export const zhCN = {
  'library.title': '片库',
  'library.fewer': '收起',

  'library.follows': '关注',
  'library.follows.filter': '按类型筛选关注',
  'library.follows.filterAll': '全部',
  'library.follows.all': '全部 {n} 个',
  'library.unfollow': '取消关注{name}',
  'library.unfollow.thing': '取消关注{name}',
  'library.follows.removed': '已取消关注{name}',
  'library.follows.removed.thing': '已取消关注{name}',

  'library.favourites': '收藏',
  'library.favourites.all': '全部 {n} 部',
  'library.unfavourite': '取消收藏《{name}》',
  'library.favourites.removed': '已取消收藏《{name}》',

  'library.history': '最近看过',
  'library.history.restart': '从头播放',
  'library.history.remove': '从记录里移除',
  'library.history.removed': '已从记录里移除《{name}》',
  'library.history.earlier': '更早的记录',
  // One action, one confirmation: Settings' 观看记录 › 清除 is to say the same. Both belong in common.ts (`history.clear.*`).
  'library.history.clear': '清除',
  'library.history.clear.label': '清除观看记录',
  'library.history.clear.title': '清除观看记录？',
  'library.history.clear.detail': '{n} 部作品的观看记录和进度会被清除。收藏和关注不受影响。',
  'library.history.clear.detail.one': '1 部作品的观看记录和进度会被清除。收藏和关注不受影响。',
  'library.history.cleared': '已清除观看记录',

  'library.incognito.off': '关闭',

  'library.empty.title': '片库还是空的',
  'library.empty.action': '去找片',
  'library.empty.follows': '还没有关注',
  'library.empty.favourites': '还没有收藏',
  'library.empty.history': '还没有观看记录',
  'library.empty.home': '去首页看看',
} as const;

/** English. Missing keys fall back to zh-CN. */
export const en: ScreenMessages<typeof zhCN> = {
  'library.title': 'Library',
  'library.fewer': 'Show fewer',

  'library.follows': 'Following',
  'library.follows.filter': 'Filter follows by type',
  'library.follows.filterAll': 'All',
  'library.follows.all': 'All {n}',
  'library.unfollow': 'Unfollow {name}',
  'library.unfollow.thing': 'Unfollow {name}',
  'library.follows.removed': 'Unfollowed {name}',
  'library.follows.removed.thing': 'Unfollowed {name}',

  'library.favourites': 'Saved',
  'library.favourites.all': 'All {n}',
  'library.unfavourite': 'Remove “{name}” from saved',
  'library.favourites.removed': 'Removed “{name}” from saved',

  'library.history': 'Recently watched',
  'library.history.restart': 'Play from the start',
  'library.history.remove': 'Remove from history',
  'library.history.removed': 'Removed “{name}” from history',
  'library.history.earlier': 'Earlier',
  'library.history.clear': 'Clear',
  'library.history.clear.label': 'Clear watch history',
  'library.history.clear.title': 'Clear watch history?',
  'library.history.clear.detail':
    'The watch history and progress of {n} titles will be cleared. Saved titles and follows stay.',
  'library.history.clear.detail.one':
    'The watch history and progress of 1 title will be cleared. Saved titles and follows stay.',
  'library.history.cleared': 'Watch history cleared',

  'library.incognito.off': 'Turn off',

  'library.empty.title': 'Nothing here yet',
  'library.empty.action': 'Find something',
  'library.empty.follows': 'Not following anyone yet',
  'library.empty.favourites': 'Nothing saved yet',
  'library.empty.history': 'Nothing watched yet',
  'library.empty.home': 'Go to Home',
};

export const es: ScreenMessages<typeof zhCN> = {
  'library.title': 'Biblioteca',
  'library.fewer': 'Mostrar menos',

  'library.follows': 'Siguiendo',
  'library.follows.filter': 'Filtrar seguidos por tipo',
  'library.follows.filterAll': 'Todo',
  'library.follows.all': 'Todos ({n})',
  'library.unfollow': 'Dejar de seguir a {name}',
  'library.unfollow.thing': 'Dejar de seguir {name}',
  'library.follows.removed': 'Dejaste de seguir a {name}',
  'library.follows.removed.thing': 'Dejaste de seguir {name}',

  'library.favourites': 'Guardados',
  'library.favourites.all': 'Todos ({n})',
  'library.unfavourite': 'Quitar «{name}» de guardados',
  'library.favourites.removed': 'Se quitó «{name}» de guardados',

  'library.history': 'Visto recientemente',
  'library.history.restart': 'Reproducir desde el principio',
  'library.history.remove': 'Quitar del historial',
  'library.history.removed': 'Se quitó «{name}» del historial',
  'library.history.earlier': 'Anteriores',
  'library.history.clear': 'Limpiar',
  'library.history.clear.label': 'Borrar historial de reproducción',
  'library.history.clear.title': '¿Borrar el historial de reproducción?',
  'library.history.clear.detail':
    'Se borrarán el historial y el progreso de {n} títulos. Tus guardados y seguidos se conservan.',
  'library.history.clear.detail.one':
    'Se borrarán el historial y el progreso de 1 título. Tus guardados y seguidos se conservan.',
  'library.history.cleared': 'Historial de reproducción borrado',

  'library.incognito.off': 'Desactivar',

  'library.empty.title': 'Tu biblioteca está vacía',
  'library.empty.action': 'Buscar',
  'library.empty.follows': 'Aún no sigues a nadie',
  'library.empty.favourites': 'Aún no hay guardados',
  'library.empty.history': 'Aún no has visto nada',
  'library.empty.home': 'Ir al inicio',
};
