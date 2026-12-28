import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectRetainedDFTBCompatibility, reduceDFTBCompatibilitySurfaces }
  from '../packages/sdk/src/dftb-retained-compatibility.mjs';
import { dispatchRetainedDFTBCompatibilityAgent } from '../packages/sdk/src/dftb-retained-compatibility-agent.mjs';

const root = new URL('../', import.meta.url);
const cohort = JSON.parse(readFileSync(new URL('docs/verification/retained-electronic-discovery-cohort-20261227.json', root)));
const shardPath = new URL('apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json', root);
const shardText = readFileSync(shardPath, 'utf8');
const shard = JSON.parse(shardText);
const hash = value => createHash('sha256').update(value).digest('hex');
const structureSourceHash = 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5';
const pack = { id: cohort.source.pack.id, version: cohort.source.pack.version,
  manifestSHA256: cohort.source.pack.manifestSHA256, catalogueHash: cohort.source.pack.catalogueHash };
function canonical(value) {
  return Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
      : JSON.stringify(value);
}
const records = shard.filter(row => row.kind === 'structure' &&
  cohort.cohorts.requests.flatMap(item => item.requestedStructureIds).includes(row.id)).map(row => ({
    structureId: row.id, structureSHA256: hash(canonical(row)), pack,
    structure: row,
    sites: row.sites.map(site => ({ siteId: site.id, element: site.species[0].element })),
    sources: row.provenance.sources.map(source => ({ id: source.id, sha256: source.snapshotHash, license: source.license }))
  }));
const context = { purpose: 'local-review', level: 'scc', charge: 0, spin: 'unpolarized', outputs: ['band-energies'] };
function syntheticParameterDeclaration() {
  const claim = { familyId: 'synthetic-control-family', release: 'test-only', manifestSHA256: 'b'.repeat(64) };
  const symbols = [...new Set(records.flatMap(record => record.sites.map(site => site.element)))].sort();
  return { ...claim, provenance: { recordId: 'synthetic-control', recordSHA256: 'c'.repeat(64) },
    rights: { licenseId: 'synthetic-only', evidenceSHA256: 'd'.repeat(64), permittedUses: ['local-review'] },
    profiles: [{ boundary: 'periodic-3d', charge: 0, level: 'scc', spin: 'unpolarized',
      outputs: ['band-energies'], validationSHA256: 'e'.repeat(64) }],
    elements: symbols.map((element, index) => ({ ...claim, element, fileSHA256: (index + 10).toString(16).padStart(64, '0'),
      terms: ['orbital-basis', 'onsite', 'hubbard'] })),
    pairs: symbols.flatMap((from, i) => symbols.map((to, j) => ({ ...claim, from, to,
      fileSHA256: (100 + i * symbols.length + j).toString(16).padStart(64, '0'), terms: ['hamiltonian', 'overlap'] }))) };
}

test('authenticates and reviews the exact 28 retained structures without promoting DFTB evidence', async () => {
  const pin = 'apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json';
  assert.equal(hash(shardText), 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1', pin);
  assert.equal(records.length, 28);
  assert.equal(new Set(records.map(row => row.structureId)).size, 28);
  assert.ok(records.every(row => row.structureSHA256.length === 64 && row.sources.length > 0));
  const recordFirst = await inspectRetainedDFTBCompatibility({ records, context, releases: [], lookup: 'structure' });
  const methodFirst = await inspectRetainedDFTBCompatibility({ records, context, releases: [], lookup: 'release' });
  assert.deepEqual(methodFirst, recordFirst);
  assert.equal(recordFirst.requestCount, 28);
  assert.equal(recordFirst.recordsWithNoDeclaredMethod, 28);
  assert.equal(recordFirst.distinctRecordMethodPairs, 0);
  assert.equal(recordFirst.rows.length, 0);
  assert.equal(recordFirst.filesInspected, 0);
  assert.equal(recordFirst.archiveOpened, false);
  assert.equal(recordFirst.solverExecuted, false);
  assert.equal(recordFirst.eligibleToRun, false);
  assert.equal(recordFirst.scientificQualification, false);
  const wire = value => dispatchRetainedDFTBCompatibilityAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'retained-test', method: 'catalogue.dftb-retained-compatibility', arguments: [value] })).then(JSON.parse);
  assert.deepEqual((await wire({ records, context, releases: [], lookup: 'structure' })).value, recordFirst);
  assert.deepEqual((await wire({ records, context, releases: [], lookup: 'release' })).value, recordFirst);
  const reduced = await reduceDFTBCompatibilitySurfaces({ records, context, releases: [], surfaces:
    [recordFirst, methodFirst, recordFirst, methodFirst].map((report, index) => ({
      name: ['standalone','workbench','sdk','agent'][index], report })) });
  assert.equal(reduced.surfaceCount, 4);
  assert.equal(reduced.recordMethodPairs, 0);
  assert.equal(reduced.eligibleToRun, false);
  const syntheticRelease = syntheticParameterDeclaration();
  const declared = await inspectRetainedDFTBCompatibility({ records, context, releases: [syntheticRelease], lookup: 'structure' });
  const methodDeclared = await inspectRetainedDFTBCompatibility({ records, context, releases: [syntheticRelease], lookup: 'release' });
  assert.deepEqual(methodDeclared, declared);
  assert.equal(declared.distinctRecordMethodPairs, 28);
  assert.ok(declared.rows.every(row => row.outputs[0].decision === 'declared-only' && row.eligibleToRun === false));
  const syntheticWire = await wire({ records, context, releases: [syntheticRelease], lookup: 'release' });
  assert.deepEqual(syntheticWire.value, declared);
  const fullReduction = await reduceDFTBCompatibilitySurfaces({ records, context, releases: [syntheticRelease], surfaces:
    [declared, methodDeclared, syntheticWire.value, declared].map((report, index) => ({
      name: ['standalone','workbench','sdk','agent'][index], report })) });
  assert.equal(fullReduction.recordMethodPairs, 28);
  assert.equal(fullReduction.outputCounts[0].declaredOnlyPairs, 28);
  assert.equal(fullReduction.outputCounts[0].eligiblePairs, 0);
  const reducedWire = await dispatchRetainedDFTBCompatibilityAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'reducer-test', method: 'catalogue.dftb-retained-compatibility.reduce', arguments: [{ records, context,
      releases: [syntheticRelease], surfaces: [declared, methodDeclared, syntheticWire.value, declared].map((report, index) => ({
        name: ['standalone','workbench','sdk','agent'][index], report })) }] })).then(JSON.parse);
  assert.deepEqual(reducedWire.value, fullReduction);
  const halfA = await inspectRetainedDFTBCompatibility({ records: records.slice(0, 14), context,
    releases: [syntheticRelease], lookup: 'structure' });
  const halfB = await inspectRetainedDFTBCompatibility({ records: records.slice(14), context,
    releases: [syntheticRelease], lookup: 'release' });
  const complementary = await reduceDFTBCompatibilitySurfaces({ records, context, releases: [syntheticRelease], surfaces:
    [{ name: 'standalone', report: halfA }, { name: 'workbench', report: halfB }] });
  assert.equal(complementary.recordMethodPairs, 28);
  const missingRow = structuredClone(declared); missingRow.rows.pop();
  await assert.rejects(reduceDFTBCompatibilitySurfaces({ records, context, releases: [syntheticRelease], surfaces:
    [{ name: 'sdk', report: missingRow }] }), error => error.code === 'SURFACE_DISAGREEMENT');
  await assert.rejects(reduceDFTBCompatibilitySurfaces({ records, context, releases: [syntheticRelease], surfaces:
    [{ name: 'sdk', report: { rows: [{ key: 'x', eligibleToRun: true }] } }] }),
    error => error.code === 'SURFACE_DISAGREEMENT');
});

test('rejects a bad pinned pack, duplicate records, invalid context and conflicting surface summaries', async () => {
  await assert.rejects(inspectRetainedDFTBCompatibility({ records: [{ ...records[0], pack: { ...pack, manifestSHA256: '0'.repeat(64) } }], context, releases: [] }), /unavailable/);
  await assert.rejects(inspectRetainedDFTBCompatibility({ records: [records[0], records[0]], context, releases: [] }), /unavailable/);
  await assert.rejects(inspectRetainedDFTBCompatibility({ records, context: { ...context, charge: 0.5 }, releases: [] }));
  const fake = { rows: [{ key: 'a', eligibleToRun: true }] };
  await assert.rejects(reduceDFTBCompatibilitySurfaces({ records: records.slice(0, 1), context, releases: [],
    surfaces: [{ name: 'sdk', report: fake }] }), error => error.code === 'SURFACE_DISAGREEMENT');
});
