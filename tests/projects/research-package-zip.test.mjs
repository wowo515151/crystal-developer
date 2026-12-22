import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { sealResearchPackage } from '../../packages/projects/src/research-package.ts';
import { canonical } from '../../packages/imports/src/json.ts';
import { decodeResearchPackageZip, encodeResearchPackageZip, researchPackageZipLimits } from '../../apps/web/src/research-package-zip.ts';

const sha256 = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const entry = (id, kind, path, data) => ({ id, kind, path, required: true, availability: 'included', data });
async function fixture(nonRedistributable = false) {
  return sealResearchPackage({
    packageId: 'research:zip-fixture', createdAt: '2026-12-02T00:00:00.000Z', producer: { id: 'crystal-workbench', version: 'fixture-1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: ['MODEL_BODY_INVENTORY_UNAVAILABLE'] },
    replayCompatibility: { state: 'requires-dependencies' },
    entries: [
      { id: 'evidence:missing', kind: 'evidence', path: 'evidence/missing.json', required: true, availability: 'unavailable', unavailableReason: nonRedistributable ? 'not-redistributable' : 'not-retained' },
      { id: 'evidence:reference', kind: 'evidence', path: 'evidence/reference.json', required: true, availability: 'reference-only',
        reference: { dependencyKind: 'data', id: 'input-ref', version: '1', sha256: 'a'.repeat(64), bytes: 20 } },
      entry('source:1', 'source', 'source/source.json', 'export default function inertOnly() {}'),
      entry('inputs:1', 'inputs', 'inputs/inputs.json', { value: '0.01', scope: 'synthetic' }),
      entry('events:1', 'events', 'events/events.json', [{ type: 'retained', complete: false }]),
      entry('evidence:1', 'evidence', 'evidence/notice.json', { rights: 'unresolved' })
    ],
    dependencies: [{ kind: 'data', id: 'input-ref', version: '1', availability: 'reference-only', sha256: 'a'.repeat(64), bytes: 20 },
      { kind: 'model', id: 'model:missing', version: '1', availability: 'unavailable', unavailableReason: 'not-accessible' },
      { kind: 'license', id: 'license:unknown', version: '1', availability: 'unavailable', unavailableReason: 'rights-unresolved', rightsStatus: 'unresolved' }]
  }, sha256);
}

test('ZIP preserves the digest-bound format capability and legacy identity', async () => {
  for (const marked of [false, true]) {
    const sealed = await fixture(marked);
    assert.equal(sealed.manifest.formatCapability, marked ? 'unavailable-reason:not-redistributable@1' : undefined);
    const decoded = await decodeResearchPackageZip(await encodeResearchPackageZip(sealed.manifest, sha256), sha256);
    assert.equal(decoded.text, sealed.text);
    assert.equal(decoded.manifest.integrity.sha256, sealed.manifest.integrity.sha256);
  }
});

test('round-trips a deterministic stored ZIP through the existing inert package validator', async () => {
  const sealed = await fixture();
  const first = await encodeResearchPackageZip(sealed.manifest, sha256), second = await encodeResearchPackageZip(sealed.manifest, sha256);
  assert.deepEqual(first, second);
  assert.deepEqual([...first.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const decoded = await decodeResearchPackageZip(first, sha256);
  assert.equal(decoded.text, sealed.text);
  assert.equal(decoded.manifest.packageId, sealed.manifest.packageId);
  assert.equal(decoded.manifest.integrity.sha256, sealed.manifest.integrity.sha256);
  assert.equal(decoded.manifest.completeness.state, 'incomplete');
  assert.equal(decoded.manifest.replayCompatibility.state, 'requires-dependencies');
  assert.ok(decoded.manifest.dependencies.some(item => item.availability === 'unavailable'));
  assert.equal(decoded.manifest.entries[0].availability, 'unavailable');
  assert.equal(decoded.manifest.entries[1].availability, 'reference-only');
  assert.equal(decoded.archiveBytes, first.length);
  assert.equal(decoded.archiveSHA256, createHash('sha256').update(first).digest('hex'));
});

function findSignature(bytes, signature, start = 0) {
  for (let offset = start; offset <= bytes.length - signature.length; offset++) {
    if (signature.every((value, index) => bytes[offset + index] === value)) return offset;
  }
  return -1;
}
function set16(bytes, offset, value) { new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(offset, value, true); }
function set32(bytes, offset, value) { new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, true); }
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

test('rejects traversal, duplicate paths, encrypted and compressed ZIP records', async () => {
  const sealed = await fixture(), bytes = await encodeResearchPackageZip(sealed.manifest, sha256);
  const traversal = bytes.slice(), localName = findSignature(traversal, [0x50, 0x4b, 0x03, 0x04]) + 30;
  const traversalName = Buffer.from('../ifest.json');
  assert.equal(traversalName.length, 13);
  traversal.set(traversalName, localName);
  const centralDir = new DataView(traversal.buffer, traversal.byteOffset, traversal.byteLength).getUint32(traversal.length - 6, true);
  const centralName = centralDir + 46;
  traversal.set(traversalName, centralName);
  await assert.rejects(decodeResearchPackageZip(traversal, sha256), error => error.code === 'VALIDATION_FAILED');

  const duplicate = bytes.slice();
  const eocd = duplicate.length - 22, duplicateView = new DataView(duplicate.buffer, duplicate.byteOffset, duplicate.byteLength);
  let cursor = duplicateView.getUint32(eocd + 16, true), firstPayloadName;
  const count = duplicateView.getUint16(eocd + 10, true);
  for (let index = 0; index < count; index++) {
    const nameLength = duplicateView.getUint16(cursor + 28, true), nameOffset = cursor + 46;
    const name = new TextDecoder().decode(duplicate.subarray(nameOffset, nameOffset + nameLength));
    if (name.startsWith('payloads/')) {
      if (!firstPayloadName) firstPayloadName = duplicate.slice(nameOffset, nameOffset + nameLength);
      else { duplicate.set(firstPayloadName, nameOffset); break; }
    }
    cursor += 46 + nameLength;
  }
  assert.ok(firstPayloadName);
  await assert.rejects(decodeResearchPackageZip(duplicate, sha256), error => error.code === 'VALIDATION_FAILED');

  for (const [fieldOffset, value, code] of [[6, 0x0801, 'encrypted'], [8, 8, 'compressed']]) {
    const malformed = bytes.slice(), local = findSignature(malformed, [0x50, 0x4b, 0x03, 0x04]);
    const central = findSignature(malformed, [0x50, 0x4b, 0x01, 0x02]);
    set16(malformed, local + fieldOffset, value);
    set16(malformed, central + (fieldOffset === 6 ? 8 : 10), value);
    await assert.rejects(decodeResearchPackageZip(malformed, sha256), error => error.code === 'VALIDATION_FAILED', code);
  }
});

test('payload digest is checked even when ZIP CRCs are recomputed', async () => {
  const sealed = await fixture(), bytes = await encodeResearchPackageZip(sealed.manifest, sha256), tampered = bytes.slice();
  const view = new DataView(tampered.buffer, tampered.byteOffset, tampered.byteLength);
  const local = findSignature(tampered, [0x50, 0x4b, 0x03, 0x04]);
  const nameLength = view.getUint16(local + 26, true), manifestSize = view.getUint32(local + 22, true);
  const payload = local + 30 + nameLength + manifestSize;
  const payloadNameLength = view.getUint16(payload + 26, true), payloadSize = view.getUint32(payload + 22, true);
  const dataStart = payload + 30 + payloadNameLength;
  tampered[dataStart + Math.min(10, payloadSize - 1)] ^= 1;
  const data = tampered.subarray(dataStart, dataStart + payloadSize), crc = crc32(data);
  set32(tampered, payload + 14, crc);
  const centralStart = view.getUint32(tampered.length - 6, true);
  const centralPayload = findSignature(tampered, [0x50, 0x4b, 0x01, 0x02], centralStart + 46);
  set32(tampered, centralPayload + 16, crc);
  await assert.rejects(decodeResearchPackageZip(tampered, sha256), error => error.code === 'INTEGRITY_MISMATCH');

  const changed = bytes.slice(); changed[40] ^= 1;
  await assert.rejects(decodeResearchPackageZip(changed, sha256), error => ['VALIDATION_FAILED', 'INTEGRITY_MISMATCH'].includes(error.code));
  const oversized = new Uint8Array(researchPackageZipLimits.archiveBytes + 1);
  await assert.rejects(decodeResearchPackageZip(oversized, sha256), error => error.code === 'RESOURCE_LIMIT');
});

test('ZIP import reconstruction preserves the original package hash rather than resealing it', async () => {
  const sealed = await fixture(), bytes = await encodeResearchPackageZip(sealed.manifest, sha256);
  const decoded = await decodeResearchPackageZip(bytes, sha256);
  assert.equal(await sha256(canonical(JSON.parse(decoded.text))), await sha256(canonical(JSON.parse(sealed.text))));
  assert.equal(decoded.text, sealed.text);
});
