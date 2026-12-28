import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPeriodicBandSources } from '../apps/headless/src/periodic-band-source-selection.ts';
import { dispatchPeriodicBandSourceSelectionAgent } from '../packages/sdk/src/periodic-band-source-selection-agent.mjs';
import { calculatePublishedSiDifferencesMilliEV, inspectPublishedBandScreening, publishedNTUProcarExcerpt } from '../packages/data/src/published-band-screening-anchors.ts';

test('source-first and exact-record selection stay offline and explicit about evidence gaps', async () => {
  const all = await inspectPeriodicBandSources({ mode: 'source-first', targetId: null });
  assert.equal(all.schema, 'periodic-band-source-selection@1');
  assert.equal(all.rows.length, 12);
  assert.equal(all.rows.find(row => row.id === 'materialscloud-mc2d-v3').bandVectors, 'documented-for-subset');
  assert.equal(all.rows.find(row => row.id === 'materialscloud-mc2d-v3').projections, 'not-documented');
  assert.equal(all.rows.find(row => row.id === 'aflow-band-json').state, 'withheld');
  assert.equal(all.rows.find(row => row.id === 'materials-project-api').state, 'held-no-authorized-input');
  assert.equal(all.rows.find(row => row.id === 'ntu-published-procar-excerpt').state, 'partial-facts-only');
  assert.ok(all.rows.some(row => row.id === 'graphite-tu-wien-fig5-bilayer-projections' && row.state === 'indexed-member-transfer-held'));
  assert.ok(all.rows.some(row => row.id === 'published-graphite-gw-table-iii' && row.state === 'published-reference-only'));
  assert.ok(all.rows.every(row => row.inputBytes === 'not-supplied' && row.scientificValidation === 'not-performed' && row.admission === 'none'));
  const exact = await inspectPeriodicBandSources({ mode: 'record-first', targetId: 'mp-149' });
  assert.equal(exact.targetId, 'mp-149');
  assert.ok(exact.rows.every(row => row.targetId === 'mp-149'));
});

test('serialized agent matches native result and rejects wrong envelopes and unknown records', async () => {
  const args = { mode: 'record-first', targetId: 'JVASP-48' };
  const native = await inspectPeriodicBandSources(args);
  const response = JSON.parse(await dispatchPeriodicBandSourceSelectionAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'periodic-source-1', method: 'catalogue.periodic-band-source-selection', arguments: [args]
  })));
  assert.equal(response.ok, true);
  assert.deepEqual(response.value, native);
  const bad = JSON.parse(await dispatchPeriodicBandSourceSelectionAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'bad', method: 'catalogue.periodic-band-source-selection', arguments: [{ mode: 'record-first', targetId: 'mp-149', extra: true }]
  })));
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'VALIDATION_FAILED');
  await assert.rejects(inspectPeriodicBandSources({ mode: 'record-first', targetId: 'same-formula-fallback' }));
  const accessor = { mode: 'source-first', get targetId() { throw Error('unexpected getter'); } };
  await assert.rejects(inspectPeriodicBandSources(accessor));
  await assert.rejects(inspectPeriodicBandSources({ mode: 'source-first', targetId: null }, AbortSignal.abort()));
});

test('published numeric and orbital scalar anchors remain screening-only with ambiguities preserved', async () => {
  const si = inspectPublishedBandScreening('mp-149');
  assert.equal(si.anchorId, 'diamondSi');
  assert.equal(si.anchor.orbitalScalar.comparison.baselinePseudopotential, 0.83);
  assert.equal(si.anchor.orbitalScalar.comparison.regeneratedIncluding3d, 0.99);
  assert.match(si.anchor.orbitalScalar.meaning, /not a d fraction or individual-site weight/);
  assert.equal(si.anchor.orbitalScalar.archiveStatus, 'unopened');
  assert.equal(si.projectScore, null);
  assert.equal(si.holdoutAdmission, 'none');
  const differences = calculatePublishedSiDifferencesMilliEV();
  assert.deepEqual(differences.map(method => method.comparisons.map(row => row.calculatedMinusQuotedExperimentMilliEV)), [[-190, 20, -100], [-50, 160, 60]]);
  assert.match(si.anchor.ambiguities.join(' '), /L1c has two experimental alternatives/);
  assert.match(si.anchor.ambiguities.join(' '), /X1c is distinct from the indirect minimum/);
  const ti = inspectPublishedBandScreening('JVASP-5');
  assert.equal(ti.anchorId, 'rutileTiO2');
  assert.equal(ti.anchor.gwDirectPrinted[2], 4.45);
  assert.equal(ti.anchor.gwGammaToR, 3.34);
  assert.match(ti.anchor.ambiguity, /separate/);
  const unknown = inspectPublishedBandScreening('same-formula-other-record');
  assert.equal(unknown.anchor, null);
  const route = await inspectPeriodicBandSources({ mode: 'record-first', targetId: 'JVASP-1002' });
  assert.equal(route.publishedScreening.projectScore, null);
  assert.equal(route.publishedScreening.anchorId, 'diamondSi');
  const excerpt = route.publishedScreening.ntuPrintedProcar;
  assert.equal(excerpt.localObservationSHA256, '5791fa77ca91ee54e97adf7f5bfd8373bc89cc992bbbbbf0ecdf8aff890ae00');
  assert.equal(excerpt.kCount, 8);
  assert.equal(excerpt.bandCount, 16);
  assert.deepEqual(excerpt.reciprocal, [0.5, 0.5, 0.5]);
  assert.equal(excerpt.kWeight, 0.125);
  assert.equal(excerpt.energyEV.toFixed(6), excerpt.eigenvalRoundedEV.toFixed(6));
  assert.deepEqual(excerpt.rows[0].thousandthsOfRawWeight, [221, 13, 0, 234]);
  assert.deepEqual(excerpt.rows[2].thousandthsOfRawWeight, [442, 26, 0, 468]);
  for (const row of excerpt.rows.slice(0, 2)) assert.equal(row.thousandthsOfRawWeight.slice(0, 3).reduce((a, b) => a + b, 0), row.thousandthsOfRawWeight[3]);
  assert.deepEqual(excerpt.rows.slice(0, 2).reduce((sum, row) => sum.map((value, i) => value + row.thousandthsOfRawWeight[i]), [0, 0, 0, 0]), excerpt.rows[2].thousandthsOfRawWeight);
  assert.equal(excerpt.spin, null);
  assert.equal(excerpt.energyZero, null);
  assert.equal(excerpt.admission, 'none');
  assert.equal(excerpt.score, null);
  assert.ok(excerpt.unsupported.some(reason => reason.includes('Li32Si32')));
  assert.ok(excerpt.unsupported.some(reason => reason.includes('40 points')));
  assert.equal(publishedNTUProcarExcerpt.ionCount, 2);
  assert.equal(inspectPublishedBandScreening('JVASP-48').ntuPrintedProcar, null);
});

test('second-phase bulk-rutile paper values are exposed as method-specific screening reference only', async () => {
  const result = await inspectPeriodicBandSources({ mode: 'record-first', targetId: 'JVASP-5' });
  const reference = result.publishedScreening.anchor.secondaryPublishedReference;
  assert.equal(result.publishedScreening.anchorId, 'rutileTiO2');
  assert.equal(reference.indirectGapEV, 2.95);
  assert.equal(reference.indirectTransition, 'Gamma to R');
  assert.equal(reference.directGapGammaEV, 3.05);
  assert.equal(reference.latticeAAngstrom, 4.65);
  assert.equal(reference.latticeCAngstrom, 2.97);
  assert.equal(reference.oxygenInternalParameter, 0.3051);
  assert.match(reference.method, /LDA.*LCAO.*BZW/);
  assert.deepEqual(reference.tableIII.points, ['Gamma', 'X', 'R', 'Z', 'M', 'A']);
  assert.deepEqual(reference.tableIII.valenceTopEV, [0, -0.861, -0.924, -1.319, -0.515, -0.419]);
  assert.deepEqual(reference.tableIII.conductionBottomEV, [3.046, 3.693, 2.950, 3.978, 3.147, 3.545]);
  assert.deepEqual(result.publishedScreening.rutilePerKDirectEV, [3.046, 4.554, 3.874, 5.297, 3.662, 3.964]);
  assert.deepEqual(result.publishedScreening.rutileIndirect, {
    valencePoint: 'Gamma', valenceEV: 0, conductionPoint: 'R', conductionEV: 2.95, gapEV: 2.95
  });
  assert.equal(result.publishedScreening.rutilePerKDirectEV[0], 3.046);
  assert.equal(result.publishedScreening.rutileIndirect.gapEV, 2.95);
  assert.deepEqual(reference.experimentalCalculationInputCell, {
    aAngstrom: 4.59373, cAngstrom: 2.95812, oxygenInternalParameter: 0.3053,
    locator: 'computational details; room-temperature experimental lattice parameters'
  });
  assert.deepEqual(reference.optimizedCell, {
    aAngstrom: 4.6538, cAngstrom: 2.9697, oxygenInternalParameter: 0.3051,
    locator: 'structural optimization results'
  });
  assert.match(reference.scope, /exact task identity unverified/);
  assert.equal(result.publishedScreening.projectScore, null);
  assert.equal(result.publishedScreening.holdoutAdmission, 'none');
  assert.ok(result.rows.some(row => row.id === 'published-rutile-bzw-lca-gaps' && row.state === 'published-reference-only'));
});

test('prototype-named target IDs do not resolve inherited anchor keys', async () => {
  for (const targetId of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const result = inspectPublishedBandScreening(targetId);
    assert.equal(result.anchorId, null);
    assert.equal(result.anchor, null);
    assert.equal(result.ntuPrintedProcar, null);
    assert.equal(result.projectScore, null);
    await assert.rejects(inspectPeriodicBandSources({ mode: 'record-first', targetId }));
  }
});

test('graphite GW Table III preserves K/H eigenvalues, degeneracies and the fitted-method distinction', async () => {
  const result = await inspectPeriodicBandSources({ mode: 'record-first', targetId: 'JVASP-48' });
  const table = result.publishedScreening.anchor.publishedGraphiteGWTable;
  assert.equal(table.phase, 'bulk AB-stacked graphite; four atoms per unit cell');
  assert.deepEqual(table.points.K.gw, [-0.736, -0.025, -0.025, 0.917]);
  assert.deepEqual(table.points.H.gw, [0.020, 0.020, 0.025, 0.025]);
  assert.equal(result.publishedScreening.graphiteChecks.kPi1ToPi2EV, 0.711);
  assert.equal(result.publishedScreening.graphiteChecks.hPi2ToPi3EV, 0.005);
  assert.equal(result.publishedScreening.graphiteChecks.kPi2Pi3DegenerateAtPrintedPrecision, true);
  assert.equal(result.publishedScreening.graphiteChecks.hPi1Pi2DegenerateAtPrintedPrecision, true);
  assert.equal(result.publishedScreening.graphiteChecks.hPi3Pi4DegenerateAtPrintedPrecision, true);
  assert.match(table.tableEnergyZero, /not specified/);
  assert.match(table.interpretation, /not an independent prediction/);
  assert.equal(table.noOrbitalWeights, true);
  assert.equal(result.publishedScreening.projectScore, null);
});

test('TU Wien graphite members stay held and direct-versus-interpolated distinctions remain separate', async () => {
  const result = await inspectPeriodicBandSources({ mode: 'record-first', targetId: 'JVASP-48' });
  const record = result.publishedScreening.anchor.tuWienRecord;
  assert.equal(record.dataLicense, 'CC BY 4.0 per record');
  assert.equal(record.figure4.pbeDirectStep, 6);
  assert.equal(record.figure4.pbeWannierStep, 5);
  assert.equal(record.figure4.gw0WannierStep, 4);
  assert.equal(record.figure4.pbePlotOffsetEV, 6.7);
  assert.match(record.figure4.offsetMeaning, /neither offset is the OUTCAR Fermi energy/);
  assert.equal(record.figure4.verifiedPoints, 0);
  assert.match(record.figure5.phase, /bilayer graphite/);
  assert.equal(record.figure5.rawSHA256, null);
  assert.match(record.figure5.expectedColumns, /pz weights and sp2 weights/);
  assert.equal(record.figure5.verifiedPoints, 0);
  assert.match(record.scope, /no archive\/member bytes/);
});
