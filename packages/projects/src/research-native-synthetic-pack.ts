import { inspectJson } from '../../contracts/src/json.ts';
import { canonicalPackJson, packBounds, validatePackManifest } from '../../data/src/pack.ts';
import { ResearchPackageError, researchPackageLimits, type ResearchPackageHash } from './research-package.ts';
import type { PinnedPack } from './store.ts';

// The one reviewed first-party synthetic snapshot. A source label alone does
// not authorize an arbitrary pack or any of the external real-pack sources.
const reviewed: PinnedPack = Object.freeze({
  id: 'crystal:synthetic:curated-v1',
  version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
  manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec',
});
const format = 'crystal-native-synthetic-pack/v1';
export interface NativeSyntheticPackBundle {
  format: typeof format;
  manifest: string;
  shards: { path: string; text: string }[];
}
const encoder = new TextEncoder();
function reject(): never { throw new ResearchPackageError('VALIDATION_FAILED'); }
function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
export function isNativeSyntheticPackBundle(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && (value as Record<string, unknown>).format === format);
}
export function isReviewedSyntheticPack(pack: Pick<PinnedPack, 'id' | 'version'>): boolean {
  return pack.id === reviewed.id && pack.version === reviewed.version;
}
export function isReviewedSyntheticPackPin(pack: PinnedPack): boolean {
  return isReviewedSyntheticPack(pack) && pack.manifestSHA256 === reviewed.manifestSHA256;
}
function canonicalText(text: unknown, limit: number): { text: string; value: unknown; bytes: number } {
  if (typeof text !== 'string' || text.length > limit) reject();
  const bytes = encoder.encode(text).length;
  if (bytes > limit) reject();
  const value: unknown = JSON.parse(text);
  if (canonicalPackJson(value) !== text) reject();
  return { text, value, bytes };
}

/** Verify inert UTF-8 source bytes against the native manifest and every shard.
 * The package entry hashes the entire serialized bundle separately. This does
 * not open the catalogue, validate scientific meaning, or grant replay rights.
 */
export async function verifyNativeSyntheticPackBundle(value: unknown, expected: PinnedPack,
  hashText: ResearchPackageHash): Promise<NativeSyntheticPackBundle> {
  try {
    inspectJson(value, { maxBytes: researchPackageLimits.bytes, maxDepth: 8, maxNodes: 2048,
      maxArrayLength: packBounds.shards, maxProperties: 8 });
    if (!fields(value, ['format', 'manifest', 'shards']) || value.format !== format
      || !isReviewedSyntheticPack(expected) || expected.manifestSHA256 !== reviewed.manifestSHA256
      || !Array.isArray(value.shards)) reject();
    const source = canonicalText(value.manifest, packBounds.manifestBytes);
    const manifest = validatePackManifest(source.value);
    if (manifest.id !== expected.id || manifest.version !== expected.version || manifest.content !== 'synthetic'
      || await hashText(source.text) !== expected.manifestSHA256
      || manifest.sources.length !== 2 || !manifest.sources.every(item => item.license === 'MIT')
      || !['firstparty:synthetic-studies', 'firstparty:synthetic-pellet-values'].every(id => manifest.sources.some(item => item.id === id))
      || value.shards.length !== manifest.shards.length) reject();
    const shards: NativeSyntheticPackBundle['shards'] = [];
    for (let i = 0; i < manifest.shards.length; i++) {
      const supplied: unknown = value.shards[i], descriptor = manifest.shards[i];
      if (!fields(supplied, ['path', 'text']) || supplied.path !== descriptor.path) reject();
      const shard = canonicalText(supplied.text, packBounds.shardBytes);
      if (shard.bytes !== descriptor.bytes || await hashText(shard.text) !== descriptor.sha256
        || !Array.isArray(shard.value) || shard.value.length !== descriptor.records) reject();
      const ids = new Set<string>();
      for (const row of shard.value) {
        if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string'
          || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/u.test(row.id) || ids.has(row.id)) reject();
        ids.add(row.id);
      }
      shards.push({ path: descriptor.path, text: shard.text });
    }
    return { format, manifest: source.text, shards };
  } catch (error) {
    if (error instanceof ResearchPackageError) throw error;
    return reject();
  }
}
