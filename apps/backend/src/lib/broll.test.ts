import { describe, it, expect } from 'vitest';
import { keywordsFromScript, fetchBroll } from './broll.js';

describe('keywordsFromScript', () => {
  it('drops stopwords and short words, keeps salient terms', () => {
    const kws = keywordsFromScript('You will love this because the webinar funnel converts leads into buyers');
    expect(kws).not.toContain('you');
    expect(kws).not.toContain('the');
    expect(kws).toContain('webinar');
    expect(kws).toContain('funnel');
  });

  it('ranks recurring words first', () => {
    const kws = keywordsFromScript('coaching coaching coaching students learn fast', 2);
    expect(kws[0]).toBe('coaching');
  });

  it('caps the number of keywords', () => {
    const kws = keywordsFromScript('alpha bravo charlie delta echo foxtrot golf hotel india', 3);
    expect(kws).toHaveLength(3);
  });

  it('returns nothing for empty or stopword-only scripts', () => {
    expect(keywordsFromScript('the and for you')).toHaveLength(0);
    expect(keywordsFromScript('')).toHaveLength(0);
  });
});

describe('fetchBroll', () => {
  it('short-circuits to [] with no API key (no network call)', async () => {
    await expect(fetchBroll('webinar funnel leads', null)).resolves.toEqual([]);
  });
});
