import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = value => assert.match(value, /^[0-9a-f]{64}$/, 'trusted SHA256 required');
const id = value => assert.match(value, /^[1-9][0-9]*$/, 'trusted numeric identity required');
function assertBytes(bytes, name) {
  assert.ok(bytes instanceof Uint8Array, name + ' must be actual bytes');
  assert.ok(bytes.byteLength > 0 && bytes.byteLength <= 4 * 1024 * 1024, name + ' byte bound');
}
function parseBounded(bytes, name) {
  assertBytes(bytes, name);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const value = JSON.parse(text); assert.ok(value && typeof value === 'object' && !Array.isArray(value), name + ' object required'); return value;
}
function sourceMatches(source, expected) {
  assert.ok(source && typeof source === 'object', 'source identity required');
  assert.equal(source.repository, expected.repository, 'source repository mismatch');
  assert.equal(source.ref, expected.ref, 'source ref mismatch');
  assert.equal(source.commit, expected.commit, 'source commit mismatch');
  assert.equal(source.workflowRunId, expected.runId, 'source run mismatch');
  assert.equal(source.workflowRunAttempt, expected.attempt, 'source attempt mismatch');
}
function expectedIdentity(expected) {
  assert.match(expected.repository, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.match(expected.ref, /^refs\/heads\/[A-Za-z0-9_.\/-]+$/); assert.ok(!expected.ref.includes('..'));
  assert.match(expected.commit, /^[0-9a-f]{40}$/); id(expected.runId); id(expected.attempt);
}
function safePath(value) {
  assert.equal(typeof value, 'string'); assert.ok(value.length > 0 && value.length <= 1024);
  assert.match(value, /^[A-Za-z0-9_./@+ -]+$/);
  const parts = value.split('/');
  assert.ok(parts.every(part => part && !part.startsWith('.') && !['node_modules', 'private', 'secrets'].includes(part.toLowerCase())), 'unsafe artifact path');
  assert.ok(!/\.(?:map|pem|key|exe|dll|so|dylib)$/i.test(value), 'unsafe artifact file');
}

/** Expected values must come from the trusted build/run metadata channel, never the fetched release itself. */
export function assertReleaseBinding({ releaseBytes, inventoryBytes }, expected) {
  expectedIdentity(expected); hash(expected.releaseSHA256); hash(expected.inventorySHA256); hash(expected.lockSHA256);
  assert.match(expected.base, /^\/(?:[A-Za-z0-9_-]+\/)?$/); assert.match(expected.releaseId, /^[A-Za-z0-9_.-]{1,160}$/);
  assert.ok(expected.toolchain && typeof expected.toolchain === 'object' && Object.keys(expected.toolchain).length > 0, 'trusted toolchain required');
  assertBytes(releaseBytes, 'release'); assertBytes(inventoryBytes, 'inventory');
  assert.equal(digest(releaseBytes), expected.releaseSHA256, 'release digest mismatch');
  assert.equal(digest(inventoryBytes), expected.inventorySHA256, 'inventory digest mismatch');
  const release = parseBounded(releaseBytes, 'release'), inventory = parseBounded(inventoryBytes, 'inventory');
  assert.equal(release.schema, 1); assert.equal(inventory.schema, 1);
  sourceMatches(release.source, expected); sourceMatches(inventory.source, expected);
  assert.equal(release.base, expected.base, 'release base mismatch');
  assert.equal(release.releaseId, expected.releaseId, 'release identity mismatch'); assert.equal(inventory.releaseId, expected.releaseId, 'inventory identity mismatch');
  assert.equal(release.inputs?.lockSHA256, expected.lockSHA256, 'release lock mismatch');
  assert.deepEqual(release.toolchain, expected.toolchain, 'release toolchain mismatch');
  assert.equal(release.compiler?.typescript, expected.toolchain.typescript, 'compiler version mismatch');
  assert.equal(release.compiler?.monaco, expected.toolchain.monaco, 'editor version mismatch');
  assert.equal(release.runtime?.quickjs, expected.toolchain.quickjs, 'runtime version mismatch');
  assert.equal(release.runtime?.variant, '@jitl/quickjs-wasmfile-release-sync@' + expected.toolchain.quickjsVariant, 'runtime variant mismatch');
  assert.deepEqual(inventory.excluded, ['asset-inventory.json'], 'inventory exclusion mismatch');
  assert.ok(Array.isArray(inventory.files) && inventory.files.length > 0 && inventory.files.length <= 5000, 'inventory count bound');
  const names = new Set(); let total = 0;
  for (const file of inventory.files) {
    safePath(file.path); assert.ok(!names.has(file.path), 'duplicate inventory path'); names.add(file.path);
    assert.ok(!['asset-inventory.json', 'package.json', 'package-lock.json'].includes(file.path), 'excluded/build file in inventory');
    hash(file.sha256); assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 100 * 1024 * 1024, 'inventory file byte bound');
    total += file.bytes; assert.ok(total <= 250 * 1024 * 1024, 'inventory site byte bound');
  }
  const releaseFile = inventory.files.find(file => file.path === 'release.json'); assert.ok(releaseFile, 'release missing from final inventory');
  assert.equal(releaseFile.sha256, expected.releaseSHA256, 'inventory release digest mismatch'); assert.equal(releaseFile.bytes, releaseBytes.byteLength, 'inventory release bytes mismatch');
  return { release, inventory };
}

/** Caller authenticates these normalized fields from GitHub APIs, not installer/artifact-authored JSON. */
export function assertPublisherArtifact(metadata, expected) {
  expectedIdentity(expected); id(expected.artifactId); hash(expected.artifactSHA256);
  assert.equal(metadata.artifactId, expected.artifactId, 'artifact id mismatch');
  assert.equal(metadata.artifactSHA256, expected.artifactSHA256, 'artifact digest mismatch');
  sourceMatches(metadata.source, expected);
  assert.equal(metadata.workflowPath, expected.workflowPath, 'artifact workflow mismatch');
  assert.match(expected.workflowPath, /^\.github\/workflows\/[A-Za-z0-9_.-]+\.yml$/);
  assert.equal(metadata.event, 'workflow_dispatch', 'artifact event is not trusted manual release');
  assert.equal(metadata.status, 'completed', 'artifact run incomplete'); assert.equal(metadata.conclusion, 'success', 'artifact run unsuccessful');
  assert.equal(metadata.expired, false, 'artifact expired');
  assert.ok(Number.isSafeInteger(metadata.archiveBytes) && metadata.archiveBytes > 0 && metadata.archiveBytes <= 250 * 1024 * 1024, 'artifact archive byte bound');
  return metadata;
}
