/**
 * Content hashing and upsert patterns.
 * SHA-256 with sorted keys for deterministic hashing.
 */

import type { UpsertWithHashConfig } from './types.js';

/**
 * JSON replacer that sorts object keys for deterministic serialization.
 */
function sortedReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    return Object.keys(obj)
      .sort()
      .reduce<Record<string, unknown>>((sorted, k) => {
        sorted[k] = obj[k];
        return sorted;
      }, {});
  }
  return value;
}

/**
 * Compute SHA-256 hash of data with sorted keys for determinism.
 * Same input always produces same hash regardless of key order.
 */
export async function computeContentHash(data: unknown): Promise<string> {
  const json = JSON.stringify(data, sortedReplacer);
  const encoded = new TextEncoder().encode(json);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Try insert first, on duplicate check content hash, update if changed.
 * Returns the action taken: 'created', 'updated', or 'unchanged'.
 */
export async function upsertWithHash(
  config: UpsertWithHashConfig,
): Promise<'created' | 'updated' | 'unchanged'> {
  try {
    await config.insert();
    return 'created';
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('unique') || message.includes('duplicate')) {
      const existing = await config.findExisting();
      if (existing && existing.contentHash !== config.newHash) {
        await config.update(existing.id);
        return 'updated';
      }
      return 'unchanged';
    }
    throw err;
  }
}

/**
 * Try insert, skip silently on duplicate constraint violation.
 */
export async function insertSkipDuplicates(
  insertFn: () => Promise<void>,
): Promise<'created' | 'skipped'> {
  try {
    await insertFn();
    return 'created';
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('unique') || message.includes('duplicate')) {
      return 'skipped';
    }
    throw err;
  }
}

/**
 * Determine action based on existence and content hash comparison.
 */
export function determineAction(
  existing: { contentHash?: string | null } | null | undefined,
  newHash: string,
): 'created' | 'updated' | 'unchanged' {
  if (!existing) return 'created';
  if (existing.contentHash !== newHash) return 'updated';
  return 'unchanged';
}
