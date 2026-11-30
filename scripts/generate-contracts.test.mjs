import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertManifestMatches, assertRegistryCompatible, checkOutputs } from './generate-contracts.mjs';

const method = { name: 'materials.get', surface: 'sdk', parameterStyle: 'tuple', execution: 'async',
  contractStatus: 'defined', requestSchema: 'urn:request', responseSchema: 'urn:response',
  requestHash: 'request-hash', responseHash: 'response-hash', units: {} };
const baseline = { protocolVersion: 1, methods: [method] };
test('existing defined contracts cannot disappear or silently change within one protocol', () => {
  assertRegistryCompatible(baseline, structuredClone(baseline));
  assert.throws(() => assertRegistryCompatible(baseline, { protocolVersion: 1, methods: [] }), /deletion/);
  for (const field of ['surface', 'parameterStyle', 'execution', 'requestSchema', 'responseSchema', 'requestHash', 'responseHash', 'units', 'contractStatus']) {
    const next = structuredClone(baseline); next.methods[0][field] = field === 'units' ? { length: 'nm' } : 'changed';
    assert.throws(() => assertRegistryCompatible(baseline, next), /incompatible|became pending/, field);
  }
});
test('protocol evolution and pending completion are explicit', () => {
  assertRegistryCompatible(baseline, { protocolVersion: 2, methods: [] });
  assert.throws(() => assertRegistryCompatible(baseline, { protocolVersion: 0, methods: [] }), /decrease/);
  const pending = structuredClone(baseline); pending.methods[0].contractStatus = 'pending';
  pending.methods[0].requestSchema = 'urn:unavailable'; pending.methods[0].requestHash = 'unavailable';
  assertRegistryCompatible(pending, baseline);
  const added = structuredClone(baseline); added.methods.push({ ...method, surface: 'host' });
  assertRegistryCompatible(baseline, added);
});
test('stale, missing and extra generated outputs fail comparison', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-generated-check-'));
  const name = 'packages/sdk/generated/crystal.d.ts';
  try {
    const expected = { [name]: 'export interface Synthetic {}\n' };
    assert.throws(() => checkOutputs(root, expected), /stale/);
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), expected[name]); checkOutputs(root, expected);
    writeFileSync(path.join(root, name), expected[name] + '// stale\n');
    assert.throws(() => checkOutputs(root, expected), /stale/);
    writeFileSync(path.join(root, name), expected[name]);
    writeFileSync(path.join(root, 'packages/sdk/generated/extra.d.ts'), '');
    assert.throws(() => checkOutputs(root, expected), /stale/);
  } finally {
    const target = path.resolve(root), prefix = path.resolve(os.tmpdir()) + path.sep;
    assert.ok(target.startsWith(prefix) && path.basename(target).startsWith('crystal-generated-check-'));
    rmSync(target, { recursive: true });
  }
});

test('materialization cannot silently replace a missing or stale hash baseline', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-generated-check-'));
  const name = 'packages/contracts/generated/manifest.json';
  const expected = { [name]: '{"synthetic":true}\n' };
  try {
    assert.throws(() => assertManifestMatches(root, expected), /baseline|manifest/);
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), expected[name]); assertManifestMatches(root, expected);
    writeFileSync(path.join(root, name), '{"synthetic":false}\n');
    assert.throws(() => assertManifestMatches(root, expected), /baseline|manifest/);
    assert.equal(readFileSync(path.join(root, name), 'utf8'), '{"synthetic":false}\n');
  } finally {
    const target = path.resolve(root), prefix = path.resolve(os.tmpdir()) + path.sep;
    assert.ok(target.startsWith(prefix) && path.basename(target).startsWith('crystal-generated-check-'));
    rmSync(target, { recursive: true });
  }
});
