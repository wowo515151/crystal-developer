import { canonical } from '../../imports/src/json.ts';
import type { ChainNodeState } from './chain-executor.ts';

/** Internal process-local storage. The owning Chain A executor never exposes its
 * instance or accepts entries from imported projects. Bounds include the key
 * and canonical serialized result, not a claim about JavaScript heap size. */
export function createChainAResultCache(maxEntries: number, maxBytes: number) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 64 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1048576) {
    throw Object.assign(new RangeError('Invalid Chain A cache bounds'), { code: 'RESOURCE_LIMIT' });
  }
  const entries = new Map<string, { result: ChainNodeState; bytes: number }>();
  let bytes = 0, hits = 0, misses = 0, evictions = 0, generation = 0;
  const encoder = new TextEncoder();
  return {
    get(key: string): ChainNodeState | undefined {
      const entry = entries.get(key);
      if (!entry) { misses++; return undefined; }
      hits++;
      entries.delete(key); entries.set(key, entry);
      return entry.result;
    },
    put(key: string, result: ChainNodeState): void {
      if (result.status !== 'succeeded' || !result.artifact || result.receipt === undefined) return;
      const size = encoder.encode(key + canonical(result)).byteLength;
      if (size > maxBytes) return;
      const previous = entries.get(key);
      if (previous) { bytes -= previous.bytes; entries.delete(key); }
      while (entries.size >= maxEntries || bytes + size > maxBytes) {
        const oldest = entries.keys().next().value as string;
        bytes -= entries.get(oldest)!.bytes; entries.delete(oldest); evictions++;
      }
      entries.set(key, { result, bytes: size }); bytes += size;
    },
    snapshot() { return Object.freeze({ entries: entries.size, bytes, hits, misses, evictions }); },
    generation() { return generation; },
    clear() { entries.clear(); bytes = 0; generation++; },
  };
}
