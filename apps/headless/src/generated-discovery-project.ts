import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { createGeneratedDiscoveryProject } from './generated-discovery-project-core.ts';
const hash = (v: unknown) => sha256Text(canonical(v));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function check(v: unknown): asserts v {
  if (!v) throw Object.assign(Error('Invalid generated discovery evidence'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k)));
}
// Source inventory is a declared, checked subset. Runtime and external data
// are not embedded and this identity does not establish replay authority.
async function sourceIdentity() {
  const bytes = await readFile(new URL('./generated-discovery-source-inventory.json', import.meta.url));
  check(bytes.length <= 65536);
  const manifest = JSON.parse(bytes.toString('utf8'));
  exact(manifest, ['format','files']);
  check(manifest.format === 'generated-discovery-source-inventory@1' && manifest.files &&
    Object.keys(manifest.files).length > 0 && Object.keys(manifest.files).length <= 128);
  for (const [path, expected] of Object.entries(manifest.files)) {
    check(/^(packages|apps\/headless\/src)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(path) && !path.includes('..') && digest(expected));
    const source = await readFile(new URL('../../../' + path, import.meta.url));
    check(sha(source) === expected);
  }
  return { format: manifest.format, sha256: await hash(manifest), manifest,
    runtime: { id: 'node', version: process.version, engineVersion: process.versions.v8, binaryIdentity: 'unavailable' } };
}
export const { inspectGeneratedDiscoveryEvidence, planGeneratedDiscoveryEvidence, saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage } = createGeneratedDiscoveryProject(sourceIdentity);
