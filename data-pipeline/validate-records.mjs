// First-party streaming boundary. Only the hosted CLI imports materialized validators/native TS.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, realpathSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';

const maxLine = 16 * 1024 * 1024;
const maxFile = 2 * 1024 * 1024 * 1024;
const fields = ['sourceRecord', 'sourceSnapshot', 'structure', 'properties', 'propertyRejections', 'volumeAngstrom3', 'phaseMapping'];
const methods = { optb88vdw_bandgap: 'jarvis:optb88vdw', mbj_bandgap: 'jarvis:tbmbj' };
const keys = (value, expected) => { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); assert.deepEqual(Object.keys(value).sort(), [...expected].sort()); };

export function validateNormalizedRecord(record, pins, validators, native) {
  // The same wire guard used by native scientific entry points rejects getters/prototypes/nonfinite data.
  native.inspectJson(record, { maxBytes: maxLine, maxNodes: 500_000, maxDepth: 32, maxArrayLength: 100_000 });
  keys(record, fields);
  const source = pins.source;
  assert.match(source.sha256, /^[0-9a-f]{64}$/);
  assert.match(record.sourceRecord, /^JVASP-[1-9][0-9]{0,9}$/);
  assert.equal(record.sourceSnapshot, source.id);
  const prefix = `jarvis:v11:${source.sha256}:${record.sourceRecord}`;
  const structure = record.structure;
  assert.equal(structure.id, `${prefix}:structure`); assert.equal(structure.phaseId, `${prefix}:phase`);
  assert.equal(validators.validateStructure(structure), true);
  const inspection = native.validateStructure(structure, validators);
  assert.equal(inspection.ordered, true);
  assert.equal(structure.lattice.unit, 'angstrom'); assert.equal(structure.lattice.convention, 'row_vectors');
  assert.deepEqual(structure.periodic, [true, true, true]);
  assert.deepEqual(structure.symmetry, { status: 'source-expanded', externalPhaseMapping: 'unresolved' });
  assert.ok(Number.isFinite(record.volumeAngstrom3) && record.volumeAngstrom3 > 0);
  assert.ok(Math.abs(inspection.volumeAngstrom3 - record.volumeAngstrom3) <= Math.max(1e-11, record.volumeAngstrom3 * 1e-11));
  for (const [index, site] of structure.sites.entries()) {
    assert.equal(site.id, `${prefix}:site:${index}`);
    assert.equal(site.species.length, 1); assert.equal(site.species[0].occupancy, 1);
  }
  const provenance = (value, method) => {
    assert.equal(validators.validateProvenance(value), true);
    assert.equal(value.origin, source.origin); assert.equal(value.extraction, 'direct_record');
    assert.equal(value.review, 'validated_schema'); assert.equal(value.phaseMatch, 'unresolved');
    assert.equal(value.methodId, method); assert.equal(value.methodVersion, 'figshare-v11');
    assert.deepEqual(value.inputIds, []); assert.equal(value.sources.length, 1);
    const ref = value.sources[0];
    assert.deepEqual(ref, { id: source.id, url: source.metadataURL, doi: source.doi, originalRecord: record.sourceRecord,
      snapshotVersion: 'figshare-v11', snapshotHash: source.sha256, license: source.license, retrievedAt: ref.retrievedAt });
    assert.ok(Number.isFinite(Date.parse(ref.retrievedAt)));
  };
  provenance(structure.provenance, 'jarvis:optb88vdw');
  assert.ok(Array.isArray(record.properties) && record.properties.length <= 2);
  const enabledFields = new Set(pins.mapping.propertyMappings.map(mapping => mapping.field));
  const seenMethods = new Set();
  for (const observation of record.properties) {
    native.validatePropertyRecord(observation, validators);
    const field = Object.keys(methods).find(name => methods[name] === observation.method.id);
    assert.ok(field && enabledFields.has(field)); assert.ok(!seenMethods.has(field)); seenMethods.add(field);
    assert.equal(observation.id, `${prefix}:${field}`);
    assert.deepEqual(observation.subject, { kind: 'structure', id: structure.id });
    assert.equal(observation.propertyId, 'band_gap'); assert.equal(observation.unit, 'eV');
    assert.equal(observation.basis, 'electron excitation');
    assert.deepEqual(observation.conditions, { measurementMethod: methods[field], form: 'computed periodic bulk' });
    assert.equal(observation.value.kind, 'scalar'); assert.equal(observation.value.value.status, 'known');
    assert.equal(observation.uncertainty.kind, 'unknown');
    provenance(observation.provenance, methods[field]);
    assert.equal(native.assessPropertyApplicability(observation, { subject: observation.subject, propertyId: observation.propertyId,
      unit: observation.unit, basis: observation.basis, conditions: observation.conditions }, validators).status, 'unknown');
  }
  assert.ok(record.propertyRejections && typeof record.propertyRejections === 'object' && !Array.isArray(record.propertyRejections));
  for (const [name, count] of Object.entries(record.propertyRejections)) {
    assert.match(name, /^(?:optb88vdw_bandgap|mbj_bandgap):(?:missing|invalid|negative|nonfinite)$/);
    assert.equal(count, 1);
    const field = name.split(':', 1)[0]; assert.ok(enabledFields.has(field) && !seenMethods.has(field));
  }
  for (const field of enabledFields) assert.equal((seenMethods.has(field) ? 1 : 0) + Object.keys(record.propertyRejections).filter(name => name.startsWith(field + ':')).length, 1);
  assert.deepEqual(record.phaseMapping, { status: 'unresolved', scope: 'source-owned computed structure', phaseId: structure.phaseId });
  return { id: structure.id, jid: record.sourceRecord, sites: structure.sites.length, properties: record.properties.length,
    volumeAngstrom3: inspection.volumeAngstrom3 };
}

export async function validateStream(filename, expected, pins, validators, native) {
  const ids = new Set();
  let records = 0, sites = 0, properties = 0, bytes = 0, pendingBytes = 0;
  let pending = [];
  const digest = createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const line = buffer => {
    assert.ok(buffer.length > 0 && buffer.length <= maxLine);
    const record = JSON.parse(decoder.decode(buffer));
    const result = validateNormalizedRecord(record, pins, validators, native);
    assert.ok(!ids.has(result.jid), 'duplicate source identity'); ids.add(result.jid);
    records++; sites += result.sites; properties += result.properties;
    assert.ok(records <= 100_000);
  };
  for await (const chunk of createReadStream(filename, { highWaterMark: 64 * 1024 })) {
    bytes += chunk.length; assert.ok(bytes <= maxFile); digest.update(chunk);
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (end === -1) break;
      const tail = chunk.subarray(start, end);
      assert.ok(pendingBytes + tail.length <= maxLine);
      line(pending.length ? Buffer.concat([...pending, tail], pendingBytes + tail.length) : tail);
      pending = []; pendingBytes = 0; start = end + 1;
    }
    if (start < chunk.length) { pending.push(chunk.subarray(start)); pendingBytes += chunk.length - start; assert.ok(pendingBytes <= maxLine); }
  }
  assert.equal(pendingBytes, 0, 'canonical JSONL must end with LF');
  const sha256 = digest.digest('hex');
  assert.equal(sha256, expected.sha256); assert.equal(records, expected.records); assert.ok(records > 0);
  return { state: 'passed', records, sites, properties, bytes, sha256,
    boundary: 'Every accepted record passed actual generated DTO, native geometry/property, source identity and method checks before temporary cleanup.',
    limits: { maxLineBytes: maxLine, maxFileBytes: maxFile, maxRecords: 100_000 } };
}

async function main() {
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
    assert.equal(process.version, 'v24.22.3');
    assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
    assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    const [filename, sha256, count] = process.argv.slice(2);
    assert.equal(process.argv.length, 5); assert.match(sha256, /^[0-9a-f]{64}$/); assert.match(count, /^[1-9][0-9]{0,5}$/);
    const resolved = realpathSync(filename), directory = path.dirname(resolved);
    assert.equal(path.basename(resolved), 'curated.jsonl');
    assert.equal(path.dirname(directory), realpathSync(os.tmpdir())); assert.match(path.basename(directory), /^cd038-[A-Za-z0-9_-]+$/);
    const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= maxFile);
    const pins = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8'));
    assert.equal(pins.mapping.state, 'reviewed-hosted-fields'); assert.equal(pins.mapping.fullyExpandedOrderedSites, true);
    const validators = await import('../packages/contracts/generated/validators.mjs');
    const geometry = await import('../packages/core/src/structures.ts');
    const property = await import('../packages/core/src/properties.ts');
    const { inspectJson } = await import('../packages/contracts/src/json.ts');
    const result = await validateStream(resolved, { sha256, records: Number(count) }, pins, validators, { ...geometry, ...property, inspectJson });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    // Native validation errors may contain data values; report only the fixed boundary code.
    process.stdout.write(JSON.stringify({ state: 'failed', code: 'NATIVE_RECORD_STREAM_REJECTED' }) + '\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
