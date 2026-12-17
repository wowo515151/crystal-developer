import { fetchPackResource, canonicalPackJson, PackError, packBounds, validatePackManifest, type PackPointer, type PackResponse } from '../../../packages/data/src/pack.ts';
import { isReviewedSyntheticPack, isReviewedSyntheticPackPin, verifyNativeSyntheticPackBundle,
  type NativeSyntheticPackBundle } from '../../../packages/projects/src/research-native-synthetic-pack.ts';
import { researchPackageLimits, validateResearchPackageJSON, type ResearchPackageHash } from '../../../packages/projects/src/research-package.ts';
import type { PinnedPack } from '../../../packages/projects/src/store.ts';

export type SyntheticPackCapture =
  | { readonly status: 'included'; readonly bundle: NativeSyntheticPackBundle }
  | { readonly status: 'not-requested' | 'unavailable' };
type ResourceReader = (url: string, maxBytes: number, signal?: AbortSignal) => Promise<PackResponse>;

function cancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new PackError('CANCELLED', 'Synthetic pack capture cancelled');
}
function invalid(): never { throw new PackError('DATA_CORRUPT', 'Synthetic pack capture identity or content differs'); }

/** Capture original, bounded UTF-8 bytes from the approved native pointer.
 * The caller supplies its validated workbench base, never a URL from a project.
 * The optional reader is the same bounded transport in production.
 */
export async function captureReviewedSyntheticPack(pointer: PackPointer | undefined, baseURL: string,
  allowLoopbackTestOrigin: boolean, packs: readonly PinnedPack[], hashText: ResearchPackageHash,
  signal?: AbortSignal, read: ResourceReader = fetchPackResource, readArchive?: () => Promise<string>): Promise<SyntheticPackCapture> {
  cancelled(signal);
  const matches = packs.filter(isReviewedSyntheticPack);
  if (!matches.length) return { status: 'not-requested' };
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new PackError('CANCELLED', 'Synthetic pack capture stopped'));
    controller.signal.addEventListener('abort', stop, { once: true });
  });
  // The linked signal may fire while no read is pending.
  void stopped.catch(() => {});
  const deadline = setTimeout(abort, 12_000);
  const bounded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, stopped]);
  try {
    const expected = matches[0];
    if (matches.length !== 1 || !isReviewedSyntheticPackPin(expected)) invalid();
    if (readArchive) {
      try {
        const text = await bounded(readArchive());
        cancelled(signal);
        const { manifest } = await bounded(validateResearchPackageJSON(text, hashText));
        const dependencies = manifest.dependencies.filter(item => item.kind === 'data' && item.id === expected.id
          && item.version === expected.version && item.availability === 'included');
        const entry = dependencies.length === 1 && manifest.entries.find(item => item.id === dependencies[0].entryId
          && item.kind === 'dependency' && item.dependencyKind === 'data' && item.availability === 'included');
        if (entry) {
          const bundle = await bounded(verifyNativeSyntheticPackBundle(entry.data, expected, hashText));
          cancelled(signal);
          return { status: 'included', bundle };
        }
      } catch {
        cancelled(signal);
        if (controller.signal.aborted) invalid();
        // An absent or invalid archive grants no payload authority. Try the existing approved pointer.
      }
    }
    if (!pointer
      || pointer.id !== expected.id || pointer.version !== expected.version
      || pointer.manifestSHA256 !== expected.manifestSHA256 || pointer.manifestPath !== 'manifest.json') invalid();
    const site = new URL(baseURL);
    const loopback = allowLoopbackTestOrigin && site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
    if ((!loopback && site.protocol !== 'https:') || site.pathname !== '/crystal-developer/'
      || site.search || site.hash || site.username || site.password
      || pointer.baseURL !== new URL('data-packs/packs/synthetic_' + expected.version + '/', site).href) invalid();
    const base = pointer.baseURL;
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const get = async (url: string, limit: number, digest: string, size?: number): Promise<string> => {
      cancelled(signal);
      const response = await bounded(read(url, limit, controller.signal));
      cancelled(signal);
      if (response.status !== 200 || response.url !== url || response.bytes.length > limit
        || (size !== undefined && response.bytes.length !== size)) invalid();
      const text = decoder.decode(response.bytes);
      if (await bounded(hashText(text)) !== digest) invalid();
      cancelled(signal);
      return text;
    };
    const manifestText = await get(new URL(pointer.manifestPath, base).href, packBounds.manifestBytes, expected.manifestSHA256);
    const manifestValue: unknown = JSON.parse(manifestText);
    if (canonicalPackJson(manifestValue) !== manifestText) invalid();
    const manifest = validatePackManifest(manifestValue);
    if (manifest.id !== expected.id || manifest.version !== expected.version || manifest.content !== 'synthetic'
      || manifest.shards.length !== 6 || manifest.shards.reduce((n, shard) => n + shard.bytes, 0)
        + new TextEncoder().encode(manifestText).length > researchPackageLimits.bytes) invalid();
    const shards: NativeSyntheticPackBundle['shards'] = [];
    for (const shard of manifest.shards) {
      const url = new URL(shard.path, base).href;
      if (!url.startsWith(base)) invalid();
      shards.push({ path: shard.path, text: await get(url, shard.bytes, shard.sha256, shard.bytes) });
    }
    const bundle = await bounded(verifyNativeSyntheticPackBundle(
      { format: 'crystal-native-synthetic-pack/v1', manifest: manifestText, shards }, expected, hashText));
    cancelled(signal);
    return { status: 'included', bundle };
  } catch {
    cancelled(signal);
    return { status: 'unavailable' };
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', stop);
  }
}
