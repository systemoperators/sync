import { computeContentHash, upsertWithHash, insertSkipDuplicates, determineAction } from '../src/content-hash.js';

describe('computeContentHash', () => {
  it('produces consistent hash for same data', async () => {
    const hash1 = await computeContentHash({ name: 'test', value: 42 });
    const hash2 = await computeContentHash({ name: 'test', value: 42 });
    expect(hash1).toBe(hash2);
  });

  it('produces same hash regardless of key order', async () => {
    const hash1 = await computeContentHash({ b: 2, a: 1 });
    const hash2 = await computeContentHash({ a: 1, b: 2 });
    expect(hash1).toBe(hash2);
  });

  it('sorts nested object keys', async () => {
    const hash1 = await computeContentHash({ outer: { z: 1, a: 2 } });
    const hash2 = await computeContentHash({ outer: { a: 2, z: 1 } });
    expect(hash1).toBe(hash2);
  });

  it('produces different hashes for different data', async () => {
    const hash1 = await computeContentHash({ name: 'test' });
    const hash2 = await computeContentHash({ name: 'other' });
    expect(hash1).not.toBe(hash2);
  });

  it('returns a 64-character hex string (SHA-256)', async () => {
    const hash = await computeContentHash('hello');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('handles arrays', async () => {
    const hash = await computeContentHash([1, 2, 3]);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('handles null and primitives', async () => {
    expect(await computeContentHash(null)).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeContentHash(42)).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeContentHash(true)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('upsertWithHash', () => {
  it('returns created on successful insert', async () => {
    const result = await upsertWithHash({
      insert: async () => {},
      findExisting: async () => null,
      update: async () => {},
      newHash: 'abc123',
    });
    expect(result).toBe('created');
  });

  it('returns updated when existing has different hash', async () => {
    const updatedIds: string[] = [];
    const result = await upsertWithHash({
      insert: async () => { throw new Error('unique constraint violation'); },
      findExisting: async () => ({ id: 'existing-1', contentHash: 'old-hash' }),
      update: async (id) => { updatedIds.push(id); },
      newHash: 'new-hash',
    });
    expect(result).toBe('updated');
    expect(updatedIds).toEqual(['existing-1']);
  });

  it('returns unchanged when existing has same hash', async () => {
    const result = await upsertWithHash({
      insert: async () => { throw new Error('duplicate key'); },
      findExisting: async () => ({ id: 'existing-1', contentHash: 'same-hash' }),
      update: async () => {},
      newHash: 'same-hash',
    });
    expect(result).toBe('unchanged');
  });

  it('returns unchanged when existing not found after duplicate error', async () => {
    const result = await upsertWithHash({
      insert: async () => { throw new Error('unique constraint'); },
      findExisting: async () => null,
      update: async () => {},
      newHash: 'abc',
    });
    expect(result).toBe('unchanged');
  });

  it('re-throws non-duplicate errors', async () => {
    await expect(
      upsertWithHash({
        insert: async () => { throw new Error('connection failed'); },
        findExisting: async () => null,
        update: async () => {},
        newHash: 'abc',
      }),
    ).rejects.toThrow('connection failed');
  });

  it('handles contentHash being null', async () => {
    const result = await upsertWithHash({
      insert: async () => { throw new Error('duplicate key'); },
      findExisting: async () => ({ id: 'existing-1', contentHash: null }),
      update: async () => {},
      newHash: 'new-hash',
    });
    expect(result).toBe('updated');
  });
});

describe('insertSkipDuplicates', () => {
  it('returns created on successful insert', async () => {
    const result = await insertSkipDuplicates(async () => {});
    expect(result).toBe('created');
  });

  it('returns skipped on duplicate', async () => {
    const result = await insertSkipDuplicates(async () => {
      throw new Error('unique constraint violation');
    });
    expect(result).toBe('skipped');
  });

  it('re-throws non-duplicate errors', async () => {
    await expect(
      insertSkipDuplicates(async () => { throw new Error('connection failed'); }),
    ).rejects.toThrow('connection failed');
  });
});

describe('determineAction', () => {
  it('returns created when no existing record', () => {
    expect(determineAction(null, 'abc')).toBe('created');
    expect(determineAction(undefined, 'abc')).toBe('created');
  });

  it('returns updated when hash differs', () => {
    expect(determineAction({ contentHash: 'old' }, 'new')).toBe('updated');
  });

  it('returns unchanged when hash matches', () => {
    expect(determineAction({ contentHash: 'same' }, 'same')).toBe('unchanged');
  });

  it('returns updated when existing has null hash', () => {
    expect(determineAction({ contentHash: null }, 'new')).toBe('updated');
  });

  it('returns updated when existing has undefined hash', () => {
    expect(determineAction({ contentHash: undefined }, 'new')).toBe('updated');
  });
});
