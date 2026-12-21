import { describe, expect, it } from 'vitest';
import { canRetryImageUrl, imageRetryUrl } from './cover';

describe('canRetryImageUrl', () => {
  it('allows relative and http(s) URLs only', () => {
    expect(canRetryImageUrl('/api/v1/jfox/covers/SNOS-458')).toBe(true);
    expect(canRetryImageUrl('https://d.surrit.com/snos-458/cover-t.jpg')).toBe(true);
    expect(canRetryImageUrl('http://127.0.0.1:5173/api/v1/media/direct/abc')).toBe(true);
    expect(canRetryImageUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(canRetryImageUrl('blob:https://example.com/1234')).toBe(false);
  });
});

describe('imageRetryUrl', () => {
  it('returns the URL unchanged on attempt 0 or for non-retryable schemes', () => {
    expect(imageRetryUrl('/api/v1/jfox/covers/SNOS-458', 0)).toBe('/api/v1/jfox/covers/SNOS-458');
    expect(imageRetryUrl('data:image/png;base64,AAAA', 1)).toBe('data:image/png;base64,AAAA');
    expect(imageRetryUrl('blob:https://example.com/1234', 2)).toBe('blob:https://example.com/1234');
  });

  it('appends attempt with ? or & before any hash fragment', () => {
    expect(imageRetryUrl('/api/v1/jfox/covers/SNOS-458', 1)).toBe('/api/v1/jfox/covers/SNOS-458?attempt=1');
    expect(imageRetryUrl('https://d.surrit.com/a.jpg?foo=bar', 2)).toBe('https://d.surrit.com/a.jpg?foo=bar&attempt=2');
    expect(imageRetryUrl('/api/v1/jfox/covers/SNOS-458#top', 1)).toBe('/api/v1/jfox/covers/SNOS-458?attempt=1#top');
    expect(imageRetryUrl('https://d.surrit.com/a.jpg?foo=bar#top', 2)).toBe(
      'https://d.surrit.com/a.jpg?foo=bar&attempt=2#top',
    );
  });
});
