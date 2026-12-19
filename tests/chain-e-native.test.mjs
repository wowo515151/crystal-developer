import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { canonical } from '../packages/imports/src/json.ts';
import { chainEDefinition, sealChainERecord, runChainE, exportChainEProject, reopenChainEProject } from '../packages/chains/src/chain-e.ts';

// Independently declared analytical fixtures. H is a parser token, not a material claim.
function fixture(id, vectors, xyz, dimensions = [1,1,1]) {
  return { source: { id: 'synthetic:' + id, representation: 'declared-synthetic-optimade-xyz@1' }, frame: 'cartesian',
    record: { format: 'xyz', data: xyz, metadata: { sourceFormat: 'OPTIMADE JSON', coordinateUnits: 'angstrom',
      dimensionTypes: dimensions, latticeVectors: vectors } } };
}
const cubic = () => fixture('cubic', [[4,0,0],[0,4,0],[0,0,4]], '2\nSynthetic cubic\nH 0 0 0\nH 1 2 3\n');
const close = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
const sha = value => createHash('sha256').update(value).digest('hex');

test('cubic and orthorhombic planes use the no-2pi reciprocal basis and retain source mapping', async () => {
  for (const [raw, indices, expectedG, expectedD, volume, fractional] of [
    [cubic(), [1,0,0], [1/4,0,0], 4, 64, [1/4,1/2,3/4]],
    [fixture('orthorhombic', [[2,0,0],[0,3,0],[0,0,6]], '2\nSynthetic orthorhombic\nH 0 0 0\nH 1 1.5 3\n'),
      [1,1,0], [1/2,1/3,0], 6/Math.sqrt(13), 36, [1/2,1/2,1/2]]
  ]) {
    const input = await sealChainERecord(raw), result = await runChainE(chainEDefinition(indices), input);
    assert.deepEqual(result.results.map(n => [n.id, n.status]), [['geometry','succeeded'],['plane','succeeded']]);
    const geometry = result.results[0].artifact.value, output = result.outputs[0].artifact.value, plane = output.plane;
    assert.deepEqual(geometry.periodicAxes, [1,1,1]);
    assert.deepEqual(geometry.siteMapping.map(m => [m.sourceIndex,m.projectedIndex,m.label]), [[0,0,'site-1'],[1,1,'site-2']]);
    geometry.fractionalSites[1].fractionalCoordinates.forEach((x, i) => close(x, fractional[i]));
    plane.reciprocalVectorAngstromInv.forEach((x, i) => close(x, expectedG[i]));
    close(plane.dSpacingAngstrom, expectedD); close(plane.cellVolumeAngstrom3, volume);
    assert.equal(output.geometrySHA256, result.results[0].artifact.sha256);
    assert.equal(result.results[1].receipt.inputSHA256, result.results[0].artifact.sha256);
    assert.deepEqual(result.inputs.record, input);
    assert.ok(Object.isFrozen(plane.geometry.cellCornersAngstrom));
    const portable = await exportChainEProject(result), reopened = await reopenChainEProject(portable);
    assert.equal(reopened.trust, 'integrity-checked-untrusted'); assert.deepEqual(reopened.result, result);
    if (process.env.CRYSTAL_CHAIN_E_EVIDENCE) writeFileSync(join(process.env.CRYSTAL_CHAIN_E_EVIDENCE,
      raw.source.id.split(':')[1] + '-project.json'), portable, { flag: 'wx' });
    await assert.rejects(() => exportChainEProject(structuredClone(result)), /not issued/);
  }
});

test('unknown and partial periodicity, units, source hashes and reciprocal conventions fail closed', async () => {
  for (const axes of [null, [1,1,0], [1,0,1], [0,0,0], [1,1], [1,1,2]]) {
    const raw = cubic(); raw.record.metadata.dimensionTypes = axes;
    const sealed = await sealChainERecord(raw);
    await assert.rejects(() => runChainE(chainEDefinition([1,0,0]), sealed), error => error.code === 'UNSUPPORTED_CAPABILITY');
  }
  for (const change of [r => { r.frame = 'fractional'; }, r => { r.record.metadata.coordinateUnits = 'nm'; }]) {
    const raw = cubic(); change(raw); const sealed = await sealChainERecord(raw);
    await assert.rejects(() => runChainE(chainEDefinition([1,0,0]), sealed), /frame or units/);
  }
  const input = structuredClone(await sealChainERecord(cubic())); input.record.data += ' ';
  await assert.rejects(() => runChainE(chainEDefinition([1,0,0]), input), /hash mismatch/);
  for (const field of ['reciprocalConvention','reciprocalUnits']) {
    const definition = chainEDefinition([1,0,0]); definition.nodes[1].parameters[field] = 'other';
    await assert.rejects(async () => runChainE(definition, await sealChainERecord(cubic())), /convention or units/);
  }
  const bad = chainEDefinition([1,0,0]); bad.nodes[1].binding = { input: 'record' };
  await assert.rejects(async () => runChainE(bad, await sealChainERecord(cubic())), /input port/);
});

test('degenerate cells, duplicate sites and unsupported Miller indices do not yield plane evidence', async () => {
  const degenerate = cubic(); degenerate.record.metadata.latticeVectors[2] = [0,0,0];
  const duplicate = cubic(); duplicate.record.data = '2\nDuplicate\nH 0 0 0\nH 4 0 0\n';
  for (const raw of [degenerate, duplicate]) {
    const result = await runChainE(chainEDefinition([1,0,0]), await sealChainERecord(raw));
    assert.equal(result.results[0].status, 'failed'); assert.equal(result.outputs[0].status, 'skipped');
    assert.equal(result.outputs[0].artifact, undefined);
  }
  for (const indices of [[0,0,0],[2,0,0],[1,0,0.5],[21,1,0]]) {
    const result = await runChainE(chainEDefinition(indices), await sealChainERecord(cubic()));
    assert.equal(result.results[0].status, 'succeeded'); assert.equal(result.outputs[0].status, 'failed');
    assert.equal(result.outputs[0].artifact, undefined);
  }
});

test('cancellation and resealed method contradictions cannot create native evidence', async () => {
  const input = await sealChainERecord(cubic()), abort = new AbortController(); abort.abort();
  const cancelled = await runChainE(chainEDefinition([1,0,0]), input, abort.signal);
  assert.ok(cancelled.results.every(n => n.status === 'cancelled' && !n.artifact));
  const result = await runChainE(chainEDefinition([1,0,0]), input);
  const project = JSON.parse(await exportChainEProject(result)), revision = project.revisions[0], record = revision.document.authoredRecords[0];
  record.result.results[1].receipt.method = 'other-method';
  const { sha256: _old, ...body } = record; record.sha256 = sha(canonical(body));
  revision.hash = sha(JSON.stringify(revision.document));
  await assert.rejects(() => reopenChainEProject(JSON.stringify(project)), /method mismatch/);
});
