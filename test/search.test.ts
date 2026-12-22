import { describe, expect, it } from 'vitest';
import { searchMemories } from '../src/search';

const ids = (queries: string[], limit = 8) => searchMemories(queries, limit).map(({ id }) => id);

describe('searchMemories', () => {
  it('merges several queries without repeating a memory', () => {
    const found = ids(['forno', 'forno elétrico', 'argila']);
    expect(found).toContain('mem-002');
    expect(found).toContain('mem-008');
    expect(new Set(found).size).toBe(found.length);
  });

  it('matches singular and plural, and respects the limit', () => {
    expect(ids(['projetos']).sort()).toEqual(['mem-001', 'mem-006']);
    expect(ids(['projetos'], 1)).toHaveLength(1);
  });

  it('returns nothing for stopwords or unknown words', () => {
    expect(ids(['de para com'])).toEqual([]);
    expect(ids(['astronauta'])).toEqual([]);
  });

  it('cuts the snippet around the match', () => {
    const [hit] = searchMemories(['curadora'], 1);
    expect(hit?.snippet).toContain('curadora');
    expect(hit?.snippet.length).toBeLessThanOrEqual(182);
  });
});
