import { afterEach, expect, it } from 'vitest';
import { formatAgo } from './format';
import { setLocale } from './index';

afterEach(() => setLocale('zh-CN'));

const now = new Date(2026, 11, 13, 22, 0).getTime();
const ago = (minutes: number) => formatAgo(new Date(now - minutes * 60_000).toISOString(), now);

it('is written as it reads inside a line: only a month has a capital', () => {
  const day = 24 * 60;
  setLocale('en');
  expect([0, 12, 180, day, 4 * day, 9 * day].map(ago)).toEqual([
    'just now',
    '12 min ago',
    '3 h ago',
    'yesterday',
    '4 days ago',
    'Dec 4',
  ]);
  setLocale('es');
  expect([0, 12, 180, day, 4 * day].map(ago)).toEqual([
    'ahora mismo',
    'hace 12 min',
    'hace 3 h',
    'ayer',
    'hace 4 días',
  ]);
});
