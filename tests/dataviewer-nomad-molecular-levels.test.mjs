import test from 'node:test';
import assert from 'node:assert/strict';
import { load, search } from '../dataviewer/clients/nomad-molecular-levels.mjs';
import { loadStructure, searchDatabases, sources } from '../dataviewer/clients/index.mjs';
import { drawMolecularLevelPlot, molecularLevelRows, molecularLevelWindow } from '../dataviewer/electronic/plot.mjs';

const ENTRY = 'czNnMuzPMPn3s82f30Evtk3WnH8k';
const UPLOAD = 'dWfgba_dTWCQIPDaUUF_CQ';
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const plain = { m_request: { directive: 'plain' } };

function initialArchive({ formula = 'H2O', systemRef = '#/run/2/system/3', energies = [[[-1e-19, 0, 2e-19]]], occupations = [[[1, 0, 0]]], kpoints = [[0, 0, 0]], spinChannel = undefined, methodRef = '#/run/0/method/4' } = {}) {
  const eigenvalues = { energies, occupations, kpoints };
  if (spinChannel !== undefined) eigenvalues.spin_channel = spinChannel;
  return { entries: { [ENTRY]: { archive: {
    metadata: { entry_id: ENTRY, upload_id: UPLOAD, mainfile: 'molecule/run.xml', license: 'CC BY 4.0' },
    results: { material: { chemical_formula_hill: formula, chemical_formula_reduced: formula, structural_type: 'molecule / cluster', dimensionality: '0D' }, method: { simulation: { program_name: 'VASP' } } },
    run: [{ calculation: [{ system_ref: systemRef, method_ref: methodRef, eigenvalues: [eigenvalues] }] }],
  } } } };
}

function geometryArchive({ entryId = ENTRY, uploadId = UPLOAD, formula = 'H2O', type = 'molecule / cluster', labels = ['O', 'H', 'H'], positions = [[0, 0, 0], [1e-10, 0, 0], [0, 1e-10, 0]], periodic = [true, true, true] } = {}) {
  const system = { type, is_representative: true, chemical_composition_hill: formula,
    atoms: { labels, positions, periodic, lattice_vectors: [[5e-10, 0, 0], [0, 6e-10, 0], [0, 0, 7e-10]] } };
  return { entries: { [entryId]: { archive: { metadata: { entry_id: entryId, upload_id: uploadId, mainfile: 'referenced/geometry.xml', license: 'CC BY 4.0' }, run: [{ system: [system] }] } } } };
}

function mockGraphSequence({ first = initialArchive(), second = geometryArchive() } = {}) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return json(requests.length === 1 ? first : second);
  };
  return { requests, fetchImpl };
}

test('NOMAD molecular source searches exact formula and exact entry ID only, without claiming isomer identity', async () => {
  let captured;
  const results = await search('H2O', { fetchImpl: async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return json({ data: [
      { entry_id: ENTRY, mainfile: 'molecule/run.xml', results: { material: { chemical_formula_hill: 'H2O', chemical_formula_reduced: 'H2O', structural_type: 'molecule / cluster' }, method: { simulation: { program_name: 'VASP' } } } },
      { entry_id: 'anothervalidentryid1234567', results: { material: { chemical_formula_hill: 'H2O2', structural_type: 'molecule / cluster' }, method: { simulation: { program_name: 'VASP' } } } },
      { entry_id: 'unsupportedprogramentryid123', results: { material: { chemical_formula_hill: 'H2O', structural_type: 'molecule / cluster' }, method: { simulation: { program_name: 'ELK' } } } },
    ] });
  } });
  assert.equal(captured.url, 'https://nomad-lab.eu/prod/v1/api/v1/entries/query');
  assert.equal(captured.init.credentials, 'omit');
  assert.equal(captured.body.owner, 'public');
  assert.equal(captured.body.query['results.material.chemical_formula_hill'], 'H2O');
  assert.equal(captured.body.query['results.material.structural_type'], 'molecule / cluster');
  assert.ok(captured.body.required.include.includes('results.material.structural_type'));
  assert.ok(captured.body.required.include.includes('results.material.dimensionality'));
  assert.equal(results.length, 1);
  assert.equal(results[0].id, ENTRY);
  assert.match(results[0].title, /formula candidate/u);
  assert.match(results[0].metadata.sourceScope, /formula does not identify an isomer/u);

  const byId = await search(`id:${ENTRY}`, { fetchImpl: async (_url, init) => {
    assert.equal(JSON.parse(init.body).query.entry_id, ENTRY);
    return json({ data: [{ entry_id: ENTRY, results: { material: { chemical_formula_hill: 'H2O', structural_type: 'molecule / cluster' }, method: { simulation: { program_name: 'VASP' } } } }] });
  } });
  assert.equal(byId[0].id, ENTRY);
  assert.deepEqual(sources.find((source) => source.id === 'nomad-molecular-levels').capabilities, ['electronic', 'molecular-levels']);
  let called = false;
  await assert.rejects(search('benzene', { fetchImpl: async () => { called = true; return json({ data: [] }); } }), /exact molecular formula or NOMAD entry ID/u);
  assert.equal(called, false, 'unsupported names fail clearly before a provider request');
});

test('exact Graph read preserves entry/upload and sparse system_ref indices, validates source atom formula, and exports source J plus unshifted eV', async () => {
  const { requests, fetchImpl } = mockGraphSequence();
  const result = await load(ENTRY, { fetchImpl });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url, 'https://nomad-lab.eu/prod/v1/api/v1/graph/query');
    assert.deepEqual(request.body.entries[ENTRY].archive.metadata.entry_id, plain);
    assert.deepEqual(request.body.entries[ENTRY].archive.metadata.upload_id, plain);
  }
  assert.ok(requests[0].body.entries[ENTRY].archive['run[0]']['calculation[0]'].method_ref);
  assert.ok(requests[1].body.entries[ENTRY].archive['run[2]']['system[3]']);
  assert.deepEqual(result.electronic.levels[0].kpoints[0].sourceEnergiesJ, [-1e-19, 0, 2e-19]);
  assert.deepEqual(result.electronic.levels[0].kpoints[0].energiesEV.map((value) => Number(value.toFixed(5))), [-0.62415, 0, 1.2483]);
  assert.deepEqual(result.electronic.levels[0].kpoints[0].sourceOccupations, [1, 0, 0]);
  assert.equal(result.electronic.sourceEnergyReference, null);
  assert.equal(result.electronic.sourceSystemRef, '#/run/2/system/3');
  assert.equal(result.electronic.sourceCalculationPath, 'run[0]/calculation[0]/eigenvalues[0]');
  assert.equal(result.metadata.sourceMethodRef, '#/run/0/method/4');
  assert.equal(result.metadata.geometryDimension, 3);
  assert.equal(result.metadata.sourceStructuralDimensionality, '0D');
  assert.deepEqual(result.metadata.sourcePeriodicFlags, [true, true, true]);
  const xyz = result.data.trim().split(/\r?\n/u);
  assert.equal(xyz[0], '3');
  assert.match(xyz[1], /molecule \/ cluster/u);
  assert.deepEqual(xyz.slice(2).map((line) => line.split(/\s+/u)[0]), ['O', 'H', 'H']);
  assert.deepEqual(xyz[2].split(/\s+/u).slice(1).map(Number), [0, 0, 0]);
});

test('one-hop NOMAD relative system_ref resolves only the exact entry in the same upload and preserves both attributions', async () => {
  const targetEntry = 'rsXvVPw06aBmUZl9E5ilgT78XZzf';
  const externalRef = `../upload/archive/${targetEntry}#/run/0/system/0`;
  const { requests, fetchImpl } = mockGraphSequence({
    first: initialArchive({ systemRef: externalRef, methodRef: `../upload/archive/${targetEntry}#/run/0/method/2` }),
    second: geometryArchive({ entryId: targetEntry, uploadId: UPLOAD }),
  });
  const result = await load(ENTRY, { fetchImpl });
  const geometryRequest = requests[1].body.entries[targetEntry].archive;
  assert.ok(geometryRequest['run[0]']['system[0]']);
  assert.deepEqual(geometryRequest.metadata.entry_id, plain);
  assert.deepEqual(geometryRequest.metadata.upload_id, plain);
  assert.deepEqual(geometryRequest.metadata.mainfile, plain);
  assert.deepEqual(geometryRequest.metadata.license, plain);
  assert.equal(result.id, ENTRY, 'electronic record remains the selected energy entry');
  assert.equal(result.metadata.sourceEnergyEntryId, ENTRY);
  assert.equal(result.metadata.sourceEnergyUploadId, UPLOAD);
  assert.equal(result.metadata.sourceGeometryEntryId, targetEntry);
  assert.equal(result.metadata.sourceGeometryUploadId, UPLOAD);
  assert.equal(result.metadata.sourceGeometryMainfile, 'referenced/geometry.xml');
  assert.equal(result.metadata.sourceGeometryLicense, 'CC BY 4.0');
  assert.equal(result.metadata.sourceSystemRef, externalRef);
  assert.equal(result.metadata.sourceMethodEntryId, targetEntry);
  assert.equal(result.electronic.sourceSystemEntryId, targetEntry);
  assert.match(result.metadata.sourceScope, new RegExp(`energy entry ${ENTRY} and geometry entry ${targetEntry}`, 'u'));
  assert.equal(result.metadata.sourceGeometryUrl, `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${targetEntry}`);
});

test('relative references fail closed on another upload or unsupported path syntax', async () => {
  const targetEntry = 'rsXvVPw06aBmUZl9E5ilgT78XZzf';
  const externalRef = `../upload/archive/${targetEntry}#/run/0/system/0`;
  const foreignUpload = mockGraphSequence({
    first: initialArchive({ systemRef: externalRef }),
    second: geometryArchive({ entryId: targetEntry, uploadId: 'foreign-upload' }),
  });
  await assert.rejects(load(ENTRY, { fetchImpl: foreignUpload.fetchImpl }), /entry and upload identity/u);
  assert.equal(foreignUpload.requests.length, 2);

  const malformed = mockGraphSequence({ first: initialArchive({ systemRef: `../../upload/archive/${targetEntry}#/run/0/system/0` }) });
  await assert.rejects(load(ENTRY, { fetchImpl: malformed.fetchImpl }), /supported, bounded system_ref/u);
  assert.equal(malformed.requests.length, 1, 'unsupported reference syntax never triggers a target read');

  const wrongTargetEntry = mockGraphSequence({
    first: initialArchive({ systemRef: `../upload/archive/${targetEntry}#/run/0/system/0` }),
    second: geometryArchive({ entryId: 'anotherentryidentifier123456', uploadId: UPLOAD }),
  });
  await assert.rejects(load(ENTRY, { fetchImpl: wrongTargetEntry.fetchImpl }), /entry and upload identity/u);
  assert.equal(wrongTargetEntry.requests.length, 2, 'a Graph response keyed to another entry is rejected');

  const malformedMethod = mockGraphSequence({ first: initialArchive({ methodRef: '../../untrusted/method' }) });
  await assert.rejects(load(ENTRY, { fetchImpl: malformedMethod.fetchImpl }), /method_ref is not a supported bounded archive reference/u);
  assert.equal(malformedMethod.requests.length, 1, 'unsupported method references are never followed');
});

test('NOMAD load rejects mismatched upload, non-molecular type, wrong element counts, and unavailable calculation zero explicitly', async () => {
  const wrongUpload = mockGraphSequence({ second: geometryArchive({ uploadId: 'other-upload' }) });
  await assert.rejects(load(ENTRY, { fetchImpl: wrongUpload.fetchImpl }), /entry and upload identity/u);

  const periodicBulk = mockGraphSequence({ second: geometryArchive({ type: 'bulk' }) });
  await assert.rejects(load(ENTRY, { fetchImpl: periodicBulk.fetchImpl }), /not explicitly classified/u);

  const wrongAtoms = mockGraphSequence({ second: geometryArchive({ labels: ['O', 'O', 'H'] }) });
  await assert.rejects(load(ENTRY, { fetchImpl: wrongAtoms.fetchImpl }), /element counts do not match/u);

  const noCalcZeroArchive = initialArchive();
  noCalcZeroArchive.entries[ENTRY].archive.run[0].calculation[0].eigenvalues = [];
  const noCalcZero = mockGraphSequence({ first: noCalcZeroArchive });
  await assert.rejects(load(ENTRY, { fetchImpl: noCalcZero.fetchImpl }), /calculation\[0\] has no selected eigenvalues\[0\]/u);
  assert.equal(noCalcZero.requests.length, 1);
});

test('supplied occupations and spin labels must align; source periodic flags are never coerced from unknown values', async () => {
  const malformedOccupations = mockGraphSequence({ first: initialArchive({ occupations: [[ [1, 0] ]] }) });
  await assert.rejects(load(ENTRY, { fetchImpl: malformedOccupations.fetchImpl }), /occupations do not align/u);
  assert.equal(malformedOccupations.requests.length, 1);

  const malformedSpin = mockGraphSequence({ first: initialArchive({ spinChannel: ['spin-up', 'spin-down'] }) });
  await assert.rejects(load(ENTRY, { fetchImpl: malformedSpin.fetchImpl }), /spin labels do not align/u);
  assert.equal(malformedSpin.requests.length, 1);

  const unknownPbc = mockGraphSequence({ second: geometryArchive({ periodic: [true, null, false] }) });
  const result = await load(ENTRY, { fetchImpl: unknownPbc.fetchImpl });
  assert.equal(result.metadata.sourcePeriodicFlags, null);
  assert.match(result.metadata.sourceCellTreatment, /source cell\/PBC metadata is preserved/u);
});

test('molecular levels reject multi-k-point payloads with an explicit supported-scope error', async () => {
  const multiKpoint = mockGraphSequence({ first: initialArchive({
    kpoints: [[0, 0, 0], [0.5, 0, 0]],
    energies: [[[-1e-19], [1e-19]]],
    occupations: [[[1], [0]]],
  }) });
  await assert.rejects(load(ENTRY, { fetchImpl: multiKpoint.fetchImpl }), /single-k-point molecular level arrays only/u);
  assert.equal(multiKpoint.requests.length, 1, 'unsupported source arrays stop before geometry retrieval');
});

test('caller cancellation stops either Graph phase without issuing a later read', async () => {
  for (const cancelPhase of [1, 2]) {
    const controller = new AbortController();
    let calls = 0;
    let phaseStarted;
    const started = new Promise((resolve) => { phaseStarted = resolve; });
    const fetchImpl = async (_url, init) => {
      calls++;
      if (calls === cancelPhase) {
        phaseStarted();
        return new Promise((_resolve, reject) => {
          if (init.signal.aborted) reject(init.signal.reason);
          else init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
        });
      }
      return json(initialArchive());
    };
    const pending = load(ENTRY, { signal: controller.signal, fetchImpl });
    await started;
    controller.abort(new DOMException('controlled caller cancellation', 'AbortError'));
    await assert.rejects(pending, /abort|cancel/iu);
    assert.equal(calls, cancelPhase, `phase ${cancelPhase} cancellation sends no subsequent Graph read`);
  }
});

test('source client integrates with the ordinary search and load dispatchers', async () => {
  let requests = 0;
  const results = await searchDatabases('H2O', { sourceIds: ['nomad-molecular-levels'], fetchImpl: async (url, init) => {
    requests++;
    if (url.endsWith('/entries/query')) return json({ data: [{ entry_id: ENTRY, results: { material: { chemical_formula_hill: 'H2O', structural_type: 'molecule / cluster' }, method: { simulation: { program_name: 'VASP' } } } }] });
    const body = JSON.parse(init.body);
    return json(requests === 2 ? initialArchive() : geometryArchive());
  } });
  assert.equal(results.length, 1);
  let loadRequest = 0;
  const loaded = await loadStructure(results[0].source, results[0].id, { fetchImpl: async () => json(loadRequest++ === 0 ? initialArchive() : {
    entries: { [ENTRY]: { archive: { metadata: { entry_id: ENTRY, upload_id: UPLOAD },
      run: [{ system: [geometryArchive().entries[ENTRY].archive.run[0].system[0]] }] } } },
  }) });
  assert.equal(loaded.electronic.kind, 'molecular-levels');
});

test('molecular energy level projection keeps source order, source window values, and degenerate one-level data visible', () => {
  const electronic = { kind: 'molecular-levels', energyUnits: 'eV', levels: [
    { sourceChannelIndex: 0, sourceSpinChannel: null, kpoints: [
      { sourceKpointIndex: 0, kpoint: [0, 0, 0], energiesEV: [-110, -1, 0.5], sourceOccupations: [1, 0, 0] },
      { sourceKpointIndex: 1, kpoint: [0.5, 0, 0], energiesEV: [-109, -0.5, 1], sourceOccupations: [1, 0, 0] },
    ] },
  ] };
  const rows = molecularLevelRows(electronic);
  assert.deepEqual(rows.map((row) => row.levelIndex), [0, 1, 2, 0, 1, 2]);
  const focused = molecularLevelWindow(rows, { min: -2, max: 2 });
  assert.equal(focused.visible, 4);
  assert.equal(focused.clipped, 2);
  assert.deepEqual([focused.lower, focused.upper], [-2, 2]);
  const one = molecularLevelWindow([{ energyEV: -4, levelIndex: 0 }]);
  assert.equal(one.invalid, false);
  assert.ok(one.lower < -4 && one.upper > -4);
  assert.equal(molecularLevelWindow(rows, { min: 3, max: 2 }).invalid, true);

  const calls = [];
  const context = { setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    measureText(text) { return { width: String(text).length * 5.5 }; },
    fillText(text, x, y) { calls.push({ text: String(text), x, y }); } };
  const canvas = { clientWidth: 720, clientHeight: 520, getContext: () => context };
  const prior = globalThis.devicePixelRatio; globalThis.devicePixelRatio = 1;
  try {
    const metrics = drawMolecularLevelPlot(canvas, electronic, { min: -2, max: 2 });
    assert.equal(metrics.levels, 6); assert.equal(metrics.visibleLevels, 4); assert.equal(metrics.clippedLevels, 2);
    assert.deepEqual(metrics.sourceRangeEV, [-110, 1]);
    assert.ok(calls.map((item) => item.text).join(' ').includes('indices are not HOMO labels'));
    assert.ok(calls.some((item) => item.text.includes('source occ 0')));
    assert.ok(!calls.some((item) => /Fermi|HOMO|LUMO/u.test(item.text) && !item.text.includes('not HOMO')));
  } finally { if (prior === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prior; }

  const flatRows = molecularLevelRows({ kind: 'molecular-levels', levels: [{ sourceChannelIndex: 0, kpoints: [{ sourceKpointIndex: 0, kpoint: [0, 0, 0], energiesEV: [-4] }] }] });
  const flatMetrics = drawMolecularLevelPlot(canvas, { kind: 'molecular-levels', energyUnits: 'eV', levels: [{ sourceChannelIndex: 0, kpoints: [{ sourceKpointIndex: 0, kpoint: [0, 0, 0], energiesEV: [-4] }] }] });
  assert.equal(flatRows.length, 1); assert.equal(flatMetrics.visibleLevels, 1); assert.deepEqual(flatMetrics.sourceRangeEV, [-4, -4]);

  const mobileCalls = [];
  const mobileContext = { ...context, fillText(text, x, y) { mobileCalls.push({ text: String(text), x, y }); } };
  const mobileCanvas = { clientWidth: 340, clientHeight: 520, getContext: () => mobileContext };
  drawMolecularLevelPlot(mobileCanvas, electronic);
  const footer = mobileCalls.filter((item) => item.y >= mobileCanvas.clientHeight - 80);
  assert.ok(footer.length >= 2);
  assert.ok(footer.every((item) => item.x + mobileContext.measureText(item.text).width <= mobileCanvas.clientWidth - 10), 'mobile source labels wrap within the plot canvas');
  assert.ok(footer.every((item) => item.y < mobileCanvas.clientHeight), 'mobile source labels stay inside the plot canvas');
});
